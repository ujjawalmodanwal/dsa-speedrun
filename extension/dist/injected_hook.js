"use strict";
(() => {
  // src/injected_hook.ts
  var HOOK_SOURCE = "dsa-speedrun-hook";
  var HOOK_INSTALLED_FLAG = "__dsaSpeedrunFetchHookInstalled";
  var SUBMISSION_CHECK_PATTERN = /\/submissions\/detail\/(\d+)\/check\//;
  function extractRequestUrl(input) {
    if (typeof input === "string") {
      return input;
    }
    if (input instanceof URL) {
      return input.href;
    }
    if (typeof Request !== "undefined" && input instanceof Request) {
      return input.url;
    }
    return String(input);
  }
  async function inspectSubmissionCheck(clonedResponse, submissionId) {
    try {
      if (!clonedResponse.ok) {
        return;
      }
      const data = await clonedResponse.json();
      if (data?.state !== "SUCCESS") {
        return;
      }
      window.postMessage(
        {
          source: HOOK_SOURCE,
          type: "LEETCODE_SUBMISSION_VERDICT",
          payload: {
            submission_id: submissionId,
            status_msg: data.status_msg ?? null,
            status_runtime: data.status_runtime ?? null,
            status_memory: data.status_memory ?? null,
            last_testcase: data.last_testcase ?? null,
            expected_output: data.expected_output ?? null,
            code_output: data.code_output ?? null,
            compile_error: data.compile_error ?? null,
            full_compile_error: data.full_compile_error ?? null,
            runtime_error: data.runtime_error ?? null
          }
        },
        window.location.origin
      );
    } catch {
    }
  }
  (function installPassiveFetchHook() {
    const globalWindow = window;
    if (globalWindow[HOOK_INSTALLED_FLAG]) {
      return;
    }
    globalWindow[HOOK_INSTALLED_FLAG] = true;
    const originalFetch = window.fetch.bind(window);
    window.fetch = async function patchedFetch(input, init) {
      const requestUrl = extractRequestUrl(input);
      const response = init !== void 0 ? await originalFetch(input, init) : await originalFetch(input);
      const match = requestUrl.match(SUBMISSION_CHECK_PATTERN) ?? response.url.match(SUBMISSION_CHECK_PATTERN);
      if (match?.[1]) {
        try {
          const cloned = response.clone();
          void inspectSubmissionCheck(cloned, match[1]);
        } catch {
        }
      }
      return response;
    };
  })();
})();
