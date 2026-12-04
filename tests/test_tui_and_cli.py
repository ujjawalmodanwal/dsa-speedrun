"""Phase 5 tests for Textual SpeedrunApp TUI and Typer CLI commands."""

from __future__ import annotations

import ast
import asyncio
import contextlib
import inspect
import json
from collections.abc import Callable, Sequence
from datetime import timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from rich.console import Console
from textual.widget import Widget
from typer.testing import CliRunner

from speedrun.config import load_persisted_config, load_settings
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
    RunRecord,
    SelectionDecision,
    SplitRecord,
    TopicTag,
    utc_now,
)
from speedrun.core.state_machine import SpeedrunStateMachine
from speedrun.curation import (
    ZEROTRAC_URL,
    EloLLMProgressionPolicy,
    RuleBasedEloPolicy,
)
from speedrun.main import app as cli_app
from speedrun.storage import (
    Database,
    ProblemRepository,
    RunRepository,
    SkillRepository,
)
from speedrun.tui import (
    ConfirmSkipModal,
    EditorPane,
    ProblemPane,
    RunSummaryScreen,
    SpeedrunApp,
    TimerBar,
    TopicPickerScreen,
)

FIXTURE_ZEROTRAC_PATH = Path(__file__).parent / "fixtures" / "sample_zerotrac.json"


class FakeClock:
    """Deterministic monotonic clock for TUI timer tests."""

    def __init__(self, initial: float = 100.0) -> None:
        self.now = initial

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> float:
        self.now += seconds
        return self.now


class FakeChallengeProvider(ChallengeProvider):
    """In-memory ChallengeProvider with optional scripted failures."""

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
            raise TimeoutError(f"Timed out waiting for '{challenge_id}'")
        return self.specs[challenge_id]


class FakeSplitEvaluator(SplitEvaluator):
    """In-memory SplitEvaluator for deterministic local sample checks and submission prep."""

    def __init__(self) -> None:
        self.local_calls: list[tuple[str, str]] = []
        self.prepared_submissions: list[tuple[str, str]] = []

    async def run_local_checks(self, code: str, spec: ChallengeSpec) -> LocalEvalResult:
        self.local_calls.append((code, spec.challenge_id))
        if "BUG" in code:
            return LocalEvalResult(
                passed=0,
                total=2,
                all_passed=False,
                elapsed_ms=11,
                cases=[
                    CaseEvalResult(
                        case_index=0,
                        status="FAIL",
                        input_preview="nums = [1, 2, 3]",
                        expected="6",
                        actual="0",
                    ),
                    CaseEvalResult(
                        case_index=1,
                        status="FAIL",
                        input_preview="nums = [4, 5]",
                        expected="9",
                        actual="0",
                    ),
                ],
            )
        return LocalEvalResult(
            passed=2,
            total=2,
            all_passed=True,
            elapsed_ms=14,
            cases=[
                CaseEvalResult(case_index=0, status="PASS", input_preview="case 0"),
                CaseEvalResult(case_index=1, status="PASS", input_preview="case 1"),
            ],
        )

    async def prepare_submission(self, code: str, spec: ChallengeSpec) -> None:
        self.prepared_submissions.append((code, spec.challenge_id))


class ScriptedProgressionPolicy(ProgressionPolicy):
    """Deterministic ProgressionPolicy returning pre-scripted SelectionDecisions."""

    def __init__(self, decisions: Sequence[SelectionDecision]) -> None:
        self._decisions = list(decisions)
        self.calls: list[RunContext] = []

    async def select_next(
        self,
        context: RunContext,
        candidates: Sequence[ChallengeSpec],
    ) -> SelectionDecision:
        self.calls.append(context)
        idx = min(len(self.calls) - 1, len(self._decisions) - 1)
        decision = self._decisions[idx]
        candidate_ids = {c.challenge_id for c in candidates}
        assert decision.selected_slug in candidate_ids
        return decision


def _seed_sliding_window_db(problem_repo: ProblemRepository) -> dict[str, ChallengeSpec]:
    problem_repo.upsert_topic_tags(
        [
            TopicTag(slug="sliding-window", name="Sliding Window"),
            TopicTag(slug="array", name="Array"),
        ]
    )
    problems = [
        Problem(
            slug="max-average-subarray-i",
            frontend_id=643,
            title="Maximum Average Subarray I",
            difficulty="Easy",
            ac_rate=44.0,
            effective_elo=1300.0,
            tags=["sliding-window", "array"],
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
    return {
        p.slug: ChallengeSpec(
            challenge_id=p.slug,
            track="dsa",
            frontend_id=p.frontend_id,
            title=p.title,
            difficulty=p.difficulty,
            effective_elo=p.effective_elo,
            ac_rate=p.ac_rate,
            tags=list(p.tags),
            prompt_markdown=f"Solve **{p.title}** cleanly.",
            starter_code=f"class Solution:\n    # starter for {p.slug}\n    pass\n",
            url=f"https://leetcode.com/problems/{p.slug}/",
        )
        for p in problems
    }


def _build_tui_harness(
    tmp_path: Path,
    *,
    transient_failures: dict[str, int] | None = None,
) -> tuple[
    SpeedrunStateMachine,
    FakeClock,
    FakeChallengeProvider,
    FakeSplitEvaluator,
    RunRepository,
    SkillRepository,
    ProblemRepository,
    dict[str, ChallengeSpec],
]:
    db = Database(tmp_path / "tui_test.db")
    db.init_schema()
    problem_repo = ProblemRepository(db)
    skill_repo = SkillRepository(db)
    run_repo = RunRepository(db)

    specs = _seed_sliding_window_db(problem_repo)
    decisions = [
        SelectionDecision(
            selected_slug="max-average-subarray-i",
            target_action="hold_and_reinforce",
            par_seconds=600,
            focus_note="Warm up fixed window.",
        ),
        SelectionDecision(
            selected_slug="fruit-into-baskets",
            target_action="step_up",
            par_seconds=900,
            focus_note="Track distinct counts cleanly.",
        ),
        SelectionDecision(
            selected_slug="max-consecutive-ones-iii",
            target_action="step_up",
            par_seconds=1200,
            focus_note="Maintain flip budget invariant.",
        ),
    ]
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
        clock=clock,
    )
    return sm, clock, provider, evaluator, run_repo, skill_repo, problem_repo, specs


def _collect_widget_text(root: Widget) -> str:
    """Collect plain rendered text from `root` and all its mounted descendants."""
    console = Console(width=120, color_system=None)
    chunks: list[str] = []
    for widget in [root, *root.query("*")]:
        source = getattr(widget, "source", None)
        if isinstance(source, str) and source.strip():
            chunks.append(source)
        lines = getattr(widget, "lines", None)
        if lines is not None:
            for line in lines:
                chunks.append(getattr(line, "text", str(line)))
        try:
            rendered = widget.render()
        except Exception:
            continue
        if rendered is not None:
            with console.capture() as capture:
                console.print(rendered)
            captured = capture.get().strip()
            if captured:
                chunks.append(captured)
    return "\n".join(chunks)


async def _wait_until(
    pilot: Any,
    predicate: Callable[[], bool],
    *,
    timeout: float = 3.0,
) -> None:
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout
    while not predicate():
        if loop.time() >= deadline:
            raise AssertionError("Timed out waiting for expected TUI state")
        await pilot.pause(0.02)
    await pilot.pause()


async def _dismiss_screen(screen: Any, result: Any) -> None:
    maybe_awaitable = screen.dismiss(result)
    if inspect.isawaitable(maybe_awaitable):
        await maybe_awaitable


class TestTuiDecoupling:
    def test_tui_app_only_depends_on_core_and_tui(self) -> None:
        source_path = (
            Path(__file__).resolve().parents[1]
            / "cli"
            / "speedrun"
            / "tui"
            / "app.py"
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
            "speedrun.curation",
        )
        for mod in imported_modules:
            assert not mod.startswith(forbidden_prefixes), (
                f"Guardrail #5 violation: tui/app.py imported concrete module {mod!r}"
            )


class TestSpeedrunApp:
    async def test_mounts_with_topic_picker_when_no_topic_and_starts_on_pick(
        self,
        tmp_path: Path,
    ) -> None:
        sm, *_rest, specs = _build_tui_harness(tmp_path)
        app = SpeedrunApp(sm, topic_slug=None, target_splits=2)

        async with app.run_test() as pilot:
            await _wait_until(pilot, lambda: isinstance(app.screen, TopicPickerScreen))
            assert sm.state == "IDLE"
            assert sm.run is None

            await _dismiss_screen(app.screen, ("sliding-window", 2))
            await _wait_until(pilot, lambda: sm.state == "CODING")

            assert sm.run is not None
            assert sm.run.topic_slug == "sliding-window"
            assert sm.run.target_splits == 2
            assert sm.current_split is not None
            assert sm.current_split.problem_slug == "max-average-subarray-i"
            editor_pane = app.query_one("#editor-pane", EditorPane)
            assert editor_pane.get_code() == specs["max-average-subarray-i"].starter_code

    async def test_mounts_directly_into_coding_when_topic_provided(
        self,
        tmp_path: Path,
    ) -> None:
        sm, *_rest, specs = _build_tui_harness(tmp_path)
        app = SpeedrunApp(sm, topic_slug="sliding-window", target_splits=2)

        async with app.run_test() as pilot:
            await _wait_until(pilot, lambda: sm.state == "CODING")
            assert not isinstance(app.screen, TopicPickerScreen)
            assert sm.current_split is not None
            assert sm.current_split.split_index == 1
            assert sm.current_split.problem_slug == "max-average-subarray-i"

            problem_pane = app.query_one("#problem-pane", ProblemPane)
            editor_pane = app.query_one("#editor-pane", EditorPane)
            assert "Maximum Average Subarray I" in _collect_widget_text(problem_pane)
            assert editor_pane.get_code() == specs["max-average-subarray-i"].starter_code

    async def test_live_100ms_timer_ticks_and_updates_timer_bar(
        self,
        tmp_path: Path,
    ) -> None:
        sm, clock, *_rest = _build_tui_harness(tmp_path)
        app = SpeedrunApp(
            sm,
            topic_slug="sliding-window",
            target_splits=1,
            is_connected_fn=lambda: True,
        )

        recorded_updates: list[dict[str, Any]] = []

        async with app.run_test() as pilot:
            await _wait_until(pilot, lambda: sm.state == "CODING")
            timer_bar = app.query_one("#timer-bar", TimerBar)
            original_update_status = timer_bar.update_status

            def spy_update_status(**kwargs: Any) -> None:
                recorded_updates.append(kwargs)
                original_update_status(**kwargs)

            timer_bar.update_status = spy_update_status  # type: ignore[method-assign]

            clock.advance(2.5)
            await pilot.pause(0.15)
            clock.advance(3.5)
            await pilot.pause(0.25)

            assert len(recorded_updates) >= 2
            assert recorded_updates[-1]["elapsed_seconds"] > recorded_updates[0]["elapsed_seconds"]
            assert recorded_updates[-1]["topic"] == "sliding-window"
            assert recorded_updates[-1]["split_index"] == 1
            assert recorded_updates[-1]["target_splits"] == 1
            assert recorded_updates[-1]["par_seconds"] == 600
            assert recorded_updates[-1]["state_label"] == "CODING"
            assert recorded_updates[-1]["bridge_connected"] is True

    async def test_ctrl_r_runs_local_samples_and_updates_problem_pane(
        self,
        tmp_path: Path,
    ) -> None:
        sm, _clock, _provider, evaluator, *_rest = _build_tui_harness(tmp_path)
        app = SpeedrunApp(sm, topic_slug="sliding-window", target_splits=1)

        async with app.run_test() as pilot:
            await _wait_until(pilot, lambda: sm.state == "CODING")
            editor_pane = app.query_one("#editor-pane", EditorPane)
            problem_pane = app.query_one("#problem-pane", ProblemPane)

            passing_code = "class Solution:\n    def findMaxAverage(self, nums, k):\n        return 12.75\n"
            editor_pane.set_code(passing_code)
            editor_pane.focus_editor()
            await pilot.pause()

            await pilot.press("ctrl+r")
            await _wait_until(
                pilot,
                lambda: (
                    sm.current_split is not None
                    and sm.current_split.local_run_count == 1
                    and sm.state == "CODING"
                ),
            )

            assert evaluator.local_calls == [(passing_code, "max-average-subarray-i")]
            rendered_text = _collect_widget_text(problem_pane)
            assert "[PASS]" in rendered_text

    async def test_ctrl_j_prepares_submission_and_enters_awaiting_verdict(
        self,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        sm, _clock, _provider, evaluator, *_rest = _build_tui_harness(tmp_path)
        app = SpeedrunApp(sm, topic_slug="sliding-window", target_splits=1)

        notifications: list[str] = []
        original_notify = app.notify

        def spy_notify(message: str, **kwargs: Any) -> None:
            notifications.append(message)
            original_notify(message, **kwargs)

        monkeypatch.setattr(app, "notify", spy_notify)

        async with app.run_test() as pilot:
            await _wait_until(pilot, lambda: sm.state == "CODING")
            editor_pane = app.query_one("#editor-pane", EditorPane)
            submitted_code = "class Solution:\n    def solve(self): return 42\n"
            editor_pane.set_code(submitted_code)
            editor_pane.focus_editor()
            await pilot.pause()

            await pilot.press("ctrl+j")
            await _wait_until(pilot, lambda: sm.state == "AWAITING_VERDICT")

            assert evaluator.prepared_submissions == [
                (submitted_code, "max-average-subarray-i")
            ]
            assert "Code copied! Paste (Cmd+V) & click Submit in Chrome..." in notifications

    async def test_ctrl_e_suspends_runs_external_editor_and_reloads_buffer(
        self,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        sm, *_rest = _build_tui_harness(tmp_path)

        before_code = "class Solution:\n    # written before external editor\n    pass\n"
        after_code = "class Solution:\n    # edited externally\n    def findMaxAverage(self, nums, k):\n        return 1.0\n"
        editor_calls: list[Path] = []

        def fake_editor_runner(path: Path) -> None:
            editor_calls.append(path)
            assert path.read_text(encoding="utf-8") == before_code
            path.write_text(after_code, encoding="utf-8")

        app = SpeedrunApp(
            sm,
            topic_slug="sliding-window",
            target_splits=1,
            editor_runner=fake_editor_runner,
        )

        suspend_trace: list[str] = []

        @contextlib.contextmanager
        def spy_suspend():
            suspend_trace.append("enter")
            try:
                yield
            finally:
                suspend_trace.append("exit")

        monkeypatch.setattr(app, "suspend", spy_suspend)

        async with app.run_test() as pilot:
            await _wait_until(pilot, lambda: sm.state == "CODING")
            editor_pane = app.query_one("#editor-pane", EditorPane)
            editor_pane.set_code(before_code)
            editor_pane.focus_editor()
            await pilot.pause()

            await pilot.press("ctrl+e")
            await _wait_until(pilot, lambda: editor_pane.get_code() == after_code)

            assert suspend_trace == ["enter", "exit"]
            assert editor_calls == [sm.workspace_file]
            assert editor_pane.get_code() == after_code

    async def test_verdict_queue_retry_advances_splits_and_pushes_run_summary(
        self,
        tmp_path: Path,
    ) -> None:
        sm, clock, *_rest, specs = _build_tui_harness(tmp_path)
        verdict_queue: asyncio.Queue[RemoteVerdict] = asyncio.Queue()
        app = SpeedrunApp(
            sm,
            topic_slug="sliding-window",
            target_splits=2,
            verdict_queue=verdict_queue,
        )

        async with app.run_test() as pilot:
            await _wait_until(pilot, lambda: sm.state == "CODING")
            problem_pane = app.query_one("#problem-pane", ProblemPane)
            editor_pane = app.query_one("#editor-pane", EditorPane)

            # Wrong Answer keeps user on Split 1 and updates ProblemPane with verdict
            await pilot.press("ctrl+j")
            await _wait_until(pilot, lambda: sm.state == "AWAITING_VERDICT")

            clock.advance(25.0)
            await verdict_queue.put(
                RemoteVerdict(
                    slug="max-average-subarray-i",
                    status_msg="Wrong Answer",
                    verdict="WA",
                    last_testcase="[1,12,-5,-6,50,3]\n4",
                    expected_output="12.75000",
                    code_output="0.00000",
                    error_summary="Wrong Answer on test 3",
                )
            )
            await asyncio.wait_for(verdict_queue.join(), timeout=2.0)
            await pilot.pause()

            assert sm.state == "CODING"
            assert sm.current_split is not None
            assert sm.current_split.split_index == 1
            assert "Wrong Answer" in _collect_widget_text(problem_pane)

            # Accepted on Split 1 automatically advances to Split 2
            clock.advance(35.0)
            await verdict_queue.put(
                RemoteVerdict(
                    slug="max-average-subarray-i",
                    status_msg="Accepted",
                    verdict="AC",
                    runtime_ms=42,
                    memory_mb=17.4,
                )
            )
            await asyncio.wait_for(verdict_queue.join(), timeout=2.0)
            await _wait_until(
                pilot,
                lambda: (
                    sm.state == "CODING"
                    and sm.current_split is not None
                    and sm.current_split.split_index == 2
                ),
            )
            assert sm.current_split is not None
            assert sm.current_split.problem_slug == "fruit-into-baskets"
            assert editor_pane.get_code() == specs["fruit-into-baskets"].starter_code

            # Accepted on Split 2 completes the run and pushes RunSummaryScreen
            clock.advance(90.0)
            await verdict_queue.put(
                RemoteVerdict(
                    slug="fruit-into-baskets",
                    status_msg="Accepted",
                    verdict="AC",
                    runtime_ms=88,
                    memory_mb=20.1,
                )
            )
            await asyncio.wait_for(verdict_queue.join(), timeout=2.0)
            await _wait_until(pilot, lambda: isinstance(app.screen, RunSummaryScreen))
            assert sm.state == "COMPLETED"
            assert sm.run is not None and sm.run.status == "completed"

            # Selecting "new_run" re-opens TopicPickerScreen
            await _dismiss_screen(app.screen, "new_run")
            await _wait_until(pilot, lambda: isinstance(app.screen, TopicPickerScreen))

    async def test_ctrl_n_opens_confirm_skip_modal_and_skips_split(
        self,
        tmp_path: Path,
    ) -> None:
        sm, *_rest = _build_tui_harness(tmp_path)
        app = SpeedrunApp(sm, topic_slug="sliding-window", target_splits=2)

        async with app.run_test() as pilot:
            await _wait_until(pilot, lambda: sm.state == "CODING")
            editor_pane = app.query_one("#editor-pane", EditorPane)
            editor_pane.focus_editor()
            await pilot.pause()

            # Cancel first skip prompt -> stays on Split 1
            await pilot.press("ctrl+n")
            await _wait_until(pilot, lambda: isinstance(app.screen, ConfirmSkipModal))
            await _dismiss_screen(app.screen, False)
            await pilot.pause()
            assert not isinstance(app.screen, ConfirmSkipModal)
            assert sm.current_split is not None
            assert sm.current_split.split_index == 1

            # Confirm second skip prompt -> skips Split 1 and advances to Split 2
            await pilot.press("ctrl+n")
            await _wait_until(pilot, lambda: isinstance(app.screen, ConfirmSkipModal))
            await _dismiss_screen(app.screen, True)
            await _wait_until(
                pilot,
                lambda: (
                    sm.state == "CODING"
                    and sm.current_split is not None
                    and sm.current_split.split_index == 2
                ),
            )
            assert len(sm.prior_splits) == 1
            assert sm.prior_splits[0].final_status == "skipped"
            assert sm.current_split is not None
            assert sm.current_split.problem_slug == "fruit-into-baskets"

    async def test_ctrl_q_abandons_incomplete_run_and_exits(
        self,
        tmp_path: Path,
    ) -> None:
        sm, clock, _provider, _evaluator, run_repo, *_rest = _build_tui_harness(tmp_path)

        class SpyServer:
            def __init__(self) -> None:
                self.started = False
                self.stopped = False

            def start(self) -> None:
                self.started = True

            async def stop(self) -> None:
                self.stopped = True

        server = SpyServer()
        app = SpeedrunApp(
            sm,
            topic_slug="sliding-window",
            target_splits=2,
            embedded_server=server,
        )

        run_id: str | None = None
        async with app.run_test() as pilot:
            await _wait_until(pilot, lambda: sm.state == "CODING")
            assert server.started is True
            assert sm.run is not None
            run_id = sm.run.run_id

            editor_pane = app.query_one("#editor-pane", EditorPane)
            partial_code = "class Solution:\n    # partial work before quit\n    pass\n"
            editor_pane.set_code(partial_code)
            editor_pane.focus_editor()
            clock.advance(40.0)
            await pilot.pause()

            await pilot.press("ctrl+q")
            await _wait_until(pilot, lambda: sm.state == "IDLE")

        assert server.stopped is True
        assert run_id is not None
        db_run = run_repo.get_run(run_id)
        assert db_run is not None
        assert db_run.status == "abandoned"
        db_splits = run_repo.list_splits_for_run(run_id)
        assert len(db_splits) == 1
        assert db_splits[0].final_status == "abandoned"
        assert db_splits[0].solution_code == partial_code

    async def test_fetch_error_shows_error_and_f5_retries(
        self,
        tmp_path: Path,
    ) -> None:
        sm, _clock, provider, *_rest = _build_tui_harness(
            tmp_path,
            transient_failures={"max-average-subarray-i": 1},
        )
        app = SpeedrunApp(sm, topic_slug="sliding-window", target_splits=1)

        async with app.run_test() as pilot:
            problem_pane = app.query_one("#problem-pane", ProblemPane)
            await _wait_until(
                pilot,
                lambda: sm.state == "FETCHING" and "Failed" in _collect_widget_text(problem_pane),
            )

            await pilot.press("f5")
            await _wait_until(pilot, lambda: sm.state == "CODING")
            assert provider.fetch_calls == [
                "max-average-subarray-i",
                "max-average-subarray-i",
            ]


class TestCliCommands:
    def test_init_and_config_update_flags(self, tmp_path: Path) -> None:
        runner = CliRunner()
        data_dir = tmp_path / "speedrun-data"

        init_res = runner.invoke(cli_app, ["init", "--data-dir", str(data_dir)])
        assert init_res.exit_code == 0
        assert "Bridge token:" in init_res.stdout
        assert (data_dir / "config.json").exists()
        assert (data_dir / "speedrun.db").exists()

        cfg_res = runner.invoke(
            cli_app,
            [
                "config",
                "--data-dir",
                str(data_dir),
                "--llm-provider",
                "anthropic",
                "--llm-model",
                "claude-3-5-haiku-latest",
                "--pause-on-submit",
                "--default-elo",
                "1425",
                "--show-token",
            ],
        )
        assert cfg_res.exit_code == 0
        assert "anthropic (claude-3-5-haiku-latest)" in cfg_res.stdout
        assert "Pause submit:  True" in cfg_res.stdout
        assert "Default Elo:   1425.0" in cfg_res.stdout

        persisted = load_persisted_config(data_dir / "config.json")
        assert persisted["llm_provider"] == "anthropic"
        assert persisted["llm_model"] == "claude-3-5-haiku-latest"
        assert persisted["pause_timer_on_submit"] is True
        assert persisted["default_elo"] == pytest.approx(1425.0)

        loaded = load_settings(data_dir)
        assert loaded.llm_provider == "anthropic"
        assert loaded.llm_model == "claude-3-5-haiku-latest"
        assert loaded.pause_timer_on_submit is True
        assert loaded.default_elo == pytest.approx(1425.0)

    @respx.mock
    def test_sync_online_mocked_and_offline_fallback(self, tmp_path: Path) -> None:
        runner = CliRunner()
        data_dir = tmp_path / "sync-data"

        db = Database(data_dir / "speedrun.db")
        db.init_schema()
        repo = ProblemRepository(db)
        repo.upsert_problems(
            [
                Problem(
                    slug="two-sum",
                    frontend_id=1,
                    title="Two Sum",
                    difficulty="Easy",
                    ac_rate=52.0,
                    effective_elo=1300.0,
                    tags=["array"],
                )
            ]
        )

        fixture_payload = json.loads(FIXTURE_ZEROTRAC_PATH.read_text(encoding="utf-8"))
        respx.get(ZEROTRAC_URL).mock(return_value=httpx.Response(200, json=fixture_payload))

        online_res = runner.invoke(cli_app, ["sync", "--data-dir", str(data_dir)])
        assert online_res.exit_code == 0
        assert "Loaded 14 Zerotrac ratings" in online_res.stdout
        assert "Updated 1 existing problems" in online_res.stdout
        assert "Sync LeetCode Catalog" in online_res.stdout
        updated_prob = repo.get_problem("two-sum")
        assert updated_prob is not None
        assert updated_prob.zerotrac_elo == pytest.approx(1215.5)

        # Offline resilience when Zerotrac endpoint fails
        respx.get(ZEROTRAC_URL).mock(side_effect=httpx.ConnectError("network down"))
        offline_res = runner.invoke(cli_app, ["sync", "--data-dir", str(data_dir)])
        assert offline_res.exit_code == 0
        assert "applied 14 cached ratings" in offline_res.stdout
        assert "Sync LeetCode Catalog" in offline_res.stdout

        # Offline resilience on brand new directory with no cache file
        fresh_dir = tmp_path / "fresh-offline"
        fresh_res = runner.invoke(cli_app, ["sync", "--data-dir", str(fresh_dir)])
        assert fresh_res.exit_code == 0
        assert "continuing with existing local catalog" in fresh_res.stdout
        assert (fresh_dir / "config.json").exists()

    def test_stats_displays_ratings_and_recent_runs_with_filters(self, tmp_path: Path) -> None:
        runner = CliRunner()
        data_dir = tmp_path / "stats-data"

        db = Database(data_dir / "speedrun.db")
        db.init_schema()
        problem_repo = ProblemRepository(db)
        skill_repo = SkillRepository(db)
        run_repo = RunRepository(db)

        _seed_sliding_window_db(problem_repo)
        problem_repo.upsert_problems(
            [
                Problem(
                    slug="course-schedule",
                    frontend_id=207,
                    title="Course Schedule",
                    difficulty="Medium",
                    ac_rate=47.0,
                    effective_elo=1580.0,
                    tags=["graphs"],
                )
            ]
        )
        skill_repo.update_rating("sliding-window", 1412.5, increment_splits=True)
        skill_repo.update_rating("graphs", 1505.0, increment_splits=True)

        now = utc_now()
        r1 = run_repo.create_run(
            RunRecord(
                run_id="run-sw-1",
                topic_slug="sliding-window",
                target_splits=2,
                started_at=now - timedelta(minutes=20),
            )
        )
        run_repo.create_split(
            SplitRecord(
                split_id="sp-1",
                run_id=r1.run_id,
                split_index=1,
                problem_slug="max-average-subarray-i",
                problem_elo=1300.0,
                par_seconds=600,
            )
        )
        run_repo.finish_split("sp-1", "accepted", 125_000)
        run_repo.complete_run(r1.run_id, "completed", 325_000)

        r2 = run_repo.create_run(
            RunRecord(
                run_id="run-gr-1",
                topic_slug="graphs",
                target_splits=3,
                started_at=now - timedelta(minutes=5),
            )
        )
        run_repo.complete_run(r2.run_id, "abandoned", 60_000)

        all_res = runner.invoke(cli_app, ["stats", "--data-dir", str(data_dir)])
        assert all_res.exit_code == 0
        assert "Topic Elo Ratings" in all_res.stdout
        assert "Recent Runs" in all_res.stdout
        assert "sliding-window" in all_res.stdout
        assert "1412.5" in all_res.stdout
        assert "graphs" in all_res.stdout
        assert "1505.0" in all_res.stdout
        assert "05:25" in all_res.stdout

        filtered_res = runner.invoke(
            cli_app,
            ["stats", "--data-dir", str(data_dir), "--topic", "sliding-window", "--limit", "1"],
        )
        assert filtered_res.exit_code == 0
        assert "sliding-window" in filtered_res.stdout
        assert "graphs" not in filtered_res.stdout

    def test_start_command_auto_initializes_and_wires_app(
        self,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        runner = CliRunner()
        launched_apps: list[SpeedrunApp] = []

        def fake_run(self: SpeedrunApp) -> None:
            launched_apps.append(self)

        monkeypatch.setattr(SpeedrunApp, "run", fake_run)

        data_dir_llm = tmp_path / "start-llm"
        res_llm = runner.invoke(
            cli_app,
            [
                "start",
                "sliding-window",
                "--splits",
                "4",
                "--include-solved",
                "--port",
                "9123",
                "--data-dir",
                str(data_dir_llm),
            ],
        )
        assert res_llm.exit_code == 0
        assert (data_dir_llm / "config.json").exists()
        assert (data_dir_llm / "speedrun.db").exists()
        assert len(launched_apps) == 1

        app_llm = launched_apps[0]
        assert app_llm.topic_slug == "sliding-window"
        assert app_llm.target_splits == 4
        assert app_llm.include_solved is True
        assert app_llm.embedded_server is not None
        assert app_llm.embedded_server.port == 9123
        assert app_llm.verdict_queue is not None
        assert isinstance(app_llm.state_machine.progression_policy, EloLLMProgressionPolicy)

        data_dir_no_llm = tmp_path / "start-no-llm"
        res_no_llm = runner.invoke(
            cli_app,
            [
                "start",
                "--no-llm",
                "--data-dir",
                str(data_dir_no_llm),
            ],
        )
        assert res_no_llm.exit_code == 0
        assert len(launched_apps) == 2

        app_no_llm = launched_apps[1]
        assert app_no_llm.topic_slug is None
        assert app_no_llm.target_splits == 3
        assert isinstance(app_no_llm.state_machine.progression_policy, RuleBasedEloPolicy)
