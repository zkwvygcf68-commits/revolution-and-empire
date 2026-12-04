import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { runBaseline } from '../phase0/simulate.mjs';
import { defaultArtifact, loadArtifact, openWorker } from '../support/worker-harness.mjs';

const countries = {
  fr: ['paris', 'at', 'es'], gb: ['london', 'fr', 'es'], es: ['madrid', 'fr', 'pt'],
  at: ['vienna', 'ot', 'pr'], pr: ['berlin', 'pl', 'at'], ru: ['st-petersburg', 'ot', 'dk'],
  pt: ['lisbon', 'es', 'nl'], nl: ['amsterdam', 'fr', 'gb'], pl: ['warsaw', 'ru', 'at'],
};
const modes = ['historical', 'adaptive'];
const policies = ['economy', 'military', 'diplomacy'];
const response = (type, fields, resultType) => ({ command: { type, ...fields }, response: resultType });
const diplomacy = (action, countryId) => response('world-diplomatic-order', { action, countryId }, 'world-diplomatic-result');
const research = (action, fields) => response('strategy-development', { action, ...fields }, 'strategy-result');

function openingOrders(country, policy) {
  const [provinceId, rival, partner] = countries[country];
  switch (policy) {
    case 'economy':
      return [
        response('quality-config', { difficulty: 'assisted', autoResearch: true }, 'quality-result'),
        research('research', { id: 'rotation' }), research('fund', { enabled: true }),
        response('start-construction', { provinceId, projectType: 'academy' }, 'construction-result'),
      ];
    case 'military':
      return [
        response('quality-config', { difficulty: 'veteran' }, 'quality-result'),
        response('issue-formation', { action: 'raise', provinceId, amount: 600 }, 'formation-result'),
        diplomacy('war', rival),
      ];
    case 'diplomacy':
      return [
        diplomacy('improve', partner), diplomacy('access', partner), diplomacy('guarantee', partner),
      ];
    default:
      throw Error('Unknown audit policy');
  }
}

const { values } = parseArgs({ options: {
  artifact: { type: 'string' }, seed: { type: 'string', default: '1790' }, jobs: { type: 'string', default: '2' },
  out: { type: 'string' }, preflight: { type: 'boolean' }, 'all-profiles': { type: 'boolean' }, run: { type: 'string' },
}, strict: true });
const artifactPath = values.artifact ?? defaultArtifact.pathname;
const seed = Number(values.seed);
assert.ok(Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff);

if (values.preflight) {
  const artifact = await loadArtifact(artifactPath);
  for (const country of Object.keys(countries)) for (const policy of policies) {
    const session = await openWorker(artifact, { mode: 'grand-' + country, seed });
    for (const order of openingOrders(country, policy)) {
      const { result } = session.command(order.command, order.response);
      assert.ok(!result.error, country + ' ' + policy + ' ' + order.command.type + ' ' + result.error);
    }
  }
  console.log('Validated all 27 country/policy openings.');
} else if (values.run) {
  const [country, ai, policy] = values.run.split(':');
  const orders = openingOrders(country, policy);
  const result = await runBaseline(await loadArtifact(artifactPath), country, ai, seed, orders);
  process.send({ policy, orders, ...result });
} else {
  const limit = Number(values.jobs);
  assert.ok(Number.isSafeInteger(limit) && limit > 0);
  assert.ok(values.out, 'Set an audit output file with --out.');
  const work = Object.keys(countries).flatMap((country, index) => modes.flatMap((ai, mode) =>
    (values['all-profiles'] ? policies : [policies[(index + mode) % policies.length]])
      .map(policy => [country, ai, policy])));
  const directory = await mkdtemp(join(tmpdir(), 'revolution-phase8-'));
  const candidate = join(directory, 'index.html');
  try {
    await copyFile(artifactPath, candidate);
    const { workerSha256, htmlSha256 } = await loadArtifact(candidate);
    const results = [];
    let next = 0;
    const statuses = await Promise.allSettled(Array.from({ length: Math.min(limit, work.length) }, async () => {
      while (next < work.length) {
        const index = next++;
        const [country, ai, policy] = work[index];
        results[index] = await new Promise((resolve, reject) => {
          const child = fork(new URL(import.meta.url), ['--run', work[index].join(':'), '--seed', values.seed, '--artifact', candidate]);
          child.once('message', resolve);
          child.once('error', reject);
          child.once('exit', code => {
            if (code !== 0) reject(Error(`Campaign audit failed ${country} ${ai} ${policy}`));
          });
        });
        console.error(`${country} ${ai} ${policy} ${results[index].hours}h`);
      }
    }));
    const failure = statuses.find(status => status.status === 'rejected');
    if (failure) throw failure.reason;
    await writeFile(values.out, JSON.stringify({ seed, workerSha256, htmlSha256, results }, null, 2) + '\n');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
