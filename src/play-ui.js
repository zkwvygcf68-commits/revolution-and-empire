const playNode = id => document.getElementById(id);
export const portraitLayout = matchMedia('(max-width: 700px) and (orientation: portrait), (max-width: 950px) and (orientation: portrait) and (pointer: coarse)');
const playNumber = new Intl.NumberFormat('ja-JP');
const compactNumber = new Intl.NumberFormat('ja-JP', { notation: 'compact', maximumFractionDigits: 1 });
const playDate = new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });

function playText(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

export function mountPortraitNavigation(navigate) {
  const modules = playNode('game-modules');
  const anchor = document.createComment('game module tabs');
  modules.before(anchor);
  const dialog = playNode('module-dialog');
  const dock = playNode('portrait-dock');
  const groups = {
    country: ['economy', 'society', 'politics', 'strategy', 'construction', 'statistics'],
    military: ['formation', 'maritime'],
    menu: [],
  };
  const labels = { country: '国家の管理', military: '陸軍・海軍', menu: 'メニュー' };
  function arrange() {
    dock.hidden = !portraitLayout.matches;
    if (portraitLayout.matches) playNode('module-slot').append(modules);
    else {
      if (dialog.open) dialog.close();
      anchor.after(modules);
      for (const tab of modules.children) tab.hidden = false;
    }
  }
  dock.addEventListener('click', event => {
    const command = event.target.closest('button');
    if (!command) return;
    if (command.dataset.dockTab) {
      navigate(command.dataset.dockTab);
      return;
    }
    const group = command.dataset.moduleGroup;
    for (const tab of modules.children) tab.hidden = !groups[group].includes(tab.id.slice(0, -4));
    modules.hidden = group === 'menu';
    playNode('module-actions').hidden = group !== 'menu';
    playNode('module-heading').textContent = labels[group];
    dialog.showModal();
    playNode('module-heading').focus();
  });
  modules.addEventListener('click', event => {
    if (dialog.open && event.target.closest('[role="tab"]')) dialog.close();
  });
  playNode('portrait-campaign').addEventListener('click', () => {
    dialog.close();
    playNode('open-campaign').click();
  });
  for (const close of document.querySelectorAll('[data-close-dialog]')) {
    close.addEventListener('click', () => close.closest('dialog').close());
  }
  portraitLayout.addEventListener('change', () => {
    modules.hidden = false;
    arrange();
  });
  arrange();
  return tabId => {
    const group = Object.keys(groups).find(key => groups[key].includes(tabId.slice(0, -4)));
    for (const button of dock.children) {
      const active = button.dataset.dockTab === tabId || button.dataset.moduleGroup === group;
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
  };
}

export function mountPlayTools(initial, launch, send, navigate, autosaveSetting) {
  const panel = playNode('statistics-panel');
  const options = playNode('options-dialog');
  const notifications = playNode('notification-dialog');
  const tutorial = playNode('tutorial-dialog');
  const battleTab = 'map-tab';
  const alertType = {
    crisis: ['国内危機', 'society-tab'], history: ['歴史イベント', 'strategy-tab'],
    election: ['選挙', 'politics-tab'], battle: ['会戦', battleTab], diplomacy: ['外交', 'diplomacy-tab'],
  };
  const stages = [
    ['地図を読む', '地図はドラッグで移動します。ピンチまたは右の＋・−で縮尺を変えます。「検索」からプロヴィンスや軍に移動できます。', 'map-tab'],
    ['軍に命令する', '自軍をタップし、地図の目的地を選ぶと、行軍の経路と日数が表示されます。確認後に移動を命令できます。複数の軍への命令は「軍編成」の作戦から出せます。', 'formation-tab'],
    ['財政と補給を確認する', '国庫と日次収支は画面上部にあります。財政画面で毎日の税収、維持費、食料の配分を確認できます。', 'economy-tab'],
    ['外交を使う', '外交画面で交戦国と外交関係を確認します。講和の条件を確かめてから確定できます。', 'diplomacy-tab'],
    ['時間を進めて保存する', '上部の▶で時間を進めます。重要な通知で自動停止する種類は「プレイ設定」で変更できます。「シナリオ・保存」から保存枠を選びます。', 'map-tab'],
  ];
  const metrics = {
    treasury: '国庫', balance: '日次収支', debt: '国家債務', population: '民間人口', workers: '民間労働力',
    food: '食料', equipment: '軍需品', stability: '安定度', legitimacy: '正統性', support: '戦争支持の目安',
    fatigue: '戦争疲弊', income: '民間所得 / 日', price: '食料価格指数', production: '産業の付加価値 / 日',
    trade: '通商収支 / 日', living: '生活水準', votes: '政権側の議席', soldiers: '陸軍兵力',
    losses: '累計損失', territory: '領土数',
  };
  const metric = playNode('statistics-metric');
  const period = playNode('statistics-period');
  const chart = playNode('statistics-chart');
  let economy = initial.economy;
  let diplomacy = initial.diplomacy;
  let society = initial.society;
  let quality = initial.quality;
  let time = initial.time;
  let statistics;
  let stage = 0;
  let seenAlert = launch.save ? quality.nextAlert : 0;
  let statisticsDay = null;
  const difficulty = playNode('options-difficulty');
  const autoResearch = playNode('options-research');
  const autoSave = playNode('options-autosave');
  const pauses = [...options.querySelectorAll('[data-alert-kind]')];
  const optionsControls = [difficulty, autoResearch, ...pauses];
  const grand = initial.definitions.scenario.grand;
  for (const [key, label] of Object.entries(metrics)) metric.add(new Option(label, key));

  const crisisNow = () => society?.civilWar || society?.regions.some(row => row.stage === 'riot' || row.stage === 'rebellion');
  function updateHeadline() {
    const { account, flows } = economy;
    const values = { treasury: account.treasury, balance: flows.net, food: account.food,
      fatigue: Math.round(diplomacy?.frenchFatigue ?? quality?.latest?.fatigue ?? 0) };
    for (const [key, value] of Object.entries(values)) {
      const node = playNode('hud-' + key);
      const text = (key === 'balance' && value > 0 ? '+' : '') + compactNumber.format(value);
      if (node.textContent !== text) node.textContent = text;
      node.title = playNumber.format(value);
      node.toggleAttribute('data-negative', value < 0);
    }
    const unread = quality.nextAlert - seenAlert;
    const badge = playNode('notification-badge');
    const crisis = crisisNow();
    badge.hidden = !unread && !crisis;
    badge.textContent = unread ? unread > 9 ? '9+' : unread : '!';
    playNode('open-notifications').toggleAttribute('data-crisis', crisis);
    playNode('open-notifications').setAttribute('aria-label', crisis ? '通知を見る、国内に危機があります' : '通知を見る');
  }

  function renderStatistics() {
    const label = metrics[metric.value];
    const points = statistics?.[period.value]?.filter(row => Number.isFinite(row[metric.value])) ?? [];
    const overview = { ...quality.latest, treasury: economy.account.treasury, balance: economy.flows.net,
      food: economy.account.food, equipment: economy.account.equipment, debt: economy.finance?.debt ?? 0 };
    playNode('statistics-overview').replaceChildren(...Object.entries(metrics).slice(0, 11).map(([key, name]) => {
      const cell = document.createElement('div');
      cell.append(playText('dt', name), playText('dd', Number.isFinite(overview[key]) ? playNumber.format(overview[key]) : '—'));
      return cell;
    }));
    playNode('statistics-value-label').textContent = label;
    playNode('statistics-rows').replaceChildren(...points.slice().reverse().map(point => {
      const row = document.createElement('tr');
      const day = playText('th', playDate.format(point.at));
      day.scope = 'row';
      row.append(day, playText('td', playNumber.format(point[metric.value])));
      return row;
    }));
    const summary = points.length ? `${label}　${playDate.format(points.at(-1).at)} · ${playNumber.format(points.at(-1)[metric.value])}` :
      'この期間の観測値はまだありません。';
    chart.setAttribute('aria-label', summary);
    playNode('statistics-summary').textContent = summary;
    drawStatistics(points);
  }

  function drawStatistics(points) {
    const { width, height } = chart.getBoundingClientRect();
    if (!width || !height) return;
    const ratio = Math.min(2, devicePixelRatio);
    chart.width = Math.round(width * ratio);
    chart.height = Math.round(height * ratio);
    const context = chart.getContext('2d');
    context.scale(ratio, ratio);
    if (!points.length) return;
    const values = points.map(point => point[metric.value]);
    const minimum = Math.min(...values), maximum = Math.max(...values);
    const padding = Math.max(1, (maximum - minimum) * .07);
    const lo = minimum - padding, hi = maximum + padding;
    const left = 52, right = width - 7, top = 15, bottom = height - 22;
    const first = points[0].at;
    const span = points.at(-1).at - first;
    const x = row => span ? left + (row.at - first) / span * (right - left) : (left + right) / 2;
    const y = value => bottom - (value - lo) / (hi - lo) * (bottom - top);
    context.font = '12px monospace';
    context.fillStyle = '#b9c4ad';
    context.textAlign = 'right';
    for (const value of new Set([minimum, Math.round((minimum + maximum) / 2), maximum])) {
      const level = y(value);
      context.fillText(compactNumber.format(value), left - 7, level + 4);
      context.strokeStyle = '#4d6054';
      context.beginPath();
      context.moveTo(left, level);
      context.lineTo(right, level);
      context.stroke();
    }
    context.strokeStyle = '#e7c987';
    context.fillStyle = '#f8d592';
    context.lineWidth = 2;
    context.beginPath();
    for (const [index, point] of points.entries()) {
      if (index) context.lineTo(x(point), y(values[index]));
      else context.moveTo(x(point), y(values[index]));
    }
    context.stroke();
    context.beginPath();
    context.arc(x(points.at(-1)), y(values.at(-1)), 4, 0, 2 * Math.PI);
    context.fill();
    context.fillStyle = '#b9c4ad';
    context.textAlign = 'left';
    context.fillText(playDate.format(first), left, height - 4);
    if (span && width >= 245) {
      context.textAlign = 'right';
      context.fillText(playDate.format(points.at(-1).at), right, height - 4);
    }
  }

  function showAlerts() {
    const kind = playNode('notification-filter').value;
    const rows = quality.alerts.filter(alert => !kind || alert.kind === kind);
    const list = playNode('notification-list');
    list.replaceChildren(...rows.map(alert => {
      const row = document.createElement('li');
      const [label, target] = alertType[alert.kind];
      const button = playText('button', alert.title);
      button.type = 'button';
      button.append(playText('small', label));
      button.addEventListener('click', () => {
        notifications.close();
        navigate(target);
        if (alert.kind === 'history') document.querySelector('[data-strategy-view="people"]').click();
      });
      const stamp = playText('time', playDate.format(alert.at));
      stamp.dateTime = new Date(alert.at).toISOString();
      row.append(stamp, button);
      if (alert.detail) row.append(playText('p', alert.detail));
      return row;
    }));
    if ((!kind || kind === 'crisis') && crisisNow()) {
      const row = document.createElement('li');
      const button = playText('button', society.phase + 'の状況を見る');
      button.type = 'button';
      button.addEventListener('click', () => { notifications.close(); navigate('society-tab'); });
      row.append(button);
      list.prepend(row);
    }
    if (!list.childElementCount) list.append(playText('li', '該当する通知はありません。'));
  }

  function showOptions() {
    difficulty.value = quality.preferences.difficulty;
    difficulty.disabled = time.timestamp !== Date.parse(initial.definitions.scenario.start) || time.ended;
    autoResearch.checked = quality.preferences.autoResearch;
    autoSave.checked = autosaveSetting();
    playNode('options-research-row').hidden = !grand;
    for (const box of pauses) box.checked = quality.preferences.pause.includes(box.dataset.alertKind);
  }

  function showStage() {
    const [name, text] = stages[stage];
    playNode('tutorial-stage').textContent = `${stage + 1} / ${stages.length}`;
    playNode('tutorial-title').textContent = name;
    playNode('tutorial-instructions').textContent = text;
    playNode('tutorial-back').disabled = !stage;
    playNode('tutorial-next').textContent = stage === stages.length - 1 ? '完了' : '次へ';
  }

  function requestStatistics() { send({ type: 'quality-statistics' }); }
  metric.addEventListener('change', renderStatistics);
  period.addEventListener('change', renderStatistics);
  playNode('statistics-refresh').addEventListener('click', requestStatistics);
  new ResizeObserver(() => {
    if (!panel.hidden) drawStatistics(statistics?.[period.value]?.filter(row => Number.isFinite(row[metric.value])) ?? []);
  }).observe(chart);
  playNode('open-notifications').addEventListener('click', () => {
    seenAlert = quality.nextAlert;
    updateHeadline();
    showAlerts();
    notifications.showModal();
  });
  playNode('notification-filter').addEventListener('change', showAlerts);
  for (const button of document.querySelectorAll('[data-open-options]')) button.addEventListener('click', () => {
    playNode('options-feedback').textContent = '';
    showOptions();
    options.showModal();
  });
  for (const control of optionsControls) control.addEventListener('change', () => {
    send({ type: 'quality-config', difficulty: difficulty.value, autoResearch: autoResearch.checked,
      pause: pauses.filter(box => box.checked).map(box => box.dataset.alertKind) });
  });
  autoSave.addEventListener('change', () => autosaveSetting(autoSave.checked));
  for (const button of document.querySelectorAll('[data-open-help]')) button.addEventListener('click', () => {
    showStage();
    tutorial.showModal();
  });
  playNode('tutorial-back').addEventListener('click', () => { stage--; showStage(); });
  playNode('tutorial-next').addEventListener('click', () => {
    if (stage === stages.length - 1) { stage = 0; tutorial.close(); }
    else { stage++; showStage(); playNode('tutorial-title').focus(); }
  });
  playNode('tutorial-try').addEventListener('click', () => {
    for (const dialog of [tutorial, playNode('module-dialog'), playNode('campaign-dialog')]) if (dialog.open) dialog.close();
    navigate(stages[stage][2]);
  });
  playNode('hud-overview').addEventListener('click', () => navigate('statistics-tab'));
  updateHeadline();

  return {
    activate: requestStatistics,
    update(data) {
      const previousAlert = quality.nextAlert;
      if (data.quality) quality = data.quality;
      if (data.time) time = data.time;
      if (data.economy) economy = data.economy;
      if (data.diplomacy) diplomacy = data.diplomacy;
      if (data.society) society = data.society;
      if (data.economy || data.quality || data.diplomacy || data.society) updateHeadline();
      if (data.society && notifications.open && quality.nextAlert === previousAlert) showAlerts();
      if (quality.nextAlert !== previousAlert && notifications.open) {
        seenAlert = quality.nextAlert;
        updateHeadline();
        showAlerts();
      }
      if (data.type === 'quality-result') {
        showOptions();
        playNode('options-feedback').textContent = data.result.error ?? '設定を反映しました。';
      }
      if (data.statistics) {
        statistics = data.statistics;
        if (!panel.hidden) renderStatistics();
      }
      if (data.type === 'tick' && !panel.hidden && statisticsDay !== data.economy.lastSettledDay) {
        statisticsDay = data.economy.lastSettledDay;
        requestStatistics();
      }
    },
  };
}
