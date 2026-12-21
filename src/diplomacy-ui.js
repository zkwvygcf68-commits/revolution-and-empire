import { renderHistoricArt } from './historic-art.js';
import { showCountryFlag } from './country-presentation-ui.js';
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
  let leaders = initial.press?.leaders ?? {};
  let lastWorldState;
  const names = new Map(initial.definitions.countries.map(row => [row.id, row.short]));
  const identities = new Map(initial.identities?.map(row => [row.id, row]));
  const provinceNames = new Map(initial.definitions.provinces.map(row => [row.id, row.name]));
  const countryName = id => identities.get(id)?.short ?? names.get(id) ?? id;
  const worldPanel = byId('world-diplomacy');
  const worldActions = byId('world-actions');
  const defenseAccord = byId('containment-accord');
  const defensePartner = byId('containment-partner');
  const defenseOrder = byId('containment-order');
  const actions = [...worldActions.querySelectorAll('button')];
  let time = initial.time;
  let economy = initial.economy;
  let engagements = battleContacts(initial.armies);
  let quote = null;
  let pending = 0;
  let previewId = 0;
  let sequence = 0;
  let signature;
  let draft = [];
  let congressPending = 0;
  let congressCommit = 0;
  let congressQuote = null;
  let conferencesKey;
  let proposals = [];
  const conferenceInput = byId('congress-war');
  const congressOffers = byId('congress-offers');
  const aimInput = byId('war-aim');
  const clauseInput = byId('congress-clause');
  const congressStatus = byId('congress-status');
  const statehoodAction = byId('statehood-action');
  const statehoodTarget = byId('statehood-target');
  const statehoodTemplate = byId('statehood-template');
  const statehoodConfirm = byId('statehood-confirm');
  const statehoodFeedback = byId('statehood-feedback');
  let statehoodRequest = 0;
  let statehoodQuote = null;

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
    showCountryFlag(byId('diplomacy-country-flag'), identities.get(selected.id));
    const head = leaders[selected.id];
    renderHistoricArt(byId('diplomacy-head-portrait'), head?.id, { label: head?.name, miniature: true });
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
    defenseAccord.hidden = !worldState;
    const defenseCandidates = state.countries.filter(row => row.id !== selected.id && row.relation?.opinion >= 16 && !row.atWar);
    const previousPartner = defensePartner.value;
    defensePartner.replaceChildren(...defenseCandidates.map(row => new Option(row.name, row.id)));
    if (defenseCandidates.some(row => row.id === previousPartner)) defensePartner.value = previousPartner;
    defenseOrder.disabled = Boolean(pending || time.ended || !defenseCandidates.length);
    const aims = selected.warAims ?? [];
    byId('war-aim-field').hidden = worldActions.hidden || !aims.length;
    const previousAim = aimInput.value;
    aimInput.replaceChildren(...aims.map(aim => new Option(aim.label, JSON.stringify(aim))));
    if (aims.some(aim => JSON.stringify(aim) === previousAim)) aimInput.value = previousAim;
    const warAims = selected.relation?.war?.aims;
    byId('war-aim-summary').hidden = !warAims;
    byId('war-aim-summary').textContent = Object.entries(warAims ?? {}).map(([id, aim]) =>
      countryName(id) + 'の目的　' + aim.label).join(' ／ ');
    const pair = worldState?.agreements.find(row => row.countries.includes(state.player) && row.countries.includes(selected.id));
    const notes = [];
    if (pair?.access?.includes(state.player)) notes.push('自国軍の通行権');
    if (pair?.access?.includes(selected.id)) notes.push('相手軍の通行権');
    if (pair?.guarantees?.includes(state.player)) notes.push('自国が相手の独立を保障');
    if (pair?.guarantees?.includes(selected.id)) notes.push('相手が自国の独立を保障');
    if (pair?.dynasty) notes.push('王朝協定');
    if (pair?.privilegedTrade) notes.push(countryName(pair.privilegedTrade.buyer) + 'の通商特権');
    if (pair?.nonAggression) notes.push('不可侵協定が有効');
    if (pair?.commercial) notes.push('通商協定が有効');
    if (pair?.protector) notes.push(countryName(pair.protector) + 'の保護下');
    for (const pact of worldState?.containment ?? []) if (pact.members.includes(state.player) && (pact.target === selected.id || pact.members.includes(selected.id))) {
      notes.push(countryName(pact.target) + 'への共同防衛　' + pact.members.map(countryName).join('・'));
    }
    byId('treaty-agreements').hidden = !notes.length;
    byId('treaty-agreements').textContent = notes.join(' ・ ');
    for (const button of actions) {
      const type = button.dataset.worldOrder;
      button.disabled = Boolean(pending || time.ended || (type === 'alliance' && (selected.relation?.alliance || selected.relation?.opinion < 24)) ||
        (type === 'war' && (selected.relation?.alliance || selected.truceDays || !aims.length ||
          (pair?.protector && pair.protector !== selected.id))) ||
        (type === 'guarantee' && pair?.guarantees?.includes(state.player)) ||
        (type === 'access' && pair?.access?.includes(state.player)) || (type === 'dynasty' && pair?.dynasty) ||
        (type === 'non-aggression' && (pair?.nonAggression || (selected.relation?.opinion ?? 0) < 8)) ||
        (type === 'commercial-agreement' && (pair?.commercial || (selected.relation?.opinion ?? 0) < 24)) ||
        (type === 'improve' && (economy.account.treasury < 12000 || selected.relation?.opinion >= (selected.relation?.alliance || pair?.commercial ? 50 : 36))));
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

  function conferenceValue(row) {
    return (row.summit ? 'summit:' : row.opponent ? 'separate:' : '') + row.id;
  }

  function currentConference() {
    return worldState?.conferences.find(row => conferenceValue(row) === conferenceInput.value);
  }

  function describeClause(clause) {
    const names = countryName(clause.from) + ' → ' + countryName(clause.to);
    if (clause.kind === 'indemnity') return `賠償 ${count(clause.amount)}（${names}）`;
    if (clause.kind === 'charter') return '新国家の設立 ' + (clause.templateName ??
      worldState?.statehood?.templates.find(row => row.id === clause.template)?.name ?? provinceNames.get(clause.provinceId) ?? '') + '（' + names + '）';
    if (clause.kind === 'cession' || clause.kind === 'release') {
      return (clause.kind === 'cession' ? '割譲 ' : '解放 ') + provinceNames.get(clause.provinceId) + '（' + names + '）';
    }
    const label = ({ subject: '保護国化', annex: '併合', restore: '王政復古', regime: '政体変更',
      sphere: '勢力圏', renounce: '独立承認', guarantee: '独立保障', commerce: '通商権',
      succession: '王朝協定', 'arms-limit': '軍備制限' })[clause.kind];
    const condition = clause.ceiling ? ' ' + count(clause.ceiling) + '人' :
      clause.regime ? ' ' + ({ constitutional: '立憲政体', republic: '共和政', royal: '王政' })[clause.regime] : '';
    return label + condition + '（' + names + '）';
  }

  function describeTerms(clauses) {
    return clauses.map(describeClause).join(' ／ ') || '相互に占領地を返還して停戦';
  }

  function renderOffers(groups) {
    const offers = state.countries.flatMap(country => {
      const offer = country.structuredOffer;
      const group = offer && groups.find(row => row.id === offer.warId && row.opponent === offer.proposer);
      return group ? [{ offer, group }] : [];
    });
    congressOffers.hidden = !offers.length;
    const key = JSON.stringify([offers.map(({ offer }) => [offer, countryName(offer.proposer)]), Boolean(congressCommit || time.ended)]);
    if (congressOffers.dataset.key === key) return;
    congressOffers.dataset.key = key;
    congressOffers.replaceChildren(...offers.map(({ offer, group }) => {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = countryName(offer.proposer) + 'からの講和提案';
      const terms = document.createElement('p');
      terms.textContent = describeTerms(offer.clauses);
      const rationale = document.createElement('p');
      rationale.textContent = offer.reason ?? '';
      const load = document.createElement('button');
      load.type = 'button';
      load.className = 'path-button';
      load.textContent = '提示条件を読み込む';
      load.disabled = Boolean(congressCommit || time.ended);
      load.addEventListener('click', () => {
        conferenceInput.value = conferenceValue(group);
        draft = [...offer.clauses];
        invalidateCongress();
        byId('congress-preview').focus();
      });
      row.append(title, terms);
      if (offer.reason) row.append(rationale);
      row.append(load);
      return row;
    }));
  }

  function renderConference() {
    const groups = worldState?.conferences ?? [];
    const section = byId('congress-panel');
    section.hidden = !worldState;
    const version = JSON.stringify(groups);
    if (version !== conferencesKey) {
      const previous = conferenceInput.value;
      const selected = groups.some(row => conferenceValue(row) === previous) ? previous : groups.length ? conferenceValue(groups[0]) : '';
      conferenceInput.replaceChildren(...(groups.length ? groups.map(row => {
        const kind = row.invitation ? '防衛参戦' : row.summit ? '合同会議' : row.opponent ? '個別講和' : '多国間講和';
        return new Option(kind + '　' + row.camps.map(side => side.map(countryName).join('・')).join(' 対 '), conferenceValue(row));
      }) : [new Option('参加できる戦争がありません', '')]));
      conferenceInput.value = selected;
      if (previous !== conferenceInput.value) {
        draft = [];
        congressPending = 0;
      }
      congressQuote = null;
      conferencesKey = version;
    }
    renderOffers(groups);
    const group = currentConference();
    conferenceInput.disabled = !groups.length || Boolean(congressCommit);
    byId('congress-members').textContent = group ? group.camps.map(side => side.map(countryName).join('・')).join(' 対 ') : '';
    byId('congress-aims').textContent = (group?.aims ?? []).map(aim =>
      countryName(aim.id) + ' → ' + countryName(aim.target) + '　' + aim.label).join(' ／ ');
    byId('congress-join').hidden = !group?.invitation;
    byId('congress-join').disabled = Boolean(congressCommit || time.ended);
    byId('congress-terms').hidden = !group || Boolean(group.invitation);
    if (!group || group.invitation) return;
    const candidates = [];
    for (const area of group.territory) {
      candidates.push({ kind: 'cession', from: area.ownerId, to: area.controllerId, provinceId: area.id });
      if (worldState?.statehood && area.controllerId === state.player) {
        candidates.push({ kind: 'charter', from: area.ownerId, to: area.controllerId, provinceId: area.id });
        for (const row of worldState.statehood.templates) {
          if (row.capital !== area.id || !row.provinces.every(id => group.territory.some(piece =>
            piece.id === id && piece.ownerId === area.ownerId && piece.controllerId === area.controllerId))) continue;
          candidates.push({ kind: 'charter', from: area.ownerId, to: area.controllerId, provinceId: area.id,
            template: row.id, templateName: row.name });
        }
      }
      if (area.origin !== area.ownerId && !group.camps.flat().includes(area.origin)) {
        candidates.push({ kind: 'release', from: area.ownerId, to: area.origin, provinceId: area.id });
      }
    }
    for (const opponent of group.opponents) {
      for (const amount of new Set([9000, ...state.indemnities.filter(value => value > 0)])) {
        candidates.push({ kind: 'indemnity', from: opponent, to: state.player, amount });
        candidates.push({ kind: 'indemnity', from: state.player, to: opponent, amount });
      }
      for (const kind of ['guarantee', 'commerce']) candidates.push({ kind, from: opponent, to: state.player });
      if (group.territory.some(area => area.id === group.capitals[opponent] && area.controllerId === state.player)) {
        candidates.push({ kind: 'arms-limit', from: opponent, to: state.player, ceiling: 5000 });
        candidates.push({ kind: 'regime', from: opponent, to: state.player, regime: 'constitutional' });
        candidates.push({ kind: 'succession', from: opponent, to: state.player });
        for (const kind of ['subject', 'annex', ...(opponent === 'fr' ? ['restore'] : [])]) candidates.push({ kind, from: opponent, to: state.player });
      }
    }
    proposals = candidates.filter(clause => !draft.some(row => row.kind === 'indemnity' && clause.kind === 'indemnity'
      ? row.from === clause.from && row.to === clause.to : JSON.stringify(row) === JSON.stringify(clause)));
    const savedSelection = clauseInput.selectedOptions[0]?.textContent;
    clauseInput.replaceChildren(...proposals.map((clause, index) => new Option(describeClause(clause), index)));
    const match = [...clauseInput.options].find(option => option.textContent === savedSelection);
    if (match) clauseInput.value = match.value;
    clauseInput.disabled = !proposals.length;
    byId('congress-add').disabled = !proposals.length || draft.length >= 12 || Boolean(congressCommit);
    byId('congress-preview').disabled = Boolean(congressCommit || time.ended || congressPending);
    byId('congress-sign').disabled = !congressQuote?.accepted || Boolean(congressCommit || time.ended);
    byId('congress-selected').replaceChildren(...draft.map((clause, index) => {
      const item = document.createElement('li');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '削除';
      remove.className = 'path-button';
      remove.disabled = Boolean(congressCommit);
      remove.addEventListener('click', () => {
        draft.splice(index, 1);
        invalidateCongress();
      });
      item.append(describeClause(clause) + ' ', remove);
      return item;
    }));
    byId('congress-votes').replaceChildren(...(congressQuote?.approvals ?? []).map(row => {
      const item = document.createElement('li');
      item.textContent = `${countryName(row.id)} ${row.accepts ? '受諾' : '拒否'} · 講和圧力 ${row.pressure} / 条件 ${row.required}（疲弊 ${row.fatigue}・占領 ${row.occupied}・支持 ${row.support}・貢献 ${row.contribution}・封鎖港 ${row.blockaded}${row.capitalLost ? '・首都陥落' : ''}）`;
      return item;
    }));
  }

  function invalidateCongress() {
    congressQuote = null;
    congressPending = 0;
    congressStatus.textContent = '';
    renderConference();
  }

  conferenceInput.addEventListener('change', () => { draft = []; invalidateCongress(); });
  byId('congress-add').addEventListener('click', () => {
    const clause = proposals[Number(clauseInput.value)];
    if (!clause || draft.length >= 12) return;
    draft.push(clause);
    invalidateCongress();
  });
  byId('congress-preview').addEventListener('click', () => {
    const conference = currentConference();
    if (!conference || congressPending || congressCommit) return;
    congressPending = ++sequence;
    send({ type: 'congress-preview', requestId: congressPending, warId: conference.id, summit: conference.summit, opponent: conference.opponent, clauses: draft });
    renderConference();
  });
  for (const [id, action, confirm] of [['congress-sign', 'congress', null],
    ['congress-join', 'join-war', '防衛側に参戦しますか？']]) {
    byId(id).addEventListener('click', () => {
      const conference = currentConference();
      if (!conference || congressCommit || !window.confirm(confirm ?? describeTerms(draft) + 'の条件で署名しますか？')) return;
      congressCommit = ++sequence;
      send({ type: 'world-diplomatic-order', action, requestId: congressCommit, warId: conference.id, summit: conference.summit, opponent: conference.opponent, clauses: draft });
      renderConference();
    });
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
    const settlements = (worldState.settlements ?? []).slice(-6).reverse();
    byId('world-treaties').hidden = !settlements.length;
    byId('world-treaty-list').replaceChildren(...settlements.map(settlement => {
      const row = document.createElement('li');
      const date = new Date(settlement.endedAt).toISOString().slice(0, 10);
      const aim = settlement.goals?.[settlement.attacker];
      row.textContent = date + '　' + namesFor([settlement.attacker, settlement.defender]) +
        (aim?.aim ? '　' + aim.aim.label + (aim.fulfilled ? 'を達成' : 'は未達') : '');
      const terms = document.createElement('p');
      terms.textContent = settlement.clauses.map(describeClause).join(' ／ ') || '占領地を相互返還';
      row.append(terms);
      return row;
    }));
    byId('world-diplomacy-log').replaceChildren(...worldState.events.map(event => {
      const item = document.createElement('li');
      item.textContent = new Date(event.timestamp).toISOString().slice(0, 10) + '　' + event.detail;
      return item;
    }));
  }

  function populateChoices(select, rows) {
    const key = rows.map(row => row.id).join('|');
    if (select.dataset.key === key) return;
    const previous = select.value;
    select.replaceChildren(...rows.map(row => new Option(row.name, row.id)));
    if (rows.some(row => row.id === previous)) select.value = previous;
    select.dataset.key = key;
  }

  function showStatehood() {
    const view = worldState?.statehood;
    byId('statehood-panel').hidden = !view;
    if (!view) return;
    const union = statehoodAction.value === 'union';
    const owned = view.provinces.filter(row => row.controlled);
    const selectedTemplate = statehoodTemplate.value;
    const charter = ['charter','protectorate'].includes(statehoodAction.value);
    byId('statehood-template-label').hidden = !charter;
    populateChoices(statehoodTemplate, [{ id: '', name: '選択した州から設立' }, ...view.templates.filter(row =>
      row.provinces.every(province => owned.some(area => area.id === province)))]);
    byId('statehood-target-label').hidden = charter && Boolean(selectedTemplate);
    populateChoices(statehoodTarget, union ? state.countries.filter(row => row.relation?.alliance) :
      owned.map(row => ({ id: row.id, name: provinceNames.get(row.id) })));
    statehoodConfirm.disabled = !statehoodQuote || time.ended;
    byId('statehood-chronicle').replaceChildren(...view.chronicle.slice(-6).reverse().map(event => {
      const line = document.createElement('li');
      line.textContent = event.detail;
      return line;
    }));
  }

  function sendStatehood(type) {
    statehoodRequest = ++sequence;
    const action = statehoodAction.value;
    send({ type, requestId: statehoodRequest, action, provinceId: statehoodTarget.value,
      target: action === 'union' ? statehoodTarget.value : undefined,
      template: ['charter','protectorate'].includes(action) ? statehoodTemplate.value : undefined });
  }
  for (const input of [statehoodAction, statehoodTarget, statehoodTemplate]) input.addEventListener('change', () => {
    statehoodRequest = 0;
    statehoodQuote = null;
    statehoodFeedback.textContent = '';
    showStatehood();
  });
  byId('statehood-preview').addEventListener('click', () => sendStatehood('statehood-preview'));
  statehoodConfirm.addEventListener('click', () => {
    if (statehoodQuote && window.confirm('表示された条件で国家再編を実施しますか？')) sendStatehood('statehood-order');
  });

  function refreshQuote() {
    if (worldState || pending) return;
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
    if (worldState || pending) return;
    const offer = country().treatyOffer;
    if (!offer) return;
    indemnityInput.value = String(offer.indemnity);
    provinceInput.value = offer.provinceId ?? '';
    changeTreaty();
  });
  submit.addEventListener('click', () => {
    if (worldState || !quote || pending || submit.disabled) return;
    feedback.textContent = '';
    pending = ++sequence;
    send({ type: 'conclude-treaty', requestId: pending, ...readTreaty() });
    showQuote();
  });

  worldActions.addEventListener('click', event => {
    const action = event.target.closest('[data-world-order]')?.dataset.worldOrder;
    if (!action || pending) return;
    const aim = aimInput.value ? JSON.parse(aimInput.value) : null;
    if (action === 'war' && country().relation?.protector && aim?.kind !== 'independence') return;
    if (action === 'war' && (!aim || !window.confirm(country().name + 'に「' + aim.label + '」を目的として宣戦しますか？'))) return;
    if (action === 'guarantee' && !window.confirm(country().name + 'の独立を保障しますか？')) return;
    if (action === 'non-aggression' && !window.confirm(country().name + 'と3年間の不可侵協定を結びますか？')) return;
    if (action === 'improve' && !window.confirm('国庫から12,000リーヴルを使って使節を派遣しますか？')) return;
    pending = ++sequence;
    send({ type: 'world-diplomatic-order', requestId: pending, action, countryId: countryInput.value, aim });
    showDiplomacy();
  });
  defenseOrder.addEventListener('click', () => {
    if (defenseOrder.disabled || !defensePartner.value || !window.confirm(country().name + 'への共同防衛を提案しますか？')) return;
    pending = ++sequence;
    send({ type: 'world-diplomatic-order', requestId: pending, action: 'containment', countryId: countryInput.value, partner: defensePartner.value });
    showDiplomacy();
  });

  return {
    activate() {
      send({ type: 'pause' });
      showDiplomacy();
      showWorldRelations();
      showStatehood();
      renderConference();
      refreshQuote();
    },
    update(message) {
      if (message.press) leaders = message.press.leaders;
      for (const identity of message.identities ?? []) identities.set(identity.id, identity);
      state = message.diplomacy ?? state;
      worldState = message.worldRelations ?? worldState;
      for (const row of message.countries ?? []) names.set(row.id, row.short);
      populateChoices(countryInput, state.countries.map(row => ({ ...row, name: identities.get(row.id)?.name ?? row.name })));
      time = message.time ?? time;
      economy = message.economy ?? economy;
      if (message.armies) engagements = battleContacts(message.armies);
      if (message.type === 'statehood-result' && message.requestId === statehoodRequest) {
        statehoodQuote = message.preview && !message.result.error ? message.result : null;
        statehoodFeedback.textContent = message.result.error ?? (message.preview ?
          '行政費 ' + count(message.result.cost) + 'リーヴル' : message.result.title);
        showStatehood();
      }
      if (message.type === 'congress-preview' && message.requestId === congressPending) {
        congressPending = 0;
        congressQuote = message.result;
        congressStatus.textContent = congressQuote.error ?? (congressQuote.accepted ? '全参加国が署名できます。' : '受諾していない国があります。');
        renderConference();
      }
      if (message.type === 'world-diplomatic-result' && message.requestId === congressCommit) {
        congressCommit = 0;
        congressQuote = null;
        congressStatus.textContent = message.result.error ?? message.result.title;
        if (!message.result.error) draft = [];
        renderConference();
      }
      if (['treaty-result', 'world-diplomatic-result'].includes(message.type) && message.requestId === pending) {
        pending = 0;
        feedback.textContent = message.result.error ?? message.result.title;
        if (!panel.hidden) refreshQuote();
      }
      if (panel.hidden) return;
      if (message.diplomacy) showDiplomacy();
      if (message.worldRelations) {
        showWorldRelations();
        showStatehood();
        renderConference();
      }
      if (message.type === 'treaty-preview' && message.requestId === previewId && !pending && country().atWar) {
        quote = message.result;
        showQuote();
      }
      if (!worldState && message.type !== 'treaty-preview' && signature !== quoteKey() && !pending) refreshQuote();
    },
  };
}
