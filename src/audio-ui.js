import { AudioManager } from './audio-manager.js';
import audioManifest from '../assets/audio/manifest.json' with { type: 'json' };

const audioDay = 86_400_000;
const audioFileBase = new URL('../assets/audio/', import.meta.url);
const audioSceneNames = {
  menu: 'メインメニュー', peace: '平時', growth: '経済発展', court: '宮廷・外交',
  tension: '外交的緊張', war: '戦争', 'major-war': '大規模戦争', revolution: '革命',
  'civil-war': '内戦', crisis: '国家危機', victory: '勝利', defeat: '敗北', end: 'キャンペーン終了',
};

const audioWorldEffects = {
  war: 'declare-war', peace: 'peace-treaty', alliance: 'treaty', outreach: 'proposal',
  letter: 'letter', 'diplomatic-pressure': 'letter', 'trade-accord': 'treaty', trade: 'trade',
  'state-founded': 'state-born', 'state-restored': 'state-born', 'colonial-independence': 'state-born',
  'dynasty-changed': 'ascension', 'ruler-changed': 'ascension', 'civil-war-start': 'revolution',
  'civil-war-end': 'peace-treaty', revolution: 'revolution', bankruptcy: 'default',
  'debt-accord': 'treaty', development: 'research', 'naval-battle': 'sea-battle', law: 'law',
  shipyard: 'build-end', election: 'notice', 'grain-aid': 'convoy', mobilization: 'military-drum',
};
const priorityAudio = ['default', 'revolution', 'declare-war', 'victory', 'defeat', 'peace-treaty', 'sea-battle',
  'battle-start', 'financial-crisis', 'coup', 'ascension', 'state-born', 'siege', 'artillery', 'battle-end'];

export function campaignAudioScene({ menu, ended, outcome, victory, civilWar, crisis, unrest, wars, tension, growth, court }) {
  if (ended) return ['crisis', 'defeat', 'collapse', 'annexed', 'occupation', 'exile', 'insolvency'].includes(outcome)
    ? 'defeat' : outcome === 'peace' ? 'victory' : 'end';
  if (menu) return 'menu';
  if (civilWar) return 'civil-war';
  if (unrest >= 72) return 'revolution';
  if (crisis) return 'crisis';
  if (victory) return victory;
  if (wars >= 3) return 'major-war';
  if (wars) return 'war';
  if (tension) return 'tension';
  if (growth) return 'growth';
  return court ? 'court' : 'peace';
}

export function provinceAudioAmbience({ province, zoom, menu, inside, fleet, army, combat, month }) {
  if (menu || inside) return 'court';
  if (fleet) return fleet === 'port' ? 'harbor' : 'sailing';
  if (zoom < 1.4 || !province) return 'wind';
  if (combat) return 'distant';
  if (army) return army.order ? 'horse' : 'camp';
  if (province.port) return zoom > 2.7 ? 'harbor' : 'waves';
  if (/山|峠/.test(province.terrain)) return 'wind';
  if (/湿|沼/.test(province.terrain)) return month >= 9 || month <= 3 ? 'rain' : 'rural';
  if (province.industry || /工房|鉱山|工業/.test(province.description ?? '')) return 'workshop';
  if (province.latin || /都市|首都|商業/.test(province.description ?? '')) return 'market';
  return zoom > 3.2 && /平|丘/.test(province.terrain) ? 'carriage' : 'rural';
}

function namedAudioEffect(title = '') {
  const signatures = [
    [/帝政|戴冠|即位|皇帝に/, 'ascension'], [/クーデター|ブリュメール|政変|テルミドール/, 'coup'],
    [/革命|武装蜂起|反乱|内戦/, 'revolution'], [/債務再編|破産|債務整理/, 'default'],
    [/資金繰り|財政危機/, 'financial-crisis'], [/開戦|宣戦/, 'declare-war'], [/講和/, 'peace-treaty'],
    [/砲撃/, 'artillery'], [/攻城/, 'siege'], [/海戦/, 'sea-battle'],
    [/入港|帰港|出発港に戻/, 'return-port'], [/出航|出港|乗船|艦隊.*命令/, 'sail'], [/船団|輸送.*到着|上陸/, 'convoy'],
    [/新国家|国家成立|独立を宣言/, 'state-born'], [/建設.*完了|工事.*完了|竣工|完成/, 'build-end'],
    [/建設.*開始|着工/, 'build-start'], [/研究.*完了|技術.*完了|研究.*完成/, 'research'],
    [/輸入|輸出|通商|交易/, 'trade'], [/条約|同盟/, 'treaty'],
    [/外交提案/, 'proposal'], [/書簡/, 'letter'], [/成立|制定|可決|公布/, 'law'],
  ];
  return signatures.find(([pattern]) => pattern.test(title))?.[1];
}

function localAudioBattleResult(battle, country) {
  if (!battle.winner || !['player', 'enemy'].includes(battle.winner)) return 'battle-end';
  const winner = battle.countries?.[battle.winner === 'player' ? 0 : 1];
  return (winner ? winner === country : battle.winner === 'player') ? 'victory' : 'defeat';
}

function audioEventTracker() {
  const seen = new Set();
  return (rows, key, callback, seed) => {
    for (const row of rows ?? []) {
      const id = key(row);
      if (seen.has(id)) continue;
      seen.add(id);
      if (!seed) callback(row);
    }
    while (seen.size > 512) seen.delete(seen.values().next().value);
  };
}

export function createCampaignAudioPresentation(manager, surfaces, now = () => performance.now()) {
  let actor;
  let observer;
  let observation;
  let timestamp;
  let speed = 1;
  let ended;
  let outcome;
  let local = {};
  let world = {};
  let countryArmies;
  let recentResult;
  let recentResultUntil = 0;
  let courtUntil = 0;
  let armyId;
  let province;
  let zoom = 1;
  let fleets;
  let fleetId;
  let openingObserver = false;
  const worldEvents = audioEventTracker();
  const alerts = audioEventTracker();
  const projects = audioEventTracker();
  const battles = audioEventTracker();
  const volleys = audioEventTracker();
  const armyBattles = audioEventTracker();
  const naval = audioEventTracker();
  const journal = audioEventTracker();

  function refresh() {
    const focused = observer ?? actor;
    const watchingOther = focused !== actor;
    const ownArmy = countryArmies?.find(row => row.id === armyId);
    const month = new Date(timestamp ?? Date.UTC(1789, 0, 1)).getUTCMonth() + 1;
    const visibleBattle = countryArmies?.some(row => row.battleId && row.provinceId === province?.id &&
      (row.countryId === focused || zoom > 2.7));
    const fleet = fleets?.find(row => row.id === fleetId);
    const surface = surfaces();
    manager.setAmbience(provinceAudioAmbience({ province, zoom, month, ...surface,
      fleet: surface.maritime && (fleet && ['refit', 'reserve'].includes(fleet.mission) ? 'port' : fleet ? 'sailing' : null),
      army: ownArmy, combat: visibleBattle }));
    const nation = watchingOther ? observation : null;
    const wars = world.wars?.filter(row => row.countries.includes(focused)).length ||
      (watchingOther ? Number(Boolean(nation?.atWar)) : local.campaign?.opponents?.length ?? 0);
    const fiscal = watchingOther ? nation?.fiscal : local.economy?.fiscal;
    const fiscalCrisis = fiscal && ['suspension', 'negotiation', 'insolvent'].includes(fiscal.stage);
    const unrest = watchingOther ? nation?.unrest : local.campaign?.latest?.unrest ?? local.quality?.latest?.unrest;
    const threat = world.containment?.some(row => row.target === focused ||
      (row.countries ?? row.members ?? []).includes(focused)) ||
      (watchingOther ? nation?.relations : local.diplomacy?.countries)?.some(row =>
        !row.atWar && !row.war && (row.opinion ?? row.relation?.opinion ?? 0) < -45);
    const flow = watchingOther ? nation?.budget : local.economy?.flows;
    const growth = (flow?.balance ?? flow?.net ?? 0) > 30 && (unrest ?? 100) < 42 &&
      (watchingOther ? (nation?.account?.food ?? 0) > 0 : (local.economy?.price ?? 100) < 120);
    manager.setScene(campaignAudioScene({ menu: surface.menu, ended, outcome: watchingOther ? null : outcome,
      civilWar: watchingOther ? nation?.civilWar : local.society?.civilWar, unrest,
      crisis: fiscalCrisis || (watchingOther ? nation?.government?.status === 'exile' : local.society?.rebelCapital),
      wars, tension: threat, growth, court: now() < courtUntil, victory: now() < recentResultUntil ? recentResult : null }),
    new Date(timestamp ?? Date.UTC(1789, 0, 1)).getUTCFullYear(), speed);
    manager.considerScene();
  }

  return {
    refresh,
    observe(provinceRow, level, selectedArmy) {
      if (provinceRow !== undefined) province = provinceRow;
      if (level !== undefined) zoom = level;
      if (selectedArmy !== undefined) armyId = selectedArmy;
    },
    fleet(id) { fleetId = id; },
    update(data) {
      const seed = data.type === 'ready';
      const sounds = new Set();
      const queue = id => {
        if (!id || seed) return;
        sounds.add(id);
        if (['letter', 'treaty', 'proposal', 'law', 'ascension'].includes(id)) courtUntil = now() + 80_000;
      };
      const result = data.result;
      const previousTime = timestamp;
      if (data.time) ({ timestamp, speed, ended } = data.time);
      if (data.campaign?.outcome) outcome = data.campaign.outcome.kind;
      if (seed) actor = data.governance?.actor ?? data.definitions.scenario.playerCountryId ?? 'fr';
      const view = data.governance ?? (['governance-state', 'governance-result'].includes(data.type) ? data.view : null);
      if (view?.nation) {
        const next = view.mode === 'spectator' ? view.nation.id : actor;
        openingObserver = next !== observer;
        observer = next;
        observation = view.nation;
        if (openingObserver) recentResultUntil = courtUntil = 0;
      }
      const focused = observer ?? actor;
      const listeningLocal = actor === focused;
      const oldArmies = countryArmies;
      if (data.armies) countryArmies = data.armies;
      if (data.maritime) fleets = data.maritime.fleets;
      if (data.worldRelations) world = data.worldRelations;
      if (data.time && previousTime && new Date(previousTime).getUTCFullYear() < new Date(timestamp).getUTCFullYear()) queue('new-year');

      const previousFiscal = local.economy?.fiscal;
      for (const key of ['economy', 'society', 'campaign', 'quality', 'diplomacy']) if (data[key]) local[key] = data[key];
      if (listeningLocal && data.economy?.fiscal?.stage !== previousFiscal?.stage) {
        if (data.economy?.fiscal?.stage === 'liquidity') queue('financial-crisis');
        if (['suspension', 'insolvent'].includes(data.economy?.fiscal?.stage)) queue('default');
      }
      if (listeningLocal && (data.error || result?.error)) queue('failed');
      if (listeningLocal && !data.preview && !data.error && !result?.error) {
        const successful = {
          'politics-result': namedAudioEffect(result?.title) ?? 'law', 'strategy-result': namedAudioEffect(result?.title),
          'construction-result': 'build-start', 'world-diplomatic-result': namedAudioEffect(result?.title) ?? 'proposal',
          'treaty-result': 'peace-treaty', 'maritime-result': namedAudioEffect(result?.title) ?? 'confirm',
          'finance-result': 'confirm', 'formation-result': 'confirm', 'economy-result': 'confirm',
        };
        queue(successful[data.type]);
      }
      projects(data.construction?.projects?.filter(row => !row.remaining), row => row.id, () => listeningLocal && queue('build-end'), seed);
      alerts(data.quality?.alerts, row => row.id, row => {
        // Battles and diplomacy use structured records below. Ignore private alerts when observing another government.
        if (listeningLocal && !['battle', 'diplomacy'].includes(row.kind)) queue(namedAudioEffect(row.title) ??
          (row.kind === 'crisis' ? 'warning' : 'notice'));
      }, seed);
      volleys(data.battles?.filter(row => row.rounds && !row.endedAt), row => `${row.id}:${row.rounds}`, battle => {
        if (zoom < 2.7 || battle.provinceId !== province?.id || !(battle.countries?.includes(focused) ?? listeningLocal)) return;
        const units = countryArmies?.filter(army => army.battleId === battle.id).flatMap(army => army.land?.units ?? []) ?? [];
        if (battle.rounds % 2 && units.some(unit => /artillery/.test(unit.id) && unit.count)) queue('artillery');
        else if (units.some(unit => /cavalry|hussar|lancer/.test(unit.id) && unit.count)) queue('cavalry');
      }, seed);
      journal(data.campaign?.journal, row => row.id, row => {
        if (listeningLocal && row.timestamp >= timestamp - audioDay) queue(namedAudioEffect(row.title));
      }, seed);
      naval(data.maritime?.events, row => [row.timestamp, row.title, row.detail].join('|'), row => {
        if (listeningLocal) queue(namedAudioEffect(row.title + ' ' + row.detail));
      }, seed);
      battles(data.battles?.flatMap(battle => [
        { battle, status: 'start' }, ...(battle.endedAt ? [{ battle, status: 'end' }] : []),
      ]), ({ battle, status }) => `${battle.id}:${status}`, ({ battle, status }) => {
        if (!(battle.countries?.includes(focused) ?? listeningLocal)) return;
        if (status === 'start' && !battle.endedAt) queue('battle-start');
        if (status === 'end') {
          const sound = localAudioBattleResult(battle, focused);
          queue(sound);
          if (sound !== 'battle-end') {
            recentResult = sound;
            recentResultUntil = now() + 24_000;
          }
        }
      }, seed);
      worldEvents(data.worldRelations?.events, row => [row.timestamp, row.kind, row.countries, row.detail].join('|'), row => {
        if (!row.countries.includes(focused)) return;
        if (row.kind === 'battle' && !listeningLocal) {
          const winner = row.detail.match(/ 勝者 (\w+)/)?.[1];
          if (winner) {
            recentResult = winner === focused ? 'victory' : 'defeat';
            recentResultUntil = now() + 24_000;
            queue(recentResult);
          } else queue('battle-end');
        } else queue(audioWorldEffects[row.kind] ?? namedAudioEffect(row.detail));
      }, seed || openingObserver);
      openingObserver = false;
      armyBattles(data.armies?.filter(row => row.battleId && row.countryId === focused), row => row.battleId,
        () => { if (!listeningLocal) queue('battle-start'); }, seed);
      if (data.armies && oldArmies && !seed) {
        const before = new Map(oldArmies.filter(row => row.countryId === focused).map(row => [row.id, row]));
        for (const row of data.armies) {
          const last = before.get(row.id);
          if (!last) continue;
          if (row.order && !last.order) queue(row.order.kind === 'retreat' ? 'military-drum' : 'march');
          if (!row.order && last.order && row.provinceId !== last.provinceId) queue('arrival');
          if (row.land?.siege && !last.land?.siege) queue('siege');
        }
      }
      const critical = priorityAudio.find(id => sounds.has(id));
      const effect = critical ?? sounds.values().next().value;
      if (effect) {
        manager.speed = speed;
        void manager.effect(effect, Boolean(critical));
      }
    },
  };
}

export function mountCampaignAudio() {
  const get = id => document.getElementById(id);
  const dialog = get('audio-dialog');
  const player = get('audio-player-toggle');
  const library = get('audio-library');
  const settings = [...dialog.querySelectorAll('[data-audio-setting]')];
  let rows;

  function render(manager) {
    const track = manager.current?.track;
    const playing = track && !manager.current.deck.element.paused && manager.musicAllowed();
    for (const input of settings) {
      const value = manager.settings[input.dataset.audioSetting];
      if (input.type === 'range') {
        input.value = Math.round(value * 100);
        input.nextElementSibling.value = input.value + '%';
      } else input.checked = value;
    }
    player.textContent = !manager.enabled ? '音声を有効にする' : playing ? '一時停止' : '再生';
    get('audio-now-playing').textContent = track ? `${track.title}　${track.movement}` : '選択中の曲はありません';
    get('audio-now-credit').textContent = track ? `${track.composer} · ${track.performer}` : '';
    get('audio-status').textContent = manager.status;
    for (const id of ['audio-previous', 'audio-next']) get(id).disabled = !manager.enabled || !manager.musicAllowed() || !manager.available().length;
    for (const [item, controls] of rows ?? []) {
      const excluded = manager.settings.excluded.includes(item.id);
      const favorite = manager.settings.favorites.includes(item.id);
      const inEra = !manager.settings.era || item.year <= manager.year;
      controls.play.disabled = excluded || !inEra || manager.settings.muted || manager.failed.has(item.id);
      controls.play.setAttribute('aria-current', String(track?.id === item.id));
      controls.favorite.setAttribute('aria-pressed', String(favorite));
      controls.exclude.setAttribute('aria-pressed', String(excluded));
      controls.exclude.textContent = excluded ? '再生対象に戻す' : '再生から除外';
      controls.availability.textContent = !inEra ? '作曲年まで再生対象外' : manager.failed.has(item.id) ? '読み込みに失敗しました' : '';
    }
  }

  let storage;
  try { storage = localStorage; } catch { /* Storage may be disabled by browser settings. */ }
  const manager = new AudioManager(audioManifest, { base: audioFileBase, storage, onChange: render });
  const overlay = get('campaign-dialog');
  const presentation = createCampaignAudioPresentation(manager, () => ({
    menu: overlay.open && overlay.hasAttribute('data-start-screen'),
    inside: document.querySelector('#politics-tab[aria-selected="true"], #diplomacy-tab[aria-selected="true"]') !== null,
    maritime: get('maritime-tab').getAttribute('aria-selected') === 'true',
  }));
  const initialAudioView = {};
  const audioFields = ['definitions', 'governance', 'time', 'armies', 'battles', 'economy',
    'society', 'campaign', 'quality', 'worldRelations', 'maritime', 'construction', 'diplomacy'];
  function syncAudioView() {
    if (!manager.enabled && initialAudioView.definitions) presentation.update({ type: 'ready', ...initialAudioView });
    presentation.refresh();
  }

  function makeLibrary() {
    if (rows) return;
    const button = (label, click) => {
      const node = document.createElement('button');
      node.type = 'button';
      node.textContent = label;
      node.addEventListener('click', click);
      return node;
    };
    const flip = (key, id) => {
      const values = manager.settings[key];
      manager.setSettings({ [key]: values.includes(id) ? values.filter(value => value !== id) : [...values, id] });
    };
    rows = new Map();
    for (const track of audioManifest.tracks) {
      const row = document.createElement('li');
      const screenName = `${track.title} ${track.movement}`;
      const play = button(screenName, () => { syncAudioView(); void manager.select(track.id); });
      const credit = document.createElement('p');
      credit.className = 'society-meta';
      credit.textContent = `${track.composer} · ${track.year}年 · ${track.performer} · ${track.recordingYear}年録音`;
      const availability = document.createElement('span');
      availability.className = 'society-meta';
      const actions = document.createElement('div');
      actions.className = 'audio-library-actions';
      const favorite = button('お気に入り', () => flip('favorites', track.id));
      favorite.setAttribute('aria-label', screenName + 'をお気に入りにする');
      const exclude = button('再生から除外', () => flip('excluded', track.id));
      const link = document.createElement('a');
      link.href = track.original;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = '音源と権利';
      const license = document.createElement('a');
      license.href = track.licensePage;
      license.target = '_blank';
      license.rel = 'noopener noreferrer';
      license.textContent = track.license;
      actions.append(favorite, exclude, link, license);
      row.append(play, credit, actions, availability);
      library.append(row);
      rows.set(track, { play, favorite, exclude, availability });
    }
  }

  get('audio-library-details').addEventListener('toggle', event => {
    if (event.currentTarget.open) { makeLibrary(); render(manager); }
  });
  for (const input of settings) input.addEventListener('input', () =>
    manager.setSettings({ [input.dataset.audioSetting]: input.type === 'range' ? input.valueAsNumber / 100 : input.checked }));
  player.addEventListener('click', () => { syncAudioView(); manager.togglePause(); });
  get('audio-next').addEventListener('click', () => { manager.recover(); void manager.advance({ preferScene: false }); });
  get('audio-previous').addEventListener('click', () => { manager.recover(); void manager.advance({ preferScene: false, reverse: true }); });
  get('audio-close').addEventListener('click', () => dialog.close());
  document.addEventListener('click', event => {
    const element = event.target.closest('button, summary, a');
    if (!element || !event.isTrusted) return;
    if (element.matches('[data-open-audio]')) {
      syncAudioView();
      if (!dialog.open) dialog.showModal();
      return;
    }
    if (element === player || element.disabled || element.closest('#audio-dialog')) return;
    manager.recover();
    const sound = element.matches('[role="tab"], [data-dock-tab]') ? 'page' : element.matches('summary, [data-module-group], [aria-expanded]') ? 'expand' : 'press';
    void manager.effect(sound);
  });
  get('sea-fleet-id').addEventListener('change', event => presentation.fleet(event.currentTarget.value));
  document.addEventListener('visibilitychange', () => manager.setHidden(document.hidden));
  window.addEventListener('pagehide', () => manager.setHidden(true));
  window.addEventListener('pageshow', () => manager.setHidden(document.hidden));
  manager.setHidden(document.hidden);

  setInterval(() => {
    if (!manager.enabled) return;
    presentation.fleet(get('sea-fleet-id').value);
    presentation.refresh();
    get('audio-scene').textContent = audioSceneNames[manager.scene];
  }, 800);
  render(manager);
  return {
    ...presentation,
    update(data) {
      if (manager.enabled) presentation.update(data);
      else {
        for (const key of audioFields) if (data[key]) initialAudioView[key] = data[key];
        if (['governance-state', 'governance-result'].includes(data.type) && data.view) initialAudioView.governance = data.view;
      }
    },
    play: (id, critical) => manager.effect(id, critical),
  };
}
