import { developmentExpense, refreshDevelopmentEffects } from './development.js';
import { aiControls, issueAiOrder } from './governance.js';
import { fiscalReadiness } from './finance.js';
import { nationalAccount } from './nations.js';
import { worldCountryName, worldDecision } from './relations.js';

export const rolloutTypes = ['provinces', 'centres', 'weaving', 'ironworks', 'garrison', 'port'];
const rolloutLimit = 2;
const rolloutBusy = '導入中の計画は最大2件です。';
const adoptionRecord = (world, id, province) => world.development.installations[province]?.[id];

export function regionalDevelopmentEffect(world, country, province, effect) {
  const sites = world.development?.installations[province];
  if (!sites) return 0;
  const area = world.military.territory.get(province);
  if (area.ownerId !== country || area.controllerId !== country) return 0;
  const { completed } = world.development.nations[country];
  let amount = 0;
  for (const [id, record] of Object.entries(sites)) {
    if (completed[id] !== undefined) amount += (world.developmentRules.get(id).effects[effect] ?? 0) * record.level / 100;
  }
  return amount;
}

export function rolloutEvidence(world) {
  const provinces = {};
  const result = {};
  const publicProjects = context => context?.construction.current.values() ?? [];
  for (const area of world.territory) {
    if (area.ownerId !== area.controllerId) continue;
    const id = area.ownerId;
    const province = world.military.provinces.get(area.id);
    const demography = world.population.provinces[area.id];
    const workers = demography.workers;
    const residents = demography.cohorts.reduce((sum, pop) => sum + pop.size, 0);
    const specialists = demography.cohorts.reduce((sum, pop) =>
      sum + (['scholars', 'artisans', 'factory-hands'].includes(pop.id) ? pop.workers : 0), 0);
    const local = { id: area.id, port: province.port, workers, specialists, residents, recipes: new Set(), academy: false,
      barracks: false, armies: [], jobs: world.nations.states[id].industry?.regionalJobs?.[area.id] ?? 0 };
    provinces[area.id] = local;
    (result[id] ??= []).push(local);
  }
  for (const site of world.economy.industries.values()) {
    if (site.recipe) provinces[site.provinceId]?.recipes.add(site.recipe);
  }
  for (const context of Object.values(world.nationalContexts ?? { home: world })) {
    for (const province of context.construction.existingBarracks) if (provinces[province]) provinces[province].barracks = true;
  }
  const queues = world.nationalContexts ? Object.values(world.nationalContexts).map(publicProjects) :
    [world.construction.current.values(), ...[...world.foreignConstruction.values()].map(queue => queue.values())];
  for (const queue of queues) for (const row of queue) {
    const local = provinces[row.provinceId];
    if (!local || row.remaining !== 0) continue;
    if (row.type === 'academy') local.academy = true;
    if (row.type === 'barracks') local.barracks = true;
  }
  for (const army of world.military.troops.values()) {
    const local = provinces[army.provinceId];
    if (!local || army.soldiers < 400 || army.embarked || army.countryId !== world.military.territory.get(army.provinceId).ownerId) continue;
    local.armies.push(army);
  }
  return result;
}

function structurallyQualified(world, country, spec, local) {
  if (!local || local.residents < 100) return false;
  switch (spec.target) {
    case 'provinces': return true;
    case 'centres': return local.port || world.nations.states[country].government.capital === local.id || local.workers >= 12000;
    case 'port': return Boolean(local.port);
    case 'garrison': return local.armies.length > 0 || local.barracks;
    default: return local.recipes.has(spec.target);
  }
}

function rolloutBudget(world, id) {
  const governance = world.governance;
  return governance?.actor === id && governance.mode === 'partial' && aiControls(world, id, 'technology')
    ? governance.permissions.technology : null;
}

export function quoteRollout(world, country, technology, province, locals) {
  const nation = world.nations?.states[country];
  const plan = world.developmentRules?.get(technology);
  const row = world.development?.nations[country];
  if (!row || world.time.ended || !nation.government.seat || !plan || row.completed[technology] === undefined) {
    return { error: '研究完了と執務できる政府所在地が必要です。' };
  }
  const entry = (locals ?? rolloutEvidence(world)[country] ?? []).find(item => item.id === province);
  const spec = plan.diffusion;
  if (!structurallyQualified(world, country, spec, entry)) {
    return { error: '自国が支配する、対象の施設・港・駐屯地を備えた地域を選んでください。' };
  }
  const cost = Math.round(spec.cost * (.92 + Math.min(.65, entry.workers / 36000)));
  const materials = spec.goods;
  const installed = adoptionRecord(world, technology, province);
  const level = installed?.level ?? 0;
  if (level >= 100) return { error: 'この地域では普及が完了しています。' };
  const account = nationalAccount(world, country);
  const budget = rolloutBudget(world, country);
  const readiness = fiscalReadiness(nation, plan.domain === 'education' ? 'education' : 'research');
  const activeStaff = world.nations.states[country].industry?.sites?.some(site =>
    site.provinceId === province && site.workers >= 20 && site.operation >= 25);
  let blocked = '';
  if (budget && (!budget.orders.includes('strategy-development') || budget.limit < cost)) blocked = '委任上限を超えています。';
  else if (account.treasury < cost) blocked = '予算が不足しています。';
  else if (nation.government.administration < .48 || readiness < .40) blocked = '行政または担当分野の予算が不足しています。';
  else if (Object.entries(materials).some(([good, qty]) => account[good] < qty)) blocked = '導入資材の在庫が不足しています。';
  else if (plan.domain === 'industry' && (!activeStaff || entry.specialists < (technology === 'steam-pumps' ? 35 : 12))) {
    blocked = '稼働中の施設と現地の技師・職人が必要です。';
  } else if (plan.domain === 'army' && !entry.barracks && entry.armies.every(army => army.order || army.battleId || !army.land || (army.land.kit ?? 0) < 45)) {
    blocked = '兵舎、または装備を備えて駐留中の部隊が必要です。';
  }
  const institutions = (entry.academy ? .20 : 0) + Math.min(.30, entry.specialists / Math.max(1, entry.workers) * 6);
  const rate = Math.min(100 - level, Math.max(1, Math.round(spec.rate * (.65 + institutions + readiness * .27))));
  return { technology, province, level, cost, materials, rate, blocked };
}

export function commandRollout(world, country, order) {
  const row = world.development?.nations[country];
  if (!row || world.time.ended) return { error: '普及命令を実行できません。' };
  const { id, provinceId } = order;
  const current = row.projects.find(project => project.id === id && project.provinceId === provinceId);
  if (order.action === 'withdraw') {
    if (!current) return { error: '指定した普及計画がありません。' };
    row.projects.splice(row.projects.indexOf(current), 1);
    return { title: '普及を一時停止しました。これまでの導入分は維持されます。' };
  }
  if (current || row.projects.length >= rolloutLimit) return { error: current ? '実施中の普及計画です。' : rolloutBusy };
  const quote = quoteRollout(world, country, id, provinceId);
  if (quote.error) return quote;
  row.projects.push({ id, provinceId, last: null, stalls: 0 });
  return { title: world.developmentRules.get(id).name + 'の普及を開始しました。' };
}

function localPriority(world, country, id, entry) {
  const { domain } = world.developmentRules.get(id);
  const seat = world.nations.states[country].government.seat;
  return 12 * (entry.id === seat) + Math.min(12, entry.residents / 3800) + (entry.academy ? 6 : 0) +
    (domain === 'industry' ? Math.min(14, entry.jobs / 55) : 0);
}

export function recommendRollout(world, country, row, locals) {
  if (row.projects.length >= rolloutLimit) return;
  const state = world.nations.states[country];
  const balance = nationalAccount(world, country).treasury;
  const reserve = Math.max(7000, (state.budget?.spending ?? 0) * 9);
  if (balance < reserve || ['suspension', 'insolvent'].includes(state.fiscal?.stage)) return;
  let best = null;
  const preferences = world.developmentProfiles[country]?.priorities ?? [];
  for (const id of Object.keys(row.completed)) {
    const plan = world.developmentRules.get(id);
    for (const local of locals) {
      if (row.projects.some(project => project.id === id && project.provinceId === local.id)) continue;
      const quote = quoteRollout(world, country, id, local.id, locals);
      if (quote.error || quote.blocked || quote.cost + reserve > balance) continue;
      const rank = preferences.indexOf(id);
      const score = localPriority(world, country, id, local) + (rank < 0 ? 0 : 12 - rank * 2) + quote.level / 10 -
        quote.cost / Math.max(100, (state.budget?.revenue ?? 500)) * 3 +
        (plan.domain === 'agriculture' && (state.market.food ?? 100) > 130 ? 11 : 0);
      if (score >= 10 && (!best || score > best.score)) best = { id, provinceId: local.id, score, cost: quote.cost };
    }
  }
  if (best) issueAiOrder(world, country,
    { type: 'strategy-development', action: 'deploy', id: best.id, provinceId: best.provinceId },
    { goal: '研究成果を運用へ移す', score: Math.round(best.score), reason: '導入先の産業・人口・人材と財政負担を比較。' });
}

export function advanceRollout(world, id, row, locals, month) {
  for (let index = 0; index < row.projects.length;) {
    const project = row.projects[index];
    const area = world.military.territory.get(project.provinceId);
    if (area.ownerId !== id) {
      row.projects.splice(index, 1);
      continue;
    }
    const quote = quoteRollout(world, id, project.id, project.provinceId, locals);
    project.last = { month, applied: 0, cost: 0, blocked: quote.error || quote.blocked };
    if (project.last.blocked) {
      project.stalls++;
      if (project.stalls >= 3 && aiControls(world, id, 'technology')) {
        row.projects.splice(index, 1);
        continue;
      }
    } else {
      project.stalls = 0;
      developmentExpense(world, id, quote.cost);
      const account = nationalAccount(world, id);
      const transfers = world.nations.states[id].transfers;
      const supplies = transfers.technologyGoods ??= {};
      for (const [good, quantity] of Object.entries(quote.materials)) {
        account[good] -= quantity;
        supplies[good] = (supplies[good] ?? 0) + quantity;
      }
      const local = world.development.installations[project.provinceId] ??= {};
      const record = local[project.id] ??= { level: 0, since: world.time.timestamp, spent: 0 };
      record.level += quote.rate;
      record.spent += quote.cost;
      row.rolloutSpent += quote.cost;
      project.last = { month, applied: quote.rate, cost: quote.cost, blocked: '' };
      const plan = world.developmentRules.get(project.id);
      if (plan.domain === 'army') {
        const target = locals.find(local => local.id === project.provinceId);
        for (const army of target.armies) if (army.land && !army.order && !army.battleId && army.land.kit >= 45) {
          army.land.training = Math.min(100, army.land.training + (project.id === 'corps-doctrine' ? 3 : 2));
          army.land.organization = Math.min(100, army.land.organization + (project.id === 'corps-doctrine' ? 2 : 1));
        }
      }
      if (quote.level === 0 || record.level === 100) {
        const place = world.military.provinces.get(project.provinceId).name;
        worldDecision(world, 'technology-rollout', [id], worldCountryName(world, id) + 'の' + place +
          'で' + plan.name + (record.level === 100 ? 'の普及が完了。' : 'の導入が始まりました。'));
      }
      if (record.level >= 100) {
        row.projects.splice(index, 1);
        continue;
      }
    }
    index++;
  }
  refreshDevelopmentEffects(world, id);
}

export function rolloutView(world, id) {
  const row = world.development?.nations[id];
  if (!row) return null;
  const locals = rolloutEvidence(world)[id] ?? [];
  return { max: rolloutLimit, spent: row.rolloutSpent, projects: row.projects.map(project => ({
    ...project, name: world.developmentRules.get(project.id).name, province: world.military.provinces.get(project.provinceId).name,
    level: adoptionRecord(world, project.id, project.provinceId)?.level ?? 0,
  })), technologies: Object.keys(row.completed).map(technology => {
    const plan = world.developmentRules.get(technology);
    const regions = world.territory.filter(area => area.ownerId === id && adoptionRecord(world, technology, area.id))
      .map(area => ({ id: area.id, name: world.military.provinces.get(area.id).name, controlled: area.controllerId === id,
        level: adoptionRecord(world, technology, area.id).level }));
    const candidates = locals.filter(local => !row.projects.some(project => project.id === technology && project.provinceId === local.id))
      .map(local => quoteRollout(world, id, technology, local.id, locals)).filter(quote => !quote.error)
      .map(quote => ({ ...quote, name: world.military.provinces.get(quote.province).name }));
    return { id: technology, name: plan.name, regions, candidates };
  }) };
}

export function migrateRollout(world, saved) {
  saved.installations = {};
  for (const [id, row] of Object.entries(saved.nations)) {
    Object.assign(row, { projects: [], rolloutSpent: 0, sources: {}, attempts: {} });
    for (const [technology, since] of Object.entries(row.completed)) {
      for (const area of world.territory) {
        if (area.ownerId !== id) continue;
        (saved.installations[area.id] ??= {})[technology] = { level: 100, since, spent: 0 };
      }
    }
  }
}
