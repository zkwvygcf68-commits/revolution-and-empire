import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { runBaseline } from '../phase0/simulate.mjs';
import { loadArtifact } from '../support/worker-harness.mjs';

const output = process.argv[2];
assert.ok(output, 'Specify the report path');
const artifact = await loadArtifact();
const orders = [
  { command: { type: 'issue-formation', action: 'corps', armyId: 'north', otherArmyId: 'rhine' }, response: 'formation-result' },
  { command: { type: 'land-operation', action: 'launch-operation', corpsId: 'corps-1', stagingId: 'paris', destinationId: 'reims' }, response: 'formation-result' },
  { command: { type: 'start-construction', projectType: 'fort', provinceId: 'reims' }, response: 'construction-result' },
  { command: { type: 'start-construction', projectType: 'arsenal', provinceId: 'lyon' }, response: 'construction-result' },
];
const trial = await runBaseline(artifact, 'fr', 'adaptive', 1790, orders);
for (const type of ['fort', 'arsenal']) {
  const site = trial.publicProjects.find(row => row.type === type);
  assert.ok(site?.completedAt && site.consumed > 0, type + ' did not complete');
}
assert.ok(trial.annual[0].land.shipmentTotals.ammunition.delivered > 0);
await writeFile(output, JSON.stringify({ htmlSha256: artifact.htmlSha256, workerSha256: artifact.workerSha256, orders, trial }, null, 2) + '\n');
