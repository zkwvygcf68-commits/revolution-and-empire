import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const day = 24 * HOUR_MS;
const open = (save, country = 'fr', control) => openWorker(artifact, { mode: 'grand-' + country, save, seed: 1790, control });
const history = (worker, id, choice) => worker.command({ type: 'strategy-event', id, choice }, 'strategy-result').result;
const accord = (worker, action) => worker.command({ type: 'revolution-accord', action }, 'world-diplomatic-result').result;
const info = (worker, id) => worker.message('tick')?.strategy?.events.find(row => row.id === id) ??
  worker.ready.strategy.events.find(row => row.id === id);
const province = (save, id) => save.territory.find(row => row.id === id);

function reach(worker, until) {
  while (worker.time.timestamp < until) {
    const hours = (until - worker.time.timestamp) / HOUR_MS;
    const speed = hours >= 240 ? 2400 : hours >= 24 ? 240 : 1;
    if (worker.time.speed !== speed) worker.command({ type: 'set-speed', speed });
    if (worker.time.paused) worker.command({ type: 'toggle-pause' });
    worker.tick();
  }
  assert.equal(worker.time.timestamp, until);
}

function jump(save, stamp) {
  const date = new Date(stamp);
  const today = Math.floor(stamp / day);
  save.time.timestamp = stamp;
  for (const state of [save.history, save.society, save.diplomacy, save.maritime, save.relations]) state.day = today;
  save.economy.lastSettledDay = today;
  for (const context of Object.values(save.nationalContexts ?? {})) {
    context.society.day = today;
    context.economy.lastSettledDay = today;
  }
  save.population.month = save.development.month = date.getUTCFullYear() * 12 + date.getUTCMonth();
  return save;
}

function government(save, regime, legitimacy) {
  save.politics.regimeId = save.nationals.fr.regime = regime;
  save.nationals.fr.government.legitimacy = save.politics.legitimacy = legitimacy;
  save.nationals.fr.credit = 88;
  save.nationals.fr.fiscal.stage = 'sound';
  save.economy.account.treasury = 300000;
  save.nationals.fr.account.treasury = 300000;
  save.history.events.estates = { country: 'fr', choice: 'assembly', opened: Date.UTC(1789, 4, 5),
    expires: Date.UTC(1789, 4, 19), resolvedAt: Date.UTC(1789, 4, 5) };
}

function politicalFixture(save) {
  const career = save.history.people.napoleon;
  Object.assign(career, { status: 'commanding', peak: 9800, commandDays: 120, fieldDays: 88, merit: 28,
    trust: 76, fame: 38, armySupport: 51, victories: 2 });
  const army = save.military.troops.map(([, army]) => army).find(row => row.countryId === 'fr' && row.soldiers >= 2400);
  army.generalId = 'napoleon';
  army.morale = 74;
}

async function appointed() {
  const initial = await open();
  const date = Date.UTC(1796, 2, 1);
  const save = jump(initial.snapshot(), date);
  government(save, 'directory', 55);
  const worker = await open(save);
  assert.ok(worker.ready.restored);
  reach(worker, date + day);
  const result = history(worker, 'napoleon', 'commission');
  assert.ok(result.title, result.error);
  return worker;
}

test('任命で恩賞や軍功が作られず、史実の年月が来ても実績なしで統領にならない', async () => {
  const worker = await appointed();
  const before = worker.snapshot();
  const career = before.history.people.napoleon;
  assert.equal(career.merit, 0);
  assert.equal(career.victories, 0);
  assert.equal(career.fieldDays, 0);
  assert.equal(before.military.troops.some(([, army]) => army.generalId === 'napoleon'), false);
  const date = Date.UTC(1799, 10, 8);
  const save = jump(before, date);
  const later = await open(save);
  reach(later, date + day);
  const choices = info(later, 'brumaire').choices;
  assert.match(choices.find(row => row.id === 'consulate').reason, /前線勤務/);
  assert.ok(history(later, 'brumaire', 'consulate').error);
  assert.equal(later.snapshot().history.events.brumaire.choice, null);
  assert.ok(history(later, 'brumaire', 'directory').title);
  assert.equal(later.snapshot().nationals.fr.regime, 'directory');
});

test('会戦中に実際に指揮したボナパルトだけが会戦の記録と軍功を得る', async () => {
  const worker = await appointed();
  const war = worker.command({ type: 'world-diplomatic-order', action: 'war', countryId: 'at' }, 'world-diplomatic-result');
  assert.ok(war.result.title, war.result.error);
  const save = worker.snapshot();
  const army = save.military.troops.map(([, row]) => row).filter(row => row.countryId === 'fr').sort((a, b) => b.soldiers - a.soldiers)[0];
  const adversary = save.military.troops.map(([, row]) => row).find(row => row.countryId === 'at');
  army.provinceId = adversary.provinceId = 'strasbourg';
  adversary.soldiers = 700;
  adversary.morale = 32;
  army.morale = 89;
  for (const assigned of [true, false]) {
    const branch = structuredClone(save);
    const french = new Map(branch.military.troops).get(army.id);
    if (assigned) french.generalId = 'napoleon';
    const battle = await open(branch);
    reach(battle, save.time.timestamp + 3 * day);
    assert.equal(battle.snapshot().history.people.napoleon.victories, Number(assigned));
    assert.equal(battle.snapshot().history.people.napoleon.record.length, Number(assigned));
    if (assigned) {
      assert.equal(battle.snapshot().history.people.napoleon.record[0].troops, army.soldiers);
      assert.ok(battle.snapshot().history.people.napoleon.merit > 0);
    }
  }
});

test('戦功・現役軍・政府・議会の基盤で統領と帝政を選べ、首都喪失後は保留案も失効する', async () => {
  const worker = await appointed();
  const date = Date.UTC(1799, 10, 8);
  const save = jump(worker.snapshot(), date);
  politicalFixture(save);
  const session = await open(save);
  reach(session, date + day);
  const alternative = session.snapshot();
  province(alternative, 'paris').controllerId = 'at';
  assert.match(history(await open(alternative), 'brumaire', 'consulate').error, /条件|実効/);
  const consul = history(session, 'brumaire', 'consulate');
  assert.ok(consul.title, consul.error);
  assert.equal(session.snapshot().history.people.napoleon.officeSince, date + day);
  const imperialDate = Date.UTC(1804, 4, 17);
  const empire = jump(session.snapshot(), imperialDate);
  government(empire, 'consulate', 70);
  const reign = await open(empire);
  reach(reign, imperialDate + day);
  const defeated = reign.snapshot();
  for (const [, army] of defeated.military.troops) if (army.countryId === 'fr') army.soldiers = 0;
  province(defeated, 'paris').controllerId = 'at';
  assert.ok(history(await open(defeated), 'empire', 'empire').error);
  const crowned = history(reign, 'empire', 'empire');
  assert.ok(crowned.title, crowned.error);
  const after = reign.snapshot();
  assert.equal(after.nationals.fr.regime, 'empire');
  assert.equal(after.history.people.napoleon.status, 'ruler');
});

test('突然の高い不満は即時蜂起にならず、要求への譲歩が政治運動を後退させる', async () => {
  const worker = await open();
  const save = worker.snapshot();
  const region = new Map(save.society.regions).get('paris-basin');
  for (const pop of region.pops) pop.anger = 100;
  region.highDays = 3;
  const branch = await open(save);
  reach(branch, save.time.timestamp + day);
  assert.equal(new Map(branch.snapshot().society.regions).get('paris-basin').rebellion, null);
  const response = branch.snapshot();
  const movement = new Map(response.society.regions).get('paris-basin').movement;
  Object.assign(movement, { stage: 'demands', organization: 30, radicalism: 25, demand: 'food' });
  const settlement = await open(response);
  const result = settlement.command({ type: 'social-policy', regionId: 'paris-basin', action: 'concession' }, 'social-result');
  assert.ok(result.result.title, result.result.error);
  const cooled = new Map(settlement.snapshot().society.regions).get('paris-basin').movement;
  assert.ok(cooled.organization < movement.organization);
  assert.ok(cooled.radicalism < movement.radicalism);
});

async function civilWarFixture() {
  const worker = await open();
  const save = worker.snapshot();
  const region = new Map(save.society.regions).get('paris-basin');
  for (const pop of region.pops) pop.anger = 100;
  region.highDays = 3;
  Object.assign(region.movement, { stage: 'split', organization: 84, radicalism: 74 });
  const session = await open(save);
  reach(session, session.time.timestamp + day);
  const war = session.snapshot();
  new Map(war.society.regions).get('paris-basin').rebellion.started = war.society.day - 110;
  war.society.civilWar = true;
  province(war, 'melun').controllerId = 'rev';
  war.relations.pairs['es:fr'].opinion = 40;
  const rebels = war.military.troops.filter(([, row]) => row.countryId === 'rev');
  for (const [, army] of war.military.troops) if (army.countryId === 'fr') army.soldiers = 1600;
  assert.ok(rebels.length > 0);
  return war;
}

test('自治・勢力参加・仲介が領土、税、国内政権と外交に異なる結果を残す', async () => {
  const save = await civilWarFixture();
  for (const action of ['autonomy', 'power-sharing', 'mediation']) {
    const worker = await open(save);
    const before = worker.snapshot();
    const result = accord(worker, action);
    assert.ok(result.title, result.error);
    const after = worker.snapshot();
    assert.equal(after.society.civilWar, false);
    assert.equal(province(after, 'melun').ownerId, 'fr');
    assert.equal(province(after, 'melun').controllerId, 'fr');
    assert.equal(after.nationals.fr.civilOutcome.kind, action);
    assert.equal(after.economy.account.civilianPopulation + after.nationals.rev.account.civilianPopulation,
      before.economy.account.civilianPopulation + before.nationals.rev.account.civilianPopulation);
    if (action === 'power-sharing') {
      assert.equal(after.nationals.fr.regime, 'constitutional');
      assert.ok(after.politics.government.includes('popular'));
    } else {
      assert.ok(worker.inspect("prepareNationalDay(world, 'fr',world.time.timestamp).autonomyShare") > 0);
      assert.ok(after.nationals.fr.autonomousProvinces.melun > after.time.timestamp);
    }
    if (action === 'mediation') assert.equal(after.relations.pairs['es:fr'].opinion, 50);
    assert.ok((await open(after)).ready.restored);
  }
});

test('政府は首都を保持したまま戦闘能力を失った反乱軍から支配を回復できる', async () => {
  const save = await civilWarFixture();
  for (const [, army] of save.military.troops) if (army.countryId === 'rev') army.soldiers = 0;
  const worker = await open(save);
  reach(worker, save.time.timestamp + day);
  const result = worker.snapshot();
  assert.equal(result.nationals.fr.civilOutcome.kind, 'government-victory');
  assert.equal(result.society.civilWar, false);
  assert.equal(province(result, 'melun').controllerId, 'fr');
});

test('Phase 11の任命済みセーブは軍功を捏造せず、人物と現行データを引き継ぐ', async () => {
  const previousArtifact = process.env.PHASE11_ARTIFACT ? await loadArtifact(process.env.PHASE11_ARTIFACT) : null;
  const previous = previousArtifact ? await openWorker(previousArtifact, { mode: 'grand-fr' }) : await open();
  const date = Date.UTC(1796, 2, 1);
  const fixture = jump(previous.snapshot(), date);
  government(fixture, 'directory', 55);
  const officer = await openWorker(previousArtifact ?? artifact, { mode: 'grand-fr', save: fixture });
  reach(officer, date + day);
  assert.ok(history(officer, 'napoleon', 'commission').title);
  const before = officer.snapshot();
  if (previousArtifact) assert.equal(before.version, 16);
  else { before.version = 16; before.history.people.napoleon = { influence: 20 }; }
  const restored = await open(before);
  assert.ok(restored.ready.restored);
  const after = restored.snapshot();
  assert.equal(after.version, 22);
  assert.equal(after.history.events.napoleon.choice, 'commission');
  assert.deepEqual(after.territory, before.territory);
  assert.deepEqual(after.economy.account, before.economy.account);
  assert.equal(after.history.people.napoleon.merit, 0);
  assert.equal(after.history.people.napoleon.victories, 0);
  assert.ok(restored.ready.generals.some(row => row.id === 'napoleon'));
});

test('通常プレイでも第三国AIが同じ政治運動に反応し、国家を観察する操作では世界が変わらない', async () => {
  const worker = await open(undefined, 'fr', 'direct');
  const save = worker.snapshot();
  assert.ok(save.governance.shared);
  const context = save.nationalContexts.pt;
  const [, region] = context.society.regions.find(([id, row]) => row.pops.some(pop => pop.size > 0));
  for (const pop of region.pops) pop.anger = 91;
  Object.assign(region.movement, { stage: 'demands', organization: 35, radicalism: 25, demand: 'food' });
  save.nationals.pt.account.treasury = 500000;
  save.nationals.pt.account.food = 500;
  save.nationals.pt.market.food = 170;
  const replay = await open(save);
  reach(replay, save.time.timestamp + 14 * day);
  const verdicts = replay.snapshot().governance.decisions.filter(row => row.country === 'pt' &&
    row.action === 'social-policy' && row.adopted === 'accepted');
  assert.ok(verdicts.length, 'The Portuguese AI did not adopt a civic policy');
  assert.ok(replay.snapshot().nationalContexts.pt.society.events.some(row => /施行|救済|抑制/.test(row.title)));

  const a = await openWorker(artifact, { mode: 'grand-fr', control: 'spectator', observe: 'fr', seed: 1790 });
  const b = await openWorker(artifact, { mode: 'grand-fr', control: 'spectator', observe: 'pt', seed: 1790 });
  const ending = a.time.timestamp + 40 * day;
  reach(a, ending);
  reach(b, ending - 20 * day);
  b.command({ type: 'governance-observe', country: 'nl' }, 'governance-state');
  reach(b, ending);
  assert.deepEqual(a.snapshot(), b.snapshot());
});

test('旧公開版で成立した無軍の帝政を同じ条件で再現すると現行版は成立しない', async t => {
  if (!process.env.PHASE11_ARTIFACT) return t.skip('旧公開HTML指定時の比較試験');
  const oldArtifact = await loadArtifact(process.env.PHASE11_ARTIFACT);
  const previous = await openWorker(oldArtifact, { mode: 'grand-fr', seed: 1790 });
  const date = Date.UTC(1804, 4, 17);
  const fixture = jump(previous.snapshot(), date);
  government(fixture, 'consulate', 65);
  fixture.history.people.napoleon = { influence: 20 };
  province(fixture, 'paris').controllerId = 'at';
  Object.assign(fixture.nationals.fr.government, { seat: 'lyon', lostAt: date - 50 * day, administration: .54, status: 'relocated' });
  for (const [, army] of fixture.military.troops) if (army.countryId === 'fr') army.soldiers = 0;
  const before = await openWorker(oldArtifact, { mode: 'grand-fr', save: fixture, seed: 1790 });
  assert.ok(before.ready.restored);
  reach(before, date + day);
  assert.ok(history(before, 'empire', 'empire').title);
  const after = await open(fixture);
  assert.ok(after.ready.restored);
  reach(after, date + day);
  assert.ok(history(after, 'empire', 'empire').error);
  assert.equal(after.snapshot().nationals.fr.regime, 'consulate');
});

test('共有WorkerでAIが実効支配を再検証して歴史上の宣戦を行う', async () => {
  const opening = await open(undefined, 'fr', 'spectator');
  const date = Date.UTC(1792, 3, 19);
  const save = jump(opening.snapshot(), date);
  government(save, 'constitutional', 65);
  save.strategy.mode = 'historical';
  const active = await open(save);
  reach(active, date + day);
  assert.equal(active.snapshot().history.events.war1792.choice, 'declare');
  assert.ok(active.snapshot().relations.pairs['at:fr'].war);
  const interrupted = structuredClone(save);
  province(interrupted, 'paris').controllerId = 'at';
  interrupted.history.events.war1792 = { country: 'fr', opened: date, expires: date + 14 * day, choice: null };
  const frozen = await open(interrupted);
  reach(frozen, date + day);
  assert.notEqual(frozen.snapshot().history.events.war1792.choice, 'declare');
  assert.equal(frozen.snapshot().relations.pairs['at:fr'].war, null);
});
