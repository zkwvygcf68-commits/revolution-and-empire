import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { parseArgs } from 'node:util';
import { defaultArtifact, HOUR_MS, loadArtifact, openWorker, sha256 } from '../support/worker-harness.mjs';

const opening = Date.UTC(1789, 0, 1);
const ending = Date.UTC(1815, 11, 31, 23);
const expectedHours = (ending - opening) / HOUR_MS;
const iso = timestamp => new Date(timestamp).toISOString();

function checkpoint(session, frame) {
  const state = session.snapshot();
  const player = session.ready.definitions.scenario.playerCountryId;
  const capital = state.nationals?.[player]?.government.capital ?? session.ready.definitions.scenario.defaultProvinceId;
  const troops = state.military.troops.map(([, army]) => army);
  const diplomacy = new Map(state.diplomacy.nations);
  const { account } = state.economy;
  const { latest } = frame.campaign;
  assert.ok(Object.values(account).every(Number.isFinite), 'Non-finite player accounts');
  assert.ok(troops.every(army => Number.isFinite(army.soldiers) && army.soldiers >= 0));
  assert.equal(latest.soldiers, troops.filter(army => army.countryId === player).reduce((sum, army) => sum + army.soldiers, 0));
  assert.equal(latest.treasury, account.treasury);
  assert.equal(latest.food, account.food);
  assert.equal(state.military.militaryHours, (frame.time.timestamp - opening) / HOUR_MS);
  if (state.population && state.nationals) {
    for (const national of Object.values(state.nationals)) {
      assert.ok(national.account.civilianPopulation >= national.account.civilianWorkers && national.account.civilianWorkers >= 0);
      assert.ok(Object.values(national.account).every(value => Number.isFinite(value) && value >= 0));
      if (national.budget) {
        const budget = national.budget;
        assert.equal(budget.revenue - budget.spending - budget.investment, budget.net);
        assert.equal(budget.startingTreasury + budget.net + budget.borrowing - budget.repayment + budget.unpaid, budget.endingTreasury);
      }
      for (const goods of Object.values(national.inventories)) {
        assert.equal(goods.start + goods.produced + goods.imports - goods.exports - goods.used - goods.spoilage - goods.discarded, goods.end);
        assert.ok(goods.end >= 0 && goods.end <= goods.capacity);
      }
    }
  }
  if (state.land) {
    const pending = new Map();
    for (const shipment of state.land.shipments) {
      for (const [good, amount] of Object.entries(shipment.goods)) {
        const key = shipment.country + ':' + good;
        pending.set(key, (pending.get(key) ?? 0) + amount);
      }
    }
    for (const [country, totals] of Object.entries(state.land.totals)) {
      for (const [good, row] of Object.entries(totals)) {
        assert.equal(row.dispatched ?? 0, (row.delivered ?? 0) + (row.returned ?? 0) + (row.lost ?? 0) +
          (pending.get(country + ':' + good) ?? 0), 'Military shipments must reconcile');
      }
    }
    for (const army of troops) {
      assert.ok(army.land && Object.values(army.land.stocks).every(qty => Number.isSafeInteger(qty) && qty >= 0));
      if (army.order) assert.ok(Number.isSafeInteger(army.order.arrival), 'Army arrival must be finite');
    }
  }
  if (state.institutions) {
    for (const [id, civic] of Object.entries(state.institutions)) {
      assert.equal(Object.values(civic.seats).reduce((sum, seats) => sum + seats, 0), 100, 'Political seats must reconcile for ' + id);
    }
    const conflicts = new Map();
    for (const pair of Object.values(state.relations.pairs)) {
      if (!pair.war) continue;
      const { id, conflictId, attacker, defender, attackCamp = 0 } = pair.war;
      const sides = conflicts.get(conflictId ?? id) ?? new Map();
      for (const [country, side] of [[attacker, attackCamp], [defender, 1 - attackCamp]]) {
        assert.ok(!sides.has(country) || sides.get(country) === side, 'A party cannot fight on both sides of the same war');
        sides.set(country, side);
      }
      conflicts.set(conflictId ?? id, sides);
    }
  }
  if (state.ocean) {
    const inTransit = new Map();
    for (const convoy of state.ocean.convoys) {
      for (const [good, amount] of Object.entries(convoy.cargo)) {
        const key = convoy.country + ':' + good;
        inTransit.set(key, (inTransit.get(key) ?? 0) + amount);
      }
    }
    for (const [country, goods] of Object.entries(state.ocean.totals)) {
      for (const [good, row] of Object.entries(goods)) {
        assert.equal(row.dispatched, row.delivered + row.returned + row.lost + (inTransit.get(country + ':' + good) ?? 0),
          'Overseas cargo must reconcile');
      }
    }
    for (const fleet of state.maritime.fleets) {
      assert.ok(Object.values(fleet.hulls).every(count => Number.isSafeInteger(count) && count >= 0));
      assert.equal(fleet.ships, Object.values(fleet.hulls).reduce((total, hulls) => total + hulls, 0));
    }
  }
  return {
    date: iso(frame.time.timestamp),
    treasury: account.treasury,
    food: account.food,
    equipment: account.equipment,
    ore: account.ore,
    population: account.civilianPopulation,
    workers: account.civilianWorkers,
    soldiers: latest.soldiers,
    losses: latest.losses,
    unrest: latest.unrest,
    legitimacy: state.politics.legitimacy,
    regime: state.politics.regimeId,
    civilWar: state.society.civilWar,
    capitalController: state.territory.find(province => province.id === capital).controllerId,
    capital,
    fatigue: state.diplomacy.frenchFatigue,
    ongoingWars: [...diplomacy.values()].filter(nation => nation.atWar).map(nation => nation.id).sort(),
    ...(state.nationals ? {
      finance: { debt: state.nationals[player].debt, credit: state.nationals[player].credit,
        defaults: state.nationals[player].defaults, collection: frame.economy.flows.collection,
        inventoryCapacity: frame.economy.finance.inventories.food?.capacity ?? null },
      government: state.nationals[player].government,
      frenchRegime: state.nationals.fr.regime,
      worldWars: state.history.wars,
      nationalEvents: Object.fromEntries(Object.entries(state.history.events).map(([id, row]) =>
        [id, { choice: row.choice, opened: iso(row.opened), resolvedAt: row.resolvedAt ? iso(row.resolvedAt) : null }])),
    } : {}),
    ...(state.population ? {
      labor: { employed: state.nationals[player].industry?.employed ?? null,
        unemployment: state.nationals[player].industry?.unemployment ?? null,
        industryWorkers: state.nationals[player].industry?.industrialWorkers ?? null },
      monthPopulationChange: state.population.changes[player] ?? null,
      goods: Object.fromEntries(Object.keys(state.nationals[player].market).map(good => [good,
        { stock: account[good], index: state.nationals[player].market[good] }])),
      investment: state.nationals[player].privateInvestments ?? 0,
      facilities: state.economy.industries.filter(([, site]) => site.countryId === player).length,
    } : {}),
    ...(state.land ? { land: { shipmentTotals: state.land.totals[player] ?? {},
      casualtyTypes: state.land.casualtyTypes[player] ?? {},
      sieges: Object.values(state.land.sieges).length } } : {}),
    ...(state.institutions ? { politics: { laws: Object.keys(state.institutions[player].laws),
      totalLaws: Object.values(state.institutions).reduce((sum, row) => sum + Object.keys(row.laws).length, 0),
      independentRevolution: state.independentRevolution,
      congresses: state.relations.counts.congress ?? 0,
      agreements: Object.values(state.relations.pairs).filter(pair => pair.access?.length || pair.guarantees?.length || pair.dynasty || pair.protector).length,
    } } : {}),
    ...(state.development ? { development: {
      completed: Object.keys(state.development.nations[player].completed), spending: state.development.nations[player].spent,
      totalCompleted: Object.values(state.development.nations).reduce((sum, row) => sum + Object.keys(row.completed).length, 0),
      historicalChoices: state.relations.counts['historical-choice'] ?? 0,
    } } : {}),
    ...(state.ocean ? { ocean: {
      shipments: state.ocean.totals[player] ?? {}, battles: state.relations.counts['naval-battle'] ?? 0,
      colonialIndependence: state.relations.counts['colonial-independence'] ?? 0,
      fleets: state.maritime.fleets.filter(fleet => fleet.countryId === player).map(({ id, ships, hulls }) => ({ id, ships, hulls })),
      territoryCount: state.territory.length,
    } } : {}),
    eventsConfigured: session.inspect('world.strategy.nationalEvents.map(event => event.id)'),
    eventsTriggered: Object.keys(state.strategy.events),
    lands: latest.territory,
    taxPerDay: frame.economy.flows.tax,
    netPerDay: frame.economy.flows.net,
    price: latest.price,
    ending: state.campaign.outcome?.kind ?? null,
    state,
  };
}

function allNationRows(session, state, militaryPlayer) {
  const troops = state.military.troops.map(([, army]) => army);
  const relations = new Map(state.diplomacy.nations);
  return session.ready.definitions.countries.map(country => {
    const player = country.id === militaryPlayer;
    const foreign = relations.get(country.id);
    return {
      id: country.id,
      name: country.name,
      ownedProvinces: state.territory.filter(province => province.ownerId === country.id).length,
      controlledProvinces: state.territory.filter(province => province.controllerId === country.id).length,
      soldiers: troops.filter(army => army.countryId === country.id).reduce((total, army) => total + army.soldiers, 0),
      ships: state.maritime.fleets.filter(fleet => fleet.countryId === country.id).reduce((total, fleet) => total + fleet.ships, 0),
      treasury: player ? state.economy.account.treasury : (foreign?.treasury ?? null),
      population: player ? state.economy.account.civilianPopulation : state.nationals?.[country.id]?.account.civilianPopulation ?? null,
      fatigue: player ? state.diplomacy.frenchFatigue : (foreign?.fatigue ?? null),
      atWarWithPlayer: foreign?.atWar ?? null,
    };
  });
}

export async function runBaseline(artifact, country, ai, seed, orders = []) {
  const start = performance.now();
  const session = await openWorker(artifact, { mode: 'grand-' + country, seed });
  assert.equal(session.time.timestamp, opening);
  const initial = checkpoint(session, session.ready);
  session.command({ type: 'strategy-ai-mode', mode: ai }, 'strategy-result');
  session.command({ type: 'set-speed', speed: 2400 });
  for (const { command, response } of orders) {
    const result = session.command(command, response).result;
    assert.ok(!result.error, command.type + ': ' + result.error);
  }
  const annual = [];
  const opponents = new Set();
  const control = new Map(session.ready.territory.map(row => [row.id, row.controllerId]));
  const observations = { autoResumes: 0, batches: 0, firstWarObserved: null, firstCapitalLossObserved: null,
    firstCivilWarObserved: null, capitalControlChanges: [], firstFatigue100Observed: null };
  let year = 1789;
  let finalFrame;
  const batchTimes = [];

  while (!session.time.ended) {
    if (session.time.paused) {
      if (observations.batches) observations.autoResumes++;
      session.command({ type: 'toggle-pause' });
    }
    const batchStart = performance.now();
    const tick = session.tick();
    batchTimes.push(performance.now() - batchStart);
    const time = tick.time.timestamp;
    assert.ok(time <= ending);
    assert.ok(++observations.batches <= expectedHours, 'Worker did not reach the campaign end');
    for (const member of tick.campaign.opponents) opponents.add(member);
    for (const territory of tick.territory) {
      if (territory.id === initial.capital && territory.controllerId !== control.get(initial.capital)) {
        observations.capitalControlChanges.push({ observed: iso(time), controller: territory.controllerId });
        if (territory.controllerId !== country) observations.firstCapitalLossObserved ??= iso(time);
      }
      control.set(territory.id, territory.controllerId);
    }
    if (opponents.size) observations.firstWarObserved ??= iso(time);
    if (tick.economy.finance) {
      const { finance, flows } = tick.economy;
      for (const ledger of Object.values(finance.inventories)) {
        assert.equal(ledger.start + ledger.produced + ledger.imports - ledger.exports - ledger.used - ledger.spoilage - ledger.discarded, ledger.end);
        assert.ok(ledger.end >= 0 && ledger.end <= ledger.capacity);
      }
      if (Object.keys(finance.inventories).length) {
        assert.equal(flows.startingTreasury + flows.net + flows.borrowing - flows.repayment + flows.unpaid, flows.endingTreasury);
      }
    }
    if (tick.society?.civilWar) observations.firstCivilWarObserved ??= iso(time);
    if (tick.diplomacy?.frenchFatigue === 100) observations.firstFatigue100Observed ??= iso(time);
    if (new Date(time).getUTCFullYear() > year || tick.time.ended) {
      const { state, ...sample } = checkpoint(session, tick);
      annual.push(sample);
      year = new Date(time).getUTCFullYear();
    }
    finalFrame = tick;
  }
  assert.equal(session.time.timestamp, ending);
  assert.equal(session.pendingTimers, 0);
  const { state: finalState, ...final } = checkpoint(session, finalFrame);
  delete initial.state;
  batchTimes.sort((a, b) => a - b);
  return {
    country, ai, hours: expectedHours, runtimeMs: Math.round(performance.now() - start), initial, final,
    batchP95Ms: Math.round(batchTimes[Math.floor(batchTimes.length * .95)] * 10) / 10,
    finalSaveBytes: Buffer.byteLength(JSON.stringify(finalState)),
    observedOpponentNames: [...opponents].sort(), observations, annual,
    countries: allNationRows(session, finalState, country),
    ...(finalState.relations ? { seed: finalState.relations.seed, worldActions: finalState.relations.counts,
      thirdCountryPeace: Object.values(finalState.relations.pairs).filter(pair => pair.lastPeace && !pair.countries.includes(country)).map(pair => pair.countries),
      worldWarsEnding: Object.values(finalState.relations.pairs).filter(pair => pair.war).map(pair => pair.countries) } : {}),
    ...(orders.length ? { publicProjects: finalState.construction.projects.flatMap(([, row]) => row.private ? [] : [{
      provinceId: row.provinceId, type: row.type, completedAt: row.completedAt ? iso(row.completedAt) : null,
      consumed: row.consumed ?? null,
    }]) } : {}),
    finalSaveSha256: sha256(JSON.stringify(finalState)),
  };
}

async function runMatrix(artifact, runs, jobs, seed) {
  let next = 0;
  const results = [];
  const work = async () => {
    while (next < runs.length) {
      const index = next++;
      const [country, ai] = runs[index];
      results[index] = await new Promise((resolve, reject) => {
        const worker = new Worker(new URL(import.meta.url), { workerData: { artifact, country, ai, seed } });
        worker.once('message', resolve);
        worker.once('error', reject);
        worker.once('exit', code => {
          if (code !== 0) reject(new Error('Simulation worker exited: ' + code));
        });
      });
      const row = results[index];
      process.stderr.write([country, ai, row.hours + 'h', row.final.treasury.toLocaleString('en-US'),
        row.final.fatigue, row.final.ongoingWars.length].join(' · ') + '\n');
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, runs.length) }, work));
  return results;
}

async function main() {
  const { values } = parseArgs({ options: {
    artifact: { type: 'string' }, seed: { type: 'string' }, revision: { type: 'string' }, out: { type: 'string' },
    country: { type: 'string', multiple: true }, ai: { type: 'string', multiple: true }, jobs: { type: 'string', default: '2' },
  }, strict: true });
  const artifact = await loadArtifact(values.artifact ?? defaultArtifact);
  const probe = await openWorker(artifact, { mode: '1792' });
  const fullCountries = probe.inspect('Object.keys(world.maritime.rules.countries)');
  const aiModes = probe.inspect('[...STRATEGY_AI_MODES].reverse()');
  const countries = values.country ?? fullCountries;
  const modes = values.ai ?? aiModes;
  const jobs = Number(values.jobs);
  assert.ok(countries.every(country => fullCountries.includes(country)), 'Playable countries: ' + fullCountries.join(', '));
  assert.ok(modes.every(ai => aiModes.includes(ai)), 'AI modes: ' + aiModes.join(', '));
  assert.ok(Number.isSafeInteger(jobs) && jobs > 0, 'jobs must be a positive integer');
  const runs = countries.flatMap(country => modes.map(ai => [country, ai]));
  const seed = values.seed === undefined ? undefined : Number(values.seed);
  assert.ok(seed === undefined || (Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff), 'Seed must be an unsigned 32-bit integer');
  const results = await runMatrix(artifact, runs, jobs, seed);
  const report = {
    revision: values.revision ?? null, node: process.version, htmlSha256: artifact.htmlSha256, workerSha256: artifact.workerSha256,
    protocol: 'Published Worker, virtual timers, speed 2400, no orders, resume on automatic pause. Samples are observed at Worker batch boundaries.',
    results,
  };
  const json = JSON.stringify(report, null, 2) + '\n';
  if (values.out) {
    await mkdir(dirname(values.out), { recursive: true });
    await writeFile(values.out, json);
  } else process.stdout.write(json);
}

if (!isMainThread) {
  const { artifact, country, ai, seed } = workerData;
  parentPort.postMessage(await runBaseline(artifact, country, ai, seed));
} else if (import.meta.main) await main();
