"""Pydantic domain models for DSA Speedrun."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field

Difficulty = Literal["Easy", "Medium", "Hard"]
VerdictCode = Literal["AC", "WA", "TLE", "MLE", "RTE", "CE", "SKIPPED", "ERROR"]
RunStatus = Literal["in_progress", "completed", "abandoned"]
SplitFinalStatus = Literal["accepted", "skipped", "abandoned"]
RunState = Literal[
    "IDLE",
    "SELECTING",
    "FETCHING",
    "CODING",
    "LOCAL_TESTING",
    "AWAITING_VERDICT",
    "VERDICT_RECEIVED",
    "COMPLETED",
]


def utc_now() -> datetime:
    """Return timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


class TopicTag(BaseModel):
    slug: str
    name: str


class Problem(BaseModel):
    slug: str
    frontend_id: int
    title: str
    difficulty: Difficulty
    ac_rate: float
    is_paid_only: bool = False
    zerotrac_elo: float | None = None
    effective_elo: float
    is_solved_on_lc: bool = False
    last_solved_at: datetime | None = None
    is_design_problem: bool = False
    tags: list[str] = Field(default_factory=list)
    updated_at: datetime = Field(default_factory=utc_now)


class SampleCase(BaseModel):
    case_index: int
    raw_input: str
    args: list[Any] = Field(default_factory=list)
    expected_raw: str | None = None
    expected_value: Any = None
    output_verification: Literal["exact", "manual"] = "exact"


class ChallengeSpec(BaseModel):
    challenge_id: str
    track: str = "dsa"
    frontend_id: int = 0
    title: str
    difficulty: Difficulty = "Medium"
    effective_elo: float = 1500.0
    ac_rate: float = 50.0
    tags: list[str] = Field(default_factory=list)
    prompt_html: str = ""
    prompt_markdown: str = ""
    starter_code: str = ""
    meta_data: dict[str, Any] = Field(default_factory=dict)
    example_testcase_list: list[str] = Field(default_factory=list)
    sample_cases: list[SampleCase] = Field(default_factory=list)
    is_design_problem: bool = False
    url: str = ""


class CaseEvalResult(BaseModel):
    case_index: int
    status: Literal["PASS", "FAIL", "TLE", "RTE", "MANUAL"]
    input_preview: str = ""
    expected: str | None = None
    actual: str | None = None
    stdout: str = ""
    error: str | None = None
    elapsed_ms: int = 0


class LocalEvalResult(BaseModel):
    passed: int = 0
    total: int = 0
    all_passed: bool = False
    elapsed_ms: int = 0
    cases: list[CaseEvalResult] = Field(default_factory=list)
    stdout: str = ""
    stderr: str = ""
    timed_out: bool = False
    compile_error: str | None = None


class RemoteVerdict(BaseModel):
    slug: str
    submission_id: str | None = None
    status_msg: str
    verdict: VerdictCode
    runtime_ms: int | None = None
    memory_mb: float | None = None
    last_testcase: str | None = None
    expected_output: str | None = None
    code_output: str | None = None
    error_summary: str | None = None
    received_at: datetime = Field(default_factory=utc_now)


class AttemptRecord(BaseModel):
    attempt_id: int | None = None
    split_id: str
    source: Literal["local", "remote"]
    verdict: str
    runtime_ms: int | None = None
    memory_mb: float | None = None
    failing_input: str | None = None
    error_summary: str | None = None
    created_at: datetime = Field(default_factory=utc_now)


class SplitRecord(BaseModel):
    split_id: str
    run_id: str
    split_index: int
    problem_slug: str
    problem_title: str = ""
    problem_elo: float
    par_seconds: int
    started_at: datetime = Field(default_factory=utc_now)
    ended_at: datetime | None = None
    duration_ms: int | None = None
    final_status: SplitFinalStatus | None = None
    local_run_count: int = 0
    remote_attempt_count: int = 0
    selector_reason: str | None = None
    solution_code: str | None = None
    attempts: list[AttemptRecord] = Field(default_factory=list)


class RunRecord(BaseModel):
    run_id: str
    track: str = "dsa"
    topic_slug: str
    target_splits: int
    started_at: datetime = Field(default_factory=utc_now)
    ended_at: datetime | None = None
    total_duration_ms: int | None = None
    status: RunStatus = "in_progress"


class SkillRating(BaseModel):
    topic_slug: str
    user_elo: float = 1350.0
    splits_completed: int = 0
    updated_at: datetime = Field(default_factory=utc_now)


class RunContext(BaseModel):
    run_id: str
    track: str = "dsa"
    topic_slug: str
    split_index: int
    target_splits: int
    user_topic_elo: float
    target_elo_window: tuple[float, float]
    prior_splits: list[SplitRecord] = Field(default_factory=list)


class SelectionDecision(BaseModel):
    selected_slug: str
    target_action: Literal["step_up", "hold_and_reinforce", "step_down"]
    par_seconds: int = Field(ge=300, le=3600)
    focus_note: str = Field(max_length=160)


class Telemetry(BaseModel):
    run_id: str
    topic_slug: str
    user_elo_before: float
    user_elo_after: float
    total_duration_ms: int
    splits_completed: int
    splits_skipped: int
    splits: list[SplitRecord] = Field(default_factory=list)
