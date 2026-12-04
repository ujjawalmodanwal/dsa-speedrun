"""Phase 4 Retrieve-then-Rank LLM selector and deterministic Elo fallback policy."""

from __future__ import annotations

import json
import logging
import re
from contextlib import nullcontext
from typing import Any, Literal, Sequence

import httpx
from pydantic import ValidationError

from speedrun.config import SpeedrunSettings
from speedrun.core.interfaces import ProgressionPolicy
from speedrun.core.models import (
    ChallengeSpec,
    RunContext,
    SelectionDecision,
    SplitRecord,
)
from speedrun.curation.fallback_elo import default_par_seconds

logger = logging.getLogger(__name__)

_SELECTOR_SYSTEM_PROMPT = (
    "You are an adaptive DSA Speedrun coach. Given the user's topic Elo, "
    "target Elo window, prior splits in this run, and a candidate shortlist, "
    "select exactly ONE candidate from the candidates list and set par_seconds "
    "(300-3600). Respond ONLY with a valid JSON object matching:\n"
    '{"selected_slug": "<exact slug from candidates>", '
    '"target_action": "step_up | hold_and_reinforce | step_down", '
    '"par_seconds": <int 300..3600>, '
    '"focus_note": "<concise coaching note <= 160 chars>"}'
)

_ANCHORED_FENCE_RE = re.compile(
    r"^\s*```(?:[a-zA-Z0-9_-]+)?\s*(.*?)\s*```\s*$",
    re.DOTALL,
)
_EMBEDDED_FENCE_RE = re.compile(
    r"```(?:json)?\s*(.*?)\s*```",
    re.DOTALL | re.IGNORECASE,
)


def _count_remote_failures(split: SplitRecord) -> int:
    """Count failed remote submissions, falling back to aggregate count when absent."""
    remote_attempts = [attempt for attempt in split.attempts if attempt.source == "remote"]
    if remote_attempts:
        return sum(1 for attempt in remote_attempts if attempt.verdict != "AC")
    if split.final_status == "abandoned":
        return max(0, split.remote_attempt_count)
    return max(0, split.remote_attempt_count - 1)


def _determine_target_action(
    context: RunContext,
) -> Literal["step_up", "hold_and_reinforce", "step_down"]:
    """Determine target_action from the most recent prior split in the run."""
    if not context.prior_splits:
        return "hold_and_reinforce"

    last_split = context.prior_splits[-1]
    if last_split.final_status in ("skipped", "abandoned"):
        return "step_down"

    actual_seconds = (last_split.duration_ms or 0) / 1000.0
    remote_failures = _count_remote_failures(last_split)
    if actual_seconds > last_split.par_seconds or remote_failures >= 2:
        return "hold_and_reinforce"

    return "step_up"


def _build_focus_note(
    chosen: ChallengeSpec,
    target_action: Literal["step_up", "hold_and_reinforce", "step_down"],
    par_seconds: int,
    topic_slug: str,
) -> str:
    """Build a concise coaching focus note guaranteed to fit within 160 characters."""
    tags_label = ", ".join(chosen.tags[:2]) if chosen.tags else topic_slug
    elo = round(chosen.effective_elo)
    par_minutes = max(1, round(par_seconds / 60))

    if target_action == "step_up":
        note = (
            f"Step up to {chosen.difficulty} ({elo} Elo) on {tags_label}; "
            f"target {par_minutes}m par."
        )
    elif target_action == "step_down":
        note = (
            f"Step down to {chosen.difficulty} ({elo} Elo) on {tags_label}; "
            "rebuild clean execution."
        )
    else:
        note = (
            f"Reinforce {tags_label} at {chosen.difficulty} ({elo} Elo); "
            f"aim for clean AC in {par_minutes}m."
        )

    if len(note) <= 160:
        return note
    return note[:157].rstrip() + "..."


def _strip_code_fences(raw_text: str) -> str:
    """Strip markdown code fences from an LLM response if present."""
    text = raw_text.strip()
    anchored = _ANCHORED_FENCE_RE.match(text)
    if anchored:
        return anchored.group(1).strip()

    embedded = _EMBEDDED_FENCE_RE.search(text)
    if embedded:
        return embedded.group(1).strip()

    return text


def _join_text_parts(parts: Any, *, require_text_type: bool = False) -> str:
    """Concatenate text strings from structured LLM content block lists."""
    if not isinstance(parts, list):
        return ""
    chunks: list[str] = []
    for part in parts:
        if isinstance(part, str) and not require_text_type:
            chunks.append(part)
        elif isinstance(part, dict):
            if require_text_type and part.get("type", "text") != "text":
                continue
            text = part.get("text")
            if isinstance(text, str):
                chunks.append(text)
    return "".join(chunks)


def _extract_provider_text(provider: str, data: Any) -> str:
    """Extract the model's text payload from OpenAI, Gemini, or Anthropic JSON responses."""
    if not isinstance(data, dict):
        raise ValueError("LLM response body must be a JSON object.")

    if provider == "openai":
        choices = data.get("choices")
        if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
            raise ValueError("OpenAI response missing choices.")
        message = choices[0].get("message")
        if not isinstance(message, dict):
            raise ValueError("OpenAI response missing message.")
        content = message.get("content")
        if isinstance(content, str):
            return content
        joined = _join_text_parts(content)
        if joined:
            return joined
        raise ValueError("OpenAI response missing text content.")

    if provider == "gemini":
        candidates = data.get("candidates")
        if (
            not isinstance(candidates, list)
            or not candidates
            or not isinstance(candidates[0], dict)
        ):
            raise ValueError("Gemini response missing candidates.")
        content = candidates[0].get("content")
        if not isinstance(content, dict):
            raise ValueError("Gemini response missing content.")
        joined = _join_text_parts(content.get("parts"))
        if joined:
            return joined
        raise ValueError("Gemini response missing text parts.")

    if provider == "anthropic":
        content = data.get("content")
        if isinstance(content, str):
            return content
        joined = _join_text_parts(content, require_text_type=True)
        if joined:
            return joined
        raise ValueError("Anthropic response missing text content.")

    raise ValueError(f"Unsupported LLM provider: {provider!r}")


class RuleBasedEloPolicy(ProgressionPolicy):
    """Deterministic fallback policy picking the candidate closest to target window midpoint."""

    async def select_next(
        self,
        context: RunContext,
        candidates: Sequence[ChallengeSpec],
    ) -> SelectionDecision:
        """Select the next challenge deterministically from the candidate shortlist."""
        if not candidates:
            raise ValueError("Cannot select next challenge from an empty candidate list.")

        low, high = context.target_elo_window
        midpoint = (low + high) / 2.0

        chosen = min(
            candidates,
            key=lambda c: (
                abs(c.effective_elo - midpoint),
                c.effective_elo,
                c.frontend_id,
                c.challenge_id,
            ),
        )

        target_action = _determine_target_action(context)
        par_seconds = max(
            300,
            min(3600, int(default_par_seconds(chosen.effective_elo, context.user_topic_elo))),
        )
        focus_note = _build_focus_note(chosen, target_action, par_seconds, context.topic_slug)

        return SelectionDecision(
            selected_slug=chosen.challenge_id,
            target_action=target_action,
            par_seconds=par_seconds,
            focus_note=focus_note,
        )


def build_selector_payload(
    context: RunContext,
    candidates: Sequence[ChallengeSpec],
) -> dict[str, Any]:
    """Build the compact Section 8 JSON payload for the Retrieve-then-Rank LLM selector."""
    prior_splits_in_run: list[dict[str, Any]] = []
    for split in context.prior_splits:
        remote_attempts = [
            {
                "verdict": attempt.verdict,
                "error_summary": attempt.error_summary,
            }
            for attempt in split.attempts
            if attempt.source == "remote"
        ]
        actual_seconds = (
            round(split.duration_ms / 1000.0, 1)
            if split.duration_ms is not None
            else None
        )
        prior_splits_in_run.append(
            {
                "slug": split.problem_slug,
                "elo": round(split.problem_elo, 1),
                "par_seconds": split.par_seconds,
                "actual_seconds": actual_seconds,
                "final_status": split.final_status,
                "remote_attempts": remote_attempts,
            }
        )

    candidate_entries = [
        {
            "slug": c.challenge_id,
            "title": c.title,
            "difficulty": c.difficulty,
            "elo": round(c.effective_elo, 1),
            "ac_rate": round(c.ac_rate, 1),
            "tags": list(c.tags[:5]),
        }
        for c in candidates
    ]

    return {
        "topic": context.topic_slug,
        "split_index": context.split_index,
        "target_splits": context.target_splits,
        "user_topic_elo": round(context.user_topic_elo, 1),
        "target_elo_window": [
            round(context.target_elo_window[0], 1),
            round(context.target_elo_window[1], 1),
        ],
        "prior_splits_in_run": prior_splits_in_run,
        "candidates": candidate_entries,
    }


class EloLLMProgressionPolicy(ProgressionPolicy):
    """Retrieve-then-Rank progression policy using an LLM with strict deterministic fallback."""

    def __init__(
        self,
        settings: SpeedrunSettings,
        fallback_policy: ProgressionPolicy | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.settings = settings
        self.fallback_policy: ProgressionPolicy = fallback_policy or RuleBasedEloPolicy()
        self.client = client
        self.last_used_fallback: bool = False
        self.last_fallback_reason: str | None = None

    async def _fallback(
        self,
        context: RunContext,
        candidates: Sequence[ChallengeSpec],
        reason: str,
    ) -> SelectionDecision:
        self.last_used_fallback = True
        self.last_fallback_reason = reason
        logger.warning("LLM selector falling back (%s)", reason)
        return await self.fallback_policy.select_next(context, candidates)

    def _build_provider_request(
        self,
        api_key: str,
        user_prompt: str,
    ) -> tuple[str, dict[str, str], dict[str, Any]]:
        """Build URL, headers, and JSON body for the configured LLM provider."""
        provider = self.settings.llm_provider
        model = self.settings.llm_model
        custom_base = self.settings.llm_base_url.rstrip("/") if self.settings.llm_base_url else None

        if provider == "openai":
            base = custom_base or "https://api.openai.com/v1"
            if base.endswith("/chat/completions"):
                url = base
            elif base.endswith("/v1"):
                url = f"{base}/chat/completions"
            else:
                url = f"{base}/v1/chat/completions"
            headers = {
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            }
            body: dict[str, Any] = {
                "model": model,
                "temperature": 0.2,
                "response_format": {"type": "json_object"},
                "messages": [
                    {"role": "system", "content": _SELECTOR_SYSTEM_PROMPT},
                    {"role": "user", "content": user_prompt},
                ],
            }
            return url, headers, body

        if provider == "gemini":
            base = custom_base or "https://generativelanguage.googleapis.com"
            if base.endswith(":generateContent"):
                url = base
            elif base.endswith("/models"):
                url = f"{base}/{model}:generateContent"
            elif base.endswith("/v1beta") or base.endswith("/v1"):
                url = f"{base}/models/{model}:generateContent"
            else:
                url = f"{base}/v1beta/models/{model}:generateContent"
            headers = {
                "x-goog-api-key": api_key,
                "Content-Type": "application/json",
            }
            body = {
                "systemInstruction": {"parts": [{"text": _SELECTOR_SYSTEM_PROMPT}]},
                "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
                "generationConfig": {
                    "temperature": 0.2,
                    "responseMimeType": "application/json",
                },
            }
            return url, headers, body

        if provider == "anthropic":
            base = custom_base or "https://api.anthropic.com/v1"
            if base.endswith("/messages"):
                url = base
            elif base.endswith("/v1"):
                url = f"{base}/messages"
            else:
                url = f"{base}/v1/messages"
            headers = {
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
                "Content-Type": "application/json",
            }
            body = {
                "model": model,
                "max_tokens": 512,
                "temperature": 0.2,
                "system": _SELECTOR_SYSTEM_PROMPT,
                "messages": [{"role": "user", "content": user_prompt}],
            }
            return url, headers, body

        raise ValueError(f"Unsupported LLM provider: {provider!r}")

    async def select_next(
        self,
        context: RunContext,
        candidates: Sequence[ChallengeSpec],
    ) -> SelectionDecision:
        """Select the next challenge via LLM ranking, falling back safely on any failure."""
        if not candidates:
            raise ValueError("Cannot select next challenge from an empty candidate list.")

        self.last_used_fallback = False
        self.last_fallback_reason = None

        api_key = (self.settings.llm_api_key or "").strip()
        if not api_key:
            return await self._fallback(context, candidates, "missing_api_key")

        payload = build_selector_payload(context, candidates)
        user_prompt = json.dumps(payload, separators=(",", ":"))

        try:
            url, headers, body = self._build_provider_request(api_key, user_prompt)
        except ValueError as exc:
            return await self._fallback(context, candidates, f"config_error: {exc}")

        try:
            client_ctx = (
                nullcontext(self.client)
                if self.client is not None
                else httpx.AsyncClient(timeout=self.settings.llm_timeout_seconds)
            )
            async with client_ctx as active_client:
                response = await active_client.post(
                    url,
                    headers=headers,
                    json=body,
                    timeout=self.settings.llm_timeout_seconds,
                )
                response.raise_for_status()
                response_data = response.json()

            raw_text = _extract_provider_text(self.settings.llm_provider, response_data)
            parsed = json.loads(_strip_code_fences(raw_text))
            decision = SelectionDecision.model_validate(parsed)
        except httpx.TimeoutException as exc:
            return await self._fallback(context, candidates, f"timeout: {exc}")
        except httpx.HTTPStatusError as exc:
            return await self._fallback(
                context,
                candidates,
                f"http_status_error: {exc.response.status_code}",
            )
        except httpx.HTTPError as exc:
            return await self._fallback(context, candidates, f"http_error: {exc}")
        except (
            json.JSONDecodeError,
            ValidationError,
            ValueError,
            TypeError,
            KeyError,
            IndexError,
        ) as exc:
            return await self._fallback(context, candidates, f"invalid_response: {exc}")

        candidate_slugs = {c.challenge_id for c in candidates}
        if decision.selected_slug not in candidate_slugs:
            return await self._fallback(
                context,
                candidates,
                f"hallucinated_slug: {decision.selected_slug}",
            )

        return decision
