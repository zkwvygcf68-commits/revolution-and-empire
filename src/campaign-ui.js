import { openingPortrait, renderHistoricArt } from './historic-art.js';
import { showCountryFlag } from './country-presentation-ui.js';
import { readBrowserSaves, writeBrowserSave, readCampaignTransfer, campaignAutosaveSetting } from './save-store.js';
import { renderCampaignAssessment } from './world-dashboard-ui.js';
const campaignNode = id => document.getElementById(id);
const formatCounter = new Intl.NumberFormat('ja-JP');
const formatCampaignTime = new Intl.DateTimeFormat('ja-JP', {
  year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC',
});
const saveSlots = ['1', '2', '3', 'auto'];
const autosaveInterval = 7 * 24 * 3600000;
const autosaveWallInterval = 60_000;

function campaignDate(timestamp) {
  return formatCampaignTime.format(timestamp);
}

export async function campaignLaunch() {
  const url = new URL(location.href);
  const scenario = url.searchParams.get('scenario');
  const nation = url.searchParams.get('nation');
  const handoff = url.searchParams.get('takeover') === '1';
  const control = url.searchParams.get('control') === 'spectator' ? 'spectator' : undefined;
  const playable = nation && (/^[a-z]{2,3}$/.test(nation) ||
    /^state-[1-9]\d*$/.test(nation) && (handoff || url.searchParams.get('resume') === '1'));
  const mode = scenario === 'grand' ? 'grand-' + (control ? 'fr' : playable || handoff ? nation : 'fr')
    : ['1789', 'republic', 'directory'].includes(scenario) ? scenario : '1792';
  let records = new Map();
  let storageError = '';
  try { records = await readBrowserSaves(mode); }
  catch { storageError = '保存枠を読み込めませんでした。'; }
  const requested = url.searchParams.get('slot');
  const slot = saveSlots.includes(requested) ? requested : saveSlots.find(id => records.has(id)) ?? '1';
  const reopen = url.searchParams.get('resume') === '1';
  let save = reopen ? records.get(slot) : null;
  if (handoff) {
    try { save = await readCampaignTransfer(mode); }
    catch { storageError = '引き継ぎデータを読み込めませんでした。'; }
    if (!save) storageError ||= '引き継ぎデータがありません。';
    url.searchParams.delete('takeover');
    history.replaceState(history.state, '', url);
  }
  if (reopen) {
    url.searchParams.delete('resume');
    history.replaceState(history.state, '', url);
    if (!save) storageError ||= '再開できる保存データがありません。';
  }
  const seed = url.searchParams.has('seed') ? Number(url.searchParams.get('seed')) : undefined;
  return { mode, seed, slot, records, save, storageError, control, observe: nation };
}

function restartCampaign(resumeSlot) {
  const url = new URL(location.href);
  if (resumeSlot) {
    url.searchParams.set('resume', '1');
    url.searchParams.set('slot', resumeSlot);
  } else {
    url.searchParams.delete('resume');
    url.searchParams.delete('slot');
  }
  if (url.href === location.href) location.reload();
  else location.assign(url.href);
}

const reviewMetrics = [
  ['国庫', 'treasury', 'リーヴル'], ['食料備蓄', 'food', ''], ['食料価格指数', 'price', ''],
  ['現役兵', 'soldiers', '人'], ['累計戦闘損失', 'losses', '人'], ['首都圏の不満', 'unrest', '/100'],
  ['所有プロヴィンス', 'territory', ''],
];

export function createCampaignPanel(initial, launch, send, onManualSave) {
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
  const identities = new Map(initial.identities?.map(row => [row.id, row]));
  const setGrandLink = () => {
    const countryId = nationPicker.value;
    const identity = identities.get(countryId);
    const portrait = openingPortrait(countryId);
    showCountryFlag(campaignNode('grand-nation-flag'), identity);
    renderHistoricArt(campaignNode('grand-nation-portrait'), portrait?.id, {
      label: portrait?.alt ?? identity?.name, miniature: true,
    });
    grandLink.href = '?scenario=grand&nation=' + nationPicker.value;
    campaignNode('spectator-link').href = '?scenario=grand&control=spectator&nation=' + nationPicker.value;
  };
  nationPicker.addEventListener('change', setGrandLink);
  setGrandLink();
  const country = initial.definitions.countries.find(row => row.id === (scenario.playerCountryId ?? 'fr'));
  function refreshIdentities() {
    for (const option of nationPicker.options) option.textContent = identities.get(option.value)?.mapName ?? option.textContent;
    campaignNode('campaign-stat-country').textContent = identities.get(country.id)?.name ?? country.short;
    setGrandLink();
  }
  refreshIdentities();
  let progress = initial.campaign;
  const pickSlot = campaignNode('save-slot');
  const exportSave = campaignNode('save-export');
  const importSave = campaignNode('save-import');
  const file = campaignNode('save-file');
  const records = launch.records;
  pickSlot.value = launch.slot;
  let pending;
  let checkpointDue = false;
  let requestId = 0;
  let auto = campaignAutosaveSetting();
  let time = initial.time;
  let latestAutoStamp = records.get('auto')?.time?.timestamp ?? initial.time.timestamp;
  // A newly started game can have an older in-game date than a previous autosave.
  latestAutoStamp = Math.min(latestAutoStamp, initial.time.timestamp);
  let latestAutoWall = 0;
  let entered = Boolean(initial.restored);

  const currentSave = () => records.get(pickSlot.value);
  function showSave() {
    const saved = currentSave();
    const validSlot = Number.isSafeInteger(saved?.time?.timestamp) && saved.scenarioId === scenario.id;
    resume.disabled = !validSlot || Boolean(pending);
    exportSave.disabled = !validSlot || Boolean(pending);
    pickSlot.disabled = Boolean(pending);
    save.disabled = importSave.disabled = Boolean(pending) || pickSlot.value === 'auto';
    campaignNode('campaign-saved').textContent = validSlot
      ? `保存日時　${campaignDate(saved.time.timestamp)}${saved.time.ended ? '（終了済み）' : ''}`
      : '空の保存枠';
  }

  function requestSave(target) {
    if (pending) return;
    pending = { slot: target, kind: 'save', id: ++requestId };
    if (target !== 'auto') message.textContent = '保存中…';
    showSave();
    send({ type: 'save-campaign', requestId });
  }

  async function persist(data) {
    const operation = pending;
    if (!operation || operation.id !== data.requestId) return;
    const manual = operation.slot !== 'auto';
    try {
      if (!data.save) throw Error('このシナリオに対応する有効なセーブを選んでください。');
      await writeBrowserSave(launch.mode, operation.slot, data.save);
      records.set(operation.slot, data.save);
      if (manual) {
        message.textContent = operation.kind === 'import' ? 'ファイルを保存枠に読み込みました。' : 'このブラウザに保存しました。';
        onManualSave?.(true);
      } else {
        latestAutoStamp = data.save.time.timestamp;
        latestAutoWall = Date.now();
      }
    } catch (error) {
      if (manual) onManualSave?.(false);
      else latestAutoWall = Date.now();
      message.textContent = !data.save ? error.message : 'このブラウザに保存できませんでした。';
    } finally {
      pending = null;
      showSave();
      saveCheckpoint();
    }
  }

  function maybeAutosave(force = false) {
    if (!auto || !entered || pending || time.timestamp <= latestAutoStamp) return;
    if (!force && (time.timestamp - latestAutoStamp < autosaveInterval ||
        Date.now() - latestAutoWall < autosaveWallInterval)) return;
    requestSave('auto');
  }

  function saveCheckpoint() {
    if (!checkpointDue || pending) return;
    checkpointDue = false;
    maybeAutosave(true);
  }

  function showReview() {
    campaignNode('campaign-ending').textContent = progress.outcome.detail;
    renderCampaignAssessment(campaignNode('campaign-assessment'), progress.assessment);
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
    dialog.toggleAttribute('data-start-screen', !entered && !ended);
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
  campaignNode('portrait-campaign').textContent = open.textContent;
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
  pickSlot.addEventListener('change', () => {
    message.textContent = '';
    showSave();
  });
  save.addEventListener('click', () => {
    if (currentSave() && !window.confirm('選択中の保存枠を上書きしますか？')) return;
    requestSave(pickSlot.value);
  });
  resume.addEventListener('click', () => {
    if (discardQuestion('保存した時点に戻ります。保存後の進行は失われます。')) restartCampaign(pickSlot.value);
  });
  exportSave.addEventListener('click', () => {
    const saved = currentSave();
    const url = URL.createObjectURL(new Blob([JSON.stringify(saved)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `revolution-${launch.mode}-${pickSlot.value}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  });
  importSave.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const selected = file.files[0];
    file.value = '';
    if (!selected || pending) return;
    if (currentSave() && !window.confirm('選択中の保存枠をファイルの内容で上書きしますか？')) return;
    pending = { slot: pickSlot.value, kind: 'import', id: ++requestId };
    showSave();
    try {
      if (selected.size > 12 * 1024 * 1024) throw Error('ファイルが大きすぎます。');
      const imported = JSON.parse(await selected.text(), (key, value) => {
        if (key === '__proto__' || key === 'prototype' || key === 'constructor') throw Error('無効なキーがあります。');
        return value;
      });
      message.textContent = '読み込めるセーブか確認中…';
      send({ type: 'validate-campaign-save', requestId, save: imported });
    } catch {
      pending = null;
      message.textContent = '有効なセーブのJSONファイルを選んでください。';
      showSave();
      saveCheckpoint();
    }
  });
  campaignNode('campaign-restart').addEventListener('click', () => {
    if (discardQuestion('新しいプレイを始めます。保存枠は残ります。')) restartCampaign(null);
  });
  showSave();
  if ((progress && !initial.restored) || progress?.outcome || message.textContent) show();

  return {
    setAutosave(value) {
      if (value === undefined) return auto;
      auto = campaignAutosaveSetting(value);
      return auto;
    },
    update(data) {
      if (data.identities) {
        for (const identity of data.identities) identities.set(identity.id, identity);
        refreshIdentities();
      }
      if (data.time) time = data.time;
      if (data.checkpoint) {
        checkpointDue = true;
        saveCheckpoint();
      }
      if (data.type === 'campaign-save' || data.type === 'campaign-import') void persist(data);
      if (data.campaign) {
        const justEnded = !progress?.outcome && data.campaign.outcome;
        progress = data.campaign;
        if (justEnded) {
          open.textContent = '振り返り・保存';
          campaignNode('portrait-campaign').textContent = open.textContent;
          show();
          maybeAutosave(true);
        }
      }
      if (data.type === 'tick') maybeAutosave();
    },
  };
}
