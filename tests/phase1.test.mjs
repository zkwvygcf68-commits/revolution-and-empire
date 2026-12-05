import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR_MS, loadArtifact, openWorker } from './support/worker-harness.mjs';

const artifact = await loadArtifact();
const open = (id, save) => openWorker(artifact, { mode: 'grand-' + id, save });
const day = 24 * HOUR_MS;

function play(session, until) {
  while (session.time.timestamp < until && !session.time.ended) {
    if (session.time.paused) session.command({ type: 'toggle-pause' });
    session.tick();
  }
  assert.equal(session.time.timestamp, until);
}

function fixtureTime(save, timestamp) {
  save.time.timestamp = timestamp;
  save.development.month = new Date(save.time.timestamp).getUTCFullYear() * 12 + new Date(save.time.timestamp).getUTCMonth();
  const index = Math.floor(timestamp / day);
  save.economy.lastSettledDay = index;
  save.society.day = index;
  save.diplomacy.day = index;
  save.maritime.day = index;
  save.history.day = index;
}

function verifyFiscalLedger(ledger) {
  assert.equal(ledger.revenue - ledger.spending - ledger.investment, ledger.net);
  assert.equal(ledger.startingTreasury + ledger.net + ledger.borrowing - ledger.repayment + ledger.unpaid, ledger.endingTreasury);
}

function verifyInventoryLedger(ledger) {
  assert.equal(ledger.start + ledger.produced + ledger.imports - ledger.exports - ledger.used - ledger.spoilage - ledger.discarded, ledger.end);
  assert.ok(ledger.end >= 0 && ledger.end <= ledger.capacity);
}

test('all starting countries have player-independent opening accounts and POP totals', async () => {
  const sessions = await Promise.all(['fr', 'gb', 'es'].map(id => open(id)));
  const reference = sessions[0].snapshot().nationals;
  assert.equal(Object.keys(reference).length, 28);
  assert.equal(reference.fr.debt, 4700000);
  for (const [index, player] of ['fr', 'gb', 'es'].entries()) {
    const state = sessions[index].snapshot();
    assert.deepEqual(state.nationals, reference);
    assert.equal(state.economy.account.civilianPopulation, [280000, 97000, 105000][index]);
    assert.deepEqual(state.economy.account, state.nationals[player].account);
    const actual = state.society.regions.flatMap(([, region]) => region.pops).reduce((n, pop) => n + pop.size, 0);
    assert.equal(actual, state.economy.account.civilianPopulation);
  }
});

test('daily deficit draws on savings or accrues unpaid obligations when credit is insufficient', async () => {
  const start = await open('fr');
  const save = start.snapshot();
  save.economy.account.treasury = 0;
  const healthy = await open('fr', save);
  save.nationals.fr.credit = 8;
  const insolvent = await open('fr', save);
  for (const session of [healthy, insolvent]) play(session, start.time.timestamp + day);
  const financed = healthy.snapshot().nationals.fr;
  const distressed = insolvent.snapshot().nationals.fr;
  assert.ok(financed.budget.borrowing > 0);
  assert.equal(financed.debt, 4700000 + financed.budget.borrowing);
  assert.equal(distressed.budget.borrowing, 0);
  assert.ok(distressed.budget.unpaid > 0);
  assert.equal(distressed.budget.debtReduction, 0);
  assert.ok(distressed.currency < 1);
  assert.equal(distressed.fiscal.stage, 'liquidity');
  assert.equal(distressed.budget.arrearsEnd, distressed.budget.unpaid);
  assert.equal(distressed.defaults, 0);
  assert.equal(distressed.debt, 4700000);
  verifyFiscalLedger(financed.budget);
  verifyFiscalLedger(distressed.budget);
});

test('England grain trade conserves goods and payments across two sovereign ledgers', async () => {
  const session = await open('gb');
  session.command({ type: 'trade-order', action: 'contract', countryId: 'fr', good: 'food', units: 5000 }, 'maritime-result');
  play(session, session.time.timestamp + day);
  const state = session.snapshot();
  const buyer = state.nationals.gb;
  const seller = state.nationals.fr;
  const receipt = state.maritime.lastTrade['fr:food'];
  assert.equal(receipt.units, 5000);
  assert.equal(buyer.inventories.food.imports, seller.inventories.food.exports);
  assert.equal(buyer.budget.imports, receipt.cost);
  assert.equal(seller.budget.exports, receipt.cost);
  for (const country of [buyer, seller]) {
    verifyFiscalLedger(country.budget);
    for (const ledger of Object.values(country.inventories)) verifyInventoryLedger(ledger);
  }
});

test('temporary loss of London reduces tax and legitimacy, postpones elections, and changes the ending', async () => {
  const start = await open('gb');
  const save = start.snapshot();
  const election = save.politics.nextElection;
  fixtureTime(save, election - HOUR_MS);
  save.territory.find(area => area.id === 'london').controllerId = 'rev';
  save.military.troops.find(([id]) => id === 'british-home')[1].provinceId = 'york';
  const session = await open('gb', save);
  play(session, election);
  const lost = session.snapshot();
  assert.equal(lost.nationals.gb.government.status, 'relocated');
  assert.notEqual(lost.nationals.gb.government.seat, 'london');
  assert.ok(lost.nationals.gb.budget.tax < start.ready.economy.flows.tax * .5);
  assert.equal(lost.politics.lastElection, null);
  assert.ok(lost.politics.legitimacy < start.ready.politics.legitimacy);
  const blocked = session.command({ type: 'political-bill', bill: 'tax', route: 'regular' }, 'politics-result');
  assert.match(blocked.result.error, /首都/);
  const ending = session.ready.campaign.end;
  fixtureTime(lost, ending - HOUR_MS);
  const final = await open('gb', lost);
  play(final, ending);
  assert.equal(final.snapshot().campaign.outcome.kind, 'relocation');
});

test('France can change political institutions when the player governs Britain', async () => {
  const start = await open('gb');
  const save = start.snapshot();
  const estates = Date.UTC(1789, 4, 5);
  fixtureTime(save, estates - HOUR_MS);
  save.strategy.mode = 'historical';
  const session = await open('gb', save);
  play(session, estates);
  const state = session.snapshot();
  assert.equal(state.history.events.estates.choice, 'assembly');
  assert.equal(state.nationals.fr.regime, 'constitutional');
  assert.equal(state.politics.regimeId, 'westminster');
  assert.ok(state.campaign.journal.some(row => row.title === '三部会と財政危機'));

  const war = Date.UTC(1792, 3, 20);
  fixtureTime(state, war - HOUR_MS);
  const later = await open('gb', state);
  play(later, war);
  const begun = later.snapshot();
  assert.equal(begun.history.events.war1792.choice, 'declare');
  assert.equal(begun.relations.pairs['at:fr'].war.attacker, 'fr');
  assert.equal(begun.relations.pairs['at:fr'].war.defender, 'at');
  assert.equal(begun.diplomacy.nations.some(([id, entry]) => id === 'fr' && entry.atWar), false);
});

test('inactive dates alone leave war fatigue low while losses and occupation increase it', async () => {
  const start = await open('fr');
  const save = start.snapshot();
  save.military.troops = save.military.troops.filter(([, army]) => army.countryId === 'fr');
  const quiet = await open('fr', save);
  const combat = await open('fr', save);
  for (const session of [quiet, combat]) session.command({ type: 'naval-war', countryId: 'at' }, 'maritime-result');
  quiet.command({ type: 'set-speed', speed: 24 });
  play(quiet, start.time.timestamp + 220 * day);
  const fatigue = new Map(quiet.snapshot().diplomacy.nations).get('at').fatigue;
  assert.ok(fatigue < 18, `Idle fatigue: ${fatigue}`);
  const injured = combat.snapshot();
  injured.military.nationalCasualties.push(['at', 5600]);
  injured.territory.find(area => area.id === 'vienna').controllerId = 'fr';
  const pressured = await open('fr', injured);
  play(pressured, start.time.timestamp + day);
  assert.ok(new Map(pressured.snapshot().diplomacy.nations).get('at').fatigue > fatigue + 15);
});

test('revolution splits population and stores and can take over a government', async () => {
  const start = await open('fr');
  const save = start.snapshot();
  const regional = new Map(save.society.regions).get('paris-basin');
  for (const pop of regional.pops) pop.anger = 100;
  regional.highDays = 3;
  Object.assign(regional.movement, { stage: 'split', organization: 78, radicalism: 65 });
  const rebelStart = await open('fr', save);
  play(rebelStart, start.time.timestamp + day);
  const rebel = rebelStart.snapshot();
  const rebellion = new Map(rebel.society.regions).get('paris-basin').rebellion;
  assert.ok(rebellion.split.soldiers > 0);
  assert.equal(rebel.economy.account.civilianPopulation + rebel.nationals.rev.account.civilianPopulation +
    rebellion.split.soldiers, start.ready.economy.account.civilianPopulation);
  assert.ok(rebel.nationals.rev.account.treasury > 0);
  for (const area of rebel.territory) if (area.ownerId === 'fr') area.controllerId = 'rev';
  rebel.military.troops = rebel.military.troops.filter(([, army]) => army.countryId !== 'fr');
  rebel.land.shipments = rebel.land.shipments.filter(row => row.country !== 'fr');
  rebel.society.civilWar = true;
  rebel.nationals.fr.revolutionSince = rebel.time.timestamp - 60 * day;
  const loss = await open('fr', rebel);
  play(loss, rebel.time.timestamp + day);
  const result = loss.snapshot();
  assert.ok(result.nationals.fr.revolution);
  assert.equal(result.politics.regimeId, 'republic');
  assert.equal(result.society.civilWar, false);
  assert.equal(result.territory.find(area => area.id === 'paris').controllerId, 'fr');
});

test('v5 save retains the player ledger and the new format retains pending events and constitutional state', async () => {
  const old = await open('gb');
  const v5 = old.snapshot();
  v5.version = 5;
  delete v5.nationals;
  delete v5.history;
  v5.economy.account.treasury = 543210;
  const migrated = await open('gb', v5);
  assert.ok(migrated.ready.restored);
  assert.equal(migrated.ready.economy.account.treasury, 543210);
  assert.equal(migrated.snapshot().version, 18);

  const start = await open('fr');
  const save = start.snapshot();
  const date = Date.UTC(1789, 4, 5);
  fixtureTime(save, date - HOUR_MS);
  const session = await open('fr', save);
  play(session, date);
  const copy = await open('fr', session.snapshot());
  assert.ok(copy.ready.restored);
  assert.equal(copy.ready.strategy.events.find(event => event.id === 'estates').selected, null);
  copy.command({ type: 'strategy-event', id: 'estates', choice: 'assembly' }, 'strategy-result');
  const resumed = await open('fr', copy.snapshot());
  assert.equal(resumed.ready.politics.regimeId, 'constitutional');
  assert.equal(resumed.ready.strategy.events.find(event => event.id === 'estates').selected, 'assembly');
});

test('army AI marches to a weakly held front and the resulting battle records real losses', async () => {
  const start = await open('fr');
  const save = start.snapshot();
  const [, north] = save.military.troops.find(([id]) => id === 'north');
  north.soldiers = 22000;
  const [, rhine] = save.military.troops.find(([id]) => id === 'rhine');
  rhine.provinceId = 'reims';
  rhine.soldiers = 2300;
  const session = await open('fr', save);
  session.command({ type: 'naval-war', countryId: 'at' }, 'maritime-result');
  play(session, session.time.timestamp + 7 * day);
  const state = session.snapshot();
  const reports = state.campaign.journal.filter(row => row.title === 'ランスの会戦');
  assert.ok(reports.length > 0, 'The AI must reach the defended position');
  assert.ok(new Map(state.military.nationalCasualties).get('fr') > 0);
  assert.ok(new Map(state.military.nationalCasualties).get('at') > 0);
  assert.equal(state.territory.find(province => province.id === 'reims').controllerId, 'at');
});
