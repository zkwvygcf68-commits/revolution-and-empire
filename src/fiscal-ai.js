import { nationalPlan } from './national-ai.js';
import { fiscalMarketRoom, fiscalOrderQuote, fiscalPercent, publicFinanceProfile } from './finance.js';
import { developmentEffect } from './development.js';
import { aiControls, issueAiOrder } from './governance.js';
import { nationalWar } from './nations.js';
import { bilateral } from './relations.js';

export function planNationalFinance(world, actor) {
  const nation = world.nations.states[actor];
  const { fiscal, budget, account, government } = nation;
  if (!government.seat || !budget || world.military.rebelOwners?.has(actor) || actor === 'rev') return;
  const { arrearsEnd, net, tax, reserve, spending, interest, aidIn, financeIncome, life } = budget;
  const policy = nationalPlan(world, actor);
  const normalBudget = fiscalPercent(nation, 'works') > .5 || fiscalPercent(nation, 'court') > .5;
  const deficit = net < 0 && account.treasury < Math.max(reserve * .72, spending * 10);
  const cashMargin = fiscal.primaryBalance ?? net + interest - aidIn - financeIncome;
  const atWar = nationalWar(world, actor);
  const quote = order => fiscalOrderQuote(world, actor, order);
  const execute = (order, goal, candidates) => issueAiOrder(world, actor, order, {
    goal, choices: candidates, reason: `基礎収支 ${Math.round(cashMargin)}、国庫 ${account.treasury}、未払い ${arrearsEnd}、信用 ${Math.round(nation.credit)}。`,
    fallback: '契約・税収・準備資金を次回の定期評価で見直す。',
  });
  if (aiControls(world, actor, 'budget')) {
    if (normalBudget && deficit) execute({ type: 'budget-plan', action: 'emergency' }, '主要な行政を維持して資金流出を抑える', [
      { action: '緊急予算', score: Math.max(0, -net) }, { action: '通常予算', score: 0 },
    ]);
    else if (!normalBudget && net > 0 && account.treasury > reserve * 1.8 && fiscal.stable >= 110 && nation.credit >= 50) {
      execute({ type: 'budget-plan', action: 'regular' }, '公共投資と軍備維持を再開する');
    } else if (policy && world.relations.day % 2 === 0) {
      const goals = { ...policy.policy.expenditure };
      if (policy.crises.food >= 53 && policy.crises.revolution >= 40) goals.relief = 125;
      if (policy.crises.blockade >= 40 && policy.goal === 'overseas') goals.navy = 125;
      if (account.treasury >= reserve * 4 && cashMargin > tax * .12 && !arrearsEnd) {
        Object.assign(goals, { works: 125, education: 125, ...(life < 75 ? { relief: 125 } : {}) });
      }
      for (const [category, rate] of Object.entries(goals)) {
        if (Math.round(fiscalPercent(nation, category) * 100) === rate) continue;
        const order = { type: 'budget-plan', action: 'set', category, rate };
        const projected = quote(order);
        if (projected.error || projected.spendingChange > 0 && (net - projected.spendingChange < tax * .02 ||
            account.treasury < spending * policy.policy.reserveDays)) continue;
        const result = execute(order, '年間計画と危機対策に合わせて歳出を調整', [
          { action: category + ' ' + rate + '%', score: net - projected.spendingChange },
          { action: '現行予算', score: net },
        ]);
        if (!result.error) break;
      }
    }
  }
  if (aiControls(world, actor, 'tax') && deficit) {
    const order = { type: 'fiscal-equity' };
    const assessment = quote(order);
    if (!assessment.error && (assessment.change > -net * .24 || nation.regime !== 'royal')) {
      execute(order, '免税の見直しで継続的な歳入を確保する');
    }
  }
  if (aiControls(world, actor, 'army') && deficit && !nationalWar(world, actor) &&
      !world.nationalContexts?.[actor]?.society.civilWar && !(actor === world.military.playerCountryId && world.society.civilWar) &&
      nation.soldiers > Math.max(1800, account.civilianPopulation * .065) && (arrearsEnd > tax || life < 66)) {
    const reserveArmy = [...world.military.troops.values()].filter(army => army.countryId === actor && army.soldiers &&
      nation.soldiers - army.soldiers >= Math.max(1200, account.civilianPopulation * .031))
      .sort((a, b) => b.soldiers - a.soldiers)
      .find(army => !quote({ type: 'fiscal-demobilize', armyId: army.id }).error);
    if (reserveArmy) execute({ type: 'fiscal-demobilize', armyId: reserveArmy.id }, '平時の軍事費を軽減して労働力を回復する');
  }
  if (!aiControls(world, actor, 'debt')) return;

  const plan = order => !quote({ type: 'fiscal-debt', ...order }).error;
  const candidates = [];
  const finance = action => ({ type: 'fiscal-debt', ...action });
  if (arrearsEnd && cashMargin > 0 && plan({ action: 'restructure' })) {
    return execute(finance({ action: 'restructure' }), '債権者との合意で返済期間を延ばし、未払いを債務へ統合する');
  }
  const amount = Math.min(500000, Math.round(Math.max(500, -net * 18, Math.min(arrearsEnd, tax * 12)) / 500) * 500);
  if (deficit || arrearsEnd > tax * 2) {
    const usableAssets = (nation.householdFunds + nation.businessFunds) * .32;
    for (const [action, book, score] of [['sell', fiscal.landSales, 36], ['church', fiscal.churchAssets, 32]]) {
      const proceeds = Math.floor(Math.min(book, usableAssets, amount) / 500) * 500;
      const order = { action, amount: proceeds };
      if (plan(order)) candidates.push({ ...order, score });
    }
    if (cashMargin >= 0 && plan({ action: 'domestic', amount })) candidates.push({ action: 'domestic', amount, score: 39 });
    for (const target of Object.keys(world.nations.profiles).filter(id => id !== actor &&
      ((world.military.alliances.get(actor)?.has(id)) || (bilateral(world, actor, id)?.opinion ?? 0) >= 24))) {
      const assistance = { action: 'support', target, amount: Math.floor(Math.min(amount, tax * 10) / 500) * 500 };
      if (plan(assistance)) candidates.push({ ...assistance, score: 43 });
      const foreign = { action: 'foreign', target, amount };
      if (cashMargin >= 0 && plan(foreign)) candidates.push({ ...foreign, score: 37 });
    }
    if (arrearsEnd && plan({ action: 'negotiate' })) candidates.push({ action: 'negotiate', score: cashMargin > 0 ? 48 : 18 });
    const notes = { action: 'notes', amount: Math.min(amount, Math.floor(tax * 8 / 500) * 500) };
    if (cashMargin >= -Math.max(50, tax * .05) && nation.currency > .78 && (policy?.crises.food ?? 0) < 66 && plan(notes)) {
      candidates.push({ ...notes, score: life < 65 ? 26 : 16 });
    }
    if (plan({ action: 'delay' })) candidates.push({ action: 'delay', score: 10 });
  } else if (atWar && nation.credit >= 62 && cashMargin > interest * 1.25 && account.treasury < reserve && !arrearsEnd) {
    const room = fiscalMarketRoom(nation, publicFinanceProfile(world, actor), tax, developmentEffect(world, actor, 'credit'));
    const warLoan = { action: 'domestic', amount: Math.floor(Math.min(reserve - account.treasury, tax * 8, room, 500000) / 500) * 500 };
    if (plan(warLoan)) candidates.push({ ...warLoan, score: 34 });
  } else if (fiscal.notes && net > 0 && account.treasury > reserve * 1.8) {
    const redeem = { action: 'redeem', amount: Math.floor(Math.min(account.treasury - reserve * 1.5, fiscal.notes, tax * 14, 500000) / 500) * 500 };
    if (plan(redeem)) candidates.push({ ...redeem, score: 30 });
  }
  candidates.sort((a, b) => b.score - a.score);
  for (const { score, ...order } of candidates) {
    const result = execute(finance(order), '資金繰りを改善し、債務と通貨の負担を抑える',
      candidates.map(row => ({ action: row.action, score: row.score })));
    if (!result.error) break;
  }
}
