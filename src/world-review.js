import { bilateral, worldCountryName } from './relations.js';
import { nationalProgrammeView } from './national-programmes.js';
import { nationalWar } from './nations.js';
import { aiControls } from './governance.js';
import { HOUR_MS } from './world.js';
import { annualEconomicIndicators, annualIndicatorValues } from './economic-accounts.js';

export const worldMetrics = {
  population: '人口', output: '経済規模（推計）', perPerson: '一人当たり経済規模', debt: '国家債務',
  revenue: '日次歳入', army: '陸軍兵力', navy: '艦艇数', industry: '日次工業付加価値', trade: '日次貿易額',
  technology: '研究完了数', prestige: '外交的影響力', territory: '所有州', colonies: '海外領', living: '生活水準',
  ...annualEconomicIndicators,
};
const reviewPublic = new Set(['territory', 'colonies', 'prestige']);
export const chronicleCategories = {
  war: '宣戦・戦闘', treaty: '講和・外交', government: '政治・革命', borders: '領土・国家',
  finance: '財政・通商', knowledge: '技術・制度',
};
const chronicleKinds = {
  war: ['war', 'battle', 'naval-battle', 'field-operation'], treaty: ['peace', 'congress', 'alliance', 'guarantee', 'dynastic-marriage', 'containment', 'non-aggression', 'commercial-agreement'],
  government: ['revolution', 'civil-war-start', 'historical-choice', 'constitutional-reform', 'ruler-changed', 'regency', 'succession-dispute', 'election', 'dynasty-changed'],
  borders: ['state-founded', 'state-dissolved', 'state-restored', 'state-reorganized', 'border-change', 'capital-changed', 'colonial-independence', 'autonomy-granted'],
  finance: ['bankruptcy', 'fiscal-recovery', 'debt-accord', 'commercial-agreement', 'colonial-policy', 'cabinet-policy'],
  knowledge: ['development', 'technology-rollout', 'law'],
};
const publicChronicle = new Set(['war', 'battle', 'naval-battle', 'peace', 'congress', 'revolution', 'civil-war-start', 'colonial-independence', 'state-founded', 'state-dissolved', 'state-restored',
  'state-reorganized', 'border-change', 'capital-changed', 'constitutional-reform', 'ruler-changed', 'regency', 'law', 'election', 'development', 'bankruptcy', 'commercial-agreement', 'alliance', 'containment', 'non-aggression']);
const reviewGoals = {
  fr: ['革命後の統治と財政を安定させる', 'institutions'], gb: ['艦隊と世界貿易を維持する', 'maritime'],
  es: ['本土と海外領の統治を維持する', 'overseas'], at: ['諸領の統治と同盟網を維持する', 'balance'],
  pr: ['常備軍と軍務教育を維持する', 'defense'], ru: ['広域の防衛と生活水準を維持する', 'defense'],
  pt: ['独立と大西洋通商を維持する', 'maritime'], nl: ['商業と海外領を維持する', 'overseas'],
  pl: ['独立と政府の実効支配を維持する', 'institutions'],
};
export function nationalReviewGoal(world, id) {
  return reviewGoals[world.statehood?.foundations[id]?.origin ?? id] ?? ['政府の独立と領土を維持する', 'institutions'];
}
const reviewFields = [...Object.keys(worldMetrics), 'treasury', 'arrears', 'net', 'legitimacy', 'occupied', 'fatigue', 'activeWars'];
const reviewValue = number => Number.isFinite(number) ? Math.round(number) : null;
const intelligenceDay = 24 * HOUR_MS;
const reviewClamp = (number, min = 0, max = 100) => Math.min(max, Math.max(min, number));
const reviewValues = (data = {}) => Object.fromEntries(reviewFields.map(key => [key, reviewValue(data[key])]));
const emptyCountryCounts = () => ({ army: 0, navy: 0, territory: 0, occupied: 0, colonies: 0, prestige: 0, activeWars: 0 });

export function captureWorldIndicators(world) {
  const states = world.nations.states;
  const countries = Object.fromEntries(Object.entries(states).filter(([, nation]) => nation.government.status !== 'inactive')
    .map(([id, nation]) => [id, { nation, counts: emptyCountryCounts() }]));
  for (const area of world.territory) {
    const row = countries[area.ownerId]?.counts;
    if (!row) continue;
    row.territory++;
    if (area.controllerId !== area.ownerId) row.occupied++;
  }
  for (const army of world.military.troops.values()) if (countries[army.countryId]) countries[army.countryId].counts.army += army.soldiers;
  for (const fleet of world.maritime.fleets) if (countries[fleet.countryId]) countries[fleet.countryId].counts.navy += fleet.ships;
  for (const [id, rule] of Object.entries(world.colonyRules ?? {})) {
    const area = world.military.territory.get(rule.port);
    if (area.ownerId === area.controllerId && countries[area.ownerId] && !world.colonies[id].independent) countries[area.ownerId].counts.colonies++;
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
    return [id, { ...reviewValues({ ...counts, ...annualIndicatorValues(nation), population, output, perPerson: population && output !== null ? output / population : null,
      treasury: nation.account.treasury, net: budget?.net, debt: nation.debt, arrears: Object.values(nation.fiscal?.arrears ?? {}).reduce((a, b) => a + b, 0),
      revenue: budget?.revenue, industry: nation.industry?.valueAdded, trade: budget ? budget.imports + budget.exports : null,
      technology: Object.keys(world.development.nations[id]?.completed ?? {}).length, living: budget?.life,
      legitimacy: nation.government.legitimacy, fatigue: nation.fatigue }),
      regime: nation.regime, status: nation.government.status, independent: Boolean(nation.government.seat && !nation.government.protector),
      civilWar: Boolean(world.nationalContexts?.[id]?.society.civilWar ?? (id === world.military.playerCountryId && world.society.civilWar)) }];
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
  samples.push({ at, countries: captureWorldIndicators(world) });
}

export function restoreWorldCensus(world, archive) {
  const samples = archive?.samples;
  const valid = Array.isArray(samples) && samples.length <= 30 && samples.every((sample, index) =>
    Number.isSafeInteger(sample.at) && sample.at <= world.time.timestamp && sample.at >= Date.parse(world.definitions.scenario.start) &&
    (!index || sample.at > samples[index - 1].at) && sample.countries && Object.entries(sample.countries).every(([id, row]) =>
      Object.hasOwn(world.nations.states, id) && row && reviewFields.every(key => row[key] === null || Number.isSafeInteger(row[key]) ||
        Object.hasOwn(annualEconomicIndicators, key) && row[key] === undefined) &&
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
  return { from: ['industry', 'annualBalance', 'annualOutput'].includes(key) ? rounded - uncertainty : Math.max(0, rounded - uncertainty), to: rounded + uncertainty };
}

export function worldChronicle(world, options = {}) {
  const category = Object.hasOwn(chronicleKinds, options.category) ? options.category : '';
  const year = Number.isInteger(options.year) ? options.year : null;
  const nation = Object.hasOwn(world.nations.states, options.eventCountry) ? options.eventCountry : '';
  const recorded = world.governance.timeline;
  const visible = recorded.filter(event => (world.governance.mode === 'spectator' || publicChronicle.has(event.kind) ||
    event.countries.includes(world.governance.actor)) && (!category || chronicleKinds[category].includes(event.kind)) &&
    (!nation || event.countries.includes(nation)) && (!year || new Date(event.timestamp).getUTCFullYear() === year));
  const offset = Number.isSafeInteger(options.offset) ? Math.min(Math.max(0, options.offset), Math.max(0, visible.length - 1)) : 0;
  const exact = world.governance.mode === 'spectator';
  const timeline = visible.slice(Math.max(0, visible.length - offset - 40), visible.length - offset).reverse().map(event =>
    !exact && ['battle', 'naval-battle'].includes(event.kind) && !event.countries.includes(world.governance.actor) ?
      { ...event, detail: event.kind === 'battle' ? '会戦の報告。' : '海戦の報告。' } : event);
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
    return { id, name: worldCountryName(world, id), tier, value: disclosedValue(row[key], key, tier) };
  });
  const midpoint = row => row.value?.value ?? (row.value ? (row.value.from + row.value.to) / 2 : -Infinity);
  rows.sort((a, b) => midpoint(b) - midpoint(a) || a.id.localeCompare(b.id));
  const country = Object.hasOwn(current, options.focus) ? options.focus : world.governance.actor;
  const tier = worldIntelligence(world, country);
  const series = history.flatMap(row => row.countries[country] ? [{ at: row.at, value: disclosedValue(row.countries[country][key], key, tier) }] : []);
  return { key, metrics: worldMetrics, selected: frame?.at ?? null, years: history.map(row => row.at), rows, candidates,
    country, series, intelligence: quoteIntelligence(world, country), timestamp: world.time.timestamp, ended: world.time.ended, review: world.time.ended ? campaignAssessment(world,
      world.governance.mode === 'spectator' ? country : world.governance.actor, current) : null };
}

const reviewDifficultyFactors = { assisted: .90, standard: 1, veteran: 1.10 };

export function campaignAssessment(world, id, indicators = captureWorldIndicators(world)) {
  const current = indicators[id];
  if (!current) return null;
  const history = world.reviewArchive?.samples ?? [];
  const baseline = history.find(row => row.at < world.time.timestamp && row.countries[id]);
  const start = baseline?.countries[id] ?? null;
  const firstMeasured = history.find(row => row.at - (baseline?.at ?? Infinity) <= 24 * 3600000 && row.countries[id]?.output !== null && row.countries[id]?.output !== undefined)?.countries[id];
  const openingValue = key => start ? start[key] ?? firstMeasured?.[key] ?? null : null;
  const compare = (key, rate = 80, floor = 1) => openingValue(key) !== null && current[key] !== null ?
    50 + (current[key] - openingValue(key)) / Math.max(floor, Math.abs(openingValue(key))) * rate : null;
  const category = (label, key, score) => ({ label, before: openingValue(key), after: current[key], score: score === null ? null : Math.round(reviewClamp(score)), metric: key });
  const conflict = current.civilWar ? 28 : 0;
  const finance = (row, output) => (row.debt + row.arrears) / Math.max(1, output ?? (row.population * 200));
  const debtRatio = finance(current, current.output);
  const recovered = start ? (finance(start, start.output) - debtRatio) * 30 : 0;
  const occupied = current.occupied / Math.max(1, current.territory);
  const survival = current.independent ? 100 - 50 * occupied - conflict : current.territory ? 25 : 0;
  const institution = current.status === 'stable' && !current.civilWar && current.legitimacy >= 55;
  const [goal, priority] = nationalReviewGoal(world, id);
  const goalMet = current.independent && Boolean(start) && ({ institutions: institution && occupied < .2,
    maritime: current.navy >= Math.max(2, start?.navy ?? 0) && (current.trade ?? 0) > 0,
    overseas: (current.colonies ?? 0) >= (start?.colonies ?? 0) && institution,
    balance: current.prestige >= Math.max(4, start?.prestige ?? 0) && institution,
    defense: occupied < .2 && (current.army >= (start?.army ?? 0) * .8 || current.activeWars === 0) }[priority]);
  const factors = [category('国家の存続', 'occupied', survival), category('領土保全', 'territory', compare('territory', 27, 4)),
    category('経済成長', 'output', compare('output', 48, 100)), category('財政健全性', 'debt', 88 - Math.min(66, debtRatio * 85) + recovered - (current.arrears > 0 ? 22 : 0)),
    category('生活水準', 'living', current.living === null ? null : current.living - (start?.living ? Math.max(0, start.living - current.living) : 0)),
    category('政治安定', 'legitimacy', current.legitimacy - conflict - occupied * 25),
    category('軍事と防衛', 'army', current.independent ? 67 + (compare('army', 25, 2000) ?? 50) * .35 - current.fatigue * .45 - occupied * 40 : 20),
    category('外交的影響力', 'prestige', compare('prestige', 40, 5)), category('研究と制度', 'technology', compare('technology', 7, 1)),
    ...(current.colonies || start?.colonies ? [category('海外領経営', 'colonies', compare('colonies', 50, 1))] : []),
    { label: '国家目標', metric: null, before: null, after: null, score: start ? goalMet ? 100 : 25 : null }];
  const scored = factors.filter(row => row.score !== null);
  const difficulty = id === world.governance.actor && world.governance.mode !== 'spectator' ? world.quality.preferences.difficulty : 'standard';
  const coverage = baseline?.at ?? null;
  return { id, name: worldCountryName(world, id), goal, goalMet, complete: coverage === Date.parse(world.definitions.scenario.start),
    from: coverage, difficulty, factors, score: Math.round(reviewClamp(scored.reduce((sum, row) => sum + row.score, 0) / scored.length * reviewDifficultyFactors[difficulty])),
    programme: nationalProgrammeView(world, id), status: current.status, regime: current.regime };
}
