import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { majorCountries } from '../phase28/metrics.mjs';

async function readCampaign(path) {
  const file = await readFile(path);
  const run = JSON.parse(path.endsWith('.gz') ? gunzipSync(file) : file);
  assert.equal(run.hours, 236639, 'Use complete campaigns for the comparison');
  return run;
}

function summarize(run) {
  const last = run.years.at(-1);
  const { count, white, purposesAttained, changed, terms } = last.settlementSummary;
  const appointment = last.history.napoleon;
  const countries = Object.fromEntries(majorCountries.map(id => {
    const country = last.countries[id];
    if (!country) return [id, null];
    const { population, treasury, debt, defaults, soldiers, territory, regime, government } = country;
    return [id, { population, treasury, debt, defaults, soldiers, territory, regime, government,
      technologies: Object.keys(country.research ?? {}).length, adoptionProvinces: country.technology?.operating ?? null }];
  }));
  return {
    ai: run.ai, seed: run.seed, control: run.control, difficulty: run.difficulty ?? 'standard',
    strategy: run.strategyAgent ?? null, workerSha256: run.workerSha256, hours: run.hours,
    seconds: run.seconds, batchP95ms: run.batchP95ms, maxRssKiB: run.maxRssKiB ?? null, maxSaveBytes: run.maxSaveBytes,
    wars: last.counts.war ?? 0, peace: count, white, rate: count ? white / count : null,
    purposesAttained, territoryChanged: changed.length, terms, civilWars: last.domestic.warsStarted,
    appointment: appointment?.choice ?? null,
    appointmentAt: appointment?.resolvedAt === undefined ? null : new Date(appointment.resolvedAt).toISOString().slice(0, 10),
    fieldDays: last.career?.fieldDays ?? null, victories: last.career?.victories ?? null,
    occupations: Object.keys(last.career?.occupations ?? {}).length, empire: last.history.empire?.choice === 'empire',
    countries,
  };
}

const [baselineHistorical, candidateHistorical, baselineAdaptive, candidateAdaptive, ...interventions] = process.argv.slice(2);
assert.ok(baselineHistorical && candidateHistorical && baselineAdaptive && candidateAdaptive,
  'Supply baseline and candidate in historical and adaptive mode, followed by any intervention runs');
const pairs = [[baselineHistorical, candidateHistorical], [baselineAdaptive, candidateAdaptive]];
const comparisons = await Promise.all(pairs.map(async ([oldPath, newPath]) => {
  const [baseline, candidate] = await Promise.all([readCampaign(oldPath), readCampaign(newPath)]);
  for (const field of ['ai', 'seed', 'control', 'atlas', 'observed']) assert.equal(candidate[field], baseline[field], field);
  return { baseline: summarize(baseline), candidate: summarize(candidate) };
}));
console.log(JSON.stringify({ comparisons, interventions: await Promise.all(interventions.map(async path => summarize(await readCampaign(path)))) }, null, 2));
