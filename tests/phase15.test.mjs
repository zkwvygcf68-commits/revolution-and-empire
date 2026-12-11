import assert from 'node:assert/strict';
import test from 'node:test';
import { loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const open = (save, mode = 'grand-fr', source = artifact) => openWorker(source, { mode, save, seed: 1790, control: 'direct' });
const order = (worker, action, options) => worker.command({ type: 'statehood-order', action, ...options }, 'statehood-result');
const preview = (worker, action, options) => worker.command({ type: 'statehood-preview', action, ...options }, 'statehood-result').result;
const holding = (saved, id) => saved.territory.find(row => row.id === id);
const totals = (save, ids, field) => ids.reduce((sum, id) => sum + save.nationals[id].account[field], 0);

test('州を分離すると新しい主権国家が生まれ、人口・公債・備蓄が保存される', async () => {
  const worker = await open();
  const before = worker.snapshot();
  assert.ok(preview(worker, 'charter', { provinceId: 'paris' }).error);
  const quote = preview(worker, 'charter', { provinceId: 'lyon' });
  assert.ok(quote.cost > 0, quote.error);
  assert.deepEqual(worker.snapshot(), before);
  const { result, territory } = order(worker, 'charter', { provinceId: 'lyon' });
  assert.equal(result.country, 'state-1', result.error);
  assert.equal(territory[0].sovereignty, 'integrating');
  const after = worker.snapshot();
  assert.equal(holding(after, 'lyon').ownerId, result.country);
  assert.equal(after.nationals[result.country].government.capital, 'lyon');
  const old = before.nationals.fr;
  for (const field of ['civilianPopulation', 'civilianWorkers', 'food', 'equipment', 'coal', 'ammunition', 'treasury']) {
    assert.equal(totals(after, ['fr', result.country], field), old.account[field] - (field === 'treasury' ? quote.cost : 0));
  }
  assert.equal(after.nationals.fr.debt + after.nationals[result.country].debt, old.debt);
  assert.ok(after.relations.pairs['gb:state-1']);
  assert.ok(after.nationalContexts[result.country]);
  const restored = await open(after);
  assert.equal(restored.ready.restored, true, restored.ready.restoreError);
  assert.deepEqual(restored.snapshot().statehood, after.statehood);
  restored.command({ type: 'governance-observe', country: result.country }, 'governance-state');
  assert.deepEqual(restored.snapshot().statehood, after.statehood);
  const takeover = restored.command({ type: 'governance-takeover', country: result.country }, 'governance-takeover');
  assert.ok(takeover.save, takeover.result.error);
  const successor = await open(takeover.save, 'grand-' + result.country);
  assert.equal(successor.ready.restored, true, successor.ready.restoreError);
  assert.equal(successor.ready.definitions.scenario.playerCountryId, result.country);
  successor.command({ type: 'set-speed', speed: 2400 });
  successor.command({ type: 'toggle-pause' });
  successor.tick();
  assert.ok(successor.snapshot().nationals[result.country].budget);
});

test('同盟国の統合は国の資産、債務、予備役と生存部隊を一度だけ継承する', async () => {
  const worker = await open();
  const founded = order(worker, 'protectorate', { provinceId: 'lyon' }).result.country;
  assert.ok(founded);
  worker.inspect(`(() => {
    const pair = bilateral(world, 'fr', 'state-1');
    pair.opinion = 65;
    pair.alliance = true;
    world.land.strategy.reserves['state-1'] = 900;
    const other = world.military.troops.get('rhine');
    other.countryId = 'state-1';
    other.provinceId = 'lyon';
    other.generalId = null;
    const fleet = world.maritime.fleets.find(row => row.countryId === 'fr');
    fleet.countryId = 'state-1';
    world.land.shipments.push({ country: 'state-1', armyId: 'rhine', route: { sourceId: 'lyon' },
      goods: { food: 150 }, arrives: world.time.timestamp + 24 * 3600000 });
    synchronizeRelations(world);
  })()`);
  const before = worker.snapshot();
  const quote = preview(worker, 'union', { target: founded });
  assert.ok(quote.cost > 0, quote.error);
  assert.ok(!order(worker, 'union', { target: founded }).result.error);
  const merged = worker.snapshot();
  assert.equal(merged.nationals[founded].government.status, 'annexed');
  assert.equal(merged.nationals[founded].government.successor, 'fr');
  assert.equal(merged.nationals[founded].account.civilianPopulation, 0);
  assert.equal(merged.nationals[founded].debt, 0);
  assert.equal(merged.nationals.fr.debt, before.nationals.fr.debt + before.nationals[founded].debt);
  assert.equal(merged.land.strategy.reserves.fr, 900);
  assert.equal(new Map(merged.military.troops).get('rhine').countryId, 'fr');
  const inheritedFleet = before.maritime.fleets.find(row => row.countryId === founded);
  assert.equal(merged.maritime.fleets.find(row => row.id === inheritedFleet.id).countryId, 'fr');
  assert.equal(merged.maritime.fleets.find(row => row.id === inheritedFleet.id).ships, inheritedFleet.ships);
  assert.equal(merged.land.shipments.some(row => row.country === founded), false);
  assert.equal(merged.land.totals[founded].food.returned, 150);
  assert.equal(merged.nationals.fr.account.food, totals(before, ['fr', founded], 'food') + 150);
  assert.equal(holding(merged, 'lyon').ownerId, 'fr');
  assert.equal(merged.nationals.fr.account.treasury, totals(before, ['fr', founded], 'treasury') - quote.cost);
  assert.ok(order(worker, 'union', { target: founded }).result.error);
  assert.deepEqual(worker.snapshot(), merged);
});

test('制圧した他国領の新政府を講和で承認し、同じ州への割譲は併記できない', async () => {
  const worker = await open();
  const result = worker.inspect(`(() => {
    const declared = executeWorldOrder(world, 'fr', { type: 'war', target: 'at' });
    if (declared.error) return declared;
    const pair = bilateral(world,'fr','at');
    const target = world.military.territory.get('milan');
    for (const area of world.territory) if (area.ownerId === 'at') area.controllerId = 'fr';
    world.nations.states.at.fatigue = 100;
    world.nations.states.at.government.legitimacy = 8;
    for (const army of world.military.troops.values()) if (army.countryId === 'at') army.soldiers = 0;
    const clause = { kind:'charter', from:'at', to:'fr', provinceId:target.id };
    const input = { warId:pair.war.id, opponent:'at', clauses:[clause] };
    const invalid = congressQuote(world, 'fr', { ...input, clauses:[clause,{ ...clause, kind:'cession' }] });
    const signed = concludeCongress(world, 'fr', input);
    return { invalid, signed, owner:target.ownerId, protectedBy:world.nations.states[target.ownerId].government.protector,
      pair:pair.war };
  })()`);
  assert.ok(result.invalid.error);
  assert.ok(result.signed.title, result.signed.error);
  assert.equal(result.owner, 'state-1');
  assert.equal(result.protectedBy, 'fr');
  assert.equal(result.pair, null);
});

test('首都の移転と自治は費用を支払って発効し、占領と領土所有を区別する', async () => {
  const worker = await open();
  assert.ok(!order(worker, 'capital', { provinceId: 'lyon' }).result.error);
  assert.equal(worker.snapshot().nationals.fr.government.capital, 'lyon');
  assert.ok(preview(worker, 'capital', { provinceId: 'paris' }).error);
  const autonomy = order(worker, 'autonomy', { provinceId: 'lille' });
  assert.equal(autonomy.territory[0].sovereignty, 'autonomous');
  assert.equal(autonomy.territory[0].ownerId, 'fr');
  const observed = worker.inspect(`(() => {
    const region = world.military.territory.get('lille');
    region.controllerId = 'at';
    return { owner: region.ownerId, status: describeTerritory(world, region) };
  })()`);
  assert.deepEqual(observed, { owner: 'fr', status: 'occupied' });
});

test('ワルシャワ公国は指定地域を制圧した講和から成立する', async () => {
  const worker = await open(undefined, 'grand-pr');
  const result = worker.inspect(`(() => {
    const declared = executeWorldOrder(world, 'pr', { type: 'war', target: 'pl' });
    if (declared.error) return declared;
    const pair = bilateral(world,'pl','pr');
    const clause = { kind:'charter', from:'pl', to:'pr', provinceId:'warsaw', template:'warsaw' };
    const treaty = { warId:pair.war.id, opponent:'pl', clauses:[clause] };
    const tooEarly = congressQuote(world,'pr',treaty).error;
    world.time.timestamp = Date.UTC(1807,6,9);
    const missingOccupation = congressQuote(world,'pr',treaty).error;
    for (const area of world.territory) if (area.ownerId === 'pl') area.controllerId = 'pr';
    world.nations.states.pl.fatigue = 100;
    world.nations.states.pl.government.legitimacy = 8;
    for (const army of world.military.troops.values()) if (army.countryId === 'pl') army.soldiers = 0;
    const signed = concludeCongress(world, 'pr', treaty);
    return { tooEarly, missingOccupation, signed, charter: world.statehood.foundations['state-1'] };
  })()`);
  assert.ok(result.tooEarly);
  assert.ok(result.missingOccupation);
  assert.ok(result.signed.title, result.signed.error);
  assert.equal(result.charter.name, 'ワルシャワ公国');
  assert.deepEqual(result.charter.provinces, ['warsaw', 'poznan']);
});

test('年代が来ただけでは政変せず、政権動揺と革命派同盟の条件を満たすと成立する', async () => {
  const worker = await open();
  const result = worker.inspect(`(() => {
    world.time.timestamp = Date.UTC(1795,0,15);
    const dutch = world.nations.states.nl;
    dutch.regime = 'royal';
    dutch.government.legitimacy = 45;
    world.nations.states.fr.regime = 'republic';
    world.governance.mode = 'spectator';
    advanceHistoricalReorganizations(world);
    const noAlliance = dutch.regime;
    bilateral(world,'fr','nl').alliance = true;
    advanceHistoricalReorganizations(world);
    return { noAlliance, after:dutch.regime, country:worldCountryName(world,'nl') };
  })()`);
  assert.deepEqual(result, { noAlliance: 'royal', after: 'republic', country: 'バタヴィア共和国' });
});

test('革命政府は講和後に通常の国家へ移行し、兵力と資産を維持して新たな外交ができる', async () => {
  const worker = await open();
  worker.inspect(`(() => {
    const region = world.society.regions.get('paris-basin');
    const split = establishRevolution(world, region);
    region.rebellion = { armyId: 'phase15-revolution', started: world.society.day - 60, split };
    world.society.civilWar = true;
    world.military.territory.get('melun').controllerId = 'rev';
    raiseRebelArmy(world, { id:'phase15-revolution', name:'革命軍', countryId:'rev', provinceId:'melun',
      soldiers:split.soldiers, generalId:null });
  })()`);
  const before = worker.snapshot();
  const signed = worker.command({ type: 'revolution-accord', action: 'independence' }, 'world-diplomatic-result').result;
  assert.ok(signed.title, signed.error);
  const after = worker.snapshot();
  assert.equal(holding(after, 'melun').ownerId, 'state-1');
  assert.equal(after.nationals.rev.government.status, 'inactive');
  assert.equal(after.nationals.rev.account.civilianPopulation, 0);
  assert.equal(after.nationals['state-1'].government.capital, 'melun');
  assert.equal(after.society.civilWar, false);
  assert.equal(new Map(after.military.troops).get('phase15-revolution').countryId, 'state-1');
  assert.equal(new Map(after.military.troops).get('phase15-revolution').soldiers, new Map(before.military.troops).get('phase15-revolution').soldiers);
  for (const good of ['civilianPopulation', 'civilianWorkers', 'food', 'treasury']) {
    assert.equal(totals(after, ['fr', 'state-1', 'rev'], good), totals(before, ['fr', 'rev'], good));
  }
  assert.ok(after.relations.pairs['gb:state-1']);
});

test('新国家の動員は人口がゼロの集団を含んでも不満を数値として計算する', async () => {
  const worker = await open();
  assert.ok(order(worker, 'charter', { provinceId: 'lyon' }).result.country);
  const data = worker.inspect(`withNationalContext(world,'state-1', () => {
    const region = world.society.regions.get('heartland');
    const original = Object.fromEntries(region.pops.map(pop => [pop.id,pop.initial]));
    region.pops.push({ id:'notables', initial:0, size:0, drafted:0, volunteers:0, anger:32 });
    const plan = recruitmentFunding(world, 300, world.formation.rules);
    if (plan.error) return plan;
    commitRecruitment(world, 300, plan);
    recordSocialDraft(world, 300, { voluntary:true });
    return { original, moods:region.pops.map(pop => pop.anger), volunteers:region.pops.reduce((n,pop) => n+pop.volunteers,0) };
  })`);
  assert.ok(!data.error, data.error);
  assert.ok(Object.values(data.original).some(value => value > 0));
  assert.equal(data.volunteers, 300);
  assert.ok(data.moods.every(anger => Number.isFinite(anger)));
});

test('Phase 14の公開セーブから国境・時刻・軍事台帳を維持する',
  { skip: !process.env.PHASE14_ARTIFACT }, async () => {
    const previous = await open(undefined, 'grand-fr', await loadArtifact(process.env.PHASE14_ARTIFACT));
    const before = previous.snapshot();
    assert.equal(before.version, 19);
    const worker = await open(before);
    assert.equal(worker.ready.restored, true, worker.ready.restoreError);
    const after = worker.snapshot();
    assert.equal(after.version, 25);
    assert.deepEqual(after.territory, before.territory);
    assert.deepEqual(after.military, before.military);
    assert.equal(after.time.timestamp, before.time.timestamp);
    assert.deepEqual(after.statehood.foundations, {});
  });
