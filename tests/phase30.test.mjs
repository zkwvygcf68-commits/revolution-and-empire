import assert from 'node:assert/strict';
import test from 'node:test';
import { loadArtifact, openWorker } from './support/worker-harness.mjs';
import { readFile } from 'node:fs/promises';

const artifact = await loadArtifact();
const open = options => openWorker(artifact, { mode: 'grand-fr', atlas: 'expanded', seed: 1790, control: 'direct', ...options });

test('the press uses real appointee, replacement and departure IDs, and reloads the same story IDs', async () => {
  const game = await open();
  const appointments = game.command({ type: 'people-state' }, 'people-state').view.orders;
  const appointment = appointments.find(row => row.action === 'appoint' && row.person === 'necker');
  assert.ok(appointment, 'Necker is eligible in the opening');
  const appointed = game.command({ type: 'people-order', order: appointment }, 'people-result').result;
  assert.ok(appointed.title, appointed.error);
  const latest = () => game.message('dispatch-news').press.localNews[0];
  assert.equal(latest().title, '人物の任命');
  assert.deepEqual(latest().people.map(row => row.id), ['necker']);
  game.command({ type: 'people-order', order: { action: 'dismiss', office: appointment.office } }, 'people-result');
  assert.equal(latest().title, '人物の解任');
  assert.deepEqual(latest().people.map(row => row.id), ['necker']);
  game.inspect("personalDeparture(world, 'louis-xvi', 'dead', '死去しました。')");
  game.command({ type: 'governance-state' }, 'governance-state');
  const obituary = game.message('dispatch-news').press.localNews.find(row => row.title === '死去');
  assert.equal(obituary.title, '死去');
  assert.deepEqual(obituary.people.map(row => row.id), ['louis-xvi']);
  const restored = await open({ save: game.snapshot() });
  assert.ok(restored.ready.restored, restored.ready.restoreError);
  assert.deepEqual(restored.ready.press.localNews.find(row => row.id === obituary.id), obituary);
});

test('changing the view does not disclose foreign personnel or confidential casualty figures to a player', async () => {
  const game = await open();
  game.inspect(`
    worldDecision(world, 'person-appointed', ['gb'], '内閣人事', { people: ['pitt'], action: 'appoint' });
    worldDecision(world, 'battle', ['gb', 'es'], '秘匿される損失 500');
    worldDecision(world, 'ruler-changed', ['gb'], '公表された即位', { people: ['george-iv'] });
  `);
  const observe = { type: 'governance-observe', country: 'gb' };
  const before = game.snapshot();
  game.command(observe, 'governance-state');
  const domesticPress = game.message('dispatch-news').press;
  assert.equal(domesticPress.focus, 'fr');
  assert.ok(!domesticPress.news.some(row => row.detail === '内閣人事'));
  assert.equal(domesticPress.news.find(row => row.title === '会戦').detail, '会戦の報告。');
  assert.equal(domesticPress.news.find(row => row.title === '元首の交代').people[0].id, 'george-iv');
  assert.deepEqual(game.snapshot(), before);

  game.command({ type: 'governance-config', mode: 'spectator' }, 'governance-result');
  const autonomous = game.snapshot();
  game.command(observe, 'governance-state');
  const foreignPress = game.message('dispatch-news').press;
  assert.equal(foreignPress.focus, 'gb');
  assert.ok(foreignPress.localNews.some(row => row.detail === '内閣人事'));
  assert.ok(foreignPress.localNews.some(row => row.detail === '秘匿される損失 500'));
  assert.deepEqual(game.snapshot(), autonomous);
});

test('only completed national focuses generate a headline', async () => {
  const game = await open();
  assert.equal(game.ready.press.news.length, 0);
  assert.ok(game.command({ type: 'focus-campaign-order', action: 'start', id: 'court-economy' }, 'focus-campaign-state').result.title);
  const deadline = game.snapshot().focusCampaigns.fr.active.civic.next;
  assert.ok(!game.message('dispatch-news')?.press.localNews.some(row => row.title === '国家方針の完了'));
  game.command({ type: 'set-speed', speed: 240 });
  game.command({ type: 'toggle-pause' });
  while (game.time.timestamp < deadline) game.tick();
  assert.ok(game.message('dispatch-news').press.localNews.some(row =>
    row.title === '国家方針の完了' && row.detail.startsWith('宮廷費を再配分')));
});

test('the image catalog binds each opening leader and historical event unambiguously', async () => {
  const catalog = JSON.parse(await readFile(new URL('../assets/art/manifest.json', import.meta.url)));
  const people = JSON.parse(await readFile(new URL('../src/data/people-1789.json', import.meta.url))).people;
  const historical = JSON.parse(await readFile(new URL('../src/data/history-1789.json', import.meta.url)));
  const opening = catalog.items.filter(row => row.openingCountry);
  assert.equal(new Set(opening.map(row => row.openingCountry)).size, opening.length);
  for (const row of opening) assert.equal(people.find(person => person.id === row.id)?.country, row.openingCountry);
  const references = catalog.items.flatMap(row => row.events ?? []);
  assert.equal(new Set(references).size, references.length);
  for (const id of references) assert.ok(historical.some(row => row.id === id), id);
  assert.ok(catalog.items.some(row => row.events?.includes('estates')));
});

test('a real Phase 29 save restores its news and preserves state through the law ledger migration', {
  skip: !process.env.PHASE29_ARTIFACT,
}, async () => {
  const original = await openWorker(await loadArtifact(process.env.PHASE29_ARTIFACT), {
    mode: 'grand-fr', atlas: 'expanded', seed: 1790, control: 'spectator',
  });
  original.command({ type: 'set-speed', speed: 2400 });
  original.command({ type: 'toggle-pause' });
  for (let i = 0; i < 8; i++) original.tick();
  const save = original.snapshot();
  const restored = await open({ save });
  assert.ok(restored.ready.restored, restored.ready.restoreError);
  assert.ok(restored.ready.press.news.length > 0);
  const expected = structuredClone(save);
  for (const country of ['nl', 'ch', 'us']) {
    const civic = expected.institutions[country];
    const at = civic.laws.franchise;
    assert.ok(Number.isSafeInteger(at));
    civic.statutes = { elections:{ id:'franchise', at, authority:'legacy' } };
    delete civic.laws.franchise;
  }
  for (const country of ['fr', 'sa', 'it', 'nap']) {
    const context = country === 'fr' ? expected : expected.nationalContexts[country];
    assert.equal(context.society.laws.tax, 'reformed');
    context.society.laws.tax = 'initial';
    context.economy.rates.taxPerWorker /= .94;
    expected.institutions[country].statutes = { tax:{ id:'tax-burden-reform', at:save.time.timestamp,
      authority:'legacy', legacySocial:'tax', legacyEffectsOnly:true } };
    assert.equal(restored.inspect(`socialLawLevel(world, 'tax', '${country}')`), 'reformed');
    const taxPolicy = `prepareNationalDay(world, '${country}', world.time.timestamp).taxPolicy`;
    assert.ok(Math.abs(restored.inspect(taxPolicy) - original.inspect(taxPolicy)) < 1e-10, country);
  }
  assert.deepEqual(restored.snapshot(), expected);
});
