import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { arch, platform, availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { HOUR_MS, loadArtifact, openWorker, sha256 } from '../support/worker-harness.mjs';
import { economicAccountsValid } from '../../src/economic-accounts.js';
import { createStrategyAgent, strategies } from '../phase28/agents.mjs';
import { campaignMetrics, observeAiResults } from '../phase28/metrics.mjs';

const { values } = parseArgs({ options: {
  ai: { type: 'string', default: 'historical' }, seed: { type: 'string', default: '1790' },
  out: { type: 'string' }, nation: { type: 'string', default: 'fr' }, artifact: { type: 'string' },
  control: { type: 'string', default: 'spectator' }, 'fixed-observer': { type: 'boolean', default: false },
  'found-province': { type: 'string' }, atlas: { type: 'string', default: 'expanded' },
  'cabinet-agent': { type: 'string' },
  'strategy-agent': { type: 'string' }, difficulty: { type: 'string' },
  hours: { type: 'string' }, metrics: { type: 'boolean', default: false },
} });
const { ai, out, control } = values;
const seed = Number(values.seed);
assert.ok(out && ['adaptive', 'historical'].includes(ai) && ['spectator', 'delegated', 'partial', 'direct'].includes(control));
assert.ok(Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff);
const agent = values['cabinet-agent'];
if (agent) assert.ok(control === 'direct' && ['markets', 'military'].includes(agent));
const strategyName = values['strategy-agent'];
if (strategyName) assert.ok(control === 'direct' && !agent && Object.hasOwn(strategies, strategyName));
const hoursLimit = values.hours === undefined ? 236639 : Number(values.hours);
assert.ok(Number.isSafeInteger(hoursLimit) && hoursLimit > 0 && hoursLimit <= 236639);

const started = performance.now();
const artifact = await loadArtifact(values.artifact);
const initialDifficulty = values.difficulty && values.difficulty !== 'standard';
const configureBeforeDelegating = initialDifficulty && ['delegated', 'spectator'].includes(control);
const worker = await openWorker(artifact, { mode: control === 'spectator' ? 'grand-fr' : 'grand-' + values.nation,
  control: values['found-province'] || configureBeforeDelegating ? 'direct' : control,
  observe: values.nation, seed, atlas: values.atlas });
const strategyAgent = strategyName && createStrategyAgent(strategyName, values.nation, worker.ready);
const watchAi = values.metrics && observeAiResults(worker);
if (initialDifficulty) {
  const { result } = worker.command({ type: 'quality-config', difficulty: values.difficulty }, 'quality-result');
  assert.ok(!result.error, result.error);
}
if (configureBeforeDelegating) {
  const { result } = worker.command({ type: 'governance-config', mode: control }, 'governance-result');
  assert.ok(!result.error, result.error);
}
if (control === 'partial') {
  const response = worker.command({ type: 'governance-config', mode: 'partial', permissions: {
    trade: { enabled: true, limit: 5000, orders: ['trade'] },
    construction: { enabled: true, limit: 24000, orders: ['build'] },
  } }, 'governance-result');
  assert.ok(!response.result.error, response.result.error);
}
if (values['found-province']) {
  assert.equal(control, 'delegated');
  const provinceId = values['found-province'];
  const founded = worker.command({ type: 'statehood-order', action: 'charter', provinceId }, 'statehood-result');
  assert.ok(founded.result.country, founded.result.error);
  worker.command({ type: 'governance-config', mode: control }, 'governance-result');
}
const years = [];
let maxSaveBytes = 0;
function census(snapshot, partial = false) {
  const localAdoption = snapshot.development.installations;
  const date = new Date(snapshot.time.timestamp);
  const accountingYear = date.getUTCFullYear() - Number(!partial && date.getUTCMonth() === 0);
  const countries = Object.fromEntries(Object.entries(snapshot.nationals)
    .filter(([, row]) => row.government.status !== 'inactive').map(([id, row]) => {
      const holdings = snapshot.territory.filter(area => area.ownerId === id);
      const soldiers = snapshot.military.troops.filter(([, army]) => army.countryId === id).reduce((sum, [, army]) => sum + army.soldiers, 0);
      for (const policy of Object.values(row.cabinetPolicies ?? {})) {
        if (policy.duration === undefined) continue;
        assert.ok(Number.isSafeInteger(policy.progress) && policy.progress >= 0 && policy.progress <= policy.duration);
        assert.ok(policy.at <= snapshot.time.timestamp, id + ' cabinet dates');
      }
      if (row.annualEconomy) assert.ok(economicAccountsValid(row, snapshot.time.timestamp), id + ' annual accounts');
      for (const value of Object.values(row.account)) assert.ok(Number.isFinite(value) && value >= 0, id + ' stocks');
      assert.ok(row.account.civilianWorkers <= row.account.civilianPopulation, id + ' workforce');
      if (row.budget) {
        const b = row.budget;
        assert.equal(b.net, b.revenue - b.spending - b.investment, id + ' budget');
        assert.equal(b.endingTreasury, b.startingTreasury + b.net + b.borrowing - b.repayment + b.unpaid, id + ' cash settlement');
        if (row.fiscal) {
          assert.equal(b.arrearsEnd, b.arrearsStart + b.unpaid - b.arrearsPaid, id + ' arrears settlement');
          assert.ok(Object.values(row.fiscal.arrears).every(balance => Number.isSafeInteger(balance) && balance >= 0), id + ' arrears balance');
          assert.ok(row.fiscal.foreign.reduce((sum, claim) => sum + claim.principal, 0) <= row.debt, id + ' loan claims');
        }
      }
      for (const stock of Object.values(row.inventories)) {
        assert.equal(stock.end, stock.start + stock.produced + stock.imports - stock.exports - stock.used - stock.spoilage - stock.discarded, id + ' goods settlement');
        for (const key of ['start', 'produced', 'demand', 'end']) {
          if (Object.hasOwn(stock, key)) assert.ok(Number.isFinite(stock[key]) && stock[key] >= 0, id + ' inventory ' + key);
        }
      }
      const institute = snapshot.development.nations[id];
      const adoption = localAdoption ? holdings.filter(area => area.controllerId === id)
        .flatMap(area => Object.entries(localAdoption[area.id] ?? {}).filter(([key]) => institute.completed[key] !== undefined)
          .map(([technology, record]) => ({ province: area.id, technology, level: record.level }))) : undefined;
      if (adoption) assert.ok(adoption.every(record => Number.isSafeInteger(record.level) && record.level >= 1 && record.level <= 100));
      return [id, { treasury: row.account.treasury, food: row.account.food, debt: row.debt, defaults: row.defaults,
        population: row.account.civilianPopulation, soldiers, territory: holdings.length,
        occupied: holdings.filter(area => area.controllerId !== id).length, government: row.government.status,
        seat: row.government.seat, regime: row.regime, credit: row.credit, net: row.budget?.net,
        fiscal: row.fiscal ? { stage: row.fiscal.stage, arrears: Object.values(row.fiscal.arrears).reduce((sum, balance) => sum + balance, 0), restructurings: row.fiscal.restructurings,
          paper: row.fiscal.notes, rate: row.budget?.interestRate, life: row.budget?.life, currency: row.currency, revenues: row.budget?.revenues,
          efficiency: row.budget?.collection } : undefined,
        ...(row.cabinetPolicies ? { cabinetPolicies: row.cabinetPolicies } : {}),
        civilOutcome: row.civilOutcome, annualEconomy: row.annualEconomy?.[accountingYear],
        research: institute.completed, technology: adoption ? {
          spent: institute.spent, rolloutSpent: institute.rolloutSpent, sources: institute.sources, active: institute.active,
          operating: new Set(adoption.map(record => record.province)).size, adoption,
        } : undefined }];
    }));
  const programmes = Object.fromEntries(Object.entries(snapshot.history.events).filter(([, row]) => row.programmeEvidence));
  const colonial = snapshot.atlasEdition === 'expanded' ? Object.fromEntries(Object.entries(snapshot.colonies).map(([id, record]) => {
    const local = record.local;
    assert.equal(local.food, local.openingFood + local.production - local.spoilage - local.consumption - local.discarded - local.loaded, id + ' granary');
    assert.ok(record.treasury >= 0 && local.food >= 0 && local.workers <= local.residents);
    return [id, { local, treasury: record.treasury, administrativeTax: record.lastTax, unrest: record.unrest, independent: record.independent }];
  })) : undefined;
  const remittances = snapshot.ocean?.remittances;
  if (snapshot.reviewArchive) {
    const samples = snapshot.reviewArchive.samples;
    assert.ok(samples.length && samples.length <= 30);
    assert.ok(samples.every((frame, index) => frame.at <= snapshot.time.timestamp && (!index || frame.at > samples[index - 1].at)));
    if (snapshot.version >= 29 && control === 'spectator') {
      const frame = samples.at(-1);
      assert.equal(frame.territory?.length, snapshot.territory.length);
      for (const [id, owner, controller] of frame.territory) {
        assert.ok(typeof id === 'string' && Object.hasOwn(snapshot.nationals, owner) && Object.hasOwn(snapshot.nationals, controller));
      }
    }
  }
  for (const [country, entry] of Object.entries(remittances ?? {})) {
    const afloat = snapshot.ocean.convoys.filter(row => row.country === country).reduce((sum, row) => sum + row.specie, 0);
    assert.equal(entry.dispatched, entry.delivered + entry.returned + entry.lost + afloat, country + ' remittances');
  }
  for (const row of Object.values(programmes)) {
    const evidence = row.programmeEvidence;
    assert.ok(row.choice && Number.isSafeInteger(row.resolvedAt) && row.resolvedAt <= snapshot.time.timestamp);
    assert.ok(Number.isSafeInteger(evidence.cost) && evidence.cost >= 0);
    assert.ok(evidence.target === null || evidence.target !== row.country && snapshot.nationals[evidence.target]);
  }
  const pairs = Object.values(snapshot.relations.pairs);
  const settlements = snapshot.relations.settlements ?? [];
  if (snapshot.version >= 17) for (const [event, choice] of [['brumaire', 'consulate'], ['empire', 'empire']]) {
    const row = snapshot.history.events[event];
    if (row?.choice !== choice) continue;
    const evidence = row.mandateEvidence;
    assert.ok(evidence.effective && !evidence.civilWar && evidence.fieldDays >= 28 && evidence.peak >= 1800);
    assert.ok(evidence.victories > 0 || evidence.occupied >= 2);
    assert.ok(evidence.legislative >= (event === 'empire' ? 65 : 62));
    if (event === 'empire') assert.ok(row.resolvedAt - evidence.officeSince >= 365 * 24 * HOUR_MS);
    else assert.ok(evidence.troops >= 1200);
  }
  for (const row of settlements) {
    assert.ok(row.endedAt >= row.since && row.endedAt <= snapshot.time.timestamp);
    assert.ok(row.clauses.every(clause => clause.from !== clause.to &&
      Object.hasOwn(countries, clause.from) && Object.hasOwn(snapshot.nationals, clause.to)));
  }
  const owners = Object.fromEntries(snapshot.territory.map(area => [area.id, area.ownerId]));
  const changed = Object.entries(owners).filter(([id, owner]) => owner !== openingOwners[id]);
  const signed = settlements.filter(row => row.clauses.length);
  const terms = Object.create(null);
  for (const row of signed) for (const clause of row.clauses) terms[clause.kind] = (terms[clause.kind] ?? 0) + 1;
  const strategic = snapshot.relations.nationalAi;
  const field = snapshot.land?.strategy;
  for (const [country, amount] of Object.entries(field?.reserves ?? {})) {
    assert.ok(Number.isSafeInteger(amount) && amount >= 0 && amount <= snapshot.nationals[country].account.civilianPopulation,
      country + ' trained reserve is a subset of civilians');
  }
  for (const plan of Object.values(field?.countries ?? {})) {
    assert.ok(plan.fronts.every(row => Number.isSafeInteger(row.allocation) && row.allocation >= 0));
    const assigned = [...plan.reserveArmyIds, ...plan.fronts.flatMap(row => row.armyIds)];
    assert.equal(new Set(assigned).size, assigned.length, 'armies have unique field assignments');
  }
  const losses = field ? snapshot.land.casualtyTypes : undefined;
  const landSupply = snapshot.land?.totals;
  if (landSupply) {
    const tally = event => Object.values(landSupply).reduce((sum, row) => sum + (row.food?.[event] ?? 0), 0);
    assert.equal(tally('foraged'), tally('requisitioned'), 'requisition debits the owner exactly once');
  }
  const navalLogistics = Object.fromEntries(snapshot.maritime.fleets.flatMap(fleet => {
    if (!fleet.rationLedger) return [];
    const { loaded, consumed, lost } = fleet.rationLedger;
    assert.equal(loaded, consumed + lost + fleet.rations, fleet.id + ' afloat rations');
    return [[fleet.id, { owner: fleet.countryId, ships: fleet.ships, crewStores: fleet.rations, loaded, consumed, lost }]];
  }));
  const statehood = snapshot.statehood;
  for (const [id, row] of Object.entries(statehood?.foundations ?? {})) {
    const country = snapshot.nationals[id];
    assert.ok(country && row.provinces.includes(row.capital), id + ' founded territory');
    if (country.government.status === 'annexed') {
      assert.equal(country.government.seat, null);
      assert.equal(countries[id].soldiers, 0);
    }
  }
  for (const [country, court] of Object.entries(snapshot.people?.courts ?? {})) {
    assert.ok(snapshot.nationals[country], country + ' court must have a country');
    for (const id of [court.head, ...Object.values(court.offices), court.regent === 'council' ? null : court.regent].filter(Boolean)) {
      assert.equal(snapshot.people.persons[id].status, 'living', id + ' office requires a living person');
    }
    if (snapshot.nationals[country].government.status === 'annexed') {
      assert.equal(court.head, null, country + ' annexed monarchy');
      assert.deepEqual(court.offices, {}, country + ' annexed cabinet');
    }
  }
  for (const [id, person] of Object.entries(snapshot.people?.persons ?? {})) {
    if (person.spouse) assert.equal(snapshot.people.persons[person.spouse].spouse, id, id + ' marriage reciprocity');
    if (person.status !== 'living') {
      assert.ok(!snapshot.military.troops.some(([, troop]) => troop.soldiers > 0 && troop.generalId === id), id + ' active field command');
      assert.ok(!snapshot.maritime.fleets.some(fleet => fleet.ships > 0 && fleet.admiralId === id), id + ' active naval command');
    }
  }
  const strategies = strategic ? Object.fromEntries(Object.entries(strategic.plans).map(([id, plan]) => {
    assert.ok(Number.isSafeInteger(plan.until) && plan.since < plan.until && plan.policy.armyTarget >= 0);
    assert.ok(Object.values(plan.crises).every(level => Number.isFinite(level) && level >= 0 && level <= 100));
    return [id, { goal: plan.goal, priority: plan.priority, policy: plan.policy, foodDays: plan.foodDays,
      diplomacy: strategic.decisions[id] ?? null }];
  })) : undefined;
  return { date: new Date(snapshot.time.timestamp).toISOString(), countries, openWars: pairs.filter(row => row.war).map(row => row.war),
    people: snapshot.people ? {
      courts: Object.fromEntries(Object.entries(snapshot.people.courts).filter(([, row]) => row.head || row.claim || Object.keys(row.offices).length)),
      activeBonds: snapshot.people.bonds.filter(row => row.ended === null), deaths: Object.values(snapshot.people.persons).filter(row => row.status === 'dead').length,
    } : undefined,
    counts: snapshot.relations.counts, programmes, colonial, remittances, history: snapshot.history.events, career: snapshot.history.people.napoleon,
    strategies, field, losses, landSupply, navalLogistics, realmCouncils: snapshot.realmCouncils,
    focusCampaigns: snapshot.focusCampaigns,
    nationalCouncilMinutes: snapshot.nationalCouncilMinutes,
    statutes: Object.fromEntries(Object.entries(snapshot.institutions ?? {}).flatMap(([id, row]) =>
      row.statutes || row.bill || row.statuteArchive ? [[id, { active: row.statutes, bill: row.bill, archive: row.statuteArchive }]] : [])),
    statehood: statehood ? { foundations: statehood.foundations,
      transformations: statehood.transformations, formations: statehood.formations, integrationCount: Object.keys(statehood.territories).length } : undefined,
    domestic: { warsStarted: snapshot.governance?.timeline.filter(row => row.kind === 'civil-war-start').length ?? 0,
      warsRemaining: Object.keys(snapshot.nationals).filter(id =>
        id === snapshot.governance?.actor ? snapshot.society.civilWar : snapshot.nationalContexts?.[id]?.society.civilWar) },
    settlementSummary: { count: settlements.length, white: settlements.length - signed.length,
      purposesAttained: settlements.filter(row => row.goals[row.attacker]?.fulfilled).length, terms, changed },
  };
}

const initialSave = worker.snapshot();
const openingOwners = Object.fromEntries(initialSave.territory.map(area => [area.id, area.ownerId]));
worker.command({ type: 'strategy-ai-mode', mode: ai }, 'strategy-result');
worker.command({ type: 'set-speed', speed: 2400 });
worker.command({ type: 'toggle-pause' });
const opening = worker.time.timestamp;
const limit = opening + hoursLimit * HOUR_MS;
const batches = [];
let nextYear = Date.UTC(1790, 0, 1);
let nextReview = opening;
const cabinetDecisions = [];
if (strategyAgent) strategyAgent.review(worker);
while (!worker.time.ended && worker.time.timestamp < limit) {
  if (worker.time.paused) {
    assert.ok(['direct', 'partial'].includes(control), 'Unexpected automatic pause in an autonomous world');
    worker.command({ type: 'toggle-pause' });
  }
  const batch = performance.now();
  const tick = worker.tick();
  batches.push(performance.now() - batch);
  if (watchAi) watchAi.sample();
  if (strategyAgent) strategyAgent.update(tick);
  if (strategyAgent && !worker.time.ended && worker.time.timestamp >= nextReview + 30 * 24 * HOUR_MS) {
    nextReview = worker.time.timestamp;
    strategyAgent.review(worker);
  }
  if (agent && !worker.time.ended && worker.time.timestamp >= nextReview) {
    nextReview = worker.time.timestamp + 30 * 24 * HOUR_MS;
    const nation = worker.snapshot().nationals[values.nation];
    const { policies } = worker.command({ type: 'cabinet-policies' }, 'cabinet-policies');
    const reserve = nation.account.food / Math.max(1, nation.account.civilianWorkers);
    const stressed = ['liquidity', 'suspension', 'negotiation', 'insolvent'].includes(nation.fiscal.stage);
    const decisions = agent === 'markets' ? [
      ['commerce', reserve < 6 || stressed ? 'open' : 'protect'], ['investment', reserve < 6 || stressed ? 'relief' : 'works'],
      ['administration', stressed ? 'central' : 'local'],
    ] : [['services', nation.fatigue > 20 ? 'sea' : 'land'], ['readiness', stressed ? 'reserve' : 'prepare'],
      ['diplomacy', nation.fatigue > 20 || stressed ? 'balance' : 'expand']];
    for (const [axis, choice] of decisions) {
      const group = policies.find(row => row.axis === axis);
      const option = group.options.find(row => row.choice === choice);
      if (group.active === choice || option.error) continue;
      const { result } = worker.command({ type: 'cabinet-policy', axis, choice }, 'cabinet-policies');
      cabinetDecisions.push({ at: worker.time.timestamp, axis, choice, reserve, stressed, result: result.error ?? result.title });
    }
  }
  if (worker.time.timestamp >= nextYear || worker.time.ended) {
    const snapshot = worker.snapshot();
    years.push(census(snapshot));
    maxSaveBytes = Math.max(maxSaveBytes, Buffer.byteLength(JSON.stringify(snapshot)));
    nextYear = Date.UTC(new Date(worker.time.timestamp).getUTCFullYear() + 1, 0, 1);
    if (control === 'spectator' && !values['fixed-observer']) {
      const candidates = worker.ready.governance.candidates;
      worker.command({ type: 'governance-observe', country: candidates[years.length % candidates.length].id }, 'governance-state');
    }
    if (years.length % 5 === 0) console.error(ai, seed, years.at(-1).date);
  }
}
const save = worker.snapshot();
const hours = (worker.time.timestamp - opening) / HOUR_MS;
if (hoursLimit === 236639) assert.equal(hours, 236639);
else if (years.at(-1)?.date !== new Date(save.time.timestamp).toISOString()) years.push(census(save, true));
maxSaveBytes = Math.max(maxSaveBytes, Buffer.byteLength(JSON.stringify(save)));
const assessment = save.time.ended && save.reviewArchive ? worker.command({ type: 'world-statistics', metric: 'population', focus: values.nation }, 'world-statistics').view.review : null;
if (assessment) {
  assert.ok(assessment.complete && assessment.score >= 0 && assessment.score <= 100);
  assert.equal(save.reviewArchive.samples.at(-1).at, save.time.timestamp);
}
const assessments = save.time.ended && save.version >= 29 && control === 'spectator' ? worker.inspect(
  "Object.fromEntries(['fr','gb','es','at','pr','ru','pt','nl','pl'].map(id => [id, worldReport(world,{focus:id,report:'final'}).review]))") : undefined;
if (assessments) for (const [id, review] of Object.entries(assessments)) {
  assert.ok(review?.complete && review.score >= 0 && review.score <= 100, id + ' campaign assessment');
  assert.ok(Math.abs(review.factors.reduce((sum, row) => sum + (row.weight ?? 0), 0) - 100) < .00001, id + ' weights');
}
batches.sort((a, b) => a - b);
const pick = rows => rows?.filter(row => ['war', 'peace', 'congress', 'historical-choice', 'revolution', 'colonial-independence', 'civil-war-start', 'bankruptcy', 'national-strategy', 'grain-aid', 'colonial-policy', 'debt-accord', 'fiscal-recovery', 'field-operation',
  'cabinet-policy', 'state-founded', 'state-dissolved', 'state-restored', 'capital-changed', 'autonomy-granted', 'state-reorganized', 'dynasty-changed',
  'ruler-changed', 'regency', 'succession-dispute', 'succession-endorsement', 'dynastic-marriage', 'person-appointed', 'person-departure', 'military-promotion', 'development', 'technology-rollout', 'commercial-agreement', 'convoy-interrupted', 'realm-resolution', 'law', 'focus-completed'].includes(row.kind));
await writeFile(out, JSON.stringify({ ai, seed, control, observed: values.nation, fixedObserver: values['fixed-observer'], runtime: process.version,
  platform: platform() + '/' + arch(), threads: availableParallelism(), workerSha256: artifact.workerSha256,
  atlas: save.atlasEdition, provinces: save.territory.length,
  hours, seconds: (performance.now() - started) / 1000,
  batchP95ms: batches[Math.floor(batches.length * .95)], maxSaveBytes,
  snapshotSha256: sha256(JSON.stringify(save)), years, outcome: save.campaign.outcome, assessment, assessments, reviewSamples: save.reviewArchive?.samples.length, statehood: save.statehood, people: save.people, installations: save.development.installations, foundProvince: values['found-province'],
  ...(agent ? { agent, cabinetDecisions } : {}),
  ...(strategyAgent ? { strategyAgent: strategyName, interventions: strategyAgent.log } : {}),
  ...(values.metrics ? { difficulty: save.quality.preferences.difficulty, complete: save.time.ended, requestedHours: hoursLimit,
    maxRssKiB: process.resourceUsage().maxRSS, metrics: campaignMetrics(initialSave, save, strategyAgent?.log ?? [], watchAi.results()) } : {}),
  timeline: pick(save.governance?.timeline), settlements: save.relations.settlements, aiTotals: save.governance?.totals,
}, null, 2) + '\n');
console.log(ai, seed, control, years.length, 'yearly samples');
