import { bilateral, pairKey, worldCountryName } from './relations.js';
import { estimateWarDeclaration, nationalWarAim } from './war-aims.js';
import { nationalPlan } from './national-ai.js';
import { aiControls, issueAiOrder } from './governance.js';
import { nationalWar } from './nations.js';

const ideologyOf = state => ['republic', 'terror', 'directory', 'socialist'].includes(state.regime);
const diplomacyRound = value => Math.round(Math.max(0, Math.min(100, value)));

export function assessBilateralInterests(world, map, actor, target, precedent) {
  const home = world.nations.states[actor];
  const other = world.nations.states[target];
  const treatment = bilateral(world, actor, target);
  const plan = nationalPlan(world, actor);
  const force = map.strength[target];
  const near = map.geography[actor][target];
  const opposingBorders = Math.min(10, near?.contacts ?? 0);
  const continentalReach = opposingBorders > 0;
  const coastalReach = map.portIds[actor].size > 0 && map.portIds[target].size > 0;
  const rivalry = Math.max(0, -treatment.opinion);
  const currentBoundary = near?.contacts ?? 0;
  const signature = near?.boundary.slice().sort().join('|') ?? '';
  const modified = precedent && signature !== (precedent.signature ?? signature);
  const lastForce = precedent?.targetArmy ?? force.men;
  const armament = Math.min(22, Math.max(0, force.men - lastForce) / Math.max(1600, lastForce) * 65);
  const treatyMemory = (world.relations.nationalAi?.tension[actor + ':' + target]?.change ?? 0) * .82;
  const change = diplomacyRound(treatyMemory + (modified ? 13 : 0));
  const supply = map.goods[actor][target] ?? 0;
  const rivalSupply = map.goods[target][actor] ?? 0;
  const tradeOverlap = Object.keys(map.goods[actor]).filter(seller => seller !== target && map.goods[target][seller]).length;
  const colonial = coastalReach && map.colonial[actor].length && map.colonial[target].length ?
    Math.min(12, 2 * (map.colonial[actor].length + map.colonial[target].length)) : 0;
  const smaller = home.account.civilianPopulation < other.account.civilianPopulation;
  const regimePressure = ideologyOf(home) !== ideologyOf(other) ?
    (ideologyOf(home) ? plan.traits.aggression : plan.traits.counterrevolution) * (continentalReach ? 19 : 6) : 0;
  const partners = [...(world.military.alliances.get(target) ?? [])].filter(id => id !== actor &&
    !world.military.alliances.get(actor)?.has(id) && world.nations.states[id].government.seat).length;
  const balance = continentalReach ? Math.min(20, force.land / Math.max(1200, map.strength[actor].land) * 10) * plan.traits.balance :
    coastalReach ? Math.min(12, force.sea / Math.max(3, map.strength[actor].sea) * 6) * plan.traits.maritime : 0;
  const claim = Math.min(24, (near?.original ?? 0) * 11 + (near?.occupied ?? 0) * 5);
  const weakness = continentalReach ? Math.min(17, Math.max(0, 43 - other.credit) * .33 +
    (other.government.lostAt !== null ? 9 : 0) + (other.fiscal.stage === 'insolvent' ? 6 : 0)) : 0;
  const dynasty = treatment.dynasty ? -8 : continentalReach && treatment.protector && treatment.protector !== actor ?
    plan.traits.dynasty * 5 : 0;
  const frontier = Math.round(opposingBorders * 1.65);
  const outreach = (treatment.lastOutreach !== undefined && world.relations.day - treatment.lastOutreach < 180 ? 14 : 0);
  const tension = diplomacyRound(rivalry * .40 + frontier + change * .60 + claim * .75 + armament * .44 +
    balance + regimePressure + Math.min(8, tradeOverlap * 3) + colonial * .55 + partners * 2 + dynasty +
    (treatment.balanceAlarm ?? 0) * .58 - (supply + rivalSupply) * 3 - outreach - (treatment.alliance ? 30 : 0));
  return { border: currentBoundary, signature, targetArmy: force.men, frontier, armament: diplomacyRound(armament), change, tension,
    balance: diplomacyRound(balance), claim, weakness: diplomacyRound(weakness), colonial: Math.round(colonial) || 0,
    regime: diplomacyRound(regimePressure), supply, rivalSupply, tradeOverlap, partners, smaller,
    reachable: continentalReach || coastalReach && map.strength[actor].sea > 1, continentalReach, coastalReach };
}

function deterrentPartners(world, map, id, candidates, rival) {
  const existing = world.military.alliances.get(id);
  const forces = map.strength[id];
  const rivalForce = map.strength[rival];
  return candidates.filter(row => {
    if (row.target === rival || existing?.has(row.target) || row.pair.war || row.pair.protector ||
      world.nations.states[row.target].credit < 30 || !aiControls(world, row.target, 'diplomacy')) return false;
    const candidate = map.strength[row.target];
    if (!candidate || bilateral(world, row.target, rival)?.alliance) return false;
    return row.pair.opinion >= 19 && (row.interests.continentalReach || row.interests.coastalReach) &&
      (candidate.land > forces.land * .3 || candidate.sea >= Math.max(2, rivalForce.sea * .22));
  }).sort((a, b) => b.pair.opinion - a.pair.opinion);
}

function proposalFor(world, map, id, row, mode) {
  const { target, pair, interests, priority } = row;
  const state = world.nations.states[id];
  const plan = nationalPlan(world, id);
  const other = world.nations.states[target];
  const force = map.strength[id], opposing = map.strength[target];
  const historical = mode === 'historical' && priority?.earliest && world.time.timestamp >= Date.parse(priority.earliest);
  const traditional = priority?.earliest && world.time.timestamp >= Date.parse(priority.earliest) ? priority.pressure : 0;
  const kind = historical ? priority.aim : interests.claim >= 12 ? 'reconquest' : !interests.continentalReach ? 'commerce' :
    other.government.protector === id ? 'sphere' : interests.weakness >= 10 && plan.traits.ambition > .63 ? 'territory' : 'security';
  const aim = nationalWarAim(world, id, target, kind);
  const strength = interests.continentalReach ? force.land : force.sea * 700;
  const strengthAgainst = interests.continentalReach ? opposing.land : opposing.sea * 700;
  const war = estimateWarDeclaration(world, id, target, aim, strength, strengthAgainst);
  const governmentSupport = Math.max(0, state.government.legitimacy - 48) * .11;
  const access = Math.min(state.distribution?.foodRate ?? 1, state.distribution?.equipmentRate ?? 1);
  const opp = Math.max(1, strengthAgainst);
  const threat = interests.tension + interests.balance * .54;
  const pressure = interests.tension * .57 + traditional * (historical ? 1.02 : .60) +
    interests.claim * .89 + interests.weakness * .57 + (historical ? 9 : 0);
  const military = Math.min(14, strength / opp * 8) + war.feasibility * .43 + plan.traits.aggression * 13 + plan.traits.ambition * 10;
  const warScore = Math.round(pressure + military + governmentSupport - war.cost - war.opposition - war.repetition -
    state.fatigue * .53 - (1 - access) * 28 - plan.traits.caution * 12 -
    (plan.goal === 'survival' ? 26 : plan.goal === 'expansion' ? -6 : 0));
  const dialogue = Math.round(21 + threat * .44 + plan.traits.caution * 16 + interests.supply * 5 +
    plan.crises.bankruptcy * .15 + interests.partners * 3 - interests.claim * .2 - Math.max(0, -pair.opinion - 15) * .15);
  return { ...row, aim, score: warScore, dialogue, threat, strength, strengthAgainst, access, war };
}

export function directStrategicDiplomacy(world, map, onDeclare) {
  const memory = world.relations.nationalAi;
  const mode = world.strategy.mode;
  const profiles = new Map(world.relationRules.priorities.map(row => [pairKey(...row.countries), row]));
  const active = Object.keys(map.strength).filter(id => world.nations.states[id].government.seat);
  for (const id of active) {
    if (!aiControls(world, id, 'diplomacy')) continue;
    const home = world.nations.states[id];
    const plan = nationalPlan(world, id);
    const options = [];
    for (const target of active) {
      if (id === target) continue;
      const pair = bilateral(world, id, target);
      if (!pair) continue;
      const key = id + ':' + target;
      const described = profiles.get(pairKey(id, target));
      const priority = described?.aggressor === id ? described : null;
      if (!described && !map.geography[id][target] && !pair.war && !pair.alliance &&
        !map.goods[id][target] && !pair.balanceAlarm && !memory.borders[key]) continue;
      const interests = assessBilateralInterests(world, map, id, target, memory.borders[key]);
      memory.borders[key] = { border: interests.border, signature: interests.signature, targetArmy: interests.targetArmy };
      memory.tension[key] = { tension: interests.tension, change: interests.change };
      options.push({ target, pair, interests, priority });
    }
    const day = world.relations.day;
    const last = memory.decisions[id];
    if (last && day < last.next || nationalWar(world, id) || !plan) continue;
    const candidates = options.filter(row => row.interests.reachable && !row.pair.war && !row.pair.alliance &&
      !row.pair.protector && (row.priority?.earliest || row.interests.tension >= 22 || row.interests.claim))
      .map(row => proposalFor(world, map, id, row, mode)).sort((a, b) => Math.max(b.score, b.threat) - Math.max(a.score, a.threat));
    const proposal = candidates[0];
    const send = (order, choice, reason) => {
      const choices = proposal ? [{ action: '宣戦', score: proposal.score }, { action: '交渉', score: proposal.dialogue },
        { action: '軍事的抑止・現状維持', score: 62 }] : [{ action: '防衛同盟', score: choice }, { action: '中立', score: 48 }];
      const result = issueAiOrder(world, id, order, { goal: '国家戦略に沿った外交', reason, choices,
        military: proposal ? { own: proposal.strength, opposing: proposal.strengthAgainst, access: proposal.access } : null,
        financial: proposal ? { expectedCost: proposal.war.cost, credit: home.credit } : null,
        diplomatic: proposal ? { target: proposal.target, ...proposal.interests, opposition: proposal.war.opposition } : null,
        fallback: '軍備と外交関係を再評価し、現状を維持する。',
      });
      if (!result.error) {
        memory.decisions[id] = { next: day + (order.type === 'war' ? 56 : 42), latest: order.type, target: order.target, reason };
        if (order.type === 'war' && !result.pending) onDeclare(bilateral(world, id, order.target).war);
      }
      return !result.error;
    };
    const allied = options.find(row => row.priority && !row.priority.earliest && !row.pair.alliance && !row.pair.war &&
      row.pair.opinion >= 24 && home.credit >= 35 && aiControls(world, row.target, 'diplomacy') &&
      (world.military.alliances.get(id)?.size ?? 0) < 3);
    if (allied && send({ type: 'alliance', target: allied.target }, 71, '安定した友好国と防衛協定を結ぶ。')) continue;
    if (!proposal) continue;
    const { target, pair, interests, score, dialogue, access, strength, strengthAgainst } = proposal;
    const outsideTruce = pair.truce === null || pair.truce <= day;
    const favourable = strength >= Math.max(2300, strengthAgainst * (.63 + plan.traits.caution * .17));
    if (outsideTruce && favourable && access >= .57 && home.credit >= 32 && home.fatigue < 42 &&
        plan.crises.capital < 55 && plan.crises.revolution < 74 && score >= Math.max(67, dialogue + 2) &&
        (interests.tension >= 38 || Boolean(proposal.priority?.earliest && world.time.timestamp >= Date.parse(proposal.priority.earliest))) &&
        send({ type: 'war', target, aim: proposal.aim }, score, '外交圧力と戦費を比較し、' + proposal.aim.label + 'を目標に開戦。')) continue;
    if (proposal.threat >= 45 && dialogue >= 60 && pair.opinion < 31 && pair.opinion >= -47 && dialogue >= score &&
        home.account.treasury >= 12000 + (home.budget?.spending ?? 0) * 12 &&
        (pair.lastOutreach === undefined || day - pair.lastOutreach >= 180) &&
        send({ type: 'improve', target }, dialogue, '戦費と交易への損失を避け、緊張を使節交渉で緩和する。')) continue;
    if (proposal.threat >= 45 && (!favourable || plan.traits.balance >= .67 || plan.crises.isolation >= 44) &&
        (world.military.alliances.get(id)?.size ?? 0) < 3) {
      const partner = deterrentPartners(world, map, id, options, target)[0];
      if (partner && partner.pair.opinion >= 24 &&
          send({ type: 'alliance', target: partner.target }, 67, worldCountryName(world, target) + 'との緊張に対し、防衛同盟で抑止する。')) continue;
    }
    memory.decisions[id] = { next: day + 35, latest: 'deter', target,
      reason: '戦費・兵站・外交的反発を比較し現状を維持。', alternatives: { war: score, dialogue }, tension: interests.tension };
  }
}
