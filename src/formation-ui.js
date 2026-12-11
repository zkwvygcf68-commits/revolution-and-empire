const byId = id => document.getElementById(id);
const format = new Intl.NumberFormat('ja-JP');
const count = value => format.format(value);
const actionLabels = { split: '分割する', raise: '訓練を開始', reinforce: '補充を手配', assign: '任命する', refit: '編制を変える', corps: '軍団を編成', merge: '統合する', demobilize: '復員させる' };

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
  const templateInput = byId('formation-template');
  const otherInput = byId('formation-other');
  const recruitmentInput = byId('formation-recruitment');
  const corpsInput = byId('operation-corps');
  const stagingInput = byId('operation-staging');
  const destinationInput = byId('operation-destination');
  const kindInput = byId('operation-kind');
  const fleetInput = byId('operation-fleet');
  const estimate = byId('operation-estimate');
  const group = byId('operation-armies');
  const confirm = byId('formation-confirm');
  const feedback = byId('formation-feedback');
  const modes = [...panel.querySelectorAll('[data-formation-action]')];
  const provinces = new Map(initial.definitions.provinces.map(row => [row.id, row.name]));
  let generals = initial.generals;
  let armyRows = initial.armies;
  const control = new Map(initial.territory.map(row => [row.id, row.controllerId]));
  let state = initial.formation;
  let economy = initial.economy;
  let time = initial.time;
  let action = 'split';
  let requestId = 0;
  let pending = 0;
  let forecastId = 0;
  let operationForecastId = 0;
  let forecastKey;
  let quote;
  amountInput.value = 2500;

  function army() {
    return armyRows.find(row => row.id === armyInput.value);
  }

  function refreshInputs() {
    const armies = armyRows.filter(row => row.player && row.soldiers);
    options(armyInput, armies, row => row.id, row => row.name);
    for (const button of modes) if (button.hasAttribute('data-land-only')) button.hidden = !state.land;
    if (state.land) {
      options(templateInput, state.land.templates, row => row.id, row => row.name);
      options(otherInput, armies.filter(row => row.id !== army()?.id), row => row.id, row => row.name);
    }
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
      amount: amountInput.valueAsNumber, generalId: generalInput.value || null,
      template: templateInput.value || null, otherArmyId: otherInput.value, recruitment: recruitmentInput.value };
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
    const parts = [armyInput, barracksInput, amountInput, generalInput, templateInput, otherInput, recruitmentInput];
    for (const input of parts) input.disabled = Boolean(pending);
    const selected = army();
    byId('formation-treasury').textContent = `国庫 ${count(economy.account.treasury)} リーヴル`;
    const summary = byId('formation-summary');
    const cost = byId('formation-cost');
    const effect = byId('formation-effect');
    const error = byId('formation-error');
    summary.textContent = action === 'raise' ? '兵舎で新軍を訓練'
      : selected ? `${selected.name} · ${provinces.get(selected.provinceId)} · ${count(selected.soldiers)} / ${count(selected.authorizedStrength)} 人`
        : '自国軍を選択';
    cost.textContent = quote?.cashCost
      ? `費用 ${count(quote.cashCost)} リーヴル・軍需品 ${count(quote.equipmentCost)} 箱${quote.hours ? ` · 訓練 ${trainingDuration(quote.hours)}` : ''}` : '';
    if (action === 'refit' && quote?.equipment) cost.textContent = `使用する軍需品 ${count(quote.equipment)} 箱`;
    cost.hidden = !quote?.cashCost && !quote?.equipment;
    effect.textContent = '';
    if (quote && !quote.error) {
      if (action === 'split') effect.textContent = `元の軍 ${count(quote.left)} 人 ／ 別働軍 ${count(quote.amount)} 人`;
      if (action === 'raise') effect.textContent = `完成時に ${count(quote.amount)} 人の新軍を編成。民間労働力は募集時に減少します。` +
        (quote.recruitment === 'emergency' ? '緊急動員で国内の反発が高まります。' : '');
      if (action === 'reinforce') effect.textContent = `訓練後、${provinces.get(quote.provinceId)}の兵舎で ${count(quote.amount)} 人を配属します。`;
      if (action === 'refit') effect.textContent = '編制変更により兵種構成が変わり、組織率が低下します。';
      if (action === 'corps') effect.textContent = '二軍を同じ軍団に所属させ、作戦命令でまとめて選べます。';
      if (action === 'merge') effect.textContent = `統合後の兵力 ${count(quote.amount)} 人。`;
      if (action === 'demobilize') effect.textContent = `${count(quote.amount)} 人が民間生活に戻り、軍の在庫を国庫に移します。`;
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
    byId('formation-recruitment-row').hidden = !state.land || action !== 'raise';
    byId('formation-amount-row').hidden = !['split', 'raise', 'reinforce'].includes(action);
    byId('formation-template-row').hidden = !state.land || !['raise', 'refit'].includes(action);
    byId('formation-other-row').hidden = !['corps', 'merge'].includes(action);
    byId('formation-general-row').hidden = action !== 'assign';
    refreshInputs();
    if (action === 'reinforce' && army()) {
      amountInput.value = Math.max(1, army().authorizedStrength - army().soldiers);
    } else if (action === 'refit') {
      templateInput.value = army()?.land?.template ?? '';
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
  templateInput.addEventListener('change', changeDecision);
  otherInput.addEventListener('change', changeDecision);
  recruitmentInput.addEventListener('change', changeDecision);

  function commandOperation(action, fields) {
    if (pending) return;
    feedback.textContent = '';
    pending = ++requestId;
    send({ type: 'land-operation', requestId: pending, action, ...fields });
  }

  function renderLand() {
    const land = state.land;
    byId('field-operations').hidden = !land;
    byId('field-logistics').hidden = !land;
    if (!land) return;
    const field = land.readiness;
    byId('field-readiness').textContent = `召集可能な予備役 ${count(land.reserve ?? 0)}人` +
      (field ? ` ／ 現役 ${count(field.soldiers)}人・${field.atWar ? '戦時' : '平時'}目標 ${count(field.target)}人` +
        (field.reserveSoldiers ? `・首都の予備隊 ${count(field.reserveSoldiers)}人` : '') : '');
    byId('theater-list').replaceChildren(...(field?.fronts ?? []).map((front, index) => {
      const line = document.createElement('li');
      line.textContent = `${index === 0 ? '主戦場' : '副次戦場'} · ${provinces.get(front.home)} → ${provinces.get(front.target)} · 配分 ${count(front.assignedSoldiers ?? 0)} / ${count(front.allocation)}人`;
      return line;
    }));
    const own = armyRows.filter(row => row.player && row.soldiers);
    const country = own[0]?.countryId;
    const locations = [...provinces].map(([id, name]) => ({ id, name }));
    options(stagingInput, [{ id: '', name: '集結せず進軍' }, ...locations.filter(row => control.get(row.id) === country)], row => row.id, row => row.name);
    options(destinationInput, [{ id: '', name: '目標を選択' }, ...locations], row => row.id, row => row.name);
    options(corpsInput, [{ id: '', name: '軍を複数選択' }, ...land.corps], row => row.id, row => row.name);
    options(fleetInput, [{ id: '', name: '艦隊を選択' }, ...(land.fleets ?? [])], row => row.id, row => row.name);
    group.hidden = Boolean(corpsInput.value);
    const selected = new Set([...group.querySelectorAll('input:checked')].map(input => input.value));
    const available = own.filter(army => !army.order && !army.battleId && !army.embarked);
    const signature = available.map(row => row.id).join('|');
    if (group.dataset.signature !== signature) {
      group.dataset.signature = signature;
      for (const label of group.querySelectorAll('label')) label.remove();
      for (const army of available) {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = army.id;
        input.checked = selected.has(army.id);
        label.append(input, army.name);
        group.append(label);
      }
    }
    const statuses = { staging: '集結中', marching: '進軍中', blocked: '待機中', holding: '地点を維持中', complete: '完了', cancelled: '中止' };
    byId('operation-status').replaceChildren(...land.orders.slice(-12).reverse().map(order => {
      const line = document.createElement('li');
      line.textContent = `${provinces.get(order.destinationId)} · ${statuses[order.status]}${order.reason ? ' · ' + order.reason : ''} `;
      if (['staging', 'marching', 'blocked', 'holding'].includes(order.status)) {
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.textContent = '中止';
        cancel.addEventListener('click', () => commandOperation('cancel-operation', { operationId: order.id }));
        line.append(cancel);
      }
      return line;
    }));
    const goods = { food: '食料', fodder: '飼料', equipment: '装備', ammunition: '弾薬' };
    byId('field-logistics-summary').textContent = `輸送中 ${land.inbound.length}件` +
      Object.entries(land.totals).map(([id, row]) => ` ／ ${goods[id]} 到着 ${count(row.delivered ?? 0)}・喪失 ${count(row.lost ?? 0)}` +
        (row.foraged ? '・占領地から徴発 ' + count(row.foraged) : '') +
        (row.requisitioned ? '・敵軍に徴発された量 ' + count(row.requisitioned) : '')).join('');
    byId('field-logistics-shipments').replaceChildren(...land.inbound.slice(0, 40).map(shipment => {
      const line = document.createElement('li');
      const route = [shipment.sourceId, shipment.warehouseId, shipment.destinationId].filter(Boolean).map(id => provinces.get(id)).join(' → ');
      const cargo = Object.entries(shipment.goods).map(([id, amount]) => goods[id] + ' ' + count(amount)).join('・');
      const date = new Date(shipment.arrives).toISOString().slice(0, 10).replaceAll('-', '/');
      line.textContent = `${route} · ${cargo} · 次の到着 ${date}`;
      return line;
    }));
  }

  const readOperation = () => ({
    armyIds: [...group.querySelectorAll('input:checked')].map(input => input.value),
    corpsId: corpsInput.value, stagingId: stagingInput.value, destinationId: destinationInput.value,
    kind: kindInput.value, fleetId: fleetInput.value,
  });
  for (const input of [corpsInput, stagingInput, destinationInput, kindInput, fleetInput, group]) {
    input.addEventListener('change', () => {
      group.hidden = Boolean(corpsInput.value);
      byId('operation-fleet-row').hidden = kindInput.value !== 'landing';
      operationForecastId = 0;
      estimate.textContent = '';
    });
  }
  byId('operation-preview').addEventListener('click', () => {
    operationForecastId = ++requestId;
    send({ type: 'preview-operation', requestId: operationForecastId, ...readOperation() });
  });
  byId('operation-launch').addEventListener('click', () => commandOperation('launch-operation', readOperation()));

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
      renderLand();
      refreshQuote();
    },
    update(message) {
      armyRows = message.armies ?? armyRows;
      generals = message.generals ?? generals;
      state = message.formation ?? state;
      economy = message.economy ?? economy;
      time = message.time ?? time;
      for (const row of message.territory ?? []) control.set(row.id, row.controllerId);
      if (message.type === 'formation-result' && message.requestId === pending) {
        pending = 0;
        feedback.textContent = message.result.error ?? message.result.title;
      }
      if (panel.hidden) return;
      refreshInputs();
      if (message.formation) {
        showJobs();
        renderLand();
      }
      if (message.type === 'formation-preview' && message.requestId === forecastId && !pending) {
        quote = message.result;
        showEstimate();
      }
      if (message.type === 'operation-preview' && message.requestId === operationForecastId) {
        const plan = message.result;
        const rate = Number.isFinite(plan.capacity) ? Math.round(plan.capacity / Math.max(1, plan.demand) * 100) : null;
        estimate.textContent = [plan.error, rate === null ? '' :
          `到着まで約${trainingDuration(plan.hours) || '0時間'} · 携行${plan.reserveDays}日分 · 到着後の補給 ${rate}％ · 維持費の見込 ${count(plan.projectedExpense)}リーヴル`,
          ...(plan.warnings ?? [])].filter(Boolean).join(' ／ ');
      }
      if (message.type === 'formation-result' || (forecastKey !== decisionKey() && !pending)) refreshQuote();
    },
  };
}
