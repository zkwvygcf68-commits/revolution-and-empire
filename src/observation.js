import { countryIdentity } from './country-identity.js';
import { nationalProgrammeView } from './national-programmes.js';
import { nationalDevelopmentSummary } from './development.js';
import { peopleView } from './people.js';
import { nationalPlan, nationalStrategyNames } from './national-ai.js';
import { publicFinanceView } from './finance.js';
import { governanceDomains } from './governance.js';
import { nationalWar } from './nations.js';
import { worldCountryName } from './relations.js';
import { nationalReviewGoal, worldChronicle, worldIntelligence } from './world-review.js';

export function worldObservation(world, requested, options = {}) {
  const { governance } = world;
  if (!governance) return null;
  const states = world.nations.states;
  const country = states[requested] && states[requested].government.status !== 'inactive' ? requested : governance.actor;
  const state = states[country];
  const tier = worldIntelligence(world, country);
  const exact = tier === 'exact';
  const plan = nationalPlan(world, country);
  const candidates = Object.keys(states).filter(id => states[id].government.status !== 'inactive').map(id => ({
    id, name: countryIdentity(world, id).name, canTake: Boolean(world.nationalContexts?.[id] && states[id].government.seat),
  }));
  const local = world.nationalContexts?.[country];
  const cabinet = local?.politics ?? (country === governance.actor ? world.politics : null);
  const construction = local?.construction ?? (country === governance.actor ? world.construction : null);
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
  const identity = countryIdentity(world, country);
  return {
    timestamp: world.time.timestamp, ended: world.time.ended, actor: governance.actor, mode: governance.mode,
    candidates, domains: governanceDomains, permissions: governance.permissions, approvals: governance.approvals,
    pending: governance.pending.filter(row => row.expires > world.time.timestamp),
    ...worldChronicle(world, options),
    decisions: exact ? governance.decisions.filter(row => row.country === country).slice(-20).reverse() : [],
    recentWorldDecisions: exact && governance.mode === 'spectator' ? governance.highlights.slice(-12).reverse() : [],
    nation: { id: country, name: identity.name, identity, tier, ...(exact ? { account: state.account, budget: state.budget,
      programme: nationalProgrammeView(world, country), goal: nationalReviewGoal(world, country)[0], population: state.account.civilianPopulation,
      projects: [...(construction?.current.values() ?? []), ...(world.foreignConstruction.get(country)?.values() ?? [])]
        .filter(row => row.remaining > 0).slice(0, 4).map(row => ({ name: row.name, province: row.provinceId })),
      development: nationalDevelopmentSummary(world, country),
      government: state.government, people: peopleView(world, country), regime: state.regime, fiscal: publicFinanceView(world, country), cabinet: cabinet?.government,
      parties: cabinet?.rules.parties.map(({ id, name }) => ({ id, name })),
      fatigue: state.fatigue, credit: state.credit, territories: territories.length,
      occupied: territories.filter(row => row.controllerId !== country).length, armies,
      fleets: world.maritime.fleets.filter(row => row.countryId === country).map(({ name, ships }) => ({ name, ships })),
      strategy: plan ? { ...plan, label: nationalStrategyNames[plan.goal], horizonLabel: nationalStrategyNames[plan.horizon?.goal],
        diplomacy: world.relations.nationalAi.decisions[country] ?? null } : null,
      theater: world.land?.strategy.countries[country] ?? null,
      reserves: world.land?.strategy.reserves[country] ?? 0,
      civilWar: Boolean(local?.society.civilWar), civilOutcome: state.civilOutcome,
      unrest: local ? Math.round(Math.max(0, ...[...local.society.regions.values()].map(row => row.previousUnrest ?? 0))) : null,
      atWar: Boolean(nationalWar(world, country)), relations } : {
      government: { capital: state.government.capital, seat: state.government.seat, status: state.government.status },
      regime: state.regime, territories: territories.length, occupied: territories.filter(row => row.controllerId !== country).length,
      armies: [], fleets: [], relations: relations.filter(row => row.war || row.alliance).map(({ opinion, ...row }) => row),
    }) },
  };
}
