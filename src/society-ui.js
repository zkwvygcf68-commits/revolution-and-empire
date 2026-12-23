const node = id => document.getElementById(id);
const socialNumbers = new Intl.NumberFormat('ja-JP');
const format = value => socialNumbers.format(Math.round(value));
const sign = value => `${value > 0 ? '+' : ''}${format(value)}`;
const causeNames = { food: '食料', tax: '税', levy: '徴兵', law: '法律', backlash: '反発', war: '戦争疲弊', jobs: '失業', autonomy: '自治', fiscal: '徴税改革' };
const civilActions = {
  unity: { label: '和解', confirm: '国庫から18,000リーヴルを支払い、旧革命軍と領土を統合しますか？' },
  autonomy: { label: '自治', confirm: '9,000リーヴルを支払い、革命派支配地に5年間の自治を認めますか？' },
  'power-sharing': { label: '連立', confirm: '11,000リーヴルを支払い、政権に民衆派を迎えますか？' },
  mediation: { label: '仲介', confirm: '第三国の仲介を受け、14,000リーヴルを支払って地方自治を認めますか？' },
  independence: { label: '独立', confirm: '現在の革命派支配地を譲り、独立を承認しますか？' },
};
const movementDemands = { food: '食料救済', tax: '税負担の改革', draft: '徴兵負担の緩和', rights: '政治・社会の権利' };
const causeDescription = causes => Object.entries(causes).filter(([, value]) => Math.abs(Math.round(value)) > 0)
  .map(([key, value]) => `${causeNames[key]} ${sign(value)}`).join(' ／ ');

export function createSocietyPanel(initial, send, openLaw) {
  const panel = node('society-panel');
  const regionInput = node('society-region');
  const lawInput = node('society-law');
  const choices = [...panel.querySelectorAll('[data-social-choice]')];
  const details = [...panel.querySelectorAll('[data-social-action]')];
  let state = initial;
  let requestId = 0;
  let pending = false;

  for (const region of state.regions) regionInput.add(new Option(region.name, region.id));
  for (const law of state.laws) lawInput.add(new Option(law.name, law.id));

  function region() {
    return state.regions.find(row => row.id === regionInput.value);
  }

  function refreshNotice() {
    const notice = node('society-notice');
    const risk = state.regions.some(area => ['riot', 'rebellion'].includes(area.stage));
    notice.hidden = !risk && !state.civilWar;
    notice.textContent = `内政・${state.phase}`;
  }

  function renderDemographics(data) {
    node('demographics').hidden = !data;
    if (!data) return;
    const changes = data.changes;
    node('demographics-summary').textContent = data.culture + '・' + data.faith +
      (changes ? ' ／ 前月の国内 出生 ' + format(changes.births) + '・死亡 ' + format(changes.deaths) +
        '・国内移住 ' + format(changes.migrants) + '・国外純移動 ' + sign(changes.crossBorder ?? 0) : '');
    node('demographics-pops').replaceChildren(...data.groups.map(group => {
      const row = document.createElement('tr');
      const values = [group.name, format(group.size) + ' / ' + format(group.workers),
        group.literacy + '%', format(group.income) + ' / ' + group.living];
      for (const [index, value] of values.entries()) {
        const cell = document.createElement(index ? 'td' : 'th');
        if (!index) cell.scope = 'row';
        cell.textContent = value;
        row.append(cell);
      }
      return row;
    }));
  }

  function renderPopulation(area) {
    renderDemographics(area.demographics);
    node('society-pops').replaceChildren(...area.populations.map(pop => {
      const row = document.createElement('tr');
      const title = document.createElement('th');
      const counts = document.createElement('span');
      title.scope = 'row';
      title.textContent = pop.name;
      counts.className = 'pop-count';
      counts.textContent = `${format(pop.size)}人 · 徴兵 ${format(pop.drafted)}人${pop.volunteers ? ` · 志願 ${format(pop.volunteers)}人` : ''}`;
      title.append(counts);
      const unrest = document.createElement('td');
      unrest.textContent = String(pop.unrest);
      const reasons = document.createElement('td');
      reasons.textContent = causeDescription(pop.causes);
      row.append(title, unrest, reasons);
      return row;
    }));
    node('society-interests').replaceChildren(...area.interests.map(group => {
      const row = document.createElement('li');
      row.textContent = `${group.name} · 政権支持 ${group.support}%`;
      const detail = document.createElement('p');
      detail.textContent = group.demand;
      row.append(detail);
      return row;
    }));
  }

  function renderPolicies(area) {
    const law = state.laws.find(row => row.id === lawInput.value);
    if (state.sharedLegislation) {
      node('law-current').textContent = '全国改革は法律・議会で審議します。';
      node('law-effect').textContent = '';
      node('law-cost').textContent = '';
      node('social-reform').textContent = '法律・議会を開く';
      node('social-reform').disabled = false;
    } else {
      node('law-current').textContent = law.enacted ? `施行中　${law.active}` : `${law.active} → ${law.proposed}`;
      node('law-effect').textContent = law.description;
      node('law-cost').textContent = law.enacted ? '施行済み' : `${format(law.cost)} リーヴル`;
      node('social-reform').disabled = pending || state.ended || law.enacted || law.cost > state.treasury;
    }

    for (const action of ['concession', 'repression']) {
      const policy = area.policies[action];
      node(`${action}-effect`).textContent = policy.description ?? policy.error;
      node(`${action}-cost`).textContent = policy.cost
        ? `${format(policy.cost)} リーヴル${policy.food ? `・食料 ${format(policy.food)} kg` : ''}`
        : '';
      node(`social-${action}`).disabled = Boolean(pending || policy.error || policy.cost > state.treasury || policy.food > state.food);
    }
  }

  function render() {
    refreshNotice();
    if (panel.hidden) return;
    const area = region();
    const phase = node('society-phase');
    phase.textContent = state.phase;
    phase.dataset.danger = state.civilWar || state.regions.some(row => row.stage === 'rebellion');
    const latest = state.events[0];
    node('society-alert').textContent = state.rebelCapital
      ? '革命軍が首都を支配しています。'
      : latest?.title ?? '食料価格と徴兵の影響は地域や人口集団によって異なります。';
    node('regional-stage').textContent = area.stageLabel;
    node('regional-unrest').textContent = `${area.unrest} / 100（前日比 ${sign(area.change)}）`;
    node('unrest-meter').value = area.unrest;
    const warning = [];
    if (area.rebelLand.length) warning.push(`革命派が支配　${area.rebelLand.join('・')}`);
    const movement = area.movement;
    node('regional-movement').hidden = !movement;
    node('regional-movement').textContent = movement ? `政治運動 ${movement.label} ／ 組織力 ${format(movement.organization)}・急進度 ${format(movement.radicalism)}` +
      (movement.demand ? ' ／ 要求 ' + movementDemands[movement.demand] : '') +
      (Number.isFinite(movement.support) ? ' ／ 支持基盤 ' + format(movement.support) + '人' : '') : '';
    if (movement?.settlement) warning.push(movement.settlement.breachDays ?
      `戦後に不満の原因が悪化して ${format(movement.settlement.breachDays)} 日` : '戦後の不満は交渉・改革の段階にあります。');
    if (area.highDays && area.stage !== 'rebellion' && !movement) {
      warning.push(`反乱水準が ${area.highDays} 日継続（${state.thresholds.sustainedDays} 日で蜂起）`);
    }
    if (area.suppressionDays) warning.push(`抑制の残り ${area.suppressionDays} 日`);
    node('regional-warning').textContent = warning.length
      ? warning.join(' ／ ')
      : movement ? (movement.cooldown > state.day ? '協定・政策により運動は活動を抑えています。' : '') :
        `不満 ${state.thresholds.riot} で騒乱、${state.thresholds.rebellion} 以上が ${state.thresholds.sustainedDays} 日続くと反乱。`;
    node('society-treasury').textContent = `国庫 ${format(state.treasury)} リーヴル`;
    node('society-price').textContent = `食料価格指数 ${state.price}`;
    renderPopulation(area);
    renderPolicies(area);
    const accord = state.revolutionaryTerms;
    const civilOutcome = state.civilOutcome;
    node('civil-outcome').hidden = !civilOutcome || Boolean(accord);
    node('civil-outcome').textContent = civilOutcome ? civilOutcome.title + '。' + civilOutcome.detail : '';
    node('revolution-accord').hidden = !accord;
    if (accord) {
      node('revolution-faction').textContent = `内戦 ${accord.age}日・革命派支配 ${accord.areas.length}州（人口の ${format(accord.share * 100)}%）・実効兵力 政府 ${format(accord.government)} / 革命派 ${format(accord.opposition)}`;
      node('revolution-terms').textContent = Object.entries(civilActions).flatMap(([id, action]) => accord[id] ?
        [action.label + '　' + accord[id]] : []).join(' ／ ');
      for (const id of Object.keys(civilActions)) node('revolution-' + id).disabled = Boolean(pending || accord[id]);
    }
    node('society-events').replaceChildren(...state.events.map(event => {
      const row = document.createElement('li');
      const date = new Date(event.timestamp);
      row.textContent = `${date.getUTCMonth() + 1}月${date.getUTCDate()}日 · ${event.title}`;
      const detail = document.createElement('p');
      detail.textContent = event.detail;
      row.append(detail);
      return row;
    }));
  }

  for (const choice of choices) {
    choice.addEventListener('click', () => {
      const action = choice.dataset.socialChoice;
      for (const button of choices) button.setAttribute('aria-pressed', button === choice);
      for (const detail of details) detail.hidden = detail.dataset.socialAction !== action;
    });
  }
  for (const action of ['reform', 'concession', 'repression']) {
    node(`social-${action}`).addEventListener('click', () => {
      if (action === 'reform' && state.sharedLegislation) {
        openLaw(lawInput.value === 'rights' ? 'elections' : 'tax');
        return;
      }
      if (pending) return;
      pending = true;
      node('society-feedback').textContent = '';
      send({ type: 'social-policy', action, regionId: regionInput.value, lawKey: lawInput.value, requestId: ++requestId });
      render();
    });
  }
  regionInput.addEventListener('change', render);
  for (const [action, { confirm }] of Object.entries(civilActions)) {
    node('revolution-' + action).addEventListener('click', () => {
      if (pending || !window.confirm(confirm)) return;
      pending = true;
      node('society-feedback').textContent = '';
      send({ type: 'revolution-accord', action, requestId: ++requestId });
      render();
    });
  }
  lawInput.addEventListener('change', render);
  refreshNotice();
  return {
    activate() {
      send({ type: 'pause' });
      render();
    },
    update(message) {
      if (!message.society) return;
      state = message.society;
      if (pending && ['social-result', 'world-diplomatic-result'].includes(message.type) && message.requestId === requestId) {
        pending = false;
        node('society-feedback').textContent = message.result.error ?? message.result.title;
      }
      render();
    },
  };
}
