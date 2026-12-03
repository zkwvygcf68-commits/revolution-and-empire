const byId = id => document.getElementById(id);
const numerals = new Intl.NumberFormat('ja-JP');
const count = value => numerals.format(value);
const signed = value => `${value > 0 ? '+' : ''}${count(value)}`;
const fatigueLabel = value => `${Math.round(value)} / 100`;

function indemnityLabel(value) {
  if (!value) return '賠償なし';
  return `${value > 0 ? '受領' : '支払い'} ${count(Math.abs(value))} リーヴル`;
}

function statusOf(nation) {
  return nation.atWar ? '交戦中' : nation.relation?.alliance ? '防衛同盟' : nation.truceDays ? `停戦中 · 残り ${nation.truceDays} 日` : '中立';
}

export function createDiplomacyPanel(initial, send) {
  const panel = byId('diplomacy-panel');
  const countryInput = byId('diplomacy-country');
  const indemnityInput = byId('treaty-indemnity');
  const provinceInput = byId('treaty-province');
  const submit = byId('treaty-submit');
  const feedback = byId('treaty-feedback');
  const useOffer = byId('treaty-use-offer');
  let state = initial.diplomacy;
  let worldState = initial.worldRelations;
  let lastWorldState;
  const names = new Map(initial.definitions.countries.map(row => [row.id, row.short]));
  const worldPanel = byId('world-diplomacy');
  const worldActions = byId('world-actions');
  const actions = [...worldActions.querySelectorAll('button')];
  let time = initial.time;
  let economy = initial.economy;
  let engagements = battleContacts(initial.armies);
  let quote = null;
  let pending = 0;
  let previewId = 0;
  let sequence = 0;
  let signature;

  for (const country of state.countries) countryInput.add(new Option(country.name, country.id));
  countryInput.value = state.members[0] ?? state.countries[0].id;
  for (const amount of state.indemnities) indemnityInput.add(new Option(indemnityLabel(amount), amount));

  function country() {
    return state.countries.find(row => row.id === countryInput.value);
  }

  function refreshTerritoryTerms() {
    const rows = country().terms;
    const currentKey = rows.map(row => `${row.id}:${row.direction}`).join('|');
    if (provinceInput.dataset.key === currentKey) return;
    const selected = provinceInput.value;
    provinceInput.replaceChildren(new Option('割譲なし', ''), ...rows.map(row =>
      new Option(`${row.direction === 'gain' ? '獲得' : '割譲'}　${row.name}`, row.id)));
    if (rows.some(row => row.id === selected)) provinceInput.value = selected;
    provinceInput.dataset.key = currentKey;
  }

  function readTreaty() {
    return { countryId: countryInput.value, indemnity: Number(indemnityInput.value), provinceId: provinceInput.value || null };
  }

  function battleContacts(armies) {
    return armies.filter(army => army.battleId).map(army => `${army.battleId}:${army.countryId}`).join('|');
  }

  function quoteKey() {
    const selected = country();
    return JSON.stringify([readTreaty(), selected.atWar, selected.willingness, selected.terms,
      state.revision, economy.revision, time.ended, engagements]);
  }

  function showQuote() {
    const selected = country();
    const active = selected.atWar;
    byId('treaty-neutral').hidden = active;
    byId('treaty-fields').hidden = !active;
    submit.hidden = !active;
    submit.disabled = !active || Boolean(pending) || !quote || Boolean(quote.error);
    countryInput.disabled = Boolean(pending);
    indemnityInput.disabled = Boolean(pending);
    provinceInput.disabled = Boolean(pending) || !selected.terms.length;
    useOffer.hidden = !selected.treatyOffer;
    useOffer.disabled = Boolean(pending);
    const label = byId('treaty-acceptance');
    label.dataset.accepted = Boolean(quote?.accepted);
    label.textContent = quote?.error || (quote ? quote.accepted ? 'この条件に応じます' : 'この条件では拒否されます' : '条件を確認中…');
    const detail = byId('treaty-detail');
    detail.textContent = quote && quote.willingness !== undefined
      ? `講和の余地 ${signed(quote.willingness)} ／ 条件の重さ ${signed(quote.demand)}（占領 ${signed(quote.territory)}・疲弊 ${signed(quote.exhaustion)}・財政 ${signed(quote.fiscal)}・外交顧問 ${signed(quote.influence)}）` : '';
    const effects = byId('treaty-effect');
    effects.hidden = !active || !quote?.domestic;
    effects.textContent = quote?.domestic
      ? `国庫 ${signed(quote.indemnity)} リーヴル・税収/日 ${signed(quote.taxChange)}・全国の不満 ${signed(quote.domestic.national)}${quote.domestic.regional ? `（割譲地域はさらに +${quote.domestic.regional}）` : ''}` : '';
  }

  function showDiplomacy() {
    const selected = country();
    const members = state.countries.filter(row => state.members.includes(row.id)).map(row => row.name);
    byId('diplomacy-coalition').textContent = worldState && members.length ? `交戦中　${members.join('、')}` : members.length >= 2
      ? `${state.player === 'fr' ? '対仏大同盟' : '敵対同盟'} ${members.length} か国 · ${members.join('、')}`
      : members.length ? `交戦中　${members[0]}` : '対外戦争なし';
    byId('diplomacy-status').textContent = statusOf(selected);
    byId('diplomacy-threat-label').textContent = worldState ? '友好度' : '脅威度';
    byId('diplomacy-score-row').hidden = Boolean(worldState);
    byId('diplomacy-factors').hidden = Boolean(worldState);
    byId('diplomacy-threat').textContent = worldState ? String(selected.relation?.opinion ?? 0) : String(selected.threat);
    worldActions.hidden = !worldState || selected.atWar;
    for (const button of actions) {
      const type = button.dataset.worldOrder;
      button.disabled = Boolean(pending || time.ended || (type === 'alliance' && (selected.relation?.alliance || selected.relation?.opinion < 24)) ||
        (type === 'war' && (selected.relation?.alliance || selected.truceDays)) ||
        (type === 'improve' && (economy.account.treasury < 12000 || selected.relation?.opinion >= 36)));
    }
    byId('diplomacy-score').textContent = `${selected.score} / ${selected.threshold}`;
    byId('diplomacy-fatigue').textContent = fatigueLabel(selected.fatigue);
    byId('diplomacy-french-fatigue').textContent = `${state.player === 'fr' ? 'フランス' : '自国'}の疲弊 ${fatigueLabel(state.frenchFatigue)}`;
    byId('diplomacy-motive').textContent = selected.motive;
    byId('diplomacy-factors').textContent = `占領・割譲 ${signed(selected.pressure)}・自国領 ${signed(selected.homeland)}・関心地域 ${signed(selected.concerns)} ／ 利害 ${signed(selected.interest)}・連携 ${signed(selected.alliance)}・疲弊 ${signed(-selected.reluctance)}・財政 ${signed(-selected.fiscal)}・史実傾向 ${signed(selected.alignment)}`;
    const aiPlan = byId('diplomacy-ai-plan');
    aiPlan.hidden = !selected.budget;
    aiPlan.textContent = selected.budget?.reason ?? '';
    const aid = byId('diplomacy-aid');
    aid.hidden = !selected.lastAid;
    aid.textContent = selected.lastAid < 0
      ? `直近の同盟支援　${count(-selected.lastAid)} リーヴルを援助`
      : `直近の同盟支援　${count(selected.lastAid)} リーヴルを受領`;
    byId('diplomacy-history').replaceChildren(...state.events.map(event => {
      const item = document.createElement('li');
      const date = new Date(event.timestamp);
      item.textContent = `${date.getUTCMonth() + 1}月${date.getUTCDate()}日 · ${event.title}`;
      const description = document.createElement('p');
      description.textContent = event.detail;
      item.append(description);
      return item;
    }));
  }

  function showWorldRelations() {
    if (!worldState) return;
    worldPanel.hidden = false;
    const version = JSON.stringify(worldState);
    if (lastWorldState === version) return;
    lastWorldState = version;
    const namesFor = ids => ids.map(id => names.get(id) ?? id).join('・');
    byId('world-wars').textContent = worldState.wars.length ? '交戦中　' + worldState.wars.map(war => namesFor(war.countries)).join('、') : '交戦中の国家なし';
    byId('world-alliances').textContent = worldState.alliances.length ?
      '防衛同盟　' + worldState.alliances.map(namesFor).join('、') : '防衛同盟なし';
    byId('world-diplomacy-log').replaceChildren(...worldState.events.map(event => {
      const item = document.createElement('li');
      item.textContent = new Date(event.timestamp).toISOString().slice(0, 10) + '　' + event.detail;
      return item;
    }));
  }

  function refreshQuote() {
    if (pending) return;
    refreshTerritoryTerms();
    signature = quoteKey();
    quote = null;
    showQuote();
    if (!country().atWar) return;
    previewId = ++sequence;
    send({ type: 'preview-treaty', requestId: previewId, ...readTreaty() });
  }

  function changeTreaty() {
    feedback.textContent = '';
    refreshQuote();
  }

  countryInput.addEventListener('change', () => {
    provinceInput.value = '';
    indemnityInput.value = '0';
    showDiplomacy();
    changeTreaty();
  });
  indemnityInput.addEventListener('change', changeTreaty);
  provinceInput.addEventListener('change', changeTreaty);
  useOffer.addEventListener('click', () => {
    const offer = country().treatyOffer;
    if (!offer) return;
    indemnityInput.value = String(offer.indemnity);
    provinceInput.value = offer.provinceId ?? '';
    changeTreaty();
  });
  submit.addEventListener('click', () => {
    if (!quote || pending || submit.disabled) return;
    feedback.textContent = '';
    pending = ++sequence;
    send({ type: 'conclude-treaty', requestId: pending, ...readTreaty() });
    showQuote();
  });

  worldActions.addEventListener('click', event => {
    const action = event.target.closest('[data-world-order]')?.dataset.worldOrder;
    if (!action || pending) return;
    if (action === 'war' && !window.confirm(country().name + 'に宣戦しますか？')) return;
    if (action === 'improve' && !window.confirm('国庫から12,000リーヴルを使って使節を派遣しますか？')) return;
    pending = ++sequence;
    send({ type: 'world-diplomatic-order', requestId: pending, action, countryId: countryInput.value });
    showDiplomacy();
  });

  return {
    activate() {
      send({ type: 'pause' });
      showDiplomacy();
      showWorldRelations();
      refreshQuote();
    },
    update(message) {
      state = message.diplomacy ?? state;
      worldState = message.worldRelations ?? worldState;
      time = message.time ?? time;
      economy = message.economy ?? economy;
      if (message.armies) engagements = battleContacts(message.armies);
      if (['treaty-result', 'world-diplomatic-result'].includes(message.type) && message.requestId === pending) {
        pending = 0;
        feedback.textContent = message.result.error ?? message.result.title;
        if (!panel.hidden) refreshQuote();
      }
      if (panel.hidden) return;
      if (message.diplomacy) showDiplomacy();
      if (message.worldRelations) showWorldRelations();
      if (message.type === 'treaty-preview' && message.requestId === previewId && !pending && country().atWar) {
        quote = message.result;
        showQuote();
      }
      if (message.type !== 'treaty-preview' && signature !== quoteKey() && !pending) refreshQuote();
    },
  };
}
