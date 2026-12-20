(() => {
  'use strict';

  const store = window.DSA && window.DSA.store;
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

  const COLD_BANDS = [
    [1300, 1700],
    [1500, 1900],
    [1700, 2100],
  ];

  const BOOLEAN_PROPS = new Set([
    'disabled', 'checked', 'selected', 'hidden', 'autofocus', 'required', 'readOnly',
  ]);

  function mapLadderTopic(topic, pattern) {
    const p = pattern || '';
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
  let showAllDue = false;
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

  function latestAttemptOn(lc, isoDate) {
    const entry = save.problems[lc];
    if (!entry || !Array.isArray(entry.attempts)) return null;
    for (let i = entry.attempts.length - 1; i >= 0; i -= 1) {
      if (entry.attempts[i].d === isoDate) return entry.attempts[i];
    }
    return null;
  }

  function hasAnyAttempt(lc) {
    const entry = save.problems[lc];
    return Boolean(entry && Array.isArray(entry.attempts) && entry.attempts.length > 0);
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

  /* Today picks */

  function nextUnattemptedCoreLcs(count, excludeSet = new Set()) {
    const out = [];
    for (const lc of coreOrder) {
      if (out.length >= count) break;
      if (excludeSet.has(lc) || hasAnyAttempt(lc)) continue;
      out.push(lc);
    }
    return out;
  }

  function pickColdLc(band, excludeLc = null) {
    const [low, high] = band || [1500, 1900];
    const pool = [];
    for (const p of catalog.values()) {
      if (p.core !== null) continue;
      if (p.elo == null || p.elo < low || p.elo > high) continue;
      if (hasAnyAttempt(p.lc)) continue;
      pool.push(p.lc);
    }
    if (pool.length === 0) return null;
    const filtered = excludeLc != null && pool.length > 1
      ? pool.filter((lc) => lc !== excludeLc)
      : pool;
    return filtered[Math.floor(Math.random() * filtered.length)];
  }

  function ensureToday() {
    const t = today();
    if (save.today && save.today.date === t) return false;
    save.today = {
      date: t,
      newLcs: nextUnattemptedCoreLcs(save.settings.newPerDay || 3),
      coldLc: pickColdLc(save.settings.coldBand),
    };
    store.persist(save);
    return true;
  }

  function syncNewPerDayToday() {
    const t = today();
    if (!save.today || save.today.date !== t) return;
    const target = save.settings.newPerDay || 3;
    const keptAttempted = save.today.newLcs.filter((lc) => latestAttemptOn(lc, t) !== null);
    const unattempted = save.today.newLcs.filter((lc) => latestAttemptOn(lc, t) === null);
    const neededUnattempted = Math.max(0, target - keptAttempted.length);
    let nextUnattempted = unattempted.slice(0, neededUnattempted);
    if (nextUnattempted.length < neededUnattempted) {
      const exclude = new Set([...keptAttempted, ...nextUnattempted]);
      nextUnattempted = nextUnattempted.concat(nextUnattemptedCoreLcs(neededUnattempted - nextUnattempted.length, exclude));
    }
    const nextSet = new Set([...keptAttempted, ...nextUnattempted]);
    const ordered = save.today.newLcs.filter((lc) => nextSet.has(lc));
    for (const lc of nextUnattempted) {
      if (!ordered.includes(lc)) ordered.push(lc);
    }
    save.today.newLcs = ordered;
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

  /* Today Screen */

  function renderTodayHeader(t) {
    const st = store.streak(save, t);
    const metaText = st > 0 ? `${fmtDate(t)} · ${st}-day streak` : fmtDate(t);
    return el('div', { className: 'page-head' },
      el('h1', { className: 'page-title' }, 'Today'),
      el('p', { className: 'meta', style: { margin: '4px 0 0' } }, metaText)
    );
  }

  function renderAllDoneBanner(t, due, newLcs, coldLc) {
    const newAllDone = newLcs.every((lc) => latestAttemptOn(lc, t) !== null);
    const coldAllDone = coldLc == null || latestAttemptOn(coldLc, t) !== null;
    if (due.length > 0 || !newAllDone || !coldAllDone) return null;
    return el('div', { className: 'all-done' },
      el('span', { className: 'all-done-icon' }, checkSvg()),
      el('span', null, 'All done for today.')
    );
  }

  function buildDueRow(lc) {
    const p = getProblem(lc);
    if (!p) return null;
    const entry = save.problems[lc];
    const last = entry && entry.attempts.length ? entry.attempts[entry.attempts.length - 1] : null;
    const meta = last ? `Last: ${resultLabel(last.r).toLowerCase()} · ${fmtAgo(last.d)}` : '';
    return problemRow(p, { mode: 'review', meta });
  }

  function renderDueCard(due) {
    if (due.length === 0) return null;
    const shown = showAllDue ? due : due.slice(0, 8);
    const toggleBtn = due.length > 8
      ? el('div', { className: 'card-footer' },
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          onClick: () => {
            showAllDue = !showAllDue;
            render();
          },
        }, showAllDue ? 'Show fewer' : `Show all (${due.length})`)
      )
      : null;

    return el('section', { id: 'today-due-card', className: 'card', 'aria-labelledby': 'today-due-title' },
      el('div', { className: 'card-head' },
        el('div', { className: 'card-head-left' },
          el('h2', { id: 'today-due-title', className: 'card-title' }, 'Re-solve'),
          el('span', { className: 'chip' }, String(due.length))
        )
      ),
      el('p', { className: 'card-helper' }, 'From a blank editor. The pattern stays hidden.'),
      el('div', { className: 'problem-list' }, shown.map(buildDueRow)),
      toggleBtn
    );
  }

  function groupNewProblems(newLcs) {
    const groups = [];
    const groupByKey = new Map();
    for (const lc of newLcs) {
      const p = getProblem(lc);
      if (!p) continue;
      const key = `${p.topic} · ${p.pattern}`;
      let grp = groupByKey.get(key);
      if (!grp) {
        grp = { key, when: p.when, idea: p.idea, problems: [] };
        groupByKey.set(key, grp);
        groups.push(grp);
      }
      grp.problems.push(p);
    }
    return groups;
  }

  function renderNewGroup(grp, t) {
    const rows = grp.problems.map((p) => {
      const todayAttempt = latestAttemptOn(p.lc, t);
      return problemRow(p, { mode: 'new', todayResult: todayAttempt ? todayAttempt.r : null });
    });
    const notes = (grp.when || grp.idea)
      ? el('div', { className: 'pattern-notes' },
        grp.when ? el('p', null, el('span', { className: 'pattern-note-label' }, 'When: '), grp.when) : null,
        grp.idea ? el('p', null, el('span', { className: 'pattern-note-label' }, 'Idea: '), grp.idea) : null
      )
      : null;

    return el('div', { className: 'pattern-group' },
      el('h3', { className: 'pattern-group-head' }, grp.key),
      notes,
      el('div', { className: 'problem-list' }, rows)
    );
  }

  function renderNewCard(newLcs, t) {
    if (newLcs.length === 0) return null;
    const groups = groupNewProblems(newLcs);
    const nextExtra = nextUnattemptedCoreLcs(1, new Set(newLcs));
    const footer = nextExtra.length > 0
      ? el('div', { className: 'card-footer' },
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          onClick: () => {
            save.today.newLcs.push(nextExtra[0]);
            const added = getProblem(nextExtra[0]);
            commit();
            if (added) announce(`Added #${added.lc} ${added.title}.`);
          },
        }, 'One more')
      )
      : null;

    return el('section', { id: 'today-new-card', className: 'card', 'aria-labelledby': 'today-new-title' },
      el('div', { className: 'card-head' }, el('h2', { id: 'today-new-title', className: 'card-title' }, 'New')),
      groups.map((grp) => renderNewGroup(grp, t)),
      footer
    );
  }

  function renderColdCard(coldLc, t) {
    const coldProblem = coldLc != null ? getProblem(coldLc) : null;
    if (!coldProblem) return null;
    const [low, high] = save.settings.coldBand || [1500, 1900];
    const coldAttempt = latestAttemptOn(coldProblem.lc, t);

    return el('section', { id: 'today-cold-card', className: 'card', 'aria-labelledby': 'today-cold-title' },
      el('div', { className: 'card-head' }, el('h2', { id: 'today-cold-title', className: 'card-title' }, 'Unseen problem')),
      el('p', { className: 'card-helper' }, `Topic hidden. Rated ${low}\u2013${high}.`),
      el('div', { className: 'problem-list' },
        problemRow(coldProblem, { mode: 'cold', todayResult: coldAttempt ? coldAttempt.r : null })
      ),
      el('div', { className: 'card-footer' },
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          onClick: () => {
            const nextCold = pickColdLc(save.settings.coldBand, coldProblem.lc);
            if (nextCold == null) return;
            save.today.coldLc = nextCold;
            commit();
            announce('Picked another unseen problem.');
          },
        }, 'Another')
      )
    );
  }

  function renderMiniCard(titleId, title, subtitle, onStart) {
    return el('section', { className: 'card mini-card', 'aria-labelledby': titleId },
      el('div', { className: 'mini-card-copy' },
        el('h2', { id: titleId, className: 'card-title' }, title),
        el('p', { className: 'meta' }, subtitle)
      ),
      el('div', null,
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          'aria-describedby': titleId,
          onClick: onStart,
        }, 'Start')
      )
    );
  }

  function renderTodayExtras() {
    return el('div', { className: 'today-pair' },
      renderMiniCard('today-quiz-title', 'Pattern quiz', '10 questions · about 3 minutes', () => go('#quiz')),
      renderMiniCard('today-mock-title', 'Mock interview', '2 problems · 45 minutes', openMockDialog)
    );
  }

  function renderToday(root) {
    ensureToday();
    const t = today();
    const due = store.dueLcs(save, t);
    const newLcs = (save.today && save.today.newLcs) || [];
    const coldLc = save.today ? save.today.coldLc : null;

    root.appendChild(
      el('div', { className: 'today-layout' },
        renderTodayHeader(t),
        renderAllDoneBanner(t, due, newLcs, coldLc),
        renderDueCard(due),
        renderNewCard(newLcs, t),
        renderColdCard(coldLc, t),
        renderTodayExtras()
      )
    );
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

  function nextTodayTarget() {
    const t = today();
    const due = store.dueLcs(save, t);
    if (due.length > 0) return { lc: due[0], mode: 'review' };
    const newLcs = (save.today && save.today.newLcs) || [];
    for (const lc of newLcs) {
      if (latestAttemptOn(lc, t) === null) return { lc, mode: 'new' };
    }
    const coldLc = save.today ? save.today.coldLc : null;
    if (coldLc != null && latestAttemptOn(coldLc, t) === null) {
      return { lc: coldLc, mode: 'cold' };
    }
    return null;
  }

  function sessionEyebrow(problem, mode) {
    if (mode === 'review') return 'Re-solve · pattern hidden';
    if (mode === 'cold') return 'Unseen · topic hidden';
    return `${problem.topic} · ${problem.pattern}`;
  }

  function openSession(lc, mode) {
    const problem = getProblem(lc);
    if (!problem) return;

    if (!save.session || save.session.lc !== problem.lc) {
      save.session = {
        lc: problem.lc,
        mode: mode || 'browse',
        startedAt: Date.now(),
        pausedAt: null,
        pausedMs: 0,
        hints: 0,
      };
      store.persist(save);
    }

    const dialog = document.getElementById('session-dialog');
    const shell = document.getElementById('session-dialog-shell');
    if (!dialog || !shell) return;

    renderSessionDialog(dialog, shell, problem);
    if (!dialog.open) dialog.showModal();
    updateSessionPill();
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

  function saveSessionAttempt(dialog, body, problem, s, form) {
    const result = form.getResult();
    if (!result) return;
    const mins = Math.max(1, Math.round(Number(form.minInput.value) || 1));
    const modeUsed = s.mode;
    const outcome = store.logAttempt(save, problem.lc, {
      result,
      minutes: mins,
      clue: form.clueInput.value.trim(),
      mistake: form.mistakeInput.value.trim(),
      mode: modeUsed,
    }, storeCtx());

    save.session = null;
    if (sessionTimerId) {
      window.clearInterval(sessionTimerId);
      sessionTimerId = null;
    }
    commit();
    renderSessionSaved(dialog, body, problem, modeUsed, outcome);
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

  function buildSessionForm(s, entry, onSave) {
    let selectedResult = s.hints > 0 ? 'hint' : null;
    let minutesEdited = false;
    const inputs = createSessionInputs(s, entry, () => { minutesEdited = true; });
    const saveBtn = el('button', { type: 'button', className: 'btn btn-primary', disabled: !selectedResult }, 'Save');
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
      fields: [
        labeledField('How did it go?', resultCtrl.wrap),
        labeledField('Minutes', inputs.minInput, 'session-minutes'),
        labeledField('Clue', inputs.clueInput, 'session-clue'),
        labeledField('Mistake', inputs.mistakeInput, 'session-mistake'),
        el('div', { className: 'dialog-actions' }, saveBtn),
      ],
    };
    saveBtn.addEventListener('click', () => onSave(form));
    return form;
  }

  function renderSessionDialog(dialog, shell, problem) {
    if (sessionTimerId) {
      window.clearInterval(sessionTimerId);
      sessionTimerId = null;
    }

    const s = save.session;
    const entry = save.problems[problem.lc] || null;
    const chips = [levelChip(problem), ratingChip(problem)].filter(Boolean);
    shell.replaceChildren();
    shell.appendChild(
      dialogHeader('session-title', `#${problem.lc} ${problem.title}`, sessionEyebrow(problem, s.mode), chips, () => dialog.close())
    );

    const body = el('div', { className: 'dialog-body' });
    const form = buildSessionForm(s, entry, (f) => saveSessionAttempt(dialog, body, problem, s, f));
    const timer = createSessionTimer(s, form.minInput, form.isMinutesEdited);
    const hints = createSessionHints(problem, s, () => {
      form.selectHintIfUnset();
      timer.syncTimer();
    });

    body.append(
      ...[
        renderReviewMeta(s, entry),
        el('div', { className: 'dialog-actions' }, buildLeetCodeLink(problem.url, true)),
        timer.panel,
        hints,
        ...form.fields,
      ].filter(Boolean)
    );
    shell.appendChild(body);
  }

  function renderSavedActions(dialog, nextTarget) {
    return el('div', { className: 'dialog-actions' },
      nextTarget
        ? el('button', {
          type: 'button',
          className: 'btn btn-primary',
          onClick: () => openSession(nextTarget.lc, nextTarget.mode),
        }, 'Next')
        : null,
      el('button', {
        type: 'button',
        className: 'btn btn-secondary',
        onClick: () => dialog.close(),
      }, 'Close')
    );
  }

  function renderSessionSaved(dialog, body, problem, modeUsed, outcome) {
    body.replaceChildren();
    const nextScheduleText = outcome.due == null
      ? "Done. It won't come back."
      : `Next re-solve: ${fmtDate(outcome.due)} · ${fmtInDays(outcome.due)}`;
    const savedHeading = el('p', { className: 'saved-title', tabIndex: '-1' }, 'Saved.');

    body.appendChild(
      el('div', { className: 'saved-summary' },
        savedHeading,
        el('p', { className: 'saved-meta' }, nextScheduleText),
        modeUsed === 'cold'
          ? el('p', { className: 'saved-meta' }, `It was: ${problem.topic} · ${problem.pattern}`)
          : null,
        problem.followUp
          ? el('div', { className: 'followup-box' },
            el('strong', null, 'Interviewers often ask next:'),
            problem.followUp
          )
          : null,
        renderSavedActions(dialog, nextTodayTarget())
      )
    );
    savedHeading.focus();
  }

  /* Mock Dialog */

  function pickMockProblems() {
    const reviewPool = [];
    for (const p of catalog.values()) {
      if (p.core === null) continue;
      const entry = save.problems[p.lc];
      if (entry && entry.attempts.length > 0 && (entry.box == null || entry.box <= 2)) {
        reviewPool.push(p);
      }
    }
    let first = null;
    if (reviewPool.length > 0) {
      first = reviewPool[Math.floor(Math.random() * reviewPool.length)];
    } else {
      const nextNew = nextUnattemptedCoreLcs(1);
      if (nextNew.length > 0) first = getProblem(nextNew[0]);
      else if (coreOrder.length > 0) first = getProblem(coreOrder[Math.floor(Math.random() * coreOrder.length)]);
    }

    const coldLc = save.today ? save.today.coldLc : null;
    const secondLc = pickColdLc(save.settings.coldBand, coldLc);
    const second = secondLc != null ? getProblem(secondLc) : null;
    return [first, second].filter(Boolean);
  }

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

  function saveMockResults(dialog, items, startedAt) {
    const mins = Math.max(1, Math.round((Date.now() - startedAt) / 60000 / 2));
    for (const item of items) {
      if (!item.result) continue;
      store.logAttempt(save, item.problem.lc, { result: item.result, minutes: mins, mode: 'mock' }, storeCtx());
    }
    commit();
    dialog.close();
    announce('Saved.');
  }

  function openMockDialog() {
    const dialog = document.getElementById('mock-dialog');
    const shell = document.getElementById('mock-dialog-shell');
    if (!dialog || !shell) return;
    if (mockTimerId) {
      window.clearInterval(mockTimerId);
      mockTimerId = null;
    }

    const items = pickMockProblems().map((problem) => ({ problem, result: null }));
    const startedAt = Date.now();
    const timerValue = el('span', { className: 'timer-value tabular' }, '45:00');
    const saveBtn = el('button', { type: 'button', className: 'btn btn-primary', disabled: true }, 'Save both');
    saveBtn.addEventListener('click', () => saveMockResults(dialog, items, startedAt));

    const body = el('div', { className: 'dialog-body' },
      el('div', { className: 'timer-panel' }, el('div', { className: 'timer-row' }, timerValue, el('span', { className: 'meta' }, 'No hints'))),
      ...items.map((item) => renderMockProblemCard(item, () => {
        saveBtn.disabled = items.every((it) => !it.result);
      })),
      el('div', { className: 'dialog-actions' },
        saveBtn,
        el('button', { type: 'button', className: 'btn btn-ghost', onClick: () => dialog.close() }, 'Cancel')
      )
    );

    shell.replaceChildren(
      dialogHeader('mock-title', 'Mock interview', '2 problems · 45 minutes', [], () => dialog.close()),
      body
    );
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

  function buildNewPerDaySetting() {
    return buildSegmented(
      [1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) })),
      () => save.settings.newPerDay,
      (val) => {
        save.settings.newPerDay = val;
        syncNewPerDayToday();
        commit();
      },
      'New problems per day'
    );
  }

  function buildColdBandSetting() {
    return buildSegmented(
      COLD_BANDS.map((band) => ({
        value: band,
        label: `${band[0]}\u2013${band[1]}`,
        match: (cur) => Array.isArray(cur) && cur[0] === band[0] && cur[1] === band[1],
      })),
      () => save.settings.coldBand,
      (band) => {
        save.settings.coldBand = [band[0], band[1]];
        const t = today();
        if (save.today && save.today.date === t) {
          const curCold = save.today.coldLc != null ? getProblem(save.today.coldLc) : null;
          const coldDoneToday = curCold && latestAttemptOn(curCold.lc, t) !== null;
          const outOfBand = !curCold || curCold.elo == null || curCold.elo < band[0] || curCold.elo > band[1];
          if (!coldDoneToday && outOfBand) save.today.coldLc = pickColdLc(save.settings.coldBand);
        }
        commit();
      },
      'Unseen problem rating'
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
      ensureToday();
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
    ensureToday();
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

  function settingRow(label, control) {
    return el('div', { className: 'setting-row' }, el('span', { className: 'setting-label' }, label), control);
  }

  function openSettingsDialog() {
    const dialog = document.getElementById('settings-dialog');
    const shell = document.getElementById('settings-dialog-shell');
    if (!dialog || !shell) return;

    const body = el('div', { className: 'dialog-body' },
      settingRow('Theme', buildThemeSetting()),
      settingRow('New problems per day', buildNewPerDaySetting()),
      settingRow('Unseen problem rating', buildColdBandSetting()),
      buildDataSettings(dialog),
      el('p', { className: 'tiny', style: { margin: '0' } },
        'Saved in this browser. Export a save to move it to another device.'
      )
    );

    shell.replaceChildren(
      dialogHeader('settings-title', 'Settings', null, [], () => dialog.close()),
      body
    );
    dialog.showModal();
  }

  /* Navigation & Lifecycle */

  function render() {
    refreshTopBar();
    const main = document.getElementById('main-content');
    if (!main) return;
    main.replaceChildren();

    const { route, param } = parseRoute();
    const views = window.DSA && window.DSA.views;
    if (route !== 'today' && views && views[route] && typeof views[route].render === 'function') {
      views[route].render(main, param);
      return;
    }
    renderToday(main);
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

  function bindDialogClose(id) {
    const dialog = document.getElementById(id);
    if (!dialog) return;
    setupLightDismissFallback(dialog);
    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
      if (id === 'session-dialog' && sessionTimerId) {
        window.clearInterval(sessionTimerId);
        sessionTimerId = null;
      }
      if (id === 'mock-dialog' && mockTimerId) {
        window.clearInterval(mockTimerId);
        mockTimerId = null;
      }
      updateSessionPill();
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
      ensureToday();
      render();
    });
    window.addEventListener('hashchange', () => {
      showAllDue = false;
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
        if (save.session) openSession(save.session.lc, save.session.mode);
      });
    }
    for (const id of ['session-dialog', 'mock-dialog', 'settings-dialog']) bindDialogClose(id);
    bindGlobalEvents();
  }

  function init() {
    ensureToday();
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
    commit,
    openSession,
    go,
  };

  window.DSA.ui = {
    el,
    statusDot,
    levelChip,
    problemRow,
    resultLabel,
    fmtDate,
    fmtAgo,
    announce,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
