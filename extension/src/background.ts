/**
 * Manifest V3 background service worker for DSA Speedrun Bridge.
 * Maintains the authenticated WebSocket connection, routes CLI commands
 * (OPEN_PROBLEM, FOCUS_TAB), relays problem payloads and submission verdicts,
 * and orchestrates paginated LeetCode catalog synchronization.
 */

const DEFAULT_BRIDGE_URL = "http://127.0.0.1:8765";
const KEEPALIVE_ALARM = "dsa-speedrun-ws-keepalive";
const RECONNECT_ALARM = "dsa-speedrun-ws-reconnect";
const CATALOG_BATCH_SIZE = 500;
const AUTO_FETCH_GRACE_MS = 350;
const TAB_LOAD_TIMEOUT_MS = 30_000;
const HEALTH_TIMEOUT_MS = 5_000;
const SYNC_LOCK_STALE_MS = 5 * 60 * 1000;

const STORAGE_KEYS = {
  bridgeUrl: "bridgeUrl",
  bridgeToken: "bridgeToken",
  syncState: "syncState",
} as const;

const SESSION_KEYS = {
  pendingOpens: "pendingProblemOpens",
  recentDeliveries: "recentDeliveries",
  syncLock: "syncLock",
  wsState: "wsState",
} as const;

type HealthStatus = "connected" | "disconnected" | "invalid_token";
type WsConnectionState = "connected" | "connecting" | "disconnected" | "auth_error";

interface BridgeConfig {
  bridgeUrl: string;
  bridgeToken: string;
}

interface PendingOpenEntry {
  slug: string;
  requestedAt: number;
}

interface SyncState {
  status: "idle" | "syncing" | "done" | "error";
  synced: number;
  total: number;
  message: string;
  updatedAt: number;
}

interface HealthResult {
  status: HealthStatus;
  wsConnected: boolean;
  detail?: string;
}

interface WsIncomingMessage {
  type?: string;
  slug?: string;
}

interface CatalogPageResponse {
  ok: boolean;
  total?: number;
  questions?: unknown[];
  error?: string;
}

let activeWs: WebSocket | null = null;
let activeWsUrl: string | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempts = 0;

function normalizeBridgeUrl(raw?: string | null): string {
  const trimmed = (raw ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) {
    return DEFAULT_BRIDGE_URL;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return DEFAULT_BRIDGE_URL;
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  } catch {
    return DEFAULT_BRIDGE_URL;
  }
}

async function getBridgeConfig(): Promise<BridgeConfig> {
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.bridgeUrl,
    STORAGE_KEYS.bridgeToken,
  ]);
  const rawUrl = stored[STORAGE_KEYS.bridgeUrl];
  const rawToken = stored[STORAGE_KEYS.bridgeToken];
  return {
    bridgeUrl: normalizeBridgeUrl(
      typeof rawUrl === "string" ? rawUrl : DEFAULT_BRIDGE_URL
    ),
    bridgeToken: typeof rawToken === "string" ? rawToken.trim() : "",
  };
}

async function saveBridgeConfig(
  bridgeUrlInput: string,
  bridgeTokenInput: string
): Promise<BridgeConfig> {
  const config: BridgeConfig = {
    bridgeUrl: normalizeBridgeUrl(bridgeUrlInput),
    bridgeToken: bridgeTokenInput.trim(),
  };
  await chrome.storage.local.set({
    [STORAGE_KEYS.bridgeUrl]: config.bridgeUrl,
    [STORAGE_KEYS.bridgeToken]: config.bridgeToken,
  });
  return config;
}

async function getSessionValue<T>(key: string, fallback: T): Promise<T> {
  if (!chrome.storage?.session) {
    return fallback;
  }
  const result = await chrome.storage.session.get(key);
  return (result[key] as T | undefined) ?? fallback;
}

async function setSessionValue(key: string, value: unknown): Promise<void> {
  if (!chrome.storage?.session) {
    return;
  }
  await chrome.storage.session.set({ [key]: value });
}

function toWsUrl(bridgeUrl: string, token: string): string {
  const parsed = new URL(bridgeUrl);
  parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
  const basePath = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = `${basePath}/ws/extension`;
  parsed.search = "";
  parsed.searchParams.set("token", token);
  return parsed.toString();
}

function extractSlugFromLeetCodeUrl(rawUrl?: string): string | null {
  if (!rawUrl) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname !== "leetcode.com") {
      return null;
    }
    const match = parsed.pathname.match(/^\/problems\/([a-zA-Z0-9_-]+)(?:\/|$)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function bridgeFetch(
  path: string,
  config: BridgeConfig,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (config.bridgeToken) {
    headers.set("X-Speedrun-Token", config.bridgeToken);
  }
  return fetch(`${config.bridgeUrl}${path}`, {
    ...init,
    headers,
  });
}

function ensureKeepaliveAlarm(): void {
  chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
}

function clearReconnectTimer(): void {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function closeWebSocket(): void {
  clearReconnectTimer();
  if (activeWs) {
    const socket = activeWs;
    activeWs = null;
    activeWsUrl = null;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      socket.close(1000, "reconnecting");
    } catch {
      // Ignore close errors on already-closed sockets.
    }
  }
}

function scheduleWebSocketReconnect(): void {
  clearReconnectTimer();
  const delayMs = Math.min(2000 * 2 ** reconnectAttempts, 30_000);
  reconnectAttempts = Math.min(reconnectAttempts + 1, 5);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void ensureWebSocket();
  }, delayMs);
  chrome.alarms.create(RECONNECT_ALARM, { delayInMinutes: 0.5 });
}

async function handleWebSocketMessage(rawData: unknown): Promise<void> {
  if (typeof rawData !== "string") {
    return;
  }
  let parsed: WsIncomingMessage;
  try {
    parsed = JSON.parse(rawData) as WsIncomingMessage;
  } catch {
    return;
  }

  if (parsed.type === "PING") {
    if (activeWs && activeWs.readyState === WebSocket.OPEN) {
      activeWs.send(JSON.stringify({ type: "PONG" }));
    }
    return;
  }

  if (parsed.type === "OPEN_PROBLEM" && typeof parsed.slug === "string" && parsed.slug.trim()) {
    await handleOpenProblem(parsed.slug.trim());
    return;
  }

  if (parsed.type === "FOCUS_TAB" && typeof parsed.slug === "string" && parsed.slug.trim()) {
    await handleFocusTab(parsed.slug.trim());
  }
}

async function ensureWebSocket(forceReconnect = false): Promise<void> {
  ensureKeepaliveAlarm();
  const config = await getBridgeConfig();

  if (!config.bridgeToken) {
    closeWebSocket();
    await setSessionValue(SESSION_KEYS.wsState, "disconnected" satisfies WsConnectionState);
    return;
  }

  const targetWsUrl = toWsUrl(config.bridgeUrl, config.bridgeToken);
  if (
    !forceReconnect &&
    activeWs &&
    activeWsUrl === targetWsUrl &&
    (activeWs.readyState === WebSocket.OPEN || activeWs.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }

  closeWebSocket();
  await setSessionValue(SESSION_KEYS.wsState, "connecting" satisfies WsConnectionState);

  try {
    const socket = new WebSocket(targetWsUrl);
    activeWs = socket;
    activeWsUrl = targetWsUrl;

    socket.onopen = () => {
      if (activeWs !== socket) {
        return;
      }
      reconnectAttempts = 0;
      clearReconnectTimer();
      void setSessionValue(SESSION_KEYS.wsState, "connected" satisfies WsConnectionState);
    };

    socket.onmessage = (event: MessageEvent) => {
      void handleWebSocketMessage(event.data);
    };

    socket.onerror = () => {
      // onclose handles reconnect scheduling and state updates.
    };

    socket.onclose = (event: CloseEvent) => {
      if (activeWs !== socket) {
        return;
      }
      activeWs = null;
      activeWsUrl = null;
      const isAuthFailure = event.code === 1008 || event.code === 4001 || event.code === 4003;
      const nextState: WsConnectionState = isAuthFailure ? "auth_error" : "disconnected";
      void setSessionValue(SESSION_KEYS.wsState, nextState);
      if (!isAuthFailure) {
        scheduleWebSocketReconnect();
      }
    };
  } catch {
    activeWs = null;
    activeWsUrl = null;
    await setSessionValue(SESSION_KEYS.wsState, "disconnected" satisfies WsConnectionState);
    scheduleWebSocketReconnect();
  }
}

async function checkHealth(override?: Partial<BridgeConfig>): Promise<HealthResult> {
  const baseConfig = await getBridgeConfig();
  const config: BridgeConfig = {
    bridgeUrl: normalizeBridgeUrl(override?.bridgeUrl ?? baseConfig.bridgeUrl),
    bridgeToken:
      override?.bridgeToken !== undefined
        ? override.bridgeToken.trim()
        : baseConfig.bridgeToken,
  };

  try {
    const response = await bridgeFetch("/health", config, {
      method: "GET",
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });

    if (response.status === 401 || response.status === 403) {
      return {
        status: "invalid_token",
        wsConnected: false,
        detail: `HTTP ${response.status}`,
      };
    }

    if (!response.ok) {
      return {
        status: "disconnected",
        wsConnected: false,
        detail: `HTTP ${response.status}`,
      };
    }

    const body = (await response.json().catch(() => null)) as
      | { authenticated?: boolean; token_valid?: boolean; valid_token?: boolean }
      | null;

    if (
      body &&
      (body.authenticated === false ||
        body.token_valid === false ||
        body.valid_token === false)
    ) {
      return {
        status: "invalid_token",
        wsConnected: false,
        detail: "Bridge token rejected",
      };
    }

    if (!config.bridgeToken) {
      return {
        status: "invalid_token",
        wsConnected: false,
        detail: "Bridge token not configured",
      };
    }

    void ensureWebSocket();
    return {
      status: "connected",
      wsConnected: activeWs?.readyState === WebSocket.OPEN,
    };
  } catch (err) {
    return {
      status: "disconnected",
      wsConnected: false,
      detail: err instanceof Error ? err.message : "Bridge unreachable",
    };
  }
}

async function sendTabMessageWithRetry<T = unknown>(
  tabId: number,
  message: Record<string, unknown>,
  maxAttempts = 6
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return (await chrome.tabs.sendMessage(tabId, message)) as T;
    } catch (err) {
      lastError = err;
      await sleep(400);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to reach LeetCode content script");
}

async function focusTabAndWindow(tab: chrome.tabs.Tab): Promise<void> {
  if (tab.id !== undefined) {
    await chrome.tabs.update(tab.id, { active: true });
  }
  if (tab.windowId !== undefined) {
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  }
}

async function recordPendingOpen(tabId: number, slug: string): Promise<void> {
  const pending = await getSessionValue<Record<string, PendingOpenEntry>>(
    SESSION_KEYS.pendingOpens,
    {}
  );
  pending[String(tabId)] = { slug, requestedAt: Date.now() };
  await setSessionValue(SESSION_KEYS.pendingOpens, pending);
}

async function clearPendingOpenByTab(tabId: number): Promise<void> {
  const pending = await getSessionValue<Record<string, PendingOpenEntry>>(
    SESSION_KEYS.pendingOpens,
    {}
  );
  if (String(tabId) in pending) {
    delete pending[String(tabId)];
    await setSessionValue(SESSION_KEYS.pendingOpens, pending);
  }
}

async function markProblemDelivered(slug: string): Promise<void> {
  const deliveries = await getSessionValue<Record<string, number>>(
    SESSION_KEYS.recentDeliveries,
    {}
  );
  deliveries[slug] = Date.now();
  await setSessionValue(SESSION_KEYS.recentDeliveries, deliveries);

  const pending = await getSessionValue<Record<string, PendingOpenEntry>>(
    SESSION_KEYS.pendingOpens,
    {}
  );
  let changed = false;
  for (const [tabKey, entry] of Object.entries(pending)) {
    if (entry.slug === slug) {
      delete pending[tabKey];
      changed = true;
    }
  }
  if (changed) {
    await setSessionValue(SESSION_KEYS.pendingOpens, pending);
  }
}

async function handleOpenProblem(slug: string): Promise<{ ok: boolean; tabId?: number }> {
  const targetUrl = `https://leetcode.com/problems/${slug}/`;
  const problemTabs = await chrome.tabs.query({ url: "https://leetcode.com/problems/*" });

  const exactTab = problemTabs.find((tab) => extractSlugFromLeetCodeUrl(tab.url) === slug);
  if (exactTab && exactTab.id !== undefined) {
    const exactTabId = exactTab.id;
    await focusTabAndWindow(exactTab);
    if (exactTab.status === "complete") {
      try {
        await sendTabMessageWithRetry(exactTabId, { type: "FETCH_PROBLEM", slug }, 2);
      } catch {
        // Tab may predate extension install/reload; reload once to inject scripts.
        await recordPendingOpen(exactTabId, slug);
        await chrome.tabs.reload(exactTabId);
      }
    } else {
      await recordPendingOpen(exactTabId, slug);
    }
    return { ok: true, tabId: exactTabId };
  }

  const reusableTab =
    problemTabs.find((tab) => tab.id !== undefined) ??
    (await chrome.tabs.query({ url: "https://leetcode.com/*" })).find(
      (tab) => tab.id !== undefined
    );

  if (reusableTab && reusableTab.id !== undefined) {
    await recordPendingOpen(reusableTab.id, slug);
    const updated = await chrome.tabs.update(reusableTab.id, {
      url: targetUrl,
      active: true,
    });
    if (updated?.windowId !== undefined) {
      await chrome.windows.update(updated.windowId, { focused: true }).catch(() => {});
    }
    return { ok: true, tabId: reusableTab.id };
  }

  const created = await chrome.tabs.create({ url: targetUrl, active: true });
  if (created.id !== undefined) {
    await recordPendingOpen(created.id, slug);
  }
  if (created.windowId !== undefined) {
    await chrome.windows.update(created.windowId, { focused: true }).catch(() => {});
  }
  return { ok: true, tabId: created.id };
}

async function handleFocusTab(slug: string): Promise<{ ok: boolean; tabId?: number }> {
  const candidates = await chrome.tabs.query({ url: `https://leetcode.com/problems/${slug}*` });
  const exactTab = candidates.find((tab) => extractSlugFromLeetCodeUrl(tab.url) === slug);
  if (exactTab && exactTab.id !== undefined) {
    await focusTabAndWindow(exactTab);
    return { ok: true, tabId: exactTab.id };
  }
  return handleOpenProblem(slug);
}

async function postJsonToBridge(
  path: string,
  payload: unknown
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const config = await getBridgeConfig();
  if (!config.bridgeToken) {
    return { ok: false, error: "Bridge token not configured" };
  }

  try {
    const response = await bridgeFetch(path, config, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      return {
        ok: false,
        status: response.status,
        error: detail || `HTTP ${response.status}`,
      };
    }
    return { ok: true, status: response.status };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function publishSyncState(state: SyncState): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.syncState]: state });
  void chrome.runtime
    .sendMessage({
      type: "SYNC_PROGRESS",
      ...state,
    })
    .catch(() => {});
}

async function waitForTabComplete(tabId: number, timeoutMs = TAB_LOAD_TIMEOUT_MS): Promise<void> {
  const initialTab = await chrome.tabs.get(tabId);
  if (initialTab.status === "complete") {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for LeetCode tab to load"));
    }, timeoutMs);

    const onUpdated = (updatedTabId: number, changeInfo: chrome.tabs.OnUpdatedInfo) => {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        cleanup();
        resolve();
      }
    };

    const onRemoved = (removedTabId: number) => {
      if (removedTabId === tabId) {
        cleanup();
        reject(new Error("Temporary LeetCode tab was closed during sync"));
      }
    };

    const cleanup = () => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
    };

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
}

async function handleSyncCatalog(): Promise<{
  ok: boolean;
  synced?: number;
  total?: number;
  error?: string;
}> {
  const existingLock = await getSessionValue<number | null>(SESSION_KEYS.syncLock, null);
  if (existingLock && Date.now() - existingLock < SYNC_LOCK_STALE_MS) {
    return { ok: false, error: "Catalog sync is already in progress" };
  }

  const config = await getBridgeConfig();
  if (!config.bridgeToken) {
    const errorMsg = "Configure X-Speedrun-Token before syncing.";
    await publishSyncState({
      status: "error",
      synced: 0,
      total: 0,
      message: errorMsg,
      updatedAt: Date.now(),
    });
    return { ok: false, error: errorMsg };
  }

  await setSessionValue(SESSION_KEYS.syncLock, Date.now());
  let tempTabId: number | null = null;

  try {
    await publishSyncState({
      status: "syncing",
      synced: 0,
      total: 0,
      message: "Preparing LeetCode session...",
      updatedAt: Date.now(),
    });

    const openLeetCodeTabs = await chrome.tabs.query({ url: "https://leetcode.com/*" });
    const readyTab =
      openLeetCodeTabs.find((tab) => tab.id !== undefined && tab.status === "complete") ??
      openLeetCodeTabs.find((tab) => tab.id !== undefined);

    let targetTabId: number;
    let usingExistingTab = false;
    if (readyTab && readyTab.id !== undefined) {
      targetTabId = readyTab.id;
      usingExistingTab = true;
      if (readyTab.status !== "complete") {
        await waitForTabComplete(targetTabId);
      }
    } else {
      const created = await chrome.tabs.create({
        url: "https://leetcode.com/problemset/",
        active: false,
      });
      if (created.id === undefined) {
        throw new Error("Failed to open background LeetCode tab");
      }
      tempTabId = created.id;
      targetTabId = created.id;
      await waitForTabComplete(targetTabId);
    }

    let skip = 0;
    let total = 0;
    let synced = 0;

    while (true) {
      let pageResponse: CatalogPageResponse;
      try {
        pageResponse = await sendTabMessageWithRetry<CatalogPageResponse>(
          targetTabId,
          {
            type: "SYNC_CATALOG_PAGE",
            skip,
            limit: CATALOG_BATCH_SIZE,
          },
          usingExistingTab ? 2 : 6
        );
      } catch (err) {
        // Existing tab may predate extension install; fall back to a fresh background tab.
        if (!usingExistingTab) {
          throw err;
        }
        usingExistingTab = false;
        const created = await chrome.tabs.create({
          url: "https://leetcode.com/problemset/",
          active: false,
        });
        if (created.id === undefined) {
          throw err;
        }
        tempTabId = created.id;
        targetTabId = created.id;
        await waitForTabComplete(targetTabId);
        pageResponse = await sendTabMessageWithRetry<CatalogPageResponse>(
          targetTabId,
          {
            type: "SYNC_CATALOG_PAGE",
            skip,
            limit: CATALOG_BATCH_SIZE,
          },
          6
        );
      }

      if (!pageResponse?.ok) {
        throw new Error(pageResponse?.error || "Failed to fetch LeetCode catalog page");
      }

      if (typeof pageResponse.total === "number" && pageResponse.total > 0) {
        total = pageResponse.total;
      }

      const questions = Array.isArray(pageResponse.questions) ? pageResponse.questions : [];
      if (questions.length === 0) {
        break;
      }

      const postResult = await postJsonToBridge("/bridge/sync-catalog", {
        total,
        skip,
        limit: CATALOG_BATCH_SIZE,
        questions,
      });
      if (!postResult.ok) {
        if (postResult.status === 401 || postResult.status === 403) {
          throw new Error("Invalid Bridge Token");
        }
        throw new Error(postResult.error || "Failed to upload catalog batch to bridge");
      }

      synced += questions.length;
      skip += questions.length;

      const denominator = total > 0 ? total : synced;
      await publishSyncState({
        status: "syncing",
        synced,
        total: denominator,
        message: `Synced ${synced} / ${denominator} problems`,
        updatedAt: Date.now(),
      });

      if (total > 0 && skip >= total) {
        break;
      }
    }

    const finalTotal = total > 0 ? total : synced;
    await publishSyncState({
      status: "done",
      synced,
      total: finalTotal,
      message: `Synced ${synced} / ${finalTotal} problems`,
      updatedAt: Date.now(),
    });

    return { ok: true, synced, total: finalTotal };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    await publishSyncState({
      status: "error",
      synced: 0,
      total: 0,
      message: `Sync failed: ${errorMsg}`,
      updatedAt: Date.now(),
    });
    return { ok: false, error: errorMsg };
  } finally {
    if (tempTabId !== null) {
      await chrome.tabs.remove(tempTabId).catch(() => {});
    }
    await setSessionValue(SESSION_KEYS.syncLock, null);
  }
}

// Top-level MV3 event listener registrations.

chrome.runtime.onInstalled.addListener(() => {
  ensureKeepaliveAlarm();
  void ensureWebSocket();
});

chrome.runtime.onStartup.addListener(() => {
  ensureKeepaliveAlarm();
  void ensureWebSocket();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM || alarm.name === RECONNECT_ALARM) {
    void ensureWebSocket();
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void clearPendingOpenByTab(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete") {
    return;
  }

  void (async () => {
    const pending = await getSessionValue<Record<string, PendingOpenEntry>>(
      SESSION_KEYS.pendingOpens,
      {}
    );
    const entry = pending[String(tabId)];
    if (!entry) {
      return;
    }

    const tabSlug = extractSlugFromLeetCodeUrl(tab.url);
    if (tabSlug && tabSlug !== entry.slug) {
      return;
    }

    // Allow content script's automatic document_idle fetch a brief window first.
    await sleep(AUTO_FETCH_GRACE_MS);

    const deliveries = await getSessionValue<Record<string, number>>(
      SESSION_KEYS.recentDeliveries,
      {}
    );
    const deliveredAt = deliveries[entry.slug] ?? 0;
    if (deliveredAt >= entry.requestedAt) {
      await clearPendingOpenByTab(tabId);
      return;
    }

    await clearPendingOpenByTab(tabId);
    await sendTabMessageWithRetry(tabId, {
      type: "FETCH_PROBLEM",
      slug: entry.slug,
    }).catch((err: unknown) => {
      console.warn("[dsa-speedrun] Backup FETCH_PROBLEM delivery failed:", err);
    });
  })();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== "string") {
    return;
  }

  switch (message.type) {
    case "PROBLEM_PAYLOAD": {
      (async () => {
        const payload = message.payload as { slug?: string } | undefined;
        if (payload?.slug) {
          await markProblemDelivered(payload.slug);
        }
        const result = await postJsonToBridge("/bridge/problem-payload", message.payload);
        sendResponse(result);
      })();
      return true;
    }

    case "SUBMISSION_VERDICT": {
      (async () => {
        const result = await postJsonToBridge("/bridge/verdict", message.payload);
        sendResponse(result);
      })();
      return true;
    }

    case "OPEN_PROBLEM": {
      (async () => {
        if (typeof message.slug !== "string" || !message.slug.trim()) {
          sendResponse({ ok: false, error: "Missing problem slug" });
          return;
        }
        const result = await handleOpenProblem(message.slug.trim());
        sendResponse(result);
      })();
      return true;
    }

    case "FOCUS_TAB": {
      (async () => {
        if (typeof message.slug !== "string" || !message.slug.trim()) {
          sendResponse({ ok: false, error: "Missing problem slug" });
          return;
        }
        const result = await handleFocusTab(message.slug.trim());
        sendResponse(result);
      })();
      return true;
    }

    case "SYNC_CATALOG": {
      (async () => {
        const result = await handleSyncCatalog();
        sendResponse(result);
      })();
      return true;
    }

    case "CHECK_HEALTH": {
      (async () => {
        const health = await checkHealth({
          bridgeUrl: typeof message.bridgeUrl === "string" ? message.bridgeUrl : undefined,
          bridgeToken:
            typeof message.bridgeToken === "string" ? message.bridgeToken : undefined,
        });
        sendResponse(health);
      })();
      return true;
    }

    case "SAVE_CONFIG": {
      (async () => {
        const config = await saveBridgeConfig(
          typeof message.bridgeUrl === "string" ? message.bridgeUrl : DEFAULT_BRIDGE_URL,
          typeof message.bridgeToken === "string" ? message.bridgeToken : ""
        );
        await ensureWebSocket(true);
        const health = await checkHealth(config);
        sendResponse({ ok: true, config, health });
      })();
      return true;
    }

    default:
      return;
  }
});

// Ensure WebSocket and keepalive alarm initialize whenever the SW wakes up.
void ensureWebSocket();

export {};
