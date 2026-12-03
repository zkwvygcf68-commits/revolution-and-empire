const campaignNode = id => document.getElementById(id);
const formatCounter = new Intl.NumberFormat('ja-JP');
const formatCampaignTime = new Intl.DateTimeFormat('ja-JP', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC',
});
const campaignSaveKey = mode => `revolution-and-empire:save:${mode}`;

function campaignDate(timestamp) {
  return formatCampaignTime.format(timestamp);
}

export function campaignLaunch() {
  const url = new URL(location.href);
  const scenario = url.searchParams.get('scenario');
  const nation = url.searchParams.get('nation');
  const playable = [...campaignNode('grand-nation').options].some(option => option.value === nation);
  const mode = scenario === 'grand' ? 'grand-' + (playable ? nation : 'fr')
    : ['1789', 'republic', 'directory'].includes(scenario) ? scenario : '1792';
  let saved = null;
  let storageError = '';
  try {
    const value = localStorage.getItem(campaignSaveKey(mode));
    if (value) saved = JSON.parse(value);
  } catch {
    storageError = '保存枠を読み込めませんでした。';
  }
  const reopen = url.searchParams.get('resume') === '1';
  if (reopen) {
    url.searchParams.delete('resume');
    history.replaceState(history.state, '', url);
    if (!saved) storageError ||= '再開できる保存データがありません。';
  }
  const seed = url.searchParams.has('seed') ? Number(url.searchParams.get('seed')) : undefined;
  return { mode, seed, saved, save: reopen ? saved : null, storageError };
}

function restartCampaign(resume) {
  const url = new URL(location.href);
  if (resume) url.searchParams.set('resume', '1');
  else url.searchParams.delete('resume');
  if (url.href === location.href) location.reload();
  else location.assign(url.href);
}

const reviewMetrics = [
  ['国庫', 'treasury', 'リーヴル'], ['食料備蓄', 'food', ''], ['食料価格指数', 'price', ''],
  ['現役兵', 'soldiers', '人'], ['累計戦闘損失', 'losses', '人'], ['首都圏の不満', 'unrest', '/100'],
  ['所有プロヴィンス', 'territory', ''],
];

export function createCampaignPanel(initial, launch, send) {
  const dialog = campaignNode('campaign-dialog');
  const open = campaignNode('open-campaign');
  const back = campaignNode('campaign-start');
  const save = campaignNode('campaign-save');
  const resume = campaignNode('campaign-resume');
  const message = campaignNode('campaign-message');
  const scenario = initial.definitions.scenario;
  const nationPicker = campaignNode('grand-nation');
  const grandLink = campaignNode('grand-link');
  if (scenario.grand) nationPicker.value = scenario.playerCountryId;
  const setGrandLink = () => { grandLink.href = '?scenario=grand&nation=' + nationPicker.value; };
  nationPicker.addEventListener('change', setGrandLink);
  setGrandLink();
  const country = initial.definitions.countries.find(row => row.id === (scenario.playerCountryId ?? 'fr'));
  campaignNode('campaign-stat-country').textContent = country.short;
  let progress = initial.campaign;
  let saved = launch.saved;
  let pendingSave = false;
  let entered = Boolean(initial.restored);

  function showSave() {
    const validDate = Number.isSafeInteger(saved?.time?.timestamp);
    const validSlot = validDate && saved.scenarioId === scenario.id;
    resume.disabled = !validSlot;
    save.disabled = pendingSave;
    campaignNode('campaign-saved').textContent = validSlot
      ? `保存枠　${campaignDate(saved.time.timestamp)}${saved.time.ended ? '（終了済み）' : ''}`
      : '保存枠　なし';
  }

  function showReview() {
    campaignNode('campaign-ending').textContent = progress.outcome.detail;
    const metrics = [
      ...reviewMetrics,
      ...(['debt', 'population'].every(key => Number.isFinite(progress.latest[key])) ?
        [['国家債務', 'debt', 'リーヴル'], ['民間人口', 'population', '人']] : []),
    ];
    campaignNode('campaign-metrics').replaceChildren(...metrics.map(([label, key, unit]) => {
      const row = document.createElement('tr');
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = label;
      row.append(heading);
      for (const values of [progress.opening, progress.latest]) {
        const value = document.createElement('td');
        value.textContent = Number.isFinite(values[key]) ? `${formatCounter.format(values[key])}${unit ? ' ' + unit : ''}` : '―';
        row.append(value);
      }
      return row;
    }));
    campaignNode('campaign-journal').replaceChildren(...progress.journal.map(event => {
      const item = document.createElement('li');
      const label = document.createElement('strong');
      label.textContent = `${campaignDate(event.timestamp)} · ${event.title}`;
      item.append(label);
      if (event.detail) {
        const detail = document.createElement('p');
        detail.textContent = event.detail;
        item.append(detail);
      }
      return item;
    }));
  }

  function show() {
    const ended = Boolean(progress?.outcome);
    campaignNode('campaign-title').textContent = ended ? progress.outcome.title : scenario.name;
    campaignNode('campaign-brief').hidden = ended;
    campaignNode('campaign-review').hidden = !ended;
    campaignNode('campaign-opponents').textContent = progress?.opponents.length
      ? `交戦中　${progress.opponents.join('、')}` : '';
    if (ended) showReview();
    back.textContent = ended ? '地図・各画面を見る' : entered ? 'プレイに戻る' : '作戦を立てる';
    showSave();
    if (!dialog.open) {
      send({ type: 'pause' });
      dialog.showModal();
      campaignNode('campaign-title').focus();
      dialog.querySelector('.campaign-content').scrollTop = 0;
    }
  }

  function discardQuestion(text) {
    return !entered || window.confirm(text);
  }

  open.disabled = false;
  open.textContent = progress?.outcome ? '振り返り・保存' : 'シナリオ・保存';
  campaignNode('campaign-intro').textContent = scenario.briefing ?? '1789年のヨーロッパで地図と各システムを試せます。';
  campaignNode('campaign-objective').textContent = scenario.objective ?? '';
  campaignNode('campaign-guidance').textContent = scenario.guidance ?? '';
  if (launch.mode === '1789') {
    const link = campaignNode('campaign-other');
    link.href = location.pathname;
    link.textContent = '1792年のシナリオ';
  }
  if (launch.mode === 'republic') {
    const link = campaignNode('campaign-republic');
    link.href = location.pathname;
    link.textContent = '1792年の立憲君主政';
  }
  if (launch.mode === 'directory') {
    const link = campaignNode('campaign-directory');
    link.href = location.pathname;
    link.textContent = '1792年の立憲君主政';
  }
  message.textContent = initial.restoreError || launch.storageError;
  open.addEventListener('click', show);
  back.addEventListener('click', () => dialog.close());
  campaignNode('close-campaign').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { entered = true; });
  save.addEventListener('click', () => {
    if (pendingSave) return;
    pendingSave = true;
    message.textContent = '保存中…';
    showSave();
    send({ type: 'save-campaign' });
  });
  resume.addEventListener('click', () => {
    if (discardQuestion('保存した時点に戻ります。保存後の進行は失われます。')) restartCampaign(true);
  });
  campaignNode('campaign-restart').addEventListener('click', () => {
    if (discardQuestion('新しいプレイを始めます。保存枠は残ります。')) restartCampaign(false);
  });
  showSave();
  if ((progress && !initial.restored) || progress?.outcome || message.textContent) show();

  return function updateCampaign(data) {
    if (data.type === 'campaign-save') {
      pendingSave = false;
      try {
        localStorage.setItem(campaignSaveKey(launch.mode), JSON.stringify(data.save));
        saved = data.save;
        message.textContent = 'このブラウザに保存しました。';
      } catch {
        message.textContent = 'このブラウザに保存できませんでした。';
      }
      showSave();
    }
    if (data.campaign) {
      const justEnded = !progress?.outcome && data.campaign.outcome;
      progress = data.campaign;
      if (justEnded) {
        open.textContent = '振り返り・保存';
        show();
      }
    }
  };
}
