import { aiControls, localPresentation, noteWorldTimeline } from './governance.js';
import { notifyCampaign } from './quality.js';
import { initializeLandArmy } from './landforces.js';
import { shiftProvincePopulation } from './population.js';
import { HOUR_MS } from './world.js';
import { mobilizeNationalArmy, nationalAccount } from './nations.js';
import { cabinetModifier, isMonarchy } from './institutions.js';
import { congressView } from './congress.js';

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
  world.relations = { pairs, events: [], counts: {}, nextWar: 1, day: worldDay(world.time.timestamp),
    seed: Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff ? seed : rules.seed };
  world.relationRules = rules;
  world.military.hostilities = new Map(ids.map(id => [id, new Set()]));
  world.military.alliances = new Map(ids.map(id => [id, new Set()]));
  world.military.passage = new Map(ids.map(id => [id, new Set()]));
}

export function bilateral(world, a, b) {
  return world.relations?.pairs[pairKey(a, b)];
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
    if (!row.war && row.access) for (const holder of row.access) military.passage.get(holder).add(holder === a ? b : a);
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

export function worldDecision(world, kind, countries, detail) {
  const state = world.relations;
  const event = { kind, countries, detail, timestamp: world.time.timestamp };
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
  return world.definitions.countries.find(row => row.id === country)?.short ?? country;
}

export function worldRelationsView(world) {
  if (!world.relations) return undefined;
  const { pairs, events, counts, seed } = world.relations;
  return { wars: Object.values(pairs).filter(pair => pair.war).map(pair => ({ countries: pair.countries, ...pair.war })),
    alliances: Object.values(pairs).filter(pair => pair.alliance).map(pair => pair.countries),
    agreements: Object.values(pairs).filter(pair => pair.access?.length || pair.guarantees?.length || pair.dynasty || pair.protector)
      .map(({ countries, access, guarantees, dynasty, protector }) => ({ countries, access, guarantees, dynasty, protector })),
    conferences: congressView(world), events, counts, seed };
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

export function settleWarPair(world, row) {
  const war = row.war;
  row.war = null;
  row.truce = worldDay(world.time.timestamp) + world.relationRules.truceDays;
  row.opinion = Math.max(-36, row.opinion);
  row.lastPeace = { ...war, endedAt: world.time.timestamp };
}

export function applyRelationCommand(world, actor, order) {
  const { target, type, reason } = order;
  const row = bilateral(world, actor, target);
  if (!row || world.time.ended) return { error: '対象の国家を選んでください。' };
  const day = worldDay(world.time.timestamp);
  const a = worldCountryName(world, actor);
  const b = worldCountryName(world, target);
  if (type === 'war') {
    const protector = world.nations.states[actor].government.protector;
    if (protector && !order.conflictId && !bilateral(world, protector, target)?.war) return { error: '保護国の承認なしに宣戦できません。' };
    if (row.war || row.alliance || row.protector || (row.truce !== null && row.truce > day) ||
        [actor, target].some(id => world.nations.states[id].government.status === 'annexed')) {
      return { error: '交戦中・停戦中・同盟中の国には宣戦できません。' };
    }
    const id = world.relations.nextWar++;
    row.war = { id, conflictId: order.conflictId ?? id, attackCamp: order.attackCamp ?? 0,
      attacker: actor, defender: target, since: world.time.timestamp };
    row.access = [];
    row.guarantees = [];
    row.dynasty = false;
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
    const detail = `${a}が${b}に宣戦。${reason ?? '両国の通商を停止しました。'}`;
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
    if (row.war || row.opinion >= 36 || origin.treasury < 12000 ||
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
  if (type !== 'peace' || !row.war || bilateralBattle(world, actor, target)) {
    return { error: '会戦中の国家とは講和できません。' };
  }
  const amount = order.indemnity ?? 0;
  const payer = nationalAccount(world, amount >= 0 ? target : actor);
  const recipient = nationalAccount(world, amount >= 0 ? actor : target);
  const cession = order.provinceId && world.military.territory.get(order.provinceId);
  if (!Number.isSafeInteger(amount) || Math.abs(amount) > payer.treasury ||
      (order.provinceId && (!cession || !row.countries.includes(cession.ownerId) ||
        !row.countries.includes(cession.controllerId) || cession.ownerId === cession.controllerId))) {
    return { error: '賠償金または割譲地が無効です。' };
  }
  settleWarPair(world, row);
  payer.treasury -= Math.abs(amount);
  recipient.treasury += Math.abs(amount);
  const territory = [];
  for (const area of world.territory) {
    if (area.ownerId === area.controllerId || !row.countries.includes(area.ownerId) || !row.countries.includes(area.controllerId)) continue;
    if (area === cession) {
      if (world.population) shiftProvincePopulation(world, area.id, area.ownerId, area.controllerId);
      else area.ownerId = area.controllerId;
    }
    else area.controllerId = area.ownerId;
    territory.push(area);
  }
  const aState = world.nations.states[actor], bState = world.nations.states[target];
  aState.fatigue = Math.max(0, aState.fatigue - 9);
  bState.fatigue = Math.max(0, bState.fatigue - 9);
  synchronizeRelations(world);
  clearBilateralMarches(world, actor, target);
  const detail = `${a}と${b}が講和し、${world.relationRules.truceDays}日間停戦。${reason ?? ''}`;
  worldDecision(world, 'peace', [actor, target], detail);
  return { title: a + 'と' + b + 'が講和', detail, territory };
}
