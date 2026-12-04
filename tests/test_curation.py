"""Unit tests for the Phase 1 curation engine."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx

from speedrun.core.models import AttemptRecord, Problem, SplitFinalStatus, SplitRecord
from speedrun.curation import (
    ZEROTRAC_URL,
    build_shortlist,
    compute_split_score,
    compute_target_window,
    default_par_seconds,
    estimate_fallback_elo,
    fetch_zerotrac_ratings,
    load_cached_zerotrac,
    parse_zerotrac_ratings,
    problem_to_challenge_spec,
    save_cached_zerotrac,
    sync_zerotrac_ratings,
    update_user_elo,
)

FIXTURE_PATH = Path(__file__).parent / "fixtures" / "sample_zerotrac.json"


def _make_split(
    *,
    split_index: int = 1,
    par_seconds: int = 1200,
    duration_ms: int | None = 600_000,
    final_status: SplitFinalStatus | None = "accepted",
    remote_attempt_count: int = 1,
    attempts: list[AttemptRecord] | None = None,
) -> SplitRecord:
    return SplitRecord(
        split_id=f"split-{split_index}",
        run_id="run-1",
        split_index=split_index,
        problem_slug="fruit-into-baskets",
        problem_title="Fruit Into Baskets",
        problem_elo=1516.32,
        par_seconds=par_seconds,
        duration_ms=duration_ms,
        final_status=final_status,
        remote_attempt_count=remote_attempt_count,
        attempts=attempts or [],
    )


def _make_problem(
    slug: str,
    elo: float,
    *,
    frontend_id: int = 1,
    tags: list[str] | None = None,
    solved: bool = False,
) -> Problem:
    return Problem(
        slug=slug,
        frontend_id=frontend_id,
        title=slug.replace("-", " ").title(),
        difficulty="Medium",
        ac_rate=50.0,
        effective_elo=elo,
        is_solved_on_lc=solved,
        tags=tags if tags is not None else ["sliding-window"],
    )


class FakeProblemRepo:
    """In-memory stub mirroring ProblemRepository query/update contracts."""

    def __init__(self, problems: list[Problem] | None = None) -> None:
        self.problems = problems or []
        self.query_calls: list[tuple[float, float]] = []
        self.applied_ratings: dict[str, float] = {}

    def query_candidates(
        self,
        topic_slug: str,
        min_elo: float,
        max_elo: float,
        exclude_slugs: set[str] | None = None,
        include_solved: bool = False,
        skip_cooldown_days: int = 7,
    ) -> list[Problem]:
        del skip_cooldown_days
        self.query_calls.append((min_elo, max_elo))
        excluded = exclude_slugs or set()
        results: list[Problem] = []
        for problem in self.problems:
            if topic_slug and topic_slug not in problem.tags:
                continue
            if problem.slug in excluded:
                continue
            if not include_solved and problem.is_solved_on_lc:
                continue
            if min_elo <= problem.effective_elo <= max_elo:
                results.append(problem)
        return results

    def apply_zerotrac_ratings(self, ratings: dict[str, float]) -> int:
        self.applied_ratings = dict(ratings)
        updated = 0
        for problem in self.problems:
            if problem.slug in ratings:
                problem.zerotrac_elo = ratings[problem.slug]
                problem.effective_elo = ratings[problem.slug]
                updated += 1
        return updated


class TestFallbackElo:
    def test_estimate_fallback_elo_formulas_and_clamping(self) -> None:
        # Easy: 1150 + (100 - ac_rate) * 3.5 clamped to [1150, 1450]
        assert estimate_fallback_elo("Easy", 50.0) == pytest.approx(1325.0)
        assert estimate_fallback_elo("Easy", 100.0) == 1150.0
        assert estimate_fallback_elo("Easy", 120.0) == 1150.0
        assert estimate_fallback_elo("Easy", 0.0) == 1450.0

        # Medium: 1450 + (100 - ac_rate) * 5.0 clamped to [1450, 1900]
        assert estimate_fallback_elo("Medium", 50.0) == pytest.approx(1700.0)
        assert estimate_fallback_elo("Medium", 100.0) == 1450.0
        assert estimate_fallback_elo("Medium", 110.0) == 1450.0
        assert estimate_fallback_elo("Medium", 0.0) == 1900.0

        # Hard: 1900 + (100 - ac_rate) * 5.5 clamped to [1900, 2400]
        assert estimate_fallback_elo("Hard", 50.0) == pytest.approx(2175.0)
        assert estimate_fallback_elo("Hard", 100.0) == 1900.0
        assert estimate_fallback_elo("Hard", 105.0) == 1900.0
        assert estimate_fallback_elo("Hard", 0.0) == 2400.0

    def test_estimate_fallback_elo_invalid_difficulty(self) -> None:
        with pytest.raises(ValueError, match="Unsupported difficulty"):
            estimate_fallback_elo("Extreme", 50.0)  # type: ignore[arg-type]


class TestAdaptiveWindowAndElo:
    def test_compute_target_window_split_one(self) -> None:
        assert compute_target_window(1350.0, []) == (1200.0, 1400.0)

    def test_compute_target_window_fast_clean_ac(self) -> None:
        # 600s < 0.75 * 1200s (900s), 0 remote failures -> +200
        split = _make_split(
            par_seconds=1200,
            duration_ms=600_000,
            final_status="accepted",
            attempts=[AttemptRecord(split_id="split-1", source="remote", verdict="AC")],
        )
        assert compute_target_window(1350.0, [split]) == (1400.0, 1600.0)

    def test_compute_target_window_standard_ac(self) -> None:
        # Exactly at 0.75 * par (not < 0.75 * par) with 0 failures -> +120
        boundary_split = _make_split(
            par_seconds=1200,
            duration_ms=900_000,
            final_status="accepted",
            remote_attempt_count=1,
        )
        assert compute_target_window(1350.0, [boundary_split]) == (1320.0, 1520.0)

        # Fast (< 0.75 * par) but 1 remote failure -> standard AC (+120)
        one_fail_split = _make_split(
            par_seconds=1200,
            duration_ms=500_000,
            final_status="accepted",
            attempts=[
                AttemptRecord(split_id="split-1", source="remote", verdict="WA"),
                AttemptRecord(split_id="split-1", source="remote", verdict="AC"),
            ],
        )
        assert compute_target_window(1350.0, [one_fail_split]) == (1320.0, 1520.0)

    def test_compute_target_window_struggled_ac(self) -> None:
        # Over par -> hold low (+0), nudge high (+50)
        over_par = _make_split(
            par_seconds=1200,
            duration_ms=1_500_000,
            final_status="accepted",
            remote_attempt_count=1,
        )
        assert compute_target_window(1350.0, [over_par]) == (1200.0, 1450.0)

        # Under par but >= 2 remote failures (via aggregate count fallback) -> struggled
        multi_fail = _make_split(
            par_seconds=1200,
            duration_ms=500_000,
            final_status="accepted",
            remote_attempt_count=3,
            attempts=[AttemptRecord(split_id="split-1", source="local", verdict="FAIL")],
        )
        assert compute_target_window(1350.0, [multi_fail]) == (1200.0, 1450.0)

    def test_compute_target_window_skipped_and_cumulative_sequence(self) -> None:
        skipped = _make_split(split_index=1, final_status="skipped", duration_ms=120_000)
        assert compute_target_window(1350.0, [skipped]) == (1100.0, 1300.0)

        # Fast AC (+200, +200), then struggled AC (+0, +50), then skipped (-100, -100)
        seq = [
            _make_split(split_index=1, par_seconds=1000, duration_ms=500_000, final_status="accepted"),
            _make_split(split_index=2, par_seconds=1000, duration_ms=1_200_000, final_status="accepted"),
            _make_split(split_index=3, final_status="skipped"),
        ]
        # Base (1200, 1400) -> (1400, 1600) -> (1400, 1650) -> (1300, 1550)
        assert compute_target_window(1350.0, seq) == (1300.0, 1550.0)

    def test_compute_split_score(self) -> None:
        skipped = _make_split(final_status="skipped")
        assert compute_split_score(skipped) == 0.1

        clean_under_par = _make_split(
            par_seconds=1200,
            duration_ms=1_200_000,
            final_status="accepted",
            attempts=[AttemptRecord(split_id="s", source="remote", verdict="AC")],
        )
        assert compute_split_score(clean_under_par) == 1.0

        over_par = _make_split(par_seconds=1200, duration_ms=1_201_000, final_status="accepted")
        assert compute_split_score(over_par) == 0.75

        dirty_under_par = _make_split(
            par_seconds=1200,
            duration_ms=500_000,
            final_status="accepted",
            remote_attempt_count=2,
        )
        assert compute_split_score(dirty_under_par) == 0.75

    def test_update_user_elo(self) -> None:
        assert update_user_elo(1500.0, 1500.0, 1.0, k=32.0) == pytest.approx(1516.0)
        assert update_user_elo(1500.0, 1500.0, 0.75, k=32.0) == pytest.approx(1508.0)
        assert update_user_elo(1500.0, 1500.0, 0.1, k=32.0) == pytest.approx(1487.2)

        # Beating a stronger problem grants a larger gain than beating an equal problem
        upset_elo = update_user_elo(1350.0, 1750.0, 1.0, k=32.0)
        expected = 1.0 / (1.0 + 10.0 ** ((1750.0 - 1350.0) / 400.0))
        assert upset_elo == pytest.approx(1350.0 + 32.0 * (1.0 - expected))
        assert upset_elo > 1378.0

    def test_default_par_seconds_bounds_and_tiers(self) -> None:
        assert default_par_seconds(1300.0, 1350.0) == 900
        assert default_par_seconds(1600.0, 1500.0) == 1200
        assert default_par_seconds(1900.0, 1800.0) == 1800

        for problem_elo in (800.0, 1200.0, 1500.0, 2000.0, 3500.0):
            for user_elo in (800.0, 1350.0, 2400.0, 3500.0):
                par = default_par_seconds(problem_elo, user_elo)
                assert isinstance(par, int)
                assert 300 <= par <= 3600


class TestZerotrac:
    def test_parse_zerotrac_ratings_from_fixture_and_invalid_entries(self) -> None:
        fixture_payload = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
        parsed = parse_zerotrac_ratings(fixture_payload)
        assert len(parsed) == 14
        assert parsed["two-sum"] == pytest.approx(1215.5)
        assert parsed["fruit-into-baskets"] == pytest.approx(1516.32)
        assert parsed["max-consecutive-ones-iii"] == pytest.approx(1656.45)
        assert parsed["minimum-window-substring"] == pytest.approx(1985.3)

        dirty_payload: list[Any] = [
            {"TitleSlug": "valid-one", "Rating": 1400},
            {"TitleSlug": "valid-str", "Rating": "1550.5"},
            {"TitleSlug": "", "Rating": 1500.0},
            {"TitleSlug": "   ", "Rating": 1500.0},
            {"Rating": 1500.0},
            {"TitleSlug": "bad-none", "Rating": None},
            {"TitleSlug": "bad-bool", "Rating": True},
            {"TitleSlug": "bad-str", "Rating": "not-a-number"},
            {"TitleSlug": "bad-neg", "Rating": -100.0},
            {"TitleSlug": "bad-nan", "Rating": math.nan},
            {"TitleSlug": "bad-inf", "Rating": math.inf},
            "not-a-dict",
        ]
        assert parse_zerotrac_ratings(dirty_payload) == {
            "valid-one": 1400.0,
            "valid-str": 1550.5,
        }

    def test_cache_roundtrip_and_missing_or_corrupt(self, tmp_path: Path) -> None:
        missing = tmp_path / "missing.json"
        assert load_cached_zerotrac(missing) == {}

        corrupt = tmp_path / "corrupt.json"
        corrupt.write_text("{bad json", encoding="utf-8")
        assert load_cached_zerotrac(corrupt) == {}

        cache_path = tmp_path / "nested" / "zerotrac.json"
        sample = {"two-sum": 1215.5, "fruit-into-baskets": 1516.32}
        save_cached_zerotrac(cache_path, sample)
        assert load_cached_zerotrac(cache_path) == sample

        # Also accepts raw Zerotrac array format directly
        assert len(load_cached_zerotrac(FIXTURE_PATH)) == 14

    @respx.mock
    async def test_fetch_zerotrac_ratings_mocked(self) -> None:
        fixture_payload = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
        route = respx.get(ZEROTRAC_URL).mock(
            return_value=httpx.Response(200, json=fixture_payload)
        )

        ratings = await fetch_zerotrac_ratings()
        assert route.called
        assert ratings["longest-substring-without-repeating-characters"] == pytest.approx(1510.4)

        async with httpx.AsyncClient() as custom_client:
            ratings_with_client = await fetch_zerotrac_ratings(client=custom_client)
        assert ratings_with_client == ratings

    @respx.mock
    async def test_fetch_zerotrac_ratings_http_error(self) -> None:
        respx.get(ZEROTRAC_URL).mock(return_value=httpx.Response(503))
        with pytest.raises(httpx.HTTPStatusError):
            await fetch_zerotrac_ratings()

    @respx.mock
    async def test_sync_zerotrac_ratings(self, tmp_path: Path) -> None:
        fixture_payload = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
        respx.get(ZEROTRAC_URL).mock(return_value=httpx.Response(200, json=fixture_payload))

        repo = FakeProblemRepo(
            problems=[
                _make_problem("two-sum", 1300.0, frontend_id=1),
                _make_problem("fruit-into-baskets", 1600.0, frontend_id=904),
                _make_problem("unlisted-problem", 1500.0, frontend_id=9999),
            ]
        )
        cache_path = tmp_path / "zerotrac_cache.json"

        fetched_count, updated_count = await sync_zerotrac_ratings(repo, cache_path=cache_path)  # type: ignore[arg-type]
        assert fetched_count == 14
        assert updated_count == 2
        assert repo.problems[0].effective_elo == pytest.approx(1215.5)
        assert repo.problems[1].zerotrac_elo == pytest.approx(1516.32)
        assert load_cached_zerotrac(cache_path)["minimum-window-substring"] == pytest.approx(1985.3)


class TestShortlist:
    def test_problem_to_challenge_spec(self) -> None:
        problem = _make_problem(
            "fruit-into-baskets",
            1516.32,
            frontend_id=904,
            tags=["array", "sliding-window"],
        )
        spec = problem_to_challenge_spec(problem)
        assert spec.challenge_id == "fruit-into-baskets"
        assert spec.frontend_id == 904
        assert spec.title == "Fruit Into Baskets"
        assert spec.effective_elo == pytest.approx(1516.32)
        assert spec.url == "https://leetcode.com/problems/fruit-into-baskets/"
        assert spec.tags == ["array", "sliding-window"]
        spec.tags.append("mutated")
        assert problem.tags == ["array", "sliding-window"]

    def test_build_shortlist_no_widening_needed(self) -> None:
        problems = [
            _make_problem(f"p-{i}", 1350.0 + i * 10, frontend_id=i)
            for i in range(6)
        ]
        repo = FakeProblemRepo(problems)
        shortlist = build_shortlist(
            repo,  # type: ignore[arg-type]
            topic_slug="sliding-window",
            target_window=(1300.0, 1450.0),
            min_candidates=5,
            max_candidates=20,
            seed=42,
        )
        assert len(shortlist) == 6
        assert repo.query_calls == [(1300.0, 1450.0)]

    def test_build_shortlist_widens_until_min_candidates(self) -> None:
        problems = [
            _make_problem("in-window-1", 1500.0),
            _make_problem("step1-a", 1360.0),
            _make_problem("step1-b", 1640.0),
            _make_problem("step2-a", 1250.0),
            _make_problem("step2-b", 1760.0),
        ]
        repo = FakeProblemRepo(problems)
        shortlist = build_shortlist(
            repo,  # type: ignore[arg-type]
            topic_slug="sliding-window",
            target_window=(1400.0, 1600.0),
            min_candidates=5,
            max_candidates=20,
            seed=7,
        )
        assert {spec.challenge_id for spec in shortlist} == {p.slug for p in problems}
        assert repo.query_calls == [
            (1400.0, 1600.0),
            (1300.0, 1700.0),
            (1200.0, 1800.0),
        ]

    def test_build_shortlist_stops_at_15_steps_or_bounds(self) -> None:
        repo_sparse = FakeProblemRepo([_make_problem("only-one", 1500.0)])
        shortlist = build_shortlist(
            repo_sparse,  # type: ignore[arg-type]
            topic_slug="sliding-window",
            target_window=(1400.0, 1600.0),
            min_candidates=5,
            seed=1,
        )
        assert len(shortlist) == 1
        # 1 initial query + 15 widening steps = 16 calls total
        assert len(repo_sparse.query_calls) == 16
        assert repo_sparse.query_calls[-1] == (-100.0, 3100.0)

        repo_wide = FakeProblemRepo([])
        build_shortlist(
            repo_wide,  # type: ignore[arg-type]
            topic_slug="sliding-window",
            target_window=(50.0, 3950.0),
            min_candidates=5,
        )
        # Step 0: (50, 3950), Step 1: (-50, 4050) -> stops because low <= 0 and high >= 4000
        assert repo_wide.query_calls == [(50.0, 3950.0), (-50.0, 4050.0)]

    def test_build_shortlist_caps_at_max_candidates_and_filters_excluded(self) -> None:
        problems = [
            _make_problem(f"p-{i}", 1500.0, frontend_id=i, solved=(i == 0))
            for i in range(30)
        ]
        repo = FakeProblemRepo(problems)
        first = build_shortlist(
            repo,  # type: ignore[arg-type]
            topic_slug="sliding-window",
            target_window=(1400.0, 1600.0),
            exclude_slugs={"p-1", "p-2"},
            include_solved=False,
            max_candidates=15,
            seed=123,
        )
        second = build_shortlist(
            repo,  # type: ignore[arg-type]
            topic_slug="sliding-window",
            target_window=(1400.0, 1600.0),
            exclude_slugs={"p-1", "p-2"},
            include_solved=False,
            max_candidates=15,
            seed=123,
        )
        assert len(first) == 15
        assert [s.challenge_id for s in first] == [s.challenge_id for s in second]
        returned_ids = {s.challenge_id for s in first}
        assert "p-0" not in returned_ids
        assert "p-1" not in returned_ids
        assert "p-2" not in returned_ids
