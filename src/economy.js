import { refreshDevelopmentEffects } from './development.js';
import { treatyRecruitmentRoom } from './war-aims.js';
import { publicFinanceView } from './finance.js';
import { campaignUpkeepFactor } from './quality.js';
import { landArmyMix } from './landforces.js';
import { industryView } from './industry.js';
import { nationalForecast, settleNations } from './nations.js';
import { HOUR_MS } from './world.js';
import { maritimeUpkeep } from './maritime.js';
import { authorizationLaws, isStatuteEnacted } from './statutes.js';

const DAY_MS = HOUR_MS * 24;
const FORECAST_DAYS = 7;
const STOCK_FIELDS = ['civilianPopulation', 'civilianWorkers', 'treasury', 'food', 'equipment', 'ore'];
const RATE_FIELDS = [
  'taxPerWorker', 'foodPerWorker', 'equipmentPerWorker', 'civilianFoodPerPerson',
  'armyFoodPerSoldier', 'armyEquipmentPerSoldier', 'upkeepPerSoldier', 'targetFoodReserveDays',
];
const realizedDay = timestamp => Math.floor(timestamp / DAY_MS);

export function setupEconomy(world, data) {
  const { rates, levy, countryId } = data;
  if (countryId !== world.military.playerCountryId ||
      STOCK_FIELDS.some(key => !Number.isSafeInteger(data[key]) || data[key] < 0) ||
      data.civilianWorkers > data.civilianPopulation ||
      RATE_FIELDS.some(key => !Number.isFinite(rates?.[key]) || rates[key] <= 0) ||
      !Array.isArray(rates.foodSeasonMultipliers) || rates.foodSeasonMultipliers.length !== 12 ||
      rates.foodSeasonMultipliers.some(multiplier => !Number.isFinite(multiplier) || multiplier <= 0) ||
      !levy || ['step', 'defaultSize', 'maxPerOrder', 'cashPerRecruit', 'equipmentPerRecruit'].some(key =>
        !Number.isSafeInteger(levy[key]) || levy[key] <= 0) ||
      levy.defaultSize > levy.maxPerOrder || levy.defaultSize % levy.step || levy.maxPerOrder % levy.step ||
      !Number.isFinite(levy.recruitMorale) || levy.recruitMorale < 0 || levy.recruitMorale > 100) {
    throw new Error('経済シナリオの定義が無効です。');
  }

  world.economy = {
    countryId, rates: { ...rates }, baseTaxPerWorker: rates.taxPerWorker, levy,
    account: Object.fromEntries(STOCK_FIELDS.map(key => [key, data[key]])),
    initialWorkers: data.civilianWorkers, industries: new Map(), treatyTax: 0,
    lastSettledDay: realizedDay(world.time.timestamp),
    distribution: { foodRate: 1, equipmentRate: 1, civilianFoodShortage: 0, armyFoodShortage: 0, equipmentShortage: 0 },
    revision: 0,
  };
}

function forceSize(world) {
  let soldiers = 0;
  for (const army of world.military.troops.values()) {
    if (army.countryId === world.economy.countryId) soldiers += army.soldiers;
  }
  return soldiers;
}

export function warTaxFactor(world) {
  const taxEnacted = world.governance?.shared ?
    isStatuteEnacted(world, world.military.playerCountryId, authorizationLaws.tax) : world.politics?.taxEnacted;
  return taxEnacted ? world.politics.rules.taxMultiplier : 1;
}

function productionContext(world) {
  const { countryId, rates, industries, initialWorkers, treatyTax } = world.economy;
  const totals = { food: 0, equipment: 0, ore: 0, revenue: 0 };
  for (const { provinceId, output } of industries.values()) {
    if (world.military.territory.get(provinceId).controllerId !== countryId) continue;
    for (const key of Object.keys(totals)) totals[key] += output[key] ?? 0;
  }
  return { rates, initialWorkers, totals, treatyTax, upkeepFactor: campaignUpkeepFactor(world, countryId), warTax: warTaxFactor(world), navalUpkeep: maritimeUpkeep(world) };
}

export function registerIndustry(world, id, provinceId, output, countryId = world.economy.countryId) {
  world.economy.industries.set(id, { provinceId, output, countryId });
}

export function updateIndustryControl(world, territory) {
  for (const id of new Set(territory.map(area => area.ownerId))) refreshDevelopmentEffects(world, id);
  if (territory.some(row => [...world.economy.industries.values()].some(site => site.provinceId === row.id))) {
    world.economy.revision++;
  }
}

function dailyFlows({ rates, initialWorkers, totals, treatyTax, warTax, navalUpkeep, upkeepFactor }, account, soldiers, timestamp) {
  const labor = account.civilianWorkers;
  const month = new Date(timestamp).getUTCMonth();
  const laborRatio = initialWorkers ? labor / initialWorkers : 0;
  const tax = Math.max(0, Math.round(labor * rates.taxPerWorker * warTax) + treatyTax);
  const warTaxRevenue = tax - Math.max(0, Math.round(labor * rates.taxPerWorker) + treatyTax);
  const upkeep = Math.round(soldiers * rates.upkeepPerSoldier * upkeepFactor);
  const buildingRevenue = Math.round(totals.revenue * laborRatio);
  const farmOutput = Math.round(totals.food * laborRatio * rates.foodSeasonMultipliers[month]);
  const foodProduced = Math.round(labor * rates.foodPerWorker * rates.foodSeasonMultipliers[month]) + farmOutput;
  const civilianFood = Math.round(account.civilianPopulation * rates.civilianFoodPerPerson);
  const armyFood = Math.round(soldiers * rates.armyFoodPerSoldier);
  const factoryOutput = Math.round(totals.equipment * laborRatio);
  const equipmentProduced = Math.round(labor * rates.equipmentPerWorker) + factoryOutput;
  const equipmentUsed = Math.round(soldiers * rates.armyEquipmentPerSoldier);
  const oreProduced = Math.round(totals.ore * laborRatio);
  return { tax, treatyTax, warTaxRevenue, upkeep, navalUpkeep, buildingRevenue, net: tax + buildingRevenue - upkeep - navalUpkeep,
    foodProduced, farmOutput, civilianFood, armyFood, foodNet: foodProduced - civilianFood - armyFood,
    equipmentProduced, factoryOutput, equipmentUsed, equipmentNet: equipmentProduced - equipmentUsed, oreProduced };
}

function foodIndex(rates, account, flows) {
  const target = (flows.civilianFood + flows.armyFood) * rates.targetFoodReserveDays;
  if (!target) return 100;
  return 100 + Math.round(70 * Math.max(0, 1 - account.food / target));
}

function settleDay(context, account, soldiers, timestamp) {
  const flows = dailyFlows(context, account, soldiers, timestamp);
  const foodAvailable = account.food + flows.foodProduced;
  const civilianFood = Math.min(foodAvailable, flows.civilianFood);
  const armyFood = Math.min(foodAvailable - civilianFood, flows.armyFood);
  const equipmentAvailable = account.equipment + flows.equipmentProduced;
  const equipmentUsed = Math.min(equipmentAvailable, flows.equipmentUsed);
  return {
    account: {
      ...account,
      treasury: account.treasury + flows.net,
      food: foodAvailable - civilianFood - armyFood,
      equipment: equipmentAvailable - equipmentUsed,
      ore: account.ore + flows.oreProduced,
    },
    distribution: {
      foodRate: flows.armyFood ? armyFood / flows.armyFood : 1,
      equipmentRate: flows.equipmentUsed ? equipmentUsed / flows.equipmentUsed : 1,
      civilianFoodShortage: flows.civilianFood - civilianFood,
      armyFoodShortage: flows.armyFood - armyFood,
      equipmentShortage: flows.equipmentUsed - equipmentUsed,
    },
  };
}

export function advanceEconomy(world) {
  const economy = world.economy;
  const day = realizedDay(world.time.timestamp);
  while (economy.lastSettledDay < day) {
    if (world.nations) {
      settleNations(world, economy.lastSettledDay * DAY_MS);
      economy.lastSettledDay++;
      economy.revision++;
      continue;
    }
    const result = settleDay(productionContext(world), economy.account, forceSize(world), economy.lastSettledDay * DAY_MS);
    economy.account = result.account;
    economy.distribution = result.distribution;
    economy.lastSettledDay++;
    economy.revision++;
  }
}

export function economyView(world) {
  const { account, rates, levy, distribution, revision, lastSettledDay } = world.economy;
  const soldiers = forceSize(world);
  const nation = world.nations?.states[world.military.playerCountryId];
  const flows = nation ? nation.budget ?? nationalForecast(world, account, soldiers).first :
    dailyFlows(productionContext(world), account, soldiers, world.time.timestamp);
  const finance = nation ? { debt: nation.debt, credit: Math.round(nation.credit), defaults: nation.defaults,
    currency: Math.round(nation.currency * 100), capital: nation.privateCapital, inventories: nation.inventories, government: nation.government } : undefined;
  return { account, flows, finance, fiscal: nation ? publicFinanceView(world, world.military.playerCountryId, flows) : undefined, industry: industryView(world, world.military.playerCountryId), soldiers, distribution, lastSettledDay, price: nation?.market.food ?? foodIndex(rates, account, flows),
    importCost: Object.values(world.maritime?.lastTrade ?? {}).reduce((cost, entry) => cost + entry.cost, 0),
    revision, levy: { step: levy.step, defaultSize: levy.defaultSize, maxPerOrder: levy.maxPerOrder } };
}

function outlook(world, account, soldiers) {
  if (world.nations) {
    const { result, first, shortageDays } = nationalForecast(world, account, soldiers, FORECAST_DAYS);
    return { flows: first, treasury: result.account.treasury, food: result.account.food,
      equipment: result.account.equipment, price: result.market.food, shortageDays };
  }
  const { rates, lastSettledDay } = world.economy;
  const context = productionContext(world);
  const flows = dailyFlows(context, account, soldiers, lastSettledDay * DAY_MS);
  let projected = account;
  let shortageDays = 0;
  for (let day = 0; day < FORECAST_DAYS; day++) {
    const { account: next, distribution } = settleDay(context, projected, soldiers, (lastSettledDay + day) * DAY_MS);
    projected = next;
    if (distribution.foodRate < 1 || distribution.equipmentRate < 1 || distribution.civilianFoodShortage) {
      shortageDays++;
    }
  }
  const endingFlows = dailyFlows(context, projected, soldiers, (lastSettledDay + FORECAST_DAYS) * DAY_MS);
  return {
    flows,
    treasury: projected.treasury,
    food: projected.food,
    equipment: projected.equipment,
    price: foodIndex(rates, projected, endingFlows),
    shortageDays,
  };
}

export function previewLevy(world, armyId, amount) {
  const { account, levy, revision, countryId } = world.economy;
  const army = world.military.troops.get(armyId);
  const invalid = error => ({ error });
  if (world.time.ended) return invalid('キャンペーンは終了しています。');
  if (!army?.soldiers || army.countryId !== countryId) return invalid('配属する味方の軍を選んでください。');
  if (army.order || army.battleId || army.embarked || world.military.territory.get(army.provinceId).controllerId !== countryId) {
    return invalid('自国の支配地に駐留する部隊に配属できます。');
  }
  if (!Number.isSafeInteger(amount) || amount < levy.step || amount > levy.maxPerOrder || amount % levy.step) {
    return invalid(`${levy.step}〜${levy.maxPerOrder}人を、${levy.step}人単位で指定してください。`);
  }

  if (amount > treatyRecruitmentRoom(world, world.military.playerCountryId)) return invalid('講和条約の兵力上限に達しています。');
  const quote = recruitmentFunding(world, amount, levy);
  if (quote.error) return quote;
  const { cashCost, equipmentCost } = quote;

  const soldiers = forceSize(world);
  const nextAccount = {
    ...account,
    treasury: account.treasury - cashCost,
    food: account.food,
    equipment: account.equipment - equipmentCost,
    civilianPopulation: account.civilianPopulation - amount,
    civilianWorkers: account.civilianWorkers - amount,
  };
  const morale = (army.morale * army.soldiers + levy.recruitMorale * amount) / (army.soldiers + amount);
  return {
    ...quote, revision, soldiers, armySize: army.soldiers, armyMorale: army.morale, morale,
    politicalError: world.politics && amount > world.politics.draftRemaining
      ? '承認済みの徴兵枠が不足しています。「政治」で徴兵法を成立させてください。' : '',
    before: outlook(world, account, soldiers),
    after: outlook(world, nextAccount, soldiers + amount),
  };
}

export function issueLevy(world, { armyId, amount, revision, soldiers }) {
  const quote = previewLevy(world, armyId, amount);
  if (quote.error) return quote;
  if (quote.politicalError) return { error: quote.politicalError };
  if (revision !== quote.revision || soldiers !== quote.soldiers) {
    return { error: '見積もりが更新されました。内容を確認してから実行してください。' };
  }

  const army = world.military.troops.get(armyId);
  commitRecruitment(world, amount, quote);
  if (world.politics) world.politics.draftRemaining -= amount;
  landArmyMix(world, army, amount, 78, 48);
  army.soldiers += amount;
  army.authorizedStrength += amount;
  army.morale = quote.morale;
  army.lastEvent = `${amount.toLocaleString('ja-JP')}人の新兵が到着しました。`;
  return { armyName: army.name, amount };
}

export function fundPublicPolicy(world, { cost, food = 0, taxMultiplier }) {
  const { account, rates, baseTaxPerWorker } = world.economy;
  if (account.treasury < cost || account.food < food) return false;
  account.treasury -= cost;
  account.food -= food;
  if (taxMultiplier !== undefined) rates.taxPerWorker = baseTaxPerWorker * taxMultiplier;
  world.economy.revision++;
  return true;
}

export function recruitmentFunding(world, amount, { cashPerRecruit, equipmentPerRecruit }) {
  const { account } = world.economy;
  const cashCost = amount * cashPerRecruit;
  const equipmentCost = amount * equipmentPerRecruit;
  const quote = { cashCost, equipmentCost };
  if (amount > account.civilianWorkers) return { ...quote, error: '民間労働力が不足しています。' };
  if (cashCost > account.treasury) return { ...quote, error: '必要な国庫資金が不足しています。' };
  if (equipmentCost > account.equipment) return { ...quote, error: '必要な軍需品が不足しています。' };
  return quote;
}

export function commitRecruitment(world, amount, { cashCost, equipmentCost }) {
  const { account } = world.economy;
  account.treasury -= cashCost;
  account.equipment -= equipmentCost;
  account.civilianPopulation -= amount;
  account.civilianWorkers -= amount;
  world.economy.revision++;
}

export function settleTreatyFinances(world, indemnity, taxChange) {
  const { account } = world.economy;
  account.treasury += indemnity;
  world.economy.treatyTax += taxChange;
  world.economy.revision++;
}
