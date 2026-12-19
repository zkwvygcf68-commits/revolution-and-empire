import { describeTerritory } from './statehood.js';
import { constructionPortOpen } from './maritime.js';
import { fiscalReadiness } from './finance.js';
import { withNationalContext } from './national-contexts.js';
import { aiControls, issueAiOrder } from './governance.js';
import { constructionInputs, localMarketAccess } from './industry.js';
import { nationalAccount, nationalWar } from './nations.js';
import { HOUR_MS } from './world.js';
import { fundPublicPolicy, registerIndustry } from './economy.js';
import { ROAD_FACTORS } from './military.js';

const positiveInteger = value => Number.isSafeInteger(value) && value > 0;
const keyForRoad = (from, to) => `road:${[from, to].sort().join(':')}`;
const keyForFacility = (provinceId, type) => `facility:${provinceId}:${type}`;
const owns = (world, id, actor = world.construction.countryId) => world.military.territory.get(id)?.ownerId === actor;
const controls = (world, id, actor = world.construction.countryId) => world.military.territory.get(id)?.controllerId === actor;

export function setupConstruction(world, data, industry) {
  const list = [...data.facilities, ...(industry?.additionalFacilities ?? [])];
  const facilities = new Map(list.map(row => [row.id, row]));
  const roads = new Map(Object.entries(data.roads));
  const existingBarracks = new Set(data.existingBarracks);
  const validOutput = output => output && Object.keys(output).length &&
    Object.entries(output).every(([key, value]) => ['food', 'equipment', 'ore', 'revenue'].includes(key) &&
      Number.isSafeInteger(value) && value >= 0);
  if (data.countryId !== world.economy.countryId || facilities.size !== list.length ||
      world.military.territory.get(data.defaultProvinceId)?.ownerId !== data.countryId ||
      [...existingBarracks].some(id => world.military.territory.get(id)?.ownerId !== data.countryId) ||
      [...roads].some(([quality, row]) => !Object.hasOwn(ROAD_FACTORS, quality) ||
        !Object.hasOwn(ROAD_FACTORS, row.next) || ROAD_FACTORS[row.next].speed <= ROAD_FACTORS[quality].speed ||
        !positiveInteger(row.cost) || !positiveInteger(row.hours)) ||
      [...facilities.values()].some(row => !row.id || !row.name || !positiveInteger(row.cost) ||
        !positiveInteger(row.hours) || (row.id === 'warehouse'
          ? !(row.relayFactor > 0 && row.relayFactor < 1) : (row.id !== 'barracks' && row.id !== 'fort' && row.id !== 'academy' && !industry?.recipes[row.id] && !validOutput(row.output))))) {
    throw new Error('建設データの定義が無効です。');
  }
  const sites = [...world.military.territory.values()].filter(row => row.ownerId === data.countryId).map(row => row.id);
  world.foreignConstruction = new Map();
  world.construction = { ...data, facilities, roads, sites, existingBarracks, nextId: 1, projects: new Map(), current: new Map() };
}

function grandPlan(world, plan, actor) {
  const rules = world.industryRules?.projects[plan.type];
  if (!rules) return plan;
  const recipe = world.industryRules.recipes[plan.type];
  const siteId = world.economy.industries.has('opening:' + plan.provinceId + ':' + plan.type)
    ? 'opening:' + plan.provinceId + ':' + plan.type : plan.key;
  const site = world.economy.industries.get(siteId);
  const level = recipe ? (site ? (site.level ?? 1) + 1 : 1) : 1;
  const scale = 1 + (level - 1) * .45;
  const province = world.military.provinces.get(plan.provinceId);
  const overseas = Boolean(province.overseas);
  const port = !overseas ? null : province.port ? province.id : world.definitions.provinces.find(row => row.port &&
    row.stateId === province.stateId && owns(world, row.id, actor))?.id;
  const materials = Math.ceil(rules.materials * scale);
  const cost = Math.round(plan.cost * scale);
  const materialPrice = world.industryRules.goods.materials.price * (world.nations.states[actor].market.materials ?? 100) / 100;
  // Installation prices already include delivery. Report its share using the merchant freight premium and local roads.
  const freight = overseas ? Math.min(cost, Math.ceil(materials * materialPrice *
    (.16 + .25 * (1 - localMarketAccess(world, province.id, actor))))) : 0;
  const hours = Math.ceil(rules.days * scale) * 24;
  return { ...plan, hours, cost, freight, overseas, port, level, siteId, recipeId: recipe ? plan.type : null,
    goods: { materials }, crew: Math.round((recipe?.workers ?? 360) * .55 * scale),
    inputs: recipe?.input, yields: recipe?.output,
    ...(level > 3 ? { error: 'この施設は第3段階まで拡張済みです。' } : {}) };
}

function constructionPlan(world, provinceId, type, destinationId, actor = world.construction.countryId) {
  if (!owns(world, provinceId, actor)) return { error: '自国領を選んでください。' };
  const { military, construction } = world;
  if (type === 'road') {
    const edge = military.neighbors.get(provinceId).find(edge => edge.to === destinationId);
    if (!edge || !owns(world, destinationId, actor)) return { error: '陸路で隣接する自国領を選んでください。' };
    const key = keyForRoad(provinceId, destinationId);
    const upgrade = construction.roads.get(edge.road);
    if (!upgrade) return { key, type, currentQuality: edge.road, error: 'すでに幹線道路です。' };
    return grandPlan(world, {
      key, type, name: '道路改良', provinceId, destinationId, currentQuality: edge.road, nextQuality: upgrade.next,
      fromFactors: ROAD_FACTORS[edge.road], toFactors: ROAD_FACTORS[upgrade.next],
      cost: upgrade.cost, hours: upgrade.hours,
    }, actor);
  }
  const facility = construction.facilities.get(type);
  if (!facility) return { error: '施設を選んでください。' };
  const key = keyForFacility(provinceId, type);
  const terrain = military.provinces.get(provinceId).terrain;
  if (facility.terrain && !facility.terrain.includes(terrain)) {
    return { ...facility, type, key, error: `${facility.terrain.join('・')}で建設できます。` };
  }
  if (type === 'fort' && world.land?.forts[provinceId]) return { ...facility, type, key, error: '要塞があります。' };
  if (type === 'barracks' && (actor === construction.countryId ? construction.existingBarracks.has(provinceId) :
      world.maritime.rules.countries[actor]?.barracks?.includes(provinceId))) {
    return { ...facility, type, key, error: '既存の兵舎があります。' };
  }
  if (type === 'warehouse' && military.depots.some(depot =>
    depot.provinceId === provinceId && depot.countryId === actor && depot.kind !== 'warehouse')) {
    return { ...facility, type, key, error: '既存の補給拠点があります。' };
  }
  return grandPlan(world, { ...facility, type, key, provinceId }, actor);
}

function planStatus(world, plan, actor = world.construction.countryId, privately = false) {
  const own = actor === world.construction.countryId;
  const current = own ? world.construction.current : world.foreignConstruction.get(actor);
  const last = current?.get(plan.key);
  if (last && last.remaining > 0) return 'この工事は着工済みです。';
  if (plan.error) return plan.error;
  if (last && plan.type !== 'road' && !plan.recipeId) return 'この施設は完成済みです。';
  if (world.time.ended) return 'キャンペーンは終了しています。';
  if (world.time.timestamp + plan.hours * HOUR_MS > world.end) return 'キャンペーン終了までに完成できません。';
  if (!controls(world, plan.provinceId, actor) || (plan.destinationId && !controls(world, plan.destinationId, actor))) {
    return '建設地または接続先を支配していません。';
  }
  const funds = privately ? world.nations.states[actor].businessFunds :
    (own ? world.economy.account : nationalAccount(world, actor)).treasury;
  if (funds < plan.cost) return privately ? '民間の投資資金が不足しています。' : '国庫資金が不足しています。';
  return '';
}

export function quoteNationalConstruction(world, actor, order, privately = false) {
  const plan = constructionPlan(world, order.provinceId, order.projectType, order.destinationId, actor);
  const error = planStatus(world, plan, actor, privately);
  if (error) return { ...plan, error };
  if (privately && (!plan.recipeId || world.nations.states[actor].businessFunds < plan.cost + 6000)) {
    return { ...plan, error: 'この民間施設に投資できません。' };
  }
  return plan;
}

export function startConstruction(world, { provinceId, projectType: type, destinationId, currentQuality }, actor = world.construction.countryId, privately = false) {
  const plan = quoteNationalConstruction(world, actor, { provinceId, projectType: type, destinationId }, privately);
  if (plan.error) return { error: plan.error };
  if (type === 'road' && plan.currentQuality !== currentQuality) {
    return { error: '道路の等級が変わりました。工事内容を確認してください。' };
  }
  const details = plan.goods ? { priority: privately ? 0 : 1, consumed: 0, status: '待機中', private: privately } : {};
  if (privately) {
    world.nations.states[actor].businessFunds -= plan.cost;
    world.nations.states[actor].privateInvestments = (world.nations.states[actor].privateInvestments ?? 0) + plan.cost;
    const transfers = world.nations.states[actor].transfers;
    transfers.privateConstruction = (transfers.privateConstruction ?? 0) + plan.cost;
  }
  if (actor !== world.construction.countryId) {
    const queue = world.foreignConstruction.get(actor) ?? new Map();
    if (!privately && [...queue.values()].some(row => row.remaining > 0 && !row.private)) return { error: '国内の公営工事が進行中です。' };
    if (!privately) {
      nationalAccount(world, actor).treasury -= plan.cost;
      const transfers = world.nations.states[actor].transfers;
      transfers.publicConstruction = (transfers.publicConstruction ?? 0) + plan.cost;
      transfers.reformExpense = (transfers.reformExpense ?? 0) + plan.cost;
    }
    queue.set(plan.key, { ...plan, ...details, remaining: plan.hours, completedAt: null });
    world.foreignConstruction.set(actor, queue);
    return { name: plan.name };
  }
  if (!privately && !fundPublicPolicy(world, { cost: plan.cost })) return { error: '国庫資金が不足しています。' };
  if (!privately && world.nations) {
    const transfers = world.nations.states[actor].transfers;
    transfers.publicConstruction = (transfers.publicConstruction ?? 0) + plan.cost;
  }
  const { construction } = world;
  const project = { ...plan, ...details, id: construction.nextId++, remaining: plan.hours, completedAt: null };
  construction.projects.set(project.id, project);
  construction.current.set(project.key, project);
  return { name: plan.name };
}

function canWork(world, project, actor = world.construction.countryId) {
  return owns(world, project.provinceId, actor) && controls(world, project.provinceId, actor) &&
    (!project.destinationId || (owns(world, project.destinationId, actor) && controls(world, project.destinationId, actor)));
}

function completeConstruction(world, project, actor) {
  const { military } = world;
  if (project.type === 'road') {
    const { provinceId, destinationId, nextQuality } = project;
    military.neighbors.get(provinceId).find(edge => edge.to === destinationId).road = nextQuality;
    military.neighbors.get(destinationId).find(edge => edge.to === provinceId).road = nextQuality;
  } else if (project.type === 'warehouse') {
    military.depots.push({ kind: 'warehouse', countryId: actor,
      provinceId: project.provinceId, relayFactor: project.relayFactor });
  } else if (project.type === 'fort' && world.land) {
    world.land.forts[project.provinceId] = 1;
  } else if (project.recipeId) {
    world.economy.industries.set(project.siteId, { provinceId: project.provinceId, countryId: actor,
      recipe: project.recipeId, level: project.level, private: project.private });
  } else if (project.output) {
    registerIndustry(world, project.key, project.provinceId, project.output, actor);
  }
  world.economy.revision++;
  project.completedAt = world.time.timestamp;
}

export function advanceConstruction(world) {
  let completed = false;
  for (const project of world.construction.current.values()) {
    if (project.paused || project.goods || !project.remaining || !canWork(world, project)) continue;
    project.remaining--;
    if (!project.remaining) {
      completeConstruction(world, project, world.construction.countryId);
      completed = true;
    }
  }
  if (world.relations && world.time.timestamp % (24 * HOUR_MS) === 0) {
    completed = progressConstructionQueue(world, world.construction.countryId, world.construction.current) || completed;
    for (const [actor, projects] of world.foreignConstruction) {
      completed = progressConstructionQueue(world, actor, projects) || completed;
    }
  }
  return completed;
}

function progressConstructionQueue(world, actor, projects) {
  const account = nationalAccount(world, actor);
  const worksFunding = fiscalReadiness(world.nations.states[actor], 'works');
  let slots = Math.min(Math.max(0, Math.round(4 * worksFunding)), 1 + Math.floor(account.civilianWorkers / 85000));
  const pending = [...projects.values()].filter(project => !project.paused && project.remaining > 0 &&
    (project.goods || actor !== world.construction.countryId));
  pending.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  let completed = false;
  let constructionLabor = 0;
  const workforce = new Map();
  for (const project of pending) {
    if (!canWork(world, project, actor)) {
      project.status = '占領のため中断';
      continue;
    }
    if (!slots) {
      project.status = '工事枠待ち';
      continue;
    }
    const overseasFunding = project.overseas && nationalWar(world, actor)
      ? (world.nations.states[actor].government.administration ?? 1) : 1;
    if (project.overseas && project.port && !constructionPortOpen(world, actor, project.port)) {
      project.status = '資材を運ぶ港が占領・封鎖中';
      continue;
    }
    const region = world.population?.provinces[project.provinceId];
    const availableLabor = workforce.get(project.provinceId) ?? Math.floor((region?.workers ?? 0) * .12);
    const hours = Math.min(project.remaining, project.goods ? Math.floor(24 * Math.min(1, availableLabor / project.crew) * overseasFunding * (project.private ? 1 : Math.min(1, worksFunding))) : 24);
    if (!hours) {
      project.status = '労働力不足';
      continue;
    }
    if (project.goods) {
      const expected = Math.ceil(project.goods.materials * (project.hours - project.remaining + hours) / project.hours);
      const needed = Math.max(0, expected - project.consumed);
      if (!constructionInputs(world, actor, { materials: needed })) {
        project.status = '建築資材の入荷待ち';
        continue;
      }
      project.consumed += needed;
      const crew = Math.ceil(project.crew * hours / 24);
      workforce.set(project.provinceId, Math.max(0, availableLabor - crew));
      constructionLabor += crew;
    }
    slots--;
    project.status = '施工中';
    project.remaining -= hours;
    if (!project.remaining) {
      completeConstruction(world, project, actor);
      completed = true;
    }
  }
  world.nations.states[actor].constructionLabor = constructionLabor;
  return completed;
}

export function setConstructionPaused(world, id, paused) {
  const project = world.construction.projects.get(id);
  if (!project?.remaining || project.private || typeof paused !== 'boolean') return { error: '変更できる公営工事を選んでください。' };
  project.paused = paused;
  project.status = paused ? '発注者が中断中' : '工事再開待ち';
  return { title: project.status };
}

export function prioritizeConstruction(world, id, direction) {
  const project = world.construction.projects.get(id);
  if (!project?.remaining || !project.goods || project.private || world.time.ended) return { error: '優先する公営工事を選んでください。' };
  if (direction === 'up' || direction === 'down') {
    const queue = [...world.construction.current.values()].filter(row => row.remaining && row.goods && !row.private)
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    const position = queue.indexOf(project);
    const neighbor = position + (direction === 'up' ? -1 : 1);
    if (!queue[neighbor]) return { error: 'これ以上は並べ替えられません。' };
    [queue[position], queue[neighbor]] = [queue[neighbor], project];
    queue.forEach((row, index) => { row.priority = queue.length - index; });
    return { name: project.name };
  }
  if (direction !== undefined) return { error: '順番の変更方向を選んでください。' };
  for (const row of world.construction.current.values()) if (row.priority === 2) row.priority = 1;
  project.priority = 2;
  return { title: project.name + 'を優先' };
}

export function advancePrivateIndustry(world) {
  if (!world.industryRules || world.time.ended ||
      Math.floor((world.time.timestamp - Date.parse(world.definitions.scenario.start)) / (24 * HOUR_MS)) % 84 !== 0) return;
  const player = world.military.playerCountryId;
  for (const [actor, nation] of Object.entries(world.nations.states)) {
    if (!nation.government.seat || nation.businessFunds < 27000 || nation.credit < 38 || !nation.industry) continue;
    if (world.governance?.shared && !aiControls(world, actor, 'investment') && world.governance.mode !== 'direct') continue;
    const queue = world.nationalContexts?.[actor]?.construction.current ??
      (actor === player ? world.construction.current : world.foreignConstruction.get(actor));
    if (queue && [...queue.values()].some(project => project.private && project.remaining)) continue;
    const ranked = ['woods', 'weaving', 'materials', 'ironworks', 'factory']
      .map(type => ({ type, good: Object.keys(world.industryRules.recipes[type].output)[0] }))
      .filter(({ type }) => Object.entries(world.industryRules.recipes[type].input).every(([good, qty]) =>
        nationalAccount(world, actor)[good] > qty * 15))
      .sort((a, b) => nation.market[b.good] - nation.market[a.good]);
    const provinces = world.territory.filter(area => area.ownerId === actor && area.controllerId === actor)
      .sort((a, b) => world.population.provinces[b.id].workers - world.population.provinces[a.id].workers);
    for (const { type, good } of ranked) {
      if (nation.market[good] < 114) continue;
      const success = provinces.some(area => {
        const command = { provinceId: area.id, projectType: type };
        if (world.governance?.shared && (!world.nationalContexts[actor] ||
            withNationalContext(world, actor, () => quoteNationalConstruction(world, actor, command, true).error))) return false;
        const result = world.governance?.shared && aiControls(world, actor, 'investment')
          ? issueAiOrder(world, actor, { ...command, type: 'invest' }, { goal: '不足する商品の生産を拡大', score: nation.market[good] - 100 })
          : startConstruction(world, command, actor, true);
        return !result.error;
      });
      if (success) break;
    }
  }
}

const provinceContinents = {
  guianas: 'South America', brazil: 'South America', 'rio-plata': 'South America', 'peru-viceroyalty': 'South America',
  'west-africa': 'Africa', 'nile-egypt': 'Africa', 'cape-colony': 'Africa',
  'south-asia': 'Asia', 'straits-settlements': 'Asia', 'dutch-java': 'Asia', 'spanish-philippines': 'Asia',
};

export function constructionView(world) {
  const { construction, military, time } = world;
  const quote = (provinceId, type, destinationId) => {
    const plan = constructionPlan(world, provinceId, type, destinationId);
    return { ...plan, error: planStatus(world, plan) };
  };
  const actor = construction.countryId;
  const capital = world.nations?.states[actor]?.government.capital ?? world.definitions.scenario.defaultProvinceId;
  const capitalState = military.provinces.get(capital)?.stateId;
  const states = new Map(world.definitions.states.map(row => [row.id, row.name]));
  const local = [...military.territory.values()].filter(row => row.ownerId === actor || row.controllerId === actor);
  const outputs = new Map();
  for (const industry of world.economy.industries.values()) {
    const resources = outputs.get(industry.provinceId) ?? new Set();
    for (const good of Object.keys(world.industryRules?.recipes[industry.recipe]?.output ?? industry.output ?? {})) resources.add(good);
    outputs.set(industry.provinceId, resources);
  }
  const sites = local.map(area => {
    const id = area.id;
    const province = military.provinces.get(id);
    const population = world.population?.provinces[id];
    const sovereignty = world.statehood ? describeTerritory(world, area) : null;
    const jurisdiction = area.ownerId !== area.controllerId ? 'occupied' :
      ['colony', 'autonomous'].includes(sovereignty) ? sovereignty : province.overseas ? 'overseas' : 'home';
    const resources = [...(outputs.get(id) ?? [])];
    return {
      id, name: province.name, latin: province.latin, state: states.get(province.stateId), terrain: province.terrain,
      jurisdiction, port: Boolean(province.port), capital: province.stateId === capitalState,
      continent: province.overseas ? provinceContinents[province.stateId] ?? 'North America' : 'Europe',
      population: population?.cohorts.reduce((sum, group) => sum + group.size, 0) ?? null, workers: population?.workers ?? null,
      strategic: Number(id === capital) * 5 + Number(Boolean(province.port)) * 2 + (world.land?.forts[id] ?? 0),
      resources,
      roads: military.neighbors.get(id).filter(edge => edge.kind !== 'sea' && owns(world, edge.to)).map(edge => ({
        destinationId: edge.to, name: military.provinces.get(edge.to).name, ...quote(id, 'road', edge.to),
      })),
      facilities: [...construction.facilities.keys()].map(type => {
        const facility = construction.facilities.get(type);
        return { type, name: facility.name, ...quote(id, type) };
      }),
    };
  });
  const projects = [...construction.projects.values()].reverse().map(project => ({
    ...project,
    location: project.destinationId
      ? `${military.provinces.get(project.provinceId).name}・${military.provinces.get(project.destinationId).name}`
      : military.provinces.get(project.provinceId).name,
    suspended: project.remaining > 0 && !canWork(world, project),
    operational: !project.remaining && canWork(world, project),
    eta: !project.paused && project.remaining > 0 && canWork(world, project) && (!project.goods || project.status === '施工中') ? time.timestamp + project.remaining * HOUR_MS : null,
  }));
  return { sites, projects, goods: world.industryRules?.goods, treasury: world.economy.account.treasury, defaultProvinceId: construction.defaultProvinceId };
}

export function hasBarracks(world, provinceId) {
  const { existingBarracks, current } = world.construction;
  return existingBarracks.has(provinceId) || current.get(keyForFacility(provinceId, 'barracks'))?.remaining === 0;
}

export function refreshConstructionSites(world) {
  const { construction } = world;
  construction.sites = [...world.military.territory.values()]
    .filter(row => row.ownerId === construction.countryId).map(row => row.id);
}
