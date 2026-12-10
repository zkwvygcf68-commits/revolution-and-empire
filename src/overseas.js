import { apportion } from './nations.js';

export function expandOverseasDefinitions(definitions, expanded) {
  const { map, overseas, maritime, nations, industry, atlasSurvey, atlasRegions } = definitions;
  const base = definitions.colonies;
  const colonies = expanded ? { ...base, jurisdictions: [...base.jurisdictions.map(row => atlasRegions.additionalGoods[row.id] ?
    { ...row, goods: { ...row.goods, ...atlasRegions.additionalGoods[row.id] } } : row), ...atlasRegions.jurisdictions],
    zones: [...base.zones, ...atlasRegions.zones], links: [...base.links.filter(([from, to]) =>
      !atlasRegions.removeLinks.some(([a, b]) => a === from && b === to)), ...atlasRegions.links] } : base;
  const openingProvinces = [...map.provinces, ...overseas.provinces];
  const openingStates = [...map.states, ...overseas.states];
  const byId = new Map(openingProvinces.map(row => [row.id, row]));
  const children = new Map();
  const weights = { ...nations.provinceWeights };
  const adjusted = expanded ? openingProvinces.map(row => {
    const survey = atlasSurvey.adjusted[row.id];
    if (!survey) return row;
    weights[row.id] = (nations.provinceWeights[row.id] ?? (row.port ? 4 : 3)) * survey.fraction;
    return { ...row, polygon: survey.polygon };
  }) : openingProvinces;
  const districts = expanded ? atlasSurvey.districts.map(({ parent, fraction, ...district }) => {
    if (!parent) return district;
    const original = byId.get(parent);
    const child = { ...original, ...district, port: false, seat: district.name, latin: '',
      description: original.name + '周辺の街道と地域経済。', surveyParent: parent };
    const members = children.get(original.stateId) ?? [];
    members.push(child.id);
    children.set(original.stateId, members);
    weights[child.id] = (nations.provinceWeights[parent] ?? (original.port ? 4 : 3)) * fraction;
    return child;
  }) : [];
  const provinces = [...adjusted, ...districts];
  const states = expanded ? [...openingStates.map(row => children.has(row.id) ?
    { ...row, provinceIds: [...row.provinceIds, ...children.get(row.id)] } : row), ...atlasSurvey.states] : openingStates;
  const countries = Object.entries(colonies.countries).map(([id, { name, short, land }]) => ({ id, name, short, land }));
  const identities = Object.fromEntries(Object.entries(colonies.countries).map(([id, row]) => [id, [row.culture, row.faith]]));
  const zones = colonies.zones.map(({ id, name, states: covered = [], ports = [] }) => ({ id, name,
    ports: [...ports, ...provinces.filter(row => covered.includes(row.stateId) && row.port).map(row => row.id)] }));
  const fiscal = Object.fromEntries(Object.entries(colonies.countries).map(([id, row]) => [id, { ...row, taxRate: .09, overseasProfile: true }]));
  const width = expanded ? atlasSurvey.width : overseas.width;
  return { ...definitions, colonies,
    map: { ...map, countries: [...map.countries, ...countries], states, provinces,
      adjacencies: [...map.adjacencies, ...overseas.adjacencies, ...(expanded ? atlasSurvey.adjacencies : [])],
      atlas: { ...map.atlas, width, labels: [...map.atlas.labels, ...overseas.labels, ...(expanded ? atlasSurvey.labels : [])],
        views: [...map.atlas.views, ...overseas.views, ...(expanded ? atlasSurvey.views : []),
          { id: 'world-overseas', name: '欧州と海外', center: [width / 2, 174], span: [width, 1400] }] } },
    maritime: { ...maritime, zones: [...maritime.zones, ...zones], links: colonies.links,
      fleets: [...maritime.fleets, ...colonies.fleets] },
    nations: { ...nations, provinceWeights: weights, countries: { ...nations.countries, ...fiscal }, overseasShares: colonies.overseasShares },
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
