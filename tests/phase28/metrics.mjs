export const majorCountries = ['fr', 'gb', 'es', 'at', 'pr', 'ru', 'pt', 'nl', 'pl'];
const day = 86_400_000;
const sum = (rows, pick) => rows.reduce((total, row) => total + pick(row), 0);
const count = (rows, key) => {
  const counts = new Map();
  for (const row of rows) {
    const id = key(row);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
};

export function observeAiResults(worker) {
  const reasons = new Map();
  let last = 0;
  let missing = 0;
  return {
    sample() {
      const rows = worker.inspect(`world.governance.decisions.filter(row => row.id > ${last} && row.adopted !== 'accepted')
        .map(({ id, domain, adopted, reason }) => [id, domain, adopted, reason])`);
      const window = worker.inspect('({ next: world.governance.next, oldest: world.governance.decisions[0]?.id })');
      if (window.oldest > last + 1) missing += window.oldest - last - 1;
      for (const [, domain, adopted, reason] of rows) {
        const key = JSON.stringify([domain, adopted, reason]);
        reasons.set(key, (reasons.get(key) ?? 0) + 1);
      }
      last = window.next;
    },
    results() {
      return { missing, reasons: [...reasons].map(([key, total]) => [...JSON.parse(key), total])
        .sort((a, b) => b[3] - a[3] || a[0].localeCompare(b[0]) || a[2].localeCompare(b[2])) };
    },
  };
}

export function campaignMetrics(opening, save, interventions, aiReasons) {
  const timeline = save.governance.timeline;
  const kinds = count(timeline, row => row.kind);
  const settlements = save.relations.settlements;
  const wars = Object.values(save.relations.pairs).filter(row => row.war);
  const openingOwners = new Map(opening.territory.map(row => [row.id, row.ownerId]));
  const changed = save.territory.filter(row => row.ownerId !== openingOwners.get(row.id));
  const civilStarts = count(timeline.filter(row => row.kind === 'civil-war-start'), row => row.countries[0]);
  const bankruptcy = timeline.filter(row => row.kind === 'bankruptcy');
  const recovery = Object.keys(save.nationals).map(actor => {
    let unresolved = false;
    let recovered = 0;
    for (const row of timeline) {
      if (row.countries[0] !== actor) continue;
      if (row.kind === 'bankruptcy') unresolved = true;
      if (row.kind === 'fiscal-recovery' && unresolved) {
        recovered++;
        unresolved = false;
      }
    }
    return [actor, recovered];
  });
  const recoveries = sum(recovery, ([, n]) => n);
  const nations = Object.fromEntries(Object.entries(save.nationals).filter(([, nation]) => nation.government.status !== 'inactive')
    .map(([actor, nation]) => {
      const years = Object.entries(nation.annualEconomy ?? {});
      const first = years[0]?.[1];
      const latest = years.at(-1)?.[1];
      const growth = years.length > 1 && first?.output > 0 && latest?.days > 0
        ? (latest.output / latest.days) / (first.output / first.days) - 1 : null;
      const start = opening.nationals[actor];
      const development = save.development.nations[actor];
      return [actor, {
        government: nation.government.status, regime: nation.regime, treasury: nation.account.treasury, debt: nation.debt,
        fiscal: nation.fiscal.stage, defaults: nation.defaults, restructurings: nation.fiscal.restructurings,
        recoveries: recovery.find(([id]) => id === actor)?.[1] ?? 0,
        population: nation.account.civilianPopulation,
        populationChange: start ? nation.account.civilianPopulation - start.account.civilianPopulation : null,
        life: nation.budget?.life ?? null, annualOutput: latest?.output ?? null, outputDays: latest?.days ?? 0,
        outputPerDayGrowth: growth, foodDeficitDays: sum(years, ([, row]) => row.foodDeficitDays),
        territory: save.territory.filter(row => row.ownerId === actor).length, civilWars: civilStarts[actor] ?? 0,
        technology: Object.keys(development?.completed ?? {}).length, research: development?.progress ?? {},
      }];
    }));
  const offers = Object.values(save.history.events);
  const white = settlements.filter(row => !row.clauses.length).length;
  const goals = settlements.filter(row => row.goals?.[row.attacker]?.fulfilled).length;
  const repeated = sum(Object.values(civilStarts), n => n - 1);
  const failed = interventions.filter(row => !row.accepted);
  return {
    wars: kinds.war ?? 0, peace: settlements.length, white, goals,
    whitePeaceRate: settlements.length ? white / settlements.length : null,
    aimRate: settlements.length ? goals / settlements.length : null,
    warDays: settlements.map(row => (row.endedAt - row.since) / day),
    openWars: wars.length, territorialChanges: changed.length,
    foundations: kinds['state-founded'] ?? 0, dissolutions: kinds['state-dissolved'] ?? 0,
    alliances: kinds.alliance ?? 0, containment: kinds.containment ?? 0,
    civilWars: kinds['civil-war-start'] ?? 0, civilRecurrences: repeated,
    civilRecurrenceRate: kinds['civil-war-start'] ? repeated / kinds['civil-war-start'] : null,
    bankruptcies: bankruptcy.length, recoveries, recoveryRate: bankruptcy.length ? recoveries / bankruptcy.length : null,
    foodDeficitDays: sum(Object.values(nations), row => row.foodDeficitDays),
    historicalOpened: offers.length, historicalResolved: offers.filter(row => row.choice).length,
    historyChoices: count(timeline.filter(row => row.kind === 'historical-choice'), row => row.detail),
    policies: kinds['cabinet-policy'] ?? 0, policyRefusals: count(failed.filter(row => row.domain === 'policy'), row => row.result),
    interventions: { attempts: interventions.length, accepted: interventions.length - failed.length,
      byDomain: count(interventions.filter(row => row.accepted), row => row.domain), failures: count(failed, row => row.result) },
    aiTotals: save.governance.totals, aiReasons,
    nations,
  };
}

export function distribution(values) {
  const sample = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sample.length) return { n: 0 };
  const q = portion => {
    const index = portion * (sample.length - 1);
    const lower = Math.floor(index);
    return sample[lower] + (sample[Math.ceil(index)] - sample[lower]) * (index - lower);
  };
  const q1 = q(.25);
  const q3 = q(.75);
  const range = q3 - q1;
  return {
    n: sample.length, min: sample[0], max: sample.at(-1), mean: sum(sample, value => value) / sample.length,
    median: q(.5), p05: q(.05), p25: q1, p75: q3, p95: q(.95),
    outliers: sample.filter(value => value < q1 - 1.5 * range || value > q3 + 1.5 * range),
  };
}
