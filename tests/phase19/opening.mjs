import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { loadArtifact, openWorker } from '../support/worker-harness.mjs';

const { values } = parseArgs({ options: { out: { type: 'string' }, artifact: { type: 'string' } } });
assert.ok(values.out, '--out is required');
const artifact = await loadArtifact(values.artifact);
const samples = [];
for (const ai of ['historical', 'adaptive']) {
  for (const atlas of ['classic', 'expanded']) {
    const started = performance.now();
    const worker = await openWorker(artifact, { mode: 'grand-pt', seed: 1790, atlas, control: 'spectator' });
    const startupMs = performance.now() - started;
    const before = worker.snapshot();
    const batches = [];
    worker.command({ type: 'strategy-ai-mode', mode: ai }, 'strategy-result');
    worker.command({ type: 'set-speed', speed: 2400 });
    worker.command({ type: 'toggle-pause' });
    for (let day = 0; day < 90; day += 10) {
      const start = performance.now();
      worker.tick();
      batches.push(performance.now() - start);
    }
    const after = worker.snapshot();
    const country = after.nationals.pt;
    assert.equal(after.territory.length, atlas === 'expanded' ? 435 : 242);
    assert.equal(new Date(after.time.timestamp).toISOString(), '1789-04-01T00:00:00.000Z');
    assert.ok(country.account.civilianPopulation > 20000);
    assert.equal(after.nationalContexts.pt.society.civilWar, false);
    const restored = await openWorker(artifact, { mode: 'grand-pt', seed: 1790, save: after });
    assert.ok(restored.ready.restored);
    const sorted = batches.slice(1).sort((a, b) => a - b);
    samples.push({ ai, atlas, provinces: after.territory.length, startupMs, batchMedianMs: sorted[Math.floor(sorted.length / 2)],
      batchMaxMs: sorted.at(-1), initialSaveBytes: Buffer.byteLength(JSON.stringify(before)),
      endingSaveBytes: Buffer.byteLength(JSON.stringify(after)), portugal: { ...country.account, debt: country.debt,
        regime: country.regime, fiscal: country.fiscal.stage, government: country.government.status },
      brazil: after.colonies.brazil, remittances: after.ocean.remittances?.pt });
  }
}
await writeFile(values.out, JSON.stringify({ workerSha256: artifact.workerSha256, node: process.version, samples }, null, 2) + '\n');
