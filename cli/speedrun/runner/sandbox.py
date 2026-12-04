"""Isolated Python subprocess sandbox and SplitEvaluator implementation."""

from __future__ import annotations

import asyncio
import json
import logging
import subprocess
import sys
import tempfile
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import pyperclip

from speedrun.core.interfaces import SplitEvaluator
from speedrun.core.models import CaseEvalResult, ChallengeSpec, LocalEvalResult, SampleCase
from speedrun.runner.harness import RESULT_SENTINEL, build_harness_script

logger = logging.getLogger(__name__)

MAX_CAPTURE_BYTES = 65536


def _truncate_output(raw: str | bytes | None, limit: int = MAX_CAPTURE_BYTES) -> str:
    """Decode and cap captured stdout/stderr at `limit` characters."""
    if raw is None:
        return ""
    suffix = "\n...[truncated]"
    if isinstance(raw, bytes):
        truncated = len(raw) > limit
        text = raw[:limit].decode("utf-8", errors="replace")
    else:
        truncated = len(raw) > limit
        text = raw[:limit]
    if truncated:
        keep = max(0, limit - len(suffix))
        return text[:keep] + suffix
    return text


def _format_input_preview(case: SampleCase) -> str:
    """Create a concise single-line preview of a sample case input."""
    if case.raw_input:
        single_line = ", ".join(line.strip() for line in case.raw_input.splitlines() if line.strip())
        return single_line[:200]
    try:
        rendered = json.dumps(case.args)
    except TypeError:
        rendered = repr(case.args)
    return rendered[:200]


def _format_expected(case: SampleCase) -> str | None:
    """Format expected output string for display in CaseEvalResult."""
    if case.expected_raw is not None and case.expected_value is None:
        return case.expected_raw[:1024]
    if case.expected_value is not None or case.expected_raw is not None:
        try:
            rendered = json.dumps(case.expected_value)
        except TypeError:
            rendered = repr(case.expected_value)
        return rendered[:1024]
    return None


def _extract_results_payload(stdout: str) -> tuple[str, list[dict[str, Any]] | None]:
    """Split pre-sentinel stdout and parse the trailing JSON result array if present."""
    lines = stdout.splitlines(keepends=True)
    sentinel_idx: int | None = None
    for idx in range(len(lines) - 1, -1, -1):
        if lines[idx].strip() == RESULT_SENTINEL:
            sentinel_idx = idx
            break
    if sentinel_idx is None:
        return stdout, None

    pre_stdout = "".join(lines[:sentinel_idx])
    if pre_stdout.endswith("\n"):
        pre_stdout = pre_stdout[:-1]

    payload_text = "".join(lines[sentinel_idx + 1 :]).strip()
    try:
        parsed = json.loads(payload_text)
    except json.JSONDecodeError:
        return stdout, None
    if not isinstance(parsed, list):
        return stdout, None
    return pre_stdout, [item for item in parsed if isinstance(item, dict)]


def _execute_script(script_path: Path, timeout_seconds: float, spec: ChallengeSpec) -> LocalEvalResult:
    """Execute the generated harness script under `python -I` and parse results."""
    start_ns = time.perf_counter_ns()
    try:
        completed = subprocess.run(
            [sys.executable, "-I", str(script_path)],
            timeout=timeout_seconds,
            capture_output=True,
            text=True,
            stdin=subprocess.DEVNULL,
        )
    except subprocess.TimeoutExpired as exc:
        cases = [
            CaseEvalResult(
                case_index=case.case_index,
                status="TLE",
                input_preview=_format_input_preview(case),
                expected=_format_expected(case),
                error=f"Timed out after {timeout_seconds:.1f}s",
            )
            for case in spec.sample_cases
        ]
        return LocalEvalResult(
            passed=0,
            total=len(spec.sample_cases),
            all_passed=False,
            elapsed_ms=int(timeout_seconds * 1000),
            cases=cases,
            stdout=_truncate_output(exc.stdout),
            stderr=_truncate_output(exc.stderr),
            timed_out=True,
        )

    elapsed_ms = int((time.perf_counter_ns() - start_ns) / 1_000_000)
    stderr = _truncate_output(completed.stderr)
    pre_stdout, payload = _extract_results_payload(completed.stdout or "")

    if payload is None:
        if completed.returncode != 0:
            compile_error = stderr.strip() or f"Process exited with code {completed.returncode}"
        else:
            compile_error = stderr.strip() or "Process exited without emitting test results"
        concise_err = _truncate_output(compile_error, limit=1024)
        cases = [
            CaseEvalResult(
                case_index=case.case_index,
                status="RTE",
                input_preview=_format_input_preview(case),
                expected=_format_expected(case),
                error=concise_err,
            )
            for case in spec.sample_cases
        ]
        return LocalEvalResult(
            passed=0,
            total=len(spec.sample_cases),
            all_passed=False,
            elapsed_ms=elapsed_ms,
            cases=cases,
            stdout=_truncate_output(completed.stdout),
            stderr=stderr,
            timed_out=False,
            compile_error=compile_error,
        )

    cases = [CaseEvalResult.model_validate(item) for item in payload]
    total = len(cases)
    passed = sum(1 for case in cases if case.status == "PASS")
    failed = sum(1 for case in cases if case.status in ("FAIL", "RTE", "TLE"))
    all_passed = failed == 0 and total > 0

    stdout_chunks: list[str] = []
    if pre_stdout:
        stdout_chunks.append(pre_stdout)
    for case in cases:
        if case.stdout:
            stdout_chunks.append(case.stdout)
    combined_stdout = _truncate_output("".join(stdout_chunks))

    return LocalEvalResult(
        passed=passed,
        total=total,
        all_passed=all_passed,
        elapsed_ms=elapsed_ms,
        cases=cases,
        stdout=combined_stdout,
        stderr=stderr,
        timed_out=False,
        compile_error=None,
    )


def run_python_sandbox(
    code: str,
    spec: ChallengeSpec,
    timeout_seconds: float = 3.0,
    workspace_dir: Path | None = None,
) -> LocalEvalResult:
    """Run user Python solution against `spec.sample_cases` in an isolated subprocess."""
    script_content = build_harness_script(code, spec)

    if workspace_dir is not None:
        workspace_dir.mkdir(parents=True, exist_ok=True)
        temp_path: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="w",
                suffix=".py",
                prefix="speedrun_eval_",
                dir=workspace_dir,
                encoding="utf-8",
                delete=False,
            ) as tmp_file:
                tmp_file.write(script_content)
                temp_path = Path(tmp_file.name)
            return _execute_script(temp_path, timeout_seconds, spec)
        finally:
            if temp_path is not None:
                temp_path.unlink(missing_ok=True)

    with tempfile.TemporaryDirectory(prefix="speedrun_eval_") as tmp_dir:
        script_path = Path(tmp_dir) / "harness.py"
        script_path.write_text(script_content, encoding="utf-8")
        return _execute_script(script_path, timeout_seconds, spec)


class PythonLeetCodeEvaluator(SplitEvaluator):
    """Local Python subprocess evaluator and submission preparer for LeetCode problems."""

    def __init__(
        self,
        timeout_seconds: float = 3.0,
        workspace_dir: Path | None = None,
        on_prepare_focus: Callable[[ChallengeSpec], Awaitable[None]] | None = None,
    ) -> None:
        self.timeout_seconds = timeout_seconds
        self.workspace_dir = workspace_dir
        self.on_prepare_focus = on_prepare_focus

    async def run_local_checks(self, code: str, spec: ChallengeSpec) -> LocalEvalResult:
        """Run local sample test cases asynchronously inside the isolated subprocess sandbox."""
        return await asyncio.to_thread(
            run_python_sandbox,
            code,
            spec,
            self.timeout_seconds,
            self.workspace_dir,
        )

    async def prepare_submission(self, code: str, spec: ChallengeSpec) -> None:
        """Copy solution code to the system clipboard and trigger any browser focus hook."""
        try:
            await asyncio.to_thread(pyperclip.copy, code)
        except pyperclip.PyperclipException:
            logger.debug("Clipboard copy failed; continuing submission preparation", exc_info=True)
        if self.on_prepare_focus is not None:
            await self.on_prepare_focus(spec)
