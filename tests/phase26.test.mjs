import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const phase25 = process.env.PHASE25_ARTIFACT && await loadArtifact(process.env.PHASE25_ARTIFACT);
const start = Date.UTC(1789, 0, 1);
const day = 24 * HOUR_MS;

const open = (control = 'direct', save, source = artifact) =>
  openWorker(source, { mode: 'grand-fr', seed: 1790, control, save, atlas: 'expanded' });
const report = (worker, report, options = {}) => worker.command({ type: 'world-report', report, ...options }, 'world-report').view;
const stats = (worker, options = {}) => worker.command({ type: 'world-statistics', ...options }, 'world-statistics').view;
const mapParis = result => result.map.find(row => row[0] === 'paris');
const rowValue = (result, label) => result.sections.flatMap(section => section.rows).find(row => row.label === label)?.value;

function play(worker, days) {
  const end = worker.time.timestamp + day * days;
  if (worker.time.paused) worker.command({ type: 'toggle-pause' });
  while (worker.time.timestamp < end) {
    const remaining = end - worker.time.timestamp;
    const speed = remaining >= 10 * day ? 2400 : 240;
    if (worker.time.speed !== speed) worker.command({ type: 'set-speed', speed });
    if (worker.time.paused) worker.command({ type: 'toggle-pause' });
    worker.tick();
  }
  return worker.snapshot();
}

test('月次の決済が日次の財政台帳に一致し、前月との差を保存後も追跡できる', async () => {
  const worker = await open();
  const save = play(worker, 36);
  const [january, february] = save.nationals.fr.monthlyFinance;
  assert.equal(january.month, start);
  assert.equal(january.days, 31);
  assert.equal(february.days, 5);
  for (const month of [january, february]) assert.equal(month.revenue - month.spending - month.investment, month.balance);
  assert.equal(save.nationals.fr.annualEconomy[1789].balance, january.balance + february.balance);
  const before = worker.snapshot();
  const newer = report(worker, 'monthly');
  assert.equal(rowValue(newer, '財政収支'), february.balance);
  assert.ok(newer.sections[1].rows.length > 0);
  assert.deepEqual(worker.snapshot(), before);
  const restored = await open('direct', save);
  assert.equal(restored.ready.restored, true);
  assert.deepEqual(report(restored, 'monthly'), newer);
  const old = report(restored, 'monthly', { period: january.month });
  assert.equal(rowValue(old, '歳出・投資'), january.spending + january.investment);
  assert.equal(old.sections.length, 1);
});

test('経済・人口・軍事・海外領の報告書が採録した実績を使う', async () => {
  const worker = await open();
  const save = play(worker, 42);
  const year = save.nationals.fr.annualEconomy[1789];
  const demographic = save.nationals.fr.demographicYears[1789];
  assert.equal(demographic.months, 1);
  const economy = report(worker, 'economy');
  assert.equal(rowValue(economy, '実質生産（基準価格）'), year.output);
  assert.equal(rowValue(economy, '工業純生産'), year.detail.industry);
  assert.equal(rowValue(economy, '貿易収支'), year.exports - year.imports);
  assert.equal(rowValue(report(worker, 'population'), '出生'), demographic.births);
  assert.equal(rowValue(report(worker, 'population'), '死亡'), demographic.deaths);
  assert.equal(rowValue(report(worker, 'military'), '軍事費（記録期間）'), year.detail.armed);
  assert.equal(rowValue(report(worker, 'colonies'), '海外行政費'), year.detail.colonialAdministration);
  assert.equal(rowValue(report(worker, 'annual'), '暦年の財政収支'), year.balance);
  assert.equal(stats(worker, { metric: 'realOutput' }).rows.find(row => row.id === 'fr').value.value,
    Math.round(year.output * 365 / year.days));
  assert.equal(stats(worker, { metric: 'annualArmsShare' }).rows.find(row => row.id === 'fr').value.value,
    Math.round(year.detail.armed / year.detail.nominalProduction * 100));
});

test('選択年の地図は実際の所有国と占領国を保存し、通常モードの統計と報告の閲覧権限を維持する', async () => {
  const worker = await open();
  worker.inspect("world.military.territory.get('paris').controllerId = 'at'");
  assert.deepEqual(mapParis(stats(worker, { map: true, at: start })), ['paris','fr','fr']);
  const current = stats(worker, { map: true, metric: 'debt', focus: 'gb' });
  assert.deepEqual(mapParis(current), ['paris','fr','at']);
  assert.equal(current.rows.find(row => row.id === 'gb').value, null);
  assert.match(report(worker, 'economy', { focus: 'gb' }).error, /自国または観戦/);
  assert.deepEqual(report(worker, 'economy', { focus: 'gb' }).sections, []);
  const spectator = await open('spectator');
  play(spectator, 1);
  assert.ok(report(spectator, 'monthly', { focus: 'gb' }).sections.length);
});

test('戦争終結報告が実際の講和・条項に基づき、存在しない戦争を表示しない', async () => {
  const worker = await open();
  assert.match(report(worker, 'peace').error, /署名済み/);
  assert.ok(worker.command({ type: 'world-diplomatic-order', action: 'war', countryId: 'at' }, 'world-diplomatic-result').result.title);
  const signature = worker.inspect(`(() => {
    const pair = bilateral(world,'fr','at');
    world.nations.states.at.fatigue = 97;
    return concludeCongress(world,'fr',{ warId:pair.war.id, opponent:'at', clauses:[] });
  })()`);
  assert.ok(signature.title, signature.error);
  assert.equal(rowValue(report(worker, 'peace'), '講和条約'), '白紙講和');
  assert.equal(rowValue(report(worker, 'diplomacy'), '署名した講和'), 1);
});

test('終局評価は国家ごとの配点で算出し、州数が同じでも首都占領で下がる', async () => {
  const worker = await open('spectator');
  play(worker, 1);
  const evaluation = worker.inspect(`(() => {
    const start = captureWorldIndicators(world);
    const before = campaignAssessment(world,'fr',start);
    const gb = campaignAssessment(world,'gb',start);
    world.military.territory.get('paris').controllerId = 'at';
    const occupied = captureWorldIndicators(world);
    const after = campaignAssessment(world,'fr',occupied);
    return { before, gb, after, original: start.fr.territory, occupied: occupied.fr.territory };
  })()`);
  const { before, gb, after, original, occupied } = evaluation;
  assert.equal(original, occupied);
  const weights = result => result.factors.reduce((sum, row) => sum + (row.weight ?? 0), 0);
  assert.ok(Math.abs(weights(before) - 100) < 1e-6);
  assert.ok(Math.abs(weights(gb) - 100) < 1e-6);
  assert.ok(before.factors.find(row => row.key === 'politics').points > gb.factors.find(row => row.key === 'politics').points);
  assert.ok(after.factors.find(row => row.key === 'territory').score < before.factors.find(row => row.key === 'territory').score);
  assert.ok(after.score < before.score);
  assert.match(report(worker, 'final').error, /最終日/);
});

test('旧v28の統計と領土を引き継ぎ、詳細記録は復帰後の決済から積算する', { skip: !phase25 }, async () => {
  const old = await open('direct', undefined, phase25);
  const prior = play(old, 18);
  assert.equal(prior.version, 28);
  const upgraded = await open('direct', prior);
  assert.equal(upgraded.ready.restored, true);
  assert.equal(upgraded.snapshot().version, 29);
  assert.equal(stats(upgraded, { map: true, at: start }).map, null);
  assert.deepEqual(mapParis(stats(upgraded, { map: true })), ['paris','fr','fr']);
  assert.match(report(upgraded, 'monthly').error, /決済の記録/);
  const newSave = play(upgraded, 3);
  assert.equal(newSave.nationals.fr.monthlyFinance[0].days, 3);
  assert.equal(newSave.nationals.fr.annualEconomy[1789].days, 21);
  assert.equal(newSave.nationals.fr.annualEconomy[1789].detail.days, 3);
  assert.equal(newSave.nationals.fr.annualEconomy[1789].detail.harvest, rowValue(report(upgraded, 'economy'), '穀物生産'));
});
