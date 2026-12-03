import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const day = 24 * HOUR_MS;
const open = (country = 'gb', save) => openWorker(artifact, { mode: 'grand-' + country, save });
const order = (session, type, fields) => session.command({ type, ...fields }, 'maritime-result').result;
const findFleet = (state, id) => state.maritime.fleets.find(row => row.id === id);
const region = (state, id) => state.territory.find(row => row.id === id);

function until(session, end, speed = 24) {
  session.command({ type: 'set-speed', speed });
  while (session.time.timestamp < end && !session.time.ended) {
    if (session.time.paused) session.command({ type: 'toggle-pause' });
    session.tick();
  }
  assert.equal(session.time.timestamp, end);
}

function campaignDay(save, timestamp) {
  const today = Math.floor(timestamp / day);
  save.time.timestamp = timestamp;
  save.development.month = new Date(save.time.timestamp).getUTCFullYear() * 12 + new Date(save.time.timestamp).getUTCMonth();
  save.economy.lastSettledDay = save.maritime.day = save.history.day = save.diplomacy.day = save.society.day = today;
  save.relations.day = today;
  save.population.month = new Date(timestamp).getUTCFullYear() * 12 + new Date(timestamp).getUTCMonth();
}

test('the overseas atlas has known seats and resident POPs and keeps short scenarios on the European map', async () => {
  const grand = await open();
  const small = await openWorker(artifact, { mode: '1792' });
  assert.equal(grand.ready.territory.length, 242);
  assert.equal(small.ready.territory.length, 122);
  assert.equal(region(grand.snapshot(), 'new-york').ownerId, 'us');
  assert.equal(region(grand.snapshot(), 'cap-francais').ownerId, 'fr');
  assert.equal(region(grand.snapshot(), 'calcutta').ownerId, 'gb');
  assert.ok(grand.ready.definitions.atlas.views.some(view => view.id === 'india-overseas'));
  const save = grand.snapshot();
  for (const id of ['gb', 'us', 'fr', 'my']) {
    const total = save.territory.filter(row => row.ownerId === id).reduce((sum, row) =>
      sum + save.population.provinces[row.id].cohorts.reduce((people, cohort) => people + cohort.size, 0), 0);
    assert.equal(total, save.nationals[id].account.civilianPopulation);
  }
});

test('shipyards debit real materials and crews and complete after the specified days', async () => {
  const session = await open();
  const choice = { fleetId: 'home', portId: 'london', action: 'build', shipClass: 'merchant' };
  const quote = order(session, 'yard-order', { ...choice, preview: true });
  assert.equal(quote.error, '');
  assert.equal(quote.days, 42);
  const initial = session.snapshot();
  assert.ok(order(session, 'yard-order', choice).title);
  const laidDown = session.snapshot();
  assert.equal(laidDown.economy.account.civilianPopulation, initial.economy.account.civilianPopulation - quote.crew);
  assert.equal(laidDown.economy.account.treasury, initial.economy.account.treasury - quote.cash);
  for (const [key, amount] of Object.entries(quote.materials)) {
    assert.equal(laidDown.economy.account[key], initial.economy.account[key] - amount);
  }
  const resumed = await open('gb', laidDown);
  assert.ok(resumed.ready.restored);
  until(resumed, session.time.timestamp + 42 * day);
  const completed = resumed.snapshot();
  assert.equal(findFleet(completed, 'home').hulls.merchant, findFleet(initial, 'home').hulls.merchant + 1);
  assert.ok(completed.ocean.projects[0].completedAt !== null);
  findFleet(completed, 'home').integrity = 60;
  const repair = await open('gb', completed);
  const work = { fleetId: 'home', portId: 'london', action: 'repair' };
  const survey = order(repair, 'yard-order', { ...work, preview: true });
  assert.ok(survey.days > 0);
  assert.ok(order(repair, 'yard-order', work).title);
  until(repair, repair.time.timestamp + survey.days * day);
  assert.equal(findFleet(repair.snapshot(), 'home').integrity, 100);
});

test('an expedition crosses the Atlantic and resumes its voyage from a saved position', async () => {
  const session = await open();
  const transport = order(session, 'fleet-transport', { fleetId: 'western', armyId: 'british-expedition', portId: 'halifax' });
  assert.ok(transport.title, transport.error);
  const fleet = findFleet(session.snapshot(), 'western');
  assert.ok(fleet.order.remaining > 400);
  assert.deepEqual(fleet.order.route.zones, ['atlantic', 'west-atlantic']);
  const eta = session.time.timestamp + fleet.order.remaining * HOUR_MS;
  until(session, session.time.timestamp + 3 * day);
  const reloaded = await open('gb', session.snapshot());
  assert.ok(reloaded.ready.restored);
  until(reloaded, eta);
  const saved = reloaded.snapshot();
  assert.equal(findFleet(saved, 'western').zone, 'west-atlantic');
  assert.equal(new Map(saved.military.troops).get('british-expedition').provinceId, 'halifax');
});

test('overseas cargo moves out of local stocks and reaches the national inventory exactly once', async () => {
  const source = await open();
  const opening = source.snapshot();
  opening.colonies.jamaica.auto = false;
  const country = await open('gb', opening);
  until(country, country.time.timestamp + 3 * day);
  const local = country.snapshot().colonies.jamaica.stocks.sugar;
  assert.ok(local > 0);
  assert.ok(order(country, 'colony-order', { action: 'charter', colonyId: 'jamaica' }).title);
  const departure = country.snapshot();
  const cargo = departure.ocean.convoys.find(row => row.colonyId === 'jamaica');
  assert.equal(departure.colonies.jamaica.stocks.sugar, local - cargo.cargo.sugar);
  const interim = await open('gb', departure);
  assert.ok(interim.ready.restored);
  until(interim, interim.time.timestamp + cargo.days * day);
  const final = interim.snapshot();
  assert.equal(final.colonies.jamaica.last.outcome, 'delivered');
  assert.ok(final.nationals.gb.inventories.sugar.colonialImports >= cargo.cargo.sugar);
  assert.ok(final.ocean.totals.gb.sugar.delivered >= cargo.cargo.sugar);
  assert.equal(final.ocean.convoys.some(row => row.id === cargo.id), false);
  const ledger = final.nationals.gb.inventories.sugar;
  assert.equal(ledger.start + ledger.produced + ledger.imports - ledger.exports - ledger.used - ledger.spoilage - ledger.discarded, ledger.end);
});

test('raids remove measured cargo, and occupation stops a convoy from delivering', async () => {
  const source = await open();
  const opening = source.snapshot();
  opening.colonies.jamaica.auto = false;
  opening.colonies.jamaica.stocks.sugar = 650;
  const country = await open('gb', opening);
  assert.ok(order(country, 'colony-order', { action: 'charter', colonyId: 'jamaica' }).title);
  assert.ok(order(country, 'naval-war', { countryId: 'fr' }).title);
  const fixture = country.snapshot();
  const id = fixture.ocean.convoys.find(row => row.colonyId === 'jamaica').id;
  Object.assign(findFleet(fixture, 'brest'), { zone: 'caribbean', mission: 'raid' });
  findFleet(fixture, 'west-indies-gb').mission = 'patrol';
  const intercepted = await open('gb', fixture);
  until(intercepted, intercepted.time.timestamp + day);
  const outcome = intercepted.snapshot();
  const loss = outcome.ocean.totals.gb.sugar.lost;
  assert.ok(loss > 0);
  assert.equal(outcome.ocean.convoys.find(row => row.id === id).cargo.sugar, 650 - loss);
  region(fixture, 'kingston-jm').controllerId = 'fr';
  const closed = await open('gb', fixture);
  until(closed, closed.time.timestamp + 4 * day);
  const state = closed.snapshot();
  assert.equal(state.colonies.jamaica.last.outcome, 'lost');
  assert.ok(state.ocean.totals.gb.sugar.lost >= 650);
  assert.ok(!state.ocean.convoys.some(row => row.id === id));
});

test('colonial oppression can bring armed independence, while emancipation changes the outcome', async () => {
  const session = await open('fr');
  const save = session.snapshot();
  campaignDay(save, Date.UTC(1791, 8, 2));
  save.colonies['saint-domingue'].unrest = 86;
  save.colonies['saint-domingue'].highDays = 17;
  const intervention = await open('fr', save);
  assert.ok(order(intervention, 'colony-order', { action: 'abolish', colonyId: 'saint-domingue' }).title);
  const pressed = await open('fr', save);
  until(intervention, intervention.time.timestamp + day);
  until(pressed, pressed.time.timestamp + day);
  const halted = intervention.snapshot(), revolt = pressed.snapshot();
  assert.equal(region(halted, 'cap-francais').ownerId, 'fr');
  assert.equal(region(revolt, 'cap-francais').ownerId, 'ht');
  assert.equal(revolt.nationals.ht.government.capital, 'cap-francais');
  assert.ok(revolt.relations.pairs['fr:ht'].war);
  assert.ok(new Map(revolt.military.troops).get('colonial-ht').soldiers > 0);
});

test('fleet engagements log damage for both sides', async () => {
  const session = await open();
  assert.ok(order(session, 'naval-war', { countryId: 'fr' }).title);
  until(session, session.time.timestamp + 7 * day);
  const reports = session.snapshot().ocean.battles.filter(row => row.zoneId === 'channel');
  assert.ok(reports.length > 0);
  assert.ok(reports[0].damage.every(damage => damage > 0));
  assert.ok(reports[0].power.every(power => power > 0));
});
