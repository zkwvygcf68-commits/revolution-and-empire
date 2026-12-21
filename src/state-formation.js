import { isStatuteEnacted } from './statutes.js';
import { imperialFormationBlock } from './imperial-diet.js';
import { HOUR_MS } from './world.js';
import { aiControls, issueAiOrder } from './governance.js';
import { bilateral, diplomaticOutreachCeiling, synchronizeRelations, worldCountryName } from './relations.js';
import { nationalAccount, nationalWar } from './nations.js';
import { isMonarchy } from './institutions.js';
import { refreshConstructionSites } from './construction.js';
import { refreshDevelopmentEffects } from './development.js';
import { withNationalContext } from './national-contexts.js';
import { retireStatehoodCountry, statehoodEvent, transferSovereignProvince } from './statehood.js';
import { quoteDiplomaticAccord } from './diplomatic-accords.js';

const formationDay = 24 * HOUR_MS;
const routeNames = {
  federation: '連邦協定', integration: '外交統合', dynastic: '同君連合',
  congress: '講和会議後の形成', recognition: '国際承認',
};
const memberRoutes = new Set(['federation', 'dynastic']);

function signatory(record, id) {
  return record.leader === id || record.partners.includes(id) && !Object.hasOwn(record.departures ?? {}, id);
}

export function activeFormation(world, id, at = world.time.timestamp) {
  if (!world.statehood?.formations) return;
  for (const record of Object.values(world.statehood.formations)) {
    if (record.leader === id && record.at <= at && (record.endedAt === null || at < record.endedAt)) {
      return world.formationRules?.find(row => row.id === record.id);
    }
  }
}

export function formationDefense(world, a, b) {
  return Boolean(a !== b && world.statehood?.formations && Object.values(world.statehood.formations).some(record =>
    record.endedAt === null && memberRoutes.has(record.route) && signatory(record, a) && signatory(record, b)));
}

export function formationCrown(world, member) {
  if (!world.statehood?.formations || !isMonarchy(world.nations.states[member]?.regime)) return null;
  const treaty = Object.values(world.statehood.formations).find(record => record.route === 'dynastic' &&
    record.endedAt === null && record.partners.includes(member));
  if (!treaty || !isMonarchy(world.nations.states[treaty.leader].regime)) return null;
  const id = world.people?.courts[treaty.leader]?.head;
  return { leader: treaty.leader, id: world.people?.persons[id]?.status === 'living' ? id : null };
}

function formationParticipant(world, id, rule) {
  return world.statehood?.foundations[id] ? rule.successor === true && rule.leaders.includes(world.statehood.foundations[id].origin)
    : !rule.successor && rule.leaders.includes(id);
}

export function formationClaimsProvince(world, actor, province) {
  return world.formationRules?.some(rule => rule.routes.includes('congress') && !world.statehood.formations?.[rule.id] &&
    formationParticipant(world, actor, rule) && world.time.timestamp >= Date.parse(rule.from) &&
    rule.regimes.includes(world.nations.states[actor].regime) && rule.seats.includes(province));
}

function foreignHostility(world, id, ignore) {
  let threat = 0;
  for (const other of Object.keys(world.nations.profiles)) {
    if (ignore.includes(other)) continue;
    const tie = bilateral(world, id, other);
    threat = Math.max(threat, tie?.war ? 52 : (tie?.balanceAlarm ?? 0), Math.max(0, -(tie?.opinion ?? 0)) * .5);
  }
  return threat;
}

function partnerVote(world, leader, partner, route, participants) {
  const state = world.nations.states[partner];
  const sponsor = world.nations.states[leader];
  const relation = bilateral(world, leader, partner);
  if (!state || !relation) return { id: partner, score: 0, required: 48, reason: '独立した外交主体ではありません。' };
  const threatened = foreignHostility(world, partner, participants);
  const ratio = state.account.civilianPopulation / Math.max(1, sponsor.account.civilianPopulation);
  const cohesion = state.regime === sponsor.regime ? 10 : isMonarchy(state.regime) === isMonarchy(sponsor.regime) ? 4 : -13;
  const autonomy = route === 'integration' ? -22 - Math.min(ratio, 2) * 15 : route === 'dynastic' ? -18 - Math.min(ratio, 2) * 6 : 12;
  const fiscal = state.budget?.net < 0 ? 6 : 0;
  const score = Math.round(relation.opinion * .72 + threatened * .35 + (relation.tradeAccordUntil > world.relations.day ? 7 : 0) + cohesion + autonomy + fiscal);
  let reason;
  if (!aiControls(world, partner, 'diplomacy')) reason = '直接操作中の国は他国の提案で統合・加盟できません。';
  else if ((!relation.alliance && !relation.guarantees?.includes(leader)) || relation.opinion < 45) reason = '同盟または独立保障と友好度45以上が必要です。';
  else if (score < 48) reason = '安全保障・友好・自治の条件から署名の支持が不足しています。';
  return { id: partner, score, required: 48, reason };
}

function recognizers(world, actor, parties) {
  return Object.keys(world.nations.profiles).filter(id => {
    if (parties.includes(id)) return false;
    const other = world.nations.states[id];
    const tie = bilateral(world, actor, id);
    return aiControls(world, id, 'diplomacy') && other.government.seat && !other.government.protector &&
      !tie.war && (tie.balanceAlarm ?? 0) < 35 &&
      (tie.opinion >= 50 && (tie.alliance || tie.tradeAccordUntil > world.relations.day) || tie.opinion >= 70);
  });
}

function candidateFactions(world, rule) {
  return rule.seats.map(id => {
    const area = world.military.territory.get(id);
    return { id, name: world.military.provinces.get(id)?.name ?? id, owner: area?.ownerId ?? null, controlled: area?.controllerId === area?.ownerId && Boolean(area) };
  });
}

function hasCrownAgreement(world, a, b) {
  const left = world.people?.courts[a];
  const right = world.people?.courts[b];
  if (!left?.head || !right?.head || !bilateral(world, a, b)?.dynasty) return false;
  if (left.house && left.house === right.house) return true;
  return world.people.bonds.some(row => row.ended === null &&
    [a, b].every(id => row.people.some(person => {
      const definition = world.peopleRules.people[person];
      const house = world.people.courts[id].house;
      return world.people.persons[person]?.status === 'living' &&
        (definition.country === id || house && definition.house === house);
    })));
}

export function quoteStateFormation(world, actor, { action, formation, route }) {
  const records = world.statehood?.formations ?? {};
  const rule = world.formationRules?.find(row => row.id === formation);
  const state = world.nations?.states[actor];
  if (!world.governance?.shared || !rule || world.time.ended || !state?.government.seat) return { error: '存続する政府と国家構想を選んでください。' };
  const prior = records[formation];
  if (action === 'withdraw') {
    return prior?.endedAt === null && memberRoutes.has(prior.route) && signatory(prior, actor)
      ? { cost: 0, name: rule.name } : { error: '撤回できる連合協定を選んでください。' };
  }
  if (action !== 'form' || !rule.routes.includes(route) || !formationParticipant(world, actor, rule)) return { error: 'この政府が選べる形成手段を指定してください。' };
  const seats = candidateFactions(world, rule);
  const others = [...new Set(seats.map(row => row.owner))].filter(id => id && id !== actor);
  const joined = memberRoutes.has(route) || route === 'integration';
  const parties = joined ? [actor, ...others] : [actor];
  const votes = joined ? others.map(id => partnerVote(world, actor, id, route, parties)) : [];
  const recognition = recognizers(world, actor, parties);
  const transfer = route === 'integration' ? world.territory.filter(area => others.includes(area.ownerId)) : [];
  const cost = 8000 + rule.seats.length * 1250 + (route === 'integration' ? transfer.length * 175 + others.length * 3500 : others.length * 1500);
  const minimum = rule.recognition;
  const intendedMembers = joined ? others.filter(id => !rule.members?.includes(id) &&
    !(world.statehood.foundations[id] && rule.seats.includes(world.nations.states[id]?.government.capital))) : [];
  const active = Object.values(records).filter(row => row.endedAt === null);
  const requirements = [];
  if (formation === 'imperial-reform') {
    const assent = imperialFormationBlock(world,actor);
    if (assent) requirements.push(assent);
  }
  if (prior) requirements.push('この構想はすでに締結済みです。');
  if (active.some(record => parties.some(id => signatory(record, id)))) requirements.push('署名国には別の国家形成・連合が有効です。');
  if (world.time.timestamp < Date.parse(rule.from)) requirements.push(rule.from + '以降に交渉できます。');
  if (!rule.regimes.includes(state.regime)) requirements.push('現政体では構想を発議できません。');
  if (seats.some(row => !row.controlled) || !seats.some(row => row.owner === actor) || (joined ? !others.length : others.length)) {
    requirements.push(joined ? '中核州を発議国と署名候補国が所有・支配している必要があります。' : 'すべての中核州を自国が所有・支配している必要があります。');
  }
  if (intendedMembers.length) requirements.push(intendedMembers.map(id => worldCountryName(world, id)).join('・') +
    'はこの構想の加盟・統合範囲に含まれません。中核州の主権を講和または独立承認で確定してください。');
  for (const id of parties) {
    const country = world.nations.states[id];
    const seat = world.military.territory.get(country?.government.seat);
    if (!country || !seat || seat.ownerId !== id || seat.controllerId !== id ||
        country.government.status !== 'stable' || country.government.protector || nationalWar(world, id) ||
        world.nationalContexts[id]?.society.civilWar) requirements.push(worldCountryName(world, id) + 'に独立した平時の政府が必要です。');
    if (country && (country.government.legitimacy < (id === actor ? 60 : 48) || country.government.administration < .62)) {
      requirements.push(worldCountryName(world, id) + 'の正統性または行政能力が不足しています。');
    }
  }
  if (route === 'integration' && (transfer.some(area => area.controllerId !== area.ownerId) ||
      others.some(id => Object.values(world.nations.states).some(nation => nation.government.protector === id)))) {
    requirements.push('統合する国の占領問題と既存の従属関係を先に解決してください。');
  }
  if (route === 'dynastic' && (others.length !== 1 || !isMonarchy(state.regime) || others.some(id =>
    !isMonarchy(world.nations.states[id].regime) || !hasCrownAgreement(world, actor, id)))) requirements.push('二つの君主国に存続する王家の縁組と王朝協定が必要です。');
  if (route === 'congress' && !world.relations.settlements.some(row => row.endedAt > world.time.timestamp - 8 * 365 * formationDay &&
      row.clauses.some(clause => ['cession', 'release'].includes(clause.kind) && clause.to === actor &&
        rule.seats.includes(clause.provinceId) && world.military.territory.get(clause.provinceId).ownerId === actor))) {
    requirements.push('過去8年以内の講和条約で、構想の中核州を割譲または解放されている必要があります。');
  }
  if (rule.law && !isStatuteEnacted(world, actor, rule.law)) requirements.push('成立済みの法を必要とします（' + (world.statuteCatalogue.get(rule.law)?.name ?? rule.law) + '）。');
  if (state.account.treasury < cost) requirements.push('行政移行に必要な国庫が不足しています。');
  const structuralBlock = requirements.length > 0;
  if (recognition.length < minimum) requirements.push('第三国からの承認が' + minimum + '件必要です。');
  for (const vote of votes) if (vote.reason) requirements.push(worldCountryName(world, vote.id) + '　' + vote.reason);
  const partners = others.map(id => ({ id, name: worldCountryName(world, id) }));
  return { name: rule.name, route, cost, seats, partners, recognition, minimum, votes, transfer: transfer.length,
    requirements, structuralBlock, ...(requirements.length ? { error: requirements[0] } : {}) };
}

export function stateFormationView(world, actor) {
  const rows = (world.formationRules ?? []).filter(row => formationParticipant(world, actor, row));
  const records = Object.values(world.statehood?.formations ?? {}).filter(row => row.endedAt === null);
  return {
    options: rows.map(({ id, name, from, if: alternate, routes, goal }) =>
      ({ id, name, from, alternate, goal, routes: routes.map(value => ({ value, name: routeNames[value] })) })),
    agreements: records.map(record => ({ ...record, name: world.formationRules.find(row => row.id === record.id)?.name ?? record.id,
      routeName: routeNames[record.route], canWithdraw: memberRoutes.has(record.route) && signatory(record, actor),
      names: [record.leader, ...record.partners.filter(id => signatory(record, id))].map(id => worldCountryName(world, id)) })),
  };
}

function integrateMember(world, from, to, recognition) {
  const agreements = Object.keys(world.nations.profiles).filter(id => id !== from && id !== to).map(id =>
    [id, bilateral(world, from, id)]);
  const knowledge = world.development.nations[to]?.completed;
  for (const [key, at] of Object.entries(world.development.nations[from]?.completed ?? {})) {
    if (knowledge && (!Object.hasOwn(knowledge, key) || at < knowledge[key])) knowledge[key] = at;
  }
  for (const [id, former] of agreements) {
    const receiver = bilateral(world, to, id);
    if (former.truce !== null) receiver.truce = Math.max(receiver.truce ?? former.truce, former.truce);
    if (!recognition.includes(id)) continue;
    // A consenting third government renews only surviving rights and obligations.
    receiver.alliance ||= former.alliance;
    for (const field of ['access', 'guarantees']) {
      if (former[field]?.length) receiver[field] = [...new Set([...(receiver[field] ?? []),
        ...former[field].map(country => country === from ? to : country)])];
    }
    for (const field of ['nonAggressionUntil', 'tradeAccordUntil']) {
      if (former[field] > world.relations.day) receiver[field] = Math.max(receiver[field] ?? former[field], former[field]);
    }
  }
  const changed = world.territory.filter(area => area.ownerId === from);
  for (const area of changed) transferSovereignProvince(world, area, from, to, 'union');
  retireStatehoodCountry(world, from, to, 'formation');
  return changed;
}

function leaveFormation(world, record, actor) {
  const name = world.formationRules.find(row => row.id === record.id).name;
  const members = record.partners.filter(id => signatory(record, id));
  if (record.route === 'federation' && actor !== record.leader && members.length > 1) {
    record.departures ??= {};
    record.departures[actor] = world.time.timestamp;
    statehoodEvent(world, 'state-reorganized', [record.leader, ...members], worldCountryName(world, actor) + 'が' + name + 'を離脱。');
    synchronizeRelations(world);
    return;
  }
  record.endedAt = world.time.timestamp;
  if (record.route === 'dynastic') {
    const [partner] = record.partners;
    const government = world.nations.states[partner].government;
    if (government.protector === record.leader && government.dependency === 'dynastic-union') {
      government.protector = null;
      delete government.dependency;
      bilateral(world, record.leader, partner).protector = null;
    }
  }
  statehoodEvent(world, 'state-reorganized', [record.leader, ...record.partners],
    worldCountryName(world, actor) + 'の離脱により' + name + 'の協定が失効。');
  synchronizeRelations(world);
}

export function releaseFormationCountry(world, id) {
  for (const record of Object.values(world.statehood?.formations ?? {})) {
    if (record.endedAt !== null) continue;
    if (record.leader === id || memberRoutes.has(record.route) && signatory(record, id)) leaveFormation(world, record, id);
  }
}

export function commandStateFormation(world, actor, order) {
  const quote = quoteStateFormation(world, actor, order);
  if (quote.error) return quote;
  const { formation, route, action } = order;
  if (action === 'withdraw') {
    const record = world.statehood.formations[formation];
    leaveFormation(world, record, actor);
    return { title: record.endedAt === null ? '連合協定を離脱しました。' : '連合協定を終了しました。' };
  }
  const country = world.nations.states[actor];
  nationalAccount(world, actor).treasury -= quote.cost;
  country.transfers.reformExpense = (country.transfers.reformExpense ?? 0) + quote.cost;
  const partners = quote.partners.map(row => row.id);
  const record = { id: formation, leader: actor, partners, route, at: world.time.timestamp, endedAt: null, recognition: quote.recognition,
    provinces: quote.seats.map(row => row.id) };
  world.statehood.formations ??= {};
  world.statehood.formations[formation] = record;
  const territory = route === 'integration' ? partners.flatMap(from => integrateMember(world, from, actor, quote.recognition)) : [];
  if (route === 'dynastic') {
    const [partner] = partners;
    Object.assign(world.nations.states[partner].government, { protector: actor, dependency: 'dynastic-union' });
    bilateral(world, actor, partner).protector = actor;
  }
  if (route === 'federation') {
    for (const partner of partners) {
      const member = world.nations.states[partner];
      member.autonomousProvinces ??= {};
      for (const seat of quote.seats.filter(row => row.owner === partner)) {
        member.autonomousProvinces[seat.id] = Math.max(member.autonomousProvinces[seat.id] ?? -Infinity, world.time.timestamp + 5 * 365 * formationDay);
      }
    }
  }
  for (const other of Object.keys(world.nations.profiles)) {
    if (signatory(record, other) || record.recognition.includes(other) || !world.nations.states[other].government.seat) continue;
    const tie = bilateral(world, actor, other);
    const previouslyRival = tie.opinion < 0 || tie.balanceAlarm > 0;
    if (previouslyRival) tie.balanceAlarm = Math.min(100, (tie.balanceAlarm ?? 0) + (route === 'integration' || route === 'congress' ? 12 : 5));
  }
  country.soldiers = [...world.military.troops.values()].reduce((sum, army) => sum + (army.countryId === actor ? army.soldiers : 0), 0);
  refreshDevelopmentEffects(world, actor);
  withNationalContext(world, actor, () => refreshConstructionSites(world));
  synchronizeRelations(world);
  statehoodEvent(world, 'state-reorganized', [actor, ...partners], quote.name + 'が成立。' +
    routeNames[route] + 'を施行し、第三国' + quote.recognition.length + 'か国が承認。');
  return { title: quote.name + 'が成立しました。', territory };
}

export function advanceStateFormations(world) {
  for (const record of Object.values(world.statehood.formations ?? {})) {
    if (record.endedAt === null && record.route === 'dynastic' && !formationCrown(world, record.partners[0])) {
      leaveFormation(world, record, record.partners[0]);
    }
  }
  const changes = [];
  const prepared = new Set();
  for (const rule of world.formationRules ?? []) {
    if (world.statehood.formations?.[rule.id] || world.time.timestamp < Date.parse(rule.from)) continue;
    const actors = rule.successor ? Object.keys(world.statehood.foundations) : rule.leaders;
    for (const id of actors) {
      if (!aiControls(world, id, 'diplomacy') || !formationParticipant(world, id, rule)) continue;
      const state = world.nations.states[id];
      if (nationalAccount(world, id).treasury < Math.max(14000, (state.budget?.spending ?? 0) * 20) || state.credit < 40 ||
          (world.strategy.mode !== 'historical' && foreignHostility(world, id, [id]) < 23)) continue;
      const routes = rule.routes.map(route => {
        const order = { type: 'statehood', action: 'form', formation: rule.id, route };
        const quote = quoteStateFormation(world, id, order);
        return { order, quote, score: quote.error ? 0 : 55 + quote.recognition.length * 5 - quote.cost / 1500 + (route === 'federation' ? 7 : 0) };
      });
      const best = routes.filter(option => !option.quote.error).sort((a, b) => b.score - a.score)[0];
      if (!best) {
        const possible = routes.find(({ order, quote }) => !quote.structuralBlock && quote.seats &&
          ['federation', 'recognition', 'congress'].includes(order.route));
        if (possible && !prepared.has(id) && prepareStateFormation(world, id, rule, possible.quote)) prepared.add(id);
        continue;
      }
      const result = issueAiOrder(world, id, best.order, {
        goal: rule.goal, reason: '構想の中核州が確保され、署名国と第三国の支持を確認した。',
        choices: routes.map(row => ({ action: routeNames[row.order.route], score: Math.round(row.score) })),
        diplomatic: { recognized: best.quote.recognition, votes: best.quote.votes },
      });
      if (result.territory) changes.push(...result.territory);
      if (!result.error) break;
    }
  }
  return changes;
}

function prepareStateFormation(world, actor, rule, quote) {
  const state = world.nations.states[actor];
  const day = world.relations.day;
  const parties = new Set([actor, ...quote.partners.map(row => row.id)]);
  const available = target => {
    const other = world.nations.states[target];
    const pair = bilateral(world, actor, target);
    return aiControls(world, target, 'diplomacy') && other?.government.seat && !other.government.protector &&
      pair && !pair.war && !pair.protector && (pair.balanceAlarm ?? 0) < 35 && pair.opinion >= 16;
  };
  if (quote.votes.some(vote => vote.reason && !available(vote.id))) return false;
  const partners = quote.votes.filter(vote => vote.reason).map(vote => vote.id);
  const thirdCountries = quote.recognition.length < quote.minimum ? Object.keys(world.nations.profiles).filter(id =>
    !parties.has(id) && !quote.recognition.includes(id) && available(id)).sort((a,b) =>
    bilateral(world, actor, b).opinion - bilateral(world, actor, a).opinion || a.localeCompare(b)) : [];
  const reserve = Math.max(16000,(state.budget?.spending ?? 0)*20) + quote.cost;
  if (state.account.treasury < reserve) return false;
  for (const target of [...partners, ...thirdCountries]) {
    const pair = bilateral(world, actor, target);
    let type;
    if (partners.includes(target) && !pair.alliance && !pair.guarantees?.includes(actor) && pair.opinion >= 24) type = 'alliance';
    else if (!pair.alliance && !quoteDiplomaticAccord(world, actor, target, 'commercial-agreement').error &&
        !(pair.tradeAccordUntil > day)) type = 'commercial-agreement';
    else if (pair.opinion < diplomaticOutreachCeiling(pair,day) && state.account.treasury >= reserve + 12000 &&
        (pair.lastOutreach === undefined || day - pair.lastOutreach >= 90)) type = 'improve';
    if (!type) continue;
    const result = issueAiOrder(world, actor, { type, target }, { goal: rule.goal,
      reason: quote.name + 'の準備として' + worldCountryName(world,target) + 'との通商または外交関係を整える。',
      diplomatic: { target, formation: rule.id, recognition: quote.recognition, minimum: quote.minimum },
      fallback: '署名または承認が揃うまで構想の発議を見送る。' });
    if (!result.error) return true;
  }
  return false;
}
