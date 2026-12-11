import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const day = 24 * HOUR_MS;
const open = (nation = 'fr', save, control = 'direct') =>
  openWorker(artifact, { mode: 'grand-' + nation, save, seed: 1790, control });
const command = (worker, action, fields = {}) => worker.command(
  { type: 'people-order', order: { action, ...fields } }, 'people-result').result;
const view = worker => worker.command({ type: 'people-state' }, 'people-state').view;

function dateFixture(save, timestamp) {
  const date = new Date(timestamp);
  save.time.timestamp = timestamp;
  const today = Math.floor(timestamp / day);
  for (const state of [save.history, save.society, save.diplomacy, save.maritime, save.relations]) state.day = today;
  save.economy.lastSettledDay = today;
  for (const context of Object.values(save.nationalContexts ?? {})) {
    context.society.day = today;
    context.economy.lastSettledDay = today;
  }
  save.population.month = save.development.month = date.getUTCFullYear() * 12 + date.getUTCMonth();
  return save;
}

function reach(worker, timestamp) {
  while (worker.time.timestamp < timestamp) {
    const hours = (timestamp - worker.time.timestamp) / HOUR_MS;
    worker.command({ type: 'set-speed', speed: hours >= 240 ? 2400 : hours >= 24 ? 240 : 1 });
    if (worker.time.paused) worker.command({ type: 'toggle-pause' });
    worker.tick();
  }
}

test('名簿閲覧は世界を変えず、任免による能力・人脈・失職が政府に反映される', async () => {
  const worker = await open();
  const snapshot = worker.snapshot();
  assert.equal(view(worker).head, 'ルイ16世');
  assert.equal(view(worker).persons.find(person => person.id === 'necker').age, 56);
  assert.deepEqual(worker.snapshot(), snapshot);
  const measure = () => worker.inspect("cabinetModifier(world, 'fr', 'finance')");
  const initial = measure();
  assert.ok(command(worker, 'dismiss', { office: 'finance' }).title);
  assert.ok(measure() < initial);
  assert.equal(worker.snapshot().people.persons.necker.loyalty, 63);
  assert.equal(worker.snapshot().people.persons['louis-xvi'].ties.necker, 38);
  assert.ok(command(worker, 'appoint', { office: 'finance', person: 'necker' }).title);
  assert.ok(measure() > 0);
  assert.ok(command(worker, 'appoint', { office: 'diplomacy', person: 'talleyrand' }).error);
  assert.ok(command(worker, 'appoint', { office: 'premier', person: 'pitt' }).error);
  assert.ok(command(worker, 'marry', { person: '__proto__', targetPerson: 'pitt' }).error);
});

test('退位で未成年の王位継承と外国の支持が競合し、決着後も摂政と新元首を区別する', async () => {
  const start = await open();
  start.inspect("world.people.persons['louis-xvi'].health = 44; world.nations.states.fr.government.legitimacy = 41");
  assert.ok(command(start, 'abdicate').title);
  const interrupted = start.snapshot();
  assert.equal(interrupted.people.persons['louis-xvi'].status, 'retired');
  assert.equal(interrupted.people.courts.fr.head, null);
  assert.equal(interrupted.people.courts.fr.dispute.options[0].id, 'louis-joseph');
  assert.equal(start.inspect("personalExecutiveFactor(world, 'fr')"), .90);
  const austrian = start.command({ type: 'governance-takeover', country: 'at' }, 'governance-takeover');
  assert.ok(austrian.save);
  const supporter = await open('at', austrian.save);
  assert.ok(supporter.ready.restored);
  supporter.inspect("bilateral(world, 'at', 'fr').opinion = 38");
  assert.ok(command(supporter, 'endorse', { target: 'fr', person: 'louis-joseph' }).title);
  assert.ok(command(supporter, 'endorse', { target: 'fr', person: 'louis-charles' }).error);
  const takeover = supporter.command({ type: 'governance-takeover', country: 'fr' }, 'governance-takeover');
  const france = await open('fr', takeover.save);
  assert.ok(command(france, 'settle', { person: 'louis-joseph' }).title);
  const resolved = france.snapshot();
  assert.equal(resolved.people.courts.fr.head, 'louis-joseph');
  assert.ok(resolved.people.courts.fr.regent);
  assert.equal(resolved.people.courts.fr.dispute, null);
  assert.equal(resolved.relations.pairs['at:fr'].opinion, 46);
  assert.ok(france.inspect("personalExecutiveFactor(world, 'fr')") > .90);
  const restored = await open('fr', resolved);
  assert.ok(restored.ready.restored);
  assert.deepEqual(restored.snapshot().people, resolved.people);
});

test('王朝婚の成立条件を再確認し、双方の人物・宮廷間の関係を一致させる', async () => {
  const source = await open('at');
  const worker = await open('at', dateFixture(source.snapshot(), Date.UTC(1790, 0, 1)));
  assert.ok(worker.ready.restored);
  worker.inspect("bilateral(world, 'at', 'gb').opinion = 33");
  const match = { person: 'archduke-charles', targetPerson: 'charlotte-britain' };
  assert.ok(view(worker).orders.some(order => order.action === 'marry' && order.person === match.person && order.targetPerson === match.targetPerson));
  assert.ok(command(worker, 'marry', match).title);
  const save = worker.snapshot();
  assert.equal(save.people.persons['archduke-charles'].spouse, 'charlotte-britain');
  assert.equal(save.people.persons['charlotte-britain'].spouse, 'archduke-charles');
  assert.equal(save.relations.pairs['at:gb'].opinion, 47);
  assert.equal(save.relations.pairs['at:gb'].dynasty, true);
  assert.ok(command(worker, 'marry', match).error);
  assert.deepEqual(worker.snapshot().people, save.people);
});

test('会戦の軍功だけで昇進し、死亡すれば指揮権と再任資格を失う', async () => {
  const start = await open();
  const war = start.command({ type: 'world-diplomatic-order', action: 'war', countryId: 'at' }, 'world-diplomatic-result');
  assert.ok(war.result.title, war.result.error);
  assert.ok(command(start, 'promote', { person: 'lafayette' }).error);
  const save = start.snapshot();
  const army = new Map(save.military.troops).get('rhine');
  const other = save.military.troops.map(([, row]) => row).find(row => row.countryId === 'at');
  army.provinceId = other.provinceId = 'strasbourg';
  army.generalId = 'lafayette';
  army.morale = 89;
  other.soldiers = 700;
  other.morale = 28;
  const worker = await open('fr', save);
  reach(worker, save.time.timestamp + 3 * day);
  const career = worker.snapshot().people.persons.lafayette;
  assert.equal(career.victories, 1);
  assert.ok(career.experience >= 6);
  assert.ok(command(worker, 'promote', { person: 'lafayette' }).title);
  assert.equal(worker.snapshot().people.persons.lafayette.rank, 1);
  worker.inspect("personalDeparture(world, 'lafayette', 'dead', '健康の対照試験')");
  assert.equal(new Map(worker.snapshot().military.troops).get('rhine').generalId, null);
  assert.ok(command(worker, 'general', { person: 'lafayette', armyId: 'rhine' }).error);
  const resumed = await open('fr', worker.snapshot());
  assert.ok(resumed.ready.restored);
  assert.ok(!resumed.ready.generals.some(row => row.id === 'lafayette'));
});

test('提督を就任前に任命できず、就任後は艦隊の戦力表示とセーブに反映する', async () => {
  const source = await open('gb');
  const fields = { person: 'nelson', fleetId: 'western' };
  assert.ok(command(source, 'admiral', fields).error);
  const saved = dateFixture(source.snapshot(), Date.UTC(1798, 0, 1));
  const worker = await open('gb', saved);
  assert.ok(worker.ready.restored);
  const power = () => worker.inspect("flotillaPower(world, world.maritime.fleets.find(row => row.id === 'western'))");
  const initial = power();
  assert.ok(command(worker, 'admiral', fields).title);
  assert.ok(power() > initial);
  assert.equal(worker.message('people-result').maritime.fleets.find(row => row.id === 'western').admiral, 'ホレーショ・ネルソン');
  assert.ok((await open('gb', worker.snapshot())).ready.restored);
});

test('摂政の発生と観察先・保存再開の決定性を同じ命令列で確認する', async () => {
  const a = await open('fr', undefined, 'spectator');
  const save = dateFixture(a.snapshot(), Date.UTC(1810, 0, 1));
  const first = await open('fr', save, 'spectator');
  const second = await open('fr', save, 'spectator');
  assert.ok(first.ready.restored && second.ready.restored);
  const until = save.time.timestamp + 36 * day;
  reach(first, until);
  second.command({ type: 'governance-observe', country: 'gb' }, 'governance-state');
  reach(second, until - 10 * day);
  const resumed = await open('fr', second.snapshot(), 'spectator');
  assert.ok(resumed.ready.restored);
  resumed.command({ type: 'governance-observe', country: 'pl' }, 'governance-state');
  reach(resumed, until);
  const final = first.snapshot();
  assert.deepEqual(resumed.snapshot().people, final.people);
  assert.deepEqual(resumed.snapshot().governance.timeline, final.governance.timeline);
  assert.equal(final.people.courts.gb.regent, 'george-iv');
  assert.equal(final.people.courts.gb.head, 'george-iii');
  const denied = resumed.command({ type: 'people-order', order: { action: 'dismiss', office: 'finance' } }, 'governance-denied');
  assert.match(denied.result.error, /AIが担当/);
});

test('公開済みv20のセーブ移行で政治・軍・資産を保持し、架空の軍功を与えない', async () => {
  const original = process.env.PHASE15_ARTIFACT ? await openWorker(await loadArtifact(process.env.PHASE15_ARTIFACT),
    { mode: 'grand-fr', seed: 1790, control: 'direct' }) : await open();
  const legacy = original.snapshot();
  if (process.env.PHASE15_ARTIFACT) assert.equal(legacy.version, 20);
  else { legacy.version = 20; delete legacy.people; }
  const restored = await open('fr', legacy);
  assert.ok(restored.ready.restored);
  const latest = restored.snapshot();
  assert.equal(latest.version, 25);
  assert.deepEqual(latest.territory, legacy.territory);
  assert.deepEqual(latest.nationals, legacy.nationals);
  assert.deepEqual(latest.military.troops, legacy.military.troops);
  assert.equal(latest.people.courts.fr.head, 'louis-xvi');
  assert.equal(latest.people.persons.napoleon.victories, 0);
  assert.equal(latest.people.persons.napoleon.record.length, 0);
});

test('死亡者を政府の役職に置いた不整合なセーブを拒否する', async () => {
  const worker = await open();
  const invalid = worker.snapshot();
  invalid.people.persons.necker.status = 'dead';
  invalid.people.persons.necker.health = 0;
  const restored = await open('fr', invalid);
  assert.equal(restored.ready.restored, false);
  assert.match(restored.ready.restoreError, /読み込めませんでした/);
});

test('統領政府から帝政になると就任済みの元首に王朝が付く', async () => {
  const opening = await open();
  const fixture = dateFixture(opening.snapshot(), Date.UTC(1804, 5, 1));
  fixture.nationals.fr.regime = fixture.politics.regimeId = 'consulate';
  const worker = await open('fr', fixture);
  assert.ok(worker.ready.restored);
  worker.inspect("world.history.people.napoleon = { status: 'ruler', officeSince: Date.UTC(1799, 10, 9) }; syncPersonalGovernment(world, 'fr')");
  assert.equal(worker.snapshot().people.courts.fr.head, 'napoleon');
  assert.equal(worker.snapshot().people.courts.fr.house, null);
  worker.inspect("world.nations.states.fr.regime = 'empire'; syncPersonalGovernment(world, 'fr')");
  assert.equal(worker.snapshot().people.courts.fr.house, 'bonaparte');
  assert.equal(view(worker).house, 'ボナパルト家');
});


test('部分委任による王位継承案は操作国の承認を待つ', async () => {
  const worker = await open();
  worker.inspect("world.people.persons['louis-xvi'].health = 44; world.nations.states.fr.government.legitimacy = 42");
  assert.ok(command(worker, 'abdicate').title);
  const expiry = worker.snapshot().people.courts.fr.dispute.expires;
  const config = worker.command({ type: 'governance-config', mode: 'partial', approvals: ['regime'],
    permissions: { politics: { enabled: true, limit: 0, orders: ['personal-order'] } } }, 'governance-result');
  assert.ok(!config.result.error);
  reach(worker, expiry - 27 * day);
  const pending = worker.snapshot().governance.pending.find(entry => entry.proposal.order.action === 'settle');
  assert.ok(pending && pending.expires === expiry);
  assert.equal(worker.snapshot().people.courts.fr.head, null);
  const result = worker.command({ type: 'governance-approval', id: pending.id, accepted: true }, 'governance-result');
  assert.ok(result.result.title, result.result.error);
  assert.equal(worker.snapshot().people.courts.fr.head, pending.proposal.order.person);
});


test('開幕時に実在した婚姻を引き継いだ元首は新しい王朝婚を結べない', async () => {
  const worker = await open('gb');
  const state = worker.snapshot().people;
  assert.equal(state.persons['george-iii'].spouse, 'charlotte-mecklenburg');
  assert.equal(state.persons['charlotte-mecklenburg'].spouse, 'george-iii');
  assert.equal(state.persons['leopold-ii'].spouse, 'maria-luisa-austria');
  assert.equal(state.persons['paul-i'].spouse, 'maria-feodorovna');
  worker.inspect("bilateral(world, 'gb', 'pt').opinion = 60");
  assert.ok(command(worker, 'marry', { person: 'george-iii', targetPerson: 'maria-i' }).error);
  assert.ok(!view(worker).orders.some(order => order.action === 'marry' && order.person === 'george-iii'));
});
