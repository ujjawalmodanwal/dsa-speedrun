(() => {
  'use strict';

  const store = window.DSA && window.DSA.store;

  const BASE_EST = {
    resolve: 15,
    new: 35,
    unseen: 40,
    quiz: 4,
    drill: 3,
    mock: 60,
  };
  const SLOT_OFFSETS = { level: -50, stretch: 150, speed: -200, drill: 100 };
  const SLOTS = ['level', 'stretch', 'speed'];
  const PHASE_MULT = { learn: 2, sharpen: 1, final: 0, rest: 0 };
  const PHASE_SHARE = { learn: 0.6, sharpen: 0.75, final: 1, rest: 1 };

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function normLc(lc) {
    if (typeof lc === 'number') return lc;
    if (typeof lc === 'string' && lc !== '' && Number.isFinite(Number(lc))) {
      return Number(lc);
    }
    return lc;
  }

  function getEntry(catalog, lc) {
    if (!catalog || lc == null) return null;
    if (catalog.has(lc)) return catalog.get(lc);
    const n = normLc(lc);
    return catalog.has(n) ? catalog.get(n) : null;
  }

  function getAttempts(save, lc) {
    const p = save && save.problems && save.problems[lc];
    return p && Array.isArray(p.attempts) ? p.attempts : [];
  }

  function hasAttempt(save, lc) {
    return getAttempts(save, lc).length > 0;
  }

  function hashSeed(str) {
    let h = 2166136261;
    const s = String(str == null ? '' : str);
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function median(nums) {
    const sorted = nums.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function computeCoverage(save, catalog) {
    let total = 0;
    let attempted = 0;
    for (const entry of catalog.values()) {
      if (entry.core && !entry.core.extra) {
        total += 1;
        if (hasAttempt(save, entry.lc)) attempted += 1;
      }
    }
    return {
      coverage: total > 0 ? attempted / total : 0,
      coreLeft: total - attempted,
    };
  }

  function computeUnlocked(save, catalog, topics) {
    const counts = new Map();
    for (const entry of catalog.values()) {
      if (!hasAttempt(save, entry.lc)) continue;
      for (const t of entry.topics || []) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    const unlocked = new Set();
    if (topics && topics.length > 0) unlocked.add(topics[0].name);
    for (const t of topics || []) {
      if ((counts.get(t.name) || 0) >= 3) unlocked.add(t.name);
    }
    for (const [name, n] of counts.entries()) {
      if (n >= 3) unlocked.add(name);
    }
    return unlocked;
  }

  function initTopicAcc(unlocked) {
    const acc = new Map();
    for (const name of unlocked) {
      acc.set(name, {
        solveSum: 0,
        solveN: 0,
        spotRight: 0,
        spotN: 0,
        lastDay: null,
      });
    }
    return acc;
  }

  function bumpAttemptTopics(entry, attempts, acc) {
    const first = attempts[0];
    const isUnseen = !entry.core &&
      (first.mode === 'cold' || first.mode === 'mock');
    for (const t of entry.topics || []) {
      const s = acc.get(t);
      if (!s) continue;
      if (isUnseen) {
        s.solveN += 1;
        s.solveSum += store.SCORES[first.r] || 0;
      }
      for (const a of attempts) {
        if (typeof a.gok === 'boolean') {
          s.spotN += 1;
          if (a.gok) s.spotRight += 1;
        }
        if (a.d && (!s.lastDay || a.d > s.lastDay)) s.lastDay = a.d;
      }
    }
  }

  function computeTopicStats(save, catalog, unlocked, today) {
    const acc = initTopicAcc(unlocked);
    for (const entry of catalog.values()) {
      const attempts = getAttempts(save, entry.lc);
      if (attempts.length > 0) bumpAttemptTopics(entry, attempts, acc);
    }
    for (const dr of save.drills || []) {
      const entry = getEntry(catalog, dr.lc);
      if (!entry) continue;
      for (const t of entry.topics || []) {
        const s = acc.get(t);
        if (!s) continue;
        s.spotN += 1;
        if (dr.ok) s.spotRight += 1;
        if (dr.d && (!s.lastDay || dr.d > s.lastDay)) s.lastDay = dr.d;
      }
    }
    return finalizeTopicStats(acc, today);
  }

  function finalizeTopicStats(acc, today) {
    const out = new Map();
    for (const [name, s] of acc.entries()) {
      const days = s.lastDay
        ? Math.max(0, store.daysBetween(s.lastDay, today))
        : null;
      const staleness = days === null ? 1 : Math.min(1, days / 14);
      const solve = (s.solveSum + 1) / (s.solveN + 2);
      const spot = (s.spotRight + 1) / (s.spotN + 2);
      const need = 1 + 1.5 * (1 - solve) + 1.5 * (1 - spot) + 0.5 * staleness;
      out.set(name, {
        solve,
        solveSum: s.solveSum,
        solveN: s.solveN,
        spot,
        spotRight: s.spotRight,
        spotN: s.spotN,
        lastDay: s.lastDay,
        need,
      });
    }
    return out;
  }

  function computeRetention(save, today) {
    let ok = 0;
    let total = 0;
    for (const entry of Object.values((save && save.problems) || {})) {
      for (const a of (entry && entry.attempts) || []) {
        if (a.mode !== 'review' || !a.d) continue;
        const age = store.daysBetween(a.d, today);
        if (age >= 0 && age <= 14) {
          total += 1;
          if (a.r === 'alone' || a.r === 'slow') ok += 1;
        }
      }
    }
    return (ok + 2.1) / (total + 3);
  }

  function computeLastMock(save) {
    let latest = null;
    for (const entry of Object.values((save && save.problems) || {})) {
      for (const a of (entry && entry.attempts) || []) {
        if (a.mode === 'mock' && a.d && (!latest || a.d > latest)) latest = a.d;
      }
    }
    return latest;
  }

  function modeEstimate(save, mode, base) {
    const list = [];
    for (const entry of Object.values((save && save.problems) || {})) {
      for (const a of (entry && entry.attempts) || []) {
        if (a.mode === mode) list.push({ d: a.d || '', m: a.m });
      }
    }
    list.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
    const ms = list
      .slice(-10)
      .filter((a) => typeof a.m === 'number' && Number.isFinite(a.m))
      .map((a) => a.m);
    if (ms.length < 5) return base;
    return Math.round(clamp(median(ms) + 5, 0.6 * base, 1.5 * base));
  }

  function computeEst(save) {
    const resolve = modeEstimate(save, 'review', BASE_EST.resolve);
    const newEst = modeEstimate(save, 'new', BASE_EST.new);
    const unseen = modeEstimate(save, 'cold', BASE_EST.unseen);
    return {
      resolve,
      quick: Math.round(resolve * 0.55),
      new: newEst,
      unseen,
      quiz: BASE_EST.quiz,
      drill: BASE_EST.drill,
      mock: BASE_EST.mock,
    };
  }

  function stats(ctx) {
    const save = (ctx && ctx.save) || {};
    const catalog = (ctx && ctx.catalog) || new Map();
    const topics = (ctx && ctx.topics) || [];
    const today = (ctx && ctx.today) || store.todayIso();
    const { coverage, coreLeft } = computeCoverage(save, catalog);
    const unlocked = computeUnlocked(save, catalog, topics);
    const topicMap = computeTopicStats(save, catalog, unlocked, today);
    const rating = save.rating && typeof save.rating.r === 'number'
      ? save.rating.r
      : 1500;

    return {
      coverage,
      coreLeft,
      unlocked,
      topics: topicMap,
      retention: computeRetention(save, today),
      lastMock: computeLastMock(save),
      est: computeEst(save),
      rating,
    };
  }

  function target(rating, slot) {
    const r = Number.isFinite(rating) ? rating : 1500;
    return clamp(r + (SLOT_OFFSETS[slot] || 0), 1100, 3000);
  }

  function addPlanExcludes(plan, set) {
    if (!plan) return;
    const all = (plan.items || []).concat(plan.extra || []);
    for (const item of all) {
      if (item.lc != null) set.add(normLc(item.lc));
      for (const lc of item.lcs || []) set.add(normLc(lc));
      for (const lc of item.skipped || []) set.add(normLc(lc));
    }
  }

  function buildExcludeSet(save, today, extra) {
    const set = new Set();
    if (save && save.plan && save.plan.date === today) {
      addPlanExcludes(save.plan, set);
    }
    if (extra) {
      for (const lc of extra) set.add(normLc(lc));
    }
    return set;
  }

  function candidateWeight(entry, topicStats, tgt, lastTopic) {
    let maxNeed = 0;
    for (const t of entry.topics || []) {
      const info = topicStats.get(t);
      maxNeed = Math.max(maxNeed, info ? info.need : 1);
    }
    if (maxNeed === 0) maxNeed = 1;
    const z = (entry.elo - tgt) / 100;
    const repeat = lastTopic && (entry.topics || []).includes(lastTopic)
      ? 0.3
      : 1;
    return maxNeed * Math.exp(-0.5 * z * z) * repeat;
  }

  function weightedPick(candidates, weights, rng) {
    const total = weights.reduce((a, b) => a + b, 0);
    if (total <= 0) return candidates[0].lc;
    let r = rng() * total;
    for (let i = 0; i < candidates.length; i += 1) {
      r -= weights[i];
      if (r <= 0) return candidates[i].lc;
    }
    return candidates[candidates.length - 1].lc;
  }

  function filterUnseenPool(save, catalog, exclude) {
    const seen = new Set(Array.isArray(save.seen) ? save.seen.map(normLc) : []);
    const drills = Array.isArray(save.drills) ? save.drills : [];
    const drilled = new Set(drills.map((d) => normLc(d.lc)));
    const pool = [];
    for (const e of catalog.values()) {
      const id = normLc(e.lc);
      if (e.elo == null || !Number.isFinite(e.elo) || e.core) continue;
      if (
        hasAttempt(save, e.lc) ||
        seen.has(id) ||
        drilled.has(id) ||
        exclude.has(id)
      ) {
        continue;
      }
      pool.push(e);
    }
    return pool;
  }

  function selectUnseenCandidates(basePool, unlocked, targetElo) {
    const unlockedPool = basePool.filter((e) =>
      (e.topics || []).every((t) => unlocked.has(t))
    );
    let candidates = [];
    for (let w = 100; w <= 400; w += 100) {
      candidates = unlockedPool.filter((e) => Math.abs(e.elo - targetElo) <= w);
      if (candidates.length >= 6) break;
    }
    if (candidates.length === 0) {
      candidates = basePool.filter((e) => Math.abs(e.elo - targetElo) <= 400);
    }
    return candidates;
  }

  function pickUnseen(ctx, opts) {
    const options = opts || {};
    const save = (ctx && ctx.save) || {};
    const today = (ctx && ctx.today) || store.todayIso();
    const st = stats(ctx);
    const exclude = buildExcludeSet(save, today, options.exclude);
    const basePool = filterUnseenPool(
      save,
      ctx.catalog || new Map(),
      exclude
    );
    const candidates = selectUnseenCandidates(
      basePool,
      st.unlocked,
      options.target
    );
    if (candidates.length === 0) return null;

    const rng = mulberry32(hashSeed(options.seed || ''));
    const weights = candidates.map((e) =>
      candidateWeight(e, st.topics, options.target, options.lastTopic)
    );
    return weightedPick(candidates, weights, rng);
  }

  function primaryTopic(catalog, lc) {
    const entry = getEntry(catalog, lc);
    if (!entry) return null;
    return entry.topic || (entry.topics && entry.topics[0]) || null;
  }

  function pickDrill(ctx, count, seed) {
    const r = ctx.save && ctx.save.rating ? ctx.save.rating.r : 1500;
    const tgt = target(r, 'drill');
    const exclude = new Set();
    const picked = [];
    let lastTopic = null;

    for (let i = 0; i < count; i += 1) {
      const lc = pickUnseen(ctx, {
        target: tgt,
        exclude,
        lastTopic,
        seed: `${seed || ''}:${i}`,
      });
      if (lc == null) break;
      picked.push(lc);
      exclude.add(lc);
      lastTopic = primaryTopic(ctx.catalog, lc);
    }
    return picked;
  }

  function pickMock(ctx, seed) {
    const r = ctx.save && ctx.save.rating ? ctx.save.rating.r : 1500;
    const first = pickUnseen(ctx, {
      target: target(r, 'level'),
      seed: `${seed || ''}:0`,
    });
    if (first == null) return [];
    const lastTopic = primaryTopic(ctx.catalog, first);
    const second = pickUnseen(ctx, {
      target: target(r, 'drill'),
      exclude: [first],
      lastTopic,
      seed: `${seed || ''}:1`,
    });
    return second == null ? [first] : [first, second];
  }

  function resolvePhase(daysLeft, coverage) {
    if (daysLeft !== null && daysLeft <= 1) return 'rest';
    if (daysLeft !== null && daysLeft <= 7) return 'final';
    if ((daysLeft !== null && daysLeft <= 28) || coverage >= 0.5) {
      return 'sharpen';
    }
    return 'learn';
  }

  function makeResolveItem(save, lc, est) {
    const p = save.problems && save.problems[lc];
    const quick = Boolean(p && typeof p.box === 'number' && p.box >= 1);
    return {
      key: `r-${lc}`,
      kind: 'resolve',
      lc,
      quick,
      est: quick ? est.quick : est.resolve,
      done: false,
    };
  }

  function buildResolves(save, due, est, budget, maxCount) {
    const items = [];
    let mins = 0;
    for (const lc of due) {
      if (items.length >= maxCount) break;
      const item = makeResolveItem(save, lc, est);
      if (items.length >= 2 && mins + item.est > budget) break;
      items.push(item);
      mins += item.est;
    }
    return { resolves: items, resolveMins: mins };
  }

  // New problems never stop while the path is unfinished: one a day, or
  // the pace that finishes it a week before the interview date.
  function pathPace(phase, daysLeft, coreLeft) {
    const building = phase === 'learn' || phase === 'sharpen';
    if (!building || coreLeft <= 0) return 0;
    if (daysLeft === null) return 1;
    return Math.min(4, Math.ceil(coreLeft / Math.max(1, daysLeft - 7)));
  }
  // Path first: until every core problem is tried, new path problems fill
  // the day, and unseen problems and mocks wait.
  function isPathFirst(settings, phase, coreLeft) {
    const building = phase === 'learn' || phase === 'sharpen';
    return settings.pathFirst !== false && building && coreLeft > 0;
  }

  function computeNewCap(phase, minutes, daysLeft, coreLeft, busy, retention) {
    const base = Math.round(PHASE_MULT[phase] * minutes / 120);
    const minNew = pathPace(phase, daysLeft, coreLeft);
    const paced = daysLeft !== null && minNew > base;
    let cap = Math.max(base, minNew);
    if (busy) cap = minNew;
    else if (retention < 0.6) cap = Math.max(minNew, cap - 1);
    return { cap, minNew, paced };
  }

  function extraPathIndex(topics) {
    const idx = new Map();
    let k = 0;
    for (const t of topics || []) {
      for (const pat of t.patterns || []) {
        for (const lc of pat.extra || []) {
          idx.set(lc, k);
          k += 1;
        }
      }
    }
    return idx;
  }

  function sortExtras(save, catalog, topics, topicStats) {
    const orderIdx = extraPathIndex(topics);
    const extras = [];
    for (const e of catalog.values()) {
      if (e.core && e.core.extra && !hasAttempt(save, e.lc)) {
        let need = 0;
        for (const t of e.topics || []) {
          const ts = topicStats.get(t);
          if (ts && ts.need > need) need = ts.need;
        }
        const idx = orderIdx.has(e.lc) ? orderIdx.get(e.lc) : Infinity;
        extras.push({ entry: e, need, idx });
      }
    }
    extras.sort((a, b) => (
      b.need - a.need ||
      a.entry.core.topicIdx - b.entry.core.topicIdx ||
      a.entry.core.patternIdx - b.entry.core.patternIdx ||
      a.idx - b.idx
    ));
    return extras.map((x) => x.entry.lc);
  }

  function selectNewLcs(ctx, topicStats, count) {
    if (count <= 0) return [];
    const picks = [];
    for (const lc of ctx.coreOrder || []) {
      if (picks.length >= count) return picks;
      if (!hasAttempt(ctx.save, lc)) picks.push(lc);
    }
    const extras = sortExtras(ctx.save, ctx.catalog, ctx.topics, topicStats);
    for (const lc of extras) {
      if (picks.length >= count) break;
      picks.push(lc);
    }
    return picks;
  }

  function initialUnseenCount(phase, minutes, mockDay) {
    if (phase === 'rest') return 1;
    if (mockDay) return 0;
    return phase === 'learn' || minutes < 90 ? 1 : 2;
  }

  function countUnseenAndNew(phase, minutes, mockDay, limits, remaining, est) {
    const { cap, minNew } = limits;
    let unseen = initialUnseenCount(phase, minutes, mockDay);
    let newCount = Math.min(cap, minNew);
    if (phase === 'rest') return { unseenCount: unseen, newCount: 0 };

    const share = PHASE_SHARE[phase];
    let used = unseen * est.unseen + newCount * est.new;
    let unseenTime = unseen * est.unseen;
    while (true) {
      const canU = used + est.unseen <= remaining + 10;
      const canN = newCount < cap && used + est.new <= remaining + 10;
      if (!canU && !canN) break;
      const ratio = used === 0 ? 0 : unseenTime / used;
      if (canU && (!canN || ratio < share)) {
        unseen += 1;
        unseenTime += est.unseen;
        used += est.unseen;
      } else {
        newCount += 1;
        used += est.new;
      }
    }
    return { unseenCount: unseen, newCount };
  }

  function countPathFirst(limits, remaining, est) {
    const fits = (n) => n * est.new <= remaining + 10;
    let newCount = Math.min(limits.cap, Math.max(1, limits.minNew));
    while (newCount < limits.cap && fits(newCount + 1)) newCount += 1;
    return { unseenCount: 0, newCount };
  }

  function makeNewItem(lc, est) {
    return { key: `n-${lc}`, kind: 'new', lc, est: est.new, done: false };
  }

  function makeUnseenItem(index, phase, estUnseen) {
    return {
      key: `u${index + 1}`,
      kind: 'unseen',
      slot: phase === 'rest' ? 'speed' : SLOTS[index % 3],
      lc: null,
      target: null,
      skipped: [],
      est: estUnseen,
      done: false,
    };
  }

  function countEvidence(save, catalog) {
    let count = Array.isArray(save.drills) ? save.drills.length : 0;
    for (const entry of catalog.values()) {
      const attempts = getAttempts(save, entry.lc);
      if (attempts.length === 0) continue;
      const first = attempts[0];
      if (!entry.core && (first.mode === 'cold' || first.mode === 'mock')) {
        count += 1;
      }
      for (const a of attempts) {
        if (typeof a.gok === 'boolean') count += 1;
      }
    }
    return count;
  }

  function ratingNote(save, today) {
    const rating = save.rating || { r: 1500, n: 0, hist: [] };
    if (!rating.n) {
      return (
        'Your unseen level starts at 1500. ' +
        'It moves after every unseen problem.'
      );
    }
    const hist = Array.isArray(rating.hist) ? rating.hist : [];
    if (hist.length === 0) return `Unseen level ${rating.r}`;
    const weekAgo = store.addDays(today, -7);
    let prev = 1500;
    for (const pair of hist) {
      if (Array.isArray(pair) && pair[0] <= weekAgo) prev = pair[1];
    }
    const diff = Math.round(rating.r - prev);
    if (diff === 0) return `Unseen level ${rating.r}`;
    const signed = diff > 0 ? `+${diff}` : `\u2212${Math.abs(diff)}`;
    return `Unseen level ${rating.r} (${signed} this week)`;
  }

  function topicNote(save, catalog, st) {
    if (st.topics.size < 2 || countEvidence(save, catalog) < 3) return null;
    const ranked = [...st.topics.entries()]
      .sort((a, b) => b[1].need - a[1].need);
    return (
      `More ${ranked[0][0]} and ${ranked[1][0]} today: ` +
      'you spot or solve them least often.'
    );
  }

  function paceFocusNote(info) {
    if (info.busy) {
      return `More re-solve time today: ${info.due.length} are due.`;
    }
    if (info.retention < 0.6) {
      return 'One fewer new problem: recent re-solves needed help.';
    }
    if (info.paced) {
      return (
        `Interview in ${info.daysLeft} days: ${info.cap} new problems a ` +
        'day finish the path a week early.'
      );
    }
    if (
      info.phase === 'sharpen' &&
      (info.daysLeft === null || info.daysLeft > 28)
    ) {
      return 'Half the path done: more unseen problems from now on.';
    }
    return null;
  }

  function focusNote(info) {
    if (info.phase === 'rest') {
      const when = info.daysLeft === 1 ? 'tomorrow' : 'today';
      return `Interview ${when}: a light day. Rest well.`;
    }
    if (info.phase === 'final') {
      return (
        `Interview in ${info.daysLeft} days: ` +
        'unseen problems and mocks only.'
      );
    }
    if (info.mockDay) {
      if (info.daysSinceMock === null) return 'First mock interview today.';
      return (
        'Mock interview today: ' +
        `the last one was ${info.daysSinceMock} days ago.`
      );
    }
    return paceFocusNote(info);
  }

  function pathFirstNotes(st, info) {
    const notes = [
      'Path first: new core problems fill your day until you have tried ' +
      `every one (${st.coreLeft} left). You can turn this off in Settings.`,
    ];
    if (info.waiting > 0) {
      const more = info.waiting === 1
        ? '1 more is due and waits'
        : `${info.waiting} more are due and wait`;
      notes.push(
        `Re-solves take at most a third of your day. ${more} in Problems ` +
        'under Due.'
      );
    }
    return notes;
  }

  function buildNotes(ctx, st, today, info) {
    if (info.pathFirst) return pathFirstNotes(st, info);
    const notes = [ratingNote(ctx.save, today)];
    const tNote = topicNote(ctx.save, ctx.catalog, st);
    if (tNote) notes.push(tNote);
    const fNote = focusNote(info);
    if (fNote) notes.push(fNote);
    return notes;
  }

  function appendInterleaved(items, newItems, unseenItems, startUi) {
    let ni = 0;
    let ui = startUi;
    while (ni < newItems.length || ui < unseenItems.length) {
      if (ni < newItems.length) items.push(newItems[ni++]);
      if (ui < unseenItems.length) items.push(unseenItems[ui++]);
    }
  }

  function makeDrillItem(drillCount, est) {
    return {
      key: 'drill',
      kind: 'drill',
      count: drillCount,
      lcs: [],
      results: [],
      est: drillCount * est.drill,
      done: false,
    };
  }

  function buildItemsList(state) {
    const { est, drillCount, mockDay, resolves, unseenItems, newItems } = state;
    const items = [
      { key: 'quiz', kind: 'quiz', est: est.quiz, done: false },
      makeDrillItem(drillCount, est),
    ];
    let ui = 0;
    if (mockDay) {
      items.push({
        key: 'mock',
        kind: 'mock',
        lcs: [],
        est: est.mock,
        done: false,
      });
    } else if (unseenItems.length > 0) {
      items.push(unseenItems[0]);
      ui = 1;
    }
    items.push(...resolves);
    appendInterleaved(items, newItems, unseenItems, ui);
    return items;
  }

  function isMockDay(daysLeft, phase, st, today) {
    if (phase === 'rest' || st.unlocked.size < 4) {
      return { mockDay: false, daysSinceMock: null };
    }
    const interval = daysLeft === null
      ? 7
      : daysLeft <= 7 ? 2 : daysLeft <= 28 ? 3 : 7;
    const daysSinceMock = st.lastMock
      ? store.daysBetween(st.lastMock, today)
      : null;
    const mockDay = daysSinceMock === null || daysSinceMock >= interval;
    return { mockDay, daysSinceMock };
  }

  function buildExtraItems(ctx, st, planInfo, counts) {
    const { phase, resolves, due, pathFirst } = planInfo;
    const extraResolves = due
      .slice(resolves.length, resolves.length + 2)
      .map((lc) => makeResolveItem(ctx.save, lc, st.est));
    const nextLc = pathFirst ? counts.newPool[counts.newCount] : null;
    const first = nextLc != null
      ? makeNewItem(nextLc, st.est)
      : makeUnseenItem(counts.unseenCount, phase, st.est.unseen);
    return [first].concat(extraResolves);
  }

  function createPlanItems(st, phase, counts, planInfo) {
    const { newPool, drillCount, unseenCount, newCount } = counts;
    const newItems = newPool.slice(0, newCount)
      .map((lc) => makeNewItem(lc, st.est));
    const unseenItems = Array.from(
      { length: unseenCount },
      (_, i) => makeUnseenItem(i, phase, st.est.unseen)
    );
    return buildItemsList({
      est: st.est,
      drillCount,
      mockDay: planInfo.mockDay,
      resolves: planInfo.resolves,
      unseenItems,
      newItems,
    });
  }

  // Path first starts a new pattern on each day with three or more new
  // problems: when they all continue patterns begun before, the last one
  // makes way for the first problem of the next pattern.
  function openNewPattern(ctx, pool, count) {
    if (count < 3) return pool;
    const patternOf = (lc) => {
      const entry = getEntry(ctx.catalog, lc);
      return entry && entry.core
        ? `${entry.core.topicIdx}:${entry.core.patternIdx}`
        : null;
    };
    const coreOrder = ctx.coreOrder || [];
    const begun = new Set(
      coreOrder.filter((lc) => hasAttempt(ctx.save, lc)).map(patternOf)
    );
    if (pool.slice(0, count).some((lc) => !begun.has(patternOf(lc)))) {
      return pool;
    }
    const opener = coreOrder.find(
      (lc) => !hasAttempt(ctx.save, lc) && !begun.has(patternOf(lc))
    );
    if (opener == null) return pool;
    const rest = pool.filter((lc) => lc !== opener);
    return rest.slice(0, count - 1).concat(opener, rest.slice(count - 1));
  }

  function buildPlanLists(ctx, st, planInfo) {
    const { phase, minutes, mockDay, resolveMins, cap } = planInfo;
    const pathPool = selectNewLcs(ctx, st.topics, cap);
    const drillCount = phase === 'rest' || minutes <= 60
      ? 2
      : minutes >= 180 ? 4 : 3;
    const fixedMins = st.est.quiz +
      drillCount * st.est.drill +
      (mockDay ? st.est.mock : 0) +
      resolveMins;
    const limits = { cap: pathPool.length, minNew: planInfo.minNew };
    const { unseenCount, newCount } = planInfo.pathFirst
      ? countPathFirst(limits, minutes - fixedMins, st.est)
      : countUnseenAndNew(
        phase, minutes, mockDay, limits, minutes - fixedMins, st.est
      );
    const newPool = planInfo.pathFirst
      ? openNewPattern(ctx, pathPool, newCount)
      : pathPool;
    const counts = { newPool, drillCount, unseenCount, newCount };
    const items = createPlanItems(st, phase, counts, planInfo);
    const extra = buildExtraItems(ctx, st, planInfo, counts);
    return { items, extra };
  }

  // More than 5 left over at a third of the day: re-solves get half of it.
  // Path first keeps them to a third, so new problems keep the rest.
  function planResolves(save, due, est, minutes, phase, pathFirst) {
    const maxRes = phase === 'rest' ? 3 : Infinity;
    const first = buildResolves(save, due, est, 0.35 * minutes, maxRes);
    const leftOver = due.length - first.resolves.length;
    if (pathFirst || phase === 'rest' || leftOver <= 5) {
      return { ...first, busy: false };
    }
    const more = buildResolves(save, due, est, 0.5 * minutes, maxRes);
    return { ...more, busy: true };
  }
  function buildPlanState(ctx, st, today) {
    const save = ctx.save;
    const settings = save.settings || {};
    // A rebuilt list only plans the time that its kept items leave.
    const minutes = Math.max(
      0, (settings.minutes || 180) - (ctx.spentMinutes || 0)
    );
    const ivDate = settings.interviewDate;
    const daysLeft = ivDate && ivDate >= today
      ? store.daysBetween(today, ivDate)
      : null;
    const phase = resolvePhase(daysLeft, st.coverage);
    const pathFirst = isPathFirst(settings, phase, st.coreLeft);
    const mock = isMockDay(daysLeft, phase, st, today);
    const mockDay = mock.mockDay && !pathFirst;
    const due = store.dueLcs(save, today);
    const { resolves, resolveMins, busy } = planResolves(
      save, due, st.est, minutes, phase, pathFirst
    );
    const waiting = due.length - resolves.length;
    const { cap, minNew, paced } = pathFirst
      ? {
        cap: Math.ceil(minutes / st.est.new) + 2,
        minNew: pathPace(phase, daysLeft, st.coreLeft),
        paced: false,
      }
      : computeNewCap(
        phase, minutes, daysLeft, st.coreLeft, busy, st.retention
      );
    return {
      minutes, daysLeft, phase, pathFirst, mockDay,
      daysSinceMock: mock.daysSinceMock,
      due, resolves, resolveMins, waiting, busy, cap, minNew, paced,
    };
  }

  function build(ctx) {
    const today = ctx.today || store.todayIso();
    const st = stats(ctx);
    const info = buildPlanState(ctx, st, today);
    const { items, extra } = buildPlanLists(ctx, st, info);
    const notes = buildNotes(ctx, st, today, {
      ...info,
      retention: st.retention,
    });
    return {
      date: today,
      minutes: info.minutes,
      phase: info.phase,
      pathFirst: info.pathFirst,
      notes,
      items,
      extra,
    };
  }

  // Builds today's list again, keeping every item already started or done.
  function rebuild(ctx, old, keepKey) {
    const started = (it) => it.done || it.key === keepKey ||
      (Array.isArray(it.results) && it.results.length > 0);
    const keptItems = ((old && old.items) || []).filter(started);
    const keptExtra = ((old && old.extra) || []).filter(started);
    const kept = keptItems.concat(keptExtra);
    const spentMinutes = kept.reduce(
      (sum, it) => sum + (Number(it.est) || 0), 0
    );
    const next = build({ ...ctx, spentMinutes });
    const keys = new Set(kept.map((it) => it.key));
    const lcs = new Set(
      kept.filter((it) => it.lc != null).map((it) => normLc(it.lc))
    );
    const fresh = (it) => !keys.has(it.key) &&
      (it.lc == null || !lcs.has(normLc(it.lc)));
    next.items = keptItems.concat(next.items.filter(fresh));
    next.extra = keptExtra.concat(next.extra.filter(fresh));
    return next;
  }

  function aim(item, problem) {
    if (!item) return 30;
    if (item.kind === 'resolve') return item.quick ? 8 : 15;
    if (item.kind === 'new') return 30;
    if (item.kind === 'unseen') {
      const elo = problem && problem.elo != null ? problem.elo
        : (problem && problem.est != null ? problem.est : 1500);
      const mins = elo < 1500 ? 20 : elo < 1900 ? 30 : 40;
      return item.slot === 'speed' ? Math.min(20, mins) : mins;
    }
    return item.est || 0;
  }

  function nextItem(plan) {
    if (!plan) return null;
    for (const item of plan.items || []) {
      if (!item.done) return item;
    }
    for (const item of plan.extra || []) {
      if (!item.done) return item;
    }
    return null;
  }

  function markDone(plan, lc, result) {
    if (!plan || lc == null) return false;
    const targetLc = normLc(lc);
    let changed = false;
    const lists = [plan.items || [], plan.extra || []];
    for (const list of lists) {
      for (const item of list) {
        const matchKind = item.kind === 'resolve' ||
          item.kind === 'new' ||
          item.kind === 'unseen';
        const sameLc = item.lc != null && normLc(item.lc) === targetLc;
        if (matchKind && !item.done && sameLc) {
          item.done = true;
          item.r = result;
          changed = true;
        }
      }
    }
    return changed;
  }

  function addUnseen(plan) {
    if (!Array.isArray(plan.extra)) plan.extra = [];
    const all = (plan.items || []).concat(plan.extra);
    let count = 0;
    let est = BASE_EST.unseen;
    for (const item of all) {
      if (item.kind === 'unseen') {
        count += 1;
        if (typeof item.est === 'number') est = item.est;
      }
    }
    const item = makeUnseenItem(count, plan.phase || 'learn', est);
    plan.extra.push(item);
    return item;
  }

  // The next path problem that is not on today's list yet.
  function addNew(ctx, plan) {
    if (!Array.isArray(plan.extra)) plan.extra = [];
    const listed = new Set(
      (plan.items || []).concat(plan.extra)
        .filter((it) => it.lc != null)
        .map((it) => normLc(it.lc))
    );
    const st = stats(ctx);
    const pool = selectNewLcs(ctx, st.topics, listed.size + 1);
    const lc = pool.find((x) => !listed.has(normLc(x)));
    if (lc == null) return null;
    const item = makeNewItem(lc, st.est);
    plan.extra.push(item);
    return item;
  }

  function totalMinutes(plan) {
    if (!plan || !Array.isArray(plan.items)) return 0;
    return plan.items.reduce((sum, item) => sum + (Number(item.est) || 0), 0);
  }

  window.DSA = window.DSA || {};
  window.DSA.plan = {
    stats,
    build,
    rebuild,
    target,
    pickUnseen,
    pickDrill,
    pickMock,
    aim,
    nextItem,
    markDone,
    addUnseen,
    addNew,
    totalMinutes,
  };
})();
