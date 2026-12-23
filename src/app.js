import { mountRealmCouncils } from './realm-councils-ui.js';
import { mountStateFormation } from './state-formation-ui.js';
import { mountHistoricArtCredits, renderHistoricArt } from './historic-art.js';
import { mountWorldNews } from './news-ui.js';
import { showCountryFlag } from './country-presentation-ui.js';
import { mountHistoryDispatch } from './event-popup.js';
import { mountFiscalPanel } from './finance-ui.js';
import { mountWorldPanel } from './governance-ui.js';
import { mountPortraitNavigation, mountPlayTools } from './play-ui.js';
import { createMap } from './map.js';
import { createArmyPanel } from './army-ui.js';
import { createEconomyPanel } from './economy-ui.js';
import { createSocietyPanel } from './society-ui.js';
import { createConstructionPanel } from './construction-ui.js';
import { createFormationPanel } from './formation-ui.js';
import { createDiplomacyPanel } from './diplomacy-ui.js';
import { createPoliticsPanel } from './politics-ui.js';
import { createStrategyPanel } from './strategy-ui.js';
import { createMaritimePanel } from './maritime-ui.js';
import { campaignLaunch, createCampaignPanel } from './campaign-ui.js';
import { mountCampaignAudio } from './audio-ui.js';

const byId = id => document.getElementById(id);
const controls = [
  ...document.querySelectorAll('#speeds button, .map-tools button'),
  byId('toggle-time'), byId('province-picker'), byId('mobile-picker'), byId('army-picker'), byId('region-picker'), byId('economy-tab'), byId('society-tab'), byId('construction-tab'), byId('formation-tab'), byId('diplomacy-tab'),
  byId('politics-tab'),
  byId('strategy-tab'),
  byId('maritime-tab'), byId('statistics-tab'),
];
const pickers = [byId('province-picker'), byId('mobile-picker')];
const speedButtons = [...document.querySelectorAll('#speeds button')];
const longSpeed = byId('long-speed');
const portraitSpeed = byId('portrait-speed');
const detailPanel = byId('details');
const fold = byId('fold-detail');
const toggle = byId('toggle-time');
const playIcon = document.createElement('span');
playIcon.className = 'play-icon';
playIcon.setAttribute('aria-hidden', 'true');
toggle.append(playIcon);

function showError(message) {
  const notice = byId('load-status');
  notice.textContent = message;
  notice.hidden = false;
  controls.forEach(control => { control.disabled = true; });
  byId('status-dot').classList.remove('running');
  byId('time-status').textContent = '読み込みエラー';
}

function showTime({ timestamp, paused, speed, ended }) {
  const date = new Date(timestamp);
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();
  const iso = date.toISOString();
  byId('date').dateTime = iso.slice(0, 10);
  byId('date').textContent = `${y}年${m}月${d}日`;
  byId('hour').textContent = iso.slice(11, 16);

  const label = paused ? '時間を進める' : '一時停止';
  toggle.setAttribute('aria-label', label);
  toggle.title = label;
  toggle.disabled = ended;
  playIcon.className = paused ? 'play-icon' : 'pause-icon';
  byId('status-dot').classList.toggle('running', !paused);
  byId('time-status').textContent = ended ? 'キャンペーン終了' : paused ? '一時停止中' : '進行中';
  for (const button of speedButtons) {
    button.disabled = ended;
    button.setAttribute('aria-pressed', Number(button.dataset.speed) === speed);
  }
  longSpeed.value = String(speed > 4 ? speed : 4);
  longSpeed.disabled = ended;
  portraitSpeed.value = String(speed);
  portraitSpeed.disabled = ended;
}

function setExpanded(expanded) {
  fold.setAttribute('aria-expanded', expanded);
  fold.setAttribute('aria-label', expanded ? '詳細を折りたたむ' : '詳細を開く');
  byId('detail-body').hidden = !expanded;
}

function mountMap({ definitions, identities, territory: territoryRows, armies, battles, depots, generals }, send, audio, buildAt) {
  byId('map-title').textContent = definitions.scenario.name;
  byId('atlas-year').textContent = definitions.scenario.start.slice(0, 4);
  const countries = new Map(definitions.countries.map(country => [country.id, { ...country }]));
  function loadIdentities(rows) {
    for (const identity of rows ?? []) {
      const row = countries.get(identity.id);
      if (row) Object.assign(row, { identity, name: identity.name, land: identity.color });
    }
  }
  loadIdentities(identities);
  const actor = countries.get(definitions.scenario.playerCountryId ?? 'fr');
  const states = new Map(definitions.states.map(state => [state.id, state]));
  const provinces = new Map(definitions.provinces.map(province => [province.id, province]));
  const territory = new Map(territoryRows.map(item => [item.id, item]));
  const neighbors = new Map(definitions.provinces.map(province => [province.id, []]));
  for (const { fromId, toId, kind } of definitions.adjacencies) {
    neighbors.get(fromId).push({ id: toId, kind });
    neighbors.get(toId).push({ id: fromId, kind });
  }
  let selectedId;
  let mapArmies = armies;
  const map = createMap(byId('map'), definitions, countries, territory,
    id => selectMapDestination(id), (project, width, height, zoom) => {
      audio.observe(undefined, zoom);
      military.placeMarkers(project, width, height);
    });
  const military = createArmyPanel({
    rows: armies, initialBattles: battles, depots, generals, provinces, countries, map, send, playerName: actor.short,
    open(id, army) {
      if (id) for (const picker of pickers) picker.value = id;
      if (army) {
        audio.observe(provinces.get(id), undefined, army);
        void audio.play('unit');
      }
      showMode('army');
      setExpanded(true);
      byId('detail-body').scrollTop = 0;
    },
    close(id) {
      military.dismiss();
      selectProvince(id);
    },
  });

  function showMode(mode) {
    const army = mode === 'army';
    detailPanel.dataset.mode = mode;
    byId('map').parentElement.dataset.mode = mode;
    detailPanel.setAttribute('aria-label', army ? '選択した軍の詳細' : '選択したプロヴィンスの詳細');
    byId('province-details').hidden = army;
    byId('army-details').hidden = !army;
    byId('army-actions').hidden = !army;
  }

  function selectMapDestination(id, center = false) {
    if (!military.target(id, center)) {
      military.dismiss();
      selectProvince(id, { center });
    }
    for (const picker of pickers) picker.value = id;
  }

  const regionPicker = byId('region-picker');
  for (const view of definitions.atlas.views) regionPicker.add(new Option(view.name, view.id));
  regionPicker.addEventListener('change', () => {
    map.showRegion(regionPicker.value);
    setExpanded(false);
  });

  const search = byId('search-dialog');
  const query = byId('map-search-query'), kind = byId('map-search-kind'), owned = byId('map-search-owned');
  const normalize = value => value.normalize('NFKC').toLocaleLowerCase('ja-JP').trim();
  const locationName = id => provinces.get(id)?.name ?? '';
  function searchMap() {
    const needle = normalize(query.value);
    const army = kind.value === 'army';
    const matches = (army ? mapArmies.filter(row => row.soldiers > 0 && !row.embarked).map(row =>
      ({ id: row.id, name: row.name, ownerId: row.countryId, detail: locationName(row.provinceId) }))
      : [...provinces.values()].map(row => ({ id: row.id, name: row.name, ownerId: territory.get(row.id).ownerId, detail: row.terrain, latin: row.latin })))
      .filter(row => (!owned.checked || row.ownerId === actor.id) &&
        normalize([row.name, row.latin, countries.get(row.ownerId)?.short, row.detail, row.id].join(' ')).includes(needle))
      .sort((a, b) => Number(b.ownerId === actor.id) - Number(a.ownerId === actor.id) || a.name.localeCompare(b.name, 'ja'));
    byId('map-search-count').textContent = matches.length > 45 ? `${matches.length}件中45件を表示` : `${matches.length}件`;
    byId('map-search-results').replaceChildren(...matches.slice(0, 45).map(row => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = row.name;
      const caption = document.createElement('small');
      caption.textContent = [countries.get(row.ownerId)?.short, row.detail].filter(Boolean).join(' · ');
      button.append(caption);
      button.addEventListener('click', () => {
        search.close();
        if (army) military.select(row.id, true);
        else selectMapDestination(row.id, true);
      });
      item.append(button);
      return item;
    }));
  }
  byId('open-map-search').addEventListener('click', () => {
    searchMap();
    search.showModal();
    // Start with results visible. Tapping the field opens the keyboard when needed.
    byId('search-heading').tabIndex = -1;
    byId('search-heading').focus();
  });
  query.addEventListener('input', searchMap);
  kind.addEventListener('change', searchMap);
  owned.addEventListener('change', searchMap);
  byId('map-mode').addEventListener('change', event => map.showMode(event.target.value));

  const legend = byId('legend');
  function showLegend() {
    legend.replaceChildren();
    const landowners = new Set([...territory.values()].map(row => row.ownerId));
    for (const country of countries.values()) {
      if (!landowners.has(country.id)) continue;
      const row = document.createElement('li');
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.background = country.land;
      row.append(swatch, country.identity?.mapName ?? country.short);
      legend.append(row);
    }
    showCountryFlag(byId('current-country-flag'), actor.identity);
    byId('map-title').textContent = actor.identity?.name ?? definitions.scenario.name;
  }
  showLegend();

  function refreshProvincePickers() {
    const optionGroups = document.createDocumentFragment();
    for (const country of definitions.countries) {
      const group = document.createElement('optgroup');
      group.label = country.short;
      for (const province of definitions.provinces) {
        if (territory.get(province.id).ownerId === country.id) {
          group.append(new Option(province.name, province.id));
        }
      }
      if (group.children.length) optionGroups.append(group);
    }
    for (const picker of pickers) {
      const previous = picker.value;
      picker.replaceChildren(optionGroups.cloneNode(true));
      if (provinces.has(previous)) picker.value = previous;
    }
  }
  refreshProvincePickers();
  for (const picker of pickers) picker.addEventListener('change', () => selectMapDestination(picker.value, true));

  function provinceButton(id, kind) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = provinces.get(id).name;
    if (kind === 'sea') {
      const label = document.createElement('span');
      label.className = 'sea';
      label.textContent = ' · 海路';
      button.append(label);
    }
    button.addEventListener('click', () => {
      selectProvince(id, { center: true });
      fold.focus({ preventScroll: true });
    });
    return button;
  }

  function selectProvince(id, { center = false, expanded = true } = {}) {
    const province = provinces.get(id);
    if (!province) return;
    selectedId = id;
    audio.observe(province, undefined, null);
    showMode('province');
    const state = states.get(province.stateId);
    map.select(id, center);
    for (const picker of pickers) picker.value = id;
    byId('detail-category').textContent = province.port ? 'プロヴィンス · 港あり' : 'プロヴィンス';
    byId('detail-title').textContent = province.name;
    byId('detail-state').textContent = state.name;
    updateController(id);
    byId('detail-terrain').textContent = province.terrain;
    const description = byId('detail-description');
    description.textContent = province.description;
    description.hidden = !province.description;
    const sameState = state.provinceIds.filter(other => other !== id);
    byId('state-provinces').hidden = !sameState.length;
    byId('state-links').replaceChildren(...sameState.map(other => provinceButton(other)));
    const connections = neighbors.get(id);
    const links = byId('neighbors');
    links.replaceChildren(...connections.map(link => provinceButton(link.id, link.kind)));
    if (!connections.length) {
      const empty = document.createElement('span');
      empty.className = 'empty';
      empty.textContent = '接続なし';
      links.append(empty);
    }
    byId('detail-body').scrollTop = 0;
    detailPanel.hidden = false;
    setExpanded(expanded);
  }

  function updateController(id) {
    const { ownerId, controllerId, sovereignty } = territory.get(id);
    const owner = countries.get(ownerId);
    byId('detail-owner').textContent = owner.name;
    showCountryFlag(byId('detail-owner-flag'), owner.identity);
    showCountryFlag(byId('detail-controller-flag'), countries.get(controllerId).identity);
    byId('detail-color').style.background = owner.land;
    byId('detail-control-label').textContent = ownerId === controllerId ? '支配国' : '占領国';
    byId('detail-controller').textContent = countries.get(controllerId).name;
    byId('detail-sovereignty-row').hidden = !sovereignty;
    byId('detail-sovereignty').textContent = ({ sovereign: '主権領土', integrating: '統合中', integrated: '統合済み',
      occupied: '軍事占領地', disputed: '係争地', autonomous: '自治領', colony: '植民地',
      subject: '属国', sphere: '勢力圏', satellite: '衛星国', protectorate: '保護国', 'dynastic-union': '同君連合' })[sovereignty] ?? '';
  }

  byId('build-at-province').addEventListener('click', () => buildAt(selectedId));
  fold.addEventListener('click', () => setExpanded(fold.getAttribute('aria-expanded') !== 'true'));
  byId('zoom-in').addEventListener('click', () => map.zoom(1.32));
  byId('zoom-out').addEventListener('click', () => map.zoom(1 / 1.32));
  byId('reset-map').addEventListener('click', () => map.reset());
  byId('map-counts').textContent = `${definitions.provinces.length} プロヴィンス · ${definitions.states.length} ステート`;
  selectProvince(definitions.scenario.defaultProvinceId, {
    center: portraitLayout.matches,
    expanded: !matchMedia('(max-width: 950px), (max-height: 620px)').matches,
  });
  function updateMap(message) {
    let ownershipChanged = false;
    for (const country of message.countries ?? []) {
      const old = countries.get(country.id);
      if (!old) countries.set(country.id, country);
      else Object.assign(old, country, old.identity ? { name: old.identity.name, land: old.identity.color } : {});
    }
    for (const row of message.worldRelations?.statehood?.provinces ?? []) territory.get(row.id).sovereignty = row.status;
    const renamed = Boolean(message.identities?.length);
    const recolored = message.identities?.some(row => countries.get(row.id)?.land !== row.color);
    if (renamed) loadIdentities(message.identities);
    for (const province of message.territory ?? []) {
      if (territory.get(province.id).ownerId !== province.ownerId) ownershipChanged = true;
      territory.set(province.id, province);
    }
    if (ownershipChanged) refreshProvincePickers();
    if (ownershipChanged || recolored) map.refreshOwnership();
    else if (renamed) map.refreshIdentity();
    if (ownershipChanged || renamed) showLegend();
    if ((message.territory?.length || renamed || message.worldRelations?.statehood) && detailPanel.dataset.mode === 'province') updateController(selectedId);
    if (message.armies) mapArmies = message.armies;
    military.update(message);
  }
  return { update: updateMap, openProvince: id => selectProvince(id, { center: true }) };
}

function mountTabs(actions, showDraft) {
  const tabs = [...document.querySelectorAll('.game-tabs [role="tab"]')];
  const panels = tabs.map(tab => byId(tab.getAttribute('aria-controls')));

  let updateDock;
  const navigate = id => selectTab(tabs.findIndex(tab => tab.id === id));

  function selectTab(index) {
    if (index < 0) return;
    if (tabs[index].disabled || tabs[index].getAttribute('aria-selected') === 'true') return;
    tabs.forEach((tab, position) => {
      const active = position === index;
      tab.setAttribute('aria-selected', active);
      tab.tabIndex = active ? 0 : -1;
      panels[position].hidden = !active;
    });
    updateDock?.(tabs[index].id);
    actions[tabs[index].id]?.();
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(index));
    tab.addEventListener('keydown', event => {
      const visible = tabs.filter(row => !row.hidden && !row.disabled);
      const position = visible.indexOf(tab);
      const last = visible.length - 1;
      const destination = visible[{
        ArrowLeft: (position + last) % visible.length, ArrowRight: (position + 1) % visible.length, Home: 0, End: last,
      }[event.key]];
      if (!destination) return;
      event.preventDefault();
      navigate(destination.id);
      destination.focus();
    });
  });
  byId('society-notice').addEventListener('click', () => {
    const index = tabs.findIndex(tab => tab.id === 'society-tab');
    selectTab(index);
    tabs[index].focus();
  });
  byId('levy-politics').addEventListener('click', () => {
    const index = tabs.findIndex(tab => tab.id === 'politics-tab');
    showDraft();
    selectTab(index);
    tabs[index].focus();
  });
  updateDock = mountPortraitNavigation(navigate);
  return navigate;
}

async function start() {
  mountHistoricArtCredits();
  const audio = mountCampaignAudio();
  const launch = await campaignLaunch();
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  let mapPanel;
  let navigate;
  let economyPanel;
  let fiscalPanel;
  let societyPanel;
  let constructionPanel;
  let formationPanel;
  let diplomacyPanel;
  let politicsPanel;
  let strategyPanel;
  let historyDispatch;
  let worldNews;
  let stateFormation;
  let realmPanels;
  let maritimePanel;
  let campaignPanel;
  let playTools;
  let worldPanel;
  let actorId;
  let backgrounded = false;
  function suspendCampaign() {
    if (backgrounded || !campaignPanel) return;
    backgrounded = true;
    worker.postMessage({ type: 'pause', checkpoint: true });
  }
  function showGovernmentPortrait(press) {
    if (!press) return;
    const head = press.leaders[actorId];
    renderHistoricArt(byId('pol-head-portrait'), head?.id, { label: head?.name, miniature: true });
  }
  function renderGovernment(identities) {
    const actor = identities?.find(row => row.id === actorId);
    if (actor) byId('pol-identity').textContent = [actor.name, actor.title, actor.government].join(' · ');
  }
  worker.addEventListener('message', ({ data }) => {
    if (data.type === 'ready') {
      try {
        const send = command => worker.postMessage(command);
        mapPanel = mountMap(data, send, audio, id => {
          navigate('construction-tab');
          constructionPanel.selectSite(id);
        });
        economyPanel = createEconomyPanel(data, send);
        fiscalPanel = mountFiscalPanel(data, send);
        societyPanel = createSocietyPanel(data.society, send, family => {
          navigate('politics-tab');
          politicsPanel.openLaw(family);
        });
        constructionPanel = createConstructionPanel(data.construction, send, id => {
          navigate('map-tab');
          mapPanel.openProvince(id);
        });
        formationPanel = createFormationPanel(data, send);
        diplomacyPanel = createDiplomacyPanel(data, send);
        politicsPanel = createPoliticsPanel(data, send);
        historyDispatch = mountHistoryDispatch(data, launch, send);
        worldNews = mountWorldNews(data, launch);
        stateFormation = mountStateFormation(data, send);
        realmPanels = mountRealmCouncils(data, send);
        strategyPanel = createStrategyPanel(data, send, id => historyDispatch.open(id));
        maritimePanel = createMaritimePanel(data, send);
        const scenario = data.definitions.scenario;
        actorId = scenario.playerCountryId ?? 'fr';
        renderGovernment(data.identities);
        showGovernmentPortrait(data.press);
        const country = data.definitions.countries.find(row => row.id === (scenario.playerCountryId ?? 'fr'));
        byId('economy-heading').textContent = country.short + 'の財政と徴兵';
        byId('society-nation').textContent = country.short + 'の内政';
        longSpeed.hidden = !scenario.grand;
        for (const option of portraitSpeed.options) option.hidden = !scenario.grand && Number(option.value) > 4;
        document.body.classList.toggle('grand', Boolean(scenario.grand));
        navigate = mountTabs({ 'economy-tab': economyPanel.activate, 'society-tab': societyPanel.activate,
          'construction-tab': constructionPanel.activate, 'formation-tab': formationPanel.activate, 'diplomacy-tab': diplomacyPanel.activate,
          'politics-tab': politicsPanel.activate, 'strategy-tab': strategyPanel.activate, 'maritime-tab': maritimePanel.activate,
          'statistics-tab': () => playTools.activate() }, politicsPanel.showDraft);
        controls.forEach(control => { control.disabled = false; });
        showTime(data.time);
        byId('load-status').hidden = true;
        campaignPanel = createCampaignPanel(data, launch, send, ok => audio.play(ok ? 'save' : 'failed', true));
        playTools = mountPlayTools(data, launch, send, navigate, campaignPanel.setAutosave);
        if (data.governance) worldPanel = mountWorldPanel(data, send, navigate);
        if (document.hidden) suspendCampaign();
      } catch (error) {
        showError(error.message);
        worker.terminate();
      }
    } else if (data.type === 'country-identities') {
      mapPanel?.update(data);
      diplomacyPanel?.update(data);
      renderGovernment(data.identities);
    } else if (data.type === 'time' || data.type === 'tick') {
      showTime(data.time);
      if (data.type === 'tick') mapPanel?.update(data);
      economyPanel?.update(data);
      societyPanel?.update(data);
      constructionPanel?.update(data);
      formationPanel?.update(data);
      diplomacyPanel?.update(data);
    } else if (data.type === 'march-preview' || data.type === 'military-result' || data.type === 'economy-result' || data.type === 'formation-result' || data.type === 'treaty-result' || data.type === 'maritime-result' || data.type === 'world-diplomatic-result') {
      if (data.time) showTime(data.time);
      mapPanel?.update(data);
      economyPanel?.update(data);
      societyPanel?.update(data);
      constructionPanel?.update(data);
      formationPanel?.update(data);
      diplomacyPanel?.update(data);
    } else if (data.type === 'governance-denied' || data.type === 'social-result' || data.type === 'construction-result' || data.type === 'politics-result' || data.type === 'strategy-result') {
      if (data.type === 'politics-result' || data.territory?.length) mapPanel?.update(data);
      economyPanel?.update(data);
      societyPanel?.update(data);
      constructionPanel?.update(data);
      formationPanel?.update(data);
      diplomacyPanel?.update(data);
    } else if (data.type === 'realm-council-result' && !data.preview) {
      economyPanel?.update(data);
    } else if (data.type === 'statehood-result' || data.type === 'territory-update') {
      mapPanel?.update(data);
      diplomacyPanel?.update(data);
      economyPanel?.update(data);
      if (data.formations) {
        constructionPanel?.update(data);
        formationPanel?.update(data);
      }
    } else if (data.type === 'treaty-preview' || data.type === 'congress-preview') {
      diplomacyPanel?.update(data);
    } else if (data.type === 'formation-preview' || data.type === 'operation-preview') {
      formationPanel?.update(data);
      diplomacyPanel?.update(data);
    } else if (data.type === 'economy-preview') {
      economyPanel?.update(data);
    } else if (data.type === 'error') {
      showError(data.message);
    }
    if (data.type === 'dispatch-news') {
      showGovernmentPortrait(data.press);
      diplomacyPanel?.update(data);
    }
    if (data.type === 'finance-result') {
      if (data.armies) mapPanel?.update(data);
      economyPanel?.update(data);
      formationPanel?.update(data);
    }
    fiscalPanel?.update(data);
    worldPanel?.update(data);
    politicsPanel?.update(data);
    strategyPanel?.update(data);
    historyDispatch?.update(data);
    worldNews?.update(data);
    stateFormation?.update(data);
    realmPanels?.update(data);
    maritimePanel?.update(data);
    campaignPanel?.update(data);
    playTools?.update(data);
    audio.update(data);
  });
  worker.addEventListener('error', event => {
    showError('時間進行の Worker を起動できませんでした。');
    event.preventDefault();
  });
  toggle.addEventListener('click', () => worker.postMessage({ type: 'toggle-pause' }));
  for (const picker of [longSpeed, portraitSpeed]) picker.addEventListener('change', () =>
    worker.postMessage({ type: 'set-speed', speed: Number(picker.value) }));
  for (const button of speedButtons) {
    button.addEventListener('click', () => worker.postMessage({
      type: 'set-speed',
      speed: Number(button.dataset.speed),
    }));
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) suspendCampaign();
    else backgrounded = false;
  });
  window.addEventListener('pagehide', suspendCampaign);
  window.addEventListener('pageshow', () => {
    if (!document.hidden) backgrounded = false;
  });
  worker.postMessage({ type: 'start-campaign', mode: launch.mode, save: launch.save, seed: launch.seed,
    control: launch.control ?? 'direct', observe: launch.observe, realtime: true });
}

start().catch(error => showError(error.message));
