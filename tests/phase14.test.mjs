import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const open = (options = {}, baseline = artifact) =>
  openWorker(baseline, { mode: 'grand-fr', control: 'direct', seed: 1790, ...options });
const army = (save, id) => new Map(save.military.troops).get(id);
const plan = (worker, fields) => worker.command({ type: 'preview-operation', ...fields }, 'operation-preview').result;
const order = (worker, action, fields) =>
  worker.command({ type: 'land-operation', action, ...fields }, 'formation-result').result;
const formation = (worker, action, fields, preview = false) =>
  worker.command({ type: preview ? 'preview-formation' : 'issue-formation', action, ...fields },
    preview ? 'formation-preview' : 'formation-result').result;

function passDays(worker, days) {
  const target = worker.time.timestamp + days * 24 * HOUR_MS;
  worker.command({ type: 'set-speed', speed: days % 10 === 0 ? 2400 : 240 });
  while (worker.time.timestamp < target) {
    if (worker.time.paused) worker.command({ type: 'toggle-pause' });
    worker.tick();
  }
  assert.equal(worker.time.timestamp, target);
  if (!worker.time.paused) worker.command({ type: 'toggle-pause' });
}

test('共同作戦は二段階の行軍、携行物資、道路容量、費用を見積もり、防衛行動を段階進行する', async () => {
  const worker = await open();
  const command = { kind: 'defence', armyIds: ['north', 'rhine'], stagingId: 'paris', destinationId: 'reims' };
  const before = worker.snapshot();
  const single = plan(worker, { ...command, armyIds: ['north'] });
  const forecast = plan(worker, command);
  assert.ok(!forecast.error, forecast.error);
  assert.ok(forecast.demand > single.demand);
  assert.ok(forecast.projectedExpense > single.projectedExpense);
  assert.ok(forecast.hours > 0 && forecast.capacity > 0 && forecast.reserveDays > 0);
  assert.deepEqual(worker.snapshot(), before);
  assert.ok(plan(worker, { ...command, kind: 'offensive' }).error);
  const result = order(worker, 'launch-operation', command);
  assert.ok(result.operationId, result.error);
  const id = result.operationId;
  passDays(worker, 40);
  const finished = worker.snapshot();
  assert.equal(finished.land.orders[id].status, 'complete');
  assert.ok(finished.land.orders[id].endedAt - finished.land.orders[id].reachedAt >= 14 * 24 * HOUR_MS);
  assert.equal(army(finished, 'north').provinceId, 'reims');
  assert.equal(army(finished, 'rhine').provinceId, 'reims');
  assert.equal(finished.land.strategy.activity.fr['defence:complete'], 1);
});

test('携行物資のない軍は補給断絶時に攻勢に出られず、同じ命令を実行しても出発しない', async () => {
  const worker = await open();
  const war = worker.command({ type: 'world-diplomatic-order', action: 'war', countryId: 'at' }, 'world-diplomatic-result');
  assert.ok(!war.result.error, war.result.error);
  const verdict = worker.inspect(`(() => {
    const army = world.military.troops.get('north');
    army.provinceId = 'lille';
    for (const good of Object.keys(army.land.stocks)) army.land.stocks[good] = 0;
    world.military.depots = world.military.depots.filter(row => row.countryId !== 'fr');
    world.nations.states.fr.distribution = { foodRate: 0, equipmentRate: 0 };
    const command = { action: 'launch-operation', kind: 'offensive', armyIds: ['north'], destinationId: 'brussels' };
    return { quote: quoteOperation(world, 'fr', command), order: commandOperation(world, 'fr', command), issued: army.order };
  })()`);
  assert.match(verdict.quote.error, /補給/);
  assert.equal(verdict.order.error, verdict.quote.error);
  assert.equal(verdict.issued, null);
});

test('復員者の一部を予備役とし、召集は一度だけ労働力・在庫・国庫を消費して訓練に入る', async () => {
  const worker = await open();
  const opening = worker.snapshot();
  const released = formation(worker, 'demobilize', { armyId: 'north' });
  assert.ok(!released.error, released.error);
  const before = worker.snapshot();
  assert.equal(before.economy.account.civilianPopulation - opening.economy.account.civilianPopulation, army(opening, 'north').soldiers);
  assert.ok(before.land.strategy.reserves.fr >= 1200);
  const fields = { provinceId: 'paris', amount: 1200, template: 'line' };
  const regular = formation(worker, 'raise', fields, true);
  const reserve = formation(worker, 'raise', { ...fields, recruitment: 'reserve' }, true);
  assert.ok(!reserve.error, reserve.error);
  assert.ok(reserve.hours < regular.hours);
  assert.ok(formation(worker, 'raise', { ...fields, recruitment: 'emergency' }, true).error);
  const started = formation(worker, 'raise', { ...fields, recruitment: 'reserve' });
  assert.ok(!started.error, started.error);
  const after = worker.snapshot();
  assert.equal(before.land.strategy.reserves.fr - after.land.strategy.reserves.fr, 1200);
  assert.equal(before.economy.account.civilianWorkers - after.economy.account.civilianWorkers, 1200);
  assert.equal(before.economy.account.equipment - after.economy.account.equipment, reserve.equipmentCost);
  assert.equal(before.economy.account.treasury - after.economy.account.treasury, reserve.cashCost);
  assert.ok(formation(worker, 'raise', { ...fields, recruitment: 'reserve' }).error);
  assert.deepEqual(worker.snapshot(), after);
});

test('上陸は兵力枠・港の条件・海上経路を確認し、海軍の輸送状態として保存する', async () => {
  const worker = await open({ mode: 'grand-gb' });
  const war = worker.command({ type: 'world-diplomatic-order', action: 'war', countryId: 'fr' }, 'world-diplomatic-result');
  assert.ok(!war.result.error, war.result.error);
  const { newArmyId, error } = formation(worker, 'split', { armyId: 'british-home', amount: 1200 });
  assert.ok(newArmyId, error);
  const command = { kind: 'landing', armyIds: [newArmyId], fleetId: 'home', destinationId: 'rouen' };
  assert.ok(plan(worker, { ...command, fleetId: '?' }).error);
  const forecast = plan(worker, command);
  assert.ok(!forecast.error, forecast.error);
  const result = order(worker, 'launch-operation', command);
  assert.ok(result.operationId, result.error);
  const saved = worker.snapshot();
  assert.equal(army(saved, newArmyId).embarked, 'home');
  assert.equal(saved.maritime.fleets.find(row => row.id === 'home').order.portId, 'rouen');
  const restored = await open({ mode: 'grand-gb', save: saved });
  assert.ok(restored.ready.restored);
  assert.deepEqual(restored.snapshot().land.orders, saved.land.orders);
});

test('戦域割当は主戦場・副次戦場と予備隊を兵力目標から配分し、観察切替で変化しない', async () => {
  const worker = await open({ control: 'spectator', observe: 'gb' });
  passDays(worker, 20);
  const original = worker.snapshot();
  const active = Object.values(original.land.strategy.countries).filter(row => row.atWar && row.fronts.length);
  assert.ok(active.length > 0);
  assert.ok(active.every(row => row.fronts.reduce((sum, front) => sum + front.allocation, 0) <= row.target + 2));
  assert.ok(active.some(row => row.fronts[0].allocation > 0));
  const switched = worker.command({ type: 'governance-observe', country: 'ru' }, 'governance-state').view;
  assert.deepEqual(switched.nation.theater, original.land.strategy.countries.ru);
  assert.deepEqual(worker.snapshot(), original);
});

test('方面軍AIは戦争目的に合わせ、既存の軍を共通命令で要塞攻略へ割り当てる', async () => {
  const worker = await open();
  passDays(worker, 1);
  const war = worker.command({ type: 'world-diplomatic-order', action: 'war', countryId: 'at' }, 'world-diplomatic-result');
  assert.ok(!war.result.error, war.result.error);
  worker.command({ type: 'governance-config', mode: 'delegated' }, 'governance-result');
  const result = worker.inspect(`(() => {
    const aim = bilateral(world, 'fr', 'at').war.aims.fr;
    aim.provinceId = 'brussels';
    const nation = world.nations.states.fr;
    nation.credit = 85;
    nation.account.treasury = 3000000;
    nation.distribution = { foodRate: 1, equipmentRate: 1 };
    for (const army of world.military.troops.values()) {
      if (army.countryId === 'at') army.provinceId = 'vienna';
      if (!['north','rhine'].includes(army.id)) continue;
      army.provinceId = 'lille';
      for (const good of Object.keys(army.land.stocks)) army.land.stocks[good] = 100000;
    }
    const map = refreshNationalAi(world);
    advanceTheaters(world, map);
    return { published: world.land.strategy.countries.fr, orders: Object.values(world.land.orders),
      decisions: world.governance.decisions.filter(row => row.country === 'fr') };
  })()`);
  assert.equal(result.published.fronts[0].target, 'brussels');
  assert.ok(result.orders.some(row => row.countryId === 'fr' && row.kind === 'siege' &&
    row.destinationId === 'brussels' && row.armyIds.includes('north')));
  assert.ok(result.decisions.some(row => row.action === 'land-operation' && row.adopted === 'accepted'));
});

test('Phase 13公開版のv18セーブは進行中の作戦と兵力を維持してv19に移行する',
  { skip: !process.env.PHASE13_ARTIFACT }, async () => {
    const old = await open({}, await loadArtifact(process.env.PHASE13_ARTIFACT));
    assert.ok(order(old, 'launch-operation', { armyIds: ['north'], destinationId: 'paris' }).operationId);
    const save = old.snapshot();
    assert.equal(save.version, 18);
    const worker = await open({ save });
    assert.ok(worker.ready.restored);
    const updated = worker.snapshot();
    assert.equal(updated.version, 20);
    assert.equal(updated.time.timestamp, save.time.timestamp);
    assert.deepEqual(updated.military, save.military);
    assert.deepEqual(updated.land.orders, save.land.orders);
    assert.deepEqual(updated.land.strategy.reserves, {});
  });

test('利払い猶予中は戦費を公債で補った後の不足分だけを未払いとして配分する', async () => {
  const worker = await open();
  const branches = worker.inspect(`(() => {
    const nation = world.nations.states.pl;
    const fiscalDate = worldDay(world.time.timestamp);
    nation.fiscal.grace = fiscalDate + 8;
    nation.debt = 0;
    nation.credit = 70;
    nation.householdFunds = 100000;
    const revenues = { tax: 2468, facilities: 122 };
    const costs = { army: 1027, navy: 0, administration: 2456, court: 37, works: 165,
      storage: 69, education: 48, research: 14, colonial: 0, relief: 61, interest: 140 };
    const pay = borrowingCeiling => settlePublicFinance({ nation, financeProfile: publicFinanceProfile(world, 'pl'),
      fiscalDate, borrowingCeiling }, { treasury: 1170 }, revenues, costs, 0, { total: 140, domestic: 140, foreign: [] });
    return [pay(Infinity), pay(200)];
  })()`);
  for (const { budget, fiscal } of branches) {
    assert.ok(Object.values(budget.settled).every(row => row.paid >= 0 && row.paid <= row.due));
    assert.ok(Object.values(fiscal.arrears).every(value => value > 0));
    assert.equal(budget.endingTreasury, budget.startingTreasury + budget.net + budget.borrowing + budget.unpaid);
  }
  assert.equal(branches[0].budget.borrowing, 257);
  assert.equal(branches[0].budget.unpaid, 0);
  assert.deepEqual(branches[0].fiscal.arrears, {});
  assert.equal(branches[1].budget.unpaid, 57);
  assert.deepEqual(branches[1].fiscal.arrears, { interest: 57 });
});
