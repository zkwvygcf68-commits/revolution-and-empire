import assert from 'node:assert/strict';
import test from 'node:test';
import { loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const open = (id, save, atlas = 'expanded') => openWorker(artifact, { mode: 'grand-' + id, seed: 1790, save, atlas, control: 'direct' });
const colonyOrder = (worker, colonyId, action) => worker.command({ type: 'colony-order', colonyId, action }, 'maritime-result');
const days = worker => {
  worker.command({ type: 'quality-config', pause: [] }, 'quality-result');
  worker.command({ type: 'set-speed', speed: 240 });
  if (worker.time.paused) worker.command({ type: 'toggle-pause' });
  worker.tick();
};

const grainCheck = local => assert.equal(local.food, local.openingFood + local.production - local.consumption - local.spoilage - local.discarded - local.loaded);

async function brazilCharter() {
  const worker = await open('pt');
  worker.inspect(`Object.assign(world.colonies.brazil, { treasury: 4000, auto: false });
    world.colonies.brazil.stocks.food = 1600;
    world.economy.account.food = 10000;`);
  const before = worker.snapshot();
  const response = colonyOrder(worker, 'brazil', 'charter');
  assert.ok(response.result.convoy, response.result.error);
  const after = worker.snapshot();
  const voyage = after.ocean.convoys.find(row => row.colonyId === 'brazil');
  assert.ok(voyage.cargo.food >= 1260);
  assert.ok(voyage.specie > 0);
  assert.equal(after.colonies.brazil.treasury, before.colonies.brazil.treasury - voyage.specie - voyage.colonialFreight);
  assert.equal(after.economy.account.treasury, before.economy.account.treasury - (voyage.fee - voyage.colonialFreight));
  assert.equal(after.economy.account.food, before.economy.account.food);
  return { worker, voyage };
}

test('新しいキャンペーンは435州となり、旧州の所有国、人口・労働総数と軍の初期所在地が一致する', async () => {
  const newGame = await open('fr');
  const previous = await open('fr', undefined, 'classic');
  assert.equal(newGame.ready.definitions.provinces.length, 435);
  const saved = newGame.snapshot();
  const classic = previous.snapshot();
  assert.equal(saved.atlasEdition, 'expanded');
  assert.equal(classic.territory.length, 242);
  assert.deepEqual(saved.territory.slice(0, classic.territory.length), classic.territory);
  for (const id of ['fr', 'gb', 'es', 'at', 'pr', 'ru', 'pt', 'nl', 'pl']) {
    assert.equal(saved.nationals[id].account.civilianPopulation, classic.nationals[id].account.civilianPopulation, id);
    assert.equal(saved.nationals[id].account.civilianWorkers, classic.nationals[id].account.civilianWorkers, id);
  }
  assert.deepEqual(saved.military.troops.map(([id, army]) => [id, army.provinceId]), classic.military.troops.map(([id, army]) => [id, army.provinceId]));
  assert.ok(newGame.ready.definitions.adjacencies.some(row => row.kind === 'land' && row.fromId === 'paris' && row.toId === 'saint-denis'));
  for (const port of ['alexandria', 'cape-town', 'buenos-aires', 'callao', 'manila', 'batavia-port']) {
    assert.ok(newGame.ready.definitions.provinces.find(row => row.id === port)?.port);
  }
});

test('東インドから本国への航路は喜望峰を経由し、黒海とナイルに航路がつながる', async () => {
  const worker = await open('pt');
  const route = worker.inspect("colonyCourse(world, 'pt', 'goa', 'lisbon')");
  assert.ok(route.zones.includes('cape') && route.zones.includes('indian'));
  assert.ok(route.hours > 1200);
  assert.ok(worker.inspect("seaCourseBetweenPorts(world, 'ot', 'constantinople', 'alexandria').zones.includes('levant')"));
  assert.ok(worker.inspect("world.maritime.zones.get('black-sea').ports.includes('crimea')"));
});

test('ブラジルからの輸送で食料と送金は到着時だけ本国に入り、航海中のセーブを再開できる', async () => {
  const { worker, voyage } = await brazilCharter();
  const reload = await open('pt', worker.snapshot());
  assert.ok(reload.ready.restored);
  assert.deepEqual(reload.snapshot().ocean, worker.snapshot().ocean);
  const arriving = worker.inspect(`(() => {
    const account = nationalAccount(world, 'pt');
    const start = { food: account.food, treasury: account.treasury };
    for (let day=0; day<${voyage.days}; day++) advanceConvoys(world, convoyRisk);
    return { food: account.food - start.food, money: account.treasury - start.treasury, ledger: world.ocean.remittances.pt };
  })()`);
  assert.equal(arriving.food, voyage.cargo.food);
  assert.equal(arriving.money, voyage.specie);
  assert.deepEqual(arriving.ledger, { dispatched: voyage.specie, delivered: voyage.specie, returned: 0, lost: 0 });
});

test('封鎖による帰港と通商破壊を送金・貨物から決済する', async () => {
  const { worker, voyage } = await brazilCharter();
  const result = worker.inspect(`(() => {
    const state = world.colonies.brazil;
    const before = state.treasury;
    advanceConvoys(world, () => ({ closed: false, raid: .1 }));
    world.military.territory.get('lisbon').controllerId = 'gb';
    for (let day=0; day<4; day++) advanceConvoys(world, convoyRisk);
    return { cash: state.treasury - before, ledger: world.ocean.remittances.pt, goods: world.ocean.totals.pt.food };
  })()`);
  assert.equal(result.ledger.lost, Math.floor(voyage.specie * .1));
  assert.equal(result.cash + result.ledger.lost, voyage.specie);
  assert.equal(result.cash, result.ledger.returned);
  assert.equal(result.goods.returned + result.goods.lost, voyage.cargo.food);
});

test('現地市場を開くと現地の供給に労働を回し、穀物の在庫と消費が一致する', async () => {
  const openMarket = await open('nl');
  const control = await open('nl');
  assert.ok(colonyOrder(openMarket, 'cape-administration', 'market').result.title);
  days(openMarket);
  days(control);
  const a = openMarket.snapshot().colonies['cape-administration'];
  const b = control.snapshot().colonies['cape-administration'];
  assert.equal(a.local.market, 'open');
  assert.ok(a.local.production > b.local.production);
  assert.ok(a.lastTax < b.lastTax);
  grainCheck(a.local);
  grainCheck(b.local);
});

test('独立要求を承認すると、支配地・現地資産を新国家へ引き継ぎ、保存後も復元する', async () => {
  const worker = await open('nl');
  days(worker);
  assert.ok(colonyOrder(worker, 'cape-administration', 'independence').result.error);
  worker.inspect(`world.colonies['cape-administration'].local.petition = 74;
    world.colonies['cape-administration'].local.residents = 1300;
    world.colonies['cape-administration'].treasury = 650;`);
  const result = colonyOrder(worker, 'cape-administration', 'independence');
  assert.ok(result.result.title, result.result.error);
  const save = worker.snapshot();
  assert.equal(save.nationals['state-1'].government.capital, 'cape-town');
  assert.equal(save.territory.find(row => row.id === 'cape-town').ownerId, 'state-1');
  assert.equal(save.colonies['cape-administration'].treasury, 0);
  assert.ok(save.nationals['state-1'].account.treasury >= 650);
  grainCheck(save.colonies['cape-administration'].local);
  assert.ok((await open('nl', save)).ready.restored);
});

test('v23公開版は旧地図で復帰し、セーブ済みの国庫・人口・領土を引き継ぐ', async () => {
  const previous = process.env.PHASE18_ARTIFACT ? await loadArtifact(process.env.PHASE18_ARTIFACT) : artifact;
  const old = (await openWorker(previous, { mode: 'grand-es', seed: 1790, control: 'direct' })).snapshot();
  if (process.env.PHASE18_ARTIFACT) assert.equal(old.version, 23);
  else old.version = 23;
  const worker = await open('es', old);
  assert.ok(worker.ready.restored);
  const save = worker.snapshot();
  assert.equal(save.version, 24);
  assert.equal(save.atlasEdition, 'classic');
  assert.deepEqual(save.territory, old.territory);
  assert.deepEqual(save.economy.account, old.economy.account);
});
