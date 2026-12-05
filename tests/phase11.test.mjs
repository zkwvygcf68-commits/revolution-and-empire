import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const day = 24 * HOUR_MS;
const open = (id, save) => openWorker(artifact, { mode: 'grand-' + id, save, seed: 1790 });
const diplomatic = (worker, action, params) =>
  worker.command({ ...params, type: 'world-diplomatic-order', action }, 'world-diplomatic-result').result;
const quote = (worker, params) => worker.command({ type: 'congress-preview', ...params }, 'congress-preview').result;
const area = (save, id) => save.territory.find(row => row.id === id);
const front = (save, id, occupier) => { area(save, id).controllerId = occupier; };
const windowAt = (save, days = 195) => {
  for (const pair of Object.values(save.relations.pairs)) if (pair.war) pair.war.since = save.time.timestamp - days * day;
};
const opening = async (actor, target, aim) => {
  const worker = await open(actor);
  const order = diplomatic(worker, 'war', { countryId: target, aim });
  assert.ok(order.title, order.error);
  return worker.snapshot();
};

test('宣戦目的は対象国・国境から検証し、国ごとに保存する', async () => {
  const worker = await open('fr');
  assert.ok(worker.ready.diplomacy.countries.find(row => row.id === 'at').warAims.some(aim => aim.provinceId === 'brussels'));
  const before = worker.snapshot();
  const invalid = diplomatic(worker, 'war', { countryId: 'at', aim: { kind: 'territory', provinceId: 'paris' } });
  assert.ok(invalid.error);
  assert.deepEqual(worker.snapshot(), before);
  const accepted = diplomatic(worker, 'war', { countryId: 'at', aim: { kind: 'territory', provinceId: 'brussels' } });
  assert.ok(accepted.title, accepted.error);
  const saved = worker.snapshot(), war = saved.relations.pairs['at:fr'].war;
  assert.equal(war.aims.fr.provinceId, 'brussels');
  assert.equal(war.aims.at.kind, 'defense');
  assert.deepEqual((await open('fr', saved)).snapshot().relations, saved.relations);
});

test('AIは占領した戦争目的を割譲させ、条約と資源仕訳を記録する', async () => {
  const saved = await opening('fr', 'at', { kind: 'territory', provinceId: 'brussels' });
  windowAt(saved);
  for (const id of ['vienna', 'brussels']) front(saved, id, 'fr');
  saved.nationals.at.fatigue = 90;
  saved.relations.pairs['at:fr'].war.field = { fr: { victories: 3, defeats: 1, losses: 430 }, at: { victories: 1, defeats: 3, losses: 2500 } };
  const worker = await open('fr', saved);
  const plan = worker.inspect("planWarSettlement(world, conferenceForPair(bilateral(world, 'fr', 'at')), null, true)");
  assert.ok(plan?.order.clauses.some(term => term.kind === 'cession' && term.provinceId === 'brussels'));
  assert.equal(plan.outlook.fr.battles, 2);
  assert.ok(plan.outlook.at.support < plan.outlook.fr.support);
  assert.ok(plan.outlook.at.capitalLost);
  const before = worker.snapshot();
  const settlement = diplomatic(worker, 'congress', plan.order);
  assert.ok(settlement.title, settlement.error);
  const final = worker.snapshot();
  assert.equal(area(final, 'brussels').ownerId, 'fr');
  assert.equal(area(final, 'vienna').ownerId, 'at');
  assert.equal(area(final, 'vienna').controllerId, 'at');
  assert.ok(final.relations.settlements[0].goals.fr.fulfilled);
  const payment = final.relations.settlements[0].clauses.find(term => term.kind === 'indemnity');
  const population = before.population.provinces.brussels.cohorts.reduce((total, pop) => total + pop.size, 0);
  assert.equal(final.nationals.fr.account.civilianPopulation - before.nationals.fr.account.civilianPopulation, population);
  assert.equal(before.nationals.at.account.civilianPopulation - final.nationals.at.account.civilianPopulation, population);
  assert.equal(final.nationals.fr.account.treasury - before.nationals.fr.account.treasury, payment?.amount ?? 0);
  assert.equal(before.nationals.at.account.treasury - final.nationals.at.account.treasury, payment?.amount ?? 0);
  assert.ok(final.relations.pairs['at:fr'].truce > final.relations.day + 720);
  assert.ok(diplomatic(worker, 'war', { countryId: 'at' }).error);
  assert.ok(worker.inspect("estimateWarDeclaration(world, 'fr', 'at', {kind:'territory',provinceId:'brussels'}, 10000,10000).repetition") > 0);
  assert.equal(worker.inspect("estimateWarDeclaration(world, 'fr', 'at', {kind:'security'}, 10000,10000).repetition"), 0);
});

test('白紙講和は膠着と継戦負担が重なると選ばれ、開戦直後には成立しない', async () => {
  const current = await opening('gb', 'fr', { kind: 'commerce' });
  const openingWorker = await open('gb', current);
  const position = "planWarSettlement(world, conferenceForPair(bilateral(world, 'gb', 'fr')), null, true)";
  assert.equal(openingWorker.inspect(position), null);
  windowAt(current, 457);
  current.nationals.fr.fatigue = 38;
  current.nationals.gb.fatigue = 38;
  const stalemate = await open('gb', current);
  assert.deepEqual(stalemate.inspect(position).order.clauses, []);
});

test('合同会議は同盟国の独立した交戦を終結し、無関係な戦争を維持する', async () => {
  const save = await opening('gb', 'fr');
  const since = save.time.timestamp;
  const addWar = (key, attacker, defender) => {
    const id = save.relations.nextWar++;
    save.relations.pairs[key].war = { id, since, attacker, defender };
  };
  addWar('at:fr', 'at', 'fr');
  addWar('fr:pr', 'pr', 'fr');
  save.relations.pairs['at:gb'].alliance = true;
  front(save, 'paris', 'gb');
  front(save, 'lille', 'at');
  front(save, 'rouen', 'pr');
  save.nationals.fr.fatigue = 100;
  windowAt(save);
  const worker = await open('gb', save);
  const conference = worker.ready.worldRelations.conferences.find(row => row.summit);
  assert.deepEqual(conference.camps, [['gb', 'at'], ['fr']]);
  const terms = [{ kind: 'cession', from: 'fr', to: 'at', provinceId: 'lille' }, { kind: 'guarantee', from: 'fr', to: 'gb' }];
  const order = { warId: conference.id, summit: true, clauses: terms };
  const approval = quote(worker, order);
  assert.ok(approval.accepted, JSON.stringify(approval));
  assert.ok(diplomatic(worker, 'congress', order).title);
  const result = worker.snapshot();
  assert.equal(area(result, 'lille').ownerId, 'at');
  assert.equal(area(result, 'rouen').controllerId, 'pr');
  assert.ok(result.relations.pairs['fr:pr'].war);
  assert.equal(result.relations.pairs['at:fr'].war, null);
  assert.deepEqual(result.relations.pairs['fr:gb'].guarantees, ['fr']);
  assert.equal(result.relations.settlements.length, 2);
});

test('政体・通商・軍備条項を実際の政治、輸入価格、動員上限へ反映する', async () => {
  const save = await opening('gb', 'fr', { kind: 'regime', regime: 'constitutional' });
  front(save, 'paris', 'gb');
  save.nationals.fr.fatigue = 100;
  const worker = await open('gb', save);
  const warId = save.relations.pairs['fr:gb'].war.id;
  const before = worker.inspect("tradeUnitPrice(world,'fr','food',1,'gb')");
  const result = diplomatic(worker, 'congress', { warId, opponent: 'fr', clauses: [
    { kind: 'regime', from: 'fr', to: 'gb', regime: 'constitutional' },
    { kind: 'arms-limit', from: 'fr', to: 'gb', ceiling: 5000 },
    { kind: 'commerce', from: 'fr', to: 'gb' },
  ] });
  assert.ok(result.title, result.error);
  assert.equal(worker.snapshot().nationals.fr.regime, 'constitutional');
  assert.ok(worker.snapshot().relations.settlements[0].goals.gb.fulfilled);
  assert.equal(worker.inspect("tradeUnitPrice(world,'fr','food',1,'gb')"), before * .85);
  assert.equal(worker.inspect("treatyRecruitmentRoom(world,'fr')"), 0);
  assert.deepEqual((await open('gb', worker.snapshot())).snapshot().relations, worker.snapshot().relations);
});

test('v15で進行中だった戦争は日付、当事国、資金・領土を維持してv16へ移行する', async () => {
  const phase10 = process.env.PHASE10_ARTIFACT ? await loadArtifact(process.env.PHASE10_ARTIFACT) : null;
  const old = phase10 ? await openWorker(phase10, { mode: 'grand-fr' }) : await open('fr');
  assert.ok(diplomatic(old, 'war', { countryId: 'gb' }).title);
  const before = old.snapshot();
  if (!phase10) {
    before.version = 15;
    delete before.relations.settlements;
    delete before.relations.pairs['fr:gb'].war.aims;
  } else assert.equal(before.version, 15);
  const worker = await open('fr', before);
  assert.ok(worker.ready.restored);
  const after = worker.snapshot();
  assert.equal(after.version, 18);
  assert.deepEqual(after.territory, before.territory);
  assert.deepEqual(after.time, before.time);
  assert.deepEqual(after.economy.account, before.economy.account);
  assert.equal(after.relations.pairs['fr:gb'].war.aims.fr.kind, 'security');
  assert.deepEqual(after.relations.settlements, []);
});

test('AIは週次更新で目的に沿う条約を締結し、直接操作中は同じ条件を打診する', async () => {
  const saved = await opening('at', 'fr');
  const pair = saved.relations.pairs['at:fr'];
  pair.war.attacker = 'fr';
  pair.war.defender = 'at';
  pair.war.aims = {
    fr: { kind: 'territory', label: '国境の変更・ブリュッセル', provinceId: 'brussels' },
    at: { kind: 'defense', label: '同盟国の防衛' },
  };
  windowAt(saved);
  front(saved, 'brussels', 'fr');
  front(saved, 'vienna', 'fr');
  saved.nationals.at.fatigue = 100;
  saved.nationals.at.credit = 18;
  for (const [, army] of saved.military.troops) if (army.countryId === 'at') army.provinceId = 'prague';

  for (const delegated of [false, true]) {
    const worker = await open('at', structuredClone(saved));
    if (delegated) {
      const mode = worker.command({ type: 'governance-config', mode: 'delegated' }, 'governance-result');
      assert.equal(mode.view.mode, 'delegated');
    }
    worker.command({ type: 'set-speed', speed: 24 });
    const end = worker.time.timestamp + 7 * day;
    while (worker.time.timestamp < end) {
      if (worker.time.paused) worker.command({ type: 'toggle-pause' });
      worker.tick();
    }
    const result = worker.snapshot();
    if (delegated) {
      assert.equal(result.relations.pairs['at:fr'].war, null);
      assert.equal(area(result, 'brussels').ownerId, 'fr');
    } else {
      const active = result.relations.pairs['at:fr'].war;
      assert.ok(active);
      assert.ok(active.offer?.clauses.some(row => row.kind === 'cession' && row.provinceId === 'brussels'));
      assert.equal(area(result, 'brussels').ownerId, 'at');
      assert.ok(diplomatic(worker, 'congress', { opponent: 'fr', warId: active.id, clauses: active.offer.clauses }).title);
      assert.equal(area(worker.snapshot(), 'brussels').ownerId, 'fr');
    }
  }
});
