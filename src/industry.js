import { regionalDevelopmentEffect } from './technology-rollout.js';
import { nationalAccount } from './nations.js';

const industrialResearch = { textiles: 'textiles', iron: 'iron', food: 'harvest' };
const industryClamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));

export function setupIndustry(world, rules) {
  world.industryRules = rules;
  initializeIndustryAssets(world);
  restoreOpeningIndustry(world);
}

export function initializeIndustryAssets(world) {
  const rules = world.industryRules;
  for (const nation of Object.values(world.nations.states)) {
    const { account } = nation;
    const labor = account.civilianWorkers;
    for (const id of Object.keys(rules.goods)) {
      account[id] ??= Math.round(labor * ({ timber: .13, ore: 0, iron: .032, textiles: .052, materials: .12, coal: .055, fodder: .046, ammunition: .055 }[id] ?? 0));
      nation.market[id] ??= 100;
    }
    nation.businessFunds ??= Math.round(account.civilianPopulation * .15);
    nation.householdFunds ??= Math.round(account.civilianPopulation * .33);
  }
}

export function restoreOpeningIndustry(world) {
  for (const [provinceId, recipe] of world.industryRules.openingSites) {
    if (!world.military.territory.has(provinceId) || !world.industryRules.recipes[recipe]) throw Error('初期施設の定義が無効です。');
    const countryId = world.military.territory.get(provinceId).ownerId;
    const key = 'opening:' + provinceId + ':' + recipe;
    if (!world.economy.industries.has(key)) world.economy.industries.set(key, { provinceId, countryId, recipe, private: true });
  }
}

export function industryByController(world) {
  const result = {};
  for (const [key, site] of world.economy.industries) {
    const controller = world.military.territory.get(site.provinceId).controllerId;
    (result[controller] ??= []).push([key, site]);
  }
  return result;
}

export function localMarketAccess(world, id, country) {
  const province = world.military.provinces.get(id);
  const roads = world.military.neighbors.get(id);
  const land = roads.filter(edge => world.military.territory.get(edge.to).controllerId === country);
  const routeWeight = land.reduce((sum, route) => sum + (route.road === '幹線道路' ? 1 : route.road === '地方道' ? .72 : .45), 0);
  return industryClamp(.53 + routeWeight * .105 + (province.port ? .12 : 0), .53, 1);
}

export function nationalIndustryContext(world, country, sites, atWar, season) {
  if (!world.industryRules) return null;
  const state = world.nations.states[country];
  const rules = world.industryRules;
  const indexed = world.population.provinces;
  const rows = sites.flatMap(([id, site]) => {
    const definition = rules.recipes[site.recipe] ?? (site.output?.food ? rules.recipes.farm :
      site.output?.equipment ? rules.recipes.factory : site.output?.ore ? rules.recipes.mine : null);
    if (!definition) return [];
    const scale = 1 + ((site.level ?? 1) - 1) * .68;
    const scaleGoods = data => Object.fromEntries(Object.entries(data).map(([good, units]) => [good, Math.ceil(units * scale)]));
    const recipe = scale === 1 ? definition : { ...definition, workers: Math.ceil(definition.workers * scale),
      input: scaleGoods(definition.input), output: scaleGoods(definition.output) };
    const area = world.military.territory.get(site.provinceId);
    const local = indexed[site.provinceId];
    const access = localMarketAccess(world, site.provinceId, country);
    const occupation = area.ownerId === country ? 1 : .52;
    const industrialLabor = Math.floor(local.workers * (area.ownerId === country ? .24 : .08));
    const installation = world.development?.installations[site.provinceId];
    const technology = installation ? Object.fromEntries(Object.keys(recipe.output).filter(good => industrialResearch[good])
      .map(good => [good, regionalDevelopmentEffect(world, country, site.provinceId, industrialResearch[good])])) : null;
    return [{ id, ...site, recipe, access, labor: industrialLabor, occupation, technology }];
  });
  rows.sort((a, b) => Object.keys(a.recipe.input).length - Object.keys(b.recipe.input).length ||
    (a.recipe.output.iron ? -1 : 0) - (b.recipe.output.iron ? -1 : 0));
  return { rules, rows, atWar, season, market: state.market, currency: state.currency,
    reserve: state.householdFunds, projects: state.constructionLabor ?? 0 };
}

export function processIndustries(context, account, controlledLabor, forecastLaborRatio = 1) {
  const produced = {}, consumed = {}, desired = {}, regionalJobs = {}, sites = [];
  const { rules, market, season, rows } = context;
  const goods = Object.keys(rules.goods);
  const remaining = Object.fromEntries(goods.map(good => [good, account[good] ?? 0]));
  // Rural workshops keep a small primary supply available before the player
  // builds industrial facilities. Manufactured military supplies have a separate base.
  const rural = { timber: .0034, ore: .00055, coal: .0015, iron: .00032, textiles: .0016, materials: .00125, fodder: .0145, ammunition: .0040 };
  for (const [good, rate] of Object.entries(rural)) {
    produced[good] = Math.round(controlledLabor * rate * (context.atWar ? .97 : 1));
    remaining[good] += produced[good];
  }
  const laborByProvince = {};
  let industrialWorkers = 0, wages = 0, profit = 0, maintenance = 0, valueAdded = 0;
  for (const site of rows) {
    const { recipe } = site;
    const local = laborByProvince[site.provinceId] ?? Math.floor(site.labor * forecastLaborRatio);
    const workers = Math.min(local, recipe.workers);
    const productive = workers / recipe.workers * site.access * site.occupation;
    let activity = productive;
    let bottleneck = workers < recipe.workers ? '労働力' : site.occupation < 1 ? '占領' : '';
    for (const [good, quantity] of Object.entries(recipe.input)) {
      desired[good] = (desired[good] ?? 0) + Math.ceil(quantity * productive);
      const available = remaining[good] / quantity;
      if (available < activity) {
        activity = available;
        bottleneck = rules.goods[good].name;
      }
    }
    const actualWorkers = Math.floor(workers * (.28 + .72 * (productive ? activity / productive : 0)));
    laborByProvince[site.provinceId] = Math.max(0, local - actualWorkers);
    industrialWorkers += actualWorkers;
    regionalJobs[site.provinceId] = (regionalJobs[site.provinceId] ?? 0) + recipe.workers;
    const inputs = {}, outputs = {};
    const price = good => rules.goods[good].price * (market[good] ?? 100) / 100;
    let cost = 0, sales = 0;
    for (const [good, quantity] of Object.entries(recipe.input)) {
      const used = Math.min(remaining[good], Math.ceil(quantity * activity));
      inputs[good] = used;
      remaining[good] -= used;
      consumed[good] = (consumed[good] ?? 0) + used;
      cost += used * price(good);
    }
    for (const [good, quantity] of Object.entries(recipe.output)) {
      const units = Math.floor(quantity * activity * (recipe.seasonal ? season : 1) * (1 + (site.technology?.[good] ?? 0)));
      outputs[good] = units;
      remaining[good] += units;
      produced[good] = (produced[good] ?? 0) + units;
      sales += units * price(good);
    }
    const pay = Math.round(actualWorkers * .54 * (.82 + (market.food ?? 100) * .0018));
    const repair = Math.round(12 + actualWorkers * .038 + (site.occupation < 1 ? 18 : 0));
    wages += pay;
    maintenance += repair;
    profit += Math.round(sales - cost - pay - repair);
    valueAdded += Math.round(sales - cost - repair);
    sites.push({ id: site.id, provinceId: site.provinceId, name: recipe.name, workers: actualWorkers, jobs: recipe.workers,
      inputs, outputs, bottleneck, operation: Math.round(activity * 100), private: Boolean(site.private) });
  }
  const friction = industryClamp(.033 + (context.atWar ? .012 : 0) - industrialWorkers / Math.max(1, controlledLabor) * .35, .016, .08);
  const employed = Math.min(account.civilianWorkers, Math.round(controlledLabor * (1 - friction)));
  return { produced, consumed, desired, regionalJobs, sites, industrialWorkers, employed, constructionWorkers: context.projects,
    unemployment: Math.max(0, account.civilianWorkers - employed), wages, profit, maintenance, valueAdded };
}

export function industryFinancialFlows(context, account, incomes, tax) {
  const clothesWant = Math.round(account.civilianPopulation * .008);
  const price = context.rules.goods.textiles.price * (context.market.textiles ?? 100) / 100;
  const clothesBudget = Math.max(0, incomes - tax) * .1 + context.reserve * .002;
  return { textiles: Math.min(clothesWant, Math.floor(clothesBudget / price)), price };
}

export function industryView(world, id) {
  if (!world.industryRules) return null;
  const { goods } = world.industryRules;
  const nation = world.nations.states[id];
  const regions = world.territory.filter(area => area.ownerId === id).map(area => {
    const access = localMarketAccess(world, area.id, id) * (area.controllerId === id ? 1 : .55);
    return { id: area.id, name: world.military.provinces.get(area.id).name, access: Math.round(access * 100),
      prices: Object.fromEntries(Object.entries(nation.market).map(([good, index]) => [good, Math.round(index * (1 + (1 - access) * .3))])) };
  });
  return { goods, market: nation.market, inventories: nation.inventories,
    activity: nation.industry, regions, stocks: nationalAccount(world, id),
    householdFunds: nation.householdFunds, businessFunds: nation.businessFunds, privateInvestments: nation.privateInvestments ?? 0 };
}

export function constructionInputs(world, actor, goods) {
  const account = nationalAccount(world, actor);
  if (Object.entries(goods).some(([id, amount]) => account[id] < amount)) return false;
  const nation = world.nations.states[actor];
  nation.transfers.construction ??= {};
  for (const [id, amount] of Object.entries(goods)) {
    account[id] -= amount;
    nation.transfers.construction[id] = (nation.transfers.construction[id] ?? 0) + amount;
  }
  return true;
}
