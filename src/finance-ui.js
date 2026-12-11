const fiscalNode = id => document.getElementById(id);
const fiscalNumber = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 1 });
const fiscalDateLabel = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeZone: 'UTC' });
const fiscalStageNames = { sound: '平常', watch: '財政警戒', liquidity: '資金繰り危機', suspension: '支払い停止',
  negotiation: '債権者と交渉中', recovery: '財政再建中', insolvent: '国家破綻' };
const fiscalLabels = {
  army: '陸軍', navy: '海軍', administration: '行政', court: '宮廷', education: '教育', works: '公共事業',
  relief: '社会政策', colonial: '植民地行政', research: '研究開発', redemption: '公債償還準備', aid: '外交援助',
  storage: '備蓄維持', interest: '契約利払い',
};
const fiscalMeasures = {
  budget: ['歳出配分を変える', '行政費を下げると徴税効率が落ちます。軍事費は装備と練度、公共事業費は工事、償還準備は国債の元本返済に影響します。'],
  emergency: ['緊急予算を組む', '宮廷費、軍事費、公共事業費などを抑え、社会政策への配分を増やします。'],
  regular: ['標準予算に戻す', '各費目を基準の100%に戻します。'],
  equity: ['免税特権を見直す', '身分特権による免税を廃止します。制度費がかかり、正統性と既得権層の支持が下がります。'],
  reform: ['徴税機構を改革する', '赤字と正統性53以上が条件です。徴税効率が上がり、正統性が8下がります。'],
  demobilize: ['駐留部隊を復員させる', '維持費を減らし、兵員を民間人口と労働力に戻します。'],
  domestic: ['国内公債を発行する', '国内貯蓄から資金を調達し、利払いと返済の義務を負います。'],
  foreign: ['外国から借り入れる', '友好国の資金を借り入れます。元利金は相手国の国庫へ送られます。'],
  support: ['緊急財政支援を要請する', '余裕のある同盟国から資金を移します。外交関係・相手の準備資金・直近の支援を審査します。'],
  notes: ['紙幣を発行する', '紙幣で資金を得ます。通貨価値が下がり、物価が上がります。'],
  redeem: ['紙幣を回収する', '国庫を使って紙幣を回収し、通貨価値を回復させます。'],
  sell: ['国有財産を売却する', '有限の財産を住民や商人の資金で買い取ってもらいます。'],
  church: ['教会財産を国有化・売却する', '承認を得られる政府のもとで教会財産を売却します。正統性が低下します。'],
  delay: ['国内債務の支払いを延期する', '資金難の間、60日の猶予を設けます。当面の未払いを繰り越し、信用が下がります。'],
  negotiate: ['債権者と交渉する', '合意まで28日以上かかります。基礎収支を黒字にする経路を作る必要があります。'],
  restructure: ['債務を再編する', '未払いを元本に繰り入れ、国内の利率を見直して国内外の返済期限を延ばします。'],
};

function fiscalEntries(target, entries) {
  target.replaceChildren(...entries.flatMap(([label, value]) => ['dt', 'dd'].map((tag, i) => {
    const item = document.createElement(tag);
    item.textContent = i ? String(value) : label;
    return item;
  })));
}

export function mountFiscalPanel(initial, send) {
  const panel = fiscalNode('fiscal-panel');
  if (!initial.economy.fiscal) return null;
  panel.hidden = false;
  const action = fiscalNode('fiscal-action');
  const category = fiscalNode('fiscal-category');
  const rate = fiscalNode('fiscal-rate');
  const amount = fiscalNode('fiscal-amount');
  const partner = fiscalNode('fiscal-partner');
  const army = fiscalNode('fiscal-army');
  const feedback = fiscalNode('fiscal-feedback');
  const apply = fiscalNode('fiscal-apply');
  const detail = fiscalNode('fiscal-details');
  let fiscal = initial.economy.fiscal;
  let next = 0;
  let latest;
  let quoted;
  let armySignature;
  const format = number => Number.isFinite(number) ? fiscalNumber.format(number) : '—';
  const percent = number => Number.isFinite(number) ? format(number * 100) + '%' : '—';
  const date = day => day == null ? '—' : fiscalDateLabel.format(day * 86400000);
  const wantsAmount = new Set(['domestic', 'foreign', 'support', 'notes', 'redeem', 'sell', 'church']);
  action.replaceChildren(...Object.entries(fiscalMeasures).map(([id, [label]]) => new Option(label, id)));
  category.replaceChildren(...Object.entries(fiscalLabels).filter(([id]) => id !== 'interest').map(([id, label]) => new Option(label, id)));
  partner.replaceChildren(...initial.definitions.countries.filter(row => !row.id.startsWith('rev') &&
    row.id !== initial.definitions.scenario.playerCountryId).map(row => new Option(row.short, row.id)));

  function armyOptions(armies) {
    if (!armies) return;
    const troops = armies.filter(row => row.player && row.soldiers > 0);
    const signature = troops.map(row => row.id).join('|');
    if (signature === armySignature) return;
    armySignature = signature;
    const selected = army.value;
    army.replaceChildren(...troops.map(row => new Option(row.name, row.id)));
    if ([...army.options].some(option => option.value === selected)) army.value = selected;
  }
  armyOptions(initial.armies);

  function draw() {
    fiscalNode('fiscal-status').textContent = fiscalStageNames[fiscal.stage] + '　累積未払い ' + format(fiscal.arrears) + ' リーヴル';
    fiscalEntries(fiscalNode('fiscal-overview'), [
      ['国家債務', format(fiscal.debt)], ['債務 / 年間経常歳入', percent(fiscal.debtRatio)],
      ['利払い / 歳入', percent(fiscal.interestBurden)], ['通貨価値指数', format(fiscal.currency * 100)],
      ['紙幣残高', format(fiscal.notes)], ['歳入 / 日', format(fiscal.revenue)], ['歳出 / 日', format(fiscal.spending)],
      ['収支 / 日', format(fiscal.net)], ['貿易収支 / 日', format(fiscal.trade)], ['国内生産 / 日', format(fiscal.gdp)],
      ['一人当たり年換算生産', format(fiscal.outputPerPerson)], ['失業率', percent(fiscal.unemployment)],
      ['民間投資累計', format(fiscal.privateInvestments)], ['生活水準指数', format(fiscal.life)],
      ['国有財産の残高', format(fiscal.landSales)], ['教会財産の評価額', format(fiscal.churchAssets)],
    ]);
    fiscalEntries(fiscalNode('fiscal-spending'), Object.entries(fiscalLabels).map(([key, label]) => {
      const entry = fiscal.settled[key];
      const target = fiscal.effectiveBudgets?.[key] ?? fiscal.budgets[key] ?? 100;
      const amount = entry ? format(entry.paid) + ' / ' + format(entry.due) : '—';
      const late = fiscal.arrearsByCategory[key];
      return [label, amount + (key !== 'interest' ? ' ・ ' + target + '%' : '') + (late ? '　未払い ' + format(late) : '')];
    }));
    fiscalNode('fiscal-creditors').replaceChildren(...[
      `国内　${format(fiscal.domestic)}　年率${format(fiscal.domesticCoupon / 10)}%　期限 ${date(fiscal.maturity)}`,
      ...fiscal.foreign.map(row => `${row.name}　${format(row.principal)}　年率${format(row.coupon / 10)}%　期限 ${date(row.maturity)}`),
      ...(fiscal.grace == null ? [] : ['国内支払猶予　' + date(fiscal.grace)]),
    ].map(text => {
      const li = document.createElement('li');
      li.textContent = text;
      return li;
    }));
  }

  function invalidate() {
    quoted = null;
    apply.disabled = true;
    feedback.textContent = '';
    const selected = action.value;
    fiscalNode('fiscal-budget-input').hidden = selected !== 'budget';
    fiscalNode('fiscal-rate-input').hidden = selected !== 'budget';
    fiscalNode('fiscal-amount-input').hidden = !wantsAmount.has(selected);
    amount.disabled = !wantsAmount.has(selected);
    fiscalNode('fiscal-partner-input').hidden = !['foreign', 'support'].includes(selected);
    fiscalNode('fiscal-army-input').hidden = selected !== 'demobilize';
    rate.value = String(fiscal.budgets[category.value] ?? 100);
    fiscalNode('fiscal-guidance').textContent = fiscalMeasures[selected][1];
  }

  function order() {
    const selected = action.value;
    if (selected === 'budget') return { type: 'budget-plan', category: category.value, rate: Number(rate.value) };
    if (selected === 'emergency' || selected === 'regular') return { type: 'budget-plan', action: selected };
    if (selected === 'equity') return { type: 'fiscal-equity' };
    if (selected === 'reform') return { type: 'fiscal-reform' };
    if (selected === 'demobilize') return { type: 'fiscal-demobilize', armyId: army.value };
    return { type: 'fiscal-debt', action: selected, amount: amount.valueAsNumber, target: partner.value };
  }

  const form = fiscalNode('fiscal-form');
  for (const picker of [action, category]) picker.addEventListener('change', invalidate);
  for (const input of [rate, amount, partner, army]) input.addEventListener('input', () => {
    quoted = null;
    apply.disabled = true;
    feedback.textContent = '';
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const intent = order();
    const requestId = 'finance-' + ++next;
    latest = { requestId, intent };
    apply.disabled = true;
    send({ type: 'finance-order', preview: true, requestId, order: intent });
  });
  apply.addEventListener('click', () => {
    if (!quoted || JSON.stringify(quoted) !== JSON.stringify(order())) return;
    apply.disabled = true;
    send({ type: 'finance-order', requestId: latest.requestId, order: quoted });
    quoted = null;
  });
  panel.addEventListener('toggle', () => { if (panel.open) draw(); });
  detail.addEventListener('toggle', () => { if (detail.open) send({ type: 'finance-statistics' }); });
  invalidate();
  return { update(data) {
    fiscal = data.economy?.fiscal ?? fiscal;
    armyOptions(data.armies);
    if (panel.open && data.economy?.fiscal) draw();
    if (data.type === 'finance-statistics') {
      fiscalEntries(fiscalNode('fiscal-groups'), data.fiscal.groups.map(row => [row.name, format(row.living) + ' / 100']));
      fiscalEntries(fiscalNode('fiscal-output'), data.fiscal.production.map(row => [row.name, format(row.value) + ' リーヴル / 日']));
    }
    if (!latest || data.requestId !== latest.requestId || !['finance-result', 'governance-denied'].includes(data.type)) return;
    const result = data.result;
    if (result.error) {
      feedback.textContent = result.error;
      return;
    }
    if (!data.preview) {
      feedback.textContent = result.title ?? '実行しました。';
      return;
    }
    if (JSON.stringify(latest.intent) !== JSON.stringify(order())) return;
    const lines = [
      result.amount ? '取引額 ' + format(result.amount) : '', result.cashCost ? '国庫支出 ' + format(result.cashCost) : '',
      result.coupon ? '年利 ' + format(result.coupon / 10) + '%' : '', result.maturity ? '期限 ' + date(result.maturity) : '',
      result.review ? '合意審査 ' + date(result.review) : '', result.capitalized ? '元本に繰り入れる未払い ' + format(result.capitalized) : '',
      result.spendingChange ? '人員・税収を固定した日次歳出の変化 ' + format(result.spendingChange) : '',
      result.change ? '日次税収の見込増 ' + format(result.change) : '', result.legitimacy ? '正統性 ' + format(result.legitimacy) : '',
      result.soldiers ? '復員 ' + format(result.soldiers) + '人・日次維持費の軽減見込 ' + format(result.saving) : '',
      result.currencyLoss ? '通貨価値指数の低下 ' + format(result.currencyLoss * 100) : '',
    ].filter(Boolean);
    feedback.textContent = lines.join(' ／ ') || '実行条件を満たしています。';
    quoted = latest.intent;
    apply.disabled = false;
  } };
}
