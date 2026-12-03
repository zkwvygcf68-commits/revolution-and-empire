import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { runBaseline } from '../phase0/simulate.mjs';
import { loadArtifact } from '../support/worker-harness.mjs';

const output = process.argv[2];
assert.ok(output, 'Specify the report path');
const artifact = await loadArtifact();
const orders = [
  { command: { type: 'yard-order', fleetId: 'home', portId: 'london', action: 'build', shipClass: 'merchant' }, response: 'maritime-result' },
  { command: { type: 'fleet-transport', fleetId: 'western', armyId: 'british-expedition', portId: 'halifax' }, response: 'maritime-result' },
  ...['autonomy', 'abolish'].map(action => ({
    command: { type: 'colony-order', colonyId: 'jamaica', action }, response: 'maritime-result',
  })),
];
const trial = await runBaseline(artifact, 'gb', 'adaptive', 1790, orders);
const count = frame => frame.ocean.fleets.find(fleet => fleet.id === 'home').hulls.merchant;
assert.equal(count(trial.final), count(trial.initial) + 1);
assert.ok(trial.final.ocean.shipments.sugar.delivered > 0);
assert.equal(trial.worldActions['colonial-policy'], 2);
await writeFile(output, JSON.stringify({ htmlSha256: artifact.htmlSha256, workerSha256: artifact.workerSha256, orders, trial }, null, 2) + '\n');
