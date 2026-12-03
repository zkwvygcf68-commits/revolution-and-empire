import { apportion } from './nations.js';

export function expandOverseasDefinitions(definitions) {
  const { map, overseas, colonies, maritime, nations, industry } = definitions;
  const countries = Object.entries(colonies.countries).map(([id, { name, short, land }]) => ({ id, name, short, land }));
  const identities = Object.fromEntries(Object.entries(colonies.countries).map(([id, row]) => [id, [row.culture, row.faith]]));
  const zones = colonies.zones.map(({ id, name, states }) => ({ id, name,
    ports: overseas.provinces.filter(row => states.includes(row.stateId) && row.port).map(row => row.id) }));
  const fiscal = Object.fromEntries(Object.entries(colonies.countries).map(([id, row]) => [id, { ...row, taxRate: .09, overseasProfile: true }]));
  return { ...definitions,
    map: { ...map, countries: [...map.countries, ...countries], states: [...map.states, ...overseas.states],
      provinces: [...map.provinces, ...overseas.provinces], adjacencies: [...map.adjacencies, ...overseas.adjacencies],
      atlas: { ...map.atlas, width: overseas.width, labels: [...map.atlas.labels, ...overseas.labels],
        views: [...map.atlas.views, ...overseas.views, { id: 'world-overseas', name: '欧州と海外', center: [1800, 174], span: [3660, 1400] }] } },
    maritime: { ...maritime, zones: [...maritime.zones, ...zones], links: colonies.links,
      fleets: [...maritime.fleets, ...colonies.fleets] },
    nations: { ...nations, countries: { ...nations.countries, ...fiscal }, overseasShares: colonies.overseasShares },
    industry: { ...industry, identities: { ...industry.identities, ...identities } },
  };
}

export function overseasPopulationDistribution(world, rules, profile, owned, weights) {
  const home = owned.filter(area => !world.military.provinces.get(area.id).overseas);
  const extra = owned.filter(area => world.military.provinces.get(area.id).overseas);
  if (!home.length || !extra.length) return apportion(profile.population, weights);
  const country = home[0].ownerId;
  const overseas = Math.round(profile.population * (rules.overseasShares?.[country] ?? .15));
  const distribute = (rows, size) => {
    const shares = apportion(size, rows.map(item => weights[owned.indexOf(item)]));
    return rows.map((area, i) => [area.id, shares[i]]);
  };
  const sizes = new Map([...distribute(home, profile.population - overseas), ...distribute(extra, overseas)]);
  return owned.map(area => sizes.get(area.id));
}
