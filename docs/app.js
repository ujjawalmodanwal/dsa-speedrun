(() => {
  'use strict';

  const STORAGE_KEY = 'dsa_speedrun_quest_save_v1';
  const PAGE_SIZE = 80;
  const STATUS_OPTIONS = ['Todo', 'Solved', 'Needed Hint', 'Re-solve'];

  // Clean 2-tone pixel iconography matching our coherent noir + amber/crimson palette
  const TOPIC_LORE = {
    'Arrays Hashing & Prefix Sum': {
      sector: 'Sector 01 · The Vault Ledger',
      brief: 'Syndicate accountants hid dirty transactions inside prefix hashes. Rebuild the index trail.',
      icon: '<rect x="2" y="3" width="12" height="2" fill="#edf1f7"/><rect x="2" y="7" width="12" height="2" fill="#f0b949"/><rect x="2" y="11" width="8" height="2" fill="#edf1f7"/>',
    },
    'Two Pointers': {
      sector: 'Sector 02 · Twin Bridges',
      brief: 'Close in from both ends of the suspension cables before the getaway convoy escapes.',
      icon: '<polygon points="2,8 6,4 6,12" fill="#edf1f7"/><polygon points="14,8 10,4 10,12" fill="#f0b949"/><rect x="6" y="7" width="4" height="2" fill="#e04f5f"/>',
    },
    'Sliding Window': {
      sector: 'Sector 03 · Rooftop Skyline',
      brief: 'Swing across the skyline scanning narrow radio windows for encrypted distress signals.',
      icon: '<rect x="1" y="4" width="14" height="8" fill="none" stroke="#edf1f7" stroke-width="1.8"/><rect x="5" y="6" width="6" height="4" fill="#f0b949"/>',
    },
    'Binary Search': {
      sector: 'Sector 04 · Old Clocktower',
      brief: 'Halve the search radius across the skyline to lock onto the sniper’s exact rooftop.',
      icon: '<circle cx="6" cy="6" r="4" fill="none" stroke="#edf1f7" stroke-width="1.8"/><rect x="9" y="9" width="5" height="2" fill="#f0b949"/>',
    },
    'Stack & Monotonic Stack': {
      sector: 'Sector 05 · Iron Foundry',
      brief: 'Stabilize collapsing steel cranes and track the tallest towers blocking the skyline.',
      icon: '<rect x="3" y="11" width="10" height="2.5" fill="#edf1f7"/><rect x="3" y="7" width="10" height="2.5" fill="#f0b949"/><rect x="3" y="3" width="10" height="2.5" fill="#edf1f7"/>',
    },
    'Linked List & Design': {
      sector: 'Sector 06 · Underground Rail',
      brief: 'Rewire severed subway cars and rebuild the Watchtower LRU dispatch cache.',
      icon: '<rect x="1" y="6" width="4" height="4" fill="#edf1f7"/><rect x="5" y="7" width="2" height="2" fill="#f0b949"/><rect x="7" y="6" width="4" height="4" fill="#edf1f7"/><rect x="11" y="7" width="2" height="2" fill="#f0b949"/><rect x="13" y="6" width="2" height="4" fill="#e04f5f"/>',
    },
    'Trees & BST': {
      sector: 'Sector 07 · Canopy Mainframe',
      brief: 'Traverse the corporate server hierarchy and isolate rogue nodes from root to leaf.',
      icon: '<rect x="6" y="2" width="4" height="3" fill="#f0b949"/><rect x="2" y="7" width="4" height="3" fill="#edf1f7"/><rect x="10" y="7" width="4" height="3" fill="#edf1f7"/><rect x="5" y="11" width="6" height="3" fill="#edf1f7"/>',
    },
    'Backtracking': {
      sector: 'Sector 08 · Mirror Maze',
      brief: 'Explore every decoy branch in the syndicate labyrinth and prune dead ends fast.',
      icon: '<rect x="6" y="2" width="4" height="2" fill="#f0b949"/><line x1="8" y1="4" x2="4" y2="8" stroke="#edf1f7" stroke-width="1.5"/><line x1="8" y1="4" x2="12" y2="8" stroke="#edf1f7" stroke-width="1.5"/><rect x="2" y="8" width="4" height="3" fill="#e04f5f"/><rect x="10" y="8" width="4" height="3" fill="#f0b949"/><rect x="10" y="12" width="4" height="2" fill="#edf1f7"/>',
    },
    'Tries': {
      sector: 'Sector 09 · Lexicon Archive',
      brief: 'Walk character-by-character prefix trees to intercept coded callsigns and autocomplete keys.',
      icon: '<rect x="6" y="1" width="4" height="3" fill="#edf1f7"/><line x1="8" y1="4" x2="4" y2="7" stroke="#f0b949" stroke-width="1.5"/><line x1="8" y1="4" x2="12" y2="7" stroke="#f0b949" stroke-width="1.5"/><rect x="2" y="7" width="4" height="3" fill="#f0b949"/><rect x="10" y="7" width="4" height="3" fill="#edf1f7"/><rect x="2" y="12" width="4" height="3" fill="#e04f5f"/><rect x="10" y="12" width="4" height="3" fill="#f0b949"/>',
    },
    'Heaps & Intervals': {
      sector: 'Sector 10 · Dispatch HQ',
      brief: 'Triage overlapping 911 calls and intercept the highest-threat targets first.',
      icon: '<polygon points="8,2 14,13 2,13" fill="#f0b949"/><rect x="5" y="9" width="6" height="2" fill="#141925"/>',
    },
    'Greedy': {
      sector: 'Sector 11 · Black Market Docks',
      brief: 'Make split-second tactical calls at the harbor before cargo ships leave port.',
      icon: '<rect x="3" y="5" width="10" height="7" fill="#edf1f7"/><rect x="5" y="3" width="6" height="2" fill="#f0b949"/><rect x="7" y="7" width="2" height="3" fill="#e04f5f"/>',
    },
    'Graphs (BFS DFS Topo DSU Dijkstra)': {
      sector: 'Sector 12 · Subway Power Grid',
      brief: 'Trace shortest escape routes, break cycles, and restore power across flooded tunnels.',
      icon: '<circle cx="4" cy="4" r="2" fill="#edf1f7"/><circle cx="12" cy="4" r="2" fill="#edf1f7"/><circle cx="8" cy="12" r="2" fill="#e04f5f"/><line x1="4" y1="4" x2="12" y2="4" stroke="#f0b949" stroke-width="1.5"/><line x1="4" y1="4" x2="8" y2="12" stroke="#f0b949" stroke-width="1.5"/><line x1="12" y1="4" x2="8" y2="12" stroke="#f0b949" stroke-width="1.5"/>',
    },
    'Bit Manipulation': {
      sector: 'Sector 13 · Cipher Vault',
      brief: 'Crack bitwise XOR locks and strip parity masks down to single-bit signals.',
      icon: '<rect x="2" y="2" width="3" height="3" fill="#edf1f7"/><rect x="6" y="6" width="4" height="3" fill="#f0b949"/><rect x="11" y="2" width="3" height="3" fill="#edf1f7"/><rect x="6" y="11" width="4" height="3" fill="#e04f5f"/>',
    },
    'Dynamic Programming': {
      sector: 'Sector 14 · The Citadel Endgame',
      brief: 'Outthink the final Syndicate AI across every possible timeline and optimal state.',
      icon: '<rect x="2" y="2" width="5" height="5" fill="#edf1f7"/><rect x="9" y="2" width="5" height="5" fill="#f0b949"/><rect x="2" y="9" width="5" height="5" fill="#f0b949"/><rect x="9" y="9" width="5" height="5" fill="#e04f5f"/>',
    },
  };

  // Story progression milestones (unlock automatically as total solved climbs)
  const STORY_CHAPTERS = [
    {
      need: 0,
      tag: 'CHAPTER 01 · NIGHTFALL',
      rank: 'ROOKIE PATROL',
      title: 'Nightfall Over Metro-Gotham',
      text: 'The Syndicate wiped the city’s core algorithms. Suit up with the Cowl & Web-Shooters—every problem cleared restores one block of the grid.',
      sprite: 'cowl',
    },
    {
      need: 1,
      tag: 'CHAPTER 02 · FIRST SIGNAL',
      rank: 'STREET SCOUT',
      title: 'Web-Shooters Armed',
      text: 'First case cracked. A faint encrypted beacon pulses from the Vault Ledger—keep clearing Tier 0 & Tier 1 warmups to trace the signal.',
      sprite: 'web',
    },
    {
      need: 5,
      tag: 'CHAPTER 03 · ROOFTOP RUN',
      rank: 'ROOFTOP WATCHER',
      title: 'Eyes on the Skyline',
      text: 'Five Syndicate scouts intercepted. Using Sliding Window sweeps and Two-Pointer traps, you shut down their relay across Twin Bridges.',
      sprite: 'web',
    },
    {
      need: 15,
      tag: 'CHAPTER 04 · CLOCKTOWER CLUE',
      rank: 'DARK DETECTIVE',
      title: 'Signal Triangulated',
      text: 'Fifteen cases solved! Your Binary Visor locks onto the Syndicate’s underground rail line. Expect tougher Medium puzzles from here.',
      sprite: 'cowl',
    },
    {
      need: 30,
      tag: 'CHAPTER 05 · IRON FOUNDRY',
      rank: 'SHADOW TRACKER',
      title: 'Break-In at the Foundry',
      text: 'Thirty missions cleared. You dismantled the Iron Foundry’s monotonic defense grid—now the Syndicate lieutenant knows you’re coming.',
      sprite: 'duo',
    },
    {
      need: 60,
      tag: 'CHAPTER 06 · SUBWAY BLACKOUT',
      rank: 'CITY GUARDIAN',
      title: 'Power Grid Restored',
      text: 'Sixty cases solved! Graph traversal and Shortest Path routing restored power to the subway. The path to Tier 3 OAs is wide open.',
      sprite: 'cowl',
    },
    {
      need: 100,
      tag: 'CHAPTER 07 · CIPHER BREACH',
      rank: 'APEX VIGILANTE',
      title: '100 Cases: Inside the Vault',
      text: 'Triple digits! With 100 cases closed, the Cipher Lab’s XOR locks shatter. Only the toughest DP & Hard defenses remain ahead.',
      sprite: 'duo',
    },
    {
      need: 200,
      tag: 'CHAPTER 08 · TOWER SIEGE',
      rank: 'MASTER DETECTIVE',
      title: 'Storming the Citadel',
      text: '200 missions cleared! You are operating at D. E. Shaw OA speed—cutting through Tier 3 problems with cold precision.',
      sprite: 'web',
    },
    {
      need: 350,
      tag: 'CHAPTER 09 · BOSS GAUNTLET',
      rank: 'PHANTOM SLINGER',
      title: 'Syndicate Captains Fallen',
      text: '350 problems defeated. Every core interview pattern—from Prefix Sums to Dijkstra and Interval DP—is now muscle memory.',
      sprite: 'duo',
    },
    {
      need: 600,
      tag: 'CHAPTER 10 · ENDGAME',
      rank: 'NIGHTFALL LEGEND',
      title: 'Dawn Over Metro-Gotham',
      text: '600+ bosses cleared! The Citadel core is yours—finish the remaining high-Elo challenges to lock in absolute mastery.',
      sprite: 'duo',
    },
  ];

  const STORY_SPRITES = {
    cowl: '<svg viewBox="0 0 16 16" width="44" height="44" aria-hidden="true"><rect x="3" y="2" width="2" height="4" fill="#f0b949"/><rect x="11" y="2" width="2" height="4" fill="#f0b949"/><rect x="3" y="5" width="10" height="8" fill="#edf1f7"/><rect x="5" y="7" width="2" height="2" fill="#0c0f16"/><rect x="9" y="7" width="2" height="2" fill="#0c0f16"/><rect x="5" y="11" width="6" height="2" fill="#f0b949"/></svg>',
    web: '<svg viewBox="0 0 16 16" width="44" height="44" aria-hidden="true"><rect x="3" y="3" width="10" height="10" fill="#e04f5f"/><rect x="4" y="6" width="3" height="3" fill="#edf1f7"/><rect x="9" y="6" width="3" height="3" fill="#edf1f7"/><rect x="2" y="1" width="12" height="1" fill="#f0b949"/><rect x="7" y="1" width="2" height="3" fill="#f0b949"/></svg>',
    duo: '<svg viewBox="0 0 16 16" width="44" height="44" aria-hidden="true"><rect x="1" y="3" width="6" height="10" fill="#1c2333" stroke="#f0b949" stroke-width="1"/><rect x="2" y="6" width="4" height="2" fill="#edf1f7"/><rect x="9" y="3" width="6" height="10" fill="#e04f5f"/><rect x="10" y="6" width="4" height="2" fill="#edf1f7"/><rect x="7" y="12" width="2" height="2" fill="#f0b949"/></svg>',
  };

  const problems = Array.isArray(window.DSA_PROBLEMS) ? window.DSA_PROBLEMS : [];
  const topicOrder = [];
  const problemsByTopic = new Map();
  const seqById = new Map();

  problems.forEach((p, idx) => {
    seqById.set(p.id, idx);
    if (!problemsByTopic.has(p.topic)) {
      problemsByTopic.set(p.topic, []);
      topicOrder.push(p.topic);
    }
    problemsByTopic.get(p.topic).push(p);
  });

  function loadSave() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return { progress: {}, streakDays: 0, lastActiveDate: null, theme: 'dark' };
      }
      const parsed = JSON.parse(raw);
      return {
        progress: parsed.progress && typeof parsed.progress === 'object' ? parsed.progress : {},
        streakDays: Number(parsed.streakDays) || 0,
        lastActiveDate: parsed.lastActiveDate || null,
        theme: parsed.theme === 'light' ? 'light' : 'dark',
      };
    } catch {
      return { progress: {}, streakDays: 0, lastActiveDate: null, theme: 'dark' };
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

  const storySprite = document.getElementById('story-sprite');
  const storyChapterTag = document.getElementById('story-chapter-tag');
  const storyNextUnlock = document.getElementById('story-next-unlock');
  const storyTitle = document.getElementById('story-title');
  const storyText = document.getElementById('story-text');

  const themeToggleBtn = document.getElementById('theme-toggle-btn');
  const nextQuestBtn = document.getElementById('next-quest-btn');
  const storyLogBtn = document.getElementById('story-log-btn');
  const srAnnouncer = document.getElementById('sr-announcer');

  const dialog = document.getElementById('quest-dialog');
  const closeDialogBtn = document.getElementById('close-dialog-btn');
  const dialogTopicMeta = document.getElementById('dialog-topic-meta');
  const dialogTitle = document.getElementById('dialog-title');
  const dialogStoryStrip = document.getElementById('dialog-story-strip');
  const dialogProgressText = document.getElementById('dialog-progress-text');
  const dialogProgressFill = document.getElementById('dialog-progress-fill');
  const dialogTierPills = document.getElementById('dialog-tier-pills');
  const dialogStatusFilter = document.getElementById('dialog-status-filter');
  const dialogSearchInput = document.getElementById('dialog-search-input');
  const dialogQuestTbody = document.getElementById('dialog-quest-tbody');

  const storyDialog = document.getElementById('story-dialog');
  const closeStoryDialogBtn = document.getElementById('close-story-dialog-btn');
  const storyChaptersList = document.getElementById('story-chapters-list');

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
  let lastTriggerTopic = null;

  function announce(msg) {
    srAnnouncer.textContent = '';
    setTimeout(() => {
      srAnnouncer.textContent = msg;
    }, 30);
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function eloBadgeClass(tier) {
    if (tier.startsWith('Tier 0')) return 'tier-classic';
    if (tier.startsWith('Tier 4') || tier.startsWith('Tier 5')) return 'tier-boss';
    return '';
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', save.theme);
    const isDay = save.theme === 'light';
    themeToggleBtn.setAttribute('aria-pressed', String(isDay));
    themeToggleBtn.textContent = isDay ? 'NIGHT MODE' : 'DAY MODE';
  }

  function getStoryState(solvedCount) {
    let activeChapter = STORY_CHAPTERS[0];
    let nextChapter = null;
    for (let i = 0; i < STORY_CHAPTERS.length; i += 1) {
      if (solvedCount >= STORY_CHAPTERS[i].need) {
        activeChapter = STORY_CHAPTERS[i];
        nextChapter = STORY_CHAPTERS[i + 1] || null;
      }
    }
    return { activeChapter, nextChapter };
  }

  function renderHudAndStory() {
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
    const { activeChapter, nextChapter } = getStoryState(solvedCount);

    hudSolved.textContent = `${solvedCount} / ${total}`;
    hudPct.textContent = `${pct}%`;
    hudRank.textContent = `${activeChapter.rank} • PEAK ${peakElo ? Math.round(peakElo) : 0}`;
    hudStreak.textContent = `${save.streakDays}d • ${resolveCount} QUEUED`;

    globalProgress.setAttribute('aria-valuenow', String(solvedCount));
    globalProgress.setAttribute('aria-valuemax', String(total));
    globalProgressFill.style.width = `${total ? (solvedCount / total) * 100 : 0}%`;
    globalProgressFill.classList.toggle('is-complete', solvedCount === total && total > 0);

    storySprite.innerHTML = STORY_SPRITES[activeChapter.sprite] || STORY_SPRITES.cowl;
    storyChapterTag.textContent = activeChapter.tag;
    storyTitle.textContent = activeChapter.title;
    storyText.textContent = activeChapter.text;
    storyNextUnlock.textContent = nextChapter
      ? `Next chapter in ${nextChapter.need - solvedCount} solve${nextChapter.need - solvedCount === 1 ? '' : 's'}`
      : 'Campaign complete — City secured';
  }

  function renderTopicCards() {
    const query = cardSearchInput.value.trim().toLowerCase();
    const frag = document.createDocumentFragment();

    for (const topicName of topicOrder) {
      const list = problemsByTopic.get(topicName) || [];
      const lore = TOPIC_LORE[topicName] || { sector: 'District', brief: '', icon: '' };

      if (query) {
        const matchesTopic =
          topicName.toLowerCase().includes(query) || lore.sector.toLowerCase().includes(query);
        const matchesProblem = list.some(
          (p) =>
            p.title.toLowerCase().includes(query) ||
            p.pattern.toLowerCase().includes(query) ||
            String(p.lc) === query
        );
        if (!matchesTopic && !matchesProblem) continue;
      }

      let solved = 0;
      let minElo = Infinity;
      let maxElo = -Infinity;
      let nextMission = null;

      for (const p of list) {
        const st = getEntry(p.id).status;
        if (st === 'Solved') {
          solved += 1;
        } else if (!nextMission) {
          nextMission = p;
        }
        if (p.elo !== null) {
          if (p.elo < minElo) minElo = p.elo;
          if (p.elo > maxElo) maxElo = p.elo;
        }
      }

      const pct = list.length ? Math.round((solved / list.length) * 100) : 0;
      const badgeLabel = pct === 100 ? 'SECURED' : solved > 0 ? `${pct}%` : 'ACTIVE';
      const badgeClass = pct === 100 ? 'rank-clear' : solved > 0 ? 'rank-active' : '';

      const card = document.createElement('article');
      card.className = `topic-card${pct === 100 ? ' is-complete' : ''}`;

      const iconSvg = `<svg viewBox="0 0 16 16" width="22" height="22" aria-hidden="true">${lore.icon}</svg>`;
      const eloRangeText =
        minElo < Infinity ? `${Math.round(minElo)}–${Math.round(maxElo)}` : 'Classic';
      const nextText = nextMission
        ? `Next: #${nextMission.lc} ${nextMission.title}`
        : 'All district cases closed ✓';

      card.innerHTML = `
        <div class="card-header">
          <div class="card-title-row">
            <span class="card-icon">${iconSvg}</span>
            <div class="card-titles">
              <h3>${escapeHtml(topicName)}</h3>
              <p class="card-district-sub">${escapeHtml(lore.sector)}</p>
            </div>
          </div>
          <span class="rank-badge ${badgeClass}">${badgeLabel}</span>
        </div>
        <div class="card-meta">
          <div class="elo-line">
            <span>ELO <strong>${eloRangeText}</strong></span>
            <span><strong>${solved}</strong> / ${list.length}</span>
          </div>
          <div class="pixel-progress" aria-hidden="true">
            <div class="pixel-progress-fill${pct === 100 ? ' is-complete' : ''}" style="width: ${pct}%"></div>
          </div>
          <p class="next-mission-line">${escapeHtml(nextText)}</p>
        </div>
        <footer class="card-footer">
          <button type="button" class="pixel-btn card-open-btn">
            <span>OPEN MISSIONS</span>
            <span aria-hidden="true">▶</span>
          </button>
        </footer>
      `;

      const openBtn = card.querySelector('.card-open-btn');
      openBtn.dataset.topic = topicName;
      openBtn.addEventListener('click', () => {
        lastTriggerButton = openBtn;
        lastTriggerTopic = topicName;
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
    eloSpan.className = `elo-badge ${eloBadgeClass(p.tier)}`;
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
    link.textContent = 'SOLVE ↗';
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
    dialogProgressFill.classList.toggle('is-complete', pct === 100);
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
    const list = problemsByTopic.get(topicName) || [];
    const lore = TOPIC_LORE[topicName] || { sector: 'DISTRICT LOG', brief: '' };

    dialogTopicMeta.textContent = `${lore.sector.toUpperCase()} • ${list.length} CASES`;
    dialogTitle.textContent = topicName.toUpperCase();
    dialogStoryStrip.textContent = lore.brief;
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

  function renderStoryLogDialog() {
    let solvedCount = 0;
    for (const p of problems) {
      if (getEntry(p.id).status === 'Solved') solvedCount += 1;
    }

    const frag = document.createDocumentFragment();
    for (const ch of STORY_CHAPTERS) {
      const unlocked = solvedCount >= ch.need;
      const remaining = Math.max(0, ch.need - solvedCount);
      const card = document.createElement('article');
      card.className = `story-chapter-card ${unlocked ? 'is-unlocked' : 'is-locked'}`;
      card.innerHTML = `
        <header>
          <span>${escapeHtml(ch.tag)}</span>
          <span>${unlocked ? 'UNLOCKED' : `LOCKED (${ch.need} ${ch.need === 1 ? 'SOLVE' : 'SOLVES'})`}</span>
        </header>
        <h3>${unlocked ? escapeHtml(ch.title) : '??? [CLASSIFIED TRANSMISSION]'}</h3>
        <p>${unlocked ? escapeHtml(ch.text) : `Clear ${remaining} more ${remaining === 1 ? 'problem' : 'problems'} to decrypt this chapter.`}</p>
      `;
      frag.appendChild(card);
    }
    storyChaptersList.replaceChildren(frag);
  }

  function renderGlobalTable() {
    const topicVal = globalTopicFilter.value;
    const tierVal = globalTierFilter.value;
    const statusVal = activeView === 'resolve' ? 'Re-solve' : globalStatusFilter.value;
    const search = globalSearchInput.value.trim().toLowerCase();

    globalTableHeading.textContent =
      activeView === 'resolve' ? 'RE-SOLVE QUEUE' : 'ALL MISSIONS (BY ELO)';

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
        return (seqById.get(a.id) ?? a.id) - (seqById.get(b.id) ?? b.id);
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
    )} of ${filtered.length} missions (Page ${globalPage}/${totalPages})`;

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
    renderHudAndStory();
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

  function closeModal(dlg) {
    if (!dlg) return;
    if (typeof dlg.close === 'function' && dlg.open) {
      dlg.close();
    }
    if (dlg.hasAttribute('open')) {
      dlg.removeAttribute('open');
    }
  }

  function restoreTriggerFocus() {
    if (lastTriggerButton && lastTriggerButton.isConnected && typeof lastTriggerButton.focus === 'function') {
      lastTriggerButton.focus();
      return;
    }
    if (lastTriggerTopic) {
      for (const btn of topicCardsGrid.querySelectorAll('.card-open-btn')) {
        if (btn.dataset.topic === lastTriggerTopic) {
          btn.focus();
          return;
        }
      }
    }
  }

  function installBackdropDismiss(dlg) {
    // Always attach backdrop light-dismiss (don't skip when `closedBy` exists on prototype)
    dlg.addEventListener('click', (event) => {
      if (!dlg.open || event.target !== dlg) return;
      const rect = dlg.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) closeModal(dlg);
    });
  }

  // Event Wiring
  for (const btn of document.querySelectorAll('.view-tabs button')) {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  }

  cardSearchInput.addEventListener('input', renderTopicCards);

  themeToggleBtn.addEventListener('click', () => {
    save.theme = save.theme === 'dark' ? 'light' : 'dark';
    persistSave();
    applyTheme();
  });

  nextQuestBtn.addEventListener('click', () => {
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
    lastTriggerButton = nextQuestBtn;
    lastTriggerTopic = null;
    openTopicDialog(pick.topic, pick.tier);
    announce(`Next mission: ${pick.lc}. ${pick.title} in ${pick.topic}`);
  });

  storyLogBtn.addEventListener('click', () => {
    lastTriggerButton = storyLogBtn;
    lastTriggerTopic = null;
    renderStoryLogDialog();
    storyDialog.showModal();
  });

  closeStoryDialogBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeModal(storyDialog);
  });

  storyDialog.addEventListener('close', restoreTriggerFocus);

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

  closeDialogBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeModal(dialog);
  });

  dialog.addEventListener('close', () => {
    refreshSummaryDisplays();
    restoreTriggerFocus();
  });

  installBackdropDismiss(dialog);
  installBackdropDismiss(storyDialog);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (storyDialog.open) {
      e.preventDefault();
      closeModal(storyDialog);
    } else if (dialog.open) {
      // Allow Escape inside non-empty search input to clear search first on engines that do so, otherwise close
      if (document.activeElement === dialogSearchInput && dialogSearchInput.value) {
        return;
      }
      e.preventDefault();
      closeModal(dialog);
    }
  });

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

  for (const t of topicOrder) {
    const opt = document.createElement('option');
    opt.value = t;
    opt.textContent = t;
    globalTopicFilter.appendChild(opt);
  }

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
          };
          persistSave();
          applyTheme();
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

  applyTheme();
  renderHudAndStory();
  renderTopicCards();
})();
