import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const open = (country = 'fr', save) => openWorker(artifact, { mode: 'grand-' + country, save });
const day = 24 * HOUR_MS;

function play(session, days) {
  const until = session.time.timestamp + days * day;
  session.command({ type: 'set-speed', speed: 24 });
  while (session.time.timestamp < until && !session.time.ended) {
    if (session.time.paused) session.command({ type: 'toggle-pause' });
    session.tick();
  }
  assert.equal(session.time.timestamp, until);
}

function checkLedger(ledger) {
  assert.equal(ledger.start + ledger.produced + ledger.imports - ledger.exports - ledger.used - ledger.spoilage - ledger.discarded, ledger.end);
  assert.ok(ledger.end >= 0 && ledger.end <= ledger.capacity);
}

test('the first census reconciles classified POPs, births, deaths, labor and national accounts', async () => {
  const session = await open();
  const before = session.snapshot();
  play(session, 30);
  const priorWorkers = session.snapshot().economy.account.civilianWorkers;
  play(session, 1);
  const saved = session.snapshot();
  assert.equal(saved.population.month, before.population.month + 1);
  const change = saved.population.changes.fr;
  assert.ok(change.births > change.deaths && change.deaths > 0);
  assert.equal(saved.economy.account.civilianPopulation, before.economy.account.civilianPopulation + change.births - change.deaths);
  const totals = {};
  for (const row of saved.territory) {
    const cohorts = saved.population.provinces[row.id].cohorts;
    assert.equal(cohorts.length, 12);
    assert.ok(cohorts.every(group => group.workers <= group.size && group.workers >= 0 && group.wealth >= 0));
    const owner = totals[row.ownerId] ??= { people: 0, workers: 0 };
    for (const pop of cohorts) {
      owner.people += pop.size;
      owner.workers += pop.workers;
    }
  }
  assert.equal(saved.economy.account.civilianPopulation, totals.fr.people);
  assert.equal(saved.economy.account.civilianWorkers, totals.fr.workers);
  assert.equal(priorWorkers, saved.nationals.fr.industry.employed + saved.nationals.fr.industry.unemployment);
});

test('military factories consume real intermediate goods and slow down when iron runs short', async () => {
  const source = await open();
  const save = source.snapshot();
  save.economy.industries = [['factory', { provinceId: 'paris', countryId: 'fr', recipe: 'factory' }]];
  save.economy.account.iron = 500;
  save.economy.account.timber = 500;
  save.economy.account.textiles = 500;
  const supplied = await open('fr', save);
  save.economy.account.iron = 0;
  const limited = await open('fr', save);
  play(supplied, 1);
  play(limited, 1);
  const good = supplied.snapshot().nationals.fr;
  const poor = limited.snapshot().nationals.fr;
  assert.ok(good.industry.sites[0].outputs.equipment > poor.industry.sites[0].outputs.equipment);
  assert.equal(poor.industry.sites[0].bottleneck, '製鉄');
  assert.ok(good.inventories.iron.industryUsed > 0);
  assert.equal(good.inventories.iron.industryUsed, good.industry.sites[0].inputs.iron);
  assert.ok(poor.market.iron > good.market.iron);
  for (const ledger of Object.values(good.inventories)) checkLedger(ledger);
  for (const ledger of Object.values(poor.inventories)) checkLedger(ledger);
});

test('new industrial goods cross a border once, with exact matching payments and quantities', async () => {
  const session = await open('gb');
  const result = session.command({ type: 'trade-order', action: 'contract', countryId: 'fr', good: 'iron', units: 50 }, 'maritime-result');
  assert.ok(result.result.title, result.result.error);
  play(session, 1);
  const state = session.snapshot();
  const { cost, units } = state.maritime.lastTrade['fr:iron'];
  assert.equal(units, 50);
  const buyer = state.nationals.gb, seller = state.nationals.fr;
  assert.equal(buyer.budget.imports, cost);
  assert.equal(seller.budget.exports, cost);
  assert.equal(buyer.inventories.iron.imports, seller.inventories.iron.exports);
  checkLedger(buyer.inventories.iron);
  checkLedger(seller.inventories.iron);
});

test('grand construction has physical duration, ordered work and material shortages', async () => {
  const session = await open();
  const queue = (worker, provinceId, type) => worker.command({ type: 'start-construction', provinceId, projectType: type }, 'construction-result');
  const farm = queue(session, 'lille', 'farm');
  assert.ok(farm.result.name, farm.result.error);
  const site = farm.construction.projects[0];
  assert.equal(site.hours, 42 * 24);
  const priority = session.command({ type: 'construction-priority', projectId: site.id }, 'construction-result');
  assert.ok(priority.result.title);
  play(session, 2);
  const mid = session.snapshot();
  const partial = mid.construction.projects[0][1];
  assert.ok(partial.remaining < partial.hours && partial.remaining > 0 && partial.consumed > 0);
  assert.ok(mid.nationals.fr.inventories.materials.construction > 0);
  checkLedger(mid.nationals.fr.inventories.materials);
  partial.goods.materials = 8400000;
  const blocked = await open('fr', mid);
  play(blocked, 1);
  const held = blocked.snapshot().construction.projects[0][1];
  assert.equal(held.status, '建築資材の入荷待ち');
  assert.equal(held.remaining, partial.remaining);
  play(session, 42);
  const finished = session.snapshot();
  assert.equal(finished.construction.projects[0][1].remaining, 0);
  assert.equal(finished.construction.projects[0][1].consumed, site.goods.materials);
  assert.ok(finished.nationals.fr.industry.sites.some(row => row.name === '農場' && row.outputs.food > 0));
});

test('a v7 migration adds census and product stocks while retaining the old balance and territory', async () => {
  const original = await open('at');
  const legacy = original.snapshot();
  legacy.version = 7;
  delete legacy.population;
  const previousGoods = ['ore', 'food', 'equipment', 'treasury', 'civilianPopulation', 'civilianWorkers'];
  for (const [id, nation] of Object.entries(legacy.nationals)) {
    nation.account = Object.fromEntries(previousGoods.map(good => [good, nation.account[good]]));
    delete nation.householdFunds;
    delete nation.businessFunds;
    if (id === 'at') legacy.economy.account = { ...nation.account };
  }
  const resumed = await open('at', legacy);
  assert.ok(resumed.ready.restored);
  assert.equal(resumed.snapshot().version, 19);
  assert.ok(resumed.ready.economy.account.iron > 0);
  for (const good of previousGoods) assert.equal(resumed.ready.economy.account[good], legacy.economy.account[good]);
  assert.deepEqual(resumed.snapshot().territory, legacy.territory);
  play(resumed, 2);
  for (const stock of Object.values(resumed.snapshot().nationals.at.inventories)) checkLedger(stock);
});

test('a saved grand construction and population resume deterministically across two new censuses', async () => {
  const first = await open();
  first.command({ type: 'start-construction', provinceId: 'lyon', projectType: 'weaving' }, 'construction-result');
  play(first, 18);
  const saved = first.snapshot();
  const second = await open('fr', saved);
  assert.ok(second.ready.restored);
  play(first, 68);
  play(second, 68);
  const a = first.snapshot();
  const b = second.snapshot();
  assert.deepEqual(b.population, a.population);
  assert.deepEqual(b.economy.account, a.economy.account);
  assert.deepEqual(b.construction, a.construction);
});

test('territorial cession transfers residents and workers exactly once after a recent mobilization', async () => {
  const source = await open('fr');
  source.command({ type: 'naval-war', countryId: 'nl' }, 'maritime-result');
  const save = source.snapshot();
  const low = save.nationals.nl.account;
  const nlPopulation = low.civilianPopulation;
  const nlLabor = low.civilianWorkers;
  low.civilianPopulation -= 1000;
  low.civilianWorkers -= 1000;
  save.territory.find(area => area.id === 'amsterdam').controllerId = 'fr';
  save.nationals.nl.fatigue = 95;
  save.diplomacy.nations.find(([id]) => id === 'nl')[1].fatigue = 95;
  const session = await open('fr', save);
  const result = session.command({ type: 'conclude-treaty', countryId: 'nl', indemnity: 0, provinceId: 'amsterdam' }, 'treaty-result');
  assert.ok(result.result.title, result.result.error);
  const after = session.snapshot();
  assert.equal(after.territory.find(area => area.id === 'amsterdam').ownerId, 'fr');
  const cession = after.population.provinces.amsterdam;
  const people = cession.cohorts.reduce((sum, row) => sum + row.size, 0);
  assert.equal(after.nationals.nl.account.civilianPopulation, nlPopulation - 1000 - people);
  assert.equal(after.nationals.nl.account.civilianWorkers, nlLabor - 1000 - cession.workers);
  assert.equal(after.economy.account.civilianPopulation, save.economy.account.civilianPopulation + people);
  assert.equal(after.economy.account.civilianWorkers, save.economy.account.civilianWorkers + cession.workers);
});

test('private investment funds a real project without charging the public treasury', async () => {
  const initial = await open();
  const save = initial.snapshot();
  save.time.timestamp += 83 * day;
  save.development.month = new Date(save.time.timestamp).getUTCFullYear() * 12 + new Date(save.time.timestamp).getUTCMonth();
  const index = Math.floor(save.time.timestamp / day);
  save.economy.lastSettledDay = index;
  save.diplomacy.day = index;
  save.society.day = index;
  save.maritime.day = index;
  save.history.day = index;
  save.relations.day = index;
  save.nationals.fr.businessFunds = 180000;
  save.nationals.fr.market.textiles = 160;
  const session = await open('fr', save);
  play(session, 1);
  const state = session.snapshot();
  const privateProjects = state.construction.projects.map(([, project]) => project).filter(project => project.private);
  assert.equal(privateProjects.length, 1);
  assert.equal(privateProjects[0].type, 'weaving');
  assert.equal(state.nationals.fr.privateInvestments, privateProjects[0].cost);
  assert.ok(state.nationals.fr.businessFunds < 180000);
  assert.equal(state.economy.account.treasury, state.nationals.fr.budget.endingTreasury);
});

test('food distress drives migration across a peaceful border without creating population', async () => {
  const initial = await open();
  const save = initial.snapshot();
  save.time.timestamp = Date.UTC(1789, 2, 31);
  save.development.month = new Date(save.time.timestamp).getUTCFullYear() * 12 + new Date(save.time.timestamp).getUTCMonth();
  const index = Math.floor(save.time.timestamp / day);
  save.economy.lastSettledDay = index;
  save.diplomacy.day = index;
  save.society.day = index;
  save.maritime.day = index;
  save.history.day = index;
  save.relations.day = index;
  save.population.month = 1789 * 12 + 2;
  save.nationals.pl.account.food = 0;
  save.nationals.pl.account.civilianWorkers = 0;
  const session = await open('fr', save);
  play(session, 1);
  const end = session.snapshot();
  assert.ok(end.population.changes.pl.crossBorder < 0);
  const changes = Object.values(end.population.changes);
  assert.equal(changes.reduce((sum, change) => sum + change.crossBorder, 0), 0);
  const total = state => Object.values(state.nationals).reduce((sum, value) => sum + value.account.civilianPopulation, 0);
  assert.equal(total(end) - total(save), changes.reduce((sum, change) => sum + change.births - change.deaths, 0));
});

test('occupied households retain part of their harvest without restoring the lost tax base', async () => {
  const source = await open('fr');
  const save = source.snapshot();
  save.territory.find(area => area.id === 'lyon').controllerId = 'at';
  const occupied = await open('fr', save);
  play(source, 1);
  play(occupied, 1);
  const peaceful = source.snapshot().nationals.fr;
  const burden = occupied.snapshot().nationals.fr;
  assert.ok(burden.budget.subsistence > 0);
  assert.ok(burden.budget.tax < peaceful.budget.tax);
  assert.ok(burden.budget.foodProduced < peaceful.budget.foodProduced);
  checkLedger(burden.inventories.food);
});
