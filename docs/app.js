(() => {
  'use strict';

  const STORAGE_KEY = 'dsa_speedrun_quest_save_v1';
  const PAGE_SIZE = 80;
  const STATUS_OPTIONS = ['Todo', 'Solved', 'Needed Hint', 'Re-solve'];

  const TOPIC_ICONS = {
    'Arrays Hashing & Prefix Sum': '<rect x="2" y="3" width="12" height="3" fill="#4cc9f0"/><rect x="2" y="7" width="12" height="3" fill="#ffd166"/><rect x="2" y="11" width="8" height="3" fill="#38d9a9"/>',
    'Two Pointers': '<polygon points="2,8 6,4 6,12" fill="#38d9a9"/><polygon points="14,8 10,4 10,12" fill="#ff5c7c"/><rect x="6" y="7" width="4" height="2" fill="#ffd166"/>',
    'Sliding Window': '<rect x="1" y="4" width="14" height="8" fill="none" stroke="#4cc9f0" stroke-width="2"/><rect x="5" y="6" width="6" height="4" fill="#ffd166"/>',
    'Binary Search': '<circle cx="6" cy="6" r="4" fill="none" stroke="#ffd166" stroke-width="2"/><rect x="9" y="9" width="5" height="2" fill="#4cc9f0"/>',
    'Stack & Monotonic Stack': '<rect x="3" y="11" width="10" height="3" fill="#ff5c7c"/><rect x="3" y="7" width="10" height="3" fill="#ffd166"/><rect x="3" y="3" width="10" height="3" fill="#38d9a9"/>',
    'Linked List & Design': '<rect x="1" y="6" width="4" height="4" fill="#4cc9f0"/><rect x="5" y="7" width="2" height="2" fill="#ffd166"/><rect x="7" y="6" width="4" height="4" fill="#38d9a9"/><rect x="11" y="7" width="2" height="2" fill="#ffd166"/><rect x="13" y="6" width="2" height="4" fill="#ff5c7c"/>',
    'Trees & BST': '<rect x="6" y="2" width="4" height="3" fill="#38d9a9"/><rect x="2" y="7" width="4" height="3" fill="#4cc9f0"/><rect x="10" y="7" width="4" height="3" fill="#4cc9f0"/><rect x="5" y="11" width="6" height="3" fill="#ffd166"/>',
    'Heaps & Intervals': '<polygon points="8,2 14,13 2,13" fill="#ffd166"/><rect x="5" y="9" width="6" height="2" fill="#151b2e"/>',
    'Greedy': '<rect x="3" y="4" width="10" height="8" fill="#ffd166"/><rect x="5" y="2" width="6" height="2" fill="#ff5c7c"/><rect x="7" y="7" width="2" height="3" fill="#151b2e"/>',
    'Graphs (BFS DFS Topo DSU Dijkstra)': '<circle cx="4" cy="4" r="2" fill="#38d9a9"/><circle cx="12" cy="4" r="2" fill="#4cc9f0"/><circle cx="8" cy="12" r="2" fill="#ff5c7c"/><line x1="4" y1="4" x2="12" y2="4" stroke="#ffd166" stroke-width="1.5"/><line x1="4" y1="4" x2="8" y2="12" stroke="#ffd166" stroke-width="1.5"/><line x1="12" y1="4" x2="8" y2="12" stroke="#ffd166" stroke-width="1.5"/>',
    'Backtracking Tries & Bit Manipulation': '<rect x="2" y="2" width="3" height="3" fill="#c084fc"/><rect x="6" y="6" width="3" height="3" fill="#38d9a9"/><rect x="11" y="2" width="3" height="3" fill="#4cc9f0"/><rect x="6" y="11" width="4" height="3" fill="#ffd166"/>',
    'Dynamic Programming': '<rect x="2" y="2" width="5" height="5" fill="#4cc9f0"/><rect x="9" y="2" width="5" height="5" fill="#ffd166"/><rect x="2" y="9" width="5" height="5" fill="#38d9a9"/><rect x="9" y="9" width="5" height="5" fill="#ff5c7c"/>',
  };

  const problems = Array.isArray(window.DSA_PROBLEMS) ? window.DSA_PROBLEMS : [];
  const topicOrder = [];
  const problemsByTopic = new Map();

  for (const p of problems) {
    if (!problemsByTopic.has(p.topic)) {
      problemsByTopic.set(p.topic, []);
      topicOrder.push(p.topic);
    }
    problemsByTopic.get(p.topic).push(p);
  }

  function loadSave() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return { progress: {}, streakDays: 0, lastActiveDate: null, theme: 'dark', crt: true };
      }
      const parsed = JSON.parse(raw);
      return {
        progress: parsed.progress && typeof parsed.progress === 'object' ? parsed.progress : {},
        streakDays: Number(parsed.streakDays) || 0,
        lastActiveDate: parsed.lastActiveDate || null,
        theme: parsed.theme === 'light' ? 'light' : 'dark',
        crt: parsed.crt !== false,
      };
    } catch {
      return { progress: {}, streakDays: 0, lastActiveDate: null, theme: 'dark', crt: true };
    }
  }

  let save = loadSave();

  function persistSave() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(save));
    } catch {
      // Ignore storage quota errors safely.
    }
  }

  function getEntry(id) {
    return save.progress[id] || { status: 'Todo', notes: '' };
  }

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function touchStreak() {
    const today = todayIso();
    if (save.lastActiveDate === today) return;
    if (save.lastActiveDate) {
      const prev = new Date(`${save.lastActiveDate}T00:00:00Z`);
      const curr = new Date(`${today}T00:00:00Z`);
      const diffDays = Math.round((curr - prev) / 86400000);
      save.streakDays = diffDays === 1 ? save.streakDays + 1 : 1;
    } else {
      save.streakDays = 1;
    }
    save.lastActiveDate = today;
  }

  function updateProblemEntry(id, patch) {
    const prev = getEntry(id);
    const next = { ...prev, ...patch };
    if (patch.status === 'Solved' && prev.status !== 'Solved') {
      touchStreak();
    }
    if (next.status === 'Todo' && !next.notes) {
      delete save.progress[id];
    } else {
      save.progress[id] = next;
    }
    persistSave();
  }

  // DOM References
  const cardsView = document.getElementById('cards-view');
  const globalTableView = document.getElementById('global-table-view');
  const topicCardsGrid = document.getElementById('topic-cards-grid');
  const cardSearchInput = document.getElementById('card-search-input');

  const hudSolved = document.getElementById('hud-solved');
  const hudPct = document.getElementById('hud-pct');
  const hudRank = document.getElementById('hud-rank');
  const hudStreak = document.getElementById('hud-streak');
  const globalProgress = document.getElementById('global-progress');
  const globalProgressFill = document.getElementById('global-progress-fill');

  const themeToggleBtn = document.getElementById('theme-toggle-btn');
  const crtToggleBtn = document.getElementById('crt-toggle-btn');
  const crtOverlay = document.getElementById('crt-overlay');
  const nextQuestBtn = document.getElementById('next-quest-btn');
  const srAnnouncer = document.getElementById('sr-announcer');

  const dialog = document.getElementById('quest-dialog');
  const closeDialogBtn = document.getElementById('close-dialog-btn');
  const dialogTopicMeta = document.getElementById('dialog-topic-meta');
  const dialogTitle = document.getElementById('dialog-title');
  const dialogProgressText = document.getElementById('dialog-progress-text');
  const dialogProgressFill = document.getElementById('dialog-progress-fill');
  const dialogTierPills = document.getElementById('dialog-tier-pills');
  const dialogStatusFilter = document.getElementById('dialog-status-filter');
  const dialogSearchInput = document.getElementById('dialog-search-input');
  const dialogQuestTbody = document.getElementById('dialog-quest-tbody');

  const globalTopicFilter = document.getElementById('global-topic-filter');
  const globalTierFilter = document.getElementById('global-tier-filter');
  const globalStatusFilter = document.getElementById('global-status-filter');
  const globalSearchInput = document.getElementById('global-search-input');
  const globalQuestTbody = document.getElementById('global-quest-tbody');
  const globalPagination = document.getElementById('global-pagination');
  const globalTableHeading = document.getElementById('global-table-heading');

  let activeView = 'cards';
  let activeTopic = null;
  let activeDialogTier = 'ALL';
  let globalPage = 1;
  let lastTriggerButton = null;

  function announce(msg) {
    srAnnouncer.textContent = '';
    setTimeout(() => {
      srAnnouncer.textContent = msg;
    }, 30);
  }

  function tierClass(tier) {
    if (tier.startsWith('Tier 0')) return 'tier-classic';
    if (tier.startsWith('Tier 1')) return 'tier-1';
    if (tier.startsWith('Tier 2')) return 'tier-2';
    if (tier.startsWith('Tier 3')) return 'tier-3';
    if (tier.startsWith('Tier 4')) return 'tier-4';
    return 'tier-5';
  }

  function rankForPct(pct) {
    if (pct >= 85) return { label: 'MASTER', cls: 'rank-master' };
    if (pct >= 50) return { label: 'GOLD', cls: 'rank-gold' };
    if (pct >= 20) return { label: 'SILVER', cls: 'rank-silver' };
    if (pct > 0) return { label: 'BRONZE', cls: 'rank-bronze' };
    return { label: 'UNRANKED', cls: '' };
  }

  function applyThemeAndCrt() {
    document.documentElement.setAttribute('data-theme', save.theme);
    const isDay = save.theme === 'light';
    themeToggleBtn.setAttribute('aria-pressed', String(isDay));
    themeToggleBtn.textContent = isDay ? '🌙 NIGHT MODE' : '☀ DAY MODE';

    crtOverlay.classList.toggle('is-off', !save.crt);
    crtToggleBtn.setAttribute('aria-pressed', String(save.crt));
    crtToggleBtn.textContent = save.crt ? 'CRT: ON' : 'CRT: OFF';
  }

  function renderHud() {
    let solvedCount = 0;
    let resolveCount = 0;
    let peakElo = 0;

    for (const p of problems) {
      const st = getEntry(p.id).status;
      if (st === 'Solved') {
        solvedCount += 1;
        if (p.elo !== null && p.elo > peakElo) peakElo = p.elo;
      } else if (st === 'Re-solve') {
        resolveCount += 1;
      }
    }

    const total = problems.length;
    const pct = total ? ((solvedCount / total) * 100).toFixed(1) : '0.0';
    const level = Math.floor(solvedCount / 15) + 1;

    hudSolved.textContent = `${solvedCount} / ${total}`;
    hudPct.textContent = `${pct}%`;
    hudRank.textContent = `LVL ${level} • PEAK ${peakElo ? Math.round(peakElo) : 0}`;
    hudStreak.textContent = `${save.streakDays}d • ${resolveCount} QUEUED`;

    globalProgress.setAttribute('aria-valuenow', String(solvedCount));
    globalProgress.setAttribute('aria-valuemax', String(total));
    globalProgressFill.style.width = `${total ? (solvedCount / total) * 100 : 0}%`;
  }

  function renderTopicCards() {
    const query = cardSearchInput.value.trim().toLowerCase();
    const frag = document.createDocumentFragment();

    for (const topicName of topicOrder) {
      const list = problemsByTopic.get(topicName) || [];
      if (query) {
        const matchesTopic = topicName.toLowerCase().includes(query);
        const matchesProblem = list.some(
          (p) =>
            p.title.toLowerCase().includes(query) ||
            p.pattern.toLowerCase().includes(query) ||
            String(p.lc) === query
        );
        if (!matchesTopic && !matchesProblem) continue;
      }

      let solved = 0;
      const tierStats = new Map();
      let minElo = Infinity;
      let maxElo = -Infinity;

      for (const p of list) {
        const st = getEntry(p.id).status;
        if (st === 'Solved') solved += 1;
        if (p.elo !== null) {
          if (p.elo < minElo) minElo = p.elo;
          if (p.elo > maxElo) maxElo = p.elo;
        }
        const shortTier = p.tier.slice(0, 6).replace(' ', '');
        if (!tierStats.has(shortTier)) tierStats.set(shortTier, { done: 0, total: 0 });
        const ts = tierStats.get(shortTier);
        ts.total += 1;
        if (st === 'Solved') ts.done += 1;
      }

      const pct = list.length ? Math.round((solved / list.length) * 100) : 0;
      const rank = rankForPct(pct);

      const card = document.createElement('article');
      card.className = `topic-card${pct === 100 ? ' is-complete' : ''}`;

      const iconSvg = `<svg viewBox="0 0 16 16" width="24" height="24" aria-hidden="true">${TOPIC_ICONS[topicName] || ''}</svg>`;
      const eloRangeText =
        minElo < Infinity ? `${Math.round(minElo)}–${Math.round(maxElo)}` : 'Classic';

      const chipsHtml = Array.from(tierStats.entries())
        .map(([k, v]) => `<span class="tier-chip${v.done === v.total ? ' done' : ''}">${k}: ${v.done}/${v.total}</span>`)
        .join('');

      card.innerHTML = `
        <div class="card-header">
          <div class="card-title-row">
            <span class="card-icon">${iconSvg}</span>
            <h3>${escapeHtml(topicName)}</h3>
          </div>
          <span class="rank-badge ${rank.cls}">${rank.label}</span>
        </div>
        <div class="card-meta">
          <div class="elo-line">
            <span>ELO: <strong>${eloRangeText}</strong></span>
            <span>${solved}/${list.length} (${pct}%)</span>
          </div>
          <div class="pixel-progress" aria-hidden="true">
            <div class="pixel-progress-fill" style="width: ${pct}%"></div>
          </div>
          <div class="tier-chips">${chipsHtml}</div>
        </div>
        <footer class="card-footer">
          <button type="button" class="pixel-btn card-open-btn">
            <span>ENTER DUNGEON</span>
            <span aria-hidden="true">▶</span>
          </button>
        </footer>
      `;

      const openBtn = card.querySelector('.card-open-btn');
      openBtn.addEventListener('click', () => {
        lastTriggerButton = openBtn;
        openTopicDialog(topicName);
      });

      frag.appendChild(card);
    }

    topicCardsGrid.replaceChildren(frag);
  }

  function createProblemRow(p, includeTopicCol) {
    const entry = getEntry(p.id);
    const tr = document.createElement('tr');
    if (entry.status === 'Solved') tr.className = 'row-solved';
    else if (entry.status === 'Re-solve') tr.className = 'row-resolve';

    // Done checkbox
    const tdDone = document.createElement('td');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'done-checkbox';
    cb.checked = entry.status === 'Solved';
    cb.setAttribute('aria-label', `Mark ${p.lc}. ${p.title} as solved`);
    cb.addEventListener('change', () => {
      const nextStatus = cb.checked ? 'Solved' : 'Todo';
      updateProblemEntry(p.id, { status: nextStatus });
      select.value = nextStatus;
      tr.className = nextStatus === 'Solved' ? 'row-solved' : '';
      refreshSummaryDisplays();
      announce(`${p.title} marked ${nextStatus}`);
    });
    tdDone.appendChild(cb);
    tr.appendChild(tdDone);

    if (!includeTopicCol) {
      const tdOrder = document.createElement('td');
      tdOrder.textContent = String(p.order);
      tr.appendChild(tdOrder);
    }

    const tdElo = document.createElement('td');
    const eloSpan = document.createElement('span');
    eloSpan.className = `elo-badge ${tierClass(p.tier)}`;
    eloSpan.textContent = p.elo !== null ? String(Math.round(p.elo)) : 'CLASSIC';
    tdElo.appendChild(eloSpan);
    tr.appendChild(tdElo);

    if (includeTopicCol) {
      const tdTopic = document.createElement('td');
      tdTopic.textContent = p.topic;
      tr.appendChild(tdTopic);
    } else {
      const tdStep = document.createElement('td');
      tdStep.textContent = p.step;
      tr.appendChild(tdStep);
    }

    const tdTitle = document.createElement('td');
    tdTitle.innerHTML = `<strong>${p.lc}.</strong> ${escapeHtml(p.title)}`;
    tr.appendChild(tdTitle);

    const tdPat = document.createElement('td');
    tdPat.textContent = p.pattern;
    tr.appendChild(tdPat);

    const tdStatus = document.createElement('td');
    const select = document.createElement('select');
    select.className = 'status-select';
    select.setAttribute('aria-label', `Status for ${p.lc}. ${p.title}`);
    for (const optVal of STATUS_OPTIONS) {
      const opt = document.createElement('option');
      opt.value = optVal;
      opt.textContent = optVal;
      if (entry.status === optVal) opt.selected = true;
      select.appendChild(opt);
    }
    select.addEventListener('change', () => {
      updateProblemEntry(p.id, { status: select.value });
      cb.checked = select.value === 'Solved';
      tr.className =
        select.value === 'Solved'
          ? 'row-solved'
          : select.value === 'Re-solve'
          ? 'row-resolve'
          : '';
      refreshSummaryDisplays();
      announce(`${p.title} status set to ${select.value}`);
    });
    tdStatus.appendChild(select);
    tr.appendChild(tdStatus);

    const tdNotes = document.createElement('td');
    const notesInput = document.createElement('input');
    notesInput.type = 'text';
    notesInput.className = 'notes-input';
    notesInput.value = entry.notes || '';
    notesInput.placeholder = 'Takeaway...';
    notesInput.setAttribute('aria-label', `Notes for ${p.lc}. ${p.title}`);
    notesInput.addEventListener('change', () => {
      updateProblemEntry(p.id, { notes: notesInput.value.trim() });
    });
    tdNotes.appendChild(notesInput);
    tr.appendChild(tdNotes);

    const tdLink = document.createElement('td');
    const link = document.createElement('a');
    link.href = p.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = 'play-link';
    link.textContent = 'PLAY ↗';
    link.setAttribute('aria-label', `Solve ${p.lc}. ${p.title} on LeetCode`);
    tdLink.appendChild(link);
    tr.appendChild(tdLink);

    return tr;
  }

  function refreshDialogHeaderStats() {
    if (!activeTopic) return;
    const list = problemsByTopic.get(activeTopic) || [];
    const solved = list.filter((p) => getEntry(p.id).status === 'Solved').length;
    const pct = list.length ? Math.round((solved / list.length) * 100) : 0;
    dialogProgressText.textContent = `${solved} / ${list.length} CLEARED (${pct}%)`;
    dialogProgressFill.style.width = `${pct}%`;
  }

  function renderDialogTable() {
    if (!activeTopic) return;
    const list = problemsByTopic.get(activeTopic) || [];
    const statusFilter = dialogStatusFilter.value;
    const search = dialogSearchInput.value.trim().toLowerCase();

    const filtered = list.filter((p) => {
      if (activeDialogTier !== 'ALL' && p.tier !== activeDialogTier) return false;
      const entry = getEntry(p.id);
      if (statusFilter !== 'ALL' && entry.status !== statusFilter) return false;
      if (search) {
        const hay = `${p.lc} ${p.title} ${p.pattern} ${entry.notes}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const frag = document.createDocumentFragment();
    for (const p of filtered) {
      frag.appendChild(createProblemRow(p, false));
    }
    dialogQuestTbody.replaceChildren(frag);
    refreshDialogHeaderStats();
  }

  function openTopicDialog(topicName, initialTier = 'ALL') {
    activeTopic = topicName;
    activeDialogTier = initialTier;
    dialogTitle.textContent = topicName.toUpperCase();
    const list = problemsByTopic.get(topicName) || [];
    dialogTopicMeta.textContent = `DUNGEON QUEST LOG • ${list.length} BOSSES`;
    dialogStatusFilter.value = 'ALL';
    dialogSearchInput.value = '';

    for (const btn of dialogTierPills.querySelectorAll('button')) {
      const match = btn.dataset.tier === initialTier;
      btn.classList.toggle('is-active', match);
      btn.setAttribute('aria-pressed', String(match));
    }

    renderDialogTable();
    if (!dialog.open) {
      dialog.showModal();
    }
  }

  function renderGlobalTable() {
    const topicVal = globalTopicFilter.value;
    const tierVal = globalTierFilter.value;
    const statusVal = activeView === 'resolve' ? 'Re-solve' : globalStatusFilter.value;
    const search = globalSearchInput.value.trim().toLowerCase();

    globalTableHeading.textContent =
      activeView === 'resolve' ? 'RE-SOLVE QUEUE' : 'GLOBAL BOSS ROSTER (BY ELO)';

    const filtered = problems
      .filter((p) => {
        if (topicVal !== 'ALL' && p.topic !== topicVal) return false;
        if (tierVal !== 'ALL' && p.tier !== tierVal) return false;
        const entry = getEntry(p.id);
        if (statusVal !== 'ALL' && entry.status !== statusVal) return false;
        if (search) {
          const hay = `${p.lc} ${p.title} ${p.pattern} ${p.topic} ${entry.notes}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const ea = a.elo === null ? -1 : a.elo;
        const eb = b.elo === null ? -1 : b.elo;
        if (ea !== eb) return ea - eb;
        return a.id - b.id;
      });

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (globalPage > totalPages) globalPage = totalPages;
    const startIdx = (globalPage - 1) * PAGE_SIZE;
    const pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);

    const frag = document.createDocumentFragment();
    for (const p of pageItems) {
      frag.appendChild(createProblemRow(p, true));
    }
    globalQuestTbody.replaceChildren(frag);

    globalPagination.innerHTML = '';
    const info = document.createElement('span');
    info.textContent = `Showing ${filtered.length ? startIdx + 1 : 0}–${Math.min(
      startIdx + PAGE_SIZE,
      filtered.length
    )} of ${filtered.length} bosses (Page ${globalPage}/${totalPages})`;

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'pixel-btn';
    prevBtn.textContent = '◀ PREV';
    prevBtn.disabled = globalPage <= 1;
    prevBtn.addEventListener('click', () => {
      globalPage -= 1;
      renderGlobalTable();
    });

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'pixel-btn';
    nextBtn.textContent = 'NEXT ▶';
    nextBtn.disabled = globalPage >= totalPages;
    nextBtn.addEventListener('click', () => {
      globalPage += 1;
      renderGlobalTable();
    });

    globalPagination.append(prevBtn, info, nextBtn);
  }

  function refreshSummaryDisplays() {
    renderHud();
    if (activeView === 'cards') {
      renderTopicCards();
    } else {
      renderGlobalTable();
    }
    if (dialog.open) {
      refreshDialogHeaderStats();
    }
  }

  function switchView(view) {
    activeView = view;
    for (const btn of document.querySelectorAll('.view-tabs button')) {
      const isMatch = btn.dataset.view === view;
      btn.classList.toggle('is-active', isMatch);
      btn.setAttribute('aria-pressed', String(isMatch));
    }

    if (view === 'cards') {
      cardsView.hidden = false;
      globalTableView.hidden = true;
      renderTopicCards();
    } else {
      cardsView.hidden = true;
      globalTableView.hidden = false;
      globalStatusFilter.disabled = view === 'resolve';
      globalPage = 1;
      renderGlobalTable();
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  // Event Wiring
  for (const btn of document.querySelectorAll('.view-tabs button')) {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  }

  cardSearchInput.addEventListener('input', renderTopicCards);

  themeToggleBtn.addEventListener('click', () => {
    save.theme = save.theme === 'dark' ? 'light' : 'dark';
    persistSave();
    applyThemeAndCrt();
  });

  crtToggleBtn.addEventListener('click', () => {
    save.crt = !save.crt;
    persistSave();
    applyThemeAndCrt();
  });

  nextQuestBtn.addEventListener('click', () => {
    // Pick lowest-Elo unsolved problem (preferring Re-solve queue first, else lowest unsolved)
    const resolveCandidates = problems.filter((p) => getEntry(p.id).status === 'Re-solve');
    const todoCandidates =
      resolveCandidates.length > 0
        ? resolveCandidates
        : problems.filter((p) => getEntry(p.id).status === 'Todo' || getEntry(p.id).status === 'Needed Hint');
    if (todoCandidates.length === 0) {
      announce('All 1,195 problems are marked Solved!');
      return;
    }
    todoCandidates.sort((a, b) => (a.elo ?? 1200) - (b.elo ?? 1200));
    const pick = todoCandidates[0];
    openTopicDialog(pick.topic, pick.tier);
    announce(`Next quest: ${pick.lc}. ${pick.title} in ${pick.topic}`);
  });

  dialogTierPills.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tier]');
    if (!btn) return;
    activeDialogTier = btn.dataset.tier;
    for (const pill of dialogTierPills.querySelectorAll('button')) {
      const active = pill === btn;
      pill.classList.toggle('is-active', active);
      pill.setAttribute('aria-pressed', String(active));
    }
    renderDialogTable();
  });

  dialogStatusFilter.addEventListener('change', renderDialogTable);
  dialogSearchInput.addEventListener('input', renderDialogTable);

  closeDialogBtn.addEventListener('click', () => dialog.close());

  dialog.addEventListener('close', () => {
    refreshSummaryDisplays();
    if (lastTriggerButton && typeof lastTriggerButton.focus === 'function') {
      lastTriggerButton.focus();
    }
  });

  // Mandatory light-dismiss fallback for browsers without closedBy attribute support (e.g. Safari)
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    dialog.addEventListener('click', (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) dialog.close();
    });
  }

  for (const el of [globalTopicFilter, globalTierFilter, globalStatusFilter]) {
    el.addEventListener('change', () => {
      globalPage = 1;
      renderGlobalTable();
    });
  }
  globalSearchInput.addEventListener('input', () => {
    globalPage = 1;
    renderGlobalTable();
  });

  // Populate global topic dropdown
  for (const t of topicOrder) {
    const opt = document.createElement('option');
    opt.value = t;
    opt.textContent = t;
    globalTopicFilter.appendChild(opt);
  }

  // Export / Import Save JSON & CSV
  document.getElementById('export-json-btn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(save, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dsa-speedrun-save-${todayIso()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    announce('Exported progress save file.');
  });

  document.getElementById('import-json-input').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = JSON.parse(String(reader.result));
        if (imported && typeof imported.progress === 'object') {
          save = {
            progress: imported.progress,
            streakDays: Number(imported.streakDays) || 0,
            lastActiveDate: imported.lastActiveDate || null,
            theme: imported.theme === 'light' ? 'light' : save.theme,
            crt: imported.crt !== false,
          };
          persistSave();
          applyThemeAndCrt();
          refreshSummaryDisplays();
          announce('Imported progress save file.');
        }
      } catch {
        announce('Invalid save JSON file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  document.getElementById('export-csv-btn').addEventListener('click', () => {
    const escCsv = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
    const lines = [
      'Global_Order,Topic,Topic_Order,Tier,Elo,Elo_Step,LC_Number,Title,Pattern,Status,Notes,LeetCode_URL',
    ];
    for (const p of problems) {
      const entry = getEntry(p.id);
      lines.push(
        [
          p.id,
          escCsv(p.topic),
          p.order,
          escCsv(p.tier),
          p.elo !== null ? p.elo : 'Unrated (Classic)',
          escCsv(p.step),
          p.lc,
          escCsv(p.title),
          escCsv(p.pattern),
          escCsv(entry.status),
          escCsv(entry.notes),
          escCsv(p.url),
        ].join(',')
      );
    }
    const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dsa-elo-tracker-${todayIso()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    announce('Exported CSV with your progress.');
  });

  document.getElementById('reset-save-btn').addEventListener('click', () => {
    if (!window.confirm('Reset all local quest progress? Export a backup first if needed.')) {
      return;
    }
    save.progress = {};
    save.streakDays = 0;
    save.lastActiveDate = null;
    persistSave();
    refreshSummaryDisplays();
    announce('Local quest progress reset.');
  });

  // Initial Paint
  applyThemeAndCrt();
  renderHud();
  renderTopicCards();
})();
