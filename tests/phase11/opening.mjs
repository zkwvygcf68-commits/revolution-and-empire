import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { HOUR_MS, loadArtifact, openWorker } from '../support/worker-harness.mjs';

const out = process.argv[2];
assert.ok(out, 'Usage: node tests/phase11/opening.mjs <output.json>');
const artifact = await loadArtifact();
const seed = 1790;
const campaignNations = ['fr', 'gb', 'es', 'at', 'pr', 'ru', 'pt', 'nl', 'pl'];
const started = performance.now();
const samples = [];
for (const ai of ['historical', 'adaptive']) {
  for (const id of campaignNations) {
    const worker = await openWorker(artifact, { mode: 'grand-' + id, seed });
    assert.equal(worker.ready.governance.actor, id);
    assert.equal(worker.ready.governance.mode, 'direct');
    worker.command({ type: 'strategy-ai-mode', mode: ai }, 'strategy-result');
    const target = worker.time.timestamp + 90 * 24 * HOUR_MS;
    worker.command({ type: 'set-speed', speed: 2400 });
    let pauses = 0;
    while (worker.time.timestamp < target) {
      if (worker.time.paused) {
        if (worker.time.timestamp !== worker.ready.time.timestamp) pauses++;
        worker.command({ type: 'toggle-pause' });
      }
      worker.tick();
      assert.equal(worker.time.ended, false);
    }
    // Record the actual elapsed days because an automatic pause can interrupt a batch.
    const snapshot = worker.snapshot();
    const actualDays = (snapshot.time.timestamp - worker.ready.time.timestamp) / (24 * HOUR_MS);
    const state = snapshot.nationals[id];
    assert.ok(Object.values(state.account).every(value => Number.isFinite(value) && value >= 0));
    for (const row of Object.values(snapshot.relations.pairs)) if (row.war) {
      assert.ok(row.countries.every(country => row.war.aims[country]?.kind));
    }
    samples.push({ ai, id, actualDays, pauses, treasury: state.account.treasury, seat: state.government.seat,
      status: state.government.status, regime: state.regime, population: state.account.civilianPopulation,
      wars: snapshot.relations.counts.war ?? 0, peaces: snapshot.relations.settlements.length });
  }
}
await writeFile(out, JSON.stringify({ seed, workerSha256: artifact.workerSha256,
  elapsedSeconds: (performance.now() - started) / 1000, samples }, null, 2) + '\n');
