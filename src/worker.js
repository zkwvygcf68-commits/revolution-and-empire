import { advanceNationalFocuses, nationalFocusView } from './focus-campaigns.js';
import { advanceStatutes, statutePanelState } from './statutes.js';
import { advanceRealmCouncils, quoteRealmCouncil, realmCouncilView } from './realm-councils.js';
import { dispatchHeadlines, dispatchNews } from './dispatch-news.js';
import { countryIdentityRows } from './country-identity.js';
import { rolloutView } from './technology-rollout.js';
import { advancePeople, peopleView } from './people.js';
import { fiscalOrderQuote, publicFinanceView } from './finance.js';
import { quoteStateFormation, stateFormationView } from './state-formation.js';
import { describeTerritory, quoteStatehood, restoreStatehoodIdentities } from './statehood.js';
import { noteWorldTimeline, personalOrderType, configureGovernance, governanceCommandDomain, aiControls, resolveAiApproval, takeWorldCountry } from './governance.js';
import { enableNationalContexts, switchWorldActor, forNationalContexts, withNationalContext } from './national-contexts.js';
import { worldObservation } from './observation.js';
import { worldReport } from './world-report.js';
import { orderIntelligence, recordCivilReviewLosses, recordWorldCensus, worldStatistics, worldChronicle } from './world-review.js';
import { advanceCabinetPolicies, cabinetPolicyView, enactCabinetPolicy } from './cabinet-policy.js';
import { updatePopulationPolitics } from './population.js';
import { configureQuality, notifyCampaign, qualityView, recordQualityStatistics } from './quality.js';
import { advanceDevelopment } from './development.js';
import { advanceLandOperations, commandOperation, quoteOperation } from './operations.js';
import { commandInstitution } from './institutions.js';
import { congressQuote } from './congress.js';
import { politicalParties } from './politics.js';
import { advancePopulation } from './population.js';
import { advanceWorldAi } from './world-ai.js';
import { worldDecision, worldRelationsView } from './relations.js';
import { executeWorldOrder } from './world-orders.js';
import { updateGovernments } from './nations.js';
import { advanceHistory } from './history.js';
import { advanceHour, HOUR_MS, SPEEDS, TICK_MS } from './world.js';

import { advanceEconomy, economyView, issueLevy, previewLevy, updateIndustryControl } from './economy.js';
import { advanceDiplomacy, concludeTreaty, declareNavalWar, diplomacyView, previewTreaty } from './diplomacy.js';
import { advanceFormation, formationView, issueFormation, previewFormation } from './formation.js';
import { setConstructionPaused, advancePrivateIndustry, prioritizeConstruction, advanceConstruction, constructionView, refreshConstructionSites, startConstruction } from './construction.js';
import { advanceSociety, enactSocialPolicy, reconcileSociety, recordSocialDraft, societyView } from './society.js';
import { advanceArmies, armyViews, assignGeneral, battleViews, isPlayerArmy, issueMarch, previewMarch, requestRetreat } from './military.js';
import { campaignView, createCampaign, recordTurningPoint, resolveCampaign } from './campaign.js';
import { createSave, restoreSave } from './save.js';
import { advancePolitics, enactPoliticalBill, enactPoliticalPath, politicsView, recognizeNapoleonVictory } from './politics.js';
import { advanceStrategy, commandStrategy, recognizeNationalVictory, settleLegacyFocus, strategyView } from './strategy.js';
import { advanceMaritime, cancelTransport, commandTrade, invalidateSeaControl, issueFleetMission, issueTransport, maritimeColonyCommand, maritimeView, maritimeYardCommand } from './maritime.js';

let world;
let nextTick;
let finishTick;
let realtime = false;
const tickBudgetMs = 24;
let openingDefinitions;
let openingMode;
let openingSeed;
let sentAlerts = -1;
let observerId;

function sendTime(checkpoint = false) {
  self.postMessage({ type: 'time', time: world.time, ...(checkpoint ? { checkpoint } : {}) });
}

function militaryState() {
  return { armies: armyViews(world), battles: battleViews(world), time: world.time,
    generals: [...world.military.generals.values()] };
}

function provinceName(id) {
  return world.military.provinces.get(id)?.name;
}

function territorialViews(rows) {
  return world.statehood ? rows.map(area => ({ ...area, sovereignty: describeTerritory(world, area) })) : rows;
}

function liveCountryDefinitions() {
  return world.statehood?.chronicle.length ? world.definitions.countries : undefined;
}

let publishedIdentities = new Map();

function publishIdentities(announce = true) {
  const changed = [];
  for (const identity of countryIdentityRows(world)) {
    const previous = publishedIdentities.get(identity.id);
    if (JSON.stringify(previous) === JSON.stringify(identity)) continue;
    publishedIdentities.set(identity.id, identity);
    changed.push(identity);
    if (announce && previous && (previous.name !== identity.name || previous.flag !== identity.flag)) {
      const detail = previous.name !== identity.name
        ? previous.name + ' → ' + identity.name
        : identity.name + 'が旗章を変更した。';
      noteWorldTimeline(world, { timestamp: world.time.timestamp, kind: 'country-identity', countries: [identity.id], detail });
    }
  }
  return changed.length ? changed : undefined;
}

let lastPressRevision = '';

function publishDispatch(force = false) {
  const governance = world.governance;
  if (!governance) return;
  const observed = world.nations.states[observerId]?.government;
  const focus = governance.mode === 'spectator' && observed && observed.status !== 'inactive' ? observerId : governance.actor;
  const leaders = dispatchHeadlines(world);
  const revision = JSON.stringify([governance.timeline.length, governance.mode, focus, leaders]);
  if (!force && revision === lastPressRevision) return;
  lastPressRevision = revision;
  return { leaders, news: dispatchNews(world), localNews: dispatchNews(world, focus), focus };
}

function recordBattles() {
  for (const battle of world.military.battles.values()) {
    if (battle.endedAt !== world.time.timestamp) continue;
    recordCivilReviewLosses(world, battle);
    const playerId = world.military.playerCountryId;
    const player = world.definitions.countries.find(row => row.id === playerId).short;
    if (world.governance?.shared && battle.countries) {
      const winner = battle.winner ? battle.countries[battle.winner === 'player' ? 0 : 1] : null;
      worldDecision(world, 'battle', battle.countries, `${provinceName(battle.provinceId)}の会戦。損失 ${battle.losses.player + battle.losses.enemy}人。${winner ? ' 勝者 ' + winner : ''}`);
    }
    if (battle.countries && !battle.countries.includes(playerId)) {
      const names = battle.countries.map(id => world.definitions.countries.find(row => row.id === id).short);
      if (!world.governance?.shared) worldDecision(world, 'battle', battle.countries, provinceName(battle.provinceId) + 'で' + names.join('と') +
        'が会戦。損失 ' + (battle.losses.player + battle.losses.enemy) + '。');
      continue;
    }
    const localWon = battle.winner && (!battle.countries ? battle.winner === 'player' : battle.countries[battle.winner === 'player' ? 0 : 1] === playerId);
    const outcome = localWon ? player + '軍の勝利' : battle.winner ? '敵軍の勝利' : '双方撤退';
    notifyCampaign(world, 'battle', `${provinceName(battle.provinceId)}の会戦`, outcome);
    recordTurningPoint(world, `${provinceName(battle.provinceId)}の会戦`, outcome, battle.id);
    const merit = recognizeNapoleonVictory(world, battle);
    if (merit) recordTurningPoint(world, merit.title, merit.detail);
    for (const note of recognizeNationalVictory(world, battle)) recordTurningPoint(world, note.title, note.detail);
  }
}

function advanceProjects(daily) {
  if (!world.governance?.shared) {
    const completed = advanceConstruction(world);
    advanceFormation(world);
    return completed;
  }
  let completed = false;
  for (const [id, { construction, formation }] of Object.entries(world.nationalContexts)) {
    let building = daily;
    if (!building) for (const project of construction.current.values()) {
      if (!project.goods && !project.paused && project.remaining > 0) {
        building = true;
        break;
      }
    }
    let training = false;
    for (const job of formation.jobs.values()) {
      if (job.completedAt === null) {
        training = true;
        break;
      }
    }
    if (building || training) withNationalContext(world, id, () => {
      if (building) completed = advanceConstruction(world) || completed;
      if (training) advanceFormation(world);
    });
  }
  return completed;
}

function scheduleTick() {
  clearTimeout(nextTick);
  if (world.time.paused) return;

  const batch = Math.max(1, Math.floor(world.time.speed / 10));
  // High speeds group hourly updates, with a stop after any hour that triggers a pause.
  nextTick = setTimeout(() => {
    const revision = world.society.revision;
    const economyRevision = world.economy.revision;
    const diplomacyRevision = world.diplomacy.revision;
    const statehoodRevision = world.statehood?.chronicle.length;
    const changed = new Map();
    let building = false;
    let depotsChanged = false;
    let index = 0;
    function advanceSlice() {
      const deadline = realtime ? performance.now() + tickBudgetMs : Infinity;
      for (; index < batch && advanceHour(world); index++) {
        const daily = world.time.timestamp % (24 * HOUR_MS) === 0;
        let focusTerritory;
        if (daily) {
          updateGovernments(world);
          advancePeople(world);
          advanceRealmCouncils(world);
          advanceCabinetPolicies(world);
          focusTerritory = advanceNationalFocuses(world);
          if (focusTerritory.length) refreshConstructionSites(world);
        }
        if (daily && world.governance?.shared) forNationalContexts(world, id => {
          if (!world.nations.states[id].government.capital) return;
          for (const event of advancePolitics(world)) {
            if (event.title.includes('選挙')) worldDecision(world, 'election', [id], event.title + '。' + event.detail);
            recordTurningPoint(world, event.title, event.detail);
          }
          advanceStatutes(world, id);
        });
        else for (const event of advancePolitics(world)) recordTurningPoint(world, event.title, event.detail);
        const previousSocialEvent = world.society.events[0];
        const previousDiplomaticEvent = world.diplomacy.events[0];
        const historicalChanges = focusTerritory ?? [];
        for (const note of advanceHistory(world)) {
          recordTurningPoint(world, note.title, note.detail);
          if (note.territory) historicalChanges.push(...note.territory);
        }
        for (const event of advanceMaritime(world)) recordTurningPoint(world, event.title, event.detail);
        if (world.time.timestamp % (24 * HOUR_MS) === 0) {
          for (const note of advanceDevelopment(world)) recordTurningPoint(world, note.title, note.detail);
        }
        advanceEconomy(world);
        const previousCensus = world.population?.month;
        if (daily) advancePopulation(world);
        if (world.governance?.shared) {
          if (daily) forNationalContexts(world, id => {
            if (!world.nations.states[id].government.capital) return;
            if (previousCensus !== world.population.month) updatePopulationPolitics(world);
            advanceSociety(world);
          });
        } else advanceSociety(world);
        const territory = [...historicalChanges, ...(world.revolutionControl ?? []), ...(world.overseasControl ?? []), ...advanceArmies(world)];
        world.revolutionControl = null;
        world.overseasControl = null;
        for (const row of territory) changed.set(row.id, row);
        if (territory.length) invalidateSeaControl(world);
        if (territory.length) updateGovernments(world);
        if (world.governance?.shared) {
          if (daily || territory.length) forNationalContexts(world, () => reconcileSociety(world));
        } else reconcileSociety(world);
        updateIndustryControl(world, territory);
        building ||= [...world.construction.current.values()].some(project => project.remaining > 0);
        const completed = advanceProjects(daily);
        advanceLandOperations(world);
        const entered = advanceDiplomacy(world);
        const settled = advanceWorldAi(world);
        if (world.time.timestamp % (24 * HOUR_MS) === 0) advancePrivateIndustry(world);
        for (const row of settled) changed.set(row.id, row);
        if (settled.length) {
          updateGovernments(world);
          updateIndustryControl(world, settled);
          refreshConstructionSites(world);
          invalidateSeaControl(world);
        }
        depotsChanged ||= Boolean(territory.length || settled.length || completed || entered);
        recordBattles();
        for (const note of advanceStrategy(world)) recordTurningPoint(world, note.title, note.detail);
        for (const country in world.nationalContexts) {
          if (country !== world.military.playerCountryId &&
            world.nationalContexts[country].strategy?.active?.finish <= world.time.timestamp) {
            withNationalContext(world, country, () => settleLegacyFocus(world));
          }
        }
        if (world.campaign) {
          for (const [events, previous] of [[world.society.events, previousSocialEvent], [world.diplomacy.events, previousDiplomaticEvent]]) {
            const earlier = previous ? events.indexOf(previous) : events.length;
            for (const event of events.slice(0, earlier < 0 ? events.length : earlier).reverse()) {
              recordTurningPoint(world, event.title, event.detail);
            }
          }
          resolveCampaign(world);
        }
        if (world.time.timestamp % (24 * HOUR_MS) === 0 || world.time.ended) {
          const identities = publishIdentities();
          if (identities) self.postMessage({ type: 'country-identities', identities });
          recordQualityStatistics(world, world.nations ? undefined : economyView(world));
          recordWorldCensus(world, world.time.ended);
        }
        if (realtime && index + 1 < batch && !world.time.paused && performance.now() >= deadline) {
          index++;
          nextTick = setTimeout(advanceSlice, 0);
          return;
        }
      }
      publishTick();
      scheduleTick();
    }

    function publishTick() {
      finishTick = null;
      const territory = [...changed.values()];
      const diplomacy = diplomacyRevision !== world.diplomacy.revision || territory.length ? diplomacyView(world) : undefined;
      const society = revision !== world.society.revision || territory.length || diplomacy ? societyView(world) : undefined;
      const construction = building || territory.length || economyRevision !== world.economy.revision || world.time.ended
        ? constructionView(world) : undefined;
      const alertCount = world.quality.nextAlert;
      const quality = sentAlerts === alertCount ? undefined : qualityView(world);
      sentAlerts = alertCount;
      self.postMessage({ type: 'tick', quality, ...militaryState(), territory: territorialViews(territory),
        countries: territory.length || statehoodRevision !== world.statehood?.chronicle.length ? liveCountryDefinitions() : undefined,
        society, construction, diplomacy, campaign: campaignView(world), politics: politicsView(world), strategy: strategyView(world), worldRelations: worldRelationsView(world), maritime: maritimeView(world),
        depots: depotsChanged ? world.military.depots : undefined, economy: economyView(world), formation: formationView(world) });
      const press = publishDispatch();
      if (press) self.postMessage({ type: 'dispatch-news', press });
    }

    // Flush the current partial batch before any command can change its world.
    finishTick = publishTick;
    advanceSlice();
  }, TICK_MS * batch / world.time.speed);
}

self.onmessage = ({ data: command }) => {
  try {
    if (finishTick) {
      finishTick();
      scheduleTick();
    }
    dispatchWorkerCommand(command);
  } finally {
    if (world && !['start-campaign', 'save-campaign'].includes(command?.type)) {
      const identities = publishIdentities();
      if (identities) self.postMessage({ type: 'country-identities', identities });
      const press = publishDispatch();
      if (press) self.postMessage({ type: 'dispatch-news', press });
    }
  }
};

function dispatchWorkerCommand(command) {
  if (!command || typeof command !== 'object') return;
  if (command.type === 'start-campaign' && !world) {
    realtime = command.realtime === true;
    boot(command);
    return;
  }
  if (!world) return;
  const { time } = world;
  const domain = governanceCommandDomain(command, world.governance?.shared);
  if (domain && world.governance && aiControls(world, world.governance.actor, domain)) {
    self.postMessage({ type: 'governance-denied', requestId: command.requestId, result: { error: 'この命令は現在AIが担当しています。' } });
    return;
  }
  switch (command.type) {
    case 'realm-council-state':
      self.postMessage({ type:'realm-council-state',view:realmCouncilView(world,
        world.governance?.mode==='spectator' && world.nations.states[observerId] ? observerId : world.military.playerCountryId) });
      return;
    case 'realm-council-preview':
    case 'realm-council-order': {
      const preview=command.type==='realm-council-preview';
      const actor=preview && world.governance?.mode==='spectator' && world.nations.states[observerId] ? observerId : world.military.playerCountryId;
      const order={ ...command,type:'realm-politics',managed:false };
      const result=preview ? quoteRealmCouncil(world,actor,order) : executeWorldOrder(world,actor,order);
      self.postMessage({ type:'realm-council-result',requestId:command.requestId,preview,result,
        ...(preview ? {} : { view:realmCouncilView(world,actor), politics:politicsView(world),economy:economyView(world) }) });
      return;
    }
    case 'people-state':
      self.postMessage({ type: 'people-state', view: peopleView(world, world.military.playerCountryId, true) });
      return;
    case 'people-order': {
      const order = command.order;
      const result = !order ? { error: '人事の命令が無効です。' } : executeWorldOrder(world, world.military.playerCountryId, { ...order, type: personalOrderType(order.action) });
      self.postMessage({ type: 'people-result', requestId: command.requestId, result, ...militaryState(),
        view: peopleView(world, world.military.playerCountryId, true), politics: politicsView(world), maritime: maritimeView(world) });
      return;
    }
    case 'state-formation-list':
      self.postMessage({ type: 'state-formation-list', view: stateFormationView(world, world.military.playerCountryId) });
      return;
    case 'statehood-preview':
    case 'statehood-order': {
      const preview = command.type === 'statehood-preview';
      const result = preview ? (command.formation ? quoteStateFormation : quoteStatehood)(world, world.military.playerCountryId, command) :
        executeWorldOrder(world, world.military.playerCountryId, { ...command, type: 'statehood' });
      if (result.territory?.length && !preview) {
        updateGovernments(world);
        updateIndustryControl(world, result.territory);
        invalidateSeaControl(world);
      }
      self.postMessage({ type: 'statehood-result', requestId: command.requestId, preview, result,
        territory: preview ? [] : territorialViews(result.territory ?? []), countries: liveCountryDefinitions(),
        ...(!preview && command.formation ? { formations: stateFormationView(world, world.military.playerCountryId), ...militaryState(),
          construction: constructionView(world), formation: formationView(world), maritime: maritimeView(world) } : {}),
        worldRelations: worldRelationsView(world), diplomacy: diplomacyView(world), economy: economyView(world) });
      return;
    }
    case 'governance-state':
    case 'governance-observe':
      if (command.type === 'governance-observe' && world.nations?.states[command.country]) observerId = command.country;
      self.postMessage({ type: 'governance-state', view: worldObservation(world, observerId, command) });
      return;
    case 'world-statistics':
    case 'world-chronicle':
      if (world.governance) self.postMessage({ type: command.type, requestId: command.requestId,
        view: command.type === 'world-statistics' ? worldStatistics(world, command) : worldChronicle(world, command) });
      return;
    case 'world-report':
      if (world.governance) self.postMessage({ type: command.type, requestId: command.requestId, view: worldReport(world, command) });
      return;
    case 'world-intelligence':
      if (world.governance) {
        const result = orderIntelligence(world, command.country);
        self.postMessage({ type: 'world-intelligence', result, economy: result.error ? undefined : economyView(world) });
      }
      return;
    case 'cabinet-policies':
    case 'cabinet-policy': {
      if (!world.governance || world.governance.mode === 'spectator') return;
      const actor = world.governance.actor;
      const result = command.type === 'cabinet-policy' ? enactCabinetPolicy(world, actor, command.axis, command.choice, false, command.emergency === true) : null;
      if (result?.title) recordTurningPoint(world, result.title);
      self.postMessage({ type: 'cabinet-policies', requestId: command.requestId, result, policies: cabinetPolicyView(world, actor),
        ...(result?.title ? { economy: economyView(world), politics: politicsView(world), campaign: campaignView(world) } : {}) });
      return;
    }
    case 'governance-config': {
      const result = configureGovernance(world, command);
      self.postMessage({ type: 'governance-result', result, view: worldObservation(world, observerId) });
      return;
    }
    case 'governance-approval': {
      const result = resolveAiApproval(world, command.id, command.accepted);
      if (result.territory?.length) {
        updateGovernments(world);
        updateIndustryControl(world, result.territory);
        refreshConstructionSites(world);
        invalidateSeaControl(world);
      }
      self.postMessage({ type: 'governance-result', result, view: worldObservation(world, observerId) });
      if (result.territory?.length) self.postMessage({ type: 'territory-update', territory: territorialViews(result.territory), countries: liveCountryDefinitions() });
      return;
    }
    case 'governance-takeover': {
      if (!world.nationalContexts?.[command.country] || !world.nations.states[command.country].government.seat || time.ended) {
        self.postMessage({ type: 'governance-takeover', result: { error: '存続している国家を選んでください。' }, save: null });
        return;
      }
      try {
        const saved = JSON.parse(JSON.stringify(createSave(world)));
        const candidate = restoreSession(openingDefinitions, world.definitions.scenario.id, openingSeed, saved);
        const result = takeWorldCountry(candidate, command.country);
        if (!result.error) {
          time.paused = true;
          clearTimeout(nextTick);
          sendTime();
        }
        self.postMessage({ type: 'governance-takeover', result, save: result.error ? null : createSave(candidate) });
      } catch (error) {
        self.postMessage({ type: 'governance-takeover', result: { error: error.message }, save: null });
      }
      return;
    }
    case 'save-campaign':
      self.postMessage({ type: 'campaign-save', requestId: command.requestId, save: createSave(world) });
      return;
    case 'quality-config': {
      const result = configureQuality(world, command);
      self.postMessage({ type: 'quality-result', quality: qualityView(world), economy: economyView(world), result });
      return;
    }
    case 'quality-statistics':
      self.postMessage({ type: 'quality-statistics', quality: qualityView(world), statistics: world.quality.statistics });
      return;
    case 'validate-campaign-save': {
      let save = null;
      try {
        const candidate = restoreSession(openingDefinitions, openingMode, openingSeed, command.save);
        validateRestoredWorld(candidate);
        save = createSave(candidate);
      } catch {
        // Imported data is validated in a separate world before it can reach an existing slot.
      }
      self.postMessage({ type: 'campaign-import', requestId: command.requestId, save });
      return;
    }
    case 'fleet-mission':
    case 'fleet-transport':
    case 'fleet-cancel':
    case 'yard-order':
    case 'colony-order':
    case 'trade-order':
    case 'naval-war': {
      const actions = {
        'fleet-mission': () => issueFleetMission(world, command),
        'fleet-transport': () => issueTransport(world, command),
        'fleet-cancel': () => cancelTransport(world, command.fleetId),
        'trade-order': () => commandTrade(world, command),
        'naval-war': () => declareNavalWar(world, command.countryId),
        'yard-order': () => maritimeYardCommand(world, command),
        'colony-order': () => maritimeColonyCommand(world, command),
      };
      const result = actions[command.type]();
      if (!result.error && !command.preview) recordTurningPoint(world, result.title, result.detail);
      if (result.territory?.length) {
        updateGovernments(world);
        updateIndustryControl(world, result.territory);
        refreshConstructionSites(world);
        invalidateSeaControl(world);
      }
      self.postMessage({ type: 'maritime-result', requestId: command.requestId, result, ...militaryState(),
        territory: territorialViews(result.territory ?? []), countries: result.territory?.length ? liveCountryDefinitions() : undefined, society: result.territory ? societyView(world) : undefined,
        construction: result.territory ? constructionView(world) : undefined, worldRelations: worldRelationsView(world),
        maritime: maritimeView(world), diplomacy: diplomacyView(world), depots: world.military.depots,
        economy: economyView(world), campaign: campaignView(world) });
      return;
    }
    case 'focus-campaign-state':
    case 'focus-campaign-order': {
      const publishing = command.type === 'focus-campaign-order';
      const observing = world.governance?.mode === 'spectator';
      const actor = world.military.playerCountryId;
      const viewed = observing && world.nations.states[observerId] ? observerId : actor;
      const result = publishing ? executeWorldOrder(world,actor,{ type:'national-focus',action:command.action,id:command.id }) : undefined;
      self.postMessage({ type:'focus-campaign-state',requestId:command.requestId,result,
        view:nationalFocusView(world,viewed,command.id,observing || aiControls(world,actor,'politics')) });
      return;
    }
    case 'development-sites':
      self.postMessage({ type: 'development-sites', rollout: rolloutView(world, world.military.playerCountryId) });
      return;
    case 'strategy-development':
    case 'strategy-ai-mode':
    case 'strategy-advisor':
    case 'strategy-focus':
    case 'strategy-event': {
      const result = commandStrategy(world, command);
      if (!result.error && result.detail) recordTurningPoint(world, result.title, result.detail);
      if (result.territory?.length) {
        updateGovernments(world);
        updateIndustryControl(world, result.territory);
        refreshConstructionSites(world);
        invalidateSeaControl(world);
      }
      self.postMessage({ type: 'strategy-result', requestId: command.requestId, result,
        territory: result.territory?.length ? territorialViews(result.territory) : undefined,
        countries: result.territory?.length ? liveCountryDefinitions() : undefined,
        rollout: command.type === 'strategy-development' && ['deploy', 'withdraw'].includes(command.action)
          ? rolloutView(world, world.military.playerCountryId) : undefined,
        strategy: strategyView(world), economy: economyView(world), diplomacy: diplomacyView(world),
        politics: politicsView(world), society: societyView(world), campaign: campaignView(world), construction: constructionView(world),
        worldRelations: worldRelationsView(world) });
      return;
    }
    case 'political-path':
    case 'political-bill': {
      const result = command.type === 'political-path' ? enactPoliticalPath(world, command.action) : enactPoliticalBill(world, command);
      if (!result.error) recordTurningPoint(world, result.title, result.detail);
      self.postMessage({ type: 'politics-result', requestId: command.requestId, result, politics: politicsView(world),
        economy: economyView(world), society: societyView(world), construction: constructionView(world), campaign: campaignView(world), strategy: strategyView(world) });
      return;
    }
    case 'statutes-state': {
      const actor = world.governance?.mode === 'spectator' ? observerId : world.military.playerCountryId;
      self.postMessage({ type: 'statutes-state', view: statutePanelState(world, actor, command.family) });
      return;
    }
    case 'institution-order': {
      const actor = world.military.playerCountryId;
      const result = world.governance?.shared ? executeWorldOrder(world, actor, { ...command, type: 'institution' })
        : commandInstitution(world, actor, command, politicalParties(world));
      self.postMessage({ type: 'politics-result', requestId: command.requestId, result, politics: politicsView(world),
        economy: economyView(world), society: societyView(world), campaign: campaignView(world) });
      return;
    }
    case 'congress-preview':
      self.postMessage({ type: 'congress-preview', requestId: command.requestId,
        result: congressQuote(world, world.military.playerCountryId, command) });
      return;
    case 'world-diplomatic-order':
    case 'revolution-accord': {
      const result = command.type === 'revolution-accord' ? executeWorldOrder(world, world.military.playerCountryId, command) :
        executeWorldOrder(world, world.military.playerCountryId, {
          type: ['alliance', 'improve', 'war', 'guarantee', 'access', 'dynasty', 'join-war', 'congress', 'non-aggression', 'commercial-agreement', 'containment'].includes(command.action) ? command.action : null,
          target: command.countryId, warId: command.warId, summit: command.summit, clauses: command.clauses, opponent: command.opponent, aim: command.aim,
          partner: command.partner,
        });
      if (!result.error && command.type !== 'revolution-accord') recordTurningPoint(world, result.title, result.detail);
      if (result.territory?.length) {
        updateGovernments(world);
        updateIndustryControl(world, result.territory);
        refreshConstructionSites(world);
        invalidateSeaControl(world);
      }
      self.postMessage({ type: 'world-diplomatic-result', requestId: command.requestId, result, ...militaryState(),
        territory: territorialViews(result.territory ?? []), countries: result.territory?.length ? liveCountryDefinitions() : undefined, economy: economyView(world), diplomacy: diplomacyView(world), maritime: maritimeView(world),
        society: societyView(world), politics: politicsView(world), construction: constructionView(world),
        worldRelations: worldRelationsView(world), campaign: campaignView(world), depots: world.military.depots });
      return;
    }
    case 'preview-treaty':
      self.postMessage({ type: 'treaty-preview', requestId: command.requestId, result: previewTreaty(world, command) });
      return;
    case 'conclude-treaty': {
      const result = concludeTreaty(world, command);
      if (result.territory?.length) {
        updateGovernments(world);
        updateIndustryControl(world, result.territory);
      }
      if (!result.error) invalidateSeaControl(world);
      if (!result.error && world.campaign) {
        recordTurningPoint(world, result.title, world.diplomacy.events[0]?.detail);
        resolveCampaign(world);
      }
      self.postMessage({ type: 'treaty-result', requestId: command.requestId,
        result, territory: territorialViews(result.territory ?? []), countries: result.territory?.length ? liveCountryDefinitions() : undefined, ...militaryState(), economy: economyView(world),
        diplomacy: diplomacyView(world), society: societyView(world), formation: formationView(world),
        construction: constructionView(world), campaign: campaignView(world), politics: politicsView(world), strategy: strategyView(world), worldRelations: worldRelationsView(world), maritime: maritimeView(world) });
      if (time.paused) clearTimeout(nextTick);
      return;
    }
    case 'preview-operation':
      self.postMessage({ type: 'operation-preview', requestId: command.requestId,
        result: quoteOperation(world, world.military.playerCountryId, command) });
      return;
    case 'land-operation': {
      const result = commandOperation(world, world.military.playerCountryId, command);
      if (!result.error) recordTurningPoint(world, result.title);
      self.postMessage({ type: 'formation-result', requestId: command.requestId, result,
        ...militaryState(), economy: economyView(world), formation: formationView(world), campaign: campaignView(world) });
      return;
    }
    case 'preview-formation':
      self.postMessage({ type: 'formation-preview', requestId: command.requestId, result: previewFormation(world, command) });
      return;
    case 'issue-formation': {
      const result = issueFormation(world, command);
      self.postMessage({ type: 'formation-result', requestId: command.requestId, result,
        ...militaryState(), economy: economyView(world), formation: formationView(world), politics: politicsView(world),
        society: societyView(world), construction: constructionView(world) });
      return;
    }
    case 'construction-priority': {
      const result = prioritizeConstruction(world, command.projectId, command.direction);
      self.postMessage({ type: 'construction-result', requestId: command.requestId, result,
        construction: constructionView(world), economy: economyView(world) });
      return;
    }
    case 'construction-pause':
    case 'construction-batch':
    case 'start-construction': {
      const place = order => world.relations
        ? executeWorldOrder(world, world.military.playerCountryId, { ...order, type: 'build' })
        : startConstruction(world, order);
      const result = command.type === 'construction-pause' ? setConstructionPaused(world, command.projectId, command.paused)
        : command.type === 'construction-batch'
          ? Array.isArray(command.orders) && command.orders.length > 0 && command.orders.length <= 12 &&
            command.orders.every(order => order && typeof order === 'object')
            ? { orders: command.orders.map(place) } : { error: '工事は1～12件選んでください。' }
          : place(command);
      self.postMessage({ type: 'construction-result', requestId: command.requestId, result,
        construction: constructionView(world), economy: economyView(world), society: societyView(world), politics: politicsView(world) });
      return;
    }
    case 'finance-statistics':
      if (world.nations) self.postMessage({ type: 'finance-statistics',
        fiscal: publicFinanceView(world, world.military.playerCountryId, undefined, true) });
      return;
    case 'finance-order': {
      const order = command.order;
      const allowed = ['budget-plan', 'fiscal-equity', 'fiscal-reform', 'fiscal-debt', 'fiscal-demobilize'];
      const actor = world.military.playerCountryId;
      const result = !allowed.includes(order?.type) ? { error: '財政命令を選んでください。' } :
        command.preview === true ? fiscalOrderQuote(world, actor, order) : executeWorldOrder(world, actor, order);
      self.postMessage({ type: 'finance-result', requestId: command.requestId, preview: command.preview === true,
        result, economy: economyView(world), ...(!command.preview && !result.error ? { ...militaryState(), politics: politicsView(world), formation: formationView(world) } : {}) });
      return;
    }
    case 'preview-levy':
      self.postMessage({ type: 'economy-preview', requestId: command.requestId,
        result: previewLevy(world, command.armyId, command.amount) });
      return;
    case 'issue-levy': {
      const result = issueLevy(world, command);
      if (!result.error) recordSocialDraft(world, result.amount);
      if (!result.error) recordTurningPoint(world, `${result.armyName}を徴兵で増強`, `${result.amount}人を配属しました。`);
      self.postMessage({ type: 'economy-result', requestId: command.requestId,
        result, ...militaryState(), economy: economyView(world), society: societyView(world), construction: constructionView(world), campaign: campaignView(world), politics: politicsView(world) });
      return;
    }
    case 'social-policy': {
      const result = world.nations ? executeWorldOrder(world, world.military.playerCountryId, command) : enactSocialPolicy(world, command);
      if (!result.error && command.action !== 'reform') {
        const event = world.society.events[0];
        recordTurningPoint(world, event.title, event.detail);
      } else if (!result.error) {
        recordTurningPoint(world, result.title, result.detail ?? world.society.events[0]?.detail);
      }
      self.postMessage({ type: 'social-result', requestId: command.requestId,
        result, economy: economyView(world), society: societyView(world), construction: constructionView(world), campaign: campaignView(world), politics: politicsView(world) });
      return;
    }
    case 'preview-march': {
      const result = isPlayerArmy(world, command.armyId)
        ? previewMarch(world, command.armyId, command.destinationId, HOUR_MS)
        : { error: '味方の軍を選んでください。' };
      self.postMessage({ type: 'march-preview', requestId: command.requestId, result });
      return;
    }
    case 'issue-march':
    case 'retreat-army':
    case 'assign-general': {
      let result = { error: '味方の軍を選んでください。' };
      if (isPlayerArmy(world, command.armyId)) {
        if (command.type === 'issue-march') {
          result = world.relations ? executeWorldOrder(world, world.military.playerCountryId, { ...command, type: 'move' }) :
            issueMarch(world, command.armyId, command.destinationId, HOUR_MS, command.group === true);
        } else if (command.type === 'retreat-army') {
          result = requestRetreat(world, command.armyId);
        } else {
          result = assignGeneral(world, command.armyId, command.generalId);
        }
      }
      if (result.territory?.length) {
        updateGovernments(world);
        if (world.governance?.shared) forNationalContexts(world, () => reconcileSociety(world));
        else reconcileSociety(world);
        updateIndustryControl(world, result.territory);
      }
      const controlChanged = Boolean(result.territory?.length);
      if (!result.error) {
        if (command.type === 'issue-march') {
          recordTurningPoint(world, `${world.military.troops.get(command.armyId).name}に進軍を命令`, `目的地 ${provinceName(command.destinationId)}`);
        } else if (command.type === 'retreat-army') {
          recordBattles();
        }
        resolveCampaign(world);
      }
      self.postMessage({ type: 'military-result', requestId: command.requestId, error: result.error,
        territory: territorialViews(result.territory ?? []), countries: result.territory?.length ? liveCountryDefinitions() : undefined, ...militaryState(), society: controlChanged ? societyView(world) : undefined,
        construction: controlChanged ? constructionView(world) : undefined,
        economy: controlChanged ? economyView(world) : undefined,
        diplomacy: controlChanged ? diplomacyView(world) : undefined, campaign: campaignView(world), politics: politicsView(world), strategy: strategyView(world) });
      if (time.paused) clearTimeout(nextTick);
      return;
    }
    case 'toggle-pause':
      if (time.ended) return;
      time.paused = !time.paused;
      break;
    case 'pause':
      if (time.paused && command.checkpoint !== true) return;
      time.paused = true;
      break;
    case 'set-speed':
      if (time.ended || !SPEEDS.includes(command.speed) || time.speed === command.speed) return;
      if (command.speed > 4 && !world.definitions.scenario.grand) return;
      time.speed = command.speed;
      break;
    default:
      return;
  }
  sendTime(command.type === 'pause' && command.checkpoint === true);
  scheduleTick();
}

function validateRestoredWorld(candidate) {
  campaignView(candidate);
  armyViews(candidate);
  battleViews(candidate);
  diplomacyView(candidate);
  constructionView(candidate);
  formationView(candidate);
  politicsView(candidate);
  strategyView(candidate);
  maritimeView(candidate);
  recordQualityStatistics(candidate, economyView(candidate));
}

function restoreSession(definitions, mode, seed, save) {
  if (save?.scenarioId !== mode && !(save?.governance?.mode === 'spectator' && mode?.startsWith('grand-'))) {
    throw Error('シナリオが一致しません。');
  }
  if (save.version >= 24 && !['classic', 'expanded'].includes(save.atlasEdition)) throw Error('地図の保存形式が無効です。');
  const candidate = createCampaign(definitions, save?.governance?.shared ? `grand-${save.governance.anchor}` : mode, seed,
    save.version >= 24 ? save.atlasEdition : 'classic');
  if (save?.governance?.shared) {
    enableNationalContexts(candidate);
    if (save.version >= 20) restoreStatehoodIdentities(candidate, save.statehood);
    if (save.governance.actor !== save.governance.anchor) switchWorldActor(candidate, save.governance.actor);
  } else if (candidate.statehood && save?.version >= 20) {
    restoreStatehoodIdentities(candidate, save.statehood);
  }
  restoreSave(candidate, save);
  recordWorldCensus(candidate);
  return candidate;
}

async function loadData(path) {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error(`シナリオデータを読み込めませんでした（HTTP ${response.status}）。`);
  return response.json();
}

async function boot({ mode, save, seed, control, observe, atlas }) {
  try {
    const [map, military, economy, society, construction, formation, diplomacy, campaign, politics, strategy, maritime, nations, history, relations, industry, land, institutions, overseas, navy, colonies, development, nationalStories, finance, people, nationalProgrammes, atlasSurvey, atlasRegions, focusCampaigns, nationalCouncils] = await Promise.all([
      loadData('./data/europe-1789.json'),
      loadData('./data/military-1789.json'),
      loadData('./data/economy-1789.json'),
      loadData('./data/society-1789.json'),
      loadData('./data/construction-1789.json'),
      loadData('./data/formation-1789.json'),
      loadData('./data/diplomacy-1789.json'),
      loadData('./data/campaign-1792.json'),
      loadData('./data/politics-france.json'),
      loadData('./data/strategy-france.json'),
      loadData('./data/maritime.json'),
      loadData('./data/nations-1789.json'),
      loadData('./data/history-1789.json'),
      loadData('./data/relations-1789.json'),
      loadData('./data/industry-1789.json'),
      loadData('./data/land-1789.json'),
      loadData('./data/institutions-1789.json'),
      loadData('./data/overseas-1789.json'),
      loadData('./data/navy-1789.json'),
      loadData('./data/colonies-1789.json'),
      loadData('./data/development-1789.json'),
      loadData('./data/national-stories-1789.json'),
      loadData('./data/finance-1789.json'),
      loadData('./data/people-1789.json'),
      loadData('./data/national-programmes-1789.json'),
      loadData('./data/atlas-1789-expanded.json'),
      loadData('./data/atlas-regions.json'),
      loadData('./data/focus-campaigns-1789.json'),
      loadData('./data/national-councils-1789.json'),
    ]);
    const definitionsByModule = { map, military, economy, society, construction, formation, diplomacy, campaign, politics, strategy, maritime, nations, history, relations, industry, land, institutions, overseas, navy, colonies, development, nationalStories, finance, people, nationalProgrammes, atlasSurvey, atlasRegions, focusCampaigns, nationalCouncils };
    openingDefinitions = definitionsByModule;
    const spectator = control === 'spectator' && mode?.startsWith('grand-');
    openingMode = spectator && !save ? 'grand-fr' : mode;
    openingSeed = seed;
    observerId = observe ?? (spectator ? mode.slice(6) : undefined);
    let restoreError = '';
    if (save) {
      try {
        world = restoreSession(definitionsByModule, openingMode, seed, save);
        validateRestoredWorld(world);
      } catch {
        restoreError = '保存データを読み込めませんでした。新しいプレイを用意しました。';
      }
    }
    if (!world) {
      world = createCampaign(definitionsByModule, openingMode, seed, atlas === 'classic' ? 'classic' : 'expanded');
      if (control === 'direct' && world.governance) enableNationalContexts(world);
      else if (control && control !== 'direct') configureGovernance(world, { mode: control });
    }
    const { definitions, territory } = world;
    const openingEconomy = economyView(world);
    recordQualityStatistics(world, openingEconomy);
    recordWorldCensus(world);
    self.postMessage({ type: 'ready', press: publishDispatch(true), quality: qualityView(world), identities: publishIdentities(false), definitions, territory: territorialViews(territory), ...militaryState(),
      governance: worldObservation(world, observerId), depots: world.military.depots, economy: openingEconomy, society: societyView(world),
      construction: constructionView(world), formation: formationView(world), diplomacy: diplomacyView(world),
      campaign: campaignView(world), politics: politicsView(world), strategy: strategyView(world), worldRelations: worldRelationsView(world), maritime: maritimeView(world), restored: Boolean(save && !restoreError), restoreError });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message });
  }
}

