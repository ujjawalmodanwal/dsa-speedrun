# DSA Speedrun

> **Live:** **[https://ujjawalmodanwal.github.io/dsa-speedrun/](https://ujjawalmodanwal.github.io/dsa-speedrun/)**

A calm practice app for coding interviews. It trains what an interview
tests: spotting which idea fits a problem you have not seen, coding it in
about 30 minutes, and still knowing it weeks later.

## A day of practice

Open the app and press **Start**. Each day it builds one plan from your
own results, so you never pick topics, counts or difficulty:

1. **Warm-up**: read a short problem (what you get, what to find, an
   example and the limits) and pick the pattern. Ten questions.
2. **Approach drill**: three or four unseen problems. Read each one, pick
   the idea you would try within about three minutes, then see what it
   was.
3. **Unseen problems**: rated contest problems you have not seen, topic
   hidden, timed. Their difficulty follows your unseen level, which moves
   after every one; stretch and speed rounds mix in.
4. **Re-solves**: problems come back after 1, 3, 7, 21, 60 and 120 days.
   You solve them from a blank editor with the pattern hidden. Needing a
   hint sends a problem back to the start.
5. **New**: the next problems on the core path, shown with the pattern's
   "when" and "idea" while you learn it.
6. **Mock interview**: two unseen problems in 45 minutes, no hints, about
   once a week and more often as an interview date gets close.

**Path first** (on by default): until you have tried every core problem,
the day is the warm-up, the drill, re-solves that are due, and new core
problems in path order. Re-solves take at most a third of the day; the
rest wait in Problems under Due. A day with three or more new problems
always starts at least one new pattern. Unseen problems and mocks wait
until the path is done. Turn it off in Settings to get the mixed plan
below.

In the mixed plan, topics you spot or solve least often come up more.
When more than five re-solves are waiting, re-solves get half the day
and new problems drop to one a day. Once half
the path is done, the plan leans further toward unseen problems.
Settings has the daily time (3 hours by default), an optional interview
date and the Path first switch.

The practice window has a timer, a row to pick your first idea, and
hints. After each problem you log how it went: alone in time, alone but
slow, with a hint, or after reading the solution. You can also note a
clue and a mistake. That log sets the next re-solve date and your unseen
level. Then the app shows a follow-up question an interviewer might ask
next.

## What's inside

- **Core path** (`docs/core.js`): 18 topics, 79 patterns, 341 problems
  (194 core, 147 extra). Each pattern has a "when to think of it" line
  and the key idea. Each problem has a one-line summary, and many have
  an interviewer follow-up.
- **Quiz questions** (`docs/questions.js`): each core-path problem in
  our own words: what you get, what to find, an example and the limits.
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
- [docs/questions.js](docs/questions.js): quiz questions
- [docs/data.js](docs/data.js): rated list
- [docs/store.js](docs/store.js): save format, re-solve schedule, old-save
  conversion
- [docs/plan.js](docs/plan.js): the daily plan, unseen level and problem
  picks
- [docs/app.js](docs/app.js): practice window, mock interview, settings
- [docs/today.js](docs/today.js): Today's plan and the approach drill
- [docs/views.js](docs/views.js): Patterns, Quiz, Problems, Progress
- [tests/store.test.js](tests/store.test.js): tests for the save logic
- [tests/plan.test.js](tests/plan.test.js): tests for the daily plan
- [tests/questions.test.js](tests/questions.test.js): checks for the quiz
  questions
