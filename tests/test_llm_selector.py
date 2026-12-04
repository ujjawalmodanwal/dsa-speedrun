"""Unit tests for the Phase 4 Retrieve-then-Rank LLM selector and deterministic fallback."""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest
import respx

from speedrun.config import SpeedrunSettings
from speedrun.core.models import (
    AttemptRecord,
    ChallengeSpec,
    RunContext,
    SelectionDecision,
    SplitFinalStatus,
    SplitRecord,
)
from speedrun.curation import EloLLMProgressionPolicy as ReexportedEloLLMProgressionPolicy
from speedrun.curation import RuleBasedEloPolicy as ReexportedRuleBasedEloPolicy
from speedrun.curation.fallback_elo import default_par_seconds
from speedrun.curation.llm_selector import (
    EloLLMProgressionPolicy,
    RuleBasedEloPolicy,
    build_selector_payload,
)


def _make_candidate(
    slug: str,
    elo: float,
    *,
    frontend_id: int = 1,
    difficulty: str = "Medium",
    ac_rate: float = 52.3,
    tags: list[str] | None = None,
) -> ChallengeSpec:
    return ChallengeSpec(
        challenge_id=slug,
        frontend_id=frontend_id,
        title=slug.replace("-", " ").title(),
        difficulty=difficulty,  # type: ignore[arg-type]
        effective_elo=elo,
        ac_rate=ac_rate,
        tags=tags if tags is not None else ["sliding-window", "array"],
        prompt_html="<p>Very long HTML prompt that must not be in LLM payload</p>",
        prompt_markdown="# Very long markdown prompt",
        starter_code="class Solution:\n    pass",
    )


def _make_split(
    *,
    split_index: int = 1,
    slug: str = "fruit-into-baskets",
    elo: float = 1516.3,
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
        problem_slug=slug,
        problem_title=slug.replace("-", " ").title(),
        problem_elo=elo,
        par_seconds=par_seconds,
        duration_ms=duration_ms,
        final_status=final_status,
        remote_attempt_count=remote_attempt_count,
        attempts=attempts or [],
    )


def _make_context(
    *,
    split_index: int = 1,
    target_splits: int = 4,
    user_topic_elo: float = 1400.0,
    target_elo_window: tuple[float, float] = (1350.0, 1550.0),
    prior_splits: list[SplitRecord] | None = None,
) -> RunContext:
    return RunContext(
        run_id="run-1",
        topic_slug="sliding-window",
        split_index=split_index,
        target_splits=target_splits,
        user_topic_elo=user_topic_elo,
        target_elo_window=target_elo_window,
        prior_splits=prior_splits or [],
    )


def _sample_candidates() -> list[ChallengeSpec]:
    return [
        _make_candidate("subarray-easy", 1320.0, frontend_id=10, difficulty="Easy"),
        _make_candidate("window-mid-exact", 1455.0, frontend_id=20, difficulty="Medium"),
        _make_candidate("window-high", 1610.0, frontend_id=30, difficulty="Medium"),
        _make_candidate("window-hard", 1920.0, frontend_id=40, difficulty="Hard"),
    ]


def _make_settings(
    *,
    provider: str = "openai",
    model: str = "gpt-4o-mini",
    api_key: str | None = "test-api-key",
    base_url: str | None = None,
    timeout_seconds: float = 8.0,
) -> SpeedrunSettings:
    return SpeedrunSettings(
        llm_provider=provider,  # type: ignore[arg-type]
        llm_model=model,
        llm_api_key=api_key,
        llm_base_url=base_url,
        llm_timeout_seconds=timeout_seconds,
    )


class TestReexports:
    def test_curation_package_reexports(self) -> None:
        assert ReexportedEloLLMProgressionPolicy is EloLLMProgressionPolicy
        assert ReexportedRuleBasedEloPolicy is RuleBasedEloPolicy


class TestRuleBasedEloPolicy:
    async def test_raises_on_empty_candidates(self) -> None:
        policy = RuleBasedEloPolicy()
        context = _make_context()
        with pytest.raises(ValueError, match="empty candidate"):
            await policy.select_next(context, [])

    async def test_selects_closest_to_window_midpoint_and_tie_breaks(self) -> None:
        policy = RuleBasedEloPolicy()
        context = _make_context(target_elo_window=(1350.0, 1550.0))  # midpoint 1450.0
        candidates = _sample_candidates()

        decision = await policy.select_next(context, candidates)
        assert decision.selected_slug == "window-mid-exact"
        assert decision.par_seconds == default_par_seconds(1455.0, context.user_topic_elo)
        assert 300 <= decision.par_seconds <= 3600
        assert 0 < len(decision.focus_note) <= 160

        # Equidistant from midpoint 1500.0 -> picks lower effective_elo first,
        # then lower frontend_id, then lexicographical challenge_id
        tied_candidates = [
            _make_candidate("b-upper", 1550.0, frontend_id=1),
            _make_candidate("z-lower-id2", 1450.0, frontend_id=2),
            _make_candidate("b-lower-id1", 1450.0, frontend_id=1),
            _make_candidate("a-lower-id1", 1450.0, frontend_id=1),
        ]
        tie_ctx = _make_context(target_elo_window=(1400.0, 1600.0))
        tied_decision = await policy.select_next(tie_ctx, tied_candidates)
        assert tied_decision.selected_slug == "a-lower-id1"

    async def test_target_action_split_one(self) -> None:
        policy = RuleBasedEloPolicy()
        context = _make_context(split_index=1, prior_splits=[])
        decision = await policy.select_next(context, _sample_candidates())
        assert decision.target_action == "hold_and_reinforce"

    async def test_target_action_clean_ac_is_step_up(self) -> None:
        policy = RuleBasedEloPolicy()
        clean_split = _make_split(
            split_index=1,
            par_seconds=1200,
            duration_ms=900_000,
            final_status="accepted",
            attempts=[AttemptRecord(split_id="split-1", source="remote", verdict="AC")],
        )
        context = _make_context(split_index=2, prior_splits=[clean_split])
        decision = await policy.select_next(context, _sample_candidates())
        assert decision.target_action == "step_up"

    async def test_target_action_struggled_ac_over_par_or_failures_is_hold_and_reinforce(
        self,
    ) -> None:
        policy = RuleBasedEloPolicy()

        # Over par time
        over_par_split = _make_split(
            split_index=1,
            par_seconds=1200,
            duration_ms=1_500_000,
            final_status="accepted",
            remote_attempt_count=1,
        )
        over_par_ctx = _make_context(split_index=2, prior_splits=[over_par_split])
        over_par_decision = await policy.select_next(over_par_ctx, _sample_candidates())
        assert over_par_decision.target_action == "hold_and_reinforce"

        # Under par time but >= 2 remote failures in attempts list
        multi_fail_split = _make_split(
            split_index=1,
            par_seconds=1200,
            duration_ms=600_000,
            final_status="accepted",
            attempts=[
                AttemptRecord(split_id="split-1", source="remote", verdict="WA"),
                AttemptRecord(split_id="split-1", source="remote", verdict="TLE"),
                AttemptRecord(split_id="split-1", source="remote", verdict="AC"),
            ],
        )
        multi_fail_ctx = _make_context(split_index=2, prior_splits=[multi_fail_split])
        multi_fail_decision = await policy.select_next(multi_fail_ctx, _sample_candidates())
        assert multi_fail_decision.target_action == "hold_and_reinforce"

        # Under par time but >= 2 remote failures via aggregate remote_attempt_count fallback
        agg_fail_split = _make_split(
            split_index=1,
            par_seconds=1200,
            duration_ms=600_000,
            final_status="accepted",
            remote_attempt_count=3,
            attempts=[AttemptRecord(split_id="split-1", source="local", verdict="FAIL")],
        )
        agg_fail_ctx = _make_context(split_index=2, prior_splits=[agg_fail_split])
        agg_fail_decision = await policy.select_next(agg_fail_ctx, _sample_candidates())
        assert agg_fail_decision.target_action == "hold_and_reinforce"

    async def test_target_action_skipped_is_step_down(self) -> None:
        policy = RuleBasedEloPolicy()
        skipped_split = _make_split(
            split_index=1,
            final_status="skipped",
            duration_ms=180_000,
        )
        context = _make_context(split_index=2, prior_splits=[skipped_split])
        decision = await policy.select_next(context, _sample_candidates())
        assert decision.target_action == "step_down"

    async def test_focus_note_truncated_to_160_chars_with_long_tags(self) -> None:
        policy = RuleBasedEloPolicy()
        long_tag_candidate = _make_candidate(
            "long-tag-problem",
            1450.0,
            tags=["x" * 120, "y" * 120],
        )
        decision = await policy.select_next(_make_context(), [long_tag_candidate])
        assert len(decision.focus_note) <= 160


class TestBuildSelectorPayload:
    def test_payload_matches_section_8_contract_and_excludes_heavy_fields(self) -> None:
        prior_split = _make_split(
            split_index=1,
            slug="fruit-into-baskets",
            elo=1516.34,
            par_seconds=1200,
            duration_ms=845_600,
            final_status="accepted",
            attempts=[
                AttemptRecord(
                    split_id="split-1",
                    source="local",
                    verdict="FAIL",
                    error_summary="Local mismatch should not be in remote_attempts",
                ),
                AttemptRecord(
                    split_id="split-1",
                    source="remote",
                    verdict="WA",
                    error_summary="Expected 3, got 2",
                ),
                AttemptRecord(
                    split_id="split-1",
                    source="remote",
                    verdict="AC",
                    error_summary=None,
                ),
            ],
        )
        context = _make_context(
            split_index=2,
            target_splits=4,
            user_topic_elo=1412.34,
            target_elo_window=(1362.34, 1562.34),
            prior_splits=[prior_split],
        )
        candidate = _make_candidate(
            "max-consecutive-ones-iii",
            1656.45,
            frontend_id=1004,
            difficulty="Medium",
            ac_rate=64.26,
            tags=["array", "binary-search", "sliding-window", "prefix-sum", "dp", "extra-tag"],
        )

        payload = build_selector_payload(context, [candidate])

        assert payload == {
            "topic": "sliding-window",
            "split_index": 2,
            "target_splits": 4,
            "user_topic_elo": 1412.3,
            "target_elo_window": [1362.3, 1562.3],
            "prior_splits_in_run": [
                {
                    "slug": "fruit-into-baskets",
                    "elo": 1516.3,
                    "par_seconds": 1200,
                    "actual_seconds": 845.6,
                    "final_status": "accepted",
                    "remote_attempts": [
                        {"verdict": "WA", "error_summary": "Expected 3, got 2"},
                        {"verdict": "AC", "error_summary": None},
                    ],
                }
            ],
            "candidates": [
                {
                    "slug": "max-consecutive-ones-iii",
                    "title": "Max Consecutive Ones Iii",
                    "difficulty": "Medium",
                    "elo": 1656.5,
                    "ac_rate": 64.3,
                    "tags": ["array", "binary-search", "sliding-window", "prefix-sum", "dp"],
                }
            ],
        }


class TestEloLLMProgressionPolicy:
    @respx.mock
    async def test_valid_openai_response(self) -> None:
        settings = _make_settings(provider="openai", model="gpt-4o-mini", api_key="sk-openai")
        policy = EloLLMProgressionPolicy(settings)
        candidates = _sample_candidates()
        context = _make_context()

        expected_decision = {
            "selected_slug": "window-high",
            "target_action": "step_up",
            "par_seconds": 1350,
            "focus_note": "Push sliding window invariant with frequency map pruning.",
        }
        route = respx.post("https://api.openai.com/v1/chat/completions").mock(
            return_value=httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": json.dumps(expected_decision),
                            }
                        }
                    ]
                },
            )
        )

        decision = await policy.select_next(context, candidates)

        assert route.called
        request = route.calls[0].request
        assert request.headers["authorization"] == "Bearer sk-openai"
        sent_body = json.loads(request.content)
        assert sent_body["model"] == "gpt-4o-mini"
        assert "window-high" in sent_body["messages"][1]["content"]

        assert decision == SelectionDecision.model_validate(expected_decision)
        assert policy.last_used_fallback is False
        assert policy.last_fallback_reason is None

    @respx.mock
    async def test_respects_custom_base_url(self) -> None:
        settings = _make_settings(
            provider="openai",
            model="gpt-4o-mini",
            api_key="sk-proxy",
            base_url="https://llm-gateway.local/v1",
        )
        policy = EloLLMProgressionPolicy(settings)
        candidates = _sample_candidates()

        route = respx.post("https://llm-gateway.local/v1/chat/completions").mock(
            return_value=httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "content": json.dumps(
                                    {
                                        "selected_slug": "subarray-easy",
                                        "target_action": "step_down",
                                        "par_seconds": 750,
                                        "focus_note": "Reset cleanly with two-pointer bounds.",
                                    }
                                )
                            }
                        }
                    ]
                },
            )
        )

        decision = await policy.select_next(_make_context(), candidates)
        assert route.called
        assert decision.selected_slug == "subarray-easy"
        assert policy.last_used_fallback is False

    @respx.mock
    async def test_valid_gemini_response(self) -> None:
        settings = _make_settings(
            provider="gemini",
            model="gemini-2.5-flash",
            api_key="gem-key",
        )
        policy = EloLLMProgressionPolicy(settings)
        candidates = _sample_candidates()

        expected_decision = {
            "selected_slug": "window-mid-exact",
            "target_action": "hold_and_reinforce",
            "par_seconds": 1200,
            "focus_note": "Consolidate shrinking window condition on first try.",
        }
        route = respx.post(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
        ).mock(
            return_value=httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {"text": json.dumps(expected_decision)},
                                ]
                            }
                        }
                    ]
                },
            )
        )

        decision = await policy.select_next(_make_context(), candidates)

        assert route.called
        assert route.calls[0].request.headers["x-goog-api-key"] == "gem-key"
        assert decision == SelectionDecision.model_validate(expected_decision)
        assert policy.last_used_fallback is False

    @respx.mock
    @pytest.mark.parametrize("use_fences", [False, True])
    async def test_valid_anthropic_response_plain_and_fenced(self, use_fences: bool) -> None:
        settings = _make_settings(
            provider="anthropic",
            model="claude-3-5-haiku-latest",
            api_key="ant-key",
        )
        policy = EloLLMProgressionPolicy(settings)
        candidates = _sample_candidates()

        expected_decision = {
            "selected_slug": "window-hard",
            "target_action": "step_up",
            "par_seconds": 1800,
            "focus_note": "Stretch goal: maintain O(n) window validity counter.",
        }
        raw_payload = json.dumps(expected_decision)
        if use_fences:
            raw_payload = f"```json\n{raw_payload}\n```"

        route = respx.post("https://api.anthropic.com/v1/messages").mock(
            return_value=httpx.Response(
                200,
                json={
                    "content": [
                        {"type": "text", "text": raw_payload},
                    ]
                },
            )
        )

        decision = await policy.select_next(_make_context(), candidates)

        assert route.called
        headers = route.calls[0].request.headers
        assert headers["x-api-key"] == "ant-key"
        assert headers["anthropic-version"] == "2023-06-01"
        assert decision == SelectionDecision.model_validate(expected_decision)
        assert policy.last_used_fallback is False

    @respx.mock
    async def test_hallucinated_slug_rejected_and_falls_back(self) -> None:
        settings = _make_settings(provider="openai", api_key="sk-test")
        fallback = RuleBasedEloPolicy()
        policy = EloLLMProgressionPolicy(settings, fallback_policy=fallback)
        candidates = _sample_candidates()
        context = _make_context()

        expected_fallback = await fallback.select_next(context, candidates)

        respx.post("https://api.openai.com/v1/chat/completions").mock(
            return_value=httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "content": json.dumps(
                                    {
                                        "selected_slug": "invented-problem-not-in-list",
                                        "target_action": "step_up",
                                        "par_seconds": 1200,
                                        "focus_note": "Try this invented problem.",
                                    }
                                )
                            }
                        }
                    ]
                },
            )
        )

        decision = await policy.select_next(context, candidates)
        assert decision == expected_fallback
        assert policy.last_used_fallback is True
        assert policy.last_fallback_reason is not None
        assert "hallucinated_slug" in policy.last_fallback_reason

    @respx.mock
    @pytest.mark.parametrize(
        "content_text",
        [
            "not valid json at all",
            json.dumps(
                {
                    "selected_slug": "window-high",
                    "target_action": "step_up",
                    "par_seconds": 120,  # below minimum 300
                    "focus_note": "Too short par.",
                }
            ),
            json.dumps(
                {
                    "selected_slug": "window-high",
                    "target_action": "step_up",
                    "par_seconds": 5000,  # above maximum 3600
                    "focus_note": "Too long par.",
                }
            ),
        ],
    )
    async def test_invalid_json_or_out_of_range_par_falls_back(self, content_text: str) -> None:
        settings = _make_settings(provider="openai", api_key="sk-test")
        fallback = RuleBasedEloPolicy()
        policy = EloLLMProgressionPolicy(settings, fallback_policy=fallback)
        candidates = _sample_candidates()
        context = _make_context()
        expected_fallback = await fallback.select_next(context, candidates)

        respx.post("https://api.openai.com/v1/chat/completions").mock(
            return_value=httpx.Response(
                200,
                json={"choices": [{"message": {"content": content_text}}]},
            )
        )

        decision = await policy.select_next(context, candidates)
        assert decision == expected_fallback
        assert policy.last_used_fallback is True
        assert policy.last_fallback_reason is not None

    @respx.mock
    @pytest.mark.parametrize(
        "mock_kwargs, expected_reason_substr",
        [
            ({"return_value": httpx.Response(500, json={"error": "server error"})}, "500"),
            ({"side_effect": httpx.ReadTimeout("request timed out")}, "timeout"),
        ],
    )
    async def test_http_500_and_read_timeout_fall_back(
        self,
        mock_kwargs: dict[str, Any],
        expected_reason_substr: str,
    ) -> None:
        settings = _make_settings(provider="openai", api_key="sk-test", timeout_seconds=1.5)
        fallback = RuleBasedEloPolicy()
        policy = EloLLMProgressionPolicy(settings, fallback_policy=fallback)
        candidates = _sample_candidates()
        context = _make_context()
        expected_fallback = await fallback.select_next(context, candidates)

        respx.post("https://api.openai.com/v1/chat/completions").mock(**mock_kwargs)

        decision = await policy.select_next(context, candidates)
        assert decision == expected_fallback
        assert policy.last_used_fallback is True
        assert policy.last_fallback_reason is not None
        assert expected_reason_substr in policy.last_fallback_reason

    @respx.mock
    @pytest.mark.parametrize("missing_key", [None, "", "   "])
    async def test_missing_api_key_falls_back_without_http_request(
        self,
        missing_key: str | None,
    ) -> None:
        settings = _make_settings(provider="openai", api_key=missing_key)
        fallback = RuleBasedEloPolicy()
        policy = EloLLMProgressionPolicy(settings, fallback_policy=fallback)
        candidates = _sample_candidates()
        context = _make_context()

        expected_fallback = await fallback.select_next(context, candidates)
        decision = await policy.select_next(context, candidates)

        assert decision == expected_fallback
        assert policy.last_used_fallback is True
        assert policy.last_fallback_reason == "missing_api_key"

    async def test_missing_api_key_with_injected_client_makes_no_http_request(self) -> None:
        def _fail_if_called(request: httpx.Request) -> httpx.Response:
            raise AssertionError(f"Unexpected HTTP request made: {request.url}")

        async with httpx.AsyncClient(transport=httpx.MockTransport(_fail_if_called)) as client:
            settings = _make_settings(provider="openai", api_key=None)
            fallback = RuleBasedEloPolicy()
            policy = EloLLMProgressionPolicy(settings, fallback_policy=fallback, client=client)
            candidates = _sample_candidates()
            context = _make_context()

            expected_fallback = await fallback.select_next(context, candidates)
            decision = await policy.select_next(context, candidates)

        assert decision == expected_fallback
        assert policy.last_used_fallback is True
        assert policy.last_fallback_reason == "missing_api_key"

    @respx.mock
    async def test_resets_fallback_flags_on_subsequent_success(self) -> None:
        settings = _make_settings(provider="openai", api_key="sk-test")
        policy = EloLLMProgressionPolicy(settings)
        candidates = _sample_candidates()
        context = _make_context()

        route = respx.post("https://api.openai.com/v1/chat/completions").mock(
            side_effect=[
                httpx.Response(500),
                httpx.Response(
                    200,
                    json={
                        "choices": [
                            {
                                "message": {
                                    "content": json.dumps(
                                        {
                                            "selected_slug": "window-high",
                                            "target_action": "step_up",
                                            "par_seconds": 1300,
                                            "focus_note": "Focus on window shrinking.",
                                        }
                                    )
                                }
                            }
                        ]
                    },
                ),
            ]
        )

        await policy.select_next(context, candidates)
        assert policy.last_used_fallback is True
        assert policy.last_fallback_reason is not None

        second = await policy.select_next(context, candidates)
        assert route.call_count == 2
        assert second.selected_slug == "window-high"
        assert policy.last_used_fallback is False
        assert policy.last_fallback_reason is None
