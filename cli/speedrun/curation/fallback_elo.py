"""Fallback Elo estimation, adaptive target windowing, and Elo progression math."""

from __future__ import annotations

from typing import Sequence

from speedrun.core.models import Difficulty, SplitRecord

# (base_elo, penalty_per_missing_pct, min_elo, max_elo)
_DIFFICULTY_ELO_PARAMS: dict[Difficulty, tuple[float, float, float, float]] = {
    "Easy": (1150.0, 3.5, 1150.0, 1450.0),
    "Medium": (1450.0, 5.0, 1450.0, 1900.0),
    "Hard": (1900.0, 5.5, 1900.0, 2400.0),
}


def estimate_fallback_elo(difficulty: Difficulty, ac_rate: float) -> float:
    """Estimate problem Elo from difficulty tier and acceptance rate percentage."""
    if difficulty not in _DIFFICULTY_ELO_PARAMS:
        raise ValueError(f"Unsupported difficulty: {difficulty!r}")

    base, slope, min_elo, max_elo = _DIFFICULTY_ELO_PARAMS[difficulty]
    raw = base + (100.0 - ac_rate) * slope
    return float(max(min_elo, min(max_elo, raw)))


def _count_remote_failures(split: SplitRecord) -> int:
    """Count failed remote submissions, falling back to aggregate count when absent."""
    remote_attempts = [attempt for attempt in split.attempts if attempt.source == "remote"]
    if remote_attempts:
        return sum(1 for attempt in remote_attempts if attempt.verdict != "AC")
    return max(0, split.remote_attempt_count - 1)


def _actual_seconds(split: SplitRecord) -> float:
    return (split.duration_ms or 0) / 1000.0


def compute_target_window(
    user_elo: float,
    prior_splits: Sequence[SplitRecord],
) -> tuple[float, float]:
    """Compute target Elo window [low, high] for the next split based on run history."""
    low = user_elo - 150.0
    high = user_elo + 50.0

    for split in prior_splits:
        if split.final_status == "skipped":
            low -= 100.0
            high -= 100.0
            continue

        if split.final_status != "accepted":
            continue

        remote_failures = _count_remote_failures(split)
        actual_sec = _actual_seconds(split)

        if actual_sec < 0.75 * split.par_seconds and remote_failures == 0:
            low += 200.0
            high += 200.0
        elif actual_sec <= split.par_seconds and remote_failures <= 1:
            low += 120.0
            high += 120.0
        else:
            high += 50.0

    return (low, high)


def compute_split_score(split: SplitRecord) -> float:
    """Compute actual Elo match outcome S for a finished split."""
    if split.final_status == "skipped":
        return 0.1

    if split.final_status == "accepted":
        remote_failures = _count_remote_failures(split)
        actual_sec = _actual_seconds(split)
        if actual_sec <= split.par_seconds and remote_failures == 0:
            return 1.0
        return 0.75

    return 0.0


def update_user_elo(
    user_elo: float,
    problem_elo: float,
    score: float,
    k: float = 32.0,
) -> float:
    """Apply standard Elo rating update given problem Elo and split outcome score."""
    expected = 1.0 / (1.0 + 10.0 ** ((problem_elo - user_elo) / 400.0))
    return user_elo + k * (score - expected)


def default_par_seconds(problem_elo: float, user_elo: float) -> int:
    """Compute a reasonable par time in seconds clamped to [300, 3600]."""
    if problem_elo <= 1450.0:
        base = 900
    elif problem_elo <= 1800.0:
        base = 1200
    else:
        base = 1800

    gap = problem_elo - user_elo
    adjustment = 0
    if gap > 150.0:
        adjustment = int((gap - 150.0) * 0.6)
    elif gap < -150.0:
        adjustment = int((gap + 150.0) * 0.4)

    return max(300, min(3600, base + adjustment))
