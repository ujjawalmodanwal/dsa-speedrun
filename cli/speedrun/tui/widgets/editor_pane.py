"""Right-pane Python code editor wrapper around textual-textarea."""

from __future__ import annotations

from textual.app import ComposeResult
from textual.containers import Vertical
from textual_textarea import TextEditor


class EditorPane(Vertical):
    """Wraps TextEditor with pre-mount buffering and convenient code/focus helpers."""

    DEFAULT_CSS = """
    EditorPane {
        width: 1fr;
        height: 1fr;
        background: #0d1117;
    }

    EditorPane > #code-editor {
        width: 1fr;
        height: 1fr;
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
        self._pending_code: str | None = None
        self._editor = TextEditor(
            language="python",
            theme="monokai",
            text="",
            id="code-editor",
            use_system_clipboard=True,
        )

    @property
    def editor(self) -> TextEditor:
        """Return the embedded TextEditor widget."""
        return self._editor

    def compose(self) -> ComposeResult:
        yield self._editor

    def on_mount(self) -> None:
        if self._pending_code is not None and self._editor.text_input is not None:
            if self._editor.text != self._pending_code:
                self._editor.text = self._pending_code
            self._pending_code = None

    def set_code(self, code: str) -> None:
        """Set the editor contents safely, buffering if called before mount."""
        if self._editor.text_input is not None:
            self._editor.text = code
            self._pending_code = None
        else:
            self._pending_code = code
            self._editor._initial_text = code

    def get_code(self) -> str:
        """Return the current editor text (or pending text before mount)."""
        if self._editor.text_input is not None:
            return self._editor.text
        if self._pending_code is not None:
            return self._pending_code
        return self._editor._initial_text

    def focus_editor(self) -> None:
        """Focus the underlying TextAreaPlus input when mounted, else the TextEditor."""
        if self._editor.text_input is not None:
            self._editor.text_input.focus()
        else:
            self._editor.focus()
