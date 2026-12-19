import { activeFormation } from './state-formation.js';
import { nationalProgramme } from './national-programmes.js';
import { HOUR_MS } from './world.js';
import { currentlyBlockades } from './maritime.js';
import { worldDecision, worldCountryName } from './relations.js';

const aiDay = 24 * HOUR_MS;
const aiRange = value => Math.max(0, Math.min(1, value));
export const nationalStrategyNames = {
  survival: '国家の存続と再建', industry: '財政と産業の発展', balance: '勢力均衡と国境防衛',
  expansion: '戦略的な領土拡張', ideology: '革命勢力との対立への対応',
  overseas: '海外権益と通商の維持', prestige: '国家の威信と王朝関係',
};
const crisisNames = {
  capital: '首都の喪失', bankruptcy: '支払い危機', food: '食料不足', fatigue: '戦争疲弊',
  enlistment: '兵力不足', supply: '補給不足', colony: '植民地の騒乱', revolution: '革命と戦後再建',
  isolation: '同盟の喪失', buildup: '近隣の軍備拡張', blockade: '海上封鎖',
};
const nationalTraitDefaults = { aggression: .44, caution: .67, ambition: .36, maritime: .32, trade: .63, discipline: .66,
  reform: .48, counterrevolution: .52, dynasty: .59, balance: .65 };

export function nationalPlan(world, id) {
  return world.relations?.nationalAi?.plans[id];
}

function strategicContext(world, id) {
  return world.nationalContexts?.[id]?.society;
}

export function nationalTraits(world, id) {
  const state = world.nations.states[id];
  const political = world.nationalContexts?.[id]?.politics;
  const revolutionary = ['republic', 'terror', 'directory', 'socialist'].includes(state.regime);
  const coalition = political?.government ?? world.institutions[id]?.coalition ?? [];
  const traits = { ...nationalTraitDefaults, ...world.relationRules.aiProfiles?.[id] };
  const reformist = coalition.includes('popular') || coalition.includes('constitutional');
  traits.reform = aiRange(traits.reform + (reformist ? .12 : 0) + (revolutionary ? .12 : 0) -
    (coalition.includes('aristocrats') && !reformist ? .10 : 0));
  traits.dynasty = aiRange(traits.dynasty - (revolutionary ? .40 : 0));
  traits.counterrevolution = aiRange(traits.counterrevolution - (revolutionary ? .32 : 0));
  const ruler = id === 'fr' && world.history?.people.napoleon?.status === 'ruler';
  traits.aggression = aiRange(traits.aggression + (ruler ? .14 : 0) - aiRange(state.fatigue / 100) * .35);
  traits.caution = aiRange(traits.caution + Math.max(0, 48 - state.credit) / 125);
  return traits;
}

export function newNationalAi() {
  return { plans: {}, borders: {}, tension: {}, decisions: {}, rejected: {} };
}

export function collectAiWorld(world) {
  const provinces = world.military.territory;
  const geography = {};
  const strength = {};
  const goods = {};
  const portIds = {};
  const colonial = {};
  const sovereignty = {};
  for (const id of Object.keys(world.nations.profiles)) {
    if (id === 'rev' || world.military.rebelOwners?.has(id)) continue;
    geography[id] = {};
    strength[id] = { men: 0, land: 0, sea: 0, inbound: 0 };
    goods[id] = {};
    portIds[id] = new Set();
    colonial[id] = [];
    sovereignty[id] = { holdings: 0, controlled: 0, lostTo: {} };
    for (const row of world.nations.states[id].contracts ?? []) {
      if (row.units > 0) goods[id][row.countryId] = (goods[id][row.countryId] ?? 0) + (row.good === 'food' ? 2 : 1);
    }
  }
  for (const area of world.territory) {
    const tenure = sovereignty[area.ownerId];
    if (!tenure) continue;
    tenure.holdings++;
    if (area.ownerId === area.controllerId) tenure.controlled++;
    else tenure.lostTo[area.controllerId] = (tenure.lostTo[area.controllerId] ?? 0) + 1;
    const neighbors = geography[area.ownerId];
    if (world.military.provinces.get(area.id).port) portIds[area.ownerId].add(area.id);
    for (const edge of world.military.neighbors.get(area.id)) {
      const neighbor = provinces.get(edge.to);
      if (edge.kind === 'sea' || neighbor.ownerId === area.ownerId || !geography[neighbor.ownerId]) continue;
      const border = neighbors[neighbor.ownerId] ??= { contacts: 0, frontier: [], boundary: [], original: 0, occupied: 0 };
      border.contacts++;
      border.boundary.push(area.id + '>' + neighbor.id);
      if (!border.frontier.includes(area.id)) border.frontier.push(area.id);
      if (world.nations.provinces[neighbor.id].origin === area.ownerId) border.original++;
      if (neighbor.controllerId === area.ownerId) border.occupied++;
    }
  }
  for (const army of world.military.troops.values()) {
    const country = strength[army.countryId];
    if (!country || !army.soldiers) continue;
    country.men += army.soldiers;
    country.land += army.soldiers * army.morale / 75;
  }
  for (const fleet of world.maritime.fleets) {
    if (!strength[fleet.countryId]) continue;
    strength[fleet.countryId].sea += fleet.ships;
    if (currentlyBlockades(world, fleet)) {
      const defended = strength[provinces.get(fleet.blockadePort)?.controllerId];
      if (defended) defended.inbound++;
    }
  }
  for (const [key, law] of Object.entries(world.colonyRules ?? {})) {
    const owner = provinces.get(law.port)?.ownerId;
    if (colonial[owner] && !world.colonies[key].independent) colonial[owner].push({ key, unrest: world.colonies[key].unrest });
  }
  return { geography, strength, goods, portIds, colonial, sovereignty };
}

function crisisReport(world, id, map, previous) {
  const nation = world.nations.states[id];
  const { government, budget, distribution, account } = nation;
  const society = strategicContext(world, id);
  const [unrest, mobilization] = [...(society?.regions.values() ?? [])].reduce(([regional, organization], row) =>
    [Math.max(regional, row.previousUnrest), Math.max(organization, row.movement.organization)], [0, 0]);
  const population = Math.max(1, account.civilianPopulation);
  const feed = Math.max(1, budget?.civilianFood ?? Math.round(population * .61));
  const foodDays = account.food / feed;
  const starvation = (distribution?.civilianFoodShortage ?? 0) / feed;
  const expected = Math.max(400, population * .039);
  const state = map.strength[id];
  const allies = [...(world.military.alliances.get(id) ?? [])].filter(other => world.nations.states[other].government.seat).sort();
  const lostAllies = previous?.allies?.filter(other => !allies.includes(other)) ?? [];
  const neighbors = Object.keys(map.geography[id]);
  const rearm = Math.max(0, ...neighbors.map(other => {
    const men = map.strength[other]?.men ?? 0;
    const earlier = previous?.nearby?.[other]?.men ?? men;
    return (men - earlier) / Math.max(1800, earlier) * 62;
  }));
  const previousThreat = previous?.crises ?? {};
  const debtPressure = (nation.debt + (budget?.arrearsEnd ?? 0)) / Math.max(100, (budget?.tax ?? 100) * 365);
  const civil = Boolean(society?.civilWar);
  const rebuilt = nation.civilOutcome && world.time.timestamp - nation.civilOutcome.at < 540 * aiDay;
  const needs = {
    capital: government.lostAt !== null || !government.seat ? 100 : 0,
    bankruptcy: ['suspension', 'insolvent'].includes(nation.fiscal.stage) ? 92 :
      (budget?.net ?? 0) < 0 && account.treasury <= Math.max(5000, (budget?.spending ?? 0) * 12) ?
        44 + Math.min(33, debtPressure * 12) : Math.min(49, debtPressure * 13),
    food: Math.min(100, starvation * 134 + (foodDays < 3 ? (3 - foodDays) * 20 : 0) + Math.max(0, nation.market.food - 118) * .5),
    fatigue: nation.fatigue,
    enlistment: state.men < expected ? (1 - state.men / expected) * 71 : 0,
    supply: state.men ? (1 - Math.min(distribution?.foodRate ?? 1, distribution?.equipmentRate ?? 1)) * 100 : 0,
    colony: Math.max(0, ...map.colonial[id].map(row => (row.unrest - 47) * 2)),
    revolution: civil ? 90 : rebuilt ? 69 : Math.max(0, (unrest - 48) * 1.35 + mobilization * .32),
    isolation: Math.max(lostAllies.length ? 72 : 0, (previousThreat.isolation ?? 0) - 2),
    buildup: Math.min(100, Math.max(rearm, (previousThreat.buildup ?? 0) - 3)),
    blockade: Math.min(100, state.inbound * 32 + (state.inbound && starvation > .04 ? 30 : 0)),
  };
  const crises = Object.fromEntries(Object.entries(needs).map(([key, value]) => [key, Math.round(Math.max(0, Math.min(100, value)))]));
  const nearby = Object.fromEntries(neighbors.map(other => [other, { men: map.strength[other].men, power: map.strength[other].land }]));
  return { crises, allies, nearby, foodDays: Math.round(foodDays * 10) / 10, civil, rebuilt: Boolean(rebuilt),
    fiscalStage: nation.fiscal.stage };
}

const formedStrategy = { defense: 'balance', balance: 'balance', institutions: 'industry', overseas: 'overseas', maritime: 'overseas' };

function pickStrategy(world, id, map, facts, traits, previous, formation) {
  const c = facts.crises;
  const state = world.nations.states[id];
  const port = map.portIds[id].size;
  const border = Object.values(map.geography[id]);
  const possibleClaims = border.some(row => row.original > 0 || row.occupied > 0);
  const hostileBorder = Object.keys(map.geography[id]).some(other => (world.relations.pairs[id < other ? id + ':' + other : other + ':' + id]?.opinion ?? 0) < -20);
  const relative = map.strength[id].land / Math.max(1, ...Object.values(facts.nearby).map(row => row.power));
  const strengths = { survival: (Math.max(c.capital, c.bankruptcy, c.food, c.revolution) * .86) + (c.supply + c.fatigue) * .13,
    industry: 19 + traits.discipline * 22 + traits.reform * 15 + traits.trade * 12 - c.bankruptcy * .21,
    balance: 19 + traits.balance * 28 + c.buildup * .29 + c.isolation * .18 + (hostileBorder ? 9 : 0),
    expansion: 8 + traits.ambition * 33 + traits.aggression * 22 + (possibleClaims ? 12 : 0) + Math.min(10, relative * 5) - (c.fatigue + c.supply) * .18,
    ideology: 9 + (['terror', 'directory', 'socialist'].includes(state.regime) ? 21 + traits.reform * 28 : 0) +
      traits.counterrevolution * 22 + (hostileBorder && c.revolution >= 20 ? 10 : 0),
    overseas: port ? 15 + traits.maritime * 32 + traits.trade * 15 + Math.min(17, map.colonial[id].length * 6) *
      traits.maritime + c.blockade * .20 - (border.length > 2 ? (1 - traits.maritime) * 10 : 0) : 0,
    prestige: 16 + traits.dynasty * 33 + (state.credit > 65 ? 7 : 0) + (state.regime === 'empire' ? 13 : 0),
  };
  const day = world.relations.day;
  const emergency = c.capital >= 80 || c.revolution >= 77 || c.food >= 76 || c.bankruptcy >= 78;
  const programme = nationalProgramme(world, id);
  if (programme) strengths[programme.goal] += emergency ? 3 : 17;
  if (formation) strengths[formedStrategy[formation.priority]] += emergency ? 3 : 14;
  if (!emergency && previous?.horizon?.until > day) strengths[previous.horizon.goal] += 8;
  if (emergency) strengths.survival += 40;
  const sorted = Object.entries(strengths).map(([goal, score]) => ({ goal, score: Math.round(score) })).sort((a, b) => b.score - a.score);
  if (previous && day < previous.review && (!emergency || previous.goal === 'survival')) return { goal: previous.goal, review: previous.review, ranked: sorted };
  let choice = sorted[0];
  if (previous && choice.goal !== previous.goal && (!emergency || choice.goal !== 'survival')) {
    const past = sorted.find(row => row.goal === previous.goal);
    const stillRecovering = past.goal === 'survival' && Math.max(c.food, c.bankruptcy, c.revolution) > 42;
    if (stillRecovering || previous.until > day && choice.score < past.score + 20) choice = past;
  }
  return { goal: choice.goal, review: day + 84, ranked: sorted };
}

function annualProgramme(goal, facts, traits, state, forces, day) {
  const lead = {
    survival: ['farm', 'warehouse', 'road'], industry: ['weaving', 'mine', 'road'],
    balance: ['warehouse', 'road', 'barracks'], expansion: ['barracks', 'warehouse', 'arsenal'],
    ideology: ['academy', 'farm', 'warehouse'], overseas: ['woods', 'warehouse', 'road'], prestige: ['academy', 'road', 'weaving'],
  };
  const research = { survival: ['finance', 'agriculture'], industry: ['industry', 'finance'], balance: ['army', 'education'],
    expansion: ['army', 'administration'], ideology: ['administration', 'education'],
    overseas: ['navy', 'industry'], prestige: ['education', 'administration'] };
  const population = state.account.civilianPopulation;
  const armyFloor = goal === 'balance' || goal === 'expansion' ? .059 + traits.aggression * .024 :
    goal === 'survival' ? .026 : .041 + traits.aggression * .018;
  return {
    until: day + 365, reserveDays: goal === 'survival' ? 16 : Math.round(19 + traits.discipline * 15),
    imports: goal === 'overseas' ? .27 : goal === 'survival' ? .20 : .19 + traits.trade * .055,
    grainReserve: facts.rebuilt || facts.crises.food >= 43 ? 9 : goal === 'overseas' ? 6 : 4,
    armyTarget: Math.max(Math.min(forces.men, 1000), Math.round(population * armyFloor / 100) * 100),
    navalTarget: goal === 'overseas' ? Math.round(5 + traits.maritime * 11) : Math.round(traits.maritime * 5),
    construction: lead[goal], research: research[goal],
    expenditure: goal === 'survival' ? { court: 50, relief: 125 } : goal === 'overseas' ?
      { navy: 125, colonial: 125, works: 100 } : goal === 'expansion' ?
        { army: 125, research: 100 } : goal === 'industry' ? { works: 125, research: 125 } :
          goal === 'ideology' ? { education: 125, relief: 100 } : goal === 'balance' ? { army: 100, works: 100 } : { court: 100, education: 125 },
  };
}

export function refreshNationalAi(world) {
  const ai = world.relations.nationalAi ??= newNationalAi();
  for (const [key, row] of Object.entries(ai.rejected)) if (row.until + 90 * aiDay < world.time.timestamp) delete ai.rejected[key];
  const map = collectAiWorld(world);
  const day = world.relations.day;
  for (const id of Object.keys(map.strength)) {
    const nation = world.nations.states[id];
    if (!nation.government.seat && !ai.plans[id]) continue;
    const prior = ai.plans[id];
    const traits = nationalTraits(world, id);
    const facts = crisisReport(world, id, map, prior);
    const formation = activeFormation(world, id);
    const commitment = formation?.id ?? nationalProgramme(world, id)?.id ?? null;
    const selected = pickStrategy(world, id, map, facts, traits,
      formation && prior?.commitment !== commitment ? null : prior, formation);
    const changed = !prior || selected.goal !== prior.goal || (prior.commitment ?? null) !== commitment;
    const since = changed ? day : prior.since;
    const policy = changed || prior.policy.until <= day ? annualProgramme(selected.goal, facts, traits, nation, map.strength[id], day) : prior.policy;
    const horizon = prior?.horizon?.until > day && (prior.commitment ?? null) === commitment ? prior.horizon :
      { goal: selected.ranked.find(row => row.goal !== 'survival').goal, since: day, until: day + 5 * 365 };
    const plan = { ...facts, traits, ...selected, commitment, since, until: changed ? day + 2 * 365 : prior.until, policy, horizon,
      priority: Object.entries(facts.crises).filter(([, value]) => value >= 44).sort((a, b) => b[1] - a[1]).slice(0, 3)
        .map(([key, level]) => ({ key, level, reason: crisisNames[key] })) };
    ai.plans[id] = plan;
    if (changed) worldDecision(world, 'national-strategy', [id], worldCountryName(world, id) + 'が「' +
      nationalStrategyNames[plan.goal] + '」を採択。' + plan.priority.map(row => row.reason).join('・') +
      (plan.priority.length ? 'に対応。' : '国力と外交上の利害に基づく。'));
  }
  return map;
}

export function strategicReserve(world, id, spending, fallback) {
  const programme = nationalPlan(world, id)?.policy;
  return spending * (programme?.reserveDays ?? fallback);
}
