"""Tests for Phase 1 SQLite database and repository layer."""

from __future__ import annotations

import sqlite3
from datetime import timedelta
from pathlib import Path

import pytest

from speedrun.config import SpeedrunSettings, load_settings
from speedrun.core.models import (
    AttemptRecord,
    Problem,
    RunRecord,
    SplitRecord,
    TopicTag,
    utc_now,
)
from speedrun.storage import (
    Database,
    ProblemRepository,
    RunRepository,
    SkillRepository,
)


def _make_problem(
    slug: str = "two-sum",
    *,
    frontend_id: int = 1,
    title: str = "Two Sum",
    difficulty: str = "Easy",
    ac_rate: float = 52.3,
    is_paid_only: bool = False,
    zerotrac_elo: float | None = 1200.0,
    effective_elo: float = 1200.0,
    is_solved_on_lc: bool = False,
    is_design_problem: bool = False,
    tags: list[str] | None = None,
) -> Problem:
    return Problem(
        slug=slug,
        frontend_id=frontend_id,
        title=title,
        difficulty=difficulty,  # type: ignore[arg-type]
        ac_rate=ac_rate,
        is_paid_only=is_paid_only,
        zerotrac_elo=zerotrac_elo,
        effective_elo=effective_elo,
        is_solved_on_lc=is_solved_on_lc,
        is_design_problem=is_design_problem,
        tags=tags if tags is not None else ["array", "hash-table"],
    )


@pytest.fixture()
def db(tmp_path: Path) -> Database:
    database = Database(tmp_path / "nested" / "speedrun.db")
    database.init_schema()
    return database


def test_database_wal_foreign_keys_and_settings(tmp_path: Path) -> None:
    settings = load_settings(tmp_path)
    assert isinstance(settings, SpeedrunSettings)
    database = Database.from_settings(settings)
    assert database.db_path == tmp_path / "speedrun.db"

    database.init_schema()
    # Idempotent second call
    database.init_schema()

    with database.session() as conn:
        journal_mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
        foreign_keys = conn.execute("PRAGMA foreign_keys;").fetchone()[0]
        tables = {
            row["name"]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()
        }
        indexes = {
            row["name"]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='index'"
            ).fetchall()
        }

    assert journal_mode.lower() == "wal"
    assert foreign_keys == 1
    assert {
        "problems",
        "topic_tags",
        "problem_tags",
        "skill_ratings",
        "runs",
        "splits",
        "attempts",
    }.issubset(tables)
    assert {"idx_problem_tags_tag", "idx_problems_elo"}.issubset(indexes)


def test_session_rolls_back_on_exception(db: Database) -> None:
    held_conn: sqlite3.Connection | None = None
    with pytest.raises(RuntimeError, match="boom"):
        with db.session() as conn:
            held_conn = conn
            conn.execute(
                "INSERT INTO topic_tags (slug, name) VALUES (?, ?)",
                ("dp", "Dynamic Programming"),
            )
            raise RuntimeError("boom")

    assert held_conn is not None
    with pytest.raises(sqlite3.ProgrammingError):
        held_conn.execute("SELECT 1")

    with db.session() as conn:
        held_conn = conn
        count = conn.execute("SELECT COUNT(*) FROM topic_tags").fetchone()[0]
    assert count == 0
    with pytest.raises(sqlite3.ProgrammingError):
        held_conn.execute("SELECT 1")


def test_check_constraints_enforced(db: Database) -> None:
    with pytest.raises(sqlite3.IntegrityError):
        with db.session() as conn:
            conn.execute(
                """
                INSERT INTO problems (
                    slug, frontend_id, title, difficulty, ac_rate, effective_elo, updated_at
                ) VALUES ('bad', 1, 'Bad', 'Impossible', 10.0, 1500.0, '2026-01-01T00:00:00+00:00')
                """
            )

    with pytest.raises(sqlite3.IntegrityError):
        with db.session() as conn:
            conn.execute(
                """
                INSERT INTO runs (
                    run_id, topic_slug, target_splits, started_at, status
                ) VALUES ('r1', 'array', 3, '2026-01-01T00:00:00+00:00', 'paused')
                """
            )

    # FK enforced on splits.problem_slug
    run_repo = RunRepository(db)
    run_repo.create_run(RunRecord(run_id="r-fk", topic_slug="array", target_splits=1))
    with pytest.raises(sqlite3.IntegrityError):
        run_repo.create_split(
            SplitRecord(
                split_id="s-fk",
                run_id="r-fk",
                split_index=0,
                problem_slug="does-not-exist",
                problem_elo=1300.0,
                par_seconds=600,
            )
        )


def test_problem_and_tag_upsert_and_sync(db: Database) -> None:
    repo = ProblemRepository(db)

    assert repo.upsert_topic_tags([]) == 0
    assert repo.upsert_problems([]) == 0
    assert repo.get_problem("missing") is None

    inserted_tags = repo.upsert_topic_tags(
        [
            TopicTag(slug="array", name="Array"),
            TopicTag(slug="hash-table", name="Hash Table"),
            TopicTag(slug="empty-topic", name="Empty Topic"),
        ]
    )
    assert inserted_tags == 3

    # Update name of existing topic tag
    repo.upsert_topic_tags([TopicTag(slug="array", name="Arrays")])

    p1 = _make_problem(
        "two-sum",
        frontend_id=1,
        title="Two Sum",
        tags=["array", "unknown-new-tag"],
    )
    p2 = _make_problem(
        "three-sum",
        frontend_id=15,
        title="3Sum",
        difficulty="Medium",
        effective_elo=1450.0,
        zerotrac_elo=None,
        tags=["array", "two-pointers"],
    )
    assert repo.upsert_problems([p1, p2]) == 2

    loaded_p1 = repo.get_problem("two-sum")
    assert loaded_p1 is not None
    assert loaded_p1.title == "Two Sum"
    assert loaded_p1.tags == ["array", "unknown-new-tag"]

    # Sync problem_tags on re-upsert (remove unknown-new-tag, add hash-table)
    updated_p1 = p1.model_copy(update={"tags": ["array", "hash-table"], "is_solved_on_lc": True})
    repo.upsert_problems([updated_p1])
    reloaded_p1 = repo.get_problem("two-sum")
    assert reloaded_p1 is not None
    assert reloaded_p1.tags == ["array", "hash-table"]
    assert reloaded_p1.is_solved_on_lc is True

    topic_counts = repo.list_topic_tags()
    assert topic_counts == [
        ("array", "Arrays", 2),
        ("hash-table", "Hash Table", 1),
        ("two-pointers", "two-pointers", 1),
        ("empty-topic", "Empty Topic", 0),
        ("unknown-new-tag", "unknown-new-tag", 0),
    ]


def test_apply_zerotrac_ratings(db: Database) -> None:
    repo = ProblemRepository(db)
    assert repo.apply_zerotrac_ratings({}) == 0

    p1 = _make_problem("p1", frontend_id=1, zerotrac_elo=None, effective_elo=1500.0)
    p2 = _make_problem("p2", frontend_id=2, zerotrac_elo=1300.0, effective_elo=1300.0)
    repo.upsert_problems([p1, p2])

    updated = repo.apply_zerotrac_ratings({"p1": 1625.5, "non-existent": 1900.0})
    assert updated == 1

    loaded_p1 = repo.get_problem("p1")
    loaded_p2 = repo.get_problem("p2")
    assert loaded_p1 is not None
    assert loaded_p1.zerotrac_elo == pytest.approx(1625.5)
    assert loaded_p1.effective_elo == pytest.approx(1625.5)
    assert loaded_p2 is not None
    assert loaded_p2.zerotrac_elo == pytest.approx(1300.0)
    assert loaded_p2.effective_elo == pytest.approx(1300.0)


def test_query_candidates_and_skip_cooldown(db: Database) -> None:
    problem_repo = ProblemRepository(db)
    run_repo = RunRepository(db)

    now = utc_now()
    problems = [
        _make_problem("eligible-low", frontend_id=1, effective_elo=1300.0, tags=["dp", "array"]),
        _make_problem("eligible-high", frontend_id=2, effective_elo=1500.0, tags=["dp"]),
        _make_problem("too-easy", frontend_id=3, effective_elo=1299.0, tags=["dp"]),
        _make_problem("too-hard", frontend_id=4, effective_elo=1501.0, tags=["dp"]),
        _make_problem("paid", frontend_id=5, effective_elo=1400.0, is_paid_only=True, tags=["dp"]),
        _make_problem("solved", frontend_id=6, effective_elo=1400.0, is_solved_on_lc=True, tags=["dp"]),
        _make_problem("other-topic", frontend_id=7, effective_elo=1400.0, tags=["graphs"]),
        _make_problem("skipped-recent", frontend_id=8, effective_elo=1410.0, tags=["dp"]),
        _make_problem("skipped-old", frontend_id=9, effective_elo=1420.0, tags=["dp"]),
        _make_problem("skipped-then-accepted", frontend_id=10, effective_elo=1430.0, tags=["dp"]),
        _make_problem("accepted-then-skipped", frontend_id=11, effective_elo=1440.0, tags=["dp"]),
        _make_problem("abandoned-recent", frontend_id=12, effective_elo=1450.0, tags=["dp"]),
    ]
    problem_repo.upsert_problems(problems)

    run_repo.create_run(RunRecord(run_id="r-hist", topic_slug="dp", target_splits=5, started_at=now - timedelta(days=10)))

    # Recent skip (2 days ago) -> excluded
    run_repo.create_split(
        SplitRecord(
            split_id="s-skip-recent",
            run_id="r-hist",
            split_index=0,
            problem_slug="skipped-recent",
            problem_elo=1410.0,
            par_seconds=900,
            started_at=now - timedelta(days=2, minutes=10),
        )
    )
    run_repo.finish_split("s-skip-recent", "skipped", 600_000, ended_at=now - timedelta(days=2))

    # Old skip (10 days ago) -> NOT excluded with 7-day cooldown
    run_repo.create_split(
        SplitRecord(
            split_id="s-skip-old",
            run_id="r-hist",
            split_index=1,
            problem_slug="skipped-old",
            problem_elo=1420.0,
            par_seconds=900,
            started_at=now - timedelta(days=10, minutes=10),
        )
    )
    run_repo.finish_split("s-skip-old", "skipped", 600_000, ended_at=now - timedelta(days=10))

    # Skipped 3 days ago, then accepted 1 day ago -> latest is accepted, NOT in recently skipped
    run_repo.create_split(
        SplitRecord(
            split_id="s-sta-1",
            run_id="r-hist",
            split_index=2,
            problem_slug="skipped-then-accepted",
            problem_elo=1430.0,
            par_seconds=900,
            started_at=now - timedelta(days=3, minutes=10),
        )
    )
    run_repo.finish_split("s-sta-1", "skipped", 300_000, ended_at=now - timedelta(days=3))
    run_repo.create_split(
        SplitRecord(
            split_id="s-sta-2",
            run_id="r-hist",
            split_index=3,
            problem_slug="skipped-then-accepted",
            problem_elo=1430.0,
            par_seconds=900,
            started_at=now - timedelta(days=1, minutes=10),
        )
    )
    run_repo.finish_split("s-sta-2", "accepted", 500_000, ended_at=now - timedelta(days=1))

    # Accepted 3 days ago, then skipped 1 day ago -> latest is skipped, IS excluded
    run_repo.create_split(
        SplitRecord(
            split_id="s-ats-1",
            run_id="r-hist",
            split_index=4,
            problem_slug="accepted-then-skipped",
            problem_elo=1440.0,
            par_seconds=900,
            started_at=now - timedelta(days=3, minutes=10),
        )
    )
    run_repo.finish_split("s-ats-1", "accepted", 500_000, ended_at=now - timedelta(days=3))
    run_repo.create_split(
        SplitRecord(
            split_id="s-ats-2",
            run_id="r-hist",
            split_index=5,
            problem_slug="accepted-then-skipped",
            problem_elo=1440.0,
            par_seconds=900,
            started_at=now - timedelta(days=1, minutes=10),
        )
    )
    run_repo.finish_split("s-ats-2", "skipped", 300_000, ended_at=now - timedelta(days=1))

    # Abandoned 1 day ago -> NOT excluded
    run_repo.create_split(
        SplitRecord(
            split_id="s-abandoned",
            run_id="r-hist",
            split_index=6,
            problem_slug="abandoned-recent",
            problem_elo=1450.0,
            par_seconds=900,
            started_at=now - timedelta(days=1, minutes=10),
        )
    )
    run_repo.finish_split("s-abandoned", "abandoned", 120_000, ended_at=now - timedelta(days=1))

    assert problem_repo.get_recently_skipped_slugs(days=7) == {
        "skipped-recent",
        "accepted-then-skipped",
    }
    assert problem_repo.get_recently_skipped_slugs(days=0) == set()

    candidates = problem_repo.query_candidates(
        topic_slug="dp",
        min_elo=1300.0,
        max_elo=1500.0,
        exclude_slugs={"eligible-high"},
        include_solved=False,
        skip_cooldown_days=7,
    )
    assert [p.slug for p in candidates] == [
        "eligible-low",
        "skipped-old",
        "skipped-then-accepted",
        "abandoned-recent",
    ]
    assert candidates[0].tags == ["array", "dp"]

    # include_solved=True includes solved problem, and skip_cooldown_days=0 includes skipped
    all_candidates = problem_repo.query_candidates(
        topic_slug="dp",
        min_elo=1300.0,
        max_elo=1500.0,
        include_solved=True,
        skip_cooldown_days=0,
    )
    assert "solved" in {p.slug for p in all_candidates}
    assert "skipped-recent" in {p.slug for p in all_candidates}
    assert "paid" not in {p.slug for p in all_candidates}


def test_skill_repository_fk_safety_and_updates(db: Database) -> None:
    skill_repo = SkillRepository(db)

    # Works even before any topic_tags exist in DB
    created = skill_repo.get_or_create_rating("sliding-window", default_elo=1350.0)
    assert created.topic_slug == "sliding-window"
    assert created.user_elo == pytest.approx(1350.0)
    assert created.splits_completed == 0

    # Updating increments splits_completed when increment_splits=True
    updated = skill_repo.update_rating("sliding-window", 1378.4, increment_splits=True)
    assert updated.user_elo == pytest.approx(1378.4)
    assert updated.splits_completed == 1

    # get_or_create does not overwrite existing rating
    fetched = skill_repo.get_or_create_rating("sliding-window", default_elo=1200.0)
    assert fetched.user_elo == pytest.approx(1378.4)
    assert fetched.splits_completed == 1

    # update_rating with increment_splits=False also works on brand new topic (FK safe)
    held = skill_repo.update_rating("graphs", 1420.0, increment_splits=False)
    assert held.user_elo == pytest.approx(1420.0)
    assert held.splits_completed == 0

    # Decrement/hold without increment on existing topic
    same_splits = skill_repo.update_rating("sliding-window", 1365.0, increment_splits=False)
    assert same_splits.splits_completed == 1

    ratings = skill_repo.list_ratings()
    assert [r.topic_slug for r in ratings] == ["graphs", "sliding-window"]


def test_run_repository_crud_hydration_best_run_and_cascade(db: Database) -> None:
    problem_repo = ProblemRepository(db)
    run_repo = RunRepository(db)

    problem_repo.upsert_problems(
        [
            _make_problem("two-sum", frontend_id=1, title="Two Sum", effective_elo=1200.0),
            _make_problem("valid-anagram", frontend_id=242, title="Valid Anagram", effective_elo=1250.0),
        ]
    )

    assert run_repo.get_run("missing") is None
    assert run_repo.get_topic_best_run_ms("array", 2) is None

    t0 = utc_now() - timedelta(hours=2)
    t1 = utc_now() - timedelta(hours=1)
    t2 = utc_now()

    r1 = run_repo.create_run(
        RunRecord(run_id="run-1", topic_slug="array", target_splits=2, started_at=t0)
    )
    assert r1.status == "in_progress"
    loaded_r1 = run_repo.get_run("run-1")
    assert loaded_r1 is not None
    assert loaded_r1.run_id == "run-1"

    # Create splits out of split_index order to verify ORDER BY split_index ASC
    run_repo.create_split(
        SplitRecord(
            split_id="s-1-1",
            run_id="run-1",
            split_index=1,
            problem_slug="valid-anagram",
            problem_elo=1250.0,
            par_seconds=600,
            started_at=t0 + timedelta(minutes=5),
            selector_reason="Hold Elo",
        )
    )
    run_repo.create_split(
        SplitRecord(
            split_id="s-1-0",
            run_id="run-1",
            split_index=0,
            problem_slug="two-sum",
            problem_elo=1200.0,
            par_seconds=600,
            started_at=t0,
            selector_reason="Warmup",
        )
    )

    run_repo.increment_split_counts("s-1-0", local_delta=2, remote_delta=1)
    run_repo.increment_split_counts("s-1-0", local_delta=1)

    a1 = run_repo.record_attempt(
        AttemptRecord(
            split_id="s-1-0",
            source="local",
            verdict="FAIL",
            failing_input="[2,7,11,15], 9",
            error_summary="Expected [0, 1], got [1, 0]",
            created_at=t0 + timedelta(seconds=30),
        )
    )
    a2 = run_repo.record_attempt(
        AttemptRecord(
            split_id="s-1-0",
            source="remote",
            verdict="AC",
            runtime_ms=42,
            memory_mb=17.5,
            created_at=t0 + timedelta(seconds=90),
        )
    )
    assert a1.attempt_id is not None
    assert a2.attempt_id is not None and a2.attempt_id > a1.attempt_id

    run_repo.finish_split(
        "s-1-0",
        final_status="accepted",
        duration_ms=120_000,
        solution_code="class Solution: ...",
        ended_at=t0 + timedelta(minutes=2),
    )
    run_repo.finish_split(
        "s-1-1",
        final_status="accepted",
        duration_ms=180_000,
        solution_code="class Solution: pass",
        ended_at=t0 + timedelta(minutes=8),
    )
    run_repo.complete_run("run-1", "completed", total_duration_ms=300_000, ended_at=t0 + timedelta(minutes=8))

    splits = run_repo.list_splits_for_run("run-1")
    assert [s.split_index for s in splits] == [0, 1]
    assert splits[0].problem_title == "Two Sum"
    assert splits[0].local_run_count == 3
    assert splits[0].remote_attempt_count == 1
    assert splits[0].final_status == "accepted"
    assert splits[0].solution_code == "class Solution: ..."
    assert [a.verdict for a in splits[0].attempts] == ["FAIL", "AC"]
    assert splits[0].attempts[0].failing_input == "[2,7,11,15], 9"
    assert splits[0].attempts[1].runtime_ms == 42
    assert splits[1].problem_title == "Valid Anagram"
    assert splits[1].attempts == []

    # Second faster completed run, plus an abandoned faster run that must NOT count as best
    run_repo.create_run(RunRecord(run_id="run-2", topic_slug="array", target_splits=2, started_at=t1))
    run_repo.complete_run("run-2", "completed", total_duration_ms=240_000, ended_at=t1 + timedelta(minutes=4))

    run_repo.create_run(RunRecord(run_id="run-3", topic_slug="array", target_splits=2, started_at=t2))
    run_repo.complete_run("run-3", "abandoned", total_duration_ms=10_000, ended_at=t2 + timedelta(seconds=10))

    run_repo.create_run(RunRecord(run_id="run-4", topic_slug="array", target_splits=3, started_at=t2 + timedelta(seconds=5)))
    run_repo.complete_run("run-4", "completed", total_duration_ms=50_000, ended_at=t2 + timedelta(seconds=55))

    assert run_repo.get_topic_best_run_ms("array", 2) == 240_000
    assert run_repo.get_topic_best_run_ms("array", 3) == 50_000

    recent = run_repo.list_recent_runs(limit=2)
    assert [r.run_id for r in recent] == ["run-4", "run-3"]
    assert run_repo.list_recent_runs(limit=0) == []

    # Foreign key cascade: deleting run-1 deletes its splits and attempts
    with db.session() as conn:
        conn.execute("DELETE FROM runs WHERE run_id = ?", ("run-1",))
        remaining_attempts = conn.execute(
            "SELECT COUNT(*) FROM attempts WHERE split_id IN ('s-1-0', 's-1-1')"
        ).fetchone()[0]

    assert run_repo.get_run("run-1") is None
    assert run_repo.list_splits_for_run("run-1") == []
    assert remaining_attempts == 0

    # Foreign key cascade: deleting a problem deletes its problem_tags
    with db.session() as conn:
        conn.execute("DELETE FROM problems WHERE slug = ?", ("two-sum",))
        remaining_pt = conn.execute(
            "SELECT COUNT(*) FROM problem_tags WHERE problem_slug = 'two-sum'"
        ).fetchone()[0]
    assert remaining_pt == 0
