"""Zerotrac problem Elo rating fetcher, parser, and local cache helpers."""

from __future__ import annotations

import json
import math
from contextlib import nullcontext
from pathlib import Path
from typing import TYPE_CHECKING, Any

import httpx

if TYPE_CHECKING:
    from speedrun.storage.repositories import ProblemRepository

ZEROTRAC_URL = "https://raw.githubusercontent.com/zerotrac/leetcode_problem_rating/main/data.json"


def _parse_rating_value(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        return None
    try:
        rating = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(rating) or rating <= 0.0:
        return None
    return rating


def parse_zerotrac_ratings(payload: list[dict[str, Any]]) -> dict[str, float]:
    """Parse Zerotrac JSON entries into a {slug: rating} mapping, ignoring invalid rows."""
    if not isinstance(payload, list):
        return {}

    ratings: dict[str, float] = {}
    for entry in payload:
        if not isinstance(entry, dict):
            continue
        raw_slug = entry.get("TitleSlug")
        if not isinstance(raw_slug, str):
            continue
        slug = raw_slug.strip()
        if not slug:
            continue
        rating = _parse_rating_value(entry.get("Rating"))
        if rating is None:
            continue
        ratings[slug] = rating

    return ratings


def load_cached_zerotrac(cache_path: Path) -> dict[str, float]:
    """Load cached Zerotrac {slug: rating} JSON from disk, returning {} if absent or invalid."""
    if not cache_path.exists():
        return {}

    try:
        data = json.loads(cache_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}

    if isinstance(data, list):
        return parse_zerotrac_ratings(data)

    if not isinstance(data, dict):
        return {}

    ratings: dict[str, float] = {}
    for raw_slug, raw_rating in data.items():
        if not isinstance(raw_slug, str):
            continue
        slug = raw_slug.strip()
        if not slug:
            continue
        rating = _parse_rating_value(raw_rating)
        if rating is not None:
            ratings[slug] = rating

    return ratings


def save_cached_zerotrac(cache_path: Path, ratings: dict[str, float]) -> None:
    """Persist parsed Zerotrac ratings dictionary as formatted JSON."""
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(ratings, indent=2, sort_keys=True) + "\n", encoding="utf-8")


async def fetch_zerotrac_ratings(
    url: str = ZEROTRAC_URL,
    client: httpx.AsyncClient | None = None,
) -> dict[str, float]:
    """Fetch and parse Zerotrac ratings JSON over HTTP."""
    client_ctx = (
        nullcontext(client)
        if client is not None
        else httpx.AsyncClient(timeout=30.0, follow_redirects=True)
    )
    async with client_ctx as active_client:
        response = await active_client.get(url)
        response.raise_for_status()
        payload = response.json()
    return parse_zerotrac_ratings(payload)


async def sync_zerotrac_ratings(
    repo: ProblemRepository,
    cache_path: Path | None = None,
    client: httpx.AsyncClient | None = None,
    url: str = ZEROTRAC_URL,
) -> tuple[int, int]:
    """Fetch Zerotrac ratings, optionally cache them, and apply to the repository."""
    ratings = await fetch_zerotrac_ratings(url=url, client=client)
    if cache_path is not None:
        save_cached_zerotrac(cache_path, ratings)
    updated_count = repo.apply_zerotrac_ratings(ratings)
    return (len(ratings), updated_count)
