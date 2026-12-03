const byId = id => document.getElementById(id);
const format = new Intl.NumberFormat('ja-JP');
const count = value => format.format(value);
const actionLabels = { split: '分割する', raise: '訓練を開始', reinforce: '補充を手配', assign: '任命する' };

function trainingDuration(hours) {
  const dayCount = Math.floor(hours / 24);
  const remainder = hours % 24;
  return `${dayCount ? `${dayCount}日` : ''}${remainder ? `${remainder}時間` : ''}`;
}

function options(select, rows, key, label) {
  const signature = rows.map(row => key(row)).join('|');
  if (select.dataset.signature === signature) return;
  const previous = select.value;
  select.replaceChildren(...rows.map(row => new Option(label(row), key(row))));
  select.dataset.signature = signature;
  if (rows.some(row => key(row) === previous)) select.value = previous;
}

export function createFormationPanel(initial, send) {
  const panel = byId('formation-panel');
  const armyInput = byId('formation-army');
  const barracksInput = byId('formation-barracks');
  const amountInput = byId('formation-amount');
  const generalInput = byId('formation-general');
  const confirm = byId('formation-confirm');
  const feedback = byId('formation-feedback');
  const modes = [...panel.querySelectorAll('[data-formation-action]')];
  const provinces = new Map(initial.definitions.provinces.map(row => [row.id, row.name]));
  let generals = initial.generals;
  let armyRows = initial.armies;
  let state = initial.formation;
  let economy = initial.economy;
  let time = initial.time;
  let action = 'split';
  let requestId = 0;
  let pending = 0;
  let forecastId = 0;
  let forecastKey;
  let quote;
  amountInput.value = 2500;

  function army() {
    return armyRows.find(row => row.id === armyInput.value);
  }

  function refreshInputs() {
    const armies = armyRows.filter(row => row.player && row.soldiers);
    options(armyInput, armies, row => row.id, row => row.name);
    const available = state.barracks.filter(row => row.available);
    options(barracksInput, available, row => row.id, row => row.name);
    if (action === 'assign') {
      const selected = army();
      const busy = new Set(armies.filter(row => row.id !== selected?.id).map(row => row.generalId));
      const countryId = selected?.countryId;
      const choices = generals.filter(row => row.countryId === countryId && !busy.has(row.id));
      options(generalInput, [{ id: '', name: '将軍なし' }, ...choices], row => row.id,
        row => row.command ? `${row.name} · 指揮 ${row.command}/5` : row.name);
    }
  }

  function readDecision() {
    return { action, armyId: armyInput.value, provinceId: barracksInput.value,
      amount: amountInput.valueAsNumber, generalId: generalInput.value || null };
  }

  function decisionKey() {
    const selected = army();
    const queue = state.jobs.map(job => `${job.id}:${job.status}`).join('|');
    return JSON.stringify([readDecision(), selected?.authorizedStrength, selected?.soldiers,
      selected?.provinceId, selected?.order?.kind, selected?.battleId,
      economy.revision, state.barracks.map(row => [row.id, row.available]), queue,
      action === 'assign' ? armyRows.map(row => [row.id, row.generalId, Boolean(row.soldiers)]) : null,
      time.ended]);
  }

  function refreshQuote() {
    if (pending) return;
    quote = null;
    forecastKey = decisionKey();
    forecastId = ++requestId;
    showEstimate();
    send({ type: 'preview-formation', requestId: forecastId, ...readDecision() });
  }

  function showEstimate() {
    confirm.textContent = actionLabels[action];
    confirm.disabled = Boolean(pending || !quote || quote.error);
    const parts = [armyInput, barracksInput, amountInput, generalInput];
    for (const input of parts) input.disabled = Boolean(pending);
    const selected = army();
    byId('formation-treasury').textContent = `国庫 ${count(economy.account.treasury)} リーヴル`;
    const summary = byId('formation-summary');
    const cost = byId('formation-cost');
    const effect = byId('formation-effect');
    const error = byId('formation-error');
    summary.textContent = action === 'raise' ? '兵舎で新軍を訓練'
      : selected ? `${selected.name} · ${provinces.get(selected.provinceId)} · ${count(selected.soldiers)} / ${count(selected.authorizedStrength)} 人`
        : 'フランス軍を選択';
    cost.textContent = quote?.cashCost
      ? `費用 ${count(quote.cashCost)} リーヴル・軍需品 ${count(quote.equipmentCost)} 箱 · 訓練 ${trainingDuration(quote.hours)}` : '';
    cost.hidden = !quote?.cashCost;
    effect.textContent = '';
    if (quote && !quote.error) {
      if (action === 'split') effect.textContent = `元の軍 ${count(quote.left)} 人 ／ 別働軍 ${count(quote.amount)} 人`;
      if (action === 'raise') effect.textContent = `完成時に ${count(quote.amount)} 人の新軍を編成。民間労働力は募集時に減少します。`;
      if (action === 'reinforce') effect.textContent = `訓練後、${provinces.get(quote.provinceId)}の兵舎で ${count(quote.amount)} 人を配属します。`;
      if (action === 'assign') effect.textContent = quote.generalId ? '選んだ将軍がこの軍を指揮します。' : '将軍の任命を解除します。';
    }
    error.textContent = quote?.error ?? '';
    error.hidden = !quote?.error;
  }

  function showJobs() {
    byId('formation-barracks-count').textContent = `利用可能な兵舎 ${state.barracks.filter(row => row.available).length}`;
    byId('formation-empty').hidden = state.jobs.length > 0;
    byId('formation-jobs').replaceChildren(...state.jobs.map(job => {
      const line = document.createElement('li');
      const name = document.createElement('strong');
      const detail = document.createElement('p');
      name.textContent = `${job.location} · ${job.targetName ? `${job.targetName}の補充` : '新軍の訓練'} · ${count(job.amount)} 人`;
      detail.textContent = {
        complete: job.result,
        suspended: '支配を失ったため中断中。',
        training: `訓練中 · 残り ${trainingDuration(job.remaining)}`,
        waiting: '訓練完了 · 補充先が兵舎に戻り、駐留するまで待機。',
      }[job.status];
      line.append(name, detail);
      if (job.remaining > 0) {
        const progress = document.createElement('progress');
        progress.max = job.hours;
        progress.value = job.hours - job.remaining;
        progress.setAttribute('aria-label', `${name.textContent}の進捗`);
        line.append(progress);
      }
      return line;
    }));
  }

  function chooseMode() {
    for (const mode of modes) mode.setAttribute('aria-pressed', action === mode.dataset.formationAction);
    byId('formation-army-row').hidden = action === 'raise';
    byId('formation-barracks-row').hidden = action !== 'raise';
    byId('formation-amount-row').hidden = action === 'assign';
    byId('formation-general-row').hidden = action !== 'assign';
    refreshInputs();
    if (action === 'reinforce' && army()) {
      amountInput.value = Math.max(1, army().authorizedStrength - army().soldiers);
    } else if (action === 'assign') {
      generalInput.value = army()?.generalId ?? '';
    } else {
      amountInput.value = 2500;
    }
    changeDecision();
  }

  function changeDecision() {
    feedback.textContent = '';
    refreshQuote();
  }

  for (const mode of modes) {
    mode.addEventListener('click', () => {
      if (pending || mode.dataset.formationAction === action) return;
      action = mode.dataset.formationAction;
      chooseMode();
    });
  }
  armyInput.addEventListener('change', chooseMode);
  barracksInput.addEventListener('change', changeDecision);
  amountInput.addEventListener('input', changeDecision);
  generalInput.addEventListener('change', changeDecision);
  confirm.addEventListener('click', () => {
    if (!quote || quote.error || pending || confirm.disabled) return;
    feedback.textContent = '';
    pending = ++requestId;
    send({ type: 'issue-formation', requestId: pending, ...readDecision() });
    showEstimate();
  });

  return {
    activate() {
      refreshInputs();
      showJobs();
      refreshQuote();
    },
    update(message) {
      armyRows = message.armies ?? armyRows;
      generals = message.generals ?? generals;
      state = message.formation ?? state;
      economy = message.economy ?? economy;
      time = message.time ?? time;
      if (message.type === 'formation-result' && message.requestId === pending) {
        pending = 0;
        feedback.textContent = message.result.error ?? message.result.title;
      }
      if (panel.hidden) return;
      refreshInputs();
      if (message.formation) showJobs();
      if (message.type === 'formation-preview' && message.requestId === forecastId && !pending) {
        quote = message.result;
        showEstimate();
      }
      if (message.type === 'formation-result' || (forecastKey !== decisionKey() && !pending)) refreshQuote();
    },
  };
}
