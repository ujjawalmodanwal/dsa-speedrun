"""Typer CLI entrypoint for DSA Speedrun."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Optional

import httpx
import typer
from rich.console import Console
from rich.table import Table

from speedrun.bridge import (
    BridgeCoordinator,
    EmbeddedBridgeServer,
    LeetCodeBridgeProvider,
    create_bridge_app,
)
from speedrun.config import (
    SpeedrunSettings,
    generate_bridge_token,
    load_persisted_config,
    load_settings,
    save_persisted_config,
)
from speedrun.core.interfaces import ProgressionPolicy
from speedrun.core.state_machine import SpeedrunStateMachine
from speedrun.curation import (
    EloLLMProgressionPolicy,
    RuleBasedEloPolicy,
    load_cached_zerotrac,
    sync_zerotrac_ratings,
)
from speedrun.runner import PythonLeetCodeEvaluator
from speedrun.storage import (
    Database,
    ProblemRepository,
    RunRepository,
    SkillRepository,
)
from speedrun.tui import SpeedrunApp

app = typer.Typer(
    name="speedrun",
    help="Local-first terminal DSA Speedrun CLI with Chrome Extension bridge.",
    no_args_is_help=True,
)

_VALID_LLM_PROVIDERS = ("openai", "gemini", "anthropic")


def _format_token_preview(token: str, show_token: bool = False) -> str:
    if show_token:
        return token
    if len(token) > 12:
        return f"{token[:6]}...{token[-4:]}"
    if not token:
        return "(unset)"
    return "***"


def _format_duration_ms(duration_ms: int | None) -> str:
    if duration_ms is None:
        return "—"
    total_seconds = max(0, duration_ms // 1000)
    hours, rem = divmod(total_seconds, 3600)
    minutes, seconds = divmod(rem, 60)
    if hours > 0:
        return f"{hours:02d}:{minutes:02d}:{seconds:02d}"
    return f"{minutes:02d}:{seconds:02d}"


def _initialize_environment(
    data_dir: Path | None = None,
    rotate_token: bool = False,
) -> tuple[SpeedrunSettings, str]:
    settings = load_settings(data_dir=data_dir)
    settings.resolved_data_dir.mkdir(parents=True, exist_ok=True)
    settings.workspaces_dir.mkdir(parents=True, exist_ok=True)

    persisted = load_persisted_config(settings.config_file_path)
    token = str(persisted.get("bridge_token") or settings.bridge_token or "")
    if not token or rotate_token:
        token = generate_bridge_token()

    persisted.update(
        {
            "bridge_host": settings.bridge_host,
            "bridge_port": settings.bridge_port,
            "bridge_token": token,
            "default_elo": settings.default_elo,
        }
    )
    save_persisted_config(settings.config_file_path, persisted)

    db = Database(settings.resolved_db_path)
    db.init_schema()
    return load_settings(data_dir=settings.resolved_data_dir), token


@app.command("init")
def init_cmd(
    data_dir: Optional[Path] = typer.Option(
        None,
        "--data-dir",
        help="Override data directory (default: ~/.dsa-speedrun).",
    ),
    rotate_token: bool = typer.Option(
        False,
        "--rotate-token",
        help="Regenerate the local bridge authentication token.",
    ),
) -> None:
    """Initialize SQLite database and generate local bridge token."""
    settings, token = _initialize_environment(data_dir=data_dir, rotate_token=rotate_token)
    typer.echo(f"Initialized database: {settings.resolved_db_path}")
    typer.echo(f"Config saved: {settings.config_file_path}")
    typer.echo(f"Bridge token: {token}")
    typer.echo(f"Bridge URL: http://{settings.bridge_host}:{settings.bridge_port}")


@app.command("sync-ratings")
def sync_ratings_cmd(
    data_dir: Optional[Path] = typer.Option(
        None,
        "--data-dir",
        help="Override data directory (default: ~/.dsa-speedrun).",
    ),
) -> None:
    """Download Zerotrac LeetCode problem ratings and merge into SQLite."""
    settings = load_settings(data_dir=data_dir)
    db = Database(settings.resolved_db_path)
    db.init_schema()
    repo = ProblemRepository(db)
    cache_path = settings.resolved_data_dir / "zerotrac.json"

    loaded, updated = asyncio.run(sync_zerotrac_ratings(repo=repo, cache_path=cache_path))
    typer.echo(f"Loaded {loaded} Zerotrac ratings (cached at {cache_path}).")
    typer.echo(f"Updated {updated} existing problems in {settings.resolved_db_path}.")


@app.command("sync")
def sync_cmd(
    data_dir: Optional[Path] = typer.Option(
        None,
        "--data-dir",
        help="Override data directory (default: ~/.dsa-speedrun).",
    ),
    offline: bool = typer.Option(
        False,
        "--offline",
        help="Apply local zerotrac.json cache without making network requests.",
    ),
) -> None:
    """Sync Zerotrac ratings into SQLite and display Chrome extension sync setup."""
    settings, token = _initialize_environment(data_dir=data_dir)
    db = Database(settings.resolved_db_path)
    db.init_schema()
    repo = ProblemRepository(db)
    cache_path = settings.resolved_data_dir / "zerotrac.json"

    if offline:
        cached = load_cached_zerotrac(cache_path)
        updated = repo.apply_zerotrac_ratings(cached)
        typer.echo(
            f"Offline sync: applied {len(cached)} cached Zerotrac ratings "
            f"({updated} existing problems updated)."
        )
    else:
        try:
            loaded, updated = asyncio.run(sync_zerotrac_ratings(repo=repo, cache_path=cache_path))
            typer.echo(f"Loaded {loaded} Zerotrac ratings (cached at {cache_path}).")
            typer.echo(f"Updated {updated} existing problems in {settings.resolved_db_path}.")
        except (httpx.HTTPError, OSError) as exc:
            cached = load_cached_zerotrac(cache_path)
            if cached:
                updated = repo.apply_zerotrac_ratings(cached)
                typer.echo(
                    f"Zerotrac fetch unavailable ({exc}); applied {len(cached)} cached ratings "
                    f"({updated} existing problems updated)."
                )
            else:
                typer.echo(
                    f"Zerotrac fetch unavailable ({exc}); continuing with existing local catalog."
                )

    with db.session() as conn:
        problem_count = int(conn.execute("SELECT COUNT(*) FROM problems").fetchone()[0])
    topic_count = len(repo.list_topic_tags())

    bridge_url = f"http://{settings.bridge_host}:{settings.bridge_port}"
    typer.echo("")
    typer.echo(f"Catalog status: {problem_count} problems across {topic_count} topics")
    typer.echo(f"Bridge URL:     {bridge_url}")
    typer.echo(
        f"Bridge token:   {_format_token_preview(token)} "
        "(run 'speedrun config --show-token' to view full token)"
    )
    typer.echo("")
    typer.echo("Chrome Extension catalog sync:")
    typer.echo("  1. Load unpacked 'extension/' in chrome://extensions (Developer mode).")
    typer.echo(f"  2. Set Bridge URL to {bridge_url} and paste your bridge token.")
    typer.echo("  3. Run 'speedrun start' in a terminal to launch the local bridge,")
    typer.echo("     then click 'Sync LeetCode Catalog' in the Chrome extension popup.")


@app.command("stats")
def stats_cmd(
    topic: Optional[str] = typer.Option(
        None,
        "--topic",
        "-t",
        help="Filter ratings and recent runs to a specific topic slug.",
    ),
    limit: int = typer.Option(
        10,
        "--limit",
        "-n",
        min=1,
        help="Maximum number of recent runs to display.",
    ),
    data_dir: Optional[Path] = typer.Option(
        None,
        "--data-dir",
        help="Override data directory (default: ~/.dsa-speedrun).",
    ),
) -> None:
    """Display Rich tables of per-topic Elo ratings and recent runs."""
    settings = load_settings(data_dir=data_dir)
    db = Database(settings.resolved_db_path)
    db.init_schema()
    skill_repo = SkillRepository(db)
    run_repo = RunRepository(db)

    ratings = skill_repo.list_ratings()
    if topic is not None:
        ratings = [r for r in ratings if r.topic_slug == topic]

    fetch_limit = limit if topic is None else max(limit * 20, 500)
    runs = run_repo.list_recent_runs(limit=fetch_limit)
    if topic is not None:
        runs = [r for r in runs if r.topic_slug == topic][:limit]

    console = Console()

    ratings_table = Table(title="Topic Elo Ratings")
    ratings_table.add_column("Topic", style="cyan", no_wrap=True)
    ratings_table.add_column("Elo", justify="right", style="bold green", no_wrap=True)
    ratings_table.add_column("Splits Completed", justify="right", no_wrap=True)
    ratings_table.add_column("Updated", style="dim", no_wrap=True)

    for rating in ratings:
        ratings_table.add_row(
            rating.topic_slug,
            f"{rating.user_elo:.1f}",
            str(rating.splits_completed),
            rating.updated_at.strftime("%m-%d %H:%M"),
        )

    if ratings:
        console.print(ratings_table)
    else:
        filter_note = f" for topic '{topic}'" if topic else ""
        console.print(f"[dim]No topic Elo ratings recorded{filter_note}.[/dim]")

    runs_table = Table(title="Recent Runs")
    runs_table.add_column("Run ID", style="dim", no_wrap=True)
    runs_table.add_column("Topic", style="cyan", no_wrap=True)
    runs_table.add_column("Status", no_wrap=True)
    runs_table.add_column("Splits", justify="right", no_wrap=True)
    runs_table.add_column("Duration", justify="right", no_wrap=True)
    runs_table.add_column("Started", style="dim", no_wrap=True)

    for run in runs:
        splits = run_repo.list_splits_for_run(run.run_id)
        accepted_count = sum(1 for split in splits if split.final_status == "accepted")
        runs_table.add_row(
            run.run_id[:8],
            run.topic_slug,
            run.status,
            f"{accepted_count}/{run.target_splits}",
            _format_duration_ms(run.total_duration_ms),
            run.started_at.strftime("%m-%d %H:%M"),
        )

    if runs:
        console.print(runs_table)
    else:
        filter_note = f" for topic '{topic}'" if topic else ""
        console.print(f"[dim]No recent runs recorded{filter_note}.[/dim]")


@app.command("config")
def config_cmd(
    data_dir: Optional[Path] = typer.Option(
        None,
        "--data-dir",
        help="Override data directory (default: ~/.dsa-speedrun).",
    ),
    show_token: bool = typer.Option(
        False,
        "--show-token",
        help="Print the full bridge authentication token.",
    ),
    llm_provider: Optional[str] = typer.Option(
        None,
        "--llm-provider",
        help="Update LLM selector provider (openai, gemini, anthropic).",
    ),
    llm_model: Optional[str] = typer.Option(
        None,
        "--llm-model",
        help="Update LLM selector model name.",
    ),
    pause_on_submit: Optional[bool] = typer.Option(
        None,
        "--pause-on-submit/--no-pause-on-submit",
        help="Pause split timer while awaiting remote LeetCode verdict.",
    ),
    default_elo: Optional[float] = typer.Option(
        None,
        "--default-elo",
        help="Update default starting Elo rating for new topics.",
    ),
) -> None:
    """Display or update active speedrun configuration."""
    settings = load_settings(data_dir=data_dir)
    persisted = load_persisted_config(settings.config_file_path)
    changed = False

    if llm_provider is not None:
        normalized_provider = llm_provider.strip().lower()
        if normalized_provider not in _VALID_LLM_PROVIDERS:
            raise typer.BadParameter(
                f"Unsupported provider {llm_provider!r}. Choose from: {', '.join(_VALID_LLM_PROVIDERS)}.",
                param_hint="--llm-provider",
            )
        persisted["llm_provider"] = normalized_provider
        changed = True

    if llm_model is not None:
        cleaned_model = llm_model.strip()
        if not cleaned_model:
            raise typer.BadParameter("Model name cannot be empty.", param_hint="--llm-model")
        persisted["llm_model"] = cleaned_model
        changed = True

    if pause_on_submit is not None:
        persisted["pause_timer_on_submit"] = pause_on_submit
        changed = True

    if default_elo is not None:
        if default_elo <= 0:
            raise typer.BadParameter("Default Elo must be positive.", param_hint="--default-elo")
        persisted["default_elo"] = float(default_elo)
        changed = True

    if changed:
        save_persisted_config(settings.config_file_path, persisted)
        settings = load_settings(data_dir=data_dir)

    token = settings.bridge_token
    masked = _format_token_preview(token, show_token=show_token)
    typer.echo(f"Data dir:      {settings.resolved_data_dir}")
    typer.echo(f"Database:      {settings.resolved_db_path}")
    typer.echo(f"Bridge:        http://{settings.bridge_host}:{settings.bridge_port}")
    typer.echo(f"Bridge token:  {masked}")
    typer.echo(f"LLM provider:  {settings.llm_provider} ({settings.llm_model})")
    typer.echo(f"Pause submit:  {settings.pause_timer_on_submit}")
    typer.echo(f"Default Elo:   {settings.default_elo:.1f}")


@app.command("start")
def start_cmd(
    topic: Optional[str] = typer.Argument(
        None,
        help="Optional topic tag slug to start immediately (e.g. sliding-window).",
    ),
    splits: int = typer.Option(
        3,
        "--splits",
        "-s",
        min=1,
        help="Number of splits in the speedrun.",
    ),
    include_solved: bool = typer.Option(
        False,
        "--include-solved",
        help="Include problems already marked solved on LeetCode.",
    ),
    no_llm: bool = typer.Option(
        False,
        "--no-llm",
        help="Disable LLM progression selector and use deterministic Elo rules.",
    ),
    port: Optional[int] = typer.Option(
        None,
        "--port",
        min=1,
        max=65535,
        help="Override local bridge server port.",
    ),
    data_dir: Optional[Path] = typer.Option(
        None,
        "--data-dir",
        help="Override data directory (default: ~/.dsa-speedrun).",
    ),
) -> None:
    """Launch the interactive DSA Speedrun TUI and local Chrome extension bridge."""
    settings = load_settings(data_dir=data_dir)
    if not settings.config_file_path.exists() or not settings.bridge_token:
        settings, _ = _initialize_environment(data_dir=data_dir)
    else:
        settings.resolved_data_dir.mkdir(parents=True, exist_ok=True)
        settings.workspaces_dir.mkdir(parents=True, exist_ok=True)

    if port is not None:
        settings = settings.model_copy(update={"bridge_port": port})

    db = Database(settings.resolved_db_path)
    db.init_schema()
    problem_repo = ProblemRepository(db)
    skill_repo = SkillRepository(db)
    run_repo = RunRepository(db)

    zerotrac_cache = settings.resolved_data_dir / "zerotrac.json"
    coordinator = BridgeCoordinator(
        settings=settings,
        problem_repo=problem_repo,
        zerotrac_cache_path=zerotrac_cache,
    )
    bridge_app = create_bridge_app(coordinator)
    embedded_server = EmbeddedBridgeServer(
        bridge_app,
        host=settings.bridge_host,
        port=settings.bridge_port,
    )
    challenge_provider = LeetCodeBridgeProvider(coordinator)
    split_evaluator = PythonLeetCodeEvaluator(
        timeout_seconds=settings.sample_timeout_seconds,
        workspace_dir=settings.workspaces_dir,
        on_prepare_focus=lambda spec: coordinator.focus_tab(spec.challenge_id),
    )
    progression_policy: ProgressionPolicy = (
        RuleBasedEloPolicy() if no_llm else EloLLMProgressionPolicy(settings)
    )
    state_machine = SpeedrunStateMachine(
        challenge_provider=challenge_provider,
        split_evaluator=split_evaluator,
        progression_policy=progression_policy,
        problem_repo=problem_repo,
        skill_repo=skill_repo,
        run_repo=run_repo,
        workspaces_dir=settings.workspaces_dir,
        default_elo=settings.default_elo,
        pause_timer_on_submit=settings.pause_timer_on_submit,
    )

    tui_app = SpeedrunApp(
        state_machine,
        topic_slug=topic,
        target_splits=splits,
        include_solved=include_solved,
        embedded_server=embedded_server,
        verdict_queue=coordinator.verdict_queue,
        is_connected_fn=lambda: coordinator.is_extension_connected,
    )
    tui_app.run()


if __name__ == "__main__":
    app()
