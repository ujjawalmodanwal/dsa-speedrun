"""Self-contained Python harness generation and LeetCode data-structure converters."""

from __future__ import annotations

import inspect
import json
from collections import deque
from typing import Any, Optional

from speedrun.core.models import ChallengeSpec

RESULT_SENTINEL = "___SPEEDRUN_JSON_RESULT___"


class ListNode:
    """LeetCode singly-linked list node."""

    def __init__(self, val: int = 0, next: Optional["ListNode"] = None) -> None:
        self.val = val
        self.next = next

    def __repr__(self) -> str:
        return f"ListNode({self.val!r})"


class TreeNode:
    """LeetCode binary tree node."""

    def __init__(
        self,
        val: int = 0,
        left: Optional["TreeNode"] = None,
        right: Optional["TreeNode"] = None,
    ) -> None:
        self.val = val
        self.left = left
        self.right = right

    def __repr__(self) -> str:
        return f"TreeNode({self.val!r})"


def list_to_linked_list(vals: Optional[list[Any]]) -> Optional[ListNode]:
    """Convert a Python list to a singly-linked list of ListNode."""
    if not vals:
        return None
    dummy = ListNode(0)
    curr = dummy
    for val in vals:
        curr.next = ListNode(val)
        curr = curr.next
    return dummy.next


def linked_list_to_list(head: Optional[ListNode], max_nodes: int = 10000) -> list[Any]:
    """Convert a ListNode chain back to a Python list with cycle detection."""
    result: list[Any] = []
    seen: set[int] = set()
    curr = head
    while curr is not None:
        node_id = id(curr)
        if node_id in seen:
            raise ValueError("Cycle detected in linked list")
        seen.add(node_id)
        if len(result) >= max_nodes:
            raise ValueError(f"Linked list exceeded max_nodes ({max_nodes})")
        result.append(curr.val)
        curr = curr.next
    return result


def list_to_tree(vals: Optional[list[Any]]) -> Optional[TreeNode]:
    """Deserialize a LeetCode level-order list (with None gaps) into a TreeNode root."""
    if not vals or vals[0] is None:
        return None
    root = TreeNode(vals[0])
    queue: deque[TreeNode] = deque([root])
    idx = 1
    n = len(vals)
    while queue and idx < n:
        node = queue.popleft()
        if idx < n:
            left_val = vals[idx]
            idx += 1
            if left_val is not None:
                node.left = TreeNode(left_val)
                queue.append(node.left)
        if idx < n:
            right_val = vals[idx]
            idx += 1
            if right_val is not None:
                node.right = TreeNode(right_val)
                queue.append(node.right)
    return root


def tree_to_list(root: Optional[TreeNode], max_nodes: int = 10000) -> list[Any]:
    """Serialize a TreeNode root into LeetCode level-order list (stripping trailing Nones)."""
    if root is None:
        return []
    result: list[Any] = []
    queue: deque[Optional[TreeNode]] = deque([root])
    node_count = 0
    while queue:
        node = queue.popleft()
        if node is None:
            result.append(None)
            continue
        node_count += 1
        if node_count > max_nodes:
            raise ValueError(f"Binary tree exceeded max_nodes ({max_nodes})")
        result.append(node.val)
        queue.append(node.left)
        queue.append(node.right)
    while result and result[-1] is None:
        result.pop()
    return result


def _embedded_converter_source() -> str:
    """Return exact source definitions for ListNode, TreeNode, and converters."""
    symbols = (
        ListNode,
        TreeNode,
        list_to_linked_list,
        linked_list_to_list,
        list_to_tree,
        tree_to_list,
    )
    return "\n\n".join(inspect.getsource(sym).rstrip() for sym in symbols)


_HARNESS_RUNNER_CODE = r'''
def _sr_normalize_type(type_str: Optional[str]) -> str:
    if not type_str:
        return ""
    return type_str.strip().replace(" ", "")


def _sr_unwrap_list_type(norm_type: str) -> Optional[str]:
    if norm_type.startswith("list<") and norm_type.endswith(">"):
        return norm_type[5:-1]
    if norm_type.endswith("[]"):
        return norm_type[:-2]
    return None


def _sr_deserialize_value(val: Any, type_str: Optional[str]) -> Any:
    norm = _sr_normalize_type(type_str)
    if norm == "TreeNode":
        return list_to_tree(val)
    if norm == "ListNode":
        return list_to_linked_list(val)
    if "TreeNode" not in norm and "ListNode" not in norm:
        return val
    inner = _sr_unwrap_list_type(norm)
    if inner is not None and isinstance(val, list):
        return [_sr_deserialize_value(item, inner) for item in val]
    return val


def _sr_serialize_value(val: Any, type_str: Optional[str]) -> Any:
    norm = _sr_normalize_type(type_str)
    if norm == "TreeNode":
        return tree_to_list(val)
    if norm == "ListNode":
        return linked_list_to_list(val)
    if "TreeNode" in norm or "ListNode" in norm:
        inner = _sr_unwrap_list_type(norm)
        if inner is not None and isinstance(val, list):
            return [_sr_serialize_value(item, inner) for item in val]
    if isinstance(val, TreeNode):
        return tree_to_list(val)
    if isinstance(val, ListNode):
        return linked_list_to_list(val)
    return val


def _sr_values_equal(actual: Any, expected: Any) -> bool:
    if isinstance(actual, bool) or isinstance(expected, bool):
        return type(actual) is type(expected) and actual == expected
    if isinstance(actual, float) or isinstance(expected, float):
        if not isinstance(actual, (int, float)) or not isinstance(expected, (int, float)):
            return False
        a_f = float(actual)
        e_f = float(expected)
        if _sr_math.isnan(a_f) and _sr_math.isnan(e_f):
            return True
        if a_f == e_f:
            return True
        return abs(a_f - e_f) <= 1e-5
    if isinstance(actual, list) and isinstance(expected, list):
        if len(actual) != len(expected):
            return False
        return all(_sr_values_equal(a, e) for a, e in zip(actual, expected))
    if isinstance(actual, dict) and isinstance(expected, dict):
        if actual.keys() != expected.keys():
            return False
        return all(_sr_values_equal(actual[k], expected[k]) for k in expected)
    if type(actual) is not type(expected):
        return False
    return actual == expected


def _sr_truncate(text: str, limit: int = 1024) -> str:
    if len(text) <= limit:
        return text
    suffix = "... (truncated)"
    return text[: max(0, limit - len(suffix))] + suffix


def _sr_safe_repr(val: Any, limit: int = 1024) -> str:
    try:
        rendered = _sr_json.dumps(val)
    except Exception:
        rendered = repr(val)
    return _sr_truncate(rendered, limit=limit)


def _sr_input_preview(case_dict: dict[str, Any]) -> str:
    raw = case_dict.get("raw_input") or ""
    if raw:
        single_line = ", ".join(line.strip() for line in raw.splitlines() if line.strip())
        return _sr_truncate(single_line, limit=200)
    return _sr_safe_repr(case_dict.get("args", []), limit=200)


def _sr_expected_str(case_dict: dict[str, Any]) -> Optional[str]:
    expected_val = case_dict.get("expected_value")
    expected_raw = case_dict.get("expected_raw")
    if expected_raw is not None and expected_val is None:
        return _sr_truncate(str(expected_raw), limit=1024)
    if expected_val is not None or expected_raw is not None:
        return _sr_safe_repr(expected_val, limit=1024)
    return None


class _SrBoundedBuffer(_sr_io.TextIOBase):
    def __init__(self, limit: int = 4096) -> None:
        self._chunks: list[str] = []
        self._size = 0
        self._limit = limit
        self._truncated = False

    def write(self, s: str) -> int:
        if not isinstance(s, str):
            s = str(s)
        n = len(s)
        if self._size < self._limit:
            remaining = self._limit - self._size
            if n <= remaining:
                self._chunks.append(s)
                self._size += n
            else:
                self._chunks.append(s[:remaining])
                self._size = self._limit
                self._truncated = True
        else:
            self._truncated = True
        return n

    def flush(self) -> None:
        pass

    def getvalue(self) -> str:
        out = "".join(self._chunks)
        if self._truncated:
            out += "\n...[truncated]"
        return out


def _sr_deserialize_args(raw_args: list[Any], params_meta: list[Any]) -> list[Any]:
    result: list[Any] = []
    for idx, arg in enumerate(raw_args):
        p_type = ""
        if idx < len(params_meta) and isinstance(params_meta[idx], dict):
            p_type = params_meta[idx].get("type", "")
        result.append(_sr_deserialize_value(arg, p_type))
    return result


def _sr_extract_output(ret: Any, call_args: list[Any], params_meta: list[Any], call_meta: dict[str, Any]) -> Any:
    ret_meta = call_meta.get("return") or {}
    ret_type = ret_meta.get("type", "") if isinstance(ret_meta, dict) else ""
    output_meta = call_meta.get("output") or {}
    param_idx = (
        output_meta.get("paramindex")
        if isinstance(output_meta, dict) and "paramindex" in output_meta
        else (output_meta.get("paramIndex") if isinstance(output_meta, dict) else None)
    )
    if _sr_normalize_type(ret_type) == "void" and param_idx is not None:
        idx = int(param_idx)
        if idx < 0 or idx >= len(call_args):
            raise IndexError(f"output.paramindex {idx} out of range for {len(call_args)} args")
        p_type = params_meta[idx].get("type", "") if idx < len(params_meta) and isinstance(params_meta[idx], dict) else ""
        return _sr_serialize_value(call_args[idx], p_type)
    return _sr_serialize_value(ret, ret_type)


def _sr_execute_design(raw_args: list[Any], meta: dict[str, Any]) -> list[Any]:
    if len(raw_args) < 2 or not isinstance(raw_args[0], list) or not isinstance(raw_args[1], list):
        raise ValueError("Design problem args must be [methods_list, args_list]")
    methods_seq, args_seq = raw_args[0], raw_args[1]
    if len(methods_seq) != len(args_seq):
        raise ValueError(f"Mismatched design methods ({len(methods_seq)}) and args ({len(args_seq)})")
    if not methods_seq:
        return []

    classname = str(meta["classname"])
    cls = globals().get(classname)
    if cls is None:
        raise NameError(f"Class '{classname}' is not defined")

    ctor_meta = meta.get("constructor") or {}
    ctor_params = ctor_meta.get("params") or []
    ctor_raw = args_seq[0] if isinstance(args_seq[0], list) else [args_seq[0]]
    ctor_args = _sr_deserialize_args(ctor_raw, ctor_params)
    instance = cls(*ctor_args)
    results: list[Any] = [None]

    method_map = {
        m["name"]: m
        for m in (meta.get("methods") or [])
        if isinstance(m, dict) and "name" in m
    }
    for method_name, raw_method_args in zip(methods_seq[1:], args_seq[1:]):
        m_meta = method_map.get(method_name) or {}
        m_params = m_meta.get("params") or []
        m_raw = raw_method_args if isinstance(raw_method_args, list) else [raw_method_args]
        m_args = _sr_deserialize_args(m_raw, m_params)
        m_ret = getattr(instance, method_name)(*m_args)
        results.append(_sr_extract_output(m_ret, m_args, m_params, m_meta))
    return results


def _sr_execute_solution(raw_args: list[Any], meta: dict[str, Any]) -> Any:
    method_name = meta.get("name")
    if not method_name:
        raise ValueError("Challenge meta_data missing 'name' or 'classname'")
    sol_cls = globals().get("Solution")
    if sol_cls is None:
        raise NameError("Class 'Solution' is not defined")
    sol = sol_cls()
    method_fn = getattr(sol, method_name)
    params_meta = meta.get("params") or []
    call_args = _sr_deserialize_args(raw_args, params_meta)
    ret = method_fn(*call_args)
    return _sr_extract_output(ret, call_args, params_meta, meta)


def _sr_run_single_case(case_dict: dict[str, Any], meta: dict[str, Any]) -> dict[str, Any]:
    buf = _SrBoundedBuffer(limit=4096)
    input_preview = _sr_input_preview(case_dict)
    expected_str = _sr_expected_str(case_dict)
    start_ns = _sr_time.perf_counter_ns()
    try:
        raw_args = _sr_copy.deepcopy(case_dict.get("args") or [])
        with _sr_contextlib.redirect_stdout(buf):
            if meta.get("classname"):
                actual_val = _sr_execute_design(raw_args, meta)
            else:
                actual_val = _sr_execute_solution(raw_args, meta)
        elapsed_ms = int((_sr_time.perf_counter_ns() - start_ns) / 1_000_000)
        actual_str = _sr_safe_repr(actual_val, limit=1024)
        if case_dict.get("output_verification") == "manual":
            status = "MANUAL"
        elif _sr_values_equal(actual_val, case_dict.get("expected_value")):
            status = "PASS"
        else:
            status = "FAIL"
        return {
            "case_index": int(case_dict["case_index"]),
            "status": status,
            "input_preview": input_preview,
            "expected": expected_str,
            "actual": actual_str,
            "stdout": buf.getvalue(),
            "error": None,
            "elapsed_ms": elapsed_ms,
        }
    except (Exception, SystemExit) as exc:
        elapsed_ms = int((_sr_time.perf_counter_ns() - start_ns) / 1_000_000)
        err_msg = f"{type(exc).__name__}: {exc}" if str(exc) else type(exc).__name__
        return {
            "case_index": int(case_dict["case_index"]),
            "status": "RTE",
            "input_preview": input_preview,
            "expected": expected_str,
            "actual": None,
            "stdout": buf.getvalue(),
            "error": _sr_truncate(err_msg, limit=1024),
            "elapsed_ms": elapsed_ms,
        }


def _sr_main() -> None:
    results = [_sr_run_single_case(c, _SR_META) for c in _SR_CASES]
    _sr_sys.stdout.write(f"\n{_SR_SENTINEL}\n{_sr_json.dumps(results)}\n")
    _sr_sys.stdout.flush()


if __name__ == "__main__":
    _sr_main()
'''


def build_harness_script(user_code: str, spec: ChallengeSpec) -> str:
    """Build a self-contained Python test harness script runnable under `python -I`."""
    cases_payload = [
        {
            "case_index": case.case_index,
            "raw_input": case.raw_input,
            "args": case.args,
            "expected_raw": case.expected_raw,
            "expected_value": case.expected_value,
            "output_verification": case.output_verification,
        }
        for case in spec.sample_cases
    ]

    meta_json_literal = repr(json.dumps(spec.meta_data))
    cases_json_literal = repr(json.dumps(cases_payload))
    converters_src = _embedded_converter_source()

    parts = [
        "from typing import Any, Callable, Deque, Dict, List, Optional, Set, Tuple, Union",
        "from collections import Counter, defaultdict, deque",
        "import bisect, functools, heapq, itertools, json, math, re, string, sys, time, traceback, io, contextlib",
        "import copy as _sr_copy",
        "",
        "_sr_json = json",
        "_sr_math = math",
        "_sr_sys = sys",
        "_sr_time = time",
        "_sr_traceback = traceback",
        "_sr_io = io",
        "_sr_contextlib = contextlib",
        "",
        converters_src,
        "",
        "# --- USER CODE START ---",
        user_code.rstrip("\r\n"),
        "# --- USER CODE END ---",
        "",
        f"_SR_SENTINEL = {RESULT_SENTINEL!r}",
        f"_SR_META = _sr_json.loads({meta_json_literal})",
        f"_SR_CASES = _sr_json.loads({cases_json_literal})",
        _HARNESS_RUNNER_CODE.lstrip("\n"),
    ]
    return "\n".join(parts)
