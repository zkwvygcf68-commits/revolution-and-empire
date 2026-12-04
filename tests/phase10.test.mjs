import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOUR_MS, loadArtifact, openWorker, sha256 } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const day = 24 * HOUR_MS;
const start = (id, extra = {}) => openWorker(artifact, { mode: 'grand-' + id, seed: 1790, ...extra });
const fiscalOrder = (session, order, preview = false) =>
  session.command({ type: 'finance-order', order, preview }, 'finance-result').result;
const debtOrder = (session, action, rest = {}, preview = false) =>
  fiscalOrder(session, { type: 'fiscal-debt', action, ...rest }, preview);
function advance(session, days, speed = 240) {
  const end = session.time.timestamp + days * day;
  session.command({ type: 'set-speed', speed });
  while (session.time.timestamp < end) {
    if (session.time.paused) session.command({ type: 'toggle-pause' });
    session.tick();
  }
  session.command({ type: 'pause' });
}
function checkDay(row) {
  const b = row.budget;
  assert.equal(b.revenue - b.spending - b.investment, b.net);
  assert.equal(b.startingTreasury + b.net + b.borrowing - b.repayment + b.unpaid, b.endingTreasury);
  assert.equal(b.arrearsStart + b.unpaid - b.arrearsPaid, b.arrearsEnd);
  assert.equal(Object.values(row.fiscal.arrears).reduce((sum, qty) => sum + qty, 0), b.arrearsEnd);
  assert.ok(Object.values(row.account).every(qty => Number.isFinite(qty) && qty >= 0));
  assert.ok(b.settled.interest.paid <= b.settled.interest.due);
}

test('資金不足を支払い停止として記録し、未払いを繰り越す', async () => {
  const w = await start('fr');
  w.inspect(`Object.assign(world.nations.states.fr, { credit: 8, debt: 12500000 });
    world.economy.account.treasury = 0;`);
  advance(w, 28);
  const first = w.snapshot().nationals.fr;
  checkDay(first);
  assert.equal(first.fiscal.stage, 'suspension');
  assert.equal(first.defaults, 1);
  assert.equal(first.debt, 12500000);
  assert.ok(first.budget.arrearsEnd > first.budget.unpaid);
  advance(w, 190, 240);
  const second = w.snapshot().nationals.fr;
  checkDay(second);
  assert.equal(second.defaults, 1);
  assert.ok(['suspension', 'insolvent'].includes(second.fiscal.stage));
  assert.equal(second.debt, first.debt);
  assert.ok(second.budget.arrearsEnd > first.budget.arrearsEnd);
});

test('国内と外国の借款には対応する預金と貸し手の資金移動がある', async () => {
  const w = await start('fr');
  const before = w.snapshot().nationals;
  w.inspect(`bilateral(world, 'fr', 'gb').alliance = true;
    synchronizeRelations(world);`);
  const offered = debtOrder(w, 'foreign', { target: 'gb', amount: 10000 }, true);
  assert.equal(offered.coupon > 0, true);
  assert.equal(debtOrder(w, 'foreign', { target: 'gb', amount: 10000 }).error, undefined);
  assert.equal(debtOrder(w, 'domestic', { amount: 8000 }).error, undefined);
  const issued = w.snapshot().nationals;
  assert.equal(issued.fr.account.treasury, before.fr.account.treasury + 18000);
  assert.equal(issued.gb.account.treasury, before.gb.account.treasury - 10000);
  assert.equal(issued.fr.debt, before.fr.debt + 18000);
  const savings = row => row.householdFunds + row.businessFunds;
  assert.equal(savings(before.fr) - savings(issued.fr), 8000);
  advance(w, 1);
  const after = w.snapshot().nationals;
  checkDay(after.fr);
  checkDay(after.gb);
  assert.equal(after.fr.budget.bondProceeds, 18000);
  assert.equal(after.gb.budget.foreignLending, 10000);
  assert.equal(after.gb.transfers.remittances, Math.round(10000 * offered.coupon / 365000));
});

test('政府の基礎収支が改善すれば交渉・返済条件の変更・再建へ進める', async () => {
  const w = await start('gb');
  w.inspect(`Object.assign(world.nations.states.gb.fiscal, { stage: 'suspension', arrears: { administration: 500000 } });`);
  assert.ok(debtOrder(w, 'restructure', {}, true).error);
  assert.equal(debtOrder(w, 'negotiate').error, undefined);
  assert.ok(debtOrder(w, 'restructure', {}, true).error);
  assert.equal(fiscalOrder(w, { type: 'budget-plan', action: 'emergency' }).error, undefined);
  advance(w, 28);
  const before = w.snapshot().nationals.gb;
  const accord = debtOrder(w, 'restructure', {}, true);
  assert.ok(accord.coupon < before.fiscal.coupons, accord.error);
  assert.equal(debtOrder(w, 'restructure').error, undefined);
  const after = w.snapshot().nationals.gb;
  assert.equal(after.fiscal.stage, 'recovery');
  assert.equal(after.fiscal.restructurings, 1);
  assert.equal(after.debt, before.debt + accord.capitalized);
  assert.deepEqual(after.fiscal.arrears, {});
  advance(w, 130);
  assert.equal(w.snapshot().nationals.gb.fiscal.stage, 'sound');
});

test('配分削減は現金支出を抑え、徴税と軍の維持能力にも影響する', async () => {
  const a = await start('gb'), b = await start('gb');
  const cut = (category, rate) => fiscalOrder(b, { type: 'budget-plan', category, rate });
  assert.equal(cut('army', 50).error, undefined);
  assert.equal(cut('administration', 75).error, undefined);
  for (const world of [a,b]) advance(world, 6);
  const baseline = a.snapshot().nationals.gb.budget, budget = b.snapshot().nationals.gb.budget;
  assert.ok(budget.upkeep < baseline.upkeep);
  assert.ok(budget.tax < baseline.tax);
  assert.ok(budget.administrative < baseline.administrative);
  const training = session => session.snapshot().military.troops.find(([, row]) => row.countryId === 'gb')[1].land.training;
  assert.ok(training(b) < training(a));
});

test('紙幣発行と回収、国有財産の払い下げと保存再開を記帳する', async () => {
  const w = await start('fr');
  const before = w.snapshot().nationals.fr;
  assert.equal(debtOrder(w, 'notes', { amount: 30000 }).error, undefined);
  assert.ok(debtOrder(w, 'notes', { amount: 30000 }).error);
  assert.equal(debtOrder(w, 'sell', { amount: 8000 }).error, undefined);
  const financed = w.snapshot().nationals.fr;
  assert.equal(financed.account.treasury, before.account.treasury + 38000);
  assert.ok(financed.currency < before.currency);
  assert.equal(financed.debt, before.debt);
  assert.equal(debtOrder(w, 'redeem', { amount: 6000 }).error, undefined);
  advance(w, 1);
  const saved = w.snapshot();
  const resumed = await start('fr', { save: JSON.parse(JSON.stringify(saved)) });
  assert.equal(resumed.ready.restored, true);
  const stateDigest = session => sha256(JSON.stringify(session.snapshot()));
  assert.equal(stateDigest(w), stateDigest(resumed));
  for (const session of [w, resumed]) advance(session, 10);
  assert.equal(stateDigest(w), stateDigest(resumed));
});

test('ポルトガルは初期90日で首都を維持し、民間食料不足を解消する', async () => {
  for (const [seed, ai] of [[1790, 'historical'], [1791, 'adaptive']]) {
    const w = await start('pt', { control: 'spectator', seed });
    w.command({ type: 'strategy-ai-mode', mode: ai }, 'strategy-result');
    advance(w, 90, 2400);
    const { nationals, nationalContexts } = w.snapshot();
    assert.equal(nationals.pt.government.seat, 'lisbon');
    assert.equal(nationalContexts.pt.society.civilWar, false);
    assert.equal(nationals.pt.distribution.civilianFoodShortage, 0);
    assert.ok(nationals.pt.account.food > 0);
    checkDay(nationals.pt);
  }
});

test('部分委任中の大口借り入れは承認前に実行されない', async () => {
  const w = await start('fr');
  w.command({ type: 'governance-config', mode: 'partial',
    permissions: { debt: { enabled: true, limit: 45000, orders: ['fiscal-debt'] } } }, 'governance-result');
  const treasury = w.snapshot().nationals.fr.account.treasury;
  assert.ok(w.inspect(`issueAiOrder(world, 'fr', { type: 'fiscal-debt', action: 'notes', amount: 36000 }).pending`));
  assert.equal(w.snapshot().nationals.fr.account.treasury, treasury);
  const [request] = w.snapshot().governance.pending;
  const response = w.command({ type: 'governance-approval', id: request.id, accepted: true }, 'governance-result');
  assert.equal(response.result.error, undefined);
  assert.equal(w.snapshot().nationals.fr.account.treasury, treasury + 36000);
});

test('AIは直接操作中の貸し手から公債資金を引き出せない', async () => {
  const w = await start('gb');
  w.inspect(`bilateral(world, 'fr', 'gb').alliance = true;
    synchronizeRelations(world);`);
  const treasury = w.snapshot().nationals.gb.account.treasury;
  const result = w.inspect("executeWorldOrder(world, 'fr', { type: 'fiscal-debt', action: 'foreign', target: 'gb', amount: 10000 })");
  assert.match(result.error, /プレイヤーの同意/);
  assert.equal(w.snapshot().nationals.gb.account.treasury, treasury);
});
