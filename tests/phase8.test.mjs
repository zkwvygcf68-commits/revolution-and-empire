import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const day = 24 * HOUR_MS;
const open = (save, mode = 'grand-fr') => openWorker(artifact, { mode, save, seed: 1789 });
const config = (worker, options) => worker.command({ type: 'quality-config', ...options }, 'quality-result');
const report = worker => worker.command({ type: 'quality-statistics' }, 'quality-statistics');

function tickTo(worker, target) {
  while (worker.time.timestamp < target && !worker.time.ended) {
    const remaining = target - worker.time.timestamp;
    const speed = remaining >= 10 * day ? 2400 : remaining >= day ? 240 : 1;
    if (worker.time.speed !== speed) worker.command({ type: 'set-speed', speed });
    if (worker.time.paused) worker.command({ type: 'toggle-pause' });
    worker.tick();
  }
  assert.equal(worker.time.timestamp, target);
}

test('difficulty affects actual upkeep, is saved, and is locked after starting', async () => {
  const ordinary = await open();
  const helped = await open();
  const harder = await open();
  const initial = ordinary.ready.economy.flows.upkeep;
  assert.equal(config(helped, { difficulty: 'assisted' }).economy.flows.upkeep, Math.round(initial * .84));
  assert.equal(config(harder, { difficulty: 'veteran' }).economy.flows.upkeep, Math.round(initial * 1.16));
  const resumed = await open(harder.snapshot());
  assert.ok(resumed.ready.restored, resumed.ready.restoreError);
  assert.equal(resumed.ready.quality.preferences.difficulty, 'veteran');
  assert.equal(resumed.ready.economy.flows.upkeep, Math.round(initial * 1.16));
  const next = ordinary.time.timestamp + day;
  for (const session of [ordinary, helped, resumed]) tickTo(session, next);
  assert.ok(helped.snapshot().economy.account.treasury > ordinary.snapshot().economy.account.treasury);
  assert.ok(resumed.snapshot().economy.account.treasury < ordinary.snapshot().economy.account.treasury);
  assert.match(config(resumed, { difficulty: 'assisted' }).result.error, /開始時/);
});

test('research can be delegated without spending unapproved funds, and trend points are bounded and deterministic', async () => {
  const source = await open();
  assert.deepEqual(config(source, { autoResearch: true }).result, {});
  const opening = source.time.timestamp;
  tickTo(source, opening + 44 * day);
  const saved = source.snapshot();
  assert.ok(saved.development.nations.fr.active);
  assert.equal(saved.development.nations.fr.spent, 0);
  const restored = await open(saved);
  assert.ok(restored.ready.restored);
  for (const session of [source, restored]) tickTo(session, opening + 102 * day);
  const trends = report(source).statistics;
  assert.ok(trends.daily.length <= 90 && trends.daily.length === 90);
  assert.equal(trends.monthly.length, 4);
  assert.equal(trends.yearly.length, 1);
  assert.deepEqual(report(restored).statistics, trends);
  assert.ok(trends.daily.every((row, index) => !index || row.at - day === trends.daily[index - 1].at));
  assert.equal(trends.daily.at(-1).treasury, source.snapshot().economy.account.treasury);
});

test('crisis notices are recorded whether the player pauses for them or continues', async () => {
  const initial = await open();
  const fixture = initial.snapshot();
  const region = new Map(fixture.society.regions).get('paris-basin');
  for (const pop of region.pops) pop.anger = 100;
  region.highDays = 3;
  Object.assign(region.movement, { stage: 'split', organization: 78, radicalism: 65 });
  for (const pause of [true, false]) {
    const session = await open(fixture);
    if (!pause) config(session, { pause: [] });
    session.command({ type: 'set-speed', speed: 240 });
    session.command({ type: 'toggle-pause' });
    const tick = session.tick();
    assert.equal(tick.time.paused, pause);
    assert.ok(tick.quality.alerts.some(row => row.kind === 'crisis' && row.title.includes('反乱')));
    assert.equal(report(session).quality.nextAlert, tick.quality.nextAlert);
  }
});

test('manual queue movement persists and invalid imports leave the current campaign intact', async () => {
  const worker = await open();
  for (const provinceId of ['paris', 'lyon']) {
    const response = worker.command({ type: 'start-construction', provinceId, projectType: 'farm' }, 'construction-result');
    assert.ok(response.result.name, response.result.error);
  }
  const [first, second] = worker.snapshot().construction.projects.map(([id]) => id);
  const shift = (projectId, direction) => worker.command({ type: 'construction-priority', projectId, direction }, 'construction-result').result;
  assert.ok(shift(second, 'up').name);
  assert.ok(shift(second, 'up').error);
  const save = worker.snapshot();
  assert.ok(new Map(save.construction.projects).get(second).priority > new Map(save.construction.projects).get(first).priority);
  const valid = worker.command({ type: 'validate-campaign-save', save }, 'campaign-import').save;
  assert.deepEqual(valid, save);
  const bad = structuredClone(save);
  bad.quality.statistics.daily[0].treasury = 'broken';
  assert.equal(worker.command({ type: 'validate-campaign-save', save: bad }, 'campaign-import').save, null);
  const other = (await open(undefined, 'grand-gb')).snapshot();
  assert.equal(worker.command({ type: 'validate-campaign-save', save: other }, 'campaign-import').save, null);
  assert.deepEqual(worker.snapshot(), save);
});

test('a v12 save gains a baseline and retains geography, armies and accounts', async () => {
  const source = await open();
  tickTo(source, source.time.timestamp + 2 * day);
  const legacy = source.snapshot();
  legacy.version = 12;
  delete legacy.quality;
  const restored = await open(legacy);
  assert.ok(restored.ready.restored, restored.ready.restoreError);
  const modern = restored.snapshot();
  assert.equal(modern.version, 21);
  assert.deepEqual(modern.economy, legacy.economy);
  assert.deepEqual(modern.military, legacy.military);
  assert.deepEqual(modern.territory, legacy.territory);
  assert.equal(modern.quality.statistics.daily.length, 1);
  assert.equal(modern.quality.statistics.daily[0].at, legacy.time.timestamp);
  assert.equal(restored.time.paused, true);
});
