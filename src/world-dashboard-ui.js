const dashNode = id => document.getElementById(id);
const dashNumber = new Intl.NumberFormat('ja-JP');
const dashDate = new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC' });
const dashValue = value => Number.isFinite(value) ? dashNumber.format(value) : '—';
const dashDifficulties = { assisted: '入門', standard: '標準', veteran: '熟練' };
const dashTiers = { exact: '確認済み', estimated: '推定範囲', public: '公開記録' };
const dashBudgetNames = { army: '陸軍', navy: '海軍', works: '公共事業', storage: '備蓄', education: '教育', relief: '救済', aid: '同盟支援', colonial: '海外行政' };
const dashMethods = { output: '日次の生産推計を365倍した値です。', perPerson: '年換算の生産推計を人口で割った値です。',
  trade: '直近の輸出入取引額の合計です。', prestige: '防衛同盟4点、独立保障2点、保護国3点の合計です。',
  realOutput: '基準価格で測った純生産を、観測日の日平均から年換算しています。',
  realPerPerson: '観測日の日平均を年換算した実質生産を、現在の人口で割っています。',
  prices: '食料70%、織物24%、砂糖4%、コーヒー2%の固定配分で計算します。',
  realIncome: '価格指数で割り戻した一人当たり日次所得を100倍して表示します。',
  debtToOutput: '当時の市場価格で計算した生産を年換算し、現在の債務残高と比較します。',
  annualArmsShare: '同じ観測期間の公的陸海軍費と時価生産額を比較します。',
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
  for (const value of ['評価軸と根拠', '基準 → 終局', '比重', '得点']) {
    const cell = dashboardText('th', value);
    cell.scope = 'col';
    head.append(cell);
  }
  list.createTBody().append(...review.factors.map(row => {
    const line = dashboardRow(row.label, row.metric || row.before !== null || row.after !== null ?
      dashValue(row.before) + ' → ' + dashValue(row.after) : '—',
    row.weight == null ? '—' : dashValue(Math.round(row.weight * 10) / 10) + '%', dashValue(row.score));
    if (row.reason) line.cells[0].append(dashboardText('small', row.reason));
    return line;
  }));
  container.replaceChildren(title, summary, goal, ...(review.programme?.selected ? [dashboardText('p', '採択した進路　' + review.programme.selected)] : []), list);
}

const disclosedText = entry => entry?.value !== undefined ? dashValue(entry.value) : entry ? `${dashValue(entry.from)}〜${dashValue(entry.to)}` : '未確認';

export function mountWorldDashboard(send, currentNation, definitions) {
  const metric = dashNode('world-metric');
  const year = dashNode('world-metric-year');
  const axis = dashNode('cabinet-axis');
  const canvas = dashNode('world-series');
  const intelligence = dashNode('world-intelligence-order');
  const mapDetail = dashNode('world-map-detail');
  const mapSelector = dashNode('world-map-region');
  const mapCanvas = dashNode('world-metric-map');
  const reportKind = dashNode('world-report-kind');
  const reportPeriod = dashNode('world-report-period');
  const atlas = definitions.atlas.views;
  const monthLabel = new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'long', timeZone: 'UTC' });
  const mapColors = ['#405779', '#648aae', '#a4c6c7', '#e6cb8b', '#cb823b'];
  mapSelector.replaceChildren(...atlas.map(view => new Option(view.name, view.id)));
  let shapes;
  let policies = [];
  let stats;
  let requestId = 0;
  let rankingRequest = 0;
  let reportRequest = 0;
  let pending = false;

  function requestStats() {
    rankingRequest = ++requestId;
    send({ type: 'world-statistics', requestId: rankingRequest, metric: metric.value, at: year.value ? Number(year.value) : null, focus: currentNation(), map: mapDetail.open });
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

  function drawMetricMap() {
    if (!stats || !mapDetail.open || dashNode('world-ranking-panel').hidden) return;
    const note = dashNode('world-metric-map-note');
    mapCanvas.hidden = !stats.map;
    if (!stats.map) {
      note.textContent = 'この時点の領土記録がありません。';
      return;
    }
    shapes ??= new Map(definitions.provinces.map(province => {
      const path = new Path2D();
      path.moveTo(...province.polygon[0]);
      for (const vertex of province.polygon.slice(1)) path.lineTo(...vertex);
      path.closePath();
      return [province.id, path];
    }));
    const view = atlas.find(row => row.id === mapSelector.value) ?? atlas[0];
    const width = Math.floor(mapCanvas.clientWidth);
    const height = Math.floor(mapCanvas.clientHeight);
    if (!width || !height) return;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    mapCanvas.width = Math.floor(width * ratio);
    mapCanvas.height = Math.floor(height * ratio);
    const context = mapCanvas.getContext('2d');
    const scale = Math.min(width / view.span[0], height / view.span[1]);
    context.scale(ratio, ratio);
    context.translate(width / 2, height / 2);
    context.scale(scale, scale);
    context.translate(-view.center[0], -view.center[1]);
    const values = new Map(stats.rows.filter(row => row.value).map(row => [row.id, row.value.value ?? (row.value.from + row.value.to) / 2]));
    const low = Math.min(...values.values()), high = Math.max(...values.values());
    for (const [id, owner, controller] of stats.map) {
      const path = shapes.get(id);
      if (!path) continue;
      const value = values.get(owner);
      const shade = high === low ? 2 : Math.round((value - low) / (high - low) * (mapColors.length - 1));
      context.fillStyle = value === undefined ? '#6c7067' : mapColors[shade];
      context.fill(path);
      context.strokeStyle = owner === controller ? '#283a44' : '#f5ab5e';
      context.lineWidth = (owner === controller ? .5 : 2.1) / scale;
      context.stroke(path);
    }
    const range = values.size ? `青 ${dashValue(low)} ～ 黄褐色 ${dashValue(high)}。推定範囲は中央値で着色。` : '確認できる数値はありません。';
    mapCanvas.setAttribute('aria-label', view.name + 'の' + stats.metrics[stats.key] + '分布');
    note.textContent = `${dashDate.format(stats.selected ?? stats.timestamp)}。 ${range} 灰色は未確認、橙の輪郭は軍事占領。`;
  }

  function requestReport(reset = false) {
    reportRequest = ++requestId;
    send({ type: 'world-report', requestId: reportRequest, focus: currentNation(), report: reportKind.value,
      period: reset || !reportPeriod.value ? null : Number(reportPeriod.value) });
  }

  function showReport(report) {
    if (!reportKind.options.length) {
      reportKind.replaceChildren(...Object.entries(report.kinds).map(([id, label]) => new Option(label, id)));
    }
    reportKind.value = report.kind;
    reportPeriod.replaceChildren(...report.periods.map(row => new Option(
      report.kind === 'monthly' ? monthLabel.format(row.date) :
        row.date !== undefined ? dashDate.format(row.date) + ' ' + row.label : row.label, String(row.value))));
    reportPeriod.disabled = !report.periods.length;
    if (!reportPeriod.disabled) reportPeriod.value = String(report.period);
    dashNode('world-report-status').textContent = report.name + '　' + (report.error ?? report.periodSummary ?? '');
    const contents = dashNode('world-report-content');
    contents.replaceChildren();
    if (report.error) return;
    for (const section of report.sections) {
      const table = document.createElement('table');
      table.className = 'campaign-table';
      table.createTBody().append(...section.rows.map(row => dashboardRow(row.label,
        typeof row.value === 'string' ? row.value : row.value === null ? '資料なし' : dashValue(row.value) + row.unit)));
      contents.append(dashboardText('h4', section.label), table);
    }
    if (report.events.length) {
      const list = document.createElement('ol');
      list.append(...report.events.map(row => dashboardText('li', dashDate.format(row.at) + '　' + row.detail)));
      contents.append(dashboardText('h4', '関連する実際の記録' + (report.eventCount > report.events.length ? `（直近${report.events.length}件）` : '')), list);
    }
    if (report.review) {
      const assessment = document.createElement('section');
      renderCampaignAssessment(assessment, report.review);
      contents.append(assessment);
    }
  }

  function showStats() {
    if (!metric.options.length) metric.replaceChildren(...Object.entries(stats.metrics).map(([key, title]) => new Option(title, key)));
    metric.value = stats.key;
    year.replaceChildren(new Option('現在', ''), ...stats.years.slice().reverse().map(stamp => new Option(dashDate.format(stamp), String(stamp))));
    year.value = stats.selected === null ? '' : String(stats.selected);
    dashNode('world-metric-title').textContent = stats.metrics[stats.key];
    dashNode('world-ranking-method').textContent = dashMethods[stats.key] ?? (stats.key.startsWith('annual') ?
      '暦年の決済累計です。年の途中と旧セーブの復帰初年度は記録できた日までを集計します。' :
      '自国と観戦では確定値、他国には入手できる資料を表示します。');
    dashNode('world-ranks').replaceChildren(...stats.rows.map(row => dashboardRow(row.displayName ?? row.name, disclosedText(row.value), row.value ? dashTiers[row.tier] : '資料なし')));
    dashNode('world-series-label').textContent = '年次推移　' + (stats.candidates.find(row => row.id === stats.country)?.name ?? '');
    intelligence.hidden = !stats.intelligence;
    intelligence.disabled = !stats.intelligence?.cost;
    intelligence.textContent = stats.intelligence?.cost ? `外交調査を依頼　${dashValue(stats.intelligence.cost)}リーヴル・${stats.intelligence.days}日` : '外交調査';
    if (stats.intelligence?.error || !stats.intelligence) dashNode('world-intelligence-feedback').textContent = stats.intelligence?.error ?? '';
    dashNode('world-series-rows').replaceChildren(...stats.series.slice().reverse().map(row => dashboardRow(dashDate.format(row.at), disclosedText(row.value))));
    renderCampaignAssessment(dashNode('world-end-assessment'), stats.review);
    requestAnimationFrame(() => { drawTrend(); drawMetricMap(); });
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
  mapDetail.addEventListener('toggle', () => { if (mapDetail.open) requestStats(); });
  mapSelector.addEventListener('change', drawMetricMap);
  reportKind.addEventListener('change', () => requestReport(true));
  reportPeriod.addEventListener('change', () => requestReport());
  dashNode('world-report-refresh').addEventListener('click', () => requestReport());
  window.addEventListener('resize', () => { drawTrend(); drawMetricMap(); });
  return {
    requestStats,
    requestReport,
    requestPolicies: () => send({ type: 'cabinet-policies' }),
    update(data) {
      if (data.type === 'world-statistics' && (!data.requestId || data.requestId === rankingRequest)) {
        stats = data.view;
        showStats();
      }
      if (data.type === 'world-report' && data.requestId === reportRequest) showReport(data.view);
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
