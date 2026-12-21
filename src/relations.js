import { aimFulfilled, openingWarAims, warAimOptions } from './war-aims.js';
import { aiControls, localPresentation, noteWorldTimeline } from './governance.js';
import { notifyCampaign } from './quality.js';
import { initializeLandArmy } from './landforces.js';
import { HOUR_MS } from './world.js';
import { mobilizeNationalArmy, nationalAccount } from './nations.js';
import { cabinetModifier, isMonarchy } from './institutions.js';
import { concludeCongress, congressView } from './congress.js';
import { activeFormation, formationDefense } from './state-formation.js';
import { describeTerritory } from './statehood.js';

const relationDay = 24 * HOUR_MS;
export const worldDay = time => Math.floor(time / relationDay);

export function pairKey(a, b) {
  return a < b ? a + ':' + b : b + ':' + a;
}

export function setupRelations(world, rules, seed = rules.seed) {
  const ids = Object.keys(world.nations.profiles);
  const pairs = {};
  for (const [index, a] of ids.entries()) {
    for (const b of ids.slice(index + 1)) {
      pairs[pairKey(a, b)] = { countries: [a, b].sort(), opinion: 0, alliance: false, truce: null, war: null };
    }
  }
  for (const row of rules.priorities) pairs[pairKey(...row.countries)].opinion = row.opinion;
  world.relations = { pairs, events: [], counts: {}, settlements: [], nextWar: 1, day: worldDay(world.time.timestamp),
    seed: Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff ? seed : rules.seed };
  world.relationRules = rules;
  world.military.hostilities = new Map(ids.map(id => [id, new Set()]));
  world.military.alliances = new Map(ids.map(id => [id, new Set()]));
  world.military.passage = new Map(ids.map(id => [id, new Set()]));
}

export function bilateral(world, a, b) {
  return world.relations?.pairs[pairKey(a, b)];
}

export function incomingPeaceOffer(world, proposer) {
  const countryId = world.military.playerCountryId;
  const war = bilateral(world, countryId, proposer)?.war;
  const offer = war?.offer;
  // Older saves can contain an outstanding white-peace offer as a flag.
  if (offer === true) return { proposer, countryId, warId: war.id, clauses: [] };
  return offer?.proposer === proposer && offer.countryId === countryId ? offer : null;
}

export function areHostile(military, a, b) {
  if (a === b) return false;
  if (military.rebelOwners?.has(a)) return military.rebelOwners.get(a) === b && !military.independentRebels.has(a);
  if (military.rebelOwners?.has(b)) return military.rebelOwners.get(b) === a && !military.independentRebels.has(b);
  if (military.independentRevolution && [a, b].includes(military.internalEnemyId)) return false;
  if (military.hostilities && a !== military.internalEnemyId && b !== military.internalEnemyId) {
    return military.hostilities.get(a)?.has(b) === true;
  }
  const player = military.playerCountryId;
  return (a === player && military.enemies.has(b)) || (b === player && military.enemies.has(a));
}

export function areAllied(military, a, b) {
  return a === b || military.alliances?.get(a)?.has(b) === true;
}

export function synchronizeRelations(world, refreshTreasury = true) {
  const { military, relations, diplomacy } = world;
  for (const countries of military.hostilities.values()) countries.clear();
  for (const allies of military.alliances.values()) allies.clear();
  for (const permits of military.passage.values()) permits.clear();
  for (const row of Object.values(relations.pairs)) {
    const [a, b] = row.countries;
    if (row.war) {
      military.hostilities.get(a).add(b);
      military.hostilities.get(b).add(a);
    }
    if (row.alliance) {
      military.alliances.get(a).add(b);
      military.alliances.get(b).add(a);
    }
    if (!row.war) {
      for (const holder of row.access ?? []) military.passage.get(holder).add(holder === a ? b : a);
      if (formationDefense(world, a, b)) {
        military.passage.get(a).add(b);
        military.passage.get(b).add(a);
      }
    }
  }
  const player = military.playerCountryId;
  military.enemies = new Set([...(military.independentRevolution ? [] : [military.internalEnemyId]), ...military.hostilities.get(player)]);
  for (const [id, row] of diplomacy.nations) {
    const pair = bilateral(world, player, id);
    row.atWar = Boolean(pair?.war);
    row.truceUntil = pair?.truce ?? worldDay(Date.parse(world.definitions.scenario.start));
    if (refreshTreasury) row.treasury = nationalAccount(world, id).treasury;
  }
  diplomacy.revision++;
  world.maritime?.supplyCache.clear();
}

export function worldDecision(world, kind, countries, detail, press) {
  const state = world.relations;
  const event = { kind, countries, detail, timestamp: world.time.timestamp, ...(press ? { press } : {}) };
  noteWorldTimeline(world, event);
  state.counts[kind] = (state.counts[kind] ?? 0) + 1;
  state.events.unshift(event);
  state.events.length = Math.min(48, state.events.length);
  if (localPresentation(world) && ['war', 'peace', 'alliance'].includes(kind) && countries.includes(world.military.playerCountryId)) {
    const titles = { war: '開戦', peace: '講和', alliance: '防衛同盟' };
    if (kind === 'war' || kind === 'peace') {
      notifyCampaign(world, 'diplomacy', titles[kind], detail, kind === 'war' && countries[0] !== world.military.playerCountryId);
    }
    world.diplomacy.events.unshift({ title: titles[kind], detail, timestamp: event.timestamp });
    world.diplomacy.events.length = Math.min(16, world.diplomacy.events.length);
  }
  return event;
}

export function worldCountryName(world, country) {
  return activeFormation(world, country)?.mapName ?? world.definitions.countries.find(row => row.id === country)?.short ?? country;
}

export function worldRelationsView(world) {
  if (!world.relations) return undefined;
  const { pairs, events, counts, seed } = world.relations;
  const statehood = world.governance?.shared && world.statehood ? {
    chronicle: world.statehood.chronicle.slice(-12),
    formationRevision: world.statehood.chronicle.length,
    templates: world.statehoodRules.filter(row => !['union','republic','dynasty','colonial'].includes(row.path) &&
      Date.parse(row.from) <= world.time.timestamp && !world.statehood.transformations[row.id]),
    provinces: world.territory.filter(row => row.ownerId === world.military.playerCountryId).map(row => ({
      id: row.id, controlled: row.controllerId === row.ownerId, status: describeTerritory(world, row),
    })),
  } : undefined;
  return { statehood, wars: Object.values(pairs).filter(pair => pair.war).map(pair => ({ countries: pair.countries, ...pair.war })),
    alliances: Object.values(pairs).filter(pair => pair.alliance).map(pair => pair.countries),
    agreements: Object.values(pairs).filter(pair => pair.access?.length || pair.guarantees?.length || pair.dynasty || pair.protector || pair.privilegedTrade?.until > world.time.timestamp ||
      pair.nonAggressionUntil > world.relations.day || pair.tradeAccordUntil > world.relations.day)
      .map(({ countries, access, guarantees, dynasty, protector, privilegedTrade, nonAggressionUntil, tradeAccordUntil }) => ({ countries, access, guarantees, dynasty, protector, privilegedTrade,
        nonAggression: nonAggressionUntil > world.relations.day, commercial: tradeAccordUntil > world.relations.day })),
    containment: Object.entries(world.relations.containment ?? {}).filter(([, record]) => record.until > world.relations.day)
      .map(([target, record]) => ({ target, ...record })),
    conferences: congressView(world), settlements: world.relations.settlements?.slice(-12), events, counts, seed };
}

export function clearBilateralMarches(world, a, b) {
  const { military } = world;
  for (const army of military.troops.values()) {
    if (![a, b].includes(army.countryId) || army.battleId || army.embarked || !army.soldiers) continue;
    const local = military.territory.get(army.provinceId);
    const formerEnemy = army.countryId === a ? b : a;
    if (areAllied(military, army.countryId, formerEnemy) || military.passage.get(army.countryId).has(formerEnemy)) continue;
    if (army.order?.legs.slice(army.order.index).some(edge =>
      military.territory.get(edge.to).controllerId === formerEnemy)) army.order = null;
    if (local.controllerId !== formerEnemy) continue;
    const center = military.provinces.get(local.id).center;
    let home;
    let distance = Infinity;
    for (const area of world.territory) {
      if (area.controllerId !== army.countryId || area.ownerId !== army.countryId) continue;
      const [x, y] = military.provinces.get(area.id).center;
      const length = Math.hypot(x - center[0], y - center[1]);
      if (length >= distance) continue;
      home = area.id;
      distance = length;
    }
    if (home) {
      army.provinceId = home;
      army.order = null;
      army.lastEvent = '講和により自国領へ帰還しました。';
    } else {
      army.soldiers = 0;
      army.order = null;
      army.lastEvent = '帰還先を失い、講和により部隊を解散しました。';
    }
  }
}

export function bilateralBattle(world, actor, target) {
  return [...world.military.battles.values()].some(battle => {
    if (battle.endedAt !== null) return false;
    if (battle.countries) return battle.countries.includes(actor) && battle.countries.includes(target);
    const countries = new Set(battle.armyIds.map(id => world.military.troops.get(id)?.countryId));
    return countries.has(actor) && countries.has(target);
  });
}

export function settleWarPair(world, row, clauses = [], conference, signatories) {
  const war = row.war;
  const [a, b] = row.countries;
  const relevant = clauses.filter(term => row.countries.includes(term.from) && (row.countries.includes(term.to) || term.kind === 'release'));
  const outcome = { id: war.id, conflictId: war.conflictId ?? war.id, attacker: war.attacker, defender: war.defender,
    since: war.since, endedAt: world.time.timestamp, field: war.field ?? {}, expenditure: war.expenditure ?? {}, navalLosses: war.navalLosses ?? {}, clauses: relevant,
    ...(conference ? { conference } : {}), ...(signatories ? { signatories } : {}),
    goals: Object.fromEntries(row.countries.map(id => {
      const aim = war.aims?.[id];
      return [id, { aim, fulfilled: aimFulfilled(aim, id, id === a ? b : a, relevant) }];
    })) };
  const repeatedStalemate = !relevant.length && (row.memory ?? []).some(record => record.aggressor === war.attacker &&
    record.aim?.kind === war.aims?.[war.attacker]?.kind && record.aim?.provinceId === war.aims?.[war.attacker]?.provinceId &&
    world.time.timestamp - record.endedAt < 8 * 365 * 86400000 && (record.white ?? !record.fulfilled));
  const settlementDays = world.relationRules.truceDays + (relevant.length || repeatedStalemate ? 365 : 0);
  row.war = null;
  row.truce = worldDay(world.time.timestamp) + settlementDays;
  row.opinion = Math.max(relevant.length ? -48 : -36, row.opinion + (relevant.length ? 5 : 10));
  row.lastPeace = outcome;
  row.memory = [...(row.memory ?? []).slice(-5), { aggressor: war.attacker, aim: war.aims?.[war.attacker],
    endedAt: outcome.endedAt, fulfilled: outcome.goals[war.attacker].fulfilled, white: !relevant.length }];
  (world.relations.settlements ??= []).push(outcome);
  return settlementDays;
}

export function availableWarAims(world, actor, target) {
  const block = warDeclarationBlock(world, actor, { target });
  if (!block) return warAimOptions(world, actor, target);
  return world.nations.states[actor]?.government.protector === target &&
    !warDeclarationBlock(world, actor, { target, aim: { kind: 'independence' } }) ?
    warAimOptions(world, actor, target).filter(aim => aim.kind === 'independence') : [];
}

export function diplomaticOutreachCeiling(row, day) {
  return row.alliance || row.tradeAccordUntil > day ? 50 : 36;
}

export function warDeclarationBlock(world, actor, { target, aim, conflictId }) {
  const row = bilateral(world, actor, target);
  if (!row || world.time.ended) return '対象の国家を選んでください。';
  const day = worldDay(world.time.timestamp);
  if (formationDefense(world, actor, target)) return '連合内の加盟国と交戦するには、先に協定の離脱が必要です。';
  if (row.nonAggressionUntil > day) return '不可侵協定の有効期間中は宣戦できません。';
  const protector = world.nations.states[actor].government.protector;
  if (protector && !(protector === target && aim?.kind === 'independence') && !conflictId && !bilateral(world, protector, target)?.war) {
    return '保護国の承認なしに宣戦できません。';
  }
  if (row.war || row.alliance || (row.protector && !(aim?.kind === 'independence' && row.protector === target)) ||
      (row.truce !== null && row.truce > day) || [actor, target].some(id => world.nations.states[id].government.status === 'annexed')) {
    return '交戦中・停戦中・同盟中の国には宣戦できません。';
  }
  return '';
}

export function applyRelationCommand(world, actor, order) {
  const { target, type, reason } = order;
  const row = bilateral(world, actor, target);
  if (!row || world.time.ended) return { error: '対象の国家を選んでください。' };
  const day = worldDay(world.time.timestamp);
  const a = worldCountryName(world, actor);
  const b = worldCountryName(world, target);
  if (type === 'war') {
    const blocked = warDeclarationBlock(world, actor, order);
    if (blocked) return { error: blocked };
    const aims = openingWarAims(world, actor, target, order);
    if (!aims) return { error: '国境・政体・外交関係から、この戦争目的を設定できません。' };
    const id = world.relations.nextWar++;
    row.war = { id, conflictId: order.conflictId ?? id, attackCamp: order.attackCamp ?? 0,
      attacker: actor, defender: target, since: world.time.timestamp, aims };
    row.access = [];
    row.guarantees = [];
    row.dynasty = false;
    delete row.privilegedTrade;
    delete row.tradeAccordUntil;
    row.opinion = Math.min(-45, row.opinion);
    for (const id of row.countries) {
      if (!(!world.governance?.shared && id !== world.military.playerCountryId) ||
          [...world.military.troops.values()].some(army => army.countryId === id && army.soldiers > 0)) continue;
      const seat = world.nations.states[id].government.seat;
      if (!seat || world.military.territory.get(seat).controllerId !== id) continue;
      const soldiers = mobilizeNationalArmy(world, id, Math.min(6500, Math.floor(world.nations.profiles[id].population / 12)));
      if (!soldiers) continue;
      const reserveId = 'reserve-' + id;
      world.military.troops.set(reserveId, { id: reserveId, name: worldCountryName(world, id) + '予備軍',
        countryId: id, provinceId: seat, soldiers, authorizedStrength: soldiers, morale: 69, generalId: null,
        order: null, battleId: null, lastBattleId: null, lastEvent: '国庫と備蓄を使って動員しました。' });
      initializeLandArmy(world, world.military.troops.get(reserveId));
      if (!world.military.depots.some(depot => depot.provinceId === seat && depot.countryId === id)) {
        world.military.depots.push({ provinceId: seat, countryId: id });
      }
      worldDecision(world, 'mobilization', [id], worldCountryName(world, id) + 'が予備軍' + soldiers + '人を動員。');
    }
    synchronizeRelations(world);
    const detail = `${a}が${b}に宣戦。目的は${aims[actor].label}。${reason ?? ''}`;
    worldDecision(world, 'war', [actor, target], detail);
    return { title: a + 'と' + b + 'が開戦', detail };
  }
  if (['guarantee', 'access', 'dynasty'].includes(type)) {
    const nation = world.nations.states[actor], counterpart = world.nations.states[target];
    if (row.war || !nation.government.seat || !counterpart.government.seat) return { error: '両国に交渉できる政府と平和が必要です。' };
    if (type === 'dynasty' && [nation, counterpart].some(state => !isMonarchy(state.regime))) {
      return { error: '王朝協定は君主国同士で結べます。' };
    }
    const threshold = type === 'dynasty' ? 28 : type === 'access' ? 12 : 0;
    const opinion = row.opinion + 3 * cabinetModifier(world, actor, 'foreign');
    if (opinion < threshold) return { error: '交渉には友好度 ' + threshold + ' が必要です。' };
    if (type === 'dynasty') {
      if (row.dynasty) return { error: '王朝協定を締結済みです。' };
      row.dynasty = true;
      row.opinion = Math.min(80, row.opinion + 14);
    } else {
      const field = type === 'access' ? 'access' : 'guarantees';
      row[field] ??= [];
      if (row[field].includes(actor)) return { error: 'すでに同じ協定が有効です。' };
      row[field].push(actor);
    }
    synchronizeRelations(world);
    const title = type === 'access' ? '軍事通行権を取得' : type === 'guarantee' ? '独立を保障' : '王朝協定を締結';
    const detail = a + 'と' + b + '。' + title + '。';
    worldDecision(world, type, [actor, target], detail);
    return { title, detail };
  }
  if (type === 'improve') {
    const origin = nationalAccount(world, actor);
    if (row.war || row.opinion >= diplomaticOutreachCeiling(row,day) || origin.treasury < 12000 ||
        (row.lastOutreach !== undefined && day - row.lastOutreach < 90)) {
      return { error: '関係改善には国庫12,000と、前回の使節派遣から90日が必要です。' };
    }
    origin.treasury -= 12000;
    row.opinion += 14;
    row.lastOutreach = day;
    world.diplomacy.revision++;
    world.economy.revision++;
    const detail = `${a}が${b}へ使節を派遣。友好度は${row.opinion}。`;
    worldDecision(world, 'outreach', [actor, target], detail);
    return { title: '使節を派遣', detail };
  }
  if (type === 'alliance') {
    if (row.war || row.alliance || row.opinion < 24) return { error: '同盟に必要な友好度は24です。' };
    row.alliance = true;
    synchronizeRelations(world);
    const detail = `${a}と${b}が防衛同盟を締結。${reason ?? ''}`;
    worldDecision(world, 'alliance', [actor, target], detail);
    return { title: '防衛同盟を締結', detail };
  }
  if (type !== 'peace' || !row.war) return { error: '交戦中の国家を選んでください。' };
  const amount = order.indemnity ?? 0;
  if (!Number.isSafeInteger(amount)) return { error: '賠償金を整数で指定してください。' };
  const clauses = [];
  if (amount) clauses.push({ kind: 'indemnity', from: amount > 0 ? target : actor,
    to: amount > 0 ? actor : target, amount: Math.abs(amount) });
  if (order.provinceId) {
    const area = world.military.territory.get(order.provinceId);
    if (!area || !row.countries.includes(area.ownerId) || !row.countries.includes(area.controllerId) ||
      area.ownerId === area.controllerId) return { error: '条約当事国の占領地を選んでください。' };
    clauses.push({ kind: 'cession', from: area.ownerId, to: area.controllerId, provinceId: area.id });
  }
  return concludeCongress(world, actor, { warId: row.war.id, opponent: target, clauses });
}
