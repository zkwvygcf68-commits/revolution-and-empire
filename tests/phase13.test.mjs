import assert from 'node:assert/strict';
import test from 'node:test';
import { loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const open = (save, observe = 'fr', campaign = artifact) =>
  openWorker(campaign, { mode: 'grand-fr', save, observe, seed: 1790, control: 'spectator' });

function advance(worker) {
  worker.command({ type: 'set-speed', speed: 2400 });
  if (worker.time.paused) worker.command({ type: 'toggle-pause' });
  worker.tick();
  if (!worker.time.paused) worker.command({ type: 'toggle-pause' });
}

test('国家別の長期目標と年間計画は観察対象によらず、保存から再開できる', async () => {
  const [left, right] = await Promise.all([open(undefined, 'gb'), open(undefined, 'pr')]);
  advance(left);
  advance(right);
  const strategy = left.snapshot().relations.nationalAi;
  assert.deepEqual(strategy, right.snapshot().relations.nationalAi);
  assert.equal(strategy.plans.gb.goal, 'overseas');
  assert.equal(strategy.plans.pr.goal, 'expansion');
  assert.ok(strategy.plans.gb.policy.navalTarget > strategy.plans.pr.policy.navalTarget);
  assert.deepEqual(strategy.plans.gb.policy.research, ['navy', 'industry']);
  assert.deepEqual(strategy.plans.pr.policy.research, ['army', 'administration']);
  const view = left.command({ type: 'governance-observe', country: 'pr' }, 'governance-state').view;
  assert.equal(view.nation.strategy.goal, 'expansion');
  assert.deepEqual(left.snapshot().relations.nationalAi, strategy);
  const reopened = await open(left.snapshot(), 'pr');
  assert.ok(reopened.ready.restored);
  assert.deepEqual(reopened.snapshot().relations.nationalAi, strategy);
  advance(left);
  advance(reopened);
  assert.deepEqual(reopened.snapshot().relations.nationalAi, left.snapshot().relations.nationalAi);
  assert.deepEqual(reopened.snapshot().nationals, left.snapshot().nationals);
});

test('食料と資金の危機が長期戦略と政策を上書きし、政体と戦争疲弊が行動特性に作用する', async () => {
  const worker = await open();
  advance(worker);
  const output = worker.inspect(`(() => {
    const nation = world.nations.states.gb;
    const before = nationalPlan(world, 'gb');
    nation.credit = 16;
    nation.fiscal.stage = 'insolvent';
    nation.account.treasury = 0;
    nation.account.food = 0;
    nation.distribution.civilianFoodShortage = Math.round(nation.budget.civilianFood * .85);
    nation.fatigue = 86;
    nation.regime = 'republic';
    refreshNationalAi(world);
    return { before, after: nationalPlan(world, 'gb') };
  })()`);
  assert.equal(output.before.goal, 'overseas');
  assert.equal(output.after.goal, 'survival');
  assert.ok(output.after.crises.food >= 60);
  assert.ok(output.after.crises.bankruptcy >= 60);
  assert.ok(output.after.traits.reform > output.before.traits.reform);
  assert.ok(output.after.traits.aggression < output.before.traits.aggression);
  assert.equal(output.after.policy.grainReserve, 9);
  assert.equal(output.after.policy.expenditure.court, 50);
});

test('未登録の対立も実際の国境変更と隣国の軍備によって変化する', async () => {
  const worker = await open();
  advance(worker);
  const output = worker.inspect(`(() => {
    const pair = bilateral(world, 'fr', 'sa');
    pair.opinion = -49;
    const before = assessBilateralInterests(world, collectAiWorld(world), 'fr', 'sa');
    const lyon = world.military.territory.get('lyon');
    lyon.ownerId = lyon.controllerId = 'sa';
    world.military.troops.set('sardinian-rearmament', { countryId: 'sa', soldiers: 7000, morale: 68 });
    const after = assessBilateralInterests(world, collectAiWorld(world), 'fr', 'sa', before);
    return { before, after, scripted: world.relationRules.priorities.some(row =>
      row.countries.includes('fr') && row.countries.includes('sa')) };
  })()`);
  assert.equal(output.scripted, false);
  assert.notEqual(output.before.signature, output.after.signature);
  assert.ok(output.after.armament > 0 && output.after.change > 0 && output.after.claim > 0);
  assert.ok(output.after.tension > output.before.tension);
});

test('穀物の緊急援助は輸送可能なときだけ送受の在庫と輸送費を一致させる', async () => {
  const worker = await open();
  advance(worker);
  const output = worker.inspect(`(() => {
    const sender = world.nations.states.fr;
    const receiver = world.nations.states.sa;
    bilateral(world, 'fr', 'sa').opinion = 32;
    sender.account.food = 2000000;
    sender.account.treasury = 200000;
    receiver.account.food = 0;
    receiver.embargoes = ['fr'];
    const blocked = quoteGrainAid(world, 'fr', 'sa');
    receiver.embargoes = [];
    const quote = quoteGrainAid(world, 'fr', 'sa');
    const result = issueAiOrder(world, 'fr', { type: 'grain-aid', target: 'sa' });
    const retry = issueAiOrder(world, 'fr', { type: 'grain-aid', target: 'sa' });
    return { blocked, quote, result, retry, stock: sender.account.food, received: receiver.account.food,
      treasury: sender.account.treasury, outgoing: sender.transfers.exports.food,
      incoming: receiver.transfers.imports.food };
  })()`);
  assert.ok(output.blocked.error);
  assert.ok(output.result.units >= 1000, output.result.error);
  assert.equal(2000000 - output.stock, output.result.units);
  assert.equal(output.received, output.result.units);
  assert.equal(200000 - output.treasury, output.quote.freight);
  assert.equal(output.outgoing, output.incoming);
  assert.ok(output.retry.error);
});

test('同一の失敗命令は拒否理由と再評価時期を保存し、判断ログを連続して消費しない', async () => {
  const worker = await open();
  advance(worker);
  const result = worker.inspect(`(() => {
    const order = { type: 'war', target: 'fr' };
    const count = () => world.governance.totals.diplomacy?.blocked ?? 0;
    const before = count();
    const first = issueAiOrder(world, 'fr', order);
    const second = issueAiOrder(world, 'fr', order);
    return { first, second, before, after: count(), log: world.governance.decisions.at(-1),
      failures: Object.values(world.relations.nationalAi.rejected), now: world.time.timestamp };
  })()`);
  assert.ok(result.first.error);
  assert.equal(result.first.error, result.second.error);
  assert.equal(result.after - result.before, 1);
  assert.equal(result.log.adopted, 'blocked');
  assert.ok(result.log.fallback);
  assert.ok(result.failures.some(row => row.error === result.first.error && row.until > result.now && row.repeats === 1));
});

test('実際のPhase 12セーブは世界の財政と日時を維持してv18へ移行する',
  { skip: !process.env.PHASE12_ARTIFACT }, async () => {
    const old = await open(undefined, 'gb', await loadArtifact(process.env.PHASE12_ARTIFACT));
    advance(old);
    const previous = old.snapshot();
    assert.equal(previous.version, 17);
    const restored = await open(previous, 'gb');
    assert.ok(restored.ready.restored);
    const updated = restored.snapshot();
    assert.equal(updated.version, 26);
    assert.equal(updated.time.timestamp, previous.time.timestamp);
    assert.deepEqual(updated.nationals, previous.nationals);
    advance(restored);
    assert.ok(restored.snapshot().relations.nationalAi.plans.gb);
  });
