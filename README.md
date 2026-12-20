# DSA Speedrun

> **Live:** **[https://ujjawalmodanwal.github.io/dsa-speedrun/](https://ujjawalmodanwal.github.io/dsa-speedrun/)**

A calm practice app for coding interviews. It trains what an interview
tests: spotting which idea fits a problem you have not seen, coding it in
about 30 minutes, and still knowing it weeks later.

## A day of practice

- **Re-solve**: problems come back after 1, 3, 7, 21, 60 and 120 days.
  You solve them from a blank editor with the pattern hidden. Needing a
  hint sends a problem back to the start.
- **New**: the next problems on the core path, shown with the pattern's
  "when" and "idea" while you learn it.
- **Unseen problem**: one rated contest problem you have not seen, with
  the topic hidden.
- **Pattern quiz**: read a one-line summary, pick the pattern. Ten
  questions in about three minutes.
- **Mock interview**: two problems, 45 minutes, no hints.

The practice window has a timer and two hints (the pattern, then the
idea). After each problem you log how it went: alone in time, alone but
slow, with a hint, or after reading the solution. You can also note a
clue and a mistake. That log sets the next re-solve date. Then the app
shows a follow-up question an interviewer might ask next.

## What's inside

- **Core path** (`docs/core.js`): 17 topics, 71 patterns, 312 problems
  (179 core, 133 extra). Each pattern has a "when to think of it" line
  and the key idea. Each problem has a one-line summary for the quiz,
  and many have an interviewer follow-up.
- **Rated list** (`docs/data.js`): 1,006 contest problems with ratings,
  for unseen problems and extra practice.

## Your data

Progress is saved in this browser (`localStorage`). Settings has Export
save, Import save and Export CSV, so you can move it to another device.
A save from the old tracker converts by itself the first time the new
version opens, and the old save stays in the browser untouched.

## Run locally

```bash
python3 -m http.server -d docs 8080
```

## Tests

```bash
node --test tests/
```

## GitHub Pages

1. Push `main` to GitHub.
2. Open **Settings → Pages → Build and deployment**.
3. Set **Source** to **Deploy from a branch** and select **`main` /
   `/docs`**.

## Files

- [docs/index.html](docs/index.html): the page
- [docs/styles.css](docs/styles.css): light and dark theme
- [docs/core.js](docs/core.js): core path
- [docs/data.js](docs/data.js): rated list
- [docs/store.js](docs/store.js): save format, re-solve schedule, old-save
  conversion
- [docs/app.js](docs/app.js): Today, practice window, mock interview,
  settings
- [docs/views.js](docs/views.js): Patterns, Quiz, Problems, Progress
- [tests/store.test.js](tests/store.test.js): tests for the save logic
