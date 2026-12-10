import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { HOUR_MS, loadArtifact, openWorker } from '../support/worker-harness.mjs';

const { values } = parseArgs({ options: { out: { type: 'string' }, artifact: { type: 'string' } } });
assert.ok(values.out);
const artifact = await loadArtifact(values.artifact);
const seed = 1790;
const end = Date.UTC(1789, 1, 1);
const samples = [];

for (const ai of ['historical', 'adaptive']) for (const id of ['fr', 'gb', 'es', 'at', 'pr', 'ru', 'pt', 'nl', 'pl']) {
  const options = { mode: 'grand-' + id, seed, control: 'direct' };
  const worker = await openWorker(artifact, options);
  worker.command({ type: 'strategy-ai-mode', mode: ai }, 'strategy-result');
  const order = worker.command({ type: 'strategy-development', action: 'research', id: 'elementary' }, 'strategy-result');
  assert.ok(order.result.title, order.result.error);
  while (worker.time.timestamp < end) {
    const remaining = (end - worker.time.timestamp) / HOUR_MS;
    const speed = remaining >= 240 ? 2400 : remaining >= 24 ? 240 : 1;
    if (worker.time.speed !== speed) worker.command({ type: 'set-speed', speed });
    if (worker.time.paused) worker.command({ type: 'toggle-pause' });
    worker.tick();
  }
  const save = worker.snapshot();
  const prior = save.development.nations[id];
  assert.ok(prior.progress.elementary > 0 && prior.spent === 0);
  assert.equal(Object.keys(prior.completed).length, 0);
  const resumed = await openWorker(artifact, { ...options, save });
  assert.ok(resumed.ready.restored);
  assert.deepEqual(resumed.snapshot().development, save.development);
  samples.push({ id, ai, progress: prior.progress.elementary, inputs: prior.last.inputs, cost: prior.spent, restored: resumed.ready.restored });
  console.log(ai, id, prior.progress.elementary);
}
await writeFile(values.out, JSON.stringify({ seed, workerSha256: artifact.workerSha256, hours: 744, samples }, null, 2) + '\n');
