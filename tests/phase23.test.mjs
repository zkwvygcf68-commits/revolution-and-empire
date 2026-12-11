import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const previous = process.env.PHASE22_ARTIFACT && await loadArtifact(process.env.PHASE22_ARTIFACT);
const open = (id, options = {}) => openWorker(artifact, { mode: 'grand-' + id, seed: 1790, ...options });
const congestedRoad = `(() => {
  const troops = world.military.troops;
  for (const id of [...troops.keys()]) if (id !== 'north' && id !== 'reserve') troops.delete(id);
  for (const army of troops.values()) {
    army.soldiers = 4000;
    army.land.template = 'line';
    for (const good of Object.keys(army.land.stocks)) army.land.stocks[good] = 0;
  }
  world.landRules.transport['幹線道路'] = 6100;
  const route = { sourceId: 'paris', legs: [{ from: 'paris', to: 'lille', road: '幹線道路' }],
    season: '夏', pathLevel: 100, distanceKm: 100 };
  const shipping = () => Object.fromEntries(collectMilitaryShipments(world, () => route).fr.map(row => [row.armyId, row.wants]));
  const first = shipping();
  world.military.troops = new Map([...troops].reverse());
  return { first, reversed: shipping() };
})()`;

test('同じ道路を使う軍には、予備の積み増しより当日分を配分する', async () => {
  const { first, reversed } = (await open('fr')).inspect(congestedRoad);
  assert.deepEqual(first.north, first.reserve);
  assert.deepEqual(first, reversed);
  const quantities = Object.values(first);
  assert.ok(quantities.every(row => Object.values(row).every(amount => amount > 0)));
  const weight = quantities.reduce((sum, row) => sum + row.food + row.fodder + 8 * row.equipment + 4 * row.ammunition, 0);
  assert.ok(weight > 6000 && weight <= 6100);
  if (previous) {
    const old = await openWorker(previous, { mode: 'grand-fr', seed: 1790 });
    const prior = old.inspect(congestedRoad);
    assert.equal(prior.first.reserve.ammunition, 0);
    assert.notDeepEqual(prior.first, prior.reversed);
  }
});

test('占領地で徴発した穀物は所有国の在庫から減り、冬は量が減る', async () => {
  const worker = await open('gb', { control: 'direct' });
  const result = worker.inspect(`(() => {
    applyRelationCommand(world, 'gb', { type: 'war', target: 'fr' });
    const army = world.military.troops.get('british-home');
    const account = nationalAccount(world, 'fr');
    world.military.territory.get('lille').controllerId = 'gb';
    army.provinceId = 'lille';
    const starting = account.food;
    army.land.stocks.food = 0;
    requisitionFood(world);
    const winter = army.land.stocks.food;
    world.time.timestamp = Date.UTC(1789, 6, 1);
    army.land.stocks.food = 0;
    requisitionFood(world);
    const summer = army.land.stocks.food;
    const storage = calculateNationalDay(prepareNationalDay(world, 'fr', world.time.timestamp), account).inventories.food;
    return { winter, summer, deducted: starting - account.food, field: world.land.totals.gb.food.foraged, storage };
  })()`);
  assert.ok(result.summer > result.winter && result.winter > 0);
  assert.equal(result.field, result.winter + result.summer);
  assert.equal(result.field, result.deducted);
  const row = result.storage;
  assert.equal(row.requisition, result.deducted);
  assert.equal(row.start + row.produced + row.imports - row.exports - row.used - row.spoilage - row.discarded, row.end);
});

test('騎兵、散兵、工兵、弾薬は地形と相手の態勢に応じて戦力を変える', async () => {
  const result = (await open('fr')).inspect(`(() => {
    const army = world.military.troops.get('north');
    function tactics(template, terrain, ammo, crossing, enemy) {
      army.land.template = template;
      army.land.roundAmmo = ammo;
      return battleStrength([army], terrain, false, () => ({ level: 100 }), () => null, {
        stats: unit => landArmyStats(world, unit), crossing, enemy, readiness: () => 1, surrounded: () => false,
      }).tactics;
    }
    const broken = { formed: .02, cover: .01 };
    const line = { formed: .48, cover: .25 };
    return {
      open: tactics('mobile', '平地', 1, false, broken), mountains: tactics('mobile', '山岳', 1, false, broken),
      guarded: tactics('mobile', '平地', 1, false, line),
      guns: tactics('siege', '丘陵', 1, false, line), empty: tactics('siege', '丘陵', 0, false, line),
      bridge: tactics('siege', '平地', 1, true, line), noEngineers: tactics('mobile', '平地', 1, true, line),
    };
  })()`);
  assert.ok(result.open > result.mountains && result.open > result.guarded);
  assert.ok(result.guns > result.empty && result.bridge > result.noEngineers);
});

test('同じ経路から出発する共同作戦は機動編制と攻城編制の到着をそろえる', async () => {
  const result = (await open('fr')).inspect(`(() => {
    const a = world.military.troops.get('north'), b = world.military.troops.get('reserve');
    a.provinceId = b.provinceId = 'paris';
    a.land.template = 'mobile';
    b.land.template = 'siege';
    const started = commandOperation(world, 'fr', { action: 'launch-operation', kind: 'march',
      armyIds: [a.id, b.id], destinationId: 'reims' });
    if (started.error) return started;
    const speed = [a.order.speed, b.order.speed];
    const arrival = {};
    for (let i = 1; i <= 360 && Object.keys(arrival).length < 2; i++) {
      world.time.timestamp += ${HOUR_MS};
      advanceMovement(world);
      for (const army of [a, b]) if (!army.order) arrival[army.id] ??= i;
    }
    return { speed, arrival };
  })()`);
  assert.ok(result.speed?.[0] > result.speed?.[1], result.error);
  assert.ok(result.arrival.north > 0 && result.arrival.north === result.arrival.reserve);
});

test('通商破壊で出港を見送る穀物は売り手に残り、護衛で入荷が戻る', async () => {
  const result = (await open('gb', { control: 'direct' })).inspect(`(() => {
    applyRelationCommand(world, 'gb', { type: 'war', target: 'fr' });
    const fleet = id => world.maritime.fleets.find(row => row.id === id);
    fleet('western').mission = fleet('portuguese').mission = 'patrol';
    fleet('atlantic-fr').mission = 'raid';
    const buyer = nationalAccount(world, 'gb'), seller = nationalAccount(world, 'pt');
    function buy() {
      const before = [buyer.food, seller.food, buyer.treasury, seller.treasury];
      const deal = settleImports(world, 'gb', [{ id: 'pt:food', countryId: 'pt', good: 'food', units: 5000 }], {});
      return { deal: deal['pt:food'], imports: buyer.food - before[0], exports: before[1] - seller.food,
        payment: before[2] - buyer.treasury, receipts: seller.treasury - before[3] };
    }
    const raided = buy();
    fleet('western').mission = 'escort';
    return { raided, escorted: buy() };
  })()`);
  assert.ok(result.raided.deal.paid, result.raided.deal.reason);
  assert.ok(result.raided.deal.units < 5000, result.raided.deal.reason);
  assert.equal(result.raided.deal.units + result.raided.deal.heldAtPort, 5000);
  assert.equal(result.escorted.deal.units, 5000);
  for (const row of Object.values(result)) {
    assert.equal(row.imports, row.deal.units);
    assert.equal(row.exports, row.imports);
    assert.equal(row.payment, row.deal.cost);
    assert.equal(row.payment, row.receipts);
  }
});

test('出港時に積んだ艦内食料は航行中に消費され、途中保存から同じ結果になる', async () => {
  const first = await open('gb');
  const order = first.command({ type: 'fleet-transport', fleetId: 'western', armyId: 'british-expedition', portId: 'halifax' }, 'maritime-result');
  assert.ok(order.result.title, order.result.error);
  const departure = first.snapshot();
  const launched = departure.maritime.fleets.find(row => row.id === 'western');
  assert.ok(launched.rations > 0);
  assert.equal(launched.rations, launched.rationLedger.loaded);
  assert.equal(departure.nationals.gb.transfers.navalFood, launched.rations);
  const copies = [first, await open('gb', { save: departure })];
  assert.equal(copies[1].ready.restored, true);
  for (const worker of copies) {
    worker.command({ type: 'set-speed', speed: 24 });
    worker.command({ type: 'toggle-pause' });
    for (let i = 0; i < 24; i++) worker.tick();
  }
  const fleets = copies.map(worker => worker.snapshot().maritime.fleets.find(row => row.id === 'western'));
  assert.deepEqual(fleets[0], fleets[1]);
  assert.ok(fleets[0].rationLedger.consumed > 0);
  assert.equal(fleets[0].rations, launched.rations - fleets[0].rationLedger.consumed);
});

test('沿岸砲台のある港は弱い艦隊では封鎖できない', async () => {
  const result = (await open('gb', { control: 'direct' })).inspect(`(() => {
    applyRelationCommand(world, 'gb', { type: 'war', target: 'fr' });
    const enemy = world.maritime.fleets.find(row => row.id === 'brest');
    const fleet = world.maritime.fleets.find(row => row.id === 'home');
    enemy.navalRest = world.time.timestamp + ${HOUR_MS};
    fleet.mission = 'blockade';
    fleet.blockadePort = 'brest';
    const strong = currentlyBlockades(world, fleet);
    fleet.ships = 1;
    for (const id of Object.keys(fleet.hulls)) fleet.hulls[id] = id === 'sloop' ? 1 : 0;
    const weak = currentlyBlockades(world, fleet);
    delete world.land.forts.brest;
    return { strong, weak, unfortified: currentlyBlockades(world, fleet) };
  })()`);
  assert.deepEqual(result, { strong: true, weak: false, unfortified: true });
});

test('公開済みv27で進行中の遠征を食料の追加請求なしに引き継ぐ', { skip: !previous }, async () => {
  const old = await openWorker(previous, { mode: 'grand-gb', seed: 1790 });
  const plan = old.command({ type: 'fleet-transport', fleetId: 'western', armyId: 'british-expedition', portId: 'halifax' }, 'maritime-result');
  assert.ok(plan.result.title);
  const save = old.snapshot();
  const newBuild = await open('gb', { save });
  assert.equal(newBuild.ready.restored, true);
  const restored = newBuild.snapshot();
  assert.deepEqual(restored.nationals.gb.account, save.nationals.gb.account);
  assert.deepEqual(restored.maritime.fleets.find(row => row.id === 'western').order, save.maritime.fleets.find(row => row.id === 'western').order);
});
