import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const day = 24 * HOUR_MS;
const open = (country = 'gb', save) => openWorker(artifact, { mode: 'grand-' + country, save });
const area = (save, id) => save.territory.find(row => row.id === id);
const diplomacy = (session, action, params) => session.command({ type: 'world-diplomatic-order', action, ...params }, 'world-diplomatic-result');
const congress = (session, warId, clauses = []) => session.command({ type: 'congress-preview', warId, clauses }, 'congress-preview').result;
const institution = (session, action, params) => session.command({ type: 'institution-order', action, ...params }, 'politics-result');
const war = (session, target) => assert.ok(diplomacy(session, 'war', { countryId: target }).result.title);

function play(session, days) {
  const end = session.time.timestamp + day * days;
  session.command({ type: 'set-speed', speed: 24 });
  while (session.time.timestamp < end && !session.time.ended) {
    if (session.time.paused) session.command({ type: 'toggle-pause' });
    session.tick();
  }
  assert.equal(session.time.timestamp, end);
}

test('cabinet authority and a voted tax law persist, and the law changes actual tax receipts', async () => {
  const session = await open();
  const assigned = institution(session, 'appoint', { office: 'finance', faction: 'aristocrats' }).result;
  assert.ok(assigned.title, assigned.error);
  assert.ok(institution(session, 'appoint', { office: 'finance', faction: 'popular' }).result.error);
  const start = session.snapshot();
  const comparison = await open('gb', start);
  const quote = session.message('politics-result').politics.institutions.laws.find(row => row.id === 'equal-tax');
  assert.equal(quote.error, '');
  assert.ok(quote.yes >= quote.required);
  const passed = institution(session, 'enact', { law: 'equal-tax' }).result;
  assert.ok(passed.title, passed.error);
  const saved = session.snapshot();
  assert.equal(saved.economy.account.treasury, start.economy.account.treasury - quote.cost);
  assert.ok(institution(session, 'enact', { law: 'equal-tax' }).result.error);
  const resumed = await open('gb', saved);
  assert.equal(resumed.ready.restored, true);
  assert.equal(resumed.ready.politics.institutions.offices.find(row => row.id === 'finance').faction, 'aristocrats');
  for (const branch of [session, comparison, resumed]) play(branch, 2);
  assert.ok(session.snapshot().nationals.gb.budget.tax > comparison.snapshot().nationals.gb.budget.tax * 1.06);
  assert.deepEqual(session.snapshot().institutions, resumed.snapshot().institutions);
  assert.deepEqual(session.snapshot().nationals, resumed.snapshot().nationals);
});

test('court agreements, directional military access and occupation remain distinct', async () => {
  const session = await open('pr');
  for (const kind of ['access', 'dynasty', 'guarantee']) {
    const result = diplomacy(session, kind, { countryId: 'hre' }).result;
    assert.ok(result.title, result.error);
  }
  assert.deepEqual(session.snapshot().relations.pairs['hre:pr'].access, ['pr']);
  assert.deepEqual(session.snapshot().relations.pairs['hre:pr'].guarantees, ['pr']);
  assert.ok(session.snapshot().relations.pairs['hre:pr'].dynasty);
  const result = session.command({ type: 'issue-march', armyId: 'prussian-main', destinationId: 'dresden' }, 'military-result');
  assert.ok(!result.error, result.error);
  play(session, 12);
  const after = session.snapshot();
  assert.equal(new Map(after.military.troops).get('prussian-main').provinceId, 'dresden');
  assert.equal(area(after, 'dresden').controllerId, 'hre');
  assert.ok(!after.relations.pairs['hre:pr'].alliance);
});

test('independence guarantees create a defense bloc and congress only settles that war', async () => {
  const base = await open();
  const start = base.snapshot();
  start.relations.pairs['es:fr'].guarantees = ['es'];
  const conflict = await open('gb', start);
  war(conflict, 'fr');
  const warId = conflict.snapshot().relations.pairs['fr:gb'].war.id;
  play(conflict, 7);
  const state = conflict.snapshot();
  assert.equal(state.relations.pairs['es:gb'].war?.conflictId, warId);
  assert.equal(state.relations.pairs['es:gb'].war.attackCamp, 1);
  state.nationals.fr.fatigue = 100;
  state.nationals.es.fatigue = 100;
  state.relations.pairs['at:fr'].war = { id: state.relations.nextWar++, attacker: 'at', defender: 'fr', since: state.time.timestamp };
  area(state, 'rouen').controllerId = 'gb';
  area(state, 'lille').controllerId = 'at';
  const session = await open('gb', state);
  const occupied = state.population.provinces.rouen.cohorts.reduce((sum, pop) => sum + pop.size, 0);
  const clauses = [{ kind: 'cession', from: 'fr', to: 'gb', provinceId: 'rouen' }, { kind: 'indemnity', from: 'fr', to: 'gb', amount: 9000 }];
  const before = session.snapshot();
  assert.ok(congress(session, warId, [...clauses, clauses[0]]).error);
  assert.ok(diplomacy(session, 'congress', { warId, clauses: [...clauses, clauses[0]] }).result.error);
  assert.deepEqual(session.snapshot(), before);
  const quote = congress(session, warId, clauses);
  assert.ok(quote.accepted, JSON.stringify(quote));
  assert.equal(quote.approvals.length, 3);
  assert.ok(diplomacy(session, 'congress', { warId, clauses }).result.title);
  const result = session.snapshot();
  assert.equal(result.economy.account.civilianPopulation, before.economy.account.civilianPopulation + occupied);
  assert.equal(result.nationals.fr.account.civilianPopulation, before.nationals.fr.account.civilianPopulation - occupied);
  assert.equal(result.economy.account.treasury, before.economy.account.treasury + 9000);
  assert.equal(result.nationals.fr.account.treasury, before.nationals.fr.account.treasury - 9000);
  assert.equal(result.relations.pairs['fr:gb'].war, null);
  assert.equal(result.relations.pairs['es:gb'].war, null);
  assert.ok(result.relations.pairs['at:fr'].war);
  assert.equal(area(result, 'lille').controllerId, 'at');
  assert.equal(area(result, 'rouen').ownerId, 'gb');
  assert.ok((await open('gb', result)).ready.restored);
});

test('annexation transfers assets and territory after full surrender, and a later congress can free a former province', async () => {
  const start = await open();
  war(start, 'pt');
  const saved = start.snapshot();
  const warId = saved.relations.pairs['gb:pt'].war.id;
  const clauses = [{ kind: 'annex', from: 'pt', to: 'gb' }];
  const blocked = await open('gb', saved);
  assert.ok(congress(blocked, warId, clauses).error);
  const owned = saved.territory.filter(row => row.ownerId === 'pt');
  for (const province of owned) province.controllerId = 'gb';
  saved.nationals.pt.fatigue = 87;
  const completed = await open('gb', saved);
  const before = completed.snapshot();
  assert.ok(congress(completed, warId, clauses).accepted);
  assert.ok(diplomacy(completed, 'congress', { warId, clauses }).result.title);
  const result = completed.snapshot();
  assert.ok(owned.every(province => area(result, province.id).ownerId === 'gb'));
  assert.equal(result.nationals.pt.government.status, 'annexed');
  assert.equal(result.nationals.pt.account.treasury, 0);
  assert.equal(result.economy.account.treasury, before.economy.account.treasury + before.nationals.pt.account.treasury);
  assert.equal(result.nationals.gb.debt, before.nationals.gb.debt + before.nationals.pt.debt);
  const france = await open('fr');
  const later = france.snapshot();
  war(france, 'gb');
  Object.assign(later.relations, france.snapshot().relations);
  area(later, 'porto').ownerId = 'gb';
  area(later, 'porto').controllerId = 'fr';
  area(later, 'lisbon').ownerId = 'gb';
  later.nationals.gb.fatigue = 100;
  later.nationals.pt.government.status = 'annexed';
  const restored = await open('fr', later);
  const id = later.relations.pairs['fr:gb'].war.id;
  const returnTerms = [{ kind: 'release', from: 'gb', to: 'pt', provinceId: 'porto' }];
  assert.ok(congress(restored, id, returnTerms).accepted);
  assert.ok(diplomacy(restored, 'congress', { warId: id, clauses: returnTerms }).result.title);
  assert.equal(area(restored.snapshot(), 'porto').ownerId, 'pt');
  assert.equal(restored.snapshot().nationals.pt.government.capital, 'porto');
});

test('revolutionary independence conserves civilian population, debt and assets and survives reload', async () => {
  const session = await open('fr');
  const unrest = session.snapshot();
  const regional = new Map(unrest.society.regions).get('paris-basin');
  for (const pop of regional.pops) pop.anger = 100;
  regional.highDays = 3;
  Object.assign(regional.movement, { stage: 'split', organization: 78, radicalism: 65 });
  const conflict = await open('fr', unrest);
  play(conflict, 1);
  const rebellion = conflict.snapshot();
  rebellion.society.civilWar = true;
  const [province] = rebellion.territory.filter(row => row.ownerId === 'fr' && row.controllerId === 'rev');
  assert.ok(province);
  const next = await open('fr', rebellion);
  const tally = snapshot => ['civilianPopulation', 'civilianWorkers', 'treasury', 'food', 'equipment'].map(key =>
    snapshot.economy.account[key] + snapshot.nationals.rev.account[key]);
  const result = next.command({ type: 'revolution-accord', action: 'independence' }, 'world-diplomatic-result');
  assert.ok(result.result.title, result.result.error);
  const final = next.snapshot();
  assert.deepEqual(tally(final), tally(rebellion));
  assert.equal(final.nationals.fr.debt + final.nationals.rev.debt, rebellion.nationals.fr.debt + rebellion.nationals.rev.debt);
  assert.equal(area(final, province.id).ownerId, 'rev');
  assert.notEqual(final.nationals.rev.government.status, 'inactive');
  assert.equal(final.society.civilWar, false);
  const restored = await open('fr', final);
  assert.equal(restored.ready.restored, true);
  assert.equal(restored.snapshot().independentRevolution, true);
  play(restored, 1);
  assert.equal(area(restored.snapshot(), province.id).ownerId, 'rev');
});

test('a congress can establish a protectorate or restore monarchy after a capital falls', async () => {
  const session = await open();
  war(session, 'fr');
  const save = session.snapshot();
  save.nationals.fr.regime = 'empire';
  save.nationals.fr.fatigue = 95;
  area(save, 'paris').controllerId = 'gb';
  const id = save.relations.pairs['fr:gb'].war.id;
  const subject = { kind: 'subject', from: 'fr', to: 'gb' };
  const restore = { kind: 'restore', from: 'fr', to: 'gb' };
  assert.ok(congress(await open('gb', save), id, [subject, restore]).error);
  for (const clause of [subject, restore]) {
    const branch = await open('gb', save);
    assert.ok(congress(branch, id, [clause]).accepted);
    assert.ok(diplomacy(branch, 'congress', { warId: id, clauses: [clause] }).result.title);
    const settled = branch.snapshot();
    assert.equal(settled.relations.pairs['fr:gb'].war, null);
    assert.equal(area(settled, 'paris').controllerId, 'fr');
    assert.equal(settled.nationals.fr.regime, clause === restore ? 'constitutional' : 'empire');
    assert.equal(settled.nationals.fr.government.protector ?? null, clause === subject ? 'gb' : null);
  }
});

test('reconciliation reunites factions, keeps soldiers and spends the quoted reconstruction cost', async () => {
  const session = await open('fr');
  const unrest = session.snapshot();
  const regional = new Map(unrest.society.regions).get('paris-basin');
  for (const pop of regional.pops) pop.anger = 100;
  regional.highDays = 3;
  Object.assign(regional.movement, { stage: 'split', organization: 78, radicalism: 65 });
  const conflict = await open('fr', unrest);
  play(conflict, 1);
  const save = conflict.snapshot();
  const faction = new Map(save.society.regions).get('paris-basin').rebellion;
  faction.started -= 180;
  save.society.civilWar = true;
  const branch = await open('fr', save);
  assert.equal(branch.ready.society.revolutionaryTerms.unity, '');
  const result = branch.command({ type: 'revolution-accord', action: 'unity' }, 'world-diplomatic-result');
  assert.ok(result.result.title, result.result.error);
  const settled = branch.snapshot();
  assert.equal(settled.economy.account.treasury, save.economy.account.treasury + save.nationals.rev.account.treasury - 18000);
  assert.equal(settled.economy.account.civilianPopulation, save.economy.account.civilianPopulation + save.nationals.rev.account.civilianPopulation);
  assert.equal(new Map(settled.military.troops).get(faction.armyId).countryId, 'fr');
  assert.equal(settled.society.civilWar, false);
  assert.equal(settled.nationals.rev.government.status, 'inactive');
});
