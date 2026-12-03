import { nationalAccount, transferNationalTrade } from './nations.js';
import { HOUR_MS } from './world.js';

const maritimeDay = time => Math.floor(time / (24 * HOUR_MS));
const nauticalTasks = { patrol: '哨戒', escort: '護衛', blockade: '封鎖' };
const maritimeGoods = { food: { name: '穀物', step: 5000, max: 80000 }, equipment: { name: '軍需品', step: 100, max: 3000 } };
const maritimeFailure = error => ({ error });
const hasPort = (world, id) => world.military.provinces.get(id)?.port;
const controlledBy = (world, id) => world.military.territory.get(id)?.controllerId;

export function setupMaritime(world, rules) {
  const zones = new Map(rules.zones.map(zone => [zone.id, zone]));
  if (rules.zones.some(zone => zone.ports.some(id => !hasPort(world, id))) ||
      rules.fleets.some(fleet => !zones.has(fleet.zone))) throw new Error('海域と港湾のデータが無効です。');
  world.maritime = {
    rules, zones, fleets: rules.fleets.map(fleet => ({ ...fleet, order: null, blockadePort: null })),
    contracts: [], embargoes: [], lastTrade: {}, events: [], day: maritimeDay(world.time.timestamp),
    historicWar: false, supplyCache: new Map(),
  };
}

function enemiesAtSea(world, a, b) {
  const { playerCountryId: player, enemies } = world.military;
  return a !== b && ((a === player && enemies.has(b)) || (b === player && enemies.has(a)));
}

function fleetsInZone(world, id) {
  return world.maritime.fleets.filter(fleet => fleet.zone === id && fleet.ships > 0 && !fleet.order);
}

const navalPower = fleet => fleet.mission === 'escort' ? fleet.ships * 1.25 : fleet.ships;

function zoneBalance(world, zoneId, countryId) {
  const fleets = fleetsInZone(world, zoneId);
  const own = fleets.reduce((strength, fleet) => strength + (fleet.countryId === countryId ? navalPower(fleet) : 0), 0);
  const enemy = fleets.reduce((strength, fleet) => strength + (enemiesAtSea(world, countryId, fleet.countryId) ? navalPower(fleet) : 0), 0);
  return { own, enemy, safe: !enemy || own > enemy };
}

function blockedPort(world, zone, port, traveler) {
  const controller = controlledBy(world, port);
  return fleetsInZone(world, zone).some(fleet => fleet.mission === 'blockade' && fleet.blockadePort === port &&
    enemiesAtSea(world, controller, fleet.countryId) && (!traveler || enemiesAtSea(world, traveler, fleet.countryId)) &&
    zoneBalance(world, zone, fleet.countryId).safe);
}

function zonesBetween(maritime, from, to) {
  const seen = new Set([from]);
  const queue = [[from, 0]];
  for (const [id, distance] of queue) {
    if (id === to) return distance;
    const zone = maritime.zones.get(id);
    for (const next of maritime.zones.values()) {
      if (seen.has(next.id) || !next.ports.some(port => zone.ports.includes(port))) continue;
      seen.add(next.id);
      queue.push([next.id, distance + 1]);
    }
  }
  return Infinity;
}

function navalEvent(world, title, detail) {
  const entry = { timestamp: world.time.timestamp, title, detail };
  world.maritime.events.unshift(entry);
  if (world.maritime.events.length > 18) world.maritime.events.pop();
  return entry;
}

const playerFleet = (world, id) => world.maritime?.fleets.find(row => row.id === id && row.countryId === world.military.playerCountryId);

export function issueFleetMission(world, { fleetId, zoneId, mission, portId }) {
  const maritime = world.maritime;
  const fleet = playerFleet(world, fleetId);
  const zone = maritime?.zones.get(zoneId);
  if (!fleet || !zone || world.time.ended || (!Object.hasOwn(nauticalTasks, mission) && mission !== 'refit')) {
    return maritimeFailure('艦隊・海域・任務を確認してください。');
  }
  if (fleet.order) return maritimeFailure('航行または輸送中の艦隊です。');
  if (mission === 'refit') {
    const harbor = zone.ports.find(id => controlledBy(world, id) === fleet.countryId && !blockedPort(world, zoneId, id));
    if (!harbor || zoneId !== fleet.zone) return maritimeFailure('艦隊がいる海域に封鎖されていない自国港が必要です。');
    if (fleet.ships > 33 || world.economy.account.treasury < 22500) return maritimeFailure('艦隊の上限または国庫を確認してください。');
    world.economy.account.treasury -= 22500;
    world.economy.revision++;
    fleet.order = { kind: 'refit', portId: harbor, remaining: 48 };
    maritime.supplyCache.clear();
    return navalEvent(world, fleet.name + 'の増強を開始', '22,500リーヴルを支払い、48時間で3隻を加えます。');
  }
  if (!fleet.ships) return maritimeFailure('この艦隊には任務に出せる艦船がありません。');
  if (mission === 'blockade' && (!zone.ports.includes(portId) || !enemiesAtSea(world, fleet.countryId, controlledBy(world, portId)))) {
    return maritimeFailure('この海域にある交戦国の港を選んでください。');
  }
  const legs = zonesBetween(maritime, fleet.zone, zoneId);
  if (!Number.isFinite(legs)) return maritimeFailure('この海域まで航路がありません。');
  if (legs) fleet.order = { kind: 'station', zoneId, mission, portId: portId ?? null, remaining: legs * 18 };
  else {
    fleet.mission = mission;
    fleet.blockadePort = mission === 'blockade' ? portId : null;
  }
  maritime.supplyCache.clear();
  return navalEvent(world, fleet.name + 'に' + nauticalTasks[mission] + 'を命令',
    legs ? zone.name + 'まで' + legs * 18 + '時間。' : zone.name + 'で任務を開始しました。');
}

function transportBlock(world, fleet, army, port, underway = false) {
  const zone = world.maritime.zones.get(fleet.zone);
  if (!zone.ports.includes(port) || port === army.provinceId) return '同じ海域にある別の港を選んでください。';
  const player = fleet.countryId;
  const owner = controlledBy(world, port);
  if (owner !== player && !enemiesAtSea(world, player, owner)) return '自国または交戦国の港に限り上陸できます。';
  const balance = zoneBalance(world, zone.id, player);
  const power = balance.own + (underway ? navalPower(fleet) : 0);
  if ((balance.enemy && power <= balance.enemy) || blockedPort(world, zone.id, army.provinceId, player) ||
      blockedPort(world, zone.id, port, player)) {
    return '敵の制海権または封鎖で輸送を停止。護衛・哨戒艦隊を増やしてください。';
  }
  return '';
}

export function issueTransport(world, { fleetId, armyId, portId }) {
  const player = world.military.playerCountryId;
  const fleet = playerFleet(world, fleetId);
  const army = world.military.troops.get(armyId);
  if (world.time.ended || !fleet?.ships || fleet.order || !army?.soldiers || army.countryId !== player ||
      army.order || army.battleId || army.embarked || controlledBy(world, army.provinceId) !== player ||
      !world.maritime.zones.get(fleet.zone).ports.includes(army.provinceId)) return maritimeFailure('同じ海域の自国港に駐留する部隊と、待機中の艦隊を選んでください。');
  if (army.soldiers > fleet.ships * 850) return maritimeFailure('艦隊の輸送定員を超えています。');
  const blocked = transportBlock(world, fleet, army, portId);
  if (blocked) return maritimeFailure(blocked);
  const remaining = fleet.zone === 'atlantic' ? 30 : 18;
  fleet.order = { kind: 'transport', armyId, portId, remaining, blocked: '' };
  army.embarked = fleet.id;
  world.maritime.supplyCache.clear();
  return navalEvent(world, army.name + 'が乗船', world.military.provinces.get(portId).name + 'まで' + remaining + '時間。');
}

export function cancelTransport(world, fleetId) {
  const fleet = playerFleet(world, fleetId);
  if (world.time.ended || fleet?.order?.kind !== 'transport') return maritimeFailure('輸送中の艦隊を選んでください。');
  const army = world.military.troops.get(fleet.order.armyId);
  if (controlledBy(world, army.provinceId) !== fleet.countryId ||
      blockedPort(world, fleet.zone, army.provinceId)) return maritimeFailure('出発港が占領または封鎖されています。');
  delete army.embarked;
  fleet.order = null;
  world.maritime.supplyCache.clear();
  return navalEvent(world, '海上輸送を中止', army.name + 'は出発港に戻りました。');
}

function advanceFleets(world) {
  const notes = [];
  for (const fleet of world.maritime.fleets) {
    const order = fleet.order;
    if (!order) continue;
    if (order.kind === 'refit') {
      order.blocked = controlledBy(world, order.portId) !== fleet.countryId || blockedPort(world, fleet.zone, order.portId)
        ? '造船港が占領または封鎖されています。' : '';
      if (order.blocked || --order.remaining > 0) continue;
      fleet.ships += 3;
      fleet.order = null;
      notes.push(navalEvent(world, fleet.name + 'の増強が完了', '艦船3隻が加わりました。'));
    } else if (order.kind === 'station') {
      if (--order.remaining > 0) continue;
      fleet.zone = order.zoneId;
      fleet.mission = order.mission;
      fleet.blockadePort = order.mission === 'blockade' ? order.portId : null;
      fleet.order = null;
      notes.push(navalEvent(world, fleet.name + 'が到着', world.maritime.zones.get(fleet.zone).name + 'で' + nauticalTasks[fleet.mission] + 'を開始。'));
    } else {
      const army = world.military.troops.get(order.armyId);
      order.blocked = transportBlock(world, fleet, army, order.portId, true);
      if (order.blocked || --order.remaining > 0) continue;
      army.provinceId = order.portId;
      delete army.embarked;
      army.lastEvent = '海上輸送で上陸しました。';
      fleet.order = null;
      notes.push(navalEvent(world, army.name + 'が上陸', world.military.provinces.get(army.provinceId).name));
    }
    world.maritime.supplyCache.clear();
  }
  return notes;
}

function tradeConnections(world) {
  const player = world.military.playerCountryId;
  const byCountry = new Map();
  const push = (countryId, route) => {
    if (countryId === player || countryId === world.military.internalEnemyId) return;
    if (!byCountry.has(countryId)) byCountry.set(countryId, []);
    byCountry.get(countryId).push(route);
  };
  for (const { kind, fromId, toId } of world.definitions.adjacencies) {
    if (kind !== 'land') continue;
    const a = world.military.territory.get(fromId), b = world.military.territory.get(toId);
    if (a.ownerId === player) push(b.ownerId, { from: b.id, to: a.id, mode: 'land' });
    if (b.ownerId === player) push(a.ownerId, { from: a.id, to: b.id, mode: 'land' });
  }
  for (const zone of world.maritime.zones.values()) {
    const ports = zone.ports.map(port => world.military.territory.get(port));
    for (const home of ports.filter(port => port.ownerId === player)) {
      for (const seller of ports) push(seller.ownerId, { from: seller.id, to: home.id, mode: 'sea', zone: zone.id });
    }
  }
  return byCountry;
}

function tradeRoute(world, countryId, routes) {
  const player = world.military.playerCountryId;
  if (enemiesAtSea(world, player, countryId)) return { reason: '交戦中のため交易を停止。' };
  if (world.maritime.embargoes.includes(countryId)) return { reason: '禁輸が有効なため交易を停止。' };
  if (world.strategy?.mode === 'historical' && world.time.timestamp >= Date.parse('1806-11-21') &&
      countryId === 'fr' && player === 'gb') return { reason: 'フランスの対英禁輸（大陸封鎖令）。' };
  let reason = '国境または港が占領され、輸入できません。';
  for (const route of routes ?? []) {
    if (controlledBy(world, route.from) !== countryId || controlledBy(world, route.to) !== player) continue;
    if (route.mode === 'sea') {
      if (blockedPort(world, route.zone, route.from) || blockedPort(world, route.zone, route.to)) {
        reason = '港が封鎖され、船団が入港できません。';
        continue;
      }
      const balance = zoneBalance(world, route.zone, player);
      if (!balance.safe) {
        reason = '敵が制海権を持つため航路を停止。';
        continue;
      }
      const escort = fleetsInZone(world, route.zone).some(fleet => fleet.countryId === player && fleet.mission === 'escort');
      return { route, reason: escort ? '護衛船団のある海路。' : '開かれた海路。', freight: escort ? 1.08 : 1.16 };
    }
    return { route, reason: '陸路で輸入できます。', freight: 1 };
  }
  return { reason };
}

function tradeUnitPrice(world, country, good, freight) {
  const price = world.maritime.rules.markets[country]?.[good] ?? world.maritime.rules.defaults[good];
  const seller = world.nations?.states[country];
  return price * freight * (seller ? seller.market[good] / 100 / world.nations.states[world.military.playerCountryId].currency : 1);
}

export function commandTrade(world, { action, countryId, good, units }) {
  const maritime = world.maritime;
  const existing = maritime?.contracts.find(contract => contract.countryId === countryId && contract.good === good);
  if (!maritime || world.time.ended || (!existing && !tradeConnections(world).has(countryId))) return maritimeFailure('交易できる隣国を選んでください。');
  const partner = world.diplomacy.nations.get(countryId).name;
  if (action === 'embargo') {
    const ending = maritime.embargoes.includes(countryId);
    maritime.embargoes = ending ? maritime.embargoes.filter(id => id !== countryId) : [...maritime.embargoes, countryId];
    return navalEvent(world, ending ? '禁輸を解除' : '禁輸を発令', partner);
  }
  const spec = Object.hasOwn(maritimeGoods, good) && maritimeGoods[good];
  if (!spec || !Number.isSafeInteger(units) || units < 0 || units > spec.max || units % spec.step) {
    return maritimeFailure('品目と一日あたりの数量を確認してください。');
  }
  const id = countryId + ':' + good;
  if (existing) maritime.contracts = maritime.contracts.filter(contract => contract.id !== id);
  if (units) maritime.contracts.push({ id, countryId, good, units });
  return navalEvent(world, spec.name + (units ? 'の輸入契約を設定' : 'の輸入契約を解除'),
    partner + '、日量 ' + units.toLocaleString('ja-JP') + '。');
}

function settleImports(world) {
  const maritime = world.maritime;
  const connections = tradeConnections(world);
  const account = world.economy.account;
  const received = {};
  for (const { id, countryId, good, units } of maritime.contracts) {
    const verdict = tradeRoute(world, countryId, connections.get(countryId));
    const cost = verdict.route ? Math.ceil(tradeUnitPrice(world, countryId, good, verdict.freight) * units) : 0;
    const hasStock = !world.nations || nationalAccount(world, countryId)[good] >= units;
    const paid = Boolean(verdict.route && cost <= account.treasury && hasStock);
    received[id] = { paid, reason: verdict.route && !paid ? (hasStock ? '国庫不足のため入荷しません。' : '輸出国の在庫が不足しています。') : verdict.reason,
      units: paid ? units : 0, cost: paid ? cost : 0 };
    if (!paid) continue;
    if (world.nations) transferNationalTrade(world, countryId, world.military.playerCountryId, good, units, cost);
    else {
      account.treasury -= cost;
      account[good] += units;
      const seller = world.diplomacy.nations.get(countryId);
      if (seller) seller.treasury += cost;
    }
    world.economy.revision++;
  }
  maritime.lastTrade = received;
}

function planForeignFleets(world) {
  const player = world.military.playerCountryId;
  for (const fleet of world.maritime.fleets) {
    if (fleet.countryId === player || fleet.order || !fleet.ships) continue;
    const atWar = enemiesAtSea(world, player, fleet.countryId);
    const zone = world.maritime.zones.get(fleet.zone);
    const target = zone.ports.find(port => controlledBy(world, port) === player);
    const balance = zoneBalance(world, fleet.zone, fleet.countryId);
    const solvent = (world.diplomacy.nations.get(fleet.countryId)?.treasury ?? 50000) > 15000;
    if (atWar && target && solvent && balance.own > balance.enemy * 1.35) {
      fleet.mission = 'blockade';
      fleet.blockadePort = target;
    } else {
      fleet.mission = atWar ? 'patrol' : 'escort';
      fleet.blockadePort = null;
    }
  }
}

function resolveNavalContact(world) {
  const player = world.military.playerCountryId;
  const notes = [];
  for (const zone of world.maritime.zones.values()) {
    const balance = zoneBalance(world, zone.id, player);
    if (!balance.own || !balance.enemy || balance.own === balance.enemy) continue;
    const casualty = fleetsInZone(world, zone.id).filter(fleet =>
      balance.own < balance.enemy ? fleet.countryId === player : enemiesAtSea(world, fleet.countryId, player))
      .sort((a, b) => b.ships - a.ships)[0];
    if (!casualty) continue;
    casualty.ships--;
    notes.push(navalEvent(world, zone.name + 'の海戦', casualty.name + 'が艦船1隻を失いました。'));
  }
  return notes;
}

export function advanceMaritime(world) {
  const maritime = world.maritime;
  if (!maritime) return [];
  const notes = advanceFleets(world);
  const day = maritimeDay(world.time.timestamp);
  if (day > maritime.day) {
    maritime.day = day;
    planForeignFleets(world);
    if (day % 3 === 0) notes.push(...resolveNavalContact(world));
    settleImports(world);
    maritime.supplyCache.clear();
  }
  return notes;
}

export function maritimeUpkeep(world, countryId = world.military.playerCountryId) {
  if (!world.maritime) return 0;
  return world.maritime.fleets.reduce((cost, fleet) =>
    cost + (fleet.countryId === countryId ? fleet.ships * 36 : 0), 0);
}

export function maritimeSupplyPorts(world, countryId) {
  if (!world.maritime || countryId === world.military.internalEnemyId) return [];
  const cache = world.maritime.supplyCache;
  const existing = cache.get(countryId);
  if (existing?.hour === world.time.timestamp) return existing.ports;
  const ports = new Set();
  for (const zone of world.maritime.zones.values()) {
    const balance = zoneBalance(world, zone.id, countryId);
    if (!balance.own || !balance.safe) continue;
    for (const port of zone.ports) {
      if (controlledBy(world, port) === countryId && !blockedPort(world, zone.id, port)) ports.add(port);
    }
  }
  const list = [...ports];
  cache.set(countryId, { hour: world.time.timestamp, ports: list });
  return list;
}

export function maritimeView(world) {
  if (!world.maritime) return undefined;
  const maritime = world.maritime;
  const player = world.military.playerCountryId;
  const countries = new Map(world.definitions.countries.map(row => [row.id, row.short]));
  const portName = id => world.military.provinces.get(id)?.name;
  const markets = [...tradeConnections(world)].map(([id, routes]) => {
    const verdict = tradeRoute(world, id, routes);
    const unitPrice = good => verdict.route
      ? tradeUnitPrice(world, id, good, verdict.freight) : null;
    const route = verdict.route;
    return { id, name: countries.get(id), embargo: maritime.embargoes.includes(id), atWar: enemiesAtSea(world, id, player),
      reason: verdict.reason, route: route ? portName(route.from) + ' → ' + portName(route.to) +
        '（' + (route.mode === 'land' ? '陸路' : maritime.zones.get(route.zone).name) + '）' : '',
      prices: { food: unitPrice('food'), equipment: unitPrice('equipment') } };
  });
  const fleets = maritime.fleets.filter(fleet => fleet.countryId === player);
  const armies = [...world.military.troops.values()].filter(army => army.countryId === player && army.soldiers &&
    !army.battleId && !army.embarked && !army.order && hasPort(world, army.provinceId))
    .map(army => ({ id: army.id, name: army.name, provinceId: army.provinceId, portName: portName(army.provinceId), soldiers: army.soldiers }));
  return { player, markets, fleets, armies, goods: maritimeGoods, tasks: nauticalTasks, events: maritime.events,
    zones: [...maritime.zones.values()].map(zone => ({ id: zone.id, name: zone.name, ...zoneBalance(world, zone.id, player),
      strongest: [...fleetsInZone(world, zone.id).reduce((shares, fleet) => shares.set(fleet.countryId,
        (shares.get(fleet.countryId) ?? 0) + navalPower(fleet)), new Map())].sort((a, b) => b[1] - a[1])
        .map(([id, strength]) => ({ name: countries.get(id), strength })),
      ports: zone.ports.map(id => ({ id, name: portName(id), controller: controlledBy(world, id),
        hostile: enemiesAtSea(world, player, controlledBy(world, id)), blocked: blockedPort(world, zone.id, id) })) })),
    contracts: maritime.contracts.map(contract => ({ ...contract, countryName: countries.get(contract.countryId), last: maritime.lastTrade[contract.id] })),
    treasury: world.economy.account.treasury, ended: world.time.ended,
  };
}
