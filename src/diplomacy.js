import { availableWarAims } from './relations.js';
import { previewCongress } from './congress.js';
import { notifyCampaign } from './quality.js';
import { bilateral } from './relations.js';
import { executeWorldOrder } from './world-orders.js';
import { applyWarFatigue, nationalAccount, nationalWar } from './nations.js';
import { HOUR_MS } from './world.js';
import { enterCoalition, withdrawTreatyArmies } from './military.js';
import { settleTreatyFinances } from './economy.js';
import { applyTreatyUnrest } from './society.js';
import { refreshConstructionSites } from './construction.js';
import { advisorModifier } from './strategy.js';
import { maritimeUpkeep } from './maritime.js';

const DIPLOMACY_DAY = HOUR_MS * 24;
const diplomacyDay = value => Math.floor(value / DIPLOMACY_DAY);
const diplomacyLimit = (value, min, max) => Math.max(min, Math.min(max, value));

export function setupDiplomacy(world, rules) {
  const military = world.military;
  const nations = new Map();
  const initialDay = diplomacyDay(world.time.timestamp);
  const countryIds = new Set(world.definitions.countries.map(row => row.id));
  const homes = world.territory.filter(row => row.ownerId === military.playerCountryId)
    .map(row => military.provinces.get(row.id).center);
  if (!homes.length || !Number.isSafeInteger(rules.truceDays) || rules.truceDays < 1 ||
      !Number.isSafeInteger(rules.territoryTax) || rules.territoryTax < 0 ||
      !Array.isArray(rules.indemnities) || !rules.indemnities.includes(0) ||
      rules.indemnities.some(value => !Number.isSafeInteger(value)) ||
      Object.keys(rules.countries).some(id => !countryIds.has(id))) {
    throw new Error('外交シナリオの定義が無効です。');
  }
  for (const country of world.definitions.countries) {
    const id = country.id;
    if (id === military.playerCountryId || id === military.internalEnemyId) continue;
    const profile = { ...rules.defaults, ...rules.countries[id] };
    if (['baseThreat', 'interest', 'threshold', 'resolve', 'treasury'].some(key =>
      !Number.isFinite(profile[key]) || profile[key] < 0) ||
      (profile.concerns ?? []).some(province => !military.provinces.has(province)) ||
      (profile.army && (!Number.isSafeInteger(profile.army.soldiers) || profile.army.soldiers < 1 ||
        military.territory.get(profile.army.home)?.ownerId !== id || !military.provinces.has(profile.army.objective)))) {
      throw new Error('参戦国の定義が無効です。');
    }
    let distance = Infinity;
    for (const row of world.territory) {
      if (row.ownerId !== id) continue;
      const [x, y] = military.provinces.get(row.id).center;
      for (const [fx, fy] of homes) distance = Math.min(distance, Math.hypot(fx - x, fy - y));
    }
    nations.set(id, {
      id, name: country.name, profile, proximity: diplomacyLimit(1 - distance / 1100, .22, 1),
      atWar: military.enemies.has(id), fatigue: 0, treasury: profile.treasury, truceUntil: initialDay,
      lastLosses: 0, lastAid: 0, annexAlarm: 0,
    });
  }
  world.diplomacy = {
    rules, nations, day: initialDay, frenchFatigue: 0, frenchLosses: 0, events: [], revision: 0,
  };
}

function diplomaticFacts(world) {
  const frenchId = world.military.playerCountryId;
  const occupied = [];
  const lost = [];
  for (const area of world.territory) {
    if (area.controllerId === frenchId && area.ownerId !== frenchId) occupied.push(area);
    if (area.ownerId === frenchId && world.diplomacy.nations.has(area.controllerId)) lost.push(area);
  }
  return { occupied, lost };
}

function coalitionMembers(diplomacy) {
  return [...diplomacy.nations.values()].filter(nation => nation.atWar);
}

function fiscalProfile(world, nation) {
  const ai = world.strategy.rules.ai;
  return { ...ai.defaults, ...ai.profiles[nation.id] };
}

function participation(world, nation, facts, members) {
  const pressure = Math.round(facts.occupied.length * 8 * nation.proximity + nation.annexAlarm);
  const homeland = facts.occupied.filter(row => row.ownerId === nation.id).length * 17;
  const concerns = facts.occupied.filter(row => nation.profile.concerns?.includes(row.id)).length * 10;
  const threat = Math.round(nation.profile.baseThreat + pressure + homeland + concerns);
  const alliance = Math.min(12, (members - (nation.atWar ? 1 : 0)) * 3);
  const reluctance = Math.round(nation.fatigue * .25);
  const profile = nation.budget ? fiscalProfile(world, nation) : null;
  const fiscal = profile ? Math.ceil(Math.max(0, profile.reserve - nation.treasury) / 2800) : 0;
  const alignment = world.strategy?.mode === 'historical' && profile?.after &&
    world.time.timestamp >= Date.parse(profile.after) ? profile.bias : 0;
  return { threat, alliance, reluctance, homeland, concerns, pressure, interest: nation.profile.interest,
    fiscal, alignment, score: threat + nation.profile.interest + alliance + alignment - reluctance - fiscal,
    threshold: nation.profile.threshold };
}

function dipEvent(world, title, detail) {
  const { diplomacy, time } = world;
  diplomacy.events.unshift({ timestamp: time.timestamp, title, detail });
  diplomacy.events.length = Math.min(16, diplomacy.events.length);
}

export function declareNavalWar(world, countryId) {
  if (world.relations) return executeWorldOrder(world, world.military.playerCountryId, { type: 'war', target: countryId });
  const nation = world.diplomacy.nations.get(countryId);
  if (!nation || world.time.ended || nation.atWar || nation.truceUntil > world.diplomacy.day) {
    return { error: '交戦中・停戦中の国には宣戦できません。' };
  }
  nation.atWar = true;
  enterCoalition(world, countryId, nation.profile.army);
  world.maritime?.supplyCache.clear();
  const title = nation.name + 'との戦争が始まりました。';
  const detail = '二国間の通商は止まり、互いの艦隊と港は攻撃の対象になります。';
  dipEvent(world, title, detail);
  world.diplomacy.revision++;
  return { title, detail };
}

function transferCoalitionAid(world, members) {
  const { diplomacy } = world;
  for (const nation of diplomacy.nations.values()) nation.lastAid = 0;
  for (const nation of members) {
    const amount = nation.profile.dailyAid ?? 0;
    const reserve = nation.budget ? fiscalProfile(world, nation).reserve : 0;
    if (!amount || nation.treasury < amount + reserve) continue;
    const recipient = members.filter(row => row.id !== nation.id)
      .sort((a, b) => (b.fatigue - a.fatigue) +
        (world.strategy ? (a.treasury - b.treasury) / 6500 : 0))[0];
    if (!recipient) continue;
    nation.treasury -= amount;
    recipient.treasury += amount;
    if (world.nations) {
      nationalAccount(world, nation.id).treasury -= amount;
      nationalAccount(world, recipient.id).treasury += amount;
    }
    nation.lastAid = -amount;
    recipient.lastAid += amount;
    recipient.fatigue = Math.max(0, recipient.fatigue - .3);
  }
}

function updateForeignBudgets(world, elapsed) {
  const { diplomacy, military } = world;
  for (const nation of diplomacy.nations.values()) {
    if (!nation.budget) continue;
    const profile = fiscalProfile(world, nation);
    const controlled = world.territory.filter(area => area.ownerId === nation.id && area.controllerId === nation.id).length;
    const soldiers = [...military.troops.values()].reduce((sum, army) => sum + (army.countryId === nation.id ? army.soldiers : 0), 0);
    const revenue = profile.revenue + controlled * 160;
    const upkeep = Math.round((nation.atWar ? profile.warCost : 0) + soldiers * (nation.atWar ? .43 : .13)) +
      maritimeUpkeep(world, nation.id);
    nation.treasury = Math.max(0, nation.treasury + (revenue - upkeep) * elapsed);
    nation.budget = { ...nation.budget, revenue, upkeep, net: revenue - upkeep };
  }
}

function updateWarPlans(world) {
  const { diplomacy } = world;
  for (const nation of diplomacy.nations.values()) {
    if (!nation.budget) continue;
    const profile = fiscalProfile(world, nation);
    const budget = nation.budget;
    const last = budget.offer;
    budget.offer = null;
    if (!nation.atWar) {
      budget.stance = 'neutral';
      budget.reason = nation.truceUntil > diplomacy.day ? '停戦を維持。' : '中立を維持し、財政と参戦条件を見ています。';
      continue;
    }
    const state = world.nations?.states[nation.id];
    const poor = state ? nation.treasury < profile.reserve && state.budget?.net < 0 && state.credit < 25 : nation.treasury < profile.reserve;
    const tired = nation.fatigue >= (state ? 43 : 15);
    if (poor || tired) {
      budget.stance = 'peace';
      budget.reason = poor ? '維持費で国庫が減り、講和を模索しています。' : '戦争疲弊が進み、講和を模索しています。';
      const amounts = poor ? [-18000, -36000, 0] : [0, -18000, 18000, -36000];
      for (const indemnity of amounts) {
        const terms = { countryId: nation.id, indemnity, provinceId: null };
        if (!previewTreaty(world, terms).accepted) continue;
        budget.offer = terms;
        if (last?.indemnity !== indemnity) dipEvent(world, `${nation.name}が講和を打診`, budget.reason);
        break;
      }
    } else if (nation.fatigue >= (state ? 24 : 8) ||
        (state ? state.government.lostAt !== null || (state.credit < 40 && state.budget?.net < 0) : nation.treasury < profile.reserve * 1.5)) {
      budget.stance = 'defend';
      budget.reason = '戦争疲弊や予備費を考慮し、自国領の守備を優先します。';
    } else {
      budget.stance = 'advance';
      budget.reason = '予備費を確保し、前線の目標や占領された自国領の奪回を優先します。';
    }
  }
}

export function advanceDiplomacy(world) {
  const { diplomacy, military } = world;
  const player = military.playerCountryId;
  const day = diplomacyDay(world.time.timestamp);
  const elapsed = day - diplomacy.day;
  if (world.relations && !elapsed && diplomacy.casualtyRevision === military.casualtyRevision) return false;
  diplomacy.casualtyRevision = military.casualtyRevision;
  let changed = false;
  let entered = false;
  const facts = diplomaticFacts(world);
  const members = coalitionMembers(diplomacy);
  const frenchLosses = military.nationalCasualties.get(player) ?? 0;
  if (frenchLosses !== diplomacy.frenchLosses || elapsed) {
    const increase = (frenchLosses - diplomacy.frenchLosses) / 350 +
      elapsed * (members.length ? .35 + members.length * .16 + 1.6 * facts.lost.length : -.85);
    diplomacy.frenchFatigue = world.nations ? applyWarFatigue(world, player, frenchLosses - diplomacy.frenchLosses,
      elapsed, nationalWar(world, player) || world.society.civilWar) : diplomacyLimit(diplomacy.frenchFatigue + increase, 0, 100);
    diplomacy.frenchLosses = frenchLosses;
    changed = true;
  }
  for (const nation of diplomacy.nations.values()) {
    const losses = military.nationalCasualties.get(nation.id) ?? 0;
    if (nation.lastLosses === losses && !elapsed) continue;
    const ownOccupied = facts.occupied.filter(row => row.ownerId === nation.id).length;
    const increase = (losses - nation.lastLosses) / 320 + elapsed * (nation.atWar ? .48 + ownOccupied * 2.1 : -.8);
    nation.fatigue = world.nations ? applyWarFatigue(world, nation.id, losses - nation.lastLosses, elapsed,
      (nationalWar(world, nation.id) || world.nationalContexts?.[nation.id]?.society.civilWar)) : diplomacyLimit(nation.fatigue + increase, 0, 100);
    nation.lastLosses = losses;
    if (elapsed) nation.annexAlarm = Math.max(0, nation.annexAlarm - elapsed * .2);
    changed = true;
  }
  if (elapsed && !world.time.ended) {
    diplomacy.day = day;
    if (!world.nations) updateForeignBudgets(world, elapsed);
    if (!world.relations) transferCoalitionAid(world, members);
    const newMembers = [];
    for (const nation of diplomacy.nations.values()) {
      if (world.relations || nation.atWar || nation.truceUntil > day) continue;
      const factors = participation(world, nation, facts, members.length);
      if (factors.score >= factors.threshold) newMembers.push({ nation, factors });
    }
    for (const { nation, factors } of newMembers) {
      nation.atWar = true;
      enterCoalition(world, nation.id, nation.profile.army);
      const allianceName = player === 'fr' ? '対仏大同盟' : '対プレイ国同盟';
      dipEvent(world, `${nation.name}が${allianceName}に参戦`,
        `脅威度 ${factors.threat}、利害 ${factors.interest}。参戦判断 ${factors.score} / ${factors.threshold}。`);
      notifyCampaign(world, 'diplomacy', `${nation.name}が${allianceName}に参戦`);
      entered = true;
    }
    updateWarPlans(world);
  }
  if (changed || entered) diplomacy.revision++;
  return entered;
}

function attitude(world, nation, facts) {
  const occupied = facts.occupied.filter(area => area.ownerId === nation.id);
  const lost = facts.lost.filter(area => area.controllerId === nation.id);
  const territory = occupied.length * 34 - lost.length * 26;
  const exhaustion = Math.round(nation.fatigue * .64 - world.diplomacy.frenchFatigue * .25);
  const fiscal = nation.budget ? Math.min(12, Math.ceil(Math.max(0, fiscalProfile(world, nation).reserve - nation.treasury) / 2200)) : 0;
  const influence = advisorModifier(world, 'diplomatic');
  return { occupied, lost, territory, exhaustion,
    fiscal, influence, willingness: territory + exhaustion + fiscal + influence - nation.profile.resolve };
}

function provinceTerms(world, nation, facts) {
  const name = id => world.military.provinces.get(id).name;
  const { occupied, lost } = attitude(world, nation, facts);
  return [
    ...occupied.map(row => ({ id: row.id, name: name(row.id), direction: 'gain' })),
    ...lost.map(row => ({ id: row.id, name: name(row.id), direction: 'lose' })),
  ];
}

function activeFightWith(world, countryId) {
  const military = world.military;
  if (world.relations) return [...military.battles.values()].some(battle => battle.endedAt === null &&
    (battle.countries ? battle.countries.includes(military.playerCountryId) && battle.countries.includes(countryId) :
      battle.armyIds.some(id => military.troops.get(id)?.countryId === countryId)));
  if ([...military.troops.values()].some(army => army.countryId === countryId && army.battleId)) return true;
  return [...military.battles.values()].some(battle => {
    const area = military.territory.get(battle.provinceId);
    return !battle.endedAt && (area.ownerId === countryId || area.controllerId === countryId);
  });
}

function domesticTreatyEffect(indemnity, term) {
  const payment = indemnity < 0 ? Math.ceil(-indemnity / 9000) * 2 : -Math.ceil(indemnity / 18000);
  const national = -3 + payment + (term?.direction === 'lose' ? 9 : term ? -2 : 0);
  return { national, regional: term?.direction === 'lose' ? 8 : 0, provinceId: term?.id ?? null };
}

export function previewTreaty(world, { countryId, indemnity, provinceId }) {
  const { diplomacy } = world;
  const nation = diplomacy.nations.get(countryId);
  if (world.time.ended) return { error: 'キャンペーンは終了しています。' };
  if (!nation?.atWar) return { error: '交戦中の相手国を選んでください。' };
  if (!diplomacy.rules.indemnities.includes(indemnity)) return { error: '賠償額が無効です。' };
  const facts = diplomaticFacts(world);
  const terms = provinceTerms(world, nation, facts);
  const term = provinceId ? terms.find(row => row.id === provinceId) : null;
  if (provinceId && !term) return { error: '当事国が占領する相手領から割譲地を選んでください。' };
  const { willingness, territory, exhaustion, fiscal, influence } = attitude(world, nation, facts);
  const demand = Math.round(indemnity / 1800) + (term?.direction === 'gain' ? 20 : term ? -20 : 0);
  const taxChange = term ? (term.direction === 'gain' ? 1 : -1) * diplomacy.rules.territoryTax : 0;
  const domestic = domesticTreatyEffect(indemnity, term);
  const error = activeFightWith(world, countryId) ? '相手国の部隊と会戦中です。'
    : indemnity > nation.treasury ? '相手国の国庫では賠償を支払えません。'
    : indemnity < 0 && -indemnity > world.economy.account.treasury ? '自国の国庫では賠償を支払えません。' : '';
  const player = world.military.playerCountryId;
  const pair = bilateral(world, player, countryId);
  if (pair?.war && !error) {
    const clauses = [];
    if (indemnity) clauses.push({ kind: 'indemnity', from: indemnity > 0 ? countryId : player,
      to: indemnity > 0 ? player : countryId, amount: Math.abs(indemnity) });
    if (term) clauses.push({ kind: 'cession', from: term.direction === 'gain' ? countryId : player,
      to: term.direction === 'gain' ? player : countryId, provinceId: term.id });
    const settlement = { warId: pair.war.id, opponent: countryId, clauses };
    const quote = previewCongress(world, player, settlement);
    const counterparty = quote.approvals?.find(row => row.id === countryId);
    return { countryId, indemnity, term, willingness: counterparty?.pressure, demand: counterparty?.required,
      taxChange, domestic, accepted: quote.accepted ?? false, error: quote.error ?? '', assessment: counterparty, settlement };
  }
  return { countryId, indemnity, term, willingness, demand, territory, exhaustion, fiscal, influence, taxChange, domestic,
    accepted: !error && (willingness >= demand ||
      (!indemnity && !term && bilateral(world, world.military.playerCountryId, countryId)?.war?.offer === true)), error };
}

export function concludeTreaty(world, command) {
  const quote = previewTreaty(world, command);
  if (quote.error) return { error: quote.error };
  if (!quote.accepted) return { error: 'いまの条件では相手国が講和に応じません。' };
  const { diplomacy, military } = world;
  const nation = diplomacy.nations.get(quote.countryId);
  const player = military.playerCountryId;
  if (world.relations) {
    const result = executeWorldOrder(world, player, { type: 'congress', ...quote.settlement });
    if (result.territory?.length) refreshConstructionSites(world);
    return result;
  }
  const before = coalitionMembers(diplomacy).length;
  const territory = [];
  for (const area of world.territory) {
    const owner = area.ownerId;
    const controller = area.controllerId;
    if (quote.term?.id === area.id) {
      area.ownerId = area.controllerId = quote.term.direction === 'gain' ? player : nation.id;
    } else if ((owner === nation.id && controller !== military.internalEnemyId) || controller === nation.id) {
      area.controllerId = owner;
    }
    if (owner !== area.ownerId || controller !== area.controllerId) territory.push(area);
  }
  settleTreatyFinances(world, quote.indemnity, quote.taxChange);
  if (quote.term?.direction === 'gain') {
    for (const other of diplomacy.nations.values()) {
      const regionalInterest = other.profile.concerns?.includes(quote.term.id) ? 7 : 0;
      other.annexAlarm += 18 * other.proximity + regionalInterest;
    }
  }
  nation.treasury -= quote.indemnity;
  if (world.nations) nationalAccount(world, nation.id).treasury -= quote.indemnity;
  nation.atWar = false;
  if (nation.budget) Object.assign(nation.budget, { stance: 'neutral', reason: '講和が成立し、停戦を維持します。', offer: null });
  nation.truceUntil = diplomacy.day + diplomacy.rules.truceDays;
  diplomacy.frenchFatigue = Math.max(0, diplomacy.frenchFatigue - (before > 1 ? 8 : 16));
  if (world.nations) world.nations.states[player].fatigue = diplomacy.frenchFatigue;
  withdrawTreatyArmies(world, nation.id);
  if (quote.term) refreshConstructionSites(world);
  const title = `${nation.name}と講和`;
  const payment = quote.indemnity > 0 ? `賠償 ${quote.indemnity.toLocaleString('ja-JP')} リーヴルを受領。`
    : quote.indemnity < 0 ? `賠償 ${(-quote.indemnity).toLocaleString('ja-JP')} リーヴルを支払い。` : '';
  const cession = quote.term ? `${quote.term.name}を${quote.term.direction === 'gain' ? '獲得' : '割譲'}。` : '';
  const breakup = before > 1 && coalitionMembers(diplomacy).length < 2
    ? (player === 'fr' ? '対仏大同盟は解散しました。' : '敵対同盟は解散しました。') : '';
  dipEvent(world, title, [payment, cession, `${diplomacy.rules.truceDays} 日間の停戦。`, breakup].join(''));
  applyTreatyUnrest(world, { ...quote.domestic, title });
  diplomacy.revision++;
  return { title, territory };
}

export function diplomacyView(world) {
  const { diplomacy } = world;
  const facts = diplomaticFacts(world);
  const members = coalitionMembers(diplomacy);
  const countries = [...diplomacy.nations.values()].map(nation => {
    const readiness = attitude(world, nation, facts);
    const relation = bilateral(world, world.military.playerCountryId, nation.id);
    const storedOffer = relation?.war?.offer;
    const peaceOffer = storedOffer === true ? { countryId: nation.id, indemnity: 0, provinceId: null } : nation.budget?.offer;
    return {
      id: nation.id, name: nation.name, atWar: nation.atWar, relation,
      warAims: world.relations && !nation.atWar ? availableWarAims(world, world.military.playerCountryId, nation.id) : [],
      structuredOffer: typeof storedOffer === 'object' ? storedOffer : null,
      truceDays: Math.max(0, nation.truceUntil - diplomacy.day),
      fatigue: nation.fatigue, losses: nation.lastLosses, lastAid: nation.lastAid,
      motive: nation.profile.motive, ...participation(world, nation, facts, members.length),
      budget: nation.budget, treatyOffer: nation.atWar && peaceOffer && previewTreaty(world, peaceOffer).accepted ? peaceOffer : null,
      willingness: readiness.willingness, territoryScore: readiness.territory, exhaustionScore: readiness.exhaustion,
      terms: nation.atWar ? provinceTerms(world, nation, facts) : [],
    };
  });
  return { countries, player: world.military.playerCountryId, members: members.map(nation => nation.id), indemnities: diplomacy.rules.indemnities,
    frenchFatigue: diplomacy.frenchFatigue, events: diplomacy.events, revision: diplomacy.revision };
}
