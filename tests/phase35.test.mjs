import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact=await loadArtifact();
const day=24*HOUR_MS;
const open=(actor, settings={})=>openWorker(artifact,{ mode:'grand-'+actor, control:'direct', atlas:'expanded',seed:1790,...settings });
const council=(game,action,preview=false)=>game.command({ type:preview ? 'realm-council-preview' : 'realm-council-order',
  council:'national',action },'realm-council-result').result;
const focus=(game,id)=>game.command({ type:'focus-campaign-order',id,action:'start' },'focus-campaign-state').result;
function sign(game,action) {
  const result=council(game,action);
  assert.ok(result.title,result.error);
  return result;
}

test('the ten expanded catalogues contain distinct national branches with live provinces, laws, and institutions',async()=>{
  const game=await open('ot');
  const data=game.inspect(`Object.fromEntries([...world.focusCatalogues].map(([actor,tree])=>[actor,[...tree.values()]]))`);
  const conditions=game.inspect(`Object.fromEntries([...world.statuteCatalogue].map(([id,law])=>[id,law.conditions]))`);
  assert.equal(Object.keys(data).length,10);
  for(const [id,cornerstone] of [['ru','civil-senate'],['es','cadiz-political-rights'],['pt','rio-crown-accounts'],
    ['nl','direct-government-java'],['pl','may-parliament'],['ot','separate-new-army']]) {
    assert.ok(data[id].some(row=>row.id===cornerstone));
    assert.equal(new Set(data[id].map(row=>row.id)).size,data[id].length);
    assert.ok(data[id].filter(row=>row.command.council==='national').length>=6);
    assert.ok(data[id].some(row=>row.route==='alternate' && row.command.type==='institution'));
    assert.ok(data[id].some(row=>row.command.action==='deploy'));
    assert.ok(data[id].some(row=>row.category==='military'));
    assert.ok(data[id].some(row=>row.category==='finance'));
    const nodes=new Map(data[id].map(row=>[row.id,row]));
    for (const row of nodes.values()) {
      assert.ok([...row.parents,...row.any.flat()].every(parent=>nodes.get(parent)?.depth<row.depth));
      if (row.command.type!=='institution') continue;
      const dependencies=new Set();
      const follow=node=>{ for(const parent of node.parents) if(!dependencies.has(parent)) { dependencies.add(parent);follow(nodes.get(parent)); } };
      follow(row);
      const laws=new Set([...dependencies].map(parent=>nodes.get(parent).command.law));
      const gate=conditions[row.command.law];
      for(const law of [...(gate.requires ?? []),...(gate.after ?? [])]) assert.ok(laws.has(law),id+' '+row.id+' needs '+law);
      for(const options of gate.requiresAny ?? []) assert.ok(options.some(law=>laws.has(law)),id+' '+row.id);
      if(gate.research) assert.ok(dependencies.has('research-'+gate.research),id+' '+row.id+' needs research '+gate.research);
    }
  }
  assert.equal(game.ready.definitions.scenario.defaultProvinceId,'constantinople');
  assert.equal(game.snapshot().nationalCouncilMinutes,undefined);
});

test('the Polish Sejm cannot vote for absent regions and the confederated rules change the actual vote threshold',async()=>{
  const game=await open('pl');
  game.inspect("world.military.territory.get('vilnius').controllerId='ru'");
  const contested=council(game,'land-roll',true);
  assert.equal(contested.required,100);
  assert.equal(contested.yes,70);
  assert.equal(contested.delegates[1].present,false);
  assert.match(council(game,'land-roll').error,/全代表/);
  assert.equal(game.snapshot().nationalCouncilMinutes,undefined);
  game.inspect("world.military.territory.get('vilnius').controllerId='pl'");
  sign(game,'confederated-sejm');
  game.inspect("world.military.territory.get('vilnius').controllerId='ru'");
  assert.equal(council(game,'land-roll',true).required,51);
  sign(game,'land-roll');
  assert.match(council(game,'estate-consensus').error,/同じ争点/);
  assert.equal(game.snapshot().nationalCouncilMinutes.pl['land-roll'].yes,70);
});

test('Dutch federal and Batavian paths use different evidence and change the actual voting rule',async()=>{
  const game=await open('nl');
  assert.equal(council(game,'merchant-charter',true).required,7);
  assert.match(council(game,'unitary-accounts').error,/1795/);
  game.inspect("world.time.timestamp=Date.UTC(1795,1,1)");
  assert.match(council(game,'unitary-accounts').error,/バタヴィアの統一会計/);
  game.inspect(`(() => {
    const state=world.nations.states.nl;
    state.debt=5000000;
    state.credit=70;
    advanceHistory(world);
  })()`);
  const historic=game.command({ type:'strategy-event',id:'nl-batavia',choice:'unitary' },'strategy-result').result;
  assert.ok(historic.title,historic.error);
  sign(game,'unitary-accounts');
  assert.equal(council(game,'merchant-charter',true).required,4);
  assert.match(council(game,'federal-ports').error,/同じ争点/);
  assert.equal(game.snapshot().history.events['nl-batavia'].choice,'unitary');
});

test('Iberian colonial and budget decisions settle exact costs and affect the real simulating systems',async()=>{
  const pt=await open('pt');
  const before=pt.snapshot();
  const quote=council(pt,'brazil-port-assembly',true);
  assert.equal(quote.error,'');
  assert.equal(pt.snapshot().nationals.pt.account.treasury,before.nationals.pt.account.treasury);
  sign(pt,'brazil-port-assembly');
  const after=pt.snapshot();
  assert.equal(after.colonies.brazil.autonomy,before.colonies.brazil.autonomy+19);
  assert.equal(before.nationals.pt.account.treasury-after.nationals.pt.account.treasury,quote.cost);
  assert.equal(after.nationals.pt.transfers.reformExpense-(before.nationals.pt.transfers.reformExpense ?? 0),quote.cost);
  assert.match(council(pt,'brazil-port-assembly').error,/施行済み/);
  assert.match(council(pt,'rio-government').error,/1807/);
  const es=await open('es');
  sign(es,'treasury-review');
  assert.equal(es.snapshot().nationals.es.fiscal.budgets.court,75);
  assert.match(council(es,'cadiz-articles').error,/1810/);
  es.inspect("world.time.timestamp=Date.UTC(1811,0,1)");
  assert.match(council(es,'cadiz-articles').error,/カディスで憲法を選択/);
});

test('the Portuguese English commerce motion creates or ratifies an actual treaty and the replay is idempotent',async()=>{
  const game=await open('pt');
  const terms=()=>game.inspect("bilateral(world,'pt','gb').tradeAccordUntil");
  const before=terms() ?? game.inspect('world.relations.day');
  sign(game,'english-commerce');
  const after=terms();
  assert.ok(after>before);
  assert.match(council(game,'english-commerce').error,/施行済み/);
  assert.equal(terms(),after);
  assert.ok(game.snapshot().governance.timeline.some(row=>row.kind==='commercial-agreement' && row.countries.includes('pt')));
});

test('the Russian council vote can be prepared as a focus and only then opens the follow-up law',async()=>{
  const game=await open('ru');
  assert.match(focus(game,'provincial-archive').error,/地籍台帳/);
  const appointment=focus(game,'council-provincial-register');
  assert.ok(appointment.title,appointment.error);
  const start=game.time.timestamp;
  game.inspect('world.time.timestamp += 20*focusDay; advanceNationalFocuses(world)');
  assert.equal(game.snapshot().nationalCouncilMinutes,undefined);
  game.inspect('world.time.timestamp += focusDay; advanceNationalFocuses(world)');
  const save=game.snapshot();
  assert.equal(save.nationalCouncilMinutes.ru['provincial-register'].at,start+21*day);
  assert.equal(save.focusCampaigns.ru.done['council-provincial-register'].count,1);
  const archive=focus(game,'provincial-archive');
  assert.ok(archive.title,archive.error);
  game.inspect('world.time.timestamp += 21*focusDay; advanceNationalFocuses(world)');
  assert.equal(game.snapshot().institutions.ru.bill.law,'salaried-offices');
  assert.equal(game.snapshot().focusCampaigns.ru.done['provincial-archive'],undefined);
});

test('the Ottoman New Order acquires a separate appropriation after dated consent, with a viable opening alternative',async()=>{
  const game=await open('ot');
  assert.match(council(game,'new-order').error,/1792/);
  assert.match(council(game,'irad-treasury').error,/1793/);
  game.inspect("world.time.timestamp=Date.UTC(1793,0,1)");
  assert.match(council(game,'irad-treasury').error,/新秩序軍/);
  sign(game,'new-order');
  sign(game,'irad-treasury');
  assert.equal(game.snapshot().nationals.ot.fiscal.budgets.army,125);
  assert.match(council(game,'janissary-compact').error,/同じ争点/);
  const alternative=await open('ot');
  sign(alternative,'janissary-compact');
  sign(alternative,'ayan-pact');
  assert.equal(alternative.snapshot().nationals.ot.fiscal.budgets.army ?? 100,100);
  assert.ok(alternative.snapshot().nationalCouncilMinutes.ot['ayan-pact']);
});

test('authorizing a national motion cannot bypass partial budget delegation or create a free subsidy',async()=>{
  const game=await open('ru');
  const config=game.command({ type:'governance-config',mode:'partial',permissions:{ budget:{enabled:true,limit:0,orders:['budget-plan']} } },'governance-result');
  assert.ok(!config.result.error,config.result.error);
  const before=game.snapshot().nationals.ru.account.treasury;
  const result=game.command({ type:'realm-council-order',council:'national',action:'black-sea-board',managed:true },'realm-council-result').result;
  assert.match(result.error,/委任/);
  assert.equal(game.snapshot().nationalCouncilMinutes,undefined);
  assert.equal(game.snapshot().nationals.ru.account.treasury,before);
});

test('observers cannot vote, and AI ministries use the same recorded budget and council paths',async()=>{
  const game=await open('fr',{control:'spectator',observe:'pt'});
  const before=game.snapshot();
  assert.match(game.command({type:'realm-council-state'},'realm-council-state').view.national.heading,/海外評議会/);
  game.command({ type:'governance-observe',country:'ot' },'governance-state');
  assert.match(game.command({type:'realm-council-state'},'realm-council-state').view.national.heading,/御前会議/);
  const denied=game.command({ type:'realm-council-order',council:'national',action:'egypt-council' },'governance-denied');
  assert.ok(denied.result.error);
  assert.deepEqual(game.snapshot(),before);
  game.inspect(`planNationalCouncils(world,'pt',{ crises:{ bankruptcy:0,capital:10,supply:20 } })`);
  const after=game.snapshot();
  assert.ok(after.nationalCouncilMinutes.pt && Object.values(after.nationalCouncilMinutes.pt)[0].yes>0);
  assert.ok(after.governance.decisions.some(row=>row.country==='pt' && row.action==='realm-politics' && row.adopted==='accepted'));
});

test('new minutes survive v29 save/load and a Phase 34 save adds them only after the player votes',{skip:!process.env.PHASE34_ARTIFACT},async()=>{
  const prior=await loadArtifact(process.env.PHASE34_ARTIFACT);
  const legacy=await openWorker(prior,{ mode:'grand-pt',control:'direct',atlas:'expanded',seed:1790 });
  const original=legacy.snapshot();
  const loaded=await open('pt',{save:original});
  assert.equal(loaded.snapshot().version,29);
  assert.equal(loaded.snapshot().nationalCouncilMinutes,undefined);
  assert.deepEqual(loaded.snapshot().nationals.pt.account,original.nationals.pt.account);
  sign(loaded,'porto-exchequer');
  const save=loaded.snapshot();
  const restored=await open('pt',{save});
  assert.deepEqual(restored.snapshot().nationalCouncilMinutes,save.nationalCouncilMinutes);
  assert.equal(restored.snapshot().nationals.pt.fiscal.budgets.court,75);
  assert.match(council(restored,'porto-exchequer').error,/施行済み/);
});
