"""Top status bar widget and duration formatting helpers for DSA Speedrun."""

from __future__ import annotations

from textual.widgets import Static


def format_duration_mmss(seconds: float) -> str:
    """Format a non-negative duration in seconds as MM:SS."""
    total_seconds = max(0, int(seconds))
    minutes, secs = divmod(total_seconds, 60)
    return f"{minutes:02d}:{secs:02d}"


def format_par_delta(elapsed_seconds: float, par_seconds: int | None) -> str:
    """Format elapsed delta against par_seconds as -MM:SS or +MM:SS."""
    if par_seconds is None:
        return "--:--"
    diff = int(elapsed_seconds) - par_seconds
    sign = "-" if diff <= 0 else "+"
    return f"{sign}{format_duration_mmss(abs(diff))}"


class TimerBar(Static):
    """Top status bar displaying topic, split progress, Elo, timer/par delta, and bridge status."""

    DEFAULT_CSS = """
    TimerBar {
        width: 100%;
        height: auto;
        min-height: 1;
        padding: 0 1;
        background: #161b22;
        color: #e6edf3;
        border-bottom: solid #30363d;
        text-style: bold;
    }

    TimerBar.-under-par {
        color: #7ee787;
    }

    TimerBar.-over-par {
        color: #ffa657;
    }

    TimerBar.-bridge-disconnected {
        border-bottom: solid #d29922;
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
        super().__init__(
            "",
            name=name,
            id=id,
            classes=classes,
            disabled=disabled,
            markup=False,
        )
        self.topic: str = "-"
        self.split_index: int = 0
        self.target_splits: int = 0
        self.user_elo: float = 1350.0
        self.elapsed_seconds: float = 0.0
        self.par_seconds: int | None = None
        self.state_label: str = "IDLE"
        self.bridge_connected: bool = False
        self.rendered_text: str = ""

        self.update_status(
            topic="-",
            split_index=0,
            target_splits=0,
            user_elo=1350.0,
            elapsed_seconds=0.0,
            par_seconds=None,
            state_label="IDLE",
            bridge_connected=False,
        )

    def update_status(
        self,
        *,
        topic: str,
        split_index: int,
        target_splits: int,
        user_elo: float,
        elapsed_seconds: float,
        par_seconds: int | None,
        state_label: str,
        bridge_connected: bool,
    ) -> None:
        """Update displayed speedrun telemetry and connection badge."""
        self.topic = topic
        self.split_index = split_index
        self.target_splits = target_splits
        self.user_elo = user_elo
        self.elapsed_seconds = elapsed_seconds
        self.par_seconds = par_seconds
        self.state_label = state_label
        self.bridge_connected = bridge_connected

        mmss = format_duration_mmss(elapsed_seconds)
        par_delta = format_par_delta(elapsed_seconds, par_seconds)
        bridge_text = "BRIDGE: ON" if bridge_connected else "BRIDGE: OFF"
        badge = f"{state_label} ({bridge_text})" if state_label else bridge_text

        rendered = (
            f"TOPIC: {topic} | SPLIT {split_index}/{target_splits} | "
            f"ELO: {user_elo:.0f} | TIMER: {mmss} ({par_delta}) | {badge}"
        )
        self.rendered_text = rendered
        self.update(rendered)

        self.set_class(bridge_connected, "-bridge-connected")
        self.set_class(not bridge_connected, "-bridge-disconnected")
        is_over_par = par_seconds is not None and int(elapsed_seconds) > par_seconds
        self.set_class(is_over_par, "-over-par")
        self.set_class(par_seconds is not None and not is_over_par, "-under-par")
