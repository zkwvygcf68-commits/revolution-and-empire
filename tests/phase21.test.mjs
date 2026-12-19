import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advanceCivicMovement, civicMovement, postwarMandate } from '../src/civic-movements.js';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const day = HOUR_MS * 24;
const open = (id, options) => openWorker(artifact, { mode: `grand-${id}`, seed: 1790, atlas: 'expanded', ...options });

function advance(worker, days = 1) {
  const end = worker.time.timestamp + days * day;
  worker.command({ type: 'set-speed', speed: 240 });
  while (worker.time.timestamp < end) {
    if (worker.time.paused) worker.command({ type: 'toggle-pause' });
    worker.tick();
  }
  worker.command({ type: 'pause' });
}

test('同じ不満は終戦後も表明できるが、武装再発には持続する新たな悪化が必要', () => {
  const thresholds = { petition: 60, riot: 71 };
  const famine = { food: 48, tax: 12, fiscal: 3, law: 5, levy: 0, backlash: 0 };
  const region = { movement: civicMovement(0) };
  let formed = false;
  for (let when = 1; when < 70; when++) formed ||= advanceCivicMovement(region, when, 84, famine, thresholds, 60);
  assert.ok(formed);
  postwarMandate(region, 'autonomy', 70);
  region.movement = civicMovement(70);
  for (let when = 71; when < 800; when++) assert.equal(advanceCivicMovement(region, when, 84, famine, thresholds, 60), false);
  assert.equal(region.movement.stage, 'split');
  assert.equal(region.movement.demand, 'food');
  const breached = { ...famine, levy: 44 };
  for (let when = 800; when < 823; when++) assert.equal(advanceCivicMovement(region, when, 90, breached, thresholds, 60), false);
  assert.equal(advanceCivicMovement(region, 823, 90, breached, thresholds, 60), true);
});

test('戦後条件は地域に記録され、自治を選んだ内戦から保存して再開できる', async () => {
  const worker = await open('fr');
  const before = worker.inspect(`(() => {
    const region = world.society.regions.get('paris-basin');
    for (const pop of region.pops) pop.anger = 95;
    Object.assign(region.movement, { stage: 'split', organization: 80, radicalism: 78, demand: 'food',
      grievances: { food: 32, tax: 21, draft: 4, rights: 8, government: 3 } });
    startRebellion(world, region);
    const faction = region.rebellion;
    faction.started -= 65;
    world.society.civilWar = true;
    world.military.territory.get('melun').controllerId = 'rev';
    return { supporters: faction.support, fighters: faction.split.soldiers };
  })()`);
  assert.ok(before.supporters > before.fighters);
  const result = worker.command({ type: 'revolution-accord', action: 'autonomy' }, 'world-diplomatic-result');
  assert.equal(result.result.error, undefined);
  const saved = worker.snapshot();
  assert.equal(saved.society.civilWar, false);
  const region = new Map(saved.society.regions).get('paris-basin');
  assert.equal(region.settlement.outcome, 'autonomy');
  assert.equal(region.settlement.grievances.food, 32);
  const resumed = await open('fr', { save: saved });
  assert.equal(resumed.ready.restored, true);
  assert.deepEqual(new Map(resumed.snapshot().society.regions).get('paris-basin').settlement, region.settlement);
});

test('ポルトガル向けの小口輸入は支払われた穀物と国庫を両国で同額・同量ずつ移す', async () => {
  const worker = await open('pt');
  const result = worker.command({ type: 'trade-order', action: 'contract', countryId: 'es', good: 'food', units: 250 }, 'maritime-result');
  assert.equal(result.result.error, undefined);
  const checks = worker.inspect(`(() => {
    const buyer = world.nations.states.pt, seller = world.nations.states.es;
    const before = [buyer.account.food + seller.account.food, buyer.account.treasury + seller.account.treasury];
    const deals = settleImports(world, 'pt', world.maritime.contracts, {});
    return { before, after: [buyer.account.food + seller.account.food, buyer.account.treasury + seller.account.treasury],
      deal: Object.values(deals)[0], imported: buyer.transfers.imports.food, exported: seller.transfers.exports.food };
  })()`);
  assert.deepEqual(checks.before, checks.after);
  assert.equal(checks.deal.paid, true);
  assert.equal(checks.imported, 250);
  assert.equal(checks.exported, 250);
});

test('年間台帳は決済した日だけを積み上げ、再開前後で同じ生産と収支になる', async () => {
  const session = await open('fr');
  let expected = 0;
  for (let dayIndex = 1; dayIndex <= 4; dayIndex++) {
    advance(session);
    const nation = session.snapshot().nationals.fr;
    expected += nation.budget.net;
    const ledger = nation.annualEconomy[1789];
    assert.equal(ledger.days, dayIndex);
    assert.equal(ledger.balance, expected);
    assert.ok(ledger.output > ledger.consumption);
  }
  const save = session.snapshot();
  assert.equal(save.version, 29);
  const resumed = await open('fr', { save });
  assert.equal(resumed.ready.restored, true);
  for (const worker of [session, resumed]) advance(worker, 3);
  assert.deepEqual(session.snapshot().nationals.fr.annualEconomy, resumed.snapshot().nationals.fr.annualEconomy);
  const statistics = session.command({ type: 'world-statistics', metric: 'annualBalance', focus: 'fr' }, 'world-statistics').view;
  assert.equal(statistics.rows.find(row => row.id === 'fr').value.value, session.snapshot().nationals.fr.annualEconomy[1789].balance);
});

test('先行償還は英国の運転資金を使い切らず、元本と各日の支払いが閉じる', async () => {
  const worker = await open('gb');
  advance(worker, 4);
  const { budget, debt } = worker.snapshot().nationals.gb;
  assert.ok(debt > 0);
  assert.ok(budget.startingTreasury < budget.reserve * 3);
  assert.equal(budget.principalPaid, 0);
  assert.equal(budget.startingTreasury + budget.net + budget.borrowing - budget.repayment + budget.unpaid, budget.endingTreasury);
});

test('基礎収支に余裕のある戦時政府は資金不足を民間貯蓄からの公債で補う', async () => {
  const worker = await open('gb', { control: 'spectator' });
  advance(worker);
  const issue = worker.inspect(`(() => {
    const state = world.nations.states.gb;
    const war = applyRelationCommand(world, 'gb', { type: 'war', target: 'fr' });
    if (war.error) return war;
    state.account.treasury = Math.floor(state.budget.reserve * .84);
    state.credit = 74;
    state.fiscal.primaryBalance = state.budget.interest * 2;
    state.budget.net = state.budget.interest;
    const creditAct = commandWestminster(world, 'gb', 'credit');
    if (creditAct.error) return creditAct;
    const funds = state.householdFunds + state.businessFunds;
    const debt = state.debt;
    const cash = state.account.treasury;
    planNationalFinance(world, 'gb');
    return { bonds: state.transfers.bondProceeds, debt: state.debt - debt, cash: state.account.treasury - cash,
      savings: funds - state.householdFunds - state.businessFunds };
  })()`);
  assert.ok(issue.bonds > 0, issue.error);
  assert.equal(issue.bonds, issue.debt);
  assert.equal(issue.bonds, issue.cash);
  assert.equal(issue.bonds, issue.savings);
});

test('v25の公開セーブは架空の暦年資料を追加せず、次の決済から積算する',
  { skip: !process.env.PHASE20_ARTIFACT }, async () => {
    const previous = await loadArtifact(process.env.PHASE20_ARTIFACT);
    const original = await openWorker(previous, { mode: 'grand-pt', seed: 1790, atlas: 'expanded' });
    advance(original, 3);
    const saved = original.snapshot();
    assert.equal(saved.version, 25);
    const updated = await open('pt', { save: saved });
    assert.equal(updated.ready.restored, true);
    assert.deepEqual(updated.snapshot().nationals.pt.account, saved.nationals.pt.account);
    assert.equal(updated.snapshot().nationals.pt.annualEconomy, undefined);
    advance(updated, 2);
    assert.equal(updated.snapshot().nationals.pt.annualEconomy[1789].days, 2);
  });
