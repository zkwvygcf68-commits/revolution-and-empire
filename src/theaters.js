import { HOUR_MS } from './world.js';
import { areAllied, areHostile, bilateral } from './relations.js';
import { aiControls, issueAiOrder } from './governance.js';
import { nationalPlan } from './national-ai.js';
import { nationalWar } from './nations.js';
import { quoteOperation } from './operations.js';
import { quoteWorldOrder } from './world-orders.js';
import { navalCapacity } from './naval.js';
import { previewMarch, supplyAt } from './military.js';
import { peopleCanServe } from './people.js';

const fieldDay = 24 * HOUR_MS;
const activeStatus = new Set(['staging', 'marching', 'blocked', 'holding']);

function localForces(world) {
  const list = new Map();
  for (const army of world.military.troops.values()) {
    if (!army.soldiers || army.embarked) continue;
    if (!list.has(army.provinceId)) list.set(army.provinceId, []);
    list.get(army.provinceId).push(army);
  }
  return list;
}

function approachesToWarAims(world, country, enemies) {
  const { military } = world;
  const approaches = new Map();
  for (const enemy of enemies) {
    const aim = bilateral(world, country, enemy)?.war?.aims?.[country];
    if (!aim) continue;
    const capital = world.nations.states[enemy].government.capital;
    const political = ['sphere', 'subject', 'regime', 'revolution', 'counterrevolution', 'restore', 'succession', 'independence'];
    const objectives = aim.provinceId ? [aim.provinceId] : political.includes(aim.kind) && capital ? [capital] :
      aim.kind === 'commerce' ? world.territory.filter(area => area.ownerId === enemy && military.provinces.get(area.id).port).map(area => area.id) : [];
    const distances = new Map();
    const queue = [];
    for (const id of objectives) {
      if (military.territory.get(id)?.ownerId !== enemy || military.territory.get(id).controllerId === country) continue;
      distances.set(id, { distance: 0, objectiveId: id });
      queue.push(id);
    }
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i];
      const { distance, objectiveId } = distances.get(id);
      if (distance >= 8) continue;
      for (const edge of military.neighbors.get(id)) {
        const area = military.territory.get(edge.to);
        if (edge.kind === 'sea' || distances.has(area.id) || area.ownerId !== enemy) continue;
        distances.set(area.id, { distance: distance + 1, objectiveId });
        queue.push(area.id);
      }
    }
    approaches.set(enemy, distances);
  }
  return approaches;
}

function rankFronts(world, country, seat, forces, enemies) {
  const { military, land } = world;
  const approaches = approachesToWarAims(world, country, enemies);
  const fronts = new Map();
  for (const home of world.territory) {
    if (!areAllied(military, country, home.controllerId)) continue;
    for (const edge of military.neighbors.get(home.id)) {
      if (edge.kind === 'sea') continue;
      const target = military.territory.get(edge.to);
      if (!enemies.has(target.controllerId)) continue;
      const approach = approaches.get(target.controllerId)?.get(target.id);
      const aim = approach?.distance === 0;
      const defended = home.id === seat || military.neighbors.get(seat)?.some(row => row.to === home.id);
      const fort = land.forts[home.id] ?? 0;
      const enemyLand = (forces.get(target.id) ?? []).filter(army => areHostile(military, country, army.countryId))
        .reduce((sum, army) => sum + army.soldiers, 0);
      const alliedLand = (forces.get(home.id) ?? []).filter(army => army.countryId !== country &&
        areAllied(military, country, army.countryId)).reduce((sum, army) => sum + army.soldiers, 0);
      const depot = military.depots.some(row => row.countryId === country && row.provinceId === home.id);
      const port = military.provinces.get(home.id).port;
      const ownLand = home.ownerId === country;
      const score = (approach ? 52 - approach.distance * 5 : 0) + (defended ? 31 : 0) + (ownLand ? 12 : 0) +
        (depot ? 14 : 0) + (port ? 5 : 0) + Math.min(26, enemyLand / 800) +
        (target.ownerId === country ? 30 : 0) + (fort ? 6 : 0) - edge.distanceKm * .035;
      const front = { home: home.id, target: target.id, enemy: target.controllerId, enemyLand, alliedLand, depot,
        defended: Boolean(defended), fort: land.forts[target.id] ?? 0, aim, objectiveId: approach?.objectiveId,
        score: Math.round(score) };
      const old = fronts.get(front.enemy);
      if (!old || old.score < front.score) fronts.set(front.enemy, front);
    }
  }
  return [...fronts.values()].sort((a, b) => b.score - a.score).slice(0, 3);
}

function readyNear(world, army, site, range = 2) {
  if (army.provinceId === site) return true;
  const neighbors = world.military.neighbors.get(site);
  return neighbors.some(row => row.to === army.provinceId || range === 2 &&
    world.military.neighbors.get(row.to).some(next => next.to === army.provinceId));
}

function staffFieldCommands(world, plan, armies, seat, active) {
  const unassigned = armies.filter(army => !army.embarked && !army.battleId && !active.has(army.id))
    .sort((a, b) => a.soldiers - b.soldiers);
  const assigned = new Set();
  plan.reserveArmyIds = [];
  let reserve = 0;
  // A single formation stays available for the capital only if the front can
  // still use another formation. The rest may be sent to the main theater.
  if (plan.fronts.length && unassigned.length >= 2) {
    const capitalDetachment = unassigned.find(army => army.provinceId === seat && !army.order &&
      army.soldiers <= plan.soldiers * .46);
    if (capitalDetachment) {
      plan.reserveArmyIds.push(capitalDetachment.id);
      assigned.add(capitalDetachment.id);
      reserve = capitalDetachment.soldiers;
    }
  }
  plan.reserveSoldiers = reserve;
  for (const front of plan.fronts) {
    front.armyIds = [];
    let soldiers = 0;
    for (const army of [...unassigned].reverse()) {
      if (soldiers >= front.allocation || assigned.has(army.id) || !readyNear(world, army, front.home)) continue;
      front.armyIds.push(army.id);
      assigned.add(army.id);
      soldiers += army.soldiers;
    }
    front.assignedSoldiers = soldiers;
  }
}

export function planBonaparteFieldCommand(world, plan, armies, active) {
  const career = world.history?.people.napoleon;
  if (!career || ['exiled', 'ruler'].includes(career.status) || career.trust < 30 ||
      !peopleCanServe(world, 'napoleon', 'fr') || !aiControls(world, 'fr', 'army') ||
      !aiControls(world, 'fr', 'operations') || !nationalWar(world, 'fr')) return;
  const army = armies.find(row => row.generalId === 'napoleon');
  const available = row => !row.order && !row.battleId && !row.embarked && !active.has(row.id);
  if (army && (!available(army) || plan.fronts.some(front => front.armyIds.includes(army.id)))) return;
  for (const front of plan.fronts) {
    const target = armies.find(row => front.armyIds.includes(row.id) && row.soldiers >= 1800 && row.morale >= 52 &&
      available(row) && readyNear(world, row, front.home, 1) && supplyAt(world, row).level >= 45);
    if (!target) continue;
    const result = issueAiOrder(world, 'fr', { type: 'promotion-order', action: 'general', person: 'napoleon',
      armyId: target.id, previousArmyId: army?.id }, { goal: '主戦域の指揮を強化',
      reason: target.name + 'に前線で勤務中の部隊・補給があり、行軍や戦闘を中断せずに任命できる。',
      military: { army: target.id, home: front.home, enemy: front.enemy, soldiers: target.soldiers } });
    if (!result.error) return;
  }
}

function launchFieldPlan(world, country, plan, command, front) {
  const quote = quoteOperation(world, country, command);
  if (quote.error || quote.hours > (command.kind === 'landing' ? 216 : command.kind === 'march' ? 720 : 330)) return false;
  if (command.kind === 'march' && quote.capacity < quote.demand * .45 && quote.reserveDays < 4) return false;
  if (['offensive', 'siege'].includes(command.kind) &&
      (quote.soldiers < (quote.hostile ?? front.enemyLand) * 1.25 ||
        quote.capacity < quote.demand * .55 && quote.reserveDays < Math.min(4, quote.hours / 24 + 1))) return false;
  const nation = world.nations.states[country];
  if (command.kind === 'landing' && (quote.hostile === null || quote.soldiers < quote.hostile * 1.35)) return false;
  if (command.kind !== 'withdrawal' && nation.account.treasury < quote.projectedExpense +
      Math.max(0, -(nation.budget?.net ?? 0)) * 7) return false;
  const result = issueAiOrder(world, country, { type: 'land-operation', action: 'launch-operation', ...command }, {
    cost: quote.projectedExpense, goal: front?.objectiveId ? '戦争目的と補給路の確保' : '戦域の戦力と補給を維持',
    reason: '方面軍司令部が集結時間・補給容量・敵兵力・費用を比較。',
    military: { ourSoldiers: quote.soldiers, enemySoldiers: quote.hostile, capacity: quote.capacity, demand: quote.demand,
      sailing: command.kind === 'landing' },
    financial: { expectedCost: quote.projectedExpense }, fallback: '防衛拠点を維持し、次の週に再評価する。',
  });
  if (result.error) return false;
  plan.reconsiderAt = world.time.timestamp + (command.kind === 'withdrawal' ? 14 : 10) * fieldDay;
  return true;
}

function directFieldArmy(world, country, plan, armies, active, enemies) {
  if (!aiControls(world, country, 'operations') || world.time.timestamp < plan.reconsiderAt) return;
  const nation = world.nations.states[country];
  const seat = nation.government.seat;
  const available = armies.filter(army => !army.order && !army.battleId && !army.embarked && !active.has(army.id));
  const vulnerable = available.filter(army => army.morale < 53 || (army.land.fulfilled?.food ?? 1) < .43);
  for (const army of vulnerable) {
    const controller = world.military.territory.get(army.provinceId).controllerId;
    const refuge = world.military.neighbors.get(army.provinceId).find(row => row.to === seat ||
      world.military.depots.some(depot => depot.provinceId === row.to && depot.countryId === country &&
        world.military.territory.get(row.to).controllerId === country));
    if (controller !== country && refuge && launchFieldPlan(world, country, plan,
      { kind: 'withdrawal', armyIds: [army.id], destinationId: refuge.to })) return;
  }
  const ready = available.filter(army => !vulnerable.includes(army)).sort((a, b) => b.soldiers - a.soldiers);
  for (const front of plan.stance === 'advance' ? plan.fronts.slice(0, 2) : []) {
    const assigned = ready.filter(army => front.armyIds.includes(army.id)).slice(0, 3);
    if (assigned.length && (front.objectiveId || front.enemyLand || world.military.territory.get(front.target).ownerId === country)) {
      const kind = front.fort > 0 ? 'siege' : 'offensive';
      const group = assigned.map(army => army.id);
      const stagingId = world.military.territory.get(front.home).controllerId === country ? front.home : null;
      if (launchFieldPlan(world, country, plan, { kind, armyIds: group, stagingId, destinationId: front.target }, front)) return;
    }
    if (!assigned.length && front.objectiveId && world.military.territory.get(front.home).controllerId === country) {
      const distant = ready.filter(army => !plan.reserveArmyIds.includes(army.id) &&
        !plan.fronts.some(candidate => candidate.armyIds.includes(army.id))).find(army => {
        const route = previewMarch(world, army.id, front.home, HOUR_MS);
        return !route.error && route.hours <= 720 && route.legs.every(edge => world.military.territory.get(edge.to).controllerId === country);
      });
      if (distant && launchFieldPlan(world, country, plan, { kind: 'march', armyIds: [distant.id], destinationId: front.home }, front)) return;
    }
  }
  const threatened = plan.fronts.find(front => front.enemyLand >= 1800 && (front.defended || front.depot));
  if (threatened && ready.filter(army => army.provinceId === threatened.home).reduce((sum, army) => sum + army.soldiers, 0) <
      threatened.enemyLand * .65) {
    const relief = ready.filter(army => army.provinceId !== threatened.home && readyNear(world, army, threatened.home) &&
      (!plan.reserveArmyIds.includes(army.id) || threatened.defended)).slice(0, 2);
    if (relief.length && launchFieldPlan(world, country, plan, { kind: threatened.depot ? 'relief' : 'defence',
      armyIds: relief.map(army => army.id), destinationId: threatened.home }, threatened)) return;
  }
  if (plan.stance !== 'advance' || !enemies.size || plan.fronts.length || !aiControls(world, country, 'navalOperations')) return;
  for (const fleet of world.maritime.fleets.filter(row => row.countryId === country && row.ships && !row.order)) {
    const ports = world.maritime.zones.get(fleet.zone)?.ports ?? [];
    const crew = ready.find(army => !plan.reserveArmyIds.includes(army.id) &&
      ports.includes(army.provinceId) && army.soldiers <= navalCapacity(world, fleet));
    const targets = ports.filter(id => enemies.has(world.military.territory.get(id).controllerId));
    if (crew && targets.some(destinationId => launchFieldPlan(world, country, plan,
      { kind: 'landing', armyIds: [crew.id], destinationId, fleetId: fleet.id }))) return;
  }
}

export function advanceTheaters(world, map) {
  if (!world.land?.strategy) return;
  const { countries, reserves } = world.land.strategy;
  const forces = localForces(world);
  const active = new Set(Object.values(world.land.orders).filter(row => activeStatus.has(row.status)).flatMap(row => row.armyIds));
  const now = world.time.timestamp;
  for (const [country, strength] of Object.entries(map.strength)) {
    const state = world.nations.states[country];
    const strategic = nationalPlan(world, country);
    if (!state.government.seat || !strategic || !state.budget) continue;
    if (reserves[country]) reserves[country] = Math.min(reserves[country], state.account.civilianWorkers);
    const enemies = world.military.hostilities.get(country) ?? new Set();
    const atWar = Boolean(enemies.size || strategic.civil);
    const previous = countries[country];
    const peaceSince = atWar ? null : previous?.peaceSince ?? (previous ? now : Date.parse(world.definitions.scenario.start));
    const fronts = atWar ? rankFronts(world, country, state.government.seat, forces, enemies) : [];
    const defense = strategic.crises.capital >= 50 || strategic.crises.supply >= 54 || state.fatigue >= 40 ||
      state.credit < 34 || strategic.crises.bankruptcy >= 75 || strategic.crises.food >= 61;
    const peacetime = strategic.policy.armyTarget;
    const reserveTarget = Math.round(peacetime * .18);
    const warTarget = Math.max(peacetime, Math.min(Math.round(peacetime * 1.32),
      Math.round(Math.max(0, ...fronts.map(row => row.enemyLand)) * 1.15 + reserveTarget)));
    const supported = fronts.reduce((sum, row) => sum + Math.max(12, row.score), 0);
    for (const front of fronts) {
      front.allocation = Math.round(Math.max(0, warTarget - reserveTarget) * Math.max(12, front.score) / supported);
    }
    const plan = { atWar, peaceSince, fronts, reserveTarget, soldiers: strength.men, target: atWar ? warTarget : peacetime,
      stance: !atWar ? 'peace' : defense ? 'defend' : 'advance',
      reconsiderAt: previous?.reconsiderAt ?? now };
    const armies = [...world.military.troops.values()].filter(army => army.countryId === country && army.soldiers && army.land);
    staffFieldCommands(world, plan, armies, state.government.seat, active);
    if (country === 'fr' && fronts.length) planBonaparteFieldCommand(world, plan, armies, active);
    countries[country] = plan;
    if (!atWar && peaceSince && now - peaceSince >= 180 * fieldDay && strength.men > peacetime * 1.15 &&
        aiControls(world, country, 'army') && !nationalWar(world, country)) {
      const eligible = army => army.countryId === country && army.soldiers && !active.has(army.id) && !army.generalId &&
        strength.men - army.soldiers >= peacetime && Number.isFinite(quoteWorldOrder(world, country, { type: 'fiscal-demobilize', armyId: army.id }));
      const army = [...world.military.troops.values()].find(eligible);
      if (army) issueAiOrder(world, country, { type: 'fiscal-demobilize', armyId: army.id },
        { goal: '戦後の復員と予備役編入', reason: '半年間の平和と必要な平時戦力を確認。' });
    }
    if (atWar) directFieldArmy(world, country, plan, armies, active, enemies);
  }
}
