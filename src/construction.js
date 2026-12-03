import { nationalAccount } from './nations.js';
import { HOUR_MS } from './world.js';
import { fundPublicPolicy, registerIndustry } from './economy.js';
import { ROAD_FACTORS } from './military.js';

const positiveInteger = value => Number.isSafeInteger(value) && value > 0;
const keyForRoad = (from, to) => `road:${[from, to].sort().join(':')}`;
const keyForFacility = (provinceId, type) => `facility:${provinceId}:${type}`;
const owns = (world, id, actor = world.construction.countryId) => world.military.territory.get(id)?.ownerId === actor;
const controls = (world, id, actor = world.construction.countryId) => world.military.territory.get(id)?.controllerId === actor;

export function setupConstruction(world, data) {
  const facilities = new Map(data.facilities.map(row => [row.id, row]));
  const roads = new Map(Object.entries(data.roads));
  const existingBarracks = new Set(data.existingBarracks);
  const validOutput = output => output && Object.keys(output).length &&
    Object.entries(output).every(([key, value]) => ['food', 'equipment', 'ore', 'revenue'].includes(key) &&
      Number.isSafeInteger(value) && value >= 0);
  if (data.countryId !== world.economy.countryId || facilities.size !== data.facilities.length ||
      world.military.territory.get(data.defaultProvinceId)?.ownerId !== data.countryId ||
      [...existingBarracks].some(id => world.military.territory.get(id)?.ownerId !== data.countryId) ||
      [...roads].some(([quality, row]) => !Object.hasOwn(ROAD_FACTORS, quality) ||
        !Object.hasOwn(ROAD_FACTORS, row.next) || ROAD_FACTORS[row.next].speed <= ROAD_FACTORS[quality].speed ||
        !positiveInteger(row.cost) || !positiveInteger(row.hours)) ||
      [...facilities.values()].some(row => !row.id || !row.name || !positiveInteger(row.cost) ||
        !positiveInteger(row.hours) || (row.id === 'warehouse'
          ? !(row.relayFactor > 0 && row.relayFactor < 1) : (row.id !== 'barracks' && !validOutput(row.output))))) {
    throw new Error('建設データの定義が無効です。');
  }
  const sites = [...world.military.territory.values()].filter(row => row.ownerId === data.countryId).map(row => row.id);
  world.foreignConstruction = new Map();
  world.construction = { ...data, facilities, roads, sites, existingBarracks, nextId: 1, projects: new Map(), current: new Map() };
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
    return {
      key, type, name: '道路改良', provinceId, destinationId, currentQuality: edge.road, nextQuality: upgrade.next,
      fromFactors: ROAD_FACTORS[edge.road], toFactors: ROAD_FACTORS[upgrade.next],
      cost: upgrade.cost, hours: upgrade.hours,
    };
  }
  const facility = construction.facilities.get(type);
  if (!facility) return { error: '施設を選んでください。' };
  const key = keyForFacility(provinceId, type);
  const terrain = military.provinces.get(provinceId).terrain;
  if (facility.terrain && !facility.terrain.includes(terrain)) {
    return { ...facility, type, key, error: `${facility.terrain.join('・')}で建設できます。` };
  }
  if (type === 'barracks' && (actor === construction.countryId ? construction.existingBarracks.has(provinceId) :
      world.maritime.rules.countries[actor]?.barracks?.includes(provinceId))) {
    return { ...facility, type, key, error: '既存の兵舎があります。' };
  }
  if (type === 'warehouse' && military.depots.some(depot =>
    depot.provinceId === provinceId && depot.countryId === actor && depot.kind !== 'warehouse')) {
    return { ...facility, type, key, error: '既存の補給拠点があります。' };
  }
  return { ...facility, type, key, provinceId };
}

function planStatus(world, plan, actor = world.construction.countryId) {
  const own = actor === world.construction.countryId;
  const current = own ? world.construction.current : world.foreignConstruction.get(actor);
  const last = current?.get(plan.key);
  if (last && last.remaining > 0) return 'この工事は着工済みです。';
  if (plan.error) return plan.error;
  if (last && plan.type !== 'road') return 'この施設は完成済みです。';
  if (world.time.ended) return 'キャンペーンは終了しています。';
  if (world.time.timestamp + plan.hours * HOUR_MS > world.end) return 'キャンペーン終了までに完成できません。';
  if (!controls(world, plan.provinceId, actor) || (plan.destinationId && !controls(world, plan.destinationId, actor))) {
    return '建設地または接続先を支配していません。';
  }
  if ((own ? world.economy.account : nationalAccount(world, actor)).treasury < plan.cost) return '国庫資金が不足しています。';
  return '';
}

export function startConstruction(world, { provinceId, projectType: type, destinationId, currentQuality }, actor = world.construction.countryId) {
  const plan = constructionPlan(world, provinceId, type, destinationId, actor);
  const error = planStatus(world, plan, actor);
  if (error) return { error };
  if (type === 'road' && plan.currentQuality !== currentQuality) {
    return { error: '道路の等級が変わりました。工事内容を確認してください。' };
  }
  if (actor !== world.construction.countryId) {
    const queue = world.foreignConstruction.get(actor) ?? new Map();
    if ([...queue.values()].some(row => row.remaining > 0)) return { error: '国内の工事が進行中です。' };
    nationalAccount(world, actor).treasury -= plan.cost;
    queue.set(plan.key, { ...plan, remaining: plan.hours, completedAt: null });
    world.foreignConstruction.set(actor, queue);
    return { name: plan.name };
  }
  if (!fundPublicPolicy(world, { cost: plan.cost })) return { error: '国庫資金が不足しています。' };
  const { construction } = world;
  const project = { ...plan, id: construction.nextId++, remaining: plan.hours, completedAt: null };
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
  } else if (project.output) {
    registerIndustry(world, project.key, project.provinceId, project.output, actor);
  }
  world.economy.revision++;
  project.completedAt = world.time.timestamp;
}

export function advanceConstruction(world) {
  let completed = false;
  for (const project of world.construction.current.values()) {
    if (!project.remaining || !canWork(world, project)) continue;
    project.remaining--;
    if (!project.remaining) {
      completeConstruction(world, project, world.construction.countryId);
      completed = true;
    }
  }
  if (world.relations && world.military.militaryHours % 24 === 0) {
    for (const [actor, projects] of world.foreignConstruction) {
      for (const project of projects.values()) {
        if (!project.remaining || !canWork(world, project, actor)) continue;
        project.remaining = Math.max(0, project.remaining - 24);
        if (!project.remaining) {
          completeConstruction(world, project, actor);
          completed = true;
        }
      }
    }
  }
  return completed;
}

export function constructionView(world) {
  const { construction, military, time } = world;
  const quote = (provinceId, type, destinationId) => {
    const plan = constructionPlan(world, provinceId, type, destinationId);
    return { ...plan, error: planStatus(world, plan) };
  };
  const sites = construction.sites.map(id => {
    const province = military.provinces.get(id);
    return {
      id, name: province.name, terrain: province.terrain,
      roads: military.neighbors.get(id).filter(edge => owns(world, edge.to)).map(edge => ({
        destinationId: edge.to, name: military.provinces.get(edge.to).name, ...quote(id, 'road', edge.to),
      })),
      facilities: [...construction.facilities.keys()].map(type => quote(id, type)),
    };
  });
  const projects = [...construction.projects.values()].reverse().map(project => ({
    ...project,
    location: project.destinationId
      ? `${military.provinces.get(project.provinceId).name}・${military.provinces.get(project.destinationId).name}`
      : military.provinces.get(project.provinceId).name,
    suspended: project.remaining > 0 && !canWork(world, project),
    operational: !project.remaining && canWork(world, project),
    eta: project.remaining > 0 && canWork(world, project) ? time.timestamp + project.remaining * HOUR_MS : null,
  }));
  return { sites, projects, treasury: world.economy.account.treasury, defaultProvinceId: construction.defaultProvinceId };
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
