export const annualEconomicIndicators = {
  annualOutput: '暦年の実質生産（推計）', annualConsumption: '暦年の家計消費（基準価格）',
  annualInvestment: '暦年の公民投資', annualTrade: '暦年の貿易額', annualRevenue: '暦年の歳入',
  annualBalance: '暦年の財政収支', annualFoodDeficit: '暦年の食料不足日数',
};

const dayMs = 86400000;

export function recordEconomicDay(nation, timestamp, transfers, goods) {
  if (!goods) return;
  const year = new Date(timestamp).getUTCFullYear();
  const accounts = nation.annualEconomy ??= {};
  const day = Math.floor(timestamp / dayMs);
  const report = accounts[year] ??= { firstDay: day, lastDay: day - 1, days: 0, output: 0, consumption: 0,
    publicInvestment: 0, privateInvestment: 0, imports: 0, exports: 0, revenue: 0, balance: 0,
    foodDeficitDays: 0, missingRations: 0 };
  if (report.lastDay >= day) return;
  const budget = nation.budget;
  let consumption = 0;
  let output = 0;
  for (const [good, ledger] of Object.entries(nation.inventories)) {
    const price = goods[good].price;
    consumption += ledger.household * price;
    output += (ledger.produced - ledger.industryUsed) * price;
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
}

export function annualIndicatorValues(nation) {
  const report = Object.values(nation.annualEconomy ?? {}).at(-1);
  if (!report) return {};
  return { annualOutput: report.output, annualConsumption: report.consumption,
    annualInvestment: report.publicInvestment + report.privateInvestment, annualTrade: report.imports + report.exports,
    annualRevenue: report.revenue, annualBalance: report.balance, annualFoodDeficit: report.foodDeficitDays };
}

export function economicAccountsValid(nation, timestamp) {
  const accounts = nation.annualEconomy;
  if (nation.foodDeprivation !== undefined && !(nation.foodDeprivation >= 0 && nation.foodDeprivation <= 1)) return false;
  if (nation.fiscal.primaryBalance !== undefined && !Number.isFinite(nation.fiscal.primaryBalance)) return false;
  if (accounts === undefined) return true;
  return accounts && typeof accounts === 'object' && !Array.isArray(accounts) && Object.keys(accounts).length <= 27 &&
    Object.entries(accounts).every(([year, row]) => /^(17(89|9[0-9])|18(0[0-9]|1[0-5]))$/.test(year) && row &&
      ['firstDay', 'lastDay', 'days', 'output', 'consumption', 'publicInvestment', 'privateInvestment', 'imports', 'exports',
        'revenue', 'balance', 'foodDeficitDays', 'missingRations'].every(key => Number.isSafeInteger(row[key])) &&
      row.days > 0 && row.days <= 366 && row.days <= row.lastDay - row.firstDay + 1 && row.lastDay < timestamp / dayMs &&
      [row.firstDay, row.lastDay].every(day => new Date(day * dayMs).getUTCFullYear() === Number(year)) &&
      row.foodDeficitDays >= 0 && row.foodDeficitDays <= row.days && row.missingRations >= 0 && row.consumption >= 0 &&
      row.publicInvestment >= 0 && row.privateInvestment >= 0 && row.imports >= 0 && row.exports >= 0 && row.revenue >= 0);
}
