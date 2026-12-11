import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const day = 24 * HOUR_MS;
const open = (control = 'direct', save, mode = 'grand-fr') => openWorker(artifact, { mode, control, save, seed: 1790, atlas: 'expanded' });
const stats = (worker, args = {}) => worker.command({ type: 'world-statistics', ...args }, 'world-statistics').view;
const policy = (worker, axis, choice) => {
  const result = worker.command({ type: 'cabinet-policy', axis, choice }, 'cabinet-policies').result;
  if (result.title) worker.inspect(`for(let day=0;day<${result.duration};day++) advanceCabinetPolicies(world)`);
  return result;
};
const timeline = (worker, args = {}) => worker.command({ type: 'world-chronicle', ...args }, 'world-chronicle').view;
const tick = worker => {
  worker.command({ type: 'set-speed', speed: 240 });
  if (worker.time.paused) worker.command({ type: 'toggle-pause' });
  worker.tick();
};

function advanceFixture(save, stamp) {
  save.time.timestamp = stamp;
  for (const entry of [save.history, save.society, save.diplomacy, save.maritime, save.relations]) entry.day = Math.floor(stamp / day);
  save.economy.lastSettledDay = Math.floor(stamp / day);
  for (const context of Object.values(save.nationalContexts)) context.society.day = context.economy.lastSettledDay = Math.floor(stamp / day);
  const date = new Date(stamp);
  save.population.month = save.development.month = date.getUTCFullYear() * 12 + date.getUTCMonth();
  if (save.land) save.land.day = Math.floor(stamp / day);
  return save;
}

test('通常プレイの世界統計は未確認の国庫債務を送らず、同盟国を推定範囲で表示し、観戦は確定値を返す', async () => {
  const worker = await open();
  const own = stats(worker, { metric: 'debt', focus: 'gb' });
  assert.equal(own.rows.find(row => row.id === 'fr').value.value, worker.snapshot().nationals.fr.debt);
  assert.equal(own.rows.find(row => row.id === 'gb').value, null);
  assert.equal(own.series[0].value, null);
  const foreign = worker.command({ type: 'governance-observe', country: 'gb' }, 'governance-state').view.nation;
  assert.ok(!Object.hasOwn(foreign, 'account') && !Object.hasOwn(foreign, 'strategy') && !foreign.armies.length);
  worker.inspect("bilateral(world, 'fr', 'gb').alliance = true");
  const range = stats(worker, { metric: 'debt' }).rows.find(row => row.id === 'gb').value;
  assert.ok(range.from < worker.snapshot().nationals.gb.debt && range.to > worker.snapshot().nationals.gb.debt);
  assert.ok(!Object.hasOwn(range, 'value'));
  const spectator = await open('spectator');
  assert.equal(stats(spectator, { metric: 'debt' }).rows.find(row => row.id === 'gb').value.value, spectator.snapshot().nationals.gb.debt);
});

test('年表の年代と当事国の絞り込みは観察対象を変えず、他国の軍事詳細と財政記録を伏せる', async () => {
  const worker = await open();
  worker.inspect(`worldDecision(world,'battle',['gb','es'],'秘密の損失1234人');
    worldDecision(world,'cabinet-policy',['gb'],'秘密予算'); worldDecision(world,'war',['fr','at'],'革命戦争');`);
  const report = timeline(worker, { category: 'war', year: 1789, eventCountry: 'gb' });
  assert.deepEqual(report.timeline.map(row => row.detail), ['会戦の報告。']);
  assert.equal(timeline(worker, { category: 'finance' }).timeline.length, 0);
  assert.equal(timeline(worker, { year: 1790 }).timeline.length, 0);
  assert.equal(worker.command({ type: 'governance-state' }, 'governance-state').view.nation.id, 'fr');
  const spectator = await open('spectator');
  spectator.inspect("worldDecision(world,'battle',['gb','es'],'損失1234人')");
  assert.equal(timeline(spectator, { category: 'war' }).timeline[0].detail, '損失1234人');
});

test('外交調査は資金を使い、到着後にだけ推定範囲を出し、期限と開戦で情報が失効する', async () => {
  const worker = await open();
  const before = worker.snapshot().economy.account.treasury;
  const result = worker.command({ type: 'world-intelligence', country: 'gb' }, 'world-intelligence').result;
  assert.ok(result.title, result.error);
  assert.equal(worker.snapshot().economy.account.treasury, before - 1200);
  const report = worker.snapshot().relations.intelligence.fr.gb;
  assert.equal(stats(worker, { metric: 'debt', focus: 'gb' }).series[0].value, null);
  assert.ok(worker.command({ type: 'world-intelligence', country: 'gb' }, 'world-intelligence').result.error);
  const restored = await open('direct', worker.snapshot());
  assert.ok(restored.ready.restored);
  restored.inspect('world.time.timestamp = world.relations.intelligence.fr.gb.ready');
  assert.ok(stats(restored, { metric: 'debt', focus: 'gb' }).series[0].value.from > 0);
  restored.inspect("bilateral(world, 'fr', 'gb').war = { active: true }");
  assert.equal(stats(restored, { metric: 'debt', focus: 'gb' }).series[0].value, null);
  restored.inspect("bilateral(world, 'fr', 'gb').war = null");
  restored.inspect(`world.time.timestamp = ${report.until}`);
  assert.equal(stats(restored, { metric: 'debt', focus: 'gb' }).series[0].value, null);
});

test('政策の選択は実際の予算・徴税・階級別不満を変え、同一分野の再施行と委任の越権を拒否する', async () => {
  const worker = await open();
  const options = worker.command({ type: 'cabinet-policies' }, 'cabinet-policies').policies;
  assert.equal(options.length, 8);
  assert.ok(options.every(row => row.options.length === 2));
  const before = worker.snapshot();
  const relief = policy(worker, 'investment', 'relief');
  assert.equal(relief.rates.relief, 125);
  assert.equal(worker.inspect("cabinetBudgetRate(world.nations.states.fr,'works')"), 75);
  assert.ok(policy(worker, 'investment', 'works').error);
  assert.ok(policy(worker, 'administration', 'local').cost > 0);
  assert.ok(worker.snapshot().nationals.fr.account.treasury < before.nationals.fr.account.treasury);
  const local = worker.inspect("cabinetRegionalPressure(world.nations.states.fr,'farmers')");
  assert.equal(local, -5);
  assert.ok(policy(worker, 'society', 'reform').title);
  assert.equal(worker.inspect("cabinetRegionalPressure(world.nations.states.fr,'workers')"), -12);
  assert.equal(worker.inspect("cabinetRegionalPressure(world.nations.states.fr,'notables')"), 6);
  worker.command({ type: 'governance-config', mode: 'partial', permissions: { budget: { enabled: true, limit: 30000, orders: ['budget-plan'] } } }, 'governance-result');
  assert.match(policy(worker, 'commerce', 'protect').error, /委任/);
  const restored = await open('direct', worker.snapshot());
  assert.ok(restored.ready.restored);
  assert.equal(restored.snapshot().nationals.fr.cabinetPolicies.society.choice, 'reform');
});

test('輸入保護政策は現実の決済数量を減らし、穀物と国際会計は維持する', async () => {
  const worker = await open('direct', undefined, 'grand-gb');
  worker.inspect("for (const region of world.society.regions.values()) for (const pop of region.pops) pop.anger = 0");
  assert.ok(policy(worker, 'commerce', 'protect').title);
  const result = worker.inspect(`(() => {
    const from = nationalAccount(world,'ie'), to = nationalAccount(world,'gb');
    from.equipment = 1000; from.food = 10000;
    const cash = from.treasury, own = to.treasury;
    const a = cabinetImportVolume(world.nations.states.gb,'equipment',400,20);
    const b = cabinetImportVolume(world.nations.states.gb,'food',200,10);
    const trade = settleImports(world,'gb',[{ id:'test', countryId:'ie', good:'equipment', units:400 }],{}).test;
    return { a, b, trade, stock: from.equipment, cash: from.treasury-cash, spent: own-to.treasury };
  })()`);
  assert.equal(result.a, 300);
  assert.equal(result.b, 200);
  assert.ok(result.trade.paid);
  assert.ok(result.trade.units < 400 && result.trade.units >= 250);
  assert.equal(result.stock, 1000 - result.trade.units);
  assert.equal(result.cash, result.spent);
});

test('拡張政策は領土の実際の統合を早め、外交上の摩擦を伴う', async () => {
  const worker = await open('direct');
  worker.inspect("for (const region of world.society.regions.values()) for (const pop of region.pops) pop.anger = 0");
  assert.ok(policy(worker, 'diplomacy', 'expand').title);
  const result = worker.inspect(`(() => {
    const province = world.military.territory.get('brussels');
    const pair = bilateral(world,'fr','at');
    pair.opinion = -20;
    transferSovereignProvince(world,province,'at','fr','cession');
    return { owner: province.ownerId, days:(world.statehood.territories.brussels.until-world.time.timestamp)/(24*HOUR_MS), opinion:pair.opinion };
  })()`);
  assert.deepEqual(result, { owner: 'fr', days: 584, opinion: -29 });
  assert.match(timeline(worker, { category: 'borders' }).timeline[0].detail, /ブリュッセル/);
});

test('植民地の国内投資政策は本国への現金の割当を下げ、現地と航海中の資金を保存する', async () => {
  const ordinary = await open('direct', undefined, 'grand-pt');
  const retained = await open('direct', undefined, 'grand-pt');
  assert.ok(policy(retained, 'overseas', 'domestic').title);
  const voyage = worker => {
    worker.inspect(`world.colonies.brazil.treasury=6000; world.colonies.brazil.local.expense=12; world.colonies.brazil.stocks.food=1600;`);
    const result = worker.command({ type: 'colony-order', colonyId: 'brazil', action: 'charter' }, 'maritime-result').result;
    assert.ok(result.convoy);
    const save = worker.snapshot();
    const boat = save.ocean.convoys.find(row => row.id === result.convoy);
    assert.equal(save.colonies.brazil.treasury + boat.specie + boat.colonialFreight, 6000);
    return boat.specie;
  };
  assert.ok(voyage(retained) < voyage(ordinary));
});

test('国家比較の年次資料は観察国の変更で改変されず、終局評価は拡張以外も数え、負債を反映する', async () => {
  const age = await open('spectator');
  tick(age);
  const before = age.snapshot().reviewArchive;
  assert.ok(before.samples.length >= 2);
  age.command({ type: 'governance-observe', country: 'gb' }, 'governance-state');
  stats(age, { metric: 'technology', focus: 'pt' });
  assert.deepEqual(age.snapshot().reviewArchive, before);
  const seed = advanceFixture(age.snapshot(), Date.UTC(1815, 11, 31, 22));
  const session = await open('spectator', seed);
  assert.ok(session.ready.restored);
  tick(session);
  assert.ok(session.time.ended);
  const report = stats(session, { focus: 'gb' }).review;
  assert.equal(report.name, 'イギリス');
  assert.ok(report.complete);
  assert.ok(report.factors.some(row => row.label === '海外領経営'));
  const status = report.factors.find(row => row.metric === 'debt').score;
  session.inspect('world.nations.states.gb.debt += 1000000000');
  const harmed = stats(session, { focus: 'gb' }).review;
  assert.ok(harmed.factors.find(row => row.metric === 'debt').score < status);
  assert.ok(harmed.score < report.score);
});

test('v24の実際の公開セーブを現在時点から観測し、途中までの年次資料を捏造しない', async () => {
  const previous = process.env.PHASE19_ARTIFACT ? await loadArtifact(process.env.PHASE19_ARTIFACT) : artifact;
  const source = await openWorker(previous, { mode: 'grand-fr', atlas: 'expanded', control: 'direct' });
  tick(source);
  const old = source.snapshot();
  if (process.env.PHASE19_ARTIFACT) assert.equal(old.version, 24);
  else { old.version = 24; delete old.reviewArchive; }
  const migrated = await open('direct', old);
  assert.ok(migrated.ready.restored);
  const record = migrated.snapshot();
  assert.equal(record.version, 28);
  assert.equal(record.atlasEdition, 'expanded');
  assert.deepEqual(record.territory, old.territory);
  assert.deepEqual(record.economy.account, old.economy.account);
  assert.deepEqual(record.reviewArchive.samples.map(row => row.at), [old.time.timestamp]);
});
