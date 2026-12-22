import { nationalWar } from './nations.js';
import { westminsterBudgetBlock, westminsterCreditBlock, spendWestminsterGrant, quoteWestminster, commandWestminster } from './westminster.js';
import { developmentEffect } from './development.js';
import { aiControls } from './governance.js';
import { bilateral, worldDecision, worldCountryName } from './relations.js';
import { demobilizeLandArmy } from './landforces.js';
import { reconcilePopulation, updatePopulationPolitics } from './population.js';
import { fiscalReformEligible } from './world-orders.js';
import { withNationalContext } from './national-contexts.js';
import { HOUR_MS } from './world.js';

const fiscalDay = 24 * HOUR_MS;
const fiscalStages = ['sound', 'watch', 'liquidity', 'suspension', 'negotiation', 'recovery', 'insolvent'];
export const fiscalHeadings = ['army', 'navy', 'administration', 'court', 'education', 'works', 'relief',
  'colonial', 'research', 'redemption', 'aid', 'storage'];
const fiscalRates = [50, 75, 100, 125];
const fiscalSum = entries => Object.values(entries).reduce((sum, value) => sum + value, 0);
const fiscalClamp = (value, min, max) => Math.max(min, Math.min(max, value));
const fiscalCalendarDay = timestamp => Math.floor(timestamp / fiscalDay);

export function publicFinanceProfile(world, country) {
  return { ...world.fiscalRules.default, ...world.fiscalRules.countries[country] };
}

export function setupPublicFinance(world, rules) {
  if (!rules?.default || !rules.countries) throw Error('財政マスターがありません。');
  for (const entry of [rules.default, ...Object.values(rules.countries)]) {
    if (!['coupon', 'market', 'termYears', 'reserveDays'].every(key => Number.isFinite(entry[key]) && entry[key] > 0)) {
      throw Error('財政マスターの金利・市場・期間・準備率が無効です。');
    }
  }
  world.fiscalRules = rules;
  for (const [id, nation] of Object.entries(world.nations.states)) seedPublicFinance(world, id, nation);
}

export function seedPublicFinance(world, country, nation) {
  const profile = publicFinanceProfile(world, country);
  const day = fiscalCalendarDay(world.time.timestamp);
  nation.fiscal = {
    stage: nation.budget?.unpaid > 0 ? 'liquidity' : 'sound',
    since: day, stressed: 0, stable: 0, restructurings: 0, lastAccord: null, negotiateAt: null, grace: null,
    budgets: {}, arrears: {}, foreign: [], coupons: profile.coupon, maturity: day + profile.termYears * 365,
    landSales: Math.round((world.nations.profiles[country]?.population ?? 0) * .85),
    churchAssets: profile.churchAssets ?? 0, churchNationalized: false,
    notes: 0, taxReformed: false, previousGrant: null, lastIssue: null,
  };
  if (nation.budget?.unpaid > 0) nation.fiscal.arrears.administration = nation.budget.unpaid;
  if (nation.budgetPolicy === 'retrenchment') Object.assign(nation.fiscal.budgets, { court: 75, works: 50 });
}

import { cabinetBudgetRate } from './cabinet-policy.js';

export function fiscalPercent(nation, category) {
  return cabinetBudgetRate(nation, category) / 100;
}

export function fiscalReadiness(nation, category) {
  const budget = nation?.budget;
  if (!budget?.settled?.[category]) return fiscalPercent(nation, category);
  const line = budget.settled[category];
  return fiscalPercent(nation, category) * (line.due ? line.paid / line.due : 1);
}

function fiscalForeignPrincipal(fiscal) {
  return fiscal.foreign.reduce((total, loan) => total + loan.principal, 0);
}

export function fiscalInterest(nation, profile, discount = 0) {
  const fiscal = nation.fiscal;
  const foreign = fiscal.foreign.map(loan => Math.round(loan.principal * loan.coupon / 365000));
  const domesticRate = Math.max(.015, fiscal.coupons / 1000 - discount);
  const domestic = Math.round(Math.max(0, nation.debt - fiscalForeignPrincipal(fiscal)) * domesticRate / 365);
  const total = domestic + foreign.reduce((sum, value) => sum + value, 0);
  return { total, domestic, foreign, rate: nation.debt ? total * 365 / nation.debt : profile.coupon / 1000 };
}

function distributeFiscalMoney(amount, demands) {
  const total = demands.reduce((sum, due) => sum + due, 0);
  if (!total) return demands.map(() => 0);
  let through = 0;
  return demands.map(due => {
    const previous = Math.floor(amount * through / total);
    through += due;
    return Math.floor(amount * through / total) - previous;
  });
}

export function fiscalMarketRoom(nation, profile, tax, institutions = 0) {
  const room = Math.round(tax * 365 * (2.20 + profile.market * .65) * (1 + institutions) * nation.credit / 100) - nation.debt;
  const liquidityReserve = Math.max(tax * 5, nation.account.civilianPopulation * .16);
  const savings = Math.floor(Math.max(0, (nation.householdFunds ?? 0) + (nation.businessFunds ?? 0) - liquidityReserve));
  return Math.max(0, Math.min(room, savings));
}

export function settlePublicFinance(context, account, revenues, operating, alreadyPaid, interest) {
  const { nation, financeProfile, fiscalDate: day } = context;
  const prior = nation.fiscal;
  const fiscal = { ...prior, arrears: { ...prior.arrears }, foreign: prior.foreign.map(row => ({ ...row })) };
  const revenue = fiscalSum(revenues);
  const spending = fiscalSum(operating) + alreadyPaid;
  const preFinancing = (nation.transfers.bondProceeds ?? 0) + (nation.transfers.noteProceeds ?? 0);
  const lending = nation.transfers.foreignLending ?? 0;
  const startingTreasury = account.treasury - revenue + revenues.tax + revenues.facilities + alreadyPaid - preFinancing + lending;
  const reserve = Math.max(operating.administration, context.governmentReserve ?? 0, Math.round((operating.administration +
    operating.army + operating.navy + interest.total + 1) * financeProfile.reserveDays));
  const surplus = revenue - spending;
  const primary = revenues.tax + revenues.facilities + revenues.exports -
    (spending - interest.total - (nation.transfers.aidOut ?? 0) - (nation.transfers.indemnityOut ?? 0) -
      (nation.transfers.reformExpense ?? 0) - (nation.transfers.financeSpent ?? 0));
  const previousPrimary = prior.primaryBalance ?? primary;
  fiscal.primaryBalance = Math.round((previousPrimary * 27 + primary) * 100 / 28) / 100;
  const grace = fiscal.grace !== null && day < fiscal.grace;
  const arrearsStart = fiscalSum(fiscal.arrears);
  const arrearsPaid = Math.min(arrearsStart, Math.max(0, surplus), Math.max(0, startingTreasury + surplus - Math.floor(reserve * .35)));
  const arrearKeys = Object.keys(fiscal.arrears);
  const parts = distributeFiscalMoney(arrearsPaid, Object.values(fiscal.arrears));
  const foreignRemittances = {};
  let domesticReceipts = 0;
  for (const [index, key] of arrearKeys.entries()) {
    fiscal.arrears[key] -= parts[index];
    if (!fiscal.arrears[key]) delete fiscal.arrears[key];
    if (key.startsWith('foreign:')) {
      const lender = key.slice(8);
      foreignRemittances[lender] = (foreignRemittances[lender] ?? 0) + parts[index];
    } else domesticReceipts += parts[index];
  }

  const stressed = arrearsStart > 0 || ['liquidity', 'suspension', 'negotiation', 'insolvent'].includes(fiscal.stage);
  const investment = stressed ? 0 : Math.floor(Math.min(Math.max(0, startingTreasury + surplus - reserve) * .018, Math.max(0, surplus) * .68)) *
    Number(fiscalPercent(nation, 'works') >= .75);
  const net = surplus - investment - arrearsPaid;
  const available = startingTreasury + net + preFinancing - lending;
  // An issue against a temporarily empty till is distinct from rolling a structural deficit.
  const overextended = fiscal.primaryBalance < -Math.max(25, revenues.tax * .05) && interest.total > revenues.tax * .12;
  const borrowing = stressed || overextended || !nation.government.seat ? 0 :
    Math.min(fiscalMarketRoom(nation, financeProfile, revenues.tax, context.creditBonus), Math.max(0, -available), context.borrowingCeiling ?? Infinity);
  let unpaid = Math.max(0, -available - borrowing);
  const couponsDeferred = grace ? Math.min(interest.domestic, unpaid) : 0;
  const treasuryRoom = Math.max(0, available + borrowing);
  const redemptionRate = fiscalPercent(nation, 'redemption');
  let repayRoom = Math.min(treasuryRoom, Math.max(0, net), Math.floor(Math.max(0, treasuryRoom - reserve) *
    .010 * redemptionRate));
  const principalBefore = nation.debt;
  const domesticPrincipal = Math.max(0, principalBefore - fiscalForeignPrincipal(fiscal));
  const repaymentParts = [];
  let repayment = 0;
  for (const loan of fiscal.foreign) {
    const paid = Math.min(repayRoom, loan.principal, day >= loan.maturity ? Math.ceil(loan.principal / 120) : 0);
    loan.principal -= paid;
    repayment += paid;
    repayRoom -= paid;
    repaymentParts.push(paid);
  }
  const earlyRedemption = Math.floor(Math.max(0, treasuryRoom - reserve * 3) * .003 * redemptionRate);
  const domesticRepayment = Math.min(repayRoom, domesticPrincipal, day >= fiscal.maturity ? Math.max(150, Math.ceil(domesticPrincipal / 90)) : earlyRedemption);
  repayment += domesticRepayment;
  domesticReceipts += domesticRepayment;

  // Obligations already paid to another party cannot become new arrears.
  const settled = {};
  const totalUnpaid = unpaid;
  if (couponsDeferred) {
    fiscal.arrears.interest = (fiscal.arrears.interest ?? 0) + couponsDeferred;
    unpaid -= couponsDeferred;
  }
  // Public suppliers with discretionary claims are paid after essential operations.
  const priority = ['works', 'court', 'research', 'education', 'colonial', 'storage', 'navy', 'army', 'relief', 'administration'];
  for (const key of priority) {
    const due = operating[key];
    const shortfall = Math.min(unpaid, due);
    unpaid -= shortfall;
    settled[key] = { due, paid: due - shortfall };
    if (shortfall) fiscal.arrears[key] = (fiscal.arrears[key] ?? 0) + shortfall;
  }
  const domesticUnpaid = Math.min(unpaid, interest.domestic - couponsDeferred);
  unpaid -= domesticUnpaid;
  if (domesticUnpaid) fiscal.arrears.interest = (fiscal.arrears.interest ?? 0) + domesticUnpaid;
  settled.interest = { due: interest.total, paid: interest.total - couponsDeferred - domesticUnpaid - unpaid };
  domesticReceipts += interest.domestic - couponsDeferred - domesticUnpaid;
  for (const [index, loan] of fiscal.foreign.entries()) {
    const due = interest.foreign[index];
    const shortfall = Math.min(unpaid, due);
    const key = 'foreign:' + loan.lender;
    unpaid -= shortfall;
    if (shortfall) fiscal.arrears[key] = (fiscal.arrears[key] ?? 0) + shortfall;
    foreignRemittances[loan.lender] = (foreignRemittances[loan.lender] ?? 0) + due - shortfall + repaymentParts[index];
  }
  fiscal.foreign = fiscal.foreign.filter(loan => loan.principal > 0);
  fiscal.stressed = totalUnpaid ? fiscal.stressed + 1 : 0;
  const currentOnObligations = !totalUnpaid && fiscalSum(fiscal.arrears) <= Math.max(1, revenues.tax * 2);
  fiscal.stable = currentOnObligations && (net >= 0 || treasuryRoom - repayment >= reserve * .5) ? fiscal.stable + 1 : 0;
  const suspended = !['suspension', 'negotiation', 'insolvent', 'recovery'].includes(prior.stage) && fiscal.stressed >= 14;
  if (suspended) fiscal.stage = 'suspension';
  else if (['suspension', 'negotiation'].includes(prior.stage) && fiscal.stressed > 180 &&
      day - fiscal.since > 150 && (!nation.government.seat || net + interest.total <= 0)) fiscal.stage = 'insolvent';
  else if (['suspension', 'negotiation', 'insolvent'].includes(prior.stage) && fiscal.stable >= 45) fiscal.stage = 'recovery';
  else if (prior.stage === 'recovery' && fiscal.stressed >= 60) fiscal.stage = 'insolvent';
  else if (prior.stage === 'recovery' && fiscal.stable >= 120) fiscal.stage = 'sound';
  else if (['watch', 'sound', 'liquidity'].includes(prior.stage)) {
    fiscal.stage = totalUnpaid ? 'liquidity' : (!arrearsStart && (net >= 0 || treasuryRoom >= reserve)) ? 'sound' : 'watch';
  }
  if (fiscal.stage !== prior.stage) fiscal.since = day;
  const creditChange = suspended ? -10 : totalUnpaid ? -.055 : fiscal.stable < 45 && fiscal.stage === 'recovery' ? .02 : borrowing ? -.022 :
    fiscalSum(fiscal.arrears) ? .007 : .042;
  const currencyFloor = 1 / (1 + fiscal.notes / Math.max(1, revenues.tax * 115));
  const currency = fiscalClamp(nation.currency + (totalUnpaid ? -.00025 : (Math.min(1, currencyFloor) - nation.currency) * .003), .42, 1);
  const credit = fiscalClamp(nation.credit + creditChange, 8, 100);
  const treasury = available + borrowing - repayment + totalUnpaid;
  return { fiscal, credit, currency, suspended, treasury, domesticFlows: domesticReceipts - borrowing, foreignRemittances,
    debt: principalBefore + borrowing - repayment, budget: { startingTreasury, endingTreasury: treasury, revenue,
      spending: spending + arrearsPaid, net, investment, borrowing: borrowing + preFinancing, repayment: repayment + lending,
      domesticBorrowing: borrowing, bondProceeds: nation.transfers.bondProceeds ?? 0, paperIssued: nation.transfers.noteProceeds ?? 0,
      principalPaid: repayment, foreignLending: lending, unpaid: totalUnpaid, debtReduction: 0, primary,
      revenues, appropriations: operating, settled, arrearsPaid, arrearsStart, arrearsEnd: fiscalSum(fiscal.arrears), reserve } };
}

export function restorePublicFinance(world, country, nation, format) {
  if (format < 15) {
    seedPublicFinance(world, country, nation);
    return;
  }
  const fiscal = nation.fiscal;
  const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
  const date = value => value === null || Number.isSafeInteger(value);
  if (!fiscal || !fiscalStages.includes(fiscal.stage) || !Number.isSafeInteger(fiscal.since) || !Number.isSafeInteger(fiscal.maturity) ||
      !['stressed', 'stable', 'restructurings', 'landSales', 'churchAssets', 'notes'].every(key => nonnegative(fiscal[key])) ||
      !['lastAccord', 'negotiateAt', 'grace', 'previousGrant', 'lastIssue'].every(key => date(fiscal[key])) ||
      !['churchNationalized', 'taxReformed'].every(key => typeof fiscal[key] === 'boolean') ||
      !nonnegative(fiscal.coupons) || fiscal.coupons > 250 || !fiscal.budgets ||
      Object.entries(fiscal.budgets).some(([key, value]) => !fiscalHeadings.includes(key) || !fiscalRates.includes(value)) ||
      !fiscal.arrears || Object.entries(fiscal.arrears).some(([key, qty]) => !nonnegative(qty) ||
        ![...fiscalHeadings, 'interest', 'works'].includes(key) && !(key.startsWith('foreign:') && world.nations.states[key.slice(8)])) ||
      !Array.isArray(fiscal.foreign) || new Set(fiscal.foreign.map(loan => loan.lender)).size !== fiscal.foreign.length ||
      fiscal.foreign.some(row => !world.nations.states[row.lender] || row.lender === country || !nonnegative(row.principal) ||
        !nonnegative(row.coupon) || row.coupon > 250 || !Number.isSafeInteger(row.maturity)) ||
      fiscalForeignPrincipal(fiscal) > nation.debt) throw Error('財政セーブが無効です。');
}

const fiscalPlanPresets = {
  emergency: { army: 75, navy: 75, administration: 100, court: 50, education: 75, works: 50, relief: 125,
    colonial: 75, research: 50, redemption: 50, aid: 50, storage: 100 },
  regular: {},
};

const fiscalChoices = {
  domestic: '国内公債を発行', foreign: '外国から借り入れ', support: '緊急財政支援を要請', delay: '国内債務の支払いを延期',
  negotiate: '債権者との交渉を開始', restructure: '債務の期限と利率を再編', notes: '紙幣を発行',
  redeem: '紙幣を回収して通貨を再建', sell: '国有財産を売却', church: '教会財産を国有化・売却',
};

function fiscalPayFromSavings(nation, amount) {
  const household = nation.householdFunds ?? 0;
  const business = nation.businessFunds ?? 0;
  const paid = Math.floor(amount * household / Math.max(1, household + business));
  nation.householdFunds = household - paid;
  nation.businessFunds = business - (amount - paid);
}

function fiscalLegitimacy(world, actor, offset) {
  const government = world.nations.states[actor].government;
  government.legitimacy = fiscalClamp(government.legitimacy + offset, 0, 100);
  const politics = world.nationalContexts?.[actor]?.politics ?? (actor === world.military.playerCountryId ? world.politics : null);
  if (politics) politics.legitimacy = fiscalClamp(politics.legitimacy + offset, 0, 100);
}

function fiscalError(error) {
  return { error };
}

export function fiscalOrderQuote(world, actor, order, { requestSupply = false } = {}) {
  const nation = world.nations?.states[actor];
  if (!nation?.fiscal || world.time.ended || !nation.government.seat) return fiscalError('政策には機能する政府が必要です。');
  const fiscal = nation.fiscal;
  const date = fiscalCalendarDay(world.time.timestamp);
  const profile = publicFinanceProfile(world, actor);
  const budget = nation.budget;
  const tax = budget?.tax ?? Math.round(nation.account.civilianWorkers * .09);
  const arrears = fiscalSum(fiscal.arrears);
  if (order.type === 'budget-plan') {
    const preset = Object.hasOwn(fiscalPlanPresets, order.action);
    const packageRates = order.rates && typeof order.rates === 'object' && !Array.isArray(order.rates) &&
      Object.entries(order.rates).every(([key, value]) => fiscalHeadings.includes(key) && fiscalRates.includes(value));
    if (!preset && !packageRates && (!fiscalHeadings.includes(order.category) || !fiscalRates.includes(order.rate))) {
      return fiscalError('費目と予算比率を指定してください。');
    }
    const rates = preset ? { ...fiscalPlanPresets[order.action] } :
      { ...fiscal.budgets, ...(packageRates ? order.rates : { [order.category]: order.rate }) };
    const assent = westminsterBudgetBlock(world,actor,rates);
    if (assent && !requestSupply) return fiscalError(assent);
    const supplyBill = assent ? quoteWestminster(world,actor,'supply') : null;
    if (supplyBill?.error) return fiscalError(supplyBill.error);
    const lastDay = budget?.appropriations ?? {};
    const spendingChange = Object.keys(lastDay).filter(key => key !== 'interest').reduce((delta, key) =>
      delta + lastDay[key] * (cabinetBudgetRate(nation, key, rates) / cabinetBudgetRate(nation, key) - 1), 0);
    return { cashCost:supplyBill?.cost ?? 0, rates, spendingChange:Math.round(spendingChange), supplyBill:Boolean(supplyBill) };
  }
  if (order.type === 'fiscal-equity') {
    if (fiscal.taxReformed || !profile.privilege) return fiscalError('見直せる身分別の免税特権がありません。');
    const cost = Math.round(nation.account.civilianPopulation * .027);
    if (nation.account.treasury < cost || nation.government.legitimacy < 44) return fiscalError('制度費と正統性44以上が必要です。');
    return { cashCost: cost, change: Math.round(tax * profile.privilege / (1 - profile.privilege)), legitimacy: -9 };
  }
  if (order.type === 'fiscal-reform') return fiscalReformEligible(world, actor) ? { cashCost: 0, legitimacy: -8 } :
    fiscalError('行政改革には赤字、政府所在地、正統性53以上が必要です。');
  if (order.type === 'fiscal-demobilize') {
    const army = world.military.troops.get(order.armyId);
    if (!army?.soldiers || army.countryId !== actor || army.order || army.battleId || army.embarked ||
        world.military.territory.get(army.provinceId)?.controllerId !== actor) return fiscalError('自国が支配する地点に駐留中の軍を選んでください。');
    const jobs = world.nationalContexts?.[actor]?.formation.jobs ?? (actor === world.military.playerCountryId ? world.formation.jobs : null);
    if (jobs && [...jobs.values()].some(job => job.armyId === army.id && job.completedAt === null)) return fiscalError('補充兵の配属後に復員できます。');
    return { cashCost: 0, soldiers: army.soldiers, saving: Math.round(army.soldiers * .165 * fiscalPercent(nation, 'army')) };
  }
  if (!Object.hasOwn(fiscalChoices, order.action)) return fiscalError('財政措置を指定してください。');
  const action = order.action;
  const { amount, target } = order;
  const title = fiscalChoices[action];
  const cash = nation.account.treasury;
  if (['domestic', 'foreign', 'support', 'notes', 'redeem', 'sell', 'church'].includes(action) &&
      (!Number.isSafeInteger(amount) || amount < 500 || amount > 500000)) return fiscalError('500〜500,000の金額を指定してください。');
  const assent = westminsterCreditBlock(world,actor,order);
  if (assent) return fiscalError(assent);
  if (action === 'domestic') {
    const room = fiscalMarketRoom(nation, profile, tax, developmentEffect(world, actor, 'credit'));
    if (amount > room || nation.credit < 23 || arrears > tax * 2) return fiscalError('公債の引受余力は' + room.toLocaleString('ja-JP') + '。信用と未払いも審査します。');
    return { title, cashCost: 0, amount, coupon: fiscal.coupons, maturity: fiscal.maturity };
  }
  if (action === 'foreign' || action === 'support') {
    const other = world.nations.states[target];
    const relation = target !== actor && bilateral(world, actor, target);
    if (!other?.government.seat || !relation || relation.war || !relation.alliance && relation.opinion < 24 ||
        other.credit < 39 || relation.protector === actor) return fiscalError('信用と資金を持つ友好国・同盟国を選んでください。');
    const domain = action === 'support' ? 'budget' : 'debt';
    if (!aiControls(world, target, domain)) return fiscalError('貸し手を操作しているプレイヤーの同意が必要です。');
    if (world.governance?.actor === target && world.governance.mode === 'partial') {
      const permission = world.governance.permissions[domain];
      if (!permission.orders.includes(action === 'support' ? 'aid' : 'fiscal-debt') || amount > permission.limit ||
          action === 'foreign' && amount >= 30000 && world.governance.approvals.includes('borrowing')) {
        return fiscalError('貸し手の委任権限または金額上限を超えています。');
      }
    }
    const available = Math.floor((other.account.treasury - Math.max(15000, (other.budget?.spending ?? 0) * 32)) * .22);
    const existing = fiscal.foreign.find(loan => loan.lender === target);
    if (amount > available || (existing?.principal ?? 0) + amount > tax * 105) return fiscalError('相手国の準備資金または貸出信用の範囲を超えています。');
    if (action === 'support' && (fiscal.previousGrant !== null && date - fiscal.previousGrant < 365 ||
        amount > Math.round(tax * 10) || !relation.alliance || fiscal.stage === 'sound')) return fiscalError('緊急支援には資金難と同盟が必要です。額は日次税収10日分までです。');
    return { title, cashCost: 0, amount, lender: target,
      coupon: existing?.coupon ?? Math.round(publicFinanceProfile(world, target).coupon + (100 - nation.credit) * .62),
      maturity: existing?.maturity ?? date + 365 * 5 };
  }
  if (action === 'notes') {
    const collateral = Math.round(tax * 65 + (fiscal.landSales + fiscal.churchAssets) * .6);
    if (fiscal.notes + amount > collateral || nation.currency < .48 ||
        fiscal.lastIssue !== null && date - fiscal.lastIssue < 45) return fiscalError('担保余力、通貨価値、前回発行からの期間を確認してください。');
    return { title, cashCost: 0, amount, currencyLoss: Math.min(.18, amount / Math.max(1, tax * 150)) };
  }
  if (action === 'redeem') {
    if (amount > fiscal.notes || amount > cash) return fiscalError('回収には未償却の紙幣と国庫資金が必要です。');
    return { title, cashCost: amount, amount, currencyGain: Math.min(.09, amount / Math.max(1, tax * 150)) };
  }
  if (action === 'sell' || action === 'church') {
    const available = action === 'sell' ? fiscal.landSales : fiscal.churchAssets;
    const buyers = Math.floor(((nation.householdFunds ?? 0) + (nation.businessFunds ?? 0)) * .34);
    if (amount > available || amount > buyers || action === 'church' && (!fiscal.churchNationalized &&
        (nation.regime === 'royal' || nation.government.legitimacy < 40))) return fiscalError('売却財産、買い手の資金、国有化を承認する政府が必要です。');
    return { title, cashCost: 0, amount, legitimacy: action === 'church' && !fiscal.churchNationalized ? -7 : -2 };
  }
  if (action === 'delay') {
    if (fiscal.stage === 'sound' || fiscal.grace !== null && date <= fiscal.grace || nation.debt <= fiscalForeignPrincipal(fiscal)) {
      return fiscalError('資金難の国内債務に対して、既存の猶予が終了した後に設定できます。');
    }
    return { title, cashCost: 0, grace: date + 60, maturity: Math.max(fiscal.maturity, date + 365), creditLoss: 4 };
  }
  if (action === 'negotiate') {
    if (!arrears || fiscal.stage === 'negotiation' || fiscal.lastAccord !== null && date - fiscal.lastAccord < 365) {
      return fiscalError('未払いがあり、前回の合意から1年が経過している必要があります。');
    }
    return { title, cashCost: 0, review: date + 28 };
  }
  const balance = (budget?.net ?? 0) + (budget?.interest ?? 0) - (budget?.aidIn ?? 0) - (budget?.financeIncome ?? 0);
  if (fiscal.stage !== 'negotiation' || date < fiscal.negotiateAt || balance <= 0) {
    return fiscalError('交渉開始から28日が経過し、利払いと一時収入を除く基礎収支が黒字である必要があります。');
  }
  return { title, cashCost: 0, maturity: Math.max(fiscal.maturity + 365 * 3, date + 365 * 7),
    grace: date + 90, coupon: Math.max(25, Math.round(fiscal.coupons * .70)), capitalized: arrears };
}

export function executeFiscalPolicy(world, actor, order, options) {
  const quote = fiscalOrderQuote(world, actor, order, options);
  if (quote.error) return quote;
  if (quote.supplyBill) {
    const approval = commandWestminster(world,actor,'supply');
    if (approval.error) return approval;
  }
  const nation = world.nations.states[actor];
  const fiscal = nation.fiscal;
  const account = nation.account;
  const date = fiscalCalendarDay(world.time.timestamp);
  const creditFunds = (qty, key) => {
    account.treasury += qty;
    nation.transfers[key] = (nation.transfers[key] ?? 0) + qty;
  };
  const pay = qty => {
    account.treasury -= qty;
    nation.transfers.financeSpent = (nation.transfers.financeSpent ?? 0) + qty;
  };
  if (order.type==='fiscal-debt' && ['domestic','foreign'].includes(order.action) && nationalWar(world,actor)) {
    spendWestminsterGrant(world,actor,'credit',quote.amount);
  }
  let title = quote.title;
  if (order.type === 'budget-plan') {
    const courtDelta = (quote.rates.court ?? 100) - (fiscal.budgets.court ?? 100);
    if (courtDelta < 0) fiscalLegitimacy(world, actor, -Math.ceil(-courtDelta / 25));
    fiscal.budgets = quote.rates;
    delete nation.budgetPolicy;
    title = order.action === 'emergency' ? '緊急予算を施行' : order.action === 'regular' ? '通常予算に復帰' : '歳出配分を変更';
  } else if (order.type === 'fiscal-equity') {
    pay(quote.cashCost);
    fiscal.taxReformed = true;
    fiscalLegitimacy(world, actor, quote.legitimacy);
    title = '免税特権を見直す';
  } else if (order.type === 'fiscal-demobilize') {
    demobilizeLandArmy(world, world.military.troops.get(order.armyId));
    reconcilePopulation(world, actor);
    if (world.nationalContexts?.[actor] || actor === world.military.playerCountryId) {
      withNationalContext(world, actor, () => updatePopulationPolitics(world));
    }
    title = '部隊を復員';
  } else {
    switch (order.action) {
      case 'domestic':
        fiscalPayFromSavings(nation, quote.amount);
        nation.debt += quote.amount;
        creditFunds(quote.amount, 'bondProceeds');
        break;
      case 'foreign':
      case 'support': {
        const partner = world.nations.states[quote.lender];
        partner.account.treasury -= quote.amount;
        if (order.action === 'support') {
          fiscal.previousGrant = date;
          partner.transfers.aidOut = (partner.transfers.aidOut ?? 0) + quote.amount;
          creditFunds(quote.amount, 'aidIn');
        } else {
          partner.transfers.foreignLending = (partner.transfers.foreignLending ?? 0) + quote.amount;
          const existing = fiscal.foreign.find(loan => loan.lender === quote.lender);
          if (existing) existing.principal += quote.amount;
          else fiscal.foreign.push({ lender: quote.lender, principal: quote.amount, coupon: quote.coupon, maturity: quote.maturity });
          nation.debt += quote.amount;
          creditFunds(quote.amount, 'bondProceeds');
        }
        break;
      }
      case 'notes':
        fiscal.notes += quote.amount;
        fiscal.lastIssue = date;
        nation.currency = Math.max(.42, nation.currency - quote.currencyLoss);
        nation.credit = Math.max(8, nation.credit - 2);
        creditFunds(quote.amount, 'noteProceeds');
        break;
      case 'redeem':
        fiscal.notes -= quote.amount;
        nation.currency = Math.min(1, nation.currency + quote.currencyGain);
        pay(quote.amount);
        break;
      case 'sell':
      case 'church': {
        const sale = order.action === 'sell' ? 'landSales' : 'churchAssets';
        fiscal[sale] -= quote.amount;
        if (order.action === 'church') fiscal.churchNationalized = true;
        fiscalLegitimacy(world, actor, quote.legitimacy);
        fiscalPayFromSavings(nation, quote.amount);
        creditFunds(quote.amount, 'financeIncome');
        break;
      }
      case 'delay':
        Object.assign(fiscal, { grace: quote.grace, maturity: quote.maturity });
        nation.credit = Math.max(8, nation.credit - quote.creditLoss);
        break;
      case 'negotiate':
        Object.assign(fiscal, { stage: 'negotiation', since: date, negotiateAt: quote.review });
        break;
      case 'restructure':
        Object.assign(fiscal, { stage: 'recovery', since: date, lastAccord: date, negotiateAt: null, stable: 0, stressed: 0,
          grace: quote.grace, maturity: quote.maturity, coupons: quote.coupon, restructurings: fiscal.restructurings + 1 });
        for (const loan of fiscal.foreign) {
          loan.principal += fiscal.arrears['foreign:' + loan.lender] ?? 0;
          loan.maturity = Math.max(loan.maturity, date + 365 * 3);
        }
        for (const [key, due] of Object.entries(fiscal.arrears)) {
          if (key.startsWith('foreign:') && !fiscal.foreign.some(loan => loan.lender === key.slice(8))) {
            fiscal.foreign.push({ lender: key.slice(8), principal: due, coupon: quote.coupon, maturity: date + 365 * 3 });
          }
        }
        nation.debt += quote.capitalized;
        fiscal.arrears = {};
        break;
    }
  }
  world.economy.revision++;
  const detail = worldCountryName(world, actor) + 'が' + title + (quote.amount ? '（' + quote.amount.toLocaleString('ja-JP') + 'リーヴル）' : '') + '。';
  worldDecision(world, order.action === 'restructure' ? 'debt-accord' : 'fiscal-policy', [actor], detail);
  return { title, detail };
}

export function publicFinanceView(world, country, budget = world.nations.states[country].budget, detailed = false) {
  const nation = world.nations.states[country];
  const { fiscal, account } = nation;
  const income = budget?.revenue ?? 0;
  const residents = account.civilianPopulation + nation.soldiers;
  const output = budget?.output ?? 0;
  const annual = Math.max(0, (budget?.tax ?? 0) + (budget?.buildingRevenue ?? 0)) * 365;
  const result = { stage: fiscal.stage, since: fiscal.since, debt: nation.debt, arrears: fiscalSum(fiscal.arrears), currency: nation.currency,
    arrearsByCategory: fiscal.arrears, budgets: fiscal.budgets, effectiveBudgets: Object.fromEntries(fiscalHeadings.map(key => [key, Math.round(cabinetBudgetRate(nation, key))])), notes: fiscal.notes, defaults: nation.defaults,
    restructurings: fiscal.restructurings, trade: (budget?.exports ?? 0) - (budget?.imports ?? 0),
    credit: nation.credit, gdp: output, outputPerPerson: residents ? output * 365 / residents : 0,
    revenue: income, annualCoreRevenue: annual, spending: budget?.spending ?? 0,
    net: budget?.net ?? 0, debtRatio: annual ? nation.debt / annual : null, interestBurden: income ? budget.interest / income : null,
    domestic: nation.debt - fiscalForeignPrincipal(fiscal), domesticCoupon: fiscal.coupons,
    maturity: fiscal.maturity, foreign: fiscal.foreign.map(loan => ({ ...loan, name: worldCountryName(world, loan.lender) })),
    grace: fiscal.grace, landSales: fiscal.landSales, churchAssets: fiscal.churchAssets,
    unemployment: account.civilianWorkers ? (nation.industry?.unemployment ?? 0) / account.civilianWorkers : 0,
    privateInvestments: nation.privateInvestments ?? 0, life: budget?.life ?? null, price: nation.market.food,
    appropriations: budget?.appropriations ?? {}, settled: budget?.settled ?? {},
    revenues: budget?.revenues ?? {}, funding: { debt: budget?.bondProceeds ?? 0, paper: budget?.paperIssued ?? 0,
      arrearsPaid: budget?.arrearsPaid ?? 0, principal: budget?.principalPaid ?? 0 },
  };
  if (detailed) {
    const groups = Object.fromEntries(world.industryRules.occupations.map(row => [row.id, { name: row.name, residents: 0, living: 0 }]));
    for (const area of world.territory) {
      if (area.ownerId !== country) continue;
      for (const pop of world.population.provinces[area.id].cohorts) {
        const row = groups[pop.id];
        row.residents += pop.size;
        row.living += (pop.living ?? budget?.life ?? 75) * pop.size;
      }
    }
    result.groups = Object.values(groups).filter(row => row.residents).map(row => ({ ...row, living: Math.round(row.living / row.residents) }));
    const byIndustry = new Map();
    for (const site of nation.industry?.sites ?? []) {
      const value = Object.entries(site.outputs).reduce((sum, [id, qty]) =>
        sum + qty * world.industryRules.goods[id].price * (nation.market[id] ?? 100) / 100, 0);
      byIndustry.set(site.name, (byIndustry.get(site.name) ?? 0) + value);
    }
    result.production = [...byIndustry].map(([name, value]) => ({ name, value: Math.round(value) }));
  }
  return result;
}

function redirectFiscalClaim(nation, former, successor, debtor) {
  const fiscal = nation.fiscal;
  const claim = fiscal.foreign.find(row => row.lender === former);
  const key = 'foreign:' + former;
  const unpaid = fiscal.arrears[key] ?? 0;
  if (claim) {
    fiscal.foreign = fiscal.foreign.filter(row => row !== claim);
    const other = fiscal.foreign.find(row => row.lender === successor);
    if (debtor === successor) nation.debt -= claim.principal;
    else if (other) {
      other.coupon = Math.round((other.coupon * other.principal + claim.coupon * claim.principal) /
        (other.principal + claim.principal));
      other.principal += claim.principal;
      other.maturity = Math.max(other.maturity, claim.maturity);
    } else fiscal.foreign.push({ ...claim, lender: successor });
  }
  if (unpaid && debtor !== successor) {
    const destination = 'foreign:' + successor;
    fiscal.arrears[destination] = (fiscal.arrears[destination] ?? 0) + unpaid;
  }
  delete fiscal.arrears[key];
}

export function mergeFiscalObligations(world, former, successor) {
  const states = world.nations.states;
  const from = states[former], to = states[successor];
  if (from === to) return;
  redirectFiscalClaim(from, successor, successor, successor);
  for (const [id, state] of Object.entries(states)) {
    if (id !== former) redirectFiscalClaim(state, former, successor, id);
  }
  for (const claim of from.fiscal.foreign) {
    const existing = to.fiscal.foreign.find(row => row.lender === claim.lender);
    if (!existing) to.fiscal.foreign.push(claim);
    else {
      existing.coupon = Math.round((existing.coupon * existing.principal + claim.coupon * claim.principal) /
        (existing.principal + claim.principal));
      existing.principal += claim.principal;
      existing.maturity = Math.max(existing.maturity, claim.maturity);
    }
  }
  for (const [key, balance] of Object.entries(from.fiscal.arrears)) {
    to.fiscal.arrears[key] = (to.fiscal.arrears[key] ?? 0) + balance;
  }
  to.debt += from.debt;
  from.debt = 0;
  for (const key of ['landSales', 'churchAssets', 'notes']) {
    to.fiscal[key] += from.fiscal[key];
    from.fiscal[key] = 0;
  }
  from.fiscal.arrears = {};
  from.fiscal.foreign = [];
}
