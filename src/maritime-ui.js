import { renderHistoricArt } from './historic-art.js';
const seaNode = id => document.getElementById(id);
const seaNumber = value => Number(value).toLocaleString('ja-JP', { maximumFractionDigits: 1 });

function seaText(tag, text) {
  const child = document.createElement(tag);
  child.textContent = text;
  return child;
}

function seaOptions(select, rows) {
  const key = JSON.stringify(rows);
  if (select.dataset.options === key) return;
  const current = select.value;
  select.dataset.options = key;
  select.replaceChildren(...rows.map(([id, name]) => new Option(name, id)));
  if (rows.some(([id]) => id === current)) select.value = current;
}

export function createMaritimePanel(initial, send) {
  const panel = seaNode('maritime-panel');
  const fleetInput = seaNode('sea-fleet-id');
  const missionInput = seaNode('sea-mission');
  const zoneInput = seaNode('sea-zone');
  const armyInput = seaNode('sea-army');
  const portInput = seaNode('sea-port');
  const partnerInput = seaNode('sea-partner');
  const goodInput = seaNode('sea-good');
  const units = seaNode('sea-units');
  const submit = seaNode('sea-submit');
  const embargo = seaNode('sea-embargo');
  const war = seaNode('sea-war');
  const estimate = seaNode('sea-estimate');
  const feedback = seaNode('sea-feedback');
  let state = initial.maritime;
  let diplomacy = initial.diplomacy;
  let view = 'fleet';
  let serial = 0;
  let pending = 0;
  let lastControl = '';
  let lastContracts = '';
  let yardQuotation, yardSignature, yardPreview;
  const yard = ['yard-fleet', 'yard-port', 'yard-action', 'yard-class'].map(seaNode);
  const colonyInput = seaNode('colony-region');
  const names = new Map(initial.definitions.provinces.map(row => [row.id, row.name]));

  const fleet = () => state.fleets.find(row => row.id === fleetInput.value);
  const zone = () => state.zones.find(row => row.id === zoneInput.value);
  const market = () => state.markets.find(row => row.id === partnerInput.value);

  function dispatch(type, details) {
    if (pending) return;
    pending = ++serial;
    feedback.textContent = '';
    send({ type, requestId: pending, ...details });
    renderMaritime();
  }

  function showControl() {
    const signature = JSON.stringify([state.zones, state.events]);
    if (signature === lastControl) return;
    lastControl = signature;
    seaNode('sea-control').replaceChildren(...state.zones.map(row => {
      const card = document.createElement('article');
      const control = !row.enemy && !row.own ? '交戦艦なし' : row.safe ? '自国の航行が可能' : row.own === row.enemy ? '制海権を争っています' : '敵の制海権';
      let ports = row.ports.filter(port => port.blocked).map(port => port.name);
      card.append(seaText('strong', row.name + ' · ' + control),
        seaText('p', '自国 ' + seaNumber(row.own) + '／敵 ' + seaNumber(row.enemy) + ' · ' +
          row.strongest.map(nation => nation.name + ' ' + seaNumber(nation.strength)).join('、')));
      if (ports.length) card.append(seaText('p', '封鎖中　' + ports.join('、')));
      return card;
    }));
    seaNode('sea-news').replaceChildren(...state.events.map(event => {
      const row = seaText('li', event.title);
      row.append(seaText('p', event.detail));
      return row;
    }));
  }

  function renderFleet() {
    seaOptions(fleetInput, state.fleets.map(row => [row.id, row.name + '（' + row.ships + '隻）']));
    const selected = fleet();
    renderHistoricArt(seaNode('sea-admiral-portrait'), selected?.admiralId, { label: selected?.admiral, miniature: true });
    const mission = missionInput.value;
    const transport = mission === 'transport';
    const refit = mission === 'refit';
    const oldZone = zoneInput.value;
    seaOptions(zoneInput, ((transport || refit) && selected ? state.zones.filter(row => row.id === selected.zone) : state.zones)
      .map(row => [row.id, row.name]));
    if (!oldZone && selected) zoneInput.value = selected.zone;
    const area = zone();
    const armies = state.armies.filter(row => area?.ports.some(port => port.id === row.provinceId));
    seaOptions(armyInput, armies.map(row => [row.id, row.name + ' · ' + row.portName]));
    const origin = armies.find(row => row.id === armyInput.value)?.provinceId;
    const ports = transport && state.transportPorts ? state.transportPorts.filter(port => port.id !== origin) :
      (area?.ports ?? []).filter(port => mission === 'blockade' ? port.hostile :
        (port.hostile || port.controller === state.player) && port.id !== origin);
    seaOptions(portInput, ports.map(row => [row.id, row.name]));
    seaNode('sea-port-row').hidden = mission !== 'blockade' && !transport;
    seaNode('sea-army-row').hidden = !transport;
    const selectedArea = state.zones.find(row => row.id === selected?.zone);
    const order = selected?.order;
    const missionStatus = !selected ? 'この国には操作できる艦隊がありません。' :
      selected.name + ' · ' + selectedArea.name + ' · ' + (state.tasks[selected.mission] ?? '待機') +
      (order?.kind === 'yard' ? ' · 工廠で修理中' : order ? ' · 残り ' + order.remaining + '時間' + (order.blocked ? ' · ' + order.blocked : '') : '');
    seaNode('sea-order').textContent = missionStatus;
    submit.textContent = order?.kind === 'transport' ? '輸送を中止' : transport ? '輸送を命令' : refit ? '艦隊を増強' : '任務を命令';
    const neededPort = mission === 'blockade' || transport;
    submit.disabled = Boolean(state.ended || pending || !selected || (order && order.kind !== 'transport') ||
      (!order && ((!refit && !selected.ships) || (neededPort && !portInput.value) || (transport && !armyInput.value))));
    estimate.textContent = order ? missionStatus : transport && selected ? '輸送定員 ' + seaNumber(selected.capacity ?? selected.ships * 850) + '人。' :
      refit ? '22,500 リーヴル、48時間で3隻を増強します。' :
      mission === 'blockade' ? '制海権を確保すると、敵港への入港と給養を妨げます。' :
      mission === 'escort' ? '商船の出港を守り、海上輸入の運賃を下げます。' : mission === 'raid' ? '敵の商船の出港を抑え、海外領の船団を襲います。' : '海域の制海権を確保します。';
    seaNode('sea-manifest').hidden = !selected?.hulls;
    if (selected?.hulls) {
      const classes = Object.entries(selected.hulls).filter(([, size]) => size)
        .map(([id, size]) => state.classes[id].name + ' ' + size).join('・');
      seaNode('sea-manifest').textContent = `${classes || '艦船なし'} ／ 乗員 ${seaNumber(selected.crew)}・船体 ${seaNumber(selected.integrity)}%・練度 ${seaNumber(selected.training)}%・士気 ${seaNumber(selected.navalMorale)}%・補給 ${seaNumber(selected.navalSupply)}%・艦内食料 ${selected.rationDays.toFixed(1)}日分${selected.admiral ? ' ／ 司令官 ' + selected.admiral : ''}`;
    }
    showControl();
  }

  function yardFields() {
    return { fleetId: yard[0].value, portId: yard[1].value, action: yard[2].value, shipClass: yard[3].value };
  }

  function renderYard() {
    seaOptions(yard[0], state.fleets.map(row => [row.id, row.name]));
    const target = state.fleets.find(row => row.id === yard[0].value);
    const area = state.zones.find(row => row.id === target?.zone);
    seaOptions(yard[1], (area?.ports ?? []).filter(row => row.controller === state.player).map(row => [row.id, row.name]));
    seaOptions(yard[3], Object.entries(state.classes).map(([id, row]) => [id, row.name]));
    seaNode('yard-class-row').hidden = yard[2].value === 'repair';
    const signature = JSON.stringify([yardFields(), state.treasury, target?.ships, target?.integrity, target?.order, state.yards]);
    if (!pending && signature !== yardSignature && target && yard[1].value) {
      yardQuotation = null;
      yardSignature = signature;
      yardPreview = ++serial;
      send({ type: 'yard-order', requestId: yardPreview, preview: true, ...yardFields() });
    }
    const quote = yardQuotation;
    seaNode('yard-quote').textContent = !yard[1].value ? '艦隊がいる海域に自国港が必要です。' : !quote ? '見積もりを確認中…' :
      quote.error || `${quote.days}日・${seaNumber(quote.cash)}リーヴル${quote.crew ? '・乗員 ' + seaNumber(quote.crew) + '人' : ''} ／ ${formatGoods(quote.materials)}`;
    seaNode('yard-projects').replaceChildren(...state.yards.slice(-15).reverse().map(row =>
      seaText('li', names.get(row.portId) + ' · ' + row.title + ' · ' + (row.completedAt !== null ? '完了' : row.blocked ? '中断中' : '残り' + row.remaining + '日'))));
    submit.textContent = yard[2].value === 'repair' ? '修理を開始' : '造船を開始';
    submit.disabled = Boolean(state.ended || pending || !yard[1].value || !quote || quote.error);
    estimate.textContent = '';
  }

  function formatGoods(goods) {
    return Object.entries(goods).map(([id, value]) => state.goods[id].name + ' ' + seaNumber(value)).join('・');
  }

  function renderColonies() {
    const colonies = state.colonies;
    seaOptions(colonyInput, colonies.rows.map(row => [row.id, row.name + ' · ' + row.port]));
    const area = colonies.rows.find(row => row.id === colonyInput.value);
    seaNode('colony-administration').textContent = area ? `${area.independent ? '独立' : !area.owned ? '支配を喪失' : area.bondage ? '奴隷制あり' : '奴隷制なし'} ／ 人口 ${seaNumber(area.population)}・自治 ${area.autonomy}%・不満 ${Math.round(area.unrest)}% ／ 現地税収 ${seaNumber(area.lastTax)}/日` : '統治する海外領がありません。';
    seaNode('colony-stock').textContent = area ? '現地在庫 ' + formatGoods(area.stocks) : '';
    const local = area?.local;
    seaNode('colony-local').textContent = local ? `${local.market === 'open' ? '現地市場を開放中' : '本国の通商独占'} ／ 現地国庫 ${seaNumber(area.treasury)}・行政と駐屯費 ${seaNumber(local.expense)}/日 ／ 穀物備蓄 ${seaNumber(local.food)}・物価 ${local.price}・不足 ${seaNumber(local.shortfall)} ／ 駐屯兵 ${seaNumber(local.garrison)}・独立要求 ${local.petition}%` : '';
    for (const button of panel.querySelectorAll('[data-colony-action]')) {
      const action = button.dataset.colonyAction;
      button.hidden = action === 'independence' && !area?.successor || action === 'market' && !local;
      button.disabled = Boolean(pending || state.ended || !area?.owned || area.independent ||
        (action === 'abolish' && !area.bondage) || (action === 'autonomy' && area.autonomy >= 75));
      if (action === 'auto' && area) button.textContent = area.auto ? '自動船団を停止' : '自動船団を開始';
      if (action === 'market' && local) button.textContent = local.market === 'open' ? '本国の通商独占を復活' : '現地市場を開放';
    }
    seaNode('colony-convoys').replaceChildren(...colonies.convoys.map(voyage => seaText('li',
      `${names.get(voyage.from)} → ${names.get(voyage.to)} · ${formatGoods(voyage.cargo)}${voyage.specie ? ' · 送金 ' + seaNumber(voyage.specie) : ''} · ${voyage.blocked ? '封鎖で待機' : '残り' + (voyage.days - voyage.elapsed) + '日'}`)));
    seaNode('colony-receipts').replaceChildren(...Object.entries(colonies.totals).map(([id, row]) => seaText('li',
      `${state.goods[id].name} · 到着 ${seaNumber(row.delivered)}・帰港 ${seaNumber(row.returned)}・喪失 ${seaNumber(row.lost)}`)));
    const money = colonies.remittances;
    seaNode('colony-remittances').textContent = money ? `送金累計 ／ 到着 ${seaNumber(money.delivered)}・帰港 ${seaNumber(money.returned)}・喪失 ${seaNumber(money.lost)} リーヴル` : '';
    estimate.textContent = '';
  }

  function showContracts() {
    const signature = JSON.stringify(state.contracts);
    if (signature === lastContracts) return;
    lastContracts = signature;
    seaNode('sea-contracts').replaceChildren(...(state.contracts.length ? state.contracts.map(contract => {
      const card = document.createElement('article');
      const spec = state.goods[contract.good];
      const last = contract.last;
      const result = !last ? '次の日次入荷を待っています。' : last.paid
        ? '入荷 ' + seaNumber(last.units) + '／支払 ' + seaNumber(last.cost) + ' リーヴル。' +
          (last.heldAtPort ? ' 通商破壊で出港見送り ' + seaNumber(last.heldAtPort) + '。' : '')
        : last.reason;
      const remove = seaText('button', '契約を解除');
      remove.type = 'button';
      remove.dataset.market = contract.countryId;
      remove.dataset.good = contract.good;
      card.append(seaText('strong', contract.countryName + ' · ' + spec.name + ' ' + seaNumber(contract.units) + '／日'), seaText('p', result), remove);
      return card;
    }) : [seaText('p', '現在の契約はありません。')]));
  }

  function setDefaultQuantity() {
    const spec = state.goods[goodInput.value];
    const existing = state.contracts.find(row => row.countryId === partnerInput.value && row.good === goodInput.value);
    units.value = existing?.units ?? spec.step;
  }

  function renderTrade() {
    seaOptions(goodInput, Object.entries(state.goods).map(([id, good]) => [id, good.name]));
    const prior = partnerInput.value;
    seaOptions(partnerInput, state.markets.map(row => [row.id, row.name]));
    if (prior !== partnerInput.value || !units.value) setDefaultQuantity();
    const good = goodInput.value;
    const spec = state.goods[good];
    units.min = 0;
    units.max = spec.max;
    units.step = spec.step;
    const seller = market();
    const quantity = units.valueAsNumber;
    const rate = seller?.prices[good];
    const expected = Math.floor(Math.max(0, quantity || 0) * (seller?.passage ?? 1));
    seaNode('sea-trade-route').textContent = seller ? (seller.route ? seller.route + ' · ' : '') + seller.reason : '交易できる隣国がありません。';
    estimate.textContent = rate == null ? seller?.reason ?? '' :
      '一日の見積もり ' + seaNumber(Math.ceil(expected * rate)) + ' リーヴル。国庫 ' + seaNumber(state.treasury) + '。';
    submit.textContent = quantity === 0 ? '輸入を停止' : '輸入契約を設定';
    submit.disabled = Boolean(state.ended || pending || !seller || !units.validity.valid || !Number.isSafeInteger(quantity));
    embargo.textContent = seller?.embargo ? '禁輸を解除' : '禁輸を発令';
    embargo.disabled = Boolean(state.ended || pending || !seller);
    const relation = diplomacy.countries.find(row => row.id === seller?.id);
    war.disabled = Boolean(state.ended || pending || !relation || relation.atWar || relation.truceDays);
    showContracts();
  }

  function renderMaritime() {
    seaNode('sea-fleet').hidden = view !== 'fleet';
    seaNode('sea-trade').hidden = view !== 'trade';
    seaNode('sea-yard').hidden = view !== 'yard';
    seaNode('sea-colonies').hidden = view !== 'colonies';
    for (const option of missionInput.options) {
      if (option.value === 'refit') option.hidden = Boolean(state.classes);
      if (option.value === 'raid') option.hidden = !state.classes;
    }
    for (const button of panel.querySelectorAll('[data-sea-view]')) button.setAttribute('aria-pressed', button.dataset.seaView === view);
    embargo.hidden = view !== 'trade';
    war.hidden = view !== 'trade';
    submit.hidden = view === 'colonies';
    if (view === 'fleet') renderFleet();
    else if (view === 'trade') renderTrade();
    else if (view === 'yard') renderYard();
    else renderColonies();
  }

  panel.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.seaView) {
      view = button.dataset.seaView;
      feedback.textContent = '';
      renderMaritime();
    } else if (button.dataset.market) {
      dispatch('trade-order', { action: 'contract', countryId: button.dataset.market, good: button.dataset.good, units: 0 });
    } else if (button.dataset.colonyAction) {
      const action = button.dataset.colonyAction;
      if (action === 'independence' && !window.confirm('この海外領の独立を承認しますか？')) return;
      if (action === 'abolish' && !window.confirm('4,500リーヴルを使い、奴隷制廃止を施行しますか？')) return;
      dispatch('colony-order', { action, colonyId: colonyInput.value });
    }
  });
  for (const control of [fleetInput, missionInput, zoneInput, armyInput, portInput, partnerInput, goodInput, units]) {
    control.addEventListener(control === units ? 'input' : 'change', () => {
      if (control === partnerInput || control === goodInput) setDefaultQuantity();
      if (control === fleetInput && fleet()) zoneInput.value = fleet().zone;
      feedback.textContent = '';
      renderMaritime();
    });
  }
  for (const control of [...yard, colonyInput]) control.addEventListener('change', renderMaritime);
  submit.addEventListener('click', () => {
    if (view === 'yard') {
      dispatch('yard-order', yardFields());
      return;
    }
    if (view === 'trade') {
      dispatch('trade-order', { action: 'contract', countryId: partnerInput.value, good: goodInput.value, units: units.valueAsNumber });
      return;
    }
    const selected = fleet();
    if (!selected) return;
    if (selected.order?.kind === 'transport') dispatch('fleet-cancel', { fleetId: selected.id });
    else if (missionInput.value === 'transport') dispatch('fleet-transport', { fleetId: selected.id, armyId: armyInput.value, portId: portInput.value });
    else dispatch('fleet-mission', { fleetId: selected.id, zoneId: zoneInput.value, mission: missionInput.value, portId: portInput.value });
  });
  embargo.addEventListener('click', () => dispatch('trade-order', { action: 'embargo', countryId: partnerInput.value }));
  war.addEventListener('click', () => {
    if (window.confirm(market().name + 'に宣戦しますか？ 二国間の通商が停止します。')) {
      dispatch('naval-war', { countryId: partnerInput.value });
    }
  });

  return {
    activate() {
      send({ type: 'pause' });
      panel.querySelector('[data-sea-view="yard"]').hidden = !state.classes;
      panel.querySelector('[data-sea-view="colonies"]').hidden = !state.colonies;
      renderMaritime();
    },
    update(message) {
      if (message.diplomacy) diplomacy = message.diplomacy;
      if (!message.maritime) return;
      state = message.maritime;
      if (message.type === 'maritime-result' && message.requestId === yardPreview) yardQuotation = message.result;
      if (message.type === 'maritime-result' && message.requestId === pending) {
        pending = 0;
        feedback.textContent = message.result.error ?? message.result.title;
      }
      if (!panel.hidden) renderMaritime();
    },
  };
}
