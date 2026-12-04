"""Configuration management for DSA Speedrun CLI."""

from __future__ import annotations

import json
import os
import secrets
from pathlib import Path
from typing import Any, Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


def default_data_dir() -> Path:
    env_dir = os.environ.get("SPEEDRUN_DATA_DIR")
    if env_dir:
        return Path(env_dir).expanduser()
    return Path.home() / ".dsa-speedrun"


class SpeedrunSettings(BaseSettings):
    """Application settings loaded from environment, .env, and config.json."""

    model_config = SettingsConfigDict(
        env_prefix="SPEEDRUN_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    bridge_host: str = "127.0.0.1"
    bridge_port: int = 8765
    bridge_token: str = ""
    data_dir: Path = Field(default_factory=default_data_dir)
    db_path: Path | None = None

    llm_provider: Literal["openai", "gemini", "anthropic"] = "openai"
    llm_model: str = "gpt-4o-mini"
    llm_api_key: str | None = None
    llm_base_url: str | None = None
    llm_timeout_seconds: float = 8.0

    pause_timer_on_submit: bool = False
    default_elo: float = 1350.0
    sample_timeout_seconds: float = 3.0
    fetch_timeout_seconds: float = 15.0

    @property
    def resolved_data_dir(self) -> Path:
        return self.data_dir.expanduser()

    @property
    def resolved_db_path(self) -> Path:
        if self.db_path is not None:
            return self.db_path.expanduser()
        return self.resolved_data_dir / "speedrun.db"

    @property
    def workspaces_dir(self) -> Path:
        return self.resolved_data_dir / "workspaces"

    @property
    def config_file_path(self) -> Path:
        return self.resolved_data_dir / "config.json"


def generate_bridge_token() -> str:
    """Generate a cryptographically random local bridge authentication token."""
    return secrets.token_urlsafe(32)


def load_persisted_config(config_path: Path) -> dict[str, Any]:
    """Read persisted settings JSON if it exists."""
    if not config_path.exists():
        return {}
    try:
        data = json.loads(config_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def save_persisted_config(config_path: Path, data: dict[str, Any]) -> None:
    """Persist non-secret/local bridge config JSON with restricted permissions."""
    config_path.parent.mkdir(parents=True, exist_ok=True)
    config_path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    try:
        os.chmod(config_path, 0o600)
    except OSError:
        pass


def load_settings(data_dir: Path | None = None) -> SpeedrunSettings:
    """Load settings merging config.json defaults with environment overrides."""
    base_dir = (data_dir or default_data_dir()).expanduser()
    persisted = load_persisted_config(base_dir / "config.json")
    env_settings = SpeedrunSettings(data_dir=base_dir)

    updates: dict[str, Any] = {}
    if not env_settings.bridge_token and persisted.get("bridge_token"):
        updates["bridge_token"] = str(persisted["bridge_token"])
    if "SPEEDRUN_BRIDGE_PORT" not in os.environ and "bridge_port" in persisted:
        updates["bridge_port"] = int(persisted["bridge_port"])
    if "SPEEDRUN_LLM_PROVIDER" not in os.environ and "llm_provider" in persisted:
        updates["llm_provider"] = persisted["llm_provider"]
    if "SPEEDRUN_LLM_MODEL" not in os.environ and "llm_model" in persisted:
        updates["llm_model"] = persisted["llm_model"]
    if "SPEEDRUN_PAUSE_TIMER_ON_SUBMIT" not in os.environ and "pause_timer_on_submit" in persisted:
        updates["pause_timer_on_submit"] = bool(persisted["pause_timer_on_submit"])
    if "SPEEDRUN_DEFAULT_ELO" not in os.environ and "default_elo" in persisted:
        updates["default_elo"] = float(persisted["default_elo"])

    if updates:
        return env_settings.model_copy(update=updates)
    return env_settings
