export const annualEconomicIndicators = {
  annualOutput: '暦年の実質生産（推計）', annualConsumption: '暦年の家計消費（基準価格）',
  annualInvestment: '暦年の公民投資', annualTrade: '暦年の貿易額', annualRevenue: '暦年の歳入',
  annualBalance: '暦年の財政収支', annualFoodDeficit: '暦年の食料不足日数',
  annualArms: '暦年の軍事費', annualIndustry: '暦年の工業純生産（基準価格）', annualHarvest: '暦年の穀物生産',
  annualTradeBalance: '暦年の貿易収支', annualColonial: '暦年の海外領からの収入',
  annualArmsShare: '軍事費／経済規模（%）', debtToOutput: '債務／経済規模（%）',
};

const dayMs = 86400000;
const industrialGoods = new Set(['equipment', 'iron', 'textiles', 'materials', 'ammunition']);
const yearPattern = /^(17(89|9[0-9])|18(0[0-9]|1[0-5]))$/;
const detailsKeys = ['days', 'nominalProduction', 'industry', 'harvest', 'tax', 'spending', 'investment', 'interest', 'armed', 'colonial', 'colonialAdministration', 'imports', 'exports', 'revenue', 'balance'];
const monthlyFinanceKeys = ['revenue', 'tax', 'exports', 'colonial', 'spending', 'investment', 'armed', 'interest', 'imports', 'arrearsPaid', 'balance'];
const economicRatio = (amount, total) => total > 0 ? Math.round(amount / total * 100) : null;

export function reviewPriceIndex(market) {
  if (!market?.food) return null;
  return Math.round(.70 * market.food + .24 * (market.textiles ?? 100) + .04 * (market.sugar ?? 100) + .02 * (market.coffee ?? 100));
}

function recordFinanceMonth(nation, date, day, budget) {
  const stamp = Date.UTC(date.getUTCFullYear(), date.getUTCMonth());
  const months = nation.monthlyFinance ??= [];
  if (months.at(-1)?.month !== stamp) {
    months.push({ month: stamp, firstDay: day, lastDay: day - 1, days: 0,
      ...Object.fromEntries(monthlyFinanceKeys.map(key => [key, 0])) });
    if (months.length > 24) months.shift();
  }
  const row = months.at(-1);
  row.days++;
  row.lastDay = day;
  row.treasury = budget.endingTreasury;
  row.debt = nation.debt;
  row.arrears = budget.arrearsEnd;
  for (const key of ['revenue','exports','tax','spending','investment','interest','imports','arrearsPaid']) row[key] += budget[key];
  row.armed += budget.upkeep + budget.navalUpkeep;
  row.colonial += budget.colonialIncome;
  row.balance += budget.net;
}

export function recordEconomicDay(nation, timestamp, transfers, goods) {
  if (!goods) return;
  const date = new Date(timestamp);
  const year = date.getUTCFullYear();
  const accounts = nation.annualEconomy ??= {};
  const day = Math.floor(timestamp / dayMs);
  const report = accounts[year] ??= { firstDay: day, lastDay: day - 1, days: 0, output: 0, consumption: 0,
    publicInvestment: 0, privateInvestment: 0, imports: 0, exports: 0, revenue: 0, balance: 0,
    foodDeficitDays: 0, missingRations: 0 };
  if (report.lastDay >= day) return;
  const budget = nation.budget;
  let consumption = 0;
  let output = 0, industry = 0, nominalProduction = 0;
  for (const [good, ledger] of Object.entries(nation.inventories)) {
    const price = goods[good].price;
    consumption += ledger.household * price;
    const value = (ledger.produced - ledger.industryUsed) * price;
    output += value;
    if (industrialGoods.has(good)) industry += value;
    nominalProduction += value * (nation.market[good] ?? 100) / 100;
  }
  report.lastDay = day;
  report.days++;
  report.output += Math.round(output);
  report.consumption += Math.round(consumption);
  report.publicInvestment += budget.investment + (transfers.publicConstruction ?? 0);
  report.privateInvestment += transfers.privateConstruction ?? 0;
  report.imports += budget.imports;
  report.exports += budget.exports;
  report.revenue += budget.revenue;
  report.balance += budget.net;
  report.foodDeficitDays += Number(nation.distribution.civilianFoodShortage > 0);
  report.missingRations += nation.distribution.civilianFoodShortage;
  const detail = report.detail ??= Object.fromEntries(detailsKeys.map(key => [key, 0]));
  detail.days++;
  detail.nominalProduction += Math.round(nominalProduction);
  detail.industry += Math.round(industry);
  detail.harvest += nation.inventories.food.produced;
  for (const key of ['tax','spending','investment','interest','imports','exports','revenue','colonialAdministration']) detail[key] += budget[key];
  detail.armed += budget.upkeep + budget.navalUpkeep;
  detail.colonial += budget.colonialIncome;
  detail.balance += budget.net;
  recordFinanceMonth(nation, date, day, budget);
}

export function annualIndicatorValues(nation) {
  const report = Object.values(nation.annualEconomy ?? {}).at(-1);
  if (!report) return {};
  const detail = report.detail;
  return { annualOutput: report.output, annualConsumption: report.consumption,
    annualInvestment: report.publicInvestment + report.privateInvestment, annualTrade: report.imports + report.exports,
    annualRevenue: report.revenue, annualBalance: report.balance, annualFoodDeficit: report.foodDeficitDays,
    annualTradeBalance: report.exports - report.imports, annualArms: detail?.armed, annualIndustry: detail?.industry,
    annualHarvest: detail?.harvest, annualColonial: detail?.colonial,
    annualArmsShare: detail ? economicRatio(detail.armed, detail.nominalProduction) : null,
    debtToOutput: detail ? economicRatio(nation.debt, detail.nominalProduction * 365 / detail.days) : null };
}

export function recordDemographicYear(nation, timestamp, change) {
  // The monthly process closes the preceding month.
  const year = new Date(timestamp - dayMs).getUTCFullYear();
  const row = (nation.demographicYears ??= {})[year] ??= { months: 0, births: 0, deaths: 0, migrants: 0, crossBorder: 0 };
  row.months++;
  for (const key of ['births','deaths','migrants','crossBorder']) row[key] += change[key];
}

function reportsValid(nation, timestamp) {
  const months = nation.monthlyFinance ?? [];
  if (!Array.isArray(months) || months.length > 24 || !months.every((row, i) => row &&
    Number.isSafeInteger(row.month) && new Date(row.month).getUTCDate() === 1 &&
    (!i || months[i - 1].month < row.month) &&
    ['firstDay','lastDay','days','treasury','debt','arrears', ...monthlyFinanceKeys].every(key => Number.isSafeInteger(row[key])) &&
    row.firstDay <= row.lastDay && row.lastDay * dayMs < timestamp && row.days > 0 && row.days <= row.lastDay - row.firstDay + 1 &&
    [row.firstDay, row.lastDay].every(day => new Date(day * dayMs).toISOString().slice(0,7) === new Date(row.month).toISOString().slice(0,7)) &&
    row.balance === row.revenue - row.spending - row.investment)) return false;
  const people = nation.demographicYears;
  return !people || !Array.isArray(people) && typeof people === 'object' && Object.entries(people).every(([year, row]) =>
    yearPattern.test(year) && row && ['months','births','deaths','migrants','crossBorder'].every(key => Number.isSafeInteger(row[key])) &&
    row.months >= 1 && row.months <= 12 && row.births >= 0 && row.deaths >= 0 && row.migrants >= 0);
}

export function economicAccountsValid(nation, timestamp) {
  const accounts = nation.annualEconomy;
  if (!reportsValid(nation, timestamp)) return false;
  if (nation.foodDeprivation !== undefined && !(nation.foodDeprivation >= 0 && nation.foodDeprivation <= 1)) return false;
  if (nation.fiscal.primaryBalance !== undefined && !Number.isFinite(nation.fiscal.primaryBalance)) return false;
  if (accounts === undefined) return true;
  return accounts && typeof accounts === 'object' && !Array.isArray(accounts) && Object.keys(accounts).length <= 27 &&
    Object.entries(accounts).every(([year, row]) => yearPattern.test(year) && row &&
      ['firstDay', 'lastDay', 'days', 'output', 'consumption', 'publicInvestment', 'privateInvestment', 'imports', 'exports',
        'revenue', 'balance', 'foodDeficitDays', 'missingRations'].every(key => Number.isSafeInteger(row[key])) &&
      row.days > 0 && row.days <= 366 && row.days <= row.lastDay - row.firstDay + 1 && row.lastDay < timestamp / dayMs &&
      [row.firstDay, row.lastDay].every(day => new Date(day * dayMs).getUTCFullYear() === Number(year)) &&
      row.foodDeficitDays >= 0 && row.foodDeficitDays <= row.days && row.missingRations >= 0 && row.consumption >= 0 &&
      (!row.detail || detailsKeys.every(key => Number.isSafeInteger(row.detail[key])) &&
        row.detail.days > 0 && row.detail.days <= row.days && row.detail.balance === row.detail.revenue - row.detail.spending - row.detail.investment) &&
      row.publicInvestment >= 0 && row.privateInvestment >= 0 && row.imports >= 0 && row.exports >= 0 && row.revenue >= 0);
}
