import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const prior = process.env.PHASE23_ARTIFACT && await loadArtifact(process.env.PHASE23_ARTIFACT);
const rules = JSON.parse(await readFile(new URL('../src/data/national-programmes-1789.json', import.meta.url)));
const day = 24 * HOUR_MS;
const date = Date.UTC(1806, 7, 10);
const open = (nation, save, source = artifact) => openWorker(source, { mode: 'grand-' + nation, seed: 1790, control: 'direct', save });
const order = (worker, id, choice) => worker.command({ type: 'strategy-event', id, choice }, 'strategy-result');

function tick(worker, speed = 240) {
  worker.command({ type: 'set-speed', speed });
  if (worker.time.paused) worker.command({ type: 'toggle-pause' });
  return worker.tick();
}

async function prepare(country) {
  const worker = await open(country);
  const save = worker.snapshot();
  save.time.timestamp = date;
  save.quality.preferences.pause = [];
  const dayNumber = Math.floor(date / day);
  for (const subsystem of [save.history, save.society, save.diplomacy, save.maritime, save.relations]) subsystem.day = dayNumber;
  for (const context of Object.values(save.nationalContexts)) {
    context.society.day = dayNumber;
    context.economy.lastSettledDay = dayNumber;
  }
  save.economy.lastSettledDay = dayNumber;
  save.population.month = save.development.month = 1806 * 12 + 7;
  const own = save.nationals[country];
  own.government.legitimacy = save.politics.legitimacy = 78;
  own.credit = 79;
  own.debt = country === 'pt' || country === 'es' ? own.account.civilianWorkers * 23 : Math.min(own.debt, own.account.civilianWorkers * 10);
  save.economy.account.treasury = own.account.treasury = 500000;
  for (const id of ['cadastre', 'public-credit', 'elementary']) save.development.nations[country].completed[id] = Date.UTC(1790, 1, 1);
  for (const [id, actor, choice] of [['estates', 'fr', 'assembly'], ['at-diets', 'at', 'restore'], ['pl-may', 'pl', 'charter']]) {
    save.history.events[id] = { country: actor, opened: date - day * 2, expires: date + day, choice, resolvedAt: date - day };
  }
  for (const [a, b] of [['gb','nl'], ['gb','pt'], ['at','ru'], ['at','es'], ['pt','es'], ['at','pl']]) {
    save.relations.pairs[[a,b].sort().join(':')].opinion = 62;
  }
  const sandbox = await open(country, save);
  assert.ok(sandbox.ready.restored, country);
  tick(sandbox);
  return sandbox;
}

for (const [country, profile] of Object.entries(rules.profiles)) {
  test(country + 'は第3の進路を共通命令で実施し、実際の資産・条約・法の状態が変わる', async () => {
    const route = profile.tracks.at(-1);
    const definition = rules.events.find(row => row.id === profile.event);
    const action = definition.choices.find(row => row.id === route.id).action;
    const worker = await prepare(country);
    const before = worker.snapshot();
    assert.equal(before.history.events[profile.event]?.choice, null, country);
    const response = order(worker, profile.event, route.id);
    assert.ok(response.result.title, response.result.error);
    assert.equal(response.strategy.programme.selected, route.name);
    assert.equal(response.strategy.programme.milestone.event, route.followup);
    const after = worker.snapshot();
    const choice = after.history.events[profile.event];
    assert.equal(choice.programmeEvidence.action, action.kind);
    assert.ok(order(worker, profile.event, profile.tracks[0].id).result.error);
    const actor = after.nationals[country];
    const other = choice.programmeEvidence.target;
    switch (action.kind) {
      case 'works':
        assert.equal(actor.account.treasury, before.nationals[country].account.treasury - choice.programmeEvidence.cost);
        assert.ok(worker.inspect(`[...world.construction.current.values()].some(row => row.type === ${JSON.stringify(action.project)} && row.remaining > 0)`));
        break;
      case 'autonomy':
        assert.ok(action.provinces.every(id => actor.autonomousProvinces[id] > after.time.timestamp));
        assert.ok(choice.programmeEvidence.cost > 0);
        break;
      case 'bond':
        assert.ok(actor.transfers.bondProceeds > 0 && actor.transfers.bondProceeds <= action.amount);
        assert.equal(actor.account.treasury - before.nationals[country].account.treasury, actor.transfers.bondProceeds);
        assert.equal(actor.debt - before.nationals[country].debt, actor.transfers.bondProceeds);
        assert.equal(before.nationals[country].householdFunds + before.nationals[country].businessFunds -
          actor.householdFunds - actor.businessFunds, actor.transfers.bondProceeds);
        break;
      case 'dynasty':
      case 'pact': {
        const pair = after.relations.pairs[[country, other].sort().join(':')];
        assert.ok(action.kind === 'dynasty' ? pair.dynasty : pair.nonAggressionUntil > after.relations.day);
        break;
      }
      case 'colony':
        assert.ok(after.colonies[action.colony].autonomy > before.colonies[action.colony].autonomy);
        break;
      default:
        assert.fail('実際の効果を検証する分岐がありません。');
    }
    const restored = await open(country, after);
    assert.equal(restored.ready.restored, true);
    assert.equal(restored.ready.strategy.programme.selected, route.name);
  });
}

function advanceToMilestone(worker, id) {
  const event = `Boolean(world.history.events[${JSON.stringify(id)}])`;
  for (let i = 0; i < 26 && !worker.inspect(event); i++) tick(worker, 2400);
  assert.equal(worker.inspect(event), true, id + ' が期限内に開く');
}

test('ポルトガル以外の第3進路でも、採択から固有の決定まで進める', async () => {
  const followups = {
    fr: 'dijon', gb: 'warehouse', at: 'passage', pr: 'forge',
    ru: 'pact', es: 'cuba', nl: 'market', pl: 'pact',
  };
  for (const [country, choice] of Object.entries(followups)) {
    const worker = await prepare(country);
    const profile = rules.profiles[country];
    const path = profile.tracks.at(-1);
    assert.ok(order(worker, profile.event, path.id).result.title);
    advanceToMilestone(worker, path.followup);
    const result = order(worker, path.followup, choice).result;
    assert.ok(result.title, country + ' · ' + result.error);
    assert.equal(worker.snapshot().history.events[path.followup].choice, choice);
  }
});

test('ポルトガルの新ルートは農場が開くまで代替調達を出さず、契約した穀物を実際に受け取る', async () => {
  const worker = await prepare('pt');
  assert.ok(order(worker, 'pt-atlantic', 'provisions').result.title);
  tick(worker);
  assert.equal(worker.snapshot().history.events['pt-provision-pact'], undefined);
  advanceToMilestone(worker, 'pt-provision-pact');
  const before = worker.snapshot();
  assert.ok(before.history.events['pt-provision-pact'], '農場が完成すると節目が開く');
  const decision = order(worker, 'pt-provision-pact', 'grain');
  assert.ok(decision.result.title, decision.result.error);
  const chosen = worker.snapshot();
  const target = chosen.history.events['pt-provision-pact'].programmeEvidence.target;
  assert.equal(chosen.nationals.pt.account.treasury, before.nationals.pt.account.treasury);
  tick(worker);
  const trade = worker.snapshot();
  assert.ok(trade.nationals.pt.lastTrade[target + ':food'].paid);
  assert.equal(trade.nationals.pt.inventories.food.imports - trade.nationals.pt.inventories.food.colonialImports,
    trade.nationals[target].inventories.food.exports);
});

test('ポルトガル情勢AIは穀物価格を考慮して平時の進路を決める', async () => {
  for (const [foodPrice, expected] of [[100, 'neutral'], [130, 'provisions']]) {
    const worker = await prepare('pt');
    const decision = worker.inspect(`(() => {
      world.strategy.mode = 'adaptive';
      const nation = world.nations.states.pt;
      nation.market.food = ${foodPrice};
      nation.distribution.civilianFoodShortage = 0;
      nation.budget.net = 0;
      configureGovernance(world, { mode: 'delegated' });
      world.history.day--;
      advanceHistory(world);
      return world.history.events['pt-atlantic'].choice;
    })()`);
    assert.equal(decision, expected, '食料価格指数 ' + foodPrice);
  }
});

test('混合委任は議会方針からの公債発行にも債務分野の金額上限を適用する', async () => {
  const worker = await prepare('gb');
  const authority = worker.inspect(`(() => {
    configureGovernance(world, { mode: 'partial' });
    const loan = { type: 'history-choice', event: 'gb-parliament', choice: 'credit' };
    const decision = world.programmeEvents.get(loan.event).choices.find(row => row.id === loan.choice);
    const principal = quoteProgrammeAction(world, 'gb', decision.action).amount;
    const permission = world.governance.permissions.debt;
    Object.assign(permission, { enabled: true, limit: principal - 1, orders: ['fiscal-debt'] });
    const deny = programmeAuthority(world, 'gb', loan);
    permission.limit = principal;
    return [deny, programmeAuthority(world, 'gb', loan)];
  })()`);
  assert.deepEqual(authority.map(row => row.allowed), [false, true]);
  assert.match(order(worker, 'gb-parliament', 'credit').result.error, /委任中/);
});

test('公開v27で採択済みの進路を保持して、新版でも別進路の再採択を防ぐ', { skip: !prior }, async () => {
  const configured = await prepare('fr');
  const old = await open('fr', configured.snapshot(), prior);
  assert.ok(old.ready.restored);
  assert.ok(order(old, 'fr-settlement', 'civil').result.title);
  const original = old.snapshot();
  const current = await open('fr', original);
  assert.ok(current.ready.restored);
  assert.equal(current.ready.strategy.programme.selected, '法典と商業による安定');
  assert.equal(current.ready.strategy.programme.tracks.length, 3);
  assert.deepEqual(current.snapshot().nationals.fr.account, original.nationals.fr.account);
  assert.ok(order(current, 'fr-settlement', 'compact').result.error);
});
