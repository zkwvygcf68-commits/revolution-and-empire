import assert from 'node:assert/strict';
import test from 'node:test';
import { focusCardHeight, focusCardWidth, focusTreeLayout } from '../src/focus-tree.js';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const day = 24 * HOUR_MS;
const settings = { atlas:'expanded',control:'direct',seed:1790 };
const open = (actor = 'fr', extra = {}) => openWorker(artifact,{ ...settings,mode:'grand-'+actor,...extra });
const order = (game,id,action='start') => game.command({ type:'focus-campaign-order',id,action },'focus-campaign-state').result;
const view = (game,id) => game.command({ type:'focus-campaign-state',id },'focus-campaign-state').view;

function advanceTo(game,end) {
  while (game.time.timestamp < end && !game.time.ended) {
    const speed = game.time.timestamp + 240 * HOUR_MS <= end ? 240 : 1;
    if (game.time.speed !== speed) game.command({ type:'set-speed',speed });
    if (game.time.paused) game.command({ type:'toggle-pause' });
    game.tick();
  }
  game.command({ type:'pause' });
  assert.equal(game.time.timestamp,end);
}

function* focusPaths(id, catalogue, completed = new Set(), choices = new Map()) {
  if (completed.has(id)) {
    yield { completed, choices };
    return;
  }
  const row = catalogue.get(id);
  if (row.group && choices.has(row.group) && choices.get(row.group) !== id) return;
  const branch = new Map(choices);
  if (row.group) branch.set(row.group,id);
  const required = [...row.parents.map(parent=>[parent]),...row.any];
  function* satisfy(index, state) {
    if (index === required.length) {
      yield state;
      return;
    }
    for (const option of required[index]) {
      for (const next of focusPaths(option,catalogue,state.completed,state.choices)) yield* satisfy(index+1,next);
    }
  }
  yield* satisfy(0,{ completed:new Set([...completed,id]), choices:branch });
}

test('all ten campaigns keep meaningful policy branches while retiring generic local works', async () => {
  const game = await open();
  const catalogues = game.inspect(`Object.fromEntries([...world.focusCatalogues].map(([actor,tree])=>{
    const retired = world.retiredFocusCatalogues.get(actor);
    return [actor,{ live:[...tree.values()], retired:[...retired.keys()] }];
  }))`);
  const opening = game.snapshot();
  assert.equal(Object.keys(catalogues).length,10);
  for (const [actor,{ live,retired }] of Object.entries(catalogues)) {
    const byId = new Map(live.map(row => [row.id,row]));
    const liveTypes = new Set(live.map(row => row.command.type));
    assert.ok(retired.length > live.length,actor);
    assert.ok(live.some(row => row.route === 'alternate') && live.some(row => row.route === 'historical'),actor);
    assert.ok(live.some(row => row.category === 'military'),actor);
    assert.ok(live.some(row => row.context),actor);
    for (const type of ['build','institution','strategy-development']) assert.ok(liveTypes.has(type),actor);
    assert.ok(live.some(row => row.category === 'diplomacy'),actor);
    for (const row of live) {
      assert.ok(!retired.includes(row.id));
      for (const parent of [...row.parents,...row.any.flat()]) assert.ok(byId.get(parent).depth < row.depth);
      assert.ok(!focusPaths(row.id,byId).next().done,actor+'/'+row.id+' has a structurally compatible route');
    }
  }
  assert.match(order(game,'works-reims-farm').error,/利用できません/);
  assert.match(game.inspect("executeWorldOrder(world,'fr',{type:'national-focus',id:'works-reims-farm',action:'start',managed:true})").error,/利用できません/);
  assert.ok(game.command({ type:'strategy-focus',id:'root' },'strategy-result').result.error);
  assert.deepEqual(game.snapshot(),opening);
});

test('visible dependency lines reproduce every Worker condition and keep alternatives after filtering', async () => {
  const game = await open();
  const model = view(game,'executive-route');
  const selection = new Set(['continental-federation']);
  const previous = game.snapshot();
  const atlas = focusTreeLayout(model.rows,model.categories,selection);
  assert.deepEqual(atlas.edges.sort((a,b)=>a.from.localeCompare(b.from)),[
    { from:'commission-bonaparte',to:'executive-route',kind:'any' },
    { from:'executive-route',to:'continental-federation',kind:'all' },
    { from:'republic-route',to:'executive-route',kind:'any' },
  ]);
  assert.equal(atlas.cards.get('republic-route').context,true);
  assert.equal(atlas.cards.get('continental-federation').context,false);
  const all = focusTreeLayout(model.rows,model.categories,new Set(model.rows.map(row=>row.id)));
  const cards = [...all.cards.values()];
  for (const [index,card] of cards.entries()) {
    for (const other of cards.slice(index+1)) {
      assert.ok(Math.abs(other.x-card.x)>=focusCardWidth || Math.abs(other.y-card.y)>=focusCardHeight);
    }
  }
  for (const row of model.rows) {
    const inbound = all.edges.filter(edge => edge.to===row.id);
    assert.deepEqual(inbound.filter(e=>e.kind==='all').map(e=>e.from),row.parents);
    assert.deepEqual(inbound.filter(e=>e.kind==='any').map(e=>e.from),row.any.flat());
  }
  assert.deepEqual(game.snapshot(),previous);
});

test('either completed Polish prerequisite unlocks the same order, while no alternative or missing AND still blocks', async () => {
  for (const alternative of [null,'council-baltic-transit','council-border-defence']) {
    const game = await open('pl');
    game.inspect(`bilateral(world,'pl','pr').opinion=60`);
    if (alternative) game.inspect(`focusRecords(world,'pl').done['${alternative}']={ at:world.time.timestamp,count:1 }`);
    const result = order(game,'prussian-defence');
    if (!alternative) assert.match(result.error,/いずれか/);
    else assert.ok(result.title,result.error);
  }
  const game = await open('ru');
  game.inspect(`for (const id of ['research-staff-college','defensive-muster'])
    focusRecords(world,'ru').done[id]={ at:world.time.timestamp,count:1 }`);
  assert.match(order(game,'officer-examinations').error,/完了が必要/);
});

test('completed council decisions let the real AI start a strategic successor without choosing a retired ID', async () => {
  const game = await open('fr',{control:'delegated'});
  game.inspect(`(() => {
    world.nations.states.pl.account.treasury=1000000;
    world.nations.states.pl.budget={spending:1000,net:100};
    bilateral(world,'pl','pr').opinion=72;
    const record=focusRecords(world,'pl');
    for(const node of world.focusCatalogues.get('pl').values()) {
      if(node.id!=='prussian-defence') record.done[node.id]={at:world.time.timestamp,count:1};
    }
    planNationalFocuses(world,'pl',{crises:{food:0}});
  })()`);
  const selected = game.snapshot().focusCampaigns.pl.active.civic;
  assert.equal(selected?.id,'prussian-defence');
  assert.equal(selected.manager,true);
});

test('a real Phase 38 save preserves retired works at paid, complete and reloaded stages', {
  skip: !process.env.PHASE38_ARTIFACT && 'Set PHASE38_ARTIFACT to the published Phase 38 HTML',
}, async () => {
  const previous = await loadArtifact(process.env.PHASE38_ARTIFACT);
  const older = await openWorker(previous,{ ...settings,mode:'grand-fr' });
  const id = 'works-reims-farm';
  const key = 'facility:reims:farm';
  assert.ok(order(older,id).title);
  const prepared = older.snapshot();
  const cancellable = await open('fr',{save:prepared});
  assert.equal(cancellable.ready.restored,true,cancellable.ready.restoreError);
  assert.ok(order(cancellable,id,'stop').title);
  assert.equal(cancellable.snapshot().focusCampaigns.fr.active.works,undefined);
  assert.equal(cancellable.snapshot().nationals.fr.account.treasury,prepared.nationals.fr.account.treasury);
  advanceTo(older,older.time.timestamp+12*day);
  const paid = older.snapshot();
  assert.equal(paid.focusCampaigns.fr.active.works.phase,'waiting');
  const candidate = await open('fr',{save:paid});
  assert.equal(candidate.ready.restored,true,candidate.ready.restoreError);
  assert.deepEqual(candidate.snapshot(),paid);
  assert.equal(view(candidate,id).rows.some(row=>row.id===id),false);
  assert.equal(view(candidate,id).archive.find(row=>row.id===id).active.phase,'waiting');
  assert.match(order(candidate,id).error,/利用できません/);
  const end = older.time.timestamp + 90*day;
  advanceTo(older,end);
  advanceTo(candidate,end);
  const done = candidate.snapshot();
  assert.equal(done.focusCampaigns.fr.done[id]?.count,1);
  assert.equal(done.focusCampaigns.fr.active.works,undefined);
  const oldProject = older.snapshot().construction.projects.filter(([,row])=>row.key===key);
  const project = done.construction.projects.filter(([,row])=>row.key===key);
  assert.equal(project.length,1);
  assert.equal(project[0][1].remaining,0);
  assert.equal(project[0][1].level, oldProject[0][1].level);
  assert.equal(view(candidate).archive.find(row=>row.id===id).done.count,1);
  const replay = await open('fr',{save:done});
  assert.equal(replay.ready.restored,true,replay.ready.restoreError);
  assert.deepEqual(replay.snapshot(),done);
  advanceTo(replay,end+day);
  assert.equal(replay.snapshot().focusCampaigns.fr.done[id].count,1);
  assert.equal(replay.snapshot().construction.projects.filter(([,row])=>row.key===key).length,1);
});
