"""Tests for Phase 2 Python test harness, converters, and isolated subprocess sandbox."""

from __future__ import annotations

import inspect
from pathlib import Path
from unittest.mock import AsyncMock

import pytest

from speedrun.core.models import ChallengeSpec, SampleCase
from speedrun.runner import (
    MAX_CAPTURE_BYTES,
    ListNode,
    PythonLeetCodeEvaluator,
    TreeNode,
    build_harness_script,
    linked_list_to_list,
    list_to_linked_list,
    list_to_tree,
    run_python_sandbox,
    tree_to_list,
)
from speedrun.runner.sandbox import _truncate_output


def _two_sum_spec() -> ChallengeSpec:
    return ChallengeSpec(
        challenge_id="two-sum",
        frontend_id=1,
        title="Two Sum",
        difficulty="Easy",
        meta_data={
            "name": "twoSum",
            "params": [
                {"name": "nums", "type": "integer[]"},
                {"name": "target", "type": "integer"},
            ],
            "return": {"type": "integer[]"},
        },
        sample_cases=[
            SampleCase(
                case_index=0,
                raw_input="nums = [2,7,11,15], target = 9",
                args=[[2, 7, 11, 15], 9],
                expected_raw="[0,1]",
                expected_value=[0, 1],
            ),
            SampleCase(
                case_index=1,
                raw_input="nums = [3,2,4], target = 6",
                args=[[3, 2, 4], 6],
                expected_raw="[1,2]",
                expected_value=[1, 2],
            ),
        ],
    )


def _invert_tree_spec() -> ChallengeSpec:
    return ChallengeSpec(
        challenge_id="invert-binary-tree",
        frontend_id=226,
        title="Invert Binary Tree",
        difficulty="Easy",
        meta_data={
            "name": "invertTree",
            "params": [{"name": "root", "type": "TreeNode"}],
            "return": {"type": "TreeNode"},
        },
        sample_cases=[
            SampleCase(
                case_index=0,
                raw_input="root = [4,2,7,1,3,6,9]",
                args=[[4, 2, 7, 1, 3, 6, 9]],
                expected_raw="[4,7,2,9,6,3,1]",
                expected_value=[4, 7, 2, 9, 6, 3, 1],
            ),
            SampleCase(
                case_index=1,
                raw_input="root = [2,1,3]",
                args=[[2, 1, 3]],
                expected_raw="[2,3,1]",
                expected_value=[2, 3, 1],
            ),
            SampleCase(
                case_index=2,
                raw_input="root = []",
                args=[[]],
                expected_raw="[]",
                expected_value=[],
            ),
        ],
    )


def _reverse_list_spec() -> ChallengeSpec:
    return ChallengeSpec(
        challenge_id="reverse-linked-list",
        frontend_id=206,
        title="Reverse Linked List",
        difficulty="Easy",
        meta_data={
            "name": "reverseList",
            "params": [{"name": "head", "type": "ListNode"}],
            "return": {"type": "ListNode"},
        },
        sample_cases=[
            SampleCase(
                case_index=0,
                raw_input="head = [1,2,3,4,5]",
                args=[[1, 2, 3, 4, 5]],
                expected_raw="[5,4,3,2,1]",
                expected_value=[5, 4, 3, 2, 1],
            ),
            SampleCase(
                case_index=1,
                raw_input="head = [1,2]",
                args=[[1, 2]],
                expected_raw="[2,1]",
                expected_value=[2, 1],
            ),
            SampleCase(
                case_index=2,
                raw_input="head = []",
                args=[[]],
                expected_raw="[]",
                expected_value=[],
            ),
        ],
    )


def _min_stack_spec() -> ChallengeSpec:
    return ChallengeSpec(
        challenge_id="min-stack",
        frontend_id=155,
        title="Min Stack",
        difficulty="Medium",
        is_design_problem=True,
        meta_data={
            "classname": "MinStack",
            "constructor": {"params": []},
            "methods": [
                {"name": "push", "params": [{"name": "val", "type": "integer"}], "return": {"type": "void"}},
                {"name": "pop", "params": [], "return": {"type": "void"}},
                {"name": "top", "params": [], "return": {"type": "integer"}},
                {"name": "getMin", "params": [], "return": {"type": "integer"}},
            ],
            "systemdesign": True,
        },
        sample_cases=[
            SampleCase(
                case_index=0,
                raw_input='["MinStack","push","push","push","getMin","pop","top","getMin"]\n[[],[-2],[0],[-3],[],[],[],[]]',
                args=[
                    ["MinStack", "push", "push", "push", "getMin", "pop", "top", "getMin"],
                    [[], [-2], [0], [-3], [], [], [], []],
                ],
                expected_raw="[null,null,null,null,-3,null,0,-2]",
                expected_value=[None, None, None, None, -3, None, 0, -2],
            )
        ],
    )


def test_linked_list_converters_and_cycle_guard() -> None:
    assert list_to_linked_list([]) is None
    assert list_to_linked_list(None) is None
    assert linked_list_to_list(None) == []

    head = list_to_linked_list([10, 20, 30])
    assert linked_list_to_list(head) == [10, 20, 30]

    # Create a cycle: 30 -> 20
    assert head is not None and head.next is not None and head.next.next is not None
    head.next.next.next = head.next
    with pytest.raises(ValueError, match="Cycle detected in linked list"):
        linked_list_to_list(head)

    # Max-node guard without cycle
    long_head = list_to_linked_list([1, 2, 3, 4])
    with pytest.raises(ValueError, match="max_nodes"):
        linked_list_to_list(long_head, max_nodes=3)


def test_tree_converters_level_order_roundtrip() -> None:
    assert list_to_tree([]) is None
    assert list_to_tree(None) is None
    assert list_to_tree([None]) is None
    assert tree_to_list(None) == []

    for vals in [
        [1],
        [1, 2],
        [1, None, 2, 3],
        [3, 9, 20, None, None, 15, 7],
        [4, 2, 7, 1, 3, 6, 9],
        [5, 4, 8, 11, None, 13, 4, 7, 2, None, None, 5, 1],
    ]:
        root = list_to_tree(vals)
        assert tree_to_list(root) == vals

    # Trailing Nones in input should be stripped cleanly on serialization
    root_trailing = list_to_tree([1, 2, None, None])
    assert isinstance(root_trailing, TreeNode)
    assert tree_to_list(root_trailing) == [1, 2]


def test_harness_script_is_self_contained() -> None:
    script = build_harness_script("class Solution:\n    def twoSum(self, nums, target):\n        return [0, 1]", _two_sum_spec())
    assert "import speedrun" not in script
    assert "from speedrun" not in script
    assert "class ListNode" in script
    assert "class TreeNode" in script
    assert "from collections import Counter, defaultdict, deque" in script
    assert "from typing import Any, Callable, Deque, Dict, List, Optional, Set, Tuple, Union" in script


def test_sandbox_two_sum_pass_fail_and_stdout() -> None:
    spec = _two_sum_spec()

    pass_code = """
class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        print("checking", nums, target)
        seen: Dict[int, int] = {}
        for i, n in enumerate(nums):
            diff = target - n
            if diff in seen:
                return [seen[diff], i]
            seen[n] = i
        return []
"""
    res_pass = run_python_sandbox(pass_code, spec)
    assert res_pass.all_passed is True
    assert res_pass.passed == 2
    assert res_pass.total == 2
    assert res_pass.timed_out is False
    assert res_pass.compile_error is None
    assert all(case.status == "PASS" for case in res_pass.cases)
    assert "checking [2, 7, 11, 15] 9" in res_pass.cases[0].stdout
    assert "checking [3, 2, 4] 6" in res_pass.cases[1].stdout
    assert "checking [2, 7, 11, 15] 9" in res_pass.stdout

    fail_code = """
class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        return [0, 0]
"""
    res_fail = run_python_sandbox(fail_code, spec)
    assert res_fail.all_passed is False
    assert res_fail.passed == 0
    assert res_fail.total == 2
    assert res_fail.cases[0].status == "FAIL"
    assert res_fail.cases[0].expected == "[0, 1]"
    assert res_fail.cases[0].actual == "[0, 0]"


def test_sandbox_invert_binary_tree_pass_and_fail() -> None:
    spec = _invert_tree_spec()

    pass_code = """
class Solution:
    def invertTree(self, root: Optional[TreeNode]) -> Optional[TreeNode]:
        if root is None:
            return None
        root.left, root.right = self.invertTree(root.right), self.invertTree(root.left)
        return root
"""
    res_pass = run_python_sandbox(pass_code, spec)
    assert res_pass.all_passed is True
    assert res_pass.passed == 3
    assert res_pass.total == 3

    fail_code = """
class Solution:
    def invertTree(self, root: Optional[TreeNode]) -> Optional[TreeNode]:
        return root
"""
    res_fail = run_python_sandbox(fail_code, spec)
    assert res_fail.all_passed is False
    assert res_fail.passed == 1  # empty tree [] matches []
    assert res_fail.cases[0].status == "FAIL"
    assert res_fail.cases[1].status == "FAIL"
    assert res_fail.cases[2].status == "PASS"


def test_sandbox_reverse_linked_list_pass_and_cycle_rte() -> None:
    spec = _reverse_list_spec()

    pass_code = """
class Solution:
    def reverseList(self, head: Optional[ListNode]) -> Optional[ListNode]:
        prev = None
        curr = head
        while curr:
            nxt = curr.next
            curr.next = prev
            prev = curr
            curr = nxt
        return prev
"""
    res_pass = run_python_sandbox(pass_code, spec)
    assert res_pass.all_passed is True
    assert res_pass.passed == 3
    assert res_pass.total == 3

    # Buggy implementation that leaves a cycle in 2+ node lists
    cycle_code = """
class Solution:
    def reverseList(self, head: Optional[ListNode]) -> Optional[ListNode]:
        if head and head.next:
            head.next.next = head
            return head.next
        return head
"""
    res_cycle = run_python_sandbox(cycle_code, spec)
    assert res_cycle.all_passed is False
    assert res_cycle.cases[0].status == "RTE"
    assert res_cycle.cases[0].error is not None
    assert "Cycle detected in linked list" in res_cycle.cases[0].error


def test_sandbox_min_stack_design_pass_and_fail() -> None:
    spec = _min_stack_spec()

    pass_code = """
class MinStack:
    def __init__(self):
        self.stack = []
        self.mins = []

    def push(self, val: int) -> None:
        self.stack.append(val)
        self.mins.append(val if not self.mins else min(val, self.mins[-1]))

    def pop(self) -> None:
        self.stack.pop()
        self.mins.pop()

    def top(self) -> int:
        return self.stack[-1]

    def getMin(self) -> int:
        return self.mins[-1]
"""
    res_pass = run_python_sandbox(pass_code, spec)
    assert res_pass.all_passed is True
    assert res_pass.passed == 1
    assert res_pass.total == 1
    assert res_pass.cases[0].status == "PASS"

    fail_code = """
class MinStack:
    def __init__(self):
        self.stack = []

    def push(self, val: int) -> None:
        self.stack.append(val)

    def pop(self) -> None:
        self.stack.pop()

    def top(self) -> int:
        return self.stack[-1]

    def getMin(self) -> int:
        return self.stack[-1]  # wrong
"""
    res_fail = run_python_sandbox(fail_code, spec)
    assert res_fail.all_passed is False
    assert res_fail.passed == 0
    assert res_fail.cases[0].status == "FAIL"


def test_sandbox_timeout_and_output_cap(tmp_path: Path) -> None:
    assert inspect.signature(run_python_sandbox).parameters["timeout_seconds"].default == 3.0
    assert inspect.signature(PythonLeetCodeEvaluator).parameters["timeout_seconds"].default == 3.0
    assert MAX_CAPTURE_BYTES == 65536

    spec = _two_sum_spec()

    # 1) Pure CPU infinite loop
    inf_loop = """
class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        while True:
            pass
"""
    res_loop = run_python_sandbox(inf_loop, spec, timeout_seconds=0.5, workspace_dir=tmp_path)
    assert res_loop.timed_out is True
    assert res_loop.all_passed is False
    assert res_loop.passed == 0
    assert res_loop.total == 2
    assert all(case.status == "TLE" for case in res_loop.cases)
    assert len(res_loop.stdout) <= MAX_CAPTURE_BYTES
    assert len(res_loop.stderr) <= MAX_CAPTURE_BYTES
    # Temp harness file must be cleaned up
    assert list(tmp_path.iterdir()) == []

    # 2) Infinite print loop inside method
    inf_print_method = """
class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        while True:
            print("spam" * 100)
"""
    res_print_method = run_python_sandbox(inf_print_method, spec, timeout_seconds=0.5)
    assert res_print_method.timed_out is True
    assert all(case.status == "TLE" for case in res_print_method.cases)
    assert len(res_print_method.stdout) <= MAX_CAPTURE_BYTES
    assert len(res_print_method.stderr) <= MAX_CAPTURE_BYTES

    # 3) Infinite print loop at module top-level (floods OS stdout pipe)
    inf_print_top = """
while True:
    print("spam" * 100)
"""
    res_print_top = run_python_sandbox(inf_print_top, spec, timeout_seconds=0.5)
    assert res_print_top.timed_out is True
    assert all(case.status == "TLE" for case in res_print_top.cases)
    assert len(res_print_top.stdout) <= MAX_CAPTURE_BYTES
    assert len(res_print_top.stderr) <= MAX_CAPTURE_BYTES

    # 4) Verify bytes truncation helper for oversized raw timeout streams
    oversized = b"A" * (MAX_CAPTURE_BYTES * 2)
    truncated = _truncate_output(oversized)
    assert len(truncated) <= MAX_CAPTURE_BYTES
    assert truncated.endswith("...[truncated]")


def test_sandbox_syntax_and_compile_errors() -> None:
    spec = _two_sum_spec()

    bad_syntax = """
class Solution:
    def twoSum(self, nums, target
        return []
"""
    res_syntax = run_python_sandbox(bad_syntax, spec)
    assert res_syntax.all_passed is False
    assert res_syntax.passed == 0
    assert res_syntax.timed_out is False
    assert res_syntax.compile_error is not None
    assert "SyntaxError" in res_syntax.compile_error
    assert all(case.status == "RTE" for case in res_syntax.cases)

    top_level_name_error = """
undefined_symbol_here
class Solution:
    def twoSum(self, nums, target):
        return [0, 1]
"""
    res_name = run_python_sandbox(top_level_name_error, spec)
    assert res_name.all_passed is False
    assert res_name.compile_error is not None
    assert "NameError" in res_name.compile_error


def test_sandbox_void_paramindex_list_of_nodes_float_and_manual() -> None:
    # Void in-place mutation via output.paramindex
    reverse_str_spec = ChallengeSpec(
        challenge_id="reverse-string",
        title="Reverse String",
        meta_data={
            "name": "reverseString",
            "params": [{"name": "s", "type": "character[]"}],
            "return": {"type": "void"},
            "output": {"paramindex": 0},
        },
        sample_cases=[
            SampleCase(
                case_index=0,
                raw_input='s = ["h","e","l","l","o"]',
                args=[["h", "e", "l", "l", "o"]],
                expected_value=["o", "l", "l", "e", "h"],
            )
        ],
    )
    res_void = run_python_sandbox(
        "class Solution:\n    def reverseString(self, s: List[str]) -> None:\n        s.reverse()\n",
        reverse_str_spec,
    )
    assert res_void.all_passed is True

    # list<ListNode> deserialization + float tolerance + manual verification
    merge_k_spec = ChallengeSpec(
        challenge_id="merge-k-sorted-lists",
        title="Merge k Sorted Lists",
        meta_data={
            "name": "mergeKLists",
            "params": [{"name": "lists", "type": "list<ListNode>"}],
            "return": {"type": "ListNode"},
        },
        sample_cases=[
            SampleCase(
                case_index=0,
                raw_input="lists = [[1,4,5],[1,3,4],[2,6]]",
                args=[[[1, 4, 5], [1, 3, 4], [2, 6]]],
                expected_value=[1, 1, 2, 3, 4, 4, 5, 6],
            )
        ],
    )
    merge_k_code = """
class Solution:
    def mergeKLists(self, lists: List[Optional[ListNode]]) -> Optional[ListNode]:
        vals = []
        for head in lists:
            while head:
                vals.append(head.val)
                head = head.next
        vals.sort()
        dummy = ListNode(0)
        curr = dummy
        for v in vals:
            curr.next = ListNode(v)
            curr = curr.next
        return dummy.next
"""
    res_merge = run_python_sandbox(merge_k_code, merge_k_spec)
    assert res_merge.all_passed is True

    float_manual_spec = ChallengeSpec(
        challenge_id="float-check",
        title="Float Check",
        meta_data={
            "name": "calc",
            "params": [{"name": "x", "type": "double"}],
            "return": {"type": "double"},
        },
        sample_cases=[
            SampleCase(case_index=0, raw_input="x = 2.0", args=[2.0], expected_value=2.0),
            SampleCase(
                case_index=1,
                raw_input="x = 3.0",
                args=[3.0],
                expected_value=999.0,
                output_verification="manual",
            ),
        ],
    )
    res_float = run_python_sandbox(
        "class Solution:\n    def calc(self, x: float) -> float:\n        return x + 1e-6\n",
        float_manual_spec,
    )
    assert res_float.cases[0].status == "PASS"
    assert res_float.cases[1].status == "MANUAL"
    assert res_float.passed == 1
    assert res_float.all_passed is True


async def test_python_leetcode_evaluator_async_and_prepare_submission(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    copied: list[str] = []
    monkeypatch.setattr("speedrun.runner.sandbox.pyperclip.copy", copied.append)

    focus_hook = AsyncMock()
    evaluator = PythonLeetCodeEvaluator(timeout_seconds=2.0, on_prepare_focus=focus_hook)
    spec = _two_sum_spec()
    code = """
class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        return [0, 1] if target == 9 else [1, 2]
"""

    eval_result = await evaluator.run_local_checks(code, spec)
    assert eval_result.all_passed is True
    assert eval_result.passed == 2

    await evaluator.prepare_submission(code, spec)
    assert copied == [code]
    focus_hook.assert_awaited_once_with(spec)
