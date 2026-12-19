import assert from 'node:assert/strict';
import test from 'node:test';
import { loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const open = (options = {}) => openWorker(artifact, { mode: 'grand-es', seed: 1790, atlas: 'expanded', control: 'direct', ...options });
const iberia = { action: 'form', formation: 'iberian-union', route: 'federation' };
const orders = (game, fields, preview = false) => game.command({ type: preview ? 'statehood-preview' : 'statehood-order',
  ...iberia, ...fields }, 'statehood-result');
const date = `
  world.time.timestamp = Date.UTC(1793, 0, 1);
  world.development.month = developmentMonth(world.time.timestamp);
  world.population.month = populationMonth(world.time.timestamp);
  world.relations.day = worldDay(world.time.timestamp);
`;
const credentials = `
  Object.assign(bilateral(world, 'es', 'pt'), { alliance: true, opinion: 95 });
  Object.assign(bilateral(world, 'es', 'gb'), { opinion: 85 });
  synchronizeRelations(world);
`;
const accountTotals = `(() => {
  const states = ['es', 'pt'].map(id => world.nations.states[id]);
  return {
    account: Object.fromEntries(Object.keys(states[0].account).map(key =>
      [key, states.reduce((sum, state) => sum + state.account[key], 0)])),
    debt: states.reduce((sum, state) => sum + state.debt, 0),
    soldiers: [...world.military.troops.values()].filter(row => ['es','pt'].includes(row.countryId)).reduce((sum,row) => sum + row.soldiers, 0),
    ships: world.maritime.fleets.filter(row => ['es','pt'].includes(row.countryId)).reduce((sum,row) => sum + row.ships, 0),
  };
})()`;

test('formation preview describes date, recognition, partner consent and uncontested seats without spending', async () => {
  const game = await open();
  const before = game.snapshot();
  const { result } = orders(game, {}, true);
  assert.match(result.requirements.join(' '), /1792/);
  assert.match(result.requirements.join(' '), /承認/);
  assert.match(result.requirements.join(' '), /ポルトガル.*同盟/);
  assert.equal(result.seats.length, 3);
  assert.equal(result.votes[0].id, 'pt');
  assert.ok(orders(game, {}).result.error);
  assert.deepEqual(game.snapshot(), before);
  game.inspect(date + credentials + "world.military.territory.get('porto').controllerId = 'gb';");
  assert.match(orders(game, {}, true).result.error, /中核州/);
});

test('federation leaves both treasuries and territories separate and creates a usable external defense pact', async () => {
  const game = await open();
  game.inspect(date + credentials);
  const before = game.snapshot();
  const quote = orders(game, {}, true).result;
  assert.equal(quote.error, undefined);
  assert.deepEqual(quote.recognition, ['gb']);
  assert.ok(orders(game, {}).result.title);
  const after = game.snapshot();
  assert.deepEqual(after.territory, before.territory);
  assert.deepEqual(after.nationals.pt.account, before.nationals.pt.account);
  assert.equal(after.nationals.es.account.treasury, before.nationals.es.account.treasury - quote.cost);
  assert.equal(game.inspect("world.nations.states.pt.autonomousProvinces.lisbon"), Date.UTC(1793, 0, 1) + 5 * 365 * 86400000);
  assert.equal(game.message('country-identities').identities[0].name, 'イベリア連合');
  assert.equal(game.message('country-identities').identities[0].flag, 'iberian-federal-if');
  assert.match(game.message('dispatch-news').press.localNews[0].detail, /イベリア連合|旗章/);
  assert.equal(game.inspect("countryIdentity(world, 'es', {at: Date.UTC(1792, 0, 1)}).name"), 'スペイン王国');
  game.inspect("bilateral(world,'es','pt').alliance = false; synchronizeRelations(world);");
  const attack = game.inspect("executeWorldOrder(world, 'fr', { type:'war', target:'pt' })");
  assert.ok(attack.title, attack.error);
  assert.ok(game.inspect("joinWarConference(world,'es',{warId:bilateral(world,'fr','pt').war.id}).defensiveJoin"));
  const saved = game.snapshot();
  const restored = await open({ save: saved });
  assert.ok(restored.ready.restored, restored.ready.restoreError);
  assert.ok(orders(restored, { action: 'withdraw' }).result.title);
  assert.equal(restored.inspect("formationDefense(world,'es','pt')"), false);
  assert.equal(restored.inspect("countryIdentity(world,'es').name"), 'スペイン王国');
});

test('diplomatic integration transfers assets, army and fleets once, renews consenting treaties and round-trips', async () => {
  const game = await open();
  game.inspect(date + credentials + `
    Object.assign(bilateral(world, 'pt', 'gb'), { alliance:true, guarantees:['pt'], tradeAccordUntil: world.relations.day + 200 });
    Object.assign(bilateral(world, 'pt', 'nl'), { alliance:true, access:['pt'] });
    world.nations.states.pt.debt += 15000;
    const paid = executeWorldOrder(world, 'pt', { type:'build', provinceId:'lisbon', projectType:'farm' });
    if (paid.error) throw Error(paid.error);
  `);
  const totals = game.inspect(accountTotals);
  const before = game.snapshot();
  const quote = orders(game, { route: 'integration' }, true).result;
  assert.ok(quote.transfer >= 10, quote.error);
  const signed = orders(game, { route: 'integration' });
  assert.ok(signed.result.title, signed.result.error);
  assert.equal(signed.result.territory.length, quote.transfer);
  const expected = structuredClone(totals);
  expected.account.treasury -= quote.cost;
  assert.deepEqual(game.inspect(accountTotals), expected);
  const saved = game.snapshot();
  assert.equal(saved.nationals.pt.government.status, 'annexed');
  assert.equal(saved.nationals.pt.government.successor, 'es');
  assert.deepEqual(game.inspect("bilateral(world,'es','gb').guarantees"), ['es']);
  assert.equal(game.inspect("bilateral(world,'es','gb').alliance"), true);
  assert.equal(game.inspect("bilateral(world,'es','nl').alliance"), before.relations.pairs['es:nl'].alliance);
  assert.ok(game.inspect("[...world.construction.current.values()].some(row => row.provinceId === 'lisbon' && row.type === 'farm')"));
  assert.ok(saved.territory.filter(row => row.id === 'lisbon').every(row => row.ownerId === 'es' && row.controllerId === 'es'));
  assert.ok(orders(game, { route: 'integration' }).result.error);
  const restored = await open({ save: saved });
  assert.ok(restored.ready.restored, restored.ready.restoreError);
  assert.equal(restored.ready.identities.find(row => row.id === 'es').name, 'イベリア連合');
  assert.deepEqual(restored.inspect(accountTotals), expected);
  const corrupted = structuredClone(saved);
  corrupted.statehood.formations['iberian-union'].partners = ['pt','pt'];
  assert.equal((await open({ save: corrupted })).ready.restored, false);
});

test('the dynastic route checks a living royal bond and preserves the subordinate court', async () => {
  const game = await open();
  game.inspect(date + credentials);
  const before = game.snapshot();
  assert.match(orders(game, { route: 'dynastic' }, true).result.error, /王朝協定/);
  game.inspect("bilateral(world,'es','pt').dynasty = true;");
  assert.ok(orders(game, { route: 'dynastic' }).result.title);
  const after = game.snapshot();
  assert.equal(after.nationals.pt.government.dependency, 'dynastic-union');
  assert.equal(after.people.courts.pt.head, before.people.courts.pt.head);
  assert.equal(game.inspect("peopleView(world,'pt').headId"), after.people.courts.es.head);
  assert.match(game.inspect("quotePersonalOrder(world,'pt',{action:'abdicate'}).error"), /盟主/);
  assert.deepEqual(after.territory, before.territory);
  assert.ok(orders(game, { action: 'withdraw' }).result.title);
  assert.equal(game.snapshot().nationals.pt.government.protector, null);
});

test('a peace-backed formation requires an enacted congress clause for a core province', async () => {
  const game = await open({ mode: 'grand-nl' });
  game.inspect(`
    world.time.timestamp = Date.UTC(1812, 0, 1);
    world.development.month = developmentMonth(world.time.timestamp);
    world.nations.states.nl.regime = 'constitutional';
    const former = world.military.territory.get('brussels');
    transferSovereignProvince(world, former, former.ownerId, 'nl');
    Object.assign(bilateral(world,'nl','gb'), {opinion:85});
  `);
  const fields = { formation: 'united-netherlands', route: 'congress' };
  assert.match(orders(game, fields, true).result.error, /8年以内/);
  game.inspect("world.relations.settlements.push({endedAt:world.time.timestamp,clauses:[{ kind:'cession',to:'nl',from:'at',provinceId:'brussels'}]})");
  assert.ok(orders(game, fields).result.title);
  assert.equal(game.message('country-identities').identities.find(row => row.id === 'nl').flag, 'nl-tricolour');
});

test('AI uses the same formation order and never takes a directly controlled partner', async () => {
  const direct = await open({ mode: 'grand-pt' });
  direct.inspect(date + credentials);
  assert.equal(direct.inspect("advanceStateFormations(world); Boolean(world.statehood.formations?.['iberian-union'])"), false);
  const observer = await open({ control: 'spectator' });
  observer.inspect(date + credentials + "world.strategy.mode = 'historical'; advanceStateFormations(world);");
  const saved = observer.snapshot();
  assert.equal(saved.statehood.formations['iberian-union'].route, 'federation');
  assert.ok(saved.governance.decisions.some(row => row.goal.includes('半島の共同防衛')));
});

test('a sphere treaty can replace a white peace only with a decisive occupation and the real war aim', async () => {
  const game = await open({ mode: 'grand-ru' });
  game.inspect(date + `
    executeWorldOrder(world,'ru',{ type:'war', target:'pl', aim:{kind:'sphere'} });
    const dispute = bilateral(world, 'ru', 'pl');
    dispute.war.since = world.time.timestamp - 400 * HOUR_MS * 24;
    world.nations.states.pl.fatigue = 100;
    world.nations.states.pl.government.legitimacy = 15;
  `);
  const session = `(() => {
    const pair = bilateral(world,'ru','pl');
    const order = {warId:pair.war.id, opponent:'pl', clauses:[{kind:'sphere', from:'pl', to:'ru'}]};
    const group = conferenceForPair(pair);
    return { preview: previewCongress(world,'ru',order), plan: planWarSettlement(world,group,'ru',true)?.order };
  })()`;
  assert.match(game.inspect(session).preview.error, /大規模な占領/);
  game.inspect("for (const area of world.territory) if (area.ownerId === 'pl' && area.id !== 'warsaw') area.controllerId='ru';");
  const result = game.inspect(session);
  assert.ok(result.preview.accepted, result.preview.error);
  assert.ok(result.plan?.clauses.some(row => row.kind === 'sphere'));
  assert.ok(game.inspect("concludeCongress(world,'ru',{warId:bilateral(world,'ru','pl').war.id,opponent:'pl',clauses:[{kind:'sphere',from:'pl',to:'ru'}]}).title"));
  assert.equal(game.snapshot().nationals.pl.government.dependency, 'sphere');
});

test('a save generated with the published Phase 30 Worker restores unchanged', { skip: !process.env.PHASE30_ARTIFACT }, async () => {
  const old = await openWorker(await loadArtifact(process.env.PHASE30_ARTIFACT),
    { mode: 'grand-es', seed: 1790, atlas: 'expanded', control: 'direct' });
  const save = old.snapshot();
  const next = await open({ save });
  assert.ok(next.ready.restored, next.ready.restoreError);
  assert.deepEqual(next.snapshot(), save);
});

test('a third member can leave an active federation and loses the treaty passage immediately', async () => {
  const game = await open({ mode: 'grand-at' });
  game.inspect(`
    world.time.timestamp = Date.UTC(1796, 0, 1);
    world.development.month = developmentMonth(world.time.timestamp);
    world.relations.day = worldDay(world.time.timestamp);
    world.nations.states.at.regime = 'constitutional';
    for (const id of ['wa','md']) Object.assign(bilateral(world,'at',id), {alliance:true,opinion:95});
    bilateral(world,'at','gb').opinion = 85;
    synchronizeRelations(world);
  `);
  const formed = orders(game, { formation: 'danubian-federation' });
  assert.ok(formed.result.title, formed.result.error);
  assert.equal(game.inspect("world.military.passage.get('wa').has('md')"), true);
  const successor = game.inspect("commandStateFormation(world,'wa',{action:'withdraw',formation:'danubian-federation'})");
  assert.match(successor.title, /離脱/);
  assert.equal(game.inspect("formationDefense(world,'at','md')"), true);
  assert.equal(game.inspect("world.military.passage.get('wa').has('md')"), false);
  assert.equal(game.snapshot().statehood.formations['danubian-federation'].endedAt, null);
});
