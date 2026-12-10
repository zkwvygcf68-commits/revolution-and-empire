import { HOUR_MS } from './world.js';
import { issueMarch, previewMarch, supplyAt } from './military.js';
import { landArmyStats, landDailyDemand, landTransportCapacity } from './landforces.js';
import { cancelTransport, issueTransport, previewTransport } from './maritime.js';
import { areAllied, areHostile, worldDecision } from './relations.js';

const operationalStatuses = ['staging', 'marching', 'blocked', 'holding'];
export const operationKinds = {
  march: '集結・進軍', offensive: '段階攻勢', defence: '防衛線', siege: '要塞攻略',
  withdrawal: '戦略的撤退', relief: '増援・補給拠点の確保', landing: '上陸作戦',
};
const routeWeight = { food: 1, fodder: 1, equipment: 8, ammunition: 4 };

function membersFor(world, countryId, command) {
  const corps = world.land.corps[command.corpsId];
  if (command.corpsId) return corps?.countryId === countryId ?
    [...world.military.troops.values()].filter(army => army.soldiers && army.land?.corpsId === corps.id).map(army => army.id) : [];
  return Array.isArray(command.armyIds) ? [...new Set(command.armyIds)] : [];
}

function operationForecast(world, countryId, armies, destinationId, stagingId, kind, fleetId) {
  let hours = 0;
  let demand = 0;
  let stores = 0;
  let capacity = Infinity;
  const aidRoutes = new Map();
  const military = world.military;
  for (const army of armies) {
    const begin = stagingId ?? army.provinceId;
    const first = army.provinceId === begin ? { hours: 0 } : previewMarch(world, army.id, begin, HOUR_MS);
    if (first.error) return { error: army.name + '。' + first.error };
    const staged = { ...army, provinceId: begin, order: null };
    const last = begin === destinationId ? { hours: 0 } : kind === 'landing' ?
      previewTransport(world, { fleetId, armyId: army.id, portId: destinationId }, countryId, staged) :
      previewMarch(world, army.id, destinationId, HOUR_MS, staged);
    if (last.error) return { error: army.name + '。' + last.error };
    hours = Math.max(hours, first.hours + (last.hours ?? last.remaining));
    const daily = landDailyDemand({ ...army, order: true }, landArmyStats(world, army));
    const freight = Object.entries(daily).reduce((sum, [good, value]) => sum + value * routeWeight[good], 0);
    demand += freight;
    stores += Math.min(...Object.entries(daily).map(([good, value]) => (army.land.stocks[good] ?? 0) / Math.max(1, value))) * freight;
    const route = supplyAt(world, { ...staged, provinceId: destinationId }, true);
    const caps = landTransportCapacity(world, route);
    if (!caps.length) capacity = 0;
    for (const [key, maximum] of caps) {
      const shared = aidRoutes.get(key) ?? { total: 0, cap: maximum };
      shared.total += freight;
      shared.cap = Math.min(shared.cap, maximum);
      aidRoutes.set(key, shared);
    }
  }
  const transitDays = Math.ceil(hours / 24);
  const soldiers = armies.reduce((sum, army) => sum + army.soldiers, 0);
  const account = world.nations?.states[countryId];
  const replenishment = account ? Math.min(
    Math.max(0, (account.distribution?.civilianFoodShortage ?? 0) > 0 ? .5 : 1),
    account.distribution?.equipmentRate ?? 1, account.distribution?.foodRate ?? 1) : 1;
  for (const { cap, total } of aidRoutes.values()) {
    capacity = Math.min(capacity, demand * cap / total * replenishment);
  }
  capacity = Math.floor(Math.min(demand, capacity));
  const reserveDays = Math.floor(stores / Math.max(1, demand) * 10) / 10;
  const projectedExpense = Math.ceil(soldiers * .165 * (transitDays + 3));
  const scoutingFleet = kind === 'landing' && world.maritime.fleets.find(row => row.id === fleetId && row.countryId === countryId);
  const visible = armies.some(army => army.provinceId === destinationId ||
    military.neighbors.get(army.provinceId).some(row => row.to === destinationId)) ||
    scoutingFleet && world.maritime.zones.get(scoutingFleet.zone).ports.includes(destinationId);
  const hostile = visible ? [...military.troops.values()].filter(army => army.provinceId === destinationId &&
    areHostile(military, countryId, army.countryId)).reduce((sum, army) => sum + army.soldiers, 0) : null;
  const fort = world.land.forts[destinationId] ?? 0;
  const warnings = [];
  if (capacity < demand * .65) warnings.push('到着後の道路・倉庫・備蓄では日次需要の65％に届きません。');
  if (hostile === null) warnings.push('目標の敵兵力は未確認です。');
  else if (hostile > soldiers) warnings.push('目標の確認済み敵兵力が参加兵力を上回ります。');
  if (account && account.account.treasury < projectedExpense) warnings.push('見込維持費に対し国庫が不足しています。');
  const offensive = ['offensive', 'siege', 'landing'].includes(kind);
  const forwardDays = kind === 'landing' ? transitDays + 1 : Math.min(4, transitDays + (kind === 'siege' ? 2 : 1));
  const error = offensive && account?.account.treasury < projectedExpense * .45 ? '作戦の維持費を賄えません。' :
    offensive && capacity < demand * .27 && reserveDays < forwardDays ? '補給路または作戦中の携行物資が不足しています。' : null;
  return { hours, soldiers, demand, capacity, reserveDays, projectedExpense, hostile, fort, warnings, ...(error ? { error } : {}) };
}

export function quoteOperation(world, countryId, command) {
  if (!world.land || world.time.ended) return { error: '作戦を実行できるシナリオを選んでください。' };
  const kind = command.kind ?? 'march';
  if (!Object.hasOwn(operationKinds, kind)) return { error: '作戦の種類を選んでください。' };
  const armyIds = membersFor(world, countryId, command);
  if (!armyIds.length || armyIds.length > 12 || (kind === 'landing' && armyIds.length !== 1)) {
    return { error: kind === 'landing' ? '上陸は艦隊1隊と自国軍1軍を選んでください。' : '作戦に参加する自国軍を1〜12軍選んでください。' };
  }
  const armies = armyIds.map(id => world.military.troops.get(id));
  if (armies.some(army => army?.countryId !== countryId || !army.soldiers || army.order || army.battleId || army.embarked)) {
    return { error: '駐留中の自国軍を選んでください。' };
  }
  if (Object.values(world.land.orders).some(row => operationalStatuses.includes(row.status) &&
      row.armyIds.some(id => armyIds.includes(id)))) return { error: '進行中の作戦に参加している軍は選べません。' };
  const { destinationId, fleetId } = command;
  const stagingId = command.stagingId || null;
  const destination = world.military.territory.get(destinationId);
  if (!destination ||
      (stagingId && (stagingId === destinationId || world.military.territory.get(stagingId)?.controllerId !== countryId))) {
    return { error: '自軍の集結地と、別の作戦目標を指定してください。' };
  }
  if (['defence', 'withdrawal', 'relief'].includes(kind) &&
      !areAllied(world.military, countryId, destination.controllerId)) return { error: 'この作戦は自国または同盟国支配地を指定してください。' };
  if (['offensive', 'siege'].includes(kind) && !areHostile(world.military, countryId, destination.controllerId)) {
    return { error: '攻勢・攻略の目標は交戦相手が支配する地点に限ります。' };
  }
  if (kind === 'siege' && !world.land.forts[destinationId]) return { error: '攻略する要塞を選んでください。' };
  return { kind, armyIds, stagingId, destinationId, fleetId: kind === 'landing' ? fleetId : null,
    ...operationForecast(world, countryId, armies, destinationId, stagingId, kind, fleetId) };
}

export function recordFieldActivity(world, country, key, amount = 1) {
  const tally = world.land.strategy.activity[country] ??= {};
  tally[key] = (tally[key] ?? 0) + amount;
}

function endOperation(world, operation, status, reason) {
  operation.status = status;
  operation.reason = reason;
  operation.endedAt = world.time.timestamp;
  recordFieldActivity(world, operation.countryId, operation.kind + ':' + status);
}

export function commandOperation(world, countryId, command) {
  if (!world.land || world.time.ended) return { error: '作戦を実行できるシナリオを選んでください。' };
  if (command.action === 'cancel-operation') {
    const operation = world.land.orders[command.operationId];
    if (!operation || operation.countryId !== countryId || !operationalStatuses.includes(operation.status)) return { error: '進行中の作戦を選んでください。' };
    for (const id of operation.armyIds) {
      const army = world.military.troops.get(id);
      if (army?.order?.operationId === operation.id) army.order = null;
      if (army?.embarked && army.embarked === operation.fleetId) {
        const result = cancelTransport(world, operation.fleetId, countryId);
        if (result.error) return result;
      }
    }
    endOperation(world, operation, 'cancelled', '司令部が作戦を中止しました。');
    return { title: '作戦を中止しました。' };
  }
  if (command.action !== 'launch-operation') return { error: '作戦の命令が無効です。' };
  const forecast = quoteOperation(world, countryId, command);
  if (forecast.error) return forecast;
  const { kind, armyIds, stagingId, destinationId, fleetId, ...estimate } = forecast;
  const id = world.land.nextOrder++;
  const phase = stagingId ? 'staging' : 'marching';
  const operation = { id, kind, countryId, armyIds, stagingId, destinationId, fleetId, estimate,
    createdAt: world.time.timestamp, status: phase, phase, reason: '' };
  world.land.orders[id] = operation;
  recordFieldActivity(world, countryId, kind + ':launched');
  if (kind !== 'march') worldDecision(world, 'field-operation', [countryId],
    operationKinds[kind] + ' · ' + world.military.provinces.get(destinationId).name + ' · ' + estimate.soldiers + '人。');
  advanceLandOperation(world, operation);
  return { title: '作戦を開始しました。', operationId: id };
}

function advanceLandOperation(world, operation) {
  const { countryId, destinationId, kind = 'march' } = operation;
  const armies = operation.armyIds.map(id => world.military.troops.get(id)).filter(army => army?.soldiers && army.countryId === countryId);
  if (!armies.length) {
    endOperation(world, operation, 'cancelled', '参加軍を喪失しました。');
    return;
  }
  if (kind !== 'march' && world.time.timestamp - operation.createdAt > (kind === 'siege' ? 100 : 50) * 24 * HOUR_MS &&
      armies.every(army => !army.battleId && !army.embarked && !army.order)) {
    endOperation(world, operation, 'cancelled', '状況が変わったため、期限後に部隊の割り当てを解除しました。');
    return;
  }
  let objective = operation.phase === 'staging' ? operation.stagingId : destinationId;
  const ready = id => armies.every(army => army.provinceId === id && !army.order && !army.battleId && !army.embarked);
  if (ready(objective)) {
    if (operation.phase === 'marching') {
      const takingFort = kind === 'siege' && areHostile(world.military, countryId, world.military.territory.get(objective).controllerId);
      const defending = kind === 'defence' && world.time.timestamp - (operation.reachedAt ??= world.time.timestamp) < 14 * 24 * HOUR_MS;
      if (takingFort || defending) {
        operation.status = 'holding';
        operation.reason = takingFort ? '要塞の降伏まで包囲を継続。' : '到着後14日間、防衛地点を維持。';
      } else endOperation(world, operation, 'complete', '全参加軍が目標を達成しました。');
      return;
    }
    if (['offensive', 'siege', 'landing'].includes(kind)) {
      const forecast = operationForecast(world, countryId, armies, destinationId, null, kind, operation.fleetId);
      if (forecast.error) {
        operation.status = 'blocked';
        operation.reason = forecast.error;
        return;
      }
    }
    operation.phase = 'marching';
    objective = destinationId;
  }
  if (kind === 'landing' && armies.some(army => army.embarked === operation.fleetId)) {
    const fleet = world.maritime.fleets.find(row => row.id === operation.fleetId);
    operation.status = fleet?.order?.blocked ? 'blocked' : 'marching';
    operation.reason = fleet?.order?.blocked ?? '';
    return;
  }
  if (armies.some(army => army.battleId || army.embarked || (army.order && army.order.operationId !== operation.id))) {
    operation.status = 'blocked';
    operation.reason = '会戦、輸送、または個別命令の終了を待機しています。';
    return;
  }
  let problem = '';
  for (const army of armies) {
    if (army.order || army.provinceId === objective) continue;
    const landing = kind === 'landing' && operation.phase === 'marching';
    const result = landing ? issueTransport(world, { fleetId: operation.fleetId, armyId: army.id, portId: objective }, countryId) :
      issueMarch(world, army.id, objective, HOUR_MS);
    if (result.error) problem ||= army.name + '。' + result.error;
    else if (!landing) army.order.operationId = operation.id;
  }
  operation.status = problem ? 'blocked' : operation.phase;
  operation.reason = problem;
}

export function advanceLandOperations(world) {
  if (!world.land || world.time.ended || world.time.timestamp % (6 * HOUR_MS) !== 0) return;
  for (const operation of Object.values(world.land.orders)) {
    if (operation.status === 'blocked' && operation.kind && operation.kind !== 'march' &&
        world.time.timestamp % (24 * HOUR_MS) !== 0) continue;
    if (operationalStatuses.includes(operation.status)) advanceLandOperation(world, operation);
    else if (operation.kind && operation.kind !== 'march' && operation.endedAt + 180 * 24 * HOUR_MS < world.time.timestamp) {
      delete world.land.orders[operation.id];
    }
  }
}
