import assert from 'node:assert/strict';
import test from 'node:test';
import { loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const open = (country = 'fr', options = {}) => openWorker(artifact, {
  mode: 'grand-' + country, control: 'direct', seed: 1790, ...options,
});
const order = (game, action, law, fields) =>
  game.command({ type:'institution-order', action, law, ...fields }, 'politics-result').result;
const civic = (game, country = 'fr') => game.snapshot().institutions[country];
const settleStage = (game, country) => game.inspect(`(() => {
  const bill = world.institutions['${country}'].bill;
  bill.days = 1;
  advanceStatutes(world, '${country}');
})()`);

test('an assembly with 100 seats needs 51 votes and can fail quorum', async () => {
  const game = await open();
  const evaluate = (backers, present) => game.inspect(`(() => {
    world.nations.states.fr.regime = 'republic';
    const delegates = [
      { id:'constitutional', approval:100, seats:${backers} },
      { id:'aristocrats', approval:0, seats:100-${backers}, present:${present} },
    ];
    return statuteBallot(world, 'fr', world.statuteCatalogue.get('equal-tax'), delegates);
  })()`);
  const rejected = evaluate(50, true);
  assert.equal(rejected.required, 51);
  assert.equal(rejected.yes, 50);
  assert.equal(rejected.no, 50);
  assert.match(rejected.voteError, /必要票数/);
  const passed = evaluate(51, true);
  assert.equal(passed.yes, 51);
  assert.equal(passed.voteError, '');
  const noQuorum = evaluate(50, false);
  assert.equal(noQuorum.attending, 50);
  assert.equal(noQuorum.quorum, 51);
  assert.match(noQuorum.voteError, /定足数/);
});

test('Westminster records both chambers and permits no generic vote to veto them', async () => {
  const game = await open('gb');
  game.inspect("for (const region of world.society.regions.values()) for (const pop of region.pops) pop.anger = 100;");
  assert.ok(order(game, 'file', 'equal-tax').title);
  settleStage(game, 'gb');
  const official = civic(game, 'gb').bill;
  assert.equal(official.phase, 'assent');
  assert.ok(official.ballot.votes.filter(row => row.yes).reduce((sum, row) => sum + row.seats, 0) < 51);
  assert.ok(official.ballot.chambers.commons.yes >= official.ballot.chambers.commons.required);
  assert.ok(official.ballot.chambers.lords.yes >= official.ballot.chambers.lords.required);
  const resumed = await open('gb', { save:game.snapshot() });
  assert.equal(resumed.ready.restored, true);
  assert.deepEqual(civic(resumed, 'gb').bill, official);
  settleStage(resumed, 'gb');
  const approved = civic(resumed, 'gb').bill;
  assert.equal(approved.phase, 'implementation');
  assert.equal(approved.assent.granted, true);
  const dissolution = resumed.command({ type:'realm-council-order', council:'westminster', action:'dissolve' }, 'realm-council-result').result;
  assert.ok(dissolution.title, dissolution.error);
  resumed.inspect("world.nations.states.gb.government.legitimacy = 30");
  settleStage(resumed, 'gb');
  const archives = civic(resumed, 'gb');
  assert.equal(archives.statutes.tax.id, 'equal-tax');
  assert.deepEqual(archives.statuteArchive[0].ballot, official.ballot);
  assert.equal(archives.statuteArchive[0].authority, 'ordinary');
});

test('a chamber or royal assent may independently defeat a proposal', async () => {
  const lords = await open('gb');
  assert.ok(order(lords, 'file', 'equal-tax').title);
  lords.inspect(`const spec = world.institutionRules.realms.westminster;
    world.nations.states.gb.fatigue = 66;
    const weak = Object.keys(spec.lords)[0];
    for (const name of Object.keys(spec.lords)) spec.lords[name] = name === weak ? 100 : 0;`);
  settleStage(lords, 'gb');
  const veto = civic(lords, 'gb').statuteArchive?.[0];
  assert.equal(veto?.status, 'rejected');
  assert.match(veto.detail, /貴族院/);
  assert.ok(veto.ballot.chambers.commons.yes >= veto.ballot.chambers.commons.required);

  const crown = await open('gb');
  assert.ok(order(crown, 'file', 'equal-tax').title);
  settleStage(crown, 'gb');
  crown.inspect("world.nations.states.gb.government.legitimacy = 24");
  settleStage(crown, 'gb');
  const refused = civic(crown, 'gb').statuteArchive[0];
  assert.equal(refused.status, 'rejected');
  assert.equal(refused.assent.granted, false);
  assert.ok(refused.ballot.chambers.lords.yes >= refused.ballot.chambers.lords.required);
  assert.equal(civic(crown, 'gb').statutes?.tax, undefined);
});

test('the Sejm uses its actual seats and losing control of represented provinces reduces attendance', async () => {
  const game = await open('pl');
  const quote = () => game.command({ type:'statutes-state', family:'tax' }, 'statutes-state').view.laws[0].ballot;
  const initial = quote();
  assert.match(initial.name, /セイム/);
  assert.equal(initial.required, initial.total);
  game.inspect(`for (const bloc of world.nationalCouncilRules.get('pl').blocs) {
    if (bloc.province) world.military.territory.get(bloc.province).controllerId = 'pr';
  }`);
  const curtailed = quote();
  assert.ok(curtailed.attending < initial.attending);
  assert.match(curtailed.voteError, /定足数/);
});

test('old nationwide reform orders file only once and ordinary levies do not skip the agenda', async () => {
  const game = await open();
  const before = game.snapshot().nationals.fr.account.treasury;
  const args = { type:'social-policy', action:'reform', lawKey:'tax', regionId:'paris-basin' };
  assert.ok(game.command(args, 'social-result').result.title);
  assert.equal(civic(game).bill.law, 'tax-burden-reform');
  assert.equal(civic(game).statutes?.tax, undefined);
  const filing = civic(game).bill.spent;
  assert.ok(game.command(args, 'social-result').result.error);
  assert.equal(game.snapshot().nationals.fr.account.treasury, before - filing);
  assert.ok(order(game, 'withdraw').title);
  assert.ok(order(game, 'enact', 'equal-tax').title);
  assert.equal(civic(game).bill.law, 'equal-tax');
  assert.equal(civic(game).statutes?.tax, undefined);

  const levy = await open();
  const bill = levy.command({ type:'political-bill', bill:'draft', route:'regular' }, 'politics-result').result;
  assert.ok(bill.title, bill.error);
  assert.equal(civic(levy).bill.law, 'draft-authorization');
  assert.equal(levy.snapshot().politics.draftRemaining, 0);
});

test('emergency powers require a crisis, are recorded separately, and cannot confer ordinary laws', async () => {
  const game = await open();
  assert.match(order(game, 'emergency', 'equal-tax').error, /対象外/);
  assert.match(order(game, 'emergency', 'draft-authorization').error, /騒乱/);
  game.inspect("world.society.regions.get('paris-basin').stage = 'riot'; world.politics.legitimacy = 100");
  const legitimacy = game.snapshot().nationals.fr.government.legitimacy;
  const result = order(game, 'emergency', 'draft-authorization');
  assert.ok(result.title, result.error);
  assert.ok(game.snapshot().politics.draftRemaining > 0);
  assert.ok(game.snapshot().nationals.fr.government.legitimacy < legitimacy);
  const row = civic(game).statuteArchive[0];
  assert.equal(row.authority, 'emergency');
  assert.ok(row.ground);
  assert.equal(row.ballot, undefined);
  assert.ok(order(game, 'emergency', 'draft-authorization').error);
  game.inspect("world.politics.draftRemaining = 0; advanceStatutes(world, 'fr')");
  assert.equal(civic(game).statuteArchive[0].status, 'expired');
  assert.equal(civic(game).statutes['draft-grants'], undefined);
});

test('a validated historical decision records its distinct legal basis', async () => {
  const game = await open('nl');
  const event = game.inspect(`(() => {
    const event = world.historyRules.find(row => row.id === 'nl-batavia');
    const choice = event.choices.find(row => row.law);
    applyHistoricalStatute(world, 'nl', choice.law, event.id);
    return { choice:choice.id, law:choice.law };
  })()`);
  assert.equal(civic(game, 'nl').statuteArchive, undefined);
  assert.ok(game.command({ type:'strategy-event', id:'nl-batavia', choice:event.choice }, 'strategy-result').result.error);
  game.inspect(`world.time.timestamp = Date.UTC(1796, 0, 10);
    world.nations.states.nl.debt = 40000000;
    world.nations.states.nl.credit = 65;
    advanceHistory(world)`);
  const result = game.command({ type:'strategy-event', id:'nl-batavia', choice:event.choice }, 'strategy-result').result;
  assert.ok(result.title, result.error);
  const row = civic(game, 'nl').statuteArchive[0];
  assert.equal(row.authority, 'historical');
  assert.equal(row.event, 'nl-batavia');
  assert.equal(civic(game, 'nl').statutes.tax.id, event.law);
  assert.ok(row.ground);
  assert.equal(row.ballot, undefined);
});

test('Phase 39 saves recover prior laws, social rights, and pending debate without executing or charging again', {
  skip: !process.env.PHASE39_ARTIFACT,
}, async () => {
  const old = await openWorker(await loadArtifact(process.env.PHASE39_ARTIFACT), { mode:'grand-fr', control:'direct', seed:1790 });
  old.inspect("world.institutions.fr.laws['equal-tax'] = world.time.timestamp");
  assert.ok(old.command({ type:'social-policy', action:'reform', lawKey:'rights', regionId:'paris-basin' }, 'social-result').result.title);
  assert.ok(order(old, 'file', 'commuted-dues').title);
  const before = old.snapshot();
  const game = await open('fr', { save:before });
  assert.ok(game.ready.restored);
  const current = game.snapshot();
  assert.equal(civic(game).bill.law, before.institutions.fr.bill.law);
  assert.equal(civic(game).bill.days, before.institutions.fr.bill.days);
  assert.equal(civic(game).statutes.tax.id, 'equal-tax');
  assert.equal(civic(game).statutes.tax.authority, 'legacy');
  assert.equal(game.inspect("socialLawLevel(world,'rights')"), 'reformed');
  assert.deepEqual(current.nationals.fr.account, before.nationals.fr.account);
  assert.deepEqual(current.population, before.population);
  const resumed = await open('fr', { save:current });
  assert.ok(resumed.ready.restored);
  assert.deepEqual(civic(resumed), civic(game));
});


test('political delegation applies to legacy and canonical legal orders and preserves common procedures', async () => {
  const game = await open('fr', { control:'delegated' });
  for (const command of [
    { type:'political-bill', bill:'tax', route:'regular' },
    { type:'institution-order', action:'file', law:'equal-tax' },
    { type:'social-policy', action:'reform', lawKey:'tax', regionId:'paris-basin' },
  ]) assert.match(game.command(command, 'governance-denied').result.error, /AI/);
  const ai = game.inspect("issueAiOrder(world, 'fr', { type:'institution', action:'file', law:'equal-tax' })");
  assert.ok(ai.title, ai.error);
  assert.equal(civic(game).bill.phase, 'debate');
  assert.equal(civic(game).statutes?.tax, undefined);
  const duplicate = game.inspect("issueAiOrder(world, 'fr', { type:'institution', action:'file', law:'equal-tax' })");
  assert.match(duplicate.error, /審議/);
});

test('a legitimately approved Phase 39 bill resumes at implementation with its original balance due', {
  skip: !process.env.PHASE39_ARTIFACT,
}, async () => {
  const legacy = await openWorker(await loadArtifact(process.env.PHASE39_ARTIFACT), { mode:'grand-gb', control:'direct', seed:1790 });
  assert.ok(order(legacy, 'file', 'equal-tax').title);
  settleStage(legacy, 'gb');
  const saved = legacy.snapshot();
  assert.equal(saved.institutions.gb.bill.phase, 'implementation');
  const previous = saved.institutions.gb.bill.spent;
  const restored = await open('gb', { save:saved });
  assert.equal(restored.ready.restored, true);
  assert.equal(civic(restored, 'gb').bill.authority, 'legacy');
  assert.equal(civic(restored, 'gb').bill.spent, previous);
  restored.inspect("world.nations.states.gb.government.legitimacy = 21");
  settleStage(restored, 'gb');
  assert.equal(civic(restored, 'gb').statutes.tax.authority, 'legacy');
  assert.equal(civic(restored, 'gb').statuteArchive[0].spent, 16000);
  assert.equal(restored.snapshot().nationals.gb.account.treasury, saved.nationals.gb.account.treasury - (16000 - previous));
});
