import assert from 'node:assert/strict';
import { loadArtifact, openWorker, sha256 } from '../support/worker-harness.mjs';

const [oldPath] = process.argv.slice(2);
if (!oldPath) throw Error('Pass the Phase 8 standalone HTML path.');
const [prior, current] = await Promise.all([loadArtifact(oldPath), loadArtifact()]);
const mode = 'grand-pt';
const seed = 1790;
const original = await openWorker(prior, { mode, seed });
original.command({ type: 'set-speed', speed: 2400 });
for (let index = 0; index < 3; index++) {
  if (original.time.paused) original.command({ type: 'toggle-pause' });
  original.tick();
}
const v13 = original.snapshot();
const resumed = await openWorker(current, { mode, seed, save: v13 });
assert.equal(v13.version, 13);
assert.equal(resumed.ready.restored, true);
const v14 = resumed.snapshot();
assert.equal(v14.version, 28);
assert.equal(v14.governance.mode, 'direct');
const preserved = ['time', 'economy', 'territory', 'nationals', 'military', 'history', 'quality'];
for (const field of preserved) {
  const legacy = field === 'nationals' ? Object.fromEntries(Object.entries(v14.nationals).map(([id, { fiscal, ...row }]) => [id, row])) : v14[field];
  assert.equal(sha256(JSON.stringify(v13[field])), sha256(JSON.stringify(legacy)), field);
}
resumed.command({ type: 'toggle-pause' });
resumed.tick();
assert.ok(resumed.time.timestamp > v14.time.timestamp);
console.log(JSON.stringify({ mode, seed, from: v13.version, to: v14.version, preserved, resumed: true,
  restoredAt: new Date(v14.time.timestamp).toISOString(), continuedTo: new Date(resumed.time.timestamp).toISOString(),
  oldWorkerSha256: prior.workerSha256, newWorkerSha256: current.workerSha256,
}, null, 2));
