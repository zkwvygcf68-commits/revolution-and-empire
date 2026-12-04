import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { runBaseline } from '../phase0/simulate.mjs';
import { loadArtifact, openWorker } from '../support/worker-harness.mjs';

const [output, baselinePath, candidatePath] = process.argv.slice(2);
if (!output || !baselinePath) throw Error('Usage: node tests/phase7/active.mjs output.json phase6-index.html [phase7-index.html]');
const artifact = await loadArtifact(candidatePath);
const baseline = await loadArtifact(baselinePath);
const older = await openWorker(baseline, { mode: 'grand-gb' });
older.command({ type: 'set-speed', speed: 2400 });
older.command({ type: 'toggle-pause' });
for (let index = 0; index < 14; index++) {
  if (older.time.paused) older.command({ type: 'toggle-pause' });
  older.tick();
}
const old = older.snapshot();
assert.equal(old.version, 11);
const migrated = await openWorker(artifact, { mode: 'grand-gb', save: old });
const current = migrated.snapshot();
assert.ok(migrated.ready.restored, migrated.ready.restoreError);
assert.equal(current.version, 12);
assert.deepEqual(current.economy.account, old.economy.account);
assert.deepEqual(current.military.troops, old.military.troops);
assert.deepEqual(current.history, old.history);
assert.deepEqual(current.population, old.population);
assert.deepEqual(current.territory, old.territory);
assert.equal(migrated.pendingTimers, 0);
migrated.command({ type: 'toggle-pause' });
migrated.tick();
assert.ok(migrated.time.timestamp > current.time.timestamp);

const response = 'strategy-result';
const orders = [
  { command: { type: 'strategy-advisor', id: 'kollataj' }, response },
  { command: { type: 'strategy-focus', id: 'root' }, response },
  { command: { type: 'strategy-development', action: 'research', id: 'elementary' }, response },
  { command: { type: 'strategy-development', action: 'fund', enabled: true }, response },
];
const active = await runBaseline(artifact, 'pl', 'adaptive', 1790, orders);
assert.ok(active.final.development.completed.includes('elementary'));
assert.ok(active.final.development.spending > 0);
assert.ok(active.final.nationalEvents['pl-may']?.choice);
await writeFile(output, JSON.stringify({
  htmlSha256: artifact.htmlSha256,
  workerSha256: artifact.workerSha256,
  seed: 1790, orders,
  migration: { from: old.version, to: current.version, sourceWorkerSha256: baseline.workerSha256,
    migratedDate: new Date(old.time.timestamp).toISOString(), preserved: ['accounts', 'troops', 'history', 'population', 'territory'],
    resumedDate: new Date(migrated.time.timestamp).toISOString() },
  active,
}, null, 2) + '\n');
