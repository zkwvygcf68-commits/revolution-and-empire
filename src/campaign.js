import { setupNationalProgrammes } from './national-programmes.js';
import { campaignAssessment } from './world-review.js';
import { setupPeople } from './people.js';
import { setupStatehood } from './statehood.js';
import { setupPublicFinance } from './finance.js';
import { initializeGovernance } from './governance.js';
import { setupQuality } from './quality.js';
import { setupLandForces } from './landforces.js';
import { expandOverseasDefinitions } from './overseas.js';
import { setupNaval } from './naval.js';
import { setupColonies } from './colonies.js';
import { setupInstitutions } from './institutions.js';
import { setupIndustry } from './industry.js';
import { setupPopulation } from './population.js';
import { setupRelations } from './relations.js';
import { grandOutcome, nationalRegions, setupNations } from './nations.js';
import { setupDevelopment } from './development.js';
import { setupHistory } from './history.js';
import { initializeWorld } from './world.js';
import { setupMilitary } from './military.js';
import { economyView, setupEconomy } from './economy.js';
import { setupSociety, societyView } from './society.js';
import { setupConstruction } from './construction.js';
import { setupFormation } from './formation.js';
import { setupDiplomacy } from './diplomacy.js';
import { setupPolitics } from './politics.js';
import { setupFocusCampaigns } from './focus-campaigns.js';
import { setupNationalCouncils } from './national-councils.js';
import { setupStrategy } from './strategy.js';
import { setupMaritime } from './maritime.js';

export function grandDefinitions(definitions, player, allowNational = false) {
  const { map, military, economy, society, construction, maritime, nations } = definitions;
  const demographic = nations.countries[player];
  const foundation = allowNational && definitions.colonies?.jurisdictions.find(row => row.successor === player);
  const capital = demographic?.capital ?? foundation?.port;
  const regionsByState = maritime?.countries[player] ? [] : map.states.flatMap(state => {
    const provinces = state.provinceIds.filter(id => map.provinces.some(row => row.id === id && (foundation ? row.stateId === foundation.state : row.ownerId === player)));
    return provinces.length ? [[provinces.includes(capital) ? capital : provinces[0], state.name, provinces]] : [];
  }).sort((a, b) => Number(b[0] === capital) - Number(a[0] === capital));
  const profile = maritime?.countries[player] ?? (allowNational && capital ? { capital, regime: demographic.regime,
    food: Math.round(demographic.population * 2.5), equipment: Math.ceil(demographic.population * .095),
    barracks: foundation ? [] : [capital], regions: regionsByState, brief: '国の財政・軍備・外交を管理します。' } : null);
  if (!profile) throw new Error('プレイ国家が見つかりません。');
  const name = map.countries.find(country => country.id === player).short;
  const scenario = { ...map.scenario, id: 'grand-' + player, name: name + ' 1789–1815年',
    grand: true, playerCountryId: player, defaultProvinceId: profile.capital, briefing: profile.brief,
    objective: '1815年末まで国家を運営します。海軍・通商から輸入、護衛、輸送、封鎖を指示できます。',
    guidance: '国力に合わせて通商と軍備を整え、必要に応じて外交から宣戦・講和します。長期進行は ×240 と ×2400 で調整できます。' };
  const regionalDefinitions = profile.regions ? profile.regions.map(([seat, name, provinces], index) => ({
    id: index === 0 ? 'capital' : 'local-' + index, name, provinces, seat, rebelBase: provinces.at(-1),
    rebelSoldiers: index === 0 ? 9400 : 5400, baseline: index === 0 ? 26 : 23, initial: index === 0 ? 45 : 38,
    food: index === 0 ? 1.1 : .9, tax: 1, draft: 1,
    population: index === 0 ? { farmers: 13000, workers: 19500, merchants: 5500, notables: 2000 }
      : { farmers: 17000, workers: 9000, merchants: 2900, notables: 1100 },
  })) : society.regions.map(region => ({ ...region, initial: region.initial - 9, baseline: region.baseline - 9 }));
  const regions = regionalDefinitions.map(region => ({ ...region, provinces: [...region.provinces,
    ...map.provinces.filter(row => row.surveyParent && region.provinces.includes(row.surveyParent) &&
      !region.provinces.includes(row.id)).map(row => row.id)] }));
  return { ...definitions, grand: profile, map: { ...map, scenario },
    military: { ...military, playerCountryId: player, enemyCountryIds: [], allowNeutralArmies: true,
      armies: [...military.armies, ...maritime.armies], generals: [...military.generals, ...maritime.generals],
      depots: [...military.depots, ...maritime.armies.map(army => ({ provinceId: army.provinceId, countryId: army.countryId }))] },
    economy: { ...economy, countryId: player, civilianPopulation: demographic.population,
      civilianWorkers: Math.round(demographic.population * demographic.laborShare), treasury: demographic.treasury, food: profile.food, equipment: profile.equipment,
      rates: { ...economy.rates, foodPerWorker: profile.foodPerWorker ?? economy.rates.foodPerWorker,
        equipmentPerWorker: profile.equipmentPerWorker ?? economy.rates.equipmentPerWorker } },
    society: { ...society, countryId: player, regions: nationalRegions(map, nations, demographic, regions) },
    construction: { ...construction, countryId: player, defaultProvinceId: profile.capital, existingBarracks: profile.barracks } };
}

export function createCampaign(definitions, mode, seed, edition = 'expanded') {
  let grandSources;
  if (mode?.startsWith('grand-')) {
    grandSources = expandOverseasDefinitions(definitions, edition === 'expanded');
    definitions = grandDefinitions(grandSources, mode.slice(6), true);
    mode = '1789';
  }
  const { map, military, economy, society, construction, formation, diplomacy, politics, campaign, strategy, maritime, grand } = definitions;
  const short = mode !== '1789';
  const directory = mode === 'directory';
  const republic = mode === 'republic' || directory;
  const { republic: republicBrief, directory: directoryBrief, ...campaignBrief } = campaign;
  const scenario = { ...campaignBrief, ...(directory ? directoryBrief : republic ? republicBrief : null) };
  const atlas = republic ? { ...map.atlas, labels: map.atlas.labels.map(([name, ...label]) =>
    [name === 'フランス王国' ? 'フランス共和国' : name, ...label]) } : map.atlas;
  const countries = republic ? map.countries.map(country => country.id === 'fr' ? { ...country, name: 'フランス共和国' } : country) : map.countries;
  const world = initializeWorld(short ? { ...map, atlas, countries, scenario } : map);
  world.atlasEdition = grand ? edition : 'classic';
  setupMilitary(world, short ? { ...military, enemyCountryIds: scenario.openingEnemies,
    armies: military.armies.filter(army => army.countryId === military.playerCountryId || scenario.openingEnemies.includes(army.countryId))
      .map(army => directory && army.id === 'reserve' ? { ...army, provinceId: 'lille' } : army) } : military);
  setupEconomy(world, short ? { ...economy, treasury: scenario.treasury, food: scenario.food,
    rates: { ...economy.rates, foodPerWorker: scenario.foodPerWorker } } : economy);
  setupSociety(world, short ? { ...society, regions: society.regions.map(region => region.id === 'paris-basin'
    ? { ...region, initial: scenario.parisInitialUnrest, baseline: scenario.parisUnrestBaseline } : region) } : society);
  setupConstruction(world, construction, grand ? definitions.industry : null);
  setupFormation(world, formation);
  setupDiplomacy(world, diplomacy);
  if (politics) {
    setupPolitics(world, politics, grand?.regime ?? (directory ? 'directory' : republic ? 'republic' : short ? 'constitutional' : 'royal'));
    if (grand && world.politics.nextElection !== null) {
      world.politics.regime = { ...world.politics.regime, termHours: 365 * 24 * 4 };
      world.politics.nextElection = world.time.timestamp + 365 * 24 * 3600000;
    }
  }
  if (strategy) setupStrategy(world, strategy, grand ? definitions.nationalStories : null);
  if (maritime) setupMaritime(world, maritime);
  if (grand) {
    setupNations(world, definitions.nations, maritime);
    setupHistory(world, [...definitions.history, ...definitions.nationalStories.events,
      ...definitions.nationalProgrammes.events.map(event => ({ ...event, programme: true }))]);
    setupRelations(world, definitions.relations, seed);
    setupIndustry(world, definitions.industry);
    setupPublicFinance(world, definitions.finance);
    setupPopulation(world, definitions.industry);
    setupLandForces(world, definitions.land);
    setupInstitutions(world, definitions.institutions);
    setupNaval(world, definitions.navy);
    setupColonies(world, definitions.colonies);
    setupDevelopment(world, definitions.development);
    setupStatehood(world, definitions.relations.reorganizations ?? [], definitions.relations.formations);
    setupPeople(world, definitions.people);
    setupNationalProgrammes(world, definitions.nationalProgrammes);
    setupNationalCouncils(world, definitions.nationalCouncils);
    setupFocusCampaigns(world, definitions.focusCampaigns);
  }
  setupQuality(world);
  if (grand) {
    world.grandSources = grandSources;
    initializeGovernance(world, military.playerCountryId);
  }
  if (short || grand) {
    world.campaign = { outcome: null, opening: campaignMeasures(world), journal: [], nextEntry: 0 };
    recordTurningPoint(world, grand ? '全期間キャンペーン開始' : directory ? '総裁政府の岐路' : republic ? '共和国が発足' : 'オーストリアと開戦',
      grand ? grand.brief :
      directory ? 'リールに北部軍と予備軍が集結。翌日、ナポレオンが招集されます。'
        : 'リールに北部軍、パリに予備軍。議会が講和期限を定めました。');
  }
  return world;
}

function campaignMeasures(world) {
  const { account, soldiers, price, finance } = economyView(world);
  const regions = societyView(world).regions;
  const capital = regions.find(region => ['paris-basin', 'capital'].includes(region.id)) ?? regions[0];
  const player = world.military.playerCountryId;
  return {
    ...(finance ? { debt: finance.debt, population: account.civilianPopulation, defaults: finance.defaults } : {}),
    treasury: account.treasury, food: account.food, soldiers, price, unrest: capital.unrest,
    territory: world.territory.filter(area => area.ownerId === player).length,
    losses: world.military.nationalCasualties.get(player) ?? 0,
  };
}

export function recordTurningPoint(world, title, detail = '', key = null) {
  const progress = world.campaign;
  if (!progress || progress.outcome || (key && progress.journal.some(event => event.key === key))) return;
  progress.journal.push({ id: ++progress.nextEntry, timestamp: world.time.timestamp, title, detail, key });
  // Keep the declaration and recent decisions visible in long runs.
  if (progress.journal.length > 32) progress.journal.splice(1, 1);
}

export function campaignView(world) {
  if (!world.campaign) return null;
  const { outcome, opening, journal } = world.campaign;
  return { outcome, opening, journal, end: world.end, latest: campaignMeasures(world),
    assessment: outcome && world.nations && world.governance.mode !== 'spectator' ? campaignAssessment(world, world.governance.actor) : null,
    opponents: [...world.diplomacy.nations.values()].filter(country => country.atWar).map(country => country.name) };
}

export function resolveCampaign(world) {
  if (!world.campaign || world.campaign.outcome) return false;
  const { military, society, time } = world;
  if (world.definitions.scenario.grand) {
    if (time.timestamp < world.end) return false;
    const nation = world.definitions.countries.find(row => row.id === military.playerCountryId).name;
    const result = grandOutcome(world);
    const detail = nation + 'は1815年末を迎えました。' + result.detail;
    recordTurningPoint(world, result.title, detail);
    world.campaign.outcome = { ...result, detail };
    time.ended = true;
    time.paused = true;
    return true;
  }
  const branching = world.definitions.scenario.branching;
  const capital = military.territory.get('paris');
  let outcome;
  if (capital.controllerId !== military.playerCountryId) {
    outcome = { kind: 'crisis', title: '首都を失い、政権危機へ', detail: 'パリが政府の支配から離れ、議会は戦時政権を維持できなくなりました。' };
  } else if (society.civilWar || society.regions.get('paris-basin').rebellion) {
    outcome = { kind: 'crisis', title: '武装蜂起で政権危機へ', detail: society.civilWar
      ? '武装蜂起が内戦に拡大しました。'
      : 'パリ圏で武装蜂起が発生し、戦時政権を維持できなくなりました。' };
  } else if (branching && time.timestamp >= world.end) {
    const wars = [...world.diplomacy.nations.values()].filter(country => country.atWar).map(country => country.name);
    outcome = { kind: 'survival', title: 'フランスの進路',
      detail: `${world.politics.regime.name}のもとでパリを維持しました。${wars.length ? `交戦継続　${wars.join('、')}。` : '対外戦争は終結しました。'}` };
  } else if (!branching && ![...world.diplomacy.nations.values()].some(country => country.atWar)) {
    outcome = { kind: 'peace', title: '講和成立', detail: 'すべての対外戦争が終わり、政府は首都を維持しました。' };
  } else if (time.timestamp >= world.end) {
    outcome = { kind: 'crisis', title: '講和期限切れで政権危機へ', detail: '交戦国を残したまま議会の期限を迎え、戦時政権は支持を失いました。' };
  }
  if (!outcome) return false;
  recordTurningPoint(world, outcome.title, outcome.detail);
  world.campaign.outcome = outcome;
  time.ended = true;
  time.paused = true;
  return true;
}
