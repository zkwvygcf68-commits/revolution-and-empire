import { showCountryFlag } from './country-presentation-ui.js';
import { writeBrowserSave } from './save-store.js';
import { mountWorldDashboard } from './world-dashboard-ui.js';

const worldNode = id => document.getElementById(id);
const governanceNumber = new Intl.NumberFormat('ja-JP');
const governanceDate = new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC' });
const delegationLabels = {
  budget: '国家予算', tax: '税制', debt: '債務管理', construction: '建設', investment: '民間投資',
  trade: '貿易', technology: '技術開発', politics: '政治改革', army: '陸軍編成', operations: '陸軍作戦',
  navy: '海軍編成', navalOperations: '海軍作戦', diplomacy: '外交',
};
const orderLabels = {
  aid: '同盟国への援助', 'budget-plan': '歳出配分', 'fiscal-equity': '免税特権の見直し',
  'fiscal-debt': '債務・通貨・財産政策', 'fiscal-demobilize': '復員', 'budget-policy': '緊急予算', 'fiscal-reform': '徴税機構改革', 'debt-policy': '公債枠を設定',
  build: '公共建設', invest: '民間施設への投資', trade: '輸入契約', 'strategy-development': '研究',
  'constitutional-reform': '政体変更', institution: '法律の制定', 'social-policy': '社会政策', 'history-choice': '歴史イベントの選択',
  raise: '新軍の訓練', reinforce: '増援', move: '行軍', 'field-retreat': '撤退', yard: '造船・修理',
  'personal-order': '人事・継承', 'dynastic-order': '王朝婚・外国の王位請求の承認',
  'promotion-order': '将軍の任命・昇進', 'admiral-order': '提督の任命',
  'fleet-mission': '艦隊任務', war: '宣戦', 'join-war': '参戦', peace: '講和', congress: '講和会議',
  alliance: '同盟', guarantee: '独立保障', access: '通行権', dynasty: '王朝協定', improve: '関係改善',
};
const reviewLabels = { war: '宣戦', 'join-war': '参戦', cession: '領土割譲', regime: '政体変更・王位継承', borrowing: '30,000以上の公債枠' };
const statusLabels = {
  stable: '平常', relocated: '政府移転', annexed: '併合・未成立', collapsed: '政府崩壊',
  exile: '亡命政府', occupied: '軍事占領', revolution: '革命政府', independent: '独立',
};
const regimeLabels = {
  royal: '君主政', constitutional: '立憲君主政', parliamentary: '議会君主政', republic: '共和政',
  terror: '恐怖政治', directory: '総裁政府', consulate: '統領政府', empire: '帝政', socialist: '社会主義政権', westminster: '議会君主政',
};
const modeHints = {
  direct: '自国の命令を直接出します。',
  partial: '選択した分野をAIが担当します。予算上限は命令ごとに適用し、輸入には日次合計で適用します。',
  delegated: '自国を含む全国家をAIが運営します。通常プレイに切り替えると操作に戻れます。',
  spectator: '全国家をAIが運営します。観察する国を選び、いつでも存続中の国家を引き継げます。',
};
const worldResultLabels = { accepted: '実行', blocked: '実行不可', pending: '承認待ち', rejected: '見送り' };
const showWorldNumber = value => Number.isFinite(value) ? governanceNumber.format(Math.round(value)) : '—';

function worldText(tag, content) {
  const element = document.createElement(tag);
  element.textContent = content;
  return element;
}

function governanceCheckbox(text, checked) {
  const label = worldText('label', '');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  label.append(input, text);
  return { label, input };
}

export function mountWorldPanel(initial, send, navigate) {
  const dialog = worldNode('world-dialog');
  const open = worldNode('open-world');
  const picker = worldNode('world-country');
  const mode = worldNode('world-mode');
  const ai = worldNode('world-ai-mode');
  const takeover = worldNode('world-takeover');
  const permissionsPanel = worldNode('world-permissions');
  const status = worldNode('world-status');
  const feedback = worldNode('governance-feedback');
  let view = initial.governance;
  let dirty = false;
  let nextUpdate = 0;
  let feedbackTimer;
  let candidateKey = '';
  let pane = 'overview';
  const dashboard = mountWorldDashboard(send, () => picker.value, initial.definitions);
  const eventYear = worldNode('world-event-year');
  for (let year = 1815; year >= 1789; year--) eventYear.add(new Option(String(year), String(year)));
  const requestObservation = (offset = 0, country) => send({ type: country ? 'governance-observe' : 'governance-state',
    ...(country ? { country } : {}), offset, ...eventFilters(country) });
  const eventFilters = (country = picker.value) => pane === 'chronicle' ? {
    category: worldNode('world-event-category').value, year: Number(eventYear.value),
    ...(worldNode('world-event-country').checked ? { eventCountry: country } : {}),
  } : {};
  const permissionInputs = {};
  const approvalInputs = {};
  ai.value = initial.strategy.mode;
  open.hidden = false;

  function fillPermissions() {
    const sections = Object.entries(view.permissions).map(([id, permission]) => {
      const section = document.createElement('fieldset');
      const enabled = governanceCheckbox('この分野を委任', permission.enabled);
      const limit = document.createElement('input');
      limit.type = 'number';
      limit.min = '0';
      limit.max = '1000000';
      limit.step = '1';
      limit.inputMode = 'numeric';
      limit.value = permission.limit;
      limit.setAttribute('aria-label', delegationLabels[id] + 'の予算上限');
      const cost = worldText('label', '予算上限 ');
      cost.append(limit);
      const ordersList = document.createElement('details');
      ordersList.append(worldText('summary', '許可する命令'));
      const orders = Object.fromEntries(Object.entries(orderLabels).filter(([type]) =>
        view.domains[id].includes(type)).map(([type, title]) => {
          const check = governanceCheckbox(title, permission.orders.includes(type));
          ordersList.append(check.label);
          return [type, check.input];
        }));
      permissionInputs[id] = { enabled: enabled.input, limit, orders };
      section.append(worldText('legend', delegationLabels[id]), enabled.label, cost, ordersList);
      return section;
    });
    const approvals = document.createElement('fieldset');
    approvals.append(worldText('legend', '事前承認が必要な命令'));
    for (const [id, label] of Object.entries(reviewLabels)) {
      const checkbox = governanceCheckbox(label, view.approvals.includes(id));
      approvalInputs[id] = checkbox.input;
      approvals.append(checkbox.label);
    }
    permissionsPanel.replaceChildren(approvals, ...sections);
  }

  function displayMode() {
    permissionsPanel.hidden = mode.value !== 'partial';
    for (const { limit } of Object.values(permissionInputs)) limit.disabled = permissionsPanel.hidden;
    worldNode('world-mode-hint').textContent = modeHints[mode.value];
  }

  function drawObservation() {
    const { nation } = view;
    showCountryFlag(worldNode('world-observed-flag'), nation.identity);
    const key = view.candidates.map(row => row.id + ':' + row.name).join(',');
    if (key !== candidateKey) {
      picker.replaceChildren(...view.candidates.map(row => new Option(row.name, row.id)));
      candidateKey = key;
    }
    picker.value = nation.id;
    takeover.hidden = view.mode !== 'spectator';
    takeover.disabled = view.ended || !view.candidates.find(row => row.id === nation.id)?.canTake;
    worldNode('world-country-heading').textContent = nation.identity?.mapName ?? nation.name;
    const formal = worldNode('world-country-official');
    formal.textContent = nation.name;
    formal.hidden = !nation.identity || nation.identity.mapName === nation.name;
    worldNode('world-intelligence').textContent = nation.tier === 'exact' ? '確認済みの国家資料' :
      nation.tier === 'estimated' ? '公開資料と条約相手からの推定値は世界統計で閲覧できます。' : '公開資料のみ閲覧できます。';
    const provinceName = id => initial.definitions.provinces.find(row => row.id === id)?.name ?? id ?? '—';
    const factions = nation.cabinet?.map(id => nation.parties?.find(party => party.id === id)?.name ?? id);
    const rows = [
      ['政体', regimeLabels[nation.regime] ?? nation.regime], ['政府', statusLabels[nation.government.status] ?? nation.government.status],
      ['政府所在地', provinceName(nation.government.seat)], ['政権勢力', factions?.join('・') || '—'],
      ...(nation.people?.head ? [['国家元首', nation.people.head]] : []),
      ...(nation.people?.house || nation.government.dynasty ? [['王朝', nation.people?.house ?? nation.government.dynasty]] : []),
      ...(nation.people?.regent ? [['摂政', nation.people.regent]] : []),
      ...(nation.people?.heirs.length ? [['継承順位', nation.people.heirs.map(row => row.name).join(' → ')]] : []),
      ...(nation.people?.dispute ? [['継承争い', nation.people.dispute.options.map(row => row.name).join('・')]] : []),
      ...(nation.people?.offices.length ? [['政府役職', nation.people.offices.map(row => row.office + ' ' + row.name).join('・')]] : []),
      ...(nation.programme ? [['国家の進路', nation.programme.selected ?? nation.programme.title],
        ...(nation.programme.milestone ? [['次の節目', nation.programme.milestone.choice ?? nation.programme.milestone.title]] : [])] : []),
      ...(nation.development ? [
        ['研究と普及', nation.development.learned + '技術・普及済み ' + nation.development.operating + '地域'],
        ['研究計画', nation.development.research ?? '保留'],
        ...(nation.development.latest.length ? [['最近の研究', nation.development.latest.join('・')]] : []),
      ] : []),
      ...(nation.goal ? [['国家目標', nation.goal]] : []),
      ['民間人口', showWorldNumber(nation.population)], ['国庫', showWorldNumber(nation.account?.treasury)],
      ['日次収支', showWorldNumber(nation.budget?.net)], ['信用', showWorldNumber(nation.credit)],
      ['国家債務', showWorldNumber(nation.fiscal?.debt)], ['累積未払い', showWorldNumber(nation.fiscal?.arrears)],
      ['一人当たり年換算生産', showWorldNumber(nation.fiscal?.outputPerPerson)], ['貿易収支 / 日', showWorldNumber(nation.fiscal?.trade)],
      ['穀物備蓄', showWorldNumber(nation.account?.food)], ['戦争疲弊', showWorldNumber(nation.fatigue)],
      ['所有地', showWorldNumber(nation.territories)], ['うち被占領', showWorldNumber(nation.occupied)],
      ['地域不満の最大値', showWorldNumber(nation.unrest)],
      ['内戦', nation.civilWar ? '継続中' : nation.civilOutcome?.title ?? 'なし'],
      ...(nation.strategy ? [
        ['AIの国家戦略', nation.strategy.label],
        ['中期の重点', nation.strategy.horizonLabel ?? '策定待ち'],
        ['主な危機', nation.strategy.priority.map(row => row.reason + ' ' + row.level).join('・') || 'なし'],
        ['年間計画', '備蓄目標 ' + nation.strategy.policy.grainReserve + '日・陸軍 ' + showWorldNumber(nation.strategy.policy.armyTarget) + '人・艦艇 ' + nation.strategy.policy.navalTarget + '隻'],
        ['外交判断', nation.strategy.diplomacy?.reason ?? '定期評価中'],
      ] : []),
      ...(nation.theater ? [
        ['主戦場', nation.theater.fronts[0] ? provinceName(nation.theater.fronts[0].home) + ' → ' +
          provinceName(nation.theater.fronts[0].target) : 'なし'],
        ['動員', '現役目標 ' + showWorldNumber(nation.theater.target) + '人・予備役 ' + showWorldNumber(nation.reserves) + '人'],
      ] : []),
      ['陸軍兵力', showWorldNumber(nation.armies.reduce((sum, army) => sum + army.soldiers, 0))],
      ['艦艇数', showWorldNumber(nation.fleets.reduce((sum, fleet) => sum + fleet.ships, 0))],
      ['生活水準', showWorldNumber(nation.fiscal?.life)],
      ['建設計画', nation.projects?.length ? nation.projects.map(row => `${provinceName(row.province)} ${row.name}`).join('・') : '進行中の工事なし'],
      ['交戦国', nation.relations.filter(row => row.war).map(row => row.name).join('・') || 'なし'],
    ];
    const disclosed = nation.tier === 'exact' ? rows : rows.filter(([label]) => ['政体', '政府', '政府所在地', '所有地', 'うち被占領', '交戦国'].includes(label));
    worldNode('world-overview').replaceChildren(...disclosed.flatMap(([label, value]) => [worldText('dt', label), worldText('dd', value)]));
    worldNode('world-forces').parentElement.hidden = nation.tier !== 'exact';
    worldNode('world-debug').hidden = nation.tier !== 'exact';
    const forceRows = [...nation.armies.filter(row => row.soldiers > 0).map(row =>
      `${row.name}　${showWorldNumber(row.soldiers)}人、${row.location ?? '移動中'}${row.destination ? ' → ' + row.destination : ''}`),
    ...nation.fleets.map(row => `${row.name}　${showWorldNumber(row.ships)}隻`)];
    worldNode('world-forces').replaceChildren(...(forceRows.length ? forceRows : ['部隊なし']).map(label => worldText('li', label)));
    const relationRows = nation.relations.map(row =>
      `${row.name}　${row.war ? '交戦中' : row.alliance ? '同盟' : '友好度 ' + row.opinion}`);
    worldNode('world-relations').replaceChildren(...(relationRows.length ? relationRows : ['該当する関係なし']).map(label => worldText('li', label)));
    worldNode('world-timeline').replaceChildren(...(view.timeline.length ? view.timeline.map(row => worldText('li',
      `${governanceDate.format(row.timestamp)}　${row.countries.map(id => row.countryNames?.[id] ?? view.candidates.find(candidate => candidate.id === id)?.name ?? id).join('・')}　${row.detail}`)) :
      [worldText('li', '世界史の記録がまだありません。')]));
    worldNode('world-newer').disabled = !view.offset;
    worldNode('world-older').disabled = view.offset + view.timeline.length >= view.timelineSize;
    if (worldNode('world-debug').open) {
      worldNode('world-decisions').replaceChildren(...view.decisions.map(row => {
        const entry = document.createElement('li');
        entry.append(worldText('strong', `${governanceDate.format(row.at)}　${worldResultLabels[row.adopted]}　${orderLabels[row.action] ?? row.action}`),
          worldText('p', `${row.goal}。 ${row.reason}`));
        const details = document.createElement('details');
        details.append(worldText('summary', '評価・制約・代替行動'),
          worldText('p', row.choices.map(choice => `${orderLabels[choice.action] ?? choice.action} ${showWorldNumber(choice.score)}`).join(' ／ ')),
          worldText('p', `国庫 ${showWorldNumber(row.constraints.treasury)}　見込費用 ${showWorldNumber(row.constraints.projectedCost)}　信用 ${row.constraints.credit}　疲弊 ${row.constraints.fatigue}　交戦国 ${row.constraints.opponents}`));
        if (row.constraints.military) details.append(worldText('pre', JSON.stringify(row.constraints.military)));
        if (row.constraints.diplomatic) details.append(worldText('pre', JSON.stringify(row.constraints.diplomatic)));
        if (row.fallback) details.append(worldText('p', row.fallback));
        entry.append(details);
        return entry;
      }));
    }
  }

  function render() {
    drawObservation();
    if (!dirty) {
      mode.value = view.mode;
      mode.disabled = view.mode === 'spectator' || view.ended;
      worldNode('world-active').textContent = '操作国　' + (view.candidates.find(row => row.id === view.actor)?.name ?? view.actor);
      fillPermissions();
      displayMode();
    }
    worldNode('world-save-config').disabled = view.mode === 'spectator' || view.ended;
    const blocked = ['spectator', 'delegated'].includes(view.mode);
    if (blocked && !document.body.classList.contains('world-readonly')) navigate('map-tab');
    document.body.classList.toggle('world-readonly', blocked);
    open.textContent = view.mode === 'spectator' ? '観戦・世界史' : '世界・委任';
    const policiesButton = dialog.querySelector('[data-world-pane="policies"]');
    policiesButton.hidden = view.mode === 'spectator';
    if (policiesButton.hidden && pane === 'policies') showPane('overview');
    worldNode('world-approvals').hidden = view.pending.length === 0;
    worldNode('world-proposals').replaceChildren(...view.pending.map(row => {
      const block = document.createElement('article');
      block.append(worldText('p', `${orderLabels[row.proposal.order.type]}　${row.proposal.reason}`),
        worldText('p', `費用 ${showWorldNumber(row.proposal.cost)}　期限 ${governanceDate.format(row.expires)}`));
      for (const accepted of [true, false]) {
        const button = worldText('button', accepted ? '承認' : '見送る');
        button.type = 'button';
        button.addEventListener('click', () => send({ type: 'governance-approval', id: row.id, accepted }));
        block.append(button);
      }
      return block;
    }));
  }

  let cabinetRefreshDay;
  function showPane(next) {
    pane = next;
    for (const button of dialog.querySelectorAll('[data-world-pane]')) button.setAttribute('aria-pressed', String(button.dataset.worldPane === pane));
    worldNode('world-report-panel').hidden = pane !== 'reports';
    worldNode('world-ranking-panel').hidden = pane !== 'ranking';
    worldNode('world-policy-panel').hidden = pane !== 'policies';
    worldNode('world-nation-panel').hidden = pane !== 'overview';
    worldNode('world-form').hidden = pane !== 'overview';
    worldNode('world-chronicle-panel').hidden = !['overview', 'chronicle'].includes(pane);
    worldNode('world-chronicle-filters').hidden = pane !== 'chronicle';
    if (pane === 'ranking') dashboard.requestStats();
    else if (pane === 'reports') dashboard.requestReport(true);
    else if (pane === 'policies') dashboard.requestPolicies();
    else requestObservation();
  }
  for (const button of dialog.querySelectorAll('[data-world-pane]')) button.addEventListener('click', () => showPane(button.dataset.worldPane));
  for (const field of ['world-event-category', 'world-event-year', 'world-event-country']) worldNode(field).addEventListener('change', () => requestObservation());

  open.addEventListener('click', () => {
    dialog.showModal();
    worldNode('world-heading').focus();
    requestObservation();
  });
  picker.addEventListener('change', () => {
    requestObservation(0, picker.value);
    if (pane === 'ranking') dashboard.requestStats();
    if (pane === 'reports') dashboard.requestReport(true);
  });
  mode.addEventListener('change', displayMode);
  ai.addEventListener('change', () => send({ type: 'strategy-ai-mode', mode: ai.value }));
  worldNode('world-newer').addEventListener('click', () => requestObservation(Math.max(0, view.offset - 40)));
  worldNode('world-older').addEventListener('click', () => requestObservation(view.offset + 40));
  worldNode('world-debug').addEventListener('toggle', () => { if (worldNode('world-debug').open) drawObservation(); });
  worldNode('world-form').addEventListener('input', () => { dirty = true; });
  worldNode('world-form').addEventListener('submit', event => {
    event.preventDefault();
    if (mode.value === 'spectator' && !window.confirm('すべての国をAIに任せて観戦に移りますか？')) return;
    const permissions = Object.fromEntries(Object.entries(permissionInputs).map(([key, row]) =>
      [key, { enabled: row.enabled.checked, limit: Number(row.limit.value), orders: Object.keys(row.orders).filter(type => row.orders[type].checked) }]));
    send({ type: 'governance-config', mode: mode.value, permissions,
      approvals: Object.keys(approvalInputs).filter(kind => approvalInputs[kind].checked) });
  });
  takeover.addEventListener('click', () => {
    if (!window.confirm(`${view.nation.name}を引き継ぎますか？`)) return;
    takeover.disabled = true;
    send({ type: 'governance-takeover', country: picker.value });
  });

  async function handoff(data) {
    if (data.result.error) {
      status.textContent = data.result.error;
      takeover.disabled = false;
      return;
    }
    try {
      await writeBrowserSave(data.save.scenarioId, 'handoff', data.save);
      const url = new URL(location.pathname, location.origin);
      url.search = new URLSearchParams({ scenario: 'grand', nation: data.save.governance.actor, takeover: '1' });
      location.assign(url);
    } catch {
      status.textContent = '引き継ぎデータを端末に保存できませんでした。';
      send({ type: 'governance-state' });
    }
  }

  render();
  return { update(data) {
    dashboard.update(data);
    if (data.type === 'tick' && pane === 'policies' && dialog.open) {
      const day = Math.floor(data.time.timestamp / 86400000);
      if (day !== cabinetRefreshDay) {
        cabinetRefreshDay = day;
        dashboard.requestPolicies();
      }
    }
    if (data.type === 'governance-takeover') void handoff(data);
    if (data.type === 'governance-denied') {
      feedback.textContent = data.result.error;
      feedback.hidden = false;
      clearTimeout(feedbackTimer);
      feedbackTimer = setTimeout(() => { feedback.hidden = true; }, 4000);
    }
    if (data.type === 'governance-state' || data.type === 'governance-result') {
      view = data.view;
      if (data.type === 'governance-result') {
        status.textContent = data.result.error ?? data.result.title ?? '設定を反映しました。';
        if (!data.result.error) dirty = false;
      }
      render();
    }
    if (data.type === 'tick' && dialog.open && ['overview', 'chronicle'].includes(pane) && !dirty && !worldNode('world-debug').open && !view.offset && performance.now() >= nextUpdate) {
      nextUpdate = performance.now() + 1800;
      requestObservation();
    }
    if (data.strategy?.mode) ai.value = data.strategy.mode;
  } };
}
