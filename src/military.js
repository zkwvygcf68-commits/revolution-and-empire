import { nationalPlan } from './national-ai.js';
import { markPersonalBattle, peopleCanServe, recordPersonalBattle } from './people.js';
import { markBonaparteBattle, recordBonaparteBattle, recordBonaparteObjective } from './political-career.js';
import { bilateral } from './relations.js';
import { recordTreatyBattle } from './war-aims.js';
import { aiControls, issueAiOrder, localPresentation } from './governance.js';
import { besiegedFort, fieldReadiness, initializeLandArmy, landArmyStats, landArmyView, landDay, loseArmyStores, progressSiege, readinessSpeed, recordLandLoss, spendBattleSupplies, sustainLandArmy } from './landforces.js';
import { areAllied, areHostile } from './relations.js';
import { executeWorldOrder } from './world-orders.js';
import { mobilizeNationalArmy } from './nations.js';
import { HOUR_MS } from './world.js';
import { BATTLE_SIDES, MAX_ROUNDS, RETREAT_MORALE, ROUND_HOURS, battleStrength, fightRound, formationScreen } from './battle.js';
import { maritimeSupplyPorts } from './maritime.js';

export const ROAD_FACTORS = {
  幹線道路: { speed: 1, supplyLoss: 1 },
  地方道: { speed: .78, supplyLoss: 1.35 },
  未整備路: { speed: .55, supplyLoss: 1.9 },
};

function seasonAt(timestamp) {
  const month = new Date(timestamp).getUTCMonth() + 1;
  if (month >= 12 || month <= 2) return { name: '冬', march: .72, localLoss: 10, distanceLoss: 1.4 };
  if (month <= 5) return { name: '春', march: .88, localLoss: 0, distanceLoss: 1.15 };
  if (month <= 8) return { name: '夏', march: 1, localLoss: 0, distanceLoss: 1 };
  return { name: '秋', march: .9, localLoss: 0, distanceLoss: 1.1 };
}

export function setupMilitary(world, data) {
  const troops = new Map();
  const neighbors = new Map(world.territory.map(row => [row.id, []]));
  const territory = new Map(world.territory.map(row => [row.id, row]));
  const countries = new Set(world.definitions.countries.map(row => row.id));
  const { playerCountryId, internalEnemyId, enemyCountryIds, depots, armies } = data;
  const generals = new Map();
  for (const general of data.generals) {
    if (!general.id || generals.has(general.id) || !countries.has(general.countryId) ||
        !Number.isInteger(general.command) || general.command < 1 || general.command > 5) {
      throw new Error('将軍の定義が無効です。');
    }
    generals.set(general.id, general);
  }
  const enemies = new Set(internalEnemyId ? [...enemyCountryIds, internalEnemyId] : enemyCountryIds);
  if (!countries.has(playerCountryId) || enemies.has(playerCountryId) ||
      [...enemies].some(id => !countries.has(id))) {
    throw new Error('軍事シナリオの交戦国が無効です。');
  }
  const assigned = new Set();
  for (const army of armies) {
    if (!army.id || troops.has(army.id) || (!data.allowNeutralArmies && army.countryId !== playerCountryId && !enemies.has(army.countryId)) ||
        territory.get(army.provinceId)?.controllerId !== army.countryId ||
        generals.get(army.generalId)?.countryId !== army.countryId || assigned.has(army.generalId) ||
        !Number.isInteger(army.soldiers) || army.soldiers <= 0 ||
        !Number.isFinite(army.morale) || army.morale < 0 || army.morale > 100 ||
        (army.objectiveId && !territory.has(army.objectiveId))) {
      throw new Error('軍の初期配置が無効です。');
    }
    assigned.add(army.generalId);
    troops.set(army.id, { ...army, authorizedStrength: army.soldiers, order: null, lastEvent: '', battleId: null, lastBattleId: null });
  }
  for (const depot of depots) {
    if (!territory.has(depot.provinceId) || !countries.has(depot.countryId)) {
      throw new Error('補給拠点の定義が無効です。');
    }
  }
  for (const { fromId, toId, kind, distanceKm, road } of world.definitions.adjacencies) {
    if (kind !== 'land') continue;
    if (!Object.hasOwn(ROAD_FACTORS, road) || !Number.isFinite(distanceKm) || distanceKm <= 0) {
      throw new Error('陸路に無効な道路または距離があります。');
    }
    neighbors.get(fromId).push({ from: fromId, to: toId, distanceKm, road });
    neighbors.get(toId).push({ from: toId, to: fromId, distanceKm, road });
  }
  const provinces = new Map(world.definitions.provinces.map(province => [province.id, province]));
  world.military = {
    troops, territory, neighbors, depots: [...depots], provinces, enemies, generals, playerCountryId, internalEnemyId,
    battles: new Map(), nationalCasualties: new Map(), nextBattleId: 0, militaryHours: 0, casualtyRevision: 0,
  };
}

function marchRate(edge, time, speed = 1) {
  return 3 * ROAD_FACTORS[edge.road].speed * seasonAt(time).march * speed;
}

// The rate only changes at the start of a season. Count the hours at each
// rate in bulk, keeping the same first-hour and arrival rules as movement.
function estimateLeg(edge, begin, hourMs, remaining = edge.distanceKm, speed = 1) {
  let elapsed = 0;
  while (remaining > 1e-7) {
    const firstHour = begin + (elapsed + 1) * hourMs;
    const date = new Date(firstHour);
    const month = date.getUTCMonth();
    const nextSeasonMonth = month === 11 ? 14 : (Math.floor((month + 1) / 3) + 1) * 3 - 1;
    const boundary = Date.UTC(date.getUTCFullYear(), nextSeasonMonth, 1);
    const seasonHours = Math.ceil((boundary - firstHour) / hourMs);
    const rate = marchRate(edge, firstHour, speed);
    const needed = Math.ceil((remaining - 1e-7) / rate);
    const hours = Math.min(needed, seasonHours);
    elapsed += hours;
    remaining -= rate * hours;
  }
  return elapsed;
}

export function shortestPaths(neighbors, starts, cost, startingCosts) {
  const distances = new Map();
  const rank = new Map();
  const pending = [];
  const settled = new Set();
  const cameFrom = new Map();
  // First discovery breaks ties, as the original insertion-ordered frontier did.
  const earlier = (a, b) => a.cost < b.cost || (a.cost === b.cost && a.rank < b.rank);
  function enqueue(id, cost) {
    if (!rank.has(id)) rank.set(id, rank.size);
    const entry = { id, cost, rank: rank.get(id) };
    let at = pending.length;
    pending.push(entry);
    while (at) {
      const parent = (at - 1) >> 1;
      if (!earlier(entry, pending[parent])) break;
      pending[at] = pending[parent];
      at = parent;
    }
    pending[at] = entry;
  }
  function dequeue() {
    const first = pending[0];
    const last = pending.pop();
    if (!pending.length) return first;
    let at = 0;
    while (2 * at + 1 < pending.length) {
      let child = 2 * at + 1;
      if (child + 1 < pending.length && earlier(pending[child + 1], pending[child])) child++;
      if (!earlier(pending[child], last)) break;
      pending[at] = pending[child];
      at = child;
    }
    pending[at] = last;
    return first;
  }
  for (const id of starts) if (!distances.has(id)) {
    const seed = startingCosts?.get(id) ?? 0;
    distances.set(id, seed);
    enqueue(id, seed);
  }
  while (pending.length) {
    const { id: current, cost: currentCost } = dequeue();
    if (settled.has(current) || currentCost !== distances.get(current)) continue;
    settled.add(current);
    for (const edge of neighbors.get(current)) {
      if (settled.has(edge.to)) continue;
      const nextCost = currentCost + cost(edge, currentCost);
      if (nextCost >= (distances.get(edge.to) ?? Infinity)) continue;
      distances.set(edge.to, nextCost);
      cameFrom.set(edge.to, edge);
      enqueue(edge.to, nextCost);
    }
  }
  return { distances, cameFrom };
}

function tracedLegs(cameFrom, end) {
  const result = [];
  for (let edge = cameFrom.get(end); edge; edge = cameFrom.get(edge.from)) result.push(edge);
  return result.reverse();
}

function sideOf(military, countryId) {
  if (countryId === military.playerCountryId) return 'player';
  if (military.enemies.has(countryId)) return 'enemy';
  return null;
}

function isFriendly(military, army, id) {
  const { controllerId } = military.territory.get(id);
  if (military.hostilities) return areAllied(military, army.countryId, controllerId);
  if (controllerId === military.internalEnemyId || army.countryId === military.internalEnemyId) {
    return controllerId === army.countryId;
  }
  return sideOf(military, controllerId) === sideOf(military, army.countryId);
}

function canEnter(military, army, id) {
  const { controllerId } = military.territory.get(id);
  if (military.hostilities) return areAllied(military, army.countryId, controllerId) ||
    areHostile(military, army.countryId, controllerId) || military.passage.get(army.countryId)?.has(controllerId);
  if (army.countryId === military.playerCountryId) return sideOf(military, controllerId) !== null;
  if (army.countryId === military.internalEnemyId) {
    return [military.playerCountryId, military.internalEnemyId].includes(controllerId) &&
      !troopsAt(military, id).some(other =>
        other.countryId !== military.playerCountryId && other.countryId !== military.internalEnemyId);
  }
  return controllerId !== military.internalEnemyId && sideOf(military, controllerId) !== null &&
    !troopsAt(military, id).some(other => other.countryId === military.internalEnemyId);
}

export function raiseRebelArmy(world, { id, name, countryId, provinceId, soldiers, generalId }) {
  const military = world.military;
  const rebel = {
    id, name, countryId, provinceId, soldiers, authorizedStrength: soldiers, morale: 77, generalId,
    order: null, lastEvent: '武装蜂起しました。', battleId: null, lastBattleId: null,
  };
  initializeLandArmy(world, rebel);
  military.troops.set(id, rebel);
  if (!military.depots.some(depot => depot.provinceId === provinceId && depot.countryId === countryId)) {
    military.depots.push({ provinceId, countryId });
  }
}

function troopsAt(military, provinceId) {
  return [...military.troops.values()].filter(army =>
    army.provinceId === provinceId && army.soldiers > 0 && !army.embarked && army.order?.kind !== 'retreat' && (military.hostilities || sideOf(military, army.countryId)));
}

function marchOrigins(world, army) {
  const order = army.order;
  const active = order?.legs[order.index];
  if (!active || order.remainingKm >= active.distanceKm - 1e-7) {
    return { origins: [army.provinceId], prefixes: new Map() };
  }
  const traveled = active.distanceKm - order.remainingKm;
  const options = [
    { from: active.from, to: active.to, road: active.road, distanceKm: active.distanceKm, travelKm: order.remainingKm },
    { from: active.to, to: active.from, road: active.road, distanceKm: active.distanceKm, travelKm: traveled },
  ].filter(edge => canEnter(world.military, army, edge.to));
  const prefixes = new Map(options.map(edge => [edge.to, edge]));
  return { origins: [...prefixes.keys()], prefixes };
}

export function previewMarch(world, armyId, destinationId, hourMs, projected = null) {
  const { military, time, end } = world;
  const army = projected ?? military.troops.get(armyId);
  const rejected = error => ({ error });
  if (!army || !military.territory.has(destinationId)) return rejected('軍または目的地が見つかりません。');
  if (!army.soldiers) return rejected('この軍は解散しています。');
  if (army.embarked) return rejected('海上輸送中です。上陸してから陸上命令を出してください。');
  if (army.battleId) return rejected('会戦中です。離脱するには撤退を命令してください。');
  if (army.order?.kind === 'retreat') return rejected('撤退中は行先を変更できません。');
  if (time.ended) return rejected('キャンペーンは終了しています。');
  if (army.order?.destinationId === destinationId) return rejected('すでにこの行先に向かっています。');
  if (!canEnter(military, army, destinationId)) return rejected('中立領です。通行できません。');

  const speed = readinessSpeed(world, army);
  const { origins, prefixes } = marchOrigins(world, army);
  const startingCosts = new Map([...prefixes].map(([id, edge]) =>
    [id, estimateLeg(edge, time.timestamp, hourMs, edge.travelKm, speed)]));
  const cost = (edge, elapsed) => canEnter(military, army, edge.to) &&
    (origins.includes(edge.from) || !besiegedFort(world, military.territory.get(edge.from), army))
    ? estimateLeg(edge, time.timestamp + elapsed * hourMs, hourMs, edge.distanceKm, speed) : Infinity;
  const { distances, cameFrom } = shortestPaths(military.neighbors, origins, cost, startingCosts);
  const hours = distances.get(destinationId);
  if (hours === undefined) return rejected('通行可能な陸路がありません。');
  if (hours === 0) return rejected('すでにこのプロヴィンスにいます。');
  if (time.timestamp + hours * hourMs > end) return rejected('キャンペーン終了までに到着できません。');
  const path = tracedLegs(cameFrom, destinationId);
  const prefix = prefixes.get(path[0]?.from ?? destinationId);
  if (prefix) path.unshift(prefix);
  let departure = time.timestamp;
  const legs = path.map(edge => {
    const hours = estimateLeg(edge, departure, hourMs, edge.travelKm ?? edge.distanceKm, speed);
    const season = seasonAt(departure + hourMs);
    departure += hours * hourMs;
    const finish = seasonAt(departure);
    return {
      ...edge, hours,
      season: season.name === finish.name ? season.name : `${season.name}から${finish.name}`,
      roadSpeed: ROAD_FACTORS[edge.road].speed,
      seasonSpeed: finish.name === season.name ? season.march : null,
    };
  });
  return {
    destinationId, legs, hours, speed,
    arrival: departure,
    distanceKm: Math.round(legs.reduce((sum, edge) => sum + (edge.travelKm ?? edge.distanceKm), 0)),
    willOccupy: !isFriendly(military, army, destinationId),
    battleRiskId: legs.find(edge => troopsAt(military, edge.to).some(other =>
      (military.hostilities ? areHostile(military, army.countryId, other.countryId) :
        sideOf(military, other.countryId) !== sideOf(military, army.countryId))))?.to ?? null,
  };
}

export function issueMarch(world, armyId, destinationId, hourMs, group = false) {
  const plan = previewMarch(world, armyId, destinationId, hourMs);
  if (plan.error) return plan;
  const army = world.military.troops.get(armyId);
  const members = group && !army.order ? readyFormation(world.military, army) : [army];
  for (const member of members) {
    const memberPlan = member === army ? plan : previewMarch(world, member.id, destinationId, hourMs);
    if (memberPlan.error) continue;
    member.order = { ...memberPlan, kind: 'march', index: 0, remainingKm: memberPlan.legs[0].travelKm ?? memberPlan.legs[0].distanceKm };
    member.lastEvent = '';
  }
  return plan;
}

function readyFormation(military, army) {
  return troopsAt(military, army.provinceId).filter(member =>
    member.countryId === army.countryId && !member.order && !member.battleId);
}

function advanceMovement(world) {
  const sharedSpeed = new Map();
  const operationEdge = order => order.operationId && [order.operationId, order.legs[order.index].from, order.legs[order.index].to].join(':');
  const speed = army => army.land ? Math.min(army.order.speed ?? Infinity, readinessSpeed(world, army)) : 1;
  for (const army of world.military.troops.values()) {
    if (!army.order?.operationId) continue;
    const key = operationEdge(army.order);
    sharedSpeed.set(key, Math.min(sharedSpeed.get(key) ?? Infinity, speed(army)));
  }
  for (const army of world.military.troops.values()) {
    if (!army.order) continue;
    const { order } = army;
    const edge = order.legs[order.index];
    const passable = order.kind === 'retreat' ? safeRetreat(world.military, army, edge.to) : canEnter(world.military, army, edge.to);
    if (!passable) {
      army.order = null;
      if (order.kind === 'retreat') {
        const surrendered = beginRetreat(world, army);
        recordLandLoss(world, army.countryId, 'captured', surrendered);
        addNationalCasualties(world.military, army.countryId, surrendered);
      }
      else army.lastEvent = '次の区間が通行できなくなり、行軍を中断しました。';
      continue;
    }
    const marchSpeed = sharedSpeed.get(operationEdge(order)) ?? speed(army);
    order.remainingKm -= marchRate(edge, world.time.timestamp, marchSpeed);
    if (order.remainingKm > 1e-7) continue;

    army.provinceId = edge.to;
    if (army.land) army.lastLeg = { from: edge.from, to: edge.to, at: world.time.timestamp };
    if (order.kind !== 'retreat' && besiegedFort(world, world.military.territory.get(edge.to), army)) {
      army.order = null;
      army.lastEvent = '要塞に到達し、攻城を始めました。';
      continue;
    }
    order.index++;
    if (order.index < order.legs.length) {
      order.remainingKm = order.legs[order.index].distanceKm;
    } else {
      army.order = null;
      army.lastEvent = order.kind === 'retreat' ? '撤退先に到着しました。' : '目的地に到着しました。';
    }
  }
}

function planSupplyRoutes(world, army, season, contact) {
  const { depots, neighbors } = world.military;
  const friendly = id => isFriendly(world.military, army, id);
  const controlledDepots = depots.filter(depot => depot.countryId === army.countryId && friendly(depot.provinceId));
  const sources = controlledDepots.filter(depot => depot.kind !== 'warehouse').map(depot => depot.provinceId);
  const cost = edge => friendly(edge.from) && (friendly(edge.to) || contact === edge.to)
    ? supplyLoss(edge, ROAD_FACTORS[edge.road].supplyLoss, season.distanceLoss) : Infinity;
  const portCosts = new Map(maritimeSupplyPorts(world, army.countryId).filter(id => !sources.includes(id)).map(id => [id, 29]));
  const allSources = [...sources, ...portCosts.keys()];
  const primary = shortestPaths(neighbors, allSources, cost, portCosts);
  const warehouses = controlledDepots.filter(depot =>
    depot.kind === 'warehouse' && primary.distances.has(depot.provinceId));
  const startingCosts = new Map(warehouses.map(depot => [
    depot.provinceId, primary.distances.get(depot.provinceId) * depot.relayFactor,
  ]));
  const route = startingCosts.size
    ? shortestPaths(neighbors, [...allSources, ...startingCosts.keys()], cost, new Map([...portCosts, ...startingCosts]))
    : primary;
  return { primary, route, startingCosts, portCosts };
}

function supplyLoss(edge, roadFactor = 1, seasonFactor = 1) {
  return edge.distanceKm * .12 * roadFactor * seasonFactor;
}

// Scope reuse to one read of the graph. Roadworks, blockades and occupations can
// alter it between the logistics settlement and the next view of army positions.
export function supplyReader(world) {
  const routes = new Map();
  return army => supplyAt(world, army, false, routes);
}

export function supplyAt(world, army, projectedObjective = false, routes) {
  const season = seasonAt(world.time.timestamp);
  const national = world.economy?.countryId === army.countryId ? world.economy.distribution :
    world.nations?.states[army.countryId].distribution ?? null;
  const hasContact = projectedObjective || army.battleId || world.land?.sieges[army.provinceId]?.attacker === army.countryId;
  const contact = hasContact && !isFriendly(world.military, army, army.provinceId) ? army.provinceId : null;
  const key = routes && army.countryId + ':' + (contact ?? '');
  let view = routes?.get(key);
  if (!view) {
    view = planSupplyRoutes(world, army, season, contact);
    routes?.set(key, view);
  }
  const { primary, route, startingCosts, portCosts } = view;
  if (!primary.distances.has(army.provinceId)) {
    return { level: 0, pathLevel: 0, season: season.name, legs: [], sourceId: null, national };
  }
  const onward = tracedLegs(route.cameFrom, army.provinceId);
  const from = onward[0]?.from ?? army.provinceId;
  const warehouseId = startingCosts.has(from) ? from : null;
  const inbound = warehouseId ? tracedLegs(primary.cameFrom, warehouseId) : [];
  const legs = [...inbound, ...onward];
  const warehouseBonus = warehouseId ? primary.distances.get(warehouseId) - startingCosts.get(warehouseId) : 0;
  let distanceKm = 0;
  const seaLoss = portCosts.get(legs[0]?.from ?? from) ?? 0;
  let distanceLoss = seaLoss;
  let roadLoss = 0;
  let seasonLoss = season.localLoss;
  let bottleneck = null;
  for (const edge of legs) {
    const baseline = supplyLoss(edge);
    const withRoad = supplyLoss(edge, ROAD_FACTORS[edge.road].supplyLoss);
    const total = supplyLoss(edge, ROAD_FACTORS[edge.road].supplyLoss, season.distanceLoss);
    distanceKm += edge.distanceKm;
    distanceLoss += baseline;
    roadLoss += withRoad - baseline;
    seasonLoss += total - withRoad;
    if (!bottleneck || total > bottleneck.loss) bottleneck = { ...edge, loss: total };
  }
  const routeLevel = Math.round(Math.max(0, 100 - distanceLoss - roadLoss - seasonLoss + warehouseBonus));
  const provision = national ? Math.min(national.foodRate, national.equipmentRate) : 1;
  return {
    level: Math.round(routeLevel * provision), pathLevel: routeLevel, national,
    season: season.name, legs, bottleneck, warehouseId, warehouseBonus,
    sourceId: legs[0]?.from ?? army.provinceId, distanceKm, distanceLoss, roadLoss, seasonLoss, seaLoss,
  };
}

function safeRetreat(military, army, id) {
  return isFriendly(military, army, id) && !troopsAt(military, id).some(other =>
    military.hostilities ? areHostile(military, army.countryId, other.countryId) :
      sideOf(military, army.countryId) !== sideOf(military, other.countryId));
}

function retreatEdge(world, army) {
  const military = world.military;
  const speed = readinessSpeed(world, army);
  let best = null;
  let fastest = Infinity;
  for (const edge of military.neighbors.get(army.provinceId)) {
    if (!safeRetreat(military, army, edge.to)) continue;
    const hours = estimateLeg(edge, world.time.timestamp, HOUR_MS, edge.distanceKm, speed);
    if (hours < fastest) {
      best = edge;
      fastest = hours;
    }
  }
  return best && { ...best, hours: fastest, speed };
}

function beginRetreat(world, army, edge = retreatEdge(world, army)) {
  army.battleId = null;
  if (!edge) {
    const surrendered = army.soldiers;
    army.soldiers = 0;
    loseArmyStores(world, army);
    army.order = null;
    army.lastEvent = '撤退路を失い、降伏しました。';
    return surrendered;
  }
  const speed = edge.speed ?? readinessSpeed(world, army);
  const hours = edge.hours ?? estimateLeg(edge, world.time.timestamp, HOUR_MS, edge.distanceKm, speed);
  army.order = {
    kind: 'retreat', destinationId: edge.to, legs: [{ ...edge, season: seasonAt(world.time.timestamp).name,
      roadSpeed: ROAD_FACTORS[edge.road].speed, seasonSpeed: null }],
    index: 0, remainingKm: edge.distanceKm, hours, speed,
    distanceKm: edge.distanceKm, arrival: world.time.timestamp + hours * HOUR_MS,
  };
  army.lastEvent = '会戦から離脱しました。';
  return 0;
}

function battleSide(military, battle, id) {
  if (!battle.countries) return sideOf(military, id);
  return id === battle.countries[0] ? 'player' : id === battle.countries[1] ? 'enemy' : null;
}

function teamAt(military, provinceId, battle, present = troopsAt(military, provinceId)) {
  const team = { player: [], enemy: [] };
  for (const army of present) {
    const side = battle ? battleSide(military, battle, army.countryId) : sideOf(military, army.countryId);
    if (side) team[side].push(army);
  }
  return team;
}

function encounterCountries(military, present) {
  const countries = [...new Set(present.map(army => army.countryId))].sort();
  const player = military.rebelOwners ? null : military.playerCountryId;
  const other = countries.find(id => areHostile(military, player, id));
  if (countries.includes(player) && other) return [player, other];
  for (const [index, id] of countries.entries()) {
    const enemy = countries.slice(index + 1).find(candidate => areHostile(military, id, candidate));
    if (enemy) return [id, enemy];
  }
  return null;
}

function snapshot(world, battle, team) {
  const stats = army => landArmyStats(world, army);
  return Object.fromEntries(BATTLE_SIDES.map(side => [
    side,
    battleStrength(team[side], battle.terrain, side === battle.defender,
      army => supplyAt(world, army), id => {
        const general = world.military.generals.get(id);
        const rank = world.people?.persons[id]?.rank ?? 0;
        return rank && general ? { ...general, command: general.command + rank * .25 } : general;
      }, world.land ? {
        readiness: army => fieldReadiness(world, army), stats, enemy: formationScreen(team[side === 'player' ? 'enemy' : 'player'], stats),
        crossing: battle.crossing, surrounded: army => !retreatEdge(world, army),
      } : null),
  ]));
}

function markRetreat(world, battle, army, edge) {
  const side = battleSide(world.military, battle, army.countryId);
  const surrendered = beginRetreat(world, army, edge);
  if (army.land) army.land.roundAmmo = null;
  battle.surrendered[side] += surrendered;
  if (surrendered) {
    addNationalCasualties(world.military, army.countryId, surrendered);
    recordLandLoss(world, army.countryId, 'captured', surrendered);
  }
  battle.retreats.push({ armyName: army.name, side, destinationId: army.order?.destinationId ?? null });
}

function finishBattle(world, battle, winner, reason) {
  battle.winner = winner;
  battle.reason = reason;
  battle.endedAt = world.time.timestamp;
  const pursuit = battle.factors?.[winner]?.screen ?? 0;
  for (const army of world.military.troops.values()) {
    if (army.battleId !== battle.id) continue;
    if (!army.soldiers) {
      loseArmyStores(world, army);
      army.battleId = null;
      army.lastEvent = '会戦で部隊が解散しました。';
    } else if (battleSide(world.military, battle, army.countryId) !== winner || army.morale <= RETREAT_MORALE) {
      const edge = retreatEdge(world, army);
      if (edge && winner && pursuit > .13 && world.land) {
        const side = battleSide(world.military, battle, army.countryId);
        const loss = Math.min(Math.max(0, army.soldiers - 1), Math.floor(army.soldiers * pursuit * .035));
        army.soldiers -= loss;
        battle.losses[side] += loss;
        battle.pursuit ??= { player: 0, enemy: 0 };
        battle.pursuit[side] += loss;
        addNationalCasualties(world.military, army.countryId, loss);
        recordLandLoss(world, army.countryId, 'pursuit', loss);
      }
      markRetreat(world, battle, army, edge);
    } else {
      army.battleId = null;
      army.lastEvent = '会戦に勝利しました。';
      if (army.land) {
        army.land.experience = Math.min(100, army.land.experience + Math.max(1, battle.rounds));
        army.land.roundAmmo = null;
      }
    }
  }
  recordTreatyBattle(world, battle);
  recordBonaparteBattle(world, battle);
  recordPersonalBattle(world, battle);
  if ((!battle.countries || battle.countries.includes(world.military.playerCountryId)) && localPresentation(world) && world.governance?.mode !== 'delegated') world.time.paused = true;
}

function resolveBattle(world, battle, team) {
  if (!team.player.length || !team.enemy.length) {
    const winner = team.player.length ? 'player' : team.enemy.length ? 'enemy' : null;
    finishBattle(world, battle, winner, 'retreat');
    return;
  }
  if (world.time.timestamp < battle.nextRoundAt) return;

  for (const army of [...team.player, ...team.enemy]) spendBattleSupplies(world, army);
  const strength = snapshot(world, battle, team);
  battle.factors = strength;
  battle.rounds++;
  battle.nextRoundAt += ROUND_HOURS * HOUR_MS;
  for (const side of BATTLE_SIDES) {
    const opponent = side === 'player' ? 'enemy' : 'player';
    battle.losses[side] += fightRound(team[side], strength[side], strength[opponent],
      (countryId, count) => {
        addNationalCasualties(world.military, countryId, count);
        recordLandLoss(world, countryId, 'battle', count);
      });
  }

  const remaining = Object.fromEntries(BATTLE_SIDES.map(side => [
    side, team[side].filter(army => army.soldiers > 0 && army.morale > RETREAT_MORALE),
  ]));
  if (!remaining.player.length || !remaining.enemy.length) {
    const winner = remaining.player.length ? 'player' : remaining.enemy.length ? 'enemy' : null;
    finishBattle(world, battle, winner, 'morale');
  } else if (battle.rounds >= MAX_ROUNDS) {
    const final = snapshot(world, battle, remaining);
    const winner = final.player.power === final.enemy.power
      ? null : final.player.power > final.enemy.power ? 'player' : 'enemy';
    battle.factors = final;
    finishBattle(world, battle, winner, 'power');
  } else {
    for (const side of BATTLE_SIDES) {
      for (const army of team[side]) {
        if (!army.soldiers) {
          army.battleId = null;
          army.lastEvent = '会戦で部隊が解散しました。';
        } else if (army.morale <= RETREAT_MORALE) {
          markRetreat(world, battle, army, retreatEdge(world, army));
        }
      }
    }
  }
}

function meetArmies(world) {
  const { military, time } = world;
  const active = new Map([...military.battles.values()]
    .filter(battle => battle.endedAt === null).map(battle => [battle.provinceId, battle]));
  const occupied = armiesByProvince(military);
  for (const [id, present] of occupied) {
    let battle = active.get(id);
    const countries = battle?.countries ?? (military.hostilities ? encounterCountries(military, present) : null);
    if (military.hostilities && !battle && !countries) continue;
    const team = teamAt(military, id, battle ?? (countries && { countries }), present);
    let joined = false;
    if (!battle && team.player.length && team.enemy.length) {
      battle = {
        id: ++military.nextBattleId,
        provinceId: id,
        terrain: military.provinces.get(id).terrain,
        ...(countries ? { countries } : {}),
        defender: countries ? battleSide(military, { countries }, military.territory.get(id).controllerId) :
          sideOf(military, military.territory.get(id).controllerId),
        startedAt: time.timestamp,
        nextRoundAt: time.timestamp + ROUND_HOURS * HOUR_MS,
        endedAt: null,
        rounds: 0,
        armyIds: [],
        losses: { player: 0, enemy: 0 },
        surrendered: { player: 0, enemy: 0 },
        retreats: [],
        winner: null,
        crossing: Boolean(world.landRules?.bridges.some(([a, b]) => (a === id || b === id) &&
          [...team.player, ...team.enemy].some(army => army.lastLeg?.to === id &&
            [a, b].includes(army.lastLeg.from) && time.timestamp - army.lastLeg.at <= HOUR_MS))),

      };
      military.battles.set(battle.id, battle);
      if ((!countries || countries.includes(military.playerCountryId)) && localPresentation(world) && world.governance?.mode !== 'delegated') time.paused = true;
    }
    if (!battle) continue;
    for (const army of [...team.player, ...team.enemy]) {
      if (army.battleId === battle.id) continue;
      army.order = null;
      army.battleId = army.lastBattleId = battle.id;
      if (!battle.armyIds.includes(army.id)) {
        battle.armyIds.push(army.id);
        markBonaparteBattle(world, battle, army);
        markPersonalBattle(world, battle, army, battleSide(military, battle, army.countryId));
      }
      joined = true;
    }
    if (joined) battle.factors = snapshot(world, battle, team);
    resolveBattle(world, battle, team);
  }
}

function armiesByProvince(military) {
  const occupied = new Map();
  for (const army of military.troops.values()) {
    if (!army.soldiers || army.embarked || army.order?.kind === 'retreat' ||
        (!military.hostilities && !sideOf(military, army.countryId))) continue;
    if (!occupied.has(army.provinceId)) occupied.set(army.provinceId, []);
    occupied.get(army.provinceId).push(army);
  }
  return occupied;
}

function updateControl(world) {
  const military = world.military;
  const changed = [];
  const locations = armiesByProvince(military);
  for (const [id, present] of locations) {
    const province = military.territory.get(id);
    let armies;
    if (military.hostilities) {
      if (present.some(army => army.battleId)) continue;
      armies = present.filter(army => areHostile(military, army.countryId, province.controllerId) &&
        !present.some(other => areHostile(military, army.countryId, other.countryId)));
      if (!armies.length) continue;
    } else {
      const team = teamAt(military, id, null, present);
      if (Boolean(team.player.length) === Boolean(team.enemy.length)) continue;
      armies = team.player.length ? team.player : team.enemy;
      if (isFriendly(military, armies[0], id)) continue;
    }
    const liberator = armies.find(army => army.countryId === province.ownerId) ?? armies[0];
    if (world.land && progressSiege(world, province, [liberator, ...armies.filter(army => army !== liberator)])) continue;
    const lastController = province.controllerId;
    province.controllerId = military.hostilities && areAllied(military, liberator.countryId, province.ownerId)
      ? province.ownerId : liberator.countryId;
    for (const army of armies) recordBonaparteObjective(world, army, province, lastController);
    changed.push(province);
    for (const army of armies) {
      const occupation = province.ownerId === province.controllerId ? '支配を回復しました。' : '敵領を占領しました。';
      army.lastEvent = army.lastEvent === '会戦に勝利しました。' ? army.lastEvent + occupation : occupation;
    }
  }
  return changed;
}

function applyCampaignAttrition(world) {
  for (const army of world.military.troops.values()) {
    const { military } = world;
    if (!army.soldiers || army.embarked || army.battleId ||
        (army.countryId !== military.playerCountryId && !military.enemies.has(army.countryId) &&
          !military.hostilities?.get(army.countryId)?.size)) continue;
    const territory = military.territory.get(army.provinceId);
    if (territory.ownerId === army.countryId && territory.controllerId === army.countryId) continue;
    const { level, season } = supplyAt(world, army);
    if (level >= 34) continue;
    const losses = Math.min(army.soldiers, Math.ceil(army.soldiers * (34 - level) * (season === '冬' ? .00031 : .00017)));
    army.soldiers -= losses;
    army.morale = Math.max(10, army.morale - (34 - level) * .032);
    addNationalCasualties(military, army.countryId, losses);
    army.lastEvent = `補給不足で ${losses} 人が脱落しました。`;
  }
}

function recoverMorale(world, hours = 1) {
  for (const army of world.military.troops.values()) {
    if (!army.soldiers || army.order || army.battleId || army.embarked || army.morale >= 90) continue;
    const supply = supplyAt(world, army).level;
    army.morale = Math.min(90, army.morale + supply * .003 * hours);
  }
}

function planEnemyMovement(world) {
  const military = world.military;
  const committed = new Set(Object.values(world.land?.orders ?? {}).filter(row =>
    ['staging', 'marching', 'blocked', 'holding'].includes(row.status)).flatMap(row => row.armyIds));
  for (const army of military.troops.values()) {
    const faction = military.rebelOwners?.has(army.countryId);
    const atWar = military.hostilities?.get(army.countryId)?.size || military.enemies.has(army.countryId) ||
      faction && !military.independentRebels.has(army.countryId) ||
      world.governance?.shared && world.nationalContexts[army.countryId] &&
        world.nations.states[world.nationalContexts[army.countryId].rebelId].government.status !== 'inactive';
    if (!atWar || !aiControls(world, army.countryId, 'operations') || !army.soldiers || army.order ||
        army.battleId || army.embarked || committed.has(army.id)) continue;
    if (faction) {
      if (army.objectiveId && army.objectiveId !== army.provinceId && army.morale >= 46) {
        issueMarch(world, army.id, army.objectiveId, HOUR_MS);
      }
      continue;
    }
    if (world.nations && army.countryId !== military.internalEnemyId) {
      planNationalArmy(world, army, committed);
      continue;
    }
    if (army.morale < 48) continue;
    let target = army.objectiveId;
    const stance = world.diplomacy?.nations.get(army.countryId)?.budget?.stance;
    if (stance === 'defend' || stance === 'peace') {
      if (military.territory.get(army.provinceId).controllerId === army.countryId) continue;
      target = military.neighbors.get(army.provinceId).find(edge =>
        military.territory.get(edge.to).controllerId === army.countryId)?.to;
    } else if (stance === 'advance') {
      const lost = military.neighbors.get(army.provinceId).find(({ to }) => {
        const area = military.territory.get(to);
        return area.ownerId === army.countryId && area.controllerId === military.playerCountryId;
      });
      if (lost) target = lost.to;
    }
    if (!target || army.provinceId === target) continue;
    const team = teamAt(military, target);
    const friendly = team.enemy.filter(ally =>
      (ally.countryId === military.internalEnemyId) === (army.countryId === military.internalEnemyId))
      .reduce((sum, ally) => sum + ally.soldiers, army.soldiers);
    const hostile = team.player.reduce((sum, opponent) => sum + opponent.soldiers, 0);
    if (friendly < hostile * .85) continue;
    issueMarch(world, army.id, target, HOUR_MS);
  }
}

function planNationalArmy(world, army, committed) {
  const { military } = world;
  const state = world.nations.states[army.countryId];
  const occupied = military.territory.get(army.provinceId);
  if (world.land && besiegedFort(world, occupied, army) && (army.land?.fulfilled?.food ?? 1) > .45 &&
      world.land.sieges[occupied.id]?.attacker === army.countryId) return;
  const field = world.land?.strategy.countries[army.countryId];
  if (army.provinceId === state.government.seat && field?.reserveArmyIds?.includes(army.id) &&
      occupied.controllerId === army.countryId) return;
  const strategy = nationalPlan(world, army.countryId);
  const recovery = strategy?.goal === 'survival' && (strategy.crises.food > 51 ||
    strategy.crises.bankruptcy > 67 || strategy.crises.revolution > 58);
  const stance = state.fatigue > 43 || state.credit < 24 || recovery || field?.stance === 'defend' ? 'defend' : 'advance';
  const hostileToArmy = id => areHostile(military, army.countryId, id);
  const march = (unit, destinationId, score = null) => issueAiOrder(world, unit.countryId,
    { type: 'move', armyId: unit.id, destinationId }, { score, goal: '前線または支配地の確保', military: { supply, morale: unit.morale } });
  const support = supplyAt(world, army);
  const supply = support.level;
  const province = military.territory.get(army.provinceId);
  if (army.morale < 43 || supply < 20 || (army.land?.fulfilled?.food ?? 1) < .36) {
    const better = military.neighbors.get(army.provinceId).filter(edge => safeRetreat(military, army, edge.to))
      .map(edge => ({ edge, level: supplyAt(world, { ...army, provinceId: edge.to }).level }))
      .sort((a, b) => b.level - a.level)[0];
    if (better?.level > supply + 4) {
      if (world.governance?.shared) issueAiOrder(world, army.countryId,
        { type: 'field-retreat', armyId: army.id, destinationId: better.edge.to },
        { goal: '戦力の保全', score: better.level - supply, military: { supply, morale: army.morale } });
      else beginRetreat(world, army, better.edge);
    }
    return;
  }
  if (province.controllerId === army.countryId && supply >= 65 && army.soldiers < army.authorizedStrength * .75 &&
      state.credit >= 35 && state.account.treasury > 16000 && military.militaryHours % (7 * 24) === 0) {
    issueAiOrder(world, army.countryId, { type: 'reinforce', armyId: army.id });
  }
  const capacity = army.soldiers * army.morale / 75 * (.85 + supply / 450) * fieldReadiness(world, army);
  const adjacent = military.neighbors.get(army.provinceId);
  const aims = [...military.hostilities.get(army.countryId)].map(id =>
    bilateral(world, army.countryId, id)?.war?.aims?.[army.countryId]?.provinceId).filter(Boolean);
  const objectiveFront = field?.fronts.find(front => front.objectiveId && (front.armyIds?.includes(army.id) || front.home === army.provinceId));
  const coalitionAllies = [...military.troops.values()].filter(unit =>
    areAllied(military, army.countryId, unit.countryId) && unit.soldiers && !unit.embarked && unit !== army);
  const nearby = coalitionAllies.filter(unit => unit.countryId === army.countryId && unit.provinceId === army.provinceId &&
    !unit.order && !unit.battleId && !committed.has(unit.id) && !field?.reserveArmyIds?.includes(unit.id) && unit.morale >= 55 &&
    (unit.land?.fulfilled?.food ?? 1) >= .5).sort((a, b) => b.soldiers - a.soldiers).slice(0, 2);
  const presentStrength = nearby.reduce((sum, unit) => sum + unit.soldiers * unit.morale / 75 * fieldReadiness(world, unit), 0);
  const targets = adjacent.flatMap(edge => {
    const area = military.territory.get(edge.to);
    const own = area.ownerId === army.countryId;
    const enemy = hostileToArmy(area.controllerId);
    if ((!enemy && !own) || !canEnter(military, army, edge.to)) return [];
    if (enemy && !own && (stance === 'defend' || stance === 'peace' || supply < 45)) return [];
    const hostile = troopsAt(military, edge.to).filter(unit => hostileToArmy(unit.countryId))
      .reduce((sum, unit) => sum + unit.soldiers * unit.morale / 75, 0);
    const terrain = military.provinces.get(edge.to).terrain;
    const terrainRisk = terrain === '山岳' ? 1.28 : terrain === '丘陵' || terrain === '森林' ? 1.12 : 1;
    const fortRisk = (world.land?.forts[edge.to] ?? 0) * .12;
    if (enemy && capacity + presentStrength * .84 < hostile * (terrainRisk + fortRisk)) return [];
    if (enemy && !own && support.season === '冬' && army.land &&
        (army.land.fulfilled?.food ?? 1) < .8 && army.land.stocks.food < army.soldiers) return [];
    const score = (enemy ? own ? 75 : 46 : 0) + (edge.to === army.objectiveId ? 15 : 0) +
      (aims.includes(edge.to) || edge.to === objectiveFront?.target ? 25 : 0) -
      edge.distanceKm * .12 - hostile * .0018 - (['山地', '高地'].includes(terrain) ? 9 : 0);
    return [{ target: edge.to, score }];
  });
  targets.sort((a, b) => b.score - a.score);
  if (targets[0]?.score > 0) {
    const selected = targets[0];
    const canGroup = nearby.length && world.governance?.shared &&
      areHostile(military, army.countryId, military.territory.get(selected.target).controllerId);
    if (canGroup) issueAiOrder(world, army.countryId, {
      type: 'land-operation', action: 'launch-operation', kind: world.land.forts[selected.target] ? 'siege' : 'offensive',
      armyIds: [army.id, ...nearby.map(unit => unit.id)], destinationId: selected.target,
    }, { goal: '同じ道路で軍団を集中', military: { supply, fieldStrength: capacity + presentStrength }, score: selected.score });
    else march(army, selected.target, selected.score);
    return;
  }
  if (stance === 'peace') return;
  const capital = state.government.seat;
  const friendly = id => safeRetreat(military, army, id);
  const paths = shortestPaths(military.neighbors, [army.provinceId],
    edge => friendly(edge.to) ? estimateLeg(edge, world.time.timestamp, HOUR_MS) : Infinity);
  if (objectiveFront?.home === army.provinceId && occupied.controllerId === army.countryId && supply >= 50) return;
  const staging = [...paths.distances].flatMap(([id, hours]) => {
    if (!hours || hours > 450) return [];
    const fellow = coalitionAllies.some(unit => unit.provinceId === id && !unit.order);
    const onFront = military.neighbors.get(id).some(({ to }) => {
      const area = military.territory.get(to);
      return hostileToArmy(area.controllerId) &&
        (stance === 'advance' || area.ownerId === army.countryId);
    });
    if (!onFront && id !== army.objectiveId) return [];
    const combatValue = onFront * 35 + (id === army.objectiveId) * 28 + (id === objectiveFront?.home && stance === 'advance' ? 32 : 0) + fellow * 20;
    return [{ id, score: combatValue - hours * .1 }];
  }).sort((a, b) => b.score - a.score).find(({ id, score }) =>
    score > 0 && supplyAt(world, { ...army, provinceId: id }).level >= 38);
  if (staging) march(army, staging.id);
  else if (stance === 'defend' && capital && province.ownerId !== army.countryId && paths.distances.has(capital)) {
    march(army, capital);
  }
}

export function advanceArmies(world) {
  const military = world.military;
  military.militaryHours++;
  advanceMovement(world);
  meetArmies(world);
  const lastBattles = new Set([...military.troops.values()].map(army => army.lastBattleId));
  for (const [id, battle] of military.battles) {
    if (battle.endedAt !== null && !lastBattles.has(id)) military.battles.delete(id);
  }
  const territory = updateControl(world);
  if (world.land && world.time.timestamp % landDay === 0) {
    const severe = seasonAt(world.time.timestamp).name === '冬';
    const camps = new Map();
    for (const army of military.troops.values()) {
      if (!army.embarked) camps.set(army.provinceId, (camps.get(army.provinceId) ?? 0) + army.soldiers);
    }
    for (const army of military.troops.values()) {
      initializeLandArmy(world, army);
      const { losses } = sustainLandArmy(world, army, severe, (camps.get(army.provinceId) ?? 0) > 18000);
      loseArmyStores(world, army);
      addNationalCasualties(military, army.countryId, losses);
    }
  } else if (world.nations && !world.land && military.militaryHours % 24 === 0) applyCampaignAttrition(world);
  if (!world.land && (!world.nations || military.militaryHours % 6 === 0)) recoverMorale(world, world.nations ? 6 : 1);
  const planningInterval = world.nations ? 24 : 6;
  if (military.militaryHours % planningInterval === 0 && !world.time.ended && (world.governance?.shared || !world.time.paused)) {
    planEnemyMovement(world);
  }
  return territory;
}

export function orderFieldRetreat(world, actor, order) {
  const army = world.military.troops.get(order.armyId);
  const edge = army && world.military.neighbors.get(army.provinceId).find(row => row.to === order.destinationId);
  if (!army || army.countryId !== actor || !edge || army.order || army.battleId ||
      !safeRetreat(world.military, army, edge.to)) return { error: '撤退できる経路がありません。' };
  beginRetreat(world, army, edge);
  return { title: '部隊を後退' };
}

export function isPlayerArmy(world, id) {
  return world.military.troops.get(id)?.countryId === world.military.playerCountryId;
}

export function requestRetreat(world, id) {
  const army = world.military.troops.get(id);
  const battle = army && world.military.battles.get(army.battleId);
  if (world.time.ended || !battle) return { error: '会戦中の軍を選んでください。' };
  const edge = retreatEdge(world, army);
  if (!edge) return { error: '隣接する安全な撤退先がありません。' };
  markRetreat(world, battle, army, edge);
  // A retreat can decide a battle even while the clock is paused.
  const team = teamAt(world.military, battle.provinceId, battle);
  if (!team.player.length || !team.enemy.length) resolveBattle(world, battle, team);
  return { territory: updateControl(world) };
}

export function assignGeneral(world, id, generalId, { previousArmyId, preview = false } = {}) {
  const army = world.military.troops.get(id);
  const general = world.military.generals.get(generalId);
  if (world.time.ended || !army?.soldiers || army.order || army.battleId || army.embarked) {
    return { error: '駐留中の軍で将軍を交代できます。' };
  }
  const previous = previousArmyId && world.military.troops.get(previousArmyId);
  if (previousArmyId && (!previous || previous === army || previous.generalId !== generalId || generalId === null ||
      previous.countryId !== army.countryId || previous.order || previous.battleId || previous.embarked)) {
    return { error: '転任元は同じ国で同じ将軍が率いる駐留軍に限ります。' };
  }
  if (generalId !== null && (!general || !peopleCanServe(world, generalId, army.countryId) || general.countryId !== army.countryId || [...world.military.troops.values()].some(other =>
    army !== other && previous !== other && other.soldiers > 0 && other.generalId === generalId))) {
    return { error: 'この将軍は任命できません。' };
  }
  if (preview) return {};
  if (previous) previous.generalId = null;
  army.generalId = generalId;
  return {};
}

export function armyViews(world) {
  const military = world.military;
  const findSupply = supplyReader(world);
  return Array.from(military.troops.values(), army => ({
    ...army,
    player: isPlayerArmy(world, army.id),
    atWar: military.enemies.has(army.countryId),
    supply: findSupply(army),
    land: landArmyView(world, army),
    formation: readyFormation(military, army).map(member => member.id),
    retreatTo: army.battleId ? retreatEdge(world, army)?.to ?? null : null,
  }));
}

export function battleViews(world) {
  const actor = world.military.playerCountryId;
  const opposite = side => side === 'player' ? 'enemy' : side === 'enemy' ? 'player' : side;
  const swap = ({ player, enemy }) => ({ player: enemy, enemy: player });
  return [...world.military.battles.values()].filter(battle =>
    !battle.countries || battle.countries.includes(actor)).map(battle => {
    // Battle slots are fixed at formation. Only the presentation follows the current actor.
    if (!battle.countries || battle.countries[0] === actor) return battle;
    return { ...battle, countries: [actor, battle.countries[0]], winner: opposite(battle.winner),
      defender: opposite(battle.defender), factors: swap(battle.factors), losses: swap(battle.losses),
      surrendered: swap(battle.surrendered),
      retreats: battle.retreats.map(entry => ({ ...entry, side: opposite(entry.side) })) };
  });
}

function addNationalCasualties(military, countryId, count) {
  if (!count) return;
  military.casualtyRevision++;
  military.nationalCasualties.set(countryId, (military.nationalCasualties.get(countryId) ?? 0) + count);
}

export function enterCoalition(world, countryId, mobilization) {
  const military = world.military;
  military.enemies.add(countryId);
  if (!mobilization) return;
  const id = `coalition-${countryId}`;
  const { home, objective, name } = mobilization;
  if (military.troops.has(id) || military.territory.get(home).controllerId !== countryId) return;
  const soldiers = world.nations ? mobilizeNationalArmy(world, countryId, mobilization.soldiers) : mobilization.soldiers;
  if (!soldiers) return;
  military.troops.set(id, {
    id, name, countryId, provinceId: home, objectiveId: objective, soldiers, authorizedStrength: soldiers,
    morale: 75, generalId: null, order: null, lastEvent: '大同盟に参戦しました。', battleId: null, lastBattleId: null,
  });
  if (!military.depots.some(depot => depot.provinceId === home && depot.countryId === countryId && depot.kind !== 'warehouse')) {
    military.depots.push({ provinceId: home, countryId });
  }
}

export function withdrawTreatyArmies(world, countryId) {
  const military = world.military;
  military.enemies.delete(countryId);
  for (const army of military.troops.values()) {
    if (!army.soldiers || army.embarked) continue;
    const local = military.territory.get(army.provinceId);
    const neutralized = local.controllerId === countryId;
    if (army.countryId === countryId || (neutralized && !army.battleId)) {
      army.order = null;
      if (local.controllerId === army.countryId) continue;
      const origin = military.provinces.get(army.provinceId).center;
      let nearest = Infinity;
      let home = null;
      for (const province of military.territory.values()) {
        if (province.ownerId !== army.countryId || province.controllerId !== army.countryId) continue;
        const point = military.provinces.get(province.id).center;
        const distance = Math.hypot(point[0] - origin[0], point[1] - origin[1]);
        if (distance < nearest) {
          nearest = distance;
          home = province.id;
        }
      }
      if (home) {
        army.provinceId = home;
        army.lastEvent = '講和により自国領へ帰還しました。';
      } else {
        army.soldiers = 0;
        army.lastEvent = '講和により部隊を解散しました。';
      }
    } else if (!army.battleId && army.order?.legs.slice(army.order.index).some(edge =>
      !canEnter(military, army, edge.to))) {
      army.order = null;
      army.lastEvent = '講和により通行条件が変わり、行軍を中断しました。';
    }
  }
}
