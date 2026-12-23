import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { defaultArtifact, loadArtifact } from '../support/worker-harness.mjs';

const [work, output, release] = process.argv.slice(2);
assert.ok(work && output, 'Pass the matrix workspace and report directory');
await mkdir(output, { recursive:true });
const previous = new URL('../../docs/audit/phase39/', import.meta.url);
const json = async path => JSON.parse(await readFile(path));
const openArchive = async name => JSON.parse(gunzipSync(await readFile(new URL(name, previous))));
const archive = (name, bytes) => writeFile(join(output, name), gzipSync(bytes, { level:9 }));
const metricKeys = ['wars', 'peace', 'white', 'goals', 'territorialChanges', 'civilWars', 'bankruptcies', 'recoveries'];
const metrics = report => Object.fromEntries(metricKeys.map(key => [key, report[key]]));

function legislation(data) {
  const notes = data.timeline.filter(event => event.kind === 'law');
  const counts = {};
  for (const [label, prefix] of Object.entries({
    filed:'法案を提出 ·', enacted:'法律を施行 ·', rejected:'法案が否決・失効 ·',
    assent:'裁可 ·', historical:'歴史上の決定により施行 ·', emergency:'非常権限により施行 ·',
  })) counts[label] = notes.filter(event => event.detail.includes('・' + prefix)).length;
  return counts;
}

function overview(data) {
  const country = data.years.at(-1).countries[data.observed];
  const { treasury, debt, population, soldiers, territory, government, regime } = country;
  return {
    ...metrics(data.metrics), legislation:legislation(data),
    observedCountry:{ treasury, debt, population, soldiers, territory, government, regime }, outcome:data.outcome.kind,
    seconds:data.seconds, batchP95ms:data.batchP95ms, maxRssKiB:data.maxRssKiB, maxSaveBytes:data.maxSaveBytes,
  };
}

const build = await loadArtifact(release ?? defaultArtifact);
const short = await json(join(work, 'opening-results.json'));
const long = await json(join(work, 'campaigns.json'));
for (const matrix of [short, long]) {
  assert.equal(matrix.candidateWorker, build.workerSha256);
  assert.deepEqual(matrix.errors, []);
}
assert.equal(short.completedSeeds, 10);
assert.equal(long.completeCampaigns, 2);
const oldShort = await openArchive('opening-results.json.gz');
const opening = short.runs.map(row => {
  const baseline = oldShort.runs.find(old => old.seed === row.seed);
  const { seed, nation, ai, difficulty, control, hours, after } = row;
  for (const field of ['nation', 'ai', 'difficulty', 'control', 'hours']) assert.equal(baseline[field], row[field]);
  return { seed, nation, ai, difficulty, control, hours, before:metrics(baseline.after), after:metrics(after) };
});
const campaigns = [];
for (const { seed, nation, ai, control, difficulty, hours } of long.runs) {
  const name = `campaign-${seed}-${nation}.json.gz`;
  const key = [long.candidateWorker, seed, nation, ai, control, difficulty, hours, 'none'].join('-');
  const bytes = await readFile(join(work, 'campaigns', key + '.json'));
  const data = JSON.parse(bytes);
  const baseline = await openArchive(name);
  for (const field of ['seed', 'observed', 'ai', 'control', 'difficulty', 'hours', 'atlas', 'fixedObserver', 'provinces']) {
    assert.equal(baseline[field], data[field]);
  }
  assert.equal(data.hours, 236639);
  assert.equal(data.years.length, 27);
  assert.equal(data.complete, true);
  assert.equal(data.workerSha256, build.workerSha256);
  assert.equal(baseline.workerSha256, oldShort.candidateWorker);
  await archive(name, bytes);
  campaigns.push({ seed, nation, ai, control, difficulty, hours, archive:name, before:overview(baseline), after:overview(data) });
}
await archive('opening-results.json.gz', JSON.stringify(short));
const report = { baselineCommit:'f10c8e648b0ce1bedeedca109bcbc4e52f92942c', baselineWorker:oldShort.candidateWorker,
  releaseHtml:build.htmlSha256, releaseWorker:build.workerSha256, environment:long.environment, opening, campaigns };
await writeFile(join(output,'comparison.json'), JSON.stringify(report, null, 2) + '\n');
console.log(opening.length + ' opening pairs and ' + campaigns.length + ' full-campaign pairs');
