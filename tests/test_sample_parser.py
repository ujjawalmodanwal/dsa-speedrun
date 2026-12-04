"""Unit tests for the Phase 2 sample parser and GraphQL/Bridge adapters."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from speedrun.core.models import ChallengeSpec
from speedrun.runner.sample_parser import (
    extract_expected_outputs,
    extract_python3_starter,
    html_to_markdown,
    parse_challenge_from_graphql,
    parse_leetcode_value,
    parse_sample_cases,
)

FIXTURES_DIR = Path(__file__).parent / "fixtures"
TWO_SUM_FIXTURE = FIXTURES_DIR / "sample_graphql_two_sum.json"
TREE_FIXTURE = FIXTURES_DIR / "sample_graphql_tree.json"


def _load_fixture(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def test_parse_two_sum_fixture() -> None:
    payload = _load_fixture(TWO_SUM_FIXTURE)
    spec = parse_challenge_from_graphql(payload, effective_elo=1180.0, ac_rate=54.2)

    assert isinstance(spec, ChallengeSpec)
    assert spec.challenge_id == "two-sum"
    assert spec.frontend_id == 1
    assert spec.title == "Two Sum"
    assert spec.difficulty == "Easy"
    assert spec.effective_elo == pytest.approx(1180.0)
    assert spec.ac_rate == pytest.approx(54.2)
    assert spec.tags == ["array", "hash-table"]
    assert spec.is_design_problem is False
    assert spec.url == "https://leetcode.com/problems/two-sum/"

    assert "nums" in spec.prompt_markdown
    assert "target" in spec.prompt_markdown
    assert "Example 1" in spec.prompt_markdown
    assert "10^4" in spec.prompt_markdown
    assert "\n\n\n" not in spec.prompt_markdown

    assert "def twoSum(self, nums: List[int], target: int) -> List[int]:" in spec.starter_code
    assert len(spec.sample_cases) == 3

    assert spec.sample_cases[0].case_index == 0
    assert spec.sample_cases[0].args == [[2, 7, 11, 15], 9]
    assert spec.sample_cases[0].expected_raw == "[0,1]"
    assert spec.sample_cases[0].expected_value == [0, 1]
    assert spec.sample_cases[0].output_verification == "exact"

    assert spec.sample_cases[1].args == [[3, 2, 4], 6]
    assert spec.sample_cases[1].expected_value == [1, 2]
    assert spec.sample_cases[1].output_verification == "exact"

    assert spec.sample_cases[2].args == [[3, 3], 6]
    assert spec.sample_cases[2].expected_value == [0, 1]
    assert spec.sample_cases[2].output_verification == "exact"


def test_parse_two_sum_unwrapped_question_and_fallback_elo() -> None:
    payload = _load_fixture(TWO_SUM_FIXTURE)
    inner_question = payload["data"]["question"]
    spec = parse_challenge_from_graphql(inner_question, ac_rate=50.0)

    assert spec.challenge_id == "two-sum"
    assert spec.effective_elo == pytest.approx(1325.0)
    assert len(spec.sample_cases) == 3


def test_parse_tree_fixture() -> None:
    payload = _load_fixture(TREE_FIXTURE)
    spec = parse_challenge_from_graphql(payload, effective_elo=1210.0)

    assert spec.challenge_id == "invert-binary-tree"
    assert spec.frontend_id == 226
    assert spec.title == "Invert Binary Tree"
    assert spec.is_design_problem is False
    assert spec.meta_data["params"] == [{"name": "root", "type": "TreeNode"}]
    assert spec.meta_data["return"] == {"type": "TreeNode"}
    assert "def invertTree(self, root: Optional[TreeNode]) -> Optional[TreeNode]:" in spec.starter_code

    assert len(spec.sample_cases) == 3
    assert spec.sample_cases[0].args == [[4, 2, 7, 1, 3, 6, 9]]
    assert spec.sample_cases[0].expected_value == [4, 7, 2, 9, 6, 3, 1]
    assert spec.sample_cases[1].args == [[2, 1, 3]]
    assert spec.sample_cases[1].expected_value == [2, 3, 1]
    assert spec.sample_cases[2].args == [[]]
    assert spec.sample_cases[2].expected_value == []
    assert spec.sample_cases[2].output_verification == "exact"


def test_parse_listnode_problem() -> None:
    payload = {
        "questionId": "206",
        "questionFrontendId": "206",
        "title": "Reverse Linked List",
        "titleSlug": "reverse-linked-list",
        "difficulty": "Easy",
        "content": (
            "<p>Given the <code>head</code> of a singly linked list, reverse the list.</p>"
            "<pre>\n<strong>Input:</strong> head = [1,2,3,4,5]\n"
            "<strong>Output:</strong> [5,4,3,2,1]\n</pre>"
            "<pre>\n<strong>Input:</strong> head = [1,2]\n"
            "<strong>Output:</strong> [2,1]\n</pre>"
            "<pre>\n<strong>Input:</strong> head = []\n"
            "<strong>Output:</strong> []\n</pre>"
        ),
        "exampleTestcaseList": ["[1,2,3,4,5]", "[1,2]", "[]"],
        "metaData": json.dumps(
            {
                "name": "reverseList",
                "params": [{"name": "head", "type": "ListNode"}],
                "return": {"type": "ListNode"},
            }
        ),
        "codeSnippets": [
            {
                "lang": "Python3",
                "langSlug": "python3",
                "code": "class Solution:\n    def reverseList(self, head: Optional[ListNode]) -> Optional[ListNode]:\n        pass",
            }
        ],
        "topicTags": [{"name": "Linked List", "slug": "linked-list"}],
    }

    spec = parse_challenge_from_graphql(payload)

    assert spec.challenge_id == "reverse-linked-list"
    assert spec.frontend_id == 206
    assert spec.meta_data["params"][0]["type"] == "ListNode"
    assert spec.is_design_problem is False
    assert len(spec.sample_cases) == 3
    assert spec.sample_cases[0].args == [[1, 2, 3, 4, 5]]
    assert spec.sample_cases[0].expected_value == [5, 4, 3, 2, 1]
    assert spec.sample_cases[2].args == [[]]
    assert spec.sample_cases[2].expected_value == []


def test_parse_design_problem_min_stack() -> None:
    min_stack_html = """
    <p>Design a stack that supports push, pop, top, and retrieving the minimum element in constant time.</p>
    <p><strong class="example">Example 1:</strong></p>
    <pre>
<strong>Input</strong>
["MinStack","push","push","push","getMin","pop","top","getMin"]
[[],[-2],[0],[-3],[],[],[],[]]

<strong>Output</strong>
[null,null,null,null,-3,null,0,-2]

<strong>Explanation</strong>
MinStack minStack = new MinStack();
minStack.push(-2);
</pre>
    """
    min_stack_meta = {
        "classname": "MinStack",
        "constructor": {"params": []},
        "methods": [
            {"params": [{"type": "integer", "name": "val"}], "return": {"type": "void"}, "name": "push"},
            {"params": [], "return": {"type": "void"}, "name": "pop"},
            {"params": [], "return": {"type": "integer"}, "name": "top"},
            {"params": [], "return": {"type": "integer"}, "name": "getMin"},
        ],
        "return": {"type": "boolean"},
        "systemdesign": True,
    }
    payload = {
        "data": {
            "question": {
                "questionId": "155",
                "questionFrontendId": "155",
                "title": "Min Stack",
                "titleSlug": "min-stack",
                "difficulty": "Medium",
                "content": min_stack_html,
                "exampleTestcaseList": [
                    '["MinStack","push","push","push","getMin","pop","top","getMin"]\n'
                    "[[],[-2],[0],[-3],[],[],[],[]]"
                ],
                "metaData": json.dumps(min_stack_meta),
                "codeSnippets": [
                    {
                        "lang": "Python3",
                        "langSlug": "python3",
                        "code": "class MinStack:\n    def __init__(self):\n        pass",
                    }
                ],
                "topicTags": [{"name": "Stack", "slug": "stack"}, {"name": "Design", "slug": "design"}],
            }
        }
    }

    spec = parse_challenge_from_graphql(payload, effective_elo=1480.0)

    assert spec.is_design_problem is True
    assert len(spec.sample_cases) == 1
    case = spec.sample_cases[0]
    assert case.args == [
        ["MinStack", "push", "push", "push", "getMin", "pop", "top", "getMin"],
        [[], [-2], [0], [-3], [], [], [], []],
    ]
    assert case.expected_raw == "[null,null,null,null,-3,null,0,-2]"
    assert case.expected_value == [None, None, None, None, -3, None, 0, -2]
    assert case.output_verification == "exact"


def test_missing_and_unparseable_expected_outputs_set_manual() -> None:
    meta = {"name": "solve", "params": [{"name": "x", "type": "integer"}]}
    html = """
    <pre>
    <strong>Input:</strong> x = 1
    <strong>Output:</strong> 2, nums = [1,2,_]
    <strong>Explanation:</strong> Custom judge note.
    </pre>
    <pre>
    <strong>Input:</strong> x = 2
    <strong>Output:</strong>
    <strong>Explanation:</strong> Empty output section.
    </pre>
    <pre>
    <strong>Input:</strong> x = 3
    <strong>Output:</strong> null
    </pre>
    """
    cases = parse_sample_cases(meta, ["1", "2", "3", "4"], html)

    assert len(cases) == 4
    # Unparseable custom-judge string -> manual without crashing
    assert cases[0].expected_raw == "2, nums = [1,2,_]"
    assert cases[0].expected_value == "2, nums = [1,2,_]"
    assert cases[0].output_verification == "manual"

    # Empty output -> manual
    assert cases[1].expected_raw == ""
    assert cases[1].expected_value is None
    assert cases[1].output_verification == "manual"

    # Literal null -> exact None
    assert cases[2].expected_raw == "null"
    assert cases[2].expected_value is None
    assert cases[2].output_verification == "exact"

    # Missing output for index 3 -> manual
    assert cases[3].expected_raw is None
    assert cases[3].expected_value is None
    assert cases[3].output_verification == "manual"


def test_modern_example_block_html_extraction() -> None:
    html = """
    <p><strong class="example">Example 1:</strong></p>
    <div class="example-block"><p><strong>Input:</strong> <span class="example-io">nums = [2,7,11,15], target = 9</span></p><p><strong>Output:</strong> <span class="example-io">[0,1]</span></p><p><strong>Explanation:</strong> The <strong>output</strong> is [0,1].</p></div>
    <p><strong class="example">Example 2:</strong></p>
    <div class="example-block">
      <p><strong>Input:</strong> <span class="example-io">s = "abc"</span></p>
      <p><strong>Output:</strong></p>
      <pre>
[
  "a",
  "b"
]
      </pre>
      <p><strong>Explanation:</strong> Multi-line nested pre inside example-block.</p>
    </div>
    <pre><strong>Input:</strong> n = 5 <strong>Output:</strong> true <strong>Explanation:</strong> Single line pre.</pre>
    """
    outputs = extract_expected_outputs(html)

    assert len(outputs) == 3
    assert outputs[0] == "[0,1]"
    assert parse_leetcode_value(outputs[1]) == ["a", "b"]
    assert outputs[2] == "true"


def test_html_to_markdown_strips_noisy_tags_and_blank_lines() -> None:
    html = """
    <style>.hidden { display: none; }</style>
    <script>window.evil = true;</script>
    <p>Hello&nbsp;<code>world</code>!</p>


    <p>Constraint: <code>10<sup>4</sup></code></p>
    """
    md = html_to_markdown(html)

    assert "window.evil" not in md
    assert ".hidden" not in md
    assert "Hello `world`!" in md
    assert "10^4" in md
    assert "\n\n\n" not in md
    assert html_to_markdown("   ") == ""


def test_parse_leetcode_value_variants() -> None:
    assert parse_leetcode_value("[2,7,11,15]") == [2, 7, 11, 15]
    assert parse_leetcode_value('"abc"') == "abc"
    assert parse_leetcode_value("true") is True
    assert parse_leetcode_value("false") is False
    assert parse_leetcode_value("null") is None
    assert parse_leetcode_value("-3") == -3
    assert parse_leetcode_value("[[1,2],[null]]") == [[1, 2], [None]]
    assert parse_leetcode_value("['a', true, null, \"null\"]") == ["a", True, None, "null"]
    assert parse_leetcode_value("  1 -> 2 -> 3  ") == "1 -> 2 -> 3"
    assert parse_leetcode_value("") == ""


def test_extract_python3_starter_fallback_and_edge_inputs() -> None:
    assert extract_python3_starter(
        [
            {"langSlug": "python", "code": "class Solution(object):\n    pass"},
            {"langSlug": "cpp", "code": "class Solution {};"},
        ]
    ) == "class Solution(object):\n    pass"
    assert extract_python3_starter([{"langSlug": "cpp", "code": "..."}]) == ""
    assert extract_python3_starter([]) == ""

    meta = {"name": "twoSum", "params": [{"name": "nums"}, {"name": "target"}]}
    html = "<pre><strong>Input:</strong> a\n<strong>Output:</strong> [0,1]</pre><pre><strong>Input:</strong> b\n<strong>Output:</strong> [1,2]</pre>"

    # Flat lines edge case
    flat_cases = parse_sample_cases(meta, ["[2,7,11,15]", "9", "[3,2,4]", "6"], html)
    assert len(flat_cases) == 2
    assert flat_cases[0].args == [[2, 7, 11, 15], 9]
    assert flat_cases[1].args == [[3, 2, 4], 6]

    # Single sampleTestCase string edge case
    str_cases = parse_sample_cases(meta, "[2,7,11,15]\n9\n[3,2,4]\n6", html)
    assert len(str_cases) == 2
    assert str_cases[0].expected_value == [0, 1]
    assert str_cases[1].expected_value == [1, 2]


def test_parse_challenge_from_bridge_payload() -> None:
    bridge_payload = {
        "slug": "valid-parentheses",
        "frontend_id": 20,
        "title": "Valid Parentheses",
        "difficulty": "Easy",
        "tags": ["string", "stack"],
        "content_html": (
            "<p>Check brackets.</p>"
            '<div class="example-block">'
            '<p><strong>Input:</strong> <span class="example-io">s = "()"</span></p>'
            '<p><strong>Output:</strong> <span class="example-io">true</span></p>'
            "</div>"
        ),
        "python3_starter_code": "class Solution:\n    def isValid(self, s: str) -> bool:\n        pass",
        "meta_data_json": json.dumps(
            {
                "name": "isValid",
                "params": [{"name": "s", "type": "string"}],
                "return": {"type": "boolean"},
            }
        ),
        "example_testcase_list": ['"()"'],
    }

    spec = parse_challenge_from_graphql(bridge_payload, effective_elo=1150.0, ac_rate=41.5)

    assert spec.challenge_id == "valid-parentheses"
    assert spec.frontend_id == 20
    assert spec.difficulty == "Easy"
    assert spec.effective_elo == pytest.approx(1150.0)
    assert spec.url == "https://leetcode.com/problems/valid-parentheses/"
    assert spec.starter_code.startswith("class Solution:")
    assert spec.sample_cases[0].args == ["()"]
    assert spec.sample_cases[0].expected_value is True
    assert spec.sample_cases[0].output_verification == "exact"
