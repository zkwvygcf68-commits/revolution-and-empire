const dashNode = id => document.getElementById(id);
const dashNumber = new Intl.NumberFormat('ja-JP');
const dashDate = new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC' });
const dashValue = value => Number.isFinite(value) ? dashNumber.format(value) : '—';
const dashDifficulties = { assisted: '入門', standard: '標準', veteran: '熟練' };
const dashTiers = { exact: '確認済み', estimated: '推定範囲', public: '公開記録' };
const dashBudgetNames = { army: '陸軍', navy: '海軍', works: '公共事業', storage: '備蓄', education: '教育', relief: '救済', aid: '同盟支援', colonial: '海外行政' };
const dashMethods = { output: '日次の生産推計を365倍した値です。', perPerson: '年換算の生産推計を人口で割った値です。',
  trade: '直近の輸出入取引額の合計です。', prestige: '防衛同盟4点、独立保障2点、保護国3点の合計です。',
  population: '民間人口と現役陸軍の合計です。', colonies: '港を実効支配している海外行政区の数です。' };

function dashboardText(tag, content) {
  const node = document.createElement(tag);
  node.textContent = content;
  return node;
}

function dashboardRow(...data) {
  const row = document.createElement('tr');
  const heading = dashboardText('th', data[0]);
  heading.scope = 'row';
  row.append(heading, ...data.slice(1).map(value => dashboardText('td', value)));
  return row;
}

export function renderCampaignAssessment(container, review) {
  container.hidden = !review;
  if (!review) return;
  const label = review.complete ? '全期間' : review.from !== null ? dashDate.format(review.from) + '以降' : '終局時点';
  const title = dashboardText('h3', review.name + 'の終局評価');
  const summary = dashboardText('p', `${review.score} / 100　${label}・難易度 ${dashDifficulties[review.difficulty]}`);
  const goal = dashboardText('p', review.goal + '　' + (review.from === null ? '評価資料不足' : review.goalMet ? '達成' : '未達成'));
  const list = document.createElement('table');
  list.className = 'campaign-table';
  const head = list.createTHead().insertRow();
  for (const value of ['評価軸', '基準 → 終局', '得点']) {
    const cell = dashboardText('th', value);
    cell.scope = 'col';
    head.append(cell);
  }
  list.createTBody().append(...review.factors.map(row => dashboardRow(row.label,
    row.metric ? dashValue(row.before) + ' → ' + dashValue(row.after) : '—', dashValue(row.score))));
  container.replaceChildren(title, summary, goal, ...(review.programme?.selected ? [dashboardText('p', '採択した進路　' + review.programme.selected)] : []), list);
}

const disclosedText = entry => entry?.value !== undefined ? dashValue(entry.value) : entry ? `${dashValue(entry.from)}〜${dashValue(entry.to)}` : '未確認';

export function mountWorldDashboard(send, currentNation) {
  const metric = dashNode('world-metric');
  const year = dashNode('world-metric-year');
  const axis = dashNode('cabinet-axis');
  const canvas = dashNode('world-series');
  const intelligence = dashNode('world-intelligence-order');
  let policies = [];
  let stats;
  let requestId = 0;
  let rankingRequest = 0;
  let pending = false;

  function requestStats() {
    rankingRequest = ++requestId;
    send({ type: 'world-statistics', requestId: rankingRequest, metric: metric.value, at: year.value ? Number(year.value) : null, focus: currentNation() });
  }

  function drawTrend() {
    if (!stats || dashNode('world-ranking-panel').hidden) return;
    const points = stats.series.map(row => ({ ...row, low: row.value?.value ?? row.value?.from, high: row.value?.value ?? row.value?.to }))
      .filter(row => Number.isFinite(row.low) && Number.isFinite(row.high));
    canvas.hidden = points.length < 2;
    dashNode('world-series-note').textContent = points.length < 2 ? '比較できる観測値がまだありません。' :
      `${dashDate.format(points[0].at)}〜${dashDate.format(points.at(-1).at)}　${points.length}件の観測`;
    if (points.length < 2) return;
    const width = Math.max(180, Math.floor(canvas.getBoundingClientRect().width));
    const height = 128;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    canvas.setAttribute('aria-label', stats.metrics[stats.key] + 'の年次推移');
    const low = Math.min(...points.map(row => row.low));
    const high = Math.max(...points.map(row => row.high));
    const px = at => 10 + (at - points[0].at) / (points.at(-1).at - points[0].at) * (width - 20);
    const py = value => high === low ? height / 2 : height - 12 - (value - low) / (high - low) * (height - 24);
    ctx.strokeStyle = '#ddb679';
    ctx.fillStyle = '#ddb67936';
    ctx.beginPath();
    for (const row of points) ctx.lineTo(px(row.at), py(row.high));
    for (const row of [...points].reverse()) ctx.lineTo(px(row.at), py(row.low));
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    points.forEach(row => ctx.lineTo(px(row.at), py((row.low + row.high) / 2)));
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  function showStats() {
    if (!metric.options.length) metric.replaceChildren(...Object.entries(stats.metrics).map(([key, title]) => new Option(title, key)));
    metric.value = stats.key;
    year.replaceChildren(new Option('現在', ''), ...stats.years.slice().reverse().map(stamp => new Option(dashDate.format(stamp), String(stamp))));
    year.value = stats.selected === null ? '' : String(stats.selected);
    dashNode('world-metric-title').textContent = stats.metrics[stats.key];
    dashNode('world-ranking-method').textContent = stats.key.startsWith('annual') ?
      '暦年の決済累計です。年の途中と旧セーブの復帰初年度は記録できた日までを集計します。' :
      dashMethods[stats.key] ?? '自国と観戦では確定値、他国には入手できる資料を表示します。';
    dashNode('world-ranks').replaceChildren(...stats.rows.map(row => dashboardRow(row.name, disclosedText(row.value), row.value ? dashTiers[row.tier] : '資料なし')));
    dashNode('world-series-label').textContent = '年次推移　' + (stats.candidates.find(row => row.id === stats.country)?.name ?? '');
    intelligence.hidden = !stats.intelligence;
    intelligence.disabled = !stats.intelligence?.cost;
    intelligence.textContent = stats.intelligence?.cost ? `外交調査を依頼　${dashValue(stats.intelligence.cost)}リーヴル・${stats.intelligence.days}日` : '外交調査';
    if (stats.intelligence?.error || !stats.intelligence) dashNode('world-intelligence-feedback').textContent = stats.intelligence?.error ?? '';
    dashNode('world-series-rows').replaceChildren(...stats.series.slice().reverse().map(row => dashboardRow(dashDate.format(row.at), disclosedText(row.value))));
    renderCampaignAssessment(dashNode('world-end-assessment'), stats.review);
    requestAnimationFrame(drawTrend);
  }

  function showPolicies() {
    if (!axis.options.length) axis.replaceChildren(...policies.map(row => new Option(row.name, row.axis)));
    const group = policies.find(row => row.axis === axis.value);
    if (!group) return;
    const applyPolicy = (choice, label, quote, emergency = false) => {
      const button = dashboardText('button', label);
      button.type = 'button';
      button.disabled = pending || Boolean(quote.error);
      button.addEventListener('click', () => {
        pending = true;
        showPolicies();
        send({ type: 'cabinet-policy', axis: group.axis, choice, emergency });
      });
      return button;
    };
    const cards = group.options.map(option => {
      const card = document.createElement('article');
      const active = group.active === option.choice;
      card.append(dashboardText('h4', option.name + (active ? '（採択済み）' : '')), dashboardText('p', option.effect));
      if (active && group.current) {
        card.append(dashboardText('p', group.current.progress < group.current.duration ?
          `導入中 ${group.current.progress} / ${group.current.duration}日` : '施行済み'));
      }
      if (option.support != null) card.append(dashboardText('p', `支持 ${option.support} / 必要 ${option.required}議席相当`));
      if (option.error) card.append(dashboardText('p', option.error));
      else {
        const summary = Object.entries(option.rates).map(([key, amount]) => `${dashBudgetNames[key]} ${amount}%`).join('・');
        card.append(dashboardText('p', [`導入 ${option.duration}日`, option.cost ? '国庫支出 ' + dashValue(option.cost) : '', summary,
          option.spendingChange ? `日次歳出の見積り ${option.spendingChange > 0 ? '+' : ''}${dashValue(option.spendingChange)}` : ''].filter(Boolean).join(' ／ ')));
      }
      card.append(applyPolicy(option.choice, option.name, option));
      if (option.emergency && !option.emergency.error) {
        card.append(dashboardText('p', `非常措置 ${option.emergency.duration}日 ／ 正統性 −5 ／ 国庫支出 ${dashValue(option.emergency.cost)}`),
          applyPolicy(option.choice, '非常措置で採択', option.emergency, true));
      }
      return card;
    });
    if (group.withdrawal) cards.push(applyPolicy(null, '政策を撤回', group.withdrawal));
    if (group.current?.choice === null && group.current.progress < group.current.duration) {
      cards.unshift(dashboardText('p', `撤回中 ${group.current.progress} / ${group.current.duration}日`));
    }
    dashNode('cabinet-choices').replaceChildren(...cards);
  }

  for (const node of [metric, year]) node.addEventListener('change', requestStats);
  dashNode('world-ranking-refresh').addEventListener('click', requestStats);
  intelligence.addEventListener('click', () => {
    intelligence.disabled = true;
    send({ type: 'world-intelligence', country: stats.country });
  });
  axis.addEventListener('change', showPolicies);
  window.addEventListener('resize', drawTrend);
  return {
    requestStats,
    requestPolicies: () => send({ type: 'cabinet-policies' }),
    update(data) {
      if (data.type === 'world-statistics' && (!data.requestId || data.requestId === rankingRequest)) {
        stats = data.view;
        showStats();
      }
      if (data.type === 'world-intelligence') {
        dashNode('world-intelligence-feedback').textContent = data.result.error ?? data.result.title;
        requestStats();
      }
      if (data.type === 'cabinet-policies') {
        pending = false;
        policies = data.policies;
        if (data.result) dashNode('cabinet-feedback').textContent = data.result.error || data.result.title + '。移行を開始しました。';
        showPolicies();
      }
    },
  };
}
