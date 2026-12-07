# Shadow & Web: 8-Bit DSA Quest Tracker

> **Live Tracker:** **[https://ujjawalmodanwal.github.io/dsa-speedrun/](https://ujjawalmodanwal.github.io/dsa-speedrun/)** *(1,195 Elo-graded LeetCode problems across 12 interview topics)*

A standalone, zero-build frontend web tracker for structured LeetCode interview preparation, saved locally in your browser's `localStorage`.

## Features

- **12 Topic Districts (`docs/data.js`)**: 1,195 problems organized into Tier 0 Classics and Zerotrac Elo-graded Tiers 1–5 (`1100` to `2250+`).
- **Multiple Views**: Browse by **Districts (12)**, search/filter **All Missions (by Elo)**, or work through your **Re-solve Queue**.
- **Progress & Notes**: Track per-problem status (`Todo`, `Solved`, `Needed Hint`, `Re-solve`), save short takeaways, track streaks/ranks, and toggle Night/Day mode.
- **Portable Saves**: Progress persists in `localStorage` with one-click **Export Save (JSON)**, **Import Save (JSON)**, and **Export CSV**.

## Local Preview

Open [docs/index.html](docs/index.html) directly in a browser or serve `docs/` locally:

```bash
python3 -m http.server -d docs 8080
```

## GitHub Pages Deployment

1. Push `main` to GitHub.
2. Open **Settings → Pages → Build and deployment**.
3. Set **Source** to **Deploy from a branch** and select **`main` / `/docs`**.

## Repository Structure

- [docs/index.html](docs/index.html) — Main application markup and modals
- [docs/styles.css](docs/styles.css) — 8-bit dark/light theme styling
- [docs/data.js](docs/data.js) — Embedded 1,195-problem dataset
- [docs/app.js](docs/app.js) — Client-side state, filters, story progression, and JSON/CSV export
