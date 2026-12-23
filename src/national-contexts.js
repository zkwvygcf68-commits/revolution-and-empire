import { registerPeopleCourt } from './people.js';
import { noteWorldTimeline } from './governance.js';
import { grandDefinitions } from './campaign.js';
import { setupEconomy } from './economy.js';
import { setupSociety } from './society.js';
import { setupPolitics } from './politics.js';
import { setupConstruction, refreshConstructionSites } from './construction.js';
import { setupFormation } from './formation.js';
import { setupStrategy } from './strategy.js';
import { setupDiplomacy } from './diplomacy.js';
import { setupRebelState } from './nations.js';
import { synchronizeRelations } from './relations.js';
import { HOUR_MS } from './world.js';
import { migrateSharedLegislation } from './statutes.js';

const nationalContextFields = ['economy', 'society', 'politics', 'construction', 'formation', 'strategy', 'diplomacy'];
const contextDay = 24 * HOUR_MS;

function contextOf(world) {
  return Object.fromEntries(nationalContextFields.map(key => [key, world[key]]));
}

export function enableNationalContexts(world) {
  if (world.governance.shared) return;
  const anchor = world.governance.anchor;
  const original = world.grandSources;
  const nationIds = Object.keys(world.nations.profiles).filter(id => original.nations.countries[id].capital ||
    original.colonies.jurisdictions.some(row => row.successor === id));
  const originalTerritory = original.map.provinces.map(({ id, ownerId, controllerId }) => ({ id, ownerId, controllerId }));
  const originalIndex = new Map(originalTerritory.map(row => [row.id, row]));
  world.definitions.countries = [...world.definitions.countries];
  const rebel = world.definitions.countries.find(row => row.id === 'rev');
  const general = world.military.generals.get(original.society.rebelGeneralId);
  const contexts = {};
  const military = world.military;
  military.rebelOwners = new Map([['rev', anchor]]);
  military.independentRebels = new Set(military.independentRevolution ? ['rev'] : []);
  for (const id of nationIds) {
    if (id === anchor) continue;
    const rebelId = 'rev-' + id;
    const name = world.definitions.countries.find(row => row.id === id).short + '革命政府';
    world.definitions.countries.push({ ...rebel, id: rebelId, name, short: name });
    military.rebelOwners.set(rebelId, id);
    military.generals.set(rebelId, { ...general, id: rebelId, countryId: rebelId });
    setupRebelState(world, rebelId);
    registerPeopleCourt(world, rebelId);
  }
  const sharedIndustry = world.economy.industries;
  for (const id of nationIds) {
    const data = grandDefinitions(original, id, true);
    const rebelId = id === anchor ? 'rev' : 'rev-' + id;
    const nation = world.nations.states[id];
    let local;
    if (id === anchor) {
      local = contextOf(world);
    } else {
      const foundingState = original.colonies.jurisdictions.find(row => row.successor === id);
      const territory = foundingState ? originalTerritory.map(row => original.map.provinces.some(area =>
        area.id === row.id && area.stateId === foundingState.state) ? { ...row, ownerId: id, controllerId: id } : row) : originalTerritory;
      const projection = { definitions: { ...data.map, countries: original.map.countries },
        time: world.time, territory, military: { ...military, territory: foundingState ? new Map(territory.map(row => [row.id, row])) : originalIndex,
          playerCountryId: id, internalEnemyId: 'rev', enemies: new Set() } };
      setupEconomy(projection, data.economy);
      projection.military.internalEnemyId = rebelId;
      setupSociety(projection, { ...data.society, rebelCountryId: rebelId, rebelGeneralId: rebelId, allowUnfounded: Boolean(foundingState) });
      setupPolitics(projection, data.politics, nation.regime);
      if (projection.politics.nextElection !== null) {
        projection.politics.regime = { ...projection.politics.regime, termHours: 365 * 24 * 4 };
        projection.politics.nextElection = world.time.timestamp + 365 * contextDay;
      }
      projection.politics.legitimacy = nation.government.legitimacy;
      setupConstruction(projection, data.construction, data.industry);
      setupFormation(projection, data.formation);
      projection.military.internalEnemyId = 'rev';
      setupDiplomacy(projection, data.diplomacy);
      setupStrategy(projection, data.strategy, data.nationalStories);
      local = contextOf(projection);
      local.politics.nextElection = world.institutions[id].nextElection;
      local.politics.lastElection = world.institutions[id].lastElection;
      local.politics.seats = { ...world.institutions[id].seats };
      local.politics.government = [...world.institutions[id].coalition];
      for (const [key, row] of world.foreignConstruction.get(id) ?? []) {
        const project = { ...row, id: local.construction.nextId++ };
        local.construction.current.set(key, project);
        local.construction.projects.set(project.id, project);
      }
    }
    local.economy.industries = sharedIndustry;
    local.economy.account = nation.account;
    if (nation.distribution) local.economy.distribution = nation.distribution;
    contexts[id] = { ...local, rebelId, scenario: data.map.scenario };
  }
  world.foreignConstruction.clear();
  const player = world.military.playerCountryId;
  world.nations.states[player].contracts = world.maritime.contracts;
  world.nations.states[player].lastTrade = world.maritime.lastTrade;
  world.nations.states[player].embargoes = world.maritime.embargoes;
  world.nationalContexts = contexts;
  world.governance.shared = true;
  migrateSharedLegislation(world);
  // Carry forward the recent events when the common simulation is activated mid-campaign.
  for (const event of [...world.relations.events].reverse()) noteWorldTimeline(world, event);
}

function bindNationalContext(world, id) {
  const context = world.nationalContexts[id];
  for (const field of nationalContextFields) world[field] = context[field];
  world.military.playerCountryId = id;
  world.military.internalEnemyId = context.rebelId;
  world.military.independentRevolution = world.military.independentRebels.has(context.rebelId);
}

export function withNationalContext(world, country, callback) {
  if (!world.nationalContexts?.[country] || country === world.military.playerCountryId) return callback();
  const previous = world.military.playerCountryId;
  const enemies = world.military.enemies;
  bindNationalContext(world, country);
  try { return callback(); }
  finally {
    bindNationalContext(world, previous);
    world.military.enemies = enemies;
  }
}

export function forNationalContexts(world, callback) {
  if (!world.nationalContexts) return callback(world.military.playerCountryId);
  for (const id of Object.keys(world.nationalContexts)) withNationalContext(world, id, () => callback(id));
}

export function switchWorldActor(world, country) {
  const day = world.economy.lastSettledDay;
  const mode = world.strategy.mode;
  const active = world.nations.states[country];
  const originalActor = world.military.playerCountryId;
  bindNationalContext(world, country);
  world.definitions.scenario = world.nationalContexts[country].scenario;
  world.economy.lastSettledDay = day;
  world.strategy.mode = mode;
  world.diplomacy.frenchFatigue = active.fatigue;
  world.diplomacy.frenchLosses = world.military.nationalCasualties.get(country) ?? 0;
  for (const [id, row] of world.diplomacy.nations) {
    row.fatigue = world.nations.states[id].fatigue;
    row.lastLosses = world.military.nationalCasualties.get(id) ?? 0;
  }
  world.diplomacy.day = Math.floor(world.time.timestamp / contextDay);
  world.maritime.contracts = active.contracts ?? [];
  world.maritime.embargoes = active.embargoes ?? [];
  world.maritime.lastTrade = active.lastTrade ?? {};
  synchronizeRelations(world);
  refreshConstructionSites(world);
  if (originalActor !== country) {
    // Graphs and the scenario summary describe the old actor. National state lives in the contexts.
    for (const series of Object.values(world.quality.statistics)) series.length = 0;
    world.quality.alerts.length = 0;
    world.campaign.journal.length = 0;
  }
}
