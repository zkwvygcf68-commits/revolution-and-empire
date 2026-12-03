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
    seaOptions(portInput, (area?.ports ?? []).filter(port => mission === 'blockade' ? port.hostile :
      (port.hostile || port.controller === state.player) && port.id !== origin).map(row => [row.id, row.name]));
    seaNode('sea-port-row').hidden = mission !== 'blockade' && !transport;
    seaNode('sea-army-row').hidden = !transport;
    const selectedArea = state.zones.find(row => row.id === selected?.zone);
    const order = selected?.order;
    const missionStatus = !selected ? 'この国には操作できる艦隊がありません。' :
      selected.name + ' · ' + selectedArea.name + ' · ' + state.tasks[selected.mission] +
      (order ? ' · 残り ' + order.remaining + '時間' + (order.blocked ? ' · ' + order.blocked : '') : '');
    seaNode('sea-order').textContent = missionStatus;
    submit.textContent = order?.kind === 'transport' ? '輸送を中止' : transport ? '輸送を命令' : refit ? '艦隊を増強' : '任務を命令';
    const neededPort = mission === 'blockade' || transport;
    submit.disabled = Boolean(state.ended || pending || !selected || (order && order.kind !== 'transport') ||
      (!order && ((!refit && !selected.ships) || (neededPort && !portInput.value) || (transport && !armyInput.value))));
    estimate.textContent = order ? missionStatus : transport && selected ? '輸送定員 ' + seaNumber(selected.ships * 850) + '人。' :
      refit ? '22,500 リーヴル、48時間で3隻を増強します。' :
      mission === 'blockade' ? '制海権を確保すると、敵港への入港と給養を妨げます。' :
      mission === 'escort' ? '海上輸入の運賃を下げ、制海権争いを支えます。' : '海域の制海権を確保します。';
    showControl();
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
        ? '入荷 ' + seaNumber(last.units) + '／支払 ' + seaNumber(last.cost) + ' リーヴル。'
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
    seaNode('sea-trade-route').textContent = seller ? (seller.route ? seller.route + ' · ' : '') + seller.reason : '交易できる隣国がありません。';
    estimate.textContent = rate == null ? seller?.reason ?? '' :
      '一日の見積もり ' + seaNumber(Math.ceil(Math.max(0, quantity || 0) * rate)) + ' リーヴル。国庫 ' + seaNumber(state.treasury) + '。';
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
    for (const button of panel.querySelectorAll('[data-sea-view]')) button.setAttribute('aria-pressed', button.dataset.seaView === view);
    embargo.hidden = view !== 'trade';
    war.hidden = view !== 'trade';
    if (view === 'fleet') renderFleet();
    else renderTrade();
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
  submit.addEventListener('click', () => {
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
      renderMaritime();
    },
    update(message) {
      if (message.diplomacy) diplomacy = message.diplomacy;
      if (!message.maritime) return;
      state = message.maritime;
      if (message.type === 'maritime-result' && message.requestId === pending) {
        pending = 0;
        feedback.textContent = message.result.error ?? message.result.title;
      }
      if (!panel.hidden) renderMaritime();
    },
  };
}
