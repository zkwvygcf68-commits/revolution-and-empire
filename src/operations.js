import { HOUR_MS } from './world.js';
import { issueMarch, previewMarch } from './military.js';

const operationalStatuses = ['staging', 'marching', 'blocked'];

export function commandOperation(world, countryId, command) {
  if (!world.land || world.time.ended || countryId !== world.military.playerCountryId) {
    return { error: '作戦を実行できるシナリオを選んでください。' };
  }
  if (command.action === 'cancel-operation') {
    const operation = world.land.orders[command.operationId];
    if (!operation || operation.countryId !== countryId || !operationalStatuses.includes(operation.status)) return { error: '進行中の作戦を選んでください。' };
    for (const id of operation.armyIds) {
      const army = world.military.troops.get(id);
      if (army?.order?.operationId === operation.id) army.order = null;
    }
    operation.status = 'cancelled';
    return { title: '作戦を中止しました。' };
  }
  if (command.action !== 'launch-operation') return { error: '作戦の命令が無効です。' };
  const corps = world.land.corps[command.corpsId];
  const armyIds = corps?.countryId === countryId ?
    [...world.military.troops.values()].filter(army => army.soldiers && army.land?.corpsId === corps.id).map(army => army.id) :
    Array.isArray(command.armyIds) ? [...new Set(command.armyIds)] : [];
  if (!armyIds.length || armyIds.length > 12) return { error: '作戦に参加する自国軍を1〜12軍選んでください。' };
  const armies = armyIds.map(id => world.military.troops.get(id));
  if (armies.some(army => army?.countryId !== countryId || !army.soldiers || army.order || army.battleId || army.embarked)) {
    return { error: '駐留中の自国軍を選んでください。' };
  }
  if (Object.values(world.land.orders).some(row => operationalStatuses.includes(row.status) &&
      row.armyIds.some(id => armyIds.includes(id)))) return { error: '進行中の作戦に参加している軍は選べません。' };
  const stagingId = command.stagingId || null;
  const destinationId = command.destinationId;
  if (!world.military.provinces.has(destinationId) ||
      (stagingId && (stagingId === destinationId || world.military.territory.get(stagingId)?.controllerId !== countryId))) {
    return { error: '自軍の集結地と、別の作戦目標を指定してください。' };
  }
  const first = stagingId ?? destinationId;
  for (const army of armies) {
    if (army.provinceId === first) continue;
    const plan = previewMarch(world, army.id, first, HOUR_MS);
    if (plan.error) return { error: army.name + '。' + plan.error };
  }
  const id = world.land.nextOrder++;
  const operation = { id, countryId, armyIds, stagingId, destinationId, createdAt: world.time.timestamp,
    status: stagingId ? 'staging' : 'marching', phase: stagingId ? 'staging' : 'marching', reason: '' };
  world.land.orders[id] = operation;
  advanceLandOperation(world, operation);
  return { title: '作戦を開始しました。', operationId: id };
}

function advanceLandOperation(world, operation) {
  const armies = operation.armyIds.map(id => world.military.troops.get(id))
    .filter(army => army?.soldiers && army.countryId === operation.countryId);
  if (!armies.length) {
    operation.status = 'cancelled';
    operation.reason = '参加軍を喪失しました。';
    return;
  }
  let objective = operation.phase === 'staging' ? operation.stagingId : operation.destinationId;
  const ready = id => armies.every(army => army.provinceId === id && !army.order && !army.battleId && !army.embarked);
  if (ready(objective)) {
    if (operation.phase === 'marching') {
      operation.status = 'complete';
      operation.reason = '全参加軍が目標へ到着しました。';
      return;
    }
    operation.phase = 'marching';
    objective = operation.destinationId;
  }
  if (armies.some(army => army.battleId || army.embarked || (army.order && army.order.operationId !== operation.id))) {
    operation.status = 'blocked';
    operation.reason = '会戦、輸送、または個別命令の終了を待機しています。';
    return;
  }
  let problem = '';
  for (const army of armies) {
    if (army.order || army.provinceId === objective) continue;
    const result = issueMarch(world, army.id, objective, HOUR_MS);
    if (result.error) problem ||= army.name + '。' + result.error;
    else army.order.operationId = operation.id;
  }
  operation.status = problem ? 'blocked' : operation.phase;
  operation.reason = problem;
}

export function advanceLandOperations(world) {
  if (!world.land || world.time.ended || world.time.timestamp % (6 * HOUR_MS) !== 0) return;
  for (const operation of Object.values(world.land.orders)) {
    if (operationalStatuses.includes(operation.status)) advanceLandOperation(world, operation);
  }
}
