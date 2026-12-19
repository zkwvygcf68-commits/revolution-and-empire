import { countryIdentity } from './country-identity.js';
import { bilateral, worldCountryName } from './relations.js';
import { activeFormation } from './state-formation.js';
import { nationalProgrammeView } from './national-programmes.js';
import { nationalWar } from './nations.js';
import { aiControls } from './governance.js';
import { HOUR_MS } from './world.js';
import { annualEconomicIndicators, annualIndicatorValues, reviewPriceIndex } from './economic-accounts.js';

export const worldMetrics = {
  population: '人口', output: '経済規模（推計）', perPerson: '一人当たり経済規模', debt: '国家債務',
  revenue: '日次歳入', army: '陸軍兵力', navy: '艦艇数', industry: '日次工業付加価値', trade: '日次貿易額',
  technology: '研究完了数', prestige: '外交的影響力', territory: '所有州', colonies: '海外領', living: '生活水準',
  realOutput: '実質経済規模（観測日平均の年換算）', realPerPerson: '実質経済規模／人口', populationGrowth: '人口変化（直近年初から）',
  unemployment: '失業率（%）', foodPrice: '食料価格指数', prices: '生活物価指数', realIncome: '一人当たり日次実質所得（リーヴル×100）',
  stability: '政治安定度', landLosses: '累計陸軍損失', civilBattleLosses: '累計内戦会戦損失（降伏含む）',
  ...annualEconomicIndicators,
};
const reviewPublic = new Set(['territory', 'colonies', 'prestige']);
export const chronicleCategories = {
  war: '宣戦・戦闘', treaty: '講和・外交', government: '政治・革命', borders: '領土・国家',
  finance: '財政・通商', knowledge: '技術・制度',
};
const chronicleKinds = {
  war: ['war', 'battle', 'naval-battle', 'field-operation'], treaty: ['peace', 'congress', 'alliance', 'guarantee', 'dynastic-marriage', 'containment', 'non-aggression', 'commercial-agreement'],
  government: ['realm-resolution', 'country-identity', 'revolution', 'civil-war-start', 'historical-choice', 'constitutional-reform', 'ruler-changed', 'regency', 'succession-dispute', 'election', 'dynasty-changed'],
  borders: ['state-founded', 'state-dissolved', 'state-restored', 'state-reorganized', 'border-change', 'capital-changed', 'colonial-independence', 'autonomy-granted'],
  finance: ['bankruptcy', 'fiscal-recovery', 'debt-accord', 'commercial-agreement', 'colonial-policy', 'cabinet-policy'],
  knowledge: ['development', 'technology-rollout', 'law', 'focus-completed'],
};
const publicChronicle = new Set(['realm-resolution', 'country-identity', 'war', 'battle', 'naval-battle', 'peace', 'congress', 'revolution', 'civil-war-start', 'colonial-independence', 'state-founded', 'state-dissolved', 'state-restored',
  'state-reorganized', 'border-change', 'capital-changed', 'constitutional-reform', 'ruler-changed', 'regency', 'law', 'election', 'development', 'bankruptcy', 'commercial-agreement', 'alliance', 'containment', 'non-aggression']);
const reviewGoals = {
  fr: ['革命後の統治と財政を安定させる', 'institutions'], gb: ['艦隊と世界貿易を維持する', 'maritime'],
  es: ['本土と海外領の統治を維持する', 'overseas'], at: ['諸領の統治と同盟網を維持する', 'balance'],
  pr: ['常備軍と軍務教育を維持する', 'defense'], ru: ['広域の防衛と生活水準を維持する', 'defense'],
  pt: ['独立と大西洋通商を維持する', 'maritime'], nl: ['商業と海外領を維持する', 'overseas'],
  pl: ['独立と政府の実効支配を維持する', 'institutions'],
};
export function nationalReviewGoal(world, id) {
  const formed = activeFormation(world, id);
  if (formed) return [formed.goal, formed.priority];
  return reviewGoals[world.statehood?.foundations[id]?.origin ?? id] ?? ['政府の独立と領土を維持する', 'institutions'];
}
const reviewFields = [...Object.keys(worldMetrics), 'treasury', 'arrears', 'net', 'legitimacy', 'occupied', 'fatigue', 'activeWars',
  'territorialValue', 'territorialControl', 'rollout', 'annualDays', 'battleLosses', 'shortageLosses', 'weatherLosses', 'diseaseLosses', 'colonialUnrest'];
const optionalReviewFields = new Set([...Object.keys(annualEconomicIndicators), 'realOutput', 'realPerPerson', 'populationGrowth',
  'unemployment', 'foodPrice', 'prices', 'realIncome', 'stability', 'landLosses', 'civilBattleLosses',
  'territorialValue', 'territorialControl', 'rollout', 'annualDays', 'battleLosses', 'shortageLosses', 'weatherLosses', 'diseaseLosses', 'colonialUnrest']);
const signedReviewMetrics = new Set(['industry','annualBalance','annualOutput','annualTradeBalance','annualIndustry',
  'populationGrowth','realOutput','realPerPerson','net']);
const reviewValue = number => Number.isFinite(number) ? Math.round(number) : null;
const intelligenceDay = 24 * HOUR_MS;
const reviewClamp = (number, min = 0, max = 100) => Math.min(max, Math.max(min, number));
const reviewValues = (data = {}) => Object.fromEntries(reviewFields.map(key => [key, reviewValue(data[key])]));
const emptyCountryCounts = () => ({ army: 0, navy: 0, territory: 0, occupied: 0, colonies: 0, prestige: 0, activeWars: 0, territorialValue: 0, territorialControl: 0, rollout: 0, colonialUnrestTotal: 0 });

export function captureWorldIndicators(world) {
  const states = world.nations.states;
  const countries = Object.fromEntries(Object.entries(states).filter(([, nation]) => nation.government.status !== 'inactive')
    .map(([id, nation]) => [id, { nation, counts: emptyCountryCounts() }]));
  for (const area of world.territory) {
    const row = countries[area.ownerId]?.counts;
    if (!row) continue;
    row.territory++;
    const province = world.military.provinces.get(area.id);
    const regional = states[area.ownerId].industry?.regionalJobs?.[area.id] ?? 0;
    const residents = world.nations.provinces[area.id].population;
    const value = 400 + residents + Math.round(regional * .8) + (province.port ? 1800 : 0) +
      (area.id === states[area.ownerId].government.capital ? 3000 : 0) + (world.land?.forts[area.id] ?? 0) * 450;
    row.territorialValue += value;
    if (area.controllerId !== area.ownerId) row.occupied++;
    else {
      row.territorialControl += value;
      for (const development of Object.values(world.development.installations?.[area.id] ?? {})) row.rollout += development.level;
    }
  }
  for (const army of world.military.troops.values()) if (countries[army.countryId]) countries[army.countryId].counts.army += army.soldiers;
  for (const fleet of world.maritime.fleets) if (countries[fleet.countryId]) countries[fleet.countryId].counts.navy += fleet.ships;
  for (const [id, rule] of Object.entries(world.colonyRules ?? {})) {
    const area = world.military.territory.get(rule.port);
    const colony = world.colonies[id];
    const counts = countries[area.ownerId]?.counts;
    if (area.ownerId === area.controllerId && counts && !colony.independent) {
      counts.colonies++;
      counts.colonialUnrestTotal += colony.unrest;
    }
  }
  for (const pair of Object.values(world.relations.pairs)) for (const id of pair.countries) {
    if (!countries[id]) continue;
    countries[id].counts.prestige += (pair.alliance ? 4 : 0) + (pair.guarantees?.includes(id) ? 2 : 0) + (pair.protector === id ? 3 : 0);
    if (pair.war) countries[id].counts.activeWars++;
  }
  return Object.fromEntries(Object.entries(countries).map(([id, { nation, counts }]) => {
    const budget = nation.budget;
    const population = nation.account.civilianPopulation + counts.army;
    const output = Number.isFinite(budget?.output) ? budget.output * 365 : null;
    const annual = Object.values(nation.annualEconomy ?? {}).at(-1);
    const realOutput = annual?.days ? annual.output * 365 / annual.days : null;
    const prices = reviewPriceIndex(nation.market);
    const civilWar = Boolean(world.nationalContexts?.[id]?.society.civilWar ?? (id === world.military.playerCountryId && world.society.civilWar));
    const archived = world.reviewArchive?.samples;
    const year = new Date(world.time.timestamp).getUTCFullYear();
    const openingYear = year - Number(world.time.timestamp === Date.UTC(year, 0, 1));
    const previousYear = archived?.find(frame => frame.at === Date.UTC(openingYear, 0, 1))?.countries[id]?.population;
    const land = world.land?.casualtyTypes[id];
    return [id, { ...reviewValues({ ...counts, ...annualIndicatorValues(nation), population, output, perPerson: population && output !== null ? output / population : null,
      realOutput, realPerPerson: population && realOutput !== null ? realOutput / population : null, annualDays: annual?.days,
      colonialUnrest: counts.colonies ? counts.colonialUnrestTotal / counts.colonies : null,
      populationGrowth: Number.isFinite(previousYear) ? population - previousYear : null,
      foodPrice: nation.market.food, prices, realIncome: budget && population && prices ? budget.income * 10000 / (population * prices) : null,
      unemployment: nation.account.civilianWorkers && nation.industry ? nation.industry.unemployment / nation.account.civilianWorkers * 100 : null,
      stability: reviewClamp(nation.government.legitimacy - (civilWar ? 28 : 0) - (1 - counts.territorialControl / Math.max(1, counts.territorialValue)) * 30),
      landLosses: world.military.nationalCasualties.get(id) ?? 0, civilBattleLosses: world.reviewArchive?.civilLosses?.[id] ?? 0,
      battleLosses: (land?.battle ?? 0) + (land?.pursuit ?? 0) + (land?.captured ?? 0),
      shortageLosses: land?.shortage ?? 0, weatherLosses: land?.weather ?? 0, diseaseLosses: land?.disease ?? 0,
      treasury: nation.account.treasury, net: budget?.net, debt: nation.debt, arrears: Object.values(nation.fiscal?.arrears ?? {}).reduce((a, b) => a + b, 0),
      revenue: budget?.revenue, industry: nation.industry?.valueAdded, trade: budget ? budget.imports + budget.exports : null,
      technology: Object.keys(world.development.nations[id]?.completed ?? {}).length, living: budget?.life,
      legitimacy: nation.government.legitimacy, fatigue: nation.fatigue }),
      name: countryIdentity(world, id).name, regime: nation.regime, status: nation.government.status, independent: Boolean(nation.government.seat && !nation.government.protector),
      civilWar }];
  }));
}

export function recordWorldCensus(world, force = false) {
  if (!world.nations) return;
  world.reviewArchive ??= { samples: [] };
  const { samples } = world.reviewArchive;
  const at = world.time.timestamp;
  if (samples.at(-1)?.at === at) return;
  const date = new Date(at);
  const firstSettlement = samples.length === 1 && at - samples[0].at === 24 * 3600000;
  if (!force && samples.length && !firstSettlement && (date.getUTCMonth() || date.getUTCDate() !== 1 || date.getUTCHours())) return;
  samples.push({ at, countries: captureWorldIndicators(world), territory: reviewTerritory(world) });
}

function reviewTerritory(world) {
  return world.territory.map(({ id, ownerId, controllerId }) => [id, ownerId, controllerId]);
}

export function recordCivilReviewLosses(world, battle) {
  const pair = battle.countries;
  if (!world.nations || !pair || !pair.some(id => (world.military.rebelOwners?.has(id) || id === 'rev') &&
      !world.military.independentRebels?.has(id) && !(id === 'rev' && world.military.independentRevolution))) return;
  const records = world.reviewArchive?.civilLosses ?? {};
  if (!world.reviewArchive) return;
  world.reviewArchive.civilLosses = records;
  for (const [index, country] of pair.entries()) {
    const side = index ? 'enemy' : 'player';
    const losses = battle.losses[side] + (battle.surrendered?.[side] ?? 0);
    if (losses) records[country] = (records[country] ?? 0) + losses;
  }
}

export function restoreWorldCensus(world, archive) {
  const samples = archive?.samples;
  const validTerritory = rows => rows === undefined || Array.isArray(rows) && rows.length === world.territory.length &&
    new Set(rows.map(row => row?.[0])).size === rows.length &&
    rows.every(row => Array.isArray(row) && row.length === 3 && world.military.provinces.has(row[0]) &&
      Object.hasOwn(world.nations.states, row[1]) && Object.hasOwn(world.nations.states, row[2]));
  const validLosses = archive?.civilLosses === undefined || archive.civilLosses && typeof archive.civilLosses === 'object' &&
    !Array.isArray(archive.civilLosses) && Object.entries(archive.civilLosses).every(([id, value]) =>
      Object.hasOwn(world.nations.states, id) && Number.isSafeInteger(value) && value >= 0);
  const valid = validLosses && Array.isArray(samples) && samples.length <= 30 && samples.every((sample, index) =>
    Number.isSafeInteger(sample.at) && sample.at <= world.time.timestamp && sample.at >= Date.parse(world.definitions.scenario.start) &&
    (!index || sample.at > samples[index - 1].at) && validTerritory(sample.territory) && sample.countries && Object.entries(sample.countries).every(([id, row]) =>
      Object.hasOwn(world.nations.states, id) && row && reviewFields.every(key => row[key] === null || Number.isSafeInteger(row[key]) ||
        optionalReviewFields.has(key) && row[key] === undefined) &&
      typeof row.independent === 'boolean' && typeof row.civilWar === 'boolean' && typeof row.status === 'string' && typeof row.regime === 'string'));
  if (!valid) throw Error('世界統計の保存内容が無効です。');
  world.reviewArchive = archive;
}

export function worldIntelligence(world, id) {
  const { actor, mode } = world.governance;
  if (actor === id || mode === 'spectator') return 'exact';
  const relation = bilateral(world, actor, id);
  const report = world.relations.intelligence?.[actor]?.[id];
  const date = world.time.timestamp;
  const agents = report && date >= report.ready && date < report.until && !relation?.war;
  return relation?.alliance || relation?.access?.length || relation?.privilegedTrade?.until > date ||
    relation?.tradeAccordUntil > world.relations.day || agents ? 'estimated' : 'public';
}

function quoteIntelligence(world, id) {
  const { actor, mode } = world.governance;
  if (mode === 'spectator' || id === actor) return null;
  const states = world.nations.states;
  const home = states[actor];
  const pair = bilateral(world, actor, id);
  const recent = world.relations.intelligence?.[actor]?.[id];
  const at = world.time.timestamp;
  if (!pair || !home.government.seat || !states[id]?.government.seat || world.time.ended || pair.war || pair.opinion < -25) {
    return { error: '調査には平時の政府間連絡と友好度−25以上が必要です。' };
  }
  if (aiControls(world, actor, 'diplomacy')) return { error: '外交をAIに委任中です。' };
  if (recent?.until > at) return { error: recent.ready > at ? '調査中。報告予定 ' + new Date(recent.ready).toISOString().slice(0, 10) :
    '外交報告の有効期限 ' + new Date(recent.until).toISOString().slice(0, 10) };
  return home.account.treasury >= 1200 ? { cost: 1200, days: 21 } : { error: '調査費1,200リーヴルが不足しています。' };
}

export function orderIntelligence(world, id) {
  if (!Object.hasOwn(world.nations.states, id)) return { error: '調査対象を選んでください。' };
  const quote = quoteIntelligence(world, id);
  if (!quote || quote.error) return quote ?? { error: 'この国には調査を出せません。' };
  const actor = world.governance.actor;
  const nation = world.nations.states[actor];
  nation.account.treasury -= quote.cost;
  nation.transfers.reformExpense = (nation.transfers.reformExpense ?? 0) + quote.cost;
  world.relations.intelligence ??= {};
  const office = world.relations.intelligence[actor] ??= {};
  const ready = world.time.timestamp + quote.days * intelligenceDay;
  office[id] = { ready, until: ready + 180 * intelligenceDay };
  world.economy.revision++;
  return { title: '外交官が調査を開始しました。' };
}

export function validateIntelligence(world) {
  const countries = world.nations.states;
  if (Object.entries(world.relations.intelligence ?? {}).some(([actor, records]) => !Object.hasOwn(countries, actor) || !records ||
    Object.entries(records).some(([id, row]) => id === actor || !Object.hasOwn(countries, id) || !Number.isSafeInteger(row?.ready) ||
      row.ready > world.time.timestamp + 21 * intelligenceDay || row.until !== row.ready + 180 * intelligenceDay))) throw Error('外交調査の保存内容が無効です。');
}

function disclosedValue(value, key, tier) {
  if (!Number.isFinite(value)) return null;
  if (tier === 'exact' || reviewPublic.has(key)) return { value };
  if (tier === 'public') return null;
  const step = Math.max(1, 10 ** Math.max(0, Math.floor(Math.log10(Math.abs(value) || 1)) - 1));
  const rounded = Math.round(value / step) * step;
  const uncertainty = Math.max(step, Math.ceil(Math.abs(rounded) * .12 / step) * step);
  return { from: signedReviewMetrics.has(key) ? rounded - uncertainty : Math.max(0, rounded - uncertainty), to: rounded + uncertainty };
}

export function canReadChronicleEvent(world, event) {
  const { actor, mode } = world.governance;
  return mode === 'spectator' || publicChronicle.has(event.kind) || event.countries.includes(actor) ||
    (event.kind === 'person-departure' && event.press?.public === true);
}

export function disclosedChronicleEvent(world, event) {
  const { actor, mode } = world.governance;
  return mode !== 'spectator' && ['battle', 'naval-battle'].includes(event.kind) && !event.countries.includes(actor)
    ? { ...event, press: undefined, detail: event.kind === 'battle' ? '会戦の報告。' : '海戦の報告。' } : event;
}

export function worldChronicle(world, options = {}) {
  const category = Object.hasOwn(chronicleKinds, options.category) ? options.category : '';
  const year = Number.isInteger(options.year) ? options.year : null;
  const nation = Object.hasOwn(world.nations.states, options.eventCountry) ? options.eventCountry : '';
  const recorded = world.governance.timeline;
  const visible = recorded.filter(event => canReadChronicleEvent(world, event) && (!category || chronicleKinds[category].includes(event.kind)) &&
    (!nation || event.countries.includes(nation)) && (!year || new Date(event.timestamp).getUTCFullYear() === year));
  const offset = Number.isSafeInteger(options.offset) ? Math.min(Math.max(0, options.offset), Math.max(0, visible.length - 1)) : 0;
  const timeline = visible.slice(Math.max(0, visible.length - offset - 40), visible.length - offset).reverse()
    .map(event => disclosedChronicleEvent(world, event));
  return { timelineSize: visible.length, offset, timeline };
}

export function worldStatistics(world, options = {}) {
  const history = world.reviewArchive?.samples ?? [];
  const current = captureWorldIndicators(world);
  const key = Object.hasOwn(worldMetrics, options.metric) ? options.metric : 'population';
  const frame = Number.isSafeInteger(options.at) ? history.find(row => row.at === options.at) : null;
  const data = frame?.countries ?? current;
  const candidates = Object.keys(current).map(id => ({ id, name: worldCountryName(world, id) }));
  const rows = Object.entries(data).filter(([, row]) => row.territory || row.independent).map(([id, row]) => {
    const tier = worldIntelligence(world, id);
    const identity = countryIdentity(world, id, { regime: row.regime, at: frame?.at });
    const name = row.name ?? identity.name;
    const displayName = id === 'gb' && name === 'グレートブリテン王国' ? name + '（イギリス）' : name;
    return { id, name, displayName, tier, value: disclosedValue(row[key], key, tier) };
  });
  const midpoint = row => row.value?.value ?? (row.value ? (row.value.from + row.value.to) / 2 : -Infinity);
  rows.sort((a, b) => midpoint(b) - midpoint(a) || a.id.localeCompare(b.id));
  const country = Object.hasOwn(current, options.focus) ? options.focus : world.governance.actor;
  const tier = worldIntelligence(world, country);
  const series = history.flatMap(row => row.countries[country] ? [{ at: row.at, value: disclosedValue(row.countries[country][key], key, tier) }] : []);
  const map = options.map === true ? frame ? frame.territory ?? null : reviewTerritory(world) : undefined;
  return { key, map, metrics: worldMetrics, selected: frame?.at ?? null, years: history.map(row => row.at), rows, candidates,
    country, series, intelligence: quoteIntelligence(world, country), timestamp: world.time.timestamp, ended: world.time.ended, review: world.time.ended ? campaignAssessment(world,
      world.governance.mode === 'spectator' ? country : world.governance.actor, current) : null };
}

const reviewDifficultyFactors = { assisted: .90, standard: 1, veteran: 1.10 };

const reviewWeights = {
  fr: { politics: 16, economy: 13, recovery: 11, treasury: 13, aims: 10 },
  gb: { security: 16, diplomacy: 14, colonies: 16, economy: 14, treasury: 13 },
  es: { colonies: 17, territory: 13, recovery: 11, politics: 12 },
  at: { diplomacy: 17, politics: 15, territory: 13, goal: 13 },
  pr: { security: 18, technology: 14, recovery: 11, diplomacy: 12 },
  ru: { security: 17, territory: 15, life: 13, technology: 11 },
  pt: { survival: 20, economy: 14, treasury: 15, colonies: 14, goal: 14 },
  nl: { economy: 17, treasury: 15, colonies: 14, life: 12 },
  pl: { survival: 24, politics: 15, goal: 17, territory: 12, diplomacy: 12 },
};
const baseReviewWeights = { survival: 15, territory: 8, economy: 10, treasury: 10, life: 10, politics: 9, security: 9,
  aims: 8, diplomacy: 8, technology: 7, colonies: 7, recovery: 7, goal: 10 };

export function reviewSettlements(world, id, start = -Infinity, end = Infinity) {
  return (world.relations.settlements ?? []).filter(row => row.endedAt >= start && row.endedAt < end &&
    (row.attacker === id || row.defender === id));
}

export function campaignAssessment(world, id, indicators = captureWorldIndicators(world)) {
  const current = indicators[id];
  if (!current) return null;
  const history = world.reviewArchive?.samples ?? [];
  const baseline = history.find(row => row.at < world.time.timestamp && row.countries[id]);
  const start = baseline?.countries[id] ?? null;
  const firstMeasured = history.find(row => row.at >= (baseline?.at ?? Infinity) &&
    row.at - baseline.at <= intelligenceDay && row.countries[id]?.output != null)?.countries[id];
  const fullAnnual = history.filter(row => {
    const year = new Date(row.at).getUTCFullYear();
    return row.at === Date.UTC(year, 0, 1) && row.countries[id]?.annualDays ===
      (row.at - Date.UTC(year - 1, 0, 1)) / intelligenceDay;
  });
  const firstAnnual = fullAnnual[0]?.countries[id];
  const openingValue = key => start ? start[key] ?? firstMeasured?.[key] ?? null : null;
  const relativeScore = (before, after, rate = 80, floor = 1) => Number.isFinite(before) && Number.isFinite(after) ?
    50 + (after - before) / Math.max(floor, Math.abs(before)) * rate : null;
  const measured = (key, rate, floor) => relativeScore(openingValue(key), current[key], rate, floor);
  const origin = world.statehood?.foundations[id]?.origin ?? id;
  const priorityWeights = reviewWeights[origin] ?? {};
  const factor = (key, label, metric, score, reason, before = openingValue(metric), after = current[metric]) =>
    ({ key, label, before, after, score: score === null ? null : Math.round(reviewClamp(score)), metric, reason, points: priorityWeights[key] ?? baseReviewWeights[key] });
  const conflict = current.civilWar ? 28 : 0;
  const occupied = current.territorialValue ? 1 - current.territorialControl / current.territorialValue : current.occupied / Math.max(1, current.territory);
  const debtRatio = current.debtToOutput !== null ? current.debtToOutput / 100 :
    (current.debt + current.arrears) / Math.max(1, current.realOutput ?? current.output ?? current.population * 200);
  const arrearRatio = current.arrears / Math.max(1, (current.revenue ?? 0) * 30);
  const survival = current.independent ? 100 - 60 * occupied - conflict : current.territory ? 25 : 0;
  const institution = current.status === 'stable' && !current.civilWar && current.legitimacy >= 55;
  const [goal, priority] = nationalReviewGoal(world, id);
  const goalMet = current.independent && Boolean(start) && ({ institutions: institution && occupied < .2,
    maritime: current.navy >= Math.max(2, start?.navy ?? 0) && (current.annualTrade ?? current.trade ?? 0) > 0,
    overseas: (current.colonies ?? 0) >= (start?.colonies ?? 0) && institution,
    balance: current.prestige >= Math.max(4, start?.prestige ?? 0) && institution,
    defense: occupied < .2 && (current.army >= (start?.army ?? 0) * .8 || current.activeWars === 0) }[priority]);
  const wars = reviewSettlements(world, id).map(row => row.goals[id]).filter(row => row?.aim);
  const fulfilled = wars.filter(row => row.fulfilled).length;
  const financeStatus = world.nations.states[id].fiscal.stage;
  const crisisStates = ['suspension', 'negotiation', 'insolvent', 'liquidity'];
  const crises = (world.governance.timeline ?? []).filter(row => row.kind === 'bankruptcy' && row.countries.includes(id)).length;
  const recoveries = (world.governance.timeline ?? []).filter(row => row.kind === 'fiscal-recovery' && row.countries.includes(id)).length;
  const realStart = firstAnnual?.realPerPerson ?? null;
  const endDate = new Date(world.time.timestamp);
  const observedClosingDays = Math.floor((world.time.timestamp - Date.UTC(endDate.getUTCFullYear(), 0, 1)) / intelligenceDay);
  const finalYearCovered = endDate.getUTCMonth() === 11 && endDate.getUTCDate() === 31 && current.annualDays === observedClosingDays;
  const realEnd = finalYearCovered ? current.realPerPerson : fullAnnual.at(-1)?.countries[id]?.realPerPerson ?? null;
  const lastColonyLedger = Object.values(world.nations.states[id].annualEconomy ?? {}).at(-1)?.detail;
  const colonyBalance = lastColonyLedger ? lastColonyLedger.colonial - lastColonyLedger.colonialAdministration : null;
  const colonyScore = (measured('colonies', 45, 1) ?? 50) * .60 +
    (current.colonialUnrest === null ? 0 : 30 * (1 - current.colonialUnrest / 100)) + (colonyBalance === null ? 0 : colonyBalance >= 0 ? 10 : 0);
  const factors = [
    factor('survival', '国家の存続', 'occupied', survival, current.independent ? '独立政府の実効支配と内戦の有無。' : '独立した政府所在地を確保できていません。'),
    factor('territory', '領土保全', 'territorialControl', measured('territorialControl', 35, 8000), '実効支配下の人口、事業所の雇用、港・首都・要塞の価値を集計。'),
    factor('economy', '経済成長', 'realPerPerson', relativeScore(realStart, realEnd, 72, 1),
      '最初の全暦年と終局年の一人当たり実質生産を比較。終局年の観測が途中からなら最後の全暦年を使用。', realStart, realEnd),
    factor('treasury', '財政健全性', 'debt', 92 - Math.min(80, debtRatio * 56) - Math.min(38, arrearRatio * 24) -
      (crisisStates.includes(financeStatus) ? 14 : 0), '経済規模に対する債務、経常歳入に対する未払い、終局の財政状態。'),
    factor('life', '生活水準', 'living', current.living === null ? null : current.living - (openingValue('living') === null ? 0 : Math.max(0, openingValue('living') - current.living)),
      '終局の生活水準と、開幕時からの悪化。'),
    factor('politics', '政治安定', 'legitimacy', current.legitimacy - conflict - occupied * 30, '正統性、内戦、経済的価値のある領土の占領。'),
    factor('security', '軍事と安全保障', 'army', current.independent ?
      65 + (measured('army', 16, 2000) ?? 50) * .25 - current.fatigue * .40 - occupied * 62 -
      (current.activeWars ? 7 : 0) : 10, '守備と作戦を続ける余力、実効支配、交戦と戦争疲弊。'),
    factor('aims', '戦争目的の達成', null, wars.length ? fulfilled / wars.length * 100 : null,
      wars.length ? `${wars.length}件の署名済み講和で自国の目的を${fulfilled}件達成。` : '結果を判定できる講和がありません。', wars.length || null, wars.length ? fulfilled : null),
    factor('diplomacy', '外交的影響力', 'prestige', measured('prestige', 38, 5), '同盟、独立保障、保護国から得た影響力の変化。'),
    factor('technology', '科学技術と制度の普及', 'rollout', openingValue('rollout') === null ? null :
      28 + Math.min(45, current.technology * 3) + Math.min(27, current.rollout / Math.max(1, current.territory) * .4),
      '完了した研究と、自国の実効支配地域に普及した技術。'),
    ...(current.colonies || start?.colonies ? [factor('colonies', '海外領経営', 'colonies',
      colonyScore, '実効支配にある海外領、現地の不満、海外領収入と海軍費を除く海外行政費。')] : []),
    factor('recovery', '危機からの復興', null, crises || recoveries || (start && crisisAtOpening(start)) ?
      reviewClamp(40 + recoveries * 22 - (crisisStates.includes(financeStatus) ? 24 : 0) - (current.civilWar ? 17 : 0) - occupied * 22) : null,
      crises || recoveries ? `支払停止${crises}件、財政回復への移行${recoveries}件。` : '開幕時の未払いと終局の統治状態。', crises, recoveries),
    factor('goal', '国家目標', null, start ? goalMet ? 100 : 25 : null, goal),
  ];
  const scored = factors.filter(row => row.score !== null);
  const totalWeight = scored.reduce((sum, row) => sum + row.points, 0);
  for (const row of factors) row.weight = row.score === null ? null : row.points / totalWeight * 100;
  const difficulty = id === world.governance.actor && world.governance.mode !== 'spectator' ? world.quality.preferences.difficulty : 'standard';
  const coverage = baseline?.at ?? null;
  const total = scored.reduce((sum, row) => sum + row.score * row.points, 0) / totalWeight;
  const limit = current.independent ? 100 : current.territory ? 49 : 24;
  return { id, name: worldCountryName(world, id), goal, goalMet, complete: coverage === Date.parse(world.definitions.scenario.start),
    from: coverage, difficulty, factors, score: Math.round(reviewClamp(total * reviewDifficultyFactors[difficulty], 0, limit)),
    programme: nationalProgrammeView(world, id), status: current.status, regime: current.regime };
}

function crisisAtOpening(start) {
  return start.arrears > 0 || start.civilWar || start.occupied > 0;
}
