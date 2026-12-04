/**
 * Popup controller for DSA Speedrun Bridge.
 * Manages bridge URL/token configuration, live /health status polling,
 * and LeetCode solved-history catalog synchronization progress.
 */

type HealthStatus = "connected" | "disconnected" | "invalid_token";

interface HealthResponse {
  status: HealthStatus;
  wsConnected?: boolean;
  detail?: string;
}

interface SyncState {
  status: "idle" | "syncing" | "done" | "error";
  synced: number;
  total: number;
  message: string;
  updatedAt: number;
}

const DEFAULT_BRIDGE_URL = "http://127.0.0.1:8765";

function getElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing expected popup element: #${id}`);
  }
  return el as T;
}

const STATUS_LABELS: Record<HealthStatus, string> = {
  connected: "Connected",
  disconnected: "Disconnected",
  invalid_token: "Invalid Token",
};

function renderHealthPill(pill: HTMLElement, health: HealthResponse | null): void {
  pill.classList.remove("connected", "disconnected", "invalid_token");
  if (!health) {
    pill.textContent = "Disconnected";
    pill.classList.add("disconnected");
    return;
  }
  pill.textContent = STATUS_LABELS[health.status];
  pill.classList.add(health.status);
  pill.title = health.detail ?? "";
}

function renderSyncState(
  syncBtn: HTMLButtonElement,
  progressFill: HTMLElement,
  statusEl: HTMLElement,
  state?: SyncState | null
): void {
  if (!state) {
    syncBtn.disabled = false;
    progressFill.style.width = "0%";
    statusEl.textContent = "Ready to sync LeetCode catalog";
    return;
  }

  const isSyncing = state.status === "syncing";
  syncBtn.disabled = isSyncing;
  syncBtn.textContent = isSyncing ? "Syncing..." : "Sync Solved History";

  if (state.total > 0) {
    const pct = Math.max(0, Math.min(100, Math.round((state.synced / state.total) * 100)));
    progressFill.style.width = `${pct}%`;
  } else if (state.status === "done") {
    progressFill.style.width = "100%";
  } else {
    progressFill.style.width = "0%";
  }

  statusEl.textContent = state.message || "Ready";
}

function setFeedback(el: HTMLElement, text: string, kind: "neutral" | "ok" | "error"): void {
  el.textContent = text;
  el.classList.remove("ok", "error");
  if (kind !== "neutral") {
    el.classList.add(kind);
  }
}

async function refreshHealth(pill: HTMLElement): Promise<void> {
  pill.classList.remove("connected", "disconnected", "invalid_token");
  pill.textContent = "Checking...";
  try {
    const health = (await chrome.runtime.sendMessage({
      type: "CHECK_HEALTH",
    })) as HealthResponse | undefined;
    renderHealthPill(pill, health ?? null);
  } catch {
    renderHealthPill(pill, { status: "disconnected" });
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const statusPill = getElement<HTMLSpanElement>("status-pill");
  const configForm = getElement<HTMLFormElement>("config-form");
  const bridgeUrlInput = getElement<HTMLInputElement>("bridge-url");
  const bridgeTokenInput = getElement<HTMLInputElement>("bridge-token");
  const toggleTokenBtn = getElement<HTMLButtonElement>("toggle-token-btn");
  const saveBtn = getElement<HTMLButtonElement>("save-btn");
  const configFeedback = getElement<HTMLDivElement>("config-feedback");
  const syncBtn = getElement<HTMLButtonElement>("sync-btn");
  const syncProgressFill = getElement<HTMLDivElement>("sync-progress-fill");
  const syncStatus = getElement<HTMLParagraphElement>("sync-status");

  toggleTokenBtn.addEventListener("click", () => {
    const hidden = bridgeTokenInput.type === "password";
    bridgeTokenInput.type = hidden ? "text" : "password";
    toggleTokenBtn.textContent = hidden ? "Hide" : "Show";
  });

  configForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void (async () => {
      const rawUrl = bridgeUrlInput.value.trim() || DEFAULT_BRIDGE_URL;
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          setFeedback(configFeedback, "URL must start with http:// or https://", "error");
          return;
        }
      } catch {
        setFeedback(configFeedback, "Please enter a valid Bridge URL", "error");
        return;
      }

      saveBtn.disabled = true;
      setFeedback(configFeedback, "Saving & reconnecting...", "neutral");

      try {
        const response = (await chrome.runtime.sendMessage({
          type: "SAVE_CONFIG",
          bridgeUrl: rawUrl,
          bridgeToken: bridgeTokenInput.value.trim(),
        })) as
          | {
              ok: boolean;
              config?: { bridgeUrl: string; bridgeToken: string };
              health?: HealthResponse;
            }
          | undefined;

        if (response?.config) {
          bridgeUrlInput.value = response.config.bridgeUrl;
          bridgeTokenInput.value = response.config.bridgeToken;
        }
        renderHealthPill(statusPill, response?.health ?? null);

        if (response?.health?.status === "connected") {
          setFeedback(configFeedback, "Connected to local speedrun bridge.", "ok");
        } else if (response?.health?.status === "invalid_token") {
          setFeedback(configFeedback, "Saved, but token was rejected by bridge.", "error");
        } else {
          setFeedback(configFeedback, "Saved. Bridge server appears offline.", "error");
        }
      } catch (err) {
        setFeedback(
          configFeedback,
          err instanceof Error ? err.message : "Failed to save configuration",
          "error"
        );
      } finally {
        saveBtn.disabled = false;
      }
    })();
  });

  syncBtn.addEventListener("click", () => {
    void (async () => {
      renderSyncState(syncBtn, syncProgressFill, syncStatus, {
        status: "syncing",
        synced: 0,
        total: 0,
        message: "Starting catalog sync...",
        updatedAt: Date.now(),
      });

      try {
        const result = (await chrome.runtime.sendMessage({
          type: "SYNC_CATALOG",
        })) as { ok: boolean; synced?: number; total?: number; error?: string } | undefined;

        if (!result?.ok) {
          renderSyncState(syncBtn, syncProgressFill, syncStatus, {
            status: "error",
            synced: 0,
            total: 0,
            message: `Sync failed: ${result?.error ?? "Unknown error"}`,
            updatedAt: Date.now(),
          });
        } else {
          const synced = result.synced ?? 0;
          const total = result.total ?? synced;
          renderSyncState(syncBtn, syncProgressFill, syncStatus, {
            status: "done",
            synced,
            total,
            message: `Synced ${synced} / ${total} problems`,
            updatedAt: Date.now(),
          });
        }
      } catch (err) {
        renderSyncState(syncBtn, syncProgressFill, syncStatus, {
          status: "error",
          synced: 0,
          total: 0,
          message: `Sync failed: ${err instanceof Error ? err.message : String(err)}`,
          updatedAt: Date.now(),
        });
      }
    })();
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "SYNC_PROGRESS") {
      renderSyncState(syncBtn, syncProgressFill, syncStatus, message as SyncState);
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes.syncState) {
      renderSyncState(
        syncBtn,
        syncProgressFill,
        syncStatus,
        changes.syncState.newValue as SyncState | undefined
      );
    }
  });

  void (async () => {
    const stored = await chrome.storage.local.get([
      "bridgeUrl",
      "bridgeToken",
      "syncState",
    ]);
    bridgeUrlInput.value =
      typeof stored.bridgeUrl === "string" && stored.bridgeUrl.trim()
        ? stored.bridgeUrl
        : DEFAULT_BRIDGE_URL;
    bridgeTokenInput.value =
      typeof stored.bridgeToken === "string" ? stored.bridgeToken : "";
    renderSyncState(
      syncBtn,
      syncProgressFill,
      syncStatus,
      stored.syncState as SyncState | undefined
    );

    await refreshHealth(statusPill);
  })();
});

export {};
