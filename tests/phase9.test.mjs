import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadArtifact, openWorker, sha256 } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const governance = (w, fields = {}) => w.command({ type: 'governance-config', ...fields }, 'governance-result');
const observe = (w, country) => w.command({ type: 'governance-observe', country }, 'governance-state').view;
const start = w => {
  w.command({ type: 'set-speed', speed: 2400 });
  w.command({ type: 'toggle-pause' });
};
const advance = (w, count) => { for (let i = 0; i < count; i++) w.tick(); };
const comparable = ({ governance, campaign, quality, ...world }) => world;
const compare = (candidate, expected) => {
  assert.deepEqual(Object.keys(candidate), Object.keys(expected));
  for (const key of Object.keys(expected)) {
    assert.equal(sha256(JSON.stringify(candidate[key])), sha256(JSON.stringify(expected[key])), key);
  }
};

test('観察先の初期値と途中変更は同じシードの世界を変更しない', async () => {
  const seed = 1791;
  const a = await openWorker(artifact, { mode: 'grand-fr', control: 'spectator', seed });
  const b = await openWorker(artifact, { mode: 'grand-pt', control: 'spectator', seed });
  assert.equal(a.ready.governance.nation.id, 'fr');
  assert.equal(b.ready.governance.nation.id, 'pt');
  assert.equal(a.ready.governance.actor, b.ready.governance.actor);
  compare(a.snapshot(), b.snapshot());
  for (const w of [a, b]) start(w);
  for (let i = 0; i < 8; i++) {
    advance(a, 1);
    advance(b, 1);
    const view = observe(b, ['ru', 'gb', 'pl', 'sa', 'us'][i % 5]);
    assert.ok(view.nation.population > 0 && Object.hasOwn(view.nation, 'relations'));
  }
  compare(a.snapshot(), b.snapshot());
  assert.ok(a.snapshot().governance.totals.trade.accepted > 0);
});

test('完全委任と観戦で同じ世界ルールを適用し、通常操作へ復帰できる', async () => {
  const a = await openWorker(artifact, { mode: 'grand-fr', control: 'delegated', seed: 1789 });
  const b = await openWorker(artifact, { mode: 'grand-fr', control: 'spectator', seed: 1789 });
  for (const w of [a, b]) {
    start(w);
    advance(w, 7);
    w.command({ type: 'pause' });
    const denied = w.command({ type: 'world-diplomatic-order', action: 'war', countryId: 'gb' }, 'governance-denied');
    assert.ok(denied.result.error);
  }
  compare(comparable(a.snapshot()), comparable(b.snapshot()));
  assert.ok(governance(b, { mode: 'direct' }).result.error);
  assert.equal(governance(a, { mode: 'direct' }).view.mode, 'direct');
  assert.equal(a.command({ type: 'world-diplomatic-order', action: 'war', countryId: 'gb' }, 'world-diplomatic-result').result.error, undefined);
});

test('部分委任は権限・費用を検証し、宣戦の承認をWorkerで再検証する', async () => {
  const w = await openWorker(artifact, { mode: 'grand-fr', seed: 1791 });
  const limited = {
    diplomacy: { enabled: true, limit: 0, orders: ['war', 'improve'] },
    construction: { enabled: true, limit: 0, orders: ['build'] },
  };
  assert.equal(governance(w, { mode: 'partial', permissions: limited }).view.mode, 'partial');
  assert.ok(w.command({ type: 'start-construction', provinceId: 'paris', projectType: 'farm' }, 'governance-denied').result.error);
  assert.ok(w.inspect("issueAiOrder(world, 'fr', { type: 'improve', target: 'gb' }).error"));
  assert.ok(w.inspect("issueAiOrder(world, 'fr', { type: 'build', provinceId: 'paris', projectType: 'farm' }).error"));
  assert.equal(w.inspect("issueAiOrder(world, 'fr', { type: 'war', target: 'gb' }, { goal: '防衛線の確保', score: 57 }).pending"), true);
  const request = observe(w, 'fr').pending[0];
  assert.equal(request.proposal.choices[0].score, 57);
  assert.equal(w.inspect("nationalWar(world, 'fr')"), false);
  assert.equal(w.command({ type: 'governance-approval', id: request.id, accepted: true }, 'governance-result').result.error, undefined);
  assert.equal(w.inspect("nationalWar(world, 'fr')"), true);
  assert.ok(w.command({ type: 'governance-approval', id: request.id, accepted: true }, 'governance-result').result.error);
  assert.ok(observe(w, 'fr').decisions.some(row => row.action === 'war' && row.adopted === 'accepted'));
});

test('観戦のセーブは観察先を保存せず、ロードと第三国への引き継ぎで国の状態が維持される', async () => {
  const options = { mode: 'grand-fr', control: 'spectator', seed: 1790 };
  const w = await openWorker(artifact, options);
  start(w);
  advance(w, 7);
  const before = w.snapshot();
  observe(w, 'es');
  compare(w.snapshot(), before);
  const restored = await openWorker(artifact, { ...options, save: JSON.parse(JSON.stringify(before)), observe: 'gb' });
  assert.equal(restored.ready.restored, true);
  assert.equal(restored.ready.governance.nation.id, 'gb');
  compare(restored.snapshot(), before);
  restored.command({ type: 'toggle-pause' });
  advance(restored, 3);
  advance(w, 3);
  compare(restored.snapshot(), w.snapshot());

  const legacy = w.snapshot();
  const taken = w.command({ type: 'governance-takeover', country: 'gb' }, 'governance-takeover').save;
  assert.ok(taken);
  const adopted = await openWorker(artifact, { mode: 'grand-gb', save: JSON.parse(JSON.stringify(taken)) });
  assert.equal(adopted.ready.restored, true);
  assert.equal(adopted.ready.governance.actor, 'gb');
  assert.equal(adopted.ready.governance.mode, 'direct');
  compare(adopted.snapshot().nationals, legacy.nationals);
  assert.deepEqual(adopted.snapshot().territory, legacy.territory);
  assert.equal(adopted.ready.time.timestamp, legacy.time.timestamp);
  assert.ok(adopted.ready.time.paused);
});

test('v13は従来の操作国と初期設定を保って移行できる', async () => {
  const w = await openWorker(artifact, { mode: 'grand-pl' });
  const v13 = w.snapshot();
  const { governance, nationalContexts, independentRebels, ...olderShape } = v13;
  const l = await openWorker(artifact, { mode: 'grand-pl', save: { ...olderShape, version: 13 } });
  assert.equal(l.ready.restored, true);
  assert.equal(l.ready.governance.mode, 'direct');
  assert.equal(l.ready.governance.actor, 'pl');
  compare(l.snapshot().nationals, v13.nationals);
  assert.equal(l.snapshot().version, 28);
});

test('建設AIは施工中の候補を事前に除外し、他の工事を選ぶ', async () => {
  const w = await openWorker(artifact, { mode: 'grand-fr', seed: 1790 });
  governance(w, { mode: 'partial', permissions: { construction: { enabled: true, limit: 60000, orders: ['build'] } } });
  const result = w.inspect(`(() => {
    const nation = world.nations.states.fr;
    nation.budget = { net: 1000, spending: 2000 };
    nation.account.treasury = 500000;
    nation.credit = 70;
    nation.inventories.food = { produced: 100, demand: 200 };
    planDomesticAi(world);
    planDomesticAi(world);
    const orders = world.governance.decisions.filter(row => row.country === 'fr' && row.domain === 'construction');
    return { accepted: orders.filter(row => row.adopted === 'accepted').length,
      rejected: orders.filter(row => row.adopted === 'blocked').length,
      sites: [...world.construction.current.values()].map(row => row.provinceId) };
  })()`);
  assert.equal(result.accepted, 2);
  assert.equal(result.rejected, 0);
  assert.equal(new Set(result.sites).size, 2);
});
