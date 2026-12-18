import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { loadArtifact, openWorker, sha256 } from '../support/worker-harness.mjs';
import { distribution } from './metrics.mjs';

const { values } = parseArgs({ options: {
  baseline: { type: 'string' }, candidate: { type: 'string' }, out: { type: 'string' },
} });
assert.ok(values.baseline && values.out, '--baseline and --out are required');
const artifacts = { baseline: await loadArtifact(values.baseline), candidate: await loadArtifact(values.candidate) };
const rows = [];
for (const seed of [1790, 1791, 1792]) {
  const variants = seed % 2 ? ['candidate', 'baseline'] : ['baseline', 'candidate'];
  const pair = [];
  for (const variant of variants) {
    const worker = await openWorker(artifacts[variant], { mode: 'grand-fr', control: 'spectator', atlas: 'expanded', seed });
    worker.command({ type: 'set-speed', speed: 2400 });
    worker.command({ type: 'toggle-pause' });
    const start = process.cpuUsage();
    for (let i = 0; i < 18; i++) worker.tick();
    const { user, system } = process.cpuUsage(start);
    pair.push({ variant, seed, ms: (user + system) / 1000, snapshot: sha256(JSON.stringify(worker.snapshot())) });
  }
  assert.equal(pair[0].snapshot, pair[1].snapshot);
  rows.push(...pair);
}
const result = {
  before: distribution(rows.filter(row => row.variant === 'baseline').map(row => row.ms)),
  after: distribution(rows.filter(row => row.variant === 'candidate').map(row => row.ms)),
  rows,
};
await writeFile(values.out, JSON.stringify(result, null, 2) + '\n');
console.log('CPU milliseconds', result.before.median, '→', result.after.median);
