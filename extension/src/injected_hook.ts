/**
 * Passive MAIN-world fetch observer for LeetCode submission check responses.
 * Never simulates clicks, keystrokes, or automated submissions.
 */

interface SubmissionCheckResponse {
  state?: string;
  status_msg?: string;
  status_runtime?: string;
  status_memory?: string;
  last_testcase?: string;
  expected_output?: string;
  code_output?: string;
  compile_error?: string;
  full_compile_error?: string;
  runtime_error?: string;
}

const HOOK_SOURCE = "dsa-speedrun-hook";
const HOOK_INSTALLED_FLAG = "__dsaSpeedrunFetchHookInstalled";
const SUBMISSION_CHECK_PATTERN = /\/submissions\/detail\/(\d+)\/check\//;

function extractRequestUrl(input: RequestInfo | URL): string {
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

async function inspectSubmissionCheck(
  clonedResponse: Response,
  submissionId: string
): Promise<void> {
  try {
    if (!clonedResponse.ok) {
      return;
    }
    const data = (await clonedResponse.json()) as SubmissionCheckResponse | null;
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
          runtime_error: data.runtime_error ?? null,
        },
      },
      window.location.origin
    );
  } catch {
    // Keep passive hook non-intrusive on non-JSON or aborted responses.
  }
}

(function installPassiveFetchHook(): void {
  const globalWindow = window as unknown as Record<string, unknown>;
  if (globalWindow[HOOK_INSTALLED_FLAG]) {
    return;
  }
  globalWindow[HOOK_INSTALLED_FLAG] = true;

  const originalFetch = window.fetch.bind(window);

  window.fetch = async function patchedFetch(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    const requestUrl = extractRequestUrl(input);
    const response =
      init !== undefined ? await originalFetch(input, init) : await originalFetch(input);

    const match =
      requestUrl.match(SUBMISSION_CHECK_PATTERN) ??
      response.url.match(SUBMISSION_CHECK_PATTERN);

    if (match?.[1]) {
      try {
        const cloned = response.clone();
        void inspectSubmissionCheck(cloned, match[1]);
      } catch {
        // Never interfere with the page's fetch response lifecycle.
      }
    }

    return response;
  };
})();

export {};
