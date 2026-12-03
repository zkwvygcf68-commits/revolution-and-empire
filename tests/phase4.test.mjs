import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const open = save => openWorker(artifact, { mode: 'grand-fr', save });
const day = 24 * HOUR_MS;
const goods = ['food', 'equipment', 'fodder', 'ammunition'];
const army = (save, id) => new Map(save.military.troops).get(id);

function command(session, action, fields = {}) {
  const { result } = session.command({ type: 'issue-formation', action, ...fields }, 'formation-result');
  assert.equal(result.error, undefined);
  return result;
}

function operation(session, action, fields = {}) {
  const { result } = session.command({ type: 'land-operation', action, ...fields }, 'formation-result');
  assert.equal(result.error, undefined);
  return result;
}

function play(session, days, speed = 24) {
  const until = session.time.timestamp + days * day;
  session.command({ type: 'set-speed', speed });
  while (session.time.timestamp < until && !session.time.ended) {
    if (session.time.paused) session.command({ type: 'toggle-pause' });
    session.tick();
  }
  assert.equal(session.time.timestamp, until);
}

test('split, merge, refit and demobilization conserve soldiers and physical army stocks', async () => {
  const session = await open();
  const before = session.snapshot();
  const original = army(before, 'north');
  const { newArmyId } = command(session, 'split', { armyId: 'north', amount: 2500 });
  const split = session.snapshot();
  const [left, right] = ['north', newArmyId].map(id => army(split, id));
  assert.equal(left.soldiers + right.soldiers, original.soldiers);
  assert.equal(left.authorizedStrength + right.authorizedStrength, original.authorizedStrength);
  for (const good of goods) assert.equal(left.land.stocks[good] + right.land.stocks[good], original.land.stocks[good]);
  const details = session.message('formation-result').armies.find(row => row.id === newArmyId);
  assert.equal(details.land.units.reduce((sum, row) => sum + row.count, 0), right.soldiers);
  command(session, 'merge', { armyId: 'north', otherArmyId: newArmyId });
  const merged = session.snapshot();
  assert.deepEqual(army(merged, 'north').land.stocks, original.land.stocks);
  assert.equal(army(merged, newArmyId).soldiers, 0);
  const refit = session.command({ type: 'preview-formation', action: 'refit', armyId: 'north', template: 'mobile' }, 'formation-preview').result;
  assert.ok(refit.equipment > 0, refit.error);
  command(session, 'refit', { armyId: 'north', template: 'mobile' });
  const fitted = session.snapshot();
  assert.equal(army(fitted, 'north').land.template, 'mobile');
  assert.equal(fitted.economy.account.equipment, merged.economy.account.equipment - refit.equipment);
  command(session, 'demobilize', { armyId: 'north' });
  const released = session.snapshot();
  assert.equal(army(released, 'north').soldiers, 0);
  assert.equal(released.economy.account.civilianPopulation, before.economy.account.civilianPopulation + original.soldiers);
  for (const good of goods) assert.equal(released.economy.account[good], fitted.economy.account[good] + original.land.stocks[good]);
});

test('the national ledger debits physical shipments and deliveries reconcile on resume', async () => {
  const session = await open();
  play(session, 1);
  const enRoute = session.snapshot();
  assert.ok(enRoute.land.shipments.some(row => row.country === 'fr'));
  for (const good of goods) {
    const ledger = enRoute.nationals.fr.inventories[good];
    assert.ok(ledger.dispatched > 0);
    assert.equal(ledger.start + ledger.produced + ledger.imports - ledger.exports - ledger.used - ledger.spoilage - ledger.discarded, ledger.end);
    assert.equal(enRoute.land.totals.fr[good].dispatched, ledger.dispatched);
  }
  const restored = await open(enRoute);
  for (const current of [session, restored]) play(current, 5);
  const result = session.snapshot();
  assert.deepEqual(result.land, restored.snapshot().land);
  assert.ok(result.land.totals.fr.food.delivered > 0);
  for (const good of goods) {
    const row = result.land.totals.fr[good];
    const pending = result.land.shipments.filter(row => row.country === 'fr').reduce((sum, shipment) => sum + (shipment.goods[good] ?? 0), 0);
    assert.equal(row.dispatched, (row.delivered ?? 0) + (row.returned ?? 0) + (row.lost ?? 0) + pending);
  }
});

test('an unresupplied force loses organization, morale and personnel during a winter expedition', async () => {
  const normal = await open();
  const before = normal.snapshot();
  const stranded = army(before, 'north');
  stranded.provinceId = 'moscow';
  for (const good of goods) stranded.land.stocks[good] = 0;
  const isolated = await open(before);
  play(normal, 4);
  play(isolated, 4);
  const supported = army(normal.snapshot(), 'north');
  const result = isolated.snapshot();
  const exposed = army(result, 'north');
  assert.ok(exposed.soldiers < supported.soldiers);
  assert.ok(exposed.morale < supported.morale);
  assert.ok(exposed.land.organization < supported.land.organization);
  assert.equal(exposed.land.fulfilled.food, 0);
  assert.ok(result.land.casualtyTypes.fr.shortage > 0);
  assert.ok(result.land.casualtyTypes.fr.weather > 0);
});

test('a corps gathers in friendly territory before advancing and can cancel its orders', async () => {
  const session = await open();
  command(session, 'corps', { armyId: 'north', otherArmyId: 'rhine' });
  const corps = session.message('formation-result').formation.land.corps[0];
  assert.deepEqual(corps.armyIds, ['north', 'rhine']);
  const orders = { corpsId: corps.id, stagingId: 'paris', destinationId: 'reims' };
  const first = operation(session, 'launch-operation', orders).operationId;
  assert.equal(session.snapshot().land.orders[first].status, 'staging');
  operation(session, 'cancel-operation', { operationId: first });
  assert.equal(army(session.snapshot(), 'north').order, null);
  const second = operation(session, 'launch-operation', orders).operationId;
  play(session, 48);
  const result = session.snapshot();
  assert.equal(result.land.orders[second].status, 'complete');
  assert.equal(army(result, 'north').provinceId, 'reims');
  assert.equal(army(result, 'rhine').provinceId, 'reims');
});

test('a hostile fort delays control until the siege is complete', async () => {
  const session = await open();
  const war = session.command({ type: 'world-diplomatic-order', action: 'war', countryId: 'at' }, 'world-diplomatic-result').result;
  assert.ok(war.title, war.error);
  const before = session.snapshot();
  const north = army(before, 'north');
  north.provinceId = 'brussels';
  north.land.template = 'siege';
  for (const good of goods) north.land.stocks[good] *= 22;
  for (const [, unit] of before.military.troops) if (unit.countryId === 'at') unit.provinceId = 'vienna';
  const worker = await open(before);
  play(worker, 1);
  let result = worker.snapshot();
  assert.equal(result.territory.find(row => row.id === 'brussels').controllerId, 'at');
  assert.ok(result.land.sieges.brussels.progress < 100);
  play(worker, 12);
  result = worker.snapshot();
  assert.equal(result.land.sieges.brussels.progress, 100);
  assert.equal(result.territory.find(row => row.id === 'brussels').controllerId, 'fr');
});

test('a river attack reports frontage and reserves, and combat consumes ammunition', async () => {
  const session = await open();
  session.command({ type: 'world-diplomatic-order', action: 'war', countryId: 'at' }, 'world-diplomatic-result');
  const save = session.snapshot();
  const north = army(save, 'north');
  north.provinceId = 'brussels';
  north.soldiers = north.authorizedStrength = 24000;
  north.lastLeg = { from: 'lille', to: 'brussels', at: save.time.timestamp };
  const defender = army(save, 'brabant');
  defender.provinceId = 'brussels';
  const worker = await open(save);
  worker.command({ type: 'set-speed', speed: 1 });
  worker.command({ type: 'toggle-pause' });
  const first = worker.tick().battles.find(row => row.provinceId === 'brussels');
  assert.ok(first);
  assert.equal(first.factors.player.river, .88);
  assert.equal(first.factors.enemy.river, 1);
  assert.equal(first.factors.player.reserves, north.soldiers - first.factors.player.width);
  assert.ok(first.factors.player.frontage < 1);
  const ammo = north.land.stocks.ammunition;
  play(worker, 1, 1);
  const after = worker.snapshot();
  assert.ok(army(after, 'north').land.stocks.ammunition < ammo);
  assert.ok(army(after, 'north').land.organization < north.land.organization);
  assert.ok(after.land.casualtyTypes.fr.battle > 0);
});

test('crowding and supply shortfalls cause additional disease losses', async () => {
  const session = await open();
  const save = session.snapshot();
  for (const id of ['north', 'rhine']) {
    const unit = army(save, id);
    unit.provinceId = 'moscow';
    unit.soldiers = unit.authorizedStrength = 10000;
    for (const good of goods) unit.land.stocks[good] = 0;
  }
  const worker = await open(save);
  play(worker, 1);
  const result = worker.snapshot();
  assert.equal(result.land.casualtyTypes.fr.disease, 28);
  const losses = Object.values(result.land.casualtyTypes.fr).reduce((sum, value) => sum + value, 0);
  assert.equal(20000 - army(result, 'north').soldiers - army(result, 'rhine').soldiers, losses);
});
