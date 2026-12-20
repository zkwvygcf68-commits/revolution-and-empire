import { statuteEffect } from './statutes.js';
import { nationalPlan } from './national-ai.js';
import { bilateral } from './relations.js';
import { aiControls, issueAiOrder } from './governance.js';
import { areHostile, worldDecision, worldCountryName } from './relations.js';
import { executeWorldOrder } from './world-orders.js';
import { nationalAccount, transferNationalTrade } from './nations.js';
import { HOUR_MS } from './world.js';
import { cabinetModifier } from './institutions.js';
import { advanceYards, flotillaLoading, flotillaPower, flotillaUpkeep, flotillaView, navalCapacity, orderYard, provisionFlotilla, resolveFleetEngagement, sustainFlotillas } from './naval.js';
import { advanceColonies, coloniesView, colonyCommand } from './colonies.js';

const maritimeDay = time => Math.floor(time / (24 * HOUR_MS));
const nauticalTasks = { patrol: '哨戒', escort: '護衛', blockade: '封鎖', raid: '通商破壊' };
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
    historicWar: false, supplyCache: new Map(), routeCache: new Map(), tradeCache: new Map(),
  };
}

function enemiesAtSea(world, a, b) {
  return areHostile(world.military, a, b);
}

function fleetsInZone(world, id) {
  return world.maritime.fleets.filter(fleet => fleet.zone === id && fleet.ships > 0 && !fleet.order &&
    (fleet.navalRest ?? -Infinity) <= world.time.timestamp);
}

const navalPower = (world, fleet) => flotillaPower(world, fleet);

function zoneBalance(world, zoneId, countryId) {
  const fleets = fleetsInZone(world, zoneId);
  const own = fleets.reduce((strength, fleet) => strength + (fleet.countryId === countryId ? navalPower(world, fleet) : 0), 0);
  const enemy = fleets.reduce((strength, fleet) => strength + (enemiesAtSea(world, countryId, fleet.countryId) ? navalPower(world, fleet) : 0), 0);
  return { own, enemy, safe: !enemy || own > enemy };
}

function blockadeStrength(world, zone, country, harbor) {
  const { own, enemy } = zoneBalance(world, zone, country);
  return own > enemy + (world.land?.forts[harbor] ?? 0) * 2;
}

export function currentlyBlockades(world, fleet) {
  return fleet.zone && fleet.ships > 0 && !fleet.order && (fleet.navalRest ?? -Infinity) <= world.time.timestamp && fleet.mission === 'blockade' &&
    fleet.blockadePort && enemiesAtSea(world, fleet.countryId, controlledBy(world, fleet.blockadePort)) &&
    blockadeStrength(world, fleet.zone, fleet.countryId, fleet.blockadePort);
}

function blockedPort(world, zone, port, traveler) {
  const controller = controlledBy(world, port);
  return fleetsInZone(world, zone).some(fleet => fleet.mission === 'blockade' && fleet.blockadePort === port &&
    enemiesAtSea(world, controller, fleet.countryId) && (!traveler || enemiesAtSea(world, traveler, fleet.countryId)) &&
    blockadeStrength(world, zone, fleet.countryId, port));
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

function navalCourse(maritime, from, to) {
  const key = from + ':' + to;
  if (maritime.routeCache.has(key)) return maritime.routeCache.get(key);
  const visited = new Set();
  const queue = [{ zones: [from], hours: 0 }];
  while (queue.length) {
    queue.sort((a, b) => b.hours - a.hours);
    const route = queue.pop();
    const id = route.zones.at(-1);
    if (visited.has(id)) continue;
    if (id === to) {
      maritime.routeCache.set(key, route);
      return route;
    }
    visited.add(id);
    const zone = maritime.zones.get(id);
    for (const next of maritime.zones.values()) {
      if (visited.has(next.id)) continue;
      const link = maritime.rules.links?.find(([a, b]) => (a === id && b === next.id) || (b === id && a === next.id));
      const neighbors = next.ports.some(port => zone.ports.includes(port));
      if (link || neighbors) queue.push({ hours: route.hours + (link?.[2] ?? 18), zones: [...route.zones, next.id] });
    }
  }
  maritime.routeCache.set(key, null);
  return null;
}

function seaCourseBetweenPorts(world, country, from, to, startZone) {
  const maritime = world.maritime;
  const zones = [...maritime.zones.values()];
  const starts = zones.filter(zone => (!startZone || zone.id === startZone) && zone.ports.includes(from) && !blockedPort(world, zone.id, from, country));
  const ends = zones.filter(zone => zone.ports.includes(to) && !blockedPort(world, zone.id, to, country));
  const routes = starts.flatMap(first => ends.flatMap(last => {
    const course = navalCourse(maritime, first.id, last.id);
    return course ? [{ ...course, hours: course.hours + (first.id === 'atlantic' && course.zones.length === 1 ? 30 : 18) }] : [];
  }));
  return routes.sort((a, b) => a.hours - b.hours)[0];
}

function colonyCourse(world, country, from, to) {
  const route = seaCourseBetweenPorts(world, country, from, to);
  if (!route) return null;
  const added = world.maritime.fleets.filter(fleet => fleet.countryId === country && !fleet.order &&
    fleet.mission === 'escort' && route.zones.includes(fleet.zone)).reduce((sum, fleet) => sum + navalCapacity(world, fleet) * .22, 0);
  return { ...route, capacity: 1260 + Math.round(added) };
}

function convoyRisk(world, zone, convoy) {
  const closed = controlledBy(world, convoy.from) !== convoy.country || controlledBy(world, convoy.to) !== convoy.country ||
    blockedPort(world, convoy.zones[0], convoy.from, convoy.country) || blockedPort(world, convoy.zones.at(-1), convoy.to, convoy.country);
  if (closed) return { closed: true };
  const { raiding, escort } = merchantExposure(world, zone, [convoy.country]);
  return { closed: false, raid: Math.min(.16, Math.max(0, raiding - escort) * .025) };
}

function merchantExposure(world, zone, partners) {
  let escort = 0, raiding = 0;
  for (const fleet of fleetsInZone(world, zone)) {
    if (fleet.mission === 'raid' && partners.some(country => enemiesAtSea(world, country, fleet.countryId))) {
      raiding += navalPower(world, fleet) * (fleet.hulls?.privateer ? 1.3 : 1);
    }
    if (fleet.mission === 'escort' && partners.includes(fleet.countryId)) escort += navalPower(world, fleet);
  }
  return { escort, raiding };
}

function openYardPort(world, fleet, port) {
  return controlledBy(world, port) === fleet.countryId && world.maritime.zones.get(fleet.zone).ports.includes(port) && !blockedPort(world, fleet.zone, port);
}

function flotillaCanProvision(world, fleet) {
  return !['transport', 'station'].includes(fleet.order?.kind) &&
    world.maritime.zones.get(fleet.zone).ports.some(port => openYardPort(world, fleet, port));
}

export function forecastNavalRations(world, actor) {
  if (!world.ocean) return 0;
  return world.maritime.fleets.filter(fleet => fleet.countryId === actor && flotillaCanProvision(world, fleet))
    .reduce((sum, fleet) => sum + flotillaLoading(world, fleet), 0);
}

export function maritimeYardCommand(world, command) {
  return orderYard(world, world.military.playerCountryId, command, openYardPort);
}

export function maritimeColonyCommand(world, command) {
  return colonyCommand(world, world.military.playerCountryId, command, colonyCourse);
}

function navalEvent(world, title, detail) {
  const entry = { timestamp: world.time.timestamp, title, detail };
  world.maritime.events.unshift(entry);
  if (world.maritime.events.length > 18) world.maritime.events.pop();
  return entry;
}

const playerFleet = (world, id) => world.maritime?.fleets.find(row => row.id === id && row.countryId === world.military.playerCountryId);

export function issueFleetMission(world, { fleetId, zoneId, mission, portId }, actor = world.military.playerCountryId) {
  const maritime = world.maritime;
  const fleet = maritime?.fleets.find(row => row.id === fleetId && row.countryId === actor);
  const zone = maritime?.zones.get(zoneId);
  if (!fleet || !zone || world.time.ended || (!Object.hasOwn(nauticalTasks, mission) && mission !== 'refit')) {
    return maritimeFailure('艦隊・海域・任務を確認してください。');
  }
  if (fleet.order) return maritimeFailure('航行または輸送中の艦隊です。');
  if (world.ocean && mission === 'refit') {
    const harbor = zone.ports.find(id => openYardPort(world, fleet, id));
    return maritimeYardCommand(world, { action: 'repair', fleetId, portId: harbor });
  }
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
  const hours = world.ocean ? navalCourse(maritime, fleet.zone, zoneId)?.hours : zonesBetween(maritime, fleet.zone, zoneId) * 18;
  if (!Number.isFinite(hours)) return maritimeFailure('この海域まで航路がありません。');
  if (hours) {
    if (world.ocean && flotillaCanProvision(world, fleet)) provisionFlotilla(world, fleet, true);
    fleet.order = { kind: 'station', zoneId, mission, portId: portId ?? null, remaining: hours };
  }
  else {
    fleet.mission = mission;
    fleet.blockadePort = mission === 'blockade' ? portId : null;
  }
  maritime.supplyCache.clear();
  return navalEvent(world, fleet.name + 'に' + nauticalTasks[mission] + 'を命令',
    hours ? zone.name + 'まで' + hours + '時間。' : zone.name + 'で任務を開始しました。');
}

function transportBlock(world, fleet, army, port, underway = false) {
  const zone = world.maritime.zones.get(fleet.zone);
  if (!zone.ports.includes(port) || port === army.provinceId) return '同じ海域にある別の港を選んでください。';
  const player = fleet.countryId;
  const owner = controlledBy(world, port);
  if (owner !== player && !enemiesAtSea(world, player, owner)) return '自国または交戦国の港に限り上陸できます。';
  const balance = zoneBalance(world, zone.id, player);
  const power = balance.own + (underway ? navalPower(world, fleet) : 0);
  if ((balance.enemy && power <= balance.enemy) || blockedPort(world, zone.id, army.provinceId, player) ||
      blockedPort(world, zone.id, port, player)) {
    return '敵の制海権または封鎖で輸送を停止。護衛・哨戒艦隊を増やしてください。';
  }
  return '';
}

export function previewTransport(world, { fleetId, armyId, portId }, player = world.military.playerCountryId, projected = null) {
  const fleet = world.maritime.fleets.find(row => row.id === fleetId && row.countryId === player);
  const army = projected ?? world.military.troops.get(armyId);
  if (world.time.ended || !fleet?.ships || fleet.order || !army?.soldiers || army.countryId !== player ||
      army.order || army.battleId || army.embarked || controlledBy(world, army.provinceId) !== player ||
      !world.maritime.zones.get(fleet.zone).ports.includes(army.provinceId)) return maritimeFailure('同じ海域の自国港に駐留する部隊と、待機中の艦隊を選んでください。');
  if (army.soldiers > navalCapacity(world, fleet)) return maritimeFailure('艦隊の輸送定員を超えています。');
  const route = world.ocean && portId !== army.provinceId ? seaCourseBetweenPorts(world, player, army.provinceId, portId, fleet.zone) : null;
  if (world.ocean && !route) return maritimeFailure('目的港まで開かれた航路がありません。');
  const blocked = route ? maritimeTransportRisk(world, fleet, army, portId, route, false) : transportBlock(world, fleet, army, portId);
  if (blocked) return maritimeFailure(blocked);
  const remaining = route?.hours ?? (fleet.zone === 'atlantic' ? 30 : 18);
  return { remaining, route };
}

export function issueTransport(world, { fleetId, armyId, portId }, actor = world.military.playerCountryId) {
  const plan = previewTransport(world, { fleetId, armyId, portId }, actor);
  if (plan.error) return plan;
  const { remaining, route } = plan;
  const fleet = world.maritime.fleets.find(row => row.id === fleetId);
  const army = world.military.troops.get(armyId);
  if (world.ocean && flotillaCanProvision(world, fleet)) provisionFlotilla(world, fleet, true);
  fleet.order = { kind: 'transport', armyId, portId, remaining, blocked: '', ...(route ? { route } : {}) };
  army.embarked = fleet.id;
  world.maritime.supplyCache.clear();
  return navalEvent(world, army.name + 'が乗船', world.military.provinces.get(portId).name + 'まで' + remaining + '時間。');
}

function maritimeTransportRisk(world, fleet, army, port, route, underway) {
  const owner = controlledBy(world, port), country = fleet.countryId;
  if (owner !== country && !enemiesAtSea(world, country, owner)) return '自国または交戦国の港に限り上陸できます。';
  const coast = owner !== country ? (world.land?.forts[port] ?? 0) * 2 : 0;
  const approach = route.zones.at(-1);
  if (blockedPort(world, route.zones[0], army.provinceId, country) || blockedPort(world, approach, port, country) ||
      route.zones.some(zone => {
        const balance = zoneBalance(world, zone, country);
        const carried = underway || fleet.zone !== zone ? navalPower(world, fleet) : 0;
        const enemy = balance.enemy + (zone === approach ? coast : 0);
        return enemy > 0 && balance.own + carried <= enemy;
      })) return '敵の制海権・封鎖・沿岸砲台で輸送を停止。護衛・哨戒艦隊を増やしてください。';
  return '';
}

export function cancelTransport(world, fleetId, actor = world.military.playerCountryId) {
  const fleet = world.maritime.fleets.find(row => row.id === fleetId && row.countryId === actor);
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
    if (order.kind === 'yard') continue;
    if (order.kind === 'refit') {
      order.blocked = controlledBy(world, order.portId) !== fleet.countryId || blockedPort(world, fleet.zone, order.portId)
        ? '造船港が占領または封鎖されています。' : '';
      if (order.blocked || --order.remaining > 0) continue;
      fleet.ships += 3;
      if (fleet.hulls) fleet.hulls.frigate += 3;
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
      order.blocked = order.route ? maritimeTransportRisk(world, fleet, army, order.portId, order.route, true) : transportBlock(world, fleet, army, order.portId, true);
      if (order.blocked || --order.remaining > 0) continue;
      if (army.land && enemiesAtSea(world, fleet.countryId, controlledBy(world, order.portId))) {
        army.land.organization = Math.max(0, army.land.organization - 12);
        army.land.fatigue = Math.min(100, army.land.fatigue + 8);
      }
      army.provinceId = order.portId;
      if (order.route) fleet.zone = order.route.zones.at(-1);
      delete army.embarked;
      army.lastEvent = '海上輸送で上陸しました。';
      fleet.order = null;
      notes.push(navalEvent(world, army.name + 'が上陸', world.military.provinces.get(army.provinceId).name));
    }
    world.maritime.supplyCache.clear();
  }
  return notes;
}

export function tradeConnections(world, player = world.military.playerCountryId) {
  const cache = world.maritime.tradeCache;
  const seat = world.nations?.states[player]?.government.seat;
  const key = player + ':' + (seat ?? '');
  if (cache.has(key)) return cache.get(key);
  const seatProvince = world.military.provinces.get(seat);
  const regionalPorts = new Set();
  const inland = new Set();
  if (seatProvince?.overseas) {
    // An overseas government can trade through its own reachable ports. Trade in a remote
    // colony enters its local market or a real convoy, not the national stockpile directly.
    inland.add(seat);
    const queue = [seat];
    for (const id of queue) for (const edge of world.military.neighbors.get(id)) {
      if (edge.kind === 'sea' || inland.has(edge.to) || world.military.territory.get(edge.to).ownerId !== player) continue;
      inland.add(edge.to);
      queue.push(edge.to);
    }
    for (const zone of world.maritime.zones.values()) if (zone.ports.some(id => inland.has(id))) {
      for (const port of zone.ports) regionalPorts.add(port);
    }
  }
  const nationalMarket = id => !world.ocean || (seatProvince?.overseas
    ? inland.has(id) || regionalPorts.has(id) : !world.military.provinces.get(id).overseas);
  const byCountry = new Map();
  const push = (countryId, route) => {
    if (countryId === player || countryId === world.military.internalEnemyId || !nationalMarket(route.to)) return;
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
  cache.set(key, byCountry);
  return byCountry;
}

export function invalidateSeaControl(world) {
  world.maritime?.supplyCache.clear();
  world.maritime?.tradeCache.clear();
}

function tradeRoute(world, countryId, routes, player = world.military.playerCountryId) {
  if (enemiesAtSea(world, player, countryId)) return { reason: '交戦中のため交易を停止。' };
  const human = world.military.playerCountryId;
  const embargo = world.governance?.shared ?
    world.nations.states[player]?.embargoes?.includes(countryId) || world.nations.states[countryId]?.embargoes?.includes(player)
    : (player === human && world.maritime.embargoes.includes(countryId)) ||
      (world.relations && countryId === human && world.maritime.embargoes.includes(player));
  if (embargo) return { reason: '禁輸が有効なため交易を停止。' };
  if (world.strategy?.mode === 'historical' && world.time.timestamp >= Date.parse('1806-11-21') &&
      ((countryId === 'fr' && player === 'gb') || (world.relations && countryId === 'gb' && player === 'fr')) &&
      (!world.relations || world.nations.states.fr.regime === 'empire')) return { reason: 'フランスの対英禁輸（大陸封鎖令）。' };
  let reason = '国境または港が占領され、輸入できません。';
  let best;
  const charted = new Set();
  for (const route of routes ?? []) {
    if (controlledBy(world, route.from) !== countryId || controlledBy(world, route.to) !== player) continue;
    if (route.mode === 'sea') {
      const accord = bilateral(world, player, countryId);
      if (statuteEffect(world, player, 'navigation') && !accord?.alliance && !(accord?.tradeAccordUntil > world.relations.day)) {
        reason = '航海法により、海路の供給元には同盟か通商協定が必要です。';
        continue;
      }
      if (charted.has(route.zone)) continue;
      if (blockedPort(world, route.zone, route.from) || blockedPort(world, route.zone, route.to)) {
        reason = '港が封鎖され、船団が入港できません。';
        continue;
      }
      charted.add(route.zone);
      const balance = zoneBalance(world, route.zone, player);
      if (!balance.safe) {
        reason = '敵が制海権を持つため航路を停止。';
        continue;
      }
      const { escort, raiding } = merchantExposure(world, route.zone, [player, countryId]);
      // A portion of ordinary departures stays in port; colonial convoys can lose cargo at sea.
      const withheld = world.ocean ? Math.min(.7, Math.max(0, raiding - escort) * .045) : 0;
      const passage = 1 - withheld;
      const option = { route, passage, freight: (escort > 0 ? 1.08 : 1.16) + withheld * .55,
        reason: withheld ? '通商破壊のため契約量の' + Math.round(passage * 100) + '％が出港できます。' :
          escort > 0 ? '護衛船団のある海路。' : '開かれた海路。' };
      if (!best || option.passage > best.passage || option.passage === best.passage && option.freight < best.freight) best = option;
      continue;
    }
    const edge = world.military.neighbors.get(route.from)?.find(link => link.to === route.to);
    const freight = world.industryRules && edge ? 1 + edge.distanceKm * .00012 +
      (edge.road === '幹線道路' ? 0 : edge.road === '地方道' ? .04 : .1) : 1;
    return { route, reason: '陸路で輸入できます。', freight };
  }
  return best ?? { reason };
}

function tradeUnitPrice(world, country, good, freight, buyer = world.military.playerCountryId) {
  const price = world.maritime.rules.markets[country]?.[good] ?? world.maritime.rules.defaults[good] ?? tradeGoods(world)[good].price;
  const seller = world.nations?.states[country];
  const relationship = bilateral(world, country, buyer);
  const treaty = relationship?.privilegedTrade;
  const accord = relationship?.tradeAccordUntil > world.relations?.day;
  const concession = treaty?.buyer === buyer && treaty.until > world.time.timestamp ? .85 :
    accord ? .92 - statuteEffect(world, buyer, 'reciprocalDuties') : 1;
  return price * freight * concession * (seller ? seller.market[good] / 100 / world.nations.states[buyer].currency : 1);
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
  const national = (world.governance?.shared || actor !== player) ? world.nations.states[actor] : null;
  const contracts = national ? national.contracts ?? [] : maritime?.contracts;
  const existing = contracts?.find(contract => contract.countryId === countryId && contract.good === good);
  if (!maritime || world.time.ended || (!existing && !tradeConnections(world, actor).has(countryId))) return maritimeFailure('交易できる隣国を選んでください。');
  const partner = worldCountryName(world, countryId);
  if (action === 'embargo') {
    const ending = maritime.embargoes.includes(countryId);
    maritime.embargoes = ending ? maritime.embargoes.filter(id => id !== countryId) : [...maritime.embargoes, countryId];
    if (national) national.embargoes = maritime.embargoes;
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
    if (actor === player) maritime.contracts = updated;
    return { title: spec.name + 'の輸入契約を設定' };
  }
  maritime.contracts = updated;
  return navalEvent(world, spec.name + (units ? 'の輸入契約を設定' : 'の輸入契約を解除'),
    partner + '、日量 ' + units.toLocaleString('ja-JP') + '。');
}

export function applyNationalTradeOrder(world, actor, order) {
  return updateTradeContract(world, { action: 'contract', countryId: order.target, good: order.good, units: order.units }, actor);
}

export function estimateNationalTrade(world, actor, order) {
  if (!order.units) return 0;
  const quote = tradeRoute(world, order.target, tradeConnections(world, actor).get(order.target), actor);
  if (!quote.route) return Infinity;
  const volume = cabinetImportVolume(world.nations?.states[actor], order.good, order.units, tradeGoods(world)[order.good]?.step ?? 1);
  return Math.ceil(tradeUnitPrice(world, order.target, order.good, quote.freight, actor) * Math.floor(volume * (quote.passage ?? 1)));
}

export function quoteGrainAid(world, donor, target) {
  const sender = world.nations?.states[donor];
  const recipient = world.nations?.states[target];
  const treaty = bilateral(world, donor, target);
  if (!sender?.government.seat || !recipient?.government.seat || !treaty || treaty.war || treaty.opinion < 0) {
    return maritimeFailure('穀物支援には統治可能な両政府と友好関係が必要です。');
  }
  const need = Math.max(1, recipient.budget?.civilianFood ?? Math.round(recipient.account.civilianPopulation * .61));
  if (recipient.account.food > need * 3 || (treaty.lastGrainAid !== undefined &&
      maritimeDay(world.time.timestamp) - treaty.lastGrainAid < 14)) return maritimeFailure('受入国に緊急の食料不足がある場合に限ります。');
  const connections = tradeConnections(world, target);
  const route = tradeRoute(world, donor, connections.get(donor), target);
  if (!route.route) return maritimeFailure('封鎖・禁輸を受けない輸送路が必要です。');
  if (route.route.mode !== 'land' && !treaty.alliance && treaty.opinion < 24 && !treaty.guarantees?.includes(donor)) {
    return maritimeFailure('海を越える救済協定には友好度24、同盟または独立保障が必要です。');
  }
  const keep = Math.max(1, sender.budget?.civilianFood ?? Math.round(sender.account.civilianPopulation * .61)) * 8;
  const lot = tradeGoods(world).food.step;
  const units = Math.floor(Math.min(32000, need * 1.7, sender.account.food - keep) / lot) * lot;
  const freight = Math.ceil(units * ((route.freight ?? 1) - .85) * .014);
  if (units < lot || sender.account.treasury < freight + Math.max(2000, (sender.budget?.spending ?? 0) * 6)) {
    return maritimeFailure('援助側に国内備蓄または輸送費が不足しています。');
  }
  return { units, freight, cost: Math.ceil(units * tradeUnitPrice(world, donor, 'food', route.freight, target)) + freight };
}

export function sendGrainAid(world, donor, target) {
  const quote = quoteGrainAid(world, donor, target);
  if (quote.error) return quote;
  if (!transferNationalTrade(world, donor, target, 'food', quote.units, 0)) return maritimeFailure('穀物を発送できません。');
  const nation = world.nations.states[donor];
  nation.account.treasury -= quote.freight;
  nation.transfers.convoyCost = (nation.transfers.convoyCost ?? 0) + quote.freight;
  const relation = bilateral(world, donor, target);
  relation.lastGrainAid = maritimeDay(world.time.timestamp);
  relation.opinion = Math.min(80, relation.opinion + 2);
  const title = '穀物援助が到着';
  const detail = worldCountryName(world, donor) + 'から' + worldCountryName(world, target) + 'へ' + quote.units + 'kgを移送。';
  worldDecision(world, 'grain-aid', [donor, target], detail);
  world.economy.revision++;
  return { title, detail, units: quote.units };
}

export function planNationalImports(world) {
  for (const [id, nation] of Object.entries(world.nations.states)) {
    if (!aiControls(world, id, 'trade') || id === world.military.internalEnemyId || world.military.rebelOwners?.has(id) || !nation.budget || nation.government.administration <= 0) continue;
    const neighbors = tradeConnections(world, id);
    const policy = nationalPlan(world, id);
    let budget = Math.min(nation.account.treasury * .025, nation.budget.revenue * (policy?.policy.imports ?? (world.industryRules ? .22 : 1)));
    for (const [good, spec] of Object.entries(tradeGoods(world))) {
      const ledger = nation.inventories[good];
      const previous = nation.contracts?.find(row => row.good === good);
      const reserveDays = policy?.policy.grainReserve ?? 3;
      const emergencyGrain = good === 'food' && ledger &&
        ledger.end < nation.budget.civilianFood * (policy?.crises.food >= 45 ? Math.min(5, reserveDays) : 2) &&
        (ledger.produced < nation.budget.civilianFood || nation.distribution.civilianFoodShortage > 0);
      if (!ledger || ledger.end > ledger.demand * (good === 'food' ? reserveDays : 12) ||
          nation.account.treasury < (emergencyGrain ? spec.step * spec.price : 24000) || !emergencyGrain && nation.credit < 24) {
        if (previous) issueAiOrder(world, id, { type: 'trade', target: previous.countryId, good, units: 0 }, { goal: '不要な輸入費を削減' });
        continue;
      }
      if (ledger.demand <= ledger.produced && ledger.end >= ledger.demand) {
        if (previous) issueAiOrder(world, id, { type: 'trade', target: previous.countryId, good, units: 0 }, { goal: '国内供給で需要を満たす' });
        continue;
      }
      const seller = [...neighbors].flatMap(([country, routes]) => {
        const sellerAccount = nationalAccount(world, country);
        const verdict = tradeRoute(world, country, routes, id);
        if (!verdict.route || sellerAccount[good] < spec.step * 2) return [];
        const reserve = world.nations.states[country].inventories[good]?.demand ?? 0;
        const price = tradeUnitPrice(world, country, good, verdict.freight, id);
        const opinion = bilateral(world, country, id)?.opinion ?? 0;
        const continuity = previous?.countryId === country ? .97 : 1;
        const risk = (policy ? (1 + Math.max(0, -opinion - 10) * .004) * continuity : 1) / (verdict.passage ?? 1);
        return [{ country, price, risk, stock: sellerAccount[good] - reserve * 2 }];
      }).filter(candidate => candidate.stock >= spec.step).sort((a, b) => a.price * a.risk - b.price * b.risk)[0];
      if (!seller) continue;
      const funding = emergencyGrain ? Math.min(nation.account.treasury, Math.max(seller.price * spec.step,
        nation.budget.revenue * (policy?.crises.food >= 64 ? .50 : .36))) : Math.min(budget, nation.budget.revenue * .2);
      const limit = Math.min(spec.max, Math.max(spec.step, ledger.demand - ledger.produced), seller.stock, funding / seller.price);
      const units = Math.floor(limit / spec.step) * spec.step;
      if (!units) {
        if (previous) issueAiOrder(world, id, { type: 'trade', target: previous.countryId, good, units: 0 });
        continue;
      }
      budget -= units * seller.price;
      if (previous?.countryId === seller.country &&
          (previous.units === units || policy && Math.abs(previous.units - units) < spec.step * 2 && !emergencyGrain)) continue;
      if (!world.governance?.shared && previous) executeWorldOrder(world, id, { type: 'trade', target: previous.countryId, good, units: 0 });
      const result = issueAiOrder(world, id, { type: 'trade', target: seller.country, good, units },
        { cost: Math.ceil(units * seller.price), goal: '不足する物資を確保', score: ledger.demand - ledger.produced,
          diplomatic: { seller: seller.country, stock: seller.stock } });
      if (world.governance?.shared && previous && previous.countryId !== seller.country && !result.error) {
        issueAiOrder(world, id, { type: 'trade', target: previous.countryId, good, units: 0 });
      }
    }
  }
}

function settleImports(world, buyer, contracts, previous) {
  if (!contracts.length) return {};
  const connections = tradeConnections(world, buyer);
  const account = world.nations ? nationalAccount(world, buyer) : world.economy.account;
  const received = {};
  const governance = world.governance;
  const permission = governance?.actor === buyer && governance.mode === 'partial' && governance.permissions.trade.enabled ?
    governance.permissions.trade : null;
  let remainingBudget = permission ? (permission.orders.includes('trade') ? permission.limit : 0) : Infinity;
  for (const { id, countryId, good, units: contracted } of contracts) {
    const allowed = cabinetImportVolume(world.nations?.states[buyer], good, contracted, tradeGoods(world)[good]?.step ?? 1);
    if (!allowed) {
      received[id] = { paid: false, reason: '国内調達の政策で輸入枠を停止しています。', units: 0, cost: 0 };
      continue;
    }
    const verdict = tradeRoute(world, countryId, connections.get(countryId), buyer);
    const grain = good === 'food' ? statuteEffect(world, buyer, 'grainTrade') : 0;
    const units = Math.floor(allowed * Math.min(1, (verdict.passage ?? 1) * (1 + grain)));
    const cost = verdict.route ? Math.ceil(tradeUnitPrice(world, countryId, good, verdict.freight, buyer) * units) : 0;
    const hasStock = !world.nations || nationalAccount(world, countryId)[good] >= units;
    const paid = Boolean(verdict.route && units && cost <= account.treasury && hasStock && cost <= remainingBudget);
    const issue = cost > remainingBudget ? '委任した日次輸入予算を超えています。' :
      hasStock ? '国庫不足のため入荷しません。' : '輸出国の在庫が不足しています。';
    received[id] = { paid, reason: verdict.route && !paid && units ? issue : verdict.reason,
      units: paid ? units : 0, cost: paid ? cost : 0, heldAtPort: verdict.route ? allowed - units : 0 };
    if (!paid) continue;
    remainingBudget -= cost;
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

function closestOpenNavalBase(world, fleet) {
  const choices = [];
  for (const zone of world.maritime.zones.values()) {
    if (zone.id === fleet.zone || !zone.ports.some(port => controlledBy(world, port) === fleet.countryId &&
        !blockedPort(world, zone.id, port))) continue;
    const route = navalCourse(world.maritime, fleet.zone, zone.id);
    if (route && route.zones.every(id => zoneBalance(world, id, fleet.countryId).safe)) choices.push({ zone, hours: route.hours });
  }
  return choices.sort((a, b) => a.hours - b.hours)[0]?.zone;
}

function planForeignFleets(world) {
  const player = world.military.playerCountryId;
  for (const fleet of world.maritime.fleets) {
    const missions = aiControls(world, fleet.countryId, 'navalOperations');
    const yards = aiControls(world, fleet.countryId, 'navy');
    if ((!missions && !yards) || fleet.order || (!fleet.ships && !world.governance?.shared)) continue;
    const atWar = world.relations ? world.military.hostilities.get(fleet.countryId)?.size : enemiesAtSea(world, player, fleet.countryId);
    const zone = world.maritime.zones.get(fleet.zone);
    const plan = nationalPlan(world, fleet.countryId);
    const target = zone.ports.find(port => enemiesAtSea(world, fleet.countryId, controlledBy(world, port)));
    const balance = zoneBalance(world, fleet.zone, fleet.countryId);
    const solvent = (world.governance?.shared ? nationalAccount(world, fleet.countryId).treasury : world.diplomacy.nations.get(fleet.countryId)?.treasury ?? 50000) > 15000;
    const harbor = world.ocean && zone.ports.find(port => openYardPort(world, fleet, port));
    if (world.governance?.shared && world.ocean && missions && fleet.ships && !harbor &&
        (fleet.navalSupply < 48 || fleet.integrity < 65)) {
      const base = closestOpenNavalBase(world, fleet);
      if (base && !issueAiOrder(world, fleet.countryId,
        { type: 'fleet-mission', fleetId: fleet.id, zoneId: base.id, mission: 'escort' },
        { goal: '艦隊を開港中の基地へ帰還させる', military: { integrity: fleet.integrity, provisions: fleet.navalSupply } }).error) continue;
    }
    if (world.ocean && yards && maritimeDay(world.time.timestamp) % 14 === 0 && solvent) {
      const treasury = nationalAccount(world, fleet.countryId).treasury;
      const yard = order => world.governance?.shared ? issueAiOrder(world, fleet.countryId, { ...order, type: 'yard' },
        { goal: '艦隊の稼働を維持', military: { ships: fleet.ships, integrity: fleet.integrity } }) :
        orderYard(world, fleet.countryId, order, openYardPort);
      if (harbor && fleet.ships && fleet.integrity < 72 && !yard({ action: 'repair', fleetId: fleet.id, portId: harbor }).error) continue;
      if (harbor && (atWar || plan?.goal === 'overseas') && fleet.ships < (plan?.policy.navalTarget ?? 4) && treasury > 105000 &&
          (plan?.crises.bankruptcy ?? 0) < 45) yard({ action: 'build', fleetId: fleet.id, portId: harbor,
        shipClass: plan?.goal === 'overseas' && fleet.ships > 4 ? 'frigate' : 'corvette' });
    }
    if (!missions || !fleet.ships) continue;
    if (world.governance?.shared) {
      const convoys = world.nations.states[fleet.countryId].contracts ?? [];
      const threats = convoys.some(contract => (tradeConnections(world, fleet.countryId).get(contract.countryId) ?? [])
        .some(route => route.zone === zone.id && merchantExposure(world, zone.id, [fleet.countryId, contract.countryId]).raiding > 0));
      const protectTrade = threats || plan?.crises.blockade >= 30 || plan?.crises.food >= 60 && plan?.goal === 'overseas';
      const blockade = !protectTrade && atWar && target && solvent && balance.own > balance.enemy * 1.35 &&
        blockadeStrength(world, fleet.zone, fleet.countryId, target);
      const mission = protectTrade ? 'escort' : blockade ? 'blockade' : atWar ?
        target && fleet.hulls.privateer && balance.own < balance.enemy ? 'raid' : 'patrol' : 'escort';
      if (mission !== fleet.mission || blockade && fleet.blockadePort !== target) issueAiOrder(world, fleet.countryId,
        { type: 'fleet-mission', fleetId: fleet.id, zoneId: fleet.zone, mission, portId: blockade ? target : null },
        { goal: blockade ? '港湾封鎖' : '通商・海域の確保', military: { friendlyPower: balance.own, enemyPower: balance.enemy } });
      continue;
    }
    if (atWar && target && solvent && balance.own > balance.enemy * 1.35) {
      fleet.mission = 'blockade';
      fleet.blockadePort = target;
    } else {
      fleet.mission = atWar ? world.ocean && target && fleet.hulls.privateer && balance.own < balance.enemy ? 'raid' : 'patrol' : 'escort';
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
          const detail = resolveFleetEngagement(world, zone, fleets, [a, b]);
          if (detail && [a, b].includes(player)) notes.push(navalEvent(world, zone.name + 'の海戦', detail));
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
    if (world.ocean) {
      advanceYards(world, openYardPort);
      sustainFlotillas(world, flotillaCanProvision);
      world.overseasControl = advanceColonies(world, colonyCourse, convoyRisk);
      if (world.overseasControl.length) invalidateSeaControl(world);
    }
    planForeignFleets(world);
    if (day % 3 === 0) notes.push(...resolveNavalContact(world));
    const player = world.military.playerCountryId;
    if (world.governance?.shared) {
      for (const [id, nation] of Object.entries(world.nations.states)) {
        if (nation.contracts?.length) nation.lastTrade = settleImports(world, id, nation.contracts, nation.lastTrade ?? {});
      }
      maritime.lastTrade = world.nations.states[player].lastTrade ?? {};
    } else maritime.lastTrade = settleImports(world, player, maritime.contracts, maritime.lastTrade);
    if (world.relations && !world.governance?.shared) {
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
    cost + (fleet.countryId === countryId ? flotillaUpkeep(world, fleet) : 0), 0);
  return Math.round(base * (1 - .015 * cabinetModifier(world, countryId, 'navy')));
}

function seaSupplyCorridors(world, countryId) {
  if (!world.maritime || countryId === world.military.internalEnemyId) return new Map();
  const cache = world.maritime.supplyCache;
  const existing = cache.get(countryId);
  if (existing?.hour === world.time.timestamp) return existing.corridors;
  const corridors = new Map();
  for (const zone of world.maritime.zones.values()) {
    const balance = zoneBalance(world, zone.id, countryId);
    if (!balance.own || !balance.safe) continue;
    const space = Math.floor(fleetsInZone(world, zone.id).filter(fleet => fleet.countryId === countryId)
      .reduce((sum, fleet) => sum + navalCapacity(world, fleet) * (fleet.mission === 'escort' ? .9 : .45) *
        (fleet.navalSupply ?? 100) / 100, 0));
    if (!space) continue;
    const corridor = { key: 'naval:' + zone.id + ':' + countryId, space };
    for (const port of zone.ports) {
      if (controlledBy(world, port) === countryId && !blockedPort(world, zone.id, port) &&
          space > (corridors.get(port)?.space ?? 0)) corridors.set(port, corridor);
    }
  }
  cache.set(countryId, { hour: world.time.timestamp, corridors });
  return corridors;
}

export function constructionPortOpen(world, actor, port) {
  if (world.military.territory.get(port)?.controllerId !== actor) return false;
  const zones = [...(world.maritime?.zones.values() ?? [])].filter(zone => zone.ports.includes(port));
  return !zones.length || zones.some(zone => !blockedPort(world, zone.id, port, actor));
}

export function maritimeSupplyPorts(world, countryId) {
  return [...seaSupplyCorridors(world, countryId).keys()];
}

export function maritimeSupplyCapacity(world, country, port) {
  return seaSupplyCorridors(world, country).get(port);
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
      reason: verdict.reason, passage: verdict.passage ?? 1, route: route ? portName(route.from) + ' → ' + portName(route.to) +
        '（' + (route.mode === 'land' ? '陸路' : maritime.zones.get(route.zone).name) + '）' : '',
      prices: Object.fromEntries(Object.keys(tradeGoods(world)).map(good => [good, unitPrice(good)])) };
  });
  const fleets = maritime.fleets.filter(fleet => fleet.countryId === player).map(fleet => flotillaView(world, fleet));
  const armies = [...world.military.troops.values()].filter(army => army.countryId === player && army.soldiers &&
    !army.battleId && !army.embarked && !army.order && hasPort(world, army.provinceId))
    .map(army => ({ id: army.id, name: army.name, provinceId: army.provinceId, portName: portName(army.provinceId), soldiers: army.soldiers }));
  return { player, markets, fleets, armies, goods: tradeGoods(world), tasks: nauticalTasks, events: maritime.events,
    transportPorts: world.ocean ? [...new Set([...maritime.zones.values()].flatMap(zone => zone.ports))].filter(id =>
      controlledBy(world, id) === player || enemiesAtSea(world, player, controlledBy(world, id))).map(id => ({ id, name: portName(id) })) : null,
    classes: world.navalRules?.classes, colonies: coloniesView(world, player),
    yards: world.ocean?.projects.filter(row => row.actor === player),
    seaBattles: world.ocean?.battles.filter(row => row.countries.includes(player)),
    zones: [...maritime.zones.values()].map(zone => ({ id: zone.id, name: zone.name, ...zoneBalance(world, zone.id, player),
      strongest: [...fleetsInZone(world, zone.id).reduce((shares, fleet) => shares.set(fleet.countryId,
        (shares.get(fleet.countryId) ?? 0) + Math.round(navalPower(world, fleet) * 10) / 10), new Map())].sort((a, b) => b[1] - a[1])
        .map(([id, strength]) => ({ name: countries.get(id), strength })),
      ports: zone.ports.map(id => ({ id, name: portName(id), controller: controlledBy(world, id),
        hostile: enemiesAtSea(world, player, controlledBy(world, id)), blocked: blockedPort(world, zone.id, id) })) })),
    contracts: maritime.contracts.map(contract => ({ ...contract, countryName: countries.get(contract.countryId), last: maritime.lastTrade[contract.id] })),
    treasury: world.economy.account.treasury, ended: world.time.ended,
  };
}
import { cabinetImportVolume } from './cabinet-policy.js';
