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

  function renderPageHead(title, metaText) {
    const el = ui().el;
    return el('div', { className: 'page-head' },
      el('h1', { className: 'page-title' }, title),
      metaText ? el('p', { className: 'meta', style: { margin: '4px 0 0' } }, metaText) : null
    );
  }

  function topicCoreStats(topic, save, today) {
    const statusOf = store().statusOf;
    let coreTotal = 0;
    let known = 0;
    let learning = 0;
    let fresh = 0;

    for (const pat of topic.patterns) {
      for (const lc of pat.core) {
        coreTotal += 1;
        const st = statusOf(save, lc, today);
        if (st === 'known') known += 1;
        else if (st === 'new') fresh += 1;
        else learning += 1;
      }
    }

    return { coreTotal, known, learning, fresh };
  }

  /* ---------------- Patterns screen ---------------- */

  let patternsRestoreFocus = null;

  function defaultTopicIdx(topics, save, today) {
    for (let i = 0; i < topics.length; i += 1) {
      const stats = topicCoreStats(topics[i], save, today);
      if (stats.known < stats.coreTotal) return i;
    }
    return 0;
  }

  function renderTopicItem(topic, idx, activeIdx, stats) {
    const el = ui().el;
    const pct = stats.coreTotal > 0 ? Math.round((stats.known / stats.coreTotal) * 100) : 0;
    const isActive = idx === activeIdx;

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
        el('span', { className: 'topic-item-count' }, `${stats.known} / ${stats.coreTotal}`)
      ),
      el('div', { className: 'bar', 'aria-hidden': 'true' },
        el('div', { className: 'bar-fill', style: { width: `${pct}%` } })
      )
    );
  }

  function renderTopicList(topics, activeIdx, save, today) {
    const el = ui().el;
    const items = topics.map((t, idx) =>
      renderTopicItem(t, idx, activeIdx, topicCoreStats(t, save, today))
    );
    return el('nav', { className: 'topic-list', 'aria-label': 'Topics' }, items);
  }

  function renderTopicSelect(topics, activeIdx, save, today) {
    const el = ui().el;
    const options = topics.map((t, idx) => {
      const stats = topicCoreStats(t, save, today);
      return el('option', { value: String(idx), selected: idx === activeIdx },
        `${t.name} (${stats.known}/${stats.coreTotal})`
      );
    });

    return el('div', { className: 'topic-select-wrap' },
      el('label', { className: 'visually-hidden', htmlFor: 'patterns-topic-select' }, 'Topic'),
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

  function renderPatternCard(pat, save, today) {
    const { el, problemRow } = ui();
    const { catalog } = app();
    const statusOf = store().statusOf;

    let known = 0;
    for (const lc of pat.core) {
      if (statusOf(save, lc, today) === 'known') known += 1;
    }

    const coreRows = pat.core.map((lc) => problemRow(catalog.get(lc), { mode: 'browse' }));
    const extraRows = pat.extra.map((lc) =>
      problemRow(catalog.get(lc), { mode: 'browse', extra: true })
    );

    return el('section', { className: 'pattern-card' },
      el('div', { className: 'pattern-card-head' },
        el('h2', { className: 'card-title' }, pat.name),
        el('span', { className: 'meta tabular pattern-card-count' }, `${known} / ${pat.core.length} known`)
      ),
      (pat.when || pat.idea)
        ? el('div', { className: 'pattern-notes' },
          pat.when ? el('p', null, el('span', { className: 'pattern-note-label' }, 'When: '), pat.when) : null,
          pat.idea ? el('p', null, el('span', { className: 'pattern-note-label' }, 'Idea: '), pat.idea) : null
        )
        : null,
      el('div', { className: 'problem-list' }, coreRows),
      extraRows.length > 0 ? el('div', { className: 'extra-divider' }, 'Extra') : null,
      extraRows.length > 0 ? el('div', { className: 'problem-list' }, extraRows) : null
    );
  }

  function renderTopicDetail(topic, save, today) {
    const el = ui().el;
    let coreCount = 0;
    let extraCount = 0;
    for (const pat of topic.patterns) {
      coreCount += pat.core.length;
      extraCount += pat.extra.length;
    }

    return el('div', { className: 'patterns-detail' },
      renderPageHead(topic.name, `${coreCount} core · ${extraCount} extra`),
      el('div', { className: 'pattern-stack' },
        topic.patterns.map((pat) => renderPatternCard(pat, save, today))
      )
    );
  }

  function renderPatterns(root, param) {
    const { topics, save, today } = app();
    const t = today();
    const activeIdx = param != null && param >= 0 && param < topics.length
      ? param
      : defaultTopicIdx(topics, save, t);

    const listEl = renderTopicList(topics, activeIdx, save, t);
    const selectEl = renderTopicSelect(topics, activeIdx, save, t);
    const detailEl = renderTopicDetail(topics[activeIdx], save, t);

    root.appendChild(ui().el('div', { className: 'split' }, listEl, selectEl, detailEl));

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
        if (p && p.summary) list.push(p);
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

  function buildQuestionOptions(problem, topics) {
    const { topicIdx, patternIdx } = problem.core;
    const curTopic = topics[topicIdx];
    const curPat = curTopic.patterns[patternIdx];

    const options = [{
      name: curPat.name,
      topic: curTopic.name,
      when: curPat.when,
      correct: true,
    }];

    const sameTopicOthers = [];
    for (let pi = 0; pi < curTopic.patterns.length; pi += 1) {
      if (pi === patternIdx) continue;
      const pat = curTopic.patterns[pi];
      sameTopicOthers.push({ name: pat.name, topic: curTopic.name, when: pat.when, correct: false });
    }
    if (sameTopicOthers.length > 0) {
      options.push(sameTopicOthers[Math.floor(Math.random() * sameTopicOthers.length)]);
    }

    const otherTopics = [];
    for (let ti = 0; ti < topics.length; ti += 1) {
      if (ti === topicIdx) continue;
      const t = topics[ti];
      for (const pat of t.patterns) {
        otherTopics.push({ name: pat.name, topic: t.name, when: pat.when, correct: false });
      }
    }

    const shuffledOthers = shuffleArray(otherTopics);
    while (options.length < 4 && shuffledOthers.length > 0) {
      options.push(shuffledOthers.pop());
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
      q.when
        ? el('div', { className: 'pattern-notes', style: { margin: '0' } },
          el('p', null, el('span', { className: 'pattern-note-label' }, 'When: '), q.when)
        )
        : null,
      el('p', { className: 'meta', style: { margin: '0' } },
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

  function renderQuizQuestionCard(state, onChoose, onNext) {
    const el = ui().el;
    const q = state.questions[state.index];
    const answered = state.selectedIdx !== null;

    return el('section', { className: 'card' },
      el('p', { className: 'quiz-summary' }, q.problem.summary),
      el('div', { className: 'quiz-options' },
        q.options.map((opt, idx) => renderQuizOption(opt, idx, state, onChoose))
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

  function renderQuizSummary(state, onRestart) {
    const el = ui().el;
    const total = state.questions.length;
    return el('section', { className: 'card' },
      el('h2', { className: 'quiz-score' }, `${state.right} of ${total}`),
      state.misses.length === 0
        ? el('p', { className: 'meta', style: { margin: '10px 0 16px' } }, 'Every pattern spotted.')
        : el('div', { className: 'quiz-misses' }, state.misses.map(renderQuizMissRow)),
      el('div', { className: 'dialog-actions' },
        el('button', {
          type: 'button',
          className: 'btn btn-primary',
          onClick: onRestart,
        }, 'Another round')
      )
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
    if (!quizState || quizState.finished || quizState.selectedIdx === null) return;
    if (quizState.index + 1 < quizState.questions.length) {
      quizState.index += 1;
      quizState.selectedIdx = null;
    } else {
      quizState.finished = true;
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

  function renderProblemsFilters(filters, topics, onFilterChange) {
    const el = ui().el;

    const topicOptions = [{ value: '', label: 'All topics' }].concat(
      topics.map((t) => ({ value: t.name, label: t.name }))
    );
    const ratingOptions = [
      { value: '1500', label: 'Up to 1500' },
      { value: '1800', label: 'Up to 1800' },
      { value: '2100', label: 'Up to 2100' },
      { value: 'all', label: 'All ratings' },
    ];
    const statusOptions = [
      { value: '', label: 'All statuses' },
      { value: 'new', label: 'New' },
      { value: 'learning', label: 'Learning' },
      { value: 'due', label: 'Due' },
      { value: 'known', label: 'Known' },
    ];

    return el('div', { className: 'filters' },
      renderSelectControl('filter-topic', 'Topic', topicOptions, filters.topic, (v) => {
        filters.topic = v;
        filters.limit = 50;
        onFilterChange();
      }),
      renderSelectControl('filter-rating', 'Rating', ratingOptions, filters.maxRating, (v) => {
        filters.maxRating = v;
        filters.limit = 50;
        onFilterChange();
      }),
      renderSelectControl('filter-status', 'Status', statusOptions, filters.status, (v) => {
        filters.status = v;
        filters.limit = 50;
        onFilterChange();
      }),
      el('input', {
        id: 'filter-search',
        type: 'search',
        className: 'input filter-search',
        placeholder: 'Search # or title',
        'aria-label': 'Search by number or title',
        value: filters.search,
        onInput: (e) => {
          filters.search = e.target.value;
          filters.limit = 50;
          onFilterChange();
        },
      }),
      el('label', { className: 'filter-check', htmlFor: 'filter-patterns' },
        el('input', {
          id: 'filter-patterns',
          type: 'checkbox',
          checked: filters.showPatterns,
          onChange: (e) => {
            filters.showPatterns = e.target.checked;
            onFilterChange();
          },
        }),
        'Show patterns'
      )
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

  function computeProgressMetrics() {
    const { coreOrder, save, today } = app();
    const { statusOf, addDays, streak } = store();
    const t = today();

    let coreKnown = 0;
    for (const lc of coreOrder) {
      if (statusOf(save, lc, t) === 'known') coreKnown += 1;
    }

    const weekLimit = addDays(t, 7);
    let dueIn7 = 0;
    const cutoff30 = addDays(t, -29);
    const resultCounts = { alone: 0, slow: 0, hint: 0, solution: 0 };

    for (const entry of Object.values(save.problems || {})) {
      if (!entry) continue;
      if (entry.due != null && entry.due <= weekLimit) dueIn7 += 1;
      if (Array.isArray(entry.attempts)) {
        for (const a of entry.attempts) {
          if (a && a.d >= cutoff30 && a.d <= t && Object.prototype.hasOwnProperty.call(resultCounts, a.r)) {
            resultCounts[a.r] += 1;
          }
        }
      }
    }

    const history = Array.isArray(save.quizHistory) ? save.quizHistory : [];
    const last50 = history.slice(-50);
    const quizRight = last50.filter((item) => item.ok).length;

    return {
      coreKnown,
      coreTotal: coreOrder.length,
      dueIn7,
      streakDays: streak(save, t),
      resultCounts,
      quizSample: last50.length,
      quizPct: last50.length > 0 ? Math.round((quizRight / last50.length) * 100) : 0,
    };
  }

  function renderStatTile(label, value) {
    const el = ui().el;
    return el('div', { className: 'stat-tile' },
      el('span', { className: 'stat-label' }, label),
      el('span', { className: 'stat-value' }, value)
    );
  }

  function renderStatGrid(metrics) {
    const el = ui().el;
    const streakText = metrics.streakDays === 1 ? '1 day' : `${metrics.streakDays} days`;
    return el('div', { className: 'stat-grid' },
      renderStatTile('Core known', `${metrics.coreKnown} / ${metrics.coreTotal}`),
      renderStatTile('Due in 7 days', String(metrics.dueIn7)),
      renderStatTile('Streak', streakText)
    );
  }

  function renderTopicProgressRow(topic, idx, stats) {
    const el = ui().el;
    const pct = (n) => (stats.coreTotal > 0 ? `${(n / stats.coreTotal) * 100}%` : '0%');

    return el('button', {
      type: 'button',
      className: 'topic-progress-row',
      onClick: () => app().go(`#patterns/${idx}`),
    },
      el('span', { className: 'topic-progress-name' }, topic.name),
      el('div', { className: 'stack-bar', 'aria-hidden': 'true' },
        el('div', { className: 'stack-known', style: { width: pct(stats.known) } }),
        el('div', { className: 'stack-learning', style: { width: pct(stats.learning) } }),
        el('div', { className: 'stack-new', style: { width: pct(stats.fresh) } })
      ),
      el('span', { className: 'topic-progress-count' }, `${stats.known} / ${stats.coreTotal} known`)
    );
  }

  function renderTopicsCard(topics, save, today) {
    const el = ui().el;
    return el('section', { className: 'card', 'aria-labelledby': 'progress-topics-title' },
      el('div', { className: 'card-head' },
        el('h2', { id: 'progress-topics-title', className: 'card-title' }, 'By topic')
      ),
      el('div', { className: 'topic-progress-list' },
        topics.map((t, idx) => renderTopicProgressRow(t, idx, topicCoreStats(t, save, today)))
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

    root.appendChild(renderPageHead('Progress'));
    root.appendChild(
      ui().el('div', { className: 'progress-stack' },
        renderStatGrid(metrics),
        renderTopicsCard(topics, save, t),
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
