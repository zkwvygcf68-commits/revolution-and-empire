import { restoreFocusCampaigns } from './focus-campaigns.js';
import { restoreNationalCouncils } from './national-councils.js';
import { migrateWestminsterBudget } from './westminster.js';
import { restorePeople, setupPeople } from './people.js';
import { nationalStrategyNames } from './national-ai.js';
import { newNapoleonCareer } from './political-career.js';
import { civicMovement, civicSettlementValid, movementNames } from './civic-movements.js';
import { economicAccountsValid } from './economic-accounts.js';
import { diplomacyPactsValid } from './diplomatic-accords.js';
import { openingWarAims, warAimNames } from './war-aims.js';
import { restorePublicFinance } from './finance.js';
import { restoreGovernance } from './governance.js';
import { restoreQuality } from './quality.js';
import { restoreWorldCensus, validateIntelligence } from './world-review.js';
import { cabinetPoliciesValid, migrateCabinetPolicies } from './cabinet-policy.js';
import { migrateDevelopment, restoreDevelopment } from './development.js';
import { initializeLandArmy, landDay } from './landforces.js';
import { initializeIndustryAssets, restoreOpeningIndustry } from './industry.js';
import { reconcilePopulation, restorePopulation, updatePopulationPolitics } from './population.js';
import { bilateral, synchronizeRelations, worldDay } from './relations.js';
import { HOUR_MS, SPEEDS } from './world.js';
import { ROAD_FACTORS } from './military.js';
import { refreshPoliticalIdentity } from './politics.js';
import { restoreRealmCouncils } from './realm-ledger.js';
import { refreshInstitutions, restoreInstitutions } from './institutions.js';
import { migrateFleets, verifyNavalSave } from './naval.js';
import { restoreColonies } from './colonies.js';
import { operationKinds } from './operations.js';
import { migrateSharedLegislation } from './statutes.js';

const SAVE_VERSION = 29;
const militaryFields = ['depots', 'militaryHours', 'nextBattleId'];
const economyFields = ['account', 'rates', 'treatyTax', 'lastSettledDay', 'distribution', 'revision'];
const societyFields = ['day', 'laws', 'events', 'revision', 'civilWar', 'nextRebel'];
const diplomacyFields = ['day', 'frenchFatigue', 'frenchLosses', 'events', 'revision'];
const constructionFields = ['nextId'];
const formationFields = ['nextArmy', 'nextJob'];
const politicsFields = ['seats', 'government', 'legitimacy', 'taxEnacted', 'draftRemaining', 'nextDraft',
  'nextEmergency', 'backlash', 'nextElection', 'lastElection', 'events'];
const strategyFields = ['mode', 'completed', 'active', 'appointments', 'merits', 'recordedBattles', 'events', 'history', 'alert'];
const maritimeFields = ['fleets', 'contracts', 'embargoes', 'lastTrade', 'events', 'day', 'historicWar'];

const pickSaveFields = (state, fields) => Object.fromEntries(fields.map(field => [field, state[field]]));
const saveEntries = map => [...map];
const invalidSave = () => new Error('セーブデータが壊れているか、このシナリオに対応していません。');

function saveNationalContext(context) {
  const { economy, society, politics, construction, formation, strategy } = context;
  return {
    economy: pickSaveFields(economy, economyFields.filter(field => field !== 'account')),
    society: saveSocialContext(society),
    politics: { ...pickSaveFields(politics, politicsFields), regimeId: politics.regimeId },
    construction: saveConstructionContext(construction),
    formation: { ...pickSaveFields(formation, formationFields), jobs: saveEntries(formation.jobs) },
    strategy: pickSaveFields(strategy, strategyFields),
  };
}

function saveSocialContext(society) {
  return { ...pickSaveFields(society, societyFields), regions: [...society.regions].map(([id, { definition, ...state }]) => [id, state]) };
}

function saveConstructionContext(construction) {
  return { ...pickSaveFields(construction, constructionFields), projects: saveEntries(construction.projects),
    current: [...construction.current].map(([key, project]) => [key, project.id]) };
}

export function createSave(world) {
  const { military, economy, society, diplomacy, construction, formation } = world;
  return {
    version: SAVE_VERSION, scenarioId: world.definitions.scenario.id, atlasEdition: world.atlasEdition, reviewArchive: world.reviewArchive ?? null,
    governance: world.governance ?? null,
    nationalContexts: world.nationalContexts ? Object.fromEntries(Object.entries(world.nationalContexts)
      .filter(([id]) => id !== military.playerCountryId).map(([id, context]) => [id, saveNationalContext(context)])) : null,
    independentRebels: military.independentRebels ? [...military.independentRebels] : null,
    time: { ...world.time, paused: true }, territory: world.territory, campaign: world.campaign ?? null, quality: world.quality,
    politics: world.politics
      ? { regimeId: world.politics.regimeId, paths: world.politics.paths, ...pickSaveFields(world.politics, politicsFields) } : null,
    nationals: world.nations?.states ?? null, history: world.history ?? null,
    relations: world.relations ?? null, population: world.population ?? null, land: world.land ?? null,
    ...(world.realmCouncils ? { realmCouncils: world.realmCouncils } : {}),
    ...(world.focusCampaigns ? { focusCampaigns: world.focusCampaigns } : {}),
    ...(world.nationalCouncilMinutes ? { nationalCouncilMinutes: world.nationalCouncilMinutes } : {}),
    statehood: world.statehood ?? null, people: world.people ?? null,
    institutions: world.institutions ?? null, independentRevolution: Boolean(military.independentRevolution),
    foreignConstruction: [...world.foreignConstruction].map(([id, projects]) => [id, [...projects]]),
    strategy: world.strategy ? pickSaveFields(world.strategy, strategyFields) : null,
    maritime: world.maritime ? pickSaveFields(world.maritime, maritimeFields) : null,
    ocean: world.ocean ?? null, colonies: world.colonies ?? null, development: world.development ?? null,
    military: { ...pickSaveFields(military, militaryFields),
      troops: saveEntries(military.troops), battles: saveEntries(military.battles),
      enemies: [...military.enemies], nationalCasualties: saveEntries(military.nationalCasualties),
      roads: [...military.neighbors.values()].flatMap(edges => edges.filter(edge => edge.from < edge.to)
        .map(({ from, to, road }) => [from, to, road])) },
    economy: { ...pickSaveFields(economy, economyFields), industries: saveEntries(economy.industries) },
    society: saveSocialContext(society),
    diplomacy: { ...pickSaveFields(diplomacy, diplomacyFields), nations: [...diplomacy.nations].map(([id, nation]) => {
      const { profile, proximity, name, ...state } = nation;
      return [id, state];
    }) },
    construction: saveConstructionContext(construction),
    formation: { ...pickSaveFields(formation, formationFields), jobs: saveEntries(formation.jobs) },
  };
}

function restoreFields(target, saved, fields) {
  for (const field of fields) {
    if (!Object.hasOwn(saved, field) || typeof saved[field] !== typeof target[field] ||
        (typeof saved[field] === 'number' && !Number.isFinite(saved[field]))) throw invalidSave();
    target[field] = saved[field];
  }
}

export function restoreSave(world, save) {
  const { military, economy, society, diplomacy, construction, formation } = world;
  if (!Number.isInteger(save?.version) || save.version < 1 || save.version > SAVE_VERSION ||
      (save.version >= 24 && save.atlasEdition !== world.atlasEdition) || save.scenarioId !== world.definitions.scenario.id ||
      !Number.isSafeInteger(save.time?.timestamp) || save.time.timestamp % HOUR_MS ||
      save.time.timestamp < world.time.timestamp || save.time.timestamp > world.end ||
      !SPEEDS.includes(save.time.speed) || typeof save.time.ended !== 'boolean' ||
      Boolean(world.campaign) !== Boolean(save.campaign) ||
      (world.campaign && (!Array.isArray(save.campaign.journal) || !save.campaign.opening ||
        Boolean(save.campaign.outcome) !== save.time.ended)) ||
      !Array.isArray(save.territory) || save.territory.length > world.territory.length ||
      (save.version >= 11 && save.territory.length !== world.territory.length)) throw invalidSave();

  const countryIds = new Set(world.definitions.countries.map(row => row.id));
  for (const [index, row] of world.territory.entries()) {
    if (index >= save.territory.length && world.military.provinces.get(row.id).overseas) continue;
    if (!save.territory[index]) throw invalidSave();
    const { id, ownerId, controllerId } = save.territory[index];
    if (id !== row.id || !countryIds.has(ownerId) || !countryIds.has(controllerId)) throw invalidSave();
    Object.assign(row, { ownerId, controllerId });
  }
  Object.assign(world.time, save.time, { paused: true });
  if (world.campaign) world.campaign = save.campaign;
  if (save.version >= 13) restoreQuality(world, save.quality);
  restoreFields(military, save.military, militaryFields);
  military.troops = new Map(save.military.troops);
  military.battles = new Map(save.military.battles);
  military.enemies = new Set(save.military.enemies);
  military.nationalCasualties = new Map(save.military.nationalCasualties);
  for (const [from, to, road] of save.military.roads) {
    const forward = military.neighbors.get(from)?.find(edge => edge.to === to);
    const reverse = military.neighbors.get(to)?.find(edge => edge.to === from);
    if (!forward || !reverse || !Object.hasOwn(ROAD_FACTORS, road)) throw invalidSave();
    forward.road = reverse.road = road;
  }

  restoreFields(economy, save.economy, economyFields);
  economy.industries = new Map(save.economy.industries);
  restoreSocialContext(society, save.society);
  restoreFields(diplomacy, save.diplomacy, diplomacyFields);
  for (const [id, state] of new Map(save.diplomacy.nations)) {
    const nation = diplomacy.nations.get(id);
    if (!nation) throw invalidSave();
    const { profile, proximity, name } = nation;
    Object.assign(nation, state, { profile, proximity, name });
  }
  restoreConstructionContext(world, construction, save.construction);
  restoreFields(formation, save.formation, formationFields);
  formation.jobs = new Map(save.formation.jobs);

  if (world.maritime && save.version >= 5) {
    const state = save.maritime;
    if (!state || !Array.isArray(state.fleets) || !Array.isArray(state.contracts) || !Array.isArray(state.embargoes) ||
        !Array.isArray(state.events) || !state.lastTrade || !Number.isSafeInteger(state.day) ||
        typeof state.historicWar !== 'boolean' || state.fleets.some(row =>
          !world.maritime.fleets.some(fleet => fleet.id === row.id && (fleet.countryId === row.countryId ||
            save.version >= 20 && world.nations?.profiles[row.countryId])) ||
          !world.maritime.zones.has(row.zone) || !Number.isSafeInteger(row.ships) || row.ships < 0 ||
          (row.order?.kind === 'transport' && military.troops.get(row.order.armyId)?.embarked !== row.id))) throw invalidSave();
    const fleetIds = new Set(state.fleets.map(row => row.id));
    const additional = world.maritime.fleets.filter(row => !fleetIds.has(row.id));
    if (save.version >= 11 && additional.length) throw invalidSave();
    Object.assign(world.maritime, pickSaveFields(state, maritimeFields));
    world.maritime.fleets = [...state.fleets, ...additional];
  } else if (world.maritime) {
    world.maritime.day = Math.floor(world.time.timestamp / (24 * HOUR_MS));
  }
  if (world.nations) restoreNationalState(world, save);
  if (save.version >= 10) {
    if (typeof save.independentRevolution !== 'boolean') throw invalidSave();
    if (save.independentRevolution) military.independentRevolution = true;
  }
  if (world.relations) {
    restoreRelations(world, save);
    validateIntelligence(world);
  }
  if (world.population) {
    if (save.version < 11) initializeIndustryAssets(world);
    if (save.version < 8) restoreOpeningIndustry(world);
    let demography = save.version >= 8 ? save.population : null;
    if (demography && save.version < 11 && Object.keys(demography.provinces).length !== world.territory.length) {
      const regions = { ...demography.provinces };
      for (const row of world.territory) {
        if (world.military.provinces.get(row.id).overseas) regions[row.id] ??= world.population.provinces[row.id];
      }
      demography = { ...demography, provinces: regions, revisions: {} };
      restorePopulation(world, demography);
      for (const id of Object.keys(world.nations.states)) reconcilePopulation(world, id);
      updatePopulationPolitics(world);
    } else restorePopulation(world, demography);
    restoreLandForces(world, save);
    restoreFocusCampaigns(world, save.focusCampaigns);
    if (save.version >= 10) restoreInstitutions(world, save.version < 11 ? { ...world.institutions, ...save.institutions } : save.institutions);
    else refreshInstitutions(world, false);
    if (save.version >= 11) {
      verifyNavalSave(world, save.ocean);
      restoreColonies(world, save.colonies);
    } else migrateFleets(world);
    if (save.version >= 12) restoreDevelopment(world, save.development, save.version);
    else migrateDevelopment(world);
  }
  if (save.version >= 14 && world.governance) {
    if (Boolean(world.nationalContexts) !== save.governance?.shared) throw invalidSave();
    restoreGovernance(world, save.governance);
    if (world.nationalContexts) restoreNationalContexts(world, save);
  }
  if (save.version >= 21) restorePeople(world, save.people);
  else if (world.people) setupPeople(world, world.peopleRules, true);
  restoreRealmCouncils(world, save.realmCouncils);
  restoreNationalCouncils(world, save.nationalCouncilMinutes);
  if (save.realmCouncils?.westminster === undefined) migrateWestminsterBudget(world);
  if (world.nations && save.version >= 25) restoreWorldCensus(world, save.reviewArchive);
  const politics = world.politics;
  if (!politics) return;
  if (save.version === 1) {
    if (politics.nextElection !== null) {
      politics.nextElection = Math.max(politics.nextElection, world.time.timestamp + HOUR_MS);
    }
    return;
  }
  const saved = save.politics;
  const parties = politics.rules.parties.map(party => party.id);
  const validTime = value => Number.isSafeInteger(value) && value % HOUR_MS === 0;
  const allowedRegimes = politics.paths ? ['directory', 'consulate', 'empire', 'socialist'] : world.nations && save.version >= 6 ? Object.keys(politics.rules.regimes) : [politics.regimeId];
  if (!allowedRegimes.includes(saved?.regimeId) || !Array.isArray(saved.government) ||
      !saved.government.length || saved.government.some(id => !parties.includes(id)) ||
      parties.some(id => !Number.isSafeInteger(saved.seats?.[id]) || saved.seats[id] < 0) ||
      parties.reduce((sum, id) => sum + saved.seats[id], 0) !== 100 ||
      !Number.isSafeInteger(saved.draftRemaining) || saved.draftRemaining < 0 || saved.draftRemaining > politics.rules.draftQuota ||
      typeof saved.taxEnacted !== 'boolean' || !Number.isFinite(saved.legitimacy) || !Array.isArray(saved.events) ||
      !validTime(saved.nextDraft) || !validTime(saved.nextEmergency) ||
      (saved.nextElection !== null && !validTime(saved.nextElection)) ||
      (saved.lastElection !== null && !validTime(saved.lastElection)) ||
      (saved.backlash !== null && (!validTime(saved.backlash?.at) || !['tax', 'draft'].includes(saved.backlash.bill)))) throw invalidSave();
  Object.assign(politics, pickSaveFields(saved, politicsFields));
  if (world.nations && save.version >= 6) {
    politics.regimeId = saved.regimeId;
    politics.regime = { ...politics.rules.regimes[saved.regimeId], termHours: 365 * 24 * 4 };
  }
  if (politics.paths) {
    const paths = saved.paths;
    if (typeof paths?.napoleon !== 'boolean' || !Array.isArray(paths.victories) ||
        paths.victories.some(id => !Number.isSafeInteger(id) || id < 1) ||
        ['platformAt', 'changedAt', 'rationAt'].some(key => paths[key] !== null && !validTime(paths[key])) ||
        (saved.regimeId !== 'directory' && paths.changedAt === null)) throw invalidSave();
    politics.paths = paths;
    politics.regimeId = saved.regimeId;
    politics.regime = politics.rules.regimes[saved.regimeId];
    refreshPoliticalIdentity(world);
  }
  const strategy = world.strategy;
  if (strategy && save.version >= 4) {
    const data = save.strategy;
    const knowsFocus = id => strategy.focuses.some(row => row.id === id);
    if (!data || !['adaptive', 'historical'].includes(data.mode) || !Array.isArray(data.completed) ||
        !data.completed.every(knowsFocus) || !Array.isArray(data.history) || !Array.isArray(data.recordedBattles) ||
        !Number.isSafeInteger(data.alert) || !data.merits || !data.appointments || !data.events ||
        (data.active !== null && (!knowsFocus(data.active?.id) || !validTime(data.active.finish))) ||
        Object.entries(data.events).some(([id, entry]) => {
          const branch = strategy.nationalEvents.find(row => row.id === id)?.branches.find(row => row.id === entry?.branch);
          return !branch || (entry.choice !== null && !branch.choices.some(choice => choice.id === entry.choice));
        })) throw invalidSave();
    Object.assign(strategy, pickSaveFields(data, strategyFields));
  }
  migrateSharedLegislation(world);
}

function restoreSocialContext(society, saved) {
  restoreFields(society, saved, societyFields);
  for (const [id, state] of new Map(saved.regions)) {
    const region = society.regions.get(id);
    if (!region || !Array.isArray(state.pops)) throw invalidSave();
    const { definition } = region;
    const movement = state.movement ?? civicMovement(saved.day);
    if (!state.movement && state.rebellion) movement.stage = 'armed';
    if (!Object.hasOwn(movementNames, movement.stage) || !Number.isSafeInteger(movement.since) || !Number.isSafeInteger(movement.cooldown) ||
      !['organization', 'radicalism'].every(key => Number.isFinite(movement[key]) && movement[key] >= 0 && movement[key] <= 100) ||
      !civicSettlementValid(state.settlement, saved.day)) throw invalidSave();
    Object.assign(region, state, { definition, movement });
  }
}

function restoreConstructionContext(world, construction, saved) {
  restoreFields(construction, saved, constructionFields);
  construction.projects = new Map(saved.projects);
  if ([...construction.projects.values()].some(project => project.paused !== undefined &&
      (typeof project.paused !== 'boolean' || project.paused && (!project.remaining || project.private)))) throw invalidSave();
  construction.current = new Map(saved.current.map(([key, id]) => {
    const project = construction.projects.get(id);
    if (!project || project.key !== key) throw invalidSave();
    return [key, project];
  }));
  construction.sites = world.territory.filter(row => row.ownerId === construction.countryId).map(row => row.id);
}

function restoreNationalContexts(world, save) {
  const { military } = world;
  const player = military.playerCountryId;
  if (!Array.isArray(save.independentRebels) || save.independentRebels.some(id => !military.rebelOwners.has(id)) ||
      Object.keys(save.nationalContexts ?? {}).length !== Object.keys(world.nationalContexts).length - 1) throw invalidSave();
  military.independentRebels = new Set(save.independentRebels);
  military.independentRevolution = military.independentRebels.has(military.internalEnemyId);
  for (const [id, context] of Object.entries(world.nationalContexts)) {
    const { economy, society, politics, construction, formation, strategy } = context;
    economy.account = world.nations.states[id].account;
    economy.industries = world.economy.industries;
    if (id === player) continue;
    const saved = save.nationalContexts[id];
    const regime = politics.rules.regimes[saved?.politics?.regimeId];
    if (!regime || !Array.isArray(saved.formation?.jobs) || !Array.isArray(saved.strategy?.history) ||
        !Array.isArray(saved.politics.government) || !saved.politics.seats) throw invalidSave();
    restoreFields(economy, saved.economy, economyFields.filter(field => field !== 'account'));
    restoreSocialContext(society, saved.society);
    Object.assign(politics, pickSaveFields(saved.politics, politicsFields), { regimeId: saved.politics.regimeId,
      regime: { ...regime, termHours: 365 * 24 * 4 } });
    restoreConstructionContext(world, construction, saved.construction);
    restoreFields(formation, saved.formation, formationFields);
    formation.jobs = new Map(saved.formation.jobs);
    Object.assign(strategy, pickSaveFields(saved.strategy, strategyFields));
  }
  const active = world.nations.states[player];
  world.maritime.contracts = active.contracts ?? [];
  world.maritime.embargoes = active.embargoes ?? [];
  world.maritime.lastTrade = active.lastTrade ?? {};
}

function restoreNationalState(world, save) {
  const states = world.nations.states;
  const player = world.military.playerCountryId;
  if (save.version < 6) {
    states[player].account = world.economy.account;
    states[player].fatigue = world.diplomacy.frenchFatigue;
    for (const [id, row] of world.diplomacy.nations) {
      states[id].account.treasury = Math.max(0, row.treasury);
      states[id].fatigue = row.fatigue;
    }
    world.history.day = Math.floor(world.time.timestamp / (24 * HOUR_MS));
    return;
  }
  if (!save.nationals || (save.version >= 11 && Object.keys(save.nationals).length !== Object.keys(states).length) ||
      !save.history?.events || !save.history.wars || !save.history.people || !Number.isSafeInteger(save.history.day)) throw invalidSave();
  for (const id of Object.keys(states)) {
    const saved = save.nationals[id];
    if (!saved && save.version < 11 && world.nations.profiles[id]?.overseasProfile) continue;
    const goodNumber = value => Number.isFinite(value) && value >= 0;
    const validProvince = value => value === null || world.military.provinces.has(value);
    if (!saved || !world.politics.rules.regimes[saved.regime] || !saved.account || !saved.market || !saved.transfers ||
        !saved.government || !validProvince(saved.government.capital) || !validProvince(saved.government.seat) ||
        !['debt', 'credit', 'currency', 'taxReform', 'privateCapital', 'investment', 'defaults', 'fatigue', 'warDays', 'soldiers'].every(key => goodNumber(saved[key])) ||
        !['treasury', 'food', 'equipment', 'ore', 'civilianPopulation', 'civilianWorkers'].every(key => goodNumber(saved.account[key])) ||
        saved.account.civilianWorkers > saved.account.civilianPopulation ||
        !['income', 'expense'].every(key => goodNumber(saved.transfers[key])) ||
        !saved.transfers.imports || !saved.transfers.exports) throw invalidSave();
    if (saved.militaryLimits !== undefined && (!Array.isArray(saved.militaryLimits) || saved.militaryLimits.some(row =>
      !row || !Number.isSafeInteger(row.until) || !Number.isSafeInteger(row.ceiling) || row.ceiling < 400 ||
      row.ceiling > 100000 || !world.nations.profiles[row.guarantor]))) throw invalidSave();
    if (saved.autonomousProvinces && Object.entries(saved.autonomousProvinces).some(([province, until]) =>
      !world.military.provinces.has(province) || !Number.isSafeInteger(until))) throw invalidSave();
    restorePublicFinance(world, id, saved, save.version);
    if (!cabinetPoliciesValid(saved.cabinetPolicies, world.time.timestamp) || !economicAccountsValid(saved, world.time.timestamp)) throw invalidSave();
    if (save.version < 28) migrateCabinetPolicies(saved);
    states[id] = saved;
  }
  states[player].account = world.economy.account;
  for (const [id, state] of Object.entries(save.history.events)) {
    const definition = world.historyRules.find(row => row.id === id);
    const selected = definition?.choices.find(choice => choice.id === state.choice);
    if (!definition || state.country !== definition.country || (state.choice !== null && !selected) ||
        !Number.isSafeInteger(state.opened) || !Number.isSafeInteger(state.expires) ||
        state.countryName !== undefined && (typeof state.countryName !== 'string' || state.countryName.length > 100)) throw invalidSave();
    const evidence = state.programmeEvidence;
    if (evidence && (!selected?.action || evidence.action !== selected.action.kind ||
        !Number.isSafeInteger(evidence.cost) || evidence.cost < 0 || !Array.isArray(evidence.provinces) ||
        evidence.provinces.some(key => !world.military.provinces.has(key)) ||
        evidence.target !== null && (!states[evidence.target] || evidence.target === state.country))) throw invalidSave();
  }
  world.history = save.history;
  if (world.history.people.napoleon) {
    const general = world.politics.rules.branches.napoleon;
    if (save.version <= 16) {
      const career = newNapoleonCareer(world.history.events.napoleon?.resolvedAt ?? world.time.timestamp);
      if (['consulate', 'empire'].includes(states.fr.regime)) {
        career.status = 'ruler';
        career.officeSince = world.history.events.brumaire?.resolvedAt ?? world.time.timestamp;
      }
      world.history.people.napoleon = career;
    }
    const career = world.history.people.napoleon;
    if (!['commissioned', 'commanding', 'relieved', 'ruler', 'exiled'].includes(career.status) ||
        !Number.isSafeInteger(career.commissionedAt) || !Array.isArray(career.record) ||
        !career.occupations || !['days', 'commandDays', 'fieldDays', 'peak', 'victories', 'defeats', 'merit', 'trust', 'armySupport', 'fame']
          .every(key => Number.isSafeInteger(career[key]) && career[key] >= 0)) throw invalidSave();
    if (career.status !== 'exiled') world.military.generals.set(general.id, general);
  }
}

function restoreRelations(world, save) {
  const initial = world.relations;
  const player = world.military.playerCountryId;
  const stamp = world.time.timestamp;
  if (save.version >= 7) {
    let restored = save.relations;
    if (save.version < 11 && restored?.pairs) restored = { ...restored, pairs: { ...initial.pairs, ...restored.pairs } };
    if (!restored?.pairs || Object.keys(restored.pairs).length !== Object.keys(initial.pairs).length ||
        !Array.isArray(restored.events) || !restored.counts || !Number.isSafeInteger(restored.day) ||
        !Number.isSafeInteger(restored.nextWar) || !Number.isSafeInteger(restored.seed) ||
        !Array.isArray(save.foreignConstruction)) throw invalidSave();
    for (const [key, defaults] of Object.entries(initial.pairs)) {
      const row = restored.pairs[key];
      if (!row || !Array.isArray(row.countries) || row.countries.join(':') !== defaults.countries.join(':') ||
          !Number.isFinite(row.opinion) || typeof row.alliance !== 'boolean' ||
          ['access', 'guarantees'].some(key => row[key] !== undefined &&
            (!Array.isArray(row[key]) || row[key].some(id => !row.countries.includes(id)))) ||
          (row.protector != null && !row.countries.includes(row.protector)) ||
          ['nonAggressionUntil', 'tradeAccordUntil'].some(field => row[field] !== undefined && !Number.isSafeInteger(row[field])) ||
          (row.truce !== null && !Number.isSafeInteger(row.truce)) ||
          (row.war !== null && (!row.war || !Number.isSafeInteger(row.war.since) || row.war.since > stamp ||
            (row.war.conflictId !== undefined && (!Number.isSafeInteger(row.war.conflictId) || row.war.conflictId < 1)) ||
            (row.war.attackCamp !== undefined && ![0, 1].includes(row.war.attackCamp)) ||
            !row.countries.includes(row.war.attacker) || !row.countries.includes(row.war.defender) || row.war.attacker === row.war.defender))) {
        throw invalidSave();
      }
    }
    if (!diplomacyPactsValid(world, restored)) throw invalidSave();
    if (restored.settlements === undefined) restored.settlements = [];
    if (!Array.isArray(restored.settlements) || restored.settlements.some(row => !row || !Array.isArray(row.clauses) ||
      !Number.isSafeInteger(row.endedAt) || row.endedAt > stamp ||
      !Number.isSafeInteger(row.since) || row.since > row.endedAt ||
      !world.nations.profiles[row.attacker] || !world.nations.profiles[row.defender] ||
      row.signatories !== undefined && (!Array.isArray(row.signatories) || new Set(row.signatories).size !== row.signatories.length ||
        !row.signatories.includes(row.attacker) || !row.signatories.includes(row.defender) ||
        row.signatories.some(id => !world.nations.profiles[id])))) throw invalidSave();
    const ai = restored.nationalAi;
    if (ai && (['plans', 'borders', 'tension', 'decisions', 'rejected'].some(field =>
      !ai[field] || Array.isArray(ai[field]) || typeof ai[field] !== 'object') ||
      Object.entries(ai.plans).some(([id, row]) => !world.nations.states[id] || !row || !Object.hasOwn(nationalStrategyNames, row.goal) ||
        !['since', 'until', 'review'].every(field => Number.isSafeInteger(row[field])) ||
        !row.policy || !Number.isSafeInteger(row.policy.until) || !Array.isArray(row.policy.construction) ||
        row.horizon && (!Object.hasOwn(nationalStrategyNames, row.horizon.goal) || !Number.isSafeInteger(row.horizon.since) || row.horizon.until !== row.horizon.since + 5 * 365) ||
        !Array.isArray(row.policy.research) || !row.policy.expenditure || !row.crises || !row.traits ||
        !Array.isArray(row.priority) || !Array.isArray(row.ranked) || !Array.isArray(row.allies) || !row.nearby ||
        row.allies.some(other => !world.nations.states[other]) ||
        Object.values(row.crises).some(value => !Number.isFinite(value) || value < 0 || value > 100)) ||
      Object.values(ai.rejected).some(entry => !entry || !Number.isSafeInteger(entry.until) || typeof entry.error !== 'string'))) throw invalidSave();
    world.relations = restored;
    for (const [id, entries] of save.foreignConstruction) {
      if (!world.nations.profiles[id] || id === player || !Array.isArray(entries)) throw invalidSave();
      for (const [key, project] of entries) {
        if (project.key !== key || !world.military.provinces.has(project.provinceId) ||
            !Number.isSafeInteger(project.remaining) || project.remaining < 0 || project.remaining > project.hours) throw invalidSave();
      }
      world.foreignConstruction.set(id, new Map(entries));
    }
  } else {
    initial.day = worldDay(stamp);
    for (const [id, nation] of world.diplomacy.nations) {
      const row = bilateral(world, player, id);
      if (nation.truceUntil > initial.day) row.truce = nation.truceUntil;
      if (nation.atWar || world.military.enemies.has(id)) {
        row.war = { id: initial.nextWar++, attacker: id, defender: player, since: stamp };
      }
    }
    for (const war of Object.values(world.history.wars)) {
      if (war.ends <= stamp) continue;
      const [a, b] = war.countries;
      const row = bilateral(world, a, b);
      if (row && !row.war) row.war = { id: initial.nextWar++, attacker: a, defender: b, since: war.started };
    }
  }
  for (const row of Object.values(world.relations.pairs)) {
    const war = row.war;
    if (!war) continue;
    if (war.aims === undefined) war.aims = openingWarAims(world, war.attacker, war.defender,
      { defensiveJoin: war.attackCamp === 1 });
    else if (row.countries.some(id => {
      const aim = war.aims[id];
      return !aim || !Object.hasOwn(warAimNames, aim.kind) || typeof aim.label !== 'string' ||
        (aim.provinceId && !world.military.provinces.has(aim.provinceId)) ||
        (aim.beneficiary && !world.nations.profiles[aim.beneficiary]);
    })) throw invalidSave();
  }
  world.history.wars = {};
  const revision = world.diplomacy.revision;
  synchronizeRelations(world, !save.governance?.shared);
  world.diplomacy.revision = revision;
}

function restoreLandForces(world, save) {
  if (!world.land) return;
  const rules = world.landRules;
  if (save.version < 9) {
    world.land.day = Math.floor(world.time.timestamp / landDay);
    for (const army of world.military.troops.values()) {
      initializeLandArmy(world, army, rules.openingTemplates[army.id], true);
    }
    return;
  }
  const state = save.land;
  const integer = value => Number.isSafeInteger(value) && value >= 0;
  if (!state || !state.corps || !state.forts || !state.sieges || !state.orders || !state.totals || !state.casualtyTypes ||
      !Array.isArray(state.shipments) || !integer(state.nextCorps) || !integer(state.nextOrder) ||
      !Number.isSafeInteger(state.day)) throw invalidSave();
  for (const army of world.military.troops.values()) {
    const land = army.land;
    if (!land || !Object.hasOwn(rules.templates, land.template) || !land.stocks ||
        rules.weaponGoods.some(good => !integer(land.stocks[good])) ||
        ['kit', 'organization', 'training', 'fatigue', 'experience'].some(field =>
          !Number.isFinite(land[field]) || land[field] < 0 || land[field] > 100)) throw invalidSave();
  }
  for (const row of state.shipments) {
    if (!row || !world.nations.states[row.country] || !world.military.troops.has(row.armyId) ||
        !world.military.provinces.has(row.route?.sourceId) || !world.military.provinces.has(row.route?.destinationId) ||
        !Array.isArray(row.route.hops) || !Number.isSafeInteger(row.arrives) ||
        !row.goods || Object.entries(row.goods).some(([good, amount]) => !rules.weaponGoods.includes(good) || !integer(amount))) {
      throw invalidSave();
    }
  }
  const field = state.strategy;
  if (save.version >= 19 && (!field?.countries || !field.reserves || !field.activity ||
    Object.entries(field.reserves).some(([id, amount]) => !world.nations.states[id] || !integer(amount)) ||
    Object.entries(field.countries).some(([id, plan]) => !world.nations.states[id] || !Array.isArray(plan?.fronts) ||
      !integer(plan.target) || !integer(plan.reserveTarget) || !Number.isSafeInteger(plan.reconsiderAt) ||
      plan.fronts.some(row => !world.military.provinces.has(row.home) || !world.military.provinces.has(row.target) ||
        !integer(row.allocation))) ||
    Object.values(state.orders).some(row => row.kind && (!Object.hasOwn(operationKinds, row.kind) ||
      !Array.isArray(row.armyIds) || !world.military.provinces.has(row.destinationId))))) throw invalidSave();
  world.land = { ...state, strategy: field ?? world.land.strategy };
}
