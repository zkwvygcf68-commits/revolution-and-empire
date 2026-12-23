import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const candidate = await loadArtifact();
const options = { mode: 'grand-fr', control: 'spectator', atlas: 'expanded', seed: 37037 };

function runFast(worker) {
  worker.command({ type: 'set-speed', speed: 2400 });
  worker.command({ type: 'toggle-pause' });
}

test('a foreground pause between slices flushes the elapsed hours and acknowledges a checkpoint', async () => {
  const worker = await openWorker(candidate, { ...options, realtime: true });
  const start = worker.time.timestamp;
  runFast(worker);
  assert.equal(worker.runTimer(), undefined);
  assert.equal(worker.pendingTimers, 1);
  const checkpoint = worker.command({ type: 'pause', checkpoint: true }, 'time');
  const published = worker.message('tick').time;
  assert.equal(checkpoint.checkpoint, true);
  assert.equal(checkpoint.time.paused, true);
  assert.equal(checkpoint.time.timestamp, published.timestamp);
  assert.ok(checkpoint.time.timestamp > start && checkpoint.time.timestamp < start + 240 * HOUR_MS);
  assert.equal(worker.pendingTimers, 0);
  const save = worker.snapshot();
  assert.equal(save.time.timestamp, checkpoint.time.timestamp);
  assert.equal(save.time.paused, true);
  assert.equal(worker.command({ type: 'pause', checkpoint: true }, 'time').time.timestamp, save.time.timestamp);
  const restored = await openWorker(candidate, { ...options, save });
  assert.equal(restored.ready.restored, true);
  assert.deepEqual(restored.time, save.time);
  assert.equal(restored.pendingTimers, 0);
});

test('yielding without player input produces the same simulation and snapshots', async () => {
  const regular = await openWorker(candidate, options);
  const responsive = await openWorker(candidate, { ...options, realtime: true });
  runFast(regular);
  runFast(responsive);
  for (let batch = 0; batch < 3; batch++) {
    const expected = regular.tick();
    let actual;
    for (let slice = 0; slice < 240 && !actual; slice++) actual = responsive.runTimer();
    assert.ok(actual, 'A responsive batch must publish within 240 slices');
    assert.deepEqual(actual, expected);
  }
  assert.deepEqual(responsive.snapshot(), regular.snapshot());
});

test('a v29 save from the Phase 36 Worker opens unchanged and resumes with reproducible legislative decisions', {
  skip: !process.env.PHASE36_ARTIFACT && 'Set PHASE36_ARTIFACT to the Phase 36 published index.html',
}, async () => {
  const before = await loadArtifact(process.env.PHASE36_ARTIFACT);
  const legacy = await openWorker(before, options);
  runFast(legacy);
  legacy.tick();
  legacy.command({ type: 'pause' });
  const save = legacy.snapshot();
  assert.equal(save.version, 29);
  const legacyReload = await openWorker(before, { ...options, save });
  const currentReload = await openWorker(candidate, { ...options, save });
  const secondReload = await openWorker(candidate, { ...options, save });
  assert.equal(currentReload.ready.restored, true);
  assert.equal(secondReload.ready.restored, true);
  assert.deepEqual(currentReload.snapshot(), legacyReload.snapshot());
  for (const worker of [currentReload, secondReload, legacyReload]) {
    runFast(worker);
    worker.tick();
  }
  const updated = currentReload.snapshot();
  const previous = legacyReload.snapshot();
  assert.deepEqual(updated, secondReload.snapshot());
  assert.deepEqual(updated.time, previous.time);
  assert.deepEqual(updated.territory, previous.territory);
  assert.equal(previous.society.laws.tax, 'reformed');
  assert.equal(previous.institutions.fr.bill, undefined);
  assert.equal(updated.society.laws.tax, 'initial');
  assert.equal(updated.institutions.fr.statutes?.tax, undefined);
  assert.equal(updated.institutions.fr.bill.law, 'tax-burden-reform');
  assert.equal(updated.institutions.fr.bill.phase, 'debate');
});

test('a pending v27 approval survives with the same ID and prevents a second proposal', {
  skip: !process.env.PHASE24_ARTIFACT && 'Set PHASE24_ARTIFACT to the Phase 24 published index.html',
}, async () => {
  const before = await loadArtifact(process.env.PHASE24_ARTIFACT);
  const config = { ...options, control: 'direct' };
  const legacy = await openWorker(before, config);
  const approval = "issueAiOrder(world,'fr',{type:'war',target:'at'},{cost:0})";
  legacy.command({ type: 'governance-config', mode: 'partial',
    permissions: { diplomacy: { enabled: true, limit: 30000, orders: ['war'] } } }, 'governance-result');
  assert.deepEqual(legacy.inspect(approval), { pending: true });
  const save = legacy.snapshot();
  assert.equal(save.version, 27);
  const [original] = save.governance.pending;
  const restored = await openWorker(candidate, { ...config, save });
  assert.ok(restored.ready.restored);
  const [updated] = restored.snapshot().governance.pending;
  assert.notEqual(updated.key, original.key);
  assert.deepEqual({ ...updated, key: original.key }, original);
  assert.match(restored.inspect(approval).error, /承認結果を待っています/);
  assert.equal(restored.snapshot().governance.pending.length, 1);
  assert.ok(restored.inspect(`resolveAiApproval(world,${updated.id},false)`).title);
  assert.equal(restored.snapshot().governance.pending.length, 0);
});
