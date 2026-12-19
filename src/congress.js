import { aimFulfilled, assessTreatySide, regimeWarTerms, warProvinceValue } from './war-aims.js';
import { withNationalContext } from './national-contexts.js';
import { mergeFiscalObligations } from './finance.js';
import { imperialDefenseCommitment } from './imperial-diet.js';
import { formationDefense } from './state-formation.js';
import { createSuccessorCountry, retireStatehoodCountry, transferSovereignProvince } from './statehood.js';
import { HOUR_MS } from './world.js';
import { bilateral, bilateralBattle, clearBilateralMarches, settleWarPair, synchronizeRelations, worldCountryName, worldDecision } from './relations.js';
import { nationalAccount } from './nations.js';
import { shiftProvincePopulation } from './population.js';
import { applyTreatyUnrest } from './society.js';
import { transitionNationalPolitics } from './politics.js';
import { containmentCommitment } from './diplomatic-accords.js';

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

// Independent wars against the same defeated power can be negotiated together.
export function settlementSummits(world, conflicts = congressWars(world)) {
  const candidates = new Map();
  for (const group of conflicts.values()) {
    if (group.pairs.length !== 1) continue;
    const pair = group.pairs[0], war = pair.war;
    if (world.time.timestamp - war.since < 180 * congressDay) continue;
    for (const loser of pair.countries) {
      const state = world.nations.states[loser];
      const capital = world.military.territory.get(state.government.capital);
      if (!capital || state.fatigue < 30 || capital.ownerId !== loser || capital.controllerId === loser) continue;
      if (!candidates.has(loser)) candidates.set(loser, { holder: capital.controllerId, pairs: [] });
      candidates.get(loser).pairs.push(pair);
    }
  }
  const summits = new Map();
  for (const [loser, { holder, pairs }] of candidates) {
    const belligerents = pairs.map(pair => pair.countries.find(id => id !== loser));
    if (!belligerents.includes(holder)) continue;
    const negotiators = belligerents.filter(id => id !== holder && bilateral(world, holder, id)?.alliance &&
      !belligerents.some(other => bilateral(world, id, other)?.war));
    if (!negotiators.length) continue;
    const winners = new Set([holder, ...negotiators]);
    const included = pairs.filter(pair => pair.countries.some(id => winners.has(id)));
    const id = Math.min(...included.map(pair => pair.war.id));
    summits.set(id, { id, summit: true, camps: [winners, new Set([loser])], pairs: included,
      since: Math.min(...included.map(pair => pair.war.since)) });
  }
  return summits;
}

export function joinWarConference(world, actor, { warId, defender }) {
  const group = congressWars(world).get(warId);
  const root = group?.pairs.find(pair => pair.war.id === warId);
  const war = root?.war;
  if (!war || !world.nations.states[actor]?.government.seat || (defender && defender !== war.defender) ||
      group.camps.some(camp => camp.has(actor))) return { error: '参加できる防衛戦争を選んでください。' };
  const tie = bilateral(world, actor, war.defender);
  if (!tie?.alliance && !tie?.guarantees?.includes(actor) && tie?.protector !== actor &&
      !containmentCommitment(world, actor, war.defender, war.attacker) && !formationDefense(world, actor, war.defender) && !imperialDefenseCommitment(world, actor, war.defender, war.attacker)) {
    return { error: '共同防衛、防衛同盟、独立保障または保護条約が必要です。' };
  }
  if (world.time.timestamp - war.since > 90 * congressDay) return { error: '参戦要請の期限を過ぎています。' };
  for (const enemy of group.camps[war.attackCamp ?? 0]) {
    const row = bilateral(world, actor, enemy);
    if (!row || row.alliance || row.protector || row.war || (row.truce ?? -Infinity) > world.relations.day || row.nonAggressionUntil > world.relations.day ||
        world.nations.states[enemy].government.status === 'annexed') {
      return { error: '対立する同盟、交戦または停戦があるため参戦できません。' };
    }
  }
  return { targets: [...group.camps[war.attackCamp ?? 0]], conflictId: warId, defensiveJoin: true, attackCamp: 1 - (war.attackCamp ?? 0), type: 'war',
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
  return { id: group.id, summit: Boolean(group.summit), camps, opponents, aims: group.pairs.flatMap(pair => Object.entries(pair.war.aims ?? {}).map(([id, aim]) => ({ id, label: aim.label, target: pair.countries.find(country => country !== id) }))), capitals: Object.fromEntries(camps.flat().map(id => [id, world.nations.states[id].government.capital])), territory: disputed.map(area => ({
    ...area, origin: world.nations.provinces[area.id].origin,
  })) };
}

export function congressView(world) {
  if (!world.relations) return undefined;
  const player = world.military.playerCountryId;
  const conflicts = congressWars(world);
  const conferences = [];
  for (const group of conflicts.values()) {
    const member = group.camps.some(camp => camp.has(player));
    if (!member || group.pairs.length > 1) {
      const view = congressWarView(world, group, player);
      if (view) conferences.push(view);
    }
    if (!member) continue;
    for (const pair of group.pairs) {
      if (!pair.countries.includes(player)) continue;
      conferences.push({ ...congressWarView(world, conferenceForPair(pair), player),
        opponent: pair.countries.find(id => id !== player) });
    }
  }
  for (const group of settlementSummits(world, conflicts).values()) {
    if (group.camps.some(camp => camp.has(player))) conferences.push(congressWarView(world, group, player));
  }
  return conferences;
}

export function evaluateConference(world, group) {
  const holdings = new Map();
  for (const area of world.territory) {
    if (!holdings.has(area.ownerId)) holdings.set(area.ownerId, []);
    holdings.get(area.ownerId).push(area);
  }
  return Object.fromEntries(group.camps.flatMap(camp => [...camp]).map(id =>
    [id, assessTreatySide(world, group.pairs, id, holdings, group.since)]));
}

export function conferenceForPair(pair) {
  const war = pair.war;
  return { id: war.id, since: war.since, camps: [new Set([war.attacker]), new Set([war.defender])], pairs: [pair] };
}

export function conferenceSphereBasis(world, from, to, position, owned) {
  const loser = world.nations.states[from];
  const capital = loser.government.capital;
  const territory = owned ?? world.territory.filter(area => area.ownerId === from);
  if (territory.some(area => area.id === capital && area.controllerId === to)) return true;
  if (!world.governance?.shared || bilateral(world, from, to)?.war?.aims?.[to]?.kind !== 'sphere' ||
      !position || position.fatigue < 66 || position.support > 40 || position.pressure < 66) return false;
  const population = territory.reduce((sum, area) => sum + world.nations.provinces[area.id].population, 0);
  const occupied = territory.reduce((sum, area) => sum +
    (area.controllerId === to ? world.nations.provinces[area.id].population : 0), 0);
  return population > 0 && occupied / population >= .48;
}

function aggregateTerms(world, group, clauses, outlook) {
  const countries = new Set(group.camps.flatMap(camp => [...camp]));
  const holdings = new Map();
  const money = new Map();
  const regimes = new Map();
  const annexed = new Map();
  const charters = [];
  const subjects = new Map();
  const security = [];
  const used = new Set();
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
    const key = [kind, from, to, provinceId, clause.template].join(':');
    if (used.has(key)) return reject('同じ条項を重複指定できません。');
    used.add(key);
    const target = world.nations.states[to];
    if (!target) return reject('条項の相手国が無効です。');
    if (kind !== 'release' && !opposed(from, to)) return reject('条項は会議に参加する交戦国間で設定してください。');
    if (kind === 'indemnity') {
      if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 100000) return reject('賠償額を1〜100,000の整数で指定してください。');
      money.set(from, (money.get(from) ?? 0) - amount);
      money.set(to, (money.get(to) ?? 0) + amount);
      score[from] += Math.ceil(amount / 1800);
      score[to] -= Math.ceil(amount / 2400);
    } else if (kind === 'charter') {
      const template = clause.template && world.statehoodRules.find(row => row.id === clause.template);
      if (!world.governance?.shared || (clause.template && (!template || ['union','republic','dynasty','colonial'].includes(template.path) || Date.parse(template.from) > world.time.timestamp ||
          world.statehood.transformations[template.id] || charters.some(row => row.template?.id === template.id)))) {
        return reject('この国家構想は現在選べません。');
      }
      const ids = template?.provinces ?? [provinceId];
      const capital = template?.capital ?? provinceId;
      const occupied = ids.map(id => world.military.territory.get(id));
      const remaining = world.territory.filter(area => area.ownerId === from && !ids.includes(area.id));
      if (!occupied.every(area => area?.ownerId === from && area.controllerId === to && !holdings.has(area.id)) ||
          (!remaining.length && [...world.military.hostilities.get(from)].some(id => !opposed(from, id)))) {
        return reject('新国家の設立には指定州の占領と、政府を解体する場合は他戦争の終結が必要です。');
      }
      for (const area of occupied) {
        nominate(area, to);
        holdings.get(area.id).charter = true;
      }
      score[from] += 11;
      charters.push({ from, to, ids, capital, template });
    } else if (kind === 'cession' || kind === 'release') {
      const area = world.military.territory.get(provinceId);
      if (!area || area.ownerId !== from || !opposed(from, area.controllerId) || holdings.has(area.id) ||
          (kind === 'cession' ? area.controllerId !== to : world.nations.provinces[provinceId].origin !== to ||
            !world.nations.profiles[to] || countries.has(to))) return reject('割譲・解放にはこの戦争で占領した未指定の領土が必要です。');
      nominate(area, to);
    } else if (['guarantee', 'arms-limit', 'commerce', 'renounce', 'succession'].includes(kind)) {
      const pair = bilateral(world, from, to);
      const capital = world.nations.states[from].government.capital;
      if (kind === 'arms-limit' && (!Number.isSafeInteger(clause.ceiling) ||
          clause.ceiling < 400 || clause.ceiling > 100000)) return reject('軍備上限は400〜100,000人の整数で指定してください。');
      if (kind === 'renounce' && pair.protector !== from) return reject('独立を承認できる宗主国を選んでください。');
      if (kind === 'succession' && (!['royal', 'constitutional'].includes(world.nations.states[from].regime) ||
          world.military.territory.get(capital)?.controllerId !== to)) return reject('王朝協定の強制には君主国の首都を占領する必要があります。');
      if (kind === 'commerce' && !world.territory.some(area => area.ownerId === from && world.military.provinces.get(area.id).port)) {
        return reject('通商権を認める国には港が必要です。');
      }
      if (security.some(term => term.kind === kind && bilateral(world, term.from, term.to) === pair)) return reject('安全保障条項が重複しています。');
      security.push(clause);
      score[from] += ({ guarantee: 8, 'arms-limit': 22, commerce: 14, renounce: 21, succession: 25 })[kind];
      score[to] -= 8;
    } else if (['subject', 'sphere', 'annex', 'restore', 'regime'].includes(kind)) {
      const owned = world.territory.filter(area => area.ownerId === from);
      const capital = world.nations.states[from].government.capital;
      const hasBasis = kind === 'sphere' ? conferenceSphereBasis(world, from, to, outlook[from], owned)
        : owned.some(area => area.id === capital && area.controllerId === to);
      if (kind === 'sphere' && !hasBasis) return reject('勢力圏には首都占領、または大規模な占領と継戦不能の裏付けが必要です。');
      if (!owned.length || !hasBasis ||
          (kind === 'annex' && (owned.some(area => area.controllerId !== to || holdings.has(area.id)) ||
            [...world.military.hostilities.get(from)].some(id => !opposed(from, id))))) return reject('首都の占領が必要です。併合には全領制圧と他戦争の終結も必要です。');
      if (annexed.has(from) || subjects.has(from) || regimes.has(from)) return reject('同じ国に複数の体制条項を指定できません。');
      if (kind === 'subject' || kind === 'sphere') {
        if ((target.government.protector ?? null) || world.nations.states[from].government.protector) return reject('保護国の重複はできません。');
        subjects.set(from, to);
      } else if (kind === 'restore') {
        if (from !== 'fr' || !['empire', 'consulate', 'terror', 'republic', 'directory'].includes(world.nations.states[from].regime)) {
          return reject('王政復古の条件を満たしていません。');
        }
        regimes.set(from, 'constitutional');
      } else if (kind === 'regime') {
        if (!regimeWarTerms.includes(clause.regime) || world.nations.states[from].regime === clause.regime) {
          return reject('変更後の政体を選んでください。');
        }
        regimes.set(from, clause.regime);
      } else {
        annexed.set(from, to);
        for (const area of owned) {
          holdings.set(area.id, { area, from, to });
          score[to] -= 8;
        }
      }
      score[from] += kind === 'annex' ? 90 : ['subject', 'sphere'].includes(kind) ? 44 : 26;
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
  if (security.some(term => annexed.has(term.from) || annexed.has(term.to))) return reject('併合される国は安全保障条項に署名できません。');
  return { score, holdings, money, annexed, subjects, regimes, security, charters };
}

export function previewCongress(world, actor, { warId, opponent, summit, clauses = [] }, evaluation, selectedGroup) {
  if (!world.relations || world.time.ended || !Number.isSafeInteger(warId) || !Array.isArray(clauses) || clauses.length > 12) {
    return { error: '会議または条項が無効です。' };
  }
  const bilateralWar = opponent && bilateral(world, actor, opponent);
  if (opponent && summit) return { error: '個別講和と合同会議を同時に指定できません。' };
  const group = selectedGroup ?? (opponent ? bilateralWar?.war?.id === warId && conferenceForPair(bilateralWar) :
    (summit ? settlementSummits(world) : congressWars(world)).get(warId));
  if (!group?.camps.some(camp => camp.has(actor))) return { error: '参加している戦争を選んでください。' };
  if (group.pairs.some(pair => bilateralBattle(world, ...pair.countries))) return { error: '会議参加国同士の会戦が継続中です。' };
  const outlook = evaluation ?? evaluateConference(world, group);
  const terms = aggregateTerms(world, group, clauses, outlook);
  if (terms.error) return terms;
  const approvals = Object.entries(terms.score).map(([id, threshold]) => {
    const position = outlook[id];
    const unmet = group.pairs.reduce((value, pair) => {
      const aim = pair.war.aims?.[id];
      const enemy = pair.countries.find(country => country !== id);
      if (!aim || aimFulfilled(aim, id, enemy, clauses)) return value;
      return value + (aim.provinceId && world.military.territory.get(aim.provinceId)?.controllerId === id ? 12 : 0);
    }, 0);
    const leverage = Math.min(12, Math.floor(position.contribution / 5));
    const concessions = threshold > 14 ? leverage : 0;
    const benefit = threshold < 14 ? 6 : 0;
    const required = threshold + unmet + concessions - benefit;
    return { ...position, required, accepts: id === actor || position.pressure >= required };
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
  const releaseSignatories = new Map([...terms.holdings].map(([id, { area }]) => [id, area.controllerId]));
  for (const [id, balance] of terms.money) {
    nationalAccount(world, id).treasury += balance;
    const transfers = world.nations.states[id].transfers;
    transfers.indemnityIn = (transfers.indemnityIn ?? 0) + Math.max(0, balance);
    transfers.indemnityOut = (transfers.indemnityOut ?? 0) + Math.max(0, -balance);
  }
  for (const [id, { area, from, to, charter }] of terms.holdings) {
    if (charter) continue;
    if (world.governance?.shared) {
      transferSovereignProvince(world, area, from, to, terms.annexed.has(from) ? 'annex' : 'cession');
      changed.set(id, area);
      continue;
    }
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
  for (const pair of group.pairs) {
    settleWarPair(world, pair, (order.clauses ?? []).filter(term =>
      term.kind !== 'release' || pair.countries.includes(releaseSignatories.get(term.provinceId))),
      quote.approvals.filter(row => pair.countries.includes(row.id)), participants);
  }
  for (const { from, to, ids, capital, template } of terms.charters) {
    const origin = template?.origin ?? world.statehood.foundations[from]?.origin ?? from;
    createSuccessorCountry(world, { origin, name: template?.name ?? world.military.provinces.get(capital).name + '新政府',
      capital, provinces: ids, regime: template?.regime ?? 'constitutional', sponsor: to,
      status: 'satellite', template: template?.id });
    for (const id of ids) changed.set(id, world.military.territory.get(id));
  }
  for (const { kind, from, to, ceiling } of terms.security) {
    const pair = bilateral(world, from, to);
    const nation = world.nations.states[from];
    const until = world.time.timestamp + 3 * 365 * congressDay;
    if (kind === 'guarantee') pair.guarantees = [...new Set([...(pair.guarantees ?? []), from])];
    if (kind === 'arms-limit') {
      nation.militaryLimits = [...(nation.militaryLimits ?? []).filter(row => row.until > world.time.timestamp && row.guarantor !== to),
        { ceiling, until, guarantor: to }];
    }
    if (kind === 'commerce') pair.privilegedTrade = { buyer: to, until };
    if (kind === 'succession') pair.dynasty = true;
    if (kind === 'renounce') {
      pair.protector = null;
      world.nations.states[to].government.protector = null;
    }
  }
  for (const [id, to] of terms.subjects) {
    bilateral(world, id, to).protector = to;
    world.nations.states[id].government.protector = to;
    world.nations.states[id].government.dependency = (order.clauses ?? []).find(row =>
      row.from === id && row.to === to && ['sphere','subject'].includes(row.kind)).kind === 'subject' ? 'protectorate' : 'sphere';
  }
  for (const [id, regime] of terms.regimes) {
    const nation = world.nations.states[id];
    nation.regime = regime;
    if (id === world.military.playerCountryId || world.nationalContexts?.[id]) {
      withNationalContext(world, id, () => transitionNationalPolitics(world, regime));
    }
    nation.government.legitimacy = Math.max(49, nation.government.legitimacy);
  }
  for (const [id, winner] of terms.annexed) {
    if (world.governance?.shared) {
      retireStatehoodCountry(world, id, winner, 'annex');
      continue;
    }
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
  const clauses = order.clauses ?? [];
  const description = clauses.map(row => {
    const label = ({ cession: '割譲', release: '解放', charter: '新国家の設立', indemnity: '賠償', regime: '政体変更', restore: '王政復古',
      subject: '保護国化', annex: '併合', sphere: '勢力圏', succession: '王朝協定', renounce: '独立承認',
      guarantee: '独立保障', 'arms-limit': '軍備制限', commerce: '通商権' })[row.kind];
    const value = row.provinceId ? ' ' + world.military.provinces.get(row.provinceId).name :
      row.amount ? ' ' + row.amount.toLocaleString('ja-JP') : '';
    return label + value + '（' + worldCountryName(world, row.from) + ' → ' + worldCountryName(world, row.to) + '）';
  }).join('、');
  for (const pair of group.pairs) {
    clearBilateralMarches(world, ...pair.countries);
    worldDecision(world, 'peace', pair.countries, description || '相互に占領地を返還して停戦。');
  }
  world.economy.revision++;
  for (const id of participants) {
    if (id !== world.military.playerCountryId && !world.nationalContexts?.[id]) continue;
    const surrendered = [...terms.holdings.values()].filter(row => row.from === id).length;
    const acquired = [...terms.holdings.values()].filter(row => row.to === id).length;
    const indemnity = terms.money.get(id) ?? 0;
    const restitution = Math.ceil(Math.abs(indemnity) / 9000) * (indemnity < 0 ? 2 : -1);
    withNationalContext(world, id, () => applyTreatyUnrest(world, {
      title: '講和成立', national: 4 * surrendered - 2 * acquired - 3 + restitution,
    }));
  }
  const title = order.opponent ? '個別講和が成立' : order.summit ? '戦後秩序の合同会議が成立' : '講和会議が成立';
  const detail = participants.map(id => worldCountryName(world, id)).join('・') + 'が署名。' + (description || '相互に占領地を返還。');
  if (!order.opponent) worldDecision(world, 'congress', participants, detail);
  if (clauses.length) worldDecision(world, 'substantive-peace', participants, detail);
  return { title, detail, territory: [...changed.values()] };
}
