"""Decoupled Textual TUI application orchestrating SpeedrunStateMachine."""

from __future__ import annotations

import asyncio
import contextlib
import inspect
import os
import shlex
import shutil
import subprocess
from collections.abc import Callable, Coroutine
from pathlib import Path
from typing import Any

from textual.app import App, ComposeResult
from textual.binding import Binding
from textual.containers import Horizontal
from textual.css.query import NoMatches
from textual.screen import ModalScreen, Screen
from textual.timer import Timer
from textual.widgets import Footer

from speedrun.core.models import ChallengeSpec, RemoteVerdict, SelectionDecision
from speedrun.core.state_machine import SpeedrunStateMachine
from speedrun.tui.screens import (
    ConfirmSkipModal,
    RunSummaryScreen,
    TopicPickerScreen,
)
from speedrun.tui.widgets import EditorPane, ProblemPane, TimerBar


def _default_editor_runner(workspace_file: Path) -> None:
    """Open the configured terminal editor on `workspace_file`."""
    editor_env = (os.environ.get("EDITOR") or "").strip()
    if editor_env:
        cmd = [*shlex.split(editor_env), str(workspace_file)]
    else:
        fallback = shutil.which("vi") or "nano"
        cmd = [fallback, str(workspace_file)]
    subprocess.run(cmd, check=False)


class SpeedrunApp(App[None]):
    """Interactive terminal speedrun UI bound strictly to SpeedrunStateMachine."""

    TITLE = "DSA Speedrun"

    CSS = """
    Screen {
        layout: vertical;
    }

    #timer-bar {
        height: auto;
        min-height: 3;
    }

    #main-body {
        layout: horizontal;
        height: 1fr;
        width: 100%;
    }

    #problem-pane {
        width: 1fr;
        height: 100%;
    }

    #editor-pane {
        width: 1fr;
        height: 100%;
    }
    """

    BINDINGS = [
        Binding("ctrl+r", "run_samples", "Run Samples", priority=True),
        Binding("ctrl+j", "copy_submit", "Copy & Submit", priority=True),
        Binding("ctrl+e", "open_external_editor", "Open $EDITOR", priority=True),
        Binding("ctrl+n", "skip_split", "Skip", priority=True),
        Binding("ctrl+q", "quit_run", "Quit", priority=True),
        Binding("f5", "retry_fetch", "Retry Fetch", show=False, priority=True),
    ]

    def __init__(
        self,
        state_machine: SpeedrunStateMachine,
        *,
        topic_slug: str | None = None,
        target_splits: int = 3,
        include_solved: bool = False,
        seed: int | None = None,
        embedded_server: Any | None = None,
        verdict_queue: asyncio.Queue[RemoteVerdict] | None = None,
        is_connected_fn: Callable[[], bool] | None = None,
        editor_runner: Callable[[Path], Any] | None = None,
    ) -> None:
        super().__init__()
        self.state_machine = state_machine
        self.topic_slug = topic_slug
        self.target_splits = target_splits
        self.include_solved = include_solved
        self.seed = seed
        self.embedded_server = embedded_server
        self.verdict_queue = verdict_queue
        self.is_connected_fn = is_connected_fn
        self.editor_runner = editor_runner

        self._main_screen: Screen[Any] | None = None
        self._timer_handle: Timer | None = None
        self._verdict_task: asyncio.Task[None] | None = None
        self._fetch_task: asyncio.Task[None] | None = None
        self._local_eval_task: asyncio.Task[None] | None = None
        self._cleanup_started = False

    def compose(self) -> ComposeResult:
        yield TimerBar(id="timer-bar")
        with Horizontal(id="main-body"):
            yield ProblemPane(id="problem-pane")
            yield EditorPane(id="editor-pane")
        yield Footer()

    def _timer_bar(self) -> TimerBar:
        screen = self._main_screen or self.screen
        return screen.query_one("#timer-bar", TimerBar)

    def _problem_pane(self) -> ProblemPane:
        screen = self._main_screen or self.screen
        return screen.query_one("#problem-pane", ProblemPane)

    def _editor_pane(self) -> EditorPane:
        screen = self._main_screen or self.screen
        return screen.query_one("#editor-pane", EditorPane)

    async def on_mount(self) -> None:
        self._main_screen = self.screen

        if self.embedded_server is not None:
            maybe_started = self.embedded_server.start()
            if isinstance(maybe_started, asyncio.Task):
                maybe_started.add_done_callback(self._on_embedded_server_done)
            elif inspect.iscoroutine(maybe_started):
                await maybe_started

        self._timer_handle = self.set_interval(0.1, self._refresh_timer)
        self._refresh_timer()

        if self.verdict_queue is not None:
            self._verdict_task = asyncio.create_task(self._watch_verdict_queue())

        if self.topic_slug:
            self._schedule_fetch(self._begin_run(self.topic_slug, self.target_splits))
        else:
            self._open_topic_picker()

    def _on_embedded_server_done(self, task: asyncio.Task[Any]) -> None:
        if task.cancelled():
            return
        exc = task.exception()
        if exc is not None and not self._cleanup_started:
            self.notify(f"Bridge server error: {exc}", severity="error")

    def _schedule_fetch(self, coro: Coroutine[Any, Any, None]) -> None:
        if self._fetch_task is not None and not self._fetch_task.done():
            self._fetch_task.cancel()
        self._fetch_task = asyncio.create_task(coro)

    def _refresh_timer(self) -> None:
        try:
            timer_bar = self._timer_bar()
        except NoMatches:
            return

        sm = self.state_machine
        run = sm.run
        topic = run.topic_slug if run is not None else (self.topic_slug or "—")
        target_splits = run.target_splits if run is not None else self.target_splits

        if sm.current_split is not None:
            split_index = sm.current_split.split_index
            par_seconds: int | None = sm.current_split.par_seconds
        else:
            in_progress_offset = 1 if run is not None and run.status == "in_progress" else 0
            split_index = min(len(sm.prior_splits) + in_progress_offset, target_splits)
            par_seconds = sm.current_decision.par_seconds if sm.current_decision is not None else None

        bridge_connected = bool(self.is_connected_fn()) if self.is_connected_fn is not None else False
        timer_bar.update_status(
            topic=topic,
            split_index=split_index,
            target_splits=target_splits,
            user_elo=sm.user_elo,
            elapsed_seconds=sm.split_elapsed_seconds(),
            par_seconds=par_seconds,
            state_label=sm.state,
            bridge_connected=bridge_connected,
        )

    def _open_topic_picker(self) -> None:
        topics = self.state_machine.problem_repo.list_topic_tags()
        ratings = {
            rating.topic_slug: rating
            for rating in self.state_machine.skill_repo.list_ratings()
        }
        if not topics:
            self.notify(
                "No topics found in catalog. Run 'speedrun sync' and sync from Chrome.",
                severity="warning",
            )
        screen = TopicPickerScreen(
            topics=topics,
            ratings=ratings,
            default_splits=self.target_splits,
            default_topic=self.topic_slug,
        )
        self.push_screen(screen, callback=self._on_topic_picked)

    def _on_topic_picked(self, result: tuple[str, int] | None) -> None:
        if result is None:
            asyncio.create_task(self.action_quit_run())
            return
        topic_slug, target_splits = result
        self.topic_slug = topic_slug
        self.target_splits = target_splits
        self._schedule_fetch(self._begin_run(topic_slug, target_splits))

    async def _begin_run(self, topic_slug: str, target_splits: int) -> None:
        await self.state_machine.start_run(
            topic_slug,
            target_splits=target_splits,
            include_solved=self.include_solved,
            seed=self.seed,
        )
        self._refresh_timer()
        await self._advance_next_split()

    async def _advance_next_split(self) -> None:
        problem_pane = self._problem_pane()
        editor_pane = self._editor_pane()
        run = self.state_machine.run
        split_num = len(self.state_machine.prior_splits) + 1
        total_splits = run.target_splits if run is not None else self.target_splits
        topic = run.topic_slug if run is not None else (self.topic_slug or "")

        problem_pane.show_loading(
            "Selecting & fetching next problem...",
            f"Topic: {topic} | Split {split_num}/{total_splits}",
        )
        editor_pane.set_code("")
        self._refresh_timer()

        try:
            _split, spec, decision = await self.state_machine.start_next_split()
        except asyncio.CancelledError:
            raise
        except (TimeoutError, RuntimeError, ValueError, KeyError) as exc:
            self._show_fetch_error(exc)
            return

        self._apply_loaded_split(spec, decision)

    def _apply_loaded_split(
        self,
        spec: ChallengeSpec,
        decision: SelectionDecision,
    ) -> None:
        problem_pane = self._problem_pane()
        editor_pane = self._editor_pane()
        problem_pane.show_problem(spec, decision.focus_note)
        editor_pane.set_code(spec.starter_code)
        editor_pane.focus_editor()
        self._refresh_timer()

    def _show_fetch_error(self, exc: Exception) -> None:
        self._problem_pane().show_error(
            "Problem Fetch Failed",
            (
                f"{exc}\n\n"
                "Verify the Chrome extension is connected on LeetCode, then press F5 to retry "
                "or Ctrl+Q to quit."
            ),
        )
        self.notify(f"Fetch failed: {exc} (Press F5 to retry)", severity="error")
        self._refresh_timer()

    def action_retry_fetch(self) -> None:
        """Retry fetching a challenge after a transient FETCHING or SELECTING error."""
        if isinstance(self.screen, ModalScreen):
            return
        if self.state_machine.state not in ("FETCHING", "SELECTING"):
            return
        if self._fetch_task is not None and not self._fetch_task.done():
            return
        self._schedule_fetch(self._retry_fetch_task())

    async def _retry_fetch_task(self) -> None:
        self._problem_pane().show_loading(
            "Retrying problem fetch...",
            "Waiting for challenge payload...",
        )
        self._refresh_timer()
        try:
            if self.state_machine.state == "FETCHING":
                _split, spec, decision = await self.state_machine.retry_fetch()
            else:
                _split, spec, decision = await self.state_machine.start_next_split()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            self._show_fetch_error(exc)
            return
        self._apply_loaded_split(spec, decision)

    def action_run_samples(self) -> None:
        """Run local deterministic sample tests in the background."""
        if isinstance(self.screen, ModalScreen):
            return
        if self.state_machine.state != "CODING":
            self.notify(
                f"Cannot run samples while in state {self.state_machine.state}.",
                severity="warning",
            )
            return
        if self._local_eval_task is not None and not self._local_eval_task.done():
            return

        code = self._editor_pane().get_code()
        self._local_eval_task = asyncio.create_task(self._run_samples_task(code))

    async def _run_samples_task(self, code: str) -> None:
        problem_pane = self._problem_pane()
        self._refresh_timer()
        try:
            result = await self.state_machine.run_local_tests(code)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            self.notify(f"Local sample check failed: {exc}", severity="error")
            self._refresh_timer()
            return

        problem_pane.show_local_eval(result)
        if result.all_passed:
            self.notify(f"Local samples passed ({result.passed}/{result.total}).")
        else:
            self.notify(
                f"Local samples: {result.passed}/{result.total} passed.",
                severity="warning",
            )
        self._refresh_timer()

    async def action_copy_submit(self) -> None:
        """Copy buffer to clipboard, focus Chrome tab, and enter AWAITING_VERDICT."""
        if isinstance(self.screen, ModalScreen):
            return
        if self.state_machine.state not in ("CODING", "AWAITING_VERDICT"):
            self.notify(
                f"Cannot prepare submission while in state {self.state_machine.state}.",
                severity="warning",
            )
            return

        code = self._editor_pane().get_code()
        try:
            await self.state_machine.prepare_submit(code)
        except Exception as exc:
            self.notify(f"Submission preparation failed: {exc}", severity="error")
            return

        self._refresh_timer()
        self.notify("Code copied! Paste (Cmd+V) & click Submit in Chrome...")

    def action_open_external_editor(self) -> None:
        """Save workspace file, suspend TUI to open $EDITOR, and reload buffer."""
        if isinstance(self.screen, ModalScreen):
            return
        workspace_file = self.state_machine.workspace_file
        if workspace_file is None or self.state_machine.state not in (
            "CODING",
            "AWAITING_VERDICT",
        ):
            self.notify("No active split file to open in external editor.", severity="warning")
            return

        editor_pane = self._editor_pane()
        workspace_file.parent.mkdir(parents=True, exist_ok=True)
        workspace_file.write_text(editor_pane.get_code(), encoding="utf-8")

        runner = self.editor_runner or _default_editor_runner
        try:
            with self.suspend():
                runner(workspace_file)
        except Exception as exc:
            self.notify(f"External editor failed: {exc}", severity="error")
            return

        if workspace_file.exists():
            editor_pane.set_code(workspace_file.read_text(encoding="utf-8"))
        editor_pane.focus_editor()

    def action_skip_split(self) -> None:
        """Confirm and skip the current active split."""
        if isinstance(self.screen, ModalScreen):
            return
        if (
            self.state_machine.current_split is None
            or self.state_machine.state not in ("CODING", "AWAITING_VERDICT")
        ):
            self.notify("No active split to skip.", severity="warning")
            return

        title = (
            self.state_machine.current_spec.title
            if self.state_machine.current_spec is not None
            else (
                self.state_machine.current_split.problem_title
                or self.state_machine.current_split.problem_slug
            )
        )
        self.push_screen(
            ConfirmSkipModal(problem_title=title),
            callback=self._on_skip_confirmed,
        )

    def _on_skip_confirmed(self, confirmed: bool | None) -> None:
        if not confirmed:
            return
        self._schedule_fetch(self._perform_skip())

    async def _perform_skip(self) -> None:
        if (
            self.state_machine.current_split is None
            or self.state_machine.state not in ("CODING", "AWAITING_VERDICT")
        ):
            return
        code = self._editor_pane().get_code()
        outcome = await self.state_machine.skip_split(code)
        self._refresh_timer()
        if outcome == "completed":
            self._show_run_summary()
        else:
            await self._advance_next_split()

    async def _watch_verdict_queue(self) -> None:
        assert self.verdict_queue is not None
        try:
            while True:
                verdict = await self.verdict_queue.get()
                try:
                    await self._handle_incoming_verdict(verdict)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    self.notify(f"Error handling verdict: {exc}", severity="error")
                finally:
                    self.verdict_queue.task_done()
        except asyncio.CancelledError:
            return

    async def _handle_incoming_verdict(self, verdict: RemoteVerdict) -> None:
        code = ""
        with contextlib.suppress(NoMatches):
            code = self._editor_pane().get_code()

        outcome = await self.state_machine.handle_remote_verdict(verdict, code)
        if outcome == "ignored":
            return

        if outcome == "retry":
            self._problem_pane().show_remote_verdict(verdict)
            detail = verdict.error_summary or verdict.status_msg
            self.notify(f"{verdict.status_msg}: {detail}", severity="error")
            self._refresh_timer()
            return

        if isinstance(self.screen, ConfirmSkipModal):
            maybe_awaitable = self.screen.dismiss(False)
            if inspect.isawaitable(maybe_awaitable):
                await maybe_awaitable

        if outcome == "accepted":
            self.notify("Accepted!")
            self._refresh_timer()
            await self._advance_next_split()
            return

        if outcome == "completed":
            self.notify("Accepted! Run complete!")
            self._show_run_summary()

    def _show_run_summary(self) -> None:
        telemetry = self.state_machine.build_telemetry()
        run = self.state_machine.run
        target_splits = run.target_splits if run is not None else self.target_splits
        best_run_ms = self.state_machine.run_repo.get_topic_best_run_ms(
            telemetry.topic_slug,
            target_splits,
        )
        self._refresh_timer()
        self.push_screen(
            RunSummaryScreen(telemetry, best_run_ms=best_run_ms),
            callback=self._on_summary_dismissed,
        )

    def _on_summary_dismissed(self, choice: str | None) -> None:
        if choice == "new_run":
            self._open_topic_picker()
            return
        asyncio.create_task(self.action_quit_run())

    async def _cleanup(self) -> None:
        if self._cleanup_started:
            return
        self._cleanup_started = True

        if self._timer_handle is not None:
            self._timer_handle.stop()
            self._timer_handle = None

        current_task = asyncio.current_task()
        for attr in ("_verdict_task", "_fetch_task", "_local_eval_task"):
            task: asyncio.Task[Any] | None = getattr(self, attr, None)
            if task is not None and not task.done() and task is not current_task:
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    await task
            setattr(self, attr, None)

        if (
            self.state_machine.run is not None
            and self.state_machine.run.status == "in_progress"
        ):
            code = ""
            with contextlib.suppress(Exception):
                code = self._editor_pane().get_code()
            workspace_file = self.state_machine.workspace_file
            if workspace_file is not None and code:
                with contextlib.suppress(OSError):
                    workspace_file.parent.mkdir(parents=True, exist_ok=True)
                    workspace_file.write_text(code, encoding="utf-8")
            await self.state_machine.abandon_run(code=code)

        if self.embedded_server is not None:
            maybe_awaitable = self.embedded_server.stop()
            if inspect.isawaitable(maybe_awaitable):
                await maybe_awaitable

    async def action_quit_run(self) -> None:
        """Abandon any active run, stop embedded server, and exit cleanly."""
        await self._cleanup()
        self.exit()

    async def on_unmount(self) -> None:
        """Ensure background tasks, active runs, and server stop on app teardown."""
        await self._cleanup()
