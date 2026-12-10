import assert from 'node:assert/strict';
import { loadArtifact, openWorker } from '../support/worker-harness.mjs';

const [oldPath] = process.argv.slice(2);
if (!oldPath) throw Error('Pass the Phase 7 standalone HTML path.');
const [older, current] = await Promise.all([loadArtifact(oldPath), loadArtifact()]);
const mode = 'grand-pt';
const source = await openWorker(older, { mode });
source.command({ type: 'strategy-development', action: 'research', id: 'public-credit' }, 'strategy-result');
source.command({ type: 'set-speed', speed: 2400 });
for (let batch = 0; batch < 10; batch++) {
  if (source.time.paused) source.command({ type: 'toggle-pause' });
  source.tick();
}
const legacy = source.snapshot();
const session = await openWorker(current, { mode, save: legacy });
assert.ok(session.ready.restored, session.ready.restoreError);
const migrated = session.snapshot();
assert.equal(legacy.version, 12);
assert.equal(migrated.version, 20);
const preserved = ['time', 'economy', 'territory', 'population', 'military', 'development', 'history'];
for (const field of preserved) assert.deepEqual(migrated[field], legacy[field]);
assert.equal(migrated.quality.statistics.daily.at(-1).at, legacy.time.timestamp);
session.command({ type: 'toggle-pause' });
session.tick();
assert.ok(session.time.timestamp > legacy.time.timestamp);
console.log(JSON.stringify({ from: legacy.version, to: migrated.version, preserved,
  oldWorkerSha256: older.workerSha256, newWorkerSha256: current.workerSha256,
  restoredAt: new Date(legacy.time.timestamp).toISOString(), continuedTo: new Date(session.time.timestamp).toISOString() }, null, 2));
