import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { runBaseline } from '../phase0/simulate.mjs';
import { loadArtifact } from '../support/worker-harness.mjs';

const output = process.argv[2];
assert.ok(output, 'Specify the report path');
const artifact = await loadArtifact();
const orders = [
  { command: { type: 'institution-order', action: 'enact', law: 'equal-tax' }, response: 'politics-result' },
  { command: { type: 'institution-order', action: 'enact', law: 'franchise' }, response: 'politics-result' },
  ...['access', 'guarantee', 'dynasty'].map(action => ({
    command: { type: 'world-diplomatic-order', action, countryId: 'pt' }, response: 'world-diplomatic-result',
  })),
];
const trial = await runBaseline(artifact, 'gb', 'historical', 1790, orders);
assert.deepEqual(trial.final.politics.laws, ['equal-tax', 'franchise']);
assert.ok(trial.final.politics.agreements > 0);
for (const kind of ['law', 'election', 'access', 'guarantee', 'dynasty']) assert.ok(trial.worldActions[kind] > 0);
await writeFile(output, JSON.stringify({ htmlSha256: artifact.htmlSha256, workerSha256: artifact.workerSha256, orders, trial }, null, 2) + '\n');
