"use strict";
(() => {
  // src/background.ts
  var DEFAULT_BRIDGE_URL = "http://127.0.0.1:8765";
  var KEEPALIVE_ALARM = "dsa-speedrun-ws-keepalive";
  var RECONNECT_ALARM = "dsa-speedrun-ws-reconnect";
  var CATALOG_BATCH_SIZE = 500;
  var AUTO_FETCH_GRACE_MS = 350;
  var TAB_LOAD_TIMEOUT_MS = 3e4;
  var HEALTH_TIMEOUT_MS = 5e3;
  var SYNC_LOCK_STALE_MS = 5 * 60 * 1e3;
  var STORAGE_KEYS = {
    bridgeUrl: "bridgeUrl",
    bridgeToken: "bridgeToken",
    syncState: "syncState"
  };
  var SESSION_KEYS = {
    pendingOpens: "pendingProblemOpens",
    recentDeliveries: "recentDeliveries",
    syncLock: "syncLock",
    wsState: "wsState"
  };
  var activeWs = null;
  var activeWsUrl = null;
  var reconnectTimer = null;
  var reconnectAttempts = 0;
  function normalizeBridgeUrl(raw) {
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
  async function getBridgeConfig() {
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.bridgeUrl,
      STORAGE_KEYS.bridgeToken
    ]);
    const rawUrl = stored[STORAGE_KEYS.bridgeUrl];
    const rawToken = stored[STORAGE_KEYS.bridgeToken];
    return {
      bridgeUrl: normalizeBridgeUrl(
        typeof rawUrl === "string" ? rawUrl : DEFAULT_BRIDGE_URL
      ),
      bridgeToken: typeof rawToken === "string" ? rawToken.trim() : ""
    };
  }
  async function saveBridgeConfig(bridgeUrlInput, bridgeTokenInput) {
    const config = {
      bridgeUrl: normalizeBridgeUrl(bridgeUrlInput),
      bridgeToken: bridgeTokenInput.trim()
    };
    await chrome.storage.local.set({
      [STORAGE_KEYS.bridgeUrl]: config.bridgeUrl,
      [STORAGE_KEYS.bridgeToken]: config.bridgeToken
    });
    return config;
  }
  async function getSessionValue(key, fallback) {
    if (!chrome.storage?.session) {
      return fallback;
    }
    const result = await chrome.storage.session.get(key);
    return result[key] ?? fallback;
  }
  async function setSessionValue(key, value) {
    if (!chrome.storage?.session) {
      return;
    }
    await chrome.storage.session.set({ [key]: value });
  }
  function toWsUrl(bridgeUrl, token) {
    const parsed = new URL(bridgeUrl);
    parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
    const basePath = parsed.pathname.replace(/\/+$/, "");
    parsed.pathname = `${basePath}/ws/extension`;
    parsed.search = "";
    parsed.searchParams.set("token", token);
    return parsed.toString();
  }
  function extractSlugFromLeetCodeUrl(rawUrl) {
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
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  async function bridgeFetch(path, config, init = {}) {
    const headers = new Headers(init.headers);
    if (config.bridgeToken) {
      headers.set("X-Speedrun-Token", config.bridgeToken);
    }
    return fetch(`${config.bridgeUrl}${path}`, {
      ...init,
      headers
    });
  }
  function ensureKeepaliveAlarm() {
    chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
  }
  function clearReconnectTimer() {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }
  function closeWebSocket() {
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
        socket.close(1e3, "reconnecting");
      } catch {
      }
    }
  }
  function scheduleWebSocketReconnect() {
    clearReconnectTimer();
    const delayMs = Math.min(2e3 * 2 ** reconnectAttempts, 3e4);
    reconnectAttempts = Math.min(reconnectAttempts + 1, 5);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void ensureWebSocket();
    }, delayMs);
    chrome.alarms.create(RECONNECT_ALARM, { delayInMinutes: 0.5 });
  }
  async function handleWebSocketMessage(rawData) {
    if (typeof rawData !== "string") {
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(rawData);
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
  async function ensureWebSocket(forceReconnect = false) {
    ensureKeepaliveAlarm();
    const config = await getBridgeConfig();
    if (!config.bridgeToken) {
      closeWebSocket();
      await setSessionValue(SESSION_KEYS.wsState, "disconnected");
      return;
    }
    const targetWsUrl = toWsUrl(config.bridgeUrl, config.bridgeToken);
    if (!forceReconnect && activeWs && activeWsUrl === targetWsUrl && (activeWs.readyState === WebSocket.OPEN || activeWs.readyState === WebSocket.CONNECTING)) {
      return;
    }
    closeWebSocket();
    await setSessionValue(SESSION_KEYS.wsState, "connecting");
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
        void setSessionValue(SESSION_KEYS.wsState, "connected");
      };
      socket.onmessage = (event) => {
        void handleWebSocketMessage(event.data);
      };
      socket.onerror = () => {
      };
      socket.onclose = (event) => {
        if (activeWs !== socket) {
          return;
        }
        activeWs = null;
        activeWsUrl = null;
        const isAuthFailure = event.code === 1008 || event.code === 4001 || event.code === 4003;
        const nextState = isAuthFailure ? "auth_error" : "disconnected";
        void setSessionValue(SESSION_KEYS.wsState, nextState);
        if (!isAuthFailure) {
          scheduleWebSocketReconnect();
        }
      };
    } catch {
      activeWs = null;
      activeWsUrl = null;
      await setSessionValue(SESSION_KEYS.wsState, "disconnected");
      scheduleWebSocketReconnect();
    }
  }
  async function checkHealth(override) {
    const baseConfig = await getBridgeConfig();
    const config = {
      bridgeUrl: normalizeBridgeUrl(override?.bridgeUrl ?? baseConfig.bridgeUrl),
      bridgeToken: override?.bridgeToken !== void 0 ? override.bridgeToken.trim() : baseConfig.bridgeToken
    };
    try {
      const response = await bridgeFetch("/health", config, {
        method: "GET",
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS)
      });
      if (response.status === 401 || response.status === 403) {
        return {
          status: "invalid_token",
          wsConnected: false,
          detail: `HTTP ${response.status}`
        };
      }
      if (!response.ok) {
        return {
          status: "disconnected",
          wsConnected: false,
          detail: `HTTP ${response.status}`
        };
      }
      const body = await response.json().catch(() => null);
      if (body && (body.authenticated === false || body.token_valid === false || body.valid_token === false)) {
        return {
          status: "invalid_token",
          wsConnected: false,
          detail: "Bridge token rejected"
        };
      }
      if (!config.bridgeToken) {
        return {
          status: "invalid_token",
          wsConnected: false,
          detail: "Bridge token not configured"
        };
      }
      void ensureWebSocket();
      return {
        status: "connected",
        wsConnected: activeWs?.readyState === WebSocket.OPEN
      };
    } catch (err) {
      return {
        status: "disconnected",
        wsConnected: false,
        detail: err instanceof Error ? err.message : "Bridge unreachable"
      };
    }
  }
  async function sendTabMessageWithRetry(tabId, message, maxAttempts = 6) {
    let lastError;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await chrome.tabs.sendMessage(tabId, message);
      } catch (err) {
        lastError = err;
        await sleep(400);
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Failed to reach LeetCode content script");
  }
  async function focusTabAndWindow(tab) {
    if (tab.id !== void 0) {
      await chrome.tabs.update(tab.id, { active: true });
    }
    if (tab.windowId !== void 0) {
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {
      });
    }
  }
  async function recordPendingOpen(tabId, slug) {
    const pending = await getSessionValue(
      SESSION_KEYS.pendingOpens,
      {}
    );
    pending[String(tabId)] = { slug, requestedAt: Date.now() };
    await setSessionValue(SESSION_KEYS.pendingOpens, pending);
  }
  async function clearPendingOpenByTab(tabId) {
    const pending = await getSessionValue(
      SESSION_KEYS.pendingOpens,
      {}
    );
    if (String(tabId) in pending) {
      delete pending[String(tabId)];
      await setSessionValue(SESSION_KEYS.pendingOpens, pending);
    }
  }
  async function markProblemDelivered(slug) {
    const deliveries = await getSessionValue(
      SESSION_KEYS.recentDeliveries,
      {}
    );
    deliveries[slug] = Date.now();
    await setSessionValue(SESSION_KEYS.recentDeliveries, deliveries);
    const pending = await getSessionValue(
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
  async function handleOpenProblem(slug) {
    const targetUrl = `https://leetcode.com/problems/${slug}/`;
    const problemTabs = await chrome.tabs.query({ url: "https://leetcode.com/problems/*" });
    const exactTab = problemTabs.find((tab) => extractSlugFromLeetCodeUrl(tab.url) === slug);
    if (exactTab && exactTab.id !== void 0) {
      const exactTabId = exactTab.id;
      await focusTabAndWindow(exactTab);
      if (exactTab.status === "complete") {
        try {
          await sendTabMessageWithRetry(exactTabId, { type: "FETCH_PROBLEM", slug }, 2);
        } catch {
          await recordPendingOpen(exactTabId, slug);
          await chrome.tabs.reload(exactTabId);
        }
      } else {
        await recordPendingOpen(exactTabId, slug);
      }
      return { ok: true, tabId: exactTabId };
    }
    const reusableTab = problemTabs.find((tab) => tab.id !== void 0) ?? (await chrome.tabs.query({ url: "https://leetcode.com/*" })).find(
      (tab) => tab.id !== void 0
    );
    if (reusableTab && reusableTab.id !== void 0) {
      await recordPendingOpen(reusableTab.id, slug);
      const updated = await chrome.tabs.update(reusableTab.id, {
        url: targetUrl,
        active: true
      });
      if (updated?.windowId !== void 0) {
        await chrome.windows.update(updated.windowId, { focused: true }).catch(() => {
        });
      }
      return { ok: true, tabId: reusableTab.id };
    }
    const created = await chrome.tabs.create({ url: targetUrl, active: true });
    if (created.id !== void 0) {
      await recordPendingOpen(created.id, slug);
    }
    if (created.windowId !== void 0) {
      await chrome.windows.update(created.windowId, { focused: true }).catch(() => {
      });
    }
    return { ok: true, tabId: created.id };
  }
  async function handleFocusTab(slug) {
    const candidates = await chrome.tabs.query({ url: `https://leetcode.com/problems/${slug}*` });
    const exactTab = candidates.find((tab) => extractSlugFromLeetCodeUrl(tab.url) === slug);
    if (exactTab && exactTab.id !== void 0) {
      await focusTabAndWindow(exactTab);
      return { ok: true, tabId: exactTab.id };
    }
    return handleOpenProblem(slug);
  }
  async function postJsonToBridge(path, payload) {
    const config = await getBridgeConfig();
    if (!config.bridgeToken) {
      return { ok: false, error: "Bridge token not configured" };
    }
    try {
      const response = await bridgeFetch(path, config, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        return {
          ok: false,
          status: response.status,
          error: detail || `HTTP ${response.status}`
        };
      }
      return { ok: true, status: response.status };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }
  async function publishSyncState(state) {
    await chrome.storage.local.set({ [STORAGE_KEYS.syncState]: state });
    void chrome.runtime.sendMessage({
      type: "SYNC_PROGRESS",
      ...state
    }).catch(() => {
    });
  }
  async function waitForTabComplete(tabId, timeoutMs = TAB_LOAD_TIMEOUT_MS) {
    const initialTab = await chrome.tabs.get(tabId);
    if (initialTab.status === "complete") {
      return;
    }
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("Timed out waiting for LeetCode tab to load"));
      }, timeoutMs);
      const onUpdated = (updatedTabId, changeInfo) => {
        if (updatedTabId === tabId && changeInfo.status === "complete") {
          cleanup();
          resolve();
        }
      };
      const onRemoved = (removedTabId) => {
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
  async function handleSyncCatalog() {
    const existingLock = await getSessionValue(SESSION_KEYS.syncLock, null);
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
        updatedAt: Date.now()
      });
      return { ok: false, error: errorMsg };
    }
    await setSessionValue(SESSION_KEYS.syncLock, Date.now());
    let tempTabId = null;
    try {
      await publishSyncState({
        status: "syncing",
        synced: 0,
        total: 0,
        message: "Preparing LeetCode session...",
        updatedAt: Date.now()
      });
      const openLeetCodeTabs = await chrome.tabs.query({ url: "https://leetcode.com/*" });
      const readyTab = openLeetCodeTabs.find((tab) => tab.id !== void 0 && tab.status === "complete") ?? openLeetCodeTabs.find((tab) => tab.id !== void 0);
      let targetTabId;
      let usingExistingTab = false;
      if (readyTab && readyTab.id !== void 0) {
        targetTabId = readyTab.id;
        usingExistingTab = true;
        if (readyTab.status !== "complete") {
          await waitForTabComplete(targetTabId);
        }
      } else {
        const created = await chrome.tabs.create({
          url: "https://leetcode.com/problemset/",
          active: false
        });
        if (created.id === void 0) {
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
        let pageResponse;
        try {
          pageResponse = await sendTabMessageWithRetry(
            targetTabId,
            {
              type: "SYNC_CATALOG_PAGE",
              skip,
              limit: CATALOG_BATCH_SIZE
            },
            usingExistingTab ? 2 : 6
          );
        } catch (err) {
          if (!usingExistingTab) {
            throw err;
          }
          usingExistingTab = false;
          const created = await chrome.tabs.create({
            url: "https://leetcode.com/problemset/",
            active: false
          });
          if (created.id === void 0) {
            throw err;
          }
          tempTabId = created.id;
          targetTabId = created.id;
          await waitForTabComplete(targetTabId);
          pageResponse = await sendTabMessageWithRetry(
            targetTabId,
            {
              type: "SYNC_CATALOG_PAGE",
              skip,
              limit: CATALOG_BATCH_SIZE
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
          questions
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
          updatedAt: Date.now()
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
        updatedAt: Date.now()
      });
      return { ok: true, synced, total: finalTotal };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      await publishSyncState({
        status: "error",
        synced: 0,
        total: 0,
        message: `Sync failed: ${errorMsg}`,
        updatedAt: Date.now()
      });
      return { ok: false, error: errorMsg };
    } finally {
      if (tempTabId !== null) {
        await chrome.tabs.remove(tempTabId).catch(() => {
        });
      }
      await setSessionValue(SESSION_KEYS.syncLock, null);
    }
  }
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
      const pending = await getSessionValue(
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
      await sleep(AUTO_FETCH_GRACE_MS);
      const deliveries = await getSessionValue(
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
        slug: entry.slug
      }).catch((err) => {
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
          const payload = message.payload;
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
            bridgeUrl: typeof message.bridgeUrl === "string" ? message.bridgeUrl : void 0,
            bridgeToken: typeof message.bridgeToken === "string" ? message.bridgeToken : void 0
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
  void ensureWebSocket();
})();
