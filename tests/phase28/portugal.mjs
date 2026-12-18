import assert from 'node:assert/strict';
import { loadArtifact, openWorker } from '../support/worker-harness.mjs';

const artifact = await loadArtifact(process.argv[2]);
const evidence = [];
const limit = (amount, orders) => ({ enabled: true, limit: amount, orders });

for (const authorize of [false, true]) {
  const worker = await openWorker(artifact, { mode: 'grand-pt', control: 'partial', atlas: 'expanded', seed: 28003 });
  assert.ok(!worker.command({ type: 'quality-config', difficulty: 'veteran' }, 'quality-result').result.error);
  const permissions = {
    trade: limit(5000, ['trade']), construction: limit(24000, ['build']),
    ...(authorize ? {
      budget: limit(30000, ['budget-plan']), tax: limit(18000, ['fiscal-reform', 'fiscal-equity']),
      debt: limit(29000, ['fiscal-debt', 'debt-policy']), army: limit(20000, ['fiscal-demobilize']),
    } : {}),
  };
  assert.ok(!worker.command({ type: 'governance-config', mode: 'partial', permissions }, 'governance-result').result.error);
  worker.command({ type: 'strategy-ai-mode', mode: 'adaptive' }, 'strategy-result');
  worker.command({ type: 'set-speed', speed: 2400 });
  while (worker.time.timestamp < Date.UTC(1791, 0, 1)) {
    if (worker.time.paused) worker.command({ type: 'toggle-pause' });
    worker.tick();
  }
  const save = worker.snapshot();
  const nation = save.nationals.pt;
  evidence.push({
    authorize, at: new Date(save.time.timestamp).toISOString(), treasury: nation.account.treasury,
    arrears: Object.values(nation.fiscal.arrears).reduce((total, amount) => total + amount, 0),
    debt: nation.debt, fiscal: nation.fiscal.stage, population: nation.account.civilianPopulation, soldiers: nation.soldiers,
    authorizedDomains: Object.entries(save.governance.permissions).filter(([, row]) => row.enabled).map(([domain]) => domain),
    timeline: save.governance.timeline.filter(row => row.countries[0] === 'pt' &&
      ['bankruptcy', 'fiscal-recovery', 'debt-accord'].includes(row.kind)),
  });
}
console.log(JSON.stringify(evidence, null, 2));
