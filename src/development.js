import { nationalPlan } from './national-ai.js';
import { fiscalReadiness } from './finance.js';
import { aiControls, issueAiOrder } from './governance.js';
import { nationalAccount, nationalWar } from './nations.js';
import { worldCountryName, worldDecision } from './relations.js';

const developmentMonth = timestamp => {
  const date = new Date(timestamp);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
};
const developmentDomains = ['administration', 'finance', 'agriculture', 'industry', 'army', 'navy', 'education'];
const developmentEffects = ['tax', 'interest', 'credit', 'harvest', 'textiles', 'iron', 'training', 'shipyard', 'literacy'];

export function setupDevelopment(world, rules) {
  const known = new Set(rules.technologies.map(row => row.id));
  if (known.size !== rules.technologies.length || rules.technologies.some((row, index) =>
    !(Number.isFinite(Date.parse(row.from)) && Number.isSafeInteger(row.points) && row.points > 0 &&
      developmentDomains.includes(row.domain) && Object.keys(row.effects).every(key => developmentEffects.includes(key)) &&
      row.requires.every(id => rules.technologies.slice(0, index).some(parent => parent.id === id))))) {
    throw Error('技術・制度データの定義が無効です。');
  }
  world.developmentRules = new Map(rules.technologies.map(row => [row.id, { ...row, start: Date.parse(row.from) }]));
  world.developmentProfiles = rules.profiles;
  world.development = { month: developmentMonth(world.time.timestamp), nations: Object.fromEntries(
    Object.keys(world.nations.states).map(id => [id, { active: null, funded: false, progress: {}, completed: {}, spent: 0, last: null }])) };
  world.developmentEffects = {};
}

export function developmentEffect(world, id, key) {
  return world.developmentEffects?.[id]?.[key] ?? 0;
}

export function refreshDevelopmentEffects(world, id) {
  const effects = {};
  for (const key of Object.keys(world.development.nations[id].completed)) {
    for (const [effect, amount] of Object.entries(world.developmentRules.get(key).effects)) {
      effects[effect] = (effects[effect] ?? 0) + amount;
    }
  }
  world.developmentEffects[id] = effects;
}

function developmentBlock(world, id, plan) {
  if (world.time.ended || !world.nations.states[id].government.seat) return '実施できる政府所在地が必要です。';
  const row = world.development.nations[id];
  if (row.completed[plan.id] !== undefined) return '導入済みです。';
  if (plan.start > world.time.timestamp) return plan.from.slice(0, 4) + '年以降に着手できます。';
  const missing = plan.requires.filter(key => row.completed[key] === undefined);
  if (missing.length) return missing.map(key => world.developmentRules.get(key).name).join('、') + 'の導入が必要です。';
  return '';
}

export function developmentExpense(world, id, cash) {
  nationalAccount(world, id).treasury -= cash;
  const transfers = world.nations.states[id].transfers;
  transfers.reformExpense = (transfers.reformExpense ?? 0) + cash;
  world.economy.revision++;
}

function monthlyResearchCost(world, id) {
  const people = nationalAccount(world, id).civilianPopulation;
  return 600 + Math.round(Math.sqrt(people) * 4);
}

export function commandDevelopment(world, id, order) {
  const row = world.development?.nations[id];
  if (!row || world.time.ended) return { error: '全期間キャンペーンで技術と制度を管理できます。' };
  if (order.action === 'research' || order.action === 'pause') {
    const plan = world.developmentRules.get(order.id);
    if (order.action === 'pause') row.active = null;
    else {
      if (!plan) return { error: '研究する技術や制度を選んでください。' };
      const error = developmentBlock(world, id, plan);
      if (error) return { error };
      row.active = plan.id;
    }
    return { title: row.active ? plan.name + 'を研究' : '研究を保留。進捗は保持します。' };
  }
  if (order.action === 'fund' && typeof order.enabled === 'boolean') {
    row.funded = order.enabled;
    return { title: order.enabled ? '研究予算を承認' : '研究予算を停止' };
  }
  return { error: '研究命令が無効です。' };
}

export function supportDevelopment(world, id, key, amount) {
  const row = world.development.nations[id];
  const plan = world.developmentRules.get(key);
  if (row.completed[key] !== undefined) return;
  row.progress[key] = Math.min(plan.points - 1, (row.progress[key] ?? 0) + amount);
}

function developmentEvidence(world) {
  const pools = {};
  for (const row of world.territory) {
    if (row.ownerId !== row.controllerId) continue;
    const stats = pools[row.ownerId] ??= { people: 0, readers: 0, teachers: 0, trade: 0 };
    for (const population of world.population.provinces[row.id].cohorts) {
      stats.people += population.size;
      stats.readers += population.size * population.literacy / 100;
      if (population.id === 'scholars') stats.teachers += population.workers;
    }
  }
  const player = world.military.playerCountryId;
  const queues = [[player, world.construction.current], ...world.foreignConstruction];
  for (const [id, queue] of queues) {
    if (!pools[id]) continue;
    pools[id].academies = [...queue.values()].filter(project => project.type === 'academy' && project.completedAt &&
      world.military.territory.get(project.provinceId)?.controllerId === id).length;
  }
  const exchanges = {};
  for (const [id, state] of Object.entries(world.nations.states)) {
    const last = id === player ? world.maritime.lastTrade : state.lastTrade;
    const contracts = id === player ? world.maritime.contracts : state.contracts;
    for (const contract of contracts ?? []) {
      if (!last?.[contract.id]?.paid) continue;
      (exchanges[id] ??= new Set()).add(contract.countryId);
      (exchanges[contract.countryId] ??= new Set()).add(id);
    }
  }
  for (const [id, partners] of Object.entries(exchanges)) if (pools[id]) pools[id].trade = partners.size;
  return pools;
}

function developmentInputs(world, id, plan, pool, funded, casualties) {
  const state = world.nations.states[id];
  const account = nationalAccount(world, id);
  const perWorker = amount => amount / Math.max(1, account.civilianWorkers);
  const literacy = pool.people ? pool.readers / pool.people : 0;
  const output = state.industry?.produced ?? {};
  const school = Math.round((literacy * 11 + Math.min(.25, perWorker(pool.teachers) * 35)) *
    (1 + developmentEffect(world, id, 'literacy') / 3));
  const workshops = Math.min(14, Math.round(perWorker((state.industry?.industrialWorkers ?? 0)) * 170 +
    perWorker((output.textiles ?? 0) + (output.iron ?? 0)) * 60));
  const campaigns = Math.min(15, Math.round(perWorker(casualties) * 950 + (nationalWar(world, id) ? 4 : 0)));
  const seamanship = Math.min(11, (world.maritime.fleets.filter(fleet => fleet.countryId === id && fleet.ships && fleet.mission !== 'idle').length) * 2);
  const domain = { administration: Math.round(state.government.administration * 5),
    finance: Math.ceil(state.credit / 15), agriculture: Math.max(0, 10 - workshops),
    industry: workshops, army: campaigns, navy: seamanship, education: Math.round(school * .7) };
  return { administration: Math.round(state.government.administration * 6),
    education: school, academies: Math.min(12, (pool.academies ?? 0) * 6), domain: domain[plan.domain], exchange: Math.min(8, 2 * pool.trade),
    funding: funded ? Math.round(12 * fiscalReadiness(state, 'research')) : 0 };
}

function recommendDevelopment(world, id, row, pool, casualties) {
  const nation = world.nations.states[id];
  const preference = world.developmentProfiles[id]?.priorities ?? [];
  const mode = world.strategy.mode;
  const programme = nationalPlan(world, id)?.policy;
  let selected;
  let best = -Infinity;
  for (const plan of world.developmentRules.values()) {
    if (developmentBlock(world, id, plan)) continue;
    const inputs = developmentInputs(world, id, plan, pool, false, casualties);
    const rank = preference.indexOf(plan.id);
    const priority = rank < 0 ? 0 : Math.max(0, 11 - rank * 3);
    const need = { finance: nation.debt > nation.budget?.tax * 120 ? 7 : 0,
      agriculture: nation.market.food > 130 ? 8 : 0, army: nationalWar(world, id) ? 8 : 0 }[plan.domain] ?? 0;
    const strategy = programme?.research.indexOf(plan.domain) ?? -1;
    const score = inputs.domain + (strategy < 0 ? 0 : 13 - strategy * 5) +
      (mode === 'historical' ? priority * 2 + need : priority + need * 3) +
      8 * (row.progress[plan.id] ?? 0) / plan.points;
    if (score > best) {
      best = score;
      selected = plan.id;
    }
  }
  if (selected) {
    const order = { type: 'strategy-development', action: 'research', id: selected };
    if (world.governance?.shared) issueAiOrder(world, id, order,
      { goal: '国情に合う技術を普及', score: best });
    else commandDevelopment(world, id, order);
  }
}

export function advanceDevelopment(world) {
  if (!world.development || new Date(world.time.timestamp).getUTCDate() !== 1) return [];
  const month = developmentMonth(world.time.timestamp);
  if (month <= world.development.month) return [];
  world.development.month = month;
  const evidence = developmentEvidence(world);
  const notes = [];
  for (const [id, row] of Object.entries(world.development.nations)) {
    const state = world.nations.states[id];
    const pool = evidence[id];
    if (!pool || !state.government.seat) continue;
    const player = id === world.military.playerCountryId;
    const totalLosses = world.military.nationalCasualties.get(id) ?? 0;
    const casualties = Math.max(0, totalLosses - (row.last?.losses ?? 0));
    const cost = monthlyResearchCost(world, id);
    const balance = nationalAccount(world, id).treasury;
    const automatic = aiControls(world, id, 'technology');
    if ((automatic || player && world.quality.preferences.autoResearch) && !row.active) recommendDevelopment(world, id, row, pool, casualties);
    if (automatic) {
      const reserve = Math.max(15000, (state.budget?.spending ?? 0) * 14);
      const priorities = nationalPlan(world, id);
      const enabled = state.credit >= 45 && balance >= reserve + cost &&
        (priorities?.crises.bankruptcy ?? 0) < 68 && (priorities?.crises.food ?? 0) < 73;
      if (enabled !== row.funded) {
        const order = { type: 'strategy-development', action: 'fund', enabled };
        if (world.governance?.shared) issueAiOrder(world, id, order, { cost: enabled ? cost : 0, goal: '研究費と財政余力の調整' });
        else commandDevelopment(world, id, order);
      }
    }
    if (!row.active) continue;
    const plan = world.developmentRules.get(row.active);
    if (developmentBlock(world, id, plan)) continue;
    const funded = row.funded && balance >= cost;
    const inputs = developmentInputs(world, id, plan, pool, funded, casualties);
    if (funded) {
      developmentExpense(world, id, cost);
      row.spent += cost;
    }
    row.last = { id: plan.id, inputs, cost: funded ? cost : 0, losses: totalLosses };
    const progress = (row.progress[plan.id] ?? 0) + Object.values(inputs).reduce((sum, points) => sum + points, 0);
    if (progress >= plan.points) {
      row.completed[plan.id] = world.time.timestamp;
      delete row.progress[plan.id];
      row.active = null;
      refreshDevelopmentEffects(world, id);
      const title = plan.name + 'を導入';
      worldDecision(world, 'development', [id], worldCountryName(world, id) + 'が' + title + '。' + plan.detail);
      if (player) notes.push({ title, detail: plan.detail });
    } else row.progress[plan.id] = progress;
  }
  return notes;
}

export function developmentView(world) {
  if (!world.development) return undefined;
  const id = world.military.playerCountryId;
  const { active, funded, spent, last, progress, completed } = world.development.nations[id];
  return { active, funded, spent, last, cost: monthlyResearchCost(world, id),
    plans: [...world.developmentRules.values()].map(({ id: key, name, category, detail, points, ...plan }) =>
      ({ id: key, name, category, detail, points, progress: progress[key] ?? 0, completed: completed[key] ?? null,
        error: developmentBlock(world, id, { id: key, ...plan }) })) };
}

export function restoreDevelopment(world, saved) {
  if (!saved || saved.month !== developmentMonth(world.time.timestamp) || !saved.nations ||
      Object.keys(saved.nations).length !== Object.keys(world.development.nations).length) throw Error('技術セーブが無効です。');
  const known = world.developmentRules;
  for (const id of Object.keys(world.development.nations)) {
    const row = saved.nations[id];
    if (!row || typeof row.funded !== 'boolean' || !Number.isSafeInteger(row.spent) || row.spent < 0 ||
        !row.progress || !row.completed || (row.active !== null && (!known.has(row.active) || row.completed[row.active] !== undefined)) ||
        Object.entries(row.progress).some(([key, points]) => !known.has(key) || !Number.isSafeInteger(points) || points < 0 ||
          points >= known.get(key).points || row.completed[key] !== undefined) ||
        Object.entries(row.completed).some(([key, stamp]) => !known.has(key) || !Number.isSafeInteger(stamp) ||
          stamp < known.get(key).start || stamp > world.time.timestamp ||
          known.get(key).requires.some(parent => row.completed[parent] > stamp || row.completed[parent] === undefined)) ||
        (row.last !== null && (!known.has(row.last?.id) || !row.last.inputs ||
          ['administration', 'education', 'academies', 'domain', 'exchange', 'funding'].some(key => !Number.isSafeInteger(row.last.inputs[key]) || row.last.inputs[key] < 0) ||
          !Number.isSafeInteger(row.last.losses) || row.last.losses < 0 || !Number.isSafeInteger(row.last.cost) || row.last.cost < 0))) {
      throw Error('技術セーブが無効です。');
    }
  }
  world.development = saved;
  for (const id of Object.keys(saved.nations)) refreshDevelopmentEffects(world, id);
}

export function migrateDevelopment(world) {
  world.development.month = developmentMonth(world.time.timestamp);
}
