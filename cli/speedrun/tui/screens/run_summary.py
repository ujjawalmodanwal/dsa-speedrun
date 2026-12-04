"""Modal screen displaying completed speedrun telemetry and split breakdown."""

from __future__ import annotations

from rich.markup import escape
from textual import on
from textual.app import ComposeResult
from textual.binding import Binding
from textual.containers import Horizontal, Vertical
from textual.screen import ModalScreen
from textual.widgets import Button, DataTable, Static

from speedrun.core.models import Telemetry
from speedrun.tui.widgets.timer_bar import format_duration_mmss, format_par_delta


class RunSummaryScreen(ModalScreen[str | None]):
    """Modal summary screen shown at the end of a speedrun session."""

    BINDINGS = [
        Binding("escape", "close_summary", "Close"),
        Binding("n", "new_run", "New Run"),
        Binding("q", "quit_run", "Quit"),
    ]

    DEFAULT_CSS = """
    RunSummaryScreen {
        align: center middle;
        background: #0d1117 85%;
    }

    #run-summary-dialog {
        width: 96;
        max-width: 95%;
        height: auto;
        max-height: 88%;
        padding: 1 2;
        background: #161b22;
        border: thick #30363d;
        color: #e6edf3;
    }

    #summary-title {
        width: 100%;
        height: auto;
        text-style: bold;
        color: #58a6ff;
        margin-bottom: 1;
    }

    #summary-stats {
        width: 100%;
        height: auto;
        color: #e6edf3;
        margin-bottom: 1;
    }

    #summary-table {
        width: 100%;
        height: auto;
        max-height: 16;
        margin-bottom: 1;
        background: #0d1117;
    }

    #summary-actions {
        width: 100%;
        height: auto;
        align: right middle;
    }

    #new-run-btn {
        margin-right: 1;
    }
    """

    def __init__(
        self,
        telemetry: Telemetry,
        best_run_ms: int | None = None,
        *,
        name: str | None = None,
        id: str | None = None,
        classes: str | None = None,
    ) -> None:
        super().__init__(name=name, id=id, classes=classes)
        self.telemetry = telemetry
        self.best_run_ms = best_run_ms

    def _format_summary_stats(self) -> str:
        total_time = format_duration_mmss(self.telemetry.total_duration_ms / 1000.0)
        elo_before = self.telemetry.user_elo_before
        elo_after = self.telemetry.user_elo_after
        elo_delta = elo_after - elo_before

        line_parts = [
            f"Topic: {self.telemetry.topic_slug}",
            f"Total Time: {total_time}",
        ]
        if self.best_run_ms is not None:
            pb_time = format_duration_mmss(self.best_run_ms / 1000.0)
            pb_delta = format_par_delta(
                self.telemetry.total_duration_ms / 1000.0,
                max(0, int(self.best_run_ms // 1000)),
            )
            line_parts.append(f"PB: {pb_time} ({pb_delta})")

        line_1 = "  |  ".join(line_parts)
        line_2 = (
            f"Elo: {elo_before:.0f} -> {elo_after:.0f} ({elo_delta:+.1f})  |  "
            f"Splits: {self.telemetry.splits_completed} accepted, "
            f"{self.telemetry.splits_skipped} skipped"
        )
        return f"{line_1}\n{line_2}"

    def compose(self) -> ComposeResult:
        with Vertical(id="run-summary-dialog"):
            yield Static("Speedrun Summary", id="summary-title", markup=False)
            yield Static(self._format_summary_stats(), id="summary-stats", markup=False)
            yield DataTable(id="summary-table", cursor_type="row", zebra_stripes=True)
            with Horizontal(id="summary-actions"):
                yield Button("New Run", id="new-run-btn", variant="primary")
                yield Button("Quit", id="quit-summary-btn", variant="default")

    def on_mount(self) -> None:
        table = self.query_one("#summary-table", DataTable)
        table.add_columns("#", "Problem", "Elo", "Time", "Par", "Delta", "Attempts", "Status")
        for split in self.telemetry.splits:
            problem_label = escape(split.problem_title or split.problem_slug)
            if split.duration_ms is not None:
                elapsed_sec = split.duration_ms / 1000.0
                time_str = format_duration_mmss(elapsed_sec)
                delta_str = format_par_delta(elapsed_sec, split.par_seconds)
            else:
                time_str = "--:--"
                delta_str = "--:--"
            par_str = format_duration_mmss(split.par_seconds)
            attempts_str = f"{split.remote_attempt_count} sub / {split.local_run_count} loc"
            status_str = (split.final_status or "unknown").upper()
            table.add_row(
                str(split.split_index),
                problem_label,
                f"{split.problem_elo:.0f}",
                time_str,
                par_str,
                delta_str,
                attempts_str,
                status_str,
            )

        self.query_one("#new-run-btn", Button).focus()

    @on(Button.Pressed, "#new-run-btn")
    def _on_new_run_pressed(self) -> None:
        self.dismiss("new_run")

    @on(Button.Pressed, "#quit-summary-btn")
    def _on_quit_pressed(self) -> None:
        self.dismiss("quit")

    def action_new_run(self) -> None:
        """Dismiss summary and request a new run."""
        self.dismiss("new_run")

    def action_quit_run(self) -> None:
        """Dismiss summary and request application quit."""
        self.dismiss("quit")

    def action_close_summary(self) -> None:
        """Dismiss summary without choosing New Run or Quit."""
        self.dismiss(None)
