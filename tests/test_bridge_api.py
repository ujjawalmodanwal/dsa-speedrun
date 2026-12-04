"""Unit and integration tests for the Phase 3 localhost FastAPI + WebSocket bridge."""

from __future__ import annotations

import asyncio
import concurrent.futures
import json
from pathlib import Path

import httpx
import pytest
from fastapi import WebSocketDisconnect
from fastapi.testclient import TestClient

from speedrun.bridge import (
    BridgeCoordinator,
    BridgeError,
    BridgeTimeoutError,
    EmbeddedBridgeServer,
    LeetCodeBridgeProvider,
    create_bridge_app,
)
from speedrun.config import SpeedrunSettings
from speedrun.core.models import ChallengeSpec, RemoteVerdict
from speedrun.curation.fallback_elo import estimate_fallback_elo
from speedrun.storage.db import Database
from speedrun.storage.repositories import ProblemRepository

TOKEN = "test-bridge-secret-token"


def _make_coordinator(
    tmp_path: Path,
    *,
    token: str = TOKEN,
    zerotrac_cache_path: Path | None = None,
    fetch_timeout_seconds: float = 2.0,
    ping_interval: float = 20.0,
) -> tuple[BridgeCoordinator, ProblemRepository, SpeedrunSettings]:
    db_path = tmp_path / "speedrun.db"
    settings = SpeedrunSettings(
        bridge_token=token,
        data_dir=tmp_path,
        db_path=db_path,
        fetch_timeout_seconds=fetch_timeout_seconds,
    )
    db = Database(db_path)
    db.init_schema()
    repo = ProblemRepository(db)
    coordinator = BridgeCoordinator(
        settings=settings,
        problem_repo=repo,
        zerotrac_cache_path=zerotrac_cache_path,
        ping_interval=ping_interval,
    )
    return coordinator, repo, settings


def test_endpoints_reject_missing_or_invalid_token(tmp_path: Path) -> None:
    coordinator, _, _ = _make_coordinator(tmp_path)
    app = create_bridge_app(coordinator)

    sync_body = {"questions": []}
    payload_body = {
        "title": "Two Sum",
        "slug": "two-sum",
        "difficulty": "Easy",
    }
    verdict_body = {
        "slug": "two-sum",
        "status_msg": "Accepted",
    }

    with TestClient(app) as client:
        for headers in ({}, {"X-Speedrun-Token": "wrong-token"}, {"X-Speedrun-Token": ""}):
            assert client.get("/health", headers=headers).status_code == 401
            assert client.post("/bridge/sync-catalog", json=sync_body, headers=headers).status_code == 401
            assert client.post("/bridge/problem-payload", json=payload_body, headers=headers).status_code == 401
            assert client.post("/bridge/verdict", json=verdict_body, headers=headers).status_code == 401

    empty_coordinator, _, _ = _make_coordinator(tmp_path / "empty", token="")
    empty_app = create_bridge_app(empty_coordinator)
    with TestClient(empty_app) as empty_client:
        assert empty_client.get("/health").status_code == 401
        assert empty_client.get("/health", headers={"X-Speedrun-Token": ""}).status_code == 401
        assert empty_client.get("/health", headers={"X-Speedrun-Token": "anything"}).status_code == 401


def test_health_reports_extension_connection_state(tmp_path: Path) -> None:
    coordinator, _, _ = _make_coordinator(tmp_path)
    app = create_bridge_app(coordinator)
    headers = {"X-Speedrun-Token": TOKEN}

    with TestClient(app) as client:
        resp = client.get("/health", headers=headers)
        assert resp.status_code == 200
        assert resp.json() == {"status": "ok", "extension_connected": False}

        with client.websocket_connect("/ws/extension", headers=headers):
            resp_connected = client.get("/health", headers=headers)
            assert resp_connected.status_code == 200
            assert resp_connected.json() == {"status": "ok", "extension_connected": True}

        resp_after = client.get("/health", headers=headers)
        assert resp_after.status_code == 200
        assert resp_after.json() == {"status": "ok", "extension_connected": False}


def test_sync_catalog_upserts_problems_tags_zerotrac_and_preserves_existing_elo(
    tmp_path: Path,
) -> None:
    zerotrac_cache = tmp_path / "zerotrac.json"
    zerotrac_cache.write_text(json.dumps({"two-sum": 1205.5}), encoding="utf-8")

    coordinator, repo, _ = _make_coordinator(tmp_path, zerotrac_cache_path=zerotrac_cache)
    app = create_bridge_app(coordinator)
    headers = {"X-Speedrun-Token": TOKEN}

    catalog_payload = {
        "total": 3,
        "questions": [
            {
                "frontendQuestionId": "1",
                "title": "Two Sum",
                "titleSlug": "two-sum",
                "difficulty": "Easy",
                "acRate": 54.0,
                "paidOnly": False,
                "status": "ac",
                "topicTags": [
                    {"slug": "array", "name": "Array"},
                    {"slug": "hash-table", "name": "Hash Table"},
                ],
                "isDesignProblem": False,
            },
            {
                "frontendQuestionId": 146,
                "title": "LRU Cache",
                "titleSlug": "lru-cache",
                "difficulty": "Medium",
                "acRate": 43.0,
                "paidOnly": False,
                "status": None,
                "topicTags": [{"slug": "design", "name": "Design"}],
                "isDesignProblem": True,
            },
            {
                "frontendQuestionId": "999",
                "title": "Paid Hard Problem",
                "titleSlug": "paid-hard",
                "difficulty": "Hard",
                "acRate": 25.0,
                "paidOnly": True,
                "status": "notac",
                "topicTags": [],
            },
        ],
    }

    with TestClient(app) as client:
        resp = client.post("/bridge/sync-catalog", json=catalog_payload, headers=headers)
        assert resp.status_code == 200
        assert resp.json() == {"status": "ok", "upserted": 3}

    two_sum = repo.get_problem("two-sum")
    assert two_sum is not None
    assert two_sum.frontend_id == 1
    assert two_sum.zerotrac_elo == pytest.approx(1205.5)
    assert two_sum.effective_elo == pytest.approx(1205.5)
    assert two_sum.is_solved_on_lc is True
    assert two_sum.is_design_problem is False
    assert two_sum.tags == ["array", "hash-table"]

    lru = repo.get_problem("lru-cache")
    assert lru is not None
    assert lru.frontend_id == 146
    assert lru.zerotrac_elo is None
    assert lru.effective_elo == pytest.approx(estimate_fallback_elo("Medium", 43.0))
    assert lru.is_solved_on_lc is False
    assert lru.is_design_problem is True
    assert lru.tags == ["design"]

    paid_hard = repo.get_problem("paid-hard")
    assert paid_hard is not None
    assert paid_hard.is_paid_only is True
    assert paid_hard.is_solved_on_lc is False
    assert paid_hard.effective_elo == pytest.approx(estimate_fallback_elo("Hard", 25.0))

    tag_map = {slug: (name, count) for slug, name, count in repo.list_topic_tags()}
    assert tag_map["array"] == ("Array", 1)
    assert tag_map["hash-table"] == ("Hash Table", 1)
    assert tag_map["design"] == ("Design", 1)

    # Re-sync using `items` alias without a Zerotrac cache: existing zerotrac_elo must be preserved
    zerotrac_cache.unlink()
    coordinator_no_cache = BridgeCoordinator(
        settings=coordinator.settings,
        problem_repo=repo,
        zerotrac_cache_path=None,
    )
    app_no_cache = create_bridge_app(coordinator_no_cache)
    with TestClient(app_no_cache) as client:
        resp2 = client.post(
            "/bridge/sync-catalog",
            json={
                "items": [
                    {
                        "frontendQuestionId": 1,
                        "title": "Two Sum",
                        "titleSlug": "two-sum",
                        "difficulty": "Easy",
                        "acRate": 54.0,
                        "status": "ac",
                        "topicTags": [{"slug": "array", "name": "Array"}],
                    }
                ]
            },
            headers=headers,
        )
        assert resp2.status_code == 200
        assert resp2.json() == {"status": "ok", "upserted": 1}

    two_sum_after = repo.get_problem("two-sum")
    assert two_sum_after is not None
    assert two_sum_after.zerotrac_elo == pytest.approx(1205.5)
    assert two_sum_after.effective_elo == pytest.approx(1205.5)


def test_websocket_auth_ping_and_command_dispatch(tmp_path: Path) -> None:
    coordinator, _, _ = _make_coordinator(tmp_path, ping_interval=0.05)
    app = create_bridge_app(coordinator)

    with TestClient(app) as client:
        with pytest.raises(WebSocketDisconnect) as exc_missing:
            with client.websocket_connect("/ws/extension"):
                pass
        assert exc_missing.value.code == 1008

        with pytest.raises(WebSocketDisconnect) as exc_query:
            with client.websocket_connect("/ws/extension?token=wrong"):
                pass
        assert exc_query.value.code == 1008

        with pytest.raises(WebSocketDisconnect) as exc_header:
            with client.websocket_connect(
                "/ws/extension",
                headers={"X-Speedrun-Token": "wrong"},
            ):
                pass
        assert exc_header.value.code == 1008

        with client.websocket_connect(f"/ws/extension?token={TOKEN}") as ws:
            # Keepalive PING frame arrives automatically from ping loop
            ping_frame = ws.receive_json()
            assert ping_frame == {"type": "PING"}

            # Client-initiated PING gets PONG
            ws.send_json({"type": "PING"})
            while True:
                frame = ws.receive_json()
                if frame["type"] == "PONG":
                    break
            assert frame == {"type": "PONG"}

            with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
                assert pool.submit(asyncio.run, coordinator.open_problem("two-sum")).result(timeout=3.0) is True
                while True:
                    msg = ws.receive_json()
                    if msg["type"] != "PING":
                        assert msg == {"type": "OPEN_PROBLEM", "slug": "two-sum"}
                        break

                assert pool.submit(asyncio.run, coordinator.focus_tab("two-sum")).result(timeout=3.0) is True
                while True:
                    msg = ws.receive_json()
                    if msg["type"] != "PING":
                        assert msg == {"type": "FOCUS_TAB", "slug": "two-sum"}
                        break


def test_bridge_provider_fetch_challenge_full_flow(tmp_path: Path) -> None:
    coordinator, _, _ = _make_coordinator(tmp_path, fetch_timeout_seconds=3.0)
    app = create_bridge_app(coordinator)
    provider = LeetCodeBridgeProvider(coordinator)
    headers = {"X-Speedrun-Token": TOKEN}

    with TestClient(app) as client:
        sync_resp = client.post(
            "/bridge/sync-catalog",
            headers=headers,
            json={
                "questions": [
                    {
                        "frontendQuestionId": 1,
                        "title": "Two Sum",
                        "titleSlug": "two-sum",
                        "difficulty": "Easy",
                        "acRate": 54.2,
                        "status": None,
                        "topicTags": [{"slug": "array", "name": "Array"}],
                    }
                ]
            },
        )
        assert sync_resp.status_code == 200

        with client.websocket_connect("/ws/extension", headers=headers) as ws:
            with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
                fetch_future = pool.submit(asyncio.run, provider.fetch_challenge("two-sum"))

                cmd = ws.receive_json()
                assert cmd == {"type": "OPEN_PROBLEM", "slug": "two-sum"}

                payload_resp = client.post(
                    "/bridge/problem-payload",
                    headers=headers,
                    json={
                        "title": "Two Sum",
                        "slug": "two-sum",
                        "difficulty": "Easy",
                        "frontend_id": 1,
                        "question_id": "1",
                        "topic_tags": [{"slug": "array", "name": "Array"}],
                        "content_html": (
                            "<p>Given an array of integers <code>nums</code> and an integer "
                            "<code>target</code>, return indices.</p>"
                            '<div class="example-block">'
                            "<p><strong>Input:</strong> nums = [2,7,11,15], target = 9</p>"
                            "<p><strong>Output:</strong> [0,1]</p>"
                            "</div>"
                            '<div class="example-block">'
                            "<p><strong>Input:</strong> nums = [3,2,4], target = 6</p>"
                            "<p><strong>Output:</strong> [1,2]</p>"
                            "</div>"
                        ),
                        "python3_starter_code": (
                            "class Solution:\n"
                            "    def twoSum(self, nums: List[int], target: int) -> List[int]:\n"
                            "        pass\n"
                        ),
                        "meta_data_json": json.dumps(
                            {
                                "name": "twoSum",
                                "params": [
                                    {"name": "nums", "type": "integer[]"},
                                    {"name": "target", "type": "integer"},
                                ],
                                "return": {"type": "integer[]"},
                            }
                        ),
                        "example_testcase_list": ["[2,7,11,15]\n9", "[3,2,4]\n6"],
                    },
                )
                assert payload_resp.status_code == 200
                assert payload_resp.json() == {"status": "ok", "slug": "two-sum"}

                spec = fetch_future.result(timeout=5.0)

    assert isinstance(spec, ChallengeSpec)
    assert spec.challenge_id == "two-sum"
    assert spec.frontend_id == 1
    assert spec.title == "Two Sum"
    assert spec.difficulty == "Easy"
    assert spec.effective_elo == pytest.approx(estimate_fallback_elo("Easy", 54.2))
    assert spec.ac_rate == pytest.approx(54.2)
    assert spec.tags == ["array"]
    assert "def twoSum" in spec.starter_code
    assert len(spec.sample_cases) == 2
    assert spec.sample_cases[0].args == [[2, 7, 11, 15], 9]
    assert spec.sample_cases[0].expected_value == [0, 1]
    assert spec.sample_cases[1].args == [[3, 2, 4], 6]
    assert spec.sample_cases[1].expected_value == [1, 2]
    assert spec.url == "https://leetcode.com/problems/two-sum/"


async def test_fetch_challenge_without_extension_raises_bridge_error(tmp_path: Path) -> None:
    coordinator, _, _ = _make_coordinator(tmp_path)
    provider = LeetCodeBridgeProvider(coordinator)

    with pytest.raises(BridgeError):
        await provider.fetch_challenge("two-sum")


def test_fetch_challenge_timeout_raises_bridge_timeout_error(tmp_path: Path) -> None:
    coordinator, _, _ = _make_coordinator(tmp_path, fetch_timeout_seconds=0.05)
    app = create_bridge_app(coordinator)
    provider = LeetCodeBridgeProvider(coordinator)
    headers = {"X-Speedrun-Token": TOKEN}

    with TestClient(app) as client:
        with client.websocket_connect("/ws/extension", headers=headers) as ws:
            with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
                fetch_future = pool.submit(asyncio.run, provider.fetch_challenge("slow-problem"))
                assert ws.receive_json() == {"type": "OPEN_PROBLEM", "slug": "slow-problem"}

                with pytest.raises(BridgeTimeoutError) as exc_info:
                    fetch_future.result(timeout=3.0)
                assert isinstance(exc_info.value, TimeoutError)

    assert "slow-problem" not in coordinator.pending_futures


async def test_wait_for_problem_same_loop_with_asgi_transport(tmp_path: Path) -> None:
    coordinator, _, _ = _make_coordinator(tmp_path, fetch_timeout_seconds=2.0)
    app = create_bridge_app(coordinator)
    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(transport=transport, base_url="http://127.0.0.1") as client:
        waiter = asyncio.create_task(coordinator.wait_for_problem("valid-parentheses"))
        await asyncio.sleep(0)

        resp = await client.post(
            "/bridge/problem-payload",
            headers={"X-Speedrun-Token": TOKEN},
            json={
                "title": "Valid Parentheses",
                "slug": "valid-parentheses",
                "difficulty": "Easy",
                "frontend_id": 20,
            },
        )
        assert resp.status_code == 200
        spec = await waiter
        assert spec.challenge_id == "valid-parentheses"
        assert spec.frontend_id == 20


def test_verdict_endpoint_maps_statuses_queues_and_notifies_listeners(tmp_path: Path) -> None:
    coordinator, _, _ = _make_coordinator(tmp_path)
    observed: list[RemoteVerdict] = []

    async def _on_verdict(verdict: RemoteVerdict) -> None:
        observed.append(verdict)

    coordinator.add_verdict_listener(_on_verdict)
    app = create_bridge_app(coordinator)
    headers = {"X-Speedrun-Token": TOKEN}

    cases = [
        ("Accepted", "AC"),
        ("Wrong Answer", "WA"),
        ("Time Limit Exceeded", "TLE"),
        ("Runtime Error", "RTE"),
        ("Memory Limit Exceeded", "MLE"),
        ("Compile Error", "CE"),
        ("Output Limit Exceeded", "ERROR"),
    ]

    with TestClient(app) as client:
        for idx, (status_msg, expected_code) in enumerate(cases):
            resp = client.post(
                "/bridge/verdict",
                headers=headers,
                json={
                    "slug": "two-sum",
                    "submission_id": f"sub-{idx}",
                    "status_msg": status_msg,
                    "runtime_ms": 42,
                    "memory_mb": 17.5,
                    "last_testcase": "[2,7,11,15]\n9",
                    "expected_output": "[0,1]",
                    "code_output": "[0,2]" if expected_code == "WA" else None,
                    "error_summary": "Line 4: ZeroDivisionError" if expected_code == "RTE" else None,
                },
            )
            assert resp.status_code == 200
            assert resp.json() == {
                "status": "ok",
                "verdict": expected_code,
                "slug": "two-sum",
            }

            queued = coordinator.verdict_queue.get_nowait()
            assert isinstance(queued, RemoteVerdict)
            assert queued.slug == "two-sum"
            assert queued.submission_id == f"sub-{idx}"
            assert queued.status_msg == status_msg
            assert queued.verdict == expected_code
            assert queued.runtime_ms == 42
            assert queued.memory_mb == pytest.approx(17.5)

    assert [item.verdict for item in observed] == [code for _, code in cases]


def test_embedded_bridge_server_validates_localhost_and_disables_signal_handlers(
    tmp_path: Path,
) -> None:
    coordinator, _, _ = _make_coordinator(tmp_path)
    app = create_bridge_app(coordinator)

    with pytest.raises(ValueError):
        EmbeddedBridgeServer(app, host="0.0.0.0", port=8765)

    srv_ip = EmbeddedBridgeServer(app, host="127.0.0.1", port=8765)
    assert srv_ip.config.host == "127.0.0.1"
    assert srv_ip.config.port == 8765
    assert srv_ip.config.log_level == "warning"
    assert srv_ip.server.install_signal_handlers() is None

    srv_name = EmbeddedBridgeServer(app, host="localhost", port=8766)
    assert srv_name.config.host == "localhost"
    assert srv_name.config.port == 8766
