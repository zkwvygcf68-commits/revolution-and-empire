import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const candidate = await loadArtifact();
const setup = { mode: 'grand-fr', atlas: 'expanded', control: 'direct', seed: 1790 };
const oldOrder = (game, id = 'root') =>
  game.command({ type: 'strategy-focus', id }, 'strategy-result').result;
const focusOrder = (game, id) =>
  game.command({ type: 'focus-campaign-order', action: 'start', id }, 'focus-campaign-state').result;

function advanceTo(game, end) {
  while (game.time.timestamp < end) {
    const speed = end - game.time.timestamp >= 24 * HOUR_MS ? 240 : 1;
    if (game.time.speed !== speed) game.command({ type: 'set-speed', speed });
    if (game.time.paused) game.command({ type: 'toggle-pause' });
    game.tick();
  }
  game.command({ type: 'pause' });
  assert.equal(game.time.timestamp, end);
}

test('the shared campaign rejects new legacy commitments, and a modern commitment cannot be repeated', async () => {
  const game = await openWorker(candidate, setup);
  assert.equal(game.ready.strategy.focusCampaign, true);
  assert.deepEqual(game.ready.strategy.focuses, []);
  const opening = game.snapshot();
  assert.match(oldOrder(game).error, /国家方針ツリー/);
  assert.match(game.inspect("commandStrategy(world,{type:'strategy-focus',id:'root'})").error, /国家方針ツリー/);
  assert.ok(game.inspect("executeWorldOrder(world,'fr',{type:'strategy-focus',id:'root'})").error);
  assert.deepEqual(game.snapshot(), opening);
  assert.ok(focusOrder(game, 'court-economy').title);
  const underway = game.snapshot();
  assert.match(oldOrder(game).error, /国家方針ツリー/);
  assert.ok(focusOrder(game, 'court-economy').error);
  assert.deepEqual(game.snapshot(), underway);
  for (const mode of ['partial', 'direct']) {
    assert.ok(!game.command({ type: 'governance-config', mode }, 'governance-result').result.error);
    assert.match(oldOrder(game).error, /国家方針ツリー/);
  }
});

test('the historical short scenarios still have their own playable legacy commitments', async () => {
  const game = await openWorker(candidate, { ...setup, mode: '1792' });
  assert.equal(game.ready.strategy.focusCampaign, false);
  assert.ok(game.ready.strategy.focuses.some(row => row.id === 'root'));
  assert.ok(oldOrder(game).title);
  advanceTo(game, game.time.timestamp + 12 * HOUR_MS);
  assert.ok(game.snapshot().strategy.completed.includes('root'));
});

test('a Phase 37 save retains both records and settles the prepaid legacy commitment exactly once', {
  skip: !process.env.PHASE37_ARTIFACT && 'Set PHASE37_ARTIFACT to the Phase 37 published index.html',
}, async () => {
  const archive = await loadArtifact(process.env.PHASE37_ARTIFACT);
  const baseline = await openWorker(archive, setup);
  assert.ok(oldOrder(baseline).title);
  advanceTo(baseline, baseline.time.timestamp + 12 * HOUR_MS);
  assert.ok(oldOrder(baseline, 'fr-representation').title);
  advanceTo(baseline, baseline.snapshot().strategy.active.finish);
  // Establish the earlier political choice so the real Phase 37 order can charge its fee.
  baseline.inspect(`world.history.events['fr-code'] = { country:'fr', choice:'codify',
    opened:world.time.timestamp, expires:world.time.timestamp, resolvedAt:world.time.timestamp }`);
  const treasury = baseline.snapshot().nationals.fr.account.treasury;
  assert.ok(oldOrder(baseline, 'fr-code').title);
  assert.equal(baseline.snapshot().nationals.fr.account.treasury, treasury - 12000);
  assert.ok(focusOrder(baseline, 'court-economy').title);
  const saved = baseline.snapshot();
  const game = await openWorker(candidate, { ...setup, save: saved });
  assert.equal(game.ready.restored, true, game.ready.restoreError);
  assert.deepEqual(game.snapshot(), saved);
  assert.deepEqual(game.ready.strategy.legacyRecord.map(row => row.id), ['root', 'fr-representation', 'fr-code']);
  assert.ok(game.ready.strategy.legacyRecord.find(row => row.id === 'fr-code').finish);
  assert.match(oldOrder(game, 'fr-code').error, /国家方針ツリー/);
  const end = saved.strategy.active.finish;
  advanceTo(baseline, end);
  advanceTo(game, end);
  const oldSettled = baseline.snapshot();
  const settled = game.snapshot();
  assert.deepEqual(settled.strategy, oldSettled.strategy);
  assert.deepEqual(settled.focusCampaigns.fr, oldSettled.focusCampaigns.fr);
  assert.deepEqual(settled.nationals.fr.account, oldSettled.nationals.fr.account);
  assert.deepEqual(settled.development.nations.fr, oldSettled.development.nations.fr);
  assert.equal(settled.strategy.active, null);
  assert.equal(settled.strategy.completed.filter(id => id === 'fr-code').length, 1);
  assert.ok(settled.focusCampaigns.fr.done['court-economy']);
  const restored = await openWorker(candidate, { ...setup, save: settled });
  advanceTo(restored, end + HOUR_MS);
  advanceTo(game, end + HOUR_MS);
  assert.deepEqual(restored.snapshot(), game.snapshot());

  const beforeTakeover = await openWorker(candidate, { ...setup, save: saved });
  const takeover = beforeTakeover.command({ type: 'governance-takeover', country: 'gb' }, 'governance-takeover');
  assert.ok(takeover.save, takeover.result.error);
  const britain = await openWorker(candidate, { ...setup, mode: 'grand-gb', save: takeover.save });
  assert.equal(britain.ready.restored, true, britain.ready.restoreError);
  advanceTo(britain, end + HOUR_MS);
  assert.deepEqual(britain.inspect(`[world.military.playerCountryId,
    world.nationalContexts.fr.strategy.active,
    world.nationalContexts.fr.strategy.completed.filter(id=>id==='fr-code').length,
    world.strategy.completed.includes('fr-code')]`), ['gb', null, 1, false]);
});

test('human and delegated AI use the same government plan and lead time', async () => {
  const human = await openWorker(candidate, setup);
  const automated = await openWorker(candidate, { ...setup, control: 'delegated' });
  assert.ok(focusOrder(human, 'court-economy').title);
  assert.ok(automated.inspect(`issueAiOrder(world,'fr',
    {type:'national-focus',action:'start',id:'court-economy',managed:true})`).title);
  const humanPlan = human.snapshot().focusCampaigns.fr.active.civic;
  const aiPlan = automated.snapshot().focusCampaigns.fr.active.civic;
  assert.deepEqual({ ...aiPlan, manager: false }, humanPlan);
  const denied = automated.command({ type: 'strategy-focus', id: 'root' }, 'governance-denied').result;
  assert.ok(denied.error);
  assert.equal(automated.snapshot().strategy.active, null);
});

test('the executable catalogues reject duplicate focus and law identifiers', async () => {
  const game = await openWorker(candidate, setup);
  assert.throws(() => game.inspect(`(() => {
    const spec = openingDefinitions.focusCampaigns.fr;
    setupFocusCampaigns(world,{fr:{...spec,directives:[...spec.directives,spec.directives[0]]}});
  })()`), /方針の定義が無効/);
  assert.throws(() => game.inspect(`(() => {
    const family = world.institutionRules.statutes[0];
    setupStatuteCatalogue(world,[family,family]);
  })()`), /法律の識別子が重複/);
});

test('a retreat can cede control without changing ownership or advancing the paused clock', async () => {
  const game = await openWorker(candidate, setup);
  const armyId = game.inspect(`(() => {
    const war = executeWorldOrder(world,'at',{type:'war',target:'fr'});
    if (war.error) throw new Error(war.error);
    const army = [...world.military.troops.values()].find(row => row.countryId === 'fr');
    const opponent = [...world.military.troops.values()].find(row => row.countryId === 'at');
    for (const troop of [army, opponent]) {
      troop.provinceId = 'reims';
      troop.morale = 85;
    }
    meetArmies(world);
    if (!army.battleId) throw new Error('No engagement at Reims');
    return army.id;
  })()`);
  const timestamp = game.time.timestamp;
  assert.equal(game.time.paused, true);
  const result = game.command({ type: 'retreat-army', armyId }, 'military-result');
  assert.equal(result.error, undefined);
  assert.deepEqual(game.inspect("world.military.territory.get('reims')"), {
    id: 'reims', ownerId: 'fr', controllerId: 'at',
  });
  assert.equal(result.territory.find(row => row.id === 'reims')?.sovereignty, 'occupied');
  assert.equal(game.snapshot().time.timestamp, timestamp);
});
