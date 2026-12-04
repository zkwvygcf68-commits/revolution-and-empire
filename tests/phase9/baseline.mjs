import { writeFile } from 'node:fs/promises';
import { HOUR_MS, loadArtifact, openWorker } from '../support/worker-harness.mjs';

const [path, out] = process.argv.slice(2);
if (!path || !out) throw Error('Usage: node tests/phase9/baseline.mjs <Phase 8 artifact> <output JSON>');
const artifact = await loadArtifact(path);
const seed = 1790;
const reports = [];
for (const [nation, days] of [['pt', 90], ['fr', 90], ['pl', 90], ['fr', 2100]]) {
  const w = await openWorker(artifact, { mode: 'grand-' + nation, seed });
  const start = w.time.timestamp;
  const describe = () => {
    const s = w.snapshot();
    const country = s.nationals[nation];
    return { date: new Date(s.time.timestamp).toISOString(), population: country.account.civilianPopulation,
      treasury: country.account.treasury, stock: country.account.food, defaults: country.defaults, regime: country.regime,
      government: country.government, civilWar: s.society.civilWar,
      soldiers: s.military.troops.filter(([, a]) => a.countryId === nation).reduce((sum, [, a]) => sum + a.soldiers, 0),
      history: s.history.events };
  };
  const before = describe();
  w.command({ type: 'strategy-ai-mode', mode: 'historical' }, 'strategy-result');
  w.command({ type: 'set-speed', speed: 2400 });
  while ((w.time.timestamp - start) / (24 * HOUR_MS) < days) {
    if (w.time.paused) w.command({ type: 'toggle-pause' });
    w.tick();
  }
  reports.push({ nation, minimumDays: days, before, after: describe() });
}
await writeFile(out, JSON.stringify({ seed, ai: 'historical', workerSha256: artifact.workerSha256, reports }, null, 2) + '\n');
