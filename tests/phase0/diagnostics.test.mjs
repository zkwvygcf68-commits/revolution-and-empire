// Characterization of the audited release. These checks deliberately assert
// known failure mechanisms and are not acceptance gates for a fixed engine.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';
import { extractWorker, HOUR_MS, loadArtifact, openWorker, sha256 } from '../support/worker-harness.mjs';

const baseline = '08873d14278678cfd1d59bdfa6f3388bc99e410e';
const artifact = process.env.PHASE0_ARTIFACT ? await loadArtifact(process.env.PHASE0_ARTIFACT) : await (async () => {
  const { stdout: html } = await promisify(execFile)('git', ['show', baseline + ':index.html'], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  const source = extractWorker(html);
  return { htmlSha256: sha256(html), workerSha256: sha256(source), source };
})();
const open = (mode, save) => openWorker(artifact, { mode, save });
const dayLength = HOUR_MS * 24;

function reach(session, destination) {
  while (session.time.timestamp < destination) {
    assert.equal(session.time.ended, false);
    if (session.time.paused) session.command({ type: 'toggle-pause' });
    session.tick();
  }
  assert.equal(session.time.timestamp, destination);
}

function moveFixture(save, timestamp) {
  save.time.timestamp = timestamp;
  const day = Math.floor(timestamp / dayLength);
  save.economy.lastSettledDay = day;
  save.diplomacy.day = day;
  save.society.day = day;
  save.maritime.day = day;
}

test('P0-1: different countries inherit identical civilian population and productive labor', async () => {
  const all = await Promise.all(['fr', 'gb', 'es'].map(id => open('grand-' + id)));
  for (const session of all) {
    const { civilianPopulation, civilianWorkers } = session.ready.economy.account;
    assert.equal(civilianPopulation, 100000);
    assert.equal(civilianWorkers, 85000);
    assert.equal(session.ready.economy.flows.tax, 63750);
    assert.equal('debt' in session.snapshot().economy.account, false);
  }
});

test('P0-1/P0-5: occupation leaves British tax unchanged and does not gate elections or survival', async () => {
  const opening = await open('grand-gb');
  const state = opening.snapshot();
  state.territory.find(row => row.id === 'london').controllerId = 'rev';
  state.military.troops.find(([id]) => id === 'british-home')[1].provinceId = 'york';
  const election = state.politics.nextElection;
  moveFixture(state, election - HOUR_MS);
  const occupied = await open('grand-gb', state);
  assert.equal(occupied.ready.restored, true);
  assert.equal(occupied.ready.economy.flows.tax, opening.ready.economy.flows.tax);
  reach(occupied, election);
  assert.equal(occupied.snapshot().politics.lastElection, election);
  assert.equal(occupied.snapshot().territory.find(row => row.id === 'london').controllerId, 'rev');

  const nearEnd = occupied.snapshot();
  moveFixture(nearEnd, occupied.ready.campaign.end - HOUR_MS);
  const final = await open('grand-gb', nearEnd);
  reach(final, final.ready.campaign.end);
  assert.equal(final.snapshot().territory.find(row => row.id === 'london').controllerId, 'rev');
  assert.equal(final.message('tick').campaign.outcome.kind, 'survival');
});

test('P0-2: state contains one complete economy and a player-relative opponent registry', async () => {
  for (const player of ['fr', 'gb']) {
    const state = (await open('grand-' + player)).snapshot();
    const others = new Map(state.diplomacy.nations);
    assert.equal(others.has(player), false);
    assert.ok(others.has(player === 'fr' ? 'gb' : 'fr'));
    assert.ok([...others.values()].every(nation => !('population' in nation) && !('economy' in nation)));
    assert.equal('wars' in state.diplomacy, false);
    assert.equal('relations' in state.diplomacy, false);
  }
});

test('P0-2: imports debit currency and credit goods but the foreign seller has no inventory ledger', async () => {
  const session = await open('grand-gb');
  const sellerStart = new Map(session.snapshot().diplomacy.nations).get('fr');
  session.command({ type: 'trade-order', action: 'contract', countryId: 'fr', good: 'food', units: 5000 }, 'maritime-result');
  reach(session, session.ready.time.timestamp + dayLength);
  const state = session.snapshot();
  const seller = new Map(state.diplomacy.nations).get('fr');
  const receipt = state.maritime.lastTrade['fr:food'];
  assert.equal(receipt.units, 5000);
  assert.ok(receipt.cost > 0);
  assert.equal(seller.treasury, sellerStart.treasury + seller.budget.net + receipt.cost);
  assert.equal('food' in seller, false);
  assert.equal('inventory' in seller, false);
});

test('P0-3: grand campaigns load neither national events nor Napoleon succession paths', async () => {
  for (const player of ['fr', 'gb', 'es']) {
    const session = await open('grand-' + player);
    assert.deepEqual(session.inspect('world.strategy.nationalEvents.map(event => event.id)'), []);
    assert.equal(session.snapshot().politics.paths, null);
  }
  for (const [mode, id] of [['1792', 'war1792'], ['republic', 'convention'], ['directory', 'brumaire']]) {
    const session = await open(mode);
    assert.ok(session.inspect('world.strategy.nationalEvents.map(event => event.id)').includes(id));
  }
});

test('P0-4: enemy fatigue alone reaches defense, peace, and 100 without casualties or occupation', async () => {
  const opening = await open('grand-fr');
  const save = opening.snapshot();
  new Map(save.diplomacy.nations).get('at').treasury = 10000000;
  const session = await open('grand-fr', save);
  assert.ok(session.command({ type: 'naval-war', countryId: 'at' }, 'maritime-result').result.title);
  session.command({ type: 'set-speed', speed: 24 });
  for (const [days, fatigue, stance] of [[17, 8.16, 'defend'], [32, 15.36, 'peace'], [209, 100, 'peace']]) {
    reach(session, opening.ready.time.timestamp + days * dayLength);
    const snapshot = session.snapshot();
    const nation = new Map(snapshot.diplomacy.nations).get('at');
    assert.ok(Math.abs(nation.fatigue - fatigue) < 1e-8);
    assert.equal(nation.budget.stance, stance);
    assert.ok(nation.treasury > 1000000);
    assert.equal(new Map(snapshot.military.nationalCasualties).get('at') ?? 0, 0);
    assert.ok(snapshot.territory.every(row => row.ownerId !== 'at' || row.controllerId === 'at'));
  }
});

test('phase report matches the externally supplied observations', async () => {
  const report = JSON.parse(await readFile(new URL('../../docs/audit/phase0-baseline.json', import.meta.url), 'utf8'));
  assert.equal(report.htmlSha256, artifact.htmlSha256);
  assert.equal(report.results.length, 6);
  const extracts = (id, ai) => report.results.find(row => row.country === id && row.ai === ai);
  for (const row of report.results) {
    assert.equal(row.hours, 236639);
    assert.equal(row.countries.length, 22);
  }
  for (const [id, treasury, soldiers, losses, unrest, lands, controller, wars] of [
    ['fr', 119464410, 28800, 0, 72, 14, 'fr', 4],
    ['gb', 422444678, 11029, 1571, 94, 4, 'rev', 4],
    ['es', 390423554, 13400, 0, 59, 8, 'es', 5],
  ]) {
    const { final } = extracts(id, 'historical');
    assert.deepEqual([final.treasury, final.soldiers, final.losses, final.unrest, final.lands, final.capitalController, final.ongoingWars.length],
      [treasury, soldiers, losses, unrest, lands, controller, wars]);
    assert.equal(final.fatigue, 100);
    assert.equal(final.civilWar, id === 'gb');
  }
  const { final, observedOpponentNames } = extracts('fr', 'adaptive');
  assert.equal(final.treasury, 114051450);
  assert.equal(final.food, 175835130);
  assert.equal(final.regime, 'royal');
  assert.equal(final.losses, 0);
  assert.equal(observedOpponentNames.length, 0);
});
