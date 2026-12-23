import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { loadArtifact, sha256 } from '../support/worker-harness.mjs';

const [workspace, output, release] = process.argv.slice(2);
assert.ok(workspace && output && release, 'Pass the audit workspace, output directory and release HTML');
await mkdir(output,{recursive:true});
const previous = new URL('../../docs/audit/phase38/',import.meta.url);
const json = async file => JSON.parse(await readFile(file));
const uncompress = async file => JSON.parse(gunzipSync(await readFile(file)));
const compress = async (file, data) => writeFile(join(output,file),gzipSync(data,{level:9}));
const outcomeKeys = ['wars','peace','white','goals','territorialChanges','civilWars','bankruptcies','recoveries'];
const metrics = result => Object.fromEntries(outcomeKeys.map(key=>[key,result[key]]));
const elapsed = data => ({
  seconds:data.seconds, batchP95ms:data.batchP95ms, maxRssKiB:data.maxRssKiB, maxSaveBytes:data.maxSaveBytes,
});

const build = await loadArtifact(release);
const opening = await json(join(workspace,'openings.json'));
const campaigns = await json(join(workspace,'release-long.json'));
assert.equal(opening.candidateWorker,build.workerSha256);
assert.equal(campaigns.candidateWorker,build.workerSha256);
assert.deepEqual(opening.errors,[]);
assert.deepEqual(campaigns.errors,[]);
assert.equal(opening.completedSeeds,10);
assert.equal(campaigns.completeCampaigns,2);

const oldOpening = await uncompress(new URL('opening-results.json.gz',previous));
const openingSummary = opening.runs.map(row => {
  const old = oldOpening.runs.find(item=>item.seed === row.seed);
  for(const key of ['nation','ai','control','difficulty','hours']) assert.equal(old[key],row[key]);
  return { seed:row.seed, nation:row.nation, ai:row.ai, difficulty:row.difficulty, control:row.control,
    hours:row.hours, finalSaveEqual:row.after.save===old.after.save, before:metrics(old.after), after:metrics(row.after) };
});

const campaignSummary = [];
for (const row of campaigns.runs) {
  const key = [campaigns.candidateWorker,row.seed,row.nation,row.ai,row.control,row.difficulty,row.hours,'none'].join('-');
  const raw = await readFile(join(workspace,'release-long',key+'.json'));
  const data = JSON.parse(raw);
  const archive = `campaign-${row.seed}-${row.nation}.json.gz`;
  const before = await uncompress(new URL(archive,previous));
  for (const field of ['seed','observed','ai','control','difficulty','hours','atlas','fixedObserver','provinces']) {
    assert.equal(data[field],before[field],row.seed+' '+field);
  }
  assert.equal(data.workerSha256,build.workerSha256);
  assert.equal(data.complete,true);
  assert.equal(data.hours,236639);
  assert.equal(data.years.length,27);
  await compress(archive,raw);
  campaignSummary.push({
    seed:row.seed, nation:row.nation, ai:row.ai, difficulty:row.difficulty, control:row.control, archive,
    annualEqual:sha256(JSON.stringify(data.years))===sha256(JSON.stringify(before.years)),
    finalSaveEqual:data.snapshotSha256===before.snapshotSha256,
    beforeSave:before.snapshotSha256, afterSave:data.snapshotSha256,
    before:metrics(before.metrics), after:metrics(data.metrics),
    focusCompletionsBefore:before.timeline.filter(event=>event.kind === 'focus-completed').length,
    focusCompletionsAfter:data.timeline.filter(event=>event.kind === 'focus-completed').length,
    previousExecution:elapsed(before), finalExecution:elapsed(data),
  });
}
const report = {
  baselineCommit:'5da1c2f72b1c2e3fa0810fd7b59b968ebef29792', baselineWorker:oldOpening.candidateWorker,
  releaseHtml:build.htmlSha256, releaseWorker:build.workerSha256, environment:campaigns.environment,
  opening:openingSummary, campaigns:campaignSummary,
};
await writeFile(join(output,'comparison.json'),JSON.stringify(report,null,2)+'\n');
await compress('opening-results.json.gz',JSON.stringify(opening));
console.log(openingSummary.length,'opening pairs;',campaignSummary.length,'full-campaign pairs');
