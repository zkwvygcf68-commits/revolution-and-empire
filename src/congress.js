import { mergeFiscalObligations } from './finance.js';
import { HOUR_MS } from './world.js';
import { bilateral, bilateralBattle, clearBilateralMarches, settleWarPair, synchronizeRelations, worldCountryName, worldDecision } from './relations.js';
import { nationalAccount } from './nations.js';
import { shiftProvincePopulation } from './population.js';
import { applyTreatyUnrest } from './society.js';
import { transitionNationalPolitics } from './politics.js';

const congressDay = 24 * HOUR_MS;
const conflictOf = war => war.conflictId ?? war.id;

export function congressWars(world) {
  const conflicts = new Map();
  if (!world.relations) return conflicts;
  for (const pair of Object.values(world.relations.pairs)) {
    const war = pair.war;
    if (!war) continue;
    const id = conflictOf(war);
    const group = conflicts.get(id) ?? { id, camps: [new Set(), new Set()], pairs: [], since: war.since };
    const side = war.attackCamp ?? 0;
    group.camps[side].add(war.attacker);
    group.camps[1 - side].add(war.defender);
    group.pairs.push(pair);
    group.since = Math.min(group.since, war.since);
    conflicts.set(id, group);
  }
  return conflicts;
}

export function joinWarConference(world, actor, { warId, defender }) {
  const group = congressWars(world).get(warId);
  const root = group?.pairs.find(pair => pair.war.id === warId);
  const war = root?.war;
  if (!war || !world.nations.states[actor]?.government.seat || (defender && defender !== war.defender) ||
      group.camps.some(camp => camp.has(actor))) return { error: '参加できる防衛戦争を選んでください。' };
  const tie = bilateral(world, actor, war.defender);
  if (!tie?.alliance && !tie?.guarantees?.includes(actor) && tie?.protector !== actor) {
    return { error: '防衛同盟、独立保障または保護条約が必要です。' };
  }
  if (world.time.timestamp - war.since > 90 * congressDay) return { error: '参戦要請の期限を過ぎています。' };
  for (const enemy of group.camps[war.attackCamp ?? 0]) {
    const row = bilateral(world, actor, enemy);
    if (!row || row.alliance || row.protector || row.war || (row.truce ?? -Infinity) > world.relations.day ||
        world.nations.states[enemy].government.status === 'annexed') {
      return { error: '対立する同盟、交戦または停戦があるため参戦できません。' };
    }
  }
  return { targets: [...group.camps[war.attackCamp ?? 0]], conflictId: warId, attackCamp: 1 - (war.attackCamp ?? 0), type: 'war',
    reason: worldCountryName(world, war.defender) + 'との防衛協定に基づき参戦。' };
}

function congressWarView(world, group, actor) {
  const camps = group.camps.map(set => [...set]);
  const side = camps.findIndex(camp => camp.includes(actor));
  const root = group.pairs.find(pair => pair.war.id === group.id);
  if (side < 0) {
    const check = joinWarConference(world, actor, { warId: group.id });
    return check.error ? null : { id: group.id, camps, invitation: root.war.defender };
  }
  const opponents = camps[1 - side];
  const disputed = world.territory.filter(area =>
    area.ownerId !== area.controllerId && group.pairs.includes(bilateral(world, area.ownerId, area.controllerId)));
  return { id: group.id, camps, opponents, territory: disputed.map(area => ({
    ...area, origin: world.nations.provinces[area.id].origin,
  })) };
}

export function congressView(world) {
  if (!world.relations) return undefined;
  const player = world.military.playerCountryId;
  return [...congressWars(world).values()].map(group => congressWarView(world, group, player)).filter(Boolean);
}

function peacePreference(world, group, id) {
  const state = world.nations.states[id];
  const side = group.camps.findIndex(camp => camp.has(id));
  const enemies = group.camps[1 - side];
  const holdings = world.territory.filter(area => area.ownerId === id);
  const lost = holdings.filter(area => enemies.has(area.controllerId) && group.pairs.includes(bilateral(world, id, area.controllerId)));
  const gains = world.territory.filter(area => area.controllerId === id && enemies.has(area.ownerId) &&
    group.pairs.includes(bilateral(world, id, area.ownerId))).length;
  const age = Math.floor((world.time.timestamp - group.since) / congressDay);
  const occupied = Math.round(85 * lost.length / Math.max(1, holdings.length));
  const capitalLost = lost.some(area => area.id === state.government.capital);
  const fatigue = Math.round(state.fatigue);
  const pressure = Math.floor(age / 40) + fatigue + occupied + (capitalLost ? 35 : 0) +
    Math.max(0, Math.floor((45 - state.credit) / 2)) - gains * 5;
  return { id, pressure, fatigue, occupied, age, capitalLost };
}

function aggregateTerms(world, group, clauses) {
  const countries = new Set(group.camps.flatMap(camp => [...camp]));
  const holdings = new Map();
  const money = new Map();
  const regimes = new Map();
  const annexed = new Map();
  const subjects = new Map();
  const score = Object.fromEntries([...countries].map(id => [id, 14]));
  const opposed = (from, to) => group.pairs.includes(bilateral(world, from, to));
  const reject = error => ({ error });
  const nominate = (area, to) => {
    holdings.set(area.id, { area, from: area.ownerId, to });
    score[area.ownerId] += world.nations.states[area.ownerId].government.capital === area.id ? 42 : 19;
    if (countries.has(to)) score[to] -= 11;
  };
  for (const clause of clauses) {
    if (!clause || !countries.has(clause.from) || clause.from === clause.to) return reject('条項の当事国が無効です。');
    const { kind, from, to, provinceId, amount } = clause;
    const target = world.nations.states[to];
    if (!target) return reject('条項の相手国が無効です。');
    if (kind !== 'release' && !opposed(from, to)) return reject('条項は会議に参加する交戦国間で設定してください。');
    if (kind === 'indemnity') {
      if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 100000) return reject('賠償額を1〜100,000の整数で指定してください。');
      money.set(from, (money.get(from) ?? 0) - amount);
      money.set(to, (money.get(to) ?? 0) + amount);
      score[from] += Math.ceil(amount / 1800);
      score[to] -= Math.ceil(amount / 2400);
    } else if (kind === 'cession' || kind === 'release') {
      const area = world.military.territory.get(provinceId);
      if (!area || area.ownerId !== from || !opposed(from, area.controllerId) || holdings.has(area.id) ||
          (kind === 'cession' ? area.controllerId !== to : world.nations.provinces[provinceId].origin !== to ||
            !world.nations.profiles[to] || countries.has(to))) return reject('割譲・解放にはこの戦争で占領した未指定の領土が必要です。');
      nominate(area, to);
    } else if (kind === 'subject' || kind === 'annex' || kind === 'restore') {
      const owned = world.territory.filter(area => area.ownerId === from);
      const capital = world.nations.states[from].government.capital;
      if (!owned.length || !owned.some(area => area.id === capital && area.controllerId === to) ||
          (kind === 'annex' && (owned.some(area => area.controllerId !== to || holdings.has(area.id)) ||
            [...world.military.hostilities.get(from)].some(id => !opposed(from, id))))) return reject('首都の占領が必要です。併合には全領制圧と他戦争の終結も必要です。');
      if (annexed.has(from) || subjects.has(from) || regimes.has(from)) return reject('同じ国に複数の体制条項を指定できません。');
      if (kind === 'subject') {
        if ((target.government.protector ?? null) || world.nations.states[from].government.protector) return reject('保護国の重複はできません。');
        subjects.set(from, to);
      } else if (kind === 'restore') {
        if (from !== 'fr' || !['empire', 'consulate', 'terror', 'republic', 'directory'].includes(world.nations.states[from].regime)) {
          return reject('王政復古の条件を満たしていません。');
        }
        regimes.set(from, 'constitutional');
      } else {
        annexed.set(from, to);
        for (const area of owned) {
          holdings.set(area.id, { area, from, to });
          score[to] -= 8;
        }
      }
      score[from] += kind === 'annex' ? 90 : kind === 'subject' ? 44 : 26;
      score[to] -= 15;
    } else return reject('条項の種類が無効です。');
  }
  for (const [id, balance] of money) if (nationalAccount(world, id).treasury + balance < 0) return reject('一括決済に必要な賠償金が不足しています。');
  for (const [country, protector] of subjects) {
    if (subjects.has(protector) || annexed.has(country) || annexed.has(protector)) return reject('保護国と併合の条項が両立しません。');
  }
  if ([...holdings.values()].some(row => annexed.has(row.to) || (annexed.has(row.from) && annexed.get(row.from) !== row.to))) {
    return reject('同じ領土に競合する条項があります。');
  }
  return { score, holdings, money, annexed, subjects, regimes };
}

export function previewCongress(world, actor, { warId, clauses = [] }) {
  if (!world.relations || world.time.ended || !Number.isSafeInteger(warId) || !Array.isArray(clauses) || clauses.length > 12) {
    return { error: '会議または条項が無効です。' };
  }
  const group = congressWars(world).get(warId);
  if (!group?.camps.some(camp => camp.has(actor))) return { error: '参加している戦争を選んでください。' };
  if (group.pairs.some(pair => bilateralBattle(world, ...pair.countries))) return { error: '会議参加国同士の会戦が継続中です。' };
  const terms = aggregateTerms(world, group, clauses);
  if (terms.error) return terms;
  const approvals = Object.entries(terms.score).map(([id, required]) => {
    const pressure = peacePreference(world, group, id);
    return { ...pressure, required, accepts: id === actor || pressure.pressure >= required };
  });
  return { approvals, accepted: approvals.every(row => row.accepts), group, terms };
}

export function congressQuote(world, actor, order) {
  const { error, approvals, accepted } = previewCongress(world, actor, order);
  return { error, approvals, accepted };
}

function cedeCongressProvince(world, area, from, to) {
  shiftProvincePopulation(world, area.id, from, to);
  area.controllerId = to;
  for (const site of world.economy.industries.values()) {
    if (site.provinceId === area.id) site.countryId = to;
  }
}

export function concludeCongress(world, actor, order) {
  const quote = previewCongress(world, actor, order);
  if (quote.error) return { error: quote.error };
  if (!quote.accepted) return { error: '署名に必要な受諾がそろっていません。' };
  const { group, terms } = quote;
  const participants = group.camps.flatMap(camp => [...camp]);
  const changed = new Map();
  for (const [id, balance] of terms.money) {
    nationalAccount(world, id).treasury += balance;
    const transfers = world.nations.states[id].transfers;
    transfers.indemnityIn = (transfers.indemnityIn ?? 0) + Math.max(0, balance);
    transfers.indemnityOut = (transfers.indemnityOut ?? 0) + Math.max(0, -balance);
  }
  for (const [id, { area, from, to }] of terms.holdings) {
    cedeCongressProvince(world, area, from, to);
    const update = world.nations.states[to].government;
    if (update.status === 'annexed') {
      const capital = world.nations.profiles[to].capital;
      if (!world.territory.some(row => row.id === capital && row.ownerId === to)) update.capital = id;
      update.status = 'relocated';
      update.seat = id;
      update.administration = .54;
      update.reopensAt = world.time.timestamp + 90 * congressDay;
    }
    changed.set(id, area);
  }
  for (const area of world.territory) {
    if (area.ownerId === area.controllerId || !group.pairs.includes(bilateral(world, area.ownerId, area.controllerId))) continue;
    area.controllerId = area.ownerId;
    changed.set(area.id, area);
  }
  for (const pair of group.pairs) settleWarPair(world, pair);
  for (const [id, to] of terms.subjects) {
    bilateral(world, id, to).protector = to;
    world.nations.states[id].government.protector = to;
  }
  for (const [id, regime] of terms.regimes) {
    const nation = world.nations.states[id];
    nation.regime = regime;
    if (id === world.military.playerCountryId) transitionNationalPolitics(world, regime);
    nation.government.legitimacy = Math.max(49, nation.government.legitimacy);
  }
  for (const [id, winner] of terms.annexed) {
    const held = nationalAccount(world, id);
    const receiver = nationalAccount(world, winner);
    const loser = world.nations.states[id], victor = world.nations.states[winner];
    for (const key of ['treasury', ...Object.keys(world.industryRules.goods)]) {
      receiver[key] += held[key];
      held[key] = 0;
    }
    mergeFiscalObligations(world, id, winner);
    for (const key of ['privateCapital', 'householdFunds', 'businessFunds']) {
      victor[key] = (victor[key] ?? 0) + (loser[key] ?? 0);
      loser[key] = 0;
    }
    for (const army of world.military.troops.values()) {
      if (army.countryId !== id || !army.soldiers) continue;
      const home = world.military.territory.get(army.provinceId);
      const residents = home.ownerId === id ? winner : home.ownerId;
      const people = nationalAccount(world, residents);
      people.civilianPopulation += army.soldiers;
      people.civilianWorkers += army.soldiers;
      for (const [good, quantity] of Object.entries(army.land.stocks)) {
        receiver[good] += quantity;
        army.land.stocks[good] = 0;
      }
      Object.assign(army, { soldiers: 0, authorizedStrength: 0, order: null, generalId: null, embarked: null, lastEvent: '併合に伴い復員。' });
    }
    for (const fleet of world.maritime.fleets) {
      if (fleet.countryId !== id) continue;
      Object.assign(fleet, { ships: 0, order: null, mission: null });
      if (fleet.hulls) for (const kind of Object.keys(fleet.hulls)) fleet.hulls[kind] = 0;
    }
    for (const pair of Object.values(world.relations.pairs)) {
      if (!pair.countries.includes(id)) continue;
      if (pair.protector === id) world.nations.states[pair.countries.find(member => member !== id)].government.protector = null;
      Object.assign(pair, { alliance: false, access: [], dynasty: false, guarantees: [], protector: null });
    }
    Object.assign(loser.government, { status: 'annexed', seat: null, administration: 0, protector: null });
  }
  for (const sovereign of new Set([...terms.holdings.values()].map(row => row.to))) {
    const expansion = [...terms.holdings.values()].filter(row => row.to === sovereign).length;
    if (!group.camps.some(camp => camp.has(sovereign))) continue;
    for (const pair of Object.values(world.relations.pairs)) {
      if (!pair.countries.includes(sovereign) || group.pairs.includes(pair)) continue;
      const observer = pair.countries.find(id => id !== sovereign);
      const adjacent = world.territory.some(area => area.ownerId === sovereign && world.military.neighbors.get(area.id)
        .some(edge => world.military.territory.get(edge.to).ownerId === observer));
      if (adjacent) {
        pair.balanceAlarm = Math.min(30, (pair.balanceAlarm ?? 0) + expansion * 4);
        pair.opinion = Math.max(-90, pair.opinion - expansion * 3);
      }
    }
  }
  for (const id of participants) world.nations.states[id].fatigue = Math.max(0, world.nations.states[id].fatigue - 12);
  synchronizeRelations(world);
  for (const pair of group.pairs) {
    clearBilateralMarches(world, ...pair.countries);
    worldDecision(world, 'peace', pair.countries, '講和会議で停戦に合意。');
  }
  world.economy.revision++;
  if (participants.includes(world.military.playerCountryId)) {
    const player = world.military.playerCountryId;
    const surrendered = [...terms.holdings.values()].filter(row => row.from === player).length;
    const acquired = [...terms.holdings.values()].filter(row => row.to === player).length;
    applyTreatyUnrest(world, { title: '講和会議が成立', national: 4 * surrendered - 2 * acquired - 3 });
  }
  const title = '講和会議が成立';
  const detail = participants.map(id => worldCountryName(world, id)).join('・') + 'が署名。条項 ' + (order.clauses?.length ?? 0) + '件。';
  worldDecision(world, 'congress', participants, detail);
  return { title, detail, territory: [...changed.values()] };
}
