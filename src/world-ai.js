import { HOUR_MS } from './world.js';
import { nationalAccount, nationalWar } from './nations.js';
import { bilateral, worldCountryName, worldDay, worldDecision } from './relations.js';
import { executeWorldOrder } from './world-orders.js';
import { planNationalImports } from './maritime.js';
import { congressWars } from './congress.js';
import { commandInstitution, refreshInstitutions } from './institutions.js';

const weeksFromOpening = world => Math.floor((world.time.timestamp - Date.parse(world.definitions.scenario.start)) / (7 * 24 * HOUR_MS));

function diplomacyVariation(seed, key, week) {
  let hash = (seed + Math.imul(week, 0x9e3779b1)) >>> 0;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619) >>> 0;
  return ((hash ^ (hash >>> 16)) >>> 0) % 9 - 4;
}

function nationalStrength(world) {
  const strength = {};
  for (const army of world.military.troops.values()) {
    strength[army.countryId] = (strength[army.countryId] ?? 0) + army.soldiers * army.morale / 75;
  }
  return strength;
}

function meetPeaceConditions(world, pair, strength) {
  const [a, b] = pair.countries;
  const age = (world.time.timestamp - pair.war.since) / (24 * HOUR_MS);
  if (age < 110) return null;
  const first = world.nations.states[a];
  const second = world.nations.states[b];
  const claimant = first.fatigue > second.fatigue ? b : a;
  const loser = claimant === a ? b : a;
  const occupied = world.territory.filter(area => area.ownerId === loser && area.controllerId === claimant);
  const militaryLoss = (strength[loser] ?? 0) < (strength[claimant] ?? 0) * .48;
  const exhausted = Math.max(first.fatigue, second.fatigue);
  const credit = Math.min(first.credit, second.credit);
  if (!(exhausted >= 38 || (credit < 26 && age > 210) || (militaryLoss && occupied.length && age > 240) ||
      (age > 590 && (exhausted >= 11 || occupied.length === 0)))) return null;
  const compensation = militaryLoss && occupied.length ? Math.min(18000, Math.floor(nationalAccount(world, loser).treasury * .12)) : 0;
  return { type: 'peace', actor: claimant, target: loser, indemnity: compensation,
    reason: `開戦から${Math.floor(age)}日。疲弊 ${Math.round(exhausted)}、最低信用 ${Math.round(credit)}、占領地 ${occupied.length}。` };
}

function considerAllianceCall(world, war, strength) {
  if (war.id !== (war.conflictId ?? war.id)) return;
  const defender = war.defender;
  const aggressor = war.attacker;
  const player = world.military.playerCountryId;
  for (const ally of Object.keys(world.nations.profiles)) {
    if (ally === player || ally === aggressor || (strength[ally] ?? 0) < 3500 || world.nations.states[ally].credit < 30) continue;
    const relation = bilateral(world, ally, aggressor);
    if (relation.war || relation.alliance || nationalWar(world, ally)) continue;
    const pact = bilateral(world, ally, defender);
    if (!pact?.alliance && !pact?.guarantees?.includes(ally) && pact?.protector !== ally) continue;
    executeWorldOrder(world, ally, { type: 'join-war', warId: war.id });
  }
}

function advanceWorldDiplomacy(world) {
  const player = world.military.playerCountryId;
  const week = weeksFromOpening(world);
  const historical = world.strategy.mode === 'historical';
  const strength = nationalStrength(world);
  const changes = [];
  for (const group of congressWars(world).values()) {
    const participants = group.camps.flatMap(camp => [...camp]);
    if (group.pairs.length < 2 || participants.includes(player) || !group.pairs.every(pair => meetPeaceConditions(world, pair, strength))) continue;
    const host = [...participants].sort((a, b) => world.nations.states[a].fatigue - world.nations.states[b].fatigue)[0];
    const result = executeWorldOrder(world, host, { type: 'congress', warId: group.id, clauses: [] });
    if (result.territory) changes.push(...result.territory);
  }
  for (const pair of Object.values(world.relations.pairs)) {
    if (!pair.war) continue;
    if (world.time.timestamp - pair.war.since < 28 * 24 * HOUR_MS) considerAllianceCall(world, pair.war, strength);
    const peace = meetPeaceConditions(world, pair, strength);
    if (!peace) continue;
    if (pair.countries.includes(player)) {
      if (!pair.war.offer) {
        pair.war.offer = true;
        const opponent = pair.countries.find(id => id !== player);
        worldDecision(world, 'peace-offer', [opponent, player], worldCountryName(world, opponent) + 'が白紙講和を提案。' + peace.reason);
        world.diplomacy.revision++;
      }
      continue;
    }
    const result = executeWorldOrder(world, peace.actor, peace);
    if (result.territory) changes.push(...result.territory);
  }
  // Profiles express standing strategic interests. The decision still requires credit,
  // mobilized formations, a usable border or fleet, and freedom from another war.
  for (const goal of world.relationRules.priorities) {
    const [a, b] = goal.countries;
    const relation = bilateral(world, a, b);
    if (relation.war || relation.alliance) continue;
    const actor = goal.aggressor;
    const target = actor === a ? b : a;
    const origin = world.nations.states[actor];
    if (actor === player) continue;
    if (!goal.earliest) {
      if (target !== player && week > 1 && relation.opinion >= 24 && origin.credit >= 35) {
        executeWorldOrder(world, actor, { type: 'alliance', target, reason: `友好度${relation.opinion}、国家信用${Math.round(origin.credit)}。` });
      }
      continue;
    }
    if (world.time.timestamp < Date.parse(goal.earliest) || (relation.truce !== null && relation.truce > world.relations.day) ||
        origin.credit < 28 || origin.fatigue > 35 || nationalWar(world, actor)) continue;
    const rivals = world.nations.states[target];
    const supply = Math.min(origin.distribution?.foodRate ?? 1, origin.distribution?.equipmentRate ?? 1);
    const ratio = (strength[actor] ?? 0) / Math.max(4000, (strength[target] ?? 0) * .65);
    const score = -relation.opinion * .54 + goal.pressure + (relation.balanceAlarm ?? 0) * .35 + Math.min(13, ratio * 7) + (historical ? 8 : 0) -
      (relation.lastPeace ? 12 : 0) - (1 - supply) * 29 - origin.fatigue * .55 +
      diplomacyVariation(world.relations.seed, actor + target, week);
    if (score < 52 || supply < .48 || ratio < .58 || rivals.government.status === 'annexed') continue;
    const result = executeWorldOrder(world, actor, { type: 'war', target, reason: `${goal.motive}。判断 ${Math.round(score)}、信用 ${Math.round(origin.credit)}。` });
    if (!result.error) considerAllianceCall(world, relation.war, strength);
  }
  return changes;
}

function planAlliedAid(world) {
  for (const [actor, allies] of world.military.alliances) {
    if (actor === world.military.playerCountryId || !allies.size) continue;
    for (const target of allies) {
      if (!nationalWar(world, target)) continue;
      const result = executeWorldOrder(world, actor, { type: 'aid', target });
      if (!result.error) break;
    }
  }
}

function planDomesticAi(world) {
  refreshInstitutions(world);
  const player = world.military.playerCountryId;
  for (const [id, state] of Object.entries(world.nations.states)) {
    if (id === player || id === 'rev' || !state.government.seat || !state.budget) continue;
    const account = nationalAccount(world, id);
    if (id !== 'fr' && state.regime === 'royal') {
      const crisis = state.government.legitimacy < 39 && (state.budget.life < 52 || state.government.lostAt !== null);
      state.constitutionalCrisis = crisis ? (state.constitutionalCrisis ?? 0) + 28 : 0;
      if (state.constitutionalCrisis >= 168) executeWorldOrder(world, id, { type: 'constitutional-reform' });
    }
    if (state.budget.net < 0 && state.taxReform < 1.15) {
      executeWorldOrder(world, id, { type: 'fiscal-reform' });
    }
    if (account.treasury > 85000 && state.credit > 52) {
      const law = state.budget.net < 0 ? 'equal-tax' : state.budget.life < 60 ? 'land-tenure' :
        ['constitutional', 'republic', 'directory'].includes(state.regime) ? 'franchise' : null;
      if (law) commandInstitution(world, id, { action: 'enact', law });
    }
    if (account.treasury > Math.max(62000, state.budget.spending * 32) && state.credit > 45) {
      const inventory = state.inventories.food;
      const projectType = inventory && inventory.produced < inventory.demand ? 'farm' : 'mine';
      for (const area of world.territory) {
        if (area.ownerId !== id || area.controllerId !== id) continue;
        const result = executeWorldOrder(world, id, { type: 'build', provinceId: area.id, projectType });
        if (!result.error) break;
      }
    }
  }
}

export function advanceWorldAi(world) {
  if (!world.relations || world.time.ended || world.time.timestamp % (24 * HOUR_MS) !== 0) return [];
  const day = worldDay(world.time.timestamp);
  if (day <= world.relations.day) return [];
  world.relations.day = day;
  const elapsed = (world.time.timestamp - Date.parse(world.definitions.scenario.start)) / (24 * HOUR_MS);
  if (elapsed % 7 !== 0) return [];
  if (elapsed % 28 === 0) planDomesticAi(world);
  if (elapsed % 84 === 0) {
    for (const pair of Object.values(world.relations.pairs)) if (pair.balanceAlarm > 0) pair.balanceAlarm--;
  }
  if (elapsed >= 28) {
    planNationalImports(world);
    planAlliedAid(world);
  }
  return advanceWorldDiplomacy(world);
}
