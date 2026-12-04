"""Left-pane problem statement and sample/verdict console widget."""

from __future__ import annotations

from contextlib import suppress

from textual.app import ComposeResult
from textual.containers import Vertical, VerticalScroll
from textual.css.query import NoMatches
from textual.widgets import Markdown, Static

from speedrun.core.models import ChallengeSpec, LocalEvalResult, RemoteVerdict

_CONSOLE_CLASSES = ("console--pass", "console--fail", "console--error")


class ProblemPane(Vertical):
    """Displays the active problem header/markdown above a local/remote console pane."""

    DEFAULT_CSS = """
    ProblemPane {
        width: 1fr;
        height: 1fr;
        background: #0d1117;
    }

    ProblemPane > #problem-scroll {
        height: 1fr;
        padding: 1 2;
        background: #0d1117;
        border-bottom: solid #30363d;
    }

    ProblemPane #problem-header {
        width: 100%;
        height: auto;
        color: #58a6ff;
        text-style: bold;
        margin-bottom: 1;
    }

    ProblemPane #problem-markdown {
        width: 100%;
        height: auto;
    }

    ProblemPane > #sample-console {
        height: 12;
        min-height: 6;
        max-height: 40%;
        padding: 0 1;
        background: #161b22;
        border-top: solid #30363d;
    }

    ProblemPane > #sample-console.console--pass {
        border-top: solid #2ea043;
    }

    ProblemPane > #sample-console.console--fail {
        border-top: solid #f85149;
    }

    ProblemPane > #sample-console.console--error {
        border-top: solid #d29922;
    }

    ProblemPane #sample-console-text {
        width: 100%;
        height: auto;
        color: #c9d1d9;
        padding: 1 0;
    }
    """

    def __init__(
        self,
        *,
        name: str | None = None,
        id: str | None = None,
        classes: str | None = None,
        disabled: bool = False,
    ) -> None:
        super().__init__(name=name, id=id, classes=classes, disabled=disabled)
        self.header_text: str = "DSA Speedrun"
        self.markdown_text: str = "Select a topic to begin a run."
        self.console_text: str = "Ready."
        self._console_variant: str | None = None
        self._composed: bool = False
        self._pending_header_markdown: bool = False
        self._pending_console: bool = False

    def compose(self) -> ComposeResult:
        with VerticalScroll(id="problem-scroll"):
            yield Static(self.header_text, id="problem-header", markup=False)
            yield Markdown(self.markdown_text, id="problem-markdown")
        with VerticalScroll(id="sample-console"):
            yield Static(self.console_text, id="sample-console-text", markup=False)
        self._composed = True
        self._pending_header_markdown = False
        self._pending_console = False

    def on_mount(self) -> None:
        if self._pending_header_markdown:
            self._pending_header_markdown = False
            self._sync_header_and_markdown(scroll_top=True)
        if self._pending_console:
            self._pending_console = False
            self._sync_console()
        else:
            self._sync_console_classes()

    def _sync_header_and_markdown(self, *, scroll_top: bool = False) -> None:
        with suppress(NoMatches):
            self.query_one("#problem-header", Static).update(self.header_text)
        with suppress(NoMatches):
            self.query_one("#problem-markdown", Markdown).update(self.markdown_text)
        if scroll_top:
            with suppress(NoMatches):
                self.query_one("#problem-scroll", VerticalScroll).scroll_home(animate=False)

    def _sync_console_classes(self) -> None:
        with suppress(NoMatches):
            console_scroll = self.query_one("#sample-console", VerticalScroll)
            for cls in _CONSOLE_CLASSES:
                console_scroll.set_class(cls == self._console_variant, cls)

    def _sync_console(self) -> None:
        with suppress(NoMatches):
            self.query_one("#sample-console-text", Static).update(self.console_text)
        self._sync_console_classes()
        with suppress(NoMatches):
            self.query_one("#sample-console", VerticalScroll).scroll_home(animate=False)

    def _set_header_and_markdown(
        self,
        header: str,
        markdown: str,
        *,
        scroll_top: bool = False,
    ) -> None:
        self.header_text = header
        self.markdown_text = markdown
        if not self.is_mounted:
            if self._composed:
                self._pending_header_markdown = True
            return
        self._sync_header_and_markdown(scroll_top=scroll_top)

    def _set_console(self, text: str, *, variant: str | None = None) -> None:
        self.console_text = text
        self._console_variant = variant
        if not self.is_mounted:
            if self._composed:
                self._pending_console = True
            return
        self._sync_console()

    def show_loading(self, title: str, detail: str = "") -> None:
        """Display a loading or selection status message in the problem pane."""
        clean_detail = detail.strip()
        markdown = (
            f"### {title}\n\n{clean_detail}"
            if clean_detail
            else f"### {title}\n\nLoading..."
        )
        self._set_header_and_markdown(title, markdown, scroll_top=True)
        self._set_console(clean_detail or "Waiting for challenge...", variant=None)

    def show_problem(self, spec: ChallengeSpec, focus_note: str = "") -> None:
        """Render the fetched ChallengeSpec header, focus note, and Markdown statement."""
        prefix = f"#{spec.frontend_id}. " if spec.frontend_id > 0 else ""
        header_lines = [
            f"{prefix}{spec.title}  [{spec.difficulty} | Elo ~{spec.effective_elo:.0f}]"
        ]
        clean_focus = focus_note.strip()
        if clean_focus:
            header_lines.append(f"Focus: {clean_focus}")
        elif spec.tags:
            header_lines.append(f"Topics: {', '.join(spec.tags[:4])}")

        header = "\n".join(header_lines)
        markdown = spec.prompt_markdown.strip() or "_No problem description provided._"
        self._set_header_and_markdown(header, markdown, scroll_top=True)

        if spec.sample_cases:
            ready_msg = (
                f"Loaded {len(spec.sample_cases)} local sample case(s). "
                "Press F5 to run local samples or F6 to copy & submit."
            )
        else:
            ready_msg = (
                "No local sample cases parsed. "
                "Press F6 to copy solution & focus LeetCode."
            )
        self._set_console(ready_msg, variant=None)

    def show_local_eval(self, result: LocalEvalResult) -> None:
        """Format and display local sample test execution results in the console."""
        if result.compile_error:
            banner = f"LOCAL SAMPLES (ERROR {result.passed}/{result.total} - {result.elapsed_ms}ms)"
        elif result.timed_out:
            banner = f"LOCAL SAMPLES (TLE {result.passed}/{result.total} - {result.elapsed_ms}ms)"
        elif result.all_passed:
            banner = f"LOCAL SAMPLES ({result.passed}/{result.total} PASS - {result.elapsed_ms}ms)"
        elif result.total == 0:
            banner = f"LOCAL SAMPLES (0/0 - {result.elapsed_ms}ms)"
        else:
            banner = f"LOCAL SAMPLES ({result.passed}/{result.total} FAIL - {result.elapsed_ms}ms)"

        lines = [banner]
        if result.compile_error:
            lines.append(result.compile_error.strip())

        for case in result.cases:
            case_num = case.case_index + 1
            if case.status == "PASS":
                detail = f": {case.input_preview}" if case.input_preview else f": ok ({case.elapsed_ms}ms)"
                lines.append(f"[PASS] Case {case_num}{detail}")
            elif case.status == "FAIL":
                msg = f"[FAIL] Case {case_num}: expected {case.expected}, got {case.actual}"
                if case.input_preview:
                    msg += f" | input: {case.input_preview}"
                lines.append(msg)
            elif case.status == "MANUAL":
                msg = f"[MANUAL] Case {case_num}: got {case.actual}"
                if case.expected is not None:
                    msg += f" (expected {case.expected})"
                lines.append(msg)
            else:
                err = case.error or case.status
                msg = f"[{case.status}] Case {case_num}: {err}"
                if case.input_preview:
                    msg += f" | input: {case.input_preview}"
                lines.append(msg)

        if result.stdout.strip():
            lines.extend(["", "Stdout:", result.stdout.rstrip()])
        else:
            per_case_stdout = [
                f"Case {c.case_index + 1}: {c.stdout.rstrip()}"
                for c in result.cases
                if c.stdout.strip()
            ]
            if per_case_stdout:
                lines.extend(["", "Stdout:", *per_case_stdout])

        stderr_text = result.stderr.strip()
        if stderr_text and (not result.compile_error or stderr_text not in result.compile_error):
            lines.extend(["", "Stderr:", result.stderr.rstrip()])

        variant = "console--pass" if result.all_passed else "console--fail"
        self._set_console("\n".join(lines), variant=variant)

    def show_remote_verdict(self, verdict: RemoteVerdict) -> None:
        """Format and display remote LeetCode submission verdict details."""
        metrics: list[str] = []
        if verdict.runtime_ms is not None:
            metrics.append(f"{verdict.runtime_ms}ms")
        if verdict.memory_mb is not None:
            metrics.append(f"{verdict.memory_mb:.1f}MB")
        metrics_suffix = f" ({', '.join(metrics)})" if metrics else ""

        lines = [f"REMOTE VERDICT [{verdict.verdict}]: {verdict.status_msg}{metrics_suffix}"]
        if verdict.error_summary:
            lines.append(f"Error: {verdict.error_summary}")
        if verdict.last_testcase:
            lines.append(f"Last testcase: {verdict.last_testcase}")
        if verdict.expected_output is not None:
            lines.append(f"Expected output: {verdict.expected_output}")
        if verdict.code_output is not None:
            lines.append(f"Code output: {verdict.code_output}")

        variant = "console--pass" if verdict.verdict == "AC" else "console--fail"
        self._set_console("\n".join(lines), variant=variant)

    def show_error(self, title: str, message: str) -> None:
        """Display an error or retry notice in the console pane."""
        clean_msg = message.strip()
        text = f"ERROR: {title}\n{clean_msg}" if clean_msg else f"ERROR: {title}"
        self._set_console(text, variant="console--error")
