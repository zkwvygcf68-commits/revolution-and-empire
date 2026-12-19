import assert from 'node:assert/strict';
import test from 'node:test';
import { countryIdentity } from '../src/country-identity.js';
import { mapCountryComponents } from '../src/map-country-labels.js';
import { historyDispatchQueue } from '../src/event-popup.js';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const launch = (options = {}) => openWorker(artifact, { mode: 'grand-fr', atlas: 'expanded', seed: 1790, ...options });
const day = 24 * HOUR_MS;

function dateSave(save, timestamp) {
  save.time.timestamp = timestamp;
  const date = new Date(timestamp);
  save.population.month = save.development.month = date.getUTCFullYear() * 12 + date.getUTCMonth();
}

test('country presentation changes on a constitutional choice and preserves the initial name in the census and save', async () => {
  const initial = await launch({ control: 'direct' });
  const save = initial.snapshot();
  assert.equal(initial.ready.identities.find(row => row.id === 'fr').flag, 'fr-white');
  dateSave(save, Date.UTC(1789, 4, 5));
  save.history.events.estates = { country: 'fr', opened: save.time.timestamp, expires: save.time.timestamp + 14 * day, choice: null };
  const worker = await launch({ save });
  assert.ok(worker.ready.restored);
  assert.equal(worker.ready.strategy.events.find(row => row.id === 'estates').manual, true);
  const decision = { type: 'strategy-event', id: 'estates', choice: 'assembly' };
  assert.ok(worker.command(decision, 'strategy-result').result.title);
  assert.equal(worker.message('country-identities').identities.find(row => row.id === 'fr').government, '立憲王政');
  assert.ok(worker.command(decision, 'strategy-result').result.error);
  const restored = await launch({ save: worker.snapshot() });
  assert.ok(restored.ready.restored);
  assert.equal(restored.ready.identities.find(row => row.id === 'fr').regime, 'constitutional');
  assert.equal(restored.snapshot().reviewArchive.samples[0].countries.fr.name, 'フランス王国');
});

test('republic, consulate, empire and restored monarchy share France’s ID and the flag follows the established regime', () => {
  const world = { definitions: { scenario: { playerCountryId: 'fr' }, countries: [{ id: 'fr', short: 'フランス' }] },
    time: { timestamp: Date.UTC(1814, 4, 5) }, nations: { states: { fr: {} } },
    history: { events: { restoration: { choice: 'restored', resolvedAt: Date.UTC(1814, 4, 4) } } } };
  for (const [regime, name, flag] of [
    ['republic', 'フランス共和国', 'fr-tricolour'], ['consulate', 'フランス統領政府', 'fr-tricolour'],
    ['empire', 'フランス帝国', 'fr-tricolour'], ['constitutional', 'フランス復古王国', 'fr-white'],
  ]) {
    world.nations.states.fr.regime = regime;
    const identity = countryIdentity(world, 'fr');
    assert.equal(identity.id, 'fr');
    assert.equal(identity.mapName, name);
    assert.equal(identity.flag, flag);
  }
  assert.equal(countryIdentity(world, 'fr', { at: Date.UTC(1791, 5, 1) }).flag, null);
});

test('map labels use sovereign land, keep overseas components separate and move when land is ceded', () => {
  const provinces = ['a', 'b', 'c', 'd'].map((id, i) => ({
    id, polygon: [[i, 0], [i + 1, 0], [i + 1, 1], [i, 1]], center: [i + .5, .5], overseas: i >= 2,
  }));
  const edges = [['a', 'b', 'land'], ['b', 'c', 'sea'], ['c', 'd', 'land']]
    .map(([fromId, toId, kind]) => ({ fromId, toId, kind }));
  const territory = new Map(provinces.map(row => [row.id, { ownerId: 'fr', controllerId: row.id === 'b' ? 'gb' : 'fr' }]));
  assert.deepEqual(mapCountryComponents(provinces, edges, territory).map(row => [row.owner, row.province, row.overseas]),
    [['fr', 'a', false], ['fr', 'c', true]]);
  territory.get('b').ownerId = 'gb';
  assert.deepEqual(mapCountryComponents(provinces, edges, territory).find(row => row.owner === 'gb').anchor, [1.5, .5]);
});

test('dispatch filter prioritizes actionable local choices and hides acknowledged chronicles', () => {
  const events = [
    { id: 'chronicle', countryId: 'fr', opened: 1, chronicle: true, selected: 'recorded' },
    { id: 'foreign', countryId: 'gb', opened: 2, chronicle: true, selected: 'recorded' },
    { id: 'decision', countryId: 'fr', opened: 3, manual: true },
    { id: 'resolved', countryId: 'fr', opened: 4, manual: true, selected: 'assembly' },
    { id: 'managed', countryId: 'fr', opened: 5, manual: false },
  ];
  const ids = (filter, hidden) => historyDispatchQueue(events, 'fr', filter, hidden).map(row => row.id);
  assert.deepEqual(ids('decisions'), ['decision']);
  assert.deepEqual(ids('national'), ['decision', 'chronicle']);
  assert.deepEqual(ids('public', new Set(['chronicle'])), ['decision', 'foreign']);
});

test('batch construction debits successful projects only, overseas has freight and paused work survives reload', async () => {
  const worker = await launch({ mode: 'grand-gb', control: 'direct' });
  const quote = (id, type) => worker.ready.construction.sites.find(site => site.id === id).facilities.find(plan => plan.type === type);
  const domestic = quote('london', 'farm'), overseas = quote('halifax', 'farm');
  assert.equal(domestic.freight, 0);
  const estimate = worker.inspect(`(() => {
    const price = world.industryRules.goods.materials.price * world.nations.states.gb.market.materials / 100;
    return Math.ceil(${overseas.goods.materials} * price * (.16 + .25 * (1 - localMarketAccess(world, 'halifax', 'gb'))));
  })()`);
  assert.equal(overseas.freight, Math.min(overseas.cost, estimate));
  assert.equal(overseas.cost, domestic.cost);
  assert.ok(overseas.freight > 0);
  assert.equal(worker.ready.construction.sites.find(site => site.id === 'halifax').jurisdiction, 'colony');
  const treasury = worker.snapshot().nationals.gb.account.treasury;
  const { result } = worker.command({ type: 'construction-batch', orders: [
    { provinceId: 'london', projectType: 'farm' }, { provinceId: 'paris', projectType: 'farm' },
    { provinceId: 'halifax', projectType: 'farm' },
  ] }, 'construction-result');
  assert.deepEqual(result.orders.map(row => Boolean(row.error)), [false, true, false]);
  assert.equal(worker.snapshot().nationals.gb.account.treasury, treasury - domestic.cost - overseas.cost);
  assert.ok(worker.command({ type: 'construction-pause', projectId: 1, paused: true }, 'construction-result').result.title);
  const restored = await launch({ mode: 'grand-gb', save: worker.snapshot() });
  assert.ok(restored.ready.restored);
  assert.equal(restored.ready.construction.projects.find(row => row.id === 1).paused, true);
  restored.command({ type: 'set-speed', speed: 240 });
  restored.command({ type: 'toggle-pause' });
  restored.tick();
  assert.equal(new Map(restored.snapshot().construction.projects).get(1).remaining, domestic.hours);
  assert.ok(restored.command({ type: 'construction-pause', projectId: 1, paused: false }, 'construction-result').result.title);
});

test('early appointment requires an actual revolutionary war and still carries no invented military achievement', async () => {
  const initial = await launch({ control: 'direct' });
  const base = initial.snapshot();
  const at = Date.UTC(1793, 11, 22);
  for (const war of [false, true]) {
    const save = structuredClone(base);
    dateSave(save, at);
    const yesterday = Math.floor(at / day) - 1;
    save.history.day = yesterday;
    save.nationals.fr.regime = save.politics.regimeId = 'republic';
    save.history.events.estates = { country: 'fr', opened: Date.UTC(1789, 4, 5), expires: Date.UTC(1789, 4, 19), choice: 'assembly' };
    const worker = await launch({ save });
    assert.ok(worker.ready.restored, worker.ready.restoreError);
    if (war) assert.ok(worker.command({ type: 'world-diplomatic-order', action: 'war', countryId: 'at' }, 'world-diplomatic-result').result.title);
    const events = worker.inspect('advanceHistory(world); nationalHistoryView(world)');
    assert.equal(events.some(event => event.id === 'napoleon'), war);
    if (war) {
      const { result } = worker.command({ type: 'strategy-event', id: 'napoleon', choice: 'commission' }, 'strategy-result');
      assert.ok(result.title, result.error);
      assert.equal(worker.snapshot().history.people.napoleon.victories, 0);
      assert.equal(worker.snapshot().history.people.napoleon.fieldDays, 0);
    }
  }
});

test('published Phase 28 save loads with no identity or construction migration required', { skip: !process.env.PHASE28_ARTIFACT }, async () => {
  const previous = await openWorker(await loadArtifact(process.env.PHASE28_ARTIFACT), { mode: 'grand-fr', atlas: 'expanded', control: 'direct', seed: 1790 });
  const old = previous.snapshot();
  const worker = await launch({ save: old });
  assert.ok(worker.ready.restored, worker.ready.restoreError);
  const reloaded = worker.snapshot();
  for (const key of ['territory', 'military', 'nationals', 'history', 'construction']) assert.deepEqual(reloaded[key], old[key], key);
  assert.equal(worker.ready.identities.find(row => row.id === 'fr').name, 'フランス王国');
});
