"""Phase 4 Run & Split lifecycle state machine for DSA Speedrun."""

from __future__ import annotations

import time
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Literal

from speedrun.core.interfaces import (
    ChallengeProvider,
    ProgressionPolicy,
    SplitEvaluator,
)
from speedrun.core.models import (
    AttemptRecord,
    ChallengeSpec,
    LocalEvalResult,
    RemoteVerdict,
    RunContext,
    RunRecord,
    RunState,
    RunStatus,
    SelectionDecision,
    SplitFinalStatus,
    SplitRecord,
    Telemetry,
    utc_now,
)
from speedrun.curation.fallback_elo import (
    compute_split_score,
    compute_target_window,
    update_user_elo,
)
from speedrun.curation.shortlist import build_shortlist
from speedrun.storage.repositories import (
    ProblemRepository,
    RunRepository,
    SkillRepository,
)


def _extract_local_failure_details(result: LocalEvalResult) -> tuple[str | None, str | None]:
    """Extract failing input preview and concise error summary from a failed LocalEvalResult."""
    failed_cases = [case for case in result.cases if case.status in ("FAIL", "TLE", "RTE")]
    failing_input = (failed_cases[0].input_preview or None) if failed_cases else None

    if result.compile_error:
        return failing_input, result.compile_error
    if failed_cases:
        first_fail = failed_cases[0]
        if first_fail.error:
            return failing_input, first_fail.error
        return (
            failing_input,
            f"Case {first_fail.case_index}: expected {first_fail.expected}, got {first_fail.actual}",
        )
    stderr = result.stderr.strip()
    if stderr:
        return failing_input, stderr
    if result.total > 0:
        return failing_input, f"Passed {result.passed}/{result.total} local test cases"
    return failing_input, None


class SpeedrunStateMachine:
    """Orchestrates speedrun sessions, adaptive split transitions, and Elo updates."""

    def __init__(
        self,
        challenge_provider: ChallengeProvider,
        split_evaluator: SplitEvaluator,
        progression_policy: ProgressionPolicy,
        problem_repo: ProblemRepository,
        skill_repo: SkillRepository,
        run_repo: RunRepository,
        workspaces_dir: Path,
        track: str = "dsa",
        default_elo: float = 1350.0,
        pause_timer_on_submit: bool = False,
        clock: Callable[[], float] = time.monotonic,
        on_state_change: Callable[[RunState], None] | None = None,
    ) -> None:
        self.challenge_provider = challenge_provider
        self.split_evaluator = split_evaluator
        self.progression_policy = progression_policy
        self.problem_repo = problem_repo
        self.skill_repo = skill_repo
        self.run_repo = run_repo
        self.workspaces_dir = Path(workspaces_dir)
        self.track = track
        self.default_elo = default_elo
        self.pause_timer_on_submit = pause_timer_on_submit
        self.clock = clock
        self.on_state_change = on_state_change

        self._state: RunState = "IDLE"
        self.run: RunRecord | None = None
        self.current_split: SplitRecord | None = None
        self.current_spec: ChallengeSpec | None = None
        self.current_decision: SelectionDecision | None = None
        self.workspace_file: Path | None = None
        self.prior_splits: list[SplitRecord] = []
        self.user_elo_before: float = default_elo
        self.user_elo: float = default_elo
        self.include_solved: bool = False
        self.seed: int | None = None

        self._split_accumulated_seconds: float = 0.0
        self._split_segment_started_at: float | None = None

    @property
    def state(self) -> RunState:
        """Return the current run lifecycle state."""
        return self._state

    def _set_state(self, new_state: RunState) -> None:
        if new_state != self._state:
            self._state = new_state
            if self.on_state_change is not None:
                self.on_state_change(new_state)

    def _start_split_clock(self) -> None:
        self._split_accumulated_seconds = 0.0
        self._split_segment_started_at = self.clock()

    def _pause_split_clock(self) -> None:
        if self._split_segment_started_at is not None:
            self._split_accumulated_seconds += max(0.0, self.clock() - self._split_segment_started_at)
            self._split_segment_started_at = None

    def _resume_split_clock(self) -> None:
        if self._split_segment_started_at is None:
            self._split_segment_started_at = self.clock()

    def _clear_active_split(self) -> None:
        self.current_split = None
        self.current_spec = None
        self.current_decision = None
        self.workspace_file = None
        self._split_accumulated_seconds = 0.0
        self._split_segment_started_at = None

    def split_elapsed_seconds(self) -> float:
        """Return active coding seconds elapsed for the current split."""
        if self.current_split is None:
            return 0.0
        if self._split_segment_started_at is not None:
            delta = max(0.0, self.clock() - self._split_segment_started_at)
            return self._split_accumulated_seconds + delta
        return self._split_accumulated_seconds

    async def start_run(
        self,
        topic_slug: str,
        target_splits: int = 3,
        include_solved: bool = False,
        seed: int | None = None,
    ) -> RunRecord:
        """Initialize and persist a new speedrun session for the given topic."""
        if target_splits < 1:
            raise ValueError("target_splits must be at least 1")
        if self._state not in ("IDLE", "COMPLETED") or (
            self.run is not None and self.run.status == "in_progress"
        ):
            raise RuntimeError(f"Cannot start a new run while in state {self._state!r}")

        rating = self.skill_repo.get_or_create_rating(topic_slug, self.default_elo)
        self.user_elo_before = rating.user_elo
        self.user_elo = rating.user_elo
        self.include_solved = include_solved
        self.seed = seed
        self.prior_splits = []
        self._clear_active_split()

        run = RunRecord(
            run_id=uuid.uuid4().hex,
            track=self.track,
            topic_slug=topic_slug,
            target_splits=target_splits,
        )
        self.run = self.run_repo.create_run(run)
        self._set_state("IDLE")
        return self.run

    async def start_next_split(self) -> tuple[SplitRecord, ChallengeSpec, SelectionDecision]:
        """Select, fetch, and initialize the workspace and DB split for the next challenge."""
        if self.run is None or self.run.status != "in_progress":
            raise RuntimeError("No active run in progress. Call start_run() first.")
        if self._state not in ("IDLE", "SELECTING"):
            raise RuntimeError(f"Cannot start next split while in state {self._state!r}")
        if self.current_split is not None:
            raise RuntimeError("An active split is already in progress.")
        if len(self.prior_splits) >= self.run.target_splits:
            raise RuntimeError("Target split count has already been reached.")

        self._set_state("SELECTING")
        target_window = compute_target_window(self.user_elo_before, self.prior_splits)
        candidates = build_shortlist(
            self.problem_repo,
            self.run.topic_slug,
            target_window,
            exclude_slugs={split.problem_slug for split in self.prior_splits},
            include_solved=self.include_solved,
            seed=self.seed,
        )
        if not candidates:
            raise RuntimeError(
                f"No eligible problems available for topic {self.run.topic_slug!r}"
            )

        context = RunContext(
            run_id=self.run.run_id,
            track=self.track,
            topic_slug=self.run.topic_slug,
            split_index=len(self.prior_splits) + 1,
            target_splits=self.run.target_splits,
            user_topic_elo=self.user_elo,
            target_elo_window=target_window,
            prior_splits=list(self.prior_splits),
        )
        decision = await self.progression_policy.select_next(context, candidates)
        self.current_decision = decision
        self._set_state("FETCHING")
        return await self._complete_fetch(decision)

    async def retry_fetch(self) -> tuple[SplitRecord, ChallengeSpec, SelectionDecision]:
        """Retry fetching the pending selected challenge and enter CODING on success."""
        if (
            self.run is None
            or self.run.status != "in_progress"
            or self._state != "FETCHING"
            or self.current_decision is None
        ):
            raise RuntimeError("No pending challenge fetch to retry.")
        return await self._complete_fetch(self.current_decision)

    async def _complete_fetch(
        self,
        decision: SelectionDecision,
    ) -> tuple[SplitRecord, ChallengeSpec, SelectionDecision]:
        assert self.run is not None
        spec = await self.challenge_provider.fetch_challenge(decision.selected_slug)

        run_workspace = self.workspaces_dir / self.run.run_id
        run_workspace.mkdir(parents=True, exist_ok=True)
        workspace_file = run_workspace / f"{spec.challenge_id}.py"
        workspace_file.write_text(spec.starter_code, encoding="utf-8")

        split = SplitRecord(
            split_id=uuid.uuid4().hex,
            run_id=self.run.run_id,
            split_index=len(self.prior_splits) + 1,
            problem_slug=spec.challenge_id,
            problem_title=spec.title,
            problem_elo=spec.effective_elo,
            par_seconds=decision.par_seconds,
            selector_reason=decision.focus_note,
        )
        persisted_split = self.run_repo.create_split(split)

        self.current_spec = spec
        self.current_split = persisted_split
        self.workspace_file = workspace_file
        self._start_split_clock()
        self._set_state("CODING")
        return persisted_split, spec, decision

    async def run_local_tests(self, code: str) -> LocalEvalResult:
        """Write code to workspace, run local sample checks, and record the local attempt."""
        if (
            self.current_split is None
            or self.current_spec is None
            or self.workspace_file is None
            or self._state != "CODING"
        ):
            raise RuntimeError(f"Cannot run local tests while in state {self._state!r}")

        self._set_state("LOCAL_TESTING")
        try:
            self.workspace_file.parent.mkdir(parents=True, exist_ok=True)
            self.workspace_file.write_text(code, encoding="utf-8")
            result = await self.split_evaluator.run_local_checks(code, self.current_spec)
        except BaseException:
            self._set_state("CODING")
            raise

        verdict = "AC" if result.all_passed else ("TLE" if result.timed_out else "WA")
        failing_input, error_summary = (
            (None, None) if result.all_passed else _extract_local_failure_details(result)
        )
        attempt = AttemptRecord(
            split_id=self.current_split.split_id,
            source="local",
            verdict=verdict,
            runtime_ms=result.elapsed_ms,
            failing_input=failing_input,
            error_summary=error_summary,
        )
        persisted_attempt = self.run_repo.record_attempt(attempt)
        self.run_repo.increment_split_counts(self.current_split.split_id, local_delta=1)
        self.current_split.local_run_count += 1
        self.current_split.attempts.append(persisted_attempt)

        self._set_state("CODING")
        return result

    async def prepare_submit(self, code: str) -> None:
        """Write solution to workspace, invoke submission prep, and enter AWAITING_VERDICT."""
        if (
            self.current_split is None
            or self.current_spec is None
            or self.workspace_file is None
            or self._state not in ("CODING", "AWAITING_VERDICT")
        ):
            raise RuntimeError(f"Cannot prepare submission while in state {self._state!r}")

        self.workspace_file.parent.mkdir(parents=True, exist_ok=True)
        self.workspace_file.write_text(code, encoding="utf-8")
        await self.split_evaluator.prepare_submission(code, self.current_spec)

        if self.pause_timer_on_submit:
            self._pause_split_clock()
        self._set_state("AWAITING_VERDICT")

    async def handle_remote_verdict(self, verdict: RemoteVerdict, code: str = "") -> str:
        """Process a remote submission verdict for the active split."""
        if self.current_split is None or verdict.slug != self.current_split.problem_slug:
            return "ignored"
        if self.run is None:
            return "ignored"

        self._set_state("VERDICT_RECEIVED")

        attempt = AttemptRecord(
            split_id=self.current_split.split_id,
            source="remote",
            verdict=verdict.verdict,
            runtime_ms=verdict.runtime_ms,
            memory_mb=verdict.memory_mb,
            failing_input=verdict.last_testcase,
            error_summary=verdict.error_summary,
        )
        persisted_attempt = self.run_repo.record_attempt(attempt)
        self.run_repo.increment_split_counts(self.current_split.split_id, remote_delta=1)
        self.current_split.remote_attempt_count += 1
        self.current_split.attempts.append(persisted_attempt)

        if verdict.verdict == "AC":
            return self._finalize_split("accepted", code, increment_splits=True)

        self._resume_split_clock()
        self._set_state("CODING")
        return "retry"

    async def skip_split(self, code: str = "") -> str:
        """Skip the active split, apply skip Elo penalty, and advance or complete the run."""
        if (
            self.run is None
            or self.current_split is None
            or self._state not in ("CODING", "AWAITING_VERDICT")
        ):
            raise RuntimeError(f"Cannot skip split while in state {self._state!r}")
        return self._finalize_split("skipped", code, increment_splits=False)

    async def abandon_run(self, code: str = "") -> None:
        """Abandon any active unfinished split and mark the run abandoned in storage."""
        if self.run is None or self.run.status != "in_progress":
            return

        if self.current_split is not None:
            self._finish_split_record("abandoned", code)
        else:
            self._clear_active_split()

        self._complete_run("abandoned")
        self._set_state("IDLE")

    def _finish_split_record(self, final_status: SplitFinalStatus, code: str) -> SplitRecord:
        assert self.current_split is not None
        self._pause_split_clock()
        duration_ms = round(self.split_elapsed_seconds() * 1000)
        ended_at = utc_now()

        split = self.current_split
        self.run_repo.finish_split(
            split.split_id,
            final_status,
            duration_ms,
            solution_code=code,
            ended_at=ended_at,
        )
        split.final_status = final_status
        split.duration_ms = duration_ms
        split.solution_code = code
        split.ended_at = ended_at
        self.prior_splits.append(split)
        self._clear_active_split()
        return split

    def _complete_run(self, status: RunStatus) -> None:
        assert self.run is not None
        total_duration_ms = sum(split.duration_ms or 0 for split in self.prior_splits)
        ended_at = utc_now()
        self.run_repo.complete_run(
            self.run.run_id,
            status,
            total_duration_ms,
            ended_at=ended_at,
        )
        self.run = self.run.model_copy(
            update={
                "status": status,
                "total_duration_ms": total_duration_ms,
                "ended_at": ended_at,
            }
        )

    def _finalize_split(
        self,
        final_status: Literal["accepted", "skipped"],
        code: str,
        *,
        increment_splits: bool,
    ) -> str:
        assert self.run is not None
        completed_split = self._finish_split_record(final_status, code)

        score = compute_split_score(completed_split)
        self.user_elo = update_user_elo(self.user_elo, completed_split.problem_elo, score)
        self.skill_repo.update_rating(
            self.run.topic_slug,
            self.user_elo,
            increment_splits=increment_splits,
        )

        if len(self.prior_splits) >= self.run.target_splits:
            self._complete_run("completed")
            self._set_state("COMPLETED")
            return "completed"

        self._set_state("SELECTING")
        return final_status

    def build_telemetry(self) -> Telemetry:
        """Build a Telemetry summary for the current or completed run."""
        if self.run is None:
            raise RuntimeError("No run started.")

        if self.run.total_duration_ms is not None:
            total_duration_ms = self.run.total_duration_ms
        else:
            total_duration_ms = sum(split.duration_ms or 0 for split in self.prior_splits)
            if self.current_split is not None:
                total_duration_ms += round(self.split_elapsed_seconds() * 1000)

        return Telemetry(
            run_id=self.run.run_id,
            topic_slug=self.run.topic_slug,
            user_elo_before=self.user_elo_before,
            user_elo_after=self.user_elo,
            total_duration_ms=total_duration_ms,
            splits_completed=sum(
                1 for split in self.prior_splits if split.final_status == "accepted"
            ),
            splits_skipped=sum(
                1 for split in self.prior_splits if split.final_status == "skipped"
            ),
            splits=list(self.prior_splits),
        )
