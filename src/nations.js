import { authorizationLaws, isStatuteEnacted, socialLawLevel, statuteEffect } from './statutes.js';
import { westminsterAutoCredit, spendWestminsterGrant } from './westminster.js';
import { habsburgTaxFromDiets } from './habsburg-diets.js';
import { treatyRecruitmentRoom } from './war-aims.js';
import { cabinetStrength } from './cabinet-policy.js';
import { fiscalInterest, fiscalPercent, mergeFiscalObligations, publicFinanceProfile, seedPublicFinance, settlePublicFinance } from './finance.js';
import { governedBorrowingCeiling, noteWorldTimeline } from './governance.js';
import { campaignUpkeepFactor } from './quality.js';
import { allocateMilitaryGood, collectMilitaryShipments, dispatchMilitaryShipments, receiveMilitaryShipments, requisitionFood } from './landforces.js';
import { supplyReader } from './military.js';
import { overseasPopulationDistribution } from './overseas.js';
import { personalExecutiveFactor } from './people.js';
import { cabinetModifier, institutionalEffects } from './institutions.js';
import { industryByController, industryFinancialFlows, nationalIndustryContext, processIndustries } from './industry.js';
import { reconcilePopulation, removeRegionalPopulation } from './population.js';
import { developmentEffect, newDevelopmentRecord } from './development.js';
import { HOUR_MS } from './world.js';
import { forecastNavalRations, maritimeUpkeep } from './maritime.js';
import { recordTurningPoint } from './campaign.js';
import { recordEconomicDay } from './economic-accounts.js';

const nationDay = 24 * HOUR_MS;
const nationalGoods = ['food', 'equipment', 'ore'];
const nationLimit = (value, min, max) => Math.min(max, Math.max(min, value));

function provinceWeight(map, rules, id) {
  return rules.provinceWeights[id] ?? (map.provinces.find(province => province.id === id)?.port ? 4 : 3);
}

export function apportion(total, weights) {
  const sum = weights.reduce((result, weight) => result + weight, 0);
  let cumulative = 0;
  return weights.map(weight => {
    const previous = Math.round(total * cumulative / sum);
    cumulative += weight;
    return Math.round(total * cumulative / sum) - previous;
  });
}

export function nationalRegions(map, rules, profile, regions) {
  const sizes = apportion(profile.population,
    regions.map(region => region.provinces.reduce((sum, id) => sum + provinceWeight(map, rules, id), 0)));
  return regions.map((region, index) => {
    const jobs = Object.entries(region.population);
    const shares = apportion(sizes[index], jobs.map(([, count]) => count));
    return { ...region, population: Object.fromEntries(jobs.map(([id], job) => [id, shares[job]])) };
  });
}

function makeNationalState(profile, account) {
  return { account, regime: profile.regime, debt: profile.debt, credit: Math.round(profile.credit * 65),
    currency: 1, taxReform: 1, privateCapital: profile.population * 3, investment: 0, defaults: 0, defaultAt: null,
    government: { capital: profile.capital, seat: profile.capital, status: 'stable', administration: 1,
      lostAt: null, reopensAt: null, legitimacy: 65, controller: null },
    market: { food: 100, equipment: 100, ore: 100 }, budget: null, inventories: {},
    fatigue: 0, warDays: 0, soldiers: 0, transfers: { income: 0, expense: 0, imports: {}, exports: {} },
  };
}

export function setupNations(world, rules, maritime) {
  const provinces = {};
  const states = {};
  for (const [id, profile] of Object.entries(rules.countries)) {
    const owned = world.territory.filter(area => area.ownerId === id);
    if (profile.capital && !owned.some(area => area.id === profile.capital)) throw Error('首都データが領土と一致しません。');
    const sizes = overseasPopulationDistribution(world, rules, profile, owned, owned.map(area => provinceWeight(world.definitions, rules, area.id)));
    owned.forEach((area, index) => { provinces[area.id] = { population: sizes[index], origin: id }; });
    const stocks = maritime.countries[id];
    const account = { treasury: profile.treasury, civilianPopulation: profile.population,
      civilianWorkers: Math.round(profile.population * profile.laborShare),
      food: stocks?.food ?? Math.round(profile.population * 2.5),
      equipment: stocks?.equipment ?? Math.ceil(profile.population * .095), ore: 0 };
    states[id] = makeNationalState(profile, account);
    if (!profile.capital) Object.assign(states[id].government, { status: 'annexed', administration: 0 });
  }
  states.rev = makeNationalState({ population: 0, capital: null, debt: 0, credit: .2, regime: 'republic' },
    { treasury: 0, civilianPopulation: 0, civilianWorkers: 0, food: 0, equipment: 0, ore: 0 });
  states.rev.government.status = 'inactive';
  states[world.military.playerCountryId].account = world.economy.account;
  for (const [id, diplomacy] of world.diplomacy.nations) diplomacy.treasury = states[id].account.treasury;
  world.nations = { states, provinces, profiles: { ...rules.countries } };
}

export function setupRebelState(world, id) {
  const seed = world.nations.states.rev;
  const rebel = makeNationalState({ population: 0, capital: null, debt: 0, credit: .2, regime: 'republic' },
    Object.fromEntries(Object.keys(seed.account).map(key => [key, 0])));
  Object.assign(rebel, { householdFunds: 0, businessFunds: 0, market: { ...seed.market } });
  rebel.government.status = 'inactive';
  world.nations.states[id] = rebel;
  world.institutions[id] = JSON.parse(JSON.stringify(world.institutions.rev));
  world.institutions[id].nextElection = null;
  seedPublicFinance(world, id, rebel);
  world.development.nations[id] = newDevelopmentRecord();
}

export function nationalAccount(world, id) {
  return id === world.military.playerCountryId ? world.economy.account : world.nations.states[id].account;
}

export function nationalWar(world, id) {
  if (world.relations) return Boolean(world.military.hostilities.get(id)?.size);
  const opponents = world.diplomacy.nations;
  const war = id === world.military.playerCountryId ? [...opponents.values()].some(row => row.atWar) : opponents.get(id)?.atWar;
  return war || Object.values(world.history?.wars ?? {}).some(row => row.ends > world.time.timestamp && row.countries.includes(id));
}

export function updateGovernments(world) {
  if (!world.nations) return;
  const { states, provinces } = world.nations;
  for (const [id, nation] of Object.entries(states)) {
    const government = nation.government;
    if (!government.capital || id === 'rev' || world.military.rebelOwners?.has(id)) continue;
    const capital = world.military.territory.get(government.capital);
    if (capital.ownerId === id && capital.controllerId === id) {
      if (government.lostAt !== null) {
        Object.assign(government, { seat: capital.id, status: 'stable', administration: 1, lostAt: null, reopensAt: null, controller: null });
        recordTurningPoint(world, '首都を回復', world.military.provinces.get(capital.id).name);
      }
      continue;
    }
    const holdings = world.territory.filter(area => area.ownerId === id);
    const controlled = holdings.filter(area => area.controllerId === id);
    const seat = controlled.find(area => area.id === government.seat) ??
      controlled.reduce((best, area) => !best || provinces[area.id].population > provinces[best.id].population ? area : best, null);
    const status = seat ? 'relocated' : !holdings.length ? 'annexed' : (capital.controllerId === 'rev' || world.military.rebelOwners?.has(capital.controllerId)) ? 'collapsed' :
      [...world.military.troops.values()].some(army => army.countryId === id && army.soldiers > 0) ? 'exile' : 'occupied';
    const changed = government.status !== status || government.seat !== (seat?.id ?? null);
    Object.assign(government, { status, administration: seat ? .54 : 0, seat: seat?.id ?? null, controller: capital.controllerId });
    if (!changed) continue;
    government.lostAt ??= world.time.timestamp;
    government.reopensAt = world.time.timestamp + 90 * nationDay;
    government.legitimacy = Math.max(0, government.legitimacy - 20);
    const politics = world.nationalContexts?.[id]?.politics ?? (id === world.military.playerCountryId ? world.politics : null);
    if (politics) politics.legitimacy = Math.max(0, politics.legitimacy - 20);
    for (const army of world.military.troops.values()) {
      if (army.countryId === id) army.morale = Math.max(10, army.morale - 12);
    }
    recordTurningPoint(world, '首都が政府の支配から離脱',
      world.military.provinces.get(capital.id).name + (seat ? '。政府は' + world.military.provinces.get(seat.id).name + 'へ移転。' : '。国内行政を停止。'));
  }
}

function territorialEconomy(world) {
  const result = {};
  const get = id => result[id] ??= { owned: 0, operating: 0, autonomous: 0, integrating: 0, occupiedPeople: 0, occupiedLabor: 0, colonialPeople: 0 };
  for (const area of world.territory) {
    const size = world.nations.provinces[area.id].population;
    const owner = get(area.ownerId);
    owner.owned += size;
    const home = area.ownerId === area.controllerId;
    if (home && world.nations.states[area.ownerId].autonomousProvinces?.[area.id] > world.time.timestamp) owner.autonomous += size;
    if (home && world.statehood?.territories[area.id]?.until > world.time.timestamp) owner.integrating += size;
    get(area.controllerId).operating += size * (home ? 1 : (area.controllerId === 'rev' || world.military.rebelOwners?.has(area.controllerId)) ? .28 : .12);
    if (!home) {
      owner.occupiedPeople += size;
      owner.occupiedLabor += world.population?.provinces[area.id].workers ?? 0;
    }
  }
  for (const [id, jurisdiction] of Object.entries(world.colonyRules)) {
    if (world.colonies[id].independent) continue;
    const owner = world.military.territory.get(jurisdiction.port).ownerId;
    for (const province of jurisdiction.provinces) {
      if (world.military.territory.get(province).ownerId === owner) get(owner).colonialPeople += world.nations.provinces[province].population;
    }
  }
  return result;
}

function prepareNationalDay(world, id, timestamp, indexed = industryByController(world), economyByCountry = territorialEconomy(world), logistics = collectMilitaryShipments(world, supplyReader(world), id)) {
  const { states, profiles } = world.nations;
  const nation = states[id];
  const profile = profiles[id] ?? { productivity: .65, credit: .2, population: 0 };
  const player = id === world.military.playerCountryId;
  const { owned = 0, operating = 0, autonomous = 0, integrating = 0, occupiedPeople = 0, occupiedLabor = 0, colonialPeople = 0 } = economyByCountry[id] ?? {};
  const employment = owned ? Math.min(1.08, operating / owned) : (id === 'rev' || world.military.rebelOwners?.has(id)) ? nation.government.administration : 0;
  const economy = world.nationalContexts?.[id]?.economy ?? world.economy;
  const social = world.nationalContexts?.[id]?.society ?? (player ? world.society : null);
  const politics = world.nationalContexts?.[id]?.politics ?? (player ? world.politics : null);
  const { rates, treatyTax } = economy;
  const totals = { food: 0, equipment: 0, ore: 0, revenue: 0 };
  if (!world.industryRules) {
    for (const [, { output }] of indexed[id] ?? []) {
      for (const key of Object.keys(totals)) totals[key] += output[key] ?? 0;
    }
  }
  let soldiers = 0;
  for (const army of world.military.troops.values()) if (army.countryId === id) soldiers += army.soldiers;
  const civilFaction = world.military.rebelOwners?.has(id);
  const atWar = nationalWar(world, id) || Boolean(social?.civilWar && world.governance?.shared) ||
    (civilFaction ? !world.military.independentRebels.has(id) : id === 'rev' && !world.military.independentRevolution);
  const militaryDemand = soldiers * (atWar ? 1.2 : 1);
  const month = new Date(timestamp).getUTCMonth();
  const construction = world.nationalContexts?.[id]?.construction ?? world.construction;
  const infrastructure = [...construction.current.values()].filter(project =>
    project.remaining === 0 && world.military.territory.get(project.provinceId)?.controllerId === id).length;
  const reforms = institutionalEffects(world, id);
  const parliamentaryCredit = westminsterAutoCredit(world,id);
  const mandatedLimit = governedBorrowingCeiling(world, id);
  const taxEnacted = world.governance?.shared ? isStatuteEnacted(world, id, authorizationLaws.tax) : politics?.taxEnacted;
  const socialTax = world.governance?.shared && socialLawLevel(world, 'tax', id) === 'reformed' ?
    (social ?? world.society).definition.laws.tax.reformed.taxMultiplier : 1;
  const taxPolicy = reforms.tax * habsburgTaxFromDiets(world,id) * socialTax * (politics ?
    rates.taxPerWorker / economy.baseTaxPerWorker * (taxEnacted ? politics.rules.taxMultiplier : 1) : 1);
  return { profile, nation, soldiers, employment, atWar, militaryDemand, season: rates.foodSeasonMultipliers[month],
    occupiedPeople, occupiedLabor, autonomyShare: autonomous / Math.max(1, owned),
    integrationShare: integrating / Math.max(1, owned), totals, logistics: logistics?.[id] ?? (logistics ? [] : null), industry: nationalIndustryContext(world, id, indexed[id] ?? [], atWar, rates.foodSeasonMultipliers[month]),
    taxPolicy, upkeepFactor: campaignUpkeepFactor(world, id), technicalTax: 1 + developmentEffect(world, id, 'tax'),
    harvestPolicy: reforms.harvest * (1 + developmentEffect(world, id, 'harvest')),
    executiveFactor: personalExecutiveFactor(world, id), interestDiscount: developmentEffect(world, id, 'interest'), creditBonus: developmentEffect(world, id, 'credit'), fiscalCabinet: cabinetModifier(world, id, 'finance'), navalUpkeep: maritimeUpkeep(world, id), infrastructure,
    landTax: politics ? treatyTax : 0, civilWar: Boolean(social?.civilWar),
    parliamentaryCredit, mandatedLimit,
    borrowingCeiling: parliamentaryCredit === undefined ? mandatedLimit : Math.min(parliamentaryCredit, mandatedLimit ?? Infinity),
    statuteBudget: { administration: statuteEffect(world, id, 'administration'), upkeep: statuteEffect(world, id, 'upkeep'),
      education: statuteEffect(world, id, 'education'), spoilage: statuteEffect(world, id, 'spoilage') },
    fiscalDate: Math.floor(timestamp / nationDay), financeProfile: publicFinanceProfile(world, id), colonialPeople };
}

export function calculateNationalDay(context, account) {
  const { nation, profile, soldiers, militaryDemand, employment, totals, season } = context;
  const productivity = profile.productivity * (context.civilWar ? .86 : 1) * (context.atWar ? .97 : 1);
  const labor = account.civilianWorkers * employment;
  const capitalRatio = nation.privateCapital / Math.max(1, profile.population * 3);
  const capitalFactor = 1 + .12 * capitalRatio / (1 + capitalRatio);
  const industry = context.industry ? processIndustries(context.industry, account, labor,
    context.forecastLaborRatio ?? 1) : null;
  const sectorWorkers = (industry?.industrialWorkers ?? 0) + (industry?.constructionWorkers ?? 0);
  const ruralLabor = Math.max(0, labor - sectorWorkers);
  const output = (industry ? Math.max(0, industry.employed - sectorWorkers) / .967 : labor) * productivity * capitalFactor;
  const income = Math.round(output * .9 + (industry?.wages ?? 0) + (industry?.constructionWorkers ?? 0) * .53);
  const administration = fiscalPercent(nation, 'administration');
  const central = cabinetStrength(nation, 'administration', 'central');
  const local = cabinetStrength(nation, 'administration', 'local');
  const collection = nation.government.administration * (1 + (context.statuteBudget?.administration ?? 0)) * context.executiveFactor * (.45 + .55 * administration) *
    (1 + .08 * (central - local)) *
    (1 - .18 * (context.autonomyShare ?? 0) - .22 * (context.integrationShare ?? 0));
  const privilege = nation.fiscal.taxReformed ? 0 : context.financeProfile.privilege ?? 0;
  const taxBase = income * collection * nation.taxReform * (context.technicalTax ?? 1);
  const baseTax = Math.round(taxBase * (profile.taxRate ?? .105));
  const tax = Math.max(0, Math.round(baseTax * context.taxPolicy * (1 - privilege)) + Math.round(context.landTax * .12));
  const buildingRevenue = Math.round((industry ? Math.max(0, industry.profit) : totals.revenue * employment) * .12 * nation.government.administration);
  const upkeep = Math.round(militaryDemand * .165 * (context.upkeepFactor ?? 1) * fiscalPercent(nation, 'army'));
  const navalUpkeep = Math.round(context.navalUpkeep * fiscalPercent(nation, 'navy'));
  const administrative = Math.round(account.civilianPopulation * (.0308 + .014 * (context.integrationShare ?? 0)) *
    nation.government.administration * administration * (1 + (context.statuteBudget?.upkeep ?? 0)));
  const storageRate = fiscalPercent(nation, 'storage');
  const court = Math.round(administrative * (nation.regime === 'royal' ? .13 : .03) * fiscalPercent(nation, 'court'));
  const publicWorks = Math.floor((output * .014 + context.infrastructure * 5) * nation.government.administration * fiscalPercent(nation, 'works'));
  const storage = Math.round((account.food + account.equipment * 4 + account.ore) * .00027 * storageRate);
  const education = Math.round(account.civilianPopulation * .0008 * collection * fiscalPercent(nation, 'education') * (1 + (context.statuteBudget?.education ?? 0)));
  const researchSupport = Math.round(account.civilianPopulation * .00035 * collection * fiscalPercent(nation, 'research'));
  const welfare = Math.round(output * Math.max(0, fiscalPercent(nation, 'relief') - .75) * .006 * collection);
  const colonialAdministration = Math.round(context.colonialPeople * .0018 * fiscalPercent(nation, 'colonial') * nation.government.administration);
  const interestBill = fiscalInterest(nation, context.financeProfile, context.interestDiscount);
  const { total: interest, rate: interestRate } = interestBill;
  const transfers = nation.transfers;
  const imports = transfers.expense;
  const exports = transfers.income;
  const aidIn = transfers.aidIn ?? 0, aidOut = transfers.aidOut ?? 0;
  const indemnityIn = transfers.indemnityIn ?? 0, indemnityOut = transfers.indemnityOut ?? 0;
  const colonialIncome = transfers.colonialIncome ?? 0;
  const convoyCost = transfers.convoyCost ?? 0;
  const reformExpense = transfers.reformExpense ?? 0;
  const financeIncome = transfers.financeIncome ?? 0, financeSpent = transfers.financeSpent ?? 0;
  const remittances = transfers.remittances ?? 0;
  const revenues = { tax, facilities: buildingRevenue, exports, colonialIncome, aidIn, indemnityIn, financeIncome, remittances };
  const operating = { army: upkeep, navy: navalUpkeep, administration: administrative, court, works: publicWorks, storage,
    education, research: researchSupport, colonial: colonialAdministration, relief: welfare, interest };
  const finance = settlePublicFinance(context, account, revenues, operating,
    reformExpense + imports + aidOut + indemnityOut + convoyCost + financeSpent, interestBill);
  const { treasury, debt, credit, currency } = finance;
  const farmOutput = industry?.produced.food ?? Math.round(totals.food * employment * season * .19);
  const oreProduced = industry?.produced.ore ?? Math.round(totals.ore * employment);
  const oreAvailable = account.ore + oreProduced;
  const factoryOutput = industry?.produced.equipment ?? Math.min(Math.round(totals.equipment * employment * .42), oreAvailable * 2);
  const farmingRate = (.83 + profile.productivity * .27 + (profile.agriculture ?? 0)) * season * (context.harvestPolicy ?? 1);
  // Local harvest under occupation feeds the households that still live there.
  // It never raises taxable output or creates extra army rations.
  const subsistence = Math.min(Math.round(context.occupiedPeople * .61),
    Math.round(context.occupiedLabor * farmingRate * .80));
  const production = { ...industry?.produced, food: Math.round(ruralLabor * farmingRate) + farmOutput + subsistence,
    equipment: Math.round(output * .005 * (profile.armament ?? 1)) + factoryOutput, ore: oreProduced };
  const logistics = context.logistics;
  const demand = { food: Math.round(account.civilianPopulation * .61 + (logistics ? 0 : militaryDemand * .62)),
    equipment: Math.round((logistics ? 0 : militaryDemand * .028) + account.civilianWorkers * .0013), ore: industry ? 0 : Math.ceil(factoryOutput / 2) };
  const clothes = industry ? industryFinancialFlows(context.industry, account, income, tax) : null;
  if (clothes) {
    demand.textiles = clothes.textiles;
    demand.sugar = Math.round(account.civilianPopulation * .0023);
    demand.coffee = Math.round(account.civilianPopulation * .001);
    demand.cotton = Math.round(account.civilianWorkers * .0015);
  }
  const capacity = { food: Math.round((account.civilianPopulation * 5 + soldiers * 10 + context.infrastructure * 12000) * (.55 + .45 * storageRate)),
    equipment: Math.round(account.civilianWorkers * .42 + context.infrastructure * 1800), ore: Math.round(account.civilianWorkers * .45 + context.infrastructure * 1200) };
  const inventories = {};
  const deliveries = [];
  const militaryWants = {};
  const market = {};
  const next = { ...account, treasury };
  const goods = context.industry?.rules.goods;
  for (const good of goods ? Object.keys(goods) : nationalGoods) {
    const brought = nation.transfers.imports[good] ?? 0;
    const sent = nation.transfers.exports[good] ?? 0;
    const construction = nation.transfers.construction?.[good] ?? 0;
    const technology = nation.transfers.technologyGoods?.[good] ?? 0;
    const fleetRations = good === 'food' ? nation.transfers.navalFood ?? 0 : 0;
    const requisition = good === 'food' ? nation.transfers.fieldRequisition ?? 0 : 0;
    const start = account[good] - brought + sent + construction + technology + fleetRations + requisition;
    const produced = production[good] ?? 0;
    const stock = account[good] + produced;
    const industryUsed = industry?.consumed[good] ?? 0;
    const bought = Math.min(stock - industryUsed, demand[good] ?? 0);
    const shipment = logistics && ['food', 'equipment', 'fodder', 'ammunition'].includes(good)
      ? allocateMilitaryGood(logistics, good, stock - industryUsed - bought) : null;
    if (shipment) deliveries.push(...shipment.shipments);
    const dispatched = shipment?.delivered ?? 0;
    militaryWants[good] = shipment?.wanted ?? 0;
    const used = bought + industryUsed + dispatched;
    const wanted = (demand[good] ?? 0) + (industry?.desired[good] ?? 0) + construction + technology + militaryWants[good] + fleetRations + requisition;
    const spoilage = Math.floor((stock - used) * (goods?.[good].decay ?? (good === 'food' ? .006 : .0007)) / storageRate * (good === 'food' ? 1 + (context.statuteBudget?.spoilage ?? 0) : 1));
    const limit = capacity[good] ?? Math.max(50, Math.round(account.civilianWorkers * .16 + wanted * goods[good].reserve));
    const discarded = Math.max(0, stock - used - spoilage - limit);
    next[good] = stock - used - spoilage - discarded;
    inventories[good] = { start, produced, imports: brought, colonialImports: nation.transfers.colonialImports?.[good] ?? 0,
      exports: sent, demand: wanted, used: used + construction + technology + fleetRations + requisition,
      industryUsed, construction, technology, fleetRations, requisition, household: bought, dispatched, spoilage, discarded, capacity: limit, end: next[good] };
    const scarcity = nationLimit(1 - (next[good] + produced) / Math.max(1, wanted * (good === 'food' ? 2.5 : 10)), -.25, 1);
    market[good] = Math.round((100 + 74 * scarcity + (1 - currency) * 85) * .24 + (nation.market[good] ?? 100) * .76);
  }
  const civilianFood = Math.round(account.civilianPopulation * .61);
  const armyFood = logistics ? militaryWants.food : demand.food - civilianFood;
  const foodForCivilians = logistics ? inventories.food.household : Math.min(civilianFood, inventories.food.used);
  const actualArmyFood = logistics ? inventories.food.dispatched : inventories.food.used - foodForCivilians;
  const equipmentWant = logistics ? militaryWants.equipment : demand.equipment;
  const actualEquipment = logistics ? inventories.equipment.dispatched : inventories.equipment.used;
  const distribution = { foodRate: armyFood ? actualArmyFood / armyFood : 1,
    equipmentRate: equipmentWant ? actualEquipment / equipmentWant : 1,
    civilianFoodShortage: civilianFood - foodForCivilians, armyFoodShortage: armyFood - actualArmyFood,
    equipmentShortage: equipmentWant - actualEquipment };
  const purchasingPower = clothes ? Math.min(1, inventories.textiles.household / Math.max(1, account.civilianPopulation * .008)) : 1;
  const life = Math.round(nationLimit(89 * (foodForCivilians / Math.max(1, civilianFood)) -
    (market.food - 100) * .17 + (income / Math.max(1, account.civilianPopulation) - .45) * 12 + purchasingPower * 3 + Math.round(finance.budget.settled.relief.paid / Math.max(1, account.civilianPopulation) * 310), 0, 100));
  const budget = { ...finance.budget, tax, buildingRevenue, upkeep, navalUpkeep, administrative, court, publicWorks, storage,
    education, researchSupport, welfare, colonialAdministration, interest, interestRate, imports, exports, aidIn, aidOut, colonialIncome,
    convoyCost, reformExpense, financeIncome, financeSpent, remittances, income, output, life, collection: collection * employment,
    warTaxRevenue: Math.max(0, Math.round(baseTax * (context.taxPolicy - 1) * (1 - privilege))), treatyTax: Math.round(context.landTax * .12),
    foodProduced: production.food, farmOutput, civilianFood, armyFood, subsistence, foodNet: next.food - inventories.food.start,
    equipmentProduced: production.equipment, factoryOutput, equipmentUsed: logistics ? demand.equipment + actualEquipment : demand.equipment,
    equipmentNet: next.equipment - inventories.equipment.start, oreProduced: production.ore };
  const financeShare = (nation.householdFunds ?? 0) / Math.max(1, (nation.householdFunds ?? 0) + (nation.businessFunds ?? 0));
  const householdFlow = finance.domesticFlows < 0 ? Math.ceil(finance.domesticFlows * financeShare) :
    Math.round(finance.domesticFlows * .72);
  const contractWages = Math.round(((transfers.privateConstruction ?? 0) + (transfers.publicConstruction ?? 0)) * .65);
  const contractSuppliers = (transfers.privateConstruction ?? 0) + (transfers.publicConstruction ?? 0) - contractWages;
  const householdFunds = clothes ? Math.max(0, (nation.householdFunds ?? 0) + householdFlow + contractWages + Math.round(
    Math.max(0, income - tax) * .023 - inventories.textiles.household * clothes.price * .15 -
    (nation.householdFunds ?? 0) * (life < 56 ? .004 : .0018))) : 0;
  const businessFunds = industry ? Math.max(0, (nation.businessFunds ?? 0) + finance.domesticFlows - householdFlow + contractSuppliers + Math.round(
    Math.max(0, income - tax) * .005 + industry.profit * .24 - (nation.businessFunds ?? 0) * .0015)) : 0;
  return { account: next, debt, credit, currency, fiscal: finance.fiscal, suspended: finance.suspended, foreignRemittances: finance.foreignRemittances,
    inventories, market, distribution, budget, industry, householdFunds, businessFunds, deliveries };
}

export function nationalForecast(world, account, soldiers, days = 1) {
  const player = world.military.playerCountryId;
  const context = prepareNationalDay(world, player, world.time.timestamp);
  context.militaryDemand += (soldiers - context.soldiers) * (context.atWar ? 1.2 : 1);
  const previousSoldiers = context.soldiers;
  context.soldiers = soldiers;
  if (context.logistics && soldiers !== previousSoldiers && previousSoldiers) {
    const ratio = soldiers / previousSoldiers;
    context.logistics = context.logistics.map(plan => ({ ...plan,
      wants: Object.fromEntries(Object.entries(plan.wants).map(([good, amount]) => [good, Math.round(amount * ratio)])) }));
  }
  context.forecastLaborRatio = account.civilianWorkers / Math.max(1, world.economy.account.civilianWorkers);
  let result;
  let first;
  let shortageDays = 0;
  const dailyRations = forecastNavalRations(world, player);
  for (let day = 0; day < days; day++) {
    if (dailyRations) {
      const ration = Math.min(account.food, dailyRations);
      account = { ...account, food: account.food - ration };
      const { transfers } = context.nation;
      context.nation = { ...context.nation, transfers: { ...transfers, navalFood: (transfers.navalFood ?? 0) + ration } };
    }
    result = calculateNationalDay(context, account);
    context.fiscalDate++;
    if (context.parliamentaryCredit !== undefined) {
      context.parliamentaryCredit = Math.max(0,context.parliamentaryCredit-result.budget.domesticBorrowing);
      context.borrowingCeiling = Math.min(context.parliamentaryCredit,context.mandatedLimit ?? Infinity);
    }
    first ??= result.budget;
    if (Object.values(result.distribution).some((value, index) => index < 2 ? value < 1 : value > 0)) shortageDays++;
    account = result.account;
    context.nation = { ...context.nation, fiscal: result.fiscal, debt: result.debt, credit: result.credit, currency: result.currency,
      market: result.market, householdFunds: result.householdFunds, businessFunds: result.businessFunds, transfers: emptyTransfers() };
  }
  return { result, first, shortageDays };
}

function emptyTransfers() {
  return { income: 0, expense: 0, imports: {}, exports: {} };
}

export function settleNations(world, timestamp) {
  receiveMilitaryShipments(world);
  if (world.population) {
    for (const id of Object.keys(world.nations.profiles)) reconcilePopulation(world, id);
  }
  requisitionFood(world);
  const indexed = industryByController(world);
  const regional = territorialEconomy(world);
  const logistics = collectMilitaryShipments(world, supplyReader(world));
  const remittances = [];
  for (const [id, nation] of Object.entries(world.nations.states)) {
    if ((['inactive', 'annexed'].includes(nation.government.status) && !nation.government.capital)) continue;
    const context = prepareNationalDay(world, id, timestamp, indexed, regional, logistics);
    const result = calculateNationalDay(context, nationalAccount(world, id));
    const { account, debt, credit, currency, fiscal, suspended, foreignRemittances, inventories, market, budget, distribution, industry, householdFunds, businessFunds, deliveries } = result;
    if (context.parliamentaryCredit !== undefined) spendWestminsterGrant(world,id,'credit',budget.domesticBorrowing);
    if (context.logistics) dispatchMilitaryShipments(world, id, context.logistics, deliveries);
    const previousStage = nation.fiscal.stage;
    const transfers = nation.transfers;
    Object.assign(nation, { account, debt, credit, currency, fiscal, inventories, market, budget, soldiers: context.soldiers,
      distribution, industry, householdFunds, businessFunds, transfers: emptyTransfers(), warDays: context.atWar ? nation.warDays + 1 : 0 });
    const foodGap = distribution.civilianFoodShortage / Math.max(1, budget.civilianFood);
    nation.foodDeprivation = ((nation.foodDeprivation ?? 0) * 29 + foodGap) / 30;
    recordEconomicDay(nation, timestamp, transfers, world.industryRules?.goods);
    nation.privateCapital = Math.max(0, nation.privateCapital + Math.round(budget.income * .012) + budget.investment -
      Math.round(nation.privateCapital * (context.civilWar ? .0017 : .00075)));
    nation.investment += budget.investment;
    remittances.push(foreignRemittances);
    if (suspended) {
      nation.defaultAt = world.time.timestamp;
      nation.defaults++;
      noteWorldTimeline(world, { kind: 'bankruptcy', countries: [id], detail: '資金不足が続き支払いを停止。債務と未払いを繰り越し。', timestamp });
      nation.government.legitimacy = Math.max(0, nation.government.legitimacy - 8);
      if (id === world.military.playerCountryId) recordTurningPoint(world, '国家の支払いを停止', '資金不足が続き、未払いを繰り越しました。予算の見直しと債権者交渉が可能です。');
    }
    if (previousStage !== fiscal.stage && fiscal.stage === 'recovery') {
      noteWorldTimeline(world, { kind: 'fiscal-recovery', countries: [id], detail: '収支の改善を受けて返済と信用回復を開始。', timestamp });
    }
    const local = world.nationalContexts?.[id];
    if (local) {
      local.economy.account = account;
      local.economy.distribution = distribution;
    }
    if (id === world.military.playerCountryId) {
      world.economy.account = account;
      world.economy.distribution = distribution;
    } else {
      const diplomacy = world.diplomacy.nations.get(id);
      if (!diplomacy) continue;
      diplomacy.treasury = account.treasury;
      if (diplomacy.budget) Object.assign(diplomacy.budget, { revenue: budget.revenue, upkeep: budget.spending, net: budget.net });
    }
  }
  for (const payments of remittances) for (const [creditor, value] of Object.entries(payments)) {
    if (!value) continue;
    const recipient = world.nations.states[creditor];
    nationalAccount(world, creditor).treasury += value;
    recipient.transfers.remittances = (recipient.transfers.remittances ?? 0) + value;
  }
}

export function transferNationalTrade(world, seller, buyer, good, units, cost) {
  const from = nationalAccount(world, seller);
  const to = nationalAccount(world, buyer);
  if (from[good] < units || to.treasury < cost) return false;
  from[good] -= units;
  to[good] += units;
  from.treasury += cost;
  to.treasury -= cost;
  const exports = world.nations.states[seller].transfers;
  const imports = world.nations.states[buyer].transfers;
  exports.income += cost;
  imports.expense += cost;
  exports.exports[good] = (exports.exports[good] ?? 0) + units;
  imports.imports[good] = (imports.imports[good] ?? 0) + units;
  return true;
}

export function mobilizeNationalArmy(world, id, amount) {
  const account = nationalAccount(world, id);
  const troops = Math.min(amount, treatyRecruitmentRoom(world, id), account.civilianWorkers, Math.floor(account.equipment / .3), Math.floor(account.treasury / 2));
  if (!troops) return 0;
  account.civilianPopulation -= troops;
  account.civilianWorkers -= troops;
  account.equipment -= Math.ceil(troops * .3);
  account.treasury -= troops * 2;
  return troops;
}

export function establishRevolution(world, region, supporters = null) {
  const nation = world.nations.states[world.military.playerCountryId];
  const rebels = world.nations.states[world.military.internalEnemyId];
  const account = nationalAccount(world, world.military.playerCountryId);
  const people = region.pops.reduce((sum, pop) => sum + pop.size, 0);
  const organized = supporters ? supporters.reduce((sum, count) => sum + count, 0) : people;
  const faction = Math.min(Math.floor(people * .32), Math.floor(organized * .66), Math.floor(account.civilianWorkers / .8));
  const soldiers = Math.min(region.definition.rebelSoldiers, Math.floor(faction * .4));
  if (!soldiers) return null;
  const sizes = apportion(faction, supporters ?? region.pops.map(pop => pop.size));
  const civilian = faction - soldiers;
  const workers = Math.max(0, Math.min(account.civilianWorkers - soldiers, Math.round(civilian * .64)));
  const share = faction / Math.max(1, account.civilianPopulation);
  const assets = {};
  for (const key of ['treasury', ...(world.industryRules ? Object.keys(world.industryRules.goods) : nationalGoods)]) {
    const amount = Math.floor(account[key] * share);
    account[key] -= amount;
    rebels.account[key] += amount;
    assets[key] = amount;
  }
  const capital = region.definition.rebelBase;
  for (const key of ['privateCapital', 'householdFunds', 'businessFunds', 'debt']) {
    const owned = key === 'debt' ? nation.debt - nation.fiscal.foreign.reduce((total, loan) => total + loan.principal, 0) : nation[key] ?? 0;
    const amount = Math.floor(owned * share);
    nation[key] = (nation[key] ?? 0) - amount;
    rebels[key] = (rebels[key] ?? 0) + amount;
  }
  Object.assign(rebels.government, { capital: rebels.government.capital ?? capital, seat: rebels.government.seat ?? capital,
    status: 'revolution', administration: .65, legitimacy: 55 });
  account.civilianPopulation -= faction;
  account.civilianWorkers -= soldiers + workers;
  rebels.account.civilianPopulation += civilian;
  rebels.account.civilianWorkers += workers;
  region.pops.forEach((pop, index) => { pop.size -= sizes[index]; });
  removeRegionalPopulation(world, region.definition, faction);
  if (world.population) reconcilePopulation(world, world.military.playerCountryId);
  world.economy.revision++;
  return { soldiers, civilian, workers, sizes, assets };
}

export function reuniteRevolution(world, region) {
  const rebels = world.nations.states[world.military.internalEnemyId];
  const split = region.rebellion?.split;
  if (!split) return;
  const player = world.military.playerCountryId;
  const account = nationalAccount(world, player);
  const civilianSizes = apportion(split.civilian, split.sizes);
  region.pops.forEach((pop, index) => { pop.size += civilianSizes[index]; });
  account.civilianPopulation += split.civilian;
  account.civilianWorkers += split.workers;
  rebels.account.civilianPopulation -= split.civilian;
  rebels.account.civilianWorkers -= split.workers;
  world.economy.revision++;
}

export function closeRevolution(world) {
  const rebels = world.nations.states[world.military.internalEnemyId];
  const player = world.military.playerCountryId;
  const account = nationalAccount(world, player);
  for (const key of ['treasury', ...(world.industryRules ? Object.keys(world.industryRules.goods) : nationalGoods)]) {
    account[key] += rebels.account[key];
    rebels.account[key] = 0;
  }
  for (const key of ['privateCapital', 'householdFunds', 'businessFunds']) {
    const parent = world.nations.states[player];
    parent[key] = (parent[key] ?? 0) + (rebels[key] ?? 0);
    rebels[key] = 0;
  }
  mergeFiscalObligations(world, world.military.internalEnemyId, player);
  Object.assign(rebels.government, { capital: null, seat: null, status: 'inactive', administration: 0 });
  world.economy.revision++;
}

export function applyWarFatigue(world, id, losses, elapsed, atWar) {
  const nation = world.nations.states[id];
  const account = nationalAccount(world, id);
  const owned = world.territory.filter(area => area.ownerId === id);
  const populationAt = areas => areas.reduce((total, area) => total + world.nations.provinces[area.id].population, 0);
  const occupied = populationAt(owned.filter(area => area.controllerId !== id)) / Math.max(1, populationAt(owned));
  const secured = populationAt(world.territory.filter(area => area.ownerId !== id && area.controllerId === id));
  const budget = nation.budget;
  const mobilized = Math.max(0, nation.soldiers / Math.max(1, account.civilianPopulation + nation.soldiers) - .035);
  const militaryBurden = (budget?.upkeep ?? 0) + (budget?.navalUpkeep ?? 0);
  const debtBurden = Math.max(0, ((budget?.interest ?? 0) + militaryBurden) / Math.max(1, budget?.revenue || 1) - .65);
  const prices = Math.max(0, (nation.market.food - 109) / 100);
  const civilianPressure = Math.max(0, (75 - (budget?.life ?? 75)) / 130);
  const nearCapital = nation.government.lostAt !== null ? .45 : 0;
  const objectives = secured ? -.12 : 0;
  const support = nation.government.legitimacy / 100;
  const representation = ['westminster', 'constitutional', 'republic'].includes(nation.regime) ? .9 : 1;
  const warDuration = .06 * (1 - Math.exp(-nation.warDays / 365));
  const lossPressure = Math.max(0, losses) * 52 / Math.max(2500, nation.soldiers, account.civilianPopulation * .04);
  const pressure = nationLimit(occupied * .9 + Math.min(.55, debtBurden * .095) + mobilized * .95 +
    prices * .38 + civilianPressure + nearCapital + objectives + warDuration - support * .04, 0, 1.8) * representation;
  const recovery = atWar ? .04 + nation.fatigue * .006 : .4 + nation.fatigue * .009;
  nation.fatigue = nationLimit(nation.fatigue + lossPressure + elapsed * ((atWar ? pressure : 0) - recovery), 0, 100);
  return nation.fatigue;
}

export function grandOutcome(world) {
  const player = world.military.playerCountryId;
  const state = world.nations.states[player];
  const status = state.government.status;
  const capital = state.government.capital;
  const seat = state.government.seat && world.military.provinces.get(state.government.seat).name;
  if (status === 'annexed') return { kind: 'annexed', title: '国家が併合されました', detail: '主権領土をすべて失いました。' };
  if (status === 'collapsed') return { kind: 'collapse', title: '政府が崩壊しました', detail: '革命軍が旧首都を支配し、政府は国内に拠点を維持できませんでした。' };
  if (status === 'exile') return { kind: 'exile', title: '政府が亡命しました', detail: '政府は国内の行政拠点を失いましたが、軍の指揮系統は残っています。' };
  if (status === 'occupied') return { kind: 'occupation', title: '国土が軍事占領されました', detail: '政府の支配する領土が残りませんでした。' };
  if (state.revolution) return { kind: 'revolution', title: '革命政府が国家を継承しました', detail: '旧政府は退陣し、革命政府が行政と軍を引き継ぎました。' };
  if (world.society.civilWar) return { kind: 'civil-war', title: '内戦が継続しています', detail: '政府と革命勢力が国内で交戦しています。' };
  if (status === 'relocated') return { kind: 'relocation', title: '政府は首都を移転しました', detail: world.military.provinces.get(capital).name + 'を失い、' + seat + 'で行政を維持しました。' };
  if (['suspension', 'insolvent', 'negotiation'].includes(state.fiscal.stage) || state.budget?.unpaid > 0) {
    return { kind: 'insolvency', title: '国家財政が破綻しました', detail: '借り入れ余力が不足し、政府は未払いや債権者との交渉を抱えています。' };
  }
  return { kind: 'survival', title: '全期間キャンペーン終了', detail: '首都を保持し、' + world.politics.regime.name + 'の政府を維持しました。' };
}
