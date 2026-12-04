import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { HOUR_MS, loadArtifact, openWorker } from '../support/worker-harness.mjs';

const out = process.argv[2];
if (!out) throw Error('Pass the path for the opening audit JSON.');
const artifact = await loadArtifact();
const runs = [];
for (const ai of ['historical', 'adaptive']) for (const seed of [1790, 1791]) {
  const session = await openWorker(artifact, { mode: 'grand-fr', control: 'spectator', seed });
  session.command({ type: 'strategy-ai-mode', mode: ai }, 'strategy-result');
  session.command({ type: 'set-speed', speed: 2400 });
  session.command({ type: 'toggle-pause' });
  const first = session.time.timestamp;
  const days = [];
  for (let index = 0; index < 9; index++) {
    session.tick();
    const snapshot = session.snapshot();
    const day = (snapshot.time.timestamp - first) / (24 * HOUR_MS);
    const rows = Object.fromEntries(['fr', 'pt', 'pl', 'gb', 'at', 'pr', 'es', 'ru', 'nl'].map(id => {
      const row = snapshot.nationals[id];
      const b = row.budget;
      assert.equal(b.endingTreasury, b.startingTreasury + b.net + b.borrowing - b.repayment + b.unpaid);
      assert.equal(b.arrearsStart + b.unpaid - b.arrearsPaid, b.arrearsEnd);
      return [id, { treasury: row.account.treasury, debt: row.debt, credit: row.credit, fiscalStage: row.fiscal.stage,
        defaults: row.defaults, relief: b.welfare, tax: b.tax, revenue: b.revenue, spending: b.spending, net: b.net,
        appropriations: b.appropriations, food: row.account.food, shortage: row.distribution.civilianFoodShortage,
        grainProduced: row.inventories.food.produced, grainDemand: row.inventories.food.demand, grainImports: row.inventories.food.imports,
        arrears: b.arrearsEnd, seat: row.government.seat, population: row.account.civilianPopulation, soldiers: row.soldiers,
        civilWar: id === 'fr' ? snapshot.society.civilWar : snapshot.nationalContexts[id].society.civilWar }];
    }));
    days.push({ day, rows });
  }
  const portugal = days.at(-1).rows.pt;
  assert.equal(portugal.seat, 'lisbon');
  assert.equal(portugal.civilWar, false);
  assert.equal(portugal.shortage, 0);
  assert.equal(portugal.defaults, 0);
  runs.push({ ai, seed, days });
}
await writeFile(out, JSON.stringify({ workerSha256: artifact.workerSha256, runs }, null, 2) + '\n');
console.log('Four opening scenarios completed through day 90.');
