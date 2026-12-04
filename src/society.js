import { noteWorldTimeline } from './governance.js';
import { notifyCampaign } from './quality.js';
import { populationView, reconcilePopulation, removeRegionalPopulation, shiftProvincePopulation, updatePopulationPolitics } from './population.js';
import { cabinetModifier, institutionalUnrest } from './institutions.js';
import { synchronizeRelations } from './relations.js';
import { transitionNationalPolitics } from './politics.js';
import { recordTurningPoint } from './campaign.js';
import { closeRevolution, establishRevolution, reuniteRevolution } from './nations.js';
import { HOUR_MS } from './world.js';
import { economyView, fundPublicPolicy, warTaxFactor } from './economy.js';
import { raiseRebelArmy } from './military.js';

const SOCIAL_DAY = HOUR_MS * 24;
const socialDay = timestamp => Math.floor(timestamp / SOCIAL_DAY);
const boundedUnrest = value => Math.max(0, Math.min(100, value));
const stageNames = { stable: '安定', watch: '警戒', petition: '請願', riot: '騒乱', rebellion: '反乱', civilWar: '内戦' };
const stageOrder = ['stable', 'watch', 'petition', 'riot', 'rebellion', 'civilWar'];

export function setupSociety(world, definition) {
  const military = world.military;
  const types = new Map(definition.populationTypes.map(row => [row.id, row]));
  const regions = new Map();
  const provinces = new Set();
  const initialDay = socialDay(world.time.timestamp);
  let population = 0;
  if (definition.countryId !== world.economy.countryId || definition.rebelCountryId !== military.internalEnemyId ||
      military.generals.get(definition.rebelGeneralId)?.countryId !== definition.rebelCountryId ||
      types.size !== definition.populationTypes.length ||
      [...types.values()].some(type => !Number.isFinite(type.draftWeight) || type.draftWeight <= 0)) {
    throw new Error('人口・革命シナリオの定義が無効です。');
  }
  for (const region of definition.regions) {
    if (regions.has(region.id) || !region.provinces.includes(region.seat) || !region.provinces.includes(region.rebelBase)) {
      throw new Error('内政地域の定義が無効です。');
    }
    for (const id of region.provinces) {
      if (provinces.has(id) || military.territory.get(id)?.ownerId !== definition.countryId) {
        throw new Error('内政地域の領土が無効です。');
      }
      provinces.add(id);
    }
    const pops = Object.entries(region.population).map(([id, size]) => {
      if (!types.has(id) || !Number.isSafeInteger(size) || size < (definition.allowUnfounded ? 0 : 1)) throw new Error('人口集団の定義が無効です。');
      population += size;
      const starting = region.initial + ({ farmers: 1, workers: 4, merchants: -2, notables: -10 }[id] ?? 0);
      return { id, initial: size, size, drafted: 0, volunteers: 0, anger: starting };
    });
    regions.set(region.id, {
      definition: region, pops, stage: 'stable', stageSince: initialDay,
      highDays: 0, suppressionUntil: initialDay, concessionUntil: initialDay, backlash: 0, rebellion: null,
      previousUnrest: region.initial,
    });
  }
  if (population !== world.economy.account.civilianPopulation) throw new Error('地域人口と経済の人口が一致しません。');
  world.society = {
    definition, regions, types, day: initialDay, laws: { tax: 'initial', rights: 'initial' },
    events: [], revision: 0, civilWar: false, nextRebel: 0,
  };
  for (const region of regions.values()) {
    region.previousUnrest = regionalUnrest(world.society, region);
    region.stage = civicStage(definition.thresholds, region.previousUnrest);
    if (region.stage === 'petition' || region.stage === 'riot') {
      logSocialEvent(world, `${region.definition.name}で${stageNames[region.stage]}`, '地域と人口集団ごとの不満を確認できます。', region.definition.id);
    }
  }
}

function civicStage(thresholds, unrest) {
  if (unrest >= thresholds.riot) return 'riot';
  if (unrest >= thresholds.petition) return 'petition';
  return unrest >= 52 ? 'watch' : 'stable';
}

function regionalUnrest(society, region) {
  const suppression = society.day < region.suppressionUntil ? society.definition.repression.suppression : 0;
  const size = region.pops.reduce((sum, pop) => sum + pop.size, 0);
  const anger = region.pops.reduce((sum, pop) => sum + pop.size * pop.anger, 0);
  return Math.round(boundedUnrest((size ? anger / size : 0) - suppression));
}

function causes(world, region, pop, price) {
  const { society, economy } = world;
  const type = society.types.get(pop.id);
  const tax = society.definition.laws.tax[society.laws.tax];
  const rights = society.definition.laws.rights[society.laws.rights];
  return {
    food: Math.max(0, price - 100) * .86 * region.definition.food * type.food,
    tax: 16 * region.definition.tax * type.tax * (economy.rates.taxPerWorker / economy.baseTaxPerWorker) * warTaxFactor(world),
    levy: 180 * (pop.drafted / Math.max(1, pop.initial)) * type.levy,
    law: tax.pressure[pop.id] + rights.pressure[pop.id] + institutionalUnrest(world, world.military.playerCountryId, pop.id),
    fiscal: world.nations?.states[world.military.playerCountryId].fiscal.taxReformed ?
      ({ notables: 8, farmers: -3, merchants: -1, workers: -1 }[pop.id] ?? 0) : 0,
    backlash: region.backlash,
    jobs: world.industryRules ? Math.max(0, (world.nations.states[world.military.playerCountryId].industry?.unemployment ?? 0) / Math.max(1, economy.account.civilianWorkers) - .055) * 10 : 0,
    war: ((world.governance?.shared ? world.nations.states[society.definition.countryId].fatigue : world.diplomacy?.frenchFatigue) ?? 0) * .09,
  };
}

function logSocialEvent(world, title, detail, regionId = null) {
  const { society } = world;
  society.events.unshift({ timestamp: world.time.timestamp, title, detail, regionId });
  society.events.length = Math.min(16, society.events.length);
}

function setRegionStage(world, region, stage) {
  if (stage === region.stage) return;
  const was = region.stage;
  region.stage = stage;
  region.stageSince = world.society.day;
  if (stage === 'petition' || stage === 'riot' || (was === 'riot' && stageOrder.indexOf(stage) < stageOrder.indexOf(was))) {
    logSocialEvent(world, `${region.definition.name}・${stageNames[stage]}`,
      `地域の不満は ${regionalUnrest(world.society, region)} / 100。`, region.definition.id);
  }
}

function startRebellion(world, region) {
  const { society, military } = world;
  const { rebelBase, rebelSoldiers, name, id } = region.definition;
  if (military.independentRevolution || military.territory.get(rebelBase)?.controllerId !== society.definition.countryId) return;
  const split = world.nations ? establishRevolution(world, region) : null;
  if (world.nations && !split) return;
  const armyId = `rebel-${world.governance?.shared ? society.definition.countryId + '-' : ''}${id}-${++society.nextRebel}`;
  raiseRebelArmy(world, {
    id: armyId, name: `${name}革命軍`, countryId: society.definition.rebelCountryId,
    provinceId: rebelBase, soldiers: split?.soldiers ?? rebelSoldiers, generalId: society.definition.rebelGeneralId,
  });
  region.rebellion = { armyId, started: society.day, ...(split ? { split } : {}) };
  region.stage = 'rebellion';
  region.stageSince = society.day;
  const baseName = military.provinces.get(rebelBase).name;
  notifyCampaign(world, 'crisis', `${name}で反乱`, `${baseName}で革命軍が蜂起しました。`);
  logSocialEvent(world, `${name}で反乱`, `${baseName}で革命軍が蜂起。地図の軍から対応できます。`, id);
}

function revolutionaryTerms(world) {
  if (!world.nations || !world.society.civilWar || world.military.independentRevolution) return undefined;
  const { military, society } = world;
  const player = military.playerCountryId;
  const revolution = world.nations.states[military.internalEnemyId];
  const areas = world.territory.filter(area => area.ownerId === player && area.controllerId === military.internalEnemyId);
  const capital = world.nations.states[player].government.capital;
  const fight = [...military.battles.values()].some(battle => battle.endedAt === null &&
    battle.armyIds.some(id => military.troops.get(id)?.countryId === military.internalEnemyId));
  const rooted = [...society.regions.values()].some(region => region.rebellion &&
    society.day - region.rebellion.started >= society.definition.thresholds.civilWarDays);
  const common = world.time.ended ? 'キャンペーンは終了しています。' : fight ? '革命軍と会戦中は協定を結べません。' :
    !areas.length ? '革命政府が統治する領土がありません。' : '';
  const requirement = 45 - 4 * cabinetModifier(world, player, 'justice');
  const unity = common || (areas.some(area => area.id === capital) ? '首都を革命政府が統治しており、旧政府による統合は受諾されません。' :
    world.politics.legitimacy < requirement || !rooted ? '和解には継続中の支配と正統性' + requirement + '以上が必要です。' :
      world.economy.account.treasury < 18000 ? '和解の再建費18,000が不足しています。' : '');
  return { areas, treasury: revolution.account.treasury, debt: revolution.debt, seat: revolution.government.seat,
    population: revolution.account.civilianPopulation, unity, independence: common };
}

export function settleRevolutionAccord(world, action) {
  const terms = revolutionaryTerms(world);
  if (!terms || !['unity', 'independence'].includes(action)) return { error: '交渉できる内戦を選んでください。' };
  if (terms[action]) return { error: terms[action] };
  const { military, society } = world;
  const player = military.playerCountryId;
  const revolution = world.nations.states[military.internalEnemyId];
  const changed = terms.areas;
  if (action === 'unity') {
    if (!fundPublicPolicy(world, { cost: 18000 })) return { error: '再建費18,000が不足しています。' };
    for (const region of society.regions.values()) if (region.rebellion) reuniteRevolution(world, region);
    for (const area of changed) area.controllerId = player;
    for (const army of military.troops.values()) {
      if (army.countryId === military.internalEnemyId && army.soldiers) {
        Object.assign(army, { countryId: player, order: null, generalId: null, lastEvent: '和解後の国軍に統合。' });
      }
    }
    closeRevolution(world);
    reconcilePopulation(world, player);
  } else {
    for (const area of changed) {
      shiftProvincePopulation(world, area.id, player, military.internalEnemyId);
      for (const site of world.economy.industries.values()) if (site.provinceId === area.id) site.countryId = military.internalEnemyId;
    }
    delete world.population.revisions.rev;
    reconcilePopulation(world, military.internalEnemyId);
    const seat = changed.find(area => area.id === revolution.government.seat)?.id ?? changed[0].id;
    Object.assign(revolution.government, { status: 'independent', capital: seat, seat, administration: .8 });
    military.independentRevolution = true;
    military.independentRebels?.add(military.internalEnemyId);
    for (const army of military.troops.values()) {
      if (army.countryId === military.internalEnemyId || army.order?.legs.some(edge => changed.some(area => area.id === edge.to))) army.order = null;
    }
    synchronizeRelations(world);
  }
  for (const region of society.regions.values()) {
    if (!region.rebellion) continue;
    region.rebellion = null;
    region.highDays = 0;
    for (const pop of region.pops) pop.anger = boundedUnrest(pop.anger - 16);
    setRegionStage(world, region, civicStage(society.definition.thresholds, regionalUnrest(society, region)));
  }
  society.civilWar = false;
  world.nations.states[player].revolutionSince = null;
  updatePopulationPolitics(world);
  world.economy.revision++;
  const title = action === 'unity' ? '内戦を和解で終結' : '革命政府の独立を承認';
  const detail = `${changed.length}地域の統治と、武装勢力の戦後処理に合意。`;
  logSocialEvent(world, title, detail);
  recordTurningPoint(world, title, detail);
  return { title, detail, territory: changed };
}

function advanceCrisis(world) {
  const { society, military } = world;
  const armed = [...society.regions.values()].filter(region => region.rebellion);
  const escalated = armed.length > 1 || armed.some(region =>
    society.day - region.rebellion.started >= society.definition.thresholds.civilWarDays);
  if (!society.civilWar && escalated) {
    society.civilWar = true;
    notifyCampaign(world, 'crisis', '内戦が始まりました', '蜂起が長期化または他地域へ波及しました。');
    logSocialEvent(world, '内戦が始まりました', '蜂起が長期化または他地域へ波及し、革命軍が地域の中心へ進軍します。', armed[0].definition.id);
  }
  if (society.civilWar) {
    for (const region of armed) {
      military.troops.get(region.rebellion.armyId).objectiveId = region.definition.seat;
    }
  }
}

export function advanceSociety(world) {
  const { society, time } = world;
  const day = socialDay(time.timestamp);
  if (day <= society.day) return;
  for (const region of society.regions.values()) region.previousUnrest = regionalUnrest(society, region);
  society.day = day;
  const price = world.nations?.states[world.military.playerCountryId].market.food ?? economyView(world).price;
  for (const region of society.regions.values()) {
    for (const pop of region.pops) {
      const pressure = Object.values(causes(world, region, pop, price)).reduce((sum, value) => sum + value, 0);
      const target = boundedUnrest(region.definition.baseline + pressure);
      pop.anger = boundedUnrest(pop.anger + (target - pop.anger) * .15);
    }
    region.backlash = Math.max(0, region.backlash - .75);
    if (region.rebellion) continue;
    const unrest = regionalUnrest(society, region);
    if (unrest >= society.definition.thresholds.rebellion) region.highDays++;
    else region.highDays = 0;
    setRegionStage(world, region, civicStage(society.definition.thresholds, unrest));
    if (region.highDays >= society.definition.thresholds.sustainedDays) startRebellion(world, region);
  }
  advanceCrisis(world);
  if (world.nations && society.civilWar) resolveRevolution(world);
  society.revision++;
}

function resolveRevolution(world) {
  const { society, military, time } = world;
  const nation = world.nations.states[military.playerCountryId];
  const capital = nation.government.capital;
  const territories = world.territory.filter(area => area.ownerId === military.playerCountryId);
  const rebelTerritories = territories.filter(area => area.controllerId === military.internalEnemyId);
  const occupied = rebelTerritories.reduce((sum, area) => sum + world.nations.provinces[area.id].population, 0);
  const total = territories.reduce((sum, area) => sum + world.nations.provinces[area.id].population, 0);
  if (!rebelTerritories.some(area => area.id === capital) || occupied <= total * .5) {
    nation.revolutionSince = null;
    return;
  }
  nation.revolutionSince ??= time.timestamp;
  if (time.timestamp - nation.revolutionSince < 60 * SOCIAL_DAY) return;
  nation.revolutionSince = null;
  if ([...military.troops.values()].some(army => army.countryId === military.internalEnemyId && army.battleId)) return;
  for (const region of society.regions.values()) {
    if (!region.rebellion) continue;
    reuniteRevolution(world, region);
    region.rebellion = null;
    region.highDays = 0;
    const regionPops = region.pops;
    for (const pop of regionPops) pop.anger = Math.max(0, pop.anger - 20);
    setRegionStage(world, region, civicStage(society.definition.thresholds, regionalUnrest(society, region)));
  }
  for (const army of military.troops.values()) {
    if (army.countryId !== military.internalEnemyId || army.battleId || !army.soldiers) continue;
    Object.assign(army, { countryId: military.playerCountryId, generalId: null, order: null });
  }
  // Control is emitted to the map by the Worker on this same tick.
  world.revolutionControl = [...(world.revolutionControl ?? []), ...rebelTerritories];
  for (const area of rebelTerritories) area.controllerId = military.playerCountryId;
  closeRevolution(world);
  society.civilWar = false;
  nation.revolution = { at: time.timestamp, previousRegime: nation.regime };
  noteWorldTimeline(world, { kind: 'revolution', countries: [military.playerCountryId],
    detail: '革命政府が旧政権を継承。', timestamp: time.timestamp });
  nation.regime = 'republic';
  transitionNationalPolitics(world, 'republic');
  world.politics.legitimacy = 52;
  notifyCampaign(world, 'crisis', '革命政府が旧政権を継承');
  recordTurningPoint(world, '革命政府が旧政権を継承', '革命勢力が首都と過半の地域人口を60日間押さえ、共和政の下で行政を再編しました。');
}

export function reconcileSociety(world) {
  const { society, military } = world;
  let changed = false;
  let remaining = false;
  let reunited = false;
  for (const region of society.regions.values()) {
    if (!region.rebellion) continue;
    const army = military.troops.get(region.rebellion.armyId);
    const holdsTerritory = region.definition.provinces.some(id =>
      military.territory.get(id).controllerId === society.definition.rebelCountryId);
    if (army.soldiers || holdsTerritory) {
      remaining = true;
      continue;
    }
    if (world.nations) {
      reuniteRevolution(world, region);
      reunited = true;
    }
    region.rebellion = null;
    region.highDays = 0;
    for (const pop of region.pops) pop.anger *= .68;
    setRegionStage(world, region, civicStage(society.definition.thresholds, regionalUnrest(society, region)));
    logSocialEvent(world, `${region.definition.name}の武装蜂起が終結`, '革命軍が解散し、地域の支配を回復しました。', region.definition.id);
    changed = true;
  }
  if (!remaining && reunited) closeRevolution(world);
  if (!remaining && society.civilWar) {
    society.civilWar = false;
    if (world.nations) world.nations.states[military.playerCountryId].revolutionSince = null;
    logSocialEvent(world, '内戦終結', '組織化された武装蜂起が終わりました。');
    changed = true;
  }
  if (changed) society.revision++;
}

export function recordSocialDraft(world, amount, { voluntary = false } = {}) {
  const { society } = world;
  const counter = voluntary ? 'volunteers' : 'drafted';
  const previousRegional = world.population ? [...society.regions.values()].map(region =>
    [region, region.pops.reduce((sum, pop) => sum + pop.size, 0)]) : [];
  const available = [...society.regions.values()].flatMap(region => region.pops.map(pop =>
    ({ pop, previous: pop.drafted, weight: society.types.get(pop.id).draftWeight * region.definition.draft })));
  let remaining = amount;
  while (remaining > 0) {
    const eligible = available.filter(entry => entry.pop.size > 0);
    if (!eligible.length) throw new Error('徴兵できる地域人口が不足しています。');
    const weight = eligible.reduce((sum, entry) => sum + entry.weight * entry.pop.size, 0);
    const shares = eligible.map(({ pop, weight: local }) => ({ pop, quota: remaining * local * pop.size / weight }));
    let assigned = 0;
    for (const { pop, quota } of shares) {
      const draw = Math.min(pop.size, Math.floor(quota));
      pop.size -= draw;
      pop[counter] += draw;
      assigned += draw;
    }
    remaining -= assigned;
    shares.sort((a, b) => (b.quota % 1) - (a.quota % 1));
    for (const { pop } of shares) {
      if (!remaining) break;
      if (!pop.size) continue;
      pop.size--;
      pop[counter]++;
      remaining--;
    }
  }
  for (const { pop, previous } of available) {
    const impact = (pop.drafted - previous) / pop.initial * society.types.get(pop.id).levy;
    pop.anger = boundedUnrest(pop.anger + 42 * impact);
  }
  for (const region of society.regions.values()) {
    if (!region.rebellion) setRegionStage(world, region, civicStage(society.definition.thresholds, regionalUnrest(society, region)));
  }
  for (const [region, size] of previousRegional) {
    const current = region.pops.reduce((sum, pop) => sum + pop.size, 0);
    removeRegionalPopulation(world, region.definition, size - current);
  }
  if (world.population) reconcilePopulation(world, world.military.playerCountryId);
  society.revision++;
}

function policyCost(world, region, action, lawKey) {
  const { society } = world;
  if (world.time.ended) return { error: 'キャンペーンは終了しています。' };
  if (!region) return { error: '対象の地域が見つかりません。' };
  const { definition, day, laws } = society;
  if (action === 'reform') {
    const law = Object.hasOwn(definition.laws, lawKey) ? definition.laws[lawKey] : null;
    if (!law) return { error: '変更する法律を選んでください。' };
    if (laws[lawKey] === 'reformed') return { error: 'この改革は施行済みです。' };
    return { cost: law.cost, description: law.description, law };
  }
  if (action !== 'concession' && action !== 'repression') return { error: '政策が見つかりません。' };
  if (world.military.territory.get(region.definition.seat).controllerId !== definition.countryId) {
    return { error: '地域の中心を支配していないため実施できません。' };
  }
  const until = action === 'concession' ? region.concessionUntil : region.suppressionUntil;
  if (day < until) return { error: `再実施まで ${until - day} 日。` };
  return { ...definition[action] };
}

export function quoteSocialPolicy(world, order) {
  return policyCost(world, world.society.regions.get(order.regionId), order.action, order.lawKey);
}

export function enactSocialPolicy(world, { regionId, action, lawKey }) {
  const { society } = world;
  const region = society.regions.get(regionId);
  const plan = policyCost(world, region, action, lawKey);
  if (plan.error) return plan;
  const taxMultiplier = action === 'reform' ? plan.law.reformed.taxMultiplier : undefined;
  if (!fundPublicPolicy(world, { ...plan, taxMultiplier })) return { error: '国庫または食料備蓄が不足しています。' };
  let title;
  if (action === 'reform') {
    society.laws[lawKey] = 'reformed';
    for (const area of society.regions.values()) {
      for (const pop of area.pops) pop.anger = boundedUnrest(pop.anger - plan.law.reformed.relief[pop.id]);
    }
    title = `${plan.law.reformed.name}を施行`;
  } else if (action === 'concession') {
    for (const pop of region.pops) {
      pop.anger = boundedUnrest(pop.anger - plan.relief * society.types.get(pop.id).food);
    }
    region.highDays = 0;
    region.concessionUntil = society.day + plan.cooldown;
    title = `${region.definition.name}で食料救済を実施`;
  } else {
    region.suppressionUntil = society.day + plan.days;
    region.backlash += plan.backlash;
    region.highDays = 0;
    title = `${region.definition.name}で騒乱を抑制`;
  }
  for (const area of society.regions.values()) {
    if (!area.rebellion) setRegionStage(world, area, civicStage(society.definition.thresholds, regionalUnrest(society, area)));
  }
  logSocialEvent(world, title, plan.description, action === 'reform' ? null : regionId);
  society.revision++;
  return { title };
}

function interestView(group, pops) {
  let size = 0;
  let pressure = 0;
  for (const pop of pops) {
    const members = pop.size * (group.members[pop.id] ?? 0);
    size += members;
    pressure += pop.anger * members;
  }
  const grievance = size ? Math.round(pressure / size) : 0;
  return { name: group.name, demand: group.demand, grievance, support: 100 - grievance };
}

export function societyView(world) {
  const { society, economy, military } = world;
  const price = world.nations?.states[world.military.playerCountryId].market.food ?? economyView(world).price;
  const regions = [...society.regions.values()].map(region => {
    const { id, name, provinces } = region.definition;
    const unrest = regionalUnrest(society, region);
    const rebelLand = provinces.filter(province => military.territory.get(province).controllerId === society.definition.rebelCountryId)
      .map(province => military.provinces.get(province).name);
    return {
      id, name, unrest, change: unrest - region.previousUnrest, stage: region.stage,
      stageLabel: stageNames[region.stage], highDays: region.highDays,
      suppressionDays: Math.max(0, region.suppressionUntil - society.day), rebelLand,
      demographics: populationView(world, provinces),
      populations: region.pops.map(pop => ({
        id: pop.id, name: society.types.get(pop.id).name, size: pop.size, drafted: pop.drafted, volunteers: pop.volunteers,
        unrest: Math.round(pop.anger), causes: causes(world, region, pop, price),
      })),
      interests: society.definition.interestGroups.map(group => interestView(group, region.pops)),
      policies: {
        concession: policyCost(world, region, 'concession'),
        repression: policyCost(world, region, 'repression'),
      },
    };
  });
  const highest = regions.reduce((top, row) => stageOrder.indexOf(row.stage) > stageOrder.indexOf(top.stage) ? row : top, regions[0]);
  const laws = Object.entries(society.definition.laws).map(([key, law]) => ({
    id: key, name: law.name, active: law[society.laws[key]].name, proposed: law.reformed.name,
    description: law.description, cost: law.cost, enacted: society.laws[key] === 'reformed',
  }));
  return { regions, laws, events: society.events, civilWar: society.civilWar,
    revolutionaryTerms: revolutionaryTerms(world),
    phase: society.civilWar ? '内戦' : highest.stageLabel, thresholds: society.definition.thresholds,
    price, treasury: economy.account.treasury, food: economy.account.food, ended: world.time.ended,
    rebelCapital: military.territory.get(world.definitions.scenario.defaultProvinceId)?.controllerId === society.definition.rebelCountryId,
    revision: society.revision,
  };
}

export function applyTreatyUnrest(world, { national, regional, provinceId, title }) {
  const { society } = world;
  for (const area of society.regions.values()) {
    const extra = provinceId && area.definition.provinces.includes(provinceId) ? regional : 0;
    area.previousUnrest = regionalUnrest(society, area);
    for (const pop of area.pops) pop.anger = boundedUnrest(pop.anger + national + extra);
    if (!area.rebellion) setRegionStage(world, area, civicStage(society.definition.thresholds, regionalUnrest(society, area)));
  }
  logSocialEvent(world, title, `講和の国内影響　全国の不満 ${national > 0 ? '+' : ''}${national}${regional ? `、割譲地域はさらに +${regional}` : ''}。`);
  society.revision++;
}

export function applyPoliticalUnrest(world, { title, detail, national = 0, members = {}, relief = 0 }) {
  const { society } = world;
  for (const area of society.regions.values()) {
    area.previousUnrest = regionalUnrest(society, area);
    for (const pop of area.pops) {
      pop.anger = boundedUnrest(pop.anger + national - (members[pop.id] ?? 0) * relief);
    }
    if (!area.rebellion) setRegionStage(world, area, civicStage(society.definition.thresholds, regionalUnrest(society, area)));
  }
  logSocialEvent(world, title, detail);
  society.revision++;
}
