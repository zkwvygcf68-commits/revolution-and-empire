import assert from 'node:assert/strict';
import { loadArtifact, openWorker } from '../support/worker-harness.mjs';

const path = process.argv[2];
assert.ok(path, 'Specify the Phase 4 HTML artifact');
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
  assert.equal(save.version, 9);
  assert.equal(migrated.version, 10);
  assert.deepEqual(migrated.territory, save.territory);
  assert.equal(migrated.time.timestamp, save.time.timestamp);
  for (const key of ['military', 'land', 'economy', 'population']) assert.deepEqual(migrated[key], save[key]);
  if (mode.startsWith('grand-')) assert.ok(migrated.institutions);
  console.log(mode + ' v9 → v10 OK');
}
