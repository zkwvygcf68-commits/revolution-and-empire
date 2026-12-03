import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { runBaseline } from '../phase0/simulate.mjs';
import { loadArtifact } from '../support/worker-harness.mjs';

const output = process.argv[2];
assert.ok(output, 'Specify the report path');
const artifact = await loadArtifact();
const orders = [
  { command: { type: 'start-construction', projectType: 'farm', provinceId: 'lille' }, response: 'construction-result' },
  { command: { type: 'start-construction', projectType: 'weaving', provinceId: 'paris' }, response: 'construction-result' },
  { command: { type: 'start-construction', projectType: 'ironworks', provinceId: 'lyon' }, response: 'construction-result' },
  { command: { type: 'trade-order', action: 'contract', countryId: 'gb', good: 'coal', units: 100 }, response: 'maritime-result' },
];
const trial = await runBaseline(artifact, 'fr', 'adaptive', 1790, orders);
for (const { command } of orders.filter(({ command }) => command.type === 'start-construction')) {
  const project = trial.publicProjects.find(row => row.provinceId === command.provinceId && row.type === command.projectType);
  assert.ok(project?.completedAt && project.consumed > 0, command.provinceId + ' ' + command.projectType + ' did not complete');
}
assert.ok(trial.final.population > 0);
await writeFile(output, JSON.stringify({ htmlSha256: artifact.htmlSha256, workerSha256: artifact.workerSha256, orders, trial }, null, 2) + '\n');
