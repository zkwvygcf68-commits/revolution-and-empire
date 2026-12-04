const byId = id => document.getElementById(id);
const numbers = new Intl.NumberFormat('ja-JP');
const count = (value, unit) => `${numbers.format(value)} ${unit}`;
const livres = value => count(value, 'リーヴル');
const kg = value => count(value, 'kg');
const boxes = value => count(value, '箱');
const people = value => count(value, '人');
const days = value => count(value, '日');
const signed = (value, formatter) => `${value > 0 ? '+' : ''}${formatter(value)}`;

function reportRows(rows, container, table) {
  const elements = rows.map(([label, ...values]) => {
    const row = document.createElement(table ? 'tr' : 'div');
    const title = document.createElement(table ? 'th' : 'dt');
    if (table) title.scope = 'row';
    title.textContent = label;
    row.append(title);
    for (const entry of values) {
      const value = document.createElement(table ? 'td' : 'dd');
      if (typeof entry === 'string') {
        value.textContent = entry;
      } else {
        value.textContent = entry.text;
        value.classList.toggle('negative', entry.negative);
      }
      row.append(value);
    }
    return row;
  });
  container.replaceChildren(...elements);
}

function balance(value, formatter) {
  return { text: signed(value, formatter), negative: value < 0 };
}

function showIndustry(industry) {
  const details = byId('industry-market');
  details.hidden = !industry;
  if (!industry) return;
  const input = byId('industry-region');
  const previous = input.value;
  const signature = industry.regions.map(region => region.id).join('|');
  if (input.dataset.regions !== signature) {
    input.replaceChildren(new Option('国内市場', ''), ...industry.regions.map(region => new Option(region.name, region.id)));
    if ([...input.options].some(option => option.value === previous)) input.value = previous;
    input.dataset.regions = signature;
  }
  const render = () => {
    const region = industry.regions.find(row => row.id === input.value);
    const activity = industry.activity;
    byId('industry-access').textContent = region ? '市場アクセス ' + region.access + '%。国の在庫で調達し、地域指数に輸送負担を反映します。' :
      '価格指数の基準は100です。';
    byId('industry-income').textContent = '就業 ' + numbers.format(activity?.employed ?? 0) + '・未就業 ' +
      numbers.format(activity?.unemployment ?? 0) + '・産業賃金 ' + livres(activity?.wages ?? 0) +
      '・家計資金 ' + livres(industry.householdFunds) + '・事業資金 ' + livres(industry.businessFunds) +
      '・累計民間建設 ' + livres(industry.privateInvestments);
    const table = byId('industry-goods');
    table.replaceChildren(...Object.entries(industry.goods).map(([id, good]) => {
      const row = document.createElement('tr');
      const ledger = industry.inventories[id];
      const shortage = ledger ? Math.max(0, ledger.demand - ledger.used) : 0;
      const values = [good.name, region?.prices[id] ?? industry.market[id], numbers.format(industry.stocks[id]),
        ledger ? numbers.format(ledger.produced) + ' / ' + numbers.format(shortage) : '—'];
      for (const [index, value] of values.entries()) {
        const cell = document.createElement(index ? 'td' : 'th');
        if (!index) cell.scope = 'row';
        cell.textContent = String(value);
        row.append(cell);
      }
      return row;
    }));
    const sites = (activity?.sites ?? []).filter(site => (!region || site.provinceId === region.id));
    const places = new Map(industry.regions.map(row => [row.id, row.name]));
    byId('industry-sites').replaceChildren(...sites.map(site => {
      const row = document.createElement('li');
      const list = data => Object.entries(data).map(([id, amount]) => industry.goods[id].name + ' ' + numbers.format(amount)).join('・');
      row.textContent = (places.get(site.provinceId) ?? site.provinceId) + '　' + site.name + (site.private ? '・民間' : '') +
        '　稼働 ' + site.operation + '%、雇用 ' + numbers.format(site.workers) + ' / ' + numbers.format(site.jobs) +
        (site.bottleneck ? '、不足要因 ' + site.bottleneck : '');
      const detail = document.createElement('p');
      detail.textContent = (Object.keys(site.inputs).length ? '投入 ' + list(site.inputs) + ' ／ ' : '') + '産出 ' + list(site.outputs);
      row.append(detail);
      return row;
    }));
  };
  input.onchange = render;
  if (details.open) render();
  details.ontoggle = () => { if (details.open) render(); };
}

function overview(view) {
  const { account, flows, distribution, price, finance } = view;
  showIndustry(view.industry);
  const treasury = byId('econ-treasury');
  treasury.textContent = livres(account.treasury);
  treasury.classList.toggle('negative', account.treasury < 0);
  byId('econ-food').textContent = kg(account.food);
  byId('econ-equipment').textContent = boxes(account.equipment);
  byId('econ-price').textContent = numbers.format(price);
  reportRows([
    ['民間労働力', people(account.civilianWorkers)],
    ['税収', livres(flows.tax)],
    ...(flows.warTaxRevenue ? [['戦時増税による増収', balance(flows.warTaxRevenue, livres)]] : []),
    ...(flows.treatyTax ? [['割譲による税収の増減', balance(flows.treatyTax, livres)]] : []),
    ['施設収入', livres(flows.buildingRevenue)],
    ...(finance ? [
      ['行政費・宮廷費', livres(flows.administrative + flows.court)],
      ['公共事業・保管費', livres(flows.publicWorks + flows.storage)],
      ['民間所得 / 日', livres(flows.income)],
      ['民間資本', livres(finance.capital)],
      ['国家債務', livres(finance.debt)],
      ['利払い / 日', livres(flows.interest)],
      ...(flows.reformExpense ? [['技術・制度への支出', livres(flows.reformExpense)]] : []),
      ['国家信用', `${finance.credit}/100`],
      ['通貨価値指数', String(finance.currency)],
      ['徴税効率', `${Math.round(flows.collection * 100)}%`],
      ['公債発行・償還', `${livres(flows.borrowing)} / ${livres(flows.repayment)}`],
      ['投資支出', livres(flows.investment)],
      ...(flows.aidIn || flows.aidOut ? [['同盟支援の受取・支出', livres(flows.aidIn) + ' / ' + livres(flows.aidOut)]] : []),
      ['未払い・債務整理回数', `${livres(flows.unpaid)} / ${finance.defaults}`],
    ] : []),
    ['軍の維持費', livres(flows.upkeep)],
    ...(flows.navalUpkeep ? [['海軍の維持費', livres(flows.navalUpkeep)]] : []),
    ...(view.importCost ? [['前回の輸入費', livres(view.importCost)]] : []),
    ['国庫の増減', balance(flows.net, livres)],
    ['食料生産', kg(flows.foodProduced)],
    ...(flows.farmOutput ? [['うち農場', kg(flows.farmOutput)]] : []),
    ...(flows.subsistence ? [['うち占領地の住民が自家消費', kg(flows.subsistence)]] : []),
    ['民間の食料需要', kg(flows.civilianFood)],
    ['軍の食料需要', kg(flows.armyFood)],
    ['食料の過不足', balance(flows.foodNet, kg)],
    ['軍需品生産', boxes(flows.equipmentProduced)],
    ...(flows.factoryOutput ? [['うち軍需工場', boxes(flows.factoryOutput)]] : []),
    ['軍需品需要', boxes(flows.equipmentUsed)],
    ['軍需品の過不足', balance(flows.equipmentNet, boxes)],
    ['鉱石生産', count(flows.oreProduced, '単位')],
    ['鉱石備蓄', count(account.ore, '単位')],
    ...(finance?.inventories.food ? [
      ['食料の保管容量', kg(finance.inventories.food.capacity)],
      ['食料の腐敗・廃棄 / 日', kg(finance.inventories.food.spoilage + finance.inventories.food.discarded)],
    ] : []),
  ], byId('econ-ledger'), false);
  const shortage = byId('econ-shortage');
  const shortages = [
    distribution.civilianFoodShortage && `民間の食料 ${kg(distribution.civilianFoodShortage)}`,
    distribution.armyFoodShortage && `軍の食料 ${kg(distribution.armyFoodShortage)}`,
    distribution.equipmentShortage && `軍需品 ${boxes(distribution.equipmentShortage)}`,
  ].filter(Boolean);
  shortage.hidden = !shortages.length;
  shortage.textContent = shortages.length ? `直近の不足　${shortages.join('・')}` : '';
}

function showComparison(quote) {
  const { before, after, armyMorale, morale } = quote;
  const flow = (key, formatter) => [formatter(before.flows[key]), formatter(after.flows[key])];
  const dailyBalance = (key, formatter) => [balance(before.flows[key], formatter), balance(after.flows[key], formatter)];
  const impact = (key, formatter) => ({
    text: `${signed(before.flows[key], formatter)} → ${signed(after.flows[key], formatter)}`,
    negative: after.flows[key] < 0,
  });
  reportRows([
    ['国庫 / 日', impact('net', livres)],
    ['食料 / 日', impact('foodNet', kg)],
  ], byId('levy-quick'), false);
  reportRows([
    ['配属先の士気', `${Math.round(armyMorale)}%`, `${Math.round(morale)}%`],
    ['税収 / 日', ...flow('tax', livres)],
    ['軍の維持費 / 日', ...flow('upkeep', livres)],
    ['国庫の増減 / 日', ...dailyBalance('net', livres)],
    ['食料生産 / 日', ...flow('foodProduced', kg)],
    ['食料の過不足 / 日', ...dailyBalance('foodNet', kg)],
    ['軍需品生産 / 日', ...flow('equipmentProduced', boxes)],
    ['軍需品の過不足 / 日', ...dailyBalance('equipmentNet', boxes)],
    ['7日後の国庫', livres(before.treasury), livres(after.treasury)],
    ['7日後の食料備蓄', kg(before.food), kg(after.food)],
    ['7日後の軍需品備蓄', boxes(before.equipment), boxes(after.equipment)],
    ['7日後の食料価格指数', numbers.format(before.price), numbers.format(after.price)],
    ['7日間で物資が不足する日', days(before.shortageDays), days(after.shortageDays)],
  ], byId('levy-rows'), true);
}

export function createEconomyPanel({ economy, armies, time, politics }, send) {
  const panel = byId('economy-panel');
  const picker = byId('levy-army');
  const quantity = byId('levy-size');
  const confirm = byId('confirm-levy');
  const feedback = byId('levy-feedback');
  let view = economy;
  let troops = armies;
  let currentTime = time;
  let draftRemaining = politics?.draftRemaining;
  let quote;
  let sequence = 0;
  let previewId = 0;
  let orderId = 0;
  let forecastKey;

  quantity.min = view.levy.step;
  quantity.step = view.levy.step;
  quantity.max = view.levy.maxPerOrder;
  quantity.value = view.levy.defaultSize;
  function refreshArmies() {
    const candidates = troops.filter(row => row.player && row.soldiers);
    const signature = candidates.map(army => army.id).join('|');
    if (picker.dataset.signature === signature) return;
    const selected = picker.value;
    picker.replaceChildren(...candidates.map(army => new Option(army.name, army.id)));
    picker.dataset.signature = signature;
    if (candidates.some(army => army.id === selected)) picker.value = selected;
  }
  refreshArmies();

  function refreshOverview() {
    overview(view);
  }

  function showQuote(result) {
    quote = result;
    confirm.disabled = Boolean(!quote || quote.error || quote.politicalError || orderId);
    picker.disabled = orderId !== 0;
    quantity.disabled = orderId !== 0;
    const valid = Boolean(result && !result.error);
    const input = quantity.valueAsNumber;
    byId('levy-impact').textContent = valid
      ? `兵数 +${people(input)}　民間労働力 −${people(input)}`
      : '';
    byId('levy-cost').textContent = result?.cashCost
      ? `一時費用　${livres(result.cashCost)}・軍需品 ${boxes(result.equipmentCost)}`
      : '';
    const validation = byId('levy-validation');
    validation.textContent = result?.error || result?.politicalError || '';
    validation.hidden = !validation.textContent;
    byId('levy-authorization').textContent = draftRemaining === undefined ? '' : `承認済みの徴兵枠 ${people(draftRemaining)}`;
    byId('levy-politics').hidden = currentTime.ended || draftRemaining === undefined || !(input > draftRemaining);
    byId('levy-comparison').hidden = !valid;
    if (valid) showComparison(result);
  }

  function decisionKey() {
    const option = troops.find(row => row.id === picker.value);
    return `${picker.value}|${view.revision}|${view.soldiers}|${option?.provinceId}|${Boolean(option?.order)}|${option?.battleId}|${Boolean(currentTime.ended)}|${draftRemaining}`;
  }

  function requestPreview() {
    if (orderId) return;
    forecastKey = decisionKey();
    previewId = ++sequence;
    confirm.disabled = true;
    send({ type: 'preview-levy', requestId: previewId, armyId: picker.value, amount: quantity.valueAsNumber });
  }

  function changeDecision() {
    feedback.textContent = '';
    showQuote(null);
    requestPreview();
  }

  function activate() {
    send({ type: 'pause' });
    refreshOverview();
    changeDecision();
  }
  picker.addEventListener('change', changeDecision);
  quantity.addEventListener('input', changeDecision);
  confirm.addEventListener('click', () => {
    if (!quote || quote.error || orderId || confirm.disabled) return;
    orderId = ++sequence;
    send({ type: 'issue-levy', requestId: orderId, armyId: picker.value, amount: quantity.valueAsNumber,
      revision: quote.revision, soldiers: quote.soldiers });
    showQuote(quote);
  });

  function update(message) {
    const newNumbers = message.economy && (view.revision !== message.economy.revision || view.soldiers !== message.economy.soldiers);
    view = message.economy ?? view;
    if (message.armies) {
      troops = message.armies;
      refreshArmies();
    }
    currentTime = message.time ?? currentTime;
    draftRemaining = message.politics?.draftRemaining ?? draftRemaining;
    if (message.type === 'economy-result' && message.requestId === orderId) {
      orderId = 0;
      if (panel.hidden) return;
      const result = message.result;
      feedback.textContent = result.error ?? `${result.armyName}に ${people(result.amount)}を配属しました。`;
      refreshOverview();
      showQuote(null);
      requestPreview();
    }
    if (panel.hidden) return;
    if (message.type === 'economy-preview' && message.requestId === previewId && !orderId) {
      showQuote(message.result);
    }
    if (message.type === 'tick' || message.type === 'military-result' || message.type === 'politics-result' || message.type === 'finance-result') {
      if (newNumbers) refreshOverview();
      if (forecastKey !== decisionKey()) requestPreview();
    }
  }
  return { activate, update };
}
