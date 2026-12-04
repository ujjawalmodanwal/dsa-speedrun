"""Phase 1 integration tests for CLI init, sync-ratings, and SQLite shortlist integration."""

from __future__ import annotations

import json
from pathlib import Path

import respx
from httpx import Response
from typer.testing import CliRunner

from speedrun.curation.shortlist import build_shortlist
from speedrun.curation.zerotrac import ZEROTRAC_URL
from speedrun.main import app
from speedrun.core.models import Problem
from speedrun.storage.db import Database
from speedrun.storage.repositories import ProblemRepository

FIXTURES_DIR = Path(__file__).parent / "fixtures"
runner = CliRunner()


def test_cli_init_and_config(tmp_path: Path) -> None:
    result = runner.invoke(app, ["init", "--data-dir", str(tmp_path)])
    assert result.exit_code == 0, result.output
    assert (tmp_path / "speedrun.db").exists()
    assert (tmp_path / "config.json").exists()

    config_data = json.loads((tmp_path / "config.json").read_text(encoding="utf-8"))
    assert len(config_data["bridge_token"]) >= 20

    cfg_res = runner.invoke(app, ["config", "--data-dir", str(tmp_path), "--show-token"])
    assert cfg_res.exit_code == 0
    assert config_data["bridge_token"] in cfg_res.output


def test_cli_sync_ratings_and_real_db_shortlist(tmp_path: Path) -> None:
    runner.invoke(app, ["init", "--data-dir", str(tmp_path)])

    db = Database(tmp_path / "speedrun.db")
    repo = ProblemRepository(db)
    repo.upsert_problems(
        [
            Problem(
                slug="fruit-into-baskets",
                frontend_id=904,
                title="Fruit Into Baskets",
                difficulty="Medium",
                ac_rate=45.2,
                effective_elo=1600.0,
                tags=["sliding-window", "array"],
            ),
            Problem(
                slug="max-consecutive-ones-iii",
                frontend_id=1004,
                title="Max Consecutive Ones III",
                difficulty="Medium",
                ac_rate=63.1,
                effective_elo=1600.0,
                tags=["sliding-window"],
            ),
            Problem(
                slug="paid-window-problem",
                frontend_id=9999,
                title="Paid Problem",
                difficulty="Medium",
                ac_rate=50.0,
                effective_elo=1500.0,
                is_paid_only=True,
                tags=["sliding-window"],
            ),
            Problem(
                slug="solved-window-problem",
                frontend_id=9998,
                title="Solved Problem",
                difficulty="Medium",
                ac_rate=50.0,
                effective_elo=1500.0,
                is_solved_on_lc=True,
                tags=["sliding-window"],
            ),
        ]
    )

    sample_zerotrac = json.loads((FIXTURES_DIR / "sample_zerotrac.json").read_text(encoding="utf-8"))
    with respx.mock(assert_all_called=True) as mock_router:
        mock_router.get(ZEROTRAC_URL).mock(return_value=Response(200, json=sample_zerotrac))
        res = runner.invoke(app, ["sync-ratings", "--data-dir", str(tmp_path)])

    assert res.exit_code == 0, res.output
    assert (tmp_path / "zerotrac.json").exists()

    updated_fib = repo.get_problem("fruit-into-baskets")
    assert updated_fib is not None
    assert updated_fib.zerotrac_elo is not None
    assert updated_fib.effective_elo == updated_fib.zerotrac_elo

    shortlist = build_shortlist(
        repo=repo,
        topic_slug="sliding-window",
        target_window=(1400.0, 1750.0),
        min_candidates=2,
        max_candidates=10,
        seed=42,
    )
    slugs = {c.challenge_id for c in shortlist}
    assert slugs == {"fruit-into-baskets", "max-consecutive-ones-iii"}
