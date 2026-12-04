"use strict";
(() => {
  // src/content_leetcode.ts
  var LEETCODE_GRAPHQL_URL = "https://leetcode.com/graphql";
  var HOOK_SOURCE = "dsa-speedrun-hook";
  var HOOK_DEDUP_WINDOW_MS = 1e4;
  var DOM_DEDUP_WINDOW_MS = 5e3;
  var DOM_DEBOUNCE_MS = 600;
  var MAX_SEEN_SUBMISSIONS = 200;
  var KNOWN_DOM_VERDICTS = [
    "Accepted",
    "Wrong Answer",
    "Time Limit Exceeded",
    "Memory Limit Exceeded",
    "Runtime Error",
    "Compile Error"
  ];
  var QUESTION_QUERY = `
  query questionData($titleSlug: String!) {
    question(titleSlug: $titleSlug) {
      questionId
      questionFrontendId
      title
      titleSlug
      difficulty
      content
      exampleTestcaseList
      metaData
      codeSnippets {
        langSlug
        code
      }
      topicTags {
        name
        slug
      }
    }
  }
`;
  var CATALOG_QUERY = `
  query problemsetQuestionList($categorySlug: String, $limit: Int, $skip: Int, $filters: QuestionListFilterInput) {
    problemsetQuestionList: questionList(
      categorySlug: $categorySlug
      limit: $limit
      skip: $skip
      filters: $filters
    ) {
      total: totalNum
      questions: data {
        acRate
        difficulty
        frontendQuestionId: questionFrontendId
        paidOnly: isPaidOnly
        status
        title
        titleSlug
        topicTags {
          name
          slug
        }
      }
    }
  }
`;
  var inFlightProblemFetches = /* @__PURE__ */ new Map();
  var seenSubmissionIds = /* @__PURE__ */ new Set();
  var lastKnownPathname = window.location.pathname;
  var lastAutoFetchedSlug = null;
  var lastSeenProblemSlug = extractProblemSlug(window.location.pathname);
  var lastHookVerdictAt = 0;
  var lastDomVerdictKey = "";
  var lastDomVerdictAt = 0;
  var domObserverTimer = null;
  var initialDomResultText = null;
  function extractProblemSlug(pathname = window.location.pathname) {
    const match = pathname.match(/^\/problems\/([a-zA-Z0-9_-]+)(?:\/|$)/);
    return match ? match[1] : null;
  }
  function extractSubmissionIdFromPath(pathname = window.location.pathname) {
    const match = pathname.match(/\/submissions\/(\d+)(?:\/|$)/);
    return match ? match[1] : null;
  }
  function getCsrfToken() {
    const cookies = document.cookie ? document.cookie.split(";") : [];
    for (const rawCookie of cookies) {
      const trimmed = rawCookie.trim();
      if (trimmed.startsWith("csrftoken=")) {
        return decodeURIComponent(trimmed.slice("csrftoken=".length));
      }
    }
    return null;
  }
  async function graphqlRequest(query, variables) {
    const headers = {
      "Content-Type": "application/json"
    };
    const csrfToken = getCsrfToken();
    if (csrfToken) {
      headers["x-csrftoken"] = csrfToken;
    }
    const response = await fetch(LEETCODE_GRAPHQL_URL, {
      method: "POST",
      credentials: "include",
      headers,
      body: JSON.stringify({ query, variables })
    });
    if (!response.ok) {
      throw new Error(`LeetCode GraphQL HTTP ${response.status}`);
    }
    const json = await response.json();
    if (Array.isArray(json.errors) && json.errors.length > 0) {
      const message = json.errors.map((e) => e.message ?? "GraphQL error").join("; ");
      throw new Error(message);
    }
    if (!json.data) {
      throw new Error("Empty GraphQL response from LeetCode");
    }
    return json.data;
  }
  function normalizeDifficulty(raw) {
    if (raw === "Easy" || raw === "Medium" || raw === "Hard") {
      return raw;
    }
    return "Medium";
  }
  async function fetchProblemGraphQL(slug) {
    const data = await graphqlRequest(QUESTION_QUERY, {
      titleSlug: slug
    });
    const q = data.question;
    if (!q) {
      throw new Error(`Problem not found for slug: ${slug}`);
    }
    const snippets = Array.isArray(q.codeSnippets) ? q.codeSnippets : [];
    const pythonSnippet = snippets.find((s) => s.langSlug === "python3") ?? snippets.find((s) => s.langSlug === "python");
    const topicTags = Array.isArray(q.topicTags) ? q.topicTags.map((tag) => ({
      name: String(tag.name ?? ""),
      slug: String(tag.slug ?? "")
    })).filter((tag) => tag.slug.length > 0) : [];
    return {
      slug: q.titleSlug || slug,
      frontend_id: Number.parseInt(String(q.questionFrontendId ?? "0"), 10) || 0,
      title: q.title ?? slug,
      difficulty: normalizeDifficulty(q.difficulty),
      content_html: q.content ?? "",
      python3_starter_code: pythonSnippet?.code ?? "",
      meta_data_json: q.metaData ?? "{}",
      example_testcase_list: Array.isArray(q.exampleTestcaseList) ? q.exampleTestcaseList : [],
      topic_tags: topicTags
    };
  }
  async function fetchCatalogPageGraphQL(skip, limit) {
    const data = await graphqlRequest(CATALOG_QUERY, {
      categorySlug: "",
      limit,
      skip,
      filters: {}
    });
    const node = data.problemsetQuestionList;
    if (!node) {
      throw new Error("Empty problemsetQuestionList response from LeetCode");
    }
    return {
      total: typeof node.total === "number" ? node.total : 0,
      questions: Array.isArray(node.questions) ? node.questions : []
    };
  }
  async function deliverProblem(slug, force = false) {
    if (!force) {
      const existing = inFlightProblemFetches.get(slug);
      if (existing) {
        return existing;
      }
    }
    const task = (async () => {
      const payload = await fetchProblemGraphQL(slug);
      await chrome.runtime.sendMessage({
        type: "PROBLEM_PAYLOAD",
        payload
      });
      return payload;
    })();
    inFlightProblemFetches.set(slug, task);
    try {
      return await task;
    } finally {
      if (inFlightProblemFetches.get(slug) === task) {
        inFlightProblemFetches.delete(slug);
      }
    }
  }
  function parseRuntimeMs(raw) {
    if (typeof raw === "number" && Number.isFinite(raw)) {
      return Math.round(raw);
    }
    if (typeof raw !== "string") {
      return null;
    }
    const msMatch = raw.match(/(\d+(?:\.\d+)?)\s*ms/i);
    if (msMatch?.[1]) {
      return Math.round(Number.parseFloat(msMatch[1]));
    }
    const secMatch = raw.match(/(\d+(?:\.\d+)?)\s*s\b/i);
    if (secMatch?.[1]) {
      return Math.round(Number.parseFloat(secMatch[1]) * 1e3);
    }
    return null;
  }
  function parseMemoryMb(raw) {
    if (typeof raw === "number" && Number.isFinite(raw)) {
      return raw;
    }
    if (typeof raw !== "string") {
      return null;
    }
    const mbMatch = raw.match(/(\d+(?:\.\d+)?)\s*MB/i);
    if (mbMatch?.[1]) {
      return Number.parseFloat(mbMatch[1]);
    }
    const kbMatch = raw.match(/(\d+(?:\.\d+)?)\s*KB/i);
    if (kbMatch?.[1]) {
      return Math.round(Number.parseFloat(kbMatch[1]) / 1024 * 100) / 100;
    }
    const gbMatch = raw.match(/(\d+(?:\.\d+)?)\s*GB/i);
    if (gbMatch?.[1]) {
      return Math.round(Number.parseFloat(gbMatch[1]) * 1024 * 100) / 100;
    }
    return null;
  }
  function mapStatusToVerdict(statusMsg) {
    const normalized = statusMsg.trim().toLowerCase();
    if (normalized === "accepted") return "AC";
    if (normalized.includes("wrong answer")) return "WA";
    if (normalized.includes("time limit exceeded")) return "TLE";
    if (normalized.includes("memory limit exceeded")) return "MLE";
    if (normalized.includes("runtime error")) return "RTE";
    if (normalized.includes("compile error")) return "CE";
    if (normalized.includes("output limit exceeded")) return "WA";
    return "ERROR";
  }
  function rememberSubmissionId(submissionId) {
    if (seenSubmissionIds.has(submissionId)) {
      return false;
    }
    if (seenSubmissionIds.size >= MAX_SEEN_SUBMISSIONS) {
      const oldest = seenSubmissionIds.values().next().value;
      if (oldest !== void 0) {
        seenSubmissionIds.delete(oldest);
      }
    }
    seenSubmissionIds.add(submissionId);
    return true;
  }
  function relayVerdict(payload) {
    void chrome.runtime.sendMessage({
      type: "SUBMISSION_VERDICT",
      payload
    }).catch((err) => {
      console.warn("[dsa-speedrun] Failed to relay submission verdict:", err);
    });
  }
  function setupHookMessageListener() {
    window.addEventListener("message", (event) => {
      if (event.source !== window || event.origin !== window.location.origin) {
        return;
      }
      const msg = event.data;
      if (!msg || msg.source !== HOOK_SOURCE || msg.type !== "LEETCODE_SUBMISSION_VERDICT") {
        return;
      }
      const raw = msg.payload;
      if (!raw || typeof raw.status_msg !== "string" || !raw.status_msg.trim()) {
        return;
      }
      const submissionId = raw.submission_id !== void 0 && raw.submission_id !== null ? String(raw.submission_id) : null;
      if (submissionId && !rememberSubmissionId(submissionId)) {
        return;
      }
      const slug = extractProblemSlug() ?? lastSeenProblemSlug;
      if (!slug) {
        return;
      }
      const compileError = raw.compile_error ?? null;
      const fullCompileError = raw.full_compile_error ?? null;
      const runtimeError = raw.runtime_error ?? null;
      const errorSummary = fullCompileError || compileError || runtimeError || null;
      lastHookVerdictAt = Date.now();
      relayVerdict({
        slug,
        submission_id: submissionId,
        status_msg: raw.status_msg,
        verdict: mapStatusToVerdict(raw.status_msg),
        runtime_ms: parseRuntimeMs(raw.status_runtime),
        memory_mb: parseMemoryMb(raw.status_memory),
        last_testcase: raw.last_testcase ?? null,
        expected_output: raw.expected_output ?? null,
        code_output: raw.code_output ?? null,
        compile_error: compileError,
        full_compile_error: fullCompileError,
        runtime_error: runtimeError,
        error_summary: errorSummary
      });
    });
  }
  function handlePotentialRouteChange() {
    const currentPath = window.location.pathname;
    if (currentPath === lastKnownPathname) {
      return;
    }
    lastKnownPathname = currentPath;
    initialDomResultText = null;
    const slug = extractProblemSlug(currentPath);
    if (slug) {
      lastSeenProblemSlug = slug;
      if (slug !== lastAutoFetchedSlug) {
        lastAutoFetchedSlug = slug;
        void deliverProblem(slug).catch((err) => {
          if (lastAutoFetchedSlug === slug) {
            lastAutoFetchedSlug = null;
          }
          console.warn("[dsa-speedrun] Auto-fetch on route change failed:", err);
        });
      }
    } else {
      lastAutoFetchedSlug = null;
    }
  }
  function inspectDomSubmissionResult() {
    const slug = extractProblemSlug() ?? lastSeenProblemSlug;
    if (!slug) {
      return;
    }
    if (Date.now() - lastHookVerdictAt < HOOK_DEDUP_WINDOW_MS) {
      return;
    }
    const resultEl = document.querySelector('[data-e2e-locator="submission-result"]');
    if (!resultEl) {
      return;
    }
    const text = (resultEl.textContent ?? "").trim();
    if (!text || text === initialDomResultText) {
      return;
    }
    const matchedVerdict = KNOWN_DOM_VERDICTS.find((label) => text.includes(label));
    if (!matchedVerdict) {
      return;
    }
    const pathSubmissionId = extractSubmissionIdFromPath();
    if (pathSubmissionId && seenSubmissionIds.has(pathSubmissionId)) {
      return;
    }
    const now = Date.now();
    const dedupKey = `${slug}:${matchedVerdict}`;
    if (dedupKey === lastDomVerdictKey && now - lastDomVerdictAt < DOM_DEDUP_WINDOW_MS) {
      return;
    }
    if (pathSubmissionId) {
      rememberSubmissionId(pathSubmissionId);
    }
    lastDomVerdictKey = dedupKey;
    lastDomVerdictAt = now;
    relayVerdict({
      slug,
      submission_id: pathSubmissionId,
      status_msg: matchedVerdict,
      verdict: mapStatusToVerdict(matchedVerdict),
      runtime_ms: null,
      memory_mb: null,
      last_testcase: null,
      expected_output: null,
      code_output: null,
      compile_error: null,
      full_compile_error: null,
      runtime_error: null,
      error_summary: null
    });
  }
  function setupSubmissionAndRouteObserver() {
    const initialEl = document.querySelector('[data-e2e-locator="submission-result"]');
    if (initialEl) {
      initialDomResultText = (initialEl.textContent ?? "").trim() || null;
    }
    window.addEventListener("popstate", handlePotentialRouteChange);
    const root = document.body ?? document.documentElement;
    if (!root) {
      return;
    }
    const observer = new MutationObserver(() => {
      handlePotentialRouteChange();
      if (domObserverTimer !== null) {
        window.clearTimeout(domObserverTimer);
      }
      domObserverTimer = window.setTimeout(() => {
        domObserverTimer = null;
        inspectDomSubmissionResult();
      }, DOM_DEBOUNCE_MS);
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }
  function setupExtensionMessageListener() {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message.type !== "string") {
        return;
      }
      if (message.type === "FETCH_PROBLEM") {
        (async () => {
          try {
            const slug = typeof message.slug === "string" && message.slug.trim() ? message.slug.trim() : extractProblemSlug();
            if (!slug) {
              sendResponse({ ok: false, error: "No active LeetCode problem slug found" });
              return;
            }
            lastSeenProblemSlug = slug;
            lastAutoFetchedSlug = slug;
            const payload = await deliverProblem(slug, true);
            sendResponse({ ok: true, slug: payload.slug });
          } catch (err) {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err)
            });
          }
        })();
        return true;
      }
      if (message.type === "SYNC_CATALOG_PAGE") {
        (async () => {
          try {
            const skip = typeof message.skip === "number" ? message.skip : 0;
            const limit = typeof message.limit === "number" ? message.limit : 500;
            const page = await fetchCatalogPageGraphQL(skip, limit);
            sendResponse({ ok: true, total: page.total, questions: page.questions });
          } catch (err) {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err)
            });
          }
        })();
        return true;
      }
    });
  }
  (function initContentScript() {
    setupHookMessageListener();
    setupSubmissionAndRouteObserver();
    setupExtensionMessageListener();
    const initialSlug = extractProblemSlug();
    if (initialSlug) {
      lastSeenProblemSlug = initialSlug;
      lastAutoFetchedSlug = initialSlug;
      void deliverProblem(initialSlug).catch((err) => {
        if (lastAutoFetchedSlug === initialSlug) {
          lastAutoFetchedSlug = null;
        }
        console.warn("[dsa-speedrun] Initial problem fetch failed:", err);
      });
    }
  })();
})();
