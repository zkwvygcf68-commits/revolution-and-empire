import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact=await loadArtifact();
const day=24*HOUR_MS;
const open=(actor='fr',fields={})=>openWorker(artifact,{ mode:'grand-'+actor,control:'direct',atlas:'expanded',seed:1790,...fields });
const view=(game,id)=>game.command({ type:'focus-campaign-state',id },'focus-campaign-state').view;
const order=(game,id,action='start')=>game.command({ type:'focus-campaign-order',id,action },'focus-campaign-state').result;
function advance(game,days) {
  game.command({ type:'set-speed',speed:240 });
  const end=game.time.timestamp+days*day;
  while(game.time.timestamp<end && !game.time.ended) {
    if(game.time.paused) game.command({ type:'toggle-pause' });
    game.tick();
  }
}

test('the four expanded atlases contain 150–200, 130–180, 120–160 and 110–150 distinct evidence-backed focuses',async()=>{
  const game=await open();
  const counts=game.inspect("Object.fromEntries([...world.focusCatalogues].map(([id,tree])=>[id,tree.size]))");
  for (const [country,min,max] of [['fr',150,200],['gb',130,180],['at',120,160],['pr',110,150]]) {
    assert.ok(counts[country]>=min && counts[country]<=max,country+': '+counts[country]);
    const rows=game.inspect("Object.fromEntries(world.focusCatalogues.get('"+country+"'))");
    assert.ok(Object.values(rows).some(node=>node.route==='alternate'));
    assert.ok(Object.values(rows).some(node=>node.command.type==='statehood'));
    for(const row of Object.values(rows)) {
      assert.ok(row.command.type && row.days>0);
      for(const parent of row.parents) assert.ok(rows[parent].depth<row.depth);
    }
  }
});

test('a French district construction uses the normal public works ledger and completes only when the facility is finished',async()=>{
  const game=await open();
  const key='works-melun-farm';
  const cash=game.snapshot().nationals.fr.account.treasury;
  const quote=view(game,key).details.quote;
  assert.ok(quote.cost>0,quote.error);
  assert.ok(order(game,key).title);
  assert.equal(game.snapshot().nationals.fr.account.treasury,cash);
  assert.ok(order(game,'court-economy').title,'The civic and works slots advance in parallel');
  assert.match(order(game,'works-lille-weaving').error,/担当枠/);
  advance(game,12);
  let save=game.snapshot();
  assert.equal(save.focusCampaigns.fr.active.works.phase,'waiting');
  assert.equal(save.focusCampaigns.fr.done[key],undefined);
  assert.ok(save.construction.projects.some(([,row])=>row.key==='facility:melun:farm'&&row.remaining>0));
  advance(game,120);
  save=game.snapshot();
  assert.ok(save.focusCampaigns.fr.done[key]);
  assert.ok(save.economy.industries.some(([,row])=>row.provinceId==='melun'&&row.recipe==='farm'));
  assert.equal(save.nationals.fr.fiscal.budgets.court,75);
  assert.ok(save.governance.timeline.some(row=>row.kind==='focus-completed'&&row.detail.includes('ムラン')));
  assert.match(order(game,key).error,/完了済み/);
});

test('a Westminster focus passes its prior law before financing naval expenditure',async()=>{
  const game=await open('gb');
  assert.match(order(game,'navy-appropriation').error,/国防歳出法/);
  assert.ok(order(game,'supply-bill').title);
  advance(game,21);
  assert.ok(game.snapshot().realmCouncils.westminster.grants.supply.remaining>=125);
  assert.ok(order(game,'navy-appropriation').title);
  advance(game,21);
  assert.equal(game.snapshot().nationals.gb.fiscal.budgets.navy,125);
});

test('a statute focus waits for parliamentary implementation, then recognizes the actual law',async()=>{
  const game=await open('gb');
  assert.ok(order(game,'salaried-exchequer').title);
  advance(game,21);
  let save=game.snapshot();
  assert.equal(save.institutions.gb.bill.law,'salaried-offices');
  assert.equal(save.focusCampaigns.gb.done['salaried-exchequer'],undefined);
  advance(game,99);
  save=game.snapshot();
  assert.ok(save.focusCampaigns.gb.done['salaried-exchequer']);
  assert.equal(save.institutions.gb.statutes['civil-service'].id,'salaried-offices');
});

test('an adopted branch excludes its domestic rival and a changed political regime prevents execution',async()=>{
  const british=await open('gb');
  assert.ok(order(british,'traditional-trade').title);
  advance(british,100);
  assert.ok(british.snapshot().focusCampaigns.gb.done['traditional-trade']);
  assert.match(order(british,'reciprocity').error,/別の進路/);
  const france=await open();
  france.inspect("world.time.timestamp = Date.UTC(1792,0,1); world.nations.states.fr.regime='republic'");
  assert.ok(order(france,'republic-route').title);
  france.inspect("world.nations.states.fr.regime='royal'; world.time.timestamp += 22*focusDay; advanceNationalFocuses(world)");
  assert.match(france.snapshot().focusCampaigns.fr.active.civic.blocked,/政体/);
  assert.equal(france.snapshot().institutions.fr.bill,undefined);
});

test('partial delegation does not let a human focus bypass delegated construction at execution',async()=>{
  const game=await open();
  const id='works-melun-farm';
  assert.ok(order(game,id).title);
  game.command({ type:'governance-config',mode:'partial',permissions:{construction:{enabled:true,limit:0,orders:['build']}} },'governance-result');
  advance(game,14);
  assert.match(game.snapshot().focusCampaigns.fr.active.works.blocked,/委任/);
  assert.equal(game.snapshot().construction.current.some(([key])=>key==='facility:melun:farm'),false);
});

test('an in-progress new focus resumes under v29 and replays to the same state',async()=>{
  const game=await open('pr');
  assert.ok(order(game,'frontier-works').title);
  advance(game,7);
  const save=game.snapshot();
  const resumed=await open('pr',{save});
  assert.equal(resumed.ready.restored,true);
  assert.deepEqual(resumed.snapshot().focusCampaigns,save.focusCampaigns);
  for(const session of [game,resumed]) advance(session,20);
  assert.deepEqual(resumed.snapshot().focusCampaigns,game.snapshot().focusCampaigns);
  assert.equal(game.snapshot().nationals.pr.fiscal.budgets.works,125);
});

test('Phase 33 published saves retain their law archives and open the new catalog without replaying old focuses',{skip:!process.env.PHASE33_ARTIFACT},async()=>{
  const old=await openWorker(await loadArtifact(process.env.PHASE33_ARTIFACT),{mode:'grand-at',control:'direct',atlas:'expanded'});
  const save=old.snapshot();
  const game=await open('at',{save});
  assert.equal(game.ready.restored,true);
  assert.deepEqual(game.snapshot().institutions,save.institutions);
  assert.equal(game.snapshot().focusCampaigns,undefined);
  assert.ok(view(game).rows.length>=120);
});

test('observer switching reads another tree with no mutation while non-player cabinets can pursue real focuses',async()=>{
  const game=await open('fr',{control:'spectator',observe:'gb'});
  const opening=game.snapshot();
  assert.equal(view(game).actor,'gb');
  game.command({type:'governance-observe',country:'at'},'governance-state');
  assert.equal(view(game).actor,'at');
  assert.deepEqual(game.snapshot().focusCampaigns,opening.focusCampaigns);
  const denied=game.command({type:'focus-campaign-order',action:'start',id:'court-economy'},'governance-denied');
  assert.match(denied.result.error,/AI/);
  advance(game,90);
  assert.ok(Object.keys(game.snapshot().focusCampaigns).length>=2);
  assert.ok(game.snapshot().governance.timeline.some(row=>row.kind==='focus-completed'));
});

test('acknowledging completed research opens regional diffusion, which applies the same monthly adoption rules', async () => {
  const game=await open('gb');
  const plan='deploy-rotation-york';
  assert.match(order(game,plan).error,/研究.*完了/);
  game.inspect("world.development.nations.gb.completed.rotation = world.time.timestamp");
  assert.ok(order(game,'research-rotation').title);
  advance(game,22);
  const start=order(game,plan);
  assert.ok(start.title,start.error);
  advance(game,125);
  const save=game.snapshot();
  assert.ok(save.development.installations.york.rotation.level>=20);
  assert.ok(save.focusCampaigns.gb.done[plan]);
});

test('an Irish union focus transfers real territory and publishes the ownership update on the Worker tick',async()=>{
  const game=await open('gb');
  game.inspect(`(() => {
    world.time.timestamp=Date.UTC(1801,0,1);
    world.population.month=populationMonth(world.time.timestamp);
    world.development.month=developmentMonth(world.time.timestamp);
    world.relations.day=worldDay(world.time.timestamp);
    Object.assign(bilateral(world,'gb','ie'),{alliance:true,opinion:65});
    world.nations.states.ie.government.legitimacy=75;
    synchronizeRelations(world);
  })()`);
  const start=order(game,'irish-act');
  assert.ok(start.title,start.error);
  game.inspect(`(() => {
    world.time.timestamp=Date.UTC(1801,0,22)-HOUR_MS;
    const previous=worldDay(world.time.timestamp);
    world.relations.day=previous;
    for (const context of Object.values(world.nationalContexts)) {
      context.economy.lastSettledDay=previous;
      context.society.day=previous;
      context.diplomacy.day=previous;
    }
    world.maritime.day=previous;
  })()`);
  game.command({type:'set-speed',speed:10});
  game.command({type:'toggle-pause'});
  const tick=game.tick();
  assert.ok(tick.territory.some(row=>row.id==='dublin'&&row.ownerId==='gb'));
  assert.ok(game.snapshot().focusCampaigns.gb.done['irish-act']);
});

test('a continuing aid focus transfers the exact treasury amount on each review and can be stopped', async () => {
  const game=await open('fr');
  const id='continual-spanish-subsidy';
  game.inspect(`(() => {
    const result=applyRelationCommand(world,'es',{type:'war',target:'gb'});
    if (result.error) throw Error(result.error);
    bilateral(world,'fr','es').alliance=true;
    world.nations.states.es.fatigue=45;
    world.nations.states.fr.account.treasury=700000;
    synchronizeRelations(world);
  })()`);
  const start=order(game,id);
  assert.ok(start.title,start.error);
  const ts=()=>game.inspect("['fr','es'].map(country=>world.nations.states[country].account.treasury)");
  for (const days of [21,45]) {
    const before=ts();
    game.inspect("world.time.timestamp += "+days+"*focusDay; advanceNationalFocuses(world)");
    const after=ts();
    assert.ok(after[1]>before[1]);
    assert.equal(after[1]-before[1],before[0]-after[0]);
  }
  assert.equal(game.snapshot().focusCampaigns.fr.done[id].count,2);
  assert.ok(order(game,id,'stop').title);
  assert.equal(game.snapshot().focusCampaigns.fr.active.civic,undefined);
});
