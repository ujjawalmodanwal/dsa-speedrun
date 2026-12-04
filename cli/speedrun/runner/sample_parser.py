"""LeetCode GraphQL/Bridge HTML & sample testcase parsing helpers."""

from __future__ import annotations

import ast
import json
import re
from typing import Any, Literal

from bs4 import BeautifulSoup, Tag
from markdownify import ATX, MarkdownConverter

from speedrun.core.models import ChallengeSpec, Difficulty, SampleCase
from speedrun.curation.fallback_elo import estimate_fallback_elo

_JSON_LITERAL_MAP: dict[str, str] = {
    "true": "True",
    "false": "False",
    "null": "None",
}
_JSON_LITERAL_RE = re.compile(
    r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|\b(true|false|null)\b'
)
_SECTION_LABEL_RE = re.compile(
    r"^(?:Input|Output|Explanation|Note|Follow[- ]?up)\s*:?$|^Example\s+\d+\s*:?$"
)
_OUTPUT_LINE_RE = re.compile(r"^\s*Output\s*(?::\s*(.*))?$")
_BOUNDARY_LINE_RE = re.compile(
    r"^\s*(?:(?:Input|Explanation|Note|Follow[- ]?up)\s*(?::|$)|Example\s+\d+\s*:?)"
)
_INPUT_OR_EXAMPLE_RE = re.compile(r"^\s*(?:Input\s*(?::|$)|Example\s+\d+\s*:?)")
_INLINE_SECTION_SPLIT_RE = re.compile(
    r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|(\s+(?=(?:Input|Output|Explanation)\s*:))'
)

_BLOCK_TAGS = frozenset(
    {"p", "div", "li", "tr", "pre", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6"}
)
_VALID_DIFFICULTIES: frozenset[str] = frozenset({"Easy", "Medium", "Hard"})


def _replace_json_literals(raw: str) -> str:
    """Replace unquoted JSON literals (true/false/null) with Python equivalents."""
    return _JSON_LITERAL_RE.sub(
        lambda m: _JSON_LITERAL_MAP[m.group(1)] if m.group(1) else m.group(0),
        raw,
    )


def _try_parse_structured(raw: str) -> tuple[bool, Any]:
    """Try parsing raw text as JSON or Python literal; return (success, value)."""
    text = raw.strip()
    if not text:
        return False, ""

    try:
        return True, json.loads(text)
    except json.JSONDecodeError:
        pass

    normalized = _replace_json_literals(text)
    try:
        return True, ast.literal_eval(normalized)
    except (ValueError, SyntaxError, TypeError, MemoryError):
        return False, text


def parse_leetcode_value(raw: str) -> Any:
    """Safely parse a LeetCode sample input/output value, falling back to stripped text."""
    _, value = _try_parse_structured(raw)
    return value


def html_to_markdown(html: str) -> str:
    """Convert LeetCode problem HTML to clean Markdown, stripping noisy tags."""
    if not html or not html.strip():
        return ""

    soup = BeautifulSoup(html, "html.parser")
    for noisy in soup(["script", "style"]):
        noisy.decompose()

    for sup in list(soup.find_all("sup")):
        sup_text = sup.get_text()
        if sup_text.strip():
            sup.replace_with(f"^{sup_text}")

    markdown = MarkdownConverter(heading_style=ATX, bullets="-").convert_soup(soup)
    markdown = markdown.replace("\xa0", " ").replace("\r\n", "\n").replace("\r", "\n")
    markdown = re.sub(r"[ \t]+\n", "\n", markdown)
    markdown = re.sub(r"\n{3,}", "\n\n", markdown)
    return markdown.strip()


def _normalize_example_block_text(block: Tag) -> str:
    """Convert an HTML example container into line-oriented plain text."""
    for br in list(block.find_all("br")):
        br.replace_with("\n")

    for tag in list(block.find_all(["strong", "b"])):
        if _SECTION_LABEL_RE.match(tag.get_text(strip=True)):
            tag.insert_before("\n")

    for tag in list(block.find_all(_BLOCK_TAGS)):
        tag.insert_before("\n")
        tag.insert_after("\n")

    text = block.get_text().replace("\xa0", " ").replace("\r\n", "\n").replace("\r", "\n")
    if "\n" not in text.strip():
        text = _INLINE_SECTION_SPLIT_RE.sub(
            lambda m: "\n" if m.group(1) else m.group(0),
            text,
        )
    return text


def _extract_outputs_from_text(text: str) -> list[str]:
    """Extract all Output sections from normalized example block text."""
    outputs: list[str] = []
    collecting = False
    in_explanation = False
    current_lines: list[str] = []

    for line in text.splitlines():
        if in_explanation:
            if _INPUT_OR_EXAMPLE_RE.match(line):
                in_explanation = False
            continue

        output_match = _OUTPUT_LINE_RE.match(line)
        if output_match:
            if collecting:
                outputs.append("\n".join(current_lines).strip())
                current_lines = []
            collecting = True
            inline_rest = output_match.group(1)
            if inline_rest is not None and inline_rest.strip():
                current_lines.append(inline_rest)
            continue

        if collecting:
            if _BOUNDARY_LINE_RE.match(line):
                outputs.append("\n".join(current_lines).strip())
                current_lines = []
                collecting = False
                if not _INPUT_OR_EXAMPLE_RE.match(line):
                    in_explanation = True
            else:
                current_lines.append(line)

    if collecting:
        outputs.append("\n".join(current_lines).strip())

    return outputs


def _collect_example_containers(soup: BeautifulSoup) -> list[Tag]:
    """Collect non-overlapping example containers in document order."""
    containers: list[Tag] = []
    for tag in soup.find_all(["div", "pre"]):
        if tag.name == "div":
            classes = tag.get("class") or []
            if "example-block" not in classes:
                continue
            if tag.find_parent("div", class_="example-block") is not None:
                continue
            containers.append(tag)
        elif tag.name == "pre":
            if tag.find_parent("div", class_="example-block") is not None:
                continue
            containers.append(tag)
    return containers


def extract_expected_outputs(content_html: str) -> list[str]:
    """Extract expected Output strings from classic <pre> or modern example-block HTML."""
    if not content_html or not content_html.strip():
        return []

    soup = BeautifulSoup(content_html, "html.parser")
    for noisy in soup(["script", "style"]):
        noisy.decompose()

    outputs: list[str] = []
    for container in _collect_example_containers(soup):
        text = _normalize_example_block_text(container)
        outputs.extend(_extract_outputs_from_text(text))

    if not outputs:
        text = _normalize_example_block_text(soup)
        outputs.extend(_extract_outputs_from_text(text))

    return outputs


def extract_python3_starter(code_snippets: list[dict[str, Any]] | None) -> str:
    """Return python3 starter code, falling back to python, else empty string."""
    snippets = code_snippets or []
    for target_slug in ("python3", "python"):
        for snippet in snippets:
            if not isinstance(snippet, dict):
                continue
            if snippet.get("langSlug") == target_slug:
                code = snippet.get("code")
                return code if isinstance(code, str) else ""
    return ""


def _resolve_param_count(meta_data: dict[str, Any]) -> tuple[int, bool]:
    """Return (lines_per_testcase, has_explicit_param_count)."""
    if "classname" in meta_data and "methods" in meta_data:
        return 2, True
    params = meta_data.get("params") or []
    if isinstance(params, list) and len(params) > 0:
        return len(params), True
    return 1, False


def _normalize_testcase_inputs(
    example_testcase_list: list[str] | str | None,
    param_count: int,
    has_explicit_params: bool,
) -> list[str]:
    """Normalize per-case strings, flat line lists, or sampleTestCase strings."""
    if not example_testcase_list:
        return []

    if isinstance(example_testcase_list, str):
        lines = [ln for ln in example_testcase_list.splitlines() if ln.strip()]
        return [
            "\n".join(lines[i : i + param_count])
            for i in range(0, len(lines), param_count)
        ]

    items = [str(item).strip("\r\n") for item in example_testcase_list if str(item).strip()]
    if not items:
        return []

    if param_count > 1 and all("\n" not in item for item in items):
        return [
            "\n".join(items[i : i + param_count])
            for i in range(0, len(items), param_count)
        ]

    if len(items) == 1 and has_explicit_params:
        lines = [ln for ln in items[0].splitlines() if ln.strip()]
        if len(lines) > param_count and len(lines) % param_count == 0:
            return [
                "\n".join(lines[i : i + param_count])
                for i in range(0, len(lines), param_count)
            ]

    return items


def parse_sample_cases(
    meta_data: dict[str, Any],
    example_testcase_list: list[str] | str,
    content_html: str,
) -> list[SampleCase]:
    """Parse sample inputs and expected outputs into structured SampleCase models."""
    param_count, has_explicit_params = _resolve_param_count(meta_data)
    raw_inputs = _normalize_testcase_inputs(
        example_testcase_list,
        param_count,
        has_explicit_params,
    )
    if not raw_inputs:
        return []

    expected_outputs = extract_expected_outputs(content_html)
    sample_cases: list[SampleCase] = []

    for idx, raw_input in enumerate(raw_inputs):
        arg_lines = [ln for ln in raw_input.splitlines() if ln.strip()]
        args = [parse_leetcode_value(line) for line in arg_lines]

        expected_raw = expected_outputs[idx] if idx < len(expected_outputs) else None
        if expected_raw is None or not expected_raw.strip():
            expected_value = None
            output_verification: Literal["exact", "manual"] = "manual"
        else:
            parsed_ok, parsed_val = _try_parse_structured(expected_raw)
            expected_value = parsed_val
            output_verification = "exact" if parsed_ok else "manual"

        sample_cases.append(
            SampleCase(
                case_index=idx,
                raw_input=raw_input,
                args=args,
                expected_raw=expected_raw,
                expected_value=expected_value,
                output_verification=output_verification,
            )
        )

    return sample_cases


def _unwrap_question_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Unwrap GraphQL data.question envelope or return direct question/Bridge dict."""
    if "data" in payload and isinstance(payload["data"], dict):
        question = payload["data"].get("question")
        if isinstance(question, dict):
            return question
    if "question" in payload and isinstance(payload["question"], dict):
        return payload["question"]
    return payload


def _parse_meta_data(question: dict[str, Any]) -> dict[str, Any]:
    """Parse metaData / meta_data_json / meta_data into a dictionary."""
    raw_meta = question.get("metaData")
    if raw_meta is None:
        raw_meta = question.get("meta_data_json")
    if raw_meta is None:
        raw_meta = question.get("meta_data")

    if isinstance(raw_meta, dict):
        return dict(raw_meta)
    if isinstance(raw_meta, str) and raw_meta.strip():
        try:
            parsed = json.loads(raw_meta)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass
    return {}


def _parse_difficulty(raw: Any) -> Difficulty:
    """Normalize difficulty into one of Easy, Medium, or Hard."""
    if isinstance(raw, str):
        candidate = raw.strip().capitalize()
        if candidate in _VALID_DIFFICULTIES:
            return candidate  # type: ignore[return-value]
    return "Medium"


def _parse_frontend_id(question: dict[str, Any]) -> int:
    """Extract integer frontend ID from GraphQL or Bridge payload fields."""
    raw_fid = (
        question.get("questionFrontendId")
        or question.get("frontend_id")
        or question.get("question_frontend_id")
        or question.get("questionId")
        or 0
    )
    try:
        return int(str(raw_fid).strip())
    except (ValueError, TypeError):
        return 0


def _parse_tags(question: dict[str, Any]) -> list[str]:
    """Extract topic tag slugs from GraphQL topicTags or Bridge tags."""
    raw_tags = question.get("topicTags")
    if raw_tags is None:
        raw_tags = question.get("tags")
    if not isinstance(raw_tags, list):
        return []

    tags: list[str] = []
    for item in raw_tags:
        if isinstance(item, str) and item.strip():
            tags.append(item.strip())
        elif isinstance(item, dict):
            slug_or_name = item.get("slug") or item.get("name")
            if slug_or_name:
                tags.append(str(slug_or_name))
    return tags


def parse_challenge_from_graphql(
    payload: dict[str, Any],
    effective_elo: float | None = None,
    ac_rate: float = 50.0,
) -> ChallengeSpec:
    """Parse a LeetCode GraphQL response or Bridge ProblemPayload dict into ChallengeSpec."""
    question = _unwrap_question_payload(payload)

    slug = str(
        question.get("titleSlug")
        or question.get("slug")
        or question.get("challenge_id")
        or ""
    ).strip()
    frontend_id = _parse_frontend_id(question)
    challenge_id = slug or str(question.get("questionId") or frontend_id or "")
    title = str(question.get("title") or slug or challenge_id)
    difficulty = _parse_difficulty(question.get("difficulty"))

    if effective_elo is not None:
        resolved_elo = float(effective_elo)
    elif question.get("effective_elo") is not None:
        resolved_elo = float(question["effective_elo"])
    else:
        resolved_elo = estimate_fallback_elo(difficulty, ac_rate)

    prompt_html = str(
        question.get("content")
        or question.get("content_html")
        or question.get("prompt_html")
        or ""
    )
    prompt_markdown = (
        html_to_markdown(prompt_html)
        if prompt_html
        else str(question.get("prompt_markdown") or "")
    )

    starter_code = str(
        question.get("python3_starter_code")
        or question.get("starter_code")
        or ""
    )
    if not starter_code:
        starter_code = extract_python3_starter(question.get("codeSnippets"))

    meta_data = _parse_meta_data(question)
    is_design_problem = bool("classname" in meta_data and "methods" in meta_data)

    raw_examples = question.get("exampleTestcaseList")
    if raw_examples is None or raw_examples == []:
        raw_examples = question.get("example_testcase_list")
    if raw_examples is None or raw_examples == []:
        raw_examples = question.get("sampleTestCase") or question.get("sample_test_case") or []

    sample_cases = parse_sample_cases(meta_data, raw_examples, prompt_html)
    if isinstance(raw_examples, list):
        example_testcase_list = [str(item) for item in raw_examples]
    else:
        example_testcase_list = [case.raw_input for case in sample_cases]

    url = f"https://leetcode.com/problems/{slug}/" if slug else str(question.get("url") or "")

    return ChallengeSpec(
        challenge_id=challenge_id,
        track="dsa",
        frontend_id=frontend_id,
        title=title,
        difficulty=difficulty,
        effective_elo=resolved_elo,
        ac_rate=float(ac_rate),
        tags=_parse_tags(question),
        prompt_html=prompt_html,
        prompt_markdown=prompt_markdown,
        starter_code=starter_code,
        meta_data=meta_data,
        example_testcase_list=example_testcase_list,
        sample_cases=sample_cases,
        is_design_problem=is_design_problem,
        url=url,
    )
