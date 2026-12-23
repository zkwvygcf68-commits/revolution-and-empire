import assert from 'node:assert/strict';
import test from 'node:test';
import { loadArtifact, openWorker, HOUR_MS } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const day = 24 * HOUR_MS;
const open = (country, save, control = 'direct', source = artifact) =>
  openWorker(source, { mode: 'grand-' + country, seed: 1790, control, save });
const order = (worker, id, choice) => worker.command({ type: 'strategy-event', id, choice }, 'strategy-result');
const outcome = (worker, id) => worker.snapshot().history.events[id];
const nextDay = worker => {
  worker.command({ type: 'set-speed', speed: 240 });
  if (worker.time.paused) worker.command({ type: 'toggle-pause' });
  worker.tick();
};
const date = Date.UTC(1806, 7, 10);
const programmes = {
  fr: ['fr-settlement', 'continental', 'civil'], gb: ['gb-parliament', 'coalitions', 'reform'],
  es: ['es-crownlands', 'juntas', 'crown'], at: ['at-imperial', 'estates', 'central'],
  pr: ['pr-mobilization', 'reform', 'compact'], ru: ['ru-frontiers', 'council', 'frontier'],
  pt: ['pt-atlantic', 'london', 'neutral'], nl: ['nl-states', 'batavian', 'merchant'],
  pl: ['pl-commonwealth', 'constitution', 'neutral'],
};

function jump(save, stamp) {
  save.time.timestamp = stamp;
  save.quality.preferences.pause = [];
  const dayNumber = Math.floor(stamp / day);
  for (const state of [save.history, save.society, save.diplomacy, save.maritime, save.relations]) state.day = dayNumber;
  save.economy.lastSettledDay = dayNumber;
  for (const context of Object.values(save.nationalContexts ?? {})) {
    context.society.day = dayNumber;
    context.economy.lastSettledDay = dayNumber;
  }
  const date = new Date(stamp);
  save.population.month = save.development.month = date.getUTCFullYear() * 12 + date.getUTCMonth();
  return save;
}

function seedEvent(save, country, id, choice, when = save.time.timestamp) {
  save.history.events[id] = { country, opened: when - 2 * day, expires: when + 12 * day, choice,
    ...(choice ? { resolvedAt: when - day } : {}) };
}

async function fork(country, stamp = date) {
  const initial = await open(country);
  const save = jump(initial.snapshot(), stamp);
  save.nationals[country].government.legitimacy = save.politics.legitimacy = 75;
  save.nationals[country].credit = 80;
  save.nationals[country].debt = Math.max(save.nationals[country].debt, save.economy.account.civilianWorkers * 23);
  save.economy.account.treasury = save.nationals[country].account.treasury = 500000;
  for (const key of ['cadastre', 'public-credit', 'elementary']) save.development.nations[country].completed[key] = Date.UTC(1790, 1, 1);
  seedEvent(save, 'fr', 'estates', 'assembly');
  seedEvent(save, 'at', 'at-diets', 'restore');
  seedEvent(save, 'pl', 'pl-may', 'charter');
  const bilateral = save.relations.pairs[['gb', 'pt'].sort().join(':')];
  bilateral.opinion = 62;
  return save;
}

test('主要9か国に別々の進路と、選んだ後に続く固有の節目がある', async () => {
  for (const [country, [id, a, b]] of Object.entries(programmes)) {
    const prepared = await fork(country);
    for (const choice of [a, b]) {
      const worker = await open(country, structuredClone(prepared));
      assert.ok(worker.ready.restored, country);
      const starting = worker.ready.strategy.programme;
      assert.equal(starting.event, id);
      assert.equal(starting.tracks.length, 3);
      assert.notEqual(starting.tracks[0].episode.event, starting.tracks[1].episode.event);
      nextDay(worker);
      assert.equal(outcome(worker, id)?.choice, null, country + ' was eligible');
      const response = order(worker, id, choice);
      assert.ok(response.result.title, country + ': ' + response.result.error);
      assert.equal(outcome(worker, id).choice, choice);
      assert.ok(outcome(worker, id).programmeEvidence.action);
      assert.equal(response.strategy.programme.selected, starting.tracks.find(track => track.id === choice).name);
      assert.ok(order(worker, id, choice === a ? b : a).result.error);
    }
  }
});

test('自治は全対象の支配と資金を検証し、失敗した選択は支払いも記録も行わない', async () => {
  const base = await fork('at');
  const worker = await open('at', base);
  nextDay(worker);
  const before = worker.snapshot();
  worker.inspect("world.military.territory.get('transylvania').controllerId = 'ot'");
  const denied = order(worker, 'at-imperial', 'estates').result;
  assert.match(denied.error, /支配/);
  assert.equal(worker.snapshot().economy.account.treasury, before.economy.account.treasury);
  assert.equal(outcome(worker, 'at-imperial').choice, null);
  worker.inspect("world.military.territory.get('transylvania').controllerId = 'at'");
  assert.ok(order(worker, 'at-imperial', 'estates').result.title);
  const after = worker.snapshot();
  assert.equal(after.economy.account.treasury, before.economy.account.treasury - 12000);
  assert.equal(after.nationals.at.transfers.reformExpense, 12000);
  for (const key of ['budapest', 'transylvania']) assert.equal(after.nationals.at.autonomousProvinces[key], worker.time.timestamp + 5 * 365 * day);
});

test('不利な戦況にあっても日付だけで大陸封鎖は開かず、開いた後も和平で条件を再検証する', async () => {
  const fixture = await fork('fr');
  seedEvent(fixture, 'fr', 'fr-settlement', 'continental');
  const worker = await open('fr', fixture);
  nextDay(worker);
  assert.equal(outcome(worker, 'fr-continental-system'), undefined);
  const war = worker.command({ type: 'world-diplomatic-order', action: 'war', countryId: 'gb' }, 'world-diplomatic-result');
  assert.ok(war.result.title, war.result.error);
  nextDay(worker);
  assert.equal(outcome(worker, 'fr-continental-system')?.choice, null);
  const branch = structuredClone(worker.snapshot());
  branch.relations.pairs['fr:gb'].war = null;
  const reconciled = await open('fr', branch);
  assert.ok(reconciled.ready.restored);
  assert.ok(order(reconciled, 'fr-continental-system', 'block').result.error);
  assert.ok(order(worker, 'fr-continental-system', 'block').result.title);
  assert.ok(worker.snapshot().nationals.fr.embargoes.includes('gb'));
});

test('通商協定は同意を得た相手との実際の輸入価格を変え、会計にも記録される', async () => {
  const fixture = await fork('pt');
  const worker = await open('pt', fixture);
  nextDay(worker);
  const measure = () => worker.inspect("estimateNationalTrade(world, 'pt', { target: 'gb', good: 'food', units: 100 })");
  const initial = measure();
  assert.ok(Number.isFinite(initial));
  const denied = await open('pt', worker.snapshot());
  denied.inspect("bilateral(world, 'pt', 'gb').opinion = -1");
  assert.ok(order(denied, 'pt-atlantic', 'london').result.error);
  assert.equal(outcome(denied, 'pt-atlantic').choice, null);
  const cash = worker.snapshot().economy.account.treasury;
  assert.ok(order(worker, 'pt-atlantic', 'london').result.title);
  const after = worker.snapshot();
  assert.equal(after.economy.account.treasury, cash - 2400);
  assert.equal(after.nationals.pt.transfers.reformExpense, 2400);
  assert.equal(after.relations.pairs['gb:pt'].privilegedTrade.buyer, 'pt');
  assert.ok(measure() < initial);
});

test('アイルランド統合には相手国の同意が必要で、成立後の領土・財政・識別名を保存する', async () => {
  const fixture = await fork('gb');
  seedEvent(fixture, 'gb', 'gb-parliament', 'reform');
  seedEvent(fixture, 'gb', 'gb-irish-union', null);
  const worker = await open('gb', fixture);
  assert.ok(order(worker, 'gb-irish-union', 'union').result.error);
  worker.inspect("Object.assign(bilateral(world, 'gb', 'ie'), { alliance: true, opinion: 65 }); world.nations.states.ie.government.legitimacy = 75");
  const before = worker.snapshot();
  const accepted = order(worker, 'gb-irish-union', 'union');
  assert.ok(accepted.result.title, accepted.result.error);
  const after = worker.snapshot();
  assert.equal(after.statehood.transformations['britain-ireland-union'], 'gb');
  assert.ok(after.territory.some(area => area.id === 'dublin' && area.ownerId === 'gb'));
  assert.equal(after.nationals.gb.account.civilianPopulation,
    before.nationals.gb.account.civilianPopulation + before.nationals.ie.account.civilianPopulation);
  assert.equal(after.nationals.ie.account.civilianPopulation, 0);
  assert.ok(accepted.countries.find(row => row.id === 'gb').name.includes('連合王国'));
  assert.ok((await open('gb', after)).ready.restored);
});

test('バタヴィア共和国には国内制度改革とフランスの同意が要る', async () => {
  const base = await fork('nl');
  seedEvent(base, 'nl', 'nl-states', 'batavian');
  seedEvent(base, 'nl', 'nl-batavian-reassembly', null);
  const worker = await open('nl', base);
  worker.inspect("bilateral(world, 'nl', 'fr').opinion = 50");
  assert.match(order(worker, 'nl-batavian-reassembly', 'french').result.error, /等税改革/);
  worker.inspect("world.institutions.nl.statutes = { tax:{ id:'equal-tax', at:world.time.timestamp } }");
  assert.ok(order(worker, 'nl-batavian-reassembly', 'french').result.title);
  assert.equal(worker.snapshot().statehood.transformations.batavian, 'nl');
  assert.equal(worker.snapshot().relations.pairs['fr:nl'].alliance, true);
  const reloaded = await open('nl', worker.snapshot());
  assert.ok(reloaded.ready.restored);
  assert.equal(reloaded.ready.definitions.countries.find(row => row.id === 'nl').name, 'バタヴィア共和国');
});

test('亡命からの帰還には過去の戦果と現在の軍が必要で、成立するとナポレオンが元首になる', async () => {
  const fixture = await fork('fr', Date.UTC(1815, 2, 10));
  fixture.nationals.fr.government.legitimacy = fixture.politics.legitimacy = 52;
  seedEvent(fixture, 'fr', 'restoration', 'restored');
  seedEvent(fixture, 'fr', 'fr-return', null);
  const worker = await open('fr', fixture);
  assert.ok(worker.ready.restored);
  worker.inspect(`Object.assign(world.people.persons.napoleon, { status: 'exiled', health: 70 });
    world.history.people.napoleon = { ...newNapoleonCareer(world.time.timestamp - 400 * HOUR_MS),
      status: 'exiled', merit: 25, armySupport: 36, peak: 8400, fieldDays: 38 };
    const force = world.military.troops.get('rhine');
    Object.assign(force.land, { training: 65 });
    for (const other of world.military.troops.values()) if (other.countryId === 'fr' && other.id !== force.id) other.morale = 40;`);
  assert.match(order(worker, 'fr-return', 'recall').result.error, /軍功/);
  worker.inspect(`world.history.people.napoleon.victories = 2; world.military.troops.get('rhine').morale = 40;`);
  assert.match(order(worker, 'fr-return', 'recall').result.error, /駐留/);
  worker.inspect(`world.military.troops.get('rhine').morale = 70;`);
  const accepted = order(worker, 'fr-return', 'recall');
  assert.ok(accepted.result.title, accepted.result.error);
  const after = worker.snapshot();
  assert.equal(after.nationals.fr.regime, 'consulate');
  assert.equal(after.people.courts.fr.head, 'napoleon');
  assert.equal(after.military.troops.find(([id]) => id === 'rhine')[1].generalId, 'napoleon');
});

test('分野委任を越える通商決定をAIが実行せず、手動を保留した場合の進路は失効する', async () => {
  const opening = await fork('pt');
  const partial = await open('pt', opening);
  const preferences = { politics: { enabled: true, limit: 10000, orders: ['history-choice'] },
    trade: { enabled: false, limit: 10000, orders: ['trade'] } };
  assert.ok(!partial.command({ type: 'governance-config', mode: 'partial', permissions: preferences }, 'governance-result').result.error);
  nextDay(partial);
  assert.equal(outcome(partial, 'pt-atlantic')?.choice, null);
  assert.equal(partial.snapshot().relations.pairs['gb:pt'].privilegedTrade, undefined);
  const deadline = await open('pt', opening);
  nextDay(deadline);
  deadline.inspect("world.history.events['pt-atlantic'].expires = world.time.timestamp");
  nextDay(deadline);
  assert.equal(outcome(deadline, 'pt-atlantic').expired, true);
  assert.equal(outcome(deadline, 'pt-atlantic').choice, null);
});

test('v22の公開版セーブを移行し、未選択の進路と旧来の財政や領土を保持する', async () => {
  const archive = process.env.PHASE17_ARTIFACT;
  const source = archive ? await loadArtifact(archive) : artifact;
  const prior = await open('fr', undefined, 'direct', source);
  const old = prior.snapshot();
  if (archive) assert.equal(old.version, 22);
  else old.version = 22;
  const migrated = await open('fr', old);
  assert.ok(migrated.ready.restored);
  assert.equal(migrated.snapshot().version, 29);
  assert.equal(migrated.ready.strategy.programme.selected, null);
  assert.deepEqual(migrated.snapshot().territory, old.territory);
  assert.deepEqual(migrated.snapshot().economy.account, old.economy.account);
});
