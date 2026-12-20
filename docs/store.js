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
  const VALID_THEMES = new Set(['system', 'light', 'dark']);

  function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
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
        newPerDay: 3,
        coldBand: [1500, 1900],
      },
      today: {
        date: null,
        newLcs: [],
        coldLc: null,
      },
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
    // JSON object keys from v1.progress are strings, while DSA_PROBLEMS ids are numbers.
    const num = Number(rawId);
    if (rawId !== '' && Number.isFinite(num) && idToLc.has(num)) {
      return idToLc.get(num);
    }
    return null;
  }

  function groupV1Entries(progress, idToLc) {
    const grouped = new Map();
    for (const [rawId, rawEntry] of Object.entries(progress)) {
      if (!isPlainObject(rawEntry)) continue;
      const lc = resolveLc(idToLc, rawId);
      if (lc == null) continue;

      const status = Object.prototype.hasOwnProperty.call(V1_PRIORITY, rawEntry.status)
        ? rawEntry.status
        : 'Todo';
      const note = typeof rawEntry.notes === 'string' ? rawEntry.notes.trim() : '';

      let acc = grouped.get(lc);
      if (!acc) {
        acc = { status: 'Todo', notes: [] };
        grouped.set(lc, acc);
      }
      if (V1_PRIORITY[status] > V1_PRIORITY[acc.status]) {
        acc.status = status;
      }
      if (note && !acc.notes.includes(note)) {
        acc.notes.push(note);
      }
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

  function migrateV1(v1, ctx) {
    const save = emptySave();
    if (!isPlainObject(v1)) return save;

    const today = (ctx && ctx.today) || todayIso();
    const isCore = (ctx && ctx.isCore) || (() => false);
    const idToLc = ctx && ctx.idToLc;
    const lastActive = isIsoDate(v1.lastActiveDate) ? v1.lastActiveDate : null;
    const attemptDate = lastActive || today;

    if (isPlainObject(v1.progress)) {
      const grouped = groupV1Entries(v1.progress, idToLc);
      const neededHintLcs = [];
      const coreSolvedLcs = [];

      for (const [lc, info] of grouped.entries()) {
        const clue = info.notes.join(' \u00b7 ');
        if (info.status === 'Todo') {
          if (clue) {
            save.problems[lc] = { attempts: [], box: null, due: null, clue, mistake: '' };
          }
          continue;
        }

        let box = 0;
        let due = null;
        if (info.status === 'Re-solve') {
          due = today;
        } else if (info.status === 'Needed Hint') {
          neededHintLcs.push(lc);
        } else {
          box = 1;
          if (isCore(lc)) coreSolvedLcs.push(lc);
        }

        save.problems[lc] = {
          attempts: [{ d: attemptDate, r: v1StatusToResult(info.status), legacy: true }],
          box,
          due,
          clue,
          mistake: '',
        };
      }

      spreadDueDates(save, neededHintLcs, coreSolvedLcs, today);
    }

    const streakDays = Math.floor(Number(v1.streakDays) || 0);
    if (streakDays > 0 && lastActive) {
      for (let i = 0; i < streakDays; i += 1) {
        save.activity[addDays(lastActive, -i)] = 1;
      }
    }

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
    if (!isPlainObject(obj) || obj.version !== 2 || !isPlainObject(obj.problems)) {
      throw new Error('Invalid v2 save');
    }
    const objectFields = ['quiz', 'activity', 'settings', 'today'];
    for (const key of objectFields) {
      if (obj[key] !== undefined && !isPlainObject(obj[key])) {
        throw new Error('Invalid ' + key + ' field');
      }
    }
    if (obj.quizHistory !== undefined && !Array.isArray(obj.quizHistory)) {
      throw new Error('Invalid quizHistory field');
    }
    if (obj.session !== undefined && obj.session !== null && !isPlainObject(obj.session)) {
      throw new Error('Invalid session field');
    }
  }

  function applyV2Settings(raw, settings) {
    if (!raw) return;
    if (VALID_THEMES.has(raw.theme)) settings.theme = raw.theme;
    const npd = Number(raw.newPerDay);
    if (Number.isFinite(npd) && npd >= 1) settings.newPerDay = npd;
    if (
      Array.isArray(raw.coldBand) &&
      raw.coldBand.length === 2 &&
      Number.isFinite(Number(raw.coldBand[0])) &&
      Number.isFinite(Number(raw.coldBand[1]))
    ) {
      settings.coldBand = [Number(raw.coldBand[0]), Number(raw.coldBand[1])];
    }
  }

  function normalizeV2(obj) {
    assertV2Fields(obj);
    const save = emptySave();

    for (const [lc, entry] of Object.entries(obj.problems)) {
      if (!isPlainObject(entry)) throw new Error('Invalid problem entry');
      if (entry.attempts !== undefined && !Array.isArray(entry.attempts)) {
        throw new Error('Invalid attempts array');
      }
      save.problems[lc] = cloneProblemEntry(entry);
    }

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

    if (obj.activity) {
      for (const [d, count] of Object.entries(obj.activity)) {
        const n = Number(count);
        if (isIsoDate(d) && Number.isFinite(n) && n > 0) save.activity[d] = n;
      }
    }

    applyV2Settings(obj.settings, save.settings);

    if (obj.today) {
      save.today.date = isIsoDate(obj.today.date) ? obj.today.date : null;
      save.today.newLcs = Array.isArray(obj.today.newLcs) ? obj.today.newLcs.slice() : [];
      save.today.coldLc = obj.today.coldLc !== undefined ? obj.today.coldLc : null;
    }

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
    if ((obj.version === undefined || obj.version === 1) && isPlainObject(obj.progress)) {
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

  function logAttempt(save, lc, attemptInfo, ctx) {
    const info = attemptInfo || {};
    const result = info.result;
    if (!VALID_RESULTS.has(result)) {
      throw new Error('Invalid attempt result: ' + result);
    }

    const today = (ctx && ctx.today) || todayIso();
    const isCore = (ctx && ctx.isCore) || (() => false);

    if (!save.problems || typeof save.problems !== 'object') save.problems = {};
    let entry = save.problems[lc];
    if (!entry) {
      entry = { attempts: [], box: null, due: null, clue: '', mistake: '' };
      save.problems[lc] = entry;
    }
    if (!Array.isArray(entry.attempts)) entry.attempts = [];

    const prev = typeof entry.box === 'number' ? entry.box : null;
    const box = nextBox(prev, result);
    // Non-core problems solved alone never return to the re-solve queue.
    const due = !isCore(lc) && result === 'alone' ? null : addDays(today, INTERVALS[box]);

    const attempt = { d: today, r: result };
    if (info.minutes != null && Number.isFinite(Number(info.minutes))) {
      attempt.m = Number(info.minutes);
    }
    if (info.mode) {
      attempt.mode = info.mode;
    }

    entry.attempts.push(attempt);
    entry.box = box;
    entry.due = due;
    if (info.clue != null) entry.clue = String(info.clue);
    if (info.mistake != null) entry.mistake = String(info.mistake);

    if (!save.activity || typeof save.activity !== 'object') save.activity = {};
    save.activity[today] = (save.activity[today] || 0) + 1;

    return { box, due };
  }

  function statusOf(save, lc, today) {
    const p = save && save.problems && save.problems[lc];
    if (!p || !Array.isArray(p.attempts) || p.attempts.length === 0) {
      return 'new';
    }
    const d = today || todayIso();
    if (p.due != null && p.due <= d) {
      return 'due';
    }
    if ((typeof p.box === 'number' && p.box >= 3) || p.due == null) {
      return 'known';
    }
    return 'learning';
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

  window.DSA = window.DSA || {};
  window.DSA.store = {
    KEY_V1,
    KEY_V2,
    INTERVALS,
    todayIso,
    addDays,
    daysBetween,
    emptySave,
    migrateV1,
    parseImport,
    load,
    persist,
    logAttempt,
    statusOf,
    dueLcs,
    streak,
    recordQuiz,
  };
})();
