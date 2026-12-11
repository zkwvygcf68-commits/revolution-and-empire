import { fiscalReadiness } from './finance.js';
import { HOUR_MS } from './world.js';
import { apportion, nationalAccount } from './nations.js';
import { areAllied, areHostile } from './relations.js';
import { maritimeSupplyCapacity, maritimeSupplyPorts } from './maritime.js';
import { cabinetModifier } from './institutions.js';

const landLimit = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
export const landDay = 24 * HOUR_MS;
export const landFreight = { food: 1, fodder: 1, equipment: 8, ammunition: 4 };
export const freightWeight = goods => Object.entries(goods).reduce((sum, [good, qty]) => sum + qty * landFreight[good], 0);

export function setupLandForces(world, rules) {
  world.landRules = rules;
  world.landTemplateStats = {};
  const forts = Object.fromEntries(Object.entries(rules.forts).filter(([id]) => world.military.provinces.has(id)));
  world.land = { corps: {}, nextCorps: 1, forts, sieges: {}, orders: {}, nextOrder: 1,
    shipments: [], day: Math.floor(world.time.timestamp / landDay), totals: {}, casualtyTypes: {},
    strategy: { countries: {}, reserves: {}, activity: {} } };
  for (const army of world.military.troops.values()) initializeLandArmy(world, army, rules.openingTemplates[army.id], true);
}

export function initializeLandArmy(world, army, template, established = false) {
  if (!world.landRules || army.land) return;
  army.land = { template: template ?? ((army.countryId === world.military.internalEnemyId || world.military.rebelOwners?.has(army.countryId)) ? 'reserve' : 'line'),
    kit: established ? 96 : 88, organization: established ? 84 : 69, training: established ? 76 : 60,
    fatigue: 0, experience: established ? 18 : 0, corpsId: null,
    stocks: {}, lastDelivery: {}, lastConsumption: {}, lastPath: null };
  const stats = landArmyStats(world, army);
  const days = established ? 3 : 0;
  for (const [good, qty] of Object.entries(landDailyDemand(army, stats))) army.land.stocks[good] = qty * days;
}

export function landArmyStats(world, army) {
  if (!army.land || !world.landRules) return null;
  const templateId = army.land.template;
  const cached = world.landTemplateStats[templateId];
  if (cached) return cached;
  const template = world.landRules.templates[templateId];
  const stats = { power: 0, mobility: 0, screen: 0, siege: 0, kit: 0, mounted: 0, train: 0, artillery: 0,
    shock: 0, light: 0, engineers: 0, regulars: 0 };
  for (const [id, share] of Object.entries(template.mix)) {
    const rule = world.landRules.branches[id];
    for (const key of ['power', 'mobility', 'screen', 'siege', 'kit']) stats[key] += rule[key] * share / 100;
    if (rule.mounted) stats.mounted += share / 100;
    if (id === 'train') stats.train += share / 100;
    if (['artillery', 'horse-artillery'].includes(id)) stats.artillery += share / 100;
    if (['heavy-cavalry', 'lancers'].includes(id)) stats.shock += share / 100;
    if (id === 'light' || id === 'hussars') stats.light += share / 100;
    if (id === 'engineers') stats.engineers += share / 100;
    if (['line', 'grenadiers', 'guard'].includes(id)) stats.regulars += share / 100;
  }
  return world.landTemplateStats[templateId] = stats;
}

export function landDailyDemand(army, stats) {
  const { soldiers } = army;
  const fighting = Boolean(army.battleId);
  return {
    food: Math.ceil(soldiers * (army.order ? .69 : .60)),
    fodder: Math.ceil(soldiers * (.018 + stats.mounted * .28 + stats.artillery * .1 + stats.train * .14)),
    equipment: Math.ceil(soldiers * .012 * stats.kit * (fighting ? 1.8 : 1)),
    ammunition: Math.ceil(soldiers * (.013 + stats.artillery * .06) * (fighting ? 2.6 : 1)),
  };
}

export function readinessSpeed(world, army) {
  if (!army.land) return 1;
  const { kit, organization, fatigue, fulfilled } = army.land;
  const stats = landArmyStats(world, army);
  const condition = (fulfilled?.food ?? 1) < .60 ? .80 : 1;
  const mountSpeed = (fulfilled?.fodder ?? 1) < .55 ? 1 - Math.min(.18, stats.mounted * .6) : 1;
  const fatigueSpeed = fatigue > 20 ? 1 - (fatigue - 20) * .004 : 1;
  return landLimit(stats.mobility * condition * mountSpeed * fatigueSpeed *
    (kit < 50 || organization < 45 ? .84 : 1), .38, 1.18);
}

export function landArmyView(world, army) {
  const land = army.land;
  if (!land) return undefined;
  const player = world.military.playerCountryId;
  const localIntel = army.countryId === player || army.battleId ||
    [...world.military.troops.values()].some(scout => scout.soldiers && scout.countryId === player && !scout.embarked &&
      (scout.provinceId === army.provinceId || world.military.neighbors.get(scout.provinceId).some(edge =>
        edge.to === army.provinceId) && landArmyStats(world, scout)?.screen > .09));
  if (!localIntel) return undefined;
  const { name, mix } = world.landRules.templates[land.template];
  const branches = Object.entries(mix);
  const quotas = apportion(army.soldiers, branches.map(([, share]) => share));
  const provinceId = army.provinceId;
  return { ...land, name, mobility: readinessSpeed(world, army), stats: landArmyStats(world, army),
    fort: world.land.forts[provinceId] ?? 0, siege: world.land.sieges[provinceId] ?? null,
    corpsName: world.land.corps[land.corpsId]?.name,
    units: branches.map(([id], index) => ({ id, name: world.landRules.branches[id].name, count: quotas[index] })),
  };
}

export function writeLogisticsTotal(world, country, good, event, amount) {
  if (!amount) return;
  const totals = world.land.totals[country] ??= {};
  const item = totals[good] ??= {};
  item[event] = (item[event] ?? 0) + amount;
}

export function recordLandLoss(world, country, reason, count) {
  if (!world.land || !count) return;
  const row = world.land.casualtyTypes[country] ??= {};
  row[reason] = (row[reason] ?? 0) + count;
}

export function requisitionFood(world) {
  if (!world.land || !world.population) return;
  const month = new Date(world.time.timestamp).getUTCMonth();
  const winter = month === 11 || month < 2;
  const available = new Map();
  const requests = new Map();
  for (const army of world.military.troops.values()) {
    if (!army.soldiers || !army.land || army.embarked || army.battleId) continue;
    army.land.lastForage = 0;
    const area = world.military.territory.get(army.provinceId);
    if (area.controllerId !== army.countryId || !areHostile(world.military, army.countryId, area.ownerId)) continue;
    const demand = landDailyDemand(army, landArmyStats(world, army)).food;
    const unmet = Math.max(0, Math.ceil(demand * .75) - army.land.stocks.food);
    if (!unmet) continue;
    if (!requests.has(area.id)) requests.set(area.id, []);
    requests.get(area.id).push({ army, unmet });
  }
  for (const [id, eligible] of requests) {
    const { ownerId } = world.military.territory.get(id);
    const account = nationalAccount(world, ownerId);
    if (!available.has(ownerId)) available.set(ownerId, Math.floor(account.food * .025));
    const workers = world.population.provinces[id]?.workers ?? 0;
    const local = Math.floor(workers * (winter ? .04 : .095));
    const drawn = Math.min(local, available.get(ownerId), eligible.reduce((sum, row) => sum + row.unmet, 0));
    if (!drawn) continue;
    available.set(ownerId, available.get(ownerId) - drawn);
    account.food -= drawn;
    const transfers = world.nations.states[ownerId].transfers;
    transfers.fieldRequisition = (transfers.fieldRequisition ?? 0) + drawn;
    writeLogisticsTotal(world, ownerId, 'food', 'requisitioned', drawn);
    const amounts = apportion(drawn, eligible.map(row => row.unmet));
    for (const [i, { army }] of eligible.entries()) {
      army.land.stocks.food += amounts[i];
      army.land.lastForage = amounts[i];
      writeLogisticsTotal(world, army.countryId, 'food', 'foraged', amounts[i]);
    }
  }
}

function freightLinks(world, route, country) {
  if (!route.sourceId || route.pathLevel <= 0) return [];
  const winter = route.season === '冬' ? .76 : 1;
  const sea = route.seaLoss ? maritimeSupplyCapacity(world, country, route.sourceId) : null;
  const caps = [['source:' + route.sourceId, route.seaLoss ? sea?.space ?? 0 : world.landRules.sourceCapacity]];
  if (sea) caps.push([sea.key, sea.space]);
  if (route.warehouseId) caps.push(['warehouse:' + route.warehouseId, world.landRules.warehouseCapacity]);
  for (const edge of route.legs) {
    const id = [edge.from, edge.to].sort().join(':');
    const road = world.landRules.transport[edge.road];
    const river = (world.landRules.riverFreight?.[id] ?? 0) * (route.season === '冬' ? .35 : 1);
    caps.push([id, road + river]);
  }
  return [...new Map(caps)].map(([id, value]) => [id, Math.floor(value * winter)]);
}

export function landTransportCapacity(world, route, country) {
  const factor = landLimit(.42 + route.pathLevel / 125, .42, 1);
  return freightLinks(world, route, country).map(([id, value]) => [id, Math.floor(value * factor)]);
}

function distributeFreight(plans, remaining, requests) {
  const pressure = new Map();
  const loads = requests.map(freightWeight);
  for (const [i, plan] of plans.entries()) for (const [id] of plan.links) {
    pressure.set(id, (pressure.get(id) ?? 0) + loads[i]);
  }
  for (const [i, plan] of plans.entries()) {
    if (!loads[i] || !plan.space) continue;
    const fraction = Math.min(1, plan.space / loads[i], ...plan.links.map(([id]) => remaining.get(id) / pressure.get(id)));
    // Use the same pass budget for every claimant. Per-claim rounding leaves physical capacity unused.
    plan.pass = {};
    for (const [good, amount] of Object.entries(requests[i])) plan.pass[good] = Math.floor(amount * fraction);
  }
  for (const plan of plans) {
    if (!plan.pass) continue;
    const used = freightWeight(plan.pass);
    for (const [good, qty] of Object.entries(plan.pass)) plan.wants[good] += qty;
    for (const [id] of plan.links) remaining.set(id, remaining.get(id) - used);
    plan.space -= used;
    plan.pass = null;
  }
}

export function collectMilitaryShipments(world, findRoute, country = null) {
  if (!world.land) return null;
  const plans = [];
  const remaining = new Map();
  const inbound = {};
  for (const record of world.land.shipments) {
    const sum = inbound[record.armyId] ??= {};
    for (const [good, qty] of Object.entries(record.goods)) sum[good] = (sum[good] ?? 0) + qty;
  }
  for (const army of world.military.troops.values()) {
    if (!army.soldiers || (country && army.countryId !== country)) continue;
    initializeLandArmy(world, army);
    const route = findRoute(world, army);
    const demand = landDailyDemand(army, landArmyStats(world, army));
    const links = army.embarked ? [] : freightLinks(world, route, army.countryId);
    const capacity = links.length ? Math.floor(Math.min(...links.map(([, size]) => size)) *
      landLimit(.42 + route.pathLevel / 125, .42, 1)) : 0;
    for (const [id, size] of links) remaining.set(id, Math.min(remaining.get(id) ?? Infinity, size));
    const wants = {}, urgent = {}, potential = {};
    for (const [good, qty] of Object.entries(demand)) {
      const stock = army.land.stocks[good];
      const incoming = inbound[army.id]?.[good] ?? 0;
      wants[good] = 0;
      potential[good] = Math.max(0, qty * (army.order ? 5 : 6) - stock - incoming);
      urgent[good] = Math.max(0, Math.min(potential[good], qty * 2 - stock));
    }
    const destinationId = army.provinceId;
    const routeInfo = { sourceId: route.sourceId, warehouseId: route.warehouseId ?? null, destinationId,
      hops: route.legs.map(edge => edge.to), days: (route.seaLoss ? 1 : 0) +
        Math.ceil(route.distanceKm / (route.season === '冬' ? 160 : 220)),
      capacity, provinceId: army.provinceId, sea: Boolean(route.seaLoss) };
    plans.push({ armyId: army.id, country: army.countryId, wants, demand, route: routeInfo, links, space: capacity, urgent, potential });
  }
  distributeFreight(plans, remaining, plans.map(plan => plan.space ? plan.urgent : {}));
  distributeFreight(plans, remaining, plans.map(plan => plan.space ? Object.fromEntries(Object.entries(plan.potential)
    .map(([good, qty]) => [good, qty - plan.wants[good]])) : {}));
  const indexed = {};
  for (const { armyId, country: actor, wants, demand, route, urgent } of plans) {
    route.allocated = freightWeight(wants);
    route.dailyFreight = freightWeight(demand);
    (indexed[actor] ??= []).push({ armyId, wants, demand, route,
      urgent: Object.fromEntries(Object.entries(urgent).map(([good, qty]) => [good, Math.min(qty, wants[good])])) });
  }
  return indexed;
}

export function allocateMilitaryGood(plans, good, available) {
  const wanted = plans.reduce((total, plan) => total + plan.wants[good], 0);
  const delivered = Math.min(available, wanted);
  if (!delivered) return { wanted, delivered, shipments: [] };
  const immediate = plans.map(plan => Math.min(plan.wants[good], plan.urgent?.[good] ?? 0));
  const urgent = Math.min(delivered, immediate.reduce((sum, qty) => sum + qty, 0));
  const priority = urgent ? apportion(urgent, immediate) : plans.map(() => 0);
  const reserves = delivered > urgent ? apportion(delivered - urgent, plans.map((plan, i) => plan.wants[good] - priority[i])) : priority.map(() => 0);
  const divided = priority.map((qty, i) => qty + reserves[i]);
  return { wanted, delivered, shipments: plans.flatMap((plan, index) => divided[index] ?
    [{ armyId: plan.armyId, good, amount: divided[index], route: plan.route }] : []) };
}

export function dispatchMilitaryShipments(world, country, plans, deliveries) {
  const pending = new Map();
  for (const plan of plans) {
    const army = world.military.troops.get(plan.armyId);
    if (army?.land) army.land.lastPath = plan.route;
  }
  for (const { armyId, good, amount, route } of deliveries) {
    const army = world.military.troops.get(armyId);
    if (!army?.land || !amount || !route.sourceId) continue;
    writeLogisticsTotal(world, country, good, 'dispatched', amount);
    if (!route.days) {
      army.land.stocks[good] += amount;
      army.land.lastDelivery[good] = amount;
      writeLogisticsTotal(world, country, good, 'delivered', amount);
      continue;
    }
    const staged = route.days > 1 && route.warehouseId && route.warehouseId !== route.destinationId &&
      route.warehouseId !== route.sourceId && route.hops.includes(route.warehouseId);
    const firstLeg = staged ? Math.ceil(route.days / 2) : route.days;
    const previous = pending.get(armyId) ?? { armyId, country, route, goods: {}, relay: staged ? 'inbound' : null,
      arrives: world.time.timestamp + firstLeg * landDay };
    previous.goods[good] = amount;
    pending.set(armyId, previous);
  }
  for (const row of pending.values()) world.land.shipments.push(row);
}

function canReceiveShipment(world, row, army) {
  if (!army?.soldiers || army.countryId !== row.country || army.embarked) return false;
  if (army.provinceId !== row.route.destinationId) return false;
  const { military } = world;
  return row.route.hops.every((id, index) =>
    areAllied(military, row.country, military.territory.get(id).controllerId) ||
    (id === army.provinceId && index === row.route.hops.length - 1 &&
      (army.battleId || world.land.sieges[id]?.attacker === row.country)));
}

export function receiveMilitaryShipments(world) {
  if (!world.land) return;
  world.land.day = Math.floor(world.time.timestamp / landDay);
  for (const army of world.military.troops.values()) if (army.land) army.land.lastDelivery = {};
  const remaining = [];
  for (const row of world.land.shipments) {
    if (row.arrives > world.time.timestamp) {
      remaining.push(row);
      continue;
    }
    const army = world.military.troops.get(row.armyId);
    const source = world.military.territory.get(row.route.sourceId);
    if (row.relay === 'inbound') {
      const relay = row.route.hops.indexOf(row.route.warehouseId);
      const reachable = row.route.hops.slice(0, relay + 1).every(id =>
        areAllied(world.military, row.country, world.military.territory.get(id).controllerId));
      const openPort = !row.route.sea || maritimeSupplyPorts(world, row.country).includes(row.route.sourceId);
      if (relay >= 0 && reachable && source?.controllerId === row.country && openPort) {
        remaining.push({ ...row, relay: 'outbound', arrives: world.time.timestamp + Math.floor(row.route.days / 2) * landDay });
        continue;
      }
    }
    const via = row.relay === 'outbound' ? world.military.territory.get(row.route.warehouseId) : source;
    const openPort = row.relay === 'outbound' || !row.route.sea || maritimeSupplyPorts(world, row.country).includes(row.route.sourceId);
    const delivered = via?.controllerId === row.country && openPort && canReceiveShipment(world, row, army);
    const returns = !delivered && via?.controllerId === row.country;
    for (const [good, amount] of Object.entries(row.goods)) {
      if (delivered) {
        army.land.stocks[good] += amount;
        army.land.lastDelivery[good] = (army.land.lastDelivery[good] ?? 0) + amount;
      } else if (returns) {
        nationalAccount(world, row.country)[good] += amount;
      }
      writeLogisticsTotal(world, row.country, good, delivered ? 'delivered' : returns ? 'returned' : 'lost', amount);
    }
  }
  world.land.shipments = remaining;
}

export function spendBattleSupplies(world, army) {
  if (!army.land) return;
  const requested = Math.ceil(army.soldiers * (.006 + landArmyStats(world, army).artillery * .009));
  const spent = Math.min(army.land.stocks.ammunition, requested);
  army.land.stocks.ammunition -= spent;
  army.land.roundAmmo = requested ? spent / requested : 1;
  writeLogisticsTotal(world, army.countryId, 'ammunition', 'consumed', spent);
}

export function sustainLandArmy(world, army, severe, crowded) {
  const land = army.land;
  if (!land || !army.soldiers) return { losses: 0 };
  const needs = landDailyDemand(army, landArmyStats(world, army));
  const fulfilled = {};
  for (const [good, want] of Object.entries(needs)) {
    const consumption = Math.min(want, land.stocks[good]);
    land.stocks[good] -= consumption;
    land.lastConsumption[good] = consumption;
    fulfilled[good] = want ? consumption / want : 1;
    writeLogisticsTotal(world, army.countryId, good, 'consumed', consumption);
  }
  land.fulfilled = fulfilled;
  const home = world.military.territory.get(army.provinceId).controllerId === army.countryId;
  const supplied = fulfilled.food >= .72 && fulfilled.fodder >= .54;
  const funding = fiscalReadiness(world.nations?.states[army.countryId], 'army');
  land.kit = landLimit(land.kit + (fulfilled.equipment >= .80 ? .62 : -.63) - (army.battleId ? .56 : 0) -
    Math.max(0, 1 - funding) * .85);
  land.training = landLimit(land.training + (funding - 1) * .28, 38, 100);
  land.fatigue = landLimit(land.fatigue + (army.order ? 4.3 : -4.9) + (supplied ? 0 : 1.35));
  land.organization = landLimit(land.organization + (army.order || army.battleId ? -2.4 : supplied ? 6 : -2.1));
  const readiness = fulfilled.food * .66 + fulfilled.fodder * .16 + fulfilled.ammunition * .18;
  const starvation = Math.max(0, .62 - readiness);
  const exposed = !home || army.order;
  const starvationLosses = exposed && !army.battleId && starvation > 0 ?
    Math.min(army.soldiers, Math.floor(army.soldiers * starvation * (severe ? .009 : .006))) : 0;
  const weather = severe ? Math.floor(starvationLosses * .34) : 0;
  const disease = !army.battleId && crowded && !supplied ?
    Math.min(army.soldiers - starvationLosses, Math.floor(army.soldiers * (severe ? .0014 : .0008))) : 0;
  const losses = starvationLosses + disease;
  if (losses) {
    army.soldiers -= losses;
    recordLandLoss(world, army.countryId, 'shortage', starvationLosses - weather);
    recordLandLoss(world, army.countryId, 'weather', weather);
    recordLandLoss(world, army.countryId, 'disease', disease);
    army.lastEvent = `非戦闘損失 ${losses} 人${disease ? `（うち病気 ${disease} 人）` : ''}。`;
  }
  if (starvation) army.morale = landLimit(army.morale - starvation * (exposed ? 8.5 : 2.8));
  else if (!army.order && !army.battleId) army.morale = Math.min(91, army.morale + 2.15);
  return { losses };
}

export function loseArmyStores(world, army) {
  if (!army.land || army.soldiers) return;
  for (const [good, amount] of Object.entries(army.land.stocks)) {
    writeLogisticsTotal(world, army.countryId, good, 'fieldLost', amount);
    army.land.stocks[good] = 0;
  }
}

export function fieldReadiness(world, army) {
  const land = army.land;
  if (!land) return 1;
  const supply = land.fulfilled ?? {};
  return (1 + .015 * cabinetModifier(world, army.countryId, 'army')) * (.65 + land.kit * .0035) * (.65 + land.organization * .0035) *
    (.8 + land.training * .002) * (.94 + land.experience * .002) * (1 - land.fatigue * .0017) *
    (.63 + .23 * (supply.food ?? 1) + .14 * Math.min(supply.ammunition ?? 1, land.roundAmmo ?? 1));
}

export function landRefitQuote(world, army, template) {
  if (!Object.hasOwn(world.landRules.templates, template)) return { error: '編制を選んでください。' };
  if (template === army.land.template) return { error: 'すでに選択中の編制です。' };
  const current = landArmyStats(world, army);
  const updated = landArmyStats(world, { ...army, land: { template } });
  const equipment = Math.ceil(army.soldiers * (.10 + Math.max(0, updated.kit - current.kit) * .42));
  if (nationalAccount(world, army.countryId).equipment < equipment) return { error: '再編に必要な軍需品が不足しています。' };
  return { equipment, template, note: '再編により組織率が12低下します。' };
}

export function applyLandRefit(world, army, quote) {
  nationalAccount(world, army.countryId).equipment -= quote.equipment;
  army.land.template = quote.template;
  army.land.organization = Math.max(35, army.land.organization - 12);
  world.economy.revision++;
}

export function landArmyMix(world, target, amount, kit = 87, training = 60, experience = 0) {
  if (!target.land || !amount) return;
  for (const [key, newValue] of [['kit', kit], ['training', training], ['experience', experience]]) {
    target.land[key] = (target.soldiers * target.land[key] + amount * newValue) / (target.soldiers + amount);
  }
}

export function landArmySplit(world, parent, child) {
  if (!parent.land) return;
  const original = parent.land;
  child.land = { ...original, stocks: {}, lastDelivery: {}, lastConsumption: {}, lastPath: null, corpsId: original.corpsId };
  for (const [good, quantity] of Object.entries(original.stocks)) {
    const split = Math.floor(quantity * child.soldiers / parent.soldiers);
    original.stocks[good] -= split;
    child.land.stocks[good] = split;
  }
}

export function landArmyMerge(world, keeper, donor) {
  landArmyMix(world, keeper, donor.soldiers, donor.land.kit, donor.land.training, donor.land.experience);
  keeper.land.organization = Math.min(keeper.land.organization, donor.land.organization);
  keeper.land.fatigue = Math.max(keeper.land.fatigue, donor.land.fatigue);
  for (const [good, amount] of Object.entries(donor.land.stocks)) {
    keeper.land.stocks[good] += amount;
    donor.land.stocks[good] = 0;
  }
  for (const row of world.land.shipments) if (row.armyId === donor.id) row.armyId = keeper.id;
  keeper.morale = (keeper.morale * keeper.soldiers + donor.morale * donor.soldiers) / (keeper.soldiers + donor.soldiers);
  keeper.soldiers += donor.soldiers;
  keeper.authorizedStrength += donor.authorizedStrength;
  if (!keeper.generalId) keeper.generalId = donor.generalId;
  donor.generalId = null;
  donor.soldiers = 0;
  donor.authorizedStrength = 0;
  donor.land.corpsId = null;
  donor.lastEvent = '統合されました。';
}

export function demobilizeLandArmy(world, army) {
  const account = nationalAccount(world, army.countryId);
  const reserves = world.land.strategy?.reserves;
  if (reserves) reserves[army.countryId] = (reserves[army.countryId] ?? 0) +
    Math.floor(army.soldiers * Math.min(1, army.land.training / 80));
  if (world.land.strategy) {
    const activity = world.land.strategy.activity[army.countryId] ??= {};
    activity.demobilized = (activity.demobilized ?? 0) + army.soldiers;
  }
  account.civilianPopulation += army.soldiers;
  account.civilianWorkers += army.soldiers;
  for (const [good, qty] of Object.entries(army.land.stocks)) {
    account[good] += qty;
    army.land.stocks[good] = 0;
    writeLogisticsTotal(world, army.countryId, good, 'released', qty);
  }
  army.authorizedStrength = 0;
  army.soldiers = 0;
  army.generalId = null;
  army.land.corpsId = null;
  army.lastEvent = '復員しました。';
  world.economy.revision++;
}

export function addCorps(world, countryId, troops) {
  const id = 'corps-' + world.land.nextCorps++;
  const corps = { id, name: '第' + (world.land.nextCorps - 1) + '軍団', countryId };
  world.land.corps[id] = corps;
  for (const army of troops) army.land.corpsId = id;
  return corps;
}

export function landOrganizationView(world) {
  if (!world.land) return null;
  const country = world.military.playerCountryId;
  const armies = [...world.military.troops.values()].filter(army => army.countryId === country && army.soldiers && army.land);
  return {
    readiness: world.land.strategy?.countries[country] ?? null,
    reserve: Math.min(world.land.strategy?.reserves[country] ?? 0, world.economy.account.civilianWorkers),
    fleets: world.maritime?.fleets.filter(row => row.countryId === country &&
      !row.order && row.ships).map(({ id, name }) => ({ id, name })) ?? [],
    templates: Object.entries(world.landRules.templates).map(([id, template]) => ({ id, name: template.name })),
    corps: Object.values(world.land.corps).filter(corps => corps.countryId === country && armies.some(army => army.land.corpsId === corps.id))
      .map(corps => ({ ...corps, armyIds: armies.filter(army => army.land.corpsId === corps.id).map(army => army.id) })),
    orders: Object.values(world.land.orders).filter(order => order.countryId === country),
    totals: world.land.totals[country] ?? {},
    casualtyTypes: world.land.casualtyTypes[country] ?? {},
    inbound: world.land.shipments.filter(row => row.country === country).map(({ armyId, route, goods, arrives }) =>
      ({ armyId, sourceId: route.sourceId, warehouseId: route.warehouseId, destinationId: route.destinationId, goods, arrives })),
  };
}

export function besiegedFort(world, area, army) {
  return Boolean(world.land?.forts[area.id] && areHostile(world.military, army.countryId, area.controllerId));
}

export function progressSiege(world, province, armies) {
  if (!world.land || !armies.length || !world.land.forts[province.id]) return false;
  const { timestamp } = world.time;
  const day = Math.floor(timestamp / landDay);
  const country = armies[0].countryId;
  const previous = world.land.sieges[province.id];
  const level = world.land.forts[province.id];
  const siege = previous?.attacker === country && previous.defender === province.controllerId &&
    day - previous.day <= 2 ? previous : { attacker: country, defender: province.controllerId, started: timestamp, day, progress: 0, level };
  world.land.sieges[province.id] = siege;
  if (siege.progress >= 100) return false;
  if (siege.day === day) return true;
  siege.day = day;
  const contribution = armies.filter(army => army.countryId === country).reduce((sum, army) => {
    const supply = army.land?.fulfilled ?? {};
    return sum + Math.min(1.2, army.soldiers / 6000) * (1 + landArmyStats(world, army).siege * 2) *
      (.1 + .9 * Math.min(supply.food ?? 1, supply.ammunition ?? 1));
  }, 0);
  const defenderSupplied = world.military.neighbors.get(province.id).some(edge =>
    world.military.territory.get(edge.to).controllerId === province.controllerId);
  siege.progress = Math.min(100, siege.progress + Math.round((2 + contribution * 7 + (defenderSupplied ? 0 : 5)) / level));
  if (siege.progress < 100) return true;
  siege.ended = timestamp;
  return false;
}
