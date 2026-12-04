"""SQLite repositories for problems, skill ratings, and speedrun sessions."""

from __future__ import annotations

import sqlite3
from collections.abc import Sequence
from datetime import datetime, timedelta, timezone

from speedrun.core.models import (
    AttemptRecord,
    Problem,
    RunRecord,
    RunStatus,
    SkillRating,
    SplitFinalStatus,
    SplitRecord,
    TopicTag,
    utc_now,
)
from speedrun.storage.db import Database

# Shared CTE identifying problems whose latest split ended/started as 'skipped'
# within the cooldown window. Uses unixepoch(..., 'subsec') so mixed ISO/SQLite
# timestamp strings sort chronologically, with rowid as tie-breaker.
_RECENTLY_SKIPPED_CTE = """
WITH latest_splits AS (
    SELECT
        problem_slug,
        final_status,
        COALESCE(ended_at, started_at) AS event_at,
        ROW_NUMBER() OVER (
            PARTITION BY problem_slug
            ORDER BY unixepoch(COALESCE(ended_at, started_at), 'subsec') DESC, rowid DESC
        ) AS rn
    FROM splits
),
recently_skipped AS (
    SELECT problem_slug
    FROM latest_splits
    WHERE rn = 1
      AND final_status = 'skipped'
      AND unixepoch(event_at, 'subsec') >= unixepoch(?, 'subsec')
)
"""


def _dt_to_iso(dt: datetime | None) -> str | None:
    """Serialize a datetime to a UTC ISO-8601 string."""
    if dt is None:
        return None
    utc_dt = dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)
    return utc_dt.isoformat()


def _iso_to_dt(value: str | None) -> datetime | None:
    """Parse an ISO-8601 timestamp string into a UTC-aware datetime."""
    if value is None:
        return None
    dt = datetime.fromisoformat(value)
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _require_dt(value: str) -> datetime:
    """Parse a non-null timestamp string into a UTC-aware datetime."""
    dt = _iso_to_dt(value)
    if dt is None:
        raise ValueError("Expected non-null timestamp value")
    return dt


def _ensure_topic_tag_slugs(conn: sqlite3.Connection, slugs: Sequence[str]) -> None:
    """Insert placeholder topic_tags rows for unknown slugs so FKs succeed."""
    unique_slugs = list(dict.fromkeys(slugs))
    if not unique_slugs:
        return
    conn.executemany(
        "INSERT OR IGNORE INTO topic_tags (slug, name) VALUES (?, ?)",
        [(slug, slug) for slug in unique_slugs],
    )


def _row_to_problem(row: sqlite3.Row, tags: list[str]) -> Problem:
    return Problem(
        slug=row["slug"],
        frontend_id=int(row["frontend_id"]),
        title=row["title"],
        difficulty=row["difficulty"],
        ac_rate=float(row["ac_rate"]),
        is_paid_only=bool(row["is_paid_only"]),
        zerotrac_elo=float(row["zerotrac_elo"]) if row["zerotrac_elo"] is not None else None,
        effective_elo=float(row["effective_elo"]),
        is_solved_on_lc=bool(row["is_solved_on_lc"]),
        last_solved_at=_iso_to_dt(row["last_solved_at"]),
        is_design_problem=bool(row["is_design_problem"]),
        tags=tags,
        updated_at=_require_dt(row["updated_at"]),
    )


def _row_to_skill_rating(row: sqlite3.Row) -> SkillRating:
    return SkillRating(
        topic_slug=row["topic_slug"],
        user_elo=float(row["user_elo"]),
        splits_completed=int(row["splits_completed"]),
        updated_at=_require_dt(row["updated_at"]),
    )


def _row_to_run(row: sqlite3.Row) -> RunRecord:
    return RunRecord(
        run_id=row["run_id"],
        track=row["track"],
        topic_slug=row["topic_slug"],
        target_splits=int(row["target_splits"]),
        started_at=_require_dt(row["started_at"]),
        ended_at=_iso_to_dt(row["ended_at"]),
        total_duration_ms=int(row["total_duration_ms"]) if row["total_duration_ms"] is not None else None,
        status=row["status"],
    )


def _row_to_attempt(row: sqlite3.Row) -> AttemptRecord:
    return AttemptRecord(
        attempt_id=int(row["attempt_id"]),
        split_id=row["split_id"],
        source=row["source"],
        verdict=row["verdict"],
        runtime_ms=int(row["runtime_ms"]) if row["runtime_ms"] is not None else None,
        memory_mb=float(row["memory_mb"]) if row["memory_mb"] is not None else None,
        failing_input=row["failing_input"],
        error_summary=row["error_summary"],
        created_at=_require_dt(row["created_at"]),
    )


def _row_to_split(row: sqlite3.Row, attempts: list[AttemptRecord]) -> SplitRecord:
    return SplitRecord(
        split_id=row["split_id"],
        run_id=row["run_id"],
        split_index=int(row["split_index"]),
        problem_slug=row["problem_slug"],
        problem_title=row["problem_title"] or "",
        problem_elo=float(row["problem_elo"]),
        par_seconds=int(row["par_seconds"]),
        started_at=_require_dt(row["started_at"]),
        ended_at=_iso_to_dt(row["ended_at"]),
        duration_ms=int(row["duration_ms"]) if row["duration_ms"] is not None else None,
        final_status=row["final_status"],
        local_run_count=int(row["local_run_count"]),
        remote_attempt_count=int(row["remote_attempt_count"]),
        selector_reason=row["selector_reason"],
        solution_code=row["solution_code"],
        attempts=attempts,
    )


def _insert_attempt(conn: sqlite3.Connection, attempt: AttemptRecord) -> AttemptRecord:
    cur = conn.execute(
        """
        INSERT INTO attempts (
            split_id, source, verdict, runtime_ms, memory_mb,
            failing_input, error_summary, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            attempt.split_id,
            attempt.source,
            attempt.verdict,
            attempt.runtime_ms,
            attempt.memory_mb,
            attempt.failing_input,
            attempt.error_summary,
            _dt_to_iso(attempt.created_at),
        ),
    )
    return attempt.model_copy(update={"attempt_id": cur.lastrowid})


class ProblemRepository:
    """CRUD and candidate-query operations for problems and topic tags."""

    def __init__(self, db: Database) -> None:
        self.db = db

    def upsert_topic_tags(self, tags: Sequence[TopicTag]) -> int:
        """Insert or update topic tags, returning the count of distinct tags processed."""
        if not tags:
            return 0
        deduped = list({tag.slug: tag for tag in tags}.values())
        with self.db.session() as conn:
            conn.executemany(
                """
                INSERT INTO topic_tags (slug, name)
                VALUES (?, ?)
                ON CONFLICT(slug) DO UPDATE SET name = excluded.name
                """,
                [(tag.slug, tag.name) for tag in deduped],
            )
        return len(deduped)

    def upsert_problems(self, problems: Sequence[Problem]) -> int:
        """Upsert problems, create unknown topic tags, and sync problem_tags."""
        if not problems:
            return 0
        deduped = list({problem.slug: problem for problem in problems}.values())
        all_tag_slugs = [tag for problem in deduped for tag in problem.tags]
        tag_pairs = [(problem.slug, tag) for problem in deduped for tag in problem.tags]

        with self.db.session() as conn:
            conn.executemany(
                """
                INSERT INTO problems (
                    slug, frontend_id, title, difficulty, ac_rate,
                    is_paid_only, zerotrac_elo, effective_elo, is_solved_on_lc,
                    last_solved_at, is_design_problem, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(slug) DO UPDATE SET
                    frontend_id = excluded.frontend_id,
                    title = excluded.title,
                    difficulty = excluded.difficulty,
                    ac_rate = excluded.ac_rate,
                    is_paid_only = excluded.is_paid_only,
                    zerotrac_elo = excluded.zerotrac_elo,
                    effective_elo = excluded.effective_elo,
                    is_solved_on_lc = excluded.is_solved_on_lc,
                    last_solved_at = excluded.last_solved_at,
                    is_design_problem = excluded.is_design_problem,
                    updated_at = excluded.updated_at
                """,
                [
                    (
                        p.slug,
                        p.frontend_id,
                        p.title,
                        p.difficulty,
                        p.ac_rate,
                        int(p.is_paid_only),
                        p.zerotrac_elo,
                        p.effective_elo,
                        int(p.is_solved_on_lc),
                        _dt_to_iso(p.last_solved_at),
                        int(p.is_design_problem),
                        _dt_to_iso(p.updated_at),
                    )
                    for p in deduped
                ],
            )
            _ensure_topic_tag_slugs(conn, all_tag_slugs)
            conn.executemany(
                "DELETE FROM problem_tags WHERE problem_slug = ?",
                [(p.slug,) for p in deduped],
            )
            if tag_pairs:
                conn.executemany(
                    "INSERT OR IGNORE INTO problem_tags (problem_slug, tag_slug) VALUES (?, ?)",
                    tag_pairs,
                )
        return len(deduped)

    def apply_zerotrac_ratings(self, ratings: dict[str, float]) -> int:
        """Update zerotrac_elo and effective_elo for matching problem slugs."""
        if not ratings:
            return 0
        now_iso = _dt_to_iso(utc_now())
        with self.db.session() as conn:
            cur = conn.executemany(
                """
                UPDATE problems
                SET zerotrac_elo = ?,
                    effective_elo = ?,
                    updated_at = ?
                WHERE slug = ?
                """,
                [(elo, elo, now_iso, slug) for slug, elo in ratings.items()],
            )
            return cur.rowcount

    def get_problem(self, slug: str) -> Problem | None:
        """Fetch a single problem by slug with its tags hydrated."""
        with self.db.session() as conn:
            row = conn.execute("SELECT * FROM problems WHERE slug = ?", (slug,)).fetchone()
            if row is None:
                return None
            tag_rows = conn.execute(
                "SELECT tag_slug FROM problem_tags WHERE problem_slug = ? ORDER BY tag_slug ASC",
                (slug,),
            ).fetchall()
        return _row_to_problem(row, [str(tag_row["tag_slug"]) for tag_row in tag_rows])

    def list_topic_tags(self) -> list[tuple[str, str, int]]:
        """List (slug, name, problem_count) ordered by count descending, slug ascending."""
        with self.db.session() as conn:
            rows = conn.execute(
                """
                SELECT tt.slug, tt.name, COUNT(pt.problem_slug) AS problem_count
                FROM topic_tags AS tt
                LEFT JOIN problem_tags AS pt ON pt.tag_slug = tt.slug
                GROUP BY tt.slug, tt.name
                ORDER BY problem_count DESC, tt.slug ASC
                """
            ).fetchall()
        return [(str(row["slug"]), str(row["name"]), int(row["problem_count"])) for row in rows]

    def get_recently_skipped_slugs(self, days: int = 7) -> set[str]:
        """Return problem slugs whose latest split was skipped within the given days."""
        if days <= 0:
            return set()
        cutoff_iso = _dt_to_iso(utc_now() - timedelta(days=days))
        with self.db.session() as conn:
            rows = conn.execute(
                f"{_RECENTLY_SKIPPED_CTE} SELECT problem_slug FROM recently_skipped",
                (cutoff_iso,),
            ).fetchall()
        return {str(row["problem_slug"]) for row in rows}

    def query_candidates(
        self,
        topic_slug: str,
        min_elo: float,
        max_elo: float,
        exclude_slugs: set[str] | None = None,
        include_solved: bool = False,
        skip_cooldown_days: int = 7,
    ) -> list[Problem]:
        """Query eligible problems matching topic, Elo window, solved state, and skip cooldown."""
        cte_sql = ""
        cte_params: list[object] = []
        where_clauses = [
            "pt.tag_slug = ?",
            "p.is_paid_only = 0",
            "p.effective_elo BETWEEN ? AND ?",
        ]
        where_params: list[object] = [topic_slug, min_elo, max_elo]

        if not include_solved:
            where_clauses.append("p.is_solved_on_lc = 0")

        if skip_cooldown_days > 0:
            cte_sql = _RECENTLY_SKIPPED_CTE
            cte_params.append(_dt_to_iso(utc_now() - timedelta(days=skip_cooldown_days)))
            where_clauses.append("p.slug NOT IN (SELECT problem_slug FROM recently_skipped)")

        sql = f"""
            {cte_sql}
            SELECT p.*
            FROM problems AS p
            JOIN problem_tags AS pt ON pt.problem_slug = p.slug
            WHERE {' AND '.join(where_clauses)}
            ORDER BY p.effective_elo ASC, p.frontend_id ASC, p.slug ASC
        """

        excluded = exclude_slugs or set()
        with self.db.session() as conn:
            rows = conn.execute(sql, (*cte_params, *where_params)).fetchall()
            filtered_rows = [row for row in rows if row["slug"] not in excluded]
            if not filtered_rows:
                return []

            tags_by_slug: dict[str, list[str]] = {str(row["slug"]): [] for row in filtered_rows}
            tag_rows = conn.execute(
                """
                SELECT pt_all.problem_slug, pt_all.tag_slug
                FROM problem_tags AS pt_all
                JOIN problem_tags AS pt_topic ON pt_topic.problem_slug = pt_all.problem_slug
                WHERE pt_topic.tag_slug = ?
                ORDER BY pt_all.problem_slug ASC, pt_all.tag_slug ASC
                """,
                (topic_slug,),
            ).fetchall()
            for tag_row in tag_rows:
                slug = str(tag_row["problem_slug"])
                if slug in tags_by_slug:
                    tags_by_slug[slug].append(str(tag_row["tag_slug"]))

        return [_row_to_problem(row, tags_by_slug[str(row["slug"])]) for row in filtered_rows]


class SkillRepository:
    """CRUD operations for per-topic user Elo ratings."""

    def __init__(self, db: Database) -> None:
        self.db = db

    def get_or_create_rating(self, topic_slug: str, default_elo: float = 1350.0) -> SkillRating:
        """Fetch a topic's skill rating, creating the tag and rating row if absent."""
        now_iso = _dt_to_iso(utc_now())
        with self.db.session() as conn:
            _ensure_topic_tag_slugs(conn, [topic_slug])
            conn.execute(
                """
                INSERT OR IGNORE INTO skill_ratings (topic_slug, user_elo, splits_completed, updated_at)
                VALUES (?, ?, 0, ?)
                """,
                (topic_slug, default_elo, now_iso),
            )
            row = conn.execute(
                "SELECT * FROM skill_ratings WHERE topic_slug = ?",
                (topic_slug,),
            ).fetchone()
        assert row is not None
        return _row_to_skill_rating(row)

    def update_rating(
        self,
        topic_slug: str,
        new_elo: float,
        increment_splits: bool = True,
    ) -> SkillRating:
        """Update or insert a topic's Elo rating, optionally incrementing splits_completed."""
        now_iso = _dt_to_iso(utc_now())
        delta = 1 if increment_splits else 0
        with self.db.session() as conn:
            _ensure_topic_tag_slugs(conn, [topic_slug])
            conn.execute(
                """
                INSERT INTO skill_ratings (topic_slug, user_elo, splits_completed, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(topic_slug) DO UPDATE SET
                    user_elo = excluded.user_elo,
                    splits_completed = skill_ratings.splits_completed + excluded.splits_completed,
                    updated_at = excluded.updated_at
                """,
                (topic_slug, new_elo, delta, now_iso),
            )
            row = conn.execute(
                "SELECT * FROM skill_ratings WHERE topic_slug = ?",
                (topic_slug,),
            ).fetchone()
        assert row is not None
        return _row_to_skill_rating(row)

    def list_ratings(self) -> list[SkillRating]:
        """Return all topic skill ratings ordered by Elo descending, then slug ascending."""
        with self.db.session() as conn:
            rows = conn.execute(
                "SELECT * FROM skill_ratings ORDER BY user_elo DESC, topic_slug ASC"
            ).fetchall()
        return [_row_to_skill_rating(row) for row in rows]


class RunRepository:
    """Persistence for speedrun sessions, splits, and local/remote attempts."""

    def __init__(self, db: Database) -> None:
        self.db = db

    def create_run(self, run: RunRecord) -> RunRecord:
        """Insert a new run record."""
        with self.db.session() as conn:
            conn.execute(
                """
                INSERT INTO runs (
                    run_id, track, topic_slug, target_splits,
                    started_at, ended_at, total_duration_ms, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    run.run_id,
                    run.track,
                    run.topic_slug,
                    run.target_splits,
                    _dt_to_iso(run.started_at),
                    _dt_to_iso(run.ended_at),
                    run.total_duration_ms,
                    run.status,
                ),
            )
        return run

    def get_run(self, run_id: str) -> RunRecord | None:
        """Fetch a run record by run_id."""
        with self.db.session() as conn:
            row = conn.execute("SELECT * FROM runs WHERE run_id = ?", (run_id,)).fetchone()
        if row is None:
            return None
        return _row_to_run(row)

    def complete_run(
        self,
        run_id: str,
        status: RunStatus,
        total_duration_ms: int,
        ended_at: datetime | None = None,
    ) -> None:
        """Finalize a run's status, total duration, and completion timestamp."""
        resolved_ended = ended_at if ended_at is not None else utc_now()
        with self.db.session() as conn:
            conn.execute(
                """
                UPDATE runs
                SET status = ?,
                    total_duration_ms = ?,
                    ended_at = ?
                WHERE run_id = ?
                """,
                (status, total_duration_ms, _dt_to_iso(resolved_ended), run_id),
            )

    def create_split(self, split: SplitRecord) -> SplitRecord:
        """Insert a new split record (and any initial attempts if supplied)."""
        with self.db.session() as conn:
            conn.execute(
                """
                INSERT INTO splits (
                    split_id, run_id, split_index, problem_slug, problem_elo,
                    par_seconds, started_at, ended_at, duration_ms, final_status,
                    local_run_count, remote_attempt_count, selector_reason, solution_code
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    split.split_id,
                    split.run_id,
                    split.split_index,
                    split.problem_slug,
                    split.problem_elo,
                    split.par_seconds,
                    _dt_to_iso(split.started_at),
                    _dt_to_iso(split.ended_at),
                    split.duration_ms,
                    split.final_status,
                    split.local_run_count,
                    split.remote_attempt_count,
                    split.selector_reason,
                    split.solution_code,
                ),
            )
            hydrated_attempts = [_insert_attempt(conn, attempt) for attempt in split.attempts]
        if hydrated_attempts:
            return split.model_copy(update={"attempts": hydrated_attempts})
        return split

    def finish_split(
        self,
        split_id: str,
        final_status: SplitFinalStatus,
        duration_ms: int,
        solution_code: str | None = None,
        ended_at: datetime | None = None,
    ) -> None:
        """Mark a split finished with its final status, duration, and optional solution code."""
        resolved_ended = ended_at if ended_at is not None else utc_now()
        with self.db.session() as conn:
            conn.execute(
                """
                UPDATE splits
                SET final_status = ?,
                    duration_ms = ?,
                    solution_code = COALESCE(?, solution_code),
                    ended_at = ?
                WHERE split_id = ?
                """,
                (final_status, duration_ms, solution_code, _dt_to_iso(resolved_ended), split_id),
            )

    def increment_split_counts(
        self,
        split_id: str,
        local_delta: int = 0,
        remote_delta: int = 0,
    ) -> None:
        """Increment local_run_count and/or remote_attempt_count on a split."""
        with self.db.session() as conn:
            conn.execute(
                """
                UPDATE splits
                SET local_run_count = local_run_count + ?,
                    remote_attempt_count = remote_attempt_count + ?
                WHERE split_id = ?
                """,
                (local_delta, remote_delta, split_id),
            )

    def record_attempt(self, attempt: AttemptRecord) -> AttemptRecord:
        """Persist a local or remote attempt and return it with assigned attempt_id."""
        with self.db.session() as conn:
            return _insert_attempt(conn, attempt)

    def list_splits_for_run(self, run_id: str) -> list[SplitRecord]:
        """List splits for a run ordered by split_index, with attempts hydrated."""
        with self.db.session() as conn:
            split_rows = conn.execute(
                """
                SELECT
                    s.*,
                    COALESCE(p.title, '') AS problem_title
                FROM splits AS s
                LEFT JOIN problems AS p ON p.slug = s.problem_slug
                WHERE s.run_id = ?
                ORDER BY s.split_index ASC
                """,
                (run_id,),
            ).fetchall()
            if not split_rows:
                return []

            attempt_rows = conn.execute(
                """
                SELECT a.*
                FROM attempts AS a
                JOIN splits AS s ON s.split_id = a.split_id
                WHERE s.run_id = ?
                ORDER BY a.created_at ASC, a.attempt_id ASC
                """,
                (run_id,),
            ).fetchall()

        attempts_by_split: dict[str, list[AttemptRecord]] = {}
        for row in attempt_rows:
            attempt = _row_to_attempt(row)
            attempts_by_split.setdefault(attempt.split_id, []).append(attempt)

        return [
            _row_to_split(row, attempts_by_split.get(str(row["split_id"]), []))
            for row in split_rows
        ]

    def list_recent_runs(self, limit: int = 20) -> list[RunRecord]:
        """Return recent runs ordered newest first."""
        if limit <= 0:
            return []
        with self.db.session() as conn:
            rows = conn.execute(
                """
                SELECT *
                FROM runs
                ORDER BY unixepoch(started_at, 'subsec') DESC, rowid DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [_row_to_run(row) for row in rows]

    def get_topic_best_run_ms(self, topic_slug: str, target_splits: int) -> int | None:
        """Return the minimum total_duration_ms among completed runs for topic and target_splits."""
        with self.db.session() as conn:
            row = conn.execute(
                """
                SELECT MIN(total_duration_ms) AS best_ms
                FROM runs
                WHERE topic_slug = ?
                  AND target_splits = ?
                  AND status = 'completed'
                  AND total_duration_ms IS NOT NULL
                """,
                (topic_slug, target_splits),
            ).fetchone()
        if row is None or row["best_ms"] is None:
            return None
        return int(row["best_ms"])
