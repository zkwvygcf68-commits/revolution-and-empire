import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { HOUR_MS, loadArtifact, openWorker } from '../support/worker-harness.mjs';

const out = process.argv[2];
assert.ok(out, 'Usage: node tests/phase12/opening.mjs <output.json>');
const artifact = await loadArtifact();
const seed = 1790;
const states = ['fr', 'gb', 'es', 'at', 'pr', 'ru', 'pt', 'nl', 'pl'];
const observations = [];
const started = performance.now();
for (const ai of ['historical', 'adaptive']) {
  for (const actor of states) {
    const worker = await openWorker(artifact, { mode: 'grand-' + actor, control: 'direct', seed });
    assert.equal(worker.ready.governance.actor, actor);
    assert.equal(worker.ready.governance.mode, 'direct');
    assert.ok(worker.snapshot().governance.shared);
    worker.command({ type: 'strategy-ai-mode', mode: ai }, 'strategy-result');
    const finish = worker.time.timestamp + 90 * 24 * HOUR_MS;
    let pauses = 0;
    while (worker.time.timestamp < finish) {
      const remainder = (finish - worker.time.timestamp) / HOUR_MS;
      const speed = remainder >= 240 ? 2400 : remainder >= 24 ? 240 : 1;
      if (worker.time.speed !== speed) worker.command({ type: 'set-speed', speed });
      if (worker.time.paused) {
        if (worker.time.timestamp !== worker.ready.time.timestamp) pauses++;
        worker.command({ type: 'toggle-pause' });
      }
      worker.tick();
      assert.equal(worker.time.ended, false);
    }
    assert.equal(worker.time.timestamp, finish);
    const result = worker.snapshot();
    const political = result.nationals[actor];
    const factions = result.governance.timeline.filter(row => row.kind === 'civil-war-start');
    assert.ok(Object.values(political.account).every(value => Number.isFinite(value) && value >= 0));
    assert.ok(result.society.regions.every(([, row]) => Number.isFinite(row.movement.organization) &&
      Number.isFinite(row.movement.radicalism)));
    observations.push({ ai, actor, date: new Date(finish).toISOString(), pauses, seat: political.government.seat,
      population: political.account.civilianPopulation, treasury: political.account.treasury,
      civilWar: result.society.civilWar, government: political.government.status, warsStarted: factions.length,
      civilOutcome: political.civilOutcome, movements: Object.fromEntries(result.society.regions.map(([id, row]) => [id, row.movement.stage])) });
  }
}
await writeFile(out, JSON.stringify({ seed, workerSha256: artifact.workerSha256,
  elapsedSeconds: (performance.now() - started) / 1000, observations }, null, 2) + '\n');
