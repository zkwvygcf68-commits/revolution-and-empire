import { irishUnionDivision } from './westminster.js';
import { registerPeopleCourt, syncPersonalGovernment } from './people.js';
import { HOUR_MS } from './world.js';
import { grandDefinitions } from './campaign.js';
import { setupEconomy } from './economy.js';
import { setupSociety } from './society.js';
import { setupPolitics, transitionNationalPolitics } from './politics.js';
import { setupConstruction, refreshConstructionSites } from './construction.js';
import { setupFormation } from './formation.js';
import { setupStrategy } from './strategy.js';
import { setupDiplomacy } from './diplomacy.js';
import { setupRebelState, nationalAccount, updateGovernments } from './nations.js';
import { aiControls } from './governance.js';
import { isMonarchy } from './institutions.js';
import { bilateral, pairKey, synchronizeRelations, worldDecision, worldCountryName } from './relations.js';
import { mergeFiscalObligations } from './finance.js';
import { refreshInstitutions } from './institutions.js';
import { reconcilePopulation, shiftProvincePopulation } from './population.js';
import { refreshDevelopmentEffects } from './development.js';
import { withNationalContext } from './national-contexts.js';
import { updatePopulationPolitics } from './population.js';
import { releaseFormationCountry } from './state-formation.js';
import { writeLogisticsTotal } from './landforces.js';

const statehoodDay = 24 * HOUR_MS;
const foundationsPrefix = 'state-';
const foundationColors = ['#b197a7', '#a0a70c', '#8d9083', '#c59562', '#79949e', '#997eab'];
const governmentAssets = ['privateCapital', 'householdFunds', 'businessFunds'];
const populationFields = new Set(['civilianPopulation', 'civilianWorkers']);

export function setupStatehood(world, rules, formations) {
  world.statehoodRules = rules;
  world.formationRules = formations ?? [];
  world.statehood = { next: 1, foundations: {}, territories: {}, transformations: {}, chronicle: [] };
}

function statehoodDiplomat(world, id, name) {
  return { id, name, profile: { ...world.diplomacy.rules.defaults }, proximity: .55,
    atWar: false, fatigue: 0, treasury: 0, truceUntil: world.relations.day, lastLosses: 0, lastAid: 0, annexAlarm: 0 };
}

function dynamicContext(world, id, entry, rebelId) {
  const base = grandDefinitions(world.grandSources, entry.origin, true);
  const initialAreas = new Set(entry.provinces);
  const territory = world.territory.map(row => initialAreas.has(row.id) ? { ...row, ownerId: id, controllerId: id } : row);
  const scenario = { ...world.definitions.scenario, id: 'grand-' + id, playerCountryId: id, defaultProvinceId: entry.capital,
    name: entry.name + '　1789–1815年' };
  const projection = { time: world.time, definitions: { ...world.definitions, scenario }, territory, military: { ...world.military,
    territory: new Map(territory.map(row => [row.id, row])), playerCountryId: id, internalEnemyId: rebelId, enemies: new Set() } };
  setupEconomy(projection, { ...base.economy, countryId: id, ...world.nations.states[id].account });
  setupSociety(projection, { ...base.society, countryId: id, rebelCountryId: rebelId, rebelGeneralId: rebelId, allowUnfounded: true,
    regions: [{ ...base.society.regions[0], id: 'heartland', name: entry.name, seat: entry.capital, rebelBase: entry.capital,
      provinces: entry.provinces, initial: 32, population: Object.fromEntries(base.society.populationTypes.map(row => [row.id, 0])) }] });
  setupPolitics(projection, base.politics, entry.regime);
  projection.politics.legitimacy = 59;
  setupConstruction(projection, { ...base.construction, countryId: id, defaultProvinceId: entry.capital,
    existingBarracks: base.construction.existingBarracks.filter(province => initialAreas.has(province)) }, base.industry);
  setupFormation(projection, base.formation);
  setupDiplomacy(projection, { ...base.diplomacy, countries: Object.fromEntries(
    Object.entries(base.diplomacy.countries).map(([id, { army, ...profile }]) => [id, profile])) });
  for (const [existing, row] of projection.diplomacy.nations) {
    if (!world.nations.profiles[existing]) projection.diplomacy.nations.delete(existing);
  }
  setupStrategy(projection, { ...base.strategy, focuses: [], events: [], ai: { ...base.strategy.ai, countries: [] } });
  projection.strategy.mode = world.strategy.mode;
  projection.economy.industries = world.economy.industries;
  projection.economy.account = world.nations.states[id].account;
  return { economy: projection.economy, society: projection.society, politics: projection.politics, construction: projection.construction,
    formation: projection.formation, strategy: projection.strategy, diplomacy: projection.diplomacy, rebelId, scenario };
}

function registerStatehoodIdentity(world, id, entry) {
  const index = Number(id.slice(foundationsPrefix.length));
  const country = { id, name: entry.name, short: entry.name, land: foundationColors[(index - 1) % foundationColors.length] };
  const rebelId = 'rev-' + id;
  const rebel = world.definitions.countries.find(row => row.id === 'rev');
  world.definitions.countries.push(country, { ...rebel, id: rebelId, name: entry.name + '革命政府', short: entry.name + '革命派' });
  const profile = world.nations.profiles[entry.origin];
  world.nations.profiles[id] = { ...profile, capital: entry.capital, regime: entry.regime,
    population: entry.population, treasury: 0, debt: 0, overseasProfile: false };
  setupRebelState(world, id);
  setupRebelState(world, rebelId);
  const state = world.nations.states[id];
  state.regime = entry.regime;
  state.credit = 44;
  Object.assign(state.government, { capital: entry.capital, seat: entry.capital, status: 'stable', administration: .82, legitimacy: 59 });
  const general = world.military.generals.get(world.grandSources.society.rebelGeneralId);
  world.military.generals.set(rebelId, { ...general, id: rebelId, countryId: rebelId });
  world.military.rebelOwners.set(rebelId, id);
  for (const other of Object.keys(world.nations.profiles)) {
    if (other === id) continue;
    world.relations.pairs[pairKey(id, other)] = { countries: [id, other].sort(), opinion: 0, alliance: false, truce: null, war: null };
  }
  for (const map of [world.military.hostilities, world.military.alliances, world.military.passage]) map.set(id, new Set());
  for (const context of Object.values(world.nationalContexts)) {
    context.diplomacy.nations.set(id, statehoodDiplomat(world, id, entry.name));
  }
  world.nationalContexts[id] = dynamicContext(world, id, entry, rebelId);
  registerPeopleCourt(world, id);
  registerPeopleCourt(world, rebelId);
}

export function restoreStatehoodIdentities(world, payload) {
  if (!payload || !Number.isSafeInteger(payload.next) || payload.next < 1 || !payload.foundations ||
      !payload.territories || !payload.transformations || !Array.isArray(payload.chronicle)) throw Error('国家再編のセーブが無効です。');
  const entries = Object.entries(payload.foundations);
  if (entries.length && !world.nationalContexts) throw Error('国家再編は全期間キャンペーンが必要です。');
  for (const [index, [id, row]] of entries.entries()) {
    if (id !== foundationsPrefix + (index + 1) || !world.grandSources.nations.countries[row?.origin] ||
        typeof row.name !== 'string' || row.name.length < 1 || row.name.length > 72 || !Object.hasOwn(world.politics.rules.regimes, row.regime) ||
        !Array.isArray(row.provinces) || !row.provinces.includes(row.capital) || new Set(row.provinces).size !== row.provinces.length ||
        !row.provinces.every(province => world.military.provinces.has(province)) ||
        !Number.isSafeInteger(row.population) || row.population < 1 || !Number.isSafeInteger(row.at)) throw Error('国家の成立記録が無効です。');
    registerStatehoodIdentity(world, id, row);
  }
  if (payload.next !== entries.length + 1 || Object.entries(payload.territories).some(([id, row]) =>
    !world.military.provinces.has(id) || !world.nations.states[row?.from] || !world.nations.states[row?.to] ||
    !Number.isSafeInteger(row.at) || !Number.isSafeInteger(row.until) || row.at > row.until)) throw Error('領土の移管記録が無効です。');
  if (payload.formations !== undefined && (!payload.formations || Array.isArray(payload.formations) ||
      typeof payload.formations !== 'object' || Object.entries(payload.formations).some(([id, row]) => {
        const rule = world.formationRules.find(entry => entry.id === id);
        return !rule || row?.id !== id || !rule.routes.includes(row.route) || !world.nations.profiles[row.leader] ||
          !Number.isSafeInteger(row.at) || (row.endedAt !== null && (!Number.isSafeInteger(row.endedAt) || row.endedAt < row.at)) ||
          !Array.isArray(row.partners) || !Array.isArray(row.recognition) ||
          new Set([row.leader, ...row.partners, ...row.recognition]).size !== 1 + row.partners.length + row.recognition.length ||
          ![...row.partners, ...row.recognition].every(member => Object.hasOwn(world.nations.profiles, member)) ||
          (row.departures !== undefined && (!row.departures || Array.isArray(row.departures) || typeof row.departures !== 'object' ||
            row.route !== 'federation' || Object.entries(row.departures).some(([id, at]) =>
              !row.partners.includes(id) || !Number.isSafeInteger(at) || at < row.at || row.endedAt !== null && at > row.endedAt))) ||
          !Array.isArray(row.provinces) || row.provinces.length !== rule.seats.length ||
          row.provinces.some((id, index) => id !== rule.seats[index] || !world.military.provinces.has(id));
      }))) throw Error('国家形成の協定記録が無効です。');
  world.statehood = payload;
  for (const rule of world.statehoodRules) if (['republic', 'union'].includes(rule.path) && payload.transformations[rule.id] === rule.origin) {
    adoptStatehoodIdentity(world, rule.origin, rule.name);
  }
}

export function adoptStatehoodIdentity(world, id, name) {
  const rows = world.definitions.countries;
  const index = rows.findIndex(row => row.id === id);
  rows[index] = { ...rows[index], name, short: name };
  for (const context of Object.values(world.nationalContexts)) {
    const counterpart = context.diplomacy.nations.get(id);
    if (counterpart) counterpart.name = name;
  }
}

export function describeTerritory(world, area) {
  const nation = world.nations.states[area.ownerId];
  const integration = world.statehood?.territories[area.id];
  if (area.ownerId !== area.controllerId) return world.military.rebelOwners?.has(area.controllerId) ? 'disputed' : 'occupied';
  if (nation.autonomousProvinces?.[area.id] > world.time.timestamp) return 'autonomous';
  if (Object.entries(world.colonyRules ?? {}).some(([id, rule]) => !world.colonies[id].independent && rule.provinces.includes(area.id))) return 'colony';
  if (nation.government.protector) return nation.government.dependency ?? 'subject';
  if (integration?.to === area.ownerId) return integration.until > world.time.timestamp ? 'integrating' : 'integrated';
  return 'sovereign';
}

export function statehoodEvent(world, kind, countries, detail) {
  const event = worldDecision(world, kind, countries, detail);
  world.statehood.chronicle.push(event);
}

export function transferSovereignProvince(world, area, from, to, kind = 'cession') {
  const recipient = world.nations.states[to];
  const oldStatus = recipient.government.status;
  const inheritedAutonomy = world.nations.states[from].autonomousProvinces;
  if (inheritedAutonomy) delete inheritedAutonomy[area.id];
  shiftProvincePopulation(world, area.id, from, to);
  area.controllerId = to;
  refreshDevelopmentEffects(world, to);
  for (const site of world.economy.industries.values()) if (site.provinceId === area.id) site.countryId = to;
  for (const depot of world.military.depots) if (depot.provinceId === area.id && depot.countryId === from) depot.countryId = to;
  if (world.statehood) {
    const stamp = world.time.timestamp;
    const origin = world.nations.provinces[area.id].origin;
    let integrationDays = kind === 'union' || kind === 'founding' ? 180 : origin === to ? 240 : 730;
    const expansion = cabinetStrength(recipient, 'diplomacy', 'expand');
    if (kind === 'cession' && expansion) {
      integrationDays = Math.round(integrationDays * (1 - .2 * expansion));
      cabinetDiplomaticCost(world, from, to, expansion);
    }
    world.statehood.territories[area.id] = { from, to, at: stamp, until: stamp + integrationDays * statehoodDay, kind };
    statehoodEvent(world, 'border-change', [from, to], world.military.provinces.get(area.id).name + 'の主権が' + worldCountryName(world, to) + 'へ移りました。');
  }
  if (oldStatus === 'annexed' && world.nations.profiles[to]) {
    const original = world.nations.profiles[to].capital;
    const seat = world.military.territory.get(original)?.ownerId === to ? original : area.id;
    Object.assign(recipient.government, { capital: seat, seat, status: 'stable', administration: .65, lostAt: null,
      reopensAt: world.time.timestamp + 90 * statehoodDay, legitimacy: Math.max(50, recipient.government.legitimacy) });
    if (world.statehood) statehoodEvent(world, 'state-restored', [to, from], worldCountryName(world, to) + 'が主権を回復。');
  }
}

function moneyAndGoods(world, from, to, share, total = false) {
  const source = world.nations.states[from], receiver = world.nations.states[to];
  const old = nationalAccount(world, from), next = nationalAccount(world, to);
  for (const key of Object.keys(old)) {
    if (populationFields.has(key)) continue;
    const amount = total ? old[key] : Math.floor(old[key] * share);
    old[key] -= amount;
    next[key] = (next[key] ?? 0) + amount;
  }
  for (const key of governmentAssets) {
    const amount = total ? (source[key] ?? 0) : Math.floor((source[key] ?? 0) * share);
    source[key] = (source[key] ?? 0) - amount;
    receiver[key] = (receiver[key] ?? 0) + amount;
  }
  if (total) mergeFiscalObligations(world, from, to);
  else {
    const domestic = source.debt - source.fiscal.foreign.reduce((sum, row) => sum + row.principal, 0);
    const debt = Math.floor(Math.max(0, domestic) * share);
    source.debt -= debt;
    receiver.debt += debt;
  }
  const reserves = world.land.strategy.reserves;
  if (reserves[from]) {
    const amount = total ? reserves[from] : Math.floor(reserves[from] * share);
    reserves[from] -= amount;
    reserves[to] = (reserves[to] ?? 0) + amount;
  }
}

function reassignLandArmies(world, from, to, provinces, demobilize) {
  const account = nationalAccount(world, to);
  for (const army of world.military.troops.values()) {
    if (army.countryId !== from || !army.soldiers || (provinces && !provinces.has(army.provinceId))) continue;
    if (army.embarked) {
      const fleet = world.maritime.fleets.find(row => row.id === army.embarked);
      if (fleet?.order?.armyId === army.id) fleet.order = null;
    }
    if (!demobilize) {
      Object.assign(army, { countryId: to, order: null, generalId: null, embarked: null, battleId: null });
      army.land.corpsId = null;
    } else {
      account.civilianPopulation += army.soldiers;
      account.civilianWorkers += army.soldiers;
      for (const [good, number] of Object.entries(army.land.stocks)) {
        account[good] += number;
        army.land.stocks[good] = 0;
      }
      Object.assign(army, { soldiers: 0, authorizedStrength: 0, order: null, generalId: null, embarked: null, battleId: null,
        lastEvent: '国家再編に伴い復員。' });
    }
  }
}

export function retireStatehoodCountry(world, from, to, mode = 'union') {
  releaseFormationCountry(world, from);
  const loser = world.nations.states[from];
  const winner = world.nations.states[to];
  const recipient = nationalAccount(world, to);
  const old = nationalAccount(world, from);
  moneyAndGoods(world, from, to, 1, true);
  for (const key of populationFields) { recipient[key] += old[key]; old[key] = 0; }
  reassignLandArmies(world, from, to, null, mode === 'annex');
  if (mode === 'formation') {
    for (const [id, corps] of Object.entries(world.land.corps)) if (corps.countryId === from) delete world.land.corps[id];
    for (const [id, order] of Object.entries(world.land.orders)) if (order.countryId === from) delete world.land.orders[id];
    delete world.land.strategy.countries[from];
  }
  world.land.shipments = world.land.shipments.filter(row => {
    if (row.country !== from) return true;
    if (mode === 'formation') {
      row.country = to;
      return true;
    }
    const depot = row.relay === 'outbound' ? row.route.warehouseId : row.route.sourceId;
    const returned = world.military.territory.get(depot)?.controllerId === to;
    for (const [good, amount] of Object.entries(row.goods)) {
      if (returned) recipient[good] += amount;
      writeLogisticsTotal(world, from, good, returned ? 'returned' : 'lost', amount);
    }
    return false;
  });
  const context = world.nationalContexts?.[from];
  for (const job of context?.formation.jobs.values() ?? []) if (job.completedAt === null) {
    if (mode === 'formation') {
      const jobs = world.nationalContexts[to].formation;
      const inherited = { ...job, id: jobs.nextJob++ };
      jobs.jobs.set(inherited.id, inherited);
      context.formation.jobs.delete(job.id);
      continue;
    }
    recipient.civilianPopulation += job.amount;
    recipient.civilianWorkers += job.amount;
    Object.assign(job, { remaining: 0, completedAt: world.time.timestamp, result: '国家再編に伴い訓練兵は復員。' });
  }
  if (mode === 'formation') {
    for (const [key, project] of context?.construction.current ?? []) {
      if (project.completedAt !== null) continue;
      const queue = world.nationalContexts[to].construction;
      const inherited = { ...project, id: queue.nextId++ };
      queue.projects.set(inherited.id, inherited);
      queue.current.set(key, inherited);
      context.construction.projects.delete(project.id);
      context.construction.current.delete(key);
    }
    for (const shipment of world.ocean?.convoys ?? []) if (shipment.country === from) shipment.country = to;
  }
  for (const fleet of world.maritime.fleets) if (fleet.countryId === from) {
    if (fleet.order?.kind === 'transport') {
      const army = world.military.troops.get(fleet.order.armyId);
      if (army) army.embarked = null;
    }
    Object.assign(fleet, { countryId: to, order: null, mission: null, blockadePort: null, admiralId: null });
  }
  for (const project of world.ocean?.projects ?? []) {
    if (project.actor !== from || project.completedAt !== null) continue;
    if (mode === 'formation') {
      project.actor = to;
      continue;
    }
    recipient.civilianPopulation += project.crew;
    recipient.civilianWorkers += project.crew;
    Object.assign(project, { remaining: 0, completedAt: world.time.timestamp, blocked: false, cancelled: true });
  }
  for (const pair of Object.values(world.relations.pairs)) {
    if (!pair.countries.includes(from)) continue;
    if (pair.protector === from) world.nations.states[pair.countries.find(id => id !== from)].government.protector = null;
    Object.assign(pair, { alliance: false, access: [], dynasty: false, guarantees: [], protector: null, war: null, privilegedTrade: null });
  }
  for (const nation of Object.values(world.nations.states)) if (nation.contracts) {
    nation.contracts = nation.contracts.filter(row => row.countryId !== from);
  }
  loser.contracts = [];
  loser.soldiers = 0;
  loser.budget = null;
  if (context) context.society.civilWar = false;
  Object.assign(loser.government, { status: world.nations.profiles[from] ? 'annexed' : 'inactive',
    capital: null, seat: null, administration: 0, protector: null, successor: to });
  syncPersonalGovernment(world, from);
  reconcilePopulation(world, to);
  if (world.statehood && world.nations.profiles[from]) statehoodEvent(world, 'state-dissolved', [from, to],
    worldCountryName(world, from) + 'の政府が解体され、' + worldCountryName(world, to) + 'へ継承。');
  return winner;
}

export function createSuccessorCountry(world, { origin, name, regime, provinces, capital, sponsor, status, template, faction }) {
  const id = foundationsPrefix + world.statehood.next++;
  const areas = provinces.map(key => world.military.territory.get(key));
  const population = areas.reduce((sum, area) => sum + world.nations.provinces[area.id].population, 0);
  const entry = { origin, name, regime, provinces, capital, at: world.time.timestamp, population: Math.max(1, population), template: template ?? null };
  world.statehood.foundations[id] = entry;
  registerStatehoodIdentity(world, id, entry);
  const parties = [...new Set(areas.map(area => area.ownerId))];
  for (const from of parties) {
    const selected = areas.filter(area => area.ownerId === from);
    reconcilePopulation(world, from);
    const share = Math.min(1, selected.reduce((sum, area) => sum + world.nations.provinces[area.id].population, 0) /
      Math.max(1, nationalAccount(world, from).civilianPopulation));
    if (!faction && selected.length < world.territory.filter(area => area.ownerId === from).length) {
      moneyAndGoods(world, from, id, share);
    }
    const IDs = new Set(selected.map(area => area.id));
    if (!faction) reassignLandArmies(world, from, id, IDs, false);
    for (const area of selected) transferSovereignProvince(world, area, from, id, 'founding');
    if (!world.territory.some(area => area.ownerId === from)) retireStatehoodCountry(world, from, id);
  }
  if (faction) retireStatehoodCountry(world, faction, id);
  const state = world.nations.states[id];
  const knowledge = world.development.nations[origin];
  if (knowledge) {
    world.development.nations[id].completed = { ...knowledge.completed };
    refreshDevelopmentEffects(world, id);
  }
  if (sponsor && sponsor !== id) {
    const pair = bilateral(world, id, sponsor);
    pair.opinion = 36;
    pair.truce = world.relations.day + 365;
    if (status === 'satellite' || status === 'protectorate') {
      pair.protector = sponsor;
      state.government.protector = sponsor;
      state.government.dependency = status;
    }
  }
  if (template) world.statehood.transformations[template] = id;
  withNationalContext(world, id, () => {
    updatePopulationPolitics(world);
    for (const region of world.society.regions.values()) for (const pop of region.pops) pop.initial = pop.size;
  });
  refreshInstitutions(world, false);
  withNationalContext(world, id, () => refreshConstructionSites(world));
  synchronizeRelations(world);
  statehoodEvent(world, 'state-founded', [id, ...parties], name + 'が成立。首都は' + world.military.provinces.get(capital).name + '。');
  return id;
}

export function quoteStatehood(world, actor, order) {
  const state = world.nations?.states[actor];
  if (!world.governance?.shared || world.time.ended || !state?.government.seat) return { error: '存続する政府が必要です。' };
  const controlled = id => {
    const area = world.military.territory.get(id);
    return area?.ownerId === actor && area.controllerId === actor;
  };
  if (order.action === 'capital') {
    if (!controlled(order.provinceId) || state.government.capital === order.provinceId) return { error: '自国が支配する別の州を選んでください。' };
    if (state.government.nextCapitalChange > world.time.timestamp || state.government.legitimacy < 36) {
      return { error: '行政移転の間隔と正統性36以上が必要です。' };
    }
    const cost = 9000 + Math.round(state.account.civilianPopulation * .035);
    if (state.account.treasury < cost) return { error: '首都を移すための行政費が不足しています。' };
    return { cost };
  }
  const target = world.nations.states[order.target];
  const relation = bilateral(world, actor, order.target);
  if (order.action === 'union') {
    const treaty = world.statehoodRules.find(rule => rule.id === order.template && rule.path === 'union' &&
      rule.origin === actor && rule.partner === order.target && world.time.timestamp >= Date.parse(rule.from));
    const treatyCrossing = treaty?.crossing && controlled(treaty.crossing[0]) &&
      world.military.territory.get(treaty.crossing[1])?.ownerId === order.target &&
      world.definitions.adjacencies.some(({ kind, fromId, toId }) => kind === 'sea' &&
        (fromId === treaty.crossing[0] && toId === treaty.crossing[1] || fromId === treaty.crossing[1] && toId === treaty.crossing[0]));
    const landBorder = world.territory.some(area => area.ownerId === actor && world.military.neighbors.get(area.id).some(edge =>
      world.military.territory.get(edge.to).ownerId === order.target));
    if (!target?.government.seat || !relation?.alliance || relation.opinion < 50 ||
        world.military.hostilities.get(actor)?.size || world.military.hostilities.get(order.target)?.size ||
        target.government.legitimacy < 50 || (target.government.protector && target.government.protector !== actor) ||
        (!landBorder && !treatyCrossing)) {
      return { error: '統合には陸上の隣接か条約指定の航路、同盟、友好度50以上、双方の平時と相手の政府支持が必要です。' };
    }
    if (target.account.civilianPopulation > state.account.civilianPopulation * .72) return { error: '対等な規模の国家はこの方式で統合できません。' };
    if (world.nationalContexts[order.target]?.society.civilWar || world.territory.some(area =>
      area.ownerId === order.target && area.controllerId !== order.target)) return { error: '内戦や占領が終結してから統合してください。' };
    if (actor === 'gb' && order.target === 'ie') {
      const votes = irishUnionDivision(world);
      if (votes?.error) return { error:votes.error, votes };
    }
    const cost = 14000 + Math.round(target.account.civilianPopulation * .06);
    return state.account.treasury < cost ? { error: '行政統合の資金が不足しています。' } : { cost };
  }
  if (order.action !== 'autonomy' && order.action !== 'charter' && order.action !== 'protectorate') return { error: '再編の種類を選んでください。' };
  const template = order.template && world.statehoodRules.find(row => row.id === order.template);
  if (order.template && !template) return { error: '国家構想を選んでください。' };
  if (template && (['republic','union','dynasty'].includes(template.path) || !world.politics.rules.regimes[template.regime] || world.time.timestamp < Date.parse(template.from) ||
      world.statehood.transformations[template.id])) return { error: 'この構想の時期または成立条件を満たしていません。' };
  const provinces = template?.provinces ?? [order.provinceId];
  if (!provinces.length || !provinces.every(controlled)) return { error: '再編には指定州の所有と支配が必要です。' };
  if (order.action === 'autonomy') {
    if (provinces.some(id => state.autonomousProvinces?.[id] > world.time.timestamp)) return { error: '指定州には既に自治協定があります。' };
    return state.account.treasury >= 6000 ? { cost: 6000, provinces } : { error: '自治移行費6,000が必要です。' };
  }
  if (provinces.includes(state.government.capital) || provinces.includes(state.government.seat)) {
    return { error: '自国の首都と政府所在地は分離できません。' };
  }
  if ([...world.military.troops.values()].some(army => army.battleId && provinces.includes(army.provinceId))) {
    return { error: '会戦の終了後に再編できます。' };
  }
  const cost = 12000 + provinces.length * 2500;
  if (state.account.treasury < cost || state.government.legitimacy < 48) return { error: '分離の事務費と正統性48以上が必要です。' };
  return { cost, provinces, template };
}

export function commandStatehood(world, actor, order) {
  const quote = quoteStatehood(world, actor, order);
  if (quote.error) return quote;
  const country = world.nations.states[actor];
  const { action, provinceId, target } = order;
  nationalAccount(world, actor).treasury -= quote.cost;
  country.transfers.reformExpense = (country.transfers.reformExpense ?? 0) + quote.cost;
  if (action === 'capital') {
    Object.assign(country.government, { capital: provinceId, seat: provinceId, status: 'stable', lostAt: null, controller: null,
      reopensAt: world.time.timestamp + 45 * statehoodDay, nextCapitalChange: world.time.timestamp + 365 * statehoodDay });
    statehoodEvent(world, 'capital-changed', [actor], worldCountryName(world, actor) + 'が' + world.military.provinces.get(provinceId).name + 'へ遷都。');
    return { title: '首都を移転しました。' };
  }
  if (action === 'union') {
    const changed = world.territory.filter(area => area.ownerId === target);
    for (const area of changed) transferSovereignProvince(world, area, target, actor, 'union');
    retireStatehoodCountry(world, target, actor);
    const treaty = world.statehoodRules.find(row => row.path === 'union' && row.origin === actor &&
      world.time.timestamp >= Date.parse(row.from) && row.provinces.every(id => world.military.territory.get(id).ownerId === actor));
    if (treaty) {
      adoptStatehoodIdentity(world, actor, treaty.name);
      country.regime = treaty.regime;
      transitionNationalPolitics(world, treaty.regime);
      world.statehood.transformations[treaty.id] = actor;
      statehoodEvent(world, 'state-reorganized', [actor, target], treaty.name + 'が成立。');
    }
    synchronizeRelations(world);
    refreshConstructionSites(world);
    return { title: '国家を統合しました。', territory: changed };
  }
  if (action === 'autonomy') {
    country.autonomousProvinces ??= {};
    for (const id of quote.provinces) country.autonomousProvinces[id] = world.time.timestamp + 5 * 365 * statehoodDay;
    statehoodEvent(world, 'autonomy-granted', [actor], quote.provinces.map(id => world.military.provinces.get(id).name).join('・') + 'に5年の自治を認めた。');
    return { title: '自治を付与しました。', territory: quote.provinces.map(id => world.military.territory.get(id)) };
  }
  const template = quote.template;
  const origin = world.statehood.foundations[actor]?.origin ?? actor;
  const id = createSuccessorCountry(world, { origin, name: template?.name ?? world.military.provinces.get(provinceId).name + '自治国',
    capital: template?.capital ?? provinceId, provinces: quote.provinces, regime: template?.regime ?? 'constitutional',
    sponsor: actor, status: action === 'protectorate' ? 'protectorate' : 'independent', template: template?.id });
  return { title: worldCountryName(world, id) + 'の成立を承認しました。', country: id,
    territory: quote.provinces.map(key => world.military.territory.get(key)) };
}

export function advanceHistoricalReorganizations(world) {
  if (!world.governance?.shared) return [];
  const changed = [];
  for (const rule of world.statehoodRules) {
    if (!rule.path || world.statehood.transformations[rule.id] || world.time.timestamp < Date.parse(rule.from)) continue;
    const original = world.nations.states[rule.origin];
    if (!original || !aiControls(world, rule.origin, 'diplomacy') || !aiControls(world, rule.sponsor ?? rule.origin, 'diplomacy')) continue;
    const territory = rule.provinces.map(id => world.military.territory.get(id));
    const sponsor = world.nations.states[rule.sponsor];
    const terms = rule.sponsor && bilateral(world, rule.origin, rule.sponsor);
    if (rule.path === 'republic' && original.government.seat === rule.capital && original.regime !== 'republic' &&
        original.government.legitimacy <= 46 && terms?.alliance && sponsor.regime === 'republic') {
      original.regime = 'republic';
      withNationalContext(world, rule.origin, () => transitionNationalPolitics(world, 'republic'));
      adoptStatehoodIdentity(world, rule.origin, rule.name);
      world.statehood.transformations[rule.id] = rule.origin;
      statehoodEvent(world, 'state-reorganized', [rule.origin, rule.sponsor], rule.name + 'が成立。革命派と同盟の支持を受けた。');
    } else if (rule.path === 'dynasty' && original.government.protector === rule.sponsor && isMonarchy(original.regime) &&
        sponsor.government.seat && sponsor.regime === 'empire' && original.government.legitimacy < 62) {
      original.government.dynasty = rule.dynasty;
      world.statehood.transformations[rule.id] = rule.origin;
      statehoodEvent(world, 'dynasty-changed', [rule.origin, rule.sponsor], rule.name + '。宗主国が王位を承認。');
    } else if (rule.path === 'dependency' && terms?.war && sponsor?.government.seat && ['republic','directory','consulate','empire'].includes(sponsor.regime) &&
        original.government.lostAt !== null && world.time.timestamp - original.government.lostAt >= 90 * statehoodDay &&
        territory.every(area => area.ownerId === rule.origin && area.controllerId === rule.sponsor) &&
        !territory.some(area => [...world.military.troops.values()].some(army => army.provinceId === area.id && army.battleId))) {
      createSuccessorCountry(world, { ...rule, origin: rule.origin, sponsor: rule.sponsor, status: 'satellite', template: rule.id });
      changed.push(...territory);
    } else if (rule.path === 'colonial' && original.government.lostAt !== null && world.time.timestamp - original.government.lostAt > 365 * statehoodDay &&
        world.colonies[rule.colony]?.unrest >= 88 && territory.every(area => area.ownerId === rule.origin && area.controllerId === rule.origin)) {
      const id = createSuccessorCountry(world, { ...rule, origin: rule.origin, template: rule.id });
      const colony = world.colonies[rule.colony];
      const successor = nationalAccount(world, id);
      successor.treasury += colony.treasury;
      colony.treasury = 0;
      for (const [good, amount] of Object.entries(colony.stocks)) {
        successor[good] += amount;
        colony.stocks[good] = 0;
      }
      colony.independent = true;
      statehoodEvent(world, 'colonial-independence', [id, rule.origin], rule.name + 'が独立を宣言。');
      changed.push(...territory);
    }
  }
  if (changed.length) updateGovernments(world);
  return changed;
}
import { cabinetStrength, cabinetDiplomaticCost } from './cabinet-policy.js';
