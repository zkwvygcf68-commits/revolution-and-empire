import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { defaultArtifact, loadArtifact } from '../support/worker-harness.mjs';
import { distribution, majorCountries } from './metrics.mjs';

const { values } = parseArgs({ options: {
  baseline: { type: 'string' }, candidate: { type: 'string' },
  work: { type: 'string' }, out: { type: 'string' },
  mode: { type: 'string', default: 'opening' }, count: { type: 'string' },
  start: { type: 'string', default: '28000' }, hours: { type: 'string' },
  scenarios: { type: 'string' },
  jobs: { type: 'string', default: '2' }, 'candidate-only': { type: 'boolean', default: false },
} });
assert.ok(values.work && values.out && (values.baseline || values['candidate-only']),
  '--work, --out and either --baseline or --candidate-only are required');
const jobs = Number(values.jobs);
const start = Number(values.start);
assert.ok(Number.isInteger(jobs) && jobs >= 1 && jobs <= 16);
assert.ok(Number.isSafeInteger(start) && start >= 0);
const work = resolve(values.work);
await mkdir(work, { recursive: true });
const targetPath = values.candidate ? resolve(values.candidate) : fileURLToPath(defaultArtifact);
const basePath = values.baseline && resolve(values.baseline);
const target = await loadArtifact(targetPath);
const base = basePath && await loadArtifact(basePath);

function scenario(index, override = {}) {
  return {
    seed: start + index, nation: majorCountries[index % majorCountries.length],
    ai: ['historical', 'adaptive'][Math.floor(index / 4) % 2],
    difficulty: ['standard', 'assisted', 'veteran'][Math.floor(index / 9) % 3],
    control: ['spectator', 'delegated', 'partial', 'direct'][index % 4],
    ...override,
  };
}
const agentCountries = [
  ['growth', 'gb'], ['solvency', 'pt'], ['conquest', 'fr'], ['maritime', 'gb'], ['balance', 'at'],
  ['colonies', 'es'], ['reform', 'pl'], ['stability', 'nl'], ['historical', 'fr'], ['crisis', 'ru'],
];
function agentScenarios(automated) {
  return agentCountries.map(([agent, nation], i) => scenario(i, {
    nation, agent: automated ? agent : undefined, hours: Number(values.hours ?? 4320),
    control: 'direct', ai: i % 2 ? 'adaptive' : 'historical',
  }));
}
function campaignScenarios() {
  const opening = [
    ['historical', 'spectator', 'fr'], ['adaptive', 'spectator', 'gb'], ['historical', 'delegated', 'es'],
    ['adaptive', 'partial', 'pt'], ['adaptive', 'direct', 'pl'], ['historical', 'direct', 'fr', 'historical'],
  ];
  const size = Number(values.count ?? opening.length);
  assert.ok(Number.isSafeInteger(size) && size >= 1 && size <= 1000 && start + size <= 0xffffffff);
  return Array.from({ length: size }, (_, i) => {
    const sample = opening[i];
    if (!sample) return scenario(i, { hours: 236639 });
    const [ai, control, nation, agent] = sample;
    return scenario(i, { ai, control, nation, agent, hours: 236639 });
  });
}
const cases = {
  opening: () => {
    const size = Number(values.count ?? 100);
    assert.ok(Number.isSafeInteger(size) && size >= 1 && size <= 1000 && start + size <= 0xffffffff);
    return Array.from({ length: size }, (_, i) => scenario(i, { hours: Number(values.hours ?? 720) }));
  },
  agents: () => agentScenarios(true),
  idle: () => agentScenarios(false),
  campaign: campaignScenarios,
  custom: async () => JSON.parse(await readFile(resolve(values.scenarios), 'utf8')),
}[values.mode];
assert.ok(cases && (values.mode !== 'custom' || values.scenarios),
  'Use --mode opening, agents, idle, campaign or custom. Custom requires --scenarios.');
const scenarios = await cases();
assert.ok(scenarios.length && scenarios.every(row => Number.isSafeInteger(row.hours) && row.hours > 0 && row.hours <= 236639));
const reports = new Array(scenarios.length);

function readRun(path) {
  return readFile(path, 'utf8').then(JSON.parse, error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
}

async function run(row, artifactPath, artifact) {
  const key = [artifact.workerSha256, row.seed, row.nation, row.ai, row.control, row.difficulty, row.hours, row.agent ?? 'none'].join('-');
  const output = join(work, key + '.json');
  let data = await readRun(output);
  if (!data) {
    const partial = output + '.' + process.pid + '.partial';
    const argv = ['tests/phase9/simulate.mjs', '--metrics', '--out', partial, '--artifact', artifactPath,
      '--seed', String(row.seed), '--nation', row.nation, '--ai', row.ai, '--control', row.control,
      '--difficulty', row.difficulty, '--hours', String(row.hours)];
    if (row.agent) argv.push('--strategy-agent', row.agent);
    await new Promise((done, reject) => {
      const child = spawn(process.execPath, argv, { stdio: ['ignore', 'ignore', 'pipe'] });
      let diagnostics = '';
      child.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-16000); });
      child.once('error', reject);
      child.once('close', (code, signal) => {
        if (code === 0) done();
        else reject(Error(key + ' failed (' + (signal ?? code) + ')\n' + diagnostics));
      });
    });
    await rename(partial, output);
    data = await readRun(output);
  }
  const { seed, ai, control, observed, difficulty, complete, requestedHours, workerSha256, metrics } = data;
  assert.equal(seed, row.seed);
  assert.equal(ai, row.ai);
  assert.equal(control, row.control);
  assert.equal(observed, row.nation);
  assert.equal(difficulty, row.difficulty);
  assert.equal(requestedHours, row.hours);
  assert.equal(workerSha256, artifact.workerSha256);
  assert.equal(complete, row.hours === 236639);
  assert.ok(metrics && data.hours >= row.hours);
  assert.equal(data.strategyAgent, row.agent);
  const historical = Object.fromEntries(Object.entries(data.years.at(-1).history).map(([id, event]) =>
    [id, { choice: event.choice ?? null, expired: Boolean(event.expired) }]));
  return {
    hours: data.hours, complete, seconds: data.seconds, batchP95ms: data.batchP95ms, maxRssKiB: data.maxRssKiB,
    maxSaveBytes: data.maxSaveBytes, save: data.snapshotSha256, outcomes: data.outcome, ...metrics, historical,
    ...(row.agent ? { decisions: data.interventions } : {}),
  };
}

const indicators = ['wars', 'peace', 'white', 'goals', 'whitePeaceRate', 'aimRate', 'openWars', 'territorialChanges',
  'foundations', 'dissolutions', 'alliances', 'containment', 'civilWars', 'civilRecurrenceRate', 'bankruptcies',
  'recoveryRate', 'foodDeficitDays', 'historicalOpened', 'historicalResolved', 'policies',
  'seconds', 'batchP95ms', 'maxRssKiB', 'maxSaveBytes'];
function summarize(rows, side) {
  const samples = rows.flatMap(row => row[side] ? [row[side]] : []);
  if (!samples.length) return undefined;
  const nationalIndicators = ['treasury', 'debt', 'defaults', 'population', 'populationChange', 'foodDeficitDays',
    'life', 'annualOutput', 'outputPerDayGrowth', 'technology', 'territory', 'civilWars'];
  const events = new Map();
  for (const sample of samples) for (const [id, outcome] of Object.entries(sample.historical)) {
    const entry = events.get(id) ?? { opened: 0, choices: {}, expired: 0 };
    events.set(id, entry);
    entry.opened++;
    if (outcome.choice) entry.choices[outcome.choice] = (entry.choices[outcome.choice] ?? 0) + 1;
    if (outcome.expired) entry.expired++;
  }
  const history = Object.fromEntries([...events].map(([id, row]) => [id, { ...row,
    openingRate: row.opened / samples.length,
    choiceRate: Object.values(row.choices).reduce((total, n) => total + n, 0) / row.opened,
  }]));
  return {
    samples: samples.length,
    ...Object.fromEntries(indicators.map(key => [key, distribution(samples.map(row => row[key]))])),
    warDuration: distribution(samples.flatMap(row => row.warDays)), history,
    nations: Object.fromEntries(majorCountries.map(id => [id, Object.fromEntries(nationalIndicators.map(key =>
      [key, distribution(samples.map(row => row.nations[id]?.[key]))]))])),
  };
}

let next = 0;
let completed = 0;
const errors = [];
// Each child runs a single Worker. Reusing previous output makes an interrupted run resumable.
await Promise.all(Array.from({ length: jobs }, async () => {
  while (next < scenarios.length) {
    const index = next++;
    const row = scenarios[index];
    try {
      const before = base && !values['candidate-only'] ? await run(row, basePath, base) : undefined;
      const after = await run(row, targetPath, target);
      reports[index] = { ...row, before, after, sameWorld: before ? before.save === after.save : undefined };
      if (++completed % 10 === 0 || completed === scenarios.length) console.error(completed + '/' + scenarios.length + ' complete');
    } catch (error) {
      errors.push({ ...row, error: error.message });
      console.error(row.seed, error.message);
    }
  }
}));
const runs = reports.filter(Boolean);
const groups = Object.fromEntries(['historical', 'adaptive'].map(ai => {
  const selected = runs.filter(row => row.ai === ai);
  return [ai, { before: summarize(selected, 'before'), after: summarize(selected, 'after') }];
}));
const result = {
  environment: { node: process.version, platform: process.platform, architecture: process.arch, concurrentWorkers: jobs },
  plan: values.mode, seeds: scenarios.length, completedSeeds: runs.length, completeCampaigns: runs.filter(row => row.after.complete).length,
  baselineWorker: base?.workerSha256, candidateWorker: target.workerSha256,
  compared: runs.filter(row => row.before).length, identical: runs.filter(row => row.sameWorld).length,
  groups, runs, errors,
};
await writeFile(resolve(values.out), JSON.stringify(result, null, 2) + '\n');
console.log(values.mode, runs.length + '/' + scenarios.length, 'successful cases; pairs', result.identical + '/' + result.compared);
if (errors.length || runs.some(row => row.sameWorld === false)) process.exitCode = 1;
