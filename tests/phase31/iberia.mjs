import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { HOUR_MS, loadArtifact, openWorker } from '../support/worker-harness.mjs';

const { values } = parseArgs({ options: { artifact: { type: 'string' }, out: { type: 'string' } } });
assert.ok(values.out, 'Pass --out with the audit file path.');
const game = await openWorker(await loadArtifact(values.artifact),
  { mode: 'grand-es', control: 'direct', atlas: 'expanded', seed: 1790 });
const started = game.time.timestamp;
const orders = [];
const partners = ['pt', 'gb'];
const treaty = { action: 'form', formation: 'iberian-union', route: 'federation' };

function send(action, countryId) {
  const result = game.command({ type: 'world-diplomatic-order', action, countryId }, 'world-diplomatic-result').result;
  orders.push({ date: new Date(game.time.timestamp).toISOString(), action, countryId, result });
  assert.ok(result.title, result.error);
}

function advanceTo(date) {
  while (game.time.timestamp < date) {
    assert.ok(!game.time.ended);
    if (game.time.paused) game.command({ type: 'toggle-pause' });
    game.tick();
  }
}

game.command({ type: 'set-speed', speed: 2400 });
for (const date of [Date.UTC(1789, 0, 1), Date.UTC(1789, 3, 10), Date.UTC(1789, 6, 20)]) {
  advanceTo(date);
  for (const id of partners) send('improve', id);
}
for (const id of partners) {
  for (const action of ['dynasty', 'alliance', 'commercial-agreement']) send(action, id);
}
advanceTo(Date.UTC(1792, 0, 8));
const preview = game.command({ type: 'statehood-preview', ...treaty }, 'statehood-result').result;
assert.equal(preview.error, undefined);
assert.deepEqual(preview.recognition, ['gb']);
const result = game.command({ type: 'statehood-order', ...treaty }, 'statehood-result').result;
assert.equal(result.title, 'イベリア連合が成立しました。');
assert.equal(game.snapshot().territory.find(row => row.id === 'lisbon').ownerId, 'pt');
const report = { hours: (game.time.timestamp - started) / HOUR_MS, date: new Date(game.time.timestamp).toISOString(),
  orders, preview, result };
await writeFile(values.out, JSON.stringify(report, null, 2) + '\n');
console.log(report.date + ' ' + result.title);
