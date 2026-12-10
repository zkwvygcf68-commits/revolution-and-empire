import { nationalProgrammeView } from './national-programmes.js';
import { nationalDevelopmentSummary } from './development.js';
import { peopleView } from './people.js';
import { nationalPlan, nationalStrategyNames } from './national-ai.js';
import { publicFinanceView } from './finance.js';
import { governanceDomains } from './governance.js';
import { nationalWar } from './nations.js';
import { worldCountryName } from './relations.js';

export function worldObservation(world, requested, options = {}) {
  const { governance } = world;
  if (!governance) return null;
  const states = world.nations.states;
  const country = states[requested] && states[requested].government.status !== 'inactive' ? requested : governance.actor;
  const state = states[country];
  const plan = nationalPlan(world, country);
  const candidates = Object.keys(states).filter(id => states[id].government.status !== 'inactive').map(id => ({
    id, name: worldCountryName(world, id), canTake: Boolean(world.nationalContexts?.[id] && states[id].government.seat),
  }));
  const local = world.nationalContexts?.[country];
  const cabinet = local?.politics ?? (country === governance.actor ? world.politics : null);
  const territories = world.territory.filter(row => row.ownerId === country);
  const armies = [];
  for (const army of world.military.troops.values()) {
    if (army.countryId === country) armies.push({ name: army.name, soldiers: army.soldiers, morale: Math.round(army.morale),
      location: world.military.provinces.get(army.provinceId)?.name, destination: world.military.provinces.get(army.order?.legs?.at(-1)?.to)?.name });
  }
  const relations = Object.values(world.relations.pairs).filter(row => row.countries.includes(country) &&
    (row.war || row.alliance || row.truce > world.relations.day || Math.abs(row.opinion) >= 25)).map(row => {
    const counterpart = row.countries.find(id => id !== country);
    return { country: counterpart, name: worldCountryName(world, counterpart), war: Boolean(row.war),
      alliance: Boolean(row.alliance), truce: row.truce, opinion: row.opinion };
  });
  const offset = Number.isSafeInteger(options.offset) ? Math.max(0, options.offset) : 0;
  const timelineEnd = Math.max(0, governance.timeline.length - offset);
  const timeline = governance.timeline.slice(Math.max(0, timelineEnd - 40), timelineEnd).reverse();
  return {
    timestamp: world.time.timestamp, ended: world.time.ended, actor: governance.actor, mode: governance.mode,
    candidates, domains: governanceDomains, permissions: governance.permissions, approvals: governance.approvals,
    pending: governance.pending.filter(row => row.expires > world.time.timestamp),
    timeline, timelineSize: governance.timeline.length, offset,
    decisions: governance.decisions.filter(row => row.country === country).slice(-20).reverse(),
    recentWorldDecisions: governance.highlights.slice(-12).reverse(),
    nation: { id: country, name: worldCountryName(world, country), account: state.account, budget: state.budget,
      programme: nationalProgrammeView(world, country), population: state.account.civilianPopulation, development: nationalDevelopmentSummary(world, country),
      government: state.government, people: peopleView(world, country), regime: state.regime, fiscal: publicFinanceView(world, country), cabinet: cabinet?.government,
      parties: cabinet?.rules.parties.map(({ id, name }) => ({ id, name })),
      fatigue: state.fatigue, credit: state.credit, territories: territories.length,
      occupied: territories.filter(row => row.controllerId !== country).length, armies,
      fleets: world.maritime.fleets.filter(row => row.countryId === country).map(({ name, ships }) => ({ name, ships })),
      strategy: plan ? { ...plan, label: nationalStrategyNames[plan.goal],
        diplomacy: world.relations.nationalAi.decisions[country] ?? null } : null,
      theater: world.land?.strategy.countries[country] ?? null,
      reserves: world.land?.strategy.reserves[country] ?? 0,
      civilWar: Boolean(local?.society.civilWar), civilOutcome: state.civilOutcome,
      unrest: local ? Math.round(Math.max(0, ...[...local.society.regions.values()].map(row => row.previousUnrest ?? 0))) : null,
      atWar: Boolean(nationalWar(world, country)), relations },
  };
}
