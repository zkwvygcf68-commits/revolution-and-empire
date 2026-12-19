import { formationDefense } from './state-formation.js';
import { bilateral, pairKey, worldCountryName } from './relations.js';
import { estimateWarDeclaration, nationalWarAim } from './war-aims.js';
import { nationalPlan } from './national-ai.js';
import { aiControls, issueAiOrder } from './governance.js';
import { nationalWar } from './nations.js';
import { containmentPact } from './diplomatic-accords.js';
import { tradeConnections } from './maritime.js';
import { previewMarch, supplyAt } from './military.js';
import { HOUR_MS } from './world.js';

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
  const continentalReach = Boolean(near?.frontier.some(id => world.military.territory.get(id).controllerId === actor));
  const coastalReach = map.portIds[actor].size > 0 && map.portIds[target].size > 0 &&
    (tradeConnections(world, actor).get(target)?.some(route => route.mode === 'sea') ?? false);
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
    other.government.protector === id ? 'sphere' : interests.regime >= 12 && plan.goal === 'ideology' && !ideologyOf(state) ? 'counterrevolution' :
      interests.weakness >= 10 && plan.traits.ambition > .63 ? 'territory' : 'security';
  const aim = nationalWarAim(world, id, target, kind);
  const strength = interests.continentalReach ? force.land : force.sea * 700;
  const strengthAgainst = interests.continentalReach ? opposing.land : opposing.sea * 700;
  const war = estimateWarDeclaration(world, id, target, aim, strength, strengthAgainst);
  const governmentSupport = Math.max(0, state.government.legitimacy - 48) * .11;
  const access = interests.continentalReach ? Math.min(state.distribution?.foodRate ?? 1, state.distribution?.equipmentRate ?? 1) :
    Math.min(1, force.sea / Math.max(1, force.inbound + 2));
  const opp = Math.max(1, strengthAgainst);
  const threat = interests.tension + interests.balance * .54;
  const pressure = interests.tension * .57 + traditional * (historical ? 1.02 : .60) +
    interests.claim * .89 + interests.weakness * .57 + (historical ? 9 : 0);
  const military = Math.min(14, strength / opp * 8) + war.feasibility * .43 + plan.traits.aggression * 13 + plan.traits.ambition * 10;
  const warScore = Math.round(pressure + military + governmentSupport - war.cost - war.opposition - war.repetition -
    state.fatigue * .53 - (1 - access) * 28 - plan.traits.caution * 12 -
    (plan.goal === 'survival' ? 26 : plan.goal === 'expansion' ? -6 : 0) +
    (plan.horizon?.goal === 'overseas' && aim.kind === 'commerce' || plan.horizon?.goal === 'expansion' && aim.provinceId ? 5 : 0));
  const dialogue = Math.round(21 + threat * .44 + plan.traits.caution * 16 + interests.supply * 5 +
    plan.crises.bankruptcy * .15 + interests.partners * 3 - interests.claim * .2 - Math.max(0, -pair.opinion - 15) * .15);
  return { ...row, aim, score: warScore, dialogue, threat, strength, strengthAgainst, access, war };
}

export function assessOpeningFront(world, country, provinceId) {
  const { military } = world;
  const assembly = military.neighbors.get(provinceId).filter(edge => edge.kind !== 'sea' &&
    military.territory.get(edge.to).controllerId === country).map(edge => edge.to);
  const troops = [...military.troops.values()].filter(army => army.countryId === country && army.soldiers >= 900 &&
    !army.battleId && !army.embarked && army.morale >= 54).sort((a, b) => b.soldiers - a.soldiers).slice(0, 5);
  let preparation = assembly[0] ?? null;
  for (const site of assembly) for (const army of troops) {
    const march = army.provinceId === site ? { hours: 0 } : previewMarch(world, army.id, site, HOUR_MS);
    if (march.error || march.hours > 720 || march.legs?.some(edge => military.territory.get(edge.to).controllerId !== country)) continue;
    preparation = site;
    const supply = supplyAt(world, { ...army, provinceId: site }).level;
    if (supply >= (march.hours > 330 ? 49 : 32)) return { ready: true, site, hours: march.hours, supply };
  }
  return { ready: false, site: preparation };
}

export function directStrategicDiplomacy(world, map, onDeclare) {
  const memory = world.relations.nationalAi;
  const mode = world.strategy.mode;
  const profiles = new Map(world.relationRules.priorities.map(row => [pairKey(...row.countries), row]));
  const active = Object.keys(map.strength).filter(id => world.nations.states[id].government.seat);
  const day = world.relations.day;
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
    const last = memory.decisions[id];
    if (last && day < last.next || nationalWar(world, id) || !plan) continue;
    const candidates = options.filter(row => row.interests.reachable && !row.pair.war && !row.pair.alliance && !formationDefense(world, id, row.target) &&
      !row.pair.protector && (row.priority?.earliest || row.interests.tension >= 22 || row.interests.claim))
      .map(row => proposalFor(world, map, id, row, mode)).sort((a, b) => Math.max(b.score, b.threat) - Math.max(a.score, a.threat));
    const canFight = row => {
      const { pair, interests, strength, strengthAgainst, score, dialogue, access, priority } = row;
      const borderRisk = interests.continentalReach ? 2300 : 1400;
      return (pair.truce === null || pair.truce <= day) && !(pair.nonAggressionUntil > day) &&
        strength >= Math.max(borderRisk, strengthAgainst * (.63 + plan.traits.caution * .17)) && access >= .57 &&
        home.credit >= 32 && home.fatigue < 42 && plan.crises.capital < 55 && plan.crises.revolution < 74 &&
        score >= Math.max(67, dialogue + 2) && (interests.tension >= 38 || Boolean(priority?.earliest && world.time.timestamp >= Date.parse(priority.earliest)));
    };
    const eligible = candidates.filter(canFight).map(row => ({ ...row,
      opening: row.interests.continentalReach && row.aim.provinceId && row.aim.kind !== 'colony' ?
        assessOpeningFront(world, id, row.aim.provinceId) : { ready: true } }));
    const preparation = eligible.find(row => !row.opening.ready && row.opening.site)?.opening.site ?? null;
    const wars = eligible.filter(row => row.opening.ready).sort((a, b) => (b.score - b.dialogue) - (a.score - a.dialogue) || b.score - a.score);
    const proposal = wars[0] ?? candidates[0];
    const send = (order, choice, reason) => {
      const choices = proposal ? [{ action: '宣戦', score: proposal.score }, { action: '交渉', score: proposal.dialogue },
        { action: '軍事的抑止・現状維持', score: 62 }] : [{ action: '防衛同盟', score: choice }, { action: '中立', score: 48 }];
      const result = issueAiOrder(world, id, order, { goal: '国家戦略に沿った外交', reason, choices,
        military: proposal ? { own: proposal.strength, opposing: proposal.strengthAgainst, access: proposal.access, opening: proposal.opening } : null,
        financial: proposal ? { expectedCost: proposal.war.cost, credit: home.credit } : null,
        diplomatic: proposal ? { target: proposal.target, ...proposal.interests, opposition: proposal.war.opposition } : null,
        fallback: '軍備と外交関係を再評価し、現状を維持する。',
      });
      if (!result.error) {
        memory.decisions[id] = { next: day + (order.type === 'war' ? 56 : 42), latest: order.type, target: order.target, reason,
          ...(preparation && order.type !== 'war' ? { preparation } : {}) };
        if (order.type === 'war' && !result.pending) onDeclare(bilateral(world, id, order.target).war);
      }
      return !result.error;
    };
    const allied = options.find(row => row.priority && !row.priority.earliest && !row.pair.alliance && !row.pair.war &&
      row.pair.opinion >= 24 && home.credit >= 35 && aiControls(world, row.target, 'diplomacy') &&
      (world.military.alliances.get(id)?.size ?? 0) < 3);
    if (allied && send({ type: 'alliance', target: allied.target }, 71, '安定した友好国と防衛協定を結ぶ。')) continue;
    if (wars.length && send({ type: 'war', target: proposal.target, aim: proposal.aim }, proposal.score,
      '補給と相手の戦力、条約、戦費を比較し、' + proposal.aim.label + 'を目標に開戦。')) continue;
    const trade = options.filter(row => (map.goods[id][row.target] ?? 0) >= 1 && row.pair.opinion >= 24 && !row.pair.war &&
      !(row.pair.tradeAccordUntil > day) && aiControls(world, row.target, 'diplomacy')).sort((a, b) => b.pair.opinion - a.pair.opinion)[0];
    if (trade && home.account.treasury >= (home.budget?.spending ?? 0) * 2 &&
        send({ type: 'commercial-agreement', target: trade.target }, 64, '継続して仕入れている相手と通商協定を結び、調達費を抑える。')) continue;
    if (!proposal) continue;
    const { target, pair, score, dialogue, access, strength, strengthAgainst } = proposal;
    const favourable = access >= .57 && strength >= Math.max(2300, strengthAgainst * (.63 + plan.traits.caution * .17));
    if (proposal.threat >= 36 && dialogue >= score && pair.opinion >= 8 && pair.opinion < 24 && !(pair.nonAggressionUntil > day) &&
        aiControls(world, target, 'diplomacy') && send({ type: 'non-aggression', target }, dialogue, '境界の緊張を相互の不可侵協定で抑える。')) continue;
    if (proposal.threat >= 45 && dialogue >= 60 && pair.opinion < 31 && pair.opinion >= -47 && dialogue >= score &&
        home.account.treasury >= 12000 + (home.budget?.spending ?? 0) * 12 &&
        (pair.lastOutreach === undefined || day - pair.lastOutreach >= 180) &&
        send({ type: 'improve', target }, dialogue, '戦費と交易への損失を避け、緊張を使節交渉で緩和する。')) continue;
    if (proposal.threat >= 45 && (!favourable || plan.traits.balance >= .67 || plan.crises.isolation >= 44) &&
        (world.military.alliances.get(id)?.size ?? 0) < 3) {
      const pact = containmentPact(world, target);
      const partner = options.filter(row => row.target !== target && aiControls(world, row.target, 'diplomacy') &&
        row.pair.opinion >= 16 && !row.pair.war && (!pact?.members.includes(id) || !pact.members.includes(row.target)) &&
        (memory.tension[row.target + ':' + target]?.tension >= 46 || (bilateral(world, row.target, target)?.balanceAlarm ?? 0) >= 18))
        .sort((a, b) => b.pair.opinion - a.pair.opinion)[0];
      if (partner && send({ type: 'containment', target, partner: partner.target }, 68,
        worldCountryName(world, target) + 'から共通の脅威を受ける国と共同防衛を約束する。')) continue;
      const ally = deterrentPartners(world, map, id, options, target)[0];
      if (ally && ally.pair.opinion >= 24 &&
          send({ type: 'alliance', target: ally.target }, 67, worldCountryName(world, target) + 'との緊張に対し、防衛同盟で抑止する。')) continue;
    }
    memory.decisions[id] = { next: day + 35, latest: 'deter', target,
      reason: preparation ? '要求する州まで軍を支えられる集結地がなく、道路と補給拠点を準備する。' : '戦費・兵站・外交的反発を比較し現状を維持。',
      alternatives: { war: score, dialogue }, tension: proposal.interests.tension, ...(preparation ? { preparation } : {}) };
  }
}
