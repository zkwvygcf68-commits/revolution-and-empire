import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const phase24 = process.env.PHASE24_ARTIFACT && await loadArtifact(process.env.PHASE24_ARTIFACT);
const day = 24 * HOUR_MS;
const open = (nation = 'fr', save, source = artifact) => openWorker(source, { mode: 'grand-' + nation, atlas: 'expanded', seed: 1790, control: 'direct', save });
const budget = (worker, category) => worker.inspect(`cabinetBudgetRate(world.nations.states[world.governance.actor], ${JSON.stringify(category)})`);
const policy = (worker, axis, choice, emergency = false) => worker.command({ type: 'cabinet-policy', axis, choice, emergency }, 'cabinet-policies').result;
const history = (worker, id, choice) => worker.command({ type: 'strategy-event', id, choice }, 'strategy-result').result;

function passage(worker, days, policiesOnly = true) {
  worker.inspect(`for (let i = 0; i < ${days}; i++) {
    world.time.timestamp += ${day};
    ${policiesOnly ? 'advanceCabinetPolicies(world)' : 'advanceHistory(world)'};
  }`);
}

function jump(worker, stamp, regime, legitimacy = 74) {
  worker.inspect(`(() => {
    world.time.timestamp = ${stamp};
    world.history.day = Math.floor(world.time.timestamp / ${day});
    const actor = world.governance.actor;
    const regime = ${JSON.stringify(regime ?? '')};
    if (regime) {
      world.nations.states[actor].regime = regime;
      transitionNationalPolitics(world, regime);
    }
    world.politics.legitimacy = world.nations.states[actor].government.legitimacy = ${legitimacy};
  })()`);
}

const approval = worker => worker.inspect(`(() => {
  const nation = world.nations.states[world.governance.actor];
  nation.account.treasury = 100000;
  nation.government.legitimacy = world.politics.legitimacy = 80;
  for (const region of world.society.regions.values()) for (const pop of region.pops) pop.anger = 0;
})()`);
const declare = (worker, target, aim) =>
  worker.command({ type: 'world-diplomatic-order', action: 'war', countryId: target, aim }, 'world-diplomatic-result').result;

test('競合する陸軍配分は段階導入され、基礎予算の改定・撤回・ロードで整合する', async () => {
  const worker = await open();
  approval(worker);
  const before = worker.snapshot().nationals.fr.account.treasury;
  const readiness = policy(worker, 'readiness', 'reserve');
  const services = policy(worker, 'services', 'land');
  assert.ok(readiness.title, readiness.error);
  assert.ok(services.title, services.error);
  assert.equal(before - worker.snapshot().nationals.fr.account.treasury, readiness.cost + services.cost);
  assert.equal(budget(worker, 'army'), 100);
  assert.equal(budget(worker, 'storage'), 100);
  passage(worker, 15);
  assert.equal(budget(worker, 'army'), 100);
  assert.equal(budget(worker, 'storage'), 87.5);
  const saved = worker.snapshot();
  const restored = await open('fr', saved);
  assert.ok(restored.ready.restored);
  assert.deepEqual(restored.snapshot().nationals.fr.cabinetPolicies, saved.nationals.fr.cabinetPolicies);
  passage(restored, 15);
  assert.equal(budget(restored, 'army'), 100);
  assert.equal(budget(restored, 'storage'), 75);
  assert.ok(restored.inspect("executeFiscalPolicy(world,'fr',{type:'budget-plan',category:'army',rate:75}).title"));
  assert.equal(budget(restored, 'army'), 75);
  passage(restored, 75);
  assert.ok(policy(restored, 'readiness', null).title);
  assert.equal(budget(restored, 'army'), 75);
  passage(restored, 21);
  assert.equal(budget(restored, 'army'), 100);
  assert.equal(budget(restored, 'storage'), 100);
  assert.equal(restored.snapshot().nationals.fr.fiscal.budgets.army, 75);
});

test('議会の支持不足、非常措置、行政停滞、混合委任を同じ政策命令で検証する', async () => {
  const worker = await open();
  approval(worker);
  worker.inspect(`for (const region of world.society.regions.values()) for (const pop of region.pops) pop.anger = 100;
    world.nations.states.fr.fiscal.stage='liquidity';`);
  assert.match(policy(worker, 'investment', 'relief').error, /支持/);
  const legitimacy = worker.snapshot().nationals.fr.government.legitimacy;
  const emergency = policy(worker, 'investment', 'relief', true);
  assert.equal(emergency.duration, 7);
  assert.equal(worker.snapshot().nationals.fr.government.legitimacy, legitimacy - 5);
  worker.inspect("world.nations.states.fr.government.administration = .25");
  passage(worker, 4);
  assert.equal(budget(worker, 'relief'), 100);
  worker.inspect("world.nations.states.fr.government.administration = .9");
  passage(worker, 7);
  assert.equal(budget(worker, 'relief'), 125);
  worker.command({ type: 'governance-config', mode: 'partial', permissions: {
    politics: { enabled: true, limit: 30000, orders: ['cabinet-policy'] },
    budget: { enabled: true, limit: 1, orders: ['budget-plan'] },
  } }, 'governance-result');
  approval(worker);
  assert.match(policy(worker, 'services', 'land').error, /委任/);
  const order = worker.inspect("issueAiOrder(world,'fr',{type:'cabinet-policy',axis:'services',choice:'land'})");
  assert.ok(order.error);
  assert.equal(worker.snapshot().nationals.fr.cabinetPolicies.services, undefined);
});

test('旧v27で競合していた予算を移行し、手動で指定した別費目を引き継ぐ', { skip: !phase24 }, async () => {
  const old = await open('fr', undefined, phase24);
  assert.ok(policy(old, 'readiness', 'reserve').title);
  assert.ok(policy(old, 'services', 'land').title);
  old.inspect("executeFiscalPolicy(world,'fr',{type:'budget-plan',category:'education',rate:50})");
  const original = old.snapshot();
  assert.equal(original.version, 27);
  assert.equal(original.nationals.fr.fiscal.budgets.army, 125);
  const next = await open('fr', original);
  assert.ok(next.ready.restored);
  assert.equal(next.snapshot().version, 29);
  assert.equal(budget(next, 'army'), 100);
  assert.equal(budget(next, 'education'), 50);
  assert.equal(next.snapshot().nationals.fr.account.treasury, original.nationals.fr.account.treasury);
});

test('Phase 24 and Phase 25 use the same delegation approval keys', {
  skip: !phase24 || !process.env.PHASE25_ARTIFACT,
}, async () => {
  const old = await open('fr', undefined, phase24);
  const next = await open('fr', old.snapshot(), await loadArtifact(process.env.PHASE25_ARTIFACT));
  assert.ok(next.ready.restored);
  const approvalKey = "governanceOrderKey('fr', { type:'war', target:'at' })";
  assert.equal(next.inspect(approvalKey), old.inspect(approvalKey));
});

test('ヴァレンヌの危機は首都・立憲政権・在位と緊張を要し、決定前に人物の状態を再確認する', async () => {
  const worker = await open();
  jump(worker, Date.UTC(1791, 5, 20), 'constitutional', 46);
  worker.inspect(`world.history.events.estates={ country:'fr', choice:'assembly', opened:Date.UTC(1789,4,5), expires:Date.UTC(1789,4,19), resolvedAt:Date.UTC(1789,4,5) };
    world.people.courts.fr.head='louis-xvi';`);
  passage(worker, 1, false);
  assert.equal(worker.snapshot().history.events.varennes.choice, null);
  worker.inspect("world.people.persons['louis-xvi'].status='dead'");
  assert.ok(history(worker, 'varennes', 'supervise').error);
  worker.inspect("world.people.persons['louis-xvi'].status='living'");
  const before = worker.snapshot().people.persons['louis-xvi'].influence;
  assert.ok(history(worker, 'varennes', 'supervise').title);
  const save = worker.snapshot();
  assert.equal(save.people.persons['louis-xvi'].influence, Math.max(0, before - 12));
  assert.equal(save.history.events.varennes.causalEvidence.person, 'louis-xvi');
});

test('ブリュメールの文民首班は影響力と閣内人脈を得た場合にのみ成立する', async () => {
  const worker = await open();
  jump(worker, Date.UTC(1800, 0, 5), 'directory', 50);
  worker.inspect(`world.people.persons.sieyes.influence=20;
    world.people.courts.fr.offices.interior='barras';
    world.people.persons.sieyes.ties.barras=75;
    world.politics.seats={constitutional:64,aristocrats:4,popular:16,rural:16};
    world.politics.legitimacy=48;`);
  passage(worker, 1, false);
  assert.ok(history(worker, 'brumaire', 'civilian').error);
  worker.inspect("world.people.persons.sieyes.influence=72");
  assert.ok(history(worker, 'brumaire', 'civilian').title);
  const save = worker.snapshot();
  assert.equal(save.people.courts.fr.head, 'sieyes');
  assert.equal(save.nationals.fr.regime, 'directory');
  assert.ok(save.history.events.brumaire.executiveEvidence.allies.includes('barras'));
});

test('ナイル遠征は実際の交戦・占領・派遣部隊がそろった時点で一度だけ記録される', async () => {
  const worker = await open();
  jump(worker, Date.UTC(1799, 0, 5));
  assert.ok(declare(worker, 'ot').title);
  passage(worker, 1, false);
  assert.equal(worker.snapshot().history.events['egyptian-campaign'], undefined);
  worker.inspect("world.military.territory.get('alexandria').controllerId='fr'");
  passage(worker, 1, false);
  assert.equal(worker.snapshot().history.events['egyptian-campaign'], undefined);
  worker.inspect("[...world.military.troops.values()].find(row=>row.countryId==='fr').provinceId='alexandria'");
  passage(worker, 1, false);
  const event = worker.snapshot().history.events['egyptian-campaign'];
  assert.equal(event.choice, 'recorded');
  assert.deepEqual(event.causalEvidence.provinces, ['alexandria']);
  passage(worker, 3, false);
  assert.deepEqual(worker.snapshot().history.events['egyptian-campaign'], event);
});

test('アミアン型の講和は英仏の署名を読み取り、日付の到来だけでは発生しない', async () => {
  const worker = await open();
  jump(worker, Date.UTC(1802, 2, 23));
  assert.ok(declare(worker, 'gb').title);
  passage(worker, 1, false);
  assert.equal(worker.snapshot().history.events.amiens, undefined);
  const treaty = worker.inspect(`(() => {
    const pair = bilateral(world,'fr','gb');
    pair.war.since = world.time.timestamp - 200*${day};
    world.nations.states.gb.fatigue=75;
    return concludeCongress(world,'fr',{ warId:pair.war.id, opponent:'gb', clauses:[] });
  })()`);
  assert.ok(treaty.title, treaty.error);
  passage(worker, 1, false);
  assert.ok(history(worker, 'amiens', 'armistice').title);
  const save = worker.snapshot();
  assert.equal(save.history.events.amiens.causalEvidence.treaty, save.relations.settlements.at(-1).id);
  assert.deepEqual(save.relations.settlements.at(-1).signatories.sort(), ['fr', 'gb']);
});

test('分割と植民地独立を実際の状態から記録する', async () => {
  const worker = await open('pl');
  jump(worker, Date.UTC(1800, 3, 12));
  passage(worker, 1, false);
  assert.equal(worker.snapshot().history.events['polish-partition'], undefined);
  worker.inspect(`(() => {
    const territory = world.territory.filter(row=>row.ownerId==='pl' && row.id!=='warsaw');
    transferSovereignProvince(world,territory[0],'pl','at','cession');
    transferSovereignProvince(world,territory[1],'pl','pr','cession');
  })()`);
  passage(worker, 1, false);
  const partition = worker.snapshot().history.events['polish-partition'];
  assert.equal(partition.choice, 'recorded');
  assert.deepEqual(partition.causalEvidence.recipients.sort(), ['at','pr']);
  assert.equal(worker.snapshot().history.events['haitian-revolution'], undefined);
  worker.inspect('world.colonies["saint-domingue"].independent=true');
  passage(worker, 1, false);
  assert.deepEqual(worker.snapshot().history.events['haitian-revolution'].causalEvidence.colonies, ['saint-domingue']);
});

test('テルミドールの反動は非常統治の成立と政治危機を前提に共和政へ権限を戻せる', async () => {
  const worker = await open();
  jump(worker, Date.UTC(1794, 6, 28), 'terror', 48);
  passage(worker, 1, false);
  assert.equal(worker.snapshot().history.events.thermidor, undefined);
  worker.inspect(`world.history.events.terror={ country:'fr', choice:'terror', opened:Date.UTC(1793,5,2),
    expires:Date.UTC(1793,5,16), resolvedAt:Date.UTC(1793,5,2) }`);
  passage(worker, 1, false);
  assert.ok(history(worker, 'thermidor', 'withdraw').title);
  assert.equal(worker.snapshot().nationals.fr.regime, 'republic');
});

test('対仏連合の記録は同じ戦争の参戦国を数え、別々の宣戦を寄せ集めない', async () => {
  const worker = await open();
  jump(worker, Date.UTC(1805, 4, 1));
  assert.ok(declare(worker, 'at').title);
  assert.ok(declare(worker, 'gb').title);
  assert.ok(declare(worker, 'ru').title);
  passage(worker, 1, false);
  assert.equal(worker.snapshot().history.events['coalition-campaign'], undefined);
  worker.inspect(`(() => {
    const pair = bilateral(world,'fr','at');
    bilateral(world,'fr','gb').war.conflictId=pair.war.conflictId;
    bilateral(world,'fr','ru').war.conflictId=pair.war.conflictId;
  })()`);
  passage(worker, 1, false);
  assert.deepEqual(worker.snapshot().history.events['coalition-campaign'].causalEvidence.opponents.sort(), ['at','gb','ru']);
});

test('戦後会議は実際の署名者と条項を照合する', async () => {
  const worker = await open('at');
  jump(worker, Date.UTC(1814, 4, 1));
  worker.inspect(`world.relations.settlements.push({ id:42, endedAt:world.time.timestamp,
    signatories:['at','fr','ru','gb'], clauses:[] })`);
  passage(worker, 1, false);
  assert.equal(worker.snapshot().history.events['vienna-congress'], undefined);
  worker.inspect(`world.relations.settlements.at(-1).clauses.push({ kind:'commerce',from:'fr',to:'at' })`);
  passage(worker, 1, false);
  assert.deepEqual(worker.snapshot().history.events['vienna-congress'].causalEvidence.signatories, ['at','fr','ru','gb']);
});

test('委任した国内AIは食料危機を評価し、自国の政治手続きを通じて救済を採択する', async () => {
  const worker = await open('pt');
  approval(worker);
  worker.command({ type: 'governance-config', mode: 'delegated' }, 'governance-result');
  worker.inspect(`(() => {
    const n = world.nations.states.pt;
    n.budget = { spending:30, net:0, appropriations:{} };
    const crises = { food:90, revolution:30, bankruptcy:20, capital:0,supply:0,blockade:0 };
    planCabinet(world,'pt',{ goal:'survival', crises });
  })()`);
  const save = worker.snapshot();
  assert.equal(save.nationals.pt.cabinetPolicies.investment.choice, 'relief');
  assert.equal(save.nationals.pt.cabinetPolicies.investment.progress, 0);
  assert.ok(save.governance.decisions.some(row => row.country === 'pt' && row.action === 'cabinet-policy' && row.adopted === 'accepted'));
});
