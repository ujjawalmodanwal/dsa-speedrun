"""FastAPI + WebSocket localhost bridge coordinator, provider, and server."""

from __future__ import annotations

import asyncio
import contextlib
import hmac
import inspect
import json
import threading
from collections.abc import Awaitable, Callable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import uvicorn
from fastapi import (
    Depends,
    FastAPI,
    Header,
    HTTPException,
    WebSocket,
    WebSocketDisconnect,
    status,
)

from speedrun.bridge.protocol import (
    ProblemPayloadRequest,
    SyncCatalogRequest,
    SyncCatalogResponse,
    VerdictPayloadRequest,
    WSCommand,
)
from speedrun.config import SpeedrunSettings
from speedrun.core.interfaces import ChallengeProvider
from speedrun.core.models import ChallengeSpec, Problem, RemoteVerdict, TopicTag, utc_now
from speedrun.curation.fallback_elo import estimate_fallback_elo
from speedrun.curation.zerotrac import load_cached_zerotrac
from speedrun.runner.sample_parser import parse_challenge_from_graphql
from speedrun.storage.repositories import ProblemRepository

VerdictListener = Callable[[RemoteVerdict], Awaitable[None] | None]

_LOCALHOST_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})


class BridgeError(RuntimeError):
    """Raised when the Chrome extension bridge cannot fulfill a request."""


class BridgeTimeoutError(TimeoutError):
    """Raised when waiting for a problem payload from the bridge times out."""


def _is_valid_token(expected: str, provided: str | None) -> bool:
    if not expected or not provided:
        return False
    return hmac.compare_digest(expected, provided)


def _parse_frontend_id(value: int | str) -> int:
    if isinstance(value, bool):
        return 0
    if isinstance(value, int):
        return value
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return 0


def _parse_optional_iso_dt(value: str | None) -> datetime | None:
    if value is None:
        return None
    dt = datetime.fromisoformat(str(value))
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


async def _send_ws_text(
    websocket: WebSocket,
    ws_loop: asyncio.AbstractEventLoop,
    message: str,
) -> None:
    current_loop = asyncio.get_running_loop()
    if ws_loop is current_loop:
        await websocket.send_text(message)
        return
    if ws_loop.is_closed():
        raise RuntimeError("WebSocket event loop is closed")
    fut = asyncio.run_coroutine_threadsafe(websocket.send_text(message), ws_loop)
    await asyncio.wrap_future(fut)


def _resolve_future(future: asyncio.Future[ChallengeSpec], spec: ChallengeSpec) -> None:
    future_loop = future.get_loop()
    try:
        current_loop = asyncio.get_running_loop()
    except RuntimeError:
        current_loop = None

    if future_loop is current_loop:
        if not future.done():
            future.set_result(spec)
        return

    if not future_loop.is_closed():
        def _set_result() -> None:
            if not future.done():
                future.set_result(spec)

        future_loop.call_soon_threadsafe(_set_result)


class BridgeCoordinator:
    """Coordinates extension WebSocket sessions, problem fetches, and remote verdicts."""

    def __init__(
        self,
        settings: SpeedrunSettings,
        problem_repo: ProblemRepository,
        zerotrac_cache_path: Path | None = None,
        ping_interval: float = 20.0,
    ) -> None:
        self.settings = settings
        self.problem_repo = problem_repo
        self.zerotrac_cache_path = zerotrac_cache_path
        self.ping_interval = ping_interval

        self._lock = threading.Lock()
        self._connections: set[WebSocket] = set()
        self._connection_loops: dict[WebSocket, asyncio.AbstractEventLoop] = {}
        self.pending_futures: dict[str, asyncio.Future[ChallengeSpec]] = {}
        self.latest_payloads: dict[str, ChallengeSpec] = {}
        self.verdict_queue: asyncio.Queue[RemoteVerdict] = asyncio.Queue()
        self._verdict_listeners: list[VerdictListener] = []

    @property
    def is_extension_connected(self) -> bool:
        """Return True if at least one Chrome extension WebSocket is connected."""
        with self._lock:
            return bool(self._connections)

    def register_connection(
        self,
        websocket: WebSocket,
        loop: asyncio.AbstractEventLoop | None = None,
    ) -> None:
        """Register an active extension WebSocket and its owning event loop."""
        ws_loop = loop or asyncio.get_running_loop()
        with self._lock:
            self._connections.add(websocket)
            self._connection_loops[websocket] = ws_loop

    def unregister_connection(self, websocket: WebSocket) -> None:
        """Remove a closed or stale extension WebSocket."""
        with self._lock:
            self._connections.discard(websocket)
            self._connection_loops.pop(websocket, None)

    def add_verdict_listener(self, cb: VerdictListener) -> None:
        """Register a callback invoked when a remote verdict arrives."""
        self._verdict_listeners.append(cb)

    def clear_cached_payload(self, slug: str) -> None:
        """Remove any stale cached ChallengeSpec for a slug before a fresh fetch."""
        with self._lock:
            self.latest_payloads.pop(slug, None)

    def register_problem_waiter(self, slug: str) -> asyncio.Future[ChallengeSpec]:
        """Create or reuse an active future waiting for a problem payload."""
        loop = asyncio.get_running_loop()
        with self._lock:
            existing = self.pending_futures.get(slug)
            if existing is not None and not existing.done() and existing.get_loop() is loop:
                return existing
            future: asyncio.Future[ChallengeSpec] = loop.create_future()
            self.pending_futures[slug] = future
            return future

    def cancel_problem_waiter(
        self,
        slug: str,
        future: asyncio.Future[ChallengeSpec],
    ) -> None:
        """Remove a registered future if it is still the active waiter for slug."""
        with self._lock:
            if self.pending_futures.get(slug) is future:
                self.pending_futures.pop(slug, None)
        if not future.done():
            future.cancel()

    def _load_existing_problem_metadata(
        self,
        slugs: list[str],
    ) -> tuple[dict[str, float], dict[str, datetime | None]]:
        if not slugs:
            return {}, {}

        db = getattr(self.problem_repo, "db", None)
        if db is not None and hasattr(db, "session"):
            existing_zt: dict[str, float] = {}
            existing_solved_at: dict[str, datetime | None] = {}
            slug_set = set(slugs)
            with db.session() as conn:
                rows = conn.execute(
                    "SELECT slug, zerotrac_elo, last_solved_at FROM problems"
                ).fetchall()
            for row in rows:
                slug = str(row["slug"])
                if slug not in slug_set:
                    continue
                if row["zerotrac_elo"] is not None:
                    existing_zt[slug] = float(row["zerotrac_elo"])
                if row["last_solved_at"] is not None:
                    existing_solved_at[slug] = _parse_optional_iso_dt(row["last_solved_at"])
            return existing_zt, existing_solved_at

        existing_zt = {}
        existing_solved_at = {}
        for slug in dict.fromkeys(slugs):
            problem = self.problem_repo.get_problem(slug)
            if problem is not None:
                if problem.zerotrac_elo is not None:
                    existing_zt[slug] = problem.zerotrac_elo
                if problem.last_solved_at is not None:
                    existing_solved_at[slug] = problem.last_solved_at
        return existing_zt, existing_solved_at

    def sync_catalog(self, payload: SyncCatalogRequest) -> int:
        """Upsert synced LeetCode catalog items, preserving or applying Zerotrac Elo."""
        zerotrac_ratings: dict[str, float] = (
            load_cached_zerotrac(self.zerotrac_cache_path)
            if self.zerotrac_cache_path is not None and self.zerotrac_cache_path.exists()
            else {}
        )

        slugs = [item.titleSlug.strip() for item in payload.questions if item.titleSlug.strip()]
        existing_zt, existing_solved_at = self._load_existing_problem_metadata(slugs)

        tags_by_slug: dict[str, TopicTag] = {}
        problems: list[Problem] = []
        now = utc_now()

        for item in payload.questions:
            slug = item.titleSlug.strip()
            if not slug:
                continue

            for tag in item.topicTags:
                if tag.slug:
                    tags_by_slug[tag.slug] = tag

            zt_elo = zerotrac_ratings.get(slug)
            if zt_elo is None:
                zt_elo = existing_zt.get(slug)

            effective_elo = (
                zt_elo
                if zt_elo is not None
                else estimate_fallback_elo(item.difficulty, item.acRate)
            )

            problems.append(
                Problem(
                    slug=slug,
                    frontend_id=_parse_frontend_id(item.frontendQuestionId),
                    title=item.title,
                    difficulty=item.difficulty,
                    ac_rate=float(item.acRate),
                    is_paid_only=bool(item.paidOnly),
                    zerotrac_elo=zt_elo,
                    effective_elo=effective_elo,
                    is_solved_on_lc=(item.status == "ac"),
                    last_solved_at=existing_solved_at.get(slug),
                    is_design_problem=bool(item.isDesignProblem),
                    tags=[tag.slug for tag in item.topicTags if tag.slug],
                    updated_at=now,
                )
            )

        if tags_by_slug:
            self.problem_repo.upsert_topic_tags(list(tags_by_slug.values()))
        return self.problem_repo.upsert_problems(problems)

    async def send_command(self, command: WSCommand) -> bool:
        """Send a WSCommand JSON frame to all connected extension WebSockets."""
        with self._lock:
            targets = [
                (ws, self._connection_loops[ws])
                for ws in self._connections
                if ws in self._connection_loops
            ]
        if not targets:
            return False

        message = command.model_dump_json(exclude_none=True)
        delivered = False
        stale: list[WebSocket] = []

        for ws, ws_loop in targets:
            try:
                await _send_ws_text(ws, ws_loop, message)
                delivered = True
            except Exception:
                stale.append(ws)

        if stale:
            with self._lock:
                for ws in stale:
                    self._connections.discard(ws)
                    self._connection_loops.pop(ws, None)

        return delivered

    async def focus_tab(self, slug: str) -> bool:
        """Ask the Chrome extension to focus an existing tab for slug."""
        return await self.send_command(WSCommand(type="FOCUS_TAB", slug=slug))

    async def open_problem(self, slug: str) -> bool:
        """Ask the Chrome extension to open or navigate to a problem slug."""
        return await self.send_command(WSCommand(type="OPEN_PROBLEM", slug=slug))

    async def deliver_problem_payload(self, payload: ProblemPayloadRequest) -> ChallengeSpec:
        """Parse pushed problem HTML/metadata into a ChallengeSpec and unblock waiters."""
        db_problem = self.problem_repo.get_problem(payload.slug)
        effective_elo = db_problem.effective_elo if db_problem is not None else None
        ac_rate = db_problem.ac_rate if db_problem is not None else 50.0

        raw_payload: dict[str, Any] = payload.model_dump()
        if payload.topic_tags:
            raw_payload["topicTags"] = [tag.model_dump() for tag in payload.topic_tags]
        elif db_problem is not None and db_problem.tags:
            raw_payload["tags"] = list(db_problem.tags)

        if payload.question_id is not None:
            raw_payload["questionId"] = payload.question_id
        if payload.frontend_id is None and payload.question_id is None and db_problem is not None:
            raw_payload["frontend_id"] = db_problem.frontend_id

        spec = parse_challenge_from_graphql(
            raw_payload,
            effective_elo=effective_elo,
            ac_rate=ac_rate,
        )

        with self._lock:
            self.latest_payloads[payload.slug] = spec
            future = self.pending_futures.pop(payload.slug, None)

        if future is not None and not future.done():
            _resolve_future(future, spec)

        return spec

    async def deliver_verdict(self, payload: VerdictPayloadRequest) -> RemoteVerdict:
        """Convert a submission verdict, queue it, and notify registered listeners."""
        verdict = payload.to_remote_verdict()
        await self.verdict_queue.put(verdict)
        for listener in list(self._verdict_listeners):
            result = listener(verdict)
            if inspect.isawaitable(result):
                await result
        return verdict

    async def wait_for_problem(
        self,
        slug: str,
        timeout_seconds: float | None = None,
    ) -> ChallengeSpec:
        """Await a delivered ChallengeSpec for slug, raising BridgeTimeoutError on timeout."""
        loop = asyncio.get_running_loop()
        with self._lock:
            future = self.pending_futures.get(slug)
            if future is None or future.cancelled() or future.get_loop() is not loop:
                if slug in self.latest_payloads:
                    return self.latest_payloads[slug]
                future = loop.create_future()
                self.pending_futures[slug] = future

        timeout = (
            self.settings.fetch_timeout_seconds
            if timeout_seconds is None
            else timeout_seconds
        )
        try:
            return await asyncio.wait_for(future, timeout=timeout)
        except TimeoutError as exc:
            with self._lock:
                if self.pending_futures.get(slug) is future:
                    self.pending_futures.pop(slug, None)
            raise BridgeTimeoutError(
                f"Timed out after {timeout}s waiting for problem '{slug}'"
            ) from exc


class LeetCodeBridgeProvider(ChallengeProvider):
    """ChallengeProvider backed by the Chrome extension localhost bridge."""

    def __init__(self, coordinator: BridgeCoordinator) -> None:
        self.coordinator = coordinator

    async def fetch_challenge(self, challenge_id: str) -> ChallengeSpec:
        """Request a problem via the extension WebSocket and await its parsed payload."""
        self.coordinator.clear_cached_payload(challenge_id)
        future = self.coordinator.register_problem_waiter(challenge_id)
        sent = await self.coordinator.open_problem(challenge_id)
        if not sent and not future.done():
            self.coordinator.cancel_problem_waiter(challenge_id, future)
            raise BridgeError("Chrome extension is not connected to bridge")
        return await self.coordinator.wait_for_problem(challenge_id)


def create_bridge_app(coordinator: BridgeCoordinator) -> FastAPI:
    """Create the authenticated localhost FastAPI + WebSocket bridge application."""
    app = FastAPI(title="DSA Speedrun Local Bridge")

    def _require_token(
        x_speedrun_token: str | None = Header(default=None, alias="X-Speedrun-Token"),
    ) -> None:
        if not _is_valid_token(coordinator.settings.bridge_token, x_speedrun_token):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or missing X-Speedrun-Token",
            )

    @app.get("/health", dependencies=[Depends(_require_token)])
    async def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "extension_connected": coordinator.is_extension_connected,
        }

    @app.post(
        "/bridge/sync-catalog",
        response_model=SyncCatalogResponse,
        dependencies=[Depends(_require_token)],
    )
    async def sync_catalog(req: SyncCatalogRequest) -> SyncCatalogResponse:
        count = coordinator.sync_catalog(req)
        return SyncCatalogResponse(upserted=count)

    @app.post("/bridge/problem-payload", dependencies=[Depends(_require_token)])
    async def problem_payload(req: ProblemPayloadRequest) -> dict[str, str]:
        spec = await coordinator.deliver_problem_payload(req)
        return {"status": "ok", "slug": spec.challenge_id}

    @app.post("/bridge/verdict", dependencies=[Depends(_require_token)])
    async def verdict(req: VerdictPayloadRequest) -> dict[str, str]:
        remote_verdict = await coordinator.deliver_verdict(req)
        return {
            "status": "ok",
            "verdict": remote_verdict.verdict,
            "slug": remote_verdict.slug,
        }

    @app.websocket("/ws/extension")
    async def extension_ws(websocket: WebSocket) -> None:
        token = websocket.headers.get("x-speedrun-token") or websocket.query_params.get("token")
        if not _is_valid_token(coordinator.settings.bridge_token, token):
            await websocket.close(code=1008)
            return

        loop = asyncio.get_running_loop()
        coordinator.register_connection(websocket, loop)

        ping_task: asyncio.Task[None] | None = None

        async def _ping_loop() -> None:
            ping_msg = WSCommand(type="PING").model_dump_json(exclude_none=True)
            while True:
                await asyncio.sleep(coordinator.ping_interval)
                try:
                    await websocket.send_text(ping_msg)
                except Exception:
                    break

        try:
            await websocket.accept()
            if coordinator.ping_interval > 0:
                ping_task = asyncio.create_task(_ping_loop())

            while True:
                raw_text = await websocket.receive_text()
                try:
                    data = json.loads(raw_text)
                except json.JSONDecodeError:
                    continue
                if isinstance(data, dict) and data.get("type") == "PING":
                    pong_msg = WSCommand(type="PONG").model_dump_json(exclude_none=True)
                    await websocket.send_text(pong_msg)
        except WebSocketDisconnect:
            pass
        finally:
            if ping_task is not None:
                ping_task.cancel()
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    await ping_task
            coordinator.unregister_connection(websocket)

    return app


class EmbeddedBridgeServer:
    """Runs the localhost uvicorn server cleanly alongside Textual in one event loop."""

    def __init__(
        self,
        app: FastAPI,
        host: str = "127.0.0.1",
        port: int = 8765,
        log_level: str = "warning",
    ) -> None:
        if host not in _LOCALHOST_HOSTS:
            raise ValueError(
                f"Bridge server host must be localhost/127.0.0.1, got {host!r}"
            )
        self.app = app
        self.host = host
        self.port = port
        self.log_level = log_level
        self.config = uvicorn.Config(
            app,
            host=host,
            port=port,
            log_level=log_level,
        )
        self.server = uvicorn.Server(self.config)
        self.server.install_signal_handlers = lambda: None  # type: ignore[method-assign]
        self._task: asyncio.Task[None] | None = None

    def start(self) -> asyncio.Task[None]:
        """Start the uvicorn server as a background asyncio task."""
        if self._task is not None and not self._task.done():
            return self._task
        self.server.should_exit = False
        self._task = asyncio.create_task(self.server.serve())
        return self._task

    async def stop(self) -> None:
        """Stop the embedded server and await task shutdown."""
        self.server.should_exit = True
        if self._task is None:
            return
        try:
            await asyncio.wait_for(self._task, timeout=5.0)
        except TimeoutError:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
        finally:
            self._task = None
