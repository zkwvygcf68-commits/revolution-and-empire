import { statuteEffect } from './statutes.js';
import { nationalProgramme } from './national-programmes.js';
import { nationalPlan } from './national-ai.js';
import { fiscalReadiness } from './finance.js';
import { aiControls, issueAiOrder } from './governance.js';
import { nationalAccount, nationalWar } from './nations.js';
import { worldCountryName, worldDecision } from './relations.js';
import { advanceRollout, commandRollout, migrateRollout, quoteRollout, recommendRollout, rolloutEvidence, rolloutTypes } from './technology-rollout.js';

const developmentMonth = timestamp => {
  const date = new Date(timestamp);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
};
const developmentDomains = ['administration', 'finance', 'agriculture', 'industry', 'army', 'navy', 'education'];
const developmentEffects = ['tax', 'interest', 'credit', 'harvest', 'textiles', 'iron', 'training', 'shipyard', 'literacy'];

export function newDevelopmentRecord() {
  return { active: null, funded: false, progress: {}, completed: {}, spent: 0, last: null,
    projects: [], rolloutSpent: 0, sources: {}, attempts: {} };
}

export function setupDevelopment(world, rules) {
  const known = new Set(rules.technologies.map(row => row.id));
  if (known.size !== rules.technologies.length || rules.technologies.some((row, index) =>
    !(Number.isFinite(Date.parse(row.from)) && Number.isSafeInteger(row.points) && row.points > 0 &&
      developmentDomains.includes(row.domain) && Object.keys(row.effects).every(key => developmentEffects.includes(key)) &&
      row.requires.every(id => rules.technologies.slice(0, index).some(parent => parent.id === id)) &&
      rolloutTypes.includes(row.diffusion?.target) &&
      ['cost', 'rate', 'complexity'].every(key => Number.isSafeInteger(row.diffusion[key]) && row.diffusion[key] > 0) &&
      Object.entries(row.diffusion.goods).every(([key, amount]) => Object.hasOwn(world.industryRules.goods, key) &&
        Number.isSafeInteger(amount) && amount > 0)))) {
    throw Error('技術・制度データの定義が無効です。');
  }
  world.developmentRules = new Map(rules.technologies.map(row => [row.id, { ...row, start: Date.parse(row.from) }]));
  world.developmentProfiles = rules.profiles;
  world.development = { month: developmentMonth(world.time.timestamp), installations: {}, nations: Object.fromEntries(
    Object.keys(world.nations.states).map(id => [id, newDevelopmentRecord()])) };
  world.developmentEffects = {};
}

export function developmentEffect(world, id, key) {
  return world.developmentEffects?.[id]?.[key] ?? 0;
}

export function refreshDevelopmentEffects(world, id) {
  const row = world.development?.nations[id];
  if (!row) return;
  const effects = {};
  let workers = 0;
  for (const area of world.territory) {
    if (area.ownerId !== id) continue;
    const weight = Math.max(1, world.population.provinces[area.id].workers);
    workers += weight;
    const schools = world.development.installations[area.id];
    if (!schools || area.controllerId !== id) continue;
    for (const [technology, installation] of Object.entries(schools)) {
      if (row.completed[technology] === undefined) continue;
      for (const [effect, amount] of Object.entries(world.developmentRules.get(technology).effects)) {
        effects[effect] = (effects[effect] ?? 0) + amount * weight * installation.level / 100;
      }
    }
  }
  for (const effect of Object.keys(effects)) effects[effect] /= Math.max(1, workers);
  world.developmentEffects[id] = effects;
}

export function developmentBlock(world, id, plan) {
  if (world.time.ended || !world.nations.states[id].government.seat) return '実施できる政府所在地が必要です。';
  const row = world.development.nations[id];
  if (row.completed[plan.id] !== undefined) return '研究済みです。';
  if (plan.start > world.time.timestamp) return plan.from.slice(0, 4) + '年以降に着手できます。';
  const missing = plan.requires.filter(key => row.completed[key] === undefined);
  if (missing.length) return missing.map(key => world.developmentRules.get(key).name).join('、') + 'の研究を終えてください。';
  return '';
}

export function developmentExpense(world, id, cash) {
  nationalAccount(world, id).treasury -= cash;
  const transfers = world.nations.states[id].transfers;
  transfers.reformExpense = (transfers.reformExpense ?? 0) + cash;
  world.economy.revision++;
}

function monthlyResearchCost(world, id, plan) {
  const people = nationalAccount(world, id).civilianPopulation;
  return 600 + Math.round(Math.sqrt(people) * 4) + Math.max(0, (plan?.diffusion.complexity ?? 1) - 2) * 270;
}

export function quoteDevelopmentOrder(world, id, order) {
  if (order.action === 'deploy') return quoteRollout(world, id, order.id, order.provinceId).cost ?? Infinity;
  if (order.action === 'fund' && order.enabled) return monthlyResearchCost(world, id, world.developmentRules?.get(world.development.nations[id].active));
  return 0;
}

export function commandDevelopment(world, id, order) {
  const row = world.development?.nations[id];
  if (!row || world.time.ended) return { error: '全期間キャンペーンで技術と制度を管理できます。' };
  if (['deploy', 'withdraw'].includes(order.action)) return commandRollout(world, id, order);
  if (order.action === 'pause') {
    row.active = null;
    return { title: '研究を保留。進捗は保持します。' };
  }
  if (order.action === 'research') {
    const plan = world.developmentRules.get(order.id);
    if (!plan) return { error: '研究する技術や制度を選んでください。' };
    const error = developmentBlock(world, id, plan);
    if (error) return { error };
    row.active = plan.id;
    return { title: plan.name + 'を研究' };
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

function developmentEvidence(world, locals) {
  const pools = {};
  for (const [id, regions] of Object.entries(locals)) {
    const pool = { people: 0, readers: 0, teachers: 0, workers: 0, academies: 0, trade: new Map(), routes: new Set(),
      ships: 0, commands: 0, textiles: 0, forges: 0, farms: 0 };
    for (const local of regions) {
      pool.people += local.residents;
      pool.workers += local.workers;
      if (local.academy) pool.academies++;
      if (local.recipes.has('weaving')) pool.textiles++;
      if (local.recipes.has('ironworks')) pool.forges++;
      if (local.recipes.has('farm')) pool.farms++;
      for (const pop of world.population.provinces[local.id].cohorts) {
        pool.readers += pop.size * pop.literacy / 100;
        if (pop.id === 'scholars') pool.teachers += pop.workers;
      }
      for (const army of local.armies) pool.commands += army.soldiers * (army.land?.experience ?? 0) / 100;
    }
    pools[id] = pool;
  }
  for (const fleet of world.maritime.fleets) {
    if (pools[fleet.countryId] && fleet.ships > 0) pools[fleet.countryId].ships += fleet.ships;
  }
  const player = world.military.playerCountryId;
  const registerContact = (receiver, source) => {
    if (!pools[receiver] || !source || source === receiver || !world.development.nations[source]) return;
    const pool = pools[receiver];
    pool.routes.add(source);
    for (const knowledge of Object.keys(world.development.nations[source].completed)) {
      const partners = pool.trade.get(knowledge) ?? [];
      if (!partners.includes(source)) partners.push(source);
      pool.trade.set(knowledge, partners);
    }
  };
  for (const [id, state] of Object.entries(world.nations.states)) {
    const last = id === player ? world.maritime.lastTrade : state.lastTrade;
    const contracts = id === player ? world.maritime.contracts : state.contracts;
    for (const contract of contracts ?? []) {
      if (!last?.[contract.id]?.paid) continue;
      registerContact(id, contract.countryId);
      registerContact(contract.countryId, id);
    }
  }
  return pools;
}

function developmentInputs(world, id, plan, pool, funded, casualties) {
  const state = world.nations.states[id];
  const account = nationalAccount(world, id);
  const perWorker = amount => amount / Math.max(1, pool.workers);
  const literacy = pool.readers / Math.max(1, pool.people);
  const schools = Math.round(literacy * 11 * Math.min(1.2, fiscalReadiness(state, 'education')) + Math.min(3, perWorker(pool.teachers) * 135));
  const output = state.industry?.produced ?? {};
  const production = perWorker((output.textiles ?? 0) + (output.iron ?? 0)) * 35;
  const workshops = Math.min(11, Math.round(perWorker(state.industry?.industrialWorkers ?? 0) * 115 +
    Math.min(5, pool.textiles + pool.forges + production) + (state.businessFunds ?? 0) / Math.max(1, account.civilianWorkers * 4)));
  const military = Math.min(11, Math.round(perWorker(casualties) * 660 + perWorker(pool.commands) * 77 +
    (nationalWar(world, id) && state.soldiers > 0 ? 2 : 0)));
  const domain = {
    administration: Math.round(state.government.administration * 4 + state.taxReform * 2),
    finance: Math.round(state.credit / 19 + Math.min(2, (state.businessFunds ?? 0) / Math.max(1, account.civilianWorkers))),
    agriculture: Math.max(2, 6 - Math.round(workshops / 2)) + Math.min(3, pool.farms),
    industry: workshops, army: military, navy: Math.min(10, Math.floor(pool.ships / 4)), education: Math.round(schools * .75),
  };
  const fit = world.developmentProfiles[id]?.strengths.includes(plan.domain) ? 2 : 0;
  const exchange = pool.trade.get(plan.id) ?? [];
  const skill = domain[plan.domain] + fit;
  const gap = Math.max(0, plan.diffusion.complexity - skill - Math.min(2, pool.academies) - Math.min(2, exchange.length));
  const inputs = { administration: Math.round(state.government.administration * 2), education: Math.round(schools * .65),
    academies: Math.min(7, pool.academies * 4), domain: Math.floor(skill / 2),
    exchange: Math.min(7, exchange.length * 3 + Math.min(2, pool.routes.size)),
    funding: funded ? Math.round(Math.min(plan.diffusion.complexity >= 4 ? 10 : 12,
      (plan.diffusion.complexity < 4 ? 12 : 3 + skill + pool.academies)) * fiscalReadiness(state, 'research')) : 0 };
  const beforeStatutes = Object.values(inputs).reduce((sum, value) => sum + value, 0);
  const statuteInput = Math.round(beforeStatutes * statuteEffect(world, id, 'research'));
  if (statuteInput) inputs.institutions = statuteInput;
  const total = beforeStatutes + statuteInput;
  const brake = Math.min(.86, gap * .15 + (plan.diffusion.complexity >= 5 && !funded ? .25 : 0));
  const penalty = Math.floor(total * brake);
  return { inputs, points: Math.max(0, total - penalty), penalty, skill, gap, exchange };
}

function relevantCapability(plan, pool) {
  if (plan.diffusion.target === 'weaving') return pool.textiles > 0;
  if (plan.diffusion.target === 'ironworks') return pool.forges > 0;
  if (plan.domain === 'navy') return pool.ships > 0;
  if (plan.domain === 'army') return pool.commands > 1 || pool.academies > 0;
  return true;
}

function recommendDevelopment(world, id, row, pool, casualties) {
  const nation = world.nations.states[id];
  const preference = world.developmentProfiles[id]?.priorities ?? [];
  const mode = world.strategy.mode;
  const programme = nationalPlan(world, id);
  const agenda = nationalProgramme(world, id);
  const choices = [];
  for (const plan of world.developmentRules.values()) {
    if (developmentBlock(world, id, plan)) continue;
    const analysis = developmentInputs(world, id, plan, pool, false, casualties);
    const relevant = relevantCapability(plan, pool);
    const rank = preference.indexOf(plan.id);
    const interest = rank < 0 ? 0 : Math.max(0, 15 - rank * 3);
    const need = { finance: nation.debt > (nation.budget?.tax ?? Infinity) * 120 ? 10 : 0,
      agriculture: nation.market.food > 128 ? 10 : 0, army: nationalWar(world, id) ? 9 : 0,
      industry: (nation.industry?.valueAdded ?? 0) > 0 ? 3 : 0 }[plan.domain] ?? 0;
    const strategy = programme?.policy.research.indexOf(plan.domain) ?? -1;
    const emphasis = agenda?.research.indexOf(plan.domain) ?? -1;
    const activeFields = Object.keys(row.completed).filter(key => world.developmentRules.get(key).domain === plan.domain).length;
    const score = (relevant ? 8 : -14) + analysis.skill * 1.65 - analysis.gap * 4 +
      (strategy < 0 ? 0 : 11 - strategy * 4) + (emphasis < 0 ? 0 : 7 - emphasis * 2) + analysis.exchange.length * 2 +
      (mode === 'historical' ? interest * 1.45 + need : interest * .65 + need * 2) +
      8 * (row.progress[plan.id] ?? 0) / plan.points - activeFields * 4 - plan.diffusion.complexity * .7;
    choices.push({ id: plan.id, score: Math.round(score) });
  }
  choices.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const best = choices[0];
  if (!best || best.score < 24) return;
  const order = { type: 'strategy-development', action: 'research', id: best.id };
  if (aiControls(world, id, 'technology')) issueAiOrder(world, id, order,
    { goal: '国情に合う研究', score: best.score, choices: choices.slice(0, 4).map(item => ({ action: item.id, score: item.score })),
      reason: '人材・産業・財政・交流から研究能力と運用先を比較。' });
  else commandDevelopment(world, id, order);
}

function mayFundResearch(world, id, cost) {
  const governance = world.governance;
  if (governance?.mode !== 'partial' || governance.actor !== id || !aiControls(world, id, 'technology')) return true;
  const permission = governance.permissions.technology;
  return permission.orders.includes('strategy-development') && permission.limit >= cost;
}

export function advanceDevelopment(world) {
  if (!world.development || new Date(world.time.timestamp).getUTCDate() !== 1) return [];
  const month = developmentMonth(world.time.timestamp);
  if (month <= world.development.month) return [];
  world.development.month = month;
  const locals = rolloutEvidence(world);
  const evidence = developmentEvidence(world, locals);
  const notes = [];
  for (const [id, row] of Object.entries(world.development.nations)) {
    const state = world.nations.states[id];
    const pool = evidence[id];
    if (!pool || !state.government.seat) continue;
    const player = id === world.military.playerCountryId;
    const totalLosses = world.military.nationalCasualties.get(id) ?? 0;
    const casualties = Math.max(0, totalLosses - (row.attempts.losses ?? totalLosses));
    row.attempts.losses = totalLosses;
    const automatic = aiControls(world, id, 'technology');
    if (automatic) recommendRollout(world, id, row, locals[id]);
    advanceRollout(world, id, row, locals[id], month);
    if ((automatic || player && world.quality.preferences.autoResearch) && !row.active) recommendDevelopment(world, id, row, pool, casualties);
    const plan = world.developmentRules.get(row.active);
    if (!plan || developmentBlock(world, id, plan)) continue;
    const cost = monthlyResearchCost(world, id, plan);
    const balance = nationalAccount(world, id).treasury;
    if (automatic) {
      const reserve = Math.max(12500, (state.budget?.spending ?? 0) * 12);
      const priorities = nationalPlan(world, id);
      const enabled = state.credit >= 45 && balance >= reserve + cost &&
        (priorities?.crises.bankruptcy ?? 0) < 68 && (priorities?.crises.food ?? 0) < 73;
      if (enabled !== row.funded) issueAiOrder(world, id, { type: 'strategy-development', action: 'fund', enabled },
        { cost: enabled ? cost : 0, goal: '研究費と財政余力の調整' });
    }
    const funded = row.funded && balance >= cost && mayFundResearch(world, id, cost);
    const local = developmentInputs(world, id, plan, pool, funded, casualties);
    if (funded) {
      developmentExpense(world, id, cost);
      row.spent += cost;
    }
    row.last = { id: plan.id, inputs: local.inputs, cost: funded ? cost : 0, losses: totalLosses,
      points: local.points, penalty: local.penalty, partners: local.exchange };
    if (local.exchange.length) {
      const partners = row.sources[plan.id] ??= [];
      for (const partner of local.exchange) if (!partners.includes(partner)) partners.push(partner);
    }
    const progress = (row.progress[plan.id] ?? 0) + local.points;
    if (progress >= plan.points) {
      row.completed[plan.id] = world.time.timestamp;
      delete row.progress[plan.id];
      row.active = null;
      refreshDevelopmentEffects(world, id);
      const title = plan.name + 'の研究完了';
      worldDecision(world, 'development', [id], worldCountryName(world, id) + 'で' + title + '。地域での普及を開始できます。');
      if (player) notes.push({ title, detail: '地域での普及を開始できます。' });
    } else row.progress[plan.id] = progress;
  }
  return notes;
}

export function nationalDevelopmentSummary(world, id) {
  const row = world.development?.nations[id];
  if (!row) return undefined;
  const complete = Object.entries(row.completed)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const provinces = world.territory.filter(area => area.ownerId === id && area.controllerId === id);
  const operating = provinces.filter(area => Object.keys(world.development.installations[area.id] ?? {})
    .some(technology => row.completed[technology] !== undefined)).length;
  return { learned: complete.length, operating, research: world.developmentRules.get(row.active)?.name ?? null,
    latest: complete.slice(0, 3).map(([technology]) => world.developmentRules.get(technology).name), rolloutSpent: row.rolloutSpent };
}

export function developmentView(world) {
  if (!world.development) return undefined;
  const id = world.military.playerCountryId;
  const { active, funded, spent, last, progress, completed, projects, rolloutSpent } = world.development.nations[id];
  return { active, funded, spent, last, projects: projects.length, rolloutSpent,
    cost: monthlyResearchCost(world, id, world.developmentRules.get(active)),
    plans: [...world.developmentRules.values()].map(({ id: key, name, category, detail, points, ...plan }) =>
      ({ id: key, name, category, detail, points, progress: progress[key] ?? 0, completed: completed[key] ?? null,
        error: developmentBlock(world, id, { id: key, ...plan }) })) };
}

export function restoreDevelopment(world, saved, version) {
  const invalid = () => { throw Error('技術セーブが無効です。'); };
  if (!saved || saved.month !== developmentMonth(world.time.timestamp) || !saved.nations ||
      Object.keys(saved.nations).length !== Object.keys(world.development.nations).length) invalid();
  const known = world.developmentRules;
  const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
  const already = (technology, stamp) => known.has(technology) && Number.isSafeInteger(stamp) &&
    stamp >= known.get(technology).start && stamp <= world.time.timestamp;
  for (const id of Object.keys(world.development.nations)) {
    const row = saved.nations[id];
    if (!row || typeof row.funded !== 'boolean' || !nonnegative(row.spent) ||
        !row.progress || !row.completed || (row.active !== null && (!known.has(row.active) || row.completed[row.active] !== undefined)) ||
        Object.entries(row.progress).some(([key, points]) => !known.has(key) || !nonnegative(points) ||
          points >= known.get(key).points || row.completed[key] !== undefined) ||
        Object.entries(row.completed).some(([key, stamp]) => !already(key, stamp) ||
          known.get(key).requires.some(parent => row.completed[parent] > stamp || row.completed[parent] === undefined)) ||
        (row.last !== null && (!known.has(row.last?.id) || !row.last.inputs ||
          ['administration', 'education', 'academies', 'domain', 'exchange', 'funding'].some(key => !nonnegative(row.last.inputs[key])) ||
          !nonnegative(row.last.losses) || !nonnegative(row.last.cost)))) invalid();
    if (version >= 22 && (!nonnegative(row.rolloutSpent) || !Array.isArray(row.projects) || row.projects.length > 2 ||
        new Set(row.projects.map(project => project?.id + ':' + project?.provinceId)).size !== row.projects.length ||
        row.projects.some(project => !project || row.completed[project.id] === undefined ||
          !world.military.provinces.has(project.provinceId) || !nonnegative(project.stalls) ||
          (project.last !== null && (!project.last || !Number.isSafeInteger(project.last.month) || project.last.month > saved.month ||
            !nonnegative(project.last.applied) || project.last.applied > 100 || !nonnegative(project.last.cost) ||
            typeof project.last.blocked !== 'string'))) ||
        !row.attempts || (row.attempts.losses !== undefined && !nonnegative(row.attempts.losses)) ||
        !row.sources || Object.entries(row.sources).some(([key, ids]) => !known.has(key) || !Array.isArray(ids) ||
          new Set(ids).size !== ids.length || ids.some(source => !Object.hasOwn(world.nations.states, source) || source === id)))) invalid();
  }
  if (version < 22) migrateRollout(world, saved);
  if (!saved.installations || Array.isArray(saved.installations) || Object.entries(saved.installations).some(([province, rows]) =>
    !world.military.provinces.has(province) || !rows || Object.entries(rows).some(([technology, row]) =>
      !row || !already(technology, row.since) || !nonnegative(row.level) || row.level < 1 || row.level > 100 || !nonnegative(row.spent)))) invalid();
  world.development = saved;
  for (const id of Object.keys(saved.nations)) refreshDevelopmentEffects(world, id);
}

export function migrateDevelopment(world) {
  world.development.month = developmentMonth(world.time.timestamp);
}
