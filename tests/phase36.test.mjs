import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const day = 24 * HOUR_MS;
const open = (actor = 'fr', options = {}) => openWorker(artifact, {
  mode: 'grand-' + actor, atlas: 'expanded', control: 'direct', seed: 1790, ...options,
});
const diplomacy = (worker, action, rest) => worker.command({ ...rest, type: 'world-diplomatic-order', action }, 'world-diplomatic-result').result;
const history = (worker, id, choice) => worker.command({ type: 'strategy-event', id, choice }, 'strategy-result').result;

test('verified naval victories support enforceable commercial terms without any territorial change', async () => {
  const game = await open('gb');
  const start = diplomacy(game, 'war', { countryId: 'fr', aim: { kind: 'commerce' } });
  assert.ok(start.title, start.error);
  game.inspect(`
    const navalPosition = bilateral(world,'gb','fr').war;
    navalPosition.since -= 420 * 24 * HOUR_MS;
    navalPosition.navalLosses = { gb:0, fr:2 };
    world.nations.states.fr.fatigue=72;
    world.nations.states.gb.fatigue=30;
  `);
  const plan = game.inspect("planWarSettlement(world,conferenceForPair(bilateral(world,'gb','fr')),'gb',true)");
  assert.ok(plan?.order.clauses.some(term => term.kind === 'commerce' && term.from === 'fr' && term.to === 'gb'));
  assert.match(plan.reason, /戦争目的/);
  const before = game.snapshot().territory.map(row => row.ownerId);
  const signed = diplomacy(game, 'congress', plan.order);
  assert.ok(signed.title, signed.error);
  const after = game.snapshot();
  assert.deepEqual(after.territory.map(row => row.ownerId), before);
  assert.equal(after.relations.pairs['fr:gb'].privilegedTrade.buyer, 'gb');
  assert.ok(after.relations.settlements.at(-1).goals.gb.fulfilled);
});

test('a deadlocked war still ends without concessions based only on elapsed time and financial fatigue', async () => {
  const game = await open('gb');
  assert.ok(diplomacy(game, 'war', { countryId: 'fr', aim: { kind: 'commerce' } }).title);
  game.inspect(`
    bilateral(world,'gb','fr').war.since -= 450 * 24 * HOUR_MS;
    world.nations.states.fr.fatigue=38;
    world.nations.states.gb.fatigue=38;
  `);
  const plan = game.inspect("planWarSettlement(world,conferenceForPair(bilateral(world,'gb','fr')),'gb',true)");
  assert.deepEqual(plan.order.clauses, []);
  assert.match(plan.reason, /履行可能な要求/);
});

test('a limited field victory carries a limited security guarantee without an annexation or unbacked indemnity', async () => {
  const game = await open('fr');
  assert.ok(diplomacy(game, 'war', { countryId: 'at' }).title);
  game.inspect(`
    const fieldPosition = bilateral(world,'fr','at').war;
    fieldPosition.since -= 180 * 24 * HOUR_MS;
    fieldPosition.field = { fr:{victories:1,defeats:0,losses:150}, at:{victories:0,defeats:1,losses:760} };
    world.nations.states.at.fatigue=64;
  `);
  const plan = game.inspect("planWarSettlement(world,conferenceForPair(bilateral(world,'fr','at')),'fr',true)");
  assert.deepEqual(plan.order.clauses, [{ kind: 'guarantee', from: 'at', to: 'fr' }]);
  const signed = diplomacy(game, 'congress', plan.order);
  assert.ok(signed.title, signed.error);
  assert.ok(game.snapshot().relations.pairs['at:fr'].guarantees.includes('at'));
});

function revolutionOpening(worker, pact) {
  worker.inspect(`(() => {
    const now = Date.UTC(1792,3,20);
    world.time.timestamp = now;
    world.relations.day = worldDay(now);
    world.nations.states.fr.regime='constitutional';
    world.nations.states.fr.government.legitimacy=65;
    world.history.events.estates={country:'fr',choice:'assembly',opened:Date.UTC(1789,4,5),expires:Date.UTC(1789,5,1)};
    for(const id of ['at','pr']) {
      const pair = bilateral(world,'fr',id);
      pair.opinion=-32;
      if (${pact}) pair.nonAggressionUntil=world.relations.day+500;
    }
    advanceHistory(world);
  })()`);
}

test('the 1792 history choice uses the same treaty checks and an actual territorial war aim', async () => {
  const denied = await open();
  revolutionOpening(denied, true);
  assert.match(history(denied, 'war1792', 'declare').error, /宣戦相手/);
  assert.equal(denied.snapshot().relations.pairs['at:fr'].war, null);
  assert.equal(denied.snapshot().history.events.war1792.choice, null);
  const allowed = await open();
  revolutionOpening(allowed, false);
  const declaration = history(allowed, 'war1792', 'declare');
  assert.ok(declaration.title, declaration.error);
  assert.equal(allowed.snapshot().relations.pairs['at:fr'].war.aims.fr.provinceId, 'brussels');
});

test('the command transfer requires two available armies and grants no free career evidence', async () => {
  const game = await open('fr', { control: 'spectator' });
  game.inspect(`(() => {
    world.time.timestamp=Date.UTC(1796,2,2);
    world.history.people.napoleon=newNapoleonCareer(world.time.timestamp);
    world.military.generals.set('napoleon',world.politics.rules.branches.napoleon);
    world.military.troops.get('reserve').generalId='napoleon';
    applyRelationCommand(world,'fr',{type:'war',target:'at'});
  })()`);
  const deploy = `planBonaparteFieldCommand(world,{fronts:[{home:'lille',enemy:'at',armyIds:['north']}]},
    [world.military.troops.get('reserve'),world.military.troops.get('north')],new Set())`;
  game.inspect("world.military.troops.get('reserve').order={kind:'march'}");
  const denied = game.inspect("commandPersonalOrder(world,'fr',{action:'general',person:'napoleon',armyId:'north',previousArmyId:'reserve'})");
  assert.ok(denied.error);
  game.inspect(deploy);
  assert.equal(game.inspect("world.military.troops.get('reserve').generalId"), 'napoleon');
  game.inspect("world.military.troops.get('reserve').order=null");
  game.inspect(deploy);
  assert.equal(game.inspect("world.military.troops.get('north').generalId"), 'napoleon');
  assert.equal(game.inspect("world.military.troops.get('reserve').generalId"), null);
  const progress = game.snapshot().history.people.napoleon;
  assert.equal(progress.merit, 0);
  assert.equal(progress.fieldDays, 0);
  assert.equal(progress.victories, 0);
  assert.ok(game.snapshot().governance.decisions.some(row => row.action === 'promotion-order' && row.adopted === 'accepted'));
});

test('a rear-area march during war does not count as front service', async () => {
  const game = await open();
  game.inspect(`(() => {
    world.time.timestamp=Date.UTC(1796,2,2);
    world.history.people.napoleon=newNapoleonCareer(world.time.timestamp);
    world.military.generals.set('napoleon',world.politics.rules.branches.napoleon);
    applyRelationCommand(world,'fr',{type:'war',target:'at'});
    const army=world.military.troops.get('reserve');
    army.generalId='napoleon';
    army.order={kind:'march'};
    advanceBonaparteCareer(world);
  })()`);
  assert.equal(game.snapshot().history.people.napoleon.fieldDays, 0);
  game.inspect("world.military.troops.get('reserve').provinceId='lille';advanceBonaparteCareer(world)");
  assert.equal(game.snapshot().history.people.napoleon.fieldDays, 1);
});

test('formation AI builds a real alliance and finances diplomacy before autonomous federal signatures', async () => {
  const game = await open('fr', { control: 'spectator' });
  game.inspect(`(() => {
    world.time.timestamp=Date.UTC(1793,0,1);
    world.relations.day=worldDay(world.time.timestamp);
    world.strategy.mode='historical';
    Object.assign(bilateral(world,'es','pt'),{alliance:false,opinion:29});
    bilateral(world,'es','gb').opinion=74;
    bilateral(world,'pt','gb').opinion=74;
    world.nations.states.es.account.treasury=200000;
    world.nations.states.pt.account.treasury=120000;
    const rule=world.formationRules.find(row=>row.id==='iberian-union');
    const controls=quoteStateFormation(world,'es',{action:'form',formation:rule.id,route:'federation'});
    if(controls.structuralBlock) throw new Error(controls.error);
    advanceStateFormations(world);
  })()`);
  const afterAlliance = game.snapshot();
  assert.ok(afterAlliance.relations.pairs['es:pt'].alliance);
  assert.ok(!afterAlliance.statehood.formations?.['iberian-union']);
  for (const days of [28, 98, 28]) game.inspect(`world.time.timestamp+=${days}*24*HOUR_MS;world.relations.day=worldDay(world.time.timestamp);advanceStateFormations(world)`);
  const final = game.snapshot();
  assert.ok(final.statehood.formations['iberian-union']);
  assert.ok(final.governance.decisions.some(row => row.action === 'improve' && row.adopted === 'accepted' && row.constraints.projectedCost === 12000));
  assert.equal(final.territory.find(row => row.id === 'lisbon').ownerId, 'pt');
  assert.equal(final.territory.find(row => row.id === 'madrid').ownerId, 'es');
});

test('saved offers and career data from the published Phase 35 worker retain their state', { skip: !process.env.PHASE35_ARTIFACT }, async () => {
  const previous = await openWorker(await loadArtifact(process.env.PHASE35_ARTIFACT), {
    mode: 'grand-fr', atlas: 'expanded', control: 'direct', seed: 1790,
  });
  assert.ok(diplomacy(previous, 'war', { countryId: 'at' }).title);
  previous.inspect(`(() => {
    const pair = bilateral(world,'fr','at');
    pair.war.offer={proposer:'at',countryId:'fr',warId:pair.war.id,clauses:[]};
  })()`);
  const save = previous.snapshot();
  const restored = await open('fr', { save });
  assert.ok(restored.ready.restored, restored.ready.restoreError);
  assert.deepEqual(restored.snapshot(), save);
});
