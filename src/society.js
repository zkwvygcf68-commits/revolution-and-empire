import { commandStatuteOrder, quoteStatuteOrder, socialLawLevel, socialLegislation, statuteEffect } from './statutes.js';
import { nationalPlan } from './national-ai.js';
import { advanceCivicMovement, civicMovement, coolCivicMovement, movementNames, postwarMandate } from './civic-movements.js';
import { aiControls, issueAiOrder, noteWorldTimeline } from './governance.js';
import { notifyCampaign } from './quality.js';
import { populationView, reconcilePopulation, removeRegionalPopulation, shiftProvincePopulation, updatePopulationPolitics } from './population.js';
import { cabinetModifier, institutionalUnrest } from './institutions.js';
import { bilateral, synchronizeRelations, worldCountryName } from './relations.js';
import { transitionNationalPolitics } from './politics.js';
import { recordTurningPoint } from './campaign.js';
import { closeRevolution, establishRevolution, reuniteRevolution } from './nations.js';
import { HOUR_MS } from './world.js';
import { economyView, fundPublicPolicy, warTaxFactor } from './economy.js';
import { demobilizeLandArmy } from './landforces.js';
import { raiseRebelArmy } from './military.js';
import { createSuccessorCountry } from './statehood.js';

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
      movement: civicMovement(initialDay),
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
  const nation = world.nations?.states[world.military.playerCountryId];
  const foodStress = nation ? Math.max(0, price - 100 - (1 - nation.currency) * 52) * .86 + (nation.foodDeprivation ?? 0) * 90 :
    Math.max(0, price - 100) * .86;
  const type = society.types.get(pop.id);
  const tax = society.definition.laws.tax[socialLawLevel(world, 'tax')];
  const rights = society.definition.laws.rights[socialLawLevel(world, 'rights')];
  return {
    food: foodStress * region.definition.food * type.food,
    tax: 16 * region.definition.tax * type.tax * (economy.rates.taxPerWorker / economy.baseTaxPerWorker) * warTaxFactor(world) *
      (world.governance?.shared ? tax.taxMultiplier : 1),
    levy: 180 * (pop.drafted / Math.max(1, pop.initial)) * type.levy,
    law: tax.pressure[pop.id] + rights.pressure[pop.id] + institutionalUnrest(world, world.military.playerCountryId, pop.id) +
      cabinetRegionalPressure(world.nations?.states[world.military.playerCountryId], pop.id),
    fiscal: world.nations?.states[world.military.playerCountryId].fiscal.taxReformed ?
      ({ notables: 8, farmers: -3, merchants: -1, workers: -1 }[pop.id] ?? 0) : 0,
    backlash: region.backlash,
    autonomy: region.definition.provinces.some(id => world.nations?.states[society.definition.countryId]?.autonomousProvinces?.[id] >
      world.time.timestamp) ? -8 : 0,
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
  const supporters = world.nations && region.movement.grievances ? region.pops.map(pop =>
    Math.floor(pop.size * boundedUnrest((pop.anger - society.definition.thresholds.petition) * 2.5) / 100)) : null;
  const split = world.nations ? establishRevolution(world, region, supporters) : null;
  if (world.nations && !split) return;
  const armyId = `rebel-${world.governance?.shared ? society.definition.countryId + '-' : ''}${id}-${++society.nextRebel}`;
  raiseRebelArmy(world, {
    id: armyId, name: `${name}革命軍`, countryId: society.definition.rebelCountryId,
    provinceId: rebelBase, soldiers: split?.soldiers ?? rebelSoldiers, generalId: society.definition.rebelGeneralId,
  });
  region.rebellion = { armyId, started: society.day, ...(split ? { split, mandate: region.movement.grievances,
    support: supporters?.reduce((sum, value) => sum + value, 0), demand: region.movement.demand } : {}) };
  region.movement.stage = 'armed';
  region.movement.since = society.day;
  region.stage = 'rebellion';
  region.stageSince = society.day;
  const baseName = military.provinces.get(rebelBase).name;
  notifyCampaign(world, 'crisis', `${name}で反乱`, `${baseName}で革命軍が蜂起しました。`);
  logSocialEvent(world, `${name}で反乱`, `${baseName}で革命軍が蜂起。地図の軍から対応できます。`, id);
}

function assessCivilWar(world) {
  const { society, military } = world;
  const id = military.playerCountryId;
  const enemy = military.internalEnemyId;
  const state = world.nations.states[id];
  const revolution = world.nations.states[enemy];
  const holdings = world.territory.filter(area => area.ownerId === id);
  const areas = holdings.filter(area => area.controllerId === enemy);
  const people = rows => rows.reduce((total, area) => total + world.nations.provinces[area.id].population, 0);
  const share = people(areas) / Math.max(1, people(holdings));
  const forces = [...military.troops.values()].filter(army => army.countryId === id || army.countryId === enemy);
  const battles = new Set(forces.map(army => army.battleId).filter(Boolean));
  const power = country => forces.filter(army => army.countryId === country)
    .reduce((sum, army) => sum + army.soldiers * Math.max(.18, army.morale / 100), 0);
  const armedSince = Math.min(society.day, ...[...society.regions.values()].filter(region => region.rebellion)
    .map(region => region.rebellion.started));
  return { areas, share, age: society.day - armedSince, government: power(id), opposition: power(enemy),
    capitalLost: areas.some(area => area.id === state.government.capital), legitimacy: world.politics.legitimacy,
    inBattle: [...battles].some(battleId => {
      const battle = military.battles.get(battleId);
      return battle?.endedAt === null && (battle.countries?.includes(enemy) ||
        battle.armyIds.some(armyId => military.troops.get(armyId)?.countryId === enemy));
    }),
    revolution };
}

function neutralMediator(world, position) {
  const id = world.military.playerCountryId;
  return Object.keys(world.nations.profiles).filter(other => {
    const pact = bilateral(world, id, other);
    const state = world.nations.states[other];
    return other !== id && !world.military.rebelOwners?.has(other) && state.government.status === 'stable' &&
      state.credit >= 45 && (pact?.alliance || (pact?.opinion ?? 0) >= 22) && !pact?.war &&
      (!position.capitalLost || position.government > 0);
  }).sort((a, b) => Number(Boolean(bilateral(world, id, b).alliance)) - Number(Boolean(bilateral(world, id, a).alliance)) ||
    bilateral(world, id, b).opinion - bilateral(world, id, a).opinion)[0] ?? null;
}

function revolutionaryTerms(world, position) {
  if (!world.nations || !world.society.civilWar || world.military.independentRevolution) return undefined;
  const situation = position ?? assessCivilWar(world);
  const { areas, age, capitalLost, legitimacy, government, opposition, share, revolution } = situation;
  const common = world.time.ended ? 'キャンペーンは終了しています。' : situation.inBattle ? '革命軍と会戦中は協定を結べません。' :
    !areas.length ? '革命政府が統治する領土がありません。' : '';
  const requirement = 45 - 4 * cabinetModifier(world, world.military.playerCountryId, 'justice');
  const cash = world.economy.account.treasury;
  const mediator = age >= 90 && !common ? neutralMediator(world, situation) : null;
  const localPeace = common || (capitalLost || age < 28 || share > .46 ? '首都を維持し、地域での対立が28日以上続いている必要があります。' : '');
  const negotiations = common || (age < 45 || government < opposition * .35 || opposition < government * .24 ?
    '内戦45日以上と、双方に交渉を支える軍事基盤が必要です。' : '');
  return { areas, age, share, government, opposition, capitalLost, mediator,
    treasury: revolution.account.treasury, debt: revolution.debt, seat: revolution.government.seat,
    population: revolution.account.civilianPopulation,
    unity: common || (capitalLost ? '首都の支配を回復してください。' :
      legitimacy < requirement || age < world.society.definition.thresholds.civilWarDays ?
        '和解には継続中の支配と正統性' + requirement + '以上が必要です。' :
        cash < 18000 ? '和解の再建費18,000が不足しています。' : ''),
    independence: common || (!world.territory.some(area => area.ownerId === world.military.playerCountryId &&
      area.controllerId !== world.military.internalEnemyId) ? '政府が保持する領域がなく、新政府への移行を待つ必要があります。' : ''),
    autonomy: localPeace || (cash < 9000 ? '自治移行費9,000が不足しています。' : ''),
    'power-sharing': negotiations || (cash < 11000 ? '移行費11,000が不足しています。' : ''),
    mediation: negotiations || (!mediator || age < 90 ? '内戦90日以上と、政府に友好的な中立国が必要です。' :
      cash < 14000 ? '仲介後の復興費14,000が不足しています。' : ''),
  };
}

const civilAccordCosts = { unity: 18000, independence: 0, autonomy: 9000, 'power-sharing': 11000, mediation: 14000 };
const civilAccordNames = { unity: '内戦を和解で終結', independence: '革命政府の独立を承認', autonomy: '地方自治協定が成立',
  'power-sharing': '新しい連立政府が成立', mediation: '第三国の仲介で内戦が終結' };

export function quoteRevolutionAccord(world, action) {
  const terms = revolutionaryTerms(world);
  if (!terms || !Object.hasOwn(civilAccordCosts, action)) return { error: '交渉できる内戦を選んでください。' };
  return terms[action] ? { error: terms[action] } : { cost: civilAccordCosts[action], terms };
}

function reuniteCivilWar(world, changed, demobilized = false) {
  const { military, society } = world;
  const id = military.playerCountryId;
  for (const region of society.regions.values()) if (region.rebellion) reuniteRevolution(world, region);
  for (const area of changed) area.controllerId = id;
  for (const army of military.troops.values()) {
    if (army.countryId !== military.internalEnemyId || !army.soldiers) continue;
    Object.assign(army, { countryId: id, order: null, generalId: null, lastEvent: '内戦の終結で国軍に編入。' });
    if (demobilized) demobilizeLandArmy(world, army);
  }
  closeRevolution(world);
  reconcilePopulation(world, id);
}

function finishCivilWar(world, outcome, title, detail) {
  const { society, military, time } = world;
  const nation = world.nations.states[military.playerCountryId];
  for (const region of society.regions.values()) {
    if (region.rebellion) {
      postwarMandate(region, outcome, society.day);
      for (const pop of region.pops) pop.anger = boundedUnrest(pop.anger - (outcome === 'government-victory' ? 10 : 20));
    }
    if (!region.rebellion && !region.movement.organization) continue;
    region.rebellion = null;
    region.highDays = 0;
    region.movement = { ...civicMovement(society.day), cooldown: society.day + (outcome === 'government-victory' ? 80 : 140) };
    setRegionStage(world, region, civicStage(society.definition.thresholds, regionalUnrest(society, region)));
  }
  society.civilWar = false;
  nation.revolutionSince = null;
  nation.civilOutcome = { kind: outcome, at: time.timestamp, title, detail };
  noteWorldTimeline(world, { kind: 'revolution', countries: [military.playerCountryId], detail: title + '。' + detail, timestamp: time.timestamp });
  logSocialEvent(world, title, detail);
  recordTurningPoint(world, title, detail);
  updatePopulationPolitics(world);
  world.economy.revision++;
  society.revision++;
}

export function settleRevolutionAccord(world, action) {
  const quote = quoteRevolutionAccord(world, action);
  if (quote.error) return quote;
  if (quote.cost && !fundPublicPolicy(world, { cost: quote.cost })) return { error: '協定を実施するための国庫が不足しています。' };
  const { military, time } = world;
  const id = military.playerCountryId, enemy = military.internalEnemyId;
  const nation = world.nations.states[id];
  const revolution = world.nations.states[enemy];
  const changed = quote.terms.areas;
  if (action === 'independence' && world.governance?.shared) {
    const seat = changed.find(area => area.id === revolution.government.seat)?.id ?? changed[0].id;
    createSuccessorCountry(world, { origin: world.statehood.foundations[id]?.origin ?? id, name: worldCountryName(world, id) + '革命共和国',
      capital: seat, provinces: changed.map(row => row.id), regime: revolution.regime, faction: enemy });
  } else if (action === 'independence') {
    for (const area of changed) {
      shiftProvincePopulation(world, area.id, id, enemy);
      for (const site of world.economy.industries.values()) if (site.provinceId === area.id) site.countryId = enemy;
    }
    delete world.population.revisions[enemy];
    reconcilePopulation(world, enemy);
    const seat = changed.find(area => area.id === revolution.government.seat)?.id ?? changed[0].id;
    Object.assign(revolution.government, { status: 'independent', capital: seat, seat, administration: .8 });
    military.independentRevolution = true;
    military.independentRebels?.add(enemy);
    for (const army of military.troops.values()) {
      if (army.countryId === enemy || army.order?.legs.some(edge => changed.some(area => area.id === edge.to))) army.order = null;
    }
    synchronizeRelations(world);
  } else {
    reuniteCivilWar(world, changed);
    if (action === 'autonomy' || action === 'mediation') {
      nation.autonomousProvinces ??= {};
      for (const area of changed) nation.autonomousProvinces[area.id] = time.timestamp + 5 * 365 * SOCIAL_DAY;
    }
    if (action === 'power-sharing') {
      if (['royal', 'empire', 'terror'].includes(nation.regime)) {
        nation.regime = 'constitutional';
        transitionNationalPolitics(world, nation.regime);
      }
      world.politics.government = [...new Set([...world.politics.government, 'popular'])];
      if (world.institutions?.[id]) world.institutions[id].coalition = [...world.politics.government];
      world.politics.legitimacy = boundedUnrest(world.politics.legitimacy + 8);
      nation.government.legitimacy = world.politics.legitimacy;
    }
    if (action === 'mediation') {
      const pact = bilateral(world, id, quote.terms.mediator);
      pact.opinion = Math.min(80, pact.opinion + 10);
    }
  }
  const title = civilAccordNames[action];
  const detail = action === 'mediation' ? worldCountryName(world, quote.terms.mediator) + 'の仲介で' +
    changed.length + '州に5年間の自治を付与。' : action === 'autonomy' ? changed.length + '州に5年間の自治を付与。' :
    action === 'power-sharing' ? '政府に民衆派を加え、旧革命軍を国軍に統合。' : changed.length + '州の統治と武装勢力の戦後処理に合意。';
  finishCivilWar(world, action, title, detail);
  return { title, detail, territory: changed };
}

function planCivicResponse(world) {
  const { society, military } = world;
  const id = military.playerCountryId;
  const nation = world.nations.states[id];
  if (!nation.government.seat) return;
  const strategy = nationalPlan(world, id);
  if (society.civilWar) {
    const terms = revolutionaryTerms(world);
    if (!terms || terms.age < 28) return;
    const options = terms.age > 150 && (terms.capitalLost || terms.share > .35) ?
      ['mediation', 'power-sharing', 'autonomy', 'unity', 'independence'] :
      strategy?.goal === 'survival' && terms.age > 50 ?
        ['autonomy', 'power-sharing', 'unity', 'mediation'] : ['unity', 'autonomy', 'power-sharing', 'mediation'];
    const action = options.find(key => !terms[key] && (key === 'independence' ||
      nation.account.treasury - civilAccordCosts[key] > Math.max(2000, (nation.budget?.spending ?? 0) * 4)) &&
      (key !== 'unity' || terms.opposition <= terms.government * 1.25));
    if (!action) return;
    const regime = action === 'power-sharing' && ['royal', 'empire', 'terror'].includes(nation.regime);
    const result = issueAiOrder(world, id, { type: 'revolution-accord', action, regime }, {
      goal: '内戦の終結', reason: '領土と戦力、再建費を比較し、受諾可能な協定を選択。',
      military: { government: terms.government, opposition: terms.opposition, capitalLost: terms.capitalLost },
    });
    if (result.territory?.length) world.revolutionControl = [...(world.revolutionControl ?? []), ...result.territory];
    return;
  }
  const region = [...society.regions.values()].filter(candidate => !candidate.rebellion &&
    ['demands', 'standoff', 'protest', 'split'].includes(candidate.movement.stage) && society.day >= candidate.movement.cooldown)
    .sort((a, b) => b.movement.radicalism - a.movement.radicalism)[0];
  if (!region) return;
  const regionId = region.definition.id;
  const demand = region.movement.demand;
  const commands = [];
  if (demand === 'tax' || demand === 'rights') commands.push({ type: 'social-policy', regionId, action: 'reform', lawKey: demand });
  if (demand === 'food' || region.movement.stage === 'protest' || strategy?.rebuilt) {
    commands.push({ type: 'social-policy', regionId, action: 'concession' });
  }
  if (['standoff', 'protest', 'split'].includes(region.movement.stage) && !['constitutional', 'republic', 'westminster'].includes(nation.regime) &&
      (strategy?.traits.reform ?? .45) < .63 && !strategy?.rebuilt) {
    commands.push({ type: 'social-policy', regionId, action: 'repression' });
  }
  const command = commands.find(order => {
    const quote = quoteSocialPolicy(world, order);
    return !quote.error && world.economy.account.treasury >= quote.cost + Math.max(1000, (nation.budget?.spending ?? 0) * 4) &&
      world.economy.account.food >= (quote.food ?? 0);
  });
  if (command) issueAiOrder(world, id, command, { goal: '組織化した政治運動との対話',
    reason: region.definition.name + 'の要求と財政余力を比較して政策を選択。' });
}

function advanceCrisis(world) {
  const { society, military } = world;
  const armed = [...society.regions.values()].filter(region => region.rebellion);
  const escalated = armed.length > 1 || armed.some(region =>
    society.day - region.rebellion.started >= society.definition.thresholds.civilWarDays);
  if (!society.civilWar && escalated) {
    society.civilWar = true;
    noteWorldTimeline(world, { kind: 'civil-war-start', countries: [military.playerCountryId, military.internalEnemyId],
      detail: armed.map(region => region.definition.name).join('・') + 'の武装蜂起が長期化または他地域に波及。', timestamp: world.time.timestamp,
      movements: armed.map(region => ({ region: region.definition.id, demand: region.rebellion.demand ?? null,
        mandate: region.rebellion.mandate ?? null, successor: region.settlement?.outcome ?? null })) });
    notifyCampaign(world, 'crisis', '内戦が始まりました', '蜂起が長期化または他地域へ波及しました。');
    logSocialEvent(world, '内戦が始まりました', '蜂起が長期化または他地域へ波及し、革命軍が地域の中心へ進軍します。', armed[0].definition.id);
  }
  if (society.civilWar) {
    for (const region of armed) {
      const army = military.troops.get(region.rebellion.armyId);
      if (army) army.objectiveId = region.definition.seat;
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
    const weightedCauses = { food: 0, tax: 0, levy: 0, law: 0, fiscal: 0, backlash: 0 };
    const people = Math.max(1, region.pops.reduce((total, pop) => total + pop.size, 0));
    for (const pop of region.pops) {
      const input = causes(world, region, pop, price);
      if (world.nations && !region.rebellion) for (const key of Object.keys(weightedCauses)) weightedCauses[key] += input[key] * pop.size / people;
      const pressure = Object.values(input).reduce((sum, value) => sum + value, 0);
      const target = boundedUnrest(region.definition.baseline + pressure);
      pop.anger = boundedUnrest(pop.anger + (target - pop.anger) * .15);
    }
    region.backlash = Math.max(0, region.backlash - .75);
    if (region.rebellion) continue;
    const unrest = regionalUnrest(society, region);
    if (unrest >= society.definition.thresholds.rebellion) region.highDays++;
    else region.highDays = 0;
    setRegionStage(world, region, civicStage(society.definition.thresholds, unrest));
    const { thresholds } = society.definition;
    if (!world.nations) {
      if (region.highDays >= thresholds.sustainedDays) startRebellion(world, region);
      continue;
    }
    const previous = region.movement.stage;
    const ready = advanceCivicMovement(region, day, unrest, weightedCauses, thresholds, world.politics.legitimacy);
    if (previous !== region.movement.stage && ['demands', 'protest'].includes(region.movement.stage)) {
      logSocialEvent(world, region.definition.name + 'で' + movementNames[region.movement.stage],
        '組織力 ' + Math.floor(region.movement.organization) + '・急進度 ' + Math.floor(region.movement.radicalism) + '。', region.definition.id);
    }
    if (ready && region.highDays >= thresholds.sustainedDays) startRebellion(world, region);
  }
  advanceCrisis(world);
  if (world.nations && society.civilWar) resolveRevolution(world);
  if (world.governance?.shared && day % 7 === 0 && aiControls(world, society.definition.countryId, 'politics')) planCivicResponse(world);
  society.revision++;
}

function resolveRevolution(world) {
  const { society, military, time } = world;
  const id = military.playerCountryId;
  const nation = world.nations.states[id];
  const position = assessCivilWar(world);
  if (position.inBattle) return;
  if (position.areas.length && position.age >= 35 && position.opposition < 200 && position.government > 1800 && !position.capitalLost) {
    reuniteCivilWar(world, position.areas, true);
    world.revolutionControl = [...(world.revolutionControl ?? []), ...position.areas];
    finishCivilWar(world, 'government-victory', '政府が統治を回復', '革命派の軍が戦闘継続能力を失い、支配地を引き渡しました。');
    return;
  }
  const overthrown = position.capitalLost && position.share > .5;
  const collapse = position.areas.length && position.age >= 28 && position.government < 350 && position.opposition > 600 &&
    (!nation.government.seat || nation.government.administration < .55 && position.legitimacy < 34);
  const politicalDefeat = position.age >= 60 && position.capitalLost && position.share >= .24 &&
    position.opposition > position.government * 1.35 && position.legitimacy < 36;
  if (!overthrown && !collapse && !politicalDefeat) {
    nation.revolutionSince = null;
    return;
  }
  nation.revolutionSince ??= time.timestamp;
  const waiting = collapse ? 21 : politicalDefeat ? 35 : 60;
  if (time.timestamp - nation.revolutionSince < waiting * SOCIAL_DAY) return;
  const previousRegime = nation.regime;
  const host = position.government > 0 ? neutralMediator(world, position) : null;
  const outcome = host ? 'exile' : collapse ? 'collapse' : 'revolution';
  const detail = host ? '旧政府が' + worldCountryName(world, host) + 'へ亡命。' :
    collapse ? '旧政府が実効的な行政と軍事力を失いました。' :
      politicalDefeat ? '首都と指揮系統を失った政府が退陣しました。' : '革命派が首都と過半の人口を継続して支配しました。';
  reuniteCivilWar(world, position.areas, true);
  world.revolutionControl = [...(world.revolutionControl ?? []), ...position.areas];
  nation.revolution = { at: time.timestamp, previousRegime, ...(host ? { exiledGovernment: host } : {}) };
  nation.regime = 'republic';
  transitionNationalPolitics(world, 'republic');
  world.politics.legitimacy = 52;
  nation.government.legitimacy = 52;
  finishCivilWar(world, outcome, '革命政府が旧政権を継承', detail);
  notifyCampaign(world, 'crisis', '革命政府が旧政権を継承');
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
    if (army?.soldiers || holdsTerritory) {
      remaining = true;
      continue;
    }
    if (world.nations) {
      reuniteRevolution(world, region);
      postwarMandate(region, 'government-victory', society.day);
      reunited = true;
    }
    region.rebellion = null;
    region.highDays = 0;
    region.movement = { ...civicMovement(society.day), cooldown: society.day + 90 };
    for (const pop of region.pops) pop.anger *= .68;
    setRegionStage(world, region, civicStage(society.definition.thresholds, regionalUnrest(society, region)));
    logSocialEvent(world, `${region.definition.name}の武装蜂起が終結`, '革命軍が解散し、地域の支配を回復しました。', region.definition.id);
    changed = true;
  }
  if (!remaining && reunited) closeRevolution(world);
  if (!remaining && society.civilWar) {
    if (world.nations) finishCivilWar(world, 'government-victory', '内戦終結', '革命派の武装蜂起が終わり、領土の支配を回復しました。');
    else {
      society.civilWar = false;
      logSocialEvent(world, '内戦終結', '組織化された武装蜂起が終わりました。');
    }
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
    const impact = (pop.drafted - previous) / Math.max(1, pop.initial) * society.types.get(pop.id).levy;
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
  if (action === 'repression' && statuteEffect(world, definition.countryId, 'policeReview')) return { error: '司法の警察監督により、行政命令による弾圧はできません。' };
  if (action !== 'concession' && action !== 'repression') return { error: '政策が見つかりません。' };
  if (world.military.territory.get(region.definition.seat).controllerId !== definition.countryId) {
    return { error: '地域の中心を支配していないため実施できません。' };
  }
  const until = action === 'concession' ? region.concessionUntil : region.suppressionUntil;
  if (day < until) return { error: `再実施まで ${until - day} 日。` };
  return { ...definition[action] };
}

export function quoteSocialPolicy(world, order) {
  if (world.governance?.shared && order.action === 'reform') {
    return quoteStatuteOrder(world, world.military.playerCountryId, { action:'file', law:socialLegislation[order.lawKey] });
  }
  return policyCost(world, world.society.regions.get(order.regionId), order.action, order.lawKey);
}

export function applySocialLegislation(world, key, title) {
  const { society } = world;
  const law = society.definition.laws[key];
  for (const area of society.regions.values()) {
    for (const pop of area.pops) pop.anger = boundedUnrest(pop.anger - law.reformed.relief[pop.id]);
    if (area.movement.demand === key) coolCivicMovement(area, society.day, 21, 29);
    if (!area.rebellion) setRegionStage(world, area, civicStage(society.definition.thresholds, regionalUnrest(society, area)));
  }
  logSocialEvent(world, title, law.description);
  society.revision++;
}

export function enactSocialPolicy(world, { regionId, action, lawKey }) {
  if (world.governance?.shared && action === 'reform') {
    return commandStatuteOrder(world, world.military.playerCountryId, { action:'file', law:socialLegislation[lawKey] });
  }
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
      if (area.movement.demand === lawKey) coolCivicMovement(area, society.day, 21, 29);
    }
    title = `${plan.law.reformed.name}を施行`;
  } else if (action === 'concession') {
    for (const pop of region.pops) {
      pop.anger = boundedUnrest(pop.anger - plan.relief * society.types.get(pop.id).food);
    }
    coolCivicMovement(region, society.day, 14, 21);
    region.highDays = 0;
    region.concessionUntil = society.day + plan.cooldown;
    title = `${region.definition.name}で食料救済を実施`;
  } else {
    region.suppressionUntil = society.day + plan.days;
    region.backlash += plan.backlash;
    coolCivicMovement(region, society.day, plan.days, 7);
    region.movement.radicalism = boundedUnrest(region.movement.radicalism + Math.ceil(plan.backlash / 2));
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
      movement: world.nations ? { ...region.movement, label: movementNames[region.movement.stage],
        settlement: region.settlement, support: region.rebellion?.support } : undefined,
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
  const laws = Object.entries(society.definition.laws).map(([key, law]) => {
    const level = socialLawLevel(world, key);
    return { id:key, name:law.name, active:law[level].name, proposed:law.reformed.name,
      description:law.description, cost:law.cost, enacted:level === 'reformed' };
  });
  return { regions, laws, sharedLegislation:Boolean(world.governance?.shared), events: society.events, civilWar: society.civilWar,
    day: society.day, revolutionaryTerms: revolutionaryTerms(world),
    civilOutcome: world.nations?.states[military.playerCountryId].civilOutcome,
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
import { cabinetRegionalPressure } from './cabinet-policy.js';
