import { imperialDefenseCommitment } from './imperial-diet.js';
import { advanceTheaters } from './theaters.js';
import { advanceStateFormations, formationDefense } from './state-formation.js';
import { advanceHistoricalReorganizations } from './statehood.js';
import { runNationalPolicies } from './national-policy-ai.js';
import { refreshNationalAi } from './national-ai.js';
import { directStrategicDiplomacy } from './strategic-diplomacy.js';
import { estimateWarDeclaration, nationalWarAim, recordWarExpenditure } from './war-aims.js';
import { planWarSettlement } from './peace-ai.js';
import { planNationalFinance } from './fiscal-ai.js';
import { canSendNationalAid, fiscalReformEligible } from './world-orders.js';
import { withNationalContext } from './national-contexts.js';
import { hasBarracks, quoteNationalConstruction } from './construction.js';
import { HOUR_MS } from './world.js';
import { nationalAccount, nationalWar } from './nations.js';
import { bilateral, worldCountryName, worldDay, worldDecision } from './relations.js';
import { aiControls, issueAiOrder } from './governance.js';
import { planNationalImports } from './maritime.js';
import { conferenceForPair, congressWars, settlementSummits } from './congress.js';
import { commandInstitution, refreshInstitutions } from './institutions.js';
import { isStatuteEnacted } from './statutes.js';
import { containmentCommitment } from './diplomatic-accords.js';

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

function considerAllianceCall(world, war, strength) {
  if (war.id !== (war.conflictId ?? war.id)) return;
  const defender = war.defender;
  const aggressor = war.attacker;
  for (const ally of Object.keys(world.nations.profiles)) {
    if (!aiControls(world, ally, 'diplomacy') || ally === aggressor || (strength[ally] ?? 0) < 3500 || world.nations.states[ally].credit < 30) continue;
    const relation = bilateral(world, ally, aggressor);
    if (!relation || relation.war || relation.alliance || nationalWar(world, ally)) continue;
    const pact = bilateral(world, ally, defender);
    if (!pact?.alliance && !pact?.guarantees?.includes(ally) && pact?.protector !== ally &&
        !containmentCommitment(world, ally, defender, aggressor) && !formationDefense(world, ally, defender) && !imperialDefenseCommitment(world, ally, defender, aggressor)) continue;
    issueAiOrder(world, ally, { type: 'join-war', warId: war.id }, { goal: '同盟国の防衛', military: { strength: Math.round(strength[ally]) },
      diplomatic: { defender, aggressor }, reason: '防衛上の約束があり、自軍と信用が参戦基準を満たしています。' });
  }
}

function advanceWorldDiplomacy(world, strategicMap) {
  const week = weeksFromOpening(world);
  const historical = world.strategy.mode === 'historical';
  const strength = nationalStrength(world);
  const changes = [];
  const managed = world.governance?.mode === 'partial' ? world.governance.actor : null;
  const awaiting = new Set();
  const conflicts = congressWars(world);
  for (const group of [...settlementSummits(world, conflicts).values(), ...conflicts.values()]) {
    if (group.pairs.some(pair => !pair.war || awaiting.has(pair))) continue;
    const participants = group.camps.flatMap(camp => [...camp]);
    if (group.pairs.length < 2 || participants.some(id => !aiControls(world, id, 'diplomacy'))) continue;
    const plan = planWarSettlement(world, group, participants.includes(managed) ? managed : null);
    if (!plan?.order.clauses.length) continue;
    const result = applySettlementPlan(world, plan);
    if (result.pending) for (const pair of group.pairs) awaiting.add(pair);
    if (result.territory) changes.push(...result.territory);
  }
  for (const pair of Object.values(world.relations.pairs)) {
    if (!pair.war || awaiting.has(pair)) continue;
    if (world.time.timestamp - pair.war.since < 28 * 24 * HOUR_MS) considerAllianceCall(world, pair.war, strength);
    const human = pair.countries.find(id => !aiControls(world, id, 'diplomacy'));
    const host = human ? pair.countries.find(id => id !== human) : pair.countries.includes(managed) ? managed : null;
    const plan = planWarSettlement(world, conferenceForPair(pair), host, true);
    if (!plan) {
      if (pair.war.offer && typeof pair.war.offer === 'object') {
        delete pair.war.offer;
        world.diplomacy.revision++;
      }
      continue;
    }
    if (human) {
      const offer = { proposer: plan.host, countryId: human, warId: pair.war.id, clauses: plan.order.clauses, reason: plan.reason };
      if (JSON.stringify(pair.war.offer) !== JSON.stringify(offer)) {
        pair.war.offer = offer;
        worldDecision(world, 'peace-offer', [plan.host, human], worldCountryName(world, plan.host) +
          'が講和を提案。条項 ' + offer.clauses.length + '件。');
        world.diplomacy.revision++;
      }
      continue;
    }
    const result = applySettlementPlan(world, plan);
    if (result.territory) changes.push(...result.territory);
  }
  if (strategicMap) {
    advanceTheaters(world, strategicMap);
    directStrategicDiplomacy(world, strategicMap, war => considerAllianceCall(world, war, strength));
    return changes;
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
    if (!aiControls(world, actor, 'diplomacy')) continue;
    if (!goal.earliest) {
      if (aiControls(world, target, 'diplomacy') && week > 1 && relation.opinion >= 24 && origin.credit >= 35) {
        issueAiOrder(world, actor, { type: 'alliance', target, reason: `友好度${relation.opinion}、国家信用${Math.round(origin.credit)}。` });
      }
      continue;
    }
    if (world.time.timestamp < Date.parse(goal.earliest) || (relation.truce !== null && relation.truce > world.relations.day) ||
        origin.credit < 28 || origin.fatigue > 35 || nationalWar(world, actor)) continue;
    const rivals = world.nations.states[target];
    const supply = Math.min(origin.distribution?.foodRate ?? 1, origin.distribution?.equipmentRate ?? 1);
    const ratio = (strength[actor] ?? 0) / Math.max(4000, (strength[target] ?? 0) * .65);
    const aim = nationalWarAim(world, actor, target, goal.aim ?? 'security');
    const estimate = estimateWarDeclaration(world, actor, target, aim, strength[actor] ?? 0, strength[target] ?? 0);
    const score = -relation.opinion * .54 + goal.pressure + (relation.balanceAlarm ?? 0) * .35 + Math.min(13, ratio * 7) + (historical ? 8 : 0) -
      estimate.cost - estimate.opposition - estimate.repetition + estimate.feasibility * .42 - (1 - supply) * 29 - origin.fatigue * .55 +
      diplomacyVariation(world.relations.seed, actor + target, week);
    if (score < 52 || supply < .48 || ratio < .58 || rivals.government.status === 'annexed') continue;
    const result = issueAiOrder(world, actor, { type: 'war', target, aim }, { goal: aim.label,
      choices: [{ action: '宣戦', score: Math.round(score) }, { action: '軍事的現状維持', score: 52 }],
      military: { ratio, supply, feasibility: estimate.feasibility }, financial: { upkeep: estimate.upkeep, cost: estimate.cost },
      diplomatic: { target, opinion: relation.opinion, alert: relation.balanceAlarm, opposition: estimate.opposition, warMemory: estimate.repetition },
      reason: `${goal.motive}。宣戦評価 ${Math.round(score)}、必要値52。` });
    if (!result.error && !result.pending) considerAllianceCall(world, relation.war, strength);
  }
  return changes;
}

function applySettlementPlan(world, plan) {
  const { host, order, outlook, choices, reason } = plan;
  return issueAiOrder(world, host, order, { goal: '戦争目的と継戦能力に応じた講和', reason, choices,
    financial: Object.fromEntries(Object.entries(outlook).map(([id, side]) => [id, side.fiscal])),
    military: Object.fromEntries(Object.entries(outlook).map(([id, side]) =>
      [id, { contribution: side.contribution, controlled: side.controlled, losses: side.losses, blockaded: side.blockaded }])),
    diplomatic: { warId: order.warId, parties: Object.keys(outlook), clauses: order.clauses } });
}

function planAlliedAid(world) {
  for (const [actor, allies] of world.military.alliances) {
    if (!aiControls(world, actor, 'budget') || !allies.size) continue;
    for (const target of allies) {
      if (!nationalWar(world, target) || world.governance?.shared && !canSendNationalAid(world, actor, target)) continue;
      const result = issueAiOrder(world, actor, { type: 'aid', target });
      if (!result.error) break;
    }
  }
}

function planDomesticAi(world) {
  refreshInstitutions(world, !world.governance?.shared);
  const player = world.military.playerCountryId;
  for (const [id, state] of Object.entries(world.nations.states)) {
    if ((!world.governance?.shared && id === player) || id === 'rev' || !state.government.seat || !state.budget || world.military.rebelOwners?.has(id)) continue;
    const account = nationalAccount(world, id);
    if (aiControls(world, id, 'politics') && id !== 'fr' && state.regime === 'royal') {
      const crisis = state.government.legitimacy < 39 && (state.budget.life < 52 || state.government.lostAt !== null);
      state.constitutionalCrisis = crisis ? (state.constitutionalCrisis ?? 0) + 28 : 0;
      if (state.constitutionalCrisis >= 168) issueAiOrder(world, id, { type: 'constitutional-reform' });
    }
    if (aiControls(world, id, 'tax') && state.budget.net < 0 && state.taxReform < 1.15 &&
        (!world.governance?.shared || fiscalReformEligible(world, id))) {
      issueAiOrder(world, id, { type: 'fiscal-reform' });
    }
    if (aiControls(world, id, 'politics') && account.treasury > 85000 && state.credit > 52) {
      const law = state.budget.net < 0 ? 'equal-tax' : state.budget.life < 60 ? 'land-tenure' :
        ['constitutional', 'republic', 'directory'].includes(state.regime) ? 'franchise' : null;
      if (law && !isStatuteEnacted(world, id, law)) {
        if (world.governance?.shared && !world.institutions[id].bill) issueAiOrder(world, id, { type: 'institution', action: 'file', law },
          { goal: '歳入または生活水準の改善', reason: '施行費を確保し、現状に即した法案を選択。' });
        else if (!world.governance?.shared) commandInstitution(world, id, { action: 'enact', law });
      }
    }
    if (aiControls(world, id, 'construction') && account.treasury > Math.max(62000, state.budget.spending * 32) && state.credit > 45) {
      const inventory = state.inventories.food;
      const projectType = inventory && inventory.produced < inventory.demand ? 'farm' : 'mine';
      let candidates = world.territory;
      if (world.governance?.shared) {
        const queues = world.nationalContexts[id]?.construction.current;
        if (queues && [...queues.values()].filter(row => row.remaining && !row.private).length >= 2) continue;
        candidates = candidates.filter(area => area.ownerId === id && area.controllerId === id &&
          withNationalContext(world, id, () => !quoteNationalConstruction(world, id, { provinceId: area.id, projectType }).error));
      }
      for (const area of candidates) {
        if (area.ownerId !== id || area.controllerId !== id) continue;
        const result = issueAiOrder(world, id, { type: 'build', provinceId: area.id, projectType });
        if (!result.error) break;
      }
    }
    if (!world.governance?.shared || !world.nationalContexts[id]) continue;
    if (aiControls(world, id, 'army') && nationalWar(world, id) && state.soldiers < 2000 &&
        account.treasury > state.budget.spending * 30 && state.credit >= 35) {
      const site = world.territory.find(row => row.ownerId === id && row.controllerId === id &&
        withNationalContext(world, id, () => hasBarracks(world, row.id)));
      if (site && ![...world.nationalContexts[id].formation.jobs.values()].some(row => row.completedAt === null)) {
        issueAiOrder(world, id, { type: 'raise', amount: 1200, provinceId: site.id },
          { goal: '本土防衛軍の再建', reason: '戦時の兵力不足に対して、自国兵舎で新軍を訓練。' });
      }
    }
  }
}

export function advanceWorldAi(world) {
  if (!world.relations || world.time.ended || world.time.timestamp % (24 * HOUR_MS) !== 0) return [];
  const day = worldDay(world.time.timestamp);
  if (day <= world.relations.day) return [];
  world.relations.day = day;
  recordWarExpenditure(world);
  const elapsed = (world.time.timestamp - Date.parse(world.definitions.scenario.start)) / (24 * HOUR_MS);
  if (elapsed % 7 !== 0) return [];
  const strategicMap = world.governance?.shared ? refreshNationalAi(world) : null;
  for (const id of Object.keys(world.nations.profiles)) planNationalFinance(world, id);
  if (strategicMap) {
    if (elapsed % 28 === 0) refreshInstitutions(world, false);
    runNationalPolicies(world, strategicMap, elapsed);
  } else if (elapsed % 28 === 0) planDomesticAi(world);
  if (elapsed % 84 === 0) {
    for (const pair of Object.values(world.relations.pairs)) if (pair.balanceAlarm > 0) pair.balanceAlarm--;
  }
  if (elapsed >= 7) {
    planNationalImports(world);
    planAlliedAid(world);
  }
  return [...advanceWorldDiplomacy(world, strategicMap), ...advanceHistoricalReorganizations(world),
    ...(strategicMap && elapsed % 28 === 0 ? advanceStateFormations(world) : [])];
}
