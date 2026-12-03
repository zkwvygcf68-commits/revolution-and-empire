import assert from 'node:assert/strict';
import { loadArtifact, openWorker } from '../support/worker-harness.mjs';

const path = process.argv[2];
assert.ok(path, 'Specify the Phase 5 HTML artifact');
const old = await loadArtifact(path);
const updated = await loadArtifact();
for (const mode of ['grand-fr', 'grand-gb', 'grand-es', 'grand-at', 'grand-pr', 'grand-ru', '1792', 'directory']) {
  const prior = await openWorker(old, { mode });
  if (mode.startsWith('grand-')) prior.command({ type: 'set-speed', speed: 2400 });
  prior.command({ type: 'toggle-pause' });
  prior.tick();
  const save = prior.snapshot();
  const session = await openWorker(updated, { mode, save });
  assert.ok(session.ready.restored, session.ready.restoreError);
  const migrated = session.snapshot();
  assert.equal(save.version, 10);
  assert.equal(migrated.version, 11);
  assert.deepEqual(migrated.territory.slice(0, save.territory.length), save.territory);
  assert.equal(migrated.time.timestamp, save.time.timestamp);
  for (const [key, value] of Object.entries(save.economy.account)) assert.equal(migrated.economy.account[key], value);
  const { roads, ...military } = migrated.military;
  const { roads: originalRoads, ...originalMilitary } = save.military;
  assert.deepEqual(military, originalMilitary);
  assert.deepEqual(roads.slice(0, originalRoads.length), originalRoads);
  assert.deepEqual(migrated.land, save.land);
  if (mode.startsWith('grand-')) {
    assert.equal(migrated.territory.length, 242);
    assert.ok(migrated.maritime.fleets.every(fleet =>
      Object.values(fleet.hulls).reduce((sum, qty) => sum + qty, 0) === fleet.ships));
  }
  console.log(mode + ' v10 → v11 OK');
}
