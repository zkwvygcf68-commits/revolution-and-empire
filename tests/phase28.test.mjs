import assert from 'node:assert/strict';
import test from 'node:test';
import { shortestPaths } from '../src/military.js';
import { createStrategyAgent, strategies } from './phase28/agents.mjs';
import { campaignMetrics, distribution, observeAiResults } from './phase28/metrics.mjs';
import { loadArtifact, openWorker } from './support/worker-harness.mjs';

test('routes retain insertion-ordered ties after a tentative route is shortened', () => {
  const edges = [['s', 'a', 6], ['s', 'b', 2], ['s', 'c', 3], ['b', 'a', 1], ['a', 'g', 2],
    ['c', 'g', 2], ['g', 's', 1], ['s', 'blocked', Infinity]];
  const neighbors = new Map(['s', 'a', 'b', 'c', 'g', 'blocked'].map(id =>
    [id, edges.filter(([from]) => from === id).map(([from, to, hours]) => ({ from, to, hours }))]));
  const route = shortestPaths(neighbors, ['s'], edge => edge.hours);
  assert.deepEqual([...route.distances], [['s', 0], ['a', 3], ['b', 2], ['c', 3], ['g', 5]]);
  assert.equal(route.cameFrom.get('g').from, 'a');
  const dual = shortestPaths(neighbors, ['c', 'a', 'c'], edge => edge.hours, new Map([['c', 0], ['a', 0]]));
  assert.equal(dual.cameFrom.get('g').from, 'c');
  assert.equal(dual.distances.has('blocked'), false);
});

test('batched army supply is identical to independent requests after changes in route access', async () => {
  const worker = await openWorker(await loadArtifact(), { mode: 'grand-fr', atlas: 'expanded', seed: 1790, control: 'direct' });
  const get = expression => worker.inspect(expression);
  const single = 'Army => supplyAt(world, Army)';
  const compare = () => assert.deepEqual(
    get('armyViews(world).map(Army => Army.supply)'),
    get(`[...world.military.troops.values()].map(${single})`));
  compare();
  const initial = get('armyViews(world).map(Army => Army.supply)');
  get(`(() => {
    const army = [...world.military.troops.values()].find(row => row.countryId === 'fr');
    world.military.territory.get(army.provinceId).controllerId = 'at';
    army.battleId = 999;
    world.military.depots = world.military.depots.filter(depot => depot.countryId !== army.countryId);
  })()`);
  compare();
  assert.notDeepEqual(get('armyViews(world).map(Army => Army.supply)'), initial);
});

test('Phase 27 and Phase 28 produce identical saves under the same active campaign orders', {
  skip: !process.env.PHASE27_ARTIFACT || !process.env.PHASE28_ARTIFACT,
}, async () => {
  const before = await loadArtifact(process.env.PHASE27_ARTIFACT);
  const after = await loadArtifact(process.env.PHASE28_ARTIFACT);
  const config = { mode: 'grand-gb', control: 'direct', seed: 28000, atlas: 'expanded' };
  const a = await openWorker(before, config);
  const b = await openWorker(after, config);
  const controllers = [a, b].map(worker => createStrategyAgent('growth', 'gb', worker.ready));
  for (const [i, worker] of [a, b].entries()) {
    worker.command({ type: 'strategy-ai-mode', mode: 'historical' }, 'strategy-result');
    controllers[i].review(worker);
    worker.command({ type: 'set-speed', speed: 2400 });
    if (worker.time.paused) worker.command({ type: 'toggle-pause' });
  }
  for (let step = 1; step <= 7; step++) {
    const ticks = [a, b].map(worker => {
      if (worker.time.paused) worker.command({ type: 'toggle-pause' });
      return worker.tick();
    });
    assert.deepEqual(ticks[0], ticks[1]);
    controllers.forEach((agent, i) => agent.update(ticks[i]));
    if (step % 3 === 0) controllers.forEach((agent, i) => agent.review([a, b][i]));
  }
  assert.deepEqual(a.snapshot(), b.snapshot());
  assert.deepEqual(controllers[0].log, controllers[1].log);
  assert.ok(controllers[1].log.filter(row => row.accepted).length >= 3);
  assert.ok(new Set(controllers[1].log.map(row => row.at)).size > 1);
  assert.ok(new Set(controllers[1].log.map(row => row.domain)).size > 2);
});

test('audit distinguishes missing rates and outliers and collects sources for country-level aggregates', async () => {
  assert.deepEqual(distribution([null, undefined, NaN]), { n: 0 });
  assert.deepEqual(distribution([0, 0, 0, 0, 100]).outliers, [100]);
  assert.equal(distribution([0, 10]).median, 5);
  assert.equal(Object.keys(strategies).length, 10);
  const worker = await openWorker(await loadArtifact(), { mode: 'grand-fr', control: 'partial', seed: 28003, atlas: 'expanded' });
  const before = worker.snapshot();
  const ai = observeAiResults(worker);
  worker.command({ type: 'set-speed', speed: 2400 });
  worker.command({ type: 'toggle-pause' });
  worker.tick();
  ai.sample();
  const metrics = campaignMetrics(before, worker.snapshot(), [], ai.results());
  assert.ok(metrics.nations.fr.outputDays > 0);
  assert.equal(metrics.recoveryRate, null);
  assert.equal(metrics.whitePeaceRate, null);
  assert.equal(metrics.aiReasons.missing, 0);
  assert.equal(metrics.interventions.attempts, 0);
});
