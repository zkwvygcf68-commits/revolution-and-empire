import { commandNationalFocus, quoteNationalFocus } from './focus-campaigns.js';
import { commandStatuteOrder, quoteStatuteOrder } from './statutes.js';
import { commandRealmCouncil, quoteRealmCouncil } from './realm-councils.js';
import { hasWestminster, activeWestminsterGrant, spendWestminsterGrant } from './westminster.js';
import { enactCabinetPolicy, quoteCabinetPolicy } from './cabinet-policy.js';
import { commandPersonalOrder, quotePersonalOrder } from './people.js';
import { commandOperation, quoteOperation } from './operations.js';
import { commandStateFormation, quoteStateFormation } from './state-formation.js';
import { commandStatehood, quoteStatehood } from './statehood.js';
import { executeFiscalPolicy, fiscalOrderQuote, fiscalPercent } from './finance.js';
import { withNationalContext } from './national-contexts.js';
import { orderNationalHistoryChoice, quoteHistoricalOrder } from './history.js';
import { commandInstitution, quoteInstitutionLaw } from './institutions.js';
import { enactSocialPolicy, quoteRevolutionAccord, quoteSocialPolicy, settleRevolutionAccord } from './society.js';
import { issueFormation, previewFormation } from './formation.js';
import { commandDevelopment, quoteDevelopmentOrder } from './development.js';
import { landArmyMix } from './landforces.js';
import { mobilizeNationalArmy, nationalAccount, nationalWar } from './nations.js';
import { transitionNationalPolitics } from './politics.js';
import { HOUR_MS } from './world.js';
import { applyRelationCommand, bilateral, worldCountryName, worldDecision } from './relations.js';
import { quoteNationalConstruction, startConstruction } from './construction.js';
import { issueMarch, orderFieldRetreat } from './military.js';
import { applyNationalTradeOrder, estimateNationalTrade, issueFleetMission, maritimeColonyCommand, maritimeYardCommand, quoteGrainAid, sendGrainAid } from './maritime.js';
import { concludeCongress, joinWarConference } from './congress.js';
import { diplomaticAccord, signContainmentCharter } from './diplomatic-accords.js';

export function canSendNationalAid(world, actor, target) {
  const sender = world.nations.states[actor];
  const recipient = world.nations.states[target];
  const reserve = Math.max(50000, (sender.budget?.spending ?? 0) * 32);
  if (hasWestminster(world,actor) && (activeWestminsterGrant(world,actor,'subsidy')?.remaining ?? 0) <
      Math.round(1500 * fiscalPercent(sender, 'aid'))) return false;
  return Boolean(recipient && bilateral(world, actor, target)?.alliance && nationalWar(world, target) &&
    nationalAccount(world, actor).treasury >= reserve + Math.round(1500 * fiscalPercent(sender, 'aid')) && recipient.fatigue >= 16);
}

export function fiscalReformEligible(world, actor) {
  const state = world.nations.states[actor];
  const political = world.nationalContexts?.[actor]?.politics ?? (actor === world.military.playerCountryId ? world.politics : state.government);
  return Boolean(state.budget && state.budget.net < 0 && state.taxReform < 1.15 && state.government.seat &&
    political.legitimacy >= 53 && world.time.timestamp >= (state.nextFiscalReform ?? -Infinity));
}

export function executeWorldOrder(world, actor, order) {
  const state = world.nations?.states[actor];
  if (!state || (world.governance?.shared ? world.military.rebelOwners?.has(actor) : actor === world.military.internalEnemyId) || world.time.ended) return { error: '国家はこの命令を実行できません。' };
  switch (order.type) {
    case 'national-focus': return commandNationalFocus(world, actor, order);
    case 'realm-politics': return commandRealmCouncil(world, actor, order);
    case 'cabinet-policy': return enactCabinetPolicy(world, actor, order.axis, order.choice, true, order.emergency);
    case 'personal-order':
    case 'dynastic-order':
    case 'promotion-order':
    case 'admiral-order':
      return commandPersonalOrder(world, actor, order);
    case 'statehood':
      return order.formation ? commandStateFormation(world, actor, order) : commandStatehood(world, actor, order);
    case 'land-operation':
      return commandOperation(world, actor, order);
    case 'grain-aid':
      return sendGrainAid(world, actor, order.target);
    case 'colonial-policy':
      if (!['autonomy', 'abolish'].includes(order.action)) return { error: 'この海外領政策は委任できません。' };
      return withNationalContext(world, actor, () => maritimeColonyCommand(world, order));
    case 'history-choice':
      return orderNationalHistoryChoice(world, actor, order);
    case 'institution':
      return withNationalContext(world, actor, () => world.governance?.shared && order.action !== 'appoint' ?
        commandStatuteOrder(world, actor, { ...order, action: order.action === 'enact' ? 'file' : order.action }) :
        commandInstitution(world, actor, order));
    case 'revolution-accord':
      return withNationalContext(world, actor, () => settleRevolutionAccord(world, order.action));
    case 'social-policy':
      return withNationalContext(world, actor, () => enactSocialPolicy(world, order));
    case 'budget-plan':
    case 'fiscal-debt':
    case 'fiscal-equity':
    case 'fiscal-demobilize':
      return executeFiscalPolicy(world, actor, order);
    case 'budget-policy':
      if (!['regular', 'retrenchment'].includes(order.policy)) return { error: '緊急予算を変更できません。' };
      return executeFiscalPolicy(world, actor, { type: 'budget-plan', action: order.policy === 'retrenchment' ? 'emergency' : 'regular' });
    case 'debt-policy': {
      if (!world.governance?.shared || !state.government.seat || !Number.isSafeInteger(order.limit) || order.limit < 0 || order.limit > 120000) {
        return { error: '公債枠を設定できません。' };
      }
      state.aiBorrowingLimit = Math.floor(order.limit / 30);
      return { title: '30日間の公債方針を設定' };
    }
    case 'field-retreat':
      return orderFieldRetreat(world, actor, order);
    case 'raise':
      return withNationalContext(world, actor, () => issueFormation(world, { ...order, action: 'raise' }));
    case 'fleet-mission':
      return issueFleetMission(world, order, actor);
    case 'yard':
      return withNationalContext(world, actor, () => maritimeYardCommand(world, order));
    case 'strategy-development':
      return commandDevelopment(world, actor, order);
    case 'join-war': {
      const plan = joinWarConference(world, actor, order);
      if (plan.error) return plan;
      for (const target of plan.targets) applyRelationCommand(world, actor, { ...plan, target });
      return { title: '防衛側に参戦', detail: plan.reason };
    }
    case 'congress':
      return concludeCongress(world, actor, order);
    case 'non-aggression':
    case 'commercial-agreement':
      return diplomaticAccord(world, actor, order.target, order.type);
    case 'containment':
      return signContainmentCharter(world, actor, order.target, order.partner);
    case 'war':
    case 'peace':
    case 'alliance':
    case 'guarantee':
    case 'access':
    case 'dynasty':
    case 'improve':
      return applyRelationCommand(world, actor, order);
    case 'move': {
      const army = world.military.troops.get(order.armyId);
      if (army?.countryId !== actor) return { error: '自国軍を選んでください。' };
      return issueMarch(world, army.id, order.destinationId, HOUR_MS, order.group);
    }
    case 'trade':
      return applyNationalTradeOrder(world, actor, order);
    case 'build':
    case 'invest': {
      const result = withNationalContext(world, actor, () => startConstruction(world, order, actor, order.type === 'invest'));
      if (!result.error) worldDecision(world, 'construction', [actor], worldCountryName(world, actor) + 'が' + result.name + 'を着工。');
      return result;
    }
    case 'aid': {
      const recipient = world.nations.states[order.target];
      const account = nationalAccount(world, actor);
      if (!canSendNationalAid(world, actor, order.target)) return { error: '同盟支援を実行できません。' };
      const amount = Math.round(1500 * fiscalPercent(state, 'aid'));
      account.treasury -= amount;
      spendWestminsterGrant(world,actor,'subsidy',amount);
      nationalAccount(world, order.target).treasury += amount;
      state.transfers.aidOut = (state.transfers.aidOut ?? 0) + amount;
      recipient.transfers.aidIn = (recipient.transfers.aidIn ?? 0) + amount;
      worldDecision(world, 'aid', [actor, order.target], worldCountryName(world, actor) + 'が' + worldCountryName(world, order.target) + 'に戦費' + amount.toLocaleString('ja-JP') + 'を供与。');
      return {};
    }
    case 'reinforce': {
      const army = world.military.troops.get(order.armyId);
      if ((!world.governance?.shared && actor === world.military.playerCountryId) || army?.countryId !== actor || army.battleId || army.order ||
          world.military.territory.get(army.provinceId)?.controllerId !== actor ||
          army.soldiers >= army.authorizedStrength || state.credit < 35 || state.account.treasury < 16000) {
        return { error: '増援を受け入れられる状態ではありません。' };
      }
      const commissioned = mobilizeNationalArmy(world, actor, Math.min(550, army.authorizedStrength - army.soldiers));
      if (!commissioned) return { error: '動員資源が不足しています。' };
      landArmyMix(world, army, commissioned);
      army.soldiers += commissioned;
      army.lastEvent = '備蓄と国庫を使って増援を配属しました。';
      worldDecision(world, 'reinforcement', [actor], army.name + 'に' + commissioned + '人を配属。');
      return {};
    }
    case 'constitutional-reform': {
      if (state.regime !== 'royal' || !state.government.seat || (state.constitutionalCrisis ?? 0) < 168) {
        return { error: '憲政を改めるほどの長期危機に達していません。' };
      }
      state.regime = 'constitutional';
      state.government.legitimacy = Math.min(65, state.government.legitimacy + 21);
      state.constitutionalCrisis = 0;
      if (actor === world.military.playerCountryId || world.nationalContexts?.[actor]) {
        withNationalContext(world, actor, () => transitionNationalPolitics(world, state.regime));
      }
      worldDecision(world, 'constitutional-reform', [actor], worldCountryName(world, actor) + 'が長期の統治危機を受け憲政へ移行。');
      return {};
    }
    case 'fiscal-reform': {
      const political = world.nationalContexts?.[actor]?.politics ?? (actor === world.military.playerCountryId ? world.politics : state.government);
      if (!fiscalReformEligible(world, actor)) {
        return { error: '行政改革には赤字、政府所在地、正統性53以上が必要です。' };
      }
      state.taxReform = Math.min(1.15, state.taxReform + .075);
      political.legitimacy -= 8;
      if (world.governance?.shared) state.government.legitimacy = political.legitimacy;
      state.nextFiscalReform = world.time.timestamp + 365 * 24 * HOUR_MS;
      const detail = worldCountryName(world, actor) + 'が赤字を受け徴税機構を改革。正統性 −8。';
      worldDecision(world, 'reform', [actor], detail);
      return { title: '徴税機構を改革', detail };
    }
    default:
      return { error: '命令の種類が無効です。' };
  }
}

// Quotes are read-only. The same engine validates resource availability again at execution.
export function quoteWorldOrder(world, actor, order) {
  return withNationalContext(world, actor, () => {
    switch (order.type) {
      case 'national-focus': {
        const quote = quoteNationalFocus(world,actor,order,order.managed === true);
        return quote.error ? Infinity : quote.cost;
      }
      case 'realm-politics': {
        const quote=quoteRealmCouncil(world,actor,order);
        return quote.error ? Infinity : quote.cost;
      }
      case 'cabinet-policy': {
        const quote = quoteCabinetPolicy(world, actor, order.axis, order.choice, true, order.emergency);
        return quote.error ? Infinity : quote.requiredCash;
      }
      case 'personal-order':
      case 'dynastic-order':
      case 'promotion-order':
      case 'admiral-order':
        return quotePersonalOrder(world, actor, order).cost ?? Infinity;
      case 'strategy-development':
        return quoteDevelopmentOrder(world, actor, order);
      case 'statehood': {
        const quote = order.formation ? quoteStateFormation(world, actor, order) : quoteStatehood(world, actor, order);
        return quote.error ? Infinity : quote.cost;
      }
      case 'land-operation': {
        if (order.action === 'cancel-operation') return 0;
        const quote = quoteOperation(world, actor, order);
        return quote.error ? Infinity : quote.projectedExpense;
      }
      case 'aid': return Math.round(1500 * fiscalPercent(world.nations.states[actor], 'aid'));
      case 'budget-plan':
      case 'fiscal-equity':
      case 'fiscal-demobilize':
      case 'fiscal-debt': {
        const quote = fiscalOrderQuote(world, actor, order);
        if (quote.error) return Infinity;
        return Math.max(quote.cashCost, ['foreign', 'domestic', 'notes'].includes(order.action) ? quote.amount : 0);
      }
      case 'improve': return 12000;
      case 'debt-policy': return order.limit;
      case 'build':
      case 'invest': return quoteNationalConstruction(world, actor, order, order.type === 'invest')?.cost ?? Infinity;
      case 'grain-aid': return quoteGrainAid(world, actor, order.target).cost ?? Infinity;
      case 'colonial-policy': return order.action === 'abolish' ? 4500 : 0;
      case 'trade': return estimateNationalTrade(world, actor, order);
      case 'raise': return previewFormation(world, { ...order, action: 'raise' }).cashCost ?? Infinity;
      case 'reinforce': return Math.max(0, Math.min(550, (world.military.troops.get(order.armyId)?.authorizedStrength ?? 0) -
        (world.military.troops.get(order.armyId)?.soldiers ?? 0))) * 2;
      case 'yard': return maritimeYardCommand(world, { ...order, preview: true }).cash ?? Infinity;
      case 'revolution-accord': return quoteRevolutionAccord(world, order.action).cost ?? Infinity;
      case 'social-policy': return quoteSocialPolicy(world, order)?.cost ?? Infinity;
      case 'institution': {
        if (order.action === 'appoint') return 0;
        const quote = world.governance?.shared ? quoteStatuteOrder(world, actor, order) : quoteInstitutionLaw(world, actor, order.law);
        return quote.error ? Infinity : quote.cost;
      }
      case 'history-choice': return quoteHistoricalOrder(world, actor, order);
      case 'congress': return (order.clauses ?? []).reduce((total, row) =>
        total + (row.kind === 'indemnity' && row.from === actor ? row.amount : 0), 0);
      case 'peace': return Math.max(0, -(order.indemnity || 0));
      default: return 0;
    }
  });
}
