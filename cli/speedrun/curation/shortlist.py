"""Candidate shortlisting and widening around adaptive target Elo windows."""

from __future__ import annotations

import random
from typing import TYPE_CHECKING, Any

from speedrun.core.models import ChallengeSpec, Problem

if TYPE_CHECKING:
    from speedrun.storage.repositories import ProblemRepository


def problem_to_challenge_spec(problem: Problem) -> ChallengeSpec:
    """Convert a stored Problem record into a lightweight ChallengeSpec candidate."""
    return ChallengeSpec(
        challenge_id=problem.slug,
        track="dsa",
        frontend_id=problem.frontend_id,
        title=problem.title,
        difficulty=problem.difficulty,
        effective_elo=problem.effective_elo,
        ac_rate=problem.ac_rate,
        tags=list(problem.tags),
        is_design_problem=problem.is_design_problem,
        url=f"https://leetcode.com/problems/{problem.slug}/",
    )


def build_shortlist(
    repo: ProblemRepository,
    topic_slug: str,
    target_window: tuple[float, float],
    exclude_slugs: set[str] | None = None,
    include_solved: bool = False,
    min_candidates: int = 5,
    max_candidates: int = 20,
    seed: int | None = None,
    skip_cooldown_days: int = 7,
) -> list[ChallengeSpec]:
    """Query candidate problems, widening the Elo window if too few match, and sample/shuffle."""
    if max_candidates <= 0:
        return []

    low, high = min(target_window), max(target_window)
    query_kwargs: dict[str, Any] = {
        "topic_slug": topic_slug,
        "exclude_slugs": exclude_slugs,
        "include_solved": include_solved,
    }
    if skip_cooldown_days != 7:
        query_kwargs["skip_cooldown_days"] = skip_cooldown_days

    candidates: list[Problem] = []
    for step in range(16):
        candidates = repo.query_candidates(min_elo=low, max_elo=high, **query_kwargs)
        if len(candidates) >= min_candidates or (low <= 0.0 and high >= 4000.0) or step == 15:
            break
        low -= 100.0
        high += 100.0

    rng = random.Random(seed) if seed is not None else random
    if len(candidates) > max_candidates:
        selected = rng.sample(candidates, max_candidates)
    else:
        selected = list(candidates)
        rng.shuffle(selected)

    return [problem_to_challenge_spec(problem) for problem in selected]
