import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const open = (player, save, seed) => openWorker(artifact, { mode: 'grand-' + player, save, seed });
const actions = (world, kind, actor, target) => world.command({ type: 'world-diplomatic-order', action: kind,
  countryId: target, actor }, 'world-diplomatic-result');
const day = 24 * HOUR_MS;

function play(session, deadline, speed = 2400) {
  session.command({ type: 'set-speed', speed });
  while (session.time.timestamp < deadline && !session.time.ended) {
    if (session.time.paused) session.command({ type: 'toggle-pause' });
    session.tick();
  }
}

test('the six campaigns have the same country-pair table, armies and fleets at opening', async () => {
  const countries = ['fr', 'gb', 'es', 'at', 'pr', 'ru'];
  const opening = (await open('fr')).snapshot();
  for (const country of countries) {
    const session = await open(country);
    const state = session.snapshot();
    assert.deepEqual(state.relations, opening.relations);
    assert.deepEqual(state.military.troops, opening.military.troops);
    assert.deepEqual(state.maritime.fleets, opening.maritime.fleets);
    assert.deepEqual(state.nationals, opening.nationals);
    assert.ok(session.ready.armies.some(army => army.player && army.soldiers > 0));
  }
});

test('world diplomacy authorizes the selected sovereign and exposes alliance and truce state', async () => {
  const session = await open('gb');
  assert.ok(actions(session, 'alliance', 'fr', 'pt').result.title);
  let state = session.snapshot();
  assert.ok(state.relations.pairs['gb:pt'].alliance);
  assert.equal(state.relations.pairs['fr:pt'].alliance, false);
  assert.ok(actions(session, 'war', 'fr', 'pt').result.error);
  const cash = state.economy.account.treasury;
  assert.ok(actions(session, 'improve', 'es', 'fr').result.title);
  state = session.snapshot();
  assert.equal(state.economy.account.treasury, cash - 12000);
  assert.equal(state.relations.pairs['fr:gb'].opinion, -8);
  assert.ok(actions(session, 'improve', 'gb', 'fr').result.error);
  assert.ok(actions(session, 'war', 'es', 'fr').result.title);
  assert.equal(session.snapshot().relations.pairs['fr:gb'].war.attacker, 'gb');
});

test('third-country AI fights, makes peace and pursues trade, construction and reform independently', async () => {
  const session = await open('gb', undefined, 1789);
  play(session, Date.UTC(1790, 5, 1));
  const state = session.snapshot();
  for (const kind of ['war', 'battle', 'peace', 'trade', 'alliance', 'construction', 'reform']) {
    assert.ok(state.relations.counts[kind] > 0, 'Missing AI action: ' + kind);
  }
  const foreignPeaces = Object.values(state.relations.pairs).filter(pair => pair.lastPeace && !pair.countries.includes('gb'));
  assert.ok(foreignPeaces.length);
  assert.ok(state.foreignConstruction.some(([, sites]) => sites.some(([, site]) => site.completedAt)));
  assert.ok([...new Map(state.military.nationalCasualties)].some(([id, losses]) => id !== 'gb' && losses > 0));
  const deliveries = new Map();
  for (const [id, nation] of Object.entries(state.nationals)) {
    for (const [good, stock] of Object.entries(nation.inventories)) {
      assert.equal(stock.start + stock.produced + stock.imports - stock.exports - stock.used - stock.spoilage - stock.discarded, stock.end);
      const previous = deliveries.get(good) ?? 0;
      deliveries.set(good, previous + stock.imports - (stock.colonialImports ?? 0) - stock.exports);
    }
    if (!nation.budget) continue;
    assert.equal(nation.budget.startingTreasury + nation.budget.net + nation.budget.borrowing -
      nation.budget.repayment + nation.budget.unpaid, nation.budget.endingTreasury, id);
  }
  for (const amount of deliveries.values()) assert.equal(amount, 0);
});

test('a bilateral settlement preserves a third party occupation and a separate war', async () => {
  const source = await open('gb');
  actions(source, 'war', 'gb', 'fr');
  const save = source.snapshot();
  save.nationals.fr.fatigue = 72;
  save.diplomacy.nations.find(([id]) => id === 'fr')[1].fatigue = 72;
  const atWar = save.relations.pairs['at:fr'];
  atWar.war = { id: save.relations.nextWar++, attacker: 'at', defender: 'fr', since: save.time.timestamp };
  save.territory.find(area => area.id === 'lille').controllerId = 'at';
  save.territory.find(area => area.id === 'rouen').controllerId = 'gb';
  const session = await open('gb', save);
  const result = session.command({ type: 'conclude-treaty', countryId: 'fr', indemnity: 0, provinceId: null }, 'treaty-result');
  assert.ok(result.result.title, result.result.error);
  const state = session.snapshot();
  assert.equal(state.relations.pairs['fr:gb'].war, null);
  assert.ok(state.relations.pairs['at:fr'].war);
  assert.equal(state.territory.find(area => area.id === 'lille').controllerId, 'at');
  assert.equal(state.territory.find(area => area.id === 'rouen').controllerId, 'fr');
});

test('world relations migrate from v6 and preserve identical seeded results on resume', async () => {
  const original = await open('gb', undefined, 412);
  actions(original, 'war', 'gb', 'fr');
  const save = original.snapshot();
  save.version = 6;
  delete save.relations;
  delete save.foreignConstruction;
  save.history.wars.sample = { countries: ['ru', 'ot'], started: save.time.timestamp, ends: save.time.timestamp + 90 * day };
  const legacy = await open('gb', save, 412);
  assert.ok(legacy.ready.restored);
  assert.ok(legacy.snapshot().relations.pairs['fr:gb'].war);
  assert.ok(legacy.snapshot().relations.pairs['ot:ru'].war);
  play(legacy, Date.UTC(1789, 3, 1));
  const resumed = await open('gb', legacy.snapshot(), 99);
  assert.ok(resumed.ready.restored);
  assert.equal(resumed.snapshot().relations.seed, 412);
  const date = Date.UTC(1789, 6, 1);
  play(legacy, date);
  play(resumed, date);
  assert.deepEqual(resumed.snapshot().relations, legacy.snapshot().relations);
  assert.deepEqual(resumed.snapshot().nationals, legacy.snapshot().nationals);
  assert.deepEqual(resumed.snapshot().military, legacy.snapshot().military);
});

test('season change route forecast agrees with the hourly march', async () => {
  const initial = await open('fr');
  const save = initial.snapshot();
  save.time.timestamp = Date.UTC(1789, 1, 28, 23);
  save.development.month = new Date(save.time.timestamp).getUTCFullYear() * 12 + new Date(save.time.timestamp).getUTCMonth();
  const session = await open('fr', save);
  const march = session.command({ type: 'preview-march', armyId: 'north', destinationId: 'paris' }, 'march-preview');
  assert.ok(march.result.hours > 0);
  session.command({ type: 'issue-march', armyId: 'north', destinationId: 'paris' }, 'military-result');
  play(session, march.result.arrival, 4);
  assert.equal(session.time.timestamp, march.result.arrival);
  assert.equal(session.snapshot().military.troops.find(([id]) => id === 'north')[1].provinceId, 'paris');
});
