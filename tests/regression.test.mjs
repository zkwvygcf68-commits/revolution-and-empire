import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const exec = promisify(execFile);
const artifact = await loadArtifact();
const open = (mode, save) => openWorker(artifact, { mode, save });

function advance(session, hours) {
  const end = session.time.timestamp + hours * HOUR_MS;
  while (session.time.timestamp < end && !session.time.ended) {
    if (session.time.paused) session.command({ type: 'toggle-pause' });
    session.tick();
  }
  assert.equal(session.time.timestamp, end);
}

test('module sources rebuild the deployed HTML byte for byte', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'revolution-build-'));
  try {
    const file = join(temp, 'index.html');
    await exec(process.execPath, ['src/scripts/build-standalone.mjs', file]);
    assert.deepEqual(await readFile(file), await readFile(new URL('../index.html', import.meta.url)));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('manual periodic clock, auto-stop on the conditional 1792 war decision, and resume', async () => {
  const initial = await open('grand-fr');
  const save = initial.snapshot();
  save.time.timestamp = Date.UTC(1792, 3, 20) - HOUR_MS;
  save.development.month = 1792 * 12 + 3;
  const day = Math.floor(save.time.timestamp / (24 * HOUR_MS));
  save.economy.lastSettledDay = day;
  save.diplomacy.day = day;
  save.society.day = day;
  save.maritime.day = save.history.day = day;
  const estates = Date.UTC(1789, 4, 5);
  save.history.events.estates = { country: 'fr', opened: estates, expires: estates + 14 * 24 * HOUR_MS,
    resolvedAt: estates, choice: 'assembly' };
  save.nationals.fr.regime = save.politics.regimeId = 'constitutional';
  const session = await open('grand-fr', save);
  assert.equal(session.ready.restored, true);
  assert.equal(session.pendingTimers, 0);
  session.command({ type: 'strategy-ai-mode', mode: 'historical' }, 'strategy-result');
  session.command({ type: 'set-speed', speed: 2400 });
  session.command({ type: 'toggle-pause' });
  const tick = session.tick();
  assert.equal(tick.time.timestamp, Date.UTC(1792, 3, 20));
  assert.equal(tick.time.paused, true);
  assert.equal(tick.time.ended, false);
  assert.equal(session.pendingTimers, 0);
  assert.ok(tick.strategy.events.find(event => event.id === 'war1792' && !event.selected));
  const command = session.command({ type: 'strategy-event', id: 'war1792', choice: 'declare' }, 'strategy-result');
  assert.ok(command.diplomacy.members.includes('オーストリア') || command.diplomacy.members.includes('at'));
  session.command({ type: 'set-speed', speed: 4 });
  advance(session, 1);
  assert.equal(session.time.timestamp, Date.UTC(1792, 3, 20, 1));
});

test('map owns stable connected provinces and grand modes use their own ports and armies', async () => {
  for (const [id, capital, army] of [['fr', 'paris', 'north'], ['gb', 'london', 'british-home'], ['es', 'madrid', 'spanish-front']]) {
    const { ready } = await open('grand-' + id);
    const { provinces, states, adjacencies, countries } = ready.definitions;
    const keys = new Set(provinces.map(province => province.id));
    assert.equal(keys.size, provinces.length);
    assert.equal(states.flatMap(state => state.provinceIds).length, keys.size);
    assert.ok(adjacencies.every(edge => keys.has(edge.fromId) && keys.has(edge.toId)));
    assert.equal(ready.territory.find(row => row.id === capital).controllerId, id);
    assert.equal(ready.armies.find(unit => unit.id === army).player, true);
    assert.equal(ready.maritime.player, id);
    assert.ok(ready.maritime.fleets.length);
    assert.ok(countries.find(country => country.id === id));
  }
});

test('first-day player treasury and food reconcile with daily net and flows', async () => {
  const session = await open('grand-fr');
  const { account, flows } = session.ready.economy;
  advance(session, 24);
  const { economy } = session.message('tick');
  assert.equal(economy.account.treasury, account.treasury + flows.net);
  assert.equal(economy.account.food, account.food + flows.foodNet);
  assert.equal(economy.account.equipment, account.equipment + flows.equipmentNet);
});

test('war interrupts a paid grain contract and affects inventory, price and supply', async () => {
  const start = await open('grand-gb');
  const save = start.snapshot();
  save.economy.account.food = 0;
  const trade = await open('grand-gb', save);
  const blocked = await open('grand-gb', save);
  for (const s of [trade, blocked]) {
    assert.ok(s.command({
      type: 'trade-order', action: 'contract', countryId: 'fr', good: 'food', units: 80000,
    }, 'maritime-result').result.title);
  }
  assert.ok(blocked.command({ type: 'naval-war', countryId: 'fr' }, 'maritime-result').result.title);
  advance(trade, 24);
  advance(blocked, 24);
  const built = trade.message('tick'), shut = blocked.message('tick');
  const paid = built.maritime.contracts.find(row => row.id === 'fr:food').last;
  const denied = shut.maritime.contracts.find(row => row.id === 'fr:food').last;
  assert.equal(paid.units, 80000);
  assert.ok(paid.cost > 0);
  assert.equal(denied.units, 0);
  assert.match(denied.reason, /交戦中/);
  assert.ok(built.economy.account.food > shut.economy.account.food);
  assert.ok(built.economy.price < shut.economy.price);
  assert.ok(built.armies.find(row => row.id === 'british-home').supply.level > shut.armies.find(row => row.id === 'british-home').supply.level);
});

test('route validation, blockade, and repeatable save/resume during sea transport', async () => {
  const source = await open('grand-gb');
  assert.ok(source.command({ type: 'fleet-transport', fleetId: 'home', armyId: 'british-home', portId: 'rouen' }, 'maritime-result').result.error);
  assert.ok(source.command({ type: 'naval-war', countryId: 'fr' }, 'maritime-result').result.title);
  assert.ok(source.command({ type: 'fleet-mission', fleetId: 'home', zoneId: 'channel',
    mission: 'blockade', portId: 'rouen' }, 'maritime-result').result.title);
  const ships = source.message('maritime-result').maritime.zones.find(zone => zone.id === 'channel');
  assert.ok(ships.ports.find(port => port.id === 'rouen').blocked);
  assert.ok(source.command({ type: 'fleet-transport', fleetId: 'home', armyId: 'british-home', portId: 'rouen' }, 'maritime-result').result.title);
  advance(source, 8);
  const checkpoint = source.snapshot();
  const copy = await open('grand-gb', checkpoint);
  assert.equal(copy.ready.restored, true);
  assert.equal(copy.time.paused, true);
  assert.deepEqual(copy.snapshot(), checkpoint);
  advance(source, 10);
  advance(copy, 10);
  assert.deepEqual(copy.snapshot(), source.snapshot());
  assert.equal(copy.snapshot().territory.find(row => row.id === 'rouen').controllerId, 'gb');
  assert.ok(copy.message('tick').armies.find(army => army.id === 'british-home').supply.seaLoss);
});

test('construction, focus effects and branch locks use the Worker command and tick path', async () => {
  const session = await open('grand-fr');
  const treasury = session.ready.economy.account.treasury;
  const construction = session.command({ type: 'start-construction', provinceId: 'paris', projectType: 'farm' }, 'construction-result');
  assert.equal(construction.result.name, '農場');
  assert.equal(construction.economy.account.treasury, treasury - 12400);
  assert.ok(session.command({ type: 'strategy-focus', id: 'root' }, 'strategy-result').result.title);
  advance(session, 12);
  assert.equal(session.message('tick').strategy.focuses.find(row => row.id === 'root').completed, true);
  assert.equal(session.message('tick').economy.account.treasury, treasury - 12400 + 4000);
  assert.ok(session.command({ type: 'strategy-focus', id: 'relief' }, 'strategy-result').result.title);
  advance(session, 36);
  session.command({ type: 'set-speed', speed: 24 });
  const [[, project]] = session.snapshot().construction.projects;
  advance(session, project.hours + 24);
  assert.ok(session.message('tick').economy.flows.farmOutput > 0);
  assert.match(session.command({ type: 'strategy-focus', id: 'defend' }, 'strategy-result').result.error, /対立するルート/);
});

test('v4 saves acquire maritime defaults and incompatible scenario saves are rejected', async () => {
  const original = await open('grand-gb');
  const old = original.snapshot();
  old.version = 4;
  delete old.maritime;
  const migrated = await open('grand-gb', old);
  assert.equal(migrated.ready.restored, true);
  assert.equal(migrated.snapshot().version, 16);
  assert.ok(migrated.ready.maritime.fleets.length);
  const foreign = await open('grand-es', old);
  assert.equal(foreign.ready.restored, false);
  assert.match(foreign.ready.restoreError, /読み込めません/);
});
