(() => {
  'use strict';

  const SLOT_LABELS = {
    level: 'At your level',
    stretch: 'Stretch',
    speed: 'Speed round',
  };
  const DRILL_SECONDS = 180;

  let drillTimerId = null;
  let drillCloseBound = false;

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

  function formatTotalMinutes(mins) {
    const total = Math.max(0, Math.round(mins || 0));
    const h = Math.floor(total / 60);
    const m = total % 60;
    if (h > 0 && m > 0) return `About ${h} h ${m} min`;
    if (h > 0) return `About ${h} h`;
    return `About ${m} min`;
  }

  function countTodayStats(save, t) {
    const getProblem = app().getProblem;
    let unseenAlone = 0;
    for (const [lc, entry] of Object.entries(save.problems || {})) {
      const p = getProblem(lc);
      if (p && p.core) continue;
      for (const a of (entry && entry.attempts) || []) {
        if (
          a && a.d === t &&
          (a.mode === 'cold' || a.mode === 'mock') &&
          a.r === 'alone'
        ) {
          unseenAlone += 1;
        }
      }
    }

    let ideasSpotted = 0;
    for (const dr of save.drills || []) {
      if (dr && dr.d === t && dr.ok) ideasSpotted += 1;
    }
    for (const entry of Object.values(save.problems || {})) {
      for (const a of (entry && entry.attempts) || []) {
        if (a && a.d === t && a.gok === true) ideasSpotted += 1;
      }
    }
    return { unseenAlone, ideasSpotted };
  }

  /* ---------------- Today view ---------------- */

  function renderTodayStartBtn(p, done, total) {
    const el = ui().el;
    const next = done < total ? plan().nextItem(p) : null;
    if (!next) return null;
    return el('button', {
      type: 'button',
      className: 'btn btn-primary today-start-btn',
      onClick: () => app().startItem(next),
    }, done === 0 ? 'Start' : 'Continue');
  }

  function renderTodayProgress(done, total, totalMins) {
    const el = ui().el;
    const summary = `${formatTotalMinutes(totalMins)} · ` +
      `${done} of ${total} done`;
    return [
      el('p', { className: 'meta today-summary tabular' }, summary),
      el('progress', {
        className: 'plan-progress',
        max: total > 0 ? total : 1,
        value: done,
        'aria-label': `${done} of ${total} done`,
      }),
    ];
  }

  function renderTodayHeader(p, save) {
    const { el, fmtDate } = ui();
    const items = p.items || [];
    const total = items.length;
    const done = items.filter((it) => it.done).length;
    const st = store().streak(save, p.date);
    const dateLine = st > 0
      ? `${fmtDate(p.date)} · ${st}-day streak`
      : fmtDate(p.date);

    return el('div', { className: 'page-head today-head' },
      el('div', { className: 'today-head-row' },
        el('div', null,
          el('h1', { className: 'page-title' }, 'Today'),
          el('p', { className: 'meta today-date' }, dateLine)
        ),
        renderTodayStartBtn(p, done, total)
      ),
      ...renderTodayProgress(done, total, plan().totalMinutes(p))
    );
  }

  function renderPlanNotes(notes) {
    const el = ui().el;
    if (!Array.isArray(notes) || notes.length === 0) return null;
    return el('ul', { className: 'plan-notes' },
      notes.map((line) => el('li', null, line))
    );
  }

  function describeQuizRow(item) {
    const sub = item.done && item.score
      ? `${item.score.right} of ${item.score.total}`
      : '10 questions';
    return { title: 'Warm-up: spot the pattern', sub };
  }

  function describeDrillRow(item) {
    if (item.empty) {
      return {
        title: 'Approach drill',
        sub: 'Skipped: nothing left near your level',
      };
    }
    if (item.done) {
      const results = Array.isArray(item.results) ? item.results : [];
      const okCount = results.filter((r) => r.ok).length;
      const n = (item.lcs && item.lcs.length) || item.count || results.length;
      return { title: 'Approach drill', sub: `${okCount} of ${n} spotted` };
    }
    return {
      title: 'Approach drill',
      sub: `${item.count} unseen problems · read each one and pick the idea, no coding · about 3 min each`,
    };
  }

  function describeUnseenTarget(item, save, slotLabel) {
    const r = save.rating && typeof save.rating.r === 'number'
      ? save.rating.r
      : 1500;
    const tgt = plan().target(r, item.slot || 'level');
    return {
      title: 'Unseen problem',
      sub: `${slotLabel} · rated about ${tgt} · topic hidden`,
    };
  }

  function describeUnseenRow(item, save) {
    const { resultChip } = ui();
    const p = item.lc != null ? app().getProblem(item.lc) : null;
    if (item.empty) {
      return {
        title: 'Unseen problem',
        sub: 'Skipped: nothing left near your level',
      };
    }
    if (item.done && p) {
      const topics = p.topics && p.topics.length
        ? p.topics.join(', ')
        : p.topic;
      return {
        title: `Unseen · ${p.lc}. ${p.title}`,
        sub: [item.r ? resultChip(item.r) : null, `It was ${topics}`],
      };
    }
    const slotLabel = SLOT_LABELS[item.slot] || 'At your level';
    if (p) {
      return {
        title: `${p.lc}. ${p.title}`,
        sub: `${slotLabel} · topic hidden`,
      };
    }
    return describeUnseenTarget(item, save, slotLabel);
  }

  function describeResolveRow(item) {
    const p = app().getProblem(item.lc);
    const title = p
      ? `Re-solve · ${p.lc}. ${p.title}`
      : `Re-solve · ${item.lc}`;
    const modeText = item.quick
      ? 'Quick: code only the key part, in about 10 minutes'
      : 'Full re-solve, pattern hidden';
    const sub = item.done && item.r
      ? [ui().resultChip(item.r), item.quick ? 'Quick' : 'Full re-solve']
      : modeText;
    return { title, sub };
  }

  function describeNewRow(item) {
    const p = app().getProblem(item.lc);
    const title = p ? `New · ${p.lc}. ${p.title}` : `New · ${item.lc}`;
    const pat = p ? p.pattern : '';
    const sub = item.done && item.r ? [ui().resultChip(item.r), pat] : pat;
    return { title, sub };
  }

  function describeMockRow(item) {
    const sub = item.empty
      ? 'Skipped: nothing left near your level'
      : item.done
        ? 'Done'
        : '2 unseen problems · 45 minutes';
    return { title: 'Mock interview', sub };
  }

  const ROW_DESCRIBERS = {
    quiz: describeQuizRow,
    drill: describeDrillRow,
    unseen: describeUnseenRow,
    resolve: describeResolveRow,
    new: describeNewRow,
    mock: describeMockRow,
  };

  function describePlanRow(item, save) {
    const fn = ROW_DESCRIBERS[item.kind];
    return fn ? fn(item, save) : { title: item.key, sub: '' };
  }

  function planRowMarker(item, idx) {
    const { el, checkSvg } = ui();
    if (item.done) {
      return el('span', {
        className: 'plan-marker is-done',
        'aria-label': 'Done',
      }, checkSvg());
    }
    return el('span', { className: 'plan-marker tabular' }, String(idx + 1));
  }

  function renderPlanRow(item, idx, save) {
    const el = ui().el;
    const { title, sub } = describePlanRow(item, save);
    const rowCls = `plan-row${item.done ? ' is-done' : ''}` +
      `${item.empty ? ' is-empty' : ''}`;
    const mins = item.empty
      ? null
      : el('span', { className: 'plan-row-mins tabular' }, `${item.est} min`);

    return el('li', { className: 'plan-list-item' },
      el('button', {
        type: 'button',
        className: rowCls,
        disabled: Boolean(item.empty),
        dataset: { planKey: item.key, planKind: item.kind },
        onClick: () => app().startItem(item),
      },
        planRowMarker(item, idx),
        el('span', { className: 'plan-row-main' },
          el('span', { className: 'plan-row-title' }, title),
          sub ? el('span', { className: 'plan-row-sub' }, sub) : null
        ),
        mins
      )
    );
  }

  function renderPlanCard(items, save) {
    const el = ui().el;
    return el('section', { className: 'card', 'aria-label': 'Daily plan' },
      el('ol', { className: 'plan-list' },
        items.map((item, idx) => renderPlanRow(item, idx, save))
      )
    );
  }

  function renderAllDoneBanner(p, save) {
    const { el, checkSvg } = ui();
    const items = p.items || [];
    if (items.length === 0 || !items.every((it) => it.done)) return null;
    const { unseenAlone, ideasSpotted } = countTodayStats(save, p.date);
    const ideaWord = ideasSpotted === 1 ? 'idea' : 'ideas';
    const statsLine = `${unseenAlone} unseen solved alone · ` +
      `${ideasSpotted} ${ideaWord} spotted`;
    return el('section', { className: 'card all-done-card', role: 'status' },
      el('div', { className: 'all-done-head' },
        el('span', { className: 'all-done-icon' }, checkSvg()),
        el('strong', { className: 'all-done-title' }, 'Plan done for today.')
      ),
      el('p', { className: 'meta all-done-stats tabular' }, statsLine)
    );
  }

  function renderExtraSection(extra, save, pathFirst) {
    const el = ui().el;
    return el('section', {
      className: 'card',
      'aria-labelledby': 'today-extra-title',
    },
      el('div', { className: 'card-head' },
        el('h2', {
          id: 'today-extra-title',
          className: 'card-title',
        }, 'If you have time')
      ),
      extra.length > 0
        ? el('ol', { className: 'plan-list' },
          extra.map((item, idx) => renderPlanRow(item, idx, save))
        )
        : null,
      el('div', { className: 'card-footer' },
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          onClick: () => app().addOneMore(),
        }, pathFirst ? 'One more core problem' : 'One more unseen problem')
      )
    );
  }

  function renderToday(root) {
    const { save } = app();
    const p = save.plan;
    if (!p) return;

    root.appendChild(
      ui().el('div', { className: 'today-layout' },
        renderTodayHeader(p, save),
        renderPlanNotes(p.notes),
        renderPlanCard(p.items || [], save),
        renderAllDoneBanner(p, save),
        renderExtraSection(p.extra || [], save, p.pathFirst)
      )
    );
  }

  /* ---------------- Drill dialog ---------------- */

  function stopDrillTimer() {
    if (drillTimerId) {
      window.clearInterval(drillTimerId);
      drillTimerId = null;
    }
  }

  function bindDrillDialogClose(dialog) {
    if (drillCloseBound) return;
    drillCloseBound = true;
    dialog.addEventListener('close', stopDrillTimer);
  }

  function renderDrillSummaryRow(res) {
    const el = ui().el;
    const prob = app().getProblem(res.lc);
    const title = prob ? `#${prob.lc} ${prob.title}` : `#${res.lc}`;
    const topics = prob && prob.topics ? prob.topics.join(', ') : '';
    const guessText = res.g
      ? `${res.g} ${res.ok ? '\u2713' : '\u2717'}`
      : 'Skipped';
    const meta = `${guessText}${topics ? ` · ${topics}` : ''}`;

    return el('div', { className: 'drill-summary-row' },
      el('div', { className: 'drill-summary-main' },
        prob
          ? el('a', {
            className: 'inline-link',
            href: prob.url,
            target: '_blank',
            rel: 'noopener',
          }, title)
          : el('span', null, title),
        el('span', { className: 'meta' }, meta)
      )
    );
  }

  function renderDrillSummary(dialog, shell, item) {
    const { el, dialogHeader } = ui();
    const results = Array.isArray(item.results) ? item.results : [];
    const lcs = item.lcs || [];
    const spotted = results.filter((r) => r.ok).length;
    const head = dialogHeader(
      'drill-title',
      'Approach drill',
      `${spotted} of ${lcs.length} spotted`,
      [],
      () => dialog.close()
    );

    shell.replaceChildren(
      head,
      el('div', { className: 'dialog-body' },
        el('div', { className: 'drill-summary-list' },
          results.map(renderDrillSummaryRow)
        ),
        el('div', { className: 'dialog-actions' },
          el('button', {
            type: 'button',
            className: 'btn btn-primary',
            onClick: () => dialog.close(),
          }, 'Close')
        )
      )
    );
  }

  function syncDrillChips(buttons, state, problem) {
    for (const { btn, name } of buttons) {
      const selected = state.guess === name;
      const isTarget = problem.topics.includes(name);
      btn.disabled = state.revealed;
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      btn.classList.toggle('is-active', !state.revealed && selected);
      btn.classList.toggle('is-correct', state.revealed && isTarget);
      btn.classList.toggle(
        'is-wrong',
        state.revealed && selected && !state.ok
      );
    }
  }

  function renderDrillChips(topics, state, problem) {
    const el = ui().el;
    const buttons = [];
    const wrap = el('div', {
      className: 'topic-chips',
      role: 'group',
      'aria-label': 'Topic',
    });
    const sync = () => syncDrillChips(buttons, state, problem);

    for (const t of topics) {
      const btn = el('button', {
        type: 'button',
        className: 'chip chip-toggle',
        'aria-pressed': 'false',
        onClick: () => {
          if (state.revealed) return;
          state.guess = state.guess === t.name ? null : t.name;
          sync();
        },
      }, t.name);
      buttons.push({ btn, name: t.name });
      wrap.appendChild(btn);
    }
    sync();
    return { wrap, sync };
  }

  function startDrillCountdown(timerValue, timerNote) {
    stopDrillTimer();
    const { fmtDuration } = ui();
    const startedAt = Date.now();
    const sync = () => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      const rem = Math.max(0, DRILL_SECONDS - elapsed);
      timerValue.textContent = fmtDuration(rem * 1000);
      timerValue.classList.toggle('is-due', rem === 0);
      timerNote.hidden = rem > 0;
      if (rem === 0) stopDrillTimer();
    };
    sync();
    drillTimerId = window.setInterval(sync, 1000);
  }

  function renderDrillRevealBox(problem) {
    const { el, solutionsUrl } = ui();
    const topicsText = problem.topics && problem.topics.length
      ? problem.topics.join(', ')
      : problem.topic;
    const tagsPart = problem.pattern ? ` · Tags: ${problem.pattern}` : '';
    return el('div', { className: 'hint-card drill-reveal', tabIndex: '-1' },
      el('p', { style: { margin: '0 0 6px' } },
        `It was: ${topicsText}${tagsPart}`),
      el('a', {
        className: 'inline-link',
        href: solutionsUrl(problem.url),
        target: '_blank',
        rel: 'noopener',
      }, 'Solutions')
    );
  }

  function buildDrillTimerPanel() {
    const el = ui().el;
    const timerValue = el(
      'span',
      { className: 'timer-value tabular' },
      '03:00'
    );
    const timerNote = el('p', {
      className: 'timer-note',
      hidden: true,
    }, "Time's up: pick your idea");
    const panel = el('div', { className: 'timer-panel' },
      el('div', { className: 'timer-row' },
        timerValue,
        el('span', { className: 'meta' }, 'Plan only')
      ),
      timerNote
    );
    return { panel, timerValue, timerNote };
  }

  function advanceDrillStep(dialog, shell, item, idx, isLast) {
    if (isLast) {
      dialog.close();
      app().commit();
    } else {
      renderDrillStep(dialog, shell, item, idx + 1);
    }
  }

  function recordDrillChoice(item, problem, state, isLast) {
    const save = app().save;
    store().recordDrill(save, {
      lc: problem.lc,
      guess: state.guess,
      ok: state.ok,
    }, app().today());
    item.results.push({
      lc: problem.lc,
      g: state.guess || null,
      ok: state.ok,
    });
    if (isLast) item.done = true;
    store().persist(save);
  }

  function revealDrillStep(ctx) {
    const { dialog, shell, item, idx, problem, state, chipsCtrl } = ctx;
    const { el, announce } = ui();
    if (state.revealed) return;
    stopDrillTimer();
    state.revealed = true;
    state.ok = Boolean(state.guess && problem.topics.includes(state.guess));
    chipsCtrl.sync();

    const isLast = idx + 1 >= (item.lcs || []).length;
    recordDrillChoice(item, problem, state, isLast);
    ctx.revealSlot.replaceChildren(renderDrillRevealBox(problem));
    const nextBtn = el('button', {
      type: 'button',
      className: 'btn btn-primary',
      onClick: () => advanceDrillStep(dialog, shell, item, idx, isLast),
    }, isLast ? 'Done' : 'Next problem');
    ctx.actionsRow.replaceChildren(nextBtn);
    const verdict = state.ok ? 'Right.' : 'Not quite.';
    announce(`${verdict} It was ${problem.topics.join(', ')}.`);
    nextBtn.focus();
  }

  function mountDrillStepShell(dialog, shell, problem, info) {
    const { el, dialogHeader, ratingChip, buildLeetCodeLink } = ui();
    const chips = [ratingChip(problem)].filter(Boolean);
    const head = dialogHeader(
      'drill-title',
      `#${problem.lc} ${problem.title}`,
      `Problem ${info.idx + 1} of ${info.total}`,
      chips,
      () => dialog.close()
    );
    shell.replaceChildren(
      head,
      el('div', { className: 'dialog-body' },
        el('div', { className: 'dialog-actions' },
          buildLeetCodeLink(problem.url, true)
        ),
        info.timerPanel,
        el('div', { className: 'field' },
          el('span', { className: 'field-label' }, 'Pick your idea'),
          info.chipsWrap
        ),
        info.revealSlot,
        info.actionsRow
      )
    );
  }

  function buildDrillActionRow(revealCtx) {
    const el = ui().el;
    const actionsRow = el('div', { className: 'dialog-actions' });
    actionsRow.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-primary',
      onClick: () => revealDrillStep(revealCtx),
    }, 'Reveal'));
    return actionsRow;
  }

  function renderDrillStep(dialog, shell, item, idx) {
    stopDrillTimer();
    const lcs = item.lcs || [];
    if (idx >= lcs.length) {
      renderDrillSummary(dialog, shell, item);
      return;
    }
    const problem = app().getProblem(lcs[idx]);
    if (!problem) return;

    const state = { guess: null, revealed: false, ok: false };
    const timer = buildDrillTimerPanel();
    const chipsCtrl = renderDrillChips(app().topics, state, problem);
    const revealSlot = ui().el('div', { className: 'drill-reveal-slot' });
    const revealCtx = {
      dialog, shell, item, idx, problem, state, chipsCtrl, revealSlot,
    };
    revealCtx.actionsRow = buildDrillActionRow(revealCtx);

    mountDrillStepShell(dialog, shell, problem, {
      idx, total: lcs.length, timerPanel: timer.panel,
      chipsWrap: chipsCtrl.wrap, revealSlot, actionsRow: revealCtx.actionsRow,
    });
    startDrillCountdown(timer.timerValue, timer.timerNote);
    const titleEl = document.getElementById('drill-title');
    if (titleEl && dialog.open) titleEl.focus();
  }

  function openDrillDialog(item) {
    const dialog = document.getElementById('drill-dialog');
    const shell = document.getElementById('drill-dialog-shell');
    if (!dialog || !shell || !item) return;

    bindDrillDialogClose(dialog);
    if (!Array.isArray(item.results)) item.results = [];
    renderDrillStep(dialog, shell, item, item.results.length);
    if (!dialog.open) dialog.showModal();
  }

  window.DSA = window.DSA || {};
  window.DSA.views = window.DSA.views || {};
  window.DSA.views.today = {
    render: renderToday,
    openDrill: openDrillDialog,
  };
})();
