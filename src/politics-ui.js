import { mountStatutes } from './statutes-ui.js';
const policyNode = id => document.getElementById(id);
const policyNumber = value => value.toLocaleString('ja-JP');
const policySigned = value => `${value >= 0 ? '+' : ''}${value}`;
const policyTime = timestamp => {
  const date = new Date(timestamp);
  return `${date.getUTCMonth() + 1}月${date.getUTCDate()}日 ${date.toISOString().slice(11, 16)}`;
};

export function createPoliticsPanel(initial, send) {
  const panel = policyNode('politics-panel');
  const tab = policyNode('politics-tab');
  const billInput = policyNode('pol-bill');
  const routeInput = policyNode('pol-route');
  const dealInput = policyNode('pol-deal');
  const enact = policyNode('pol-enact');
  const feedback = policyNode('pol-feedback');
  const pathToggle = policyNode('pol-path-open');
  const pathArea = policyNode('pol-paths');
  const pathFeedback = policyNode('pol-path-feedback');
  let state = initial.politics;
  let sequence = 0;
  let pending = 0;
  let showingPaths = false;
  let previousPaths = '';
  let institutionPending = false;
  let institutionSignature;
  const statutes = mountStatutes(send, submitInstitution);
  statutes.update(initial);
  pathToggle.hidden = !state.branches;

  function populateDeals() {
    const original = dealInput.value;
    const ticket = state.tickets[billInput.value];
    const opposed = new Set(ticket.quotes[''].votes.filter(vote => !vote.yes).map(vote => vote.id));
    const options = state.parties.filter(party => opposed.has(party.id) && !party.governing);
    const key = options.map(party => party.id).join('|');
    if (dealInput.dataset.parties === key) return;
    dealInput.dataset.parties = key;
    dealInput.replaceChildren(new Option('譲歩なし', ''), ...options.map(party =>
      new Option(`${party.name}・${party.concession.name}`, party.id)));
    if (options.some(party => party.id === original)) dealInput.value = original;
  }

  function showGovernment(quote) {
    const { parties, regime } = state;
    const shared = Boolean(state.institutions?.legislation);
    const westminster = shared && state.regimeId === 'westminster';
    const cabinet = parties.filter(party => party.governing);
    const government = cabinet.map(party => party.name).join('・');
    const governmentSeats = cabinet.reduce((total, party) => total + party.seats, 0);
    policyNode('pol-regime').textContent = regime.name;
    policyNode('pol-government').textContent = westminster ? `${regime.legislature} ／ ${regime.executive}` : regime.legislature
      ? `${regime.legislature} ／ ${regime.executive}　${government}${shared ? '' : `（${governmentSeats}議席）`}`
      : `${regime.executive}　${government}が政権を支える`;
    const status = state.governmentStatus;
    if (status?.status === 'relocated') policyNode('pol-government').textContent += ` ／ 政府所在地 ${status.seatName}`;
    else if (status && status.status !== 'stable') {
      const labels = { collapsed: '政府崩壊', exile: '亡命政府', occupied: '軍事占領', annexed: '国家併合' };
      policyNode('pol-government').textContent = labels[status.status] ?? status.status;
    }
    policyNode('pol-standing').textContent = `正統性 ${state.legitimacy}/100・利益集団の支持 ${state.support}/100` +
      (!shared && regime.approvalName ? `・${regime.approvalName} ${state.crown}/100` : '');
    const election = policyNode('pol-election');
    election.textContent = status?.suspended ? '首都陥落のため選挙停止' : state.nextElection === null ? (state.regimeId === 'royal' ? '世襲制' : '定期選挙なし・元老院は任命制') :
      `${state.lastElection !== null ? `前回の選挙 ${policyTime(state.lastElection)} ／ ` : ''}次の選挙 ${policyTime(state.nextElection)}`;
    policyNode('pol-seats').textContent = !shared && regime.legislature ? '議席' : '影響力';
    policyNode('pol-legacy-vote').hidden = shared;
    policyNode('pol-parties').replaceChildren(...parties.map(party => {
      const vote = quote?.votes.find(row => row.id === party.id);
      const tr = document.createElement('tr');
      const label = document.createElement('th');
      const group = document.createElement('small');
      label.scope = 'row';
      label.textContent = `${party.name}${party.governing && !westminster ? '（政権側）' : ''}`;
      group.textContent = party.group;
      label.append(group);
      tr.append(label);
      for (const text of [String(party.seats), `${party.approval}%`, ...(vote ? [vote.yes ? '賛成' : '反対'] : [])]) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      if (vote) tr.dataset.support = vote.yes;
      return tr;
    }));
    policyNode('pol-news').replaceChildren(...state.events.map(event => {
      const entry = document.createElement('li');
      entry.textContent = `${policyTime(event.timestamp)} · ${event.title}`;
      const detail = document.createElement('p');
      detail.textContent = event.detail;
      entry.append(detail);
      return entry;
    }));
  }

  function renderPolitics() {
    const shared = Boolean(state.institutions?.legislation);
    policyNode('pol-legislation').hidden = showingPaths;
    policyNode('pol-legislation-footer').hidden = showingPaths || shared;
    policyNode('pol-legacy-bills').hidden = shared;
    policyNode('pol-laws-panel').hidden = !shared || showingPaths;
    pathArea.hidden = !showingPaths;
    policyNode('pol-path-footer').hidden = !showingPaths;
    pathToggle.setAttribute('aria-pressed', showingPaths);
    pathToggle.textContent = showingPaths ? '法案・政権に戻る' : '政体の分岐';
    policyNode('pol-regime').textContent = state.regime.name;
    if (showingPaths) {
      renderPaths();
      return;
    }
    if (shared) {
      showGovernment();
      renderInstitutions();
      return;
    }
    const { regime, taxPercent, taxIncrease, taxEnacted, draftQuota, draftRemaining } = state;
    const emergency = routeInput.value === 'emergency';
    populateDeals();
    const ticket = state.tickets[billInput.value];
    const quote = ticket.quotes[emergency ? '' : dealInput.value];
    const threshold = emergency
      ? regime.emergencyThreshold : regime.legislature ? 51 : 45;
    const measure = emergency && regime.approvalName
      ? `${regime.approvalName} ${quote.crown}/100`
      : regime.legislature ? `賛成 ${quote.yes}/100議席` : `支持 ${quote.yes}/100`;
    const royalAssent = !emergency && regime.crownThreshold
      ? `・${regime.approvalName} ${quote.crown}（必要 ${regime.crownThreshold}）` : '';
    policyNode('pol-votes').textContent = `${measure} ／ 必要 ${threshold}${royalAssent}`;
    policyNode('pol-deal-label').hidden = emergency;
    policyNode('pol-quota').textContent = `徴兵枠 ${policyNumber(draftRemaining)}人`;
    policyNode('pol-effects').textContent = billInput.value === 'tax' ? taxEnacted
      ? `戦時増税を施行中。労働者一人あたりの税額 +${taxPercent}%。`
      : `税収 +${policyNumber(taxIncrease)} リーヴル/日。税負担による不満が増えます。`
      : `${policyNumber(draftQuota)}人を承認。成立後、「財政・徴兵」で人数と部隊を指定します。`;
    const { concessions } = quote;
    const rules = state.emergency;
    policyNode('pol-cost').textContent = emergency
      ? `正統性 −${rules.legitimacyCost}、${rules.delayHours}時間後に全国の不満 +${rules.unrest}。`
      : concessions ? `${concessions.name}で対象集団の不満を軽減。国庫 −${policyNumber(concessions.cost)} リーヴル${concessions.food ? `、食料 −${policyNumber(concessions.food)} kg` : ''}。` : '';
    policyNode('pol-backlash').textContent = state.backlash ? `非常権限への反発は${policyTime(state.backlash.at)}に発生します。` : '';
    policyNode('pol-reasons').replaceChildren(...quote.votes.map(vote => {
      const party = state.parties.find(item => item.id === vote.id);
      const row = document.createElement('li');
      row.textContent = `${party.name} ${vote.score}/100（50以上で賛成）。${party.demand}。基礎 ${vote.base}、支持 ${policySigned(vote.supportEffect)}、政権 ${policySigned(vote.cabinet - vote.advisory)}、顧問 ${policySigned(vote.advisory)}、戦況 ${policySigned(vote.conditions)}、正統性 ${policySigned(vote.legitimacyEffect)}、譲歩 ${policySigned(vote.deal)}。`;
      return row;
    }));
    const blocked = quote[routeInput.value];
    policyNode('pol-eligibility').textContent = blocked || (emergency ? `${regime.emergencyName}を発動できます。` : 'この条件で成立します。');
    enact.textContent = emergency ? '非常権限を発動' : '法案を提出';
    enact.disabled = Boolean(blocked || pending);
    for (const input of [billInput, routeInput, dealInput]) input.disabled = Boolean(pending) || state.ended;
    showGovernment(quote);
    renderInstitutions();
  }

  function renderInstitutions() {
    const civic = state.institutions;
    policyNode('pol-institutions').hidden = !civic;
    if (!civic) return;
    policyNode('pol-institutions').querySelector('summary').textContent = civic.legislation ? '内閣' : '内閣と制度改革';
    const coalition = state.parties.filter(party => party.governing);
    const unavailable = Boolean(pending || state.ended || state.governmentStatus?.suspended);
    const signature = JSON.stringify([civic, coalition.map(party => party.id), unavailable]);
    if (signature === institutionSignature) return;
    institutionSignature = signature;
    policyNode('pol-head').textContent = '国家元首・執行機関 ' + civic.head;
    policyNode('pol-cabinet').replaceChildren(...civic.offices.map(office => {
      const row = document.createElement('label');
      const select = document.createElement('select');
      select.replaceChildren(...coalition.map(party => new Option(party.name, party.id)));
      select.value = office.faction;
      select.disabled = unavailable;
      select.addEventListener('change', () => submitInstitution({ action: 'appoint', office: office.id, faction: select.value }));
      row.append(office.name, select);
      return row;
    }));
    policyNode('pol-laws').hidden = Boolean(civic.legislation);
    policyNode('pol-laws').replaceChildren(...(civic.legislation ? [] : civic.laws).map(law => {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = law.name;
      const detail = document.createElement('p');
      detail.textContent = law.description + (law.active ? ' 施行済み。' : ` 施行費 ${policyNumber(law.cost)}、賛成 ${law.yes} / 必要 ${law.required}。 ${law.error}`);
      row.append(title, detail);
      if (!law.active) {
        const commit = document.createElement('button');
        commit.type = 'button';
        commit.className = 'path-button';
        commit.textContent = law.name + '法案を提出';
        commit.disabled = Boolean(unavailable || law.error);
        commit.addEventListener('click', () => submitInstitution({ action: 'enact', law: law.id }));
        row.append(commit);
      }
      return row;
    }));
  }

  function submitInstitution(order) {
    if (pending) return;
    institutionPending = true;
    pending = ++sequence;
    policyNode('pol-institution-feedback').textContent = '';
    policyNode('pol-statute-feedback').textContent = '';
    send({ type: 'institution-order', requestId: pending, ...order });
    renderInstitutions();
  }

  function renderPaths() {
    const { branches, regimeId } = state;
    const current = JSON.stringify([branches, regimeId, state.lastElection, state.nextElection, pending]);
    if (current === previousPaths) return;
    previousPaths = current;
    policyNode('pol-napoleon').textContent = regimeId === 'empire' ? 'ナポレオン1世が皇帝に即位しました。'
      : branches.arrived ? `ナポレオンが登場。軍功 ${branches.victories}。軍編成で任命できます。`
        : `${policyTime(branches.arrival)}にナポレオンを招集します。`;
    const leading = state.parties.reduce((top, party) => party.seats > top.seats ? party : top);
    policyNode('pol-path-election').textContent = state.nextElection === null ? '' :
      `${state.lastElection === null ? '' : `選挙の第1党　${leading.name}（${leading.seats}議席）。`}次の選挙　${policyTime(state.nextElection)}。`;
    const prefix = document.activeElement?.dataset.path;
    const imperial = policyNode('pol-empire-path');
    const popular = policyNode('pol-social-path');
    imperial.replaceChildren();
    popular.replaceChildren();
    for (const option of branches.records) {
      const card = document.createElement('article');
      card.className = 'path-option';
      const title = document.createElement('h4');
      title.textContent = option.label;
      const description = document.createElement('p');
      description.textContent = option.description;
      const conditions = document.createElement('ul');
      for (const condition of option.requirements) {
        const item = document.createElement('li');
        item.textContent = `${condition.met ? '✓' : '未達'}　${condition.text}`;
        conditions.append(item);
      }
      const commit = document.createElement('button');
      commit.type = 'button';
      commit.className = 'path-button';
      commit.textContent = option.label;
      commit.dataset.path = option.id;
      commit.disabled = !option.available || Boolean(pending);
      card.append(title, description, conditions, commit);
      (['consulate', 'empire'].includes(option.id) ? imperial : popular).append(card);
      if (prefix === option.id && !commit.disabled) commit.focus({ preventScroll: true });
    }
    if (!popular.children.length) {
      const note = document.createElement('p');
      note.className = 'society-meta';
      note.textContent = '元老院の任命制に移行したため、民衆派の選挙による政権成立は終了しました。';
      popular.append(note);
    }
  }

  pathToggle.addEventListener('click', () => {
    showingPaths = !showingPaths;
    renderPolitics();
  });
  pathArea.addEventListener('click', event => {
    const action = event.target.closest('button[data-path]');
    if (!action || action.disabled || pending) return;
    pending = ++sequence;
    pathFeedback.textContent = '';
    send({ type: 'political-path', requestId: pending, action: action.dataset.path });
    renderPolitics();
  });
  for (const input of [billInput, routeInput, dealInput]) input.addEventListener('change', () => {
    feedback.textContent = '';
    renderPolitics();
  });
  enact.addEventListener('click', () => {
    if (enact.disabled) return;
    pending = ++sequence;
    feedback.textContent = '';
    send({ type: 'political-bill', requestId: pending, bill: billInput.value, route: routeInput.value,
      concessionId: dealInput.value || null });
    renderPolitics();
  });

  return {
    activate() {
      send({ type: 'pause' });
      delete tab.dataset.election;
      renderPolitics();
    },
    showDraft() {
      showingPaths = false;
      if (state.institutions?.legislation) {
        renderPolitics();
        statutes.open('draft-grants');
        return;
      }
      billInput.value = 'draft';
      routeInput.value = 'regular';
      dealInput.value = '';
      feedback.textContent = '';
    },
    openLaw(family) {
      showingPaths = false;
      renderPolitics();
      statutes.open(family);
    },
    update(data) {
      statutes.update(data);
      if (data.type === 'governance-denied' && data.requestId === pending) {
        pending = 0;
        institutionPending = false;
        policyNode('pol-statute-feedback').textContent = data.result.error;
        renderPolitics();
      }
      if (!data.politics) return;
      if (panel.hidden && (data.politics.lastElection !== state.lastElection ||
          data.politics.branches?.arrived !== state.branches?.arrived ||
          data.politics.branches?.victories !== state.branches?.victories)) tab.dataset.election = 'true';
      state = data.politics;
      if (data.type === 'politics-result' && data.requestId === pending) {
        pending = 0;
        feedback.textContent = data.result.error ?? data.result.title;
        if (institutionPending) {
          institutionPending = false;
          policyNode('pol-institution-feedback').textContent = feedback.textContent;
          policyNode('pol-statute-feedback').textContent = feedback.textContent;
        }
        if (showingPaths) pathFeedback.textContent = feedback.textContent;
        if (!data.result.error) dealInput.value = '';
      }
      if (!panel.hidden) renderPolitics();
    },
  };
}
