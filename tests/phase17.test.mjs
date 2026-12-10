import assert from 'node:assert/strict';
import test from 'node:test';
import { loadArtifact, openWorker, HOUR_MS } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const day = 24 * HOUR_MS;
const open = (id = 'gb', save, control = 'direct', source = artifact) =>
  openWorker(source, { mode: 'grand-' + id, seed: 1790, save, control });
const study = (worker, action, fields = {}) => worker.command(
  { type: 'strategy-development', action, ...fields }, 'strategy-result').result;
const rollout = worker => worker.command({ type: 'development-sites' }, 'development-sites').rollout;
const provinceTechnology = (worker, province, technology) => worker.snapshot().development.installations[province]?.[technology];

function reach(worker, stamp) {
  while (worker.time.timestamp < stamp) {
    const remaining = (stamp - worker.time.timestamp) / HOUR_MS;
    const speed = remaining >= 240 ? 2400 : remaining >= 24 ? 240 : 1;
    if (speed !== worker.time.speed) worker.command({ type: 'set-speed', speed });
    if (worker.time.paused) worker.command({ type: 'toggle-pause' });
    worker.tick();
  }
  assert.equal(worker.time.timestamp, stamp);
}

function fixtureDate(save, stamp) {
  save.time.timestamp = stamp;
  const month = new Date(stamp);
  const today = Math.floor(stamp / day);
  for (const value of [save.history, save.society, save.diplomacy, save.maritime, save.relations]) value.day = today;
  save.economy.lastSettledDay = today;
  for (const context of Object.values(save.nationalContexts ?? {})) {
    context.society.day = today;
    context.economy.lastSettledDay = today;
  }
  save.population.month = save.development.month = month.getUTCFullYear() * 12 + month.getUTCMonth();
  return save;
}

test('研究を完了しても税率は変わらず、地域への投資だけが台帳と普及率へ反映される', async () => {
  const opening = await open();
  const setup = opening.snapshot();
  setup.development.nations.gb.progress.cadastre = 134;
  const worker = await open('gb', setup);
  assert.ok(study(worker, 'deploy', { id: 'cadastre', provinceId: 'london' }).error);
  assert.ok(study(worker, 'research', { id: 'cadastre' }).title);
  reach(worker, Date.UTC(1789, 1, 1));
  assert.ok(worker.snapshot().development.nations.gb.completed.cadastre);
  assert.equal(worker.inspect("developmentEffect(world, 'gb', 'tax')"), 0);
  const before = worker.snapshot();
  const quote = rollout(worker).technologies.find(row => row.id === 'cadastre').candidates.find(row => row.province === 'london');
  assert.equal(quote.level, 0);
  assert.ok(quote.cost > 0 && quote.materials.materials > 0);
  assert.deepEqual(worker.snapshot(), before);
  assert.ok(study(worker, 'deploy', { id: 'cadastre', provinceId: 'london' }).title);
  assert.ok(study(worker, 'deploy', { id: 'cadastre', provinceId: 'london' }).error);
  const planned = worker.snapshot();
  assert.equal(planned.nationals.gb.account.treasury, before.nationals.gb.account.treasury);
  reach(worker, Date.UTC(1789, 2, 1));
  const invested = worker.snapshot();
  const local = invested.development.installations.london.cadastre;
  assert.ok(local.level > 0 && local.level < 100);
  assert.equal(local.spent, quote.cost);
  assert.equal(invested.development.nations.gb.rolloutSpent, local.spent);
  const { budget, inventories } = invested.nationals.gb;
  assert.equal(budget.reformExpense, local.spent);
  assert.equal(budget.net, budget.revenue - budget.spending - budget.investment);
  const materials = inventories.materials;
  assert.equal(materials.technology, quote.materials.materials);
  assert.equal(materials.start + materials.produced + materials.imports - materials.exports -
    materials.used - materials.spoilage - materials.discarded, materials.end);
  assert.ok(worker.inspect("regionalDevelopmentEffect(world, 'gb', 'london', 'tax')") > 0);
  assert.equal(worker.inspect("regionalDevelopmentEffect(world, 'gb', 'york', 'tax')"), 0);
  assert.ok(worker.inspect("developmentEffect(world, 'gb', 'tax')") < .05);
  assert.ok(study(worker, 'withdraw', { id: 'cadastre', provinceId: 'london' }).title);
  reach(worker, Date.UTC(1789, 3, 1));
  assert.deepEqual(provinceTechnology(worker, 'london', 'cadastre'), local);
});

test('蒸気動力は製鉄所・技師・石炭を使い、同じ国の別の産地へ自動適用されない', async () => {
  const source = await open();
  const prepared = fixtureDate(source.snapshot(), Date.UTC(1797, 0, 1));
  Object.assign(prepared.development.nations.gb.completed, {
    'mechanized-spinning': Date.UTC(1795, 0, 1), 'steam-pumps': prepared.time.timestamp,
  });
  const session = await open('gb', prepared);
  assert.ok(session.ready.restored);
  assert.ok(study(session, 'deploy', { id: 'steam-pumps', provinceId: 'london' }).error);
  assert.ok(study(session, 'deploy', { id: 'steam-pumps', provinceId: 'york' }).title);
  const planned = session.snapshot();
  const stamp = Date.UTC(1797, 1, 1);
  const branches = [];
  for (const shortage of [true, false]) {
    const worker = await open('gb', planned);
    reach(worker, stamp - HOUR_MS);
    worker.inspect(`Object.assign(nationalAccount(world, 'gb'), { treasury: 200000, coal: ${shortage ? 0 : 4000}, materials: 4000, iron: 5000 })`);
    reach(worker, stamp);
    branches.push(worker);
  }
  assert.equal(provinceTechnology(branches[0], 'york', 'steam-pumps'), undefined);
  assert.match(branches[0].snapshot().development.nations.gb.projects[0].last.blocked, /資材/);
  assert.ok(provinceTechnology(branches[1], 'york', 'steam-pumps').level > 0);
  assert.ok(branches[1].inspect("regionalDevelopmentEffect(world, 'gb', 'york', 'iron')") > 0);
  assert.equal(branches[1].inspect("regionalDevelopmentEffect(world, 'gb', 'london', 'iron')"), 0);
  assert.equal(branches[1].snapshot().nationals.gb.inventories.coal.technology, 85);
});

test('識字・大学・産業と通商相手が学習へ加わり、専門能力が不足すると先進研究は遅れる', async () => {
  const worker = await open('fr');
  const lens = worker.inspect(`(() => {
    const time = Date.UTC(1800, 0, 1);
    world.time.timestamp = time;
    world.development.nations.gb.completed['steam-pumps'] = time;
    world.maritime.contracts = [{ id: 'contact', countryId: 'gb', good: 'coal' }];
    world.maritime.lastTrade = { contact: { paid: 500 } };
    const plan = world.developmentRules.get('steam-pumps');
    const locals = rolloutEvidence(world);
    const pool = developmentEvidence(world, locals).fr;
    const access = developmentInputs(world, 'fr', plan, pool, false, 0);
    const limited = { ...pool, academies: 0, routes: new Set(), trade: new Map(), readers: 0, teachers: 0, textiles: 0, forges: 0 };
    const poor = developmentInputs(world, 'fr', plan, limited, false, 0);
    const educated = developmentInputs(world, 'fr', plan, { ...pool, academies: 2 }, false, 0);
    return { access, poor, educated };
  })()`);
  assert.deepEqual(lens.access.exchange, ['gb']);
  assert.ok(lens.access.inputs.exchange > lens.poor.inputs.exchange);
  assert.ok(lens.access.points > lens.poor.points);
  assert.ok(lens.educated.inputs.academies > 0 && lens.educated.points > lens.access.points);
});

test('首都以外の占領でも導入効果と施工を止め、再開時に済んだ投資を再計上しない', async () => {
  const original = await open();
  const fixture = original.snapshot();
  fixture.development.nations.gb.completed.cadastre = fixture.time.timestamp;
  fixture.development.installations.york = { cadastre: { level: 34, since: fixture.time.timestamp, spent: 1300 } };
  fixture.development.nations.gb.rolloutSpent = 1300;
  const session = await open('gb', fixture);
  assert.ok(study(session, 'deploy', { id: 'cadastre', provinceId: 'york' }).title);
  const replay = await open('gb', session.snapshot());
  assert.ok(replay.ready.restored);
  assert.deepEqual(replay.snapshot().development, session.snapshot().development);
  replay.inspect("world.military.territory.get('york').controllerId = 'fr'; refreshDevelopmentEffects(world, 'gb')");
  assert.equal(replay.inspect("regionalDevelopmentEffect(world, 'gb', 'york', 'tax')"), 0);
  reach(replay, Date.UTC(1789, 1, 1));
  assert.equal(provinceTechnology(replay, 'york', 'cadastre').level, 34);
  assert.equal(replay.snapshot().development.nations.gb.rolloutSpent, 1300);
  assert.match(replay.snapshot().development.nations.gb.projects[0].last.blocked, /支配/);
});

test('v21の公開HTMLの研究済み効果を保ち、旧セーブに無かった費用や研究を書き加えない', async () => {
  const oldPath = process.env.PHASE16_ARTIFACT;
  const prior = await open('gb', undefined, 'direct', oldPath ? await loadArtifact(oldPath) : artifact);
  const saved = prior.snapshot();
  if (oldPath) assert.equal(saved.version, 21);
  else {
    saved.version = 21;
    delete saved.development.installations;
  }
  saved.development.nations.gb.completed.cadastre = saved.time.timestamp;
  const worker = await open('gb', saved);
  assert.ok(worker.ready.restored);
  const upgraded = worker.snapshot();
  assert.equal(upgraded.version, 24);
  assert.deepEqual(upgraded.nationals.gb.account, saved.nationals.gb.account);
  assert.deepEqual(upgraded.development.nations.gb.completed, saved.development.nations.gb.completed);
  assert.equal(upgraded.development.nations.gb.rolloutSpent, 0);
  assert.equal(upgraded.development.installations.london.cadastre.level, 100);
  assert.ok(Math.abs(worker.inspect("developmentEffect(world, 'gb', 'tax')") - .05) < 1e-9);
  upgraded.development.installations.london.cadastre.level = 101;
  assert.equal((await open('gb', upgraded)).ready.restored, false);
});

test('観察国への切り替えは研究・所蔵設備・財政への書き込みを行わない', async () => {
  const a = await open('fr', undefined, 'spectator');
  const b = await open('fr', undefined, 'spectator');
  const prior = b.snapshot();
  const result = b.command({ type: 'governance-observe', country: 'gb' }, 'governance-state').view;
  assert.equal(result.nation.development.learned, 0);
  rollout(b);
  assert.deepEqual(b.snapshot(), prior);
  const until = Date.UTC(1789, 5, 1);
  reach(a, until);
  reach(b, until);
  assert.deepEqual(a.snapshot().development, b.snapshot().development);
});

test('研究を部分委任したときは継続中の普及にも予算上限を適用する', async () => {
  const original = await open();
  const fixture = original.snapshot();
  fixture.development.nations.gb.completed.cadastre = fixture.time.timestamp;
  const worker = await open('gb', fixture);
  assert.ok(study(worker, 'deploy', { id: 'cadastre', provinceId: 'london' }).title);
  const configured = worker.command({ type: 'governance-config', mode: 'partial',
    permissions: { technology: { enabled: true, limit: 100, orders: ['strategy-development'] } } }, 'governance-result');
  assert.ok(!configured.result.error);
  reach(worker, Date.UTC(1789, 1, 1));
  const snapshot = worker.snapshot();
  assert.equal(snapshot.development.nations.gb.rolloutSpent, 0);
  assert.match(snapshot.development.nations.gb.projects[0].last.blocked, /委任上限/);
});
