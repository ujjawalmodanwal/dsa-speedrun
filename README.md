# DSA Speedrun CLI + Chrome Extension Bridge

> **Live 8-Bit DSA Quest Tracker:** **[https://ujjawalmodanwal.github.io/dsa-speedrun/](https://ujjawalmodanwal.github.io/dsa-speedrun/)** *(1,195 Elo-graded LeetCode problems across 12 topics — open to track your own progress in-browser)*

A local-first, terminal-based **DSA Speedrun CLI** for timed technical interview preparation. Select a topic (e.g. `sliding-window`, `dynamic-programming`, `trees`), launch a multi-split run (`Warmup -> Core -> Stretch`), test solutions locally in an isolated Python sandbox, and capture official LeetCode verdicts passively through a Manifest V3 Chrome extension bridge.

## Architecture

- **Terminal UI (`cli/speedrun/tui/`)**: Textual-based split view with a 100ms live timer bar (`TimerBar`), Markdown problem statement & sample console (`ProblemPane`), embedded Python editor (`EditorPane` via `textual-textarea`) with `$EDITOR` escape hatch (`Ctrl+E`), `TopicPickerScreen`, and `RunSummaryScreen`.
- **State Machine & Core Interfaces (`cli/speedrun/core/`)**: Run & split lifecycle (`IDLE -> SELECTING -> FETCHING -> CODING -> LOCAL_TESTING -> AWAITING_VERDICT -> VERDICT_RECEIVED -> COMPLETED`) decoupled behind `ChallengeProvider`, `SplitEvaluator`, and `ProgressionPolicy` ABCs so future LLD and System Design tracks can plug in without modifying the TUI or core engine.
- **SQLite Telemetry & Curation (`cli/speedrun/storage/`, `cli/speedrun/curation/`)**: WAL-mode SQLite database (`~/.dsa-speedrun/speedrun.db`), Zerotrac contest Elo ratings merged with deterministic fallback Elo heuristics, adaptive target Elo windows, `K=32` topic skill updates, and Retrieve-then-Rank LLM routing (OpenAI / Gemini / Anthropic via `httpx`) with automatic validation and `RuleBasedEloPolicy` fallback.
- **Local Sample Runner (`cli/speedrun/runner/`)**: Parses LeetCode GraphQL `metaData`, `exampleTestcaseList`, and HTML examples; executes solutions in an isolated Python (`python -I`) subprocess with `ListNode`/`TreeNode` converters, multi-method design class support (e.g. `MinStack`), 3.0s timeout enforcement, and 64 KB output capping.
- **Localhost Bridge & MV3 Extension (`cli/speedrun/bridge/`, `extension/`)**: FastAPI + WebSocket bridge bound strictly to `127.0.0.1:8765` authenticated with `X-Speedrun-Token`. The Chrome extension fetches problem payloads via same-origin GraphQL and passively captures submission verdicts (`window.fetch` hook + `MutationObserver` fallback) without automating clicks or submissions.

## Quick Start

### 1. Python CLI Setup (`uv` + Python 3.12+)

```bash
cd /Users/ujjawalm/dsa-speedrun
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -e ".[dev]"
source .venv/bin/activate
```

Initialize the local database and bridge token, then sync Zerotrac ratings:

```bash
speedrun init
speedrun sync-ratings
```

Optional: copy `.env.example` to `.env` or export environment variables to enable LLM routing (`SPEEDRUN_LLM_PROVIDER`, `SPEEDRUN_LLM_MODEL`, `SPEEDRUN_LLM_API_KEY`). Without an API key, `RuleBasedEloPolicy` is used automatically.

### 2. Chrome Extension Setup (`extension/`)

Build the Manifest V3 TypeScript bundle:

```bash
cd /Users/ujjawalm/dsa-speedrun/extension
npm install
npm run build
```

Load in Chrome:
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `/Users/ujjawalm/dsa-speedrun/extension`.
3. Copy the bridge token printed by `speedrun init` (or `speedrun config --show-token`).
4. Click the **DSA Speedrun Bridge** extension icon, paste the token, click **Save & Reconnect**, and click **Sync Solved History** while logged into `https://leetcode.com`.

### 3. Running a Speedrun

```bash
speedrun start sliding-window --splits 3
```

Or launch the interactive topic picker:

```bash
speedrun start
```

Other CLI commands:
- `speedrun sync` — Sync Zerotrac ratings (with offline cache fallback) and check catalog readiness.
- `speedrun stats` — Display per-topic Elo ratings and recent run history.
- `speedrun config` — View or update bridge and LLM settings (`--show-token`, `--llm-provider`, `--llm-model`, `--pause-on-submit`, `--default-elo`).

## TUI Keybindings

| Key | Action |
|---|---|
| `Ctrl+R` | Save buffer to workspace file and run local sample tests asynchronously |
| `Ctrl+J` | Save & copy Python solution to clipboard and focus active Chrome tab |
| `Ctrl+E` | Suspend TUI, edit workspace `.py` file in `$EDITOR`, and reload on return |
| `Ctrl+N` | Confirm and skip the current split |
| `Ctrl+Q` | Save state, abandon active run if incomplete, stop bridge server, and quit |
| `F5` | Retry challenge fetch if the Chrome extension connection/fetch timed out |

## 8-Bit Web Quest Tracker (GitHub Pages)

- **Live Tracker:** **[https://ujjawalmodanwal.github.io/dsa-speedrun/](https://ujjawalmodanwal.github.io/dsa-speedrun/)**
- **Source & Sheet:** [docs/index.html](docs/index.html) and [dp_elo_ladder.csv](dp_elo_ladder.csv) (**1,195 problems across 12 interview topics**)

- **Local preview:** open [docs/index.html](docs/index.html) directly in a browser or serve `docs/` (`python3 -m http.server -d docs 8080`).
- **Enable GitHub Pages:** push `main` to `ujjawalmodanwal/dsa-speedrun`, open **Settings → Pages → Build and deployment**, set **Source = Deploy from a branch**, select **`main` / `/docs`**, and save. Anyone visiting your GitHub Pages URL gets their own interactive tracker saved in their browser's `localStorage` with JSON/CSV export & import.

## Verification

Run the Python test suite and Chrome extension typecheck/build:

```bash
.venv/bin/pytest -v
cd extension && npm run typecheck && npm run build
```
