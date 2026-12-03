export const HOUR_MS = 3_600_000;
export const TICK_MS = 1000;
export const SPEEDS = Object.freeze([1, 2, 4, 24, 240, 2400]);

function indexById(items) {
  const result = new Map(items.map(item => [item.id, item]));
  if (result.size !== items.length || result.has(undefined)) {
    throw new Error('地図データに無効または重複する ID があります。');
  }
  return result;
}

export function initializeWorld(data) {
  const provinces = indexById(data.provinces);
  const states = indexById(data.states);
  const countries = indexById(data.countries);
  const occupied = new Set();
  for (const state of states.values()) {
    for (const id of state.provinceIds) {
      if (occupied.has(id) || provinces.get(id)?.stateId !== state.id) {
        throw new Error('ステートとプロヴィンスの対応が一致しません。');
      }
      occupied.add(id);
    }
  }
  if (occupied.size !== provinces.size || !provinces.has(data.scenario.defaultProvinceId)) {
    throw new Error('所属先または初期選択先のプロヴィンスが見つかりません。');
  }
  const territory = data.provinces.map(({ id, ownerId, controllerId }) => {
    if (!countries.has(ownerId) || !countries.has(controllerId)) {
      throw new Error('所有国または支配国が見つかりません。');
    }
    return { id, ownerId, controllerId };
  });
  const seenLinks = new Set();
  for (const { fromId, toId, kind } of data.adjacencies) {
    const key = JSON.stringify([kind, ...[fromId, toId].sort()]);
    if (!provinces.has(fromId) || !provinces.has(toId) || fromId === toId ||
        !['land', 'sea'].includes(kind) || seenLinks.has(key)) {
      throw new Error('プロヴィンス接続データが無効です。');
    }
    if (kind === 'sea' && (!provinces.get(fromId).port || !provinces.get(toId).port)) {
      throw new Error('海路の両端には港が必要です。');
    }
    seenLinks.add(key);
  }
  const start = Date.parse(data.scenario.start);
  const end = Date.parse(data.scenario.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) ||
      start >= end || start % HOUR_MS || end % HOUR_MS) {
    throw new Error('シナリオの日時が無効です。');
  }

  const definitions = {
    ...data,
    provinces: data.provinces.map(({ ownerId, controllerId, ...definition }) => definition),
  };
  const time = { timestamp: start, paused: true, speed: 1, ended: false };
  return { definitions, territory, time, end };
}

export function advanceHour(world) {
  if (world.time.paused || world.time.ended) return false;
  world.time.timestamp += HOUR_MS;
  if (world.time.timestamp >= world.end) {
    world.time.ended = true;
    world.time.paused = true;
  }
  return true;
}
