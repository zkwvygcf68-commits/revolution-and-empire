import { commandDevelopment } from './development.js';
import { landArmyMix } from './landforces.js';
import { mobilizeNationalArmy, nationalAccount, nationalWar } from './nations.js';
import { transitionNationalPolitics } from './politics.js';
import { HOUR_MS } from './world.js';
import { applyRelationCommand, bilateral, worldCountryName, worldDecision } from './relations.js';
import { startConstruction } from './construction.js';
import { issueMarch } from './military.js';
import { applyNationalTradeOrder } from './maritime.js';
import { concludeCongress, joinWarConference } from './congress.js';

export function executeWorldOrder(world, actor, order) {
  const state = world.nations?.states[actor];
  if (!state || actor === world.military.internalEnemyId || world.time.ended) return { error: '国家はこの命令を実行できません。' };
  switch (order.type) {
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
    case 'build': {
      const result = startConstruction(world, order, actor);
      if (!result.error) worldDecision(world, 'construction', [actor], worldCountryName(world, actor) + 'が' + result.name + 'を着工。');
      return result;
    }
    case 'aid': {
      const recipient = world.nations.states[order.target];
      const account = nationalAccount(world, actor);
      const reserve = Math.max(50000, (state.budget?.spending ?? 0) * 32);
      if (!recipient || !bilateral(world, actor, order.target)?.alliance || !nationalWar(world, order.target) ||
          account.treasury < reserve + 1500 || recipient.fatigue < 16) return { error: '同盟支援を実行できません。' };
      account.treasury -= 1500;
      nationalAccount(world, order.target).treasury += 1500;
      state.transfers.aidOut = (state.transfers.aidOut ?? 0) + 1500;
      recipient.transfers.aidIn = (recipient.transfers.aidIn ?? 0) + 1500;
      worldDecision(world, 'aid', [actor, order.target], worldCountryName(world, actor) + 'が' + worldCountryName(world, order.target) + 'に戦費1,500を供与。');
      return {};
    }
    case 'reinforce': {
      const army = world.military.troops.get(order.armyId);
      if (actor === world.military.playerCountryId || army?.countryId !== actor || army.battleId || army.order ||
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
      if (actor === world.military.playerCountryId) transitionNationalPolitics(world, state.regime);
      worldDecision(world, 'constitutional-reform', [actor], worldCountryName(world, actor) + 'が長期の統治危機を受け憲政へ移行。');
      return {};
    }
    case 'fiscal-reform': {
      const political = actor === world.military.playerCountryId ? world.politics : state.government;
      if (!state.budget || state.budget.net >= 0 || state.taxReform >= 1.15 || !state.government.seat ||
          political.legitimacy < 53 || world.time.timestamp < (state.nextFiscalReform ?? -Infinity)) {
        return { error: '行政改革には赤字、政府所在地、正統性53以上が必要です。' };
      }
      state.taxReform = Math.min(1.15, state.taxReform + .075);
      political.legitimacy -= 8;
      state.nextFiscalReform = world.time.timestamp + 365 * 24 * HOUR_MS;
      const detail = worldCountryName(world, actor) + 'が赤字を受け徴税機構を改革。正統性 −8。';
      worldDecision(world, 'reform', [actor], detail);
      return { title: '徴税機構を改革', detail };
    }
    default:
      return { error: '命令の種類が無効です。' };
  }
}
