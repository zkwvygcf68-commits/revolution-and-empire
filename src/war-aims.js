import { formationClaimsProvince, formationDefense } from './state-formation.js';
import { currentlyBlockades } from './maritime.js';
import { HOUR_MS } from './world.js';
import { containmentPact } from './diplomatic-accords.js';

const warDay = 24 * HOUR_MS;
export const warAimNames = {
  territory: '国境の変更', reconquest: '領土奪回', release: '国家解放', independence: '独立の保障',
  unification: '領土統合', regime: '政体変更', succession: '王朝上の権利', sphere: '勢力圏の確保',
  colony: '海外領土の獲得', commerce: '通商権', indemnity: '賠償', security: '軍事的脅威の排除',
  defense: '同盟国の防衛', revolution: '革命の拡大', port: '港湾の獲得', subject: '保護国化', restore: '王政復古',
  charter: '占領地に新国家を設立', counterrevolution: '革命政権の封じ込め',
};

export const regimeWarTerms = ['constitutional', 'republic', 'royal'];
const warPair = (world, a, b) => world.relations.pairs[a < b ? a + ':' + b : b + ':' + a];
const warProvinceName = (world, id) => world.military.provinces.get(id)?.name ?? id;

export function warProvinceValue(world, area) {
  const province = world.military.provinces.get(area.id);
  const capital = world.nations.states[area.ownerId]?.government.capital === area.id;
  return 4 + (province.port ? 3 : 0) + 2 * (world.land?.forts[area.id] ?? 0) + (capital ? 18 : 0);
}

export function warAimOptions(world, actor, target) {
  const opponent = world.nations.states[target], state = world.nations.states[actor];
  if (!opponent?.government.seat || !state?.government.seat || actor === target) return [];
  const own = world.territory.filter(area => area.ownerId === actor);
  const holdings = world.territory.filter(area => area.ownerId === target);
  const ownIds = new Set(own.map(area => area.id));
  const capital = opponent.government.capital;
  const border = area => world.military.neighbors.get(area.id).some(edge => edge.kind !== 'sea' && ownIds.has(edge.to));
  const bounds = holdings.filter(area => area.id !== capital && border(area)).sort((a, b) =>
    warProvinceValue(world, b) - warProvinceValue(world, a) || a.id.localeCompare(b.id));
  const options = [{ kind: 'security' }, { kind: 'indemnity' }];
  for (const area of bounds) {
    options.push({ kind: 'territory', provinceId: area.id });
    if (world.military.provinces.get(area.id).port) options.push({ kind: 'port', provinceId: area.id });
    if (world.governance?.shared) options.push({ kind: 'charter', provinceId: area.id });
  }
  for (const area of holdings) {
    const origin = world.nations.provinces[area.id].origin;
    if (origin === actor) options.push({ kind: 'reconquest', provinceId: area.id });
    if (origin === actor || area.id !== capital && border(area) && formationClaimsProvince(world, actor, area.id)) {
      options.push({ kind: 'unification', provinceId: area.id });
    }
    if (origin !== actor && origin !== target && world.nations.states[origin]) {
      options.push({ kind: 'release', provinceId: area.id, beneficiary: origin });
    }
  }
  const colonialHoldings = new Set(Object.values(world.colonyRules ?? {}).flatMap(row => row.provinces ?? []));
  const naval = world.maritime?.fleets.some(fleet => fleet.countryId === actor && fleet.ships > 0);
  if (naval && holdings.some(area => world.military.provinces.get(area.id).port)) options.push({ kind: 'commerce' });
  if (naval) for (const area of holdings) {
    if (colonialHoldings.has(area.id)) {
      if (area.id !== capital) options.push({ kind: 'colony', provinceId: area.id });
      if (area.id !== capital && world.military.provinces.get(area.id).port && !bounds.includes(area)) {
        options.push({ kind: 'port', provinceId: area.id });
      }
    }
  }
  options.push({ kind: 'sphere' });
  if (!state.government.protector && !opponent.government.protector) options.push({ kind: 'subject' });
  if (state.government.protector === target) options.push({ kind: 'independence' });
  if (opponent.regime !== 'constitutional') options.push({ kind: 'regime', regime: 'constitutional' });
  if (state.regime === 'republic' && opponent.regime !== 'republic') options.push({ kind: 'revolution', regime: 'republic' });
  if (['royal', 'constitutional', 'westminster'].includes(state.regime) && ['republic', 'terror', 'directory', 'consulate', 'empire'].includes(opponent.regime)) {
    options.push({ kind: 'counterrevolution', regime: 'constitutional' });
    if (target === 'fr') options.push({ kind: 'restore' });
  }
  if (opponent.regime === 'royal' || opponent.regime === 'constitutional') options.push({ kind: 'succession' });
  return options.map(aim => ({ ...aim, label: warAimNames[aim.kind] + (aim.provinceId ? '・' + warProvinceName(world, aim.provinceId) : '') }));
}

const aimKey = aim => [aim?.kind, aim?.provinceId, aim?.beneficiary, aim?.regime].join(':');

export function nationalWarAim(world, actor, target, kind) {
  const options = warAimOptions(world, actor, target);
  return options.find(aim => aim.kind === kind) ?? options[0] ?? { kind: 'security', label: warAimNames.security };
}

export function openingWarAims(world, actor, target, order) {
  const requested = order.aim;
  const type = order.defensiveJoin ? 'defense' : 'security';
  const attacker = requested ? warAimOptions(world, actor, target).find(aim => aimKey(aim) === aimKey(requested)) :
    { kind: type, label: warAimNames[type] };
  if (!attacker) return null;
  return { [actor]: attacker, [target]: { kind: 'defense', label: warAimNames.defense } };
}

export function estimateWarDeclaration(world, actor, target, aim, ownStrength, opposingStrength) {
  const state = world.nations.states[actor];
  const opponent = world.nations.states[target];
  const arms = (state.distribution?.foodRate ?? 1) * (state.distribution?.equipmentRate ?? 1);
  const strength = ownStrength / Math.max(4000, opposingStrength);
  const budget = state.budget;
  const upkeep = Math.round((budget?.upkeep ?? ownStrength * .11) * .3 + (budget?.navalUpkeep ?? 0) * .15 + ownStrength * .02);
  const interest = budget?.interest ?? state.debt * (state.fiscal?.coupons ?? 60) / 365000;
  const exposure = (interest + upkeep + Math.max(0, -(state.fiscal?.primaryBalance ?? budget?.net ?? 0))) /
    Math.max(100, budget?.revenue ?? 1000);
  const cost = Math.min(26, exposure * 12);
  const treaty = warPair(world, actor, target);
  const pact = containmentPact(world, actor);
  const allies = new Set(world.military.alliances.get(target) ?? []);
  if (world.statehood?.formations) {
    for (const id of Object.keys(world.nations.profiles)) if (formationDefense(world, id, target)) allies.add(id);
  }
  if (pact?.members.includes(target)) for (const member of pact.members) if (member !== target) allies.add(member);
  const opposition = Math.min(31, (treaty.balanceAlarm ?? 0) * .36 +
    (['sphere', 'subject', 'charter', 'revolution', 'counterrevolution', 'regime', 'restore', 'succession'].includes(aim.kind) ? 8 : 2) + allies.size * 4);
  const feasibility = Math.min(25, strength * arms * 13 + (!opponent.government.seat ? 5 : 0));
  const memory = (treaty.memory ?? []).filter(entry => entry.aggressor === actor && aimKey(entry.aim) === aimKey(aim) &&
    world.time.timestamp - entry.endedAt < 8 * 365 * warDay);
  const repetition = memory.reduce((score, entry) => score + (entry.white ? 18 : entry.fulfilled ? 17 : 12) *
    (1 - (world.time.timestamp - entry.endedAt) / (8 * 365 * warDay)), 0);
  return { cost, opposition, feasibility, repetition, upkeep, strength, arms };
}

export function recordTreatyBattle(world, battle) {
  if (!world.relations || !battle.countries) return;
  const [a, b] = battle.countries;
  const war = warPair(world, a, b)?.war;
  if (!war) return;
  war.field ??= {};
  for (const [index, id] of battle.countries.entries()) {
    const side = index === 0 ? 'player' : 'enemy';
    const record = war.field[id] ??= { victories: 0, defeats: 0, losses: 0 };
    if (battle.winner === side) record.victories++;
    else if (battle.winner) record.defeats++;
    record.losses += battle.losses[side] + battle.surrendered[side];
  }
}

export function recordTreatyNavalLoss(world, a, b, losses) {
  if (!world.relations) return;
  const war = warPair(world, a, b)?.war;
  if (!war) return;
  war.navalLosses ??= {};
  for (const [index, id] of [a, b].entries()) if (losses[index]) war.navalLosses[id] = (war.navalLosses[id] ?? 0) + 1;
}

export function recordWarExpenditure(world) {
  const active = new Map();
  for (const { war, countries } of Object.values(world.relations.pairs)) {
    if (!war) continue;
    for (const id of countries) {
      if (!active.has(id)) active.set(id, []);
      active.get(id).push(war);
    }
  }
  for (const [id, wars] of active) {
    const budget = world.nations.states[id].budget;
    if (!budget) continue;
    const cost = Math.round(budget.settled?.army?.paid ?? budget.upkeep ?? 0) +
      Math.round(budget.settled?.navy?.paid ?? budget.navalUpkeep ?? 0);
    const base = Math.floor(cost / wars.length);
    for (const [index, war] of wars.entries()) {
      war.expenditure ??= {};
      war.expenditure[id] = (war.expenditure[id] ?? 0) + base + Number(index < cost % wars.length);
    }
  }
}

// Current control is recomputed for the negotiations; battle losses belong to the war that incurred them.
export function assessTreatySide(world, pairs, id, controls, groupSince) {
  const state = world.nations.states[id];
  const enemies = new Set(pairs.filter(pair => pair.countries.includes(id)).map(pair => pair.countries.find(other => other !== id)));
  const own = controls.get(id) ?? [];
  const lost = own.filter(area => enemies.has(area.controllerId));
  const claims = [...enemies].flatMap(enemy => (controls.get(enemy) ?? []).filter(area => area.controllerId === id));
  const occupation = lost.reduce((sum, area) => sum + warProvinceValue(world, area), 0);
  const controlled = claims.reduce((sum, area) => sum + warProvinceValue(world, area), 0);
  const occupied = Math.min(65, Math.round(occupation * 95 / Math.max(1, own.reduce((sum, area) => sum + warProvinceValue(world, area), 0))));
  const capitalLost = lost.some(area => area.id === state.government.capital);
  const blockaded = new Set(world.maritime?.fleets.filter(fleet => enemies.has(fleet.countryId) && currentlyBlockades(world, fleet) && world.military.territory.get(fleet.blockadePort)?.controllerId === id)
    .map(fleet => fleet.blockadePort)).size;
  const records = pairs.map(pair => pair.war.field?.[id]).filter(Boolean);
  const battles = records.reduce((sum, row) => sum + row.victories - row.defeats, 0);
  const losses = records.reduce((sum, row) => sum + row.losses, 0);
  const navalLosses = pairs.reduce((total, pair) => total + (pair.war.navalLosses?.[id] ?? 0), 0);
  const expenditure = pairs.reduce((total, pair) => total + (pair.war.expenditure?.[id] ?? 0), 0);
  const soldiers = [...world.military.troops.values()].filter(army => army.countryId === id).reduce((total, army) => total + army.soldiers, 0);
  const age = Math.floor((world.time.timestamp - groupSince) / warDay);
  const fatigue = Math.round(state.fatigue);
  const life = state.budget?.life ?? 82;
  const legitimacy = state.government.legitimacy;
  const support = Math.round(Math.max(0, Math.min(100, 65 + ((state.budget?.life ?? 75) - 65) * .45 +
    (legitimacy - 50) * .25 - fatigue * .6 - occupied * .5 + Math.min(12, battles * 2))));
  const fiscal = state.budget ? Math.min(30, Math.max(0, -(state.budget.net ?? 0)) / Math.max(1, state.budget.revenue) * 20 +
    (state.budget.interest ?? 0) / Math.max(1, state.budget.revenue) * 16 +
    Math.max(0, 45 - state.credit) * .25 + expenditure / Math.max(1, state.budget.revenue * 365) * 7) : 0;
  const pressure = Math.round(fatigue * .64 + occupied + (capitalLost ? 32 : 0) + fiscal + Math.max(0, 65 - support) * .26 +
    Math.min(12, Math.floor(age / 72)) + Math.min(18, losses * 65 / Math.max(3000, losses + soldiers)) +
    Math.max(-10, Math.min(12, -battles * 2)) + blockaded * 4 + Math.min(12, navalLosses * 2) - Math.min(16, controlled / 4) +
    Math.max(0, 60 - life) * .1);
  return { id, pressure, fatigue, occupied, capitalLost, age, occupation, controlled, blockaded, battles, losses, navalLosses, expenditure, soldiers, fiscal, support,
    contribution: Math.max(0, controlled + Math.max(0, battles) * 5 + Math.min(20, losses / 250)) };
}

export function aimFulfilled(aim, id, opponent, clauses) {
  if (!aim) return false;
  const transfer = clauses.some(row => row.kind === 'cession' && row.to === id && row.from === opponent && row.provinceId === aim.provinceId);
  const treaty = (...kinds) => clauses.some(row => kinds.includes(row.kind) && row.from === opponent && row.to === id);
  if (['territory', 'reconquest', 'unification', 'colony', 'port'].includes(aim.kind)) return transfer || treaty('annex');
  if (aim.kind === 'charter') return clauses.some(row => row.kind === 'charter' && row.from === opponent &&
    row.to === id && row.provinceId === aim.provinceId);
  if (aim.kind === 'release') return clauses.some(row => row.kind === 'release' && row.from === opponent &&
    row.to === aim.beneficiary && row.provinceId === aim.provinceId);
  if (aim.kind === 'defense') return !clauses.some(row => row.from === id && ['cession', 'annex', 'release', 'subject', 'sphere', 'regime', 'restore', 'succession'].includes(row.kind));
  if (aim.kind === 'security') return treaty('arms-limit', 'guarantee', 'subject', 'sphere');
  if (aim.kind === 'independence') return treaty('renounce');
  if (['regime', 'revolution', 'counterrevolution'].includes(aim.kind)) return clauses.some(row => row.from === opponent && row.to === id &&
    (row.kind === 'regime' && row.regime === aim.regime || row.kind === 'restore' && aim.regime === 'constitutional'));
  return treaty(aim.kind);
}

export function treatyRecruitmentRoom(world, country) {
  const limits = world.nations?.states[country]?.militaryLimits;
  const active = limits?.filter(row => row.until > world.time.timestamp) ?? [];
  if (!active.length) return Infinity;
  const ceiling = Math.min(...active.map(row => row.ceiling));
  let strength = 0;
  for (const army of world.military.troops.values()) if (army.countryId === country) strength += army.soldiers;
  const jobs = world.nationalContexts?.[country]?.formation.jobs ??
    (country === world.military.playerCountryId ? world.formation?.jobs : null);
  for (const job of jobs?.values() ?? []) if (job.completedAt === null) strength += job.amount;
  return Math.max(0, ceiling - strength);
}
