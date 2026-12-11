import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const open = (id, opts = {}) => openWorker(artifact, { mode: 'grand-' + id, atlas: 'expanded', seed: 1790, ...opts });
const diplomacy = (worker, action, countryId, extra = {}) => worker.command(
  { type: 'world-diplomatic-order', action, countryId, ...extra }, 'world-diplomatic-result').result;

function advance(worker, ticks = 2) {
  worker.command({ type: 'set-speed', speed: 2400 });
  for (let i = 0; i < ticks; i++) {
    if (worker.time.paused) worker.command({ type: 'toggle-pause' });
    worker.tick();
  }
  worker.command({ type: 'pause' });
}

test('全期間の講和打診は現行会議から届き、旧セーブの白紙講和打診も読み込める', async () => {
  const worker = await open('gb', { control: 'direct' });
  const declaration = diplomacy(worker, 'war', 'fr');
  assert.ok(declaration.title, declaration.error);
  const { legacy, incoming, outgoing, stance, current } = worker.inspect(`(() => {
    const pair = bilateral(world, 'gb', 'fr');
    const nation = world.diplomacy.nations.get('fr');
    nation.fatigue = world.nations.states.fr.fatigue = 100;
    world.military.territory.get('rouen').controllerId = 'gb';
    updateWarPlans(world);
    pair.war.offer = true;
    const incoming = diplomacyView(world).countries.find(row => row.id === 'fr').structuredOffer;
    const current = congressQuote(world, 'gb', { ...incoming, opponent: 'fr' });
    pair.war.offer = { proposer: 'gb', countryId: 'fr', warId: pair.war.id, clauses: [] };
    return { legacy: nation.budget.offer, stance: nation.budget.stance,
      incoming, outgoing: diplomacyView(world).countries.find(row => row.id === 'fr').structuredOffer, current };
  })()`);
  assert.equal(stance, 'peace');
  assert.equal(legacy, null);
  assert.equal(incoming.proposer, 'fr');
  assert.deepEqual(incoming.clauses, []);
  assert.equal(outgoing, null);
  assert.equal(current.accepted, true);
});

test('不可侵協定は当事国を拘束し、通商協定は双方の実際の見積額を下げる', async () => {
  const worker = await open('gb', { control: 'direct' });
  const prices = `['gb','pt'].map((id,i) => tradeUnitPrice(world,id,'food',1,['pt','gb'][i]))`;
  const initial = worker.inspect(prices);
  assert.ok(diplomacy(worker, 'commercial-agreement', 'pt').title);
  assert.deepEqual(worker.inspect(prices), initial.map(price => price * .92));
  assert.ok(diplomacy(worker, 'non-aggression', 'pt').title);
  assert.match(diplomacy(worker, 'war', 'pt').error, /不可侵/);
  assert.deepEqual(worker.inspect("availableWarAims(world, 'pt', 'gb')"), []);
  const saved = worker.snapshot();
  const restored = await open('gb', { save: saved });
  assert.equal(restored.ready.restored, true);
  assert.match(restored.inspect("applyRelationCommand(world, 'pt', { type: 'war', target: 'gb' }).error"), /不可侵/);
  assert.deepEqual(restored.inspect(prices), initial.map(price => price * .92));
});

test('共同防衛には共通の脅威が要り、通常の軍事同盟を結ばずに対象国の攻撃を防衛できる', async () => {
  const worker = await open('at', { control: 'direct' });
  worker.inspect("bilateral(world, 'at', 'pr').opinion = 28");
  assert.match(diplomacy(worker, 'containment', 'fr', { partner: 'pr' }).error, /脅威/);
  worker.inspect(`for (const id of ['at', 'pr']) bilateral(world,id,'fr').balanceAlarm = 27;`);
  assert.ok(diplomacy(worker, 'containment', 'fr', { partner: 'pr' }).title);
  assert.equal(worker.inspect("bilateral(world,'at','pr').alliance"), false);
  const report = worker.inspect(`(() => {
    const war = executeWorldOrder(world,'fr',{type:'war',target:'at'});
    const id = bilateral(world,'fr','at').war.id;
    const excluded = executeWorldOrder(world,'ru',{type:'join-war',warId:id});
    const joined = executeWorldOrder(world,'pr',{type:'join-war',warId:id});
    return {war, joined, excluded, conflict:bilateral(world,'pr','fr').war.conflictId, id};
  })()`);
  assert.ok(report.war.title);
  assert.ok(report.joined.title, report.joined.error);
  assert.match(report.excluded.error, /共同防衛/);
  assert.equal(report.conflict, report.id);
  assert.equal((await open('at', { save: worker.snapshot() })).ready.restored, true);
});

test('目標州が一手先になくても、戦域計画は到達する地上の前線を記録する', async () => {
  const worker = await open('fr', { control: 'direct' });
  const result = worker.inspect(`(() => {
    const wars = ['at','es'].map(target => {
      const aim = warAimOptions(world,'fr',target).find(row=>row.kind==='regime');
      const declaration = applyRelationCommand(world,'fr',{ type:'war',target,aim });
      const seat = world.nations.states[target].government.capital;
      const routes = approachesToWarAims(world,'fr',new Set([target])).get(target);
      return { declaration, capital:routes.get(seat), fronts:rankFronts(world,'fr','paris',localForces(world),new Set([target])) };
    });
    return { austria:wars[0], spain:wars[1] };
  })()`);
  for (const report of Object.values(result)) assert.ok(report.declaration.title, report.declaration.error);
  assert.equal(result.spain.capital.distance, 0);
  assert.ok(result.spain.fronts.some(row => row.target !== result.spain.capital.objectiveId && row.objectiveId === result.spain.capital.objectiveId));
  assert.ok(result.austria.fronts.length > 0 && result.austria.fronts.every(row => row.objectiveId === undefined));
});

test('領土戦争の評価は空の国境を除外し、部隊と補給がそろう経路を認める', async () => {
  const worker = await open('fr', { control: 'spectator' });
  const { austria, russia } = worker.inspect(`({
    austria:assessOpeningFront(world,'at','belgrade'),russia:assessOpeningFront(world,'ru','bessarabia')
  })`);
  assert.equal(austria.ready, false);
  assert.ok(austria.site);
  assert.equal(russia.ready, true);
  assert.ok(russia.supply >= 32);
});

test('目標の占領と戦果が条項に残り、署名で領土と居住者が移る', async () => {
  const worker = await open('fr', { control: 'direct' });
  const report = worker.inspect(`(() => {
    const target = 'at';
    const aim = warAimOptions(world,'fr',target).find(row => row.kind==='territory');
    const result = applyRelationCommand(world,'fr',{type:'war',target,aim});
    if (result.error) return result;
    const pair = bilateral(world,'fr',target);
    pair.war.field = { fr:{victories:3,defeats:0,losses:500}, at:{victories:0,defeats:3,losses:6000} };
    world.time.timestamp += 110 * 24 * ${HOUR_MS};
    world.nations.states.at.fatigue = 90;
    const region = world.military.territory.get(aim.provinceId);
    region.controllerId = 'fr';
    const plan = planWarSettlement(world,conferenceForPair(pair),'fr',true);
    if (!plan) return { error:'no peace package' };
    const population = () => world.nations.states.fr.account.civilianPopulation + world.nations.states.at.account.civilianPopulation;
    const before = population();
    const settlement = concludeCongress(world,'fr',plan.order);
    return {settlement,before,after:population(),owner:region.ownerId,record:world.relations.settlements.at(-1),provinceId:region.id};
  })()`);
  assert.ok(report.settlement?.title, report.error ?? report.settlement?.error);
  assert.equal(report.owner, 'fr');
  assert.equal(report.before, report.after);
  assert.ok(report.record.goals.fr.fulfilled);
  assert.ok(report.record.clauses.some(row => row.kind === 'cession' && row.provinceId === report.provinceId));
  assert.equal(report.record.conference.find(row => row.id === 'fr').battles, 3);
});

test('同一目的での白紙講和を重ねると停戦期間と再戦の負担が増える', async () => {
  const worker = await open('fr', { control: 'direct' });
  const report = worker.inspect(`(() => {
    const pair = bilateral(world,'fr','at');
    const declaration = {type:'war',target:'at'};
    applyRelationCommand(world,'fr',declaration);
    const first = settleWarPair(world,pair).valueOf();
    const aims = pair.lastPeace.goals.fr.aim;
    const pressure = estimateWarDeclaration(world,'fr','at',aims,12000,10000).repetition;
    world.time.timestamp = (pair.truce + 1) * 24 * ${HOUR_MS};
    applyRelationCommand(world,'fr',declaration);
    const repeated = settleWarPair(world,pair).valueOf();
    return {first,repeated,pressure,next:estimateWarDeclaration(world,'fr','at',aims,12000,10000).repetition};
  })()`);
  assert.ok(report.repeated > report.first);
  assert.ok(report.next > report.pressure);
});

test('v26から復帰し、新しい中期戦略と既存の年次台帳を保存できる',
  { skip: !process.env.PHASE21_ARTIFACT }, async () => {
    const prior = await loadArtifact(process.env.PHASE21_ARTIFACT);
    const previous = await openWorker(prior, { mode: 'grand-fr', control: 'spectator', atlas: 'expanded', seed: 1790 });
    advance(previous);
    const old = previous.snapshot();
    assert.equal(old.version, 26);
    const next = await open('fr', { save: old });
    assert.equal(next.ready.restored, true);
    assert.equal(next.snapshot().version, 28);
    assert.deepEqual(next.snapshot().nationals.fr.annualEconomy, old.nationals.fr.annualEconomy);
    advance(next);
    const save = next.snapshot();
    const focus = save.relations.nationalAi.plans.fr.horizon;
    assert.equal(focus.until - focus.since, 5 * 365);
    assert.deepEqual((await open('fr', { save })).snapshot().relations.nationalAi.plans.fr.horizon, focus);
  });
