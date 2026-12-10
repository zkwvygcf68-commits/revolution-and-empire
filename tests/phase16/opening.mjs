import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { HOUR_MS, loadArtifact, openWorker } from '../support/worker-harness.mjs';

const { values } = parseArgs({ options: {
  artifact: { type: 'string' }, out: { type: 'string' }, seed: { type: 'string', default: '1790' },
} });
const seed = Number(values.seed);
assert.ok(values.out && Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff);
const artifact = await loadArtifact(values.artifact);
const countries = ['fr', 'gb', 'es', 'at', 'pr', 'ru', 'pt', 'nl', 'pl'];
const hours = 90 * 24;
const result = [];
const people = worker => worker.command({ type: 'people-state' }, 'people-state').view;

for (const ai of ['historical', 'adaptive']) for (const country of countries) {
  const options = { mode: 'grand-' + country, control: 'direct', seed };
  const worker = await openWorker(artifact, options);
  worker.command({ type: 'strategy-ai-mode', mode: ai }, 'strategy-result');
  const opening = people(worker);
  const start = worker.time.timestamp;
  const end = start + hours * HOUR_MS;
  let pauses = 0;
  while (worker.time.timestamp < end) {
    const remaining = (end - worker.time.timestamp) / HOUR_MS;
    const speed = remaining >= 240 ? 2400 : remaining >= 24 ? 240 : 10;
    if (worker.time.speed !== speed) worker.command({ type: 'set-speed', speed });
    if (worker.time.paused) {
      if (worker.time.timestamp !== start) pauses++;
      worker.command({ type: 'toggle-pause' });
    }
    worker.tick();
  }
  const final = worker.snapshot();
  assert.equal(final.time.timestamp, end);
  const resumed = await openWorker(artifact, { ...options, save: final });
  assert.ok(resumed.ready.restored, country + ' restore');
  assert.deepEqual(resumed.snapshot().people, final.people, country + ' saved people');
  const observation = resumed.command({ type: 'governance-observe', country: 'gb' }, 'governance-state');
  assert.ok(observation.view.nation.people);
  assert.deepEqual(resumed.snapshot().people, final.people, country + ' observer independence');
  const ending = people(worker);
  result.push({ country, ai, start, end, pauses, openingHead: opening.head, endingHead: ending.head,
    roster: ending.persons.length, heirs: ending.heirs, offices: ending.offices, regent: ending.regent,
    govt: final.nationals[country].government.status, treasury: final.nationals[country].account.treasury,
    restored: resumed.ready.restored });
  console.log(ai, country, ending.head, ending.persons.length);
}
await writeFile(values.out, JSON.stringify({ workerSha256: artifact.workerSha256, seed, hours, result }, null, 2) + '\n');
