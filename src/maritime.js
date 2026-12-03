import { areHostile, worldDecision, worldCountryName } from './relations.js';
import { executeWorldOrder } from './world-orders.js';
import { nationalAccount, transferNationalTrade } from './nations.js';
import { HOUR_MS } from './world.js';
import { cabinetModifier } from './institutions.js';

const maritimeDay = time => Math.floor(time / (24 * HOUR_MS));
const nauticalTasks = { patrol: '哨戒', escort: '護衛', blockade: '封鎖' };
const maritimeGoods = { food: { name: '穀物', step: 5000, max: 80000 }, equipment: { name: '軍需品', step: 100, max: 3000 } };
const tradeGoods = world => world.industryRules?.goods ?? maritimeGoods;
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
  return areHostile(world.military, a, b);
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

function tradeConnections(world, player = world.military.playerCountryId) {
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

function tradeRoute(world, countryId, routes, player = world.military.playerCountryId) {
  if (enemiesAtSea(world, player, countryId)) return { reason: '交戦中のため交易を停止。' };
  const human = world.military.playerCountryId;
  const embargo = (player === human && world.maritime.embargoes.includes(countryId)) ||
    (world.relations && countryId === human && world.maritime.embargoes.includes(player));
  if (embargo) return { reason: '禁輸が有効なため交易を停止。' };
  if (world.strategy?.mode === 'historical' && world.time.timestamp >= Date.parse('1806-11-21') &&
      ((countryId === 'fr' && player === 'gb') || (world.relations && countryId === 'gb' && player === 'fr')) &&
      (!world.relations || world.nations.states.fr.regime === 'empire')) return { reason: 'フランスの対英禁輸（大陸封鎖令）。' };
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
    const edge = world.military.neighbors.get(route.from)?.find(link => link.to === route.to);
    const freight = world.industryRules && edge ? 1 + edge.distanceKm * .00012 +
      (edge.road === '幹線道路' ? 0 : edge.road === '地方道' ? .04 : .1) : 1;
    return { route, reason: '陸路で輸入できます。', freight };
  }
  return { reason };
}

function tradeUnitPrice(world, country, good, freight, buyer = world.military.playerCountryId) {
  const price = world.maritime.rules.markets[country]?.[good] ?? world.maritime.rules.defaults[good] ?? tradeGoods(world)[good].price;
  const seller = world.nations?.states[country];
  return price * freight * (seller ? seller.market[good] / 100 / world.nations.states[buyer].currency : 1);
}

export function commandTrade(world, command) {
  if (world.relations && command.action !== 'embargo') {
    return executeWorldOrder(world, world.military.playerCountryId, { ...command, type: 'trade', target: command.countryId });
  }
  return updateTradeContract(world, command, world.military.playerCountryId);
}

function updateTradeContract(world, { action, countryId, good, units }, actor) {
  const maritime = world.maritime;
  const player = world.military.playerCountryId;
  const national = actor !== player ? world.nations.states[actor] : null;
  const contracts = national ? national.contracts ?? [] : maritime?.contracts;
  const existing = contracts?.find(contract => contract.countryId === countryId && contract.good === good);
  if (!maritime || world.time.ended || (!existing && !tradeConnections(world, actor).has(countryId))) return maritimeFailure('交易できる隣国を選んでください。');
  const partner = worldCountryName(world, countryId);
  if (action === 'embargo') {
    const ending = maritime.embargoes.includes(countryId);
    maritime.embargoes = ending ? maritime.embargoes.filter(id => id !== countryId) : [...maritime.embargoes, countryId];
    return navalEvent(world, ending ? '禁輸を解除' : '禁輸を発令', partner);
  }
  const goods = tradeGoods(world);
  const spec = Object.hasOwn(goods, good) && goods[good];
  if (!spec || !Number.isSafeInteger(units) || units < 0 || units > spec.max || units % spec.step) {
    return maritimeFailure('品目と一日あたりの数量を確認してください。');
  }
  const id = countryId + ':' + good;
  const updated = contracts.filter(contract => contract.id !== id);
  if (units) updated.push({ id, countryId, good, units });
  if (national) {
    national.contracts = updated;
    return { title: spec.name + 'の輸入契約を設定' };
  }
  maritime.contracts = updated;
  return navalEvent(world, spec.name + (units ? 'の輸入契約を設定' : 'の輸入契約を解除'),
    partner + '、日量 ' + units.toLocaleString('ja-JP') + '。');
}

export function applyNationalTradeOrder(world, actor, order) {
  return updateTradeContract(world, { action: 'contract', countryId: order.target, good: order.good, units: order.units }, actor);
}

export function planNationalImports(world) {
  const player = world.military.playerCountryId;
  for (const [id, nation] of Object.entries(world.nations.states)) {
    if (id === player || id === world.military.internalEnemyId || !nation.budget || nation.government.administration <= 0) continue;
    const neighbors = tradeConnections(world, id);
    let budget = Math.min(nation.account.treasury * .025, nation.budget.revenue * (world.industryRules ? .22 : 1));
    for (const [good, spec] of Object.entries(tradeGoods(world))) {
      const ledger = nation.inventories[good];
      const previous = nation.contracts?.find(row => row.good === good);
      if (!ledger || ledger.end > ledger.demand * (good === 'food' ? 3 : 12) || nation.account.treasury < 24000 || nation.credit < 24) {
        if (previous) executeWorldOrder(world, id, { type: 'trade', target: previous.countryId, good, units: 0 });
        continue;
      }
      if (ledger.demand <= ledger.produced && ledger.end >= ledger.demand) {
        if (previous) executeWorldOrder(world, id, { type: 'trade', target: previous.countryId, good, units: 0 });
        continue;
      }
      const seller = [...neighbors].flatMap(([country, routes]) => {
        const sellerAccount = nationalAccount(world, country);
        const verdict = tradeRoute(world, country, routes, id);
        if (!verdict.route || sellerAccount[good] < spec.step * 2) return [];
        const reserve = world.nations.states[country].inventories[good]?.demand ?? 0;
        const price = tradeUnitPrice(world, country, good, verdict.freight, id);
        return [{ country, price, stock: sellerAccount[good] - reserve * 2 }];
      }).filter(candidate => candidate.stock >= spec.step).sort((a, b) => a.price - b.price)[0];
      if (!seller) continue;
      const limit = Math.min(spec.max, Math.max(spec.step, ledger.demand - ledger.produced), seller.stock,
        Math.min(budget, nation.budget.revenue * .2) / seller.price);
      const units = Math.floor(limit / spec.step) * spec.step;
      if (!units) {
        if (previous) executeWorldOrder(world, id, { type: 'trade', target: previous.countryId, good, units: 0 });
        continue;
      }
      budget -= units * seller.price;
      if (previous?.countryId === seller.country && previous.units === units) continue;
      if (previous) executeWorldOrder(world, id, { type: 'trade', target: previous.countryId, good, units: 0 });
      executeWorldOrder(world, id, { type: 'trade', target: seller.country, good, units });
    }
  }
}

function settleImports(world, buyer, contracts, previous) {
  if (!contracts.length) return {};
  const connections = tradeConnections(world, buyer);
  const account = world.nations ? nationalAccount(world, buyer) : world.economy.account;
  const received = {};
  for (const { id, countryId, good, units } of contracts) {
    const verdict = tradeRoute(world, countryId, connections.get(countryId), buyer);
    const cost = verdict.route ? Math.ceil(tradeUnitPrice(world, countryId, good, verdict.freight, buyer) * units) : 0;
    const hasStock = !world.nations || nationalAccount(world, countryId)[good] >= units;
    const paid = Boolean(verdict.route && cost <= account.treasury && hasStock);
    received[id] = { paid, reason: verdict.route && !paid ? (hasStock ? '国庫不足のため入荷しません。' : '輸出国の在庫が不足しています。') : verdict.reason,
      units: paid ? units : 0, cost: paid ? cost : 0 };
    if (!paid) continue;
    if (world.nations) transferNationalTrade(world, countryId, buyer, good, units, cost);
    else {
      account.treasury -= cost;
      account[good] += units;
      const seller = world.diplomacy.nations.get(countryId);
      if (seller) seller.treasury += cost;
    }
    const player = world.military.playerCountryId;
    if (buyer === player || countryId === player) world.economy.revision++;
    if (world.relations && !previous?.[id]?.paid) {
      worldDecision(world, 'trade', [buyer, countryId],
        worldCountryName(world, buyer) + 'が' + worldCountryName(world, countryId) +
        'から' + tradeGoods(world)[good].name + 'を輸入。日量 ' + units + '、費用 ' + cost + '。');
    }
  }
  return received;
}

function planForeignFleets(world) {
  const player = world.military.playerCountryId;
  for (const fleet of world.maritime.fleets) {
    if (fleet.countryId === player || fleet.order || !fleet.ships) continue;
    const atWar = world.relations ? world.military.hostilities.get(fleet.countryId)?.size : enemiesAtSea(world, player, fleet.countryId);
    const zone = world.maritime.zones.get(fleet.zone);
    const target = zone.ports.find(port => enemiesAtSea(world, fleet.countryId, controlledBy(world, port)));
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
  if (world.relations) {
    for (const zone of world.maritime.zones.values()) {
      const fleets = fleetsInZone(world, zone.id);
      const countries = [...new Set(fleets.map(row => row.countryId))].sort();
      for (const [index, a] of countries.entries()) {
        for (const b of countries.slice(index + 1)) {
          if (!areHostile(world.military, a, b)) continue;
          const power = country => fleets.filter(fleet => fleet.countryId === country).reduce((sum, fleet) => sum + navalPower(fleet), 0);
          const x = power(a), y = power(b);
          if (!x || !y || x === y) continue;
          const fleet = fleets.filter(row => row.countryId === (x < y ? a : b)).sort((first, second) => second.ships - first.ships)[0];
          fleet.ships--;
          const detail = zone.name + 'で' + fleet.name + 'が艦船1隻を失いました。';
          worldDecision(world, 'naval-battle', [a, b], detail);
          if ([a, b].includes(player)) notes.push(navalEvent(world, zone.name + 'の海戦', detail));
        }
      }
    }
    return notes;
  }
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
    const player = world.military.playerCountryId;
    maritime.lastTrade = settleImports(world, player, maritime.contracts, maritime.lastTrade);
    if (world.relations) {
      for (const [id, nation] of Object.entries(world.nations.states)) {
        if (id === player || !nation.contracts?.length) continue;
        nation.lastTrade = settleImports(world, id, nation.contracts, nation.lastTrade);
      }
    }
    maritime.supplyCache.clear();
  }
  return notes;
}

export function maritimeUpkeep(world, countryId = world.military.playerCountryId) {
  if (!world.maritime) return 0;
  const base = world.maritime.fleets.reduce((cost, fleet) =>
    cost + (fleet.countryId === countryId ? fleet.ships * 36 : 0), 0);
  return Math.round(base * (1 - .015 * cabinetModifier(world, countryId, 'navy')));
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
      prices: Object.fromEntries(Object.keys(tradeGoods(world)).map(good => [good, unitPrice(good)])) };
  });
  const fleets = maritime.fleets.filter(fleet => fleet.countryId === player);
  const armies = [...world.military.troops.values()].filter(army => army.countryId === player && army.soldiers &&
    !army.battleId && !army.embarked && !army.order && hasPort(world, army.provinceId))
    .map(army => ({ id: army.id, name: army.name, provinceId: army.provinceId, portName: portName(army.provinceId), soldiers: army.soldiers }));
  return { player, markets, fleets, armies, goods: tradeGoods(world), tasks: nauticalTasks, events: maritime.events,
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
