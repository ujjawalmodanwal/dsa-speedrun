"""Abstract core interfaces for challenge sourcing, evaluation, and progression."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Sequence

from speedrun.core.models import (
    ChallengeSpec,
    LocalEvalResult,
    RemoteVerdict,
    RunContext,
    SelectionDecision,
)


class ChallengeProvider(ABC):
    @abstractmethod
    async def fetch_challenge(self, challenge_id: str) -> ChallengeSpec:
        """Fetch full prompt, starter code, and local test fixtures."""


class SplitEvaluator(ABC):
    @abstractmethod
    async def run_local_checks(self, code: str, spec: ChallengeSpec) -> LocalEvalResult:
        """Run fast (<2s) deterministic local sample/unit tests."""

    @abstractmethod
    async def prepare_submission(self, code: str, spec: ChallengeSpec) -> None:
        """Copy code to clipboard / signal bridge / run final verification."""


class ProgressionPolicy(ABC):
    @abstractmethod
    async def select_next(
        self,
        context: RunContext,
        candidates: Sequence[ChallengeSpec],
    ) -> SelectionDecision:
        """Pick the next challenge and par time from verified candidates."""
