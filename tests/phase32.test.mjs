import assert from 'node:assert/strict';
import test from 'node:test';
import { loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const open = (actor, extra = {}) => openWorker(artifact,
  { mode:'grand-'+actor, seed:1790, atlas:'expanded', control:'direct', ...extra });
const council = (game, name, action, options = {}, preview = false) => game.command({
  type:preview ? 'realm-council-preview' : 'realm-council-order', council:name, action, ...options,
},'realm-council-result').result;
const view = game => game.command({type:'realm-council-state'},'realm-council-state').view;
const finance = (game,order,preview=false) => game.command({type:'finance-order',order,preview},'finance-result').result;
const dateFixture = (year,month=0) => `
  world.time.timestamp = Date.UTC(${year},${month},1);
  world.population.month = populationMonth(world.time.timestamp);
  world.development.month = developmentMonth(world.time.timestamp);
  world.relations.day = worldDay(world.time.timestamp);
`;
const diplomacy = (game,action,countryId) => game.command({type:'world-diplomatic-order',action,countryId},'world-diplomatic-result').result;

test('Westminster requires both houses before authorizing a larger navy budget', async () => {
  const game = await open('gb');
  const before = game.snapshot();
  const spending = {type:'budget-plan',category:'navy',rate:125};
  assert.equal(view(game).westminster.commons.reduce((sum,row)=>sum+row.count,0),558);
  assert.match(finance(game,spending,true).error,/国防歳出法/);
  assert.match(game.inspect("quotePersonalOrder(world,'gb',{action:'appoint',office:'premier',person:'fox'}).error"),/庶民院/);
  const quote = council(game,'westminster','supply',{},true);
  assert.ok(quote.commons.yes>=quote.commons.required);
  assert.ok(quote.lords.yes>=quote.lords.required);
  assert.equal(quote.assent,true);
  assert.deepEqual(game.snapshot(),before);
  assert.match(council(game,'westminster','supply').title,/成立/);
  assert.ok(finance(game,spending).title);
  assert.equal(game.snapshot().nationals.gb.account.treasury,before.nationals.gb.account.treasury-quote.cost);
  assert.ok(council(game,'westminster','supply').error);
  assert.equal(game.snapshot().nationals.gb.fiscal.budgets.navy,125);
  const restored=await open('gb',{save:game.snapshot()});
  assert.ok(restored.ready.restored,restored.ready.restoreError);
  restored.inspect("world.time.timestamp += realmYear; enforceWestminsterSupply(world);");
  assert.equal(restored.snapshot().nationals.gb.fiscal.budgets.navy,100);
});

test('wartime credit consumes voted funds on real borrowing and blocks unapproved borrowing', async () => {
  const game = await open('gb');
  assert.ok(diplomacy(game,'war','fr').title);
  assert.equal(game.inspect("westminsterAutoCredit(world,'gb')"),0);
  const loan={type:'fiscal-debt',action:'domestic',amount:5000};
  assert.match(finance(game,loan,true).error,/戦時公債枠/);
  assert.ok(council(game,'westminster','credit').title);
  const before=game.snapshot();
  assert.ok(finance(game,loan).title);
  const after=game.snapshot();
  assert.equal(after.nationals.gb.debt,before.nationals.gb.debt+5000);
  assert.equal(after.realmCouncils.westminster.grants.credit.remaining,115000);
  assert.equal(game.inspect("westminsterAutoCredit(world,'gb')"),115000);
});

test('dissolution schedules an election without electing the sovereign or the Lords', async () => {
  const game=await open('gb');
  const before=view(game).westminster;
  assert.ok(council(game,'westminster','dissolve').title);
  const voting=view(game).westminster.nextElection;
  assert.equal(voting,game.time.timestamp+35*86400000);
  assert.match(council(game,'westminster','supply',{},true).error,/解散中/);
  game.command({type:'set-speed',speed:2400});
  while (game.time.timestamp<voting) {
    if (game.time.paused) game.command({type:'toggle-pause'});
    game.tick();
  }
  const after=view(game).westminster;
  assert.equal(after.commons.reduce((sum,row)=>sum+row.count,0),558);
  assert.deepEqual(after.lords,before.lords);
  assert.equal(after.head,before.head);
  assert.ok(after.nextElection>voting+6*365*86400000);
  assert.ok(game.snapshot().governance.timeline.some(row=>row.detail.startsWith('庶民院の総選挙')));
});

test('an Irish union requires the distinct Dublin vote and adds elected seats only after accession', async () => {
  const game=await open('gb');
  game.inspect(dateFixture(1801)+`
    Object.assign(bilateral(world,'gb','ie'),{ alliance:true,opinion:65 });
    world.nations.states.ie.government.legitimacy=33;
    synchronizeRelations(world);
  `);
  const reply=()=>game.command({type:'statehood-order',action:'union',target:'ie',template:'britain-ireland-union'},'statehood-result');
  assert.match(reply().result.error,/統合|政府支持/);
  game.inspect("world.nations.states.ie.government.legitimacy=75");
  const vote=view(game).westminster.union;
  assert.ok(vote.irish.yes>=vote.irish.required);
  const signed=reply().result;
  assert.ok(signed.title,signed.error);
  assert.equal(view(game).westminster.commons.reduce((sum,row)=>sum+row.count,0),658);
  assert.ok(game.snapshot().territory.some(row=>row.id==='dublin' && row.ownerId==='gb'));
});

test('an imperial vacancy is filled through electors, independently of the Habsburg court', async () => {
  const game=await open('at');
  const initial=view(game);
  assert.equal(initial.imperial.electors.length,8);
  assert.equal(initial.imperial.colleges.length,3);
  assert.equal(initial.imperial.emperor,'at');
  assert.equal(view(await open('pr')).imperial.heading,'神聖ローマ帝国議会');
  game.inspect(dateFixture(1791)+`
    personalDeparture(world,'joseph-ii','dead','死去しました。');
    imperialElection(world);
  `);
  const after=view(game);
  assert.ok(after.imperial.figure);
  assert.notEqual(after.imperial.figure,initial.imperial.figure);
  assert.ok(game.snapshot().governance.timeline.some(row=>row.detail.includes('皇帝を選出')));
});

test('three colleges authorize a paid imperial muster and allow member defense without an alliance', async () => {
  const game=await open('at');
  assert.ok(council(game,'imperial','imperial-defense',{},true).error);
  game.inspect(`
    for (const id of ['hre','pr','gb']) bilateral(world,'at',id).opinion=70;
    const result=executeWorldOrder(world,'fr',{type:'war',target:'hre'});
    if(result.error) throw Error(result.error);
  `);
  assert.ok(council(game,'imperial','imperial-defense').title);
  const before=game.snapshot();
  const war=view(game).imperial.wars[0];
  assert.ok(war);
  assert.ok(council(game,'imperial','muster',{warId:war.id}).title);
  assert.equal(game.snapshot().nationals.hre.account.treasury,before.nationals.hre.account.treasury+6000);
  assert.equal(game.snapshot().nationals.at.account.treasury,before.nationals.at.account.treasury-6000);
  assert.ok(game.inspect(`joinWarConference(world,'at',{warId:${war.id}}).defensiveJoin`));
  assert.ok(council(game,'imperial','muster',{warId:war.id}).error);
});

test('the Hungarian and Bohemian diets govern different territories and fiscal consequences', async () => {
  const game=await open('at');
  assert.ok(council(game,'habsburg','compact',{district:'hungary'}).title);
  const a=game.snapshot();
  assert.ok(a.nationals.at.autonomousProvinces.budapest>a.time.timestamp);
  assert.equal(a.nationals.at.autonomousProvinces.prague,undefined);
  assert.match(council(game,'habsburg','contribution',{district:'bohemia'},true).error,/戦争/);
  assert.ok(diplomacy(game,'war','ot').title);
  assert.ok(council(game,'habsburg','contribution',{district:'bohemia'}).title);
  assert.ok(game.inspect("habsburgTaxFromDiets(world, 'at')")>1);
  assert.equal(game.snapshot().realmCouncils.diets.hungary.policy,'compact');
  const restored=await open('at',{save:game.snapshot()});
  assert.ok(restored.ready.restored,restored.ready.restoreError);
  assert.deepEqual(view(restored).habsburg.districts,view(game).habsburg.districts);
});

test('the hereditary Austrian crown cannot be declared by date alone', async () => {
  const game=await open('at');
  game.inspect(dateFixture(1805));
  assert.match(council(game,'habsburg','austrian-crown',{},true).error,/対外危機/);
  game.inspect("world.nations.states.at.fatigue=40");
  assert.ok(council(game,'habsburg','austrian-crown').title);
  assert.equal(game.message('country-identities').identities.find(row=>row.id==='at').name,'オーストリア帝国');
  assert.equal(view(game).imperial.emperor,'at');
});

test('Phase 31 saves open without changing established ownership, treasury or cabinet', {
  skip: !process.env.PHASE31_ARTIFACT,
}, async () => {
  const previous = await openWorker(await loadArtifact(process.env.PHASE31_ARTIFACT),{
    mode:'grand-gb', seed:1790, atlas:'expanded', control:'direct',
  });
  const old=previous.snapshot();
  const migrated=await open('gb',{save:old});
  assert.ok(migrated.ready.restored,migrated.ready.restoreError);
  assert.deepEqual(migrated.snapshot(),old);
  assert.equal(view(migrated).westminster.party,'トーリー');
});

test('a foreign power cannot invoke the British or Habsburg procedures', async () => {
  const game=await open('fr');
  const before=game.snapshot();
  assert.deepEqual(view(game),{});
  assert.ok(council(game,'westminster','credit').error);
  assert.ok(council(game,'habsburg','compact',{district:'bohemia'}).error);
  assert.deepEqual(game.snapshot(),before);
});

test('an allied subsidy needs a real appropriation and debits the same amount it transfers', async () => {
  const game=await open('gb');
  game.inspect(`
    Object.assign(bilateral(world,'gb','at'),{alliance:true,opinion:60});
    executeWorldOrder(world,'at',{type:'war',target:'ot'});
    world.nations.states.at.fatigue=25;
    synchronizeRelations(world);
  `);
  assert.ok(game.inspect("executeWorldOrder(world,'gb',{type:'aid',target:'at'}).error"));
  assert.ok(council(game,'westminster','subsidy').title);
  const before=game.snapshot();
  assert.equal(game.inspect("executeWorldOrder(world,'gb',{type:'aid',target:'at'}).error"),undefined);
  const after=game.snapshot();
  const paid=before.nationals.gb.account.treasury-after.nationals.gb.account.treasury;
  assert.equal(paid,1500);
  assert.equal(after.nationals.at.account.treasury-before.nationals.at.account.treasury,paid);
  assert.equal(after.realmCouncils.westminster.grants.subsidy.remaining,18000-paid);
});

test('the East India charter changes actual remittance in transit and draws it from the same overseas treasury', async () => {
  async function remit(renew) {
    const game=await open('gb');
    game.inspect(`
      const colony=world.colonies['british-india'];
      colony.treasury=10000;
      for (const good of Object.keys(colony.stocks)) colony.stocks[good]=240;
    `);
    if (renew) assert.ok(council(game,'westminster','company').title);
    const order=game.command({type:'colony-order',action:'charter',colonyId:'british-india'},'maritime-result').result;
    assert.ok(order.title,order.error);
    const after=game.snapshot();
    const voyage=after.ocean.convoys.find(row=>row.colonyId==='british-india');
    assert.ok(voyage.specie>0);
    assert.equal(after.colonies['british-india'].treasury,10000-voyage.specie-voyage.colonialFreight);
    return voyage.specie;
  }
  assert.ok(await remit(true)>await remit(false));
});

test('autonomous cabinets submit actual parliamentary and imperial orders when conditions permit', async () => {
  const game=await open('fr',{control:'spectator'});
  game.inspect(`
    world.nations.states.at.account.treasury=200000;
    const war=executeWorldOrder(world,'gb',{type:'war',target:'fr'});
    if (war.error) throw Error(war.error);
    world.nations.states.gb.account.treasury=35000;
    world.nations.states.gb.budget={net:-300,spending:2000};
    advanceRealmCouncils(world);
  `);
  const saved=game.snapshot();
  assert.ok(saved.realmCouncils.empire.reforms.includes('arbitration'));
  assert.equal(saved.realmCouncils.westminster.grants.credit.remaining,120000);
  assert.ok(saved.governance.decisions.some(row=>row.country==='at' && row.domain==='politics' &&
    row.goal==='帝国の防衛と諸邦の協調'));
  assert.ok(saved.governance.decisions.some(row=>row.country==='gb' && row.domain==='politics' &&
    row.goal==='議会から戦時の財政権限を確保'));
});
