import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { loadArtifact, sha256 } from '../support/worker-harness.mjs';

const [work, output] = process.argv.slice(2);
assert.ok(work && output, 'Pass the audit workspace and output directory.');
await mkdir(output, { recursive: true });
const read = name => readFile(join(work, name));
const readJson = async name => JSON.parse(await read(name));
const compressed = async (input, name) => writeFile(join(output, name + '.json.gz'), gzipSync(await read(input), { level: 9 }));
const campaigns = await readJson('campaigns.json');
const releaseCampaigns = await readJson('release-campaigns.json');
const opening = await readJson('opening-release.json');
const preliminary = await loadArtifact(join(work, 'final.html'));
const release = await loadArtifact(join(work, 'release.html'));
const migration = '  // Older releases built shorter keys. Keep the pending order and its approval ID.\n' +
  '  for (const row of saved.pending) row.key = governanceOrderKey(row.actor, row.proposal.order);\n';
assert.ok(release.source.replace(migration, '') === preliminary.source, 'Only approval restoration changed between builds');
const cases = JSON.parse(await readFile(new URL('./campaigns.json', import.meta.url)));
const previous = new Map([[1790, 'historical'], [1791, 'adaptive'], [1792, 'austrian'], [1793, 'british']]);
assert.equal(campaigns.errors.length, 0);
assert.equal(campaigns.completeCampaigns, cases.length);
assert.equal(campaigns.candidateWorker, preliminary.workerSha256);
assert.equal(opening.candidateWorker, release.workerSha256);
assert.equal(releaseCampaigns.candidateWorker, release.workerSha256);
assert.equal(releaseCampaigns.errors.length, 0);
assert.equal(releaseCampaigns.completeCampaigns, 2);
assert.equal(opening.identical, 100);
assert.equal(opening.compared, opening.identical);
const runs = [];
for (const row of campaigns.runs) {
  const file = [campaigns.candidateWorker, row.seed, row.nation, row.ai, row.control, row.difficulty, row.hours, row.agent ?? 'none'].join('-');
  const path = join('campaign-work', file + '.json');
  const data = await readJson(path);
  const savedAs = `campaign-${row.seed}-${row.nation}`;
  const nationalAnnualSha256 = sha256(JSON.stringify(data.years));
  assert.equal(data.hours, 236639);
  assert.equal(data.provinces, 435);
  assert.equal(data.years.length, 27);
  await compressed(path, savedAs);
  let comparison;
  if (previous.has(row.seed)) {
    const label = previous.get(row.seed);
    const blob = await readFile(new URL(`../../docs/audit/phase36-${label}-${row.seed}.json.gz`, import.meta.url));
    const before = JSON.parse(gunzipSync(blob));
    assert.equal(before.workerSha256, opening.baselineWorker);
    for (const key of ['seed', 'observed', 'ai', 'control', 'difficulty', 'strategyAgent', 'hours', 'atlas', 'fixedObserver']) {
      assert.equal(data[key], before[key], row.seed + ' ' + key);
    }
    comparison = {
      finalSaveEqual: data.snapshotSha256 === before.snapshotSha256,
      annualEqual: nationalAnnualSha256 === sha256(JSON.stringify(before.years)),
    };
  }
  const { wars, peace, white, goals, territorialChanges, civilWars, bankruptcies, recoveries, interventions } = data.metrics;
  const whiteWithoutBattle = data.settlements.filter(row => !row.clauses.length &&
    Object.values(row.field).every(side => side.victories + side.defeats === 0) &&
    Object.values(row.navalLosses ?? {}).every(loss => !loss)).length;
  runs.push({ seed: row.seed, nation: row.nation, ai: row.ai, difficulty: row.difficulty, control: row.control, strategy: row.agent,
    archive: savedAs + '.json.gz', comparison, snapshotSha256: data.snapshotSha256, nationalAnnualSha256,
    wars, peace, white, whiteWithoutBattle, goals, territorialChanges, civilWars, bankruptcies, recoveries, interventions,
    empire: data.years.at(-1).history.empire?.choice ?? null,
    formations: Object.keys(data.statehood.formations ?? {}),
    seconds: data.seconds, batchP95ms: data.batchP95ms, maxRssKiB: data.maxRssKiB, maxSaveBytes: data.maxSaveBytes,
  });
}
const releaseRepeat = [];
for (const row of releaseCampaigns.runs) {
  const earlier = runs.find(item => item.seed === row.seed && item.nation === row.nation && item.control === row.control);
  assert.ok(earlier?.comparison?.finalSaveEqual && earlier.comparison.annualEqual);
  const file = [releaseCampaigns.candidateWorker, row.seed, row.nation, row.ai, row.control, row.difficulty, row.hours, row.agent ?? 'none'].join('-');
  const path = join('campaign-work', file + '.json');
  const data = await readJson(path);
  assert.equal(data.hours, 236639);
  assert.equal(data.provinces, 435);
  assert.equal(data.years.length, 27);
  assert.equal(data.snapshotSha256, earlier.snapshotSha256, row.seed + ' final save');
  assert.equal(sha256(JSON.stringify(data.years)), earlier.nationalAnnualSha256, row.seed + ' annual records');
  const savedAs = `release-${row.seed}-${row.nation}`;
  await compressed(path, savedAs);
  releaseRepeat.push({ seed: row.seed, ai: row.ai, control: row.control, archive: savedAs + '.json.gz',
    finalSaveEqual: true, annualEqual: true });
}
const comparison = {
  baselineCommit: '0fd1f85f7c4662814e4f014308e75d522f8bab2c',
  baselineWorker: opening.baselineWorker, campaignWorker: campaigns.candidateWorker, releasedWorker: release.workerSha256,
  opening: { seeds: opening.seeds, hours: 720, totalExecutions: opening.compared * 2, equalFinalSaves: opening.identical },
  runs, releaseRepeat, releaseDelta: 'saved delegation approval keys are rebuilt during restore',
};
await writeFile(join(output, 'comparison.json'), JSON.stringify(comparison, null, 2) + '\n');
await compressed('opening-release.json', 'opening-matrix');
await compressed('campaigns.json', 'campaign-matrix');
assert.equal(runs.filter(row => row.comparison?.finalSaveEqual && row.comparison?.annualEqual).length, previous.size);
console.log(runs.length, 'full campaigns;', previous.size, 'exact baseline comparisons;',
  releaseRepeat.length, 'release repeats;', opening.identical, 'matched release openings');
