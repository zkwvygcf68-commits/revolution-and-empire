import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { loadArtifact, openWorker } from '../support/worker-harness.mjs';

const [html, output, ...requested] = process.argv.slice(2);
assert.ok(html && output, 'Usage: node tests/phase34/eligibility.mjs <published HTML> <result JSON> [countries...]');
const artifact = await loadArtifact(html);
const seed = 1790;
const profile = [];
for (const actor of requested.length ? requested : ['fr','gb','at','pr']) {
  const game = await openWorker(artifact,{ mode:'grand-'+actor,control:'direct',seed,atlas:'expanded' });
  const rows=game.inspect(`(() => {
    const actor=world.military.playerCountryId;
    return [...world.focusCatalogues.get(actor).values()].map(node=>{
      const quote=quoteNationalFocus(world,actor,{action:'start',id:node.id});
      return { id:node.id, name:node.name, category:node.category, type:node.command.type,
        route:node.route, parents:node.parents, openingError:quote.error, cost:quote.cost };
    });
  })()`);
  const available=rows.filter(row=>!row.openingError).length;
  assert.ok(available>0);
  const byType=Object.fromEntries([...new Set(rows.map(row=>row.type))].map(type=>[type,rows.filter(row=>row.type===type).length]));
  const council=game.inspect(`(() => {
    const actor=world.military.playerCountryId;
    return [...(world.nationalCouncilRules?.get(actor)?.motions.keys() ?? [])].map(action=>({ action,
      ...quoteNationalCouncil(world,actor,{ action }) }));
  })()`);
  profile.push({ actor,total:rows.length,available,byType,rows,council });
}
const summary=profile.map(({actor,total,available})=>({actor,total,available}));
await writeFile(output,JSON.stringify({worker:artifact.workerSha256,seed,summary,profile},null,2)+'\n');
console.log(summary);
