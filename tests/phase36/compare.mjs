import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { loadArtifact, openWorker } from '../support/worker-harness.mjs';

const [basePath, nextPath, out] = process.argv.slice(2);
assert.ok(basePath && nextPath && out, 'Usage: node tests/phase36/compare.mjs <baseline> <candidate> <output>');
const seed = 1790;

async function findings(artifact) {
  const open = actor => openWorker(artifact, { mode: 'grand-' + actor, atlas: 'expanded', control: 'direct', seed });
  const trade = await open('gb');
  const start = trade.command({ type: 'world-diplomatic-order', action: 'war', countryId: 'fr', aim: { kind: 'commerce' } }, 'world-diplomatic-result').result;
  assert.ok(start.title, start.error);
  const seaTerms = trade.inspect(`(() => {
    const pair=bilateral(world,'gb','fr');
    pair.war.since -= 420*24*HOUR_MS;
    pair.war.navalLosses={gb:0,fr:2};
    world.nations.states.fr.fatigue=72;
    world.nations.states.gb.fatigue=30;
    const plan=planWarSettlement(world,conferenceForPair(pair),'gb',true);
    return plan ? { clauses:plan.order.clauses,reason:plan.reason } : null;
  })()`);

  const treaty = await open('fr');
  treaty.inspect(`(() => {
    const now=Date.UTC(1792,3,20);
    world.time.timestamp=now;
    world.relations.day=worldDay(now);
    world.nations.states.fr.regime='constitutional';
    world.nations.states.fr.government.legitimacy=65;
    world.history.events.estates={country:'fr',choice:'assembly',opened:Date.UTC(1789,4,5),expires:Date.UTC(1789,5,1)};
    for (const id of ['at','pr']) {
      const pair=bilateral(world,'fr',id);
      pair.opinion=-32;
      pair.nonAggressionUntil=world.relations.day+500;
    }
    advanceHistory(world);
  })()`);
  const response = treaty.command({ type: 'strategy-event', id: 'war1792', choice: 'declare' }, 'strategy-result').result;
  const after = treaty.snapshot();
  const historyWar = { applied: after.history.events.war1792.choice, error: response.error,
    activeWars: Object.values(after.relations.pairs).filter(pair => pair.war?.attacker === 'fr').length };

  const deployments = await open('fr');
  const rearMarch = deployments.inspect(`(() => {
    world.time.timestamp=Date.UTC(1796,2,2);
    world.history.people.napoleon=newNapoleonCareer(world.time.timestamp);
    world.military.generals.set('napoleon',world.politics.rules.branches.napoleon);
    applyRelationCommand(world,'fr',{type:'war',target:'at'});
    const army=world.military.troops.get('reserve');
    army.generalId='napoleon';
    army.order={kind:'march'};
    advanceBonaparteCareer(world);
    return {position:army.provinceId, fieldDays:world.history.people.napoleon.fieldDays};
  })()`);
  return { worker: artifact.workerSha256, seaTerms, historyWar, rearMarch };
}

const baseline = await findings(await loadArtifact(basePath));
const candidate = await findings(await loadArtifact(nextPath));
assert.deepEqual(baseline.seaTerms?.clauses, []);
assert.ok(candidate.seaTerms?.clauses.some(row => row.kind === 'commerce' && row.to === 'gb'));
assert.equal(baseline.historyWar.applied, 'declare');
assert.equal(baseline.historyWar.activeWars, 0);
assert.equal(candidate.historyWar.applied, null);
assert.ok(candidate.historyWar.error);
assert.equal(baseline.rearMarch.fieldDays, 1);
assert.equal(candidate.rearMarch.fieldDays, 0);
await writeFile(out, JSON.stringify({ seed, baseline, candidate }, null, 2) + '\n');
console.log('3/3 paired controls passed');
