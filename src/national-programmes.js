import { isStatuteEnacted, quoteStatuteOrder } from './statutes.js';
import { executeFiscalPolicy, fiscalOrderQuote, fiscalPercent } from './finance.js';
import { quoteInstitutionLaw } from './institutions.js';
import { applyRelationCommand, bilateral, worldCountryName, worldDecision } from './relations.js';
import { estimateNationalTrade } from './maritime.js';
import { quoteDiplomaticAccord } from './diplomatic-accords.js';
import { quoteNationalConstruction } from './construction.js';
import { withNationalContext } from './national-contexts.js';
import { aiControls } from './governance.js';
import { nationalAccount, nationalWar } from './nations.js';
import { adoptStatehoodIdentity, quoteStatehood, statehoodEvent } from './statehood.js';
import { canSendNationalAid, executeWorldOrder } from './world-orders.js';
import { HOUR_MS } from './world.js';

const programmeDay = 24 * HOUR_MS;
const programmeActions = {
  budget: ['budget', 'budget-plan'], autonomy: ['diplomacy', 'statehood'], capital: ['diplomacy', 'statehood'],
  union: ['diplomacy', 'statehood'], commerce: ['trade', 'trade'], embargo: ['trade', 'trade'],
  defense: ['diplomacy', 'alliance'], dynasty: ['diplomacy', 'dynasty'], subsidy: ['budget', 'aid'],
  institution: ['politics', 'institution'], equity: ['tax', 'fiscal-equity'], colony: ['politics', 'colonial-policy'],
  recall: ['politics', 'history-choice'], batavia: ['diplomacy', 'alliance'],
  works: ['construction', 'build'], bond: ['debt', 'fiscal-debt'], grain: ['trade', 'trade'],
  pact: ['diplomacy', 'non-aggression'], market: ['diplomacy', 'commercial-agreement'],
};

export function setupNationalProgrammes(world, data) {
  const events = new Map(data.events.map(row => [row.id, row]));
  for (const [id, profile] of Object.entries(data.profiles)) {
    const signed = events.get(profile.event);
    if (!world.nations.states[id] || signed?.country !== id || profile.tracks.length < 3 ||
        new Set(profile.tracks.map(track => track.id)).size !== profile.tracks.length ||
        profile.tracks.some(track => !signed.choices.some(choice => choice.id === track.id) ||
          events.get(track.followup)?.country !== id || track.works.some(type => !world.industryRules.projects[type]) ||
          track.law && !world.statuteCatalogue.has(track.law) ||
          track.regions.some(province => !world.military.provinces.has(province)))) throw Error('国家の進路データが無効です。');
  }
  for (const event of events.values()) {
    if (!data.profiles[event.country] || !(Date.parse(event.from) < Date.parse(event.until)) || !Number.isSafeInteger(event.window) ||
        event.window <= 0 || event.choices.length < 2 || new Set(event.choices.map(row => row.id)).size !== event.choices.length) {
      throw Error('国家の歴史分岐データが無効です。');
    }
    for (const { action } of event.choices) if (!Object.hasOwn(programmeActions, action?.kind) ||
      (action.partners ?? [action.target].filter(Boolean)).some(id => id === event.country || !world.nations.states[id]) ||
      (action.provinces ?? [action.province].filter(Boolean)).some(id => !world.military.provinces.has(id)) ||
      action.colony && !Object.hasOwn(world.colonyRules, action.colony) ||
      action.law && !world.statuteCatalogue.has(action.law) ||
      action.kind === 'works' && (!action.provinces?.length || !world.industryRules.projects[action.project]) ||
      ['bond', 'grain'].includes(action.kind) && (!Number.isSafeInteger(action.amount) || action.amount <= 0)) {
      throw Error('国家の進路に無効な効果があります。');
    }
  }
  world.programmeRules = data.profiles;
  world.programmeEvents = events;
}

export function nationalProgramme(world, id) {
  const definition = world.programmeRules?.[id];
  const option = world.history?.events[definition?.event]?.choice;
  return definition?.tracks.find(track => track.id === option) ?? null;
}

export function nationalProgrammeView(world, id, full = false) {
  const profile = world.programmeRules?.[id];
  if (!profile) return null;
  const selected = nationalProgramme(world, id);
  const opening = world.history.events[profile.event];
  const episode = track => {
    const rule = world.programmeEvents.get(track.followup);
    const entry = world.history.events[track.followup];
    return { event: rule.id, title: rule.title, from: rule.from, text: rule.text,
      choice: entry?.choice ? rule.choices.find(choice => choice.id === entry.choice)?.name : null,
      ready: Boolean(entry && !entry.choice && !entry.expired) };
  };
  const answer = { title: profile.title, selected: selected?.name ?? null,
    milestone: selected ? episode(selected) : null };
  if (!full) return answer;
  const rule = world.programmeEvents.get(profile.event);
  return { ...answer, description: profile.description, event: profile.event, from: rule.from,
    trigger: rule.text, ready: Boolean(opening && !opening.choice && !opening.expired),
    expired: Boolean(opening?.expired || !opening?.choice && world.time.timestamp > Date.parse(rule.until)),
    tracks: profile.tracks.map(track => ({ ...track, active: selected?.id === track.id, episode: episode(track) })) };
}

export function programmeConditions(world, id, when) {
  const nation = world.nations.states[id];
  const completedWorks = requirement => {
    const queue = world.nationalContexts?.[id]?.construction.current ??
      (world.construction.countryId === id ? world.construction.current : world.foreignConstruction.get(id));
    return [...(queue?.values() ?? [])].some(row => row.type === requirement.type && row.remaining === 0 &&
      requirement.provinces.includes(row.provinceId) && world.military.territory.get(row.provinceId).controllerId === id);
  };
  return (!when.warsWith || when.warsWith.every(other => Boolean(bilateral(world, id, other)?.war))) &&
    (!when.completedWorks || completedWorks(when.completedWorks)) &&
    (!when.partners || when.partners.every(other => world.nations.states[other]?.government.seat)) &&
    (!when.colonies || when.colonies.every(key => {
      const rule = world.colonyRules[key];
      const area = rule && world.military.territory.get(rule.port);
      return area?.ownerId === id && area.controllerId === id && !world.colonies[key].independent;
    })) &&
    (!when.careerExile || world.history.people.napoleon?.status === 'exiled') &&
    (when.maxLegitimacy === undefined || nation.government.legitimacy <= when.maxLegitimacy);
}

function programmePactPartner(world, id, plan) {
  const ranks = [];
  for (const target of plan.partners) {
    const pair = bilateral(world, id, target);
    const other = world.nations.states[target];
    if (!pair || !other?.government.seat || pair.war || pair.protector && pair.protector !== id && pair.protector !== target) continue;
    if (plan.kind === 'subsidy') {
      if (canSendNationalAid(world, id, target)) ranks.push({ target, score: other.fatigue });
      continue;
    }
    const opinion = pair.opinion;
    if (plan.kind === 'commerce' && (opinion < 12 || !Number.isFinite(estimateNationalTrade(world, id, { target, good: 'food', units: 50 })) ||
        (pair.privilegedTrade?.until > world.time.timestamp && pair.privilegedTrade.buyer !== id))) continue;
    if (['defense', 'batavia'].includes(plan.kind) && opinion < 24 && !pair.alliance) continue;
    if (plan.kind === 'dynasty' && (opinion < 28 || [world.nations.states[id].regime, other.regime]
      .some(regime => !['royal', 'constitutional', 'westminster', 'empire'].includes(regime)))) continue;
    ranks.push({ target, score: opinion + (pair.alliance ? 8 : 0) });
  }
  return ranks.sort((a, b) => b.score - a.score || a.target.localeCompare(b.target))[0]?.target;
}

function programmeRecall(world, id) {
  const career = world.history.people.napoleon;
  const napoleon = world.people.persons.napoleon;
  const nation = world.nations.states[id];
  const army = [...world.military.troops.values()].filter(row => row.countryId === id && row.soldiers >= 2200 &&
    row.morale >= 60 && row.land?.training >= 60 && !row.order && !row.battleId && !row.embarked &&
    world.military.territory.get(row.provinceId).controllerId === id)
    .sort((a, b) => b.soldiers - a.soldiers || a.id.localeCompare(b.id))[0];
  const contested = world.nationalContexts?.[id]?.society.civilWar ?? world.society.civilWar;
  return career?.status === 'exiled' && napoleon.status === 'exiled' && napoleon.health >= 26 &&
    career.peak >= 1800 && career.fieldDays >= 28 && (career.victories > 0 || Object.keys(career.occupations).length >= 2) &&
    career.merit >= 18 && career.armySupport >= 24 && nation.credit >= 30 && !contested && army ?
    { cost: 3200, army: army.id } : { error: '本人の健康、軍功と軍の支持、信用30、内戦の終結と訓練・士気60以上で駐留中の2,200人が必要です。' };
}

export function quoteProgrammeAction(world, id, plan) {
  if (!plan) return { cost: 0 };
  const country = world.nations.states[id];
  const account = nationalAccount(world, id);
  if (!country.government.seat) return { error: '執務できる政府が必要です。' };
  const local = key => {
    const area = world.military.territory.get(key);
    return area?.ownerId === id && area.controllerId === id;
  };
  const provinces = plan.provinces;
  if (plan.kind === 'autonomy') {
    if (!provinces.every(local)) return { error: '自治を認める州を実効支配する必要があります。' };
    const needed = provinces.filter(key => (country.autonomousProvinces?.[key] ?? -Infinity) <= world.time.timestamp);
    const cost = needed.length * 6000;
    return account.treasury < cost ? { error: '地域ごとに自治への移行費6,000が必要です。' } : { cost, provinces: needed };
  }
  if (plan.kind === 'budget' || plan.kind === 'equity') {
    const order = plan.kind === 'budget' ? { type: 'budget-plan', category: plan.category, rate: plan.rate } : { type: 'fiscal-equity' };
    if (plan.kind === 'equity' && country.fiscal.taxReformed) return { cost: 0, existing: true };
    const result = fiscalOrderQuote(world, id, order, { requestSupply: plan.kind === 'budget' });
    return result.error ? result : { cost:result.cashCost, order, supplyBill:result.supplyBill };
  }
  if (plan.kind === 'works') {
    return withNationalContext(world, id, () => {
      const choices = plan.provinces.filter(local);
      const queue = world.construction.countryId === id ? world.construction.current : world.foreignConstruction.get(id);
      const existing = [...(queue?.values() ?? [])].some(row =>
        row.type === plan.project && choices.includes(row.provinceId));
      if (existing) return { existing: true, cost: 0 };
      for (const provinceId of choices) {
        const order = { type: 'build', projectType: plan.project, provinceId };
        const quote = quoteNationalConstruction(world, id, order);
        if (!quote.error) return { order, cost: quote.cost, provinces: [provinceId] };
      }
      return { error: '候補地を実効支配し、建設資金と工期を確保する必要があります。' };
    });
  }
  if (plan.kind === 'bond') {
    const order = { type: 'fiscal-debt', action: 'domestic', amount: plan.amount };
    let result = fiscalOrderQuote(world, id, order);
    while (result.error && order.amount >= 1000) {
      order.amount = Math.floor(order.amount / 2);
      result = fiscalOrderQuote(world, id, order);
    }
    return result.error ? result : { cost: result.cashCost, authorization: result.amount, amount: result.amount, order };
  }
  if (plan.kind === 'pact' || plan.kind === 'market') {
    const type = programmeActions[plan.kind][1];
    const candidates = plan.partners.map(target => ({ target, ...quoteDiplomaticAccord(world, id, target, type) }))
      .filter(row => !row.error).sort((a, b) => Number(b.existing) - Number(a.existing) || b.pair.opinion - a.pair.opinion);
    const partner = candidates[0];
    return partner ? { order: { type, target: partner.target }, cost: 0, target: partner.target, existing: partner.existing } :
      { error: '協定を結べる友好国と、通商協定には利用できる交易路が必要です。' };
  }
  if (plan.kind === 'grain') {
    const contracts = world.governance?.shared || id !== world.military.playerCountryId
      ? country.contracts ?? [] : world.maritime.contracts;
    const candidates = plan.partners.map(target => {
      const order = { type: 'trade', target, good: 'food', units: plan.amount };
      return { order, target, price: estimateNationalTrade(world, id, order) };
    }).filter(row => Number.isFinite(row.price) && account.treasury >= row.price &&
      nationalAccount(world, row.target).food >= plan.amount).sort((a, b) => a.price - b.price);
    const partner = candidates[0];
    if (!partner) return { error: '開かれた交易路、相手の食料在庫、日次の輸入資金を確保してください。' };
    return { order: partner.order, cost: 0, authorization: partner.price, target: partner.target,
      existing: contracts.some(row => row.countryId === partner.target && row.good === 'food' && row.units >= plan.amount) };
  }
  if (plan.kind === 'capital' || plan.kind === 'union') {
    if (plan.kind === 'capital' && country.government.capital === plan.province) return { cost: 0, existing: true };
    const order = { type: 'statehood', action: plan.kind, provinceId: plan.province, target: plan.target, template: plan.template };
    const result = quoteStatehood(world, id, order);
    return result.error ? result : { cost: result.cost, order };
  }
  if (plan.kind === 'institution') {
    if (isStatuteEnacted(world, id, plan.law)) return { cost: 0, existing: true };
    const order = { type: 'institution', action: world.governance?.shared ? 'file' : 'enact', law: plan.law };
    const result = withNationalContext(world, id, () => world.governance?.shared ? quoteStatuteOrder(world, id, order) : quoteInstitutionLaw(world, id, plan.law));
    return result.error ? result : { cost: result.cost, order };
  }
  if (plan.kind === 'colony') {
    const rule = world.colonyRules[plan.colony];
    const state = world.colonies[plan.colony];
    if (!rule || !local(rule.port) || state.independent) return { error: '海外領の政府と港を支配する必要があります。' };
    if (plan.policy === 'autonomy' && state.autonomy >= 75 || plan.policy === 'abolish' && !state.bondage) return { cost: 0, existing: true };
    const cost = plan.policy === 'abolish' ? 4500 : 0;
    return account.treasury < cost ? { error: '制度の移行に必要な資金が不足しています。' } :
      { cost, order: { type: 'colonial-policy', action: plan.policy, colonyId: plan.colony } };
  }
  if (plan.kind === 'embargo') return world.nations.states[plan.target]?.government.seat ?
    { cost: 0, target: plan.target } : { error: '相手の政府が存在しません。' };
  if (plan.kind === 'recall') {
    const result = programmeRecall(world, id);
    return !result.error && account.treasury < result.cost ? { error: '政権移行の資金が不足しています。' } : result;
  }
  if (plan.kind === 'batavia' && (!local('amsterdam') || world.nations.states[id].regime !== 'republic' ||
      !Object.hasOwn(world.institutions[id].laws, 'equal-tax'))) {
    return { error: 'アムステルダムの実効支配、共和政、国内の等税改革が必要です。' };
  }
  const target = programmePactPartner(world, id, plan);
  if (!target) return { error: '有効な交易路・同盟と友好度、相手政府の受諾条件を満たす相手がいません。' };
  return { target, cost: plan.kind === 'subsidy' ? Math.round(1500 * fiscalPercent(country, 'aid')) : plan.kind === 'commerce' ? 2400 : 0,
    ...(plan.kind === 'subsidy' ? { order: { type: 'aid', target } } : {}) };
}

export function programmeAuthority(world, actor, order) {
  const plan = world.historyRules?.find(row => row.id === order.event && row.country === actor)?.choices.find(row => row.id === order.choice)?.action;
  if (!plan) return null;
  const [domain, type] = programmeActions[plan.kind];
  const permission = world.governance?.permissions[domain];
  const quote = quoteProgrammeAction(world, actor, plan);
  const allowed = domain === 'politics' && type === 'history-choice' ||
    Boolean(permission?.enabled && permission.orders.includes(type) && !quote.error && (quote.authorization ?? quote.cost) <= permission.limit);
  return { allowed, impact: plan.kind === 'union' ? 'cession' : plan.kind === 'bond' && quote.amount >= 30000 ? 'borrowing' : null };
}

export function programmeManualBlock(world, actor, action) {
  const domain = programmeActions[action?.kind]?.[0];
  return domain && world.governance?.mode === 'partial' && aiControls(world, actor, domain)
    ? 'この進路の実施に必要な分野をAIに委任中です。' : '';
}

export function programmeChoiceScore(world, id, choice, facts) {
  if (!choice.action) return 0;
  const needs = {
    war: facts.war ? 5 : 0, peace: !facts.war ? 4 : 0, unrest: facts.instability >= 17 ? 5 : 0,
    solvency: world.nations.states[id].credit >= 52 ? 3 : 0,
    food: world.nations.states[id].market.food >= 118 || (world.nations.states[id].distribution?.civilianFoodShortage ?? 0) > 0 ? 9 : 0,
    deficit: (world.nations.states[id].budget?.net ?? 0) < 0 ? 4 : 0,
    parliament: world.politics.rules.regimes[facts.regime].legislature ? 3 : 0,
  };
  return (choice.favors ?? []).reduce((sum, key) => sum + needs[key], 0);
}

function programmeExpense(world, id, cost) {
  nationalAccount(world, id).treasury -= cost;
  const { transfers } = world.nations.states[id];
  transfers.reformExpense = (transfers.reformExpense ?? 0) + cost;
  world.economy.revision++;
}

export function applyProgrammeAction(world, id, plan) {
  const quote = quoteProgrammeAction(world, id, plan);
  if (quote.error) return quote;
  if (quote.existing) return { title: 'すでに実施している政策を継続しました。', cost: 0, target: quote.target };
  const account = nationalAccount(world, id);
  if (account.treasury < quote.cost) return { error: '政策を実施する国庫資金が不足しています。' };
  if (quote.order) {
    const result = quote.supplyBill ? executeFiscalPolicy(world,id,quote.order,{ requestSupply:true })
      : executeWorldOrder(world, id, quote.order);
    if (result.error) return result;
    if (['institution', 'colony'].includes(plan.kind) && quote.cost) {
      const { transfers } = world.nations.states[id];
      transfers.reformExpense = (transfers.reformExpense ?? 0) + quote.cost;
    }
    return { ...result, cost: quote.cost, target: quote.target, provinces: quote.provinces };
  }
  if (plan.kind === 'autonomy') {
    programmeExpense(world, id, quote.cost);
    const districts = world.nations.states[id].autonomousProvinces ??= {};
    for (const key of quote.provinces) districts[key] = world.time.timestamp + 5 * 365 * programmeDay;
    if (quote.provinces.length) worldDecision(world, 'autonomy-granted', [id], quote.provinces.map(key =>
      world.military.provinces.get(key).name).join('・') + 'に5年間の自治を認めました。');
  } else if (plan.kind === 'commerce') {
    programmeExpense(world, id, quote.cost);
    const pair = bilateral(world, id, quote.target);
    pair.privilegedTrade = { buyer: id, until: world.time.timestamp + 5 * 365 * programmeDay };
    world.diplomacy.revision++;
    worldDecision(world, 'commercial-agreement', [id, quote.target], worldCountryName(world, id) + 'が' +
      worldCountryName(world, quote.target) + 'と5年間の通商協定を締結。輸入価格の協定分 −15%。');
  } else if (['defense', 'dynasty', 'batavia'].includes(plan.kind)) {
    const pair = bilateral(world, id, quote.target);
    if (!(plan.kind === 'dynasty' ? pair.dynasty : pair.alliance)) {
      const result = applyRelationCommand(world, id, { type: plan.kind === 'dynasty' ? 'dynasty' : 'alliance', target: quote.target });
      if (result.error) return result;
    }
    if (plan.kind === 'batavia' && !world.statehood.transformations.batavian) {
      adoptStatehoodIdentity(world, id, 'バタヴィア共和国');
      world.statehood.transformations.batavian = id;
      statehoodEvent(world, 'state-reorganized', [id, quote.target], '等税改革と防衛協定に基づき、バタヴィア共和国が成立。');
      return { cost: 0, target: quote.target, territory: [world.military.territory.get('amsterdam')] };
    }
  } else if (plan.kind === 'embargo') {
    const nation = world.nations.states[id];
    nation.embargoes = [...new Set([...(nation.embargoes ?? []), quote.target])];
    if (id === world.military.playerCountryId) world.maritime.embargoes = nation.embargoes;
    world.maritime.supplyCache.clear();
    worldDecision(world, 'commercial-agreement', [id, quote.target], worldCountryName(world, id) + 'が対' +
      worldCountryName(world, quote.target) + '禁輸を実施。');
  } else if (plan.kind === 'recall') {
    programmeExpense(world, id, quote.cost);
    Object.assign(world.people.persons.napoleon, { status: 'living', since: world.time.timestamp });
    world.history.people.napoleon.status = 'commanding';
    world.military.generals.set('napoleon', world.politics.rules.branches.napoleon);
    world.military.troops.get(quote.army).generalId = 'napoleon';
  }
  return { cost: quote.cost, target: quote.target, provinces: quote.provinces };
}
