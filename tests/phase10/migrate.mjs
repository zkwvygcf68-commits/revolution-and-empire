import assert from 'node:assert/strict';
import { loadArtifact, openWorker, sha256 } from '../support/worker-harness.mjs';

const [oldPath] = process.argv.slice(2);
if (!oldPath) throw Error('Pass the published Phase 9 HTML artifact.');
const [oldArtifact, newArtifact] = await Promise.all([loadArtifact(oldPath), loadArtifact()]);
const options = { mode: 'grand-pt', seed: 1790 };
const old = await openWorker(oldArtifact, options);
old.command({ type: 'set-speed', speed: 2400 });
while (old.time.timestamp < Date.UTC(1789, 4, 1)) {
  if (old.time.paused) old.command({ type: 'toggle-pause' });
  old.tick();
}
const before = old.snapshot();
const fresh = await openWorker(newArtifact, { ...options, save: JSON.parse(JSON.stringify(before)) });
assert.equal(fresh.ready.restored, true, fresh.ready.restoreError);
const after = fresh.snapshot();
assert.equal(before.version, 14);
assert.equal(after.version, 16);
const preserved = ['time', 'economy', 'territory', 'military', 'population', 'history'];
for (const key of preserved) assert.equal(sha256(JSON.stringify(before[key])), sha256(JSON.stringify(after[key])), key);
for (const [id, prior] of Object.entries(before.nationals)) {
  const { fiscal, ...migrated } = after.nationals[id];
  assert.deepEqual(migrated, prior);
  assert.ok(Number.isSafeInteger(fiscal.maturity));
  if (prior.budget?.unpaid > 0) assert.equal(fiscal.arrears.administration, prior.budget.unpaid);
}
fresh.command({ type: 'toggle-pause' });
fresh.tick();
console.log(JSON.stringify({ from: 14, to: 15, seed: options.seed, scenario: options.mode,
  date: new Date(before.time.timestamp).toISOString(), continuedTo: new Date(fresh.time.timestamp).toISOString(), preserved,
  oldWorkerSha256: oldArtifact.workerSha256, newWorkerSha256: newArtifact.workerSha256,
}, null, 2));
