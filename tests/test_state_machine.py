"""Unit tests for the Phase 4 Run & Split lifecycle state machine."""

from __future__ import annotations

import ast
from collections.abc import Sequence
from pathlib import Path

import pytest

from speedrun.core.interfaces import (
    ChallengeProvider,
    ProgressionPolicy,
    SplitEvaluator,
)
from speedrun.core.models import (
    CaseEvalResult,
    ChallengeSpec,
    LocalEvalResult,
    Problem,
    RemoteVerdict,
    RunContext,
    RunState,
    SelectionDecision,
)
from speedrun.core.state_machine import SpeedrunStateMachine
from speedrun.curation.fallback_elo import update_user_elo
from speedrun.storage import (
    Database,
    ProblemRepository,
    RunRepository,
    SkillRepository,
)


class FakeClock:
    """Deterministic monotonic clock for testing split durations."""

    def __init__(self, initial: float = 100.0) -> None:
        self.now = initial

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> float:
        self.now += seconds
        return self.now


class FakeChallengeProvider(ChallengeProvider):
    """In-memory ChallengeProvider with optional scripted transient failures."""

    def __init__(
        self,
        specs: dict[str, ChallengeSpec],
        transient_failures: dict[str, int] | None = None,
    ) -> None:
        self.specs = specs
        self.transient_failures = dict(transient_failures or {})
        self.fetch_calls: list[str] = []

    async def fetch_challenge(self, challenge_id: str) -> ChallengeSpec:
        self.fetch_calls.append(challenge_id)
        remaining = self.transient_failures.get(challenge_id, 0)
        if remaining > 0:
            self.transient_failures[challenge_id] = remaining - 1
            raise RuntimeError(f"Transient fetch error for {challenge_id}")
        if challenge_id not in self.specs:
            raise KeyError(f"Unknown challenge: {challenge_id}")
        return self.specs[challenge_id]


class FakeSplitEvaluator(SplitEvaluator):
    """In-memory SplitEvaluator returning deterministic LocalEvalResult objects."""

    def __init__(self) -> None:
        self.local_calls: list[tuple[str, str]] = []
        self.prepared_submissions: list[tuple[str, str]] = []
        self.next_local_result: LocalEvalResult | None = None

    async def run_local_checks(self, code: str, spec: ChallengeSpec) -> LocalEvalResult:
        self.local_calls.append((code, spec.challenge_id))
        if self.next_local_result is not None:
            result = self.next_local_result
            self.next_local_result = None
            return result
        if "BUG" in code:
            return LocalEvalResult(
                passed=0,
                total=2,
                all_passed=False,
                elapsed_ms=12,
                cases=[
                    CaseEvalResult(
                        case_index=0,
                        status="FAIL",
                        input_preview="nums = [1, 12, -5, -6, 50, 3], k = 4",
                        expected="12.75",
                        actual="0.0",
                    )
                ],
            )
        return LocalEvalResult(
            passed=2,
            total=2,
            all_passed=True,
            elapsed_ms=15,
            cases=[
                CaseEvalResult(case_index=0, status="PASS"),
                CaseEvalResult(case_index=1, status="PASS"),
            ],
        )

    async def prepare_submission(self, code: str, spec: ChallengeSpec) -> None:
        self.prepared_submissions.append((code, spec.challenge_id))


class ScriptedProgressionPolicy(ProgressionPolicy):
    """Deterministic ProgressionPolicy returning pre-scripted SelectionDecisions."""

    def __init__(self, decisions: Sequence[SelectionDecision]) -> None:
        self._decisions = list(decisions)
        self.calls: list[tuple[RunContext, list[ChallengeSpec]]] = []

    async def select_next(
        self,
        context: RunContext,
        candidates: Sequence[ChallengeSpec],
    ) -> SelectionDecision:
        self.calls.append((context, list(candidates)))
        idx = len(self.calls) - 1
        decision = self._decisions[idx]
        candidate_ids = {c.challenge_id for c in candidates}
        assert decision.selected_slug in candidate_ids
        return decision


def _seed_sliding_window_problems(
    problem_repo: ProblemRepository,
) -> tuple[dict[str, ChallengeSpec], list[Problem]]:
    problems = [
        Problem(
            slug="max-average-subarray-i",
            frontend_id=643,
            title="Maximum Average Subarray I",
            difficulty="Easy",
            ac_rate=44.0,
            effective_elo=1300.0,
            tags=["sliding-window"],
        ),
        Problem(
            slug="minimum-size-subarray-sum",
            frontend_id=209,
            title="Minimum Size Subarray Sum",
            difficulty="Medium",
            ac_rate=47.0,
            effective_elo=1420.0,
            tags=["sliding-window"],
        ),
        Problem(
            slug="longest-repeating-character-replacement",
            frontend_id=424,
            title="Longest Repeating Character Replacement",
            difficulty="Medium",
            ac_rate=54.0,
            effective_elo=1480.0,
            tags=["sliding-window"],
        ),
        Problem(
            slug="fruit-into-baskets",
            frontend_id=904,
            title="Fruit Into Baskets",
            difficulty="Medium",
            ac_rate=44.5,
            effective_elo=1500.0,
            tags=["sliding-window"],
        ),
        Problem(
            slug="max-consecutive-ones-iii",
            frontend_id=1004,
            title="Max Consecutive Ones III",
            difficulty="Medium",
            ac_rate=63.0,
            effective_elo=1650.0,
            tags=["sliding-window"],
        ),
    ]
    problem_repo.upsert_problems(problems)

    specs = {
        p.slug: ChallengeSpec(
            challenge_id=p.slug,
            track="dsa",
            frontend_id=p.frontend_id,
            title=p.title,
            difficulty=p.difficulty,
            effective_elo=p.effective_elo,
            ac_rate=p.ac_rate,
            tags=list(p.tags),
            starter_code=f"class Solution:\n    # starter for {p.slug}\n    pass\n",
            url=f"https://leetcode.com/problems/{p.slug}/",
        )
        for p in problems
    }
    return specs, problems


def _build_harness(
    tmp_path: Path,
    *,
    decisions: Sequence[SelectionDecision],
    pause_timer_on_submit: bool = False,
    transient_failures: dict[str, int] | None = None,
    on_state_change: list[RunState] | None = None,
) -> tuple[
    SpeedrunStateMachine,
    FakeClock,
    FakeChallengeProvider,
    FakeSplitEvaluator,
    ScriptedProgressionPolicy,
    ProblemRepository,
    SkillRepository,
    RunRepository,
]:
    db = Database(tmp_path / "test.db")
    db.init_schema()
    problem_repo = ProblemRepository(db)
    skill_repo = SkillRepository(db)
    run_repo = RunRepository(db)

    specs, _ = _seed_sliding_window_problems(problem_repo)
    provider = FakeChallengeProvider(specs, transient_failures=transient_failures)
    evaluator = FakeSplitEvaluator()
    policy = ScriptedProgressionPolicy(decisions)
    clock = FakeClock(initial=100.0)

    sm = SpeedrunStateMachine(
        challenge_provider=provider,
        split_evaluator=evaluator,
        progression_policy=policy,
        problem_repo=problem_repo,
        skill_repo=skill_repo,
        run_repo=run_repo,
        workspaces_dir=tmp_path / "workspaces",
        default_elo=1350.0,
        pause_timer_on_submit=pause_timer_on_submit,
        clock=clock,
        on_state_change=on_state_change.append if on_state_change is not None else None,
    )
    return sm, clock, provider, evaluator, policy, problem_repo, skill_repo, run_repo


class TestPhase4StateMachine:
    async def test_full_three_split_run_acceptance(self, tmp_path: Path) -> None:
        decisions = [
            SelectionDecision(
                selected_slug="max-average-subarray-i",
                target_action="hold_and_reinforce",
                par_seconds=600,
                focus_note="Warm up fixed-size sliding window.",
            ),
            SelectionDecision(
                selected_slug="fruit-into-baskets",
                target_action="step_up",
                par_seconds=900,
                focus_note="Step up to variable-window frequency tracking.",
            ),
            SelectionDecision(
                selected_slug="max-consecutive-ones-iii",
                target_action="step_up",
                par_seconds=1200,
                focus_note="Maintain budget-bounded sliding window.",
            ),
        ]
        states_seen: list[RunState] = []
        sm, clock, _provider, evaluator, policy, _prob_repo, skill_repo, run_repo = _build_harness(
            tmp_path,
            decisions=decisions,
            pause_timer_on_submit=False,
            on_state_change=states_seen,
        )

        assert sm.state == "IDLE"
        run = await sm.start_run("sliding-window", target_splits=3, seed=42)
        assert run.status == "in_progress"
        assert sm.user_elo_before == pytest.approx(1350.0)
        assert sm.user_elo == pytest.approx(1350.0)

        # Split 1: local tests (fail -> pass) -> prepare_submit -> AC under par, 0 remote failures
        s1, spec1, dec1 = await sm.start_next_split()
        assert sm.state == "CODING"
        assert s1.split_index == 1
        assert s1.problem_slug == "max-average-subarray-i"
        assert dec1.selected_slug == "max-average-subarray-i"
        assert sm.workspace_file == tmp_path / "workspaces" / run.run_id / "max-average-subarray-i.py"
        assert sm.workspace_file.read_text(encoding="utf-8") == spec1.starter_code
        assert policy.calls[0][0].target_elo_window == (1200.0, 1400.0)

        clock.advance(120.0)
        bad_code_1 = "class Solution:\n    pass  # BUG\n"
        local_fail = await sm.run_local_tests(bad_code_1)
        assert not local_fail.all_passed
        assert sm.state == "CODING"
        assert sm.current_split is not None
        assert sm.current_split.local_run_count == 1
        assert sm.workspace_file.read_text(encoding="utf-8") == bad_code_1

        clock.advance(80.0)
        good_code_1 = "class Solution:\n    def findMaxAverage(self, nums, k): return 1.0\n"
        local_pass = await sm.run_local_tests(good_code_1)
        assert local_pass.all_passed
        assert sm.state == "CODING"
        assert sm.current_split.local_run_count == 2

        clock.advance(50.0)
        await sm.prepare_submit(good_code_1)
        assert sm.state == "AWAITING_VERDICT"
        assert evaluator.prepared_submissions[-1] == (good_code_1, "max-average-subarray-i")

        clock.advance(10.0)  # total split 1 = 260s < 0.75 * 600s (450s)
        outcome_1 = await sm.handle_remote_verdict(
            RemoteVerdict(
                slug="max-average-subarray-i",
                status_msg="Accepted",
                verdict="AC",
                runtime_ms=35,
                memory_mb=17.2,
            ),
            code=good_code_1,
        )
        assert outcome_1 == "accepted"
        assert sm.state == "SELECTING"
        assert sm.current_split is None

        elo_after_s1 = update_user_elo(1350.0, 1300.0, 1.0)
        assert sm.user_elo == pytest.approx(elo_after_s1)

        # Split 2: prepare_submit -> TLE remote failure (retry -> CODING) -> fix & resubmit -> AC
        s2, _spec2, _dec2 = await sm.start_next_split()
        assert sm.state == "CODING"
        assert s2.split_index == 2
        assert policy.calls[1][0].split_index == 2
        assert policy.calls[1][0].target_elo_window == (1400.0, 1600.0)
        assert "max-average-subarray-i" not in {c.challenge_id for c in policy.calls[1][1]}

        clock.advance(300.0)
        tle_code_2 = "class Solution:\n    def totalFruit(self, fruits): return 0\n"
        await sm.prepare_submit(tle_code_2)
        assert sm.state == "AWAITING_VERDICT"

        clock.advance(10.0)
        outcome_2_tle = await sm.handle_remote_verdict(
            RemoteVerdict(
                slug="fruit-into-baskets",
                status_msg="Time Limit Exceeded",
                verdict="TLE",
                last_testcase="[1,2,1,2,3]",
                error_summary="Time Limit Exceeded",
            ),
            code=tle_code_2,
        )
        assert outcome_2_tle == "retry"
        assert sm.state == "CODING"
        assert sm.current_split is not None
        assert sm.current_split.remote_attempt_count == 1

        clock.advance(140.0)
        ac_code_2 = "class Solution:\n    def totalFruit(self, fruits): return 2\n"
        await sm.prepare_submit(ac_code_2)
        assert sm.state == "AWAITING_VERDICT"

        clock.advance(10.0)  # total split 2 = 460s <= 900s, 1 remote failure -> score 0.75
        outcome_2_ac = await sm.handle_remote_verdict(
            RemoteVerdict(
                slug="fruit-into-baskets",
                status_msg="Accepted",
                verdict="AC",
                runtime_ms=110,
                memory_mb=20.1,
            ),
            code=ac_code_2,
        )
        assert outcome_2_ac == "accepted"
        assert sm.state == "SELECTING"

        elo_after_s2 = update_user_elo(elo_after_s1, 1500.0, 0.75)
        assert sm.user_elo == pytest.approx(elo_after_s2)

        # Split 3: skip_split() -> SKIPPED -> completes run (COMPLETED)
        s3, _spec3, _dec3 = await sm.start_next_split()
        assert sm.state == "CODING"
        assert s3.split_index == 3
        assert policy.calls[2][0].split_index == 3
        assert policy.calls[2][0].target_elo_window == (1520.0, 1720.0)

        clock.advance(90.0)
        outcome_3 = await sm.skip_split(code="# gave up on split 3")
        assert outcome_3 == "completed"
        assert sm.state == "COMPLETED"

        elo_after_s3 = update_user_elo(elo_after_s2, 1650.0, 0.1)
        assert sm.user_elo == pytest.approx(elo_after_s3)

        # Verify Telemetry summary
        telemetry = sm.build_telemetry()
        assert telemetry.run_id == run.run_id
        assert telemetry.topic_slug == "sliding-window"
        assert telemetry.user_elo_before == pytest.approx(1350.0)
        assert telemetry.user_elo_after == pytest.approx(elo_after_s3)
        assert telemetry.total_duration_ms == 260_000 + 460_000 + 90_000
        assert telemetry.splits_completed == 2
        assert telemetry.splits_skipped == 1
        assert len(telemetry.splits) == 3
        assert telemetry.splits[1].remote_attempt_count == 2
        assert telemetry.splits[2].final_status == "skipped"

        # Verify SQLite persistence across runs, splits, attempts, and skill_ratings
        db_run = run_repo.get_run(run.run_id)
        assert db_run is not None
        assert db_run.status == "completed"
        assert db_run.total_duration_ms == 810_000
        assert db_run.ended_at is not None

        db_splits = run_repo.list_splits_for_run(run.run_id)
        assert len(db_splits) == 3

        assert db_splits[0].final_status == "accepted"
        assert db_splits[0].duration_ms == 260_000
        assert db_splits[0].local_run_count == 2
        assert db_splits[0].remote_attempt_count == 1
        assert db_splits[0].solution_code == good_code_1
        assert [(a.source, a.verdict) for a in db_splits[0].attempts] == [
            ("local", "WA"),
            ("local", "AC"),
            ("remote", "AC"),
        ]
        assert db_splits[0].attempts[0].failing_input == "nums = [1, 12, -5, -6, 50, 3], k = 4"

        assert db_splits[1].final_status == "accepted"
        assert db_splits[1].duration_ms == 460_000
        assert db_splits[1].local_run_count == 0
        assert db_splits[1].remote_attempt_count == 2
        assert db_splits[1].solution_code == ac_code_2
        assert [(a.source, a.verdict) for a in db_splits[1].attempts] == [
            ("remote", "TLE"),
            ("remote", "AC"),
        ]
        assert db_splits[1].attempts[0].failing_input == "[1,2,1,2,3]"
        assert db_splits[1].attempts[0].error_summary == "Time Limit Exceeded"

        assert db_splits[2].final_status == "skipped"
        assert db_splits[2].duration_ms == 90_000
        assert db_splits[2].remote_attempt_count == 0
        assert db_splits[2].solution_code == "# gave up on split 3"
        assert db_splits[2].attempts == []

        db_rating = skill_repo.get_or_create_rating("sliding-window")
        assert db_rating.user_elo == pytest.approx(elo_after_s3)
        assert db_rating.splits_completed == 2

        assert states_seen == [
            "SELECTING",
            "FETCHING",
            "CODING",
            "LOCAL_TESTING",
            "CODING",
            "LOCAL_TESTING",
            "CODING",
            "AWAITING_VERDICT",
            "VERDICT_RECEIVED",
            "SELECTING",
            "FETCHING",
            "CODING",
            "AWAITING_VERDICT",
            "VERDICT_RECEIVED",
            "CODING",
            "AWAITING_VERDICT",
            "VERDICT_RECEIVED",
            "SELECTING",
            "FETCHING",
            "CODING",
            "COMPLETED",
        ]

    @pytest.mark.parametrize(
        ("pause_on_submit", "expected_awaiting_elapsed", "expected_duration_ms"),
        [
            (True, 50.0, 80_000),
            (False, 90.0, 145_000),
        ],
    )
    async def test_pause_timer_on_submit_behavior(
        self,
        tmp_path: Path,
        pause_on_submit: bool,
        expected_awaiting_elapsed: float,
        expected_duration_ms: int,
    ) -> None:
        decisions = [
            SelectionDecision(
                selected_slug="max-average-subarray-i",
                target_action="hold_and_reinforce",
                par_seconds=600,
                focus_note="Timer check.",
            )
        ]
        sm, clock, *_rest = _build_harness(
            tmp_path,
            decisions=decisions,
            pause_timer_on_submit=pause_on_submit,
        )
        await sm.start_run("sliding-window", target_splits=1)
        await sm.start_next_split()

        clock.advance(50.0)
        await sm.prepare_submit("attempt 1")
        clock.advance(40.0)
        assert sm.split_elapsed_seconds() == pytest.approx(expected_awaiting_elapsed)

        outcome = await sm.handle_remote_verdict(
            RemoteVerdict(slug="max-average-subarray-i", status_msg="Wrong Answer", verdict="WA"),
            code="attempt 1",
        )
        assert outcome == "retry"
        assert sm.state == "CODING"

        clock.advance(30.0)
        await sm.prepare_submit("attempt 2")
        clock.advance(25.0)
        final_outcome = await sm.handle_remote_verdict(
            RemoteVerdict(slug="max-average-subarray-i", status_msg="Accepted", verdict="AC"),
            code="attempt 2",
        )
        assert final_outcome == "completed"
        assert sm.prior_splits[0].duration_ms == expected_duration_ms

    async def test_retry_fetch_after_transient_failure(self, tmp_path: Path) -> None:
        decisions = [
            SelectionDecision(
                selected_slug="fruit-into-baskets",
                target_action="hold_and_reinforce",
                par_seconds=900,
                focus_note="Retry fetch test.",
            )
        ]
        sm, clock, provider, *_rest, run_repo = _build_harness(
            tmp_path,
            decisions=decisions,
            transient_failures={"fruit-into-baskets": 1},
        )
        run = await sm.start_run("sliding-window", target_splits=1)

        with pytest.raises(RuntimeError, match="Transient fetch error"):
            await sm.start_next_split()

        assert sm.state == "FETCHING"
        assert sm.current_decision is not None
        assert sm.current_decision.selected_slug == "fruit-into-baskets"
        assert sm.current_split is None
        assert run_repo.list_splits_for_run(run.run_id) == []

        clock.advance(30.0)
        split, spec, decision = await sm.retry_fetch()
        assert sm.state == "CODING"
        assert split.problem_slug == "fruit-into-baskets"
        assert spec.challenge_id == "fruit-into-baskets"
        assert decision.selected_slug == "fruit-into-baskets"
        assert provider.fetch_calls == ["fruit-into-baskets", "fruit-into-baskets"]
        assert sm.split_elapsed_seconds() == pytest.approx(0.0)
        assert sm.workspace_file is not None and sm.workspace_file.exists()
        assert len(run_repo.list_splits_for_run(run.run_id)) == 1

    async def test_mismatched_slug_and_idle_verdicts_ignored(self, tmp_path: Path) -> None:
        decisions = [
            SelectionDecision(
                selected_slug="max-average-subarray-i",
                target_action="hold_and_reinforce",
                par_seconds=600,
                focus_note="Ignore stray verdicts.",
            )
        ]
        sm, *_rest, run_repo = _build_harness(tmp_path, decisions=decisions)

        # Ignored before any run or split starts
        assert (
            await sm.handle_remote_verdict(
                RemoteVerdict(slug="max-average-subarray-i", status_msg="Accepted", verdict="AC")
            )
            == "ignored"
        )
        assert sm.state == "IDLE"

        run = await sm.start_run("sliding-window", target_splits=1)
        await sm.start_next_split()
        await sm.prepare_submit("solution")

        # Ignored when slug belongs to a different problem
        assert (
            await sm.handle_remote_verdict(
                RemoteVerdict(slug="fruit-into-baskets", status_msg="Accepted", verdict="AC")
            )
            == "ignored"
        )
        assert sm.state == "AWAITING_VERDICT"
        assert sm.current_split is not None
        assert sm.current_split.remote_attempt_count == 0
        assert run_repo.list_splits_for_run(run.run_id)[0].attempts == []

        # Complete split, then confirm duplicate verdict is also ignored
        assert (
            await sm.handle_remote_verdict(
                RemoteVerdict(slug="max-average-subarray-i", status_msg="Accepted", verdict="AC"),
                code="solution",
            )
            == "completed"
        )
        assert sm.state == "COMPLETED"
        assert (
            await sm.handle_remote_verdict(
                RemoteVerdict(slug="max-average-subarray-i", status_msg="Accepted", verdict="AC")
            )
            == "ignored"
        )
        assert sm.state == "COMPLETED"

    async def test_abandon_run_mid_split_and_between_splits(self, tmp_path: Path) -> None:
        decisions = [
            SelectionDecision(
                selected_slug="max-average-subarray-i",
                target_action="hold_and_reinforce",
                par_seconds=600,
                focus_note="Abandon test.",
            ),
            SelectionDecision(
                selected_slug="fruit-into-baskets",
                target_action="step_up",
                par_seconds=900,
                focus_note="Second split.",
            ),
        ]
        sm, clock, *_rest, skill_repo, run_repo = _build_harness(tmp_path, decisions=decisions)

        # Mid-split abandon
        run_1 = await sm.start_run("sliding-window", target_splits=2)
        await sm.start_next_split()
        clock.advance(45.0)
        await sm.abandon_run(code="# partial work")

        assert sm.state == "IDLE"
        assert sm.current_split is None
        assert sm.run is not None and sm.run.status == "abandoned"
        db_run_1 = run_repo.get_run(run_1.run_id)
        assert db_run_1 is not None
        assert db_run_1.status == "abandoned"
        assert db_run_1.total_duration_ms == 45_000
        db_splits_1 = run_repo.list_splits_for_run(run_1.run_id)
        assert len(db_splits_1) == 1
        assert db_splits_1[0].final_status == "abandoned"
        assert db_splits_1[0].duration_ms == 45_000
        assert db_splits_1[0].solution_code == "# partial work"
        assert skill_repo.get_or_create_rating("sliding-window").user_elo == pytest.approx(1350.0)
        assert skill_repo.get_or_create_rating("sliding-window").splits_completed == 0

        # Between-splits abandon after 1 accepted split
        run_2 = await sm.start_run("sliding-window", target_splits=2)
        await sm.start_next_split()
        clock.advance(100.0)
        assert (
            await sm.handle_remote_verdict(
                RemoteVerdict(slug="fruit-into-baskets", status_msg="Accepted", verdict="AC"),
                code="done",
            )
            == "accepted"
        )
        assert sm.state == "SELECTING"
        await sm.abandon_run()

        assert sm.state == "IDLE"
        db_run_2 = run_repo.get_run(run_2.run_id)
        assert db_run_2 is not None
        assert db_run_2.status == "abandoned"
        assert db_run_2.total_duration_ms == 100_000
        db_splits_2 = run_repo.list_splits_for_run(run_2.run_id)
        assert len(db_splits_2) == 1
        assert db_splits_2[0].final_status == "accepted"

    async def test_local_tle_compile_error_and_empty_shortlist(self, tmp_path: Path) -> None:
        decisions = [
            SelectionDecision(
                selected_slug="max-average-subarray-i",
                target_action="hold_and_reinforce",
                par_seconds=600,
                focus_note="Local error modes.",
            )
        ]
        sm, _clock, _provider, evaluator, *_rest, run_repo = _build_harness(
            tmp_path, decisions=decisions
        )

        # Empty shortlist on unknown topic raises RuntimeError
        await sm.start_run("nonexistent-topic", target_splits=1)
        with pytest.raises(RuntimeError, match="No eligible problems"):
            await sm.start_next_split()
        await sm.abandon_run()

        # TLE and compile error recording
        run = await sm.start_run("sliding-window", target_splits=1)
        await sm.start_next_split()

        evaluator.next_local_result = LocalEvalResult(
            passed=0,
            total=1,
            all_passed=False,
            elapsed_ms=3000,
            timed_out=True,
            cases=[
                CaseEvalResult(
                    case_index=0,
                    status="TLE",
                    input_preview="[1,2,3]",
                    error="Timed out after 3.0s",
                )
            ],
        )
        tle_res = await sm.run_local_tests("while True: pass")
        assert tle_res.timed_out
        assert sm.state == "CODING"

        evaluator.next_local_result = LocalEvalResult(
            passed=0,
            total=1,
            all_passed=False,
            elapsed_ms=5,
            compile_error="SyntaxError: invalid syntax",
        )
        ce_res = await sm.run_local_tests("def broken(:")
        assert ce_res.compile_error is not None
        assert sm.state == "CODING"

        attempts = run_repo.list_splits_for_run(run.run_id)[0].attempts
        assert [(a.source, a.verdict, a.error_summary) for a in attempts] == [
            ("local", "TLE", "Timed out after 3.0s"),
            ("local", "WA", "SyntaxError: invalid syntax"),
        ]

    def test_state_machine_only_depends_on_core_abcs(self) -> None:
        source_path = (
            Path(__file__).resolve().parents[1]
            / "cli"
            / "speedrun"
            / "core"
            / "state_machine.py"
        )
        tree = ast.parse(source_path.read_text(encoding="utf-8"))
        imported_modules: list[str] = []
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imported_modules.extend(alias.name for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                imported_modules.append(node.module)

        forbidden_prefixes = (
            "speedrun.bridge",
            "speedrun.runner",
            "speedrun.curation.llm_selector",
            "speedrun.tui",
        )
        for mod in imported_modules:
            assert not mod.startswith(forbidden_prefixes), f"Forbidden concrete import: {mod}"
