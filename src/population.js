import { statuteEffect } from './statutes.js';
import { recordDemographicYear } from './economic-accounts.js';
import { refreshDevelopmentEffects } from './development.js';
import { fiscalReadiness } from './finance.js';
import { regionalDevelopmentEffect } from './technology-rollout.js';
import { areHostile } from './relations.js';
import { apportion, nationalAccount } from './nations.js';


function populationByCountry(world) {
  const countries = Object.fromEntries(Object.keys(world.nations.profiles).map(id => [id, []]));
  if (world.military.independentRevolution) countries.rev = [];
  for (const id of world.military.independentRebels ?? []) countries[id] = [];
  for (const area of world.territory) {
    countries[area.ownerId]?.push(world.population.provinces[area.id]);
  }
  return countries;
}

function householdWeights(rules, province, country, capital) {
  const urban = province.id === capital ? 1.6 : province.port ? 1.22 : .87;
  const feudal = ['ru', 'pl', 'at', 'pr', 'cu', 'md', 'wa'].includes(country);
  return rules.occupations.map(job => {
    if (job.id === 'serfs') return job.weight * (feudal ? 2.6 : .06);
    if (job.group === 'farmers') return job.weight / urban;
    return job.weight * urban;
  });
}

function populationLabor(rows, jobs, workers) {
  const cohorts = rows.flatMap(region => region.cohorts);
  const shares = workers ? apportion(workers, cohorts.map((pop, index) => pop.size * jobs[index % jobs.length].participation)) : cohorts.map(() => 0);
  let remaining = 0;
  for (const [index, cohort] of cohorts.entries()) {
    cohort.workers = Math.min(cohort.size, shares[index]);
    remaining += shares[index] - cohort.workers;
  }
  for (const cohort of cohorts) {
    const amount = Math.min(remaining, cohort.size - cohort.workers);
    cohort.workers += amount;
    remaining -= amount;
    if (!remaining) break;
  }
}

function demographicTotal(rows, key) {
  let total = 0;
  for (const region of rows) for (const cohort of region.cohorts) total += cohort[key];
  return total;
}

function resizeCohorts(rows, population) {
  if (!rows.length) return;
  const cohorts = rows.flatMap(region => region.cohorts);
  const sizes = apportion(population, cohorts.map(cohort => cohort.size || 1e-5));
  for (const [index, cohort] of cohorts.entries()) cohort.size = sizes[index];
}

function projectProvincePopulation(world, region) {
  const geography = world.nations.provinces[region.id];
  geography.population = region.cohorts.reduce((sum, pop) => sum + pop.size, 0);
  region.workers = region.cohorts.reduce((sum, pop) => sum + pop.workers, 0);
}

export function setupPopulation(world, rules) {
  const provinces = {};
  for (const area of world.territory) {
    const province = world.military.provinces.get(area.id);
    const capital = world.nations.states[area.ownerId].government.capital;
    const [culture, faith] = rules.identities[area.ownerId];
    const shares = apportion(world.nations.provinces[area.id].population, householdWeights(rules, province, area.ownerId, capital));
    provinces[area.id] = { id: area.id, workers: 0, culture, faith, cohorts: rules.occupations.map((job, index) =>
      ({ id: job.id, size: shares[index], workers: 0, literacy: job.literacy, wealth: Math.round(shares[index] * job.wealth) })) };
  }
  world.population = { provinces, month: populationMonth(world.time.timestamp), revisions: {}, changes: {} };
  for (const [id, rows] of Object.entries(populationByCountry(world))) {
    const account = nationalAccount(world, id);
    populationLabor(rows, rules.occupations, account.civilianWorkers);
    for (const region of rows) projectProvincePopulation(world, region);
    world.population.revisions[id] = [account.civilianPopulation, account.civilianWorkers];
  }
}

function populationMonth(timestamp) {
  const date = new Date(timestamp);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

export function reconcilePopulation(world, id, rows) {
  const account = nationalAccount(world, id);
  const last = world.population.revisions[id];
  if (last?.[0] === account.civilianPopulation && last[1] === account.civilianWorkers) return;
  rows ??= world.territory.filter(area => area.ownerId === id).map(area => world.population.provinces[area.id]);
  if (!rows.length) return;
  if (demographicTotal(rows, 'size') !== account.civilianPopulation) resizeCohorts(rows, account.civilianPopulation);
  populationLabor(rows, world.industryRules.occupations, account.civilianWorkers);
  for (const region of rows) projectProvincePopulation(world, region);
  world.population.revisions[id] = [account.civilianPopulation, account.civilianWorkers];
}

export function removeRegionalPopulation(world, definition, amount) {
  if (!world.population || !amount) return;
  const player = world.military.playerCountryId;
  const rows = definition.provinces.filter(id => world.military.territory.get(id).ownerId === player)
    .map(id => world.population.provinces[id]);
  if (!rows.length) return;
  resizeCohorts(rows, Math.max(0, demographicTotal(rows, 'size') - amount));
  delete world.population.revisions[player];
}

export function shiftProvincePopulation(world, provinceId, from, to) {
  reconcilePopulation(world, from);
  reconcilePopulation(world, to);
  const region = world.population.provinces[provinceId];
  const people = world.nations.provinces[provinceId].population;
  const workers = region.workers;
  const old = nationalAccount(world, from);
  const next = nationalAccount(world, to);
  old.civilianPopulation -= people;
  old.civilianWorkers -= workers;
  next.civilianPopulation += people;
  next.civilianWorkers += workers;
  world.military.territory.get(provinceId).ownerId = to;
  const development = world.development?.nations[from];
  if (development) development.projects = development.projects.filter(project => project.provinceId !== provinceId);
  refreshDevelopmentEffects(world, from);
  world.population.revisions[from] = [old.civilianPopulation, old.civilianWorkers];
  world.population.revisions[to] = [next.civilianPopulation, next.civilianWorkers];
  if ([from, to].includes(world.military.playerCountryId)) updatePopulationPolitics(world);
}

function transferCohort(from, to, count) {
  const workers = Math.round(from.workers * count / Math.max(1, from.size));
  const wealth = Math.round(from.wealth * count / Math.max(1, from.size));
  to.literacy = Math.round((to.size * to.literacy + count * from.literacy) / Math.max(1, to.size + count));
  from.size -= count;
  to.size += count;
  from.workers -= workers;
  to.workers += workers;
  from.wealth -= wealth;
  to.wealth += wealth;
}

export function updatePopulationPolitics(world) {
  const jobs = world.industryRules.occupations;
  const player = world.military.playerCountryId;
  const regions = [...world.society.regions.values()];
  const known = new Set(regions.flatMap(region => region.definition.provinces));
  for (const region of regions) {
    const counts = {};
    const areas = region.definition.provinces.filter(id => world.military.territory.get(id).ownerId === player);
    if (region === regions[0]) {
      areas.push(...world.territory.filter(area => area.ownerId === player && !known.has(area.id)).map(area => area.id));
    }
    for (const provinceId of areas) {
      for (const [index, cohort] of world.population.provinces[provinceId].cohorts.entries()) {
        const group = jobs[index].group;
        counts[group] = (counts[group] ?? 0) + cohort.size;
      }
    }
    for (const pop of region.pops) pop.size = counts[pop.id] ?? 0;
  }
  world.society.revision++;
}

export function advancePopulation(world) {
  if (!world.population) return;
  const month = populationMonth(world.time.timestamp);
  if (month <= world.population.month) return;
  world.population.month = month;
  const pools = populationByCountry(world);
  const jobs = world.industryRules.occupations;
  for (const [id, rows] of Object.entries(pools)) {
    if (!rows.length) continue;
    reconcilePopulation(world, id, rows);
    const account = nationalAccount(world, id);
    const state = world.nations.states[id];
    const prior = account.civilianPopulation;
    const shortage = state.foodDeprivation ?? Math.min(1, (state.distribution?.civilianFoodShortage ?? 0) / Math.max(1, prior * .61));
    const employment = Math.min(1, (state.industry?.employed ?? account.civilianWorkers) / Math.max(1, account.civilianWorkers));
    const priceIndex = (state.market.food ?? 100) / 100;
    let births = 0, deaths = 0;
    for (const region of rows) {
      const occupied = world.military.territory.get(region.id).controllerId !== id;
      const size = demographicTotal([region], 'size');
      const born = Math.round(size * (.00285 - shortage * .00095));
      const died = Math.min(size, Math.round(size * (.00215 + shortage * .0048 + (occupied ? .00145 : 0))));
      births += born;
      deaths += died;
      resizeCohorts([region], Math.max(0, size + born - died));
      const jobseekers = region.cohorts.find(pop => pop.id === 'jobseekers');
      const crafts = region.cohorts.find(pop => pop.id === 'factory-hands');
      const demand = state.industry?.regionalJobs?.[region.id] ?? 0;
      const wage = (state.budget?.income ?? 0) / Math.max(1, state.industry?.employed ?? account.civilianWorkers);
      for (const [index, cohort] of region.cohorts.entries()) {
        const job = jobs[index];
        cohort.income = Math.round(cohort.workers * wage * (job.id === 'jobseekers' ? .18 : (.86 + job.wealth * .06) * employment));
        const purchasingIncome = cohort.income / priceIndex;
        cohort.living = Math.min(100, Math.max(0, Math.round((state.budget?.life ?? 75) -
          (occupied ? 12 : 0) + (purchasingIncome / Math.max(1, cohort.size) - .5) * 14)));
      }
      const conversions = Math.min(jobseekers.size, Math.floor(Math.max(0, demand - crafts.workers) * .045));
      if (conversions) transferCohort(jobseekers, crafts, conversions);
      if (!occupied && !shortage && month % 12 === 0) {
        const schooling = (regionalDevelopmentEffect(world, id, region.id, 'literacy') + statuteEffect(world, id, 'education') * 2) * fiscalReadiness(state, 'education');
        for (const cohort of region.cohorts) cohort.literacy = Math.min(100, cohort.literacy + (cohort.workers ? 1 + schooling : 0));
      }
    }
    const open = rows.filter(region => world.military.territory.get(region.id).controllerId === id);
    const jobsPerWorker = row => (state.industry?.regionalJobs?.[row.id] ?? 0) / Math.max(1, row.workers);
    const hubs = [...open].sort((a, b) => jobsPerWorker(b) - jobsPerWorker(a));
    const destination = hubs[0], origin = hubs.at(-1);
    let migrants = 0;
    if (destination && origin !== destination && jobsPerWorker(destination) > jobsPerWorker(origin) + .035) {
      const source = origin.cohorts.find(pop => pop.id === 'jobseekers');
      const target = destination.cohorts.find(pop => pop.id === 'jobseekers');
      migrants = Math.floor(source.size * .025);
      if (migrants) transferCohort(source, target, migrants);
    }
    account.civilianPopulation = prior + births - deaths;
    const laborShare = account.civilianWorkers / Math.max(1, prior);
    account.civilianWorkers = Math.min(account.civilianPopulation, Math.max(0,
      account.civilianWorkers + Math.round(births * Math.max(.45, laborShare) - deaths * laborShare)));
    delete world.population.revisions[id];
    reconcilePopulation(world, id, rows);
    const cohorts = rows.flatMap(region => region.cohorts);
    const savings = apportion(state.householdFunds ?? 0, cohorts.map(cohort =>
      Math.max(0, Math.round(cohort.wealth * .98 + (cohort.income / priceIndex - cohort.size * .34) * .28)) + (cohort.size || 1e-5)));
    for (const [index, cohort] of cohorts.entries()) cohort.wealth = savings[index];
    world.population.changes[id] = { births, deaths, migrants, crossBorder: 0 };
  }
  if (month % 3 === 0) migrateAcrossBorders(world);
  for (const [id, rows] of Object.entries(pools)) if (rows.length) {
    recordDemographicYear(world.nations.states[id], world.time.timestamp, world.population.changes[id]);
  }
  updatePopulationPolitics(world);
  world.economy.revision++;
}

function migrateAcrossBorders(world) {
  const moved = new Set();
  for (const { kind, fromId, toId } of world.definitions.adjacencies) {
    if (kind !== 'land') continue;
    const a = world.military.territory.get(fromId), b = world.military.territory.get(toId);
    if (a.ownerId === b.ownerId || a.controllerId !== a.ownerId || b.controllerId !== b.ownerId ||
        areHostile(world.military, a.ownerId, b.ownerId)) continue;
    const life = area => world.nations.states[area.ownerId].budget?.life ?? 75;
    const [source, destination] = life(a) < life(b) ? [a, b] : [b, a];
    if (moved.has(source.ownerId) || life(source) > 47 || life(destination) - life(source) < 23) continue;
    const from = world.population.provinces[source.id], to = world.population.provinces[destination.id];
    const origin = from.cohorts.find(pop => pop.id === 'jobseekers');
    const target = to.cohorts.find(pop => pop.id === 'jobseekers');
    const count = Math.floor(origin.size * .045);
    if (!count) continue;
    const labor = origin.workers;
    transferCohort(origin, target, count);
    const workers = labor - origin.workers;
    for (const [country, direction] of [[source.ownerId, -1], [destination.ownerId, 1]]) {
      const account = nationalAccount(world, country);
      account.civilianPopulation += direction * count;
      account.civilianWorkers += direction * workers;
      world.population.changes[country].crossBorder += direction * count;
      world.population.revisions[country] = [account.civilianPopulation, account.civilianWorkers];
    }
    to.arrivals ??= {};
    to.arrivals[from.culture] = (to.arrivals[from.culture] ?? 0) + count;
    projectProvincePopulation(world, from);
    projectProvincePopulation(world, to);
    moved.add(source.ownerId);
  }
}

export function restorePopulation(world, saved) {
  if (!saved) {
    world.population.month = populationMonth(world.time.timestamp);
    world.population.revisions = {};
    for (const id of Object.keys(world.nations.profiles)) reconcilePopulation(world, id);
    return;
  }
  const known = Object.keys(world.population.provinces);
  if (!Number.isSafeInteger(saved.month) || !saved.provinces || !saved.revisions || !saved.changes ||
      known.length !== Object.keys(saved.provinces).length) throw Error('人口セーブが無効です。');
  for (const id of known) {
    const state = saved.provinces[id];
    const template = world.population.provinces[id];
    if (state?.id !== id || !Array.isArray(state.cohorts) || state.cohorts.length !== template.cohorts.length ||
        state.cohorts.some((pop, index) => pop.id !== template.cohorts[index].id || !Number.isSafeInteger(pop.size) ||
          !Number.isSafeInteger(pop.workers) || pop.workers < 0 || pop.workers > pop.size)) throw Error('人口集団のセーブが無効です。');
    projectProvincePopulation(world, state);
  }
  world.population = saved;
}

export function populationView(world, provinces) {
  if (!world.population) return null;
  const jobs = world.industryRules.occupations;
  const player = world.military.playerCountryId;
  const state = world.nations.states[player];
  const rows = provinces.map(id => world.population.provinces[id]).filter(Boolean);
  const groupInfo = jobs.map((job, index) => {
    const cohorts = rows.map(row => row.cohorts[index]);
    const size = cohorts.reduce((sum, pop) => sum + pop.size, 0);
    return { id: job.id, name: job.name, size,
      income: cohorts.reduce((sum, pop) => sum + (pop.income ?? 0), 0),
      living: size ? Math.round(cohorts.reduce((sum, pop) => sum + (pop.living ?? 75) * pop.size, 0) / size) : 0,
      workers: cohorts.reduce((sum, pop) => sum + pop.workers, 0),
      literacy: size ? Math.round(cohorts.reduce((sum, pop) => sum + pop.literacy * pop.size, 0) / size) : 0,
      wealth: cohorts.reduce((sum, pop) => sum + pop.wealth, 0) };
  });
  return { groups: groupInfo, culture: [...new Set(rows.map(row => row.culture))].join('・'),
    faith: [...new Set(rows.map(row => row.faith))].join('・'), changes: world.population.changes[player] ?? null,
    wages: state.industry?.wages ?? 0, unemployment: state.industry?.unemployment ?? 0 };
}
