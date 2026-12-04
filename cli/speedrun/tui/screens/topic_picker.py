"""Modal screen for choosing a speedrun topic and split count."""

from __future__ import annotations

from contextlib import suppress

from textual import on
from textual.app import ComposeResult
from textual.binding import Binding
from textual.containers import Horizontal, Vertical
from textual.screen import ModalScreen
from textual.widgets import Button, Input, Label, OptionList, Static
from textual.widgets.option_list import Option, OptionDoesNotExist

from speedrun.core.models import SkillRating


class TopicPickerScreen(ModalScreen[tuple[str, int] | None]):
    """Modal dialog allowing the user to pick a topic and target number of splits."""

    BINDINGS = [
        Binding("escape", "cancel", "Cancel"),
    ]

    DEFAULT_CSS = """
    TopicPickerScreen {
        align: center middle;
        background: #0d1117 80%;
    }

    #topic-picker-dialog {
        width: 78;
        max-width: 92%;
        height: auto;
        max-height: 85%;
        padding: 1 2;
        background: #161b22;
        border: thick #30363d;
        color: #e6edf3;
    }

    #topic-picker-title {
        width: 100%;
        height: auto;
        text-style: bold;
        color: #58a6ff;
        margin-bottom: 1;
    }

    #topic-list {
        width: 100%;
        height: auto;
        max-height: 16;
        margin: 0 0 1 0;
        background: #0d1117;
        border: solid #30363d;
    }

    #topic-empty-notice {
        width: 100%;
        height: auto;
        color: #d29922;
        margin-bottom: 1;
    }

    #topic-slug-input {
        width: 100%;
        margin-bottom: 1;
    }

    #splits-row {
        width: 100%;
        height: auto;
        align: left middle;
    }

    #splits-label {
        width: auto;
        padding: 1 1 1 0;
        color: #e6edf3;
    }

    #splits-input {
        width: 14;
    }

    #picker-error {
        width: 100%;
        height: auto;
        color: #f85149;
        margin-top: 1;
    }

    #topic-picker-actions {
        width: 100%;
        height: auto;
        align: right middle;
        margin-top: 1;
    }

    #start-run-btn {
        margin-right: 1;
    }
    """

    def __init__(
        self,
        topics: list[tuple[str, str, int]],
        ratings: dict[str, SkillRating],
        default_splits: int = 3,
        default_topic: str | None = None,
        *,
        name: str | None = None,
        id: str | None = None,
        classes: str | None = None,
    ) -> None:
        super().__init__(name=name, id=id, classes=classes)
        self.topics = list(topics)
        self.ratings = dict(ratings)
        self.default_splits = max(1, default_splits)
        self.default_topic = default_topic
        self._selected_topic: str | None = default_topic

    def compose(self) -> ComposeResult:
        with Vertical(id="topic-picker-dialog"):
            yield Static("Start Speedrun", id="topic-picker-title", markup=False)
            if self.topics:
                options: list[Option] = []
                seen_slugs: set[str] = set()
                for slug, name, count in self.topics:
                    if not slug or slug in seen_slugs:
                        continue
                    seen_slugs.add(slug)
                    rating = self.ratings.get(slug)
                    if rating is not None:
                        elo_text = f"Elo {rating.user_elo:.0f} ({rating.splits_completed} splits)"
                    else:
                        elo_text = "Elo 1350 (new)"
                    prompt = f"{name} ({slug})  |  {count} problems  |  {elo_text}"
                    options.append(Option(prompt, id=slug))
                yield OptionList(*options, id="topic-list", markup=False)
            else:
                yield Static(
                    "Catalog has not been synced yet. Sync via the Chrome extension or enter a topic slug manually:",
                    id="topic-empty-notice",
                    markup=False,
                )
                yield Input(
                    value=self.default_topic or "",
                    placeholder="e.g. sliding-window",
                    id="topic-slug-input",
                )

            with Horizontal(id="splits-row"):
                yield Label("Splits:", id="splits-label")
                yield Input(
                    value=str(self.default_splits),
                    placeholder="3",
                    id="splits-input",
                )

            yield Static("", id="picker-error", markup=False)

            with Horizontal(id="topic-picker-actions"):
                yield Button("Start Run", id="start-run-btn", variant="primary")
                yield Button("Cancel", id="cancel-picker-btn", variant="default")

    def on_mount(self) -> None:
        if self.topics:
            option_list = self.query_one("#topic-list", OptionList)
            if option_list.option_count > 0:
                target_idx = 0
                if self.default_topic is not None:
                    with suppress(OptionDoesNotExist):
                        target_idx = option_list.get_option_index(self.default_topic)
                option_list.highlighted = target_idx
                self._selected_topic = option_list.get_option_at_index(target_idx).id
            option_list.focus()
        else:
            self.query_one("#topic-slug-input", Input).focus()

    @on(OptionList.OptionHighlighted, "#topic-list")
    def _on_topic_highlighted(self, event: OptionList.OptionHighlighted) -> None:
        if event.option_id is not None:
            self._selected_topic = event.option_id

    @on(OptionList.OptionSelected, "#topic-list")
    def _on_topic_selected(self, event: OptionList.OptionSelected) -> None:
        if event.option_id is not None:
            self._selected_topic = event.option_id
        self.query_one("#splits-input", Input).focus()

    @on(Input.Submitted, "#topic-slug-input")
    def _on_topic_input_submitted(self) -> None:
        self.query_one("#splits-input", Input).focus()

    @on(Input.Submitted, "#splits-input")
    def _on_splits_submitted(self) -> None:
        self._submit()

    @on(Button.Pressed, "#start-run-btn")
    def _on_start_pressed(self) -> None:
        self._submit()

    @on(Button.Pressed, "#cancel-picker-btn")
    def _on_cancel_pressed(self) -> None:
        self.dismiss(None)

    def action_cancel(self) -> None:
        """Dismiss the topic picker without starting a run."""
        self.dismiss(None)

    def _set_error(self, message: str) -> None:
        self.query_one("#picker-error", Static).update(message)

    def _submit(self) -> None:
        if self.topics:
            option_list = self.query_one("#topic-list", OptionList)
            highlighted = option_list.highlighted_option
            raw_slug = highlighted.id if highlighted is not None else self._selected_topic
            topic_slug = (raw_slug or "").strip()
            if not topic_slug:
                self._set_error("Please select a topic.")
                option_list.focus()
                return
        else:
            slug_input = self.query_one("#topic-slug-input", Input)
            topic_slug = slug_input.value.strip()
            if not topic_slug:
                self._set_error("Please enter a topic slug.")
                slug_input.focus()
                return

        splits_input = self.query_one("#splits-input", Input)
        raw_splits = splits_input.value.strip()
        try:
            splits = int(raw_splits)
        except ValueError:
            self._set_error("Splits must be an integer >= 1.")
            splits_input.focus()
            return

        if splits < 1:
            self._set_error("Splits must be at least 1.")
            splits_input.focus()
            return

        self._set_error("")
        self.dismiss((topic_slug, splits))
