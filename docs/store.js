(() => {
  'use strict';

  const KEY_V1 = 'dsa_speedrun_quest_save_v1';
  const KEY_V2 = 'dsa_speedrun_v2';
  const INTERVALS = [1, 3, 7, 21, 60, 120];
  const MS_PER_DAY = 86400000;
  const V1_PRIORITY = {
    'Todo': 0,
    'Solved': 1,
    'Needed Hint': 2,
    'Re-solve': 3,
  };
  const VALID_RESULTS = new Set(['alone', 'slow', 'hint', 'solution']);
  const SOLVED_RESULTS = new Set(['alone', 'slow', 'hint']);
  const VALID_THEMES = new Set(['system', 'light', 'dark']);
  const SCORES = { alone: 1, slow: 0.6, hint: 0.3, solution: 0 };
  const RATING_MIN = 800;
  const RATING_MAX = 3200;
  const MAX_HIST = 180;
  const MAX_DRILLS = 2000;

  function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function isFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function toNumericLc(lc) {
    if (isFiniteNumber(lc)) return lc;
    if (typeof lc === 'string' && lc.trim() !== '') return Number(lc);
    return NaN;
  }

  function cloneValue(v) {
    if (Array.isArray(v)) return v.map(cloneValue);
    if (isPlainObject(v)) {
      const out = {};
      for (const [k, val] of Object.entries(v)) out[k] = cloneValue(val);
      return out;
    }
    return v;
  }

  function isIsoDate(s) {
    if (typeof s !== 'string') return false;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return false;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return (
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === mo - 1 &&
      dt.getUTCDate() === d
    );
  }

  function isoToUtcMs(iso) {
    const parts = String(iso).split('-');
    return Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  }

  function formatUtcDate(dt) {
    const y = String(dt.getUTCFullYear()).padStart(4, '0');
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function todayIso(date) {
    const d = date === undefined ? new Date() : date;
    const y = String(d.getFullYear()).padStart(4, '0');
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function addDays(iso, n) {
    // UTC arithmetic avoids local DST transitions and month-end drift.
    return formatUtcDate(new Date(isoToUtcMs(iso) + n * MS_PER_DAY));
  }

  function daysBetween(a, b) {
    return Math.round((isoToUtcMs(b) - isoToUtcMs(a)) / MS_PER_DAY);
  }

  function emptySave() {
    return {
      version: 2,
      problems: {},
      quiz: {},
      quizHistory: [],
      activity: {},
      settings: {
        theme: 'system',
        minutes: 180,
        interviewDate: null,
      },
      rating: { r: 1500, n: 0, hist: [] },
      drills: [],
      seen: [],
      plan: null,
      session: null,
    };
  }

  function compareLc(a, b) {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
    const sa = String(a);
    const sb = String(b);
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  }

  function resolveLc(idToLc, rawId) {
    if (!idToLc || typeof idToLc.get !== 'function') return null;
    if (idToLc.has(rawId)) return idToLc.get(rawId);
    // JSON object keys from v1.progress are strings, while DSA_PROBLEMS ids
    // are numbers.
    const num = Number(rawId);
    if (rawId !== '' && Number.isFinite(num) && idToLc.has(num)) {
      return idToLc.get(num);
    }
    return null;
  }

  function mergeV1Entry(grouped, lc, rawEntry) {
    const hasOwn = Object.prototype.hasOwnProperty;
    const status = hasOwn.call(V1_PRIORITY, rawEntry.status)
      ? rawEntry.status
      : 'Todo';
    const note = typeof rawEntry.notes === 'string'
      ? rawEntry.notes.trim()
      : '';

    let acc = grouped.get(lc);
    if (!acc) {
      acc = { status: 'Todo', notes: [] };
      grouped.set(lc, acc);
    }
    if (V1_PRIORITY[status] > V1_PRIORITY[acc.status]) acc.status = status;
    if (note && !acc.notes.includes(note)) acc.notes.push(note);
  }

  function groupV1Entries(progress, idToLc) {
    const grouped = new Map();
    for (const [rawId, rawEntry] of Object.entries(progress)) {
      if (!isPlainObject(rawEntry)) continue;
      const lc = resolveLc(idToLc, rawId);
      if (lc == null) continue;
      mergeV1Entry(grouped, lc, rawEntry);
    }
    return grouped;
  }

  function v1StatusToResult(status) {
    if (status === 'Solved') return 'alone';
    if (status === 'Needed Hint') return 'hint';
    return 'solution';
  }

  function spreadDueDates(save, neededHintLcs, coreSolvedLcs, today) {
    neededHintLcs.sort(compareLc);
    coreSolvedLcs.sort(compareLc);
    const spread = neededHintLcs.concat(coreSolvedLcs);
    for (let k = 0; k < spread.length; k += 1) {
      save.problems[spread[k]].due = addDays(today, 1 + Math.floor(k / 5));
    }
  }

  function migrateV1Entry(lc, info, ctx, lists) {
    const clue = info.notes.join(' \u00b7 ');
    if (info.status === 'Todo') {
      if (!clue) return null;
      return { attempts: [], box: null, due: null, clue, mistake: '' };
    }

    let box = 0;
    let due = null;
    if (info.status === 'Re-solve') {
      due = ctx.today;
    } else if (info.status === 'Needed Hint') {
      lists.neededHintLcs.push(lc);
    } else {
      box = 1;
      if (ctx.isCore(lc)) lists.coreSolvedLcs.push(lc);
    }

    const attempt = {
      d: ctx.attemptDate,
      r: v1StatusToResult(info.status),
      legacy: true,
    };
    return { attempts: [attempt], box, due, clue, mistake: '' };
  }

  function migrateV1Progress(progress, save, ctx) {
    const grouped = groupV1Entries(progress, ctx.idToLc);
    const lists = { neededHintLcs: [], coreSolvedLcs: [] };

    for (const [lc, info] of grouped.entries()) {
      const entry = migrateV1Entry(lc, info, ctx, lists);
      if (entry) save.problems[lc] = entry;
    }

    spreadDueDates(
      save,
      lists.neededHintLcs,
      lists.coreSolvedLcs,
      ctx.today
    );
  }

  function migrateV1Activity(v1, save, lastActive) {
    const streakDays = Math.floor(Number(v1.streakDays) || 0);
    if (streakDays > 0 && lastActive) {
      for (let i = 0; i < streakDays; i += 1) {
        save.activity[addDays(lastActive, -i)] = 1;
      }
    }
  }

  function migrateV1(v1, ctx) {
    const save = emptySave();
    if (!isPlainObject(v1)) return save;

    const today = (ctx && ctx.today) || todayIso();
    const isCore = (ctx && ctx.isCore) || (() => false);
    const idToLc = ctx && ctx.idToLc;
    const lastActive = isIsoDate(v1.lastActiveDate)
      ? v1.lastActiveDate
      : null;
    const attemptDate = lastActive || today;

    if (isPlainObject(v1.progress)) {
      migrateV1Progress(v1.progress, save, {
        today,
        isCore,
        idToLc,
        attemptDate,
      });
    }

    migrateV1Activity(v1, save, lastActive);
    save.settings.theme = v1.theme === 'light' ? 'light' : 'system';
    return save;
  }

  function cloneProblemEntry(p) {
    const attempts = Array.isArray(p.attempts)
      ? p.attempts.filter(isPlainObject).map((a) => ({ ...a }))
      : [];
    return {
      attempts,
      box: typeof p.box === 'number' && Number.isFinite(p.box) ? p.box : null,
      due: isIsoDate(p.due) ? p.due : null,
      clue: typeof p.clue === 'string' ? p.clue : '',
      mistake: typeof p.mistake === 'string' ? p.mistake : '',
    };
  }

  function assertV2Fields(obj) {
    if (
      !isPlainObject(obj) ||
      obj.version !== 2 ||
      !isPlainObject(obj.problems)
    ) {
      throw new Error('Invalid v2 save');
    }
    const objectFields = ['quiz', 'activity', 'settings'];
    for (const key of objectFields) {
      if (obj[key] !== undefined && !isPlainObject(obj[key])) {
        throw new Error('Invalid ' + key + ' field');
      }
    }
    if (obj.quizHistory !== undefined && !Array.isArray(obj.quizHistory)) {
      throw new Error('Invalid quizHistory field');
    }
    if (
      obj.session !== undefined &&
      obj.session !== null &&
      !isPlainObject(obj.session)
    ) {
      throw new Error('Invalid session field');
    }
  }

  function applyV2Settings(raw, settings) {
    if (!raw) return;
    if (VALID_THEMES.has(raw.theme)) settings.theme = raw.theme;
    if (
      Number.isInteger(raw.minutes) &&
      raw.minutes >= 30 &&
      raw.minutes <= 480
    ) {
      settings.minutes = raw.minutes;
    }
    if (isIsoDate(raw.interviewDate)) {
      settings.interviewDate = raw.interviewDate;
    }
    if (typeof raw.pathFirst === 'boolean') {
      settings.pathFirst = raw.pathFirst;
    }
  }

  function normalizeRating(raw, rating) {
    if (!isPlainObject(raw)) return;
    if (isFiniteNumber(raw.r)) rating.r = clamp(raw.r, RATING_MIN, RATING_MAX);
    if (Number.isInteger(raw.n) && raw.n >= 0) rating.n = raw.n;
    if (Array.isArray(raw.hist)) {
      rating.hist = raw.hist
        .filter((p) => (
          Array.isArray(p) &&
          p.length === 2 &&
          isIsoDate(p[0]) &&
          isFiniteNumber(p[1])
        ))
        .slice(-MAX_HIST)
        .map((p) => [p[0], p[1]]);
    }
  }

  function normalizeExtras(obj, save) {
    normalizeRating(obj.rating, save.rating);
    if (Array.isArray(obj.drills)) {
      save.drills = obj.drills
        .filter((d) => (
          isPlainObject(d) && isIsoDate(d.d) && isFiniteNumber(d.lc)
        ))
        .slice(-MAX_DRILLS)
        .map((d) => ({
          d: d.d,
          lc: d.lc,
          g: typeof d.g === 'string' && d.g ? d.g : null,
          ok: Boolean(d.ok),
        }));
    }
    if (Array.isArray(obj.seen)) {
      save.seen = [...new Set(obj.seen.filter(isFiniteNumber))];
    }
    if (
      isPlainObject(obj.plan) &&
      isIsoDate(obj.plan.date) &&
      Array.isArray(obj.plan.items)
    ) {
      save.plan = cloneValue(obj.plan);
    }
  }

  function normalizeV2Problems(rawProblems, problems) {
    for (const [lc, entry] of Object.entries(rawProblems)) {
      if (!isPlainObject(entry)) throw new Error('Invalid problem entry');
      if (entry.attempts !== undefined && !Array.isArray(entry.attempts)) {
        throw new Error('Invalid attempts array');
      }
      problems[lc] = cloneProblemEntry(entry);
    }
  }

  function normalizeV2Quiz(obj, save) {
    if (obj.quiz) {
      for (const [lc, q] of Object.entries(obj.quiz)) {
        if (!isPlainObject(q)) continue;
        save.quiz[lc] = {
          right: Number(q.right) || 0,
          wrong: Number(q.wrong) || 0,
          last: isIsoDate(q.last) ? q.last : null,
        };
      }
    }

    if (obj.quizHistory) {
      save.quizHistory = obj.quizHistory
        .filter(isPlainObject)
        .slice(-200)
        .map((item) => ({ d: item.d, ok: Boolean(item.ok) }));
    }
  }

  function normalizeV2Activity(rawActivity, activity) {
    if (!rawActivity) return;
    for (const [d, count] of Object.entries(rawActivity)) {
      const n = Number(count);
      if (isIsoDate(d) && Number.isFinite(n) && n > 0) activity[d] = n;
    }
  }

  function normalizeV2(obj) {
    assertV2Fields(obj);
    const save = emptySave();
    normalizeV2Problems(obj.problems, save.problems);
    normalizeV2Quiz(obj, save);
    normalizeV2Activity(obj.activity, save.activity);
    applyV2Settings(obj.settings, save.settings);
    normalizeExtras(obj, save);
    if (isPlainObject(obj.session)) {
      save.session = { ...obj.session };
    }
    return save;
  }

  function parseImport(obj, ctx) {
    if (!isPlainObject(obj)) {
      throw new Error('Invalid save file');
    }
    if (obj.version === 2) {
      return normalizeV2(obj);
    }
    if (
      (obj.version === undefined || obj.version === 1) &&
      isPlainObject(obj.progress)
    ) {
      return migrateV1(obj, ctx);
    }
    throw new Error('Invalid save file');
  }

  function getStorage() {
    try {
      if (typeof window !== 'undefined' && window && window.localStorage) {
        return window.localStorage;
      }
      if (typeof localStorage !== 'undefined') {
        return localStorage;
      }
    } catch (_) {
      return null;
    }
    return null;
  }

  function load(ctx) {
    const st = getStorage();
    if (!st) return emptySave();

    try {
      const rawV2 = st.getItem(KEY_V2);
      if (rawV2 != null) {
        return normalizeV2(JSON.parse(rawV2));
      }
    } catch (_) {
      return emptySave();
    }

    try {
      const rawV1 = st.getItem(KEY_V1);
      if (rawV1 != null) {
        const parsed = JSON.parse(rawV1);
        if (isPlainObject(parsed) && isPlainObject(parsed.progress)) {
          return migrateV1(parsed, ctx);
        }
      }
    } catch (_) {
      return emptySave();
    }

    return emptySave();
  }

  function persist(save) {
    try {
      const st = getStorage();
      if (st) {
        st.setItem(KEY_V2, JSON.stringify(save));
      }
    } catch (_) {
      // Ignore storage quota or access errors.
    }
  }

  function nextBox(prev, result) {
    if (result === 'alone') {
      return prev === null ? 1 : Math.min(prev + 1, INTERVALS.length - 1);
    }
    if (result === 'slow') {
      return prev === null ? 0 : prev;
    }
    return 0;
  }

  function ensureProblemEntry(save, lc) {
    if (!save.problems || typeof save.problems !== 'object') save.problems = {};
    let entry = save.problems[lc];
    if (!entry) {
      entry = { attempts: [], box: null, due: null, clue: '', mistake: '' };
      save.problems[lc] = entry;
    }
    if (!Array.isArray(entry.attempts)) entry.attempts = [];
    return entry;
  }

  function buildAttemptRecord(today, result, info) {
    const attempt = { d: today, r: result };
    if (info.minutes != null && Number.isFinite(Number(info.minutes))) {
      attempt.m = Number(info.minutes);
    }
    if (info.mode) {
      attempt.mode = info.mode;
    }
    if (typeof info.guess === 'string' && info.guess) {
      attempt.g = info.guess;
    }
    if (typeof info.guessOk === 'boolean') {
      attempt.gok = info.guessOk;
    }
    return attempt;
  }

  function logAttempt(save, lc, attemptInfo, ctx) {
    const info = attemptInfo || {};
    const result = info.result;
    if (!VALID_RESULTS.has(result)) {
      throw new Error('Invalid attempt result: ' + result);
    }

    const today = (ctx && ctx.today) || todayIso();
    const isCore = (ctx && ctx.isCore) || (() => false);
    const entry = ensureProblemEntry(save, lc);
    const prev = typeof entry.box === 'number' ? entry.box : null;
    const box = nextBox(prev, result);
    // Non-core problems solved alone never return to the re-solve queue.
    const due = !isCore(lc) && result === 'alone'
      ? null
      : addDays(today, INTERVALS[box]);

    entry.attempts.push(buildAttemptRecord(today, result, info));
    entry.box = box;
    entry.due = due;
    if (info.clue != null) entry.clue = String(info.clue);
    if (info.mistake != null) entry.mistake = String(info.mistake);

    if (!save.activity || typeof save.activity !== 'object') save.activity = {};
    save.activity[today] = (save.activity[today] || 0) + 1;

    return { box, due };
  }

  function progressOf(save, lc) {
    const p = save && save.problems && save.problems[lc];
    if (!p || !Array.isArray(p.attempts) || p.attempts.length === 0) {
      return 'new';
    }
    if ((typeof p.box === 'number' && p.box >= 3) || p.due == null) {
      return 'known';
    }
    return 'done';
  }

  // For the counts: solved (alone or with a hint) at least once, only
  // read the solution, or new. A later re-solve never lowers it.
  function solvedOf(save, lc) {
    const p = save && save.problems && save.problems[lc];
    if (!p || !Array.isArray(p.attempts) || p.attempts.length === 0) {
      return 'new';
    }
    return p.attempts.some((a) => a && SOLVED_RESULTS.has(a.r))
      ? 'solved'
      : 'tried';
  }

  function statusOf(save, lc, today) {
    const prog = progressOf(save, lc);
    if (prog === 'new') return 'new';
    const p = save.problems[lc];
    const d = today || todayIso();
    if (p.due != null && p.due <= d) return 'due';
    return prog === 'known' ? 'known' : 'learning';
  }

  function parseLcKey(key) {
    return /^\d+$/.test(key) ? Number(key) : key;
  }

  function dueLcs(save, today) {
    const problems = (save && save.problems) || {};
    const d = today || todayIso();
    const items = [];

    for (const [key, p] of Object.entries(problems)) {
      if (p && p.due != null && p.due <= d) {
        items.push({
          lc: parseLcKey(key),
          due: p.due,
          box: typeof p.box === 'number' ? p.box : 0,
        });
      }
    }

    items.sort((a, b) => {
      if (a.due !== b.due) return a.due < b.due ? -1 : 1;
      if (a.box !== b.box) return a.box - b.box;
      return compareLc(a.lc, b.lc);
    });

    return items.map((item) => item.lc);
  }

  function streak(save, today) {
    const act = (save && save.activity) || {};
    const d0 = today || todayIso();
    let cur = (Number(act[d0]) || 0) > 0 ? d0 : addDays(d0, -1);
    let count = 0;
    while ((Number(act[cur]) || 0) > 0) {
      count += 1;
      cur = addDays(cur, -1);
    }
    return count;
  }

  function recordQuiz(save, lc, ok, today) {
    const d = today || todayIso();
    if (!save.quiz || typeof save.quiz !== 'object') save.quiz = {};
    if (!Array.isArray(save.quizHistory)) save.quizHistory = [];

    let q = save.quiz[lc];
    if (!q) {
      q = { right: 0, wrong: 0, last: null };
      save.quiz[lc] = q;
    }
    if (ok) {
      q.right += 1;
    } else {
      q.wrong += 1;
    }
    q.last = d;

    save.quizHistory.push({ d, ok: Boolean(ok) });
    if (save.quizHistory.length > 200) {
      save.quizHistory.splice(0, save.quizHistory.length - 200);
    }
  }

  function expectedScore(r, elo) {
    return 1 / (1 + Math.pow(10, (elo - r) / 400));
  }

  function updateRatingHist(hist, d, after) {
    const idx = hist.findIndex((p) => Array.isArray(p) && p[0] === d);
    if (idx >= 0) hist[idx] = [d, after];
    else hist.push([d, after]);
    if (hist.length > MAX_HIST) hist.splice(0, hist.length - MAX_HIST);
  }

  function rateUnseen(save, elo, result, today) {
    if (!VALID_RESULTS.has(result)) {
      throw new Error('Invalid attempt result: ' + result);
    }
    const d = today || todayIso();
    if (!isPlainObject(save.rating)) save.rating = { r: 1500, n: 0, hist: [] };
    if (!Array.isArray(save.rating.hist)) save.rating.hist = [];

    const before = isFiniteNumber(save.rating.r) ? save.rating.r : 1500;
    const rawN = save.rating.n;
    const n = Number.isInteger(rawN) && rawN >= 0 ? rawN : 0;
    const k = n < 5 ? 64 : n < 20 ? 40 : 24;
    const after = clamp(
      Math.round(before + k * (SCORES[result] - expectedScore(before, elo))),
      RATING_MIN,
      RATING_MAX
    );

    save.rating.r = after;
    save.rating.n = n + 1;
    updateRatingHist(save.rating.hist, d, after);

    return { before, after };
  }

  function recordDrill(save, drillInfo, today) {
    const info = drillInfo || {};
    const d = today || todayIso();
    if (!Array.isArray(save.drills)) save.drills = [];
    if (!isPlainObject(save.activity)) save.activity = {};

    const numLc = toNumericLc(info.lc);
    const lc = Number.isFinite(numLc) ? numLc : info.lc;
    save.drills.push({ d, lc, g: info.guess || null, ok: Boolean(info.ok) });
    if (save.drills.length > MAX_DRILLS) {
      save.drills.splice(0, save.drills.length - MAX_DRILLS);
    }
    save.activity[d] = (save.activity[d] || 0) + 1;
  }

  function markSeen(save, lc) {
    const num = toNumericLc(lc);
    if (!Number.isFinite(num)) return;
    if (!Array.isArray(save.seen)) save.seen = [];
    if (!save.seen.includes(num)) save.seen.push(num);
  }

  window.DSA = window.DSA || {};
  window.DSA.store = {
    KEY_V1,
    KEY_V2,
    INTERVALS,
    SCORES,
    todayIso,
    addDays,
    daysBetween,
    emptySave,
    migrateV1,
    parseImport,
    load,
    persist,
    logAttempt,
    progressOf,
    solvedOf,
    statusOf,
    dueLcs,
    streak,
    recordQuiz,
    expectedScore,
    rateUnseen,
    recordDrill,
    markSeen,
  };
})();
