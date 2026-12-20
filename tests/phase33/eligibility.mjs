import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { loadArtifact, openWorker } from '../support/worker-harness.mjs';

const [html, output] = process.argv.slice(2);
assert.ok(html && output, 'Usage: node tests/phase33/eligibility.mjs <published HTML> <result JSON>');
const artifact = await loadArtifact(html);
const seed = 1790;
const countries = ['fr', 'gb', 'es', 'at', 'pr', 'ru', 'pt', 'nl', 'pl'];
const profile = [];
for (const country of countries) {
  const game = await openWorker(artifact, { mode: 'grand-' + country, control: 'direct', seed, atlas: 'expanded' });
  const laws = game.inspect(`(() => {
    const actor = world.military.playerCountryId;
    const voters = politicalParties(world);
    return [...world.statuteCatalogue.keys()].map(law => {
      const quote = quoteStatuteOrder(world, actor, { action: 'file', law }, voters);
      return { law, admissible: !quote.error, likelyPass: !quote.ballot.error, condition: quote.error, ballot: quote.ballot.error };
    });
  })()`);
  assert.equal(laws.length, 70);
  profile.push({ country, laws });
}
const admitted = new Set(profile.flatMap(row => row.laws.filter(law => law.admissible).map(law => law.law)));
const qualified = new Set(profile.flatMap(row => row.laws.filter(law => law.admissible && law.likelyPass).map(law => law.law)));
const summary = { filingAtOpening: admitted.size, qualifyingDivisionAtOpening: qualified.size };
await writeFile(output, JSON.stringify({ worker: artifact.workerSha256, year: 1789, seed, summary, profile }, null, 2) + '\n');
console.log(summary);
