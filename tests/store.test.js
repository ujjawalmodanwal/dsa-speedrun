const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function makeFakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return data.has(k) ? data.get(k) : null;
    },
    setItem(k, v) {
      data.set(k, String(v));
    },
    removeItem(k) {
      data.delete(k);
    },
    clear() {
      data.clear();
    },
  };
}

globalThis.window = globalThis;
globalThis.localStorage = makeFakeStorage();
require(path.resolve(__dirname, '..', 'docs', 'store.js'));

const store = globalThis.window.DSA.store;

function makeCtx(coreLcs = [], today = '2026-12-19', idMapEntries = []) {
  const coreSet = new Set(coreLcs);
  return {
    idToLc: new Map(idMapEntries),
    isCore: (lc) => coreSet.has(lc),
    today,
  };
}

test('exposes exact section 3 API on window.DSA.store', () => {
  const expectedKeys = [
    'KEY_V1',
    'KEY_V2',
    'INTERVALS',
    'SCORES',
    'todayIso',
    'addDays',
    'daysBetween',
    'emptySave',
    'migrateV1',
    'parseImport',
    'load',
    'persist',
    'logAttempt',
    'progressOf',
    'solvedOf',
    'statusOf',
    'dueLcs',
    'streak',
    'recordQuiz',
    'expectedScore',
    'rateUnseen',
    'recordDrill',
    'markSeen',
  ].sort();

  assert.deepEqual(Object.keys(store).sort(), expectedKeys);
  assert.equal(store.KEY_V1, 'dsa_speedrun_quest_save_v1');
  assert.equal(store.KEY_V2, 'dsa_speedrun_v2');
  assert.deepEqual(store.INTERVALS, [1, 3, 7, 21, 60, 120]);
  assert.deepEqual(store.SCORES, { alone: 1, slow: 0.6, hint: 0.3, solution: 0 });
});

test('addDays handles month ends, leap years, year ends, and DST change dates', () => {
  assert.equal(store.addDays('2026-01-31', 1), '2026-02-01');
  assert.equal(store.addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(store.addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(store.addDays('2024-02-29', 1), '2024-03-01');
  assert.equal(store.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(store.addDays('2026-03-01', -1), '2026-02-28');

  const prevTz = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    // 2026-03-08 (spring forward) and 2026-11-01 (fall back) in US Eastern
    assert.equal(store.addDays('2026-03-07', 1), '2026-03-08');
    assert.equal(store.addDays('2026-03-07', 2), '2026-03-09');
    assert.equal(store.addDays('2026-10-31', 1), '2026-11-01');
    assert.equal(store.addDays('2026-10-31', 2), '2026-11-02');
    assert.equal(store.daysBetween('2026-03-07', '2026-03-09'), 2);
    assert.equal(store.daysBetween('2026-10-31', '2026-11-02'), 2);
    assert.equal(store.daysBetween('2026-03-09', '2026-03-07'), -2);
    assert.equal(store.todayIso(new Date(2026, 2, 8, 12, 0, 0)), '2026-03-08');
  } finally {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  }
});

test('emptySave returns independent fresh v2 saves', () => {
  const a = store.emptySave();
  const b = store.emptySave();
  assert.deepEqual(a, {
    version: 2,
    problems: {},
    quiz: {},
    quizHistory: [],
    activity: {},
    settings: { theme: 'system', minutes: 180, interviewDate: null },
    rating: { r: 1500, n: 0, hist: [] },
    drills: [],
    seen: [],
    plan: null,
    session: null,
  });
  a.problems[1] = { attempts: [], box: null, due: null, clue: '', mistake: '' };
  a.rating.hist.push(['2026-12-19', 1532]);
  a.drills.push({ d: '2026-12-19', lc: 10, g: 'Trees', ok: true });
  a.seen.push(99);
  assert.deepEqual(b.problems, {});
  assert.deepEqual(b.rating.hist, []);
  assert.deepEqual(b.drills, []);
  assert.deepEqual(b.seen, []);
});

test('migrateV1 implements steps 1-5 including grouping, spread, non-core, activity, and theme', () => {
  const idToLc = new Map([
    [1, 1],
    [2, 1],      // duplicate lc for 1
    [3, 1],      // triplicate lc for 1
    [10, 50],    // Re-solve
    [11, 200],   // Needed Hint
    [12, 30],    // Needed Hint
    [13, 100],   // non-core Solved
    [14, 15],    // core Solved
    [15, 40],    // core Solved
    [16, 60],    // core Solved
    [17, 80],    // core Solved
    [18, 90],    // core Solved
    [19, 110],   // core Solved (k = 7 -> day + 2)
    [20, 777],   // Todo with notes
    [21, 778],   // Todo without notes -> omitted
  ]);
  const coreSet = new Set([1, 15, 40, 60, 80, 90, 110]);
  const v1 = {
    progress: {
      1: { status: 'Todo', notes: 'first note' },
      2: { status: 'Solved', notes: 'first note' }, // duplicate note
      3: { status: 'Needed Hint', notes: 'second note' },
      10: { status: 'Re-solve', notes: '  watch overflow  ' },
      11: { status: 'Needed Hint', notes: '' },
      12: { status: 'Needed Hint', notes: '  ' },
      13: { status: 'Solved', notes: 'ladder only' },
      14: { status: 'Solved', notes: '' },
      15: { status: 'Solved', notes: '' },
      16: { status: 'Solved', notes: '' },
      17: { status: 'Solved', notes: '' },
      18: { status: 'Solved', notes: '' },
      19: { status: 'Solved', notes: '' },
      20: { status: 'Todo', notes: 'remember base case' },
      21: { status: 'Todo', notes: '' },
      999: { status: 'Solved', notes: 'unknown id skipped' },
    },
    streakDays: 3,
    lastActiveDate: '2026-12-18',
    theme: 'dark',
  };

  const v2 = store.migrateV1(v1, {
    idToLc,
    isCore: (lc) => coreSet.has(lc),
    today: '2026-12-19',
  });

  // Unknown id and empty Todo skipped
  assert.equal(v2.problems[999], undefined);
  assert.equal(v2.problems[778], undefined);

  // Todo with notes: no attempt, clue kept
  assert.deepEqual(v2.problems[777], {
    attempts: [],
    box: null,
    due: null,
    clue: 'remember base case',
    mistake: '',
  });

  // Duplicate ids for lc=1: Needed Hint > Solved > Todo, unique notes joined with ' · '
  assert.deepEqual(v2.problems[1], {
    attempts: [{ d: '2026-12-18', r: 'hint', legacy: true }],
    box: 0,
    due: '2026-12-20', // k=0 in Needed Hint sorted [1, 30, 200]
    clue: 'first note \u00b7 second note',
    mistake: '',
  });

  // Re-solve -> box 0, due today, r='solution'
  assert.deepEqual(v2.problems[50], {
    attempts: [{ d: '2026-12-18', r: 'solution', legacy: true }],
    box: 0,
    due: '2026-12-19',
    clue: 'watch overflow',
    mistake: '',
  });

  // Non-core Solved -> box 1, due null
  assert.deepEqual(v2.problems[100], {
    attempts: [{ d: '2026-12-18', r: 'alone', legacy: true }],
    box: 1,
    due: null,
    clue: 'ladder only',
    mistake: '',
  });

  // Spread: Needed Hint [1, 30, 200] (k=0,1,2) then core Solved [15, 40, 60, 80, 90, 110] (k=3..8)
  // k=0..4 -> +1 ('2026-12-20'), k=5..8 -> +2 ('2026-12-21')
  assert.equal(v2.problems[1].due, '2026-12-20');
  assert.equal(v2.problems[30].due, '2026-12-20');
  assert.equal(v2.problems[200].due, '2026-12-20');
  assert.equal(v2.problems[15].due, '2026-12-20');
  assert.equal(v2.problems[40].due, '2026-12-20');
  assert.equal(v2.problems[60].due, '2026-12-21');
  assert.equal(v2.problems[80].due, '2026-12-21');
  assert.equal(v2.problems[90].due, '2026-12-21');
  assert.equal(v2.problems[110].due, '2026-12-21');
  assert.equal(v2.problems[15].box, 1);

  // Activity: 3 days ending at lastActiveDate ('2026-12-18'), nothing else from legacy attempts
  assert.deepEqual(v2.activity, {
    '2026-12-16': 1,
    '2026-12-17': 1,
    '2026-12-18': 1,
  });

  // Theme: dark -> system
  assert.equal(v2.settings.theme, 'system');

  // Re-solve priority over Needed Hint & Solved, plus theme light & missing lastActiveDate
  const v2Light = store.migrateV1(
    {
      progress: {
        1: { status: 'Needed Hint', notes: '' },
        2: { status: 'Re-solve', notes: '' },
      },
      streakDays: 0,
      lastActiveDate: null,
      theme: 'light',
    },
    { idToLc, isCore: () => true, today: '2026-12-19' }
  );
  assert.equal(v2Light.problems[1].box, 0);
  assert.equal(v2Light.problems[1].due, '2026-12-19');
  assert.equal(v2Light.problems[1].attempts[0].d, '2026-12-19');
  assert.equal(v2Light.problems[1].attempts[0].r, 'solution');
  assert.deepEqual(v2Light.activity, {});
  assert.equal(v2Light.settings.theme, 'light');
});

test('load migrates v1 when v2 is missing and leaves v1 unchanged', () => {
  const v1Raw = JSON.stringify({
    progress: { 1: { status: 'Solved', notes: 'two sum' } },
    streakDays: 2,
    lastActiveDate: '2026-12-19',
    theme: 'light',
  });

  globalThis.localStorage = makeFakeStorage({ [store.KEY_V1]: v1Raw });
  const ctx = makeCtx([1], '2026-12-19', [[1, 1]]);

  const loaded = store.load(ctx);
  assert.equal(loaded.version, 2);
  assert.equal(loaded.problems[1].box, 1);
  assert.equal(loaded.problems[1].due, '2026-12-20');
  assert.equal(loaded.settings.theme, 'light');
  assert.deepEqual(loaded.activity, { '2026-12-18': 1, '2026-12-19': 1 });

  // v1 key unchanged and v2 not written by load
  assert.equal(globalThis.localStorage.getItem(store.KEY_V1), v1Raw);
  assert.equal(globalThis.localStorage.getItem(store.KEY_V2), null);

  // persist writes v2 and leaves v1 unchanged
  store.persist(loaded);
  assert.equal(globalThis.localStorage.getItem(store.KEY_V1), v1Raw);
  assert.deepEqual(store.load(ctx), loaded);
});

test('load handles empty storage, bad JSON, and persist quota errors', () => {
  const ctx = makeCtx([1], '2026-12-19', [[1, 1]]);

  globalThis.localStorage = makeFakeStorage();
  assert.deepEqual(store.load(ctx), store.emptySave());

  globalThis.localStorage = makeFakeStorage({ [store.KEY_V2]: '{bad json' });
  assert.deepEqual(store.load(ctx), store.emptySave());

  globalThis.localStorage = makeFakeStorage({ [store.KEY_V1]: '{bad json' });
  assert.deepEqual(store.load(ctx), store.emptySave());

  globalThis.localStorage = {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  assert.doesNotThrow(() => store.persist(store.emptySave()));
});

test('logAttempt sequences for core and non-core problems and activity counts', () => {
  const save = store.emptySave();
  const isCore = (lc) => lc === 1;

  // Core: alone x3 -> boxes 1, 2, 3 with due +3, +7, +21
  const r1 = store.logAttempt(
    save,
    1,
    { result: 'alone', minutes: 15, clue: 'complement map', mistake: '', mode: 'new' },
    { isCore, today: '2026-12-01' }
  );
  assert.deepEqual(r1, { box: 1, due: '2026-12-04' });

  const r2 = store.logAttempt(save, 1, { result: 'alone' }, { isCore, today: '2026-12-04' });
  assert.deepEqual(r2, { box: 2, due: '2026-12-11' });

  const r3 = store.logAttempt(save, 1, { result: 'alone' }, { isCore, today: '2026-12-11' });
  assert.deepEqual(r3, { box: 3, due: '2027-01-01' });

  // Existing clue preserved when later attempt omits clue
  assert.equal(save.problems[1].clue, 'complement map');

  // slow keeps the box
  const rSlow = store.logAttempt(save, 1, { result: 'slow' }, { isCore, today: '2027-01-01' });
  assert.deepEqual(rSlow, { box: 3, due: '2027-01-22' });

  // hint resets to box 0 and +1
  const rHint = store.logAttempt(save, 1, { result: 'hint' }, { isCore, today: '2027-01-22' });
  assert.deepEqual(rHint, { box: 0, due: '2027-01-23' });

  // slow on first attempt gives box 0
  const rFirstSlow = store.logAttempt(save, 2, { result: 'slow' }, { isCore: () => true, today: '2026-12-19' });
  assert.deepEqual(rFirstSlow, { box: 0, due: '2026-12-20' });

  // non-core alone gives due null
  const rNonCore = store.logAttempt(save, 1480, { result: 'alone' }, { isCore, today: '2026-12-19' });
  assert.deepEqual(rNonCore, { box: 1, due: null });

  // non-core hint then alone gives due null
  const rNcHint = store.logAttempt(save, 1481, { result: 'hint' }, { isCore, today: '2026-12-19' });
  assert.deepEqual(rNcHint, { box: 0, due: '2026-12-20' });
  const rNcAlone = store.logAttempt(save, 1481, { result: 'alone' }, { isCore, today: '2026-12-20' });
  assert.deepEqual(rNcAlone, { box: 1, due: null });

  // Activity counts accumulated per day (lc 2 + lc 1480 + lc 1481 hint on 12-19)
  assert.equal(save.activity['2026-12-19'], 3);
  assert.equal(save.activity['2026-12-01'], 1);
  assert.equal(save.activity['2026-12-20'], 1);

  // Box caps at 5 (+120 days) and solution resets to box 0 (+1 day)
  const capSave = store.emptySave();
  let last;
  for (let i = 0; i < 6; i += 1) {
    last = store.logAttempt(capSave, 1, { result: 'alone' }, { isCore: () => true, today: '2026-12-01' });
  }
  assert.deepEqual(last, { box: 5, due: store.addDays('2026-12-01', 120) });
  const rSol = store.logAttempt(capSave, 1, { result: 'solution' }, { isCore: () => true, today: '2026-12-02' });
  assert.deepEqual(rSol, { box: 0, due: '2026-12-03' });
});

test('statusOf returns new, learning, due, and known accurately', () => {
  const save = store.emptySave();
  const core = (lc) => lc === 1 || lc === 2;

  // Missing or empty attempts -> new
  assert.equal(store.statusOf(save, 1, '2026-12-19'), 'new');
  save.problems[9] = { attempts: [], box: null, due: null, clue: 'note', mistake: '' };
  assert.equal(store.statusOf(save, 9, '2026-12-19'), 'new');

  // Core box 1..2 before due -> learning; on/after due -> due
  store.logAttempt(save, 1, { result: 'alone' }, { isCore: core, today: '2026-12-19' });
  assert.equal(store.statusOf(save, 1, '2026-12-19'), 'learning');
  assert.equal(store.statusOf(save, 1, '2026-12-21'), 'learning');
  assert.equal(store.statusOf(save, 1, '2026-12-22'), 'due');
  assert.equal(store.statusOf(save, 1, '2026-12-25'), 'due');

  // Core box 3 before due -> known; once due -> due
  store.logAttempt(save, 2, { result: 'alone' }, { isCore: core, today: '2026-12-01' });
  store.logAttempt(save, 2, { result: 'alone' }, { isCore: core, today: '2026-12-04' });
  store.logAttempt(save, 2, { result: 'alone' }, { isCore: core, today: '2026-12-11' }); // box 3, due 2027-01-01
  assert.equal(store.statusOf(save, 2, '2026-12-19'), 'known');
  assert.equal(store.statusOf(save, 2, '2027-01-01'), 'due');

  // Non-core solved alone (due null with attempts) -> known
  store.logAttempt(save, 1480, { result: 'alone' }, { isCore: core, today: '2026-12-19' });
  assert.equal(store.statusOf(save, 1480, '2026-12-19'), 'known');
});

test('progressOf returns new, done, and known regardless of due date', () => {
  const save = store.emptySave();
  const isCore = (lc) => lc >= 1 && lc <= 3;
  const log = (lc, result, today) => (
    store.logAttempt(save, lc, { result }, { isCore, today })
  );

  assert.equal(store.progressOf(save, 1), 'new');
  save.problems[9] = {
    attempts: [], box: null, due: null, clue: 'note', mistake: '',
  };
  assert.equal(store.progressOf(save, 9), 'new');

  log(1, 'hint', '2026-12-19');
  assert.equal(store.progressOf(save, 1), 'done');
  log(2, 'alone', '2026-12-19');
  assert.equal(store.progressOf(save, 2), 'done');

  log(3, 'alone', '2026-11-18');
  log(3, 'alone', '2026-11-21');
  log(3, 'alone', '2026-11-28');
  assert.equal(save.problems[3].box, 3);
  assert.equal(save.problems[3].due, '2026-12-19');
  assert.equal(store.statusOf(save, 3, '2026-12-19'), 'due');
  assert.equal(store.progressOf(save, 3), 'known');

  log(1480, 'alone', '2026-12-19');
  assert.equal(store.progressOf(save, 1480), 'known');
});

test('solvedOf counts a problem once it is marked solved, even with a hint', () => {
  const save = store.emptySave();
  const isCore = (lc) => lc >= 1 && lc <= 3;
  const log = (lc, result, today) => (
    store.logAttempt(save, lc, { result }, { isCore, today })
  );

  assert.equal(store.solvedOf(save, 1), 'new');
  log(1, 'solution', '2026-12-18');
  assert.equal(store.solvedOf(save, 1), 'tried');
  log(1, 'alone', '2026-12-19');
  assert.equal(store.solvedOf(save, 1), 'solved');
  log(1, 'solution', '2026-12-22');
  assert.equal(store.solvedOf(save, 1), 'solved');

  log(2, 'slow', '2026-12-19');
  assert.equal(store.solvedOf(save, 2), 'solved');
  log(3, 'hint', '2026-12-19');
  assert.equal(store.solvedOf(save, 3), 'solved');
  log(4, 'solution', '2026-12-19');
  assert.equal(store.solvedOf(save, 4), 'tried');
});

test('parseImport keeps pathFirst only when it is true or false', () => {
  const ctx = makeCtx([1], '2026-12-19', [[1, 1]]);
  const parse = (settings) => (
    store.parseImport({ version: 2, problems: {}, settings }, ctx).settings
  );
  assert.equal(parse({ pathFirst: false }).pathFirst, false);
  assert.equal(parse({ pathFirst: true }).pathFirst, true);
  assert.equal('pathFirst' in parse({ pathFirst: 'no' }), false);
});

test('dueLcs sorts by due asc, then box asc, then numeric lc asc', () => {
  const save = store.emptySave();
  save.problems = {
    100: { attempts: [{ d: '2026-12-10', r: 'alone' }], box: 1, due: '2026-12-18', clue: '', mistake: '' },
    20: { attempts: [{ d: '2026-12-10', r: 'hint' }], box: 0, due: '2026-12-18', clue: '', mistake: '' },
    5: { attempts: [{ d: '2026-12-10', r: 'hint' }], box: 0, due: '2026-12-18', clue: '', mistake: '' },
    3: { attempts: [{ d: '2026-12-01', r: 'alone' }], box: 2, due: '2026-12-17', clue: '', mistake: '' },
    77: { attempts: [{ d: '2026-12-19', r: 'alone' }], box: 0, due: '2026-12-19', clue: '', mistake: '' },
    88: { attempts: [{ d: '2026-12-19', r: 'alone' }], box: 0, due: '2026-12-20', clue: '', mistake: '' },
    99: { attempts: [{ d: '2026-12-19', r: 'alone' }], box: 1, due: null, clue: '', mistake: '' },
  };

  assert.deepEqual(store.dueLcs(save, '2026-12-19'), [3, 5, 20, 100, 77]);
});

test('streak handles ending today, ending yesterday, and broken by a gap', () => {
  // Empty
  assert.equal(store.streak(store.emptySave(), '2026-12-19'), 0);

  // Ending today across month boundary
  const sToday = store.emptySave();
  sToday.activity = {
    '2026-11-29': 1,
    '2026-11-30': 2,
    '2026-12-01': 1,
    '2026-12-02': 3,
  };
  assert.equal(store.streak(sToday, '2026-12-02'), 4);

  // Ending yesterday (today has none yet)
  assert.equal(store.streak(sToday, '2026-12-03'), 4);

  // Broken by a gap (neither today nor yesterday active)
  assert.equal(store.streak(sToday, '2026-12-04'), 0);

  // Broken by an earlier gap
  const sGap = store.emptySave();
  sGap.activity = {
    '2026-12-15': 2,
    '2026-12-16': 1,
    // gap on 12-17
    '2026-12-18': 1,
    '2026-12-19': 2,
  };
  assert.equal(store.streak(sGap, '2026-12-19'), 2);
});

test('parseImport accepts v1 and v2 and throws on garbage', () => {
  const ctx = makeCtx([1], '2026-12-19', [[1, 1]]);

  const fromV1 = store.parseImport(
    {
      progress: { 1: { status: 'Solved', notes: 'map' } },
      streakDays: 2,
      lastActiveDate: '2026-12-19',
      theme: 'light',
    },
    ctx
  );
  assert.equal(fromV1.version, 2);
  assert.equal(fromV1.problems[1].box, 1);
  assert.equal(fromV1.problems[1].due, '2026-12-20');
  assert.equal(fromV1.settings.theme, 'light');

  const v2Input = store.emptySave();
  store.logAttempt(v2Input, 1, { result: 'alone', clue: 'hash' }, ctx);
  const fromV2 = store.parseImport(v2Input, ctx);
  assert.deepEqual(fromV2, v2Input);
  assert.notEqual(fromV2, v2Input);

  const badInputs = [
    null,
    undefined,
    'not a save',
    '{}',
    123,
    [],
    {},
    { version: 1 },
    { version: 2 },
    { version: 2, problems: null },
    { version: 2, problems: [] },
    { version: 2, problems: { 1: 'bad' } },
    { version: 3, problems: {} },
    { progress: null },
    { progress: [] },
    { version: 99, progress: {} },
  ];
  for (const bad of badInputs) {
    assert.throws(() => store.parseImport(bad, ctx), Error);
  }
});

test('parseImport ignores legacy today/newPerDay/coldBand and validates new v2 fields', () => {
  const ctx = makeCtx([1], '2026-12-19', [[1, 1]]);
  const legacy = {
    version: 2,
    problems: {},
    settings: { theme: 'dark', newPerDay: 4, coldBand: [1300, 1700], minutes: 120, interviewDate: '2027-01-15' },
    today: { date: '2026-12-19', newLcs: [1], coldLc: 1480 },
  };
  const norm = store.parseImport(legacy, ctx);
  assert.equal('today' in norm, false);
  assert.deepEqual(norm.settings, { theme: 'dark', minutes: 120, interviewDate: '2027-01-15' });

  // Out-of-bounds and invalid new fields fall back to defaults
  const messyHist = Array.from({ length: 190 }, (_, i) => [store.addDays('2026-01-01', i), 1500 + i]);
  messyHist.push(['bad-date', 1600], ['2026-12-19', 'NaN']);
  const messyDrills = Array.from({ length: 2005 }, (_, i) => ({
    d: '2026-12-19', lc: 1000 + i, g: 'Trees', ok: i % 2 === 0,
  }));
  messyDrills.push({ d: 'bad', lc: 1 }, { d: '2026-12-19', lc: 'bad' });
  const planInput = { date: '2026-12-19', items: [{ key: 'quiz', kind: 'quiz', est: 4, done: false }], extra: [] };

  const cleaned = store.parseImport({
    version: 2,
    problems: {},
    settings: { minutes: 15, interviewDate: '2026-02-30' },
    rating: { r: 4000, n: -1, hist: messyHist },
    drills: messyDrills,
    seen: [10, 'bad', 10, 20, NaN],
    plan: planInput,
  }, ctx);

  assert.equal(cleaned.settings.minutes, 180);
  assert.equal(cleaned.settings.interviewDate, null);
  assert.equal(cleaned.rating.r, 3200);
  assert.equal(cleaned.rating.n, 0);
  assert.equal(cleaned.rating.hist.length, 180);
  assert.equal(cleaned.rating.hist[0][0], store.addDays('2026-01-01', 10));
  assert.equal(cleaned.drills.length, 2000);
  assert.equal(cleaned.drills[0].lc, 1005);
  assert.deepEqual(cleaned.seen, [10, 20]);
  assert.deepEqual(cleaned.plan, planInput);
  planInput.items[0].done = true;
  assert.equal(cleaned.plan.items[0].done, false);

  const badPlan = store.parseImport({
    version: 2,
    problems: {},
    plan: { date: 'not-iso', items: [] },
  }, ctx);
  assert.equal(badPlan.plan, null);
});

test('logAttempt copies guess and guessOk when given', () => {
  const save = store.emptySave();
  const ctx = makeCtx([], '2026-12-19');
  store.logAttempt(save, 1480, { result: 'alone', mode: 'cold', guess: 'Arrays & Hashing', guessOk: true }, ctx);
  store.logAttempt(save, 1481, { result: 'hint', mode: 'cold', guess: 'Trees', guessOk: false }, ctx);
  store.logAttempt(save, 1482, { result: 'slow', mode: 'cold', guess: null, guessOk: null }, ctx);

  assert.equal(save.problems[1480].attempts[0].g, 'Arrays & Hashing');
  assert.equal(save.problems[1480].attempts[0].gok, true);
  assert.equal(save.problems[1481].attempts[0].g, 'Trees');
  assert.equal(save.problems[1481].attempts[0].gok, false);
  assert.equal('g' in save.problems[1482].attempts[0], false);
  assert.equal('gok' in save.problems[1482].attempts[0], false);
});

test('expectedScore and rateUnseen update rating, K tiers, clamps, and 180-day hist', () => {
  assert.equal(store.expectedScore(1500, 1500), 0.5);
  const save = store.emptySave();
  const res1 = store.rateUnseen(save, 1500, 'alone', '2026-12-10');
  assert.deepEqual(res1, { before: 1500, after: 1532 });
  assert.equal(save.rating.n, 1);
  assert.deepEqual(save.rating.hist, [['2026-12-10', 1532]]);

  // Same-day second rating replaces today's hist entry
  const res2 = store.rateUnseen(save, 1532, 'alone', '2026-12-10');
  assert.deepEqual(res2, { before: 1532, after: 1564 });
  assert.equal(save.rating.n, 2);
  assert.deepEqual(save.rating.hist, [['2026-12-10', 1564]]);

  // K=40 at n=5, K=24 at n=20
  save.rating = { r: 1500, n: 5, hist: [] };
  assert.deepEqual(store.rateUnseen(save, 1500, 'alone', '2026-12-11'), { before: 1500, after: 1520 });
  save.rating = { r: 1500, n: 20, hist: [] };
  assert.deepEqual(store.rateUnseen(save, 1500, 'alone', '2026-12-12'), { before: 1500, after: 1512 });

  // Clamp 800..3200 and cap hist at 180
  save.rating = { r: 805, n: 0, hist: [] };
  for (let i = 0; i < 185; i += 1) {
    store.rateUnseen(save, 1500, 'solution', store.addDays('2026-01-01', i));
  }
  assert.equal(save.rating.r, 800);
  assert.equal(save.rating.hist.length, 180);
  assert.equal(save.rating.hist[0][0], store.addDays('2026-01-01', 5));
});

test('recordDrill and markSeen track drills, activity, cap at 2000, and deduplicate seen', () => {
  const save = store.emptySave();
  store.recordDrill(save, { lc: 1480, guess: 'Arrays & Hashing', ok: true }, '2026-12-19');
  store.recordDrill(save, { lc: 1481, ok: false }, '2026-12-19');
  assert.deepEqual(save.drills, [
    { d: '2026-12-19', lc: 1480, g: 'Arrays & Hashing', ok: true },
    { d: '2026-12-19', lc: 1481, g: null, ok: false },
  ]);
  assert.equal(save.activity['2026-12-19'], 2);

  for (let i = 0; i < 2005; i += 1) {
    store.recordDrill(save, { lc: 2000 + i, guess: 'Trees', ok: true }, '2026-12-20');
  }
  assert.equal(save.drills.length, 2000);
  assert.equal(save.drills[0].lc, 2005);

  store.markSeen(save, 1480);
  store.markSeen(save, '1480');
  store.markSeen(save, 1481);
  store.markSeen(save, 'bad');
  assert.deepEqual(save.seen, [1480, 1481]);
});

test('recordQuiz updates quiz stats and caps quizHistory at 200 newest-last', () => {
  const save = store.emptySave();
  store.recordQuiz(save, 1, true, '2026-12-18');
  store.recordQuiz(save, 1, false, '2026-12-19');
  assert.deepEqual(save.quiz[1], { right: 1, wrong: 1, last: '2026-12-19' });

  for (let i = 0; i < 205; i += 1) {
    store.recordQuiz(save, 2, i % 2 === 0, store.addDays('2026-01-01', i));
  }
  assert.equal(save.quizHistory.length, 200);
  // 2 prior + 205 = 207 total; oldest 7 dropped, so first remaining is i=5 ('2026-01-06')
  assert.deepEqual(save.quizHistory[0], { d: '2026-01-06', ok: false });
  assert.deepEqual(save.quizHistory[199], {
    d: store.addDays('2026-01-01', 204),
    ok: true,
  });
});

