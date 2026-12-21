const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function makeFakeStorage() {
  const data = new Map();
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
require(path.resolve(__dirname, '..', 'docs', 'plan.js'));

const store = globalThis.window.DSA.store;
const plan = globalThis.window.DSA.plan;

const TOPIC_DEFS = [
  {
    name: 'Arrays & Hashing',
    core: [1, 2, 3],
    extra: [4],
    rated: [
      [101, 1490, 'E'],
      [102, 1500, 'M'],
      [103, 1510, 'M'],
      [104, 1800, 'M'],
      [105, 1810, 'M'],
      [106, 1820, 'H'],
    ],
  },
  {
    name: 'Two Pointers',
    core: [11, 12, 13],
    extra: [14],
    rated: [
      [201, 1420, 'E'],
      [202, 1460, 'M'],
      [203, 1520, 'M'],
      [204, 1560, 'M'],
      [205, 1620, 'M'],
      [206, 1720, 'H'],
    ],
  },
  {
    name: 'Sliding Window',
    core: [21, 22, 23],
    extra: [24],
    rated: [
      [301, 1320, 'E'],
      [302, 1470, 'M'],
      [303, 1540, 'M'],
      [304, 1610, 'M'],
      [305, 1680, 'M'],
      [306, 1880, 'H'],
    ],
  },
  {
    name: 'Trees',
    core: [31, 32, 33],
    extra: [34],
    rated: [
      [401, 1380, 'E'],
      [402, 1495, 'M'],
      [403, 1550, 'M'],
      [404, 1650, 'M'],
      [405, 1780, 'M'],
      [406, 2050, 'H'],
    ],
  },
];

function estimateElo(elo, level) {
  if (elo != null) return elo;
  if (level === 'E') return 1300;
  if (level === 'M') return 1650;
  if (level === 'H') return 2050;
  return 1650;
}

function makeCatalogEntry({ lc, title, slug, level, elo, core, topic, pattern }) {
  return {
    lc,
    title,
    url: `https://leetcode.com/problems/${slug}/`,
    level,
    elo,
    est: estimateElo(elo, level),
    core,
    topic,
    topics: [topic],
    pattern,
    when: core ? 'When matching pattern' : null,
    idea: core ? 'Core pattern idea' : null,
    summary: core ? `Summary for ${title}` : null,
    followUp: null,
  };
}

function buildFixture() {
  const catalog = new Map();
  const coreOrder = [];
  const topics = [];

  TOPIC_DEFS.forEach((def, ti) => {
    const patternName = `${def.name} Pattern`;
    topics.push({
      name: def.name,
      patterns: [
        {
          name: patternName,
          when: 'When matching pattern',
          idea: 'Core pattern idea',
          core: def.core.slice(),
          extra: def.extra.slice(),
        },
      ],
    });

    def.core.forEach((lc) => {
      coreOrder.push(lc);
      catalog.set(lc, makeCatalogEntry({
        lc,
        title: `Core ${lc}`,
        slug: `core-${lc}`,
        level: 'M',
        elo: null,
        core: { topicIdx: ti, patternIdx: 0, extra: false },
        topic: def.name,
        pattern: patternName,
      }));
    });

    def.extra.forEach((lc) => {
      catalog.set(lc, makeCatalogEntry({
        lc,
        title: `Extra ${lc}`,
        slug: `extra-${lc}`,
        level: 'M',
        elo: null,
        core: { topicIdx: ti, patternIdx: 0, extra: true },
        topic: def.name,
        pattern: patternName,
      }));
    });

    def.rated.forEach(([lc, elo, level]) => {
      catalog.set(lc, makeCatalogEntry({
        lc,
        title: `Rated ${lc}`,
        slug: `rated-${lc}`,
        level: null,
        elo,
        core: null,
        topic: def.name,
        pattern: patternName,
      }));
    });
  });

  // Unrated non-core entry (41 entries total)
  catalog.set(499, makeCatalogEntry({
    lc: 499,
    title: 'Classic Unrated 499',
    slug: 'classic-unrated-499',
    level: null,
    elo: null,
    core: null,
    topic: 'Trees',
    pattern: 'Trees Pattern',
  }));

  return { catalog, coreOrder, topics };
}

function makeCtx(save, today = '2026-12-19', fixture = buildFixture()) {
  // Most tests cover the mixed plan; Path first has its own tests.
  if (save.settings.pathFirst === undefined) save.settings.pathFirst = false;
  return {
    save,
    catalog: fixture.catalog,
    coreOrder: fixture.coreOrder,
    topics: fixture.topics,
    today,
  };
}

function logCore(save, lcs, day = '2026-12-10', result = 'alone', mode = 'new') {
  const coreSet = new Set(TOPIC_DEFS.flatMap((d) => [...d.core, ...d.extra]));
  const isCore = (lc) => coreSet.has(lc);
  for (const lc of lcs) {
    store.logAttempt(save, lc, { result, mode }, { isCore, today: day });
  }
}

test('exposes exact section 2 API on window.DSA.plan and stays pure', () => {
  assert.deepEqual(Object.keys(plan).sort(), [
    'addNew',
    'addUnseen',
    'aim',
    'build',
    'markDone',
    'nextItem',
    'pickDrill',
    'pickMock',
    'pickUnseen',
    'rebuild',
    'stats',
    'target',
    'totalMinutes',
  ].sort());

  const save = store.emptySave();
  const ctx = makeCtx(save);
  const snap = JSON.stringify(save);
  plan.stats(ctx);
  plan.build(ctx);
  plan.pickUnseen(ctx, { target: 1500, seed: 'pure-test' });
  plan.pickDrill(ctx, 3, 'pure-drill');
  plan.pickMock(ctx, 'pure-mock');
  assert.equal(JSON.stringify(save), snap);
});

test('phase transitions by coverage and by interviewDate', () => {
  const today = '2026-12-19';
  const base = store.emptySave();
  assert.equal(plan.build(makeCtx(base, today)).phase, 'learn');

  // Past interview date acts as no date
  base.settings.interviewDate = '2026-12-10';
  assert.equal(plan.build(makeCtx(base, today)).phase, 'learn');

  // Coverage >= 0.5 (6 of 12 core) -> sharpen with coverage note
  const covSave = store.emptySave();
  logCore(covSave, [1, 2, 3, 11, 12, 13], '2026-12-10');
  const covPlan = plan.build(makeCtx(covSave, today));
  assert.equal(covPlan.phase, 'sharpen');
  assert.ok(covPlan.notes.includes('Half the path done: more unseen problems from now on.'));

  // By date: <= 28 sharpen, <= 7 final, <= 1 rest
  const s28 = store.emptySave();
  s28.settings.interviewDate = store.addDays(today, 28);
  assert.equal(plan.build(makeCtx(s28, today)).phase, 'sharpen');

  const s7 = store.emptySave();
  s7.settings.interviewDate = store.addDays(today, 7);
  assert.equal(plan.build(makeCtx(s7, today)).phase, 'final');

  const s1 = store.emptySave();
  s1.settings.interviewDate = store.addDays(today, 1);
  assert.equal(plan.build(makeCtx(s1, today)).phase, 'rest');

  const s0 = store.emptySave();
  s0.settings.interviewDate = today;
  assert.equal(plan.build(makeCtx(s0, today)).phase, 'rest');
});

test('120 min learn order quiz, drill, unseen, re-solves, new and total <= 130', () => {
  const today = '2026-12-19';
  const save = store.emptySave();
  save.settings.minutes = 120;
  // Make 2 problems due today (logged with hint on 12-18 -> due 12-19)
  logCore(save, [1, 2], '2026-12-18', 'hint', 'new');

  const p = plan.build(makeCtx(save, today));
  assert.equal(p.phase, 'learn');
  assert.deepEqual(
    p.items.map((it) => it.kind),
    ['quiz', 'drill', 'unseen', 'resolve', 'resolve', 'new']
  );
  assert.ok(plan.totalMinutes(p) <= 130);

  // Without due items: still starts quiz, drill, unseen and fits <= 130
  const fresh = store.emptySave();
  fresh.settings.minutes = 120;
  const pFresh = plan.build(makeCtx(fresh, today));
  assert.deepEqual(
    pFresh.items.map((it) => it.kind),
    ['quiz', 'drill', 'unseen', 'new', 'unseen']
  );
  assert.ok(plan.totalMinutes(pFresh) <= 130);
});

test('120 min sharpen gives 2 unseen, final has no new, rest gives quiz, 2-drill, 1 speed unseen', () => {
  const today = '2026-12-19';

  const sharpen = store.emptySave();
  sharpen.settings.minutes = 120;
  sharpen.settings.interviewDate = store.addDays(today, 20);
  const pSharpen = plan.build(makeCtx(sharpen, today));
  assert.equal(pSharpen.phase, 'sharpen');
  assert.equal(pSharpen.items.filter((i) => i.kind === 'unseen').length, 2);

  const finalSave = store.emptySave();
  finalSave.settings.minutes = 180;
  finalSave.settings.interviewDate = store.addDays(today, 5);
  const pFinal = plan.build(makeCtx(finalSave, today));
  assert.equal(pFinal.phase, 'final');
  assert.equal(pFinal.items.filter((i) => i.kind === 'new').length, 0);
  assert.ok(pFinal.notes.includes('Interview in 5 days: unseen problems and mocks only.'));

  const restSave = store.emptySave();
  restSave.settings.minutes = 180;
  restSave.settings.interviewDate = store.addDays(today, 1);
  const pRest = plan.build(makeCtx(restSave, today));
  assert.equal(pRest.phase, 'rest');
  assert.equal(pRest.items.length, 3);
  assert.equal(pRest.items[0].kind, 'quiz');
  assert.equal(pRest.items[1].kind, 'drill');
  assert.equal(pRest.items[1].count, 2);
  assert.equal(pRest.items[2].kind, 'unseen');
  assert.equal(pRest.items[2].slot, 'speed');
  assert.ok(pRest.notes.includes('Interview tomorrow: a light day. Rest well.'));
});

test('a busy day gives re-solves half the day and keeps one new; retention < 0.6 drops one new', () => {
  const today = '2026-12-19';

  // 10 due at 180 min: 63 min fits 4 full, 6 left over (> 5), so the
  // budget grows to 90 min: 6 full, 4 waiting; new keeps its 1 a day
  const waitSave = store.emptySave();
  logCore(waitSave, [1, 2, 3, 11, 12, 13, 21, 22, 23, 31], '2026-12-18', 'hint', 'new');
  // Put lastMock recent so mockDay does not shadow Note 3
  store.logAttempt(waitSave, 101, { result: 'alone', mode: 'mock' }, { isCore: () => false, today: '2026-12-18' });

  const pWait = plan.build(makeCtx(waitSave, today));
  assert.equal(pWait.items.filter((i) => i.kind === 'resolve').length, 6);
  assert.equal(pWait.items.filter((i) => i.kind === 'new').length, 1);
  assert.equal(pWait.extra.filter((i) => i.kind === 'resolve').length, 2);
  assert.ok(pWait.notes.includes('More re-solve time today: 10 are due.'));

  // Retention < 0.6: 1 failed recent review -> 2.1 / 4 = 0.525 < 0.6 -> cap drops by 1 (180 min learn: 3 -> 2)
  const retSave = store.emptySave();
  store.logAttempt(retSave, 1, { result: 'hint', mode: 'review' }, { isCore: () => true, today: '2026-12-15' });
  const pRet = plan.build(makeCtx(retSave, today));
  assert.equal(pRet.items.filter((i) => i.kind === 'new').length, 2);
  assert.ok(pRet.notes.includes('One fewer new problem: recent re-solves needed help.'));
});

test('an interview date sets a minimum number of new problems a day', () => {
  const today = '2026-12-19';
  const save = store.emptySave();
  const left = plan.stats(makeCtx(save, today)).coreLeft;
  const daysLeft = 7 + Math.ceil(left / 3);
  save.settings.interviewDate = store.addDays(today, daysLeft);
  const p = plan.build(makeCtx(save, today));
  const pace = Math.min(4, Math.ceil(left / (daysLeft - 7)));
  const newCount = p.items.filter((i) => i.kind === 'new').length;
  assert.ok(newCount >= Math.min(pace, left), `${newCount} < ${pace}`);
});

test('path first fills the day with new core problems, no unseen problems', () => {
  const save = store.emptySave();
  save.settings.minutes = 120;
  save.settings.pathFirst = true;
  const p = plan.build(makeCtx(save, '2026-12-19'));
  assert.equal(p.pathFirst, true);
  assert.deepEqual(
    p.items.map((it) => it.kind),
    ['quiz', 'drill', 'new', 'new', 'new']
  );
  assert.deepEqual(
    p.items.filter((it) => it.kind === 'new').map((it) => it.lc),
    [1, 2, 3]
  );
  assert.deepEqual([p.extra[0].kind, p.extra[0].lc], ['new', 11]);
  assert.match(p.notes[0], /^Path first: .*\(12 left\)/);
  assert.ok(plan.totalMinutes(p) <= 130);

  const added = plan.addNew(makeCtx(save, '2026-12-19'), p);
  assert.deepEqual([added.key, added.lc], ['n-12', 12]);
});

test('path first keeps re-solves to a third of the day', () => {
  const save = store.emptySave();
  save.settings.pathFirst = true;
  // 10 due at 180 min: 63 min fits 4 full re-solves; the other 6 wait
  // instead of taking half the day, so three new problems still fit.
  logCore(save, [1, 2, 3, 11, 12, 13, 21, 22, 23, 31], '2026-12-18', 'hint', 'new');
  const p = plan.build(makeCtx(save, '2026-12-19'));
  assert.equal(p.items.filter((i) => i.kind === 'resolve').length, 4);
  assert.equal(p.items.filter((i) => i.kind === 'new').length, 3);
  assert.ok(p.notes.includes(
    'Re-solves take at most a third of your day. ' +
    '6 more are due and wait in Problems under Due.'
  ));
});

test('path first starts a new pattern on a day with three new problems', () => {
  const save = store.emptySave();
  save.settings.minutes = 120;
  save.settings.pathFirst = true;
  // Arrays & Hashing and Two Pointers are begun. 2, 3 and 12 would all
  // continue them, so 12 makes way for 21 and is next under If you have time.
  logCore(save, [1, 11], '2026-12-18');
  const p = plan.build(makeCtx(save, '2026-12-19'));
  assert.deepEqual(
    p.items.filter((it) => it.kind === 'new').map((it) => it.lc),
    [2, 3, 21]
  );
  assert.deepEqual([p.extra[0].kind, p.extra[0].lc], ['new', 12]);

  // Two new problems keep the path order.
  save.settings.minutes = 90;
  const short = plan.build(makeCtx(save, '2026-12-19'));
  assert.deepEqual(
    short.items.filter((it) => it.kind === 'new').map((it) => it.lc),
    [2, 3]
  );
});

test('path first is on by default, skips mocks, and ends with the core path', () => {
  const today = '2026-12-19';
  const fixture = buildFixture();
  const save = store.emptySave();
  save.settings.minutes = 120;
  const ctx = {
    save,
    catalog: fixture.catalog,
    coreOrder: fixture.coreOrder,
    topics: fixture.topics,
    today,
  };
  assert.equal(plan.build(ctx).pathFirst, true);

  // Four unlocked topics with one core problem left: no mock yet.
  logCore(save, [1, 2, 3, 11, 12, 13, 21, 22, 23, 31, 32, 34], '2026-12-10');
  assert.equal(plan.stats(ctx).unlocked.size, 4);
  const onePathLeft = plan.build(ctx);
  assert.equal(onePathLeft.pathFirst, true);
  assert.equal(onePathLeft.items.some((i) => i.kind === 'mock'), false);
  save.settings.pathFirst = false;
  assert.equal(plan.build(ctx).items.some((i) => i.kind === 'mock'), true);

  save.settings.pathFirst = true;
  logCore(save, [33], '2026-12-10');
  assert.equal(plan.build(ctx).pathFirst, false);
});

test('rebuild keeps started items and plans the time left', () => {
  const today = '2026-12-19';
  const save = store.emptySave();
  save.settings.minutes = 120;
  save.settings.pathFirst = false;
  const ctx = makeCtx(save, today);
  const old = plan.build(ctx);
  old.items.find((it) => it.key === 'quiz').done = true;
  Object.assign(old.items.find((it) => it.key === 'u1'), { done: true, lc: 101 });

  save.settings.pathFirst = true;
  const next = plan.rebuild(ctx, old, null);
  assert.equal(next.pathFirst, true);
  assert.deepEqual(
    next.items.map((it) => it.key),
    ['quiz', 'u1', 'drill', 'n-1', 'n-2']
  );

  // An item with a session open stays, and its problem is not listed twice.
  const kept = plan.rebuild(ctx, old, 'n-1');
  assert.deepEqual(
    kept.items.filter((it) => it.lc === 1).map((it) => it.key),
    ['n-1']
  );
});

test('mock day triggers with 4 unlocked topics and after 7 days, not before', () => {
  const today = '2026-12-19';

  // Only 3 unlocked topics (topic 0 default + topics 1 & 2 via 3 core each) -> no mock
  const s3 = store.emptySave();
  logCore(s3, [1, 2, 3, 11, 12, 13, 21, 22, 23], '2026-12-10');
  // Wait: coverage is 9/12, sharpen phase, still < 4 unlocked topics
  assert.equal(plan.stats(makeCtx(s3, today)).unlocked.size, 3);
  assert.equal(plan.build(makeCtx(s3, today)).items.some((i) => i.kind === 'mock'), false);

  // Unlock topic 3 -> 4 unlocked topics, no prior mock -> mock day
  const s4 = store.emptySave();
  logCore(s4, [1, 2, 3, 11, 12, 13, 21, 22, 23, 31, 32, 33], '2026-12-10');
  assert.equal(plan.stats(makeCtx(s4, today)).unlocked.size, 4);
  const pFirst = plan.build(makeCtx(s4, today));
  assert.equal(pFirst.items.some((i) => i.kind === 'mock'), true);
  assert.ok(pFirst.notes.includes('First mock interview today.'));

  // Mock 6 days ago -> not yet
  const s6 = store.emptySave();
  logCore(s6, [1, 2, 3, 11, 12, 13, 21, 22, 23, 31, 32, 33], '2026-12-10');
  store.logAttempt(s6, 101, { result: 'alone', mode: 'mock' }, { isCore: () => false, today: store.addDays(today, -6) });
  assert.equal(plan.build(makeCtx(s6, today)).items.some((i) => i.kind === 'mock'), false);

  // Mock 7 days ago -> mock day again
  const s7 = store.emptySave();
  logCore(s7, [1, 2, 3, 11, 12, 13, 21, 22, 23, 31, 32, 33], '2026-12-10');
  store.logAttempt(s7, 101, { result: 'alone', mode: 'mock' }, { isCore: () => false, today: store.addDays(today, -7) });
  const pAgain = plan.build(makeCtx(s7, today));
  assert.equal(pAgain.items.some((i) => i.kind === 'mock'), true);
  assert.ok(pAgain.notes.includes('Mock interview today: the last one was 7 days ago.'));
});

test('pickUnseen filters excluded/core/attempted/seen/drilled, stays unlocked, is deterministic, and favours target', () => {
  const today = '2026-12-19';
  const fixture = buildFixture();
  const save = store.emptySave();

  // Only topic 0 ('Arrays & Hashing') is unlocked initially
  // Attempt 101, mark 102 seen, drill 103, exclude 104, put 105 in today's plan
  store.logAttempt(save, 101, { result: 'alone', mode: 'cold' }, { isCore: () => false, today });
  store.markSeen(save, 102);
  store.recordDrill(save, { lc: 103, guess: 'Arrays & Hashing', ok: true }, today);
  save.plan = {
    date: today,
    minutes: 180,
    phase: 'learn',
    notes: [],
    items: [{ key: 'u1', kind: 'unseen', slot: 'level', lc: 105, target: 1450, skipped: [], est: 40, done: false }],
    extra: [],
  };

  const ctx = makeCtx(save, today, fixture);
  const picked = plan.pickUnseen(ctx, { target: 1500, exclude: [104], seed: 'stable-seed' });
  assert.equal(picked, 106); // Only 106 remains in unlocked topic 0 within +-400
  assert.equal(plan.pickUnseen(ctx, { target: 1500, exclude: [104], seed: 'stable-seed' }), picked);

  // Exclude 106 too -> falls back to locked topics within +-400, still never returns core or unrated 499
  const fallback = plan.pickUnseen(ctx, { target: 2050, exclude: [104, 106], seed: 'fallback' });
  assert.equal(fallback, 406);
  assert.equal(plan.pickUnseen(ctx, { target: 2700, exclude: [104, 106], seed: 'none' }), null);

  // Over 200 seeds on fresh save, topic 0 candidates near target 1500 (101,102,103) dominate far ones (104,105,106)
  const fresh = store.emptySave();
  const freshCtx = makeCtx(fresh, today, fixture);
  let near = 0;
  let far = 0;
  const nearSet = new Set([101, 102, 103]);
  const farSet = new Set([104, 105, 106]);
  for (let i = 0; i < 200; i += 1) {
    const lc = plan.pickUnseen(freshCtx, { target: 1500, seed: `seed-${i}` });
    assert.ok(nearSet.has(lc) || farSet.has(lc), `Unexpected lc ${lc}`);
    if (nearSet.has(lc)) near += 1;
    else far += 1;
  }
  assert.ok(near > far * 4, `Expected near (${near}) >> far (${far})`);

  // pickDrill and pickMock return distinct lcs
  logCore(fresh, [1, 2, 3, 11, 12, 13], '2026-12-10');
  const drillPicks = plan.pickDrill(freshCtx, 3, 'drill-seed');
  assert.equal(drillPicks.length, 3);
  assert.equal(new Set(drillPicks).size, 3);
  const mockPicks = plan.pickMock(freshCtx, 'mock-seed');
  assert.equal(mockPicks.length, 2);
  assert.notEqual(mockPicks[0], mockPicks[1]);
});

test('estimates follow the median of the last 10 attempts when >= 5 have m', () => {
  const today = '2026-12-19';
  const save = store.emptySave();

  // 4 cold attempts with m -> still uses base 40
  for (let i = 0; i < 4; i += 1) {
    store.logAttempt(save, 101 + i, { result: 'alone', mode: 'cold', minutes: 20 }, {
      isCore: () => false,
      today: store.addDays(today, -10 + i),
    });
  }
  assert.equal(plan.stats(makeCtx(save, today)).est.unseen, 40);

  // 5th cold attempt with m: [20, 20, 20, 20, 25] -> median 20 -> 20 + 5 = 25 (clamped [24, 60])
  store.logAttempt(save, 105, { result: 'alone', mode: 'cold', minutes: 25 }, {
    isCore: () => false,
    today: store.addDays(today, -5),
  });
  assert.equal(plan.stats(makeCtx(save, today)).est.unseen, 25);

  // Review attempts with even count (6) and clamping: [4, 6, 8, 10, 12, 14] -> median 9 -> 14, quick = round(14 * 0.55) = 8
  [4, 6, 8, 10, 12, 14].forEach((m, idx) => {
    store.logAttempt(save, 1, { result: 'alone', mode: 'review', minutes: m }, {
      isCore: () => true,
      today: store.addDays(today, -6 + idx),
    });
  });
  const st = plan.stats(makeCtx(save, today));
  assert.equal(st.est.resolve, 14);
  assert.equal(st.est.quick, 8);
});

test('markDone, nextItem, addUnseen slot cycle, target, aim, and totalMinutes work cleanly', () => {
  assert.equal(plan.target(1500, 'level'), 1450);
  assert.equal(plan.target(1500, 'stretch'), 1650);
  assert.equal(plan.target(1500, 'speed'), 1300);
  assert.equal(plan.target(1500, 'drill'), 1600);
  assert.equal(plan.target(1150, 'speed'), 1100);
  assert.equal(plan.target(2950, 'stretch'), 3000);

  assert.equal(plan.aim({ kind: 'resolve', quick: true }), 8);
  assert.equal(plan.aim({ kind: 'resolve', quick: false }), 15);
  assert.equal(plan.aim({ kind: 'new' }), 30);
  assert.equal(plan.aim({ kind: 'unseen', slot: 'level' }, { elo: 1450 }), 20);
  assert.equal(plan.aim({ kind: 'unseen', slot: 'stretch' }, { elo: 1700 }), 30);
  assert.equal(plan.aim({ kind: 'unseen', slot: 'stretch' }, { elo: 1950 }), 40);
  assert.equal(plan.aim({ kind: 'unseen', slot: 'speed' }, { elo: 1950 }), 20);

  const save = store.emptySave();
  save.settings.minutes = 120;
  const p = plan.build(makeCtx(save, '2026-12-19'));
  // items has u1 (level), u2 (stretch); extra has u3 (speed)
  assert.equal(p.items.find((i) => i.key === 'u1').slot, 'level');
  assert.equal(p.items.find((i) => i.key === 'u2').slot, 'stretch');
  assert.equal(p.extra.find((i) => i.key === 'u3').slot, 'speed');

  const u4 = plan.addUnseen(p);
  const u5 = plan.addUnseen(p);
  const u6 = plan.addUnseen(p);
  assert.equal(u4.key, 'u4');
  assert.equal(u4.slot, 'level');
  assert.equal(u5.key, 'u5');
  assert.equal(u5.slot, 'stretch');
  assert.equal(u6.key, 'u6');
  assert.equal(u6.slot, 'speed');

  // nextItem walks items then extra
  assert.equal(plan.nextItem(p).key, 'quiz');
  p.items[0].done = true;
  assert.equal(plan.nextItem(p).key, 'drill');

  // markDone marks matching new/resolve/unseen across items and extra
  const newItem = p.items.find((i) => i.kind === 'new');
  assert.equal(plan.markDone(p, newItem.lc, 'alone'), true);
  assert.equal(newItem.done, true);
  assert.equal(newItem.r, 'alone');
  assert.equal(plan.markDone(p, newItem.lc, 'slow'), false);

  for (const item of p.items) item.done = true;
  assert.equal(plan.nextItem(p).key, 'u3');
  p.extra[0].lc = 101;
  assert.equal(plan.markDone(p, 101, 'slow'), true);
  assert.equal(p.extra[0].r, 'slow');

  for (const item of p.extra) item.done = true;
  assert.equal(plan.nextItem(p), null);
});

test('notes cover rating delta (plus and unicode minus), weak topics, and pace', () => {
  const today = '2026-12-19';
  const save = store.emptySave();
  save.settings.minutes = 120;
  save.settings.interviewDate = store.addDays(today, 10); // pace = min(4, ceil(12/3)) = 4 > base 1
  save.rating = { r: 1468, n: 3, hist: [['2026-12-12', 1500], ['2026-12-19', 1468]] };
  logCore(save, [11, 12, 13], '2026-12-10'); // unlock Two Pointers alongside Arrays & Hashing
  // Add 3 drills so topic note triggers; Arrays & Hashing gets wrong guesses -> highest need
  store.recordDrill(save, { lc: 101, guess: 'Trees', ok: false }, '2026-12-18');
  store.recordDrill(save, { lc: 102, guess: 'Trees', ok: false }, '2026-12-18');
  store.recordDrill(save, { lc: 201, guess: 'Two Pointers', ok: true }, '2026-12-18');

  const p = plan.build(makeCtx(save, today));
  assert.equal(p.notes[0], 'Unseen level 1468 (\u221232 this week)');
  assert.equal(p.notes[1], 'More Arrays & Hashing and Two Pointers today: you spot or solve them least often.');
  assert.equal(p.notes[2], 'Interview in 10 days: 3 new problems a day finish the path a week early.');

  // Positive weekly rating delta when first rated within the last 7 days
  const upSave = store.emptySave();
  store.rateUnseen(upSave, 1500, 'alone', '2026-12-18');
  const upPlan = plan.build(makeCtx(upSave, today));
  assert.equal(upPlan.notes[0], 'Unseen level 1532 (+32 this week)');
});

test('stats fields and extra new-problem ordering by topic need then path order', () => {
  const today = '2026-12-19';
  const save = store.emptySave();
  // Exhaust all 12 core problems so extras (4, 14, 24, 34) are used
  logCore(save, [1, 2, 3, 11, 12, 13, 21, 22, 23, 31, 32, 33], '2026-12-18');
  // Recent mock so mockDay is false
  store.logAttempt(save, 101, { result: 'alone', mode: 'mock' }, { isCore: () => false, today: '2026-12-18' });
  // Give Trees (lc 401) and Sliding Window (lc 301) low spot scores -> higher need
  store.recordDrill(save, { lc: 401, guess: 'Arrays & Hashing', ok: false }, '2026-12-18');
  store.recordDrill(save, { lc: 301, guess: 'Arrays & Hashing', ok: false }, '2026-12-18');
  store.recordDrill(save, { lc: 102, guess: 'Arrays & Hashing', ok: true }, '2026-12-18');
  store.recordDrill(save, { lc: 201, guess: 'Two Pointers', ok: true }, '2026-12-18');

  const ctx = makeCtx(save, today);
  const st = plan.stats(ctx);
  assert.equal(st.coverage, 1);
  assert.equal(st.coreLeft, 0);
  assert.equal(st.lastMock, '2026-12-18');
  assert.equal(st.unlocked.size, 4);
  const treeStats = st.topics.get('Trees');
  assert.equal(treeStats.spotN, 1);
  assert.equal(treeStats.lastDay, '2026-12-18');
  assert.ok(treeStats.need > st.topics.get('Two Pointers').need);

  // 240 min sharpen gives up to 2 new problems: Sliding Window extra (24) & Trees extra (34) come before 4 & 14
  save.settings.minutes = 240;
  const p = plan.build(ctx);
  const newLcs = p.items.filter((i) => i.kind === 'new').map((i) => i.lc);
  assert.deepEqual(newLcs, [24, 34]);
});

test('stats exposes raw spotRight and solveSum counts per topic', () => {
  const today = '2026-12-19';
  const save = store.emptySave();
  store.logAttempt(save, 101, {
    result: 'slow',
    mode: 'cold',
    guess: 'Arrays & Hashing',
    guessOk: true,
  }, { isCore: () => false, today: '2026-12-18' });
  store.recordDrill(save, {
    lc: 102,
    guess: 'Trees',
    ok: false,
  }, '2026-12-18');

  const ah = plan.stats(makeCtx(save, today)).topics.get('Arrays & Hashing');
  assert.deepEqual(
    {
      spotRight: ah.spotRight,
      spotN: ah.spotN,
      solveSum: ah.solveSum,
      solveN: ah.solveN,
    },
    { spotRight: 1, spotN: 2, solveSum: 0.6, solveN: 1 }
  );
});
