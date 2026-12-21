(() => {
  'use strict';

  function app() {
    return window.DSA.app;
  }

  function ui() {
    return window.DSA.ui;
  }

  function store() {
    return window.DSA.store;
  }

  function plan() {
    return window.DSA.plan;
  }

  function renderPageHead(title, metaText, noteText) {
    const el = ui().el;
    const meta = metaText
      ? el('p', { className: 'meta', style: { margin: '4px 0 0' } }, metaText)
      : null;
    const note = noteText
      ? el('p', { className: 'page-note' }, noteText)
      : null;
    return el('div', { className: 'page-head' },
      el('h1', { className: 'page-title' }, title),
      meta,
      note
    );
  }

  function pctWidth(n, total) {
    return total > 0 ? `${(n / total) * 100}%` : '0%';
  }

  function countProgress(lcs, save) {
    const solvedOf = store().solvedOf;
    let solved = 0;
    let tried = 0;
    for (const lc of lcs) {
      const s = solvedOf(save, lc);
      if (s === 'solved') solved += 1;
      else if (s === 'tried') tried += 1;
    }
    return {
      total: lcs.length, solved, tried, fresh: lcs.length - solved - tried,
    };
  }

  // Every problem listed under a topic: core and extra.
  function topicLcs(topic) {
    return topic.patterns.flatMap((pat) => pat.core.concat(pat.extra));
  }

  function topicStats(topic, save) {
    return countProgress(topicLcs(topic), save);
  }

  function solvedText(solved, tried, total) {
    const base = `${solved} / ${total} solved`;
    return tried > 0 ? `${base} \u00b7 ${tried} tried` : base;
  }

  /* ---------------- Patterns screen ---------------- */

  const PATTERNS_NOTE = 'Counts include the Extra problems. ' +
    'Solved: you marked it Alone or With a hint at least once. ' +
    'Tried: you only read the solution so far.';

  let patternsRestoreFocus = null;

  function defaultTopicIdx(topics, save) {
    for (let i = 0; i < topics.length; i += 1) {
      const core = topics[i].patterns.flatMap((pat) => pat.core);
      if (countProgress(core, save).fresh > 0) return i;
    }
    return 0;
  }

  function renderTopicItem(topic, idx, activeIdx, stats) {
    const el = ui().el;
    const isActive = idx === activeIdx;
    const total = stats.total;
    return el('button', {
      type: 'button',
      className: `topic-item${isActive ? ' is-active' : ''}`,
      'aria-current': isActive ? 'true' : null,
      onClick: () => {
        patternsRestoreFocus = 'list';
        app().go(`#patterns/${idx}`);
      },
    },
      el('div', { className: 'topic-item-row' },
        el('span', { className: 'topic-item-name' }, topic.name),
        el('span', { className: 'topic-item-count' },
          `${stats.solved} / ${total}`)
      ),
      el('div', { className: 'bar', 'aria-hidden': 'true' },
        el('div', {
          className: 'bar-solved',
          style: { width: pctWidth(stats.solved, total) },
        }),
        el('div', {
          className: 'bar-tried',
          style: { width: pctWidth(stats.tried, total) },
        })
      )
    );
  }

  function renderTopicList(topics, activeIdx, save) {
    const el = ui().el;
    const items = topics.map((t, idx) => (
      renderTopicItem(t, idx, activeIdx, topicStats(t, save))
    ));
    return el('nav', { className: 'topic-list', 'aria-label': 'Topics' },
      items);
  }

  function renderTopicSelect(topics, activeIdx, save) {
    const el = ui().el;
    const options = topics.map((t, idx) => {
      const stats = topicStats(t, save);
      return el('option', { value: String(idx), selected: idx === activeIdx },
        `${t.name} (${stats.solved}/${stats.total})`
      );
    });

    return el('div', { className: 'topic-select-wrap' },
      el('label', {
        className: 'visually-hidden',
        htmlFor: 'patterns-topic-select',
      }, 'Topic'),
      el('select', {
        id: 'patterns-topic-select',
        className: 'select',
        onChange: (e) => {
          patternsRestoreFocus = 'select';
          app().go(`#patterns/${e.target.value}`);
        },
      }, options)
    );
  }

  function renderPatternNotes(pat) {
    const el = ui().el;
    if (!pat.when && !pat.idea) return null;
    return el('div', { className: 'pattern-notes' },
      pat.when
        ? el('p', null,
          el('span', { className: 'pattern-note-label' }, 'When: '),
          pat.when
        )
        : null,
      pat.idea
        ? el('p', null,
          el('span', { className: 'pattern-note-label' }, 'Idea: '),
          pat.idea
        )
        : null
    );
  }

  function renderPatternCard(pat, save) {
    const { el, problemRow } = ui();
    const { catalog } = app();
    const { total, solved, tried } = countProgress(
      pat.core.concat(pat.extra), save
    );
    const coreRows = pat.core.map(
      (lc) => problemRow(catalog.get(lc), { mode: 'browse' })
    );
    const extraRows = pat.extra.map(
      (lc) => problemRow(catalog.get(lc), { mode: 'browse', extra: true })
    );
    const countText = solvedText(solved, tried, total);
    return el('section', { className: 'pattern-card' },
      el('div', { className: 'pattern-card-head' },
        el('h2', { className: 'card-title' }, pat.name),
        el('span', {
          className: 'meta tabular pattern-card-count',
        }, countText)
      ),
      renderPatternNotes(pat),
      el('div', { className: 'problem-list' }, coreRows),
      extraRows.length > 0
        ? el('div', { className: 'extra-divider' }, 'Extra')
        : null,
      extraRows.length > 0
        ? el('div', { className: 'problem-list' }, extraRows)
        : null
    );
  }

  function renderTopicDetail(topic, save) {
    const el = ui().el;
    let coreCount = 0;
    let extraCount = 0;
    for (const pat of topic.patterns) {
      coreCount += pat.core.length;
      extraCount += pat.extra.length;
    }

    return el('div', { className: 'patterns-detail' },
      renderPageHead(
        topic.name,
        `${coreCount} core \u00b7 ${extraCount} extra`,
        PATTERNS_NOTE
      ),
      el('div', { className: 'pattern-stack' },
        topic.patterns.map((pat) => renderPatternCard(pat, save))
      )
    );
  }

  function renderPatterns(root, param) {
    const { topics, save } = app();
    const activeIdx = param != null && param >= 0 && param < topics.length
      ? param
      : defaultTopicIdx(topics, save);

    const listEl = renderTopicList(topics, activeIdx, save);
    const selectEl = renderTopicSelect(topics, activeIdx, save);
    const detailEl = renderTopicDetail(topics[activeIdx], save);
    const split = ui().el('div', { className: 'split' },
      listEl, selectEl, detailEl);
    root.appendChild(split);

    if (patternsRestoreFocus === 'list') {
      const activeBtn = listEl.querySelector('.topic-item.is-active');
      if (activeBtn) activeBtn.focus();
    } else if (patternsRestoreFocus === 'select') {
      const selectNode = selectEl.querySelector('select');
      if (selectNode) selectNode.focus();
    }
    patternsRestoreFocus = null;
  }

  /* ---------------- Quiz screen ---------------- */

  let quizState = null;
  let quizHostEl = null;

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function collectTopicQuizProblems(topic, catalog) {
    const list = [];
    for (const pat of topic.patterns) {
      for (const lc of pat.core.concat(pat.extra)) {
        const p = catalog.get(lc);
        if (p && (p.question || p.summary)) list.push(p);
      }
    }
    return list;
  }

  function topicHasAttempt(topic, save) {
    for (const pat of topic.patterns) {
      for (const lc of pat.core) {
        const entry = save.problems[lc];
        if (entry && Array.isArray(entry.attempts) && entry.attempts.length > 0) {
          return true;
        }
      }
    }
    return false;
  }

  function buildQuizPool(topics, catalog, save, allTopics) {
    if (allTopics) {
      const all = [];
      for (const topic of topics) {
        all.push(...collectTopicQuizProblems(topic, catalog));
      }
      return all;
    }

    const included = new Set();
    const pool = [];

    for (let ti = 0; ti < topics.length; ti += 1) {
      if (topicHasAttempt(topics[ti], save)) {
        included.add(ti);
        pool.push(...collectTopicQuizProblems(topics[ti], catalog));
      }
    }

    if (pool.length < 12) {
      for (let ti = 0; ti < topics.length && pool.length < 24; ti += 1) {
        if (included.has(ti)) continue;
        included.add(ti);
        pool.push(...collectTopicQuizProblems(topics[ti], catalog));
      }
    }

    return pool;
  }

  function pickQuizQuestions(pool, save, count) {
    const remaining = pool.slice();
    const picked = [];
    const target = Math.min(count, remaining.length);

    for (let i = 0; i < target; i += 1) {
      let totalWeight = 0;
      const weights = remaining.map((p) => {
        const q = save.quiz && save.quiz[p.lc];
        const w = q && q.wrong > 0 ? 2 : 1;
        totalWeight += w;
        return w;
      });

      let r = Math.random() * totalWeight;
      let chosenIdx = remaining.length - 1;
      for (let j = 0; j < remaining.length; j += 1) {
        r -= weights[j];
        if (r < 0) {
          chosenIdx = j;
          break;
        }
      }
      picked.push(remaining.splice(chosenIdx, 1)[0]);
    }

    return picked;
  }

  function makeQuizOption(pat, topicName, correct) {
    return { name: pat.name, topic: topicName, when: pat.when, correct };
  }

  function pickSameTopicOption(curTopic, patternIdx) {
    const same = curTopic.patterns
      .filter((_, pi) => pi !== patternIdx)
      .map((pat) => makeQuizOption(pat, curTopic.name, false));
    if (same.length === 0) return null;
    return same[Math.floor(Math.random() * same.length)];
  }

  function collectOtherOptions(topics, topicIdx) {
    const others = [];
    for (let ti = 0; ti < topics.length; ti += 1) {
      if (ti === topicIdx) continue;
      const t = topics[ti];
      for (const pat of t.patterns) {
        others.push(makeQuizOption(pat, t.name, false));
      }
    }
    return shuffleArray(others);
  }

  function buildQuestionOptions(problem, topics) {
    const { topicIdx, patternIdx } = problem.core;
    const curTopic = topics[topicIdx];
    const curPat = curTopic.patterns[patternIdx];
    const options = [makeQuizOption(curPat, curTopic.name, true)];
    const sameOpt = pickSameTopicOption(curTopic, patternIdx);
    if (sameOpt) options.push(sameOpt);
    const others = collectOtherOptions(topics, topicIdx);
    while (options.length < 4 && others.length > 0) {
      options.push(others.pop());
    }
    return shuffleArray(options);
  }

  function startQuizRound(allTopics) {
    const { topics, catalog, save } = app();
    const pool = buildQuizPool(topics, catalog, save, allTopics);
    const chosen = pickQuizQuestions(pool, save, 10);

    quizState = {
      saveRef: save,
      allTopics: Boolean(allTopics),
      questions: chosen.map((p) => {
        const { topicIdx, patternIdx } = p.core;
        const pat = topics[topicIdx].patterns[patternIdx];
        return {
          problem: p,
          patternName: pat.name,
          topicName: topics[topicIdx].name,
          when: pat.when,
          idea: pat.idea,
          options: buildQuestionOptions(p, topics),
        };
      }),
      index: 0,
      right: 0,
      selectedIdx: null,
      misses: [],
      finished: false,
    };
  }

  function renderQuizHeader(state, onToggleAll) {
    const el = ui().el;
    const total = state.questions.length;
    const progressText = state.finished
      ? `${state.right} of ${total}`
      : `Question ${state.index + 1} of ${total} · ${state.right} right`;

    return el('div', { className: 'page-head' },
      el('div', { className: 'quiz-head-row' },
        el('h1', { className: 'page-title' }, 'Pattern quiz'),
        el('button', {
          type: 'button',
          className: `chip chip-toggle${state.allTopics ? ' is-active' : ''}`,
          'aria-pressed': state.allTopics ? 'true' : 'false',
          onClick: onToggleAll,
        }, 'All topics')
      ),
      el('p', { className: 'meta', style: { margin: '4px 0 0' } }, progressText)
    );
  }

  function renderQuizOption(opt, idx, state, onChoose) {
    const el = ui().el;
    const answered = state.selectedIdx !== null;
    let stateClass = '';
    if (answered) {
      if (opt.correct) stateClass = ' is-correct';
      else if (idx === state.selectedIdx) stateClass = ' is-wrong';
    }

    return el('button', {
      type: 'button',
      className: `quiz-option${stateClass}`,
      disabled: answered,
      onClick: () => onChoose(idx),
    },
      el('span', { className: 'quiz-option-main' },
        el('span', { className: 'quiz-option-name' }, opt.name),
        el('span', { className: 'quiz-option-topic' }, opt.topic)
      ),
      el('span', { className: 'quiz-option-key' }, String(idx + 1))
    );
  }

  function renderQuizFeedback(q, onNext) {
    const el = ui().el;
    const p = q.problem;
    return el('div', { className: 'quiz-feedback' },
      renderPatternNotes(q),
      el('p', { className: 'meta quiz-feedback-prob' },
        el('span', { className: 'pattern-note-label' }, 'Problem: '),
        el('a', {
          className: 'inline-link',
          href: p.url,
          target: '_blank',
          rel: 'noopener',
        }, `#${p.lc} ${p.title}`)
      ),
      el('button', {
        type: 'button',
        className: 'btn btn-primary quiz-next-btn',
        onClick: onNext,
      }, 'Next')
    );
  }

  function renderQuizRow(label, content, valClass) {
    const el = ui().el;
    const ddClass = valClass ? `quiz-row-val ${valClass}` : 'quiz-row-val';
    return el('div', { className: 'quiz-row' },
      el('dt', { className: 'pattern-note-label quiz-row-label' }, label),
      el('dd', { className: ddClass }, content)
    );
  }

  function renderQuizPromptBody(p) {
    const el = ui().el;
    const q = p.question;
    if (!q) {
      return el('p', { className: 'quiz-summary' }, p.summary);
    }
    return el('dl', { className: 'quiz-rows' },
      renderQuizRow('Given', q.q),
      renderQuizRow('Find', q.g),
      renderQuizRow('Example', el('code', { className: 'quiz-example' }, q.e)),
      renderQuizRow('Limits', q.c, 'quiz-limits')
    );
  }

  function renderQuizQuestionCard(state, onChoose, onNext) {
    const el = ui().el;
    const q = state.questions[state.index];
    const answered = state.selectedIdx !== null;

    return el('section', { className: 'card' },
      el('h2', { className: 'card-title quiz-prompt' },
        'Which pattern would you use?'),
      renderQuizPromptBody(q.problem),
      el('div', { className: 'quiz-options' },
        q.options.map((opt, idx) =>
          renderQuizOption(opt, idx, state, onChoose))
      ),
      answered ? renderQuizFeedback(q, onNext) : null
    );
  }

  function renderQuizMissRow(miss) {
    const el = ui().el;
    const p = miss.problem;
    return el('div', { className: 'quiz-miss' },
      el('span', { className: 'quiz-option-name' }, `${miss.patternName} · ${miss.topicName}`),
      el('a', {
        className: 'inline-link meta',
        href: p.url,
        target: '_blank',
        rel: 'noopener',
      }, `#${p.lc} ${p.title}`)
    );
  }

  function renderQuizSummaryActions(nextItem, onRestart) {
    const el = ui().el;
    const restartBtn = el('button', {
      type: 'button',
      className: nextItem ? 'btn btn-secondary' : 'btn btn-primary',
      onClick: onRestart,
    }, 'Another round');
    if (!nextItem) {
      return el('div', { className: 'dialog-actions' }, restartBtn);
    }
    const nextBtn = el('button', {
      type: 'button',
      className: 'btn btn-primary',
      onClick: () => app().startItem(nextItem),
    }, 'Next in plan');
    return el('div', { className: 'dialog-actions' }, nextBtn, restartBtn);
  }

  function renderQuizSummary(state, onRestart) {
    const el = ui().el;
    const { save } = app();
    const next = plan() && save.plan ? plan().nextItem(save.plan) : null;
    const total = state.questions.length;
    const body = state.misses.length === 0
      ? el('p', {
        className: 'meta',
        style: { margin: '10px 0 16px' },
      }, 'Every pattern spotted.')
      : el('div', { className: 'quiz-misses' },
        state.misses.map(renderQuizMissRow)
      );
    return el('section', { className: 'card' },
      el('h2', { className: 'quiz-score' }, `${state.right} of ${total}`),
      body,
      renderQuizSummaryActions(next, onRestart)
    );
  }

  function chooseQuizOption(idx, focusNext) {
    if (!quizState || quizState.finished || quizState.selectedIdx !== null) return;
    const q = quizState.questions[quizState.index];
    if (!q || idx < 0 || idx >= q.options.length) return;

    const chosen = q.options[idx];
    quizState.selectedIdx = idx;
    if (chosen.correct) {
      quizState.right += 1;
    } else {
      quizState.misses.push(q);
    }

    const { save, today } = app();
    store().recordQuiz(save, q.problem.lc, chosen.correct, today());
    store().persist(save);
    paintQuiz();
    if (focusNext && quizHostEl) {
      const nextBtn = quizHostEl.querySelector('.quiz-next-btn');
      if (nextBtn) nextBtn.focus();
    }
  }

  function advanceQuiz(focusHost) {
    if (!quizState || quizState.finished) return;
    if (quizState.selectedIdx === null) return;
    if (quizState.index + 1 < quizState.questions.length) {
      quizState.index += 1;
      quizState.selectedIdx = null;
    } else {
      quizState.finished = true;
      app().onQuizRoundDone(quizState.right, quizState.questions.length);
    }
    paintQuiz();
    if (focusHost && quizHostEl) {
      quizHostEl.focus();
    }
  }

  function paintQuiz() {
    if (!quizHostEl || !quizHostEl.isConnected) return;
    quizHostEl.replaceChildren(
      renderQuizHeader(quizState, () => {
        startQuizRound(!quizState.allTopics);
        paintQuiz();
      }),
      quizState.finished
        ? renderQuizSummary(quizState, () => {
          startQuizRound(quizState.allTopics);
          paintQuiz();
        })
        : renderQuizQuestionCard(quizState, (idx) => chooseQuizOption(idx, false), () => advanceQuiz(false))
    );
  }

  function onQuizKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const route = (window.location.hash || '').replace(/^#/, '').split('/')[0] || 'today';
    if (route !== 'quiz') return;
    if (!quizHostEl || !quizHostEl.isConnected) return;
    if (document.querySelector('dialog[open]')) return;
    if (e.target && e.target.closest && e.target.closest('input, select, textarea, [contenteditable]')) return;
    if (!quizState || quizState.finished) return;

    if (e.key >= '1' && e.key <= '4') {
      if (quizState.selectedIdx !== null) return;
      e.preventDefault();
      chooseQuizOption(Number(e.key) - 1, true);
      return;
    }

    if (e.key === 'Enter' && quizState.selectedIdx !== null) {
      const interactive = e.target && e.target.closest && e.target.closest('a, button');
      if (
        interactive &&
        !interactive.classList.contains('quiz-next-btn') &&
        !interactive.classList.contains('quiz-option')
      ) {
        return;
      }
      e.preventDefault();
      advanceQuiz(true);
    }
  }

  function renderQuiz(root) {
    const { save } = app();
    if (!quizState || quizState.saveRef !== save) {
      startQuizRound(quizState ? quizState.allTopics : false);
    }
    quizHostEl = ui().el('div', { className: 'quiz-wrap', tabIndex: '-1' });
    root.appendChild(quizHostEl);
    paintQuiz();
  }

  /* ---------------- Problems screen ---------------- */

  let sortedCatalogCache = null;

  const problemsState = {
    topic: '',
    maxRating: '2100',
    status: '',
    search: '',
    showPatterns: false,
    limit: 50,
  };

  function getSortedCatalog() {
    if (!sortedCatalogCache) {
      sortedCatalogCache = [...app().catalog.values()].sort((a, b) => (a.est - b.est) || (a.lc - b.lc));
    }
    return sortedCatalogCache;
  }

  function filterProblems(allProblems, filters, save, today) {
    const statusOf = store().statusOf;
    const maxRating = filters.maxRating === 'all' ? null : Number(filters.maxRating);
    const rawSearch = filters.search.trim().toLowerCase();
    const searchNoHash = rawSearch.startsWith('#') ? rawSearch.slice(1) : rawSearch;

    return allProblems.filter((p) => {
      if (filters.topic && !p.topics.includes(filters.topic)) return false;
      if (maxRating != null && p.est > maxRating) return false;
      if (filters.status && statusOf(save, p.lc, today) !== filters.status) return false;
      if (rawSearch) {
        const lcHit = searchNoHash !== '' && String(p.lc).includes(searchNoHash);
        const titleHit = p.title.toLowerCase().includes(rawSearch);
        if (!lcHit && !titleHit) return false;
      }
      return true;
    });
  }

  function renderSelectControl(id, label, options, currentVal, onChange) {
    const el = ui().el;
    return el('select', {
      id,
      className: 'select',
      'aria-label': label,
      onChange: (e) => onChange(e.target.value),
    }, options.map((opt) =>
      el('option', { value: opt.value, selected: opt.value === currentVal }, opt.label)
    ));
  }

  const RATING_FILTER_OPTIONS = [
    { value: '1500', label: 'Up to 1500' },
    { value: '1800', label: 'Up to 1800' },
    { value: '2100', label: 'Up to 2100' },
    { value: 'all', label: 'All ratings' },
  ];

  const STATUS_FILTER_OPTIONS = [
    { value: '', label: 'All statuses' },
    { value: 'new', label: 'New' },
    { value: 'learning', label: 'Learning' },
    { value: 'due', label: 'Due' },
    { value: 'known', label: 'Known' },
  ];

  function renderSelectFilter(id, label, options, filters, key, onChange) {
    return renderSelectControl(id, label, options, filters[key], (v) => {
      filters[key] = v;
      filters.limit = 50;
      onChange();
    });
  }

  function renderSearchFilter(filters, onChange) {
    return ui().el('input', {
      id: 'filter-search',
      type: 'search',
      className: 'input filter-search',
      placeholder: 'Search # or title',
      'aria-label': 'Search by number or title',
      value: filters.search,
      onInput: (e) => {
        filters.search = e.target.value;
        filters.limit = 50;
        onChange();
      },
    });
  }

  function renderPatternsToggle(filters, onChange) {
    const el = ui().el;
    return el('label', {
      className: 'filter-check',
      htmlFor: 'filter-patterns',
    },
      el('input', {
        id: 'filter-patterns',
        type: 'checkbox',
        checked: filters.showPatterns,
        onChange: (e) => {
          filters.showPatterns = e.target.checked;
          onChange();
        },
      }),
      'Show patterns'
    );
  }

  function renderProblemsFilters(filters, topics, onFilterChange) {
    const topicOptions = [{ value: '', label: 'All topics' }].concat(
      topics.map((t) => ({ value: t.name, label: t.name }))
    );
    return ui().el('div', { className: 'filters' },
      renderSelectFilter(
        'filter-topic', 'Topic', topicOptions, filters, 'topic', onFilterChange
      ),
      renderSelectFilter(
        'filter-rating', 'Rating', RATING_FILTER_OPTIONS,
        filters, 'maxRating', onFilterChange
      ),
      renderSelectFilter(
        'filter-status', 'Status', STATUS_FILTER_OPTIONS,
        filters, 'status', onFilterChange
      ),
      renderSearchFilter(filters, onFilterChange),
      renderPatternsToggle(filters, onFilterChange)
    );
  }

  function renderProblemsRow(problem, showPatterns) {
    const meta = showPatterns && problem.pattern
      ? `${problem.topic} · ${problem.pattern}`
      : problem.topic;
    return ui().problemRow(problem, { mode: 'browse', meta });
  }

  function renderProblemsListCard(filtered, limit, showPatterns, onShowMore) {
    const el = ui().el;
    const shown = filtered.slice(0, limit);

    if (shown.length === 0) {
      return el('section', { className: 'card' },
        el('p', { className: 'meta', style: { margin: '0' } }, 'No problems match these filters.')
      );
    }

    return el('section', { className: 'card' },
      el('div', { className: 'problem-list' },
        shown.map((p) => renderProblemsRow(p, showPatterns))
      ),
      filtered.length > limit
        ? el('div', { className: 'card-footer' },
          el('button', {
            type: 'button',
            className: 'btn btn-ghost btn-sm',
            onClick: onShowMore,
          }, 'Show 50 more')
        )
        : null
    );
  }

  function renderProblems(root) {
    const { topics, save, today } = app();
    const el = ui().el;
    const allProblems = getSortedCatalog();

    const metaEl = el('p', { className: 'meta problems-count' });
    const listWrap = el('div');

    const updateList = () => {
      const filtered = filterProblems(allProblems, problemsState, save, today());
      metaEl.textContent = `${filtered.length} shown`;
      listWrap.replaceChildren(
        renderProblemsListCard(filtered, problemsState.limit, problemsState.showPatterns, () => {
          problemsState.limit += 50;
          updateList();
        })
      );
    };

    root.appendChild(renderPageHead('Problems'));
    root.appendChild(renderProblemsFilters(problemsState, topics, updateList));
    root.appendChild(metaEl);
    root.appendChild(listWrap);
    updateList();
  }

  /* ---------------- Progress screen ---------------- */

  function collectProblemProgress(save, t) {
    const weekLimit = store().addDays(t, 7);
    const cutoff30 = store().addDays(t, -29);
    const counts = { alone: 0, slow: 0, hint: 0, solution: 0 };
    let dueIn7 = 0;

    for (const entry of Object.values(save.problems || {})) {
      if (!entry) continue;
      if (entry.due != null && entry.due <= weekLimit) dueIn7 += 1;
      for (const a of entry.attempts || []) {
        if (!a || a.d < cutoff30 || a.d > t) continue;
        if (Object.prototype.hasOwnProperty.call(counts, a.r)) {
          counts[a.r] += 1;
        }
      }
    }
    return { dueIn7, resultCounts: counts };
  }

  function computeProgressMetrics() {
    const { coreOrder, topics, save, today } = app();
    const { streak } = store();
    const t = today();
    const core = countProgress(coreOrder, save);
    const all = countProgress(topics.flatMap(topicLcs), save);
    const { dueIn7, resultCounts } = collectProblemProgress(save, t);
    const last50 = (
      Array.isArray(save.quizHistory) ? save.quizHistory : []
    ).slice(-50);
    const quizRight = last50.filter((item) => item.ok).length;
    const quizPct = last50.length > 0
      ? Math.round((quizRight / last50.length) * 100)
      : 0;
    return {
      solved: all.solved,
      total: all.total,
      coreSolved: core.solved,
      coreTotal: core.total,
      dueIn7,
      streakDays: streak(save, t),
      resultCounts,
      quizSample: last50.length,
      quizPct,
    };
  }

  function renderStatTile(label, value, sub) {
    const el = ui().el;
    return el('div', { className: 'stat-tile' },
      el('span', { className: 'stat-label' }, label),
      el('span', { className: 'stat-value' }, value),
      sub ? el('span', { className: 'stat-sub' }, sub) : null
    );
  }

  function renderStatGrid(metrics, planStats) {
    const el = ui().el;
    const streakText = metrics.streakDays === 1
      ? '1 day'
      : `${metrics.streakDays} days`;
    const ratingText = String(Math.round(planStats.rating));
    return el('div', { className: 'stat-grid' },
      renderStatTile(
        'Solved',
        `${metrics.solved} / ${metrics.total}`,
        `${metrics.coreSolved} / ${metrics.coreTotal} core`
      ),
      renderStatTile('Unseen level', ratingText),
      renderStatTile('Due in 7 days', String(metrics.dueIn7)),
      renderStatTile('Streak', streakText)
    );
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CHART_W = 600;
  const CHART_H = 156;
  const CHART_PAD_Y = 10;

  function svgNode(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      node.setAttribute(k, String(v));
    }
    return node;
  }

  function ratingHistoryPoints(save) {
    const raw = save.rating && Array.isArray(save.rating.hist)
      ? save.rating.hist
      : [];
    return raw
      .filter((p) => (
        Array.isArray(p) &&
        p.length === 2 &&
        typeof p[0] === 'string' &&
        Number.isFinite(p[1])
      ))
      .slice(-90)
      .map((p) => ({ d: p[0], v: Math.round(p[1]) }));
  }

  function ratingChartBounds(pts) {
    let minV = Infinity;
    let maxV = -Infinity;
    for (const pt of pts) {
      if (pt.v < minV) minV = pt.v;
      if (pt.v > maxV) maxV = pt.v;
    }
    if (minV === maxV) {
      return { lo: minV - 50, mid: minV, hi: minV + 50 };
    }
    const rawHalf = Math.ceil((maxV - minV) / 2);
    const unit = rawHalf >= 100 ? 50 : rawHalf >= 40 ? 20 : 10;
    const lo = Math.floor(minV / unit) * unit;
    const step = Math.max(
      unit,
      Math.ceil((maxV - lo) / (2 * unit)) * unit
    );
    return { lo, mid: lo + step, hi: lo + 2 * step };
  }

  function buildRatingCoords(pts, bounds) {
    const spanY = CHART_H - 2 * CHART_PAD_Y;
    const range = bounds.hi - bounds.lo || 1;
    return pts.map((pt, i) => {
      const ratioX = i / (pts.length - 1);
      const x = ratioX * CHART_W;
      const y = CHART_PAD_Y + ((bounds.hi - pt.v) / range) * spanY;
      return {
        d: pt.d,
        v: pt.v,
        x,
        y,
        xPct: ratioX * 100,
        yPct: (y / CHART_H) * 100,
      };
    });
  }

  function appendChartGridLines(svg) {
    const ys = [CHART_PAD_Y, CHART_H / 2, CHART_H - CHART_PAD_Y];
    for (const y of ys) {
      svg.appendChild(svgNode('line', {
        class: 'rating-grid-line', x1: 0, y1: y, x2: CHART_W, y2: y,
      }));
    }
  }

  function buildRatingSvg(coords) {
    const fmtDate = ui().fmtDate;
    const first = coords[0];
    const last = coords[coords.length - 1];
    const summary = `Unseen level from ${first.v} on ` +
      `${fmtDate(first.d)} to ${last.v} on ${fmtDate(last.d)}`;
    const svg = svgNode('svg', {
      class: 'rating-svg',
      viewBox: `0 0 ${CHART_W} ${CHART_H}`,
      preserveAspectRatio: 'none',
      role: 'img',
      'aria-label': summary,
    });
    appendChartGridLines(svg);
    const ptsAttr = coords
      .map((c) => `${c.x.toFixed(2)},${c.y.toFixed(2)}`)
      .join(' ');
    svg.appendChild(svgNode('polyline', {
      class: 'rating-line', points: ptsAttr,
    }));
    const crosshair = svgNode('line', {
      class: 'rating-crosshair', x1: 0, y1: 0, x2: 0, y2: CHART_H,
      visibility: 'hidden',
    });
    svg.appendChild(crosshair);
    return { svg, crosshair };
  }

  function showRatingTip(st, idx) {
    const pt = st.coords[idx];
    const label = `${ui().fmtDate(pt.d)}: ${pt.v}`;
    st.activeIdx = idx;
    st.crosshair.setAttribute('x1', pt.x.toFixed(2));
    st.crosshair.setAttribute('x2', pt.x.toFixed(2));
    st.crosshair.setAttribute('visibility', 'visible');
    st.dot.style.left = `${pt.xPct}%`;
    st.dot.style.top = `${pt.yPct}%`;
    st.dot.hidden = false;
    st.tip.textContent = label;
    st.tip.style.left = `${pt.xPct}%`;
    st.tip.style.top = `${pt.yPct}%`;
    st.tip.dataset.edge = pt.xPct < 22 ? 'left'
      : pt.xPct > 78 ? 'right' : 'mid';
    st.tip.dataset.vpos = pt.yPct < 28 ? 'below' : 'above';
    st.tip.hidden = false;
    st.scrub.setAttribute('aria-valuenow', String(idx + 1));
    st.scrub.setAttribute('aria-valuetext', label);
  }

  function hideRatingTip(st) {
    st.activeIdx = null;
    st.crosshair.setAttribute('visibility', 'hidden');
    st.dot.hidden = true;
    st.tip.hidden = true;
  }

  function ratingKeyStep(e, st) {
    const max = st.coords.length - 1;
    const cur = st.activeIdx != null ? st.activeIdx : max;
    const map = {
      ArrowLeft: Math.max(0, cur - 1),
      ArrowDown: Math.max(0, cur - 1),
      ArrowRight: Math.min(max, cur + 1),
      ArrowUp: Math.min(max, cur + 1),
      Home: 0,
      End: max,
    };
    if (e.key === 'Escape') {
      hideRatingTip(st);
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(map, e.key)) return;
    e.preventDefault();
    showRatingTip(st, map[e.key]);
  }

  function bindRatingScrub(st) {
    st.scrub.addEventListener('pointermove', (e) => {
      const r = st.scrub.getBoundingClientRect();
      if (r.width <= 0) return;
      const x = (e.clientX - r.left) / r.width;
      const ratio = Math.min(1, Math.max(0, x));
      st.hovered = true;
      showRatingTip(st, Math.round(ratio * (st.coords.length - 1)));
    });
    st.scrub.addEventListener('pointerleave', () => {
      st.hovered = false;
      if (document.activeElement !== st.scrub) hideRatingTip(st);
    });
    st.scrub.addEventListener('focus', () => {
      const idx = st.activeIdx != null ? st.activeIdx : st.coords.length - 1;
      showRatingTip(st, idx);
    });
    st.scrub.addEventListener('blur', () => {
      if (!st.hovered) hideRatingTip(st);
    });
    st.scrub.addEventListener('keydown', (e) => ratingKeyStep(e, st));
  }

  function renderRatingYAxis(bounds) {
    const el = ui().el;
    const ticks = [
      { v: bounds.hi, y: (CHART_PAD_Y / CHART_H) * 100 },
      { v: bounds.mid, y: 50 },
      { v: bounds.lo, y: ((CHART_H - CHART_PAD_Y) / CHART_H) * 100 },
    ];
    return el('div', { className: 'rating-y-axis', 'aria-hidden': 'true' },
      ticks.map((t) => el('span', {
        className: 'rating-y-label tabular',
        style: { top: `${t.y}%` },
      }, String(t.v)))
    );
  }

  function buildRatingScrub(coords, last) {
    const { el, fmtDate } = ui();
    return el('div', {
      className: 'rating-scrub',
      tabIndex: 0,
      role: 'slider',
      'aria-label': 'Inspect unseen level by date',
      'aria-valuemin': '1',
      'aria-valuemax': String(coords.length),
      'aria-valuenow': String(coords.length),
      'aria-valuetext': `${fmtDate(last.d)}: ${last.v}`,
    });
  }

  function buildRatingPlot(coords) {
    const el = ui().el;
    const last = coords[coords.length - 1];
    const { svg, crosshair } = buildRatingSvg(coords);
    const dot = el('span', {
      className: 'rating-hover-dot', 'aria-hidden': 'true', hidden: true,
    });
    const tip = el('div', {
      className: 'rating-tooltip tabular', 'aria-hidden': 'true', hidden: true,
    });
    const scrub = buildRatingScrub(coords, last);
    const lastDot = el('span', {
      className: 'rating-last-dot',
      'aria-hidden': 'true',
      style: { left: `${last.xPct}%`, top: `${last.yPct}%` },
    });
    bindRatingScrub({
      coords, crosshair, dot, tip, scrub, activeIdx: null, hovered: false,
    });
    return el('div', { className: 'rating-plot' },
      svg, lastDot, dot, tip, scrub);
  }

  function renderRatingChart(pts) {
    const { el, fmtDate } = ui();
    const bounds = ratingChartBounds(pts);
    const coords = buildRatingCoords(pts, bounds);
    const first = coords[0];
    const last = coords[coords.length - 1];
    const lastLabel = el('span', {
      className: 'rating-last-val tabular',
      style: { top: `${last.yPct}%` },
    }, String(last.v));
    return el('div', { className: 'rating-chart' },
      renderRatingYAxis(bounds),
      buildRatingPlot(coords),
      el('div', { className: 'rating-last-col' }, lastLabel),
      el('div', { className: 'rating-x-axis', 'aria-hidden': 'true' },
        el('span', null, fmtDate(first.d)),
        el('span', null, fmtDate(last.d))
      )
    );
  }

  function renderRatingTable(pts) {
    const { el, fmtDate } = ui();
    return el('table', { className: 'visually-hidden' },
      el('caption', null, 'Unseen level history'),
      el('thead', null,
        el('tr', null,
          el('th', { scope: 'col' }, 'Date'),
          el('th', { scope: 'col' }, 'Unseen level')
        )
      ),
      el('tbody', null,
        pts.map((pt) => el('tr', null,
          el('td', null, fmtDate(pt.d)),
          el('td', null, String(pt.v))
        ))
      )
    );
  }

  function renderUnseenLevelCard(save) {
    const el = ui().el;
    const pts = ratingHistoryPoints(save);
    const content = pts.length < 2
      ? [el('p', { className: 'meta rating-empty' },
        'Solve a few unseen problems to see this line.')]
      : [renderRatingChart(pts), renderRatingTable(pts)];
    return el('section', {
      className: 'card',
      'aria-labelledby': 'progress-rating-title',
    },
      el('div', { className: 'card-head' },
        el('h2', {
          id: 'progress-rating-title',
          className: 'card-title',
        }, 'Unseen level')
      ),
      el('p', { className: 'card-helper' },
        'At this level you solve about half the problems alone.'),
      ...content
    );
  }

  function formatSkillMetric(raw, n) {
    if (!n) return null;
    const clamped = Math.max(0, Math.min(n, raw || 0));
    const count = Math.round(clamped * 10) / 10;
    const pct = Math.round((clamped / n) * 100);
    return { pct, title: `${count} of ${n}` };
  }

  function renderSkillCell(metric) {
    const el = ui().el;
    if (!metric) {
      return el('td', { className: 'skill-cell' },
        el('span', { className: 'skill-empty' }, '\u2013')
      );
    }
    return el('td', { className: 'skill-cell' },
      el('div', { className: 'skill-meter', title: metric.title },
        el('div', { className: 'skill-bar-track', 'aria-hidden': 'true' },
          el('div', {
            className: 'skill-bar-fill',
            style: { width: `${metric.pct}%` },
          })
        ),
        el('span', { className: 'skill-pct tabular' }, `${metric.pct}%`)
      )
    );
  }

  function renderTopicSkillRow(name, info, idx) {
    const el = ui().el;
    const spot = formatSkillMetric(info.spotRight, info.spotN);
    const solve = formatSkillMetric(info.solveSum, info.solveN);
    const focusChip = idx < 2
      ? el('span', { className: 'chip skill-focus' }, 'Focus')
      : null;
    return el('tr', null,
      el('th', { scope: 'row', className: 'skill-topic-cell' },
        el('span', { className: 'skill-topic-name' }, name),
        focusChip
      ),
      renderSkillCell(spot),
      renderSkillCell(solve)
    );
  }

  function renderTopicSkillCard(planStats) {
    const el = ui().el;
    const rows = [...planStats.topics.entries()]
      .sort((a, b) => b[1].need - a[1].need)
      .map(([name, info], idx) => renderTopicSkillRow(name, info, idx));
    return el('section', {
      className: 'card',
      'aria-labelledby': 'progress-skill-title',
    },
      el('div', { className: 'card-head' },
        el('h2', {
          id: 'progress-skill-title',
          className: 'card-title',
        }, 'Spotting and solving by topic')
      ),
      el('div', { className: 'skill-table-wrap' },
        el('table', { className: 'skill-table' },
          el('thead', null,
            el('tr', null,
              el('th', { scope: 'col' }, 'Topic'),
              el('th', { scope: 'col' }, 'Spot'),
              el('th', { scope: 'col' }, 'Solve')
            )
          ),
          el('tbody', null, rows)
        )
      )
    );
  }

  function renderTopicProgressRow(topic, idx, stats) {
    const el = ui().el;
    const total = stats.total;
    const countText = solvedText(stats.solved, stats.tried, total);

    return el('button', {
      type: 'button',
      className: 'topic-progress-row',
      onClick: () => app().go(`#patterns/${idx}`),
    },
      el('span', { className: 'topic-progress-name' }, topic.name),
      el('div', { className: 'stack-bar', 'aria-hidden': 'true' },
        el('div', {
          className: 'stack-solved',
          style: { width: pctWidth(stats.solved, total) },
        }),
        el('div', {
          className: 'stack-tried',
          style: { width: pctWidth(stats.tried, total) },
        }),
        el('div', {
          className: 'stack-new',
          style: { width: pctWidth(stats.fresh, total) },
        })
      ),
      el('span', { className: 'topic-progress-count' }, countText)
    );
  }

  function renderTopicsCard(topics, save) {
    const el = ui().el;
    return el('section', {
      className: 'card',
      'aria-labelledby': 'progress-topics-title',
    },
      el('div', { className: 'card-head' },
        el('h2', {
          id: 'progress-topics-title',
          className: 'card-title',
        }, 'By topic')
      ),
      el('div', { className: 'topic-progress-list' },
        topics.map((t, idx) => (
          renderTopicProgressRow(t, idx, topicStats(t, save))
        ))
      )
    );
  }

  function renderResultBarRow(resultKey, count, maxCount) {
    const { el, resultLabel } = ui();
    const widthPct = count > 0 && maxCount > 0 ? Math.round((count / maxCount) * 100) : 0;

    return el('div', { className: 'result-bar-row' },
      el('span', { className: 'meta' }, resultLabel(resultKey)),
      el('div', { className: 'result-bar-track', 'aria-hidden': 'true' },
        el('div', {
          className: `result-bar-fill is-${resultKey}`,
          style: { width: `${widthPct}%` },
        })
      ),
      el('span', { className: 'meta tabular result-bar-count' }, String(count))
    );
  }

  function renderRecentCard(metrics) {
    const el = ui().el;
    const keys = ['alone', 'slow', 'hint', 'solution'];
    const maxCount = Math.max(1, ...keys.map((k) => metrics.resultCounts[k]));

    return el('section', { className: 'card', 'aria-labelledby': 'progress-recent-title' },
      el('div', { className: 'card-head' },
        el('h2', { id: 'progress-recent-title', className: 'card-title' }, 'Last 30 days')
      ),
      el('div', { className: 'result-bars' },
        keys.map((k) => renderResultBarRow(k, metrics.resultCounts[k], maxCount))
      ),
      metrics.quizSample > 0
        ? el('p', { className: 'quiz-stat-note' },
          `Quiz: ${metrics.quizPct}% right (last ${metrics.quizSample})`
        )
        : null
    );
  }

  function renderHeatCell(iso, count) {
    const { el, fmtDate } = ui();
    let levelClass = '';
    if (count >= 6) levelClass = ' heat-3';
    else if (count >= 3) levelClass = ' heat-2';
    else if (count >= 1) levelClass = ' heat-1';

    const label = `${fmtDate(iso)}: ${count} ${count === 1 ? 'attempt' : 'attempts'}`;
    return el('span', {
      className: `heat-cell${levelClass}`,
      title: label,
      'aria-label': label,
    });
  }

  function renderActivityCard(save, today) {
    const { el } = ui();
    const addDays = store().addDays;
    const activity = save.activity || {};
    const cells = [];

    for (let offset = -83; offset <= 0; offset += 1) {
      const iso = addDays(today, offset);
      const count = Number(activity[iso]) || 0;
      cells.push(renderHeatCell(iso, count));
    }

    return el('section', { className: 'card', 'aria-labelledby': 'progress-activity-title' },
      el('div', { className: 'card-head' },
        el('h2', { id: 'progress-activity-title', className: 'card-title' }, 'Activity')
      ),
      el('p', { className: 'card-helper' }, 'Last 12 weeks'),
      el('div', { className: 'heat' }, cells)
    );
  }

  function renderProgress(root) {
    const { topics, save, today } = app();
    const t = today();
    const metrics = computeProgressMetrics();
    const pStats = plan().stats(app().planCtx());

    root.appendChild(renderPageHead('Progress'));
    root.appendChild(
      ui().el('div', { className: 'progress-stack' },
        renderStatGrid(metrics, pStats),
        renderUnseenLevelCard(save),
        renderTopicSkillCard(pStats),
        renderTopicsCard(topics, save),
        renderRecentCard(metrics),
        renderActivityCard(save, t)
      )
    );
  }

  /* ---------------- Wiring ---------------- */

  document.addEventListener('keydown', onQuizKeyDown);
  window.addEventListener('hashchange', () => {
    const route = (window.location.hash || '').replace(/^#/, '').split('/')[0] || 'today';
    if (route !== 'quiz' && quizState && quizState.finished) {
      quizState = null;
    }
  });

  window.DSA = window.DSA || {};
  window.DSA.views = {
    patterns: { render: renderPatterns },
    quiz: { render: renderQuiz },
    problems: { render: renderProblems },
    progress: { render: renderProgress },
  };
})();
