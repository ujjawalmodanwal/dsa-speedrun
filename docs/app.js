(() => {
  'use strict';

  const store = window.DSA && window.DSA.store;
  const plan = window.DSA && window.DSA.plan;
  const RAW_PROBLEMS = window.DSA_PROBLEMS || [];
  const RAW_CORE = window.DSA_CORE || [];

  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const RESULT_OPTIONS = [
    { value: 'alone', label: 'Alone, in time' },
    { value: 'slow', label: 'Alone, but slow' },
    { value: 'hint', label: 'With a hint' },
    { value: 'solution', label: 'Read the solution' },
  ];

  const RESULT_LABELS = {
    alone: 'Alone, in time',
    slow: 'Alone, but slow',
    hint: 'With a hint',
    solution: 'Read the solution',
  };

  const STATUS_LABELS = {
    new: 'New',
    learning: 'Learning',
    due: 'Due',
    known: 'Known',
  };

  const LEVEL_LABELS = {
    E: 'Easy',
    M: 'Medium',
    H: 'Hard',
  };

  const MINUTE_OPTIONS = [
    { value: 60, label: '1 h' },
    { value: 90, label: '1.5 h' },
    { value: 120, label: '2 h' },
    { value: 180, label: '3 h' },
    { value: 240, label: '4 h' },
  ];

  const BOOLEAN_PROPS = new Set([
    'disabled', 'checked', 'selected', 'hidden', 'autofocus', 'required', 'readOnly',
  ]);

  function mapLadderTopic(topic, pattern) {
    const p = pattern || '';
    if (/segment tree|binary indexed tree/i.test(p)) return 'Range Queries';
    switch (topic) {
      case 'Arrays Hashing & Prefix Sum': return 'Arrays & Hashing';
      case 'Two Pointers': return 'Two Pointers';
      case 'Sliding Window': return 'Sliding Window';
      case 'Binary Search': return 'Binary Search';
      case 'Stack & Monotonic Stack': return 'Stacks & Queues';
      case 'Linked List & Design': return /Linked List/i.test(p) ? 'Linked Lists' : 'Design';
      case 'Trees & BST': return 'Trees';
      case 'Backtracking': return 'Backtracking';
      case 'Tries': return 'Tries & Strings';
      case 'Heaps & Intervals': return /interval|sweep|line/i.test(p) ? 'Intervals' : 'Heaps';
      case 'Greedy': return 'Greedy';
      case 'Graphs (BFS DFS Topo DSU Dijkstra)':
        return /union find|shortest path|dijkstra|spanning/i.test(p) ? 'Advanced Graphs' : 'Graphs';
      case 'Bit Manipulation': return 'Bits & Math';
      case 'Dynamic Programming': return 'Dynamic Programming';
      default: return topic;
    }
  }

  function buildPatternEntry(rawTopic, ti, rawPat, pi, coreOrder, coreInfoByLc) {
    const core = [];
    const extra = [];
    for (const item of rawPat.problems) {
      if (item.x) {
        extra.push(item.lc);
      } else {
        core.push(item.lc);
        coreOrder.push(item.lc);
      }
      coreInfoByLc.set(item.lc, {
        topicIdx: ti,
        patternIdx: pi,
        topic: rawTopic.topic,
        pattern: rawPat.name,
        when: rawPat.when,
        idea: rawPat.idea,
        item,
      });
    }
    return { name: rawPat.name, when: rawPat.when, idea: rawPat.idea, core, extra };
  }

  function indexCoreTopics() {
    const topics = [];
    const coreOrder = [];
    const coreInfoByLc = new Map();

    for (let ti = 0; ti < RAW_CORE.length; ti += 1) {
      const rawTopic = RAW_CORE[ti];
      const patterns = rawTopic.patterns.map((rawPat, pi) =>
        buildPatternEntry(rawTopic, ti, rawPat, pi, coreOrder, coreInfoByLc)
      );
      topics.push({ name: rawTopic.topic, patterns });
    }
    return { topics, coreOrder, coreInfoByLc };
  }

  function indexLadderProblems() {
    const idToLc = new Map();
    const ladderByLc = new Map();

    for (const row of RAW_PROBLEMS) {
      idToLc.set(row.id, row.lc);
      const mappedTopic = mapLadderTopic(row.topic, row.pattern);
      let acc = ladderByLc.get(row.lc);
      if (!acc) {
        acc = {
          title: row.title,
          url: row.url,
          elo: row.elo != null ? Math.round(row.elo) : null,
          pattern: row.pattern || '',
          topics: [mappedTopic],
        };
        ladderByLc.set(row.lc, acc);
      } else if (!acc.topics.includes(mappedTopic)) {
        acc.topics.push(mappedTopic);
      }
    }
    return { idToLc, ladderByLc };
  }

  function estimateElo(elo, level) {
    if (elo != null) return elo;
    if (level === 'E') return 1300;
    if (level === 'M') return 1650;
    if (level === 'H') return 2050;
    return 1650;
  }

  function mergeProblemTopics(c, l) {
    const topicList = [];
    if (c) topicList.push(c.topic);
    if (l) {
      for (const t of l.topics) {
        if (!topicList.includes(t)) topicList.push(t);
      }
    }
    return topicList;
  }

  function buildCatalogEntry(lc, c, l) {
    const level = c ? c.item.d : null;
    const elo = c && c.item.elo != null ? c.item.elo : (l ? l.elo : null);
    const topicList = mergeProblemTopics(c, l);

    return {
      lc,
      title: c ? c.item.t : l.title,
      url: c ? `https://leetcode.com/problems/${c.item.slug}/` : l.url,
      level,
      elo,
      est: estimateElo(elo, level),
      core: c ? { topicIdx: c.topicIdx, patternIdx: c.patternIdx, extra: Boolean(c.item.x) } : null,
      topic: topicList[0] || '',
      topics: topicList,
      pattern: c ? c.pattern : l.pattern,
      when: c ? c.when : null,
      idea: c ? c.idea : null,
      summary: c ? c.item.s : null,
      question: (window.DSA_QUESTIONS || {})[lc] || null,
      followUp: c && c.item.f ? c.item.f : null,
    };
  }

  function buildDataModel() {
    const { topics, coreOrder, coreInfoByLc } = indexCoreTopics();
    const { idToLc, ladderByLc } = indexLadderProblems();
    const catalog = new Map();
    const allLcs = new Set([...coreInfoByLc.keys(), ...ladderByLc.keys()]);

    for (const lc of allLcs) {
      catalog.set(lc, buildCatalogEntry(lc, coreInfoByLc.get(lc) || null, ladderByLc.get(lc) || null));
    }
    return { catalog, topics, coreOrder, idToLc };
  }

  const { catalog, topics, coreOrder, idToLc } = buildDataModel();

  function toLc(lc) {
    if (catalog.has(lc)) return lc;
    const n = Number(lc);
    return Number.isFinite(n) && catalog.has(n) ? n : lc;
  }

  function getProblem(lc) {
    return catalog.get(toLc(lc)) || null;
  }

  function isCore(lc) {
    const p = getProblem(lc);
    return Boolean(p && p.core !== null);
  }

  function today() {
    return store.todayIso();
  }

  function storeCtx() {
    return { idToLc, isCore, today: today() };
  }

  let save = store.load(storeCtx());
  let pillTimerId = null;
  let sessionTimerId = null;
  let mockTimerId = null;
  let rowSeq = 0;

  const darkMql = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  /* DOM helpers (DSA.ui) */

  function appendChild(parent, child) {
    if (child == null || child === false || child === true) return;
    if (Array.isArray(child)) {
      for (const item of child) appendChild(parent, item);
      return;
    }
    if (child instanceof Node) {
      parent.appendChild(child);
      return;
    }
    parent.appendChild(document.createTextNode(String(child)));
  }

  function setAttr(node, key, val) {
    if (val == null || val === false) return;
    if (key === 'className' || key === 'class') {
      node.className = val;
    } else if (key === 'htmlFor' || key === 'textContent') {
      node[key] = val;
    } else if (key === 'dataset' && typeof val === 'object') {
      for (const [dk, dv] of Object.entries(val)) {
        if (dv != null) node.dataset[dk] = String(dv);
      }
    } else if (key === 'style' && typeof val === 'object') {
      Object.assign(node.style, val);
    } else if (key.startsWith('on') && typeof val === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), val);
    } else if (BOOLEAN_PROPS.has(key)) {
      node[key] = Boolean(val);
    } else {
      node.setAttribute(key, val === true ? '' : String(val));
    }
  }

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [key, val] of Object.entries(attrs)) setAttr(node, key, val);
    }
    for (const child of children) appendChild(node, child);
    return node;
  }

  function svgEl(viewBox, size, paths) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.85');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('icon');
    for (const d of paths) {
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    }
    return svg;
  }

  function checkSvg() {
    return svgEl('0 0 20 20', 16, ['M4.5 10.5 8.2 14.2 15.5 6.5']);
  }

  function externalArrowSvg() {
    return svgEl('0 0 20 20', 14, ['M6 14 14 6', 'M8 6h6v6']);
  }

  function statusDot(status) {
    const label = STATUS_LABELS[status] || 'New';
    return el('span', {
      className: `status-dot status-${status}`,
      role: 'img',
      'aria-label': label,
      title: label,
    });
  }

  function levelChip(problem) {
    if (!problem || !problem.level) return null;
    const cls = problem.level === 'E' ? 'chip-e' : problem.level === 'M' ? 'chip-m' : 'chip-h';
    return el('span', { className: `chip ${cls}` }, LEVEL_LABELS[problem.level] || problem.level);
  }

  function ratingChip(problem) {
    if (!problem || problem.elo == null) return null;
    return el('span', { className: 'chip chip-rating' }, String(problem.elo));
  }

  function resultLabel(r) {
    return RESULT_LABELS[r] || String(r || '');
  }

  function resultChip(r) {
    return el('span', { className: `chip chip-${r}` }, resultLabel(r));
  }

  function fmtDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return `${DAYS[dt.getUTCDay()]} ${d} ${MONTHS[m - 1]}`;
  }

  function fmtAgo(iso) {
    const diff = store.daysBetween(iso, today());
    if (diff <= 0) return 'today';
    if (diff === 1) return 'yesterday';
    return `${diff} days ago`;
  }

  function fmtInDays(dueIso) {
    const diff = store.daysBetween(today(), dueIso);
    if (diff <= 0) return 'today';
    if (diff === 1) return 'tomorrow';
    return `in ${diff} days`;
  }

  function fmtDuration(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  function announce(msg) {
    if (!msg) return;
    const openDialog = document.querySelector('dialog.app-dialog[open]');
    const target = (openDialog && openDialog.querySelector('[data-dialog-live]')) ||
      document.getElementById('sr-announcer');
    if (!target) return;
    target.textContent = '';
    window.setTimeout(() => {
      target.textContent = msg;
    }, 25);
  }

  function solutionsUrl(url) {
    if (!url) return '';
    return url.endsWith('/') ? `${url}solutions/` : `${url}/solutions/`;
  }

  function problemRow(problem, opts = {}) {
    if (!problem) return null;
    const mode = opts.mode || 'browse';
    const status = store.statusOf(save, problem.lc, today());
    rowSeq += 1;
    const titleId = `prob-title-${problem.lc}-${rowSeq}`;

    const open = () => openSession(problem.lc, mode);
    const chip = problem.level ? levelChip(problem) : ratingChip(problem);
    const rightAction = opts.todayResult
      ? resultChip(opts.todayResult)
      : el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-sm',
        'aria-describedby': titleId,
        onClick: open,
      }, 'Start');

    return el('div', { className: `problem-row${opts.extra ? ' is-extra' : ''}` },
      statusDot(status),
      el('span', { className: 'problem-lc' }, `#${problem.lc}`),
      el('div', { className: 'problem-main' },
        el('button', { type: 'button', id: titleId, className: 'problem-title-btn', onClick: open }, problem.title),
        opts.meta ? el('div', { className: 'problem-meta' }, opts.meta) : null
      ),
      el('div', { className: 'problem-right' }, chip, rightAction)
    );
  }

  /* Theme */

  function effectiveTheme(theme) {
    if (theme === 'light' || theme === 'dark') return theme;
    return darkMql && darkMql.matches ? 'dark' : 'light';
  }

  function nextThemeInCycle(theme) {
    if (theme === 'system') return 'light';
    if (theme === 'light') return 'dark';
    return 'system';
  }

  function applyTheme() {
    const theme = save.settings.theme || 'system';
    const root = document.documentElement;
    const meta = document.querySelector('meta[name="color-scheme"]');

    if (theme === 'light' || theme === 'dark') {
      root.setAttribute('data-theme', theme);
      if (meta) meta.setAttribute('content', theme);
    } else {
      root.removeAttribute('data-theme');
      if (meta) meta.setAttribute('content', 'light dark');
    }

    const themeBtn = document.getElementById('theme-btn');
    const sunIcon = document.getElementById('theme-icon-sun');
    const moonIcon = document.getElementById('theme-icon-moon');
    if (themeBtn && sunIcon && moonIcon) {
      const isDark = effectiveTheme(theme) === 'dark';
      sunIcon.toggleAttribute('hidden', isDark);
      moonIcon.toggleAttribute('hidden', !isDark);
      const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
      themeBtn.setAttribute('aria-label', `Theme: ${cap(theme)}. Switch to ${nextThemeInCycle(theme)}`);
    }
  }

  /* Daily Plan Lifecycle */

  function planCtx() {
    return { save, catalog, coreOrder, topics, today: today() };
  }

  function sessionPlanKey() {
    return save.session ? save.session.planKey : null;
  }

  function ensurePlan() {
    const t = today();
    if (save.plan && save.plan.date === t) {
      // A list built before Path first existed is rebuilt once.
      if (save.plan.pathFirst !== undefined) return false;
      save.plan = plan.rebuild(planCtx(), save.plan, sessionPlanKey());
    } else {
      save.plan = plan.build(planCtx());
    }
    store.persist(save);
    return true;
  }

  function allPlanItems() {
    if (!save.plan) return [];
    return (save.plan.items || []).concat(save.plan.extra || []);
  }

  function findPlanItem(key) {
    if (!key) return null;
    return allPlanItems().find((it) => it.key === key) || null;
  }

  function isPlanUntouched() {
    return !allPlanItems().some(
      (it) => it.done || (Array.isArray(it.results) && it.results.length > 0)
    );
  }

  function pickUnseenForItem(item, excludeLcs) {
    const r = save.rating && typeof save.rating.r === 'number'
      ? save.rating.r
      : 1500;
    const tgt = plan.target(r, (item && item.slot) || 'level');
    const skippedCount = item && Array.isArray(item.skipped)
      ? item.skipped.length
      : 0;
    const seed = `${today()}:${item ? item.key : 'u'}:${skippedCount}`;
    const lc = plan.pickUnseen(planCtx(), {
      target: tgt,
      exclude: excludeLcs,
      seed,
    });
    return { lc, target: tgt };
  }

  function markPlanItemEmpty(item) {
    item.done = true;
    item.empty = true;
    commit();
    announce('No unseen problem fits right now.');
  }

  function startQuizItem() {
    go('#quiz');
  }

  function startDrillItem(item) {
    if (!Array.isArray(item.lcs) || item.lcs.length === 0) {
      const seed = `${today()}:${item.key}`;
      item.lcs = plan.pickDrill(planCtx(), item.count || 3, seed);
      if (item.lcs.length === 0) {
        markPlanItemEmpty(item);
        return;
      }
      store.persist(save);
    }
    const todayView = window.DSA && window.DSA.views &&
      window.DSA.views.today;
    if (todayView && typeof todayView.openDrill === 'function') {
      todayView.openDrill(item);
    }
  }

  function startUnseenItem(item) {
    if (item.lc == null) {
      const picked = pickUnseenForItem(item);
      if (picked.lc == null) {
        markPlanItemEmpty(item);
        return;
      }
      item.lc = picked.lc;
      item.target = picked.target;
      store.persist(save);
    }
    openSession(item.lc, 'cold', item.key);
  }

  function startResolveItem(item) {
    openSession(item.lc, 'review', item.key);
  }

  function startNewItem(item) {
    openSession(item.lc, 'new', item.key);
  }

  function startMockItem(item) {
    if (!Array.isArray(item.lcs) || item.lcs.length === 0) {
      item.lcs = plan.pickMock(planCtx(), `${today()}:${item.key}`);
      if (item.lcs.length === 0) {
        markPlanItemEmpty(item);
        return;
      }
      store.persist(save);
    }
    openMockDialog(item);
  }

  const ITEM_STARTERS = {
    quiz: startQuizItem,
    drill: startDrillItem,
    unseen: startUnseenItem,
    resolve: startResolveItem,
    new: startNewItem,
    mock: startMockItem,
  };

  function startItem(itemOrKey) {
    ensurePlan();
    const item = typeof itemOrKey === 'string'
      ? findPlanItem(itemOrKey)
      : itemOrKey;
    if (!item || item.empty) return;
    const starter = ITEM_STARTERS[item.kind];
    if (starter) starter(item);
  }

  function addOneMore() {
    ensurePlan();
    const next = save.plan.pathFirst ? plan.addNew(planCtx(), save.plan) : null;
    const item = next || plan.addUnseen(save.plan);
    commit();
    return item;
  }

  function onQuizRoundDone(right, total) {
    ensurePlan();
    const quizItem = (save.plan.items || []).find((it) => it.kind === 'quiz');
    if (!quizItem) return;
    quizItem.done = true;
    quizItem.score = { right, total };
    store.persist(save);
  }

  function logAndRateAttempt(problem, info) {
    const entryBefore = save.problems[problem.lc];
    const isFirstAttempt = !entryBefore ||
      !Array.isArray(entryBefore.attempts) ||
      entryBefore.attempts.length === 0;
    const outcome = store.logAttempt(save, problem.lc, info, storeCtx());
    if (save.plan) {
      plan.markDone(save.plan, problem.lc, info.result);
    }
    let ratingChange = null;
    if (
      isFirstAttempt &&
      problem.core === null &&
      problem.elo != null &&
      Number.isFinite(problem.elo) &&
      (info.mode === 'cold' || info.mode === 'mock')
    ) {
      ratingChange = store.rateUnseen(save, problem.elo, info.result, today());
    }
    return { outcome, ratingChange };
  }

  /* Routing and Top Bar */

  function parseRoute() {
    const clean = (window.location.hash || '').replace(/^#/, '');
    if (!clean) return { route: 'today', param: null };
    const [head, rest] = clean.split('/');
    if (head === 'patterns') {
      const idx = rest !== undefined && rest !== '' ? Number(rest) : null;
      return { route: 'patterns', param: Number.isInteger(idx) && idx >= 0 ? idx : null };
    }
    if (head === 'quiz' || head === 'problems' || head === 'progress' || head === 'today') {
      return { route: head, param: null };
    }
    return { route: 'today', param: null };
  }

  function sessionElapsedMs(s) {
    if (!s) return 0;
    const end = s.pausedAt != null ? s.pausedAt : Date.now();
    return Math.max(0, end - s.startedAt - (s.pausedMs || 0));
  }

  function startPillTimer(timeEl, sessionDialog) {
    if (pillTimerId) return;
    pillTimerId = window.setInterval(() => {
      if (!save.session || (sessionDialog && sessionDialog.open)) {
        window.clearInterval(pillTimerId);
        pillTimerId = null;
        return;
      }
      timeEl.textContent = fmtDuration(sessionElapsedMs(save.session));
    }, 1000);
  }

  function updateSessionPill() {
    const pill = document.getElementById('session-pill');
    const timeEl = document.getElementById('session-pill-time');
    const titleEl = document.getElementById('session-pill-title');
    const sessionDialog = document.getElementById('session-dialog');
    if (!pill || !timeEl || !titleEl) return;

    const s = save.session;
    const problem = s ? getProblem(s.lc) : null;
    if (!s || !problem || (sessionDialog && sessionDialog.open)) {
      pill.hidden = true;
      if (pillTimerId) {
        window.clearInterval(pillTimerId);
        pillTimerId = null;
      }
      return;
    }

    pill.hidden = false;
    titleEl.textContent = problem.title;
    timeEl.textContent = fmtDuration(sessionElapsedMs(s));
    startPillTimer(timeEl, sessionDialog);
  }

  function refreshTopBar() {
    const { route } = parseRoute();
    for (const link of document.querySelectorAll('.top-tabs .tab-btn')) {
      const active = link.dataset.route === route;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    applyTheme();
    updateSessionPill();
  }

  /* Shared Dialog Helpers */

  function setupLightDismissFallback(dialog) {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = isOutside(e);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    });
  }

  function dialogHeader(titleId, titleText, eyebrowText, chips, onClose) {
    return el('div', { className: 'dialog-head' },
      el('div', { className: 'dialog-title-group' },
        eyebrowText ? el('p', { className: 'dialog-eyebrow' }, eyebrowText) : null,
        el('h1', { id: titleId, className: 'dialog-title', tabIndex: '-1' }, titleText),
        chips && chips.length ? el('div', { className: 'dialog-chips' }, chips) : null
      ),
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: onClose }, 'Close')
    );
  }

  function buildLeetCodeLink(url, primary) {
    return el('a', {
      className: `btn ${primary ? 'btn-primary' : 'btn-secondary'}`,
      href: url,
      target: '_blank',
      rel: 'noopener',
    }, 'Open on LeetCode', externalArrowSvg());
  }

  function buildResultButtons(getSelected, onSelect) {
    const buttons = [];
    const wrap = el('div', { className: 'segmented segmented-results', role: 'group', 'aria-label': 'Result' });
    const sync = () => {
      const cur = getSelected();
      for (const { btn, value } of buttons) {
        const selected = cur === value;
        btn.classList.toggle('is-selected', selected);
        btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      }
    };

    for (const opt of RESULT_OPTIONS) {
      const btn = el('button', {
        type: 'button',
        className: 'seg-btn',
        'aria-pressed': 'false',
        onClick: () => {
          onSelect(opt.value);
          sync();
        },
      }, opt.label);
      buttons.push({ btn, value: opt.value });
      wrap.appendChild(btn);
    }
    sync();
    return { wrap, sync };
  }

  function buildSegmented(options, getCurrent, onChange, label) {
    const items = [];
    const wrap = el('div', { className: 'segmented', role: 'group', 'aria-label': label });
    const sync = () => {
      const cur = getCurrent();
      for (const { btn, match } of items) {
        const active = match(cur);
        btn.classList.toggle('is-selected', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
    };

    for (const opt of options) {
      const btn = el('button', {
        type: 'button',
        className: 'seg-btn',
        'aria-pressed': 'false',
        onClick: () => {
          onChange(opt.value);
          sync();
        },
      }, opt.label);
      items.push({ btn, match: opt.match || ((v) => v === opt.value) });
      wrap.appendChild(btn);
    }
    sync();
    return wrap;
  }

  function labeledField(labelText, control, htmlFor) {
    const labelEl = htmlFor
      ? el('label', { className: 'field-label', htmlFor }, labelText)
      : el('span', { className: 'field-label' }, labelText);
    return el('div', { className: 'field' }, labelEl, control);
  }

  /* Session Dialog */

  function sessionAim(s, problem, entry) {
    const planItem = findPlanItem(s.planKey);
    if (s.mode === 'cold') {
      return plan.aim(planItem || { kind: 'unseen', slot: 'level' }, problem);
    }
    if (s.mode === 'review') {
      const quick = planItem
        ? Boolean(planItem.quick)
        : Boolean(entry && typeof entry.box === 'number' && entry.box >= 2);
      return quick ? 8 : 15;
    }
    if (s.mode === 'new') return 30;
    return null;
  }

  function sessionEyebrow(problem, mode, aimMin) {
    if (mode === 'review') {
      return aimMin === 8
        ? 'Re-solve · quick · aim 8 min'
        : 'Re-solve · pattern hidden · aim 15 min';
    }
    if (mode === 'cold') return `Unseen · topic hidden · aim ${aimMin} min`;
    if (mode === 'new') {
      return `${problem.topic} · ${problem.pattern} · aim 30 min`;
    }
    return `${problem.topic} · ${problem.pattern}`;
  }

  function openSession(lc, mode, planKey) {
    const problem = getProblem(lc);
    if (!problem) return;

    if (!save.session || save.session.lc !== problem.lc) {
      save.session = {
        lc: problem.lc,
        mode: mode || 'browse',
        planKey: planKey || null,
        guess: null,
        startedAt: Date.now(),
        pausedAt: null,
        pausedMs: 0,
        hints: 0,
      };
      store.persist(save);
    } else if (planKey && !save.session.planKey) {
      save.session.planKey = planKey;
      store.persist(save);
    }

    const dialog = document.getElementById('session-dialog');
    const shell = document.getElementById('session-dialog-shell');
    if (!dialog || !shell) return;

    renderSessionDialog(dialog, shell, problem);
    if (!dialog.open) dialog.showModal();
    updateSessionPill();
  }

  function clearSessionTimer() {
    if (!sessionTimerId) return;
    window.clearInterval(sessionTimerId);
    sessionTimerId = null;
  }

  function replaceUnseenProblem(dialog, s, problem, markAsSkipped) {
    const item = findPlanItem(s.planKey);
    if (markAsSkipped && item) {
      if (!Array.isArray(item.skipped)) item.skipped = [];
      if (!item.skipped.includes(problem.lc)) item.skipped.push(problem.lc);
    }
    const picked = pickUnseenForItem(item, [problem.lc]);
    if (picked.lc == null) {
      if (item) {
        item.done = true;
        item.empty = true;
      }
      save.session = null;
      clearSessionTimer();
      commit();
      dialog.close();
      announce('No unseen problem fits right now.');
      return;
    }
    if (item) {
      item.lc = picked.lc;
      item.target = picked.target;
    }
    save.session = null;
    openSession(picked.lc, 'cold', item ? item.key : null);
    announce('Picked another unseen problem.');
  }

  function syncTopicGuessChips(buttons, guess) {
    for (const { btn, name } of buttons) {
      const active = guess === name;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function buildTopicGuessChips(s) {
    const buttons = [];
    const wrap = el('div', {
      className: 'topic-chips',
      role: 'group',
      'aria-label': 'Your first idea',
    });
    const sync = () => syncTopicGuessChips(buttons, s.guess);
    for (const t of topics) {
      const btn = el('button', {
        type: 'button',
        className: 'chip chip-toggle',
        'aria-pressed': 'false',
        onClick: () => {
          s.guess = s.guess === t.name ? null : t.name;
          store.persist(save);
          sync();
        },
      }, t.name);
      buttons.push({ btn, name: t.name });
      wrap.appendChild(btn);
    }
    sync();
    return wrap;
  }

  function renderReviewMeta(s, entry) {
    if (s.mode !== 'review' || !entry || entry.attempts.length === 0) return null;
    const n = entry.attempts.length;
    const last = entry.attempts[n - 1];
    return el('p', { className: 'meta', style: { margin: '0' } },
      `Tried ${n} ${n === 1 ? 'time' : 'times'} · last: ${resultLabel(last.r).toLowerCase()}, ${fmtAgo(last.d)}`
    );
  }

  function buildHintCards(problem, s, hasCoreText) {
    const cards = [];
    if (s.hints >= 1) {
      const hint1 = hasCoreText
        ? [el('strong', null, 'Pattern: '), `${problem.pattern} (${problem.topic})`]
        : [el('strong', null, 'Topic: '), `${problem.topic} · `, el('strong', null, 'Tags: '), problem.pattern];
      cards.push(el('div', { className: 'hint-card' }, hint1));
    }
    if (hasCoreText && s.hints >= 2) {
      cards.push(el('div', { className: 'hint-card' }, el('strong', null, 'Idea: '), problem.idea));
    }
    return cards;
  }

  function createSessionHints(problem, s, onHintUsed) {
    const hasCoreText = Boolean(problem.idea);
    const hintsWrap = el('div', { className: 'hints-box' });
    const render = () => {
      hintsWrap.replaceChildren(...buildHintCards(problem, s, hasCoreText));
      if (s.hints === 0 || (hasCoreText && s.hints === 1)) {
        hintsWrap.appendChild(
          el('button', {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            onClick: () => {
              s.hints += 1;
              store.persist(save);
              onHintUsed();
              render();
            },
          }, s.hints === 0 ? 'Show a hint' : 'Another hint')
        );
      }
    };
    render();
    return hintsWrap;
  }

  function updateSessionTimerUi(s, timerValue, timerNote, minInput, isMinutesEdited) {
    const ms = sessionElapsedMs(s);
    timerValue.textContent = fmtDuration(ms);
    const sec = Math.floor(ms / 1000);
    if (sec >= 45 * 60) {
      timerNote.textContent = 'Read the solution, then log it. It comes back tomorrow.';
      timerNote.hidden = false;
    } else if (sec >= 20 * 60 && s.hints === 0) {
      timerNote.textContent = 'Stuck? Take a hint.';
      timerNote.hidden = false;
    } else {
      timerNote.hidden = true;
    }
    if (!isMinutesEdited()) {
      minInput.value = String(Math.max(1, Math.round(ms / 60000)));
    }
  }

  function toggleSessionPause(s, pauseBtn, syncTimer) {
    if (s.pausedAt != null) {
      s.pausedMs = (s.pausedMs || 0) + (Date.now() - s.pausedAt);
      s.pausedAt = null;
      pauseBtn.textContent = 'Pause';
    } else {
      s.pausedAt = Date.now();
      pauseBtn.textContent = 'Resume';
    }
    store.persist(save);
    syncTimer();
  }

  function createSessionTimer(s, minInput, isMinutesEdited) {
    const timerValue = el('span', { className: 'timer-value tabular' }, fmtDuration(sessionElapsedMs(s)));
    const timerNote = el('p', { className: 'timer-note', hidden: true });
    const pauseBtn = el('button', { type: 'button', className: 'btn btn-ghost btn-sm' },
      s.pausedAt != null ? 'Resume' : 'Pause'
    );
    const syncTimer = () => updateSessionTimerUi(s, timerValue, timerNote, minInput, isMinutesEdited);

    pauseBtn.addEventListener('click', () => toggleSessionPause(s, pauseBtn, syncTimer));
    syncTimer();
    sessionTimerId = window.setInterval(syncTimer, 1000);

    return {
      panel: el('div', { className: 'timer-panel' }, el('div', { className: 'timer-row' }, timerValue, pauseBtn), timerNote),
      syncTimer,
    };
  }

  function readSessionGuess(modeUsed, s, problem) {
    const guess = modeUsed === 'cold' && typeof s.guess === 'string' && s.guess
      ? s.guess
      : undefined;
    const guessOk = guess !== undefined
      ? problem.topics.includes(guess)
      : undefined;
    return { guess, guessOk };
  }

  function saveSessionAttempt(dialog, body, problem, s, form) {
    const result = form.getResult();
    if (!result) return;
    const mins = Math.max(1, Math.round(Number(form.minInput.value) || 1));
    const modeUsed = s.mode;
    const { guess, guessOk } = readSessionGuess(modeUsed, s, problem);
    const { outcome, ratingChange } = logAndRateAttempt(problem, {
      result,
      minutes: mins,
      clue: form.clueInput.value.trim(),
      mistake: form.mistakeInput.value.trim(),
      mode: modeUsed,
      guess,
      guessOk,
    });
    save.session = null;
    clearSessionTimer();
    commit();
    renderSessionSaved(dialog, body, problem, {
      modeUsed, resultUsed: result, guess, guessOk, ratingChange, outcome,
    });
    announce('Saved.');
  }

  function createSessionInputs(s, entry, onMinutesEdit) {
    const minInput = el('input', {
      id: 'session-minutes',
      type: 'number',
      min: '1',
      step: '1',
      className: 'input input-sm tabular',
      value: String(Math.max(1, Math.round(sessionElapsedMs(s) / 60000))),
      onInput: onMinutesEdit,
    });
    const textInput = (id, placeholder, value) => el('input', {
      id,
      type: 'text',
      className: 'input',
      placeholder,
      value,
    });
    return {
      minInput,
      clueInput: textInput('session-clue', 'What in the problem points to the idea?', entry ? entry.clue : ''),
      mistakeInput: textInput('session-mistake', 'What tripped you up? (optional)', entry ? entry.mistake : ''),
    };
  }

  function initialSessionResult(s, aimMin) {
    const mins = Math.max(1, Math.round(sessionElapsedMs(s) / 60000));
    if (s.hints > 0) return 'hint';
    return aimMin != null && mins > aimMin ? 'slow' : null;
  }

  function buildSessionFields(inputs, resultWrap, saveBtn) {
    return [
      labeledField('How did it go?', resultWrap),
      labeledField('Minutes', inputs.minInput, 'session-minutes'),
      labeledField('Clue', inputs.clueInput, 'session-clue'),
      labeledField('Mistake', inputs.mistakeInput, 'session-mistake'),
      el('div', { className: 'dialog-actions' }, saveBtn),
    ];
  }

  function buildSessionForm(s, entry, aimMin, onSave) {
    let selectedResult = initialSessionResult(s, aimMin);
    let minutesEdited = false;
    const onMinEdit = () => { minutesEdited = true; };
    const inputs = createSessionInputs(s, entry, onMinEdit);
    const saveBtn = el('button', {
      type: 'button', className: 'btn btn-primary', disabled: !selectedResult,
    }, 'Save');
    const resultCtrl = buildResultButtons(() => selectedResult, (val) => {
      selectedResult = val;
      saveBtn.disabled = !selectedResult;
    });
    const form = {
      ...inputs,
      getResult: () => selectedResult,
      isMinutesEdited: () => minutesEdited,
      selectHintIfUnset: () => {
        if (selectedResult) return;
        selectedResult = 'hint';
        resultCtrl.sync();
        saveBtn.disabled = false;
      },
      fields: buildSessionFields(inputs, resultCtrl.wrap, saveBtn),
    };
    saveBtn.addEventListener('click', () => onSave(form));
    return form;
  }

  function renderSessionActions(dialog, s, problem) {
    if (s.mode !== 'cold') {
      return el('div', { className: 'dialog-actions' },
        buildLeetCodeLink(problem.url, true)
      );
    }
    return el('div', { className: 'dialog-actions' },
      buildLeetCodeLink(problem.url, true),
      el('button', {
        type: 'button',
        className: 'btn btn-ghost btn-sm',
        onClick: () => {
          store.markSeen(save, problem.lc);
          replaceUnseenProblem(dialog, s, problem, false);
        },
      }, 'Seen it before'),
      el('button', {
        type: 'button',
        className: 'btn btn-ghost btn-sm',
        onClick: () => replaceUnseenProblem(dialog, s, problem, true),
      }, 'Different problem')
    );
  }

  function buildSessionBody(dialog, problem, s, entry, aimMin) {
    const body = el('div', { className: 'dialog-body' });
    const form = buildSessionForm(
      s,
      entry,
      aimMin,
      (f) => saveSessionAttempt(dialog, body, problem, s, f)
    );
    const timer = createSessionTimer(s, form.minInput, form.isMinutesEdited);
    const hints = createSessionHints(problem, s, () => {
      form.selectHintIfUnset();
      timer.syncTimer();
    });
    const ideaField = s.mode === 'cold'
      ? labeledField('Your first idea', buildTopicGuessChips(s))
      : null;
    body.append(
      ...[
        renderReviewMeta(s, entry),
        renderSessionActions(dialog, s, problem),
        timer.panel,
        ideaField,
        hints,
        ...form.fields,
      ].filter(Boolean)
    );
    return body;
  }

  function renderSessionDialog(dialog, shell, problem) {
    clearSessionTimer();
    const s = save.session;
    const entry = save.problems[problem.lc] || null;
    const aimMin = sessionAim(s, problem, entry);
    const chips = [levelChip(problem), ratingChip(problem)].filter(Boolean);
    shell.replaceChildren(
      dialogHeader(
        'session-title',
        `#${problem.lc} ${problem.title}`,
        sessionEyebrow(problem, s.mode, aimMin),
        chips,
        () => dialog.close()
      ),
      buildSessionBody(dialog, problem, s, entry, aimMin)
    );
  }

  function renderSavedActions(dialog) {
    const next = plan.nextItem(save.plan);
    if (!next) {
      return el('div', { className: 'dialog-actions' },
        el('button', {
          type: 'button',
          className: 'btn btn-primary',
          onClick: () => dialog.close(),
        }, 'Plan done')
      );
    }
    const closeFirst = ['quiz', 'drill', 'mock'].includes(next.kind);
    return el('div', { className: 'dialog-actions' },
      el('button', {
        type: 'button',
        className: 'btn btn-primary',
        onClick: () => {
          if (closeFirst) dialog.close();
          startItem(next);
        },
      }, 'Next'),
      el('button', {
        type: 'button',
        className: 'btn btn-secondary',
        onClick: () => dialog.close(),
      }, 'Close')
    );
  }

  function buildSolutionsNote(problem, modeUsed, resultUsed) {
    const show = modeUsed === 'cold' &&
      (resultUsed === 'hint' || resultUsed === 'solution');
    if (!show) return null;
    return el('p', { className: 'saved-meta' },
      el('a', {
        className: 'inline-link',
        href: solutionsUrl(problem.url),
        target: '_blank',
        rel: 'noopener',
      }, 'Read solutions')
    );
  }

  function buildSavedNotes(problem, info) {
    const { modeUsed, resultUsed, guess, guessOk, ratingChange } = info;
    const topicsText = problem.topics && problem.topics.length
      ? problem.topics.join(', ')
      : problem.topic;
    const levelText = ratingChange
      ? `Unseen level ${ratingChange.before} \u2192 ${ratingChange.after}`
      : null;

    return [
      modeUsed === 'cold'
        ? el('p', { className: 'saved-meta' },
          `It was: ${topicsText} · ${problem.pattern}`)
        : null,
      modeUsed === 'cold' && guess
        ? el('p', { className: 'saved-meta' },
          `Your idea: ${guess} ${guessOk ? '\u2713' : '\u2717'}`)
        : null,
      levelText ? el('p', { className: 'saved-meta' }, levelText) : null,
      buildSolutionsNote(problem, modeUsed, resultUsed),
    ];
  }

  function renderSessionSaved(dialog, body, problem, info) {
    body.replaceChildren();
    const due = info.outcome.due;
    const nextScheduleText = due == null
      ? "Done. It won't come back."
      : `Next re-solve: ${fmtDate(due)} · ${fmtInDays(due)}`;
    const savedHeading = el('p', {
      className: 'saved-title',
      tabIndex: '-1',
    }, 'Saved.');
    const followUp = problem.followUp
      ? el('div', { className: 'followup-box' },
        el('strong', null, 'Interviewers often ask next:'),
        problem.followUp
      )
      : null;

    body.appendChild(
      el('div', { className: 'saved-summary' },
        savedHeading,
        el('p', { className: 'saved-meta' }, nextScheduleText),
        ...buildSavedNotes(problem, info),
        followUp,
        renderSavedActions(dialog)
      )
    );
    savedHeading.focus();
  }

  /* Mock Dialog */

  function renderMockProblemCard(item, onPick) {
    const p = item.problem;
    const chip = p.level ? levelChip(p) : ratingChip(p);
    const ctrl = buildResultButtons(() => item.result, (val) => {
      item.result = item.result === val ? null : val;
      onPick();
    });

    return el('div', { className: 'mock-problem' },
      el('div', { className: 'mock-problem-head' },
        el('div', { className: 'card-head-left' },
          el('span', { className: 'mock-problem-title' }, `#${p.lc} ${p.title}`),
          chip
        ),
        buildLeetCodeLink(p.url, false)
      ),
      ctrl.wrap
    );
  }

  function startMockCountdown(timerValue, startedAt) {
    const totalSec = 45 * 60;
    const syncCountdown = () => {
      const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
      const rem = Math.max(0, totalSec - elapsedSec);
      timerValue.textContent = rem === 0 ? 'Time.' : fmtDuration(rem * 1000);
      timerValue.classList.toggle('is-due', rem <= 5 * 60);
      if (rem === 0 && mockTimerId) {
        window.clearInterval(mockTimerId);
        mockTimerId = null;
      }
    };
    syncCountdown();
    mockTimerId = window.setInterval(syncCountdown, 1000);
  }

  function saveMockResults(dialog, items, startedAt, mockItem) {
    const perItemMs = (Date.now() - startedAt) / Math.max(1, items.length);
    const mins = Math.max(1, Math.round(perItemMs / 60000));
    let ratingBefore = null;
    let ratingAfter = null;
    for (const item of items) {
      if (!item.result) continue;
      const { ratingChange } = logAndRateAttempt(item.problem, {
        result: item.result,
        minutes: mins,
        mode: 'mock',
      });
      if (ratingChange) {
        if (ratingBefore === null) ratingBefore = ratingChange.before;
        ratingAfter = ratingChange.after;
      }
    }
    if (mockItem) mockItem.done = true;
    commit();
    dialog.close();
    if (ratingBefore !== null) {
      announce(`Saved. Unseen level ${ratingBefore} \u2192 ${ratingAfter}.`);
    } else {
      announce('Saved.');
    }
  }

  function resolveMockItems(mockItem) {
    const hasLcs = mockItem &&
      Array.isArray(mockItem.lcs) &&
      mockItem.lcs.length > 0;
    const lcs = hasLcs
      ? mockItem.lcs
      : plan.pickMock(planCtx(), `${today()}:mock-extra`);
    return lcs
      .map((lc) => getProblem(lc))
      .filter(Boolean)
      .map((problem) => ({ problem, result: null }));
  }

  function buildMockTimerPanel(timerValue) {
    return el('div', { className: 'timer-panel' },
      el('div', { className: 'timer-row' },
        timerValue,
        el('span', { className: 'meta' }, 'No hints')
      )
    );
  }

  function buildMockBody(dialog, items, timerValue, startedAt, mockItem) {
    const saveLabel = items.length > 1 ? 'Save both' : 'Save';
    const saveBtn = el('button', {
      type: 'button', className: 'btn btn-primary', disabled: true,
    }, saveLabel);
    saveBtn.addEventListener(
      'click',
      () => saveMockResults(dialog, items, startedAt, mockItem)
    );
    return el('div', { className: 'dialog-body' },
      buildMockTimerPanel(timerValue),
      ...items.map((item) => renderMockProblemCard(item, () => {
        saveBtn.disabled = items.every((it) => !it.result);
      })),
      el('div', { className: 'dialog-actions' },
        saveBtn,
        el('button', {
          type: 'button',
          className: 'btn btn-ghost',
          onClick: () => dialog.close(),
        }, 'Cancel')
      )
    );
  }

  function openMockDialog(mockItem) {
    const dialog = document.getElementById('mock-dialog');
    const shell = document.getElementById('mock-dialog-shell');
    if (!dialog || !shell) return;
    if (mockTimerId) {
      window.clearInterval(mockTimerId);
      mockTimerId = null;
    }
    const items = resolveMockItems(mockItem);
    if (items.length === 0) {
      announce('No unseen problem fits right now.');
      return;
    }
    const startedAt = Date.now();
    const timerValue = el(
      'span', { className: 'timer-value tabular' }, '45:00'
    );
    const body = buildMockBody(dialog, items, timerValue, startedAt, mockItem);
    const head = dialogHeader(
      'mock-title', 'Mock interview',
      '2 problems · 45 minutes', [], () => dialog.close()
    );
    shell.replaceChildren(head, body);
    startMockCountdown(timerValue, startedAt);
    dialog.showModal();
  }

  /* Settings Dialog */

  function downloadFile(filename, mimeType, text) {
    const blob = new Blob([text], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function csvCell(val) {
    const s = val == null ? '' : String(val);
    if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  }

  function buildCsvRow(p, entry, t) {
    const attempts = Array.isArray(entry.attempts) ? entry.attempts : [];
    const last = attempts.length > 0 ? attempts[attempts.length - 1] : null;
    const status = STATUS_LABELS[store.statusOf(save, p.lc, t)] || 'New';
    return [
      p.lc, p.title, p.topic, p.pattern, p.level || '', p.elo != null ? p.elo : '',
      status, attempts.length, last ? resultLabel(last.r) : '', last ? last.d : '',
      entry.box != null ? entry.box : '', entry.due || '', entry.clue || '', entry.mistake || '', p.url,
    ].map(csvCell).join(',');
  }

  function buildCsvExport() {
    const t = today();
    const header = [
      'lc', 'title', 'topic', 'pattern', 'level', 'rating',
      'status', 'attempts', 'last_result', 'last_date',
      'box', 'due', 'clue', 'mistake', 'url',
    ].join(',');
    const rows = [header];
    const sortedProblems = [...catalog.values()].sort((a, b) => a.lc - b.lc);

    for (const p of sortedProblems) {
      const entry = save.problems[p.lc];
      if (!entry) continue;
      const attempts = Array.isArray(entry.attempts) ? entry.attempts : [];
      if (attempts.length === 0 && !entry.clue && !entry.mistake) continue;
      rows.push(buildCsvRow(p, entry, t));
    }
    return rows.join('\n');
  }

  function buildThemeSetting() {
    return buildSegmented(
      [
        { value: 'system', label: 'System' },
        { value: 'light', label: 'Light' },
        { value: 'dark', label: 'Dark' },
      ],
      () => save.settings.theme,
      (val) => {
        save.settings.theme = val;
        applyTheme();
        commit();
      },
      'Theme'
    );
  }

  function applyPlanSettingChange(planStatusEl) {
    if (isPlanUntouched()) {
      save.plan = plan.build(planCtx());
      if (planStatusEl) planStatusEl.hidden = true;
      commit();
      return;
    }
    if (planStatusEl) {
      planStatusEl.textContent = 'Applies from tomorrow.';
      planStatusEl.hidden = false;
    }
    commit();
    announce('Applies from tomorrow.');
  }

  function buildPathFirstSetting() {
    return buildSegmented(
      [
        { value: 'on', label: 'On' },
        { value: 'off', label: 'Off' },
      ],
      () => (save.settings.pathFirst === false ? 'off' : 'on'),
      (val) => {
        save.settings.pathFirst = val === 'on';
        save.plan = plan.rebuild(planCtx(), save.plan, sessionPlanKey());
        commit();
        announce('Today is updated.');
      },
      'Path first'
    );
  }

  function buildMinutesSetting(planStatusEl) {
    const cur = save.settings.minutes || 180;
    const opts = MINUTE_OPTIONS.some((o) => o.value === cur)
      ? MINUTE_OPTIONS
      : MINUTE_OPTIONS
        .concat([{ value: cur, label: `${cur} min` }])
        .sort((a, b) => a.value - b.value);
    return el('select', {
      id: 'setting-minutes',
      className: 'select',
      onChange: (e) => {
        save.settings.minutes = Number(e.target.value);
        applyPlanSettingChange(planStatusEl);
      },
    }, opts.map((opt) => el('option', {
      value: String(opt.value),
      selected: opt.value === cur,
    }, opt.label)));
  }

  function isValidDateInput(val) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(val);
    if (!m) return false;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === mo - 1 &&
      dt.getUTCDate() === d;
  }

  function bindInterviewDate(dateInput, clearBtn, planStatusEl) {
    dateInput.addEventListener('change', (e) => {
      const val = e.target.value;
      save.settings.interviewDate = val && isValidDateInput(val) ? val : null;
      clearBtn.disabled = !save.settings.interviewDate;
      applyPlanSettingChange(planStatusEl);
    });
    clearBtn.addEventListener('click', () => {
      dateInput.value = '';
      save.settings.interviewDate = null;
      clearBtn.disabled = true;
      applyPlanSettingChange(planStatusEl);
    });
  }

  function buildInterviewDateSetting(planStatusEl) {
    const clearBtn = el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      disabled: !save.settings.interviewDate,
    }, 'Clear');
    const dateInput = el('input', {
      id: 'setting-interview-date',
      type: 'date',
      className: 'input',
      value: save.settings.interviewDate || '',
      'aria-describedby': 'setting-interview-help',
    });
    bindInterviewDate(dateInput, clearBtn, planStatusEl);
    return el('div', { className: 'setting-field-group' },
      el('div', { className: 'date-row' }, dateInput, clearBtn),
      el('p', {
        id: 'setting-interview-help',
        className: 'meta',
        style: { margin: '0' },
      },
      'Your interview date, or the day you want to be ready. The plan ' +
        'paces the path to finish a week before it, then moves to ' +
        'unseen problems and mocks.'
      )
    );
  }

  async function handleImportFile(fileInput, statusMsg, dialog) {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const imported = store.parseImport(parsed, storeCtx());
      if (!window.confirm('Replace your progress with this file?')) return;
      save = imported;
      ensurePlan();
      applyTheme();
      commit();
      statusMsg.hidden = true;
      dialog.close();
      announce('Save imported.');
    } catch (_) {
      statusMsg.textContent = 'That file is not a save.';
      statusMsg.hidden = false;
      announce('That file is not a save.');
    }
  }

  function handleResetSave(dialog) {
    if (!window.confirm('Reset all progress? Export a save first if you want a copy.')) return;
    save = store.emptySave();
    ensurePlan();
    applyTheme();
    commit();
    dialog.close();
    announce('Progress reset.');
  }

  function buildDataSettings(dialog) {
    const statusMsg = el('p', { className: 'status-msg', hidden: true });
    const fileInput = el('input', {
      type: 'file',
      accept: '.json,application/json',
      className: 'visually-hidden',
      onChange: () => handleImportFile(fileInput, statusMsg, dialog),
    });

    return el('div', { className: 'setting-row' },
      el('span', { className: 'setting-label' }, 'Your data'),
      fileInput,
      el('div', { className: 'data-actions' },
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          onClick: () => downloadFile(`dsa-speedrun-save-${today()}.json`, 'application/json', JSON.stringify(save, null, 2)),
        }, 'Export save'),
        el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => fileInput.click() }, 'Import save'),
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          onClick: () => downloadFile(`dsa-speedrun-${today()}.csv`, 'text/csv;charset=utf-8', buildCsvExport()),
        }, 'Export CSV'),
        el('button', { type: 'button', className: 'btn btn-danger-ghost btn-sm', onClick: () => handleResetSave(dialog) }, 'Reset everything')
      ),
      statusMsg
    );
  }

  function settingRow(label, control, htmlFor) {
    const labelEl = htmlFor
      ? el('label', { className: 'setting-label', htmlFor }, label)
      : el('span', { className: 'setting-label' }, label);
    return el('div', { className: 'setting-row' }, labelEl, control);
  }

  function buildSettingsBody(dialog) {
    const planStatusEl = el('p', {
      className: 'meta', hidden: true, style: { margin: '0' },
    });
    const minutesRow = settingRow(
      'Daily time', buildMinutesSetting(planStatusEl), 'setting-minutes'
    );
    const dateRow = settingRow(
      'Interview date',
      buildInterviewDateSetting(planStatusEl),
      'setting-interview-date'
    );
    const note = 'Saved in this browser. ' +
      'Export a save to move it to another device.';
    const pathFirstNote = 'On: until you have tried every core problem, ' +
      'Today fills your time with new core problems, with no unseen ' +
      'problems or mocks. Off: Today mixes in unseen problems.';
    return el('div', { className: 'dialog-body' },
      settingRow('Theme', buildThemeSetting()),
      minutesRow,
      dateRow,
      planStatusEl,
      settingRow('Path first', buildPathFirstSetting()),
      el('p', { className: 'tiny', style: { margin: '0' } }, pathFirstNote),
      buildDataSettings(dialog),
      el('p', { className: 'tiny', style: { margin: '0' } }, note)
    );
  }

  function openSettingsDialog() {
    const dialog = document.getElementById('settings-dialog');
    const shell = document.getElementById('settings-dialog-shell');
    if (!dialog || !shell) return;

    shell.replaceChildren(
      dialogHeader('settings-title', 'Settings', null, [], () => dialog.close()),
      buildSettingsBody(dialog)
    );
    dialog.showModal();
  }

  /* Navigation & Lifecycle */

  function render() {
    ensurePlan();
    refreshTopBar();
    const main = document.getElementById('main-content');
    if (!main) return;
    main.replaceChildren();

    const { route, param } = parseRoute();
    const views = window.DSA && window.DSA.views;
    if (views && views[route] && typeof views[route].render === 'function') {
      views[route].render(main, param);
    }
  }

  function commit() {
    store.persist(save);
    render();
  }

  function go(hash) {
    const normalized = hash.startsWith('#') ? hash : `#${hash}`;
    if (window.location.hash === normalized) render();
    else window.location.hash = normalized;
  }

  function restoreTodayFocus() {
    const active = document.activeElement;
    const focused = active && active.closest
      ? active.closest('[data-plan-key]')
      : null;
    const planKey = focused ? focused.dataset.planKey : null;
    render();
    if (planKey) {
      const btn = document.querySelector(`[data-plan-key="${planKey}"]`);
      if (btn) btn.focus();
    }
  }

  function bindDialogClose(id) {
    const dialog = document.getElementById(id);
    if (!dialog) return;
    setupLightDismissFallback(dialog);
    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
      if (id === 'session-dialog') clearSessionTimer();
      if (id === 'mock-dialog' && mockTimerId) {
        window.clearInterval(mockTimerId);
        mockTimerId = null;
      }
      updateSessionPill();
      const isPlanDialog = id === 'session-dialog' || id === 'drill-dialog';
      if (isPlanDialog && parseRoute().route === 'today') {
        restoreTodayFocus();
      }
    });
  }

  function bindGlobalEvents() {
    if (darkMql && typeof darkMql.addEventListener === 'function') {
      darkMql.addEventListener('change', () => {
        if (save.settings.theme === 'system') applyTheme();
      });
    }
    window.addEventListener('storage', (e) => {
      if (e.key !== store.KEY_V2) return;
      save = store.load(storeCtx());
      ensurePlan();
      render();
    });
    window.addEventListener('hashchange', () => {
      render();
    });
  }

  function bindChrome() {
    const themeBtn = document.getElementById('theme-btn');
    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        save.settings.theme = nextThemeInCycle(save.settings.theme || 'system');
        applyTheme();
        store.persist(save);
      });
    }
    const settingsBtn = document.getElementById('settings-btn');
    if (settingsBtn) settingsBtn.addEventListener('click', openSettingsDialog);
    const pill = document.getElementById('session-pill');
    if (pill) {
      pill.addEventListener('click', () => {
        const s = save.session;
        if (s) openSession(s.lc, s.mode, s.planKey);
      });
    }
    const dialogIds = [
      'session-dialog', 'drill-dialog', 'mock-dialog', 'settings-dialog',
    ];
    for (const id of dialogIds) {
      bindDialogClose(id);
    }
    bindGlobalEvents();
  }

  function init() {
    ensurePlan();
    bindChrome();
    render();
  }

  window.DSA = window.DSA || {};
  window.DSA.app = {
    catalog,
    topics,
    coreOrder,
    isCore,
    get save() {
      return save;
    },
    today,
    planCtx,
    getProblem,
    commit,
    openSession,
    startItem,
    addOneMore,
    onQuizRoundDone,
    openMockDialog,
    go,
  };

  window.DSA.ui = {
    el,
    statusDot,
    levelChip,
    ratingChip,
    resultChip,
    checkSvg,
    dialogHeader,
    buildLeetCodeLink,
    solutionsUrl,
    problemRow,
    resultLabel,
    fmtDate,
    fmtAgo,
    fmtDuration,
    announce,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
