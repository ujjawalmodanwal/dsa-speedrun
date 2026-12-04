"""Pydantic wire protocol models for the localhost FastAPI + WebSocket bridge."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator

from speedrun.core.models import Difficulty, RemoteVerdict, TopicTag, VerdictCode

_STATUS_TO_VERDICT: dict[str, VerdictCode] = {
    "Accepted": "AC",
    "Wrong Answer": "WA",
    "Time Limit Exceeded": "TLE",
    "Memory Limit Exceeded": "MLE",
    "Runtime Error": "RTE",
    "Compile Error": "CE",
}


class CatalogQuestionItem(BaseModel):
    """Single problem item mirroring LeetCode GraphQL problemsetQuestionList."""

    frontendQuestionId: int | str
    title: str
    titleSlug: str
    difficulty: Difficulty
    acRate: float
    paidOnly: bool = False
    status: str | None = None
    topicTags: list[TopicTag] = Field(default_factory=list)
    isDesignProblem: bool = False


class SyncCatalogRequest(BaseModel):
    """Batch catalog payload pushed from the Chrome extension."""

    questions: list[CatalogQuestionItem]
    total: int | None = None

    @model_validator(mode="before")
    @classmethod
    def _accept_items_alias(cls, data: Any) -> Any:
        if isinstance(data, dict) and data.get("questions") is None and "items" in data:
            copied = dict(data)
            copied["questions"] = copied.pop("items")
            return copied
        return data


class SyncCatalogResponse(BaseModel):
    """Response confirming catalog upsert count."""

    status: str = "ok"
    upserted: int


class ProblemPayloadRequest(BaseModel):
    """Full problem details pushed by the extension after opening a problem tab."""

    title: str
    slug: str
    difficulty: Difficulty
    content_html: str = ""
    python3_starter_code: str = ""
    meta_data_json: str = "{}"
    example_testcase_list: list[str] = Field(default_factory=list)
    sample_test_case: str | None = None
    question_id: str | None = None
    frontend_id: int | None = None
    topic_tags: list[TopicTag] = Field(default_factory=list)


class VerdictPayloadRequest(BaseModel):
    """Remote LeetCode submission verdict captured by the extension."""

    slug: str
    submission_id: str | None = None
    status_msg: str
    runtime_ms: int | None = None
    memory_mb: float | None = None
    last_testcase: str | None = None
    expected_output: str | None = None
    code_output: str | None = None
    error_summary: str | None = None

    def to_remote_verdict(self) -> RemoteVerdict:
        """Convert bridge verdict payload into a core RemoteVerdict model."""
        verdict = _STATUS_TO_VERDICT.get(self.status_msg.strip(), "ERROR")
        return RemoteVerdict(
            slug=self.slug,
            submission_id=self.submission_id,
            status_msg=self.status_msg,
            verdict=verdict,
            runtime_ms=self.runtime_ms,
            memory_mb=self.memory_mb,
            last_testcase=self.last_testcase,
            expected_output=self.expected_output,
            code_output=self.code_output,
            error_summary=self.error_summary,
        )


class WSCommand(BaseModel):
    """Command or keepalive frame exchanged over the extension WebSocket."""

    type: Literal["OPEN_PROBLEM", "FOCUS_TAB", "PING", "PONG"]
    slug: str | None = None
