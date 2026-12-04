"""Confirmation modal for skipping the active speedrun split."""

from __future__ import annotations

from textual import on
from textual.app import ComposeResult
from textual.binding import Binding
from textual.containers import Horizontal, Vertical
from textual.screen import ModalScreen
from textual.widgets import Button, Static


class ConfirmSkipModal(ModalScreen[bool]):
    """Modal confirmation dialog asking whether to skip the current split."""

    BINDINGS = [
        Binding("y", "confirm_skip", "Confirm Skip"),
        Binding("enter", "confirm_skip", "Confirm Skip", show=False),
        Binding("n", "cancel_skip", "Keep Coding"),
        Binding("escape", "cancel_skip", "Keep Coding"),
    ]

    DEFAULT_CSS = """
    ConfirmSkipModal {
        align: center middle;
        background: #0d1117 80%;
    }

    #confirm-skip-dialog {
        width: 60;
        max-width: 90%;
        height: auto;
        padding: 1 2;
        background: #161b22;
        border: thick #d29922;
        color: #e6edf3;
    }

    #confirm-skip-title {
        width: 100%;
        height: auto;
        text-style: bold;
        color: #ffa657;
        margin-bottom: 1;
    }

    #confirm-skip-problem {
        width: 100%;
        height: auto;
        color: #58a6ff;
        margin-bottom: 1;
    }

    #confirm-skip-note {
        width: 100%;
        height: auto;
        color: #8b949e;
        margin-bottom: 1;
    }

    #confirm-skip-actions {
        width: 100%;
        height: auto;
        align: right middle;
    }

    #confirm-skip-btn {
        margin-right: 1;
    }
    """

    def __init__(
        self,
        problem_title: str = "",
        *,
        name: str | None = None,
        id: str | None = None,
        classes: str | None = None,
    ) -> None:
        super().__init__(name=name, id=id, classes=classes)
        self.problem_title = problem_title

    def compose(self) -> ComposeResult:
        with Vertical(id="confirm-skip-dialog"):
            yield Static("Skip current split?", id="confirm-skip-title", markup=False)
            if self.problem_title:
                yield Static(self.problem_title, id="confirm-skip-problem", markup=False)
            yield Static(
                "Skipping applies a partial Elo penalty and advances to the next split.",
                id="confirm-skip-note",
                markup=False,
            )
            with Horizontal(id="confirm-skip-actions"):
                yield Button("Confirm Skip", id="confirm-skip-btn", variant="warning")
                yield Button("Keep Coding", id="cancel-skip-btn", variant="primary")

    def on_mount(self) -> None:
        self.query_one("#confirm-skip-btn", Button).focus()

    @on(Button.Pressed, "#confirm-skip-btn")
    def _on_confirm_pressed(self) -> None:
        self.dismiss(True)

    @on(Button.Pressed, "#cancel-skip-btn")
    def _on_cancel_pressed(self) -> None:
        self.dismiss(False)

    def action_confirm_skip(self) -> None:
        """Confirm skipping the current split."""
        self.dismiss(True)

    def action_cancel_skip(self) -> None:
        """Cancel skipping and return to coding."""
        self.dismiss(False)
