import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const open = (country = 'gb', save, seed = 1789) => openWorker(artifact, { mode: 'grand-' + country, save, seed });
const strategy = (session, type, fields) => session.command({ type, ...fields }, 'strategy-result');
const research = (session, fields) => strategy(session, 'strategy-development', fields);
const history = (session, id, choice) => strategy(session, 'strategy-event', { id, choice }).result;

function play(session, timestamp) {
  while (session.time.timestamp < timestamp && !session.time.ended) {
    const hours = (timestamp - session.time.timestamp) / HOUR_MS;
    const speed = hours >= 240 ? 2400 : hours >= 24 ? 240 : 1;
    if (session.time.speed !== speed) session.command({ type: 'set-speed', speed });
    if (session.time.paused) session.command({ type: 'toggle-pause' });
    session.tick();
  }
  assert.equal(session.time.timestamp, timestamp);
}

function atDate(save, timestamp) {
  const day = Math.floor(timestamp / (24 * HOUR_MS));
  const date = new Date(timestamp);
  save.time.timestamp = timestamp;
  for (const state of [save.history, save.society, save.diplomacy, save.maritime, save.relations]) state.day = day;
  save.economy.lastSettledDay = day;
  save.population.month = save.development.month = date.getUTCFullYear() * 12 + date.getUTCMonth();
  return save;
}

test('nine playable countries each have distinctive historical and alternate programs', async () => {
  for (const [id, seat, person] of [
    ['fr', 'paris', 'condorcet'], ['gb', 'london', 'pitt'], ['es', 'madrid', 'florida'],
    ['at', 'vienna', 'kaunitz'], ['pr', 'berlin', 'stein'], ['ru', 'st-petersburg', 'speransky'],
    ['pt', 'lisbon', 'pinto'], ['nl', 'amsterdam', 'gijsbert'], ['pl', 'warsaw', 'kollataj'],
  ]) {
    const session = await open(id);
    assert.equal(session.ready.definitions.scenario.defaultProvinceId, seat);
    assert.ok(session.ready.strategy.people.some(row => row.id === person));
    const courses = session.ready.strategy.focuses.filter(row => row.whenChoice);
    assert.deepEqual(courses.map(row => row.track), ['historical', 'alternate']);
    assert.ok(courses.every(row => row.blocked));
    assert.equal(session.ready.strategy.development.plans.length, 12);
  }
  const legacy = await openWorker(artifact, { mode: '1792' });
  assert.equal(legacy.ready.strategy.development, undefined);
});

test('research funding pays once per month, improves progress, and preserves unfinished work across save and pause', async () => {
  const funded = await open();
  const unfunded = await open();
  assert.match(research(funded, { action: 'research', id: 'national-bank' }).result.error, /1791/);
  for (const session of [funded, unfunded]) {
    assert.ok(research(session, { action: 'research', id: 'public-credit' }).result.title);
  }
  assert.ok(research(funded, { action: 'fund', enabled: true }).result.title);
  const february = Date.UTC(1789, 1, 1);
  play(funded, february);
  play(unfunded, february);
  const first = funded.snapshot();
  const row = first.development.nations.gb;
  assert.equal(row.progress['public-credit'] - unfunded.snapshot().development.nations.gb.progress['public-credit'], 12);
  assert.equal(row.spent, row.last.cost);
  assert.ok(row.spent > 0);
  const budget = first.nationals.gb.budget;
  assert.equal(budget.reformExpense, row.spent);
  assert.equal(budget.revenue - budget.spending - budget.investment, budget.net);
  assert.equal(budget.startingTreasury + budget.net + budget.borrowing - budget.repayment + budget.unpaid, budget.endingTreasury);
  const restored = await open('gb', first);
  assert.ok(restored.ready.restored, restored.ready.restoreError);
  assert.ok(research(restored, { action: 'pause' }).result.title);
  play(restored, Date.UTC(1789, 2, 1));
  assert.deepEqual(restored.snapshot().development.nations.gb, { ...row, active: null });
  assert.ok(research(restored, { action: 'research', id: 'public-credit' }).result.title);
  play(funded, Date.UTC(1789, 3, 1));
  const replay = await open('gb', first);
  play(replay, Date.UTC(1789, 3, 1));
  assert.deepEqual(replay.snapshot().development, funded.snapshot().development);
});

test('education buildings consume materials and finance, industry, land and navy benefit only after adoption', async () => {
  const base = await open();
  const result = base.command({ type: 'start-construction', provinceId: 'london', projectType: 'academy' }, 'construction-result').result;
  assert.equal(result.name, '大学・高等教育院');
  assert.ok(research(base, { action: 'research', id: 'mechanized-spinning' }).result.title);
  play(base, Date.UTC(1789, 7, 1));
  const educated = base.snapshot();
  const academy = educated.construction.projects.map(([, row]) => row).find(row => row.type === 'academy');
  assert.ok(academy?.completedAt && academy.consumed === academy.goods.materials);
  assert.ok(educated.development.nations.gb.last.inputs.academies > 0);
  const initial = await open();
  const save = atDate(initial.snapshot(), Date.UTC(1796, 0, 4));
  const noTech = await open('gb', save);
  const developed = structuredClone(save);
  for (const id of ['cadastre', 'public-credit', 'mechanized-spinning', 'staff-college', 'naval-dockyards']) {
    developed.development.nations.gb.completed[id] = save.time.timestamp;
  }
  const studied = await open('gb', developed);
  assert.equal(studied.ready.economy.flows.tax, noTech.ready.economy.flows.tax);
  developed.development.installations.london = Object.fromEntries(
    Object.keys(developed.development.nations.gb.completed).map(id => [id, { level: 100, since: save.time.timestamp, spent: 0 }]));
  const tech = await open('gb', developed);
  assert.ok(tech.ready.restored, tech.ready.restoreError);
  assert.ok(tech.ready.economy.flows.tax > noTech.ready.economy.flows.tax);
  assert.ok(tech.ready.economy.flows.interestRate < noTech.ready.economy.flows.interestRate);
  const quotes = session => [
    session.command({ type: 'yard-order', action: 'build', fleetId: 'home', portId: 'london', shipClass: 'merchant', preview: true }, 'maritime-result').result.days,
    session.inspect("previewFormation(world, { action: 'raise', provinceId: 'london', amount: 600 }).hours"),
    session.inspect("nationalForecast(world, world.economy.account, 12600).result.industry.produced.textiles"),
  ];
  const ordinary = quotes(noTech);
  const improved = quotes(tech);
  assert.ok(improved[0] < ordinary[0] && improved[1] < ordinary[1] && improved[2] > ordinary[2], JSON.stringify({ ordinary, improved }));
});

test('the Austrian crisis distinguishes AI priorities and branches unlock the corresponding policies', async () => {
  const neutral = await open('gb');
  const date = Date.UTC(1790, 2, 1);
  const background = atDate(neutral.snapshot(), date - 24 * HOUR_MS);
  for (const [mode, choice] of [['historical', 'restore'], ['adaptive', 'unify']]) {
    const session = await open('gb', background);
    strategy(session, 'strategy-ai-mode', { mode });
    play(session, date);
    const after = session.snapshot();
    assert.equal(after.history.events['at-diets']?.choice, choice);
    assert.equal(Boolean(after.institutions.at.laws['equal-tax']), mode === 'adaptive');
    assert.ok(after.relations.events.some(row => row.kind === 'historical-choice' && row.countries.includes('at')));
  }
  const austrian = await open('at');
  const session = await open('at', atDate(austrian.snapshot(), date - 24 * HOUR_MS));
  assert.ok(strategy(session, 'strategy-focus', { id: 'root' }).result.title);
  play(session, session.time.timestamp + 12 * HOUR_MS);
  assert.ok(strategy(session, 'strategy-focus', { id: 'at-crownlands' }).result.title);
  play(session, date);
  assert.ok(history(session, 'at-diets', 'unify').title);
  play(session, date - 12 * HOUR_MS + 360 * HOUR_MS);
  const state = session.snapshot();
  assert.equal(state.nationals.at.government.capital, 'vienna');
  assert.ok(state.institutions.at.laws['equal-tax']);
  assert.match(strategy(session, 'strategy-focus', { id: 'at-diets' }).result.error, /妥協/);
  const cash = state.economy.account.treasury;
  assert.ok(strategy(session, 'strategy-focus', { id: 'at-cadastre' }).result.title);
  assert.equal(session.snapshot().economy.account.treasury, cash - 10500);
  play(session, session.time.timestamp + 960 * HOUR_MS);
  assert.ok(session.snapshot().development.nations.at.progress.cadastre > 45);
});

test('Polish diplomacy follows the previous constitutional choice, and a disqualified date does not trigger it', async () => {
  const initial = await open('pl');
  const date = Date.UTC(1791, 4, 3);
  const fixture = atDate(initial.snapshot(), date - 24 * HOUR_MS);
  const weakened = structuredClone(fixture);
  weakened.nationals.pl.debt = 0;
  weakened.politics.legitimacy = 82;
  for (const [, region] of weakened.society.regions) region.previousUnrest = 32;
  const peaceful = await open('pl', weakened);
  play(peaceful, date);
  assert.equal(peaceful.snapshot().history.events['pl-may'], undefined);
  for (const [decision, regime, delta] of [['charter', 'constitutional', -18], ['compromise', 'royal', 8]]) {
    const session = await open('pl', fixture);
    play(session, date);
    assert.ok(session.time.paused);
    const opinion = session.snapshot().relations.pairs['pl:ru'].opinion;
    assert.ok(history(session, 'pl-may', decision).title);
    assert.equal(session.snapshot().politics.regimeId, regime);
    assert.equal(session.snapshot().relations.pairs['pl:ru'].opinion, opinion + delta);
    const later = await open('pl', atDate(session.snapshot(), Date.UTC(1792, 4, 17)));
    play(later, Date.UTC(1792, 4, 18));
    assert.equal(Boolean(later.snapshot().history.events['pl-survival']), decision === 'charter');
  }
});

test('Portuguese government can reestablish its capital overseas and persist it through reload', async () => {
  const initial = await open('pt');
  const date = Date.UTC(1807, 9, 27);
  const save = atDate(initial.snapshot(), date - 24 * HOUR_MS);
  save.territory.find(row => row.id === 'lisbon').controllerId = 'es';
  const occupied = await open('pt', save);
  play(occupied, date);
  assert.ok(occupied.snapshot().history.events['pt-court']);
  const balance = occupied.snapshot().economy.account.treasury;
  assert.ok(history(occupied, 'pt-court', 'rio').title);
  const moved = occupied.snapshot();
  assert.equal(moved.economy.account.treasury, balance - 9000);
  assert.equal(moved.nationals.pt.government.capital, 'rio-janeiro');
  assert.equal(moved.nationals.pt.government.administration, 1);
  const restored = await open('pt', moved);
  assert.ok(restored.ready.restored, restored.ready.restoreError);
  play(restored, date + 24 * HOUR_MS);
  assert.equal(restored.snapshot().nationals.pt.government.seat, 'rio-janeiro');
});

test('national figures have availability windows and save v11 upgrades without changing old accounts', async () => {
  const prussia = await open('pr');
  assert.ok(strategy(prussia, 'strategy-advisor', { id: 'stein' }).result.error);
  const future = await open('pr', atDate(prussia.snapshot(), Date.UTC(1807, 0, 1)));
  assert.ok(strategy(future, 'strategy-advisor', { id: 'stein' }).result.title);
  const original = await open('gb');
  const old = atDate(original.snapshot(), Date.UTC(1797, 4, 11));
  old.version = 11;
  delete old.development;
  const migrated = await open('gb', old);
  assert.ok(migrated.ready.restored, migrated.ready.restoreError);
  const saved = migrated.snapshot();
  assert.equal(saved.version, 25);
  assert.deepEqual(saved.economy.account, old.economy.account);
  assert.deepEqual(saved.territory, old.territory);
  assert.deepEqual(saved.population, old.population);
  assert.deepEqual(saved.development.nations.gb.completed, {});
  const invalid = structuredClone(saved);
  invalid.development.nations.gb.completed['national-bank'] = old.time.timestamp;
  const recovered = await open('gb', invalid);
  assert.equal(recovered.ready.restored, false);
  assert.match(recovered.ready.restoreError, /保存データを読み込めません/);
});

test('the Batavian choice changes the Dutch tax law and the relationship with the chosen trading power', async () => {
  const source = await open('nl');
  const date = Date.UTC(1795, 0, 19);
  const fixture = atDate(source.snapshot(), date - 24 * HOUR_MS);
  fixture.nationals.nl.debt = 850000;
  fixture.nationals.nl.credit = 69;
  const [unitary, federal] = await Promise.all([open('nl', fixture), open('nl', fixture)]);
  play(unitary, date);
  play(federal, date);
  const france = fixture.relations.pairs['fr:nl'].opinion;
  const britain = fixture.relations.pairs['gb:nl'].opinion;
  assert.ok(history(unitary, 'nl-batavia', 'unitary').title);
  assert.ok(history(federal, 'nl-batavia', 'federal').title);
  const a = unitary.snapshot(), b = federal.snapshot();
  assert.ok(a.institutions.nl.laws['equal-tax']);
  assert.equal(b.institutions.nl.laws['equal-tax'], undefined);
  assert.equal(a.relations.pairs['fr:nl'].opinion, france + 15);
  assert.equal(b.relations.pairs['gb:nl'].opinion, britain + 12);
});
