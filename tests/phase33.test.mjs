import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const release = await loadArtifact();
const opening = (nation = 'gb', options = {}) => openWorker(release, { mode: 'grand-' + nation, control: 'direct', seed: 1790, ...options });
const issue = (worker, action, law, extra) => worker.command({ type: 'institution-order', action, law, ...extra }, 'politics-result').result;
const quote = (worker, family = 'tax') => worker.command({ type: 'statutes-state', family }, 'statutes-state').view;
const startDay = worker => {
  worker.command({ type: 'set-speed', speed: 240 });
  if (worker.time.paused) worker.command({ type: 'toggle-pause' });
  worker.tick();
};

test('the 24 law areas contain mutually exclusive repeal baselines and 73 proposals with valid prerequisite references', async () => {
  const game = await opening();
  const data = game.inspect('world.institutionRules.statutes');
  assert.equal(data.length, 24);
  const laws = data.flatMap(group => group.laws);
  assert.equal(laws.length, 73);
  assert.equal(new Set(laws.map(law => law.id)).size, 73);
  const index = new Map(data.flatMap(group => group.laws.map(law => [law.id, group.id])));
  for (const group of data) {
    assert.ok(group.baseline && group.background);
    for (const law of group.laws) {
      assert.ok(law.cost > 0 && law.debate > 0 && law.implementation > 0 && law.administration > 0);
      const { requires = [], requiresAny = [], after = [], conflicts = [], research } = law.conditions;
      assert.ok([...requires, ...requiresAny.flat(), ...after, ...conflicts].every(id => id !== law.id && index.has(id)));
      for (const parent of requires) assert.notEqual(index.get(parent), group.id, law.id);
      for (const parent of after) assert.equal(index.get(parent), group.id, law.id);
      if (research) assert.equal(game.inspect(`world.developmentRules.has('${research}')`), true);
    }
  }
});

test('a normal British bill charges once on filing, resumes the same debate after saving and affects realized tax only after implementation', async () => {
  const game = await opening();
  const draft = quote(game).laws.find(law => law.id === 'equal-tax');
  assert.ok(draft.ballot.chambers.commons.yes >= draft.ballot.chambers.commons.required);
  const cash = game.snapshot().nationals.gb.account.treasury;
  assert.ok(issue(game, 'file', 'equal-tax').title);
  const saved = game.snapshot();
  assert.equal(saved.nationals.gb.account.treasury, cash - draft.deposit);
  assert.equal(saved.institutions.gb.statutes?.tax?.id, undefined);
  const fork = await opening('gb', { save: saved });
  assert.equal(fork.ready.restored, true);
  assert.deepEqual(fork.snapshot().institutions.gb.bill, saved.institutions.gb.bill);
  const compare = await opening('gb');
  for (const worker of [game, fork, compare]) {
    for (let day = 0; day < draft.debate; day++) startDay(worker);
    assert.equal(worker.snapshot().institutions.gb.statutes?.tax?.id, undefined);
  }
  assert.equal(game.snapshot().institutions.gb.bill.phase, 'assent');
  for (const worker of [game, fork, compare]) for (let day = 0; day <= draft.implementation; day++) startDay(worker);
  const after = game.snapshot();
  assert.ok(after.institutions.gb.statutes?.tax?.id);
  assert.equal(after.institutions.gb.statuteArchive[0].spent, draft.cost);
  assert.deepEqual(after.institutions.gb, fork.snapshot().institutions.gb);
  assert.deepEqual(after.nationals.gb.budget, fork.snapshot().nationals.gb.budget);
  assert.ok(after.nationals.gb.budget.tax > compare.snapshot().nationals.gb.budget.tax * 1.06);
});

test('the queued bill can be withdrawn without cash refunds or immediately filing it again', async () => {
  const game = await opening();
  assert.ok(issue(game, 'file', 'equal-tax').title);
  const cash = game.snapshot().nationals.gb.account.treasury;
  assert.ok(issue(game, 'withdraw').title);
  assert.equal(game.snapshot().nationals.gb.account.treasury, cash);
  assert.match(issue(game, 'file', 'equal-tax').error, /90日/);
  assert.equal(game.snapshot().institutions.gb.statuteArchive[0].status, 'withdrawn');
});

test('British dissolution prevents the actual division even if the bill qualified on filing', async () => {
  const game = await opening();
  assert.ok(issue(game, 'file', 'equal-tax').title);
  const result = game.command({ type:'realm-council-order',council:'westminster',action:'dissolve' },'realm-council-result').result;
  assert.ok(result.title, result.error);
  for (let i = 0; i < 28; i++) startDay(game);
  const ended = game.snapshot().institutions.gb.statuteArchive[0];
  assert.equal(ended.status, 'rejected');
  assert.match(ended.detail, /解散中/);
});

test('prerequisites and conflicts block repeal and protect a dependent law', async () => {
  const game = await opening('fr');
  game.inspect('world.time.timestamp = Date.UTC(1792,0,1)');
  assert.match(issue(game, 'file', 'civil-code').error, /公開審理/);
  game.inspect(`(() => {
    world.time.timestamp = Date.UTC(1792,0,1);
    world.institutions.fr.statutes = {
      justice: { id:'civil-code', at: world.time.timestamp },
      citizenship: { id:'equal-civil-standing', at: world.time.timestamp },
    };
  })()`);
  assert.match(issue(game, 'repeal', 'civil-code').error, /先にその法律を廃止/);
  assert.match(issue(game, 'file', 'estate-status').error, /法廷での身分平等の廃止/);
});

test('funding shortage pauses implementation and approval resumes after funds return', async () => {
  const game = await opening();
  assert.ok(issue(game, 'file', 'equal-tax').title);
  game.inspect(`(() => {
    const bill = world.institutions.gb.bill;
    bill.days = 1;
    advanceStatutes(world, world.military.playerCountryId);
    advanceStatutes(world, world.military.playerCountryId);
    bill.days = 1;
    world.nations.states.gb.account.treasury = 0;
    advanceStatutes(world, 'gb');
  })()`);
  assert.match(game.snapshot().institutions.gb.bill.blocked, /施行費/);
  game.inspect(`(() => {
    world.nations.states.gb.account.treasury = 16000;
    advanceStatutes(world, 'gb');
  })()`);
  assert.ok(game.snapshot().institutions.gb.statuteArchive[0].status === 'enacted');
  assert.equal(game.snapshot().nationals.gb.account.treasury, 3200);
});

test('enacted volunteer terms reduce the legal number of troops that can be hired in a single batch', async () => {
  const game = await opening();
  const before = game.inspect("previewFormation(world,{action:'raise',provinceId:'london',amount:world.formation.rules.maximumPerTraining})");
  assert.doesNotMatch(before.error ?? '', /訓練できる上限/);
  game.inspect("world.institutions.gb.statutes = {recruitment:{id:'volunteer-terms', at:world.time.timestamp}}");
  assert.match(game.inspect("previewFormation(world,{action:'raise',provinceId:'london',amount:world.formation.rules.maximumPerTraining})").error, /訓練できる上限/);
});

test('the emancipation statute changes real colonial status without changing population or treasury by itself', async () => {
  const game = await opening('fr', { atlas:'expanded' });
  const before = game.snapshot();
  assert.ok(game.inspect("nationalColonyAuthority(world,'fr').some(id=>world.colonies[id].bondage)"));
  game.inspect("applyStatute(world,'fr',world.statuteCatalogue.get('emancipation'),false)");
  assert.ok(game.inspect("nationalColonyAuthority(world,'fr').every(id=>!world.colonies[id].bondage)"));
  const after = game.snapshot();
  assert.deepEqual(after.population, before.population);
  assert.equal(after.nationals.fr.account.treasury, before.nationals.fr.account.treasury);
});

test('a Phase 32 published save resumes with the same offices, policies, and receivables', { skip: !process.env.PHASE32_ARTIFACT }, async () => {
  const original = await openWorker(await loadArtifact(process.env.PHASE32_ARTIFACT), { mode:'grand-gb',control:'direct',atlas:'expanded' });
  const past = original.snapshot();
  const game = await opening('gb', { save: past, atlas:'expanded' });
  assert.ok(game.ready.restored);
  const current = game.snapshot();
  assert.deepEqual(current.institutions, past.institutions);
  assert.deepEqual(current.realmCouncils, past.realmCouncils);
  assert.equal(current.nationals.gb.account.treasury, past.nationals.gb.account.treasury);
  assert.equal(quote(game).laws.length, 4);
});

test('observation reads individual legislative agendas without taking control of that country', async () => {
  const game = await opening('fr', { control:'spectator', observe:'gb' });
  const before = game.snapshot();
  assert.equal(quote(game).laws[0].ballot.chambers.commons.total, 558);
  game.command({ type:'governance-observe', country:'at' }, 'governance-state');
  assert.equal(quote(game).laws[0].ballot.chambers, null);
  assert.deepEqual(game.snapshot().institutions, before.institutions);
  assert.match(game.command({ type:'institution-order',action:'file',law:'equal-tax' },'governance-denied').result.error,/AI/);
});

test('a real compromise pays once and shifts the vote of an opposing faction', async () => {
  const game = await opening();
  game.inspect("world.politics.government = ['constitutional']");
  assert.ok(issue(game, 'file', 'equal-tax').title);
  const initial = quote(game);
  const concession = initial.agenda.negotiations.find(row => row.id === 'aristocrats') ?? initial.agenda.negotiations[0];
  assert.ok(concession);
  const first = initial.laws[0].ballot.votes.find(row => row.id === concession.id).score;
  const cash = game.snapshot().nationals.gb.account.treasury;
  assert.ok(issue(game, 'negotiate', undefined, { faction: concession.id }).title);
  assert.equal(game.snapshot().nationals.gb.account.treasury, cash - concession.cost);
  const second = quote(game).laws[0].ballot.votes.find(row => row.id === concession.id).score;
  assert.ok(second >= Math.min(100, first + 35));
  assert.ok(issue(game, 'negotiate', undefined, { faction: concession.id }).error);
  assert.equal(game.snapshot().nationals.gb.account.treasury, cash - concession.cost);
});

test('switching to a successor regime terminates its predecessor’s pending statute', async () => {
  const game = await opening('fr');
  assert.ok(issue(game, 'file', 'commuted-dues').title);
  game.inspect("world.nations.states.fr.regime = 'constitutional'; advanceStatutes(world, 'fr')");
  const saved = game.snapshot().institutions.fr;
  assert.equal(saved.bill, undefined);
  assert.match(saved.statuteArchive[0].detail, /政体の交代/);
});

test('a planned repeal restores the default only after the enactment payment', async () => {
  const game = await opening('fr');
  game.inspect("applyStatute(world, 'fr', world.statuteCatalogue.get('commuted-dues'), false)");
  const before = quote(game, 'land').laws.find(row => row.id === 'commuted-dues');
  assert.ok(before.active);
  assert.ok(issue(game, 'repeal', 'commuted-dues').title);
  assert.equal(game.inspect("statuteEffect(world,'fr','harvest')"), .026);
  game.inspect(`(() => {
    const bill = world.institutions.fr.bill;
    bill.days = 1;
    advanceStatutes(world, world.military.playerCountryId);
    advanceStatutes(world, world.military.playerCountryId);
    bill.days = 1;
    advanceStatutes(world, 'fr');
  })()`);
  assert.equal(game.inspect("statuteEffect(world,'fr','harvest')"), 0);
  assert.equal(game.snapshot().institutions.fr.statuteArchive[0].spent, before.cost);
});

test('the enacted franchise changes the British Commons election through the revised electorate', async () => {
  const ordinary = await opening();
  const expanded = await opening();
  expanded.inspect("applyStatute(world,'gb',world.statuteCatalogue.get('franchise'),false)");
  for (const game of [ordinary, expanded]) {
    game.inspect("world.time.timestamp = Date.UTC(1790,5,16); westminsterElection(world)");
  }
  const oldSeats = ordinary.snapshot().realmCouncils.westminster.commons;
  const newSeats = expanded.snapshot().realmCouncils.westminster.commons;
  assert.notDeepEqual(newSeats, oldSeats);
  assert.equal(Object.values(newSeats).reduce((total, seats) => total + seats, 0), 558);
});

test('the general levy lapses when the country is no longer at war', async () => {
  const game = await opening('fr');
  game.inspect("applyStatute(world,'fr',world.statuteCatalogue.get('general-levy'),false)");
  assert.equal(game.inspect("statuteEffect(world,'fr','recruit')"), .42);
  startDay(game);
  assert.equal(game.inspect("statuteEffect(world,'fr','recruit')"), 0);
  assert.ok(game.snapshot().governance.timeline.some(row => row.detail.includes('戦時国民総動員が終戦により失効')));
});
