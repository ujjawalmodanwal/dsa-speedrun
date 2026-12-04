"""SQLite database connection management and schema initialization."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from speedrun.config import SpeedrunSettings, load_settings

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS problems (
    slug TEXT PRIMARY KEY,
    frontend_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    difficulty TEXT NOT NULL CHECK (difficulty IN ('Easy', 'Medium', 'Hard')),
    ac_rate REAL NOT NULL,
    is_paid_only INTEGER NOT NULL DEFAULT 0,
    zerotrac_elo REAL,
    effective_elo REAL NOT NULL,
    is_solved_on_lc INTEGER NOT NULL DEFAULT 0,
    last_solved_at TEXT,
    is_design_problem INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS topic_tags (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS problem_tags (
    problem_slug TEXT NOT NULL REFERENCES problems(slug) ON DELETE CASCADE,
    tag_slug TEXT NOT NULL REFERENCES topic_tags(slug) ON DELETE CASCADE,
    PRIMARY KEY (problem_slug, tag_slug)
);

CREATE TABLE IF NOT EXISTS skill_ratings (
    topic_slug TEXT PRIMARY KEY REFERENCES topic_tags(slug),
    user_elo REAL NOT NULL DEFAULT 1350.0,
    splits_completed INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
    run_id TEXT PRIMARY KEY,
    track TEXT NOT NULL DEFAULT 'dsa',
    topic_slug TEXT NOT NULL,
    target_splits INTEGER NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    total_duration_ms INTEGER,
    status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'abandoned'))
);

CREATE TABLE IF NOT EXISTS splits (
    split_id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
    split_index INTEGER NOT NULL,
    problem_slug TEXT NOT NULL REFERENCES problems(slug),
    problem_elo REAL NOT NULL,
    par_seconds INTEGER NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    duration_ms INTEGER,
    final_status TEXT CHECK (final_status IN ('accepted', 'skipped', 'abandoned')),
    local_run_count INTEGER NOT NULL DEFAULT 0,
    remote_attempt_count INTEGER NOT NULL DEFAULT 0,
    selector_reason TEXT,
    solution_code TEXT
);

CREATE TABLE IF NOT EXISTS attempts (
    attempt_id INTEGER PRIMARY KEY AUTOINCREMENT,
    split_id TEXT NOT NULL REFERENCES splits(split_id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('local', 'remote')),
    verdict TEXT NOT NULL,
    runtime_ms INTEGER,
    memory_mb REAL,
    failing_input TEXT,
    error_summary TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_problem_tags_tag ON problem_tags(tag_slug);
CREATE INDEX IF NOT EXISTS idx_problems_elo ON problems(effective_elo);
"""


class Database:
    """Manages SQLite connections, PRAGMAs, transactions, and DDL schema."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)

    @classmethod
    def from_settings(cls, settings: SpeedrunSettings | None = None) -> Database:
        """Construct a Database using resolved SpeedrunSettings."""
        resolved = settings or load_settings()
        return cls(resolved.resolved_db_path)

    def connect(self) -> sqlite3.Connection:
        """Open a SQLite connection configured with WAL mode and foreign keys."""
        if str(self.db_path) != ":memory:":
            self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        return conn

    @contextmanager
    def session(self) -> Iterator[sqlite3.Connection]:
        """Provide a transactional SQLite session that commits or rolls back."""
        conn = self.connect()
        try:
            yield conn
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init_schema(self) -> None:
        """Initialize database tables and indexes idempotently."""
        with self.session() as conn:
            conn.executescript(SCHEMA_SQL)
