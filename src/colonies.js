import { statuteEffect } from './statutes.js';
import { activeWestminsterGrant } from './westminster.js';
import { createSuccessorCountry, transferSovereignProvince } from './statehood.js';
import { fiscalReadiness } from './finance.js';
import { localPresentation } from './governance.js';
import { HOUR_MS } from './world.js';
import { nationalAccount, mobilizeNationalArmy } from './nations.js';
import { shiftProvincePopulation } from './population.js';
import { raiseRebelArmy } from './military.js';
import { executeWorldOrder } from './world-orders.js';
import { worldDecision, worldCountryName } from './relations.js';

const colonyDay = 24 * HOUR_MS;
const limitColony = value => Math.min(100, Math.max(0, value));

export function setupColonies(world, definitions) {
  const configured = new Map(world.definitions.states.map(row => [row.id, row]));
  world.colonyRules = Object.fromEntries(definitions.jurisdictions.map(rule => {
    const provinces = configured.get(rule.state).provinceIds.filter(id => world.military.territory.get(id).ownerId === rule.owner);
    if (!provinces.includes(rule.port) || !world.military.provinces.get(rule.home)?.port ||
        Object.keys(rule.goods).some(good => !world.industryRules.goods[good])) throw Error('海外領の定義が不正です。');
    return [rule.id, { ...rule, provinces, name: configured.get(rule.state).name }];
  }));
  world.colonies = Object.fromEntries(Object.entries(world.colonyRules).map(([id, law]) => [id, {
    autonomy: law.autonomy ?? 12, bondage: Boolean(law.bondage), unrest: law.bondage ? 53 : 28, highDays: 0,
    stocks: Object.fromEntries(Object.keys(law.goods).map(good => [good, 0])),
    treasury: 0, nextConvoy: null, auto: true, last: null, lastTax: 0, independent: false,
    ...(world.atlasEdition === 'expanded' ? { local: { market: 'monopoly', food: 0, price: 100, garrison: 0,
      residents: 0, workers: 0, production: 0, consumption: 0, shortfall: 0, expense: 0,
      openingFood: 0, spoilage: 0, discarded: 0, loaded: 0, petition: 0 } } : {}),
  }]));
}

function colonyAuthority(world, law) {
  return world.military.territory.get(law.port);
}

function canNegotiateColony(world, rule, state) {
  return world.governance?.shared && state.local?.petition >= 70 && state.local.residents >= 1000 &&
    rule.provinces.every(id => {
      const area = world.military.territory.get(id);
      return area.ownerId === colonyAuthority(world, rule).ownerId && area.controllerId === area.ownerId;
    });
}

function handOverColonyReserve(state, recipient) {
  recipient.treasury += state.treasury;
  state.treasury = 0;
  for (const [good, amount] of Object.entries(state.stocks)) {
    recipient[good] += amount;
    state.stocks[good] = 0;
  }
  if (state.local) {
    recipient.food += state.local.food;
    state.local.loaded += state.local.food;
    state.local.food = 0;
  }
  state.independent = true;
  state.bondage = false;
  state.unrest = Math.min(55, state.unrest);
  state.auto = false;
}

function colonyTransfer(world, rule, from, uprising) {
  const { successor, provinces, port, name } = rule;
  const changed = provinces.map(id => world.military.territory.get(id)).filter(area => area.ownerId === from && area.controllerId === from);
  if (!changed.some(area => area.id === port)) return [];
  let transferred = changed;
  if (uprising && changed.length > 1) transferred = changed.filter(area => area.id === port);
  const state = world.colonies[rule.id];
  const nation = world.nations.states[successor];
  const origin = nationalAccount(world, from);
  const residents = transferred.reduce((sum, area) => sum + world.nations.provinces[area.id].population, 0);
  const share = Math.min(.15, residents / Math.max(1, origin.civilianPopulation));
  for (const area of transferred) {
    if (world.governance?.shared) transferSovereignProvince(world, area, from, successor, 'founding');
    else {
      shiftProvincePopulation(world, area.id, from, successor);
      area.controllerId = successor;
    }
  }
  Object.assign(nation.government, { capital: port, seat: port, status: 'stable', administration: .86, legitimacy: 64,
    lostAt: null, reopensAt: null, controller: null });
  const recipient = nationalAccount(world, successor);
  for (const key of ['treasury', 'food', 'equipment', 'ammunition']) {
    const seized = Math.floor(origin[key] * share);
    origin[key] -= seized;
    recipient[key] += seized;
  }
  handOverColonyReserve(state, recipient);
  if (uprising) {
    const soldiers = mobilizeNationalArmy(world, successor, Math.min(3400, Math.floor(recipient.civilianWorkers * .44)));
    if (soldiers) raiseRebelArmy(world, { id: 'colonial-' + successor, countryId: successor, provinceId: port,
      name: worldCountryName(world, successor) + '独立軍', soldiers, generalId: null });
    executeWorldOrder(world, successor, { type: 'war', target: from, reason: '奴隷制と現地統治への反発。' });
  }
  worldDecision(world, 'colonial-independence', [from, successor], name + 'で' + worldCountryName(world, successor) +
    (uprising ? 'の独立勢力が蜂起しました。' : 'の独立を承認しました。'));
  world.economy.revision++;
  if (from === world.military.playerCountryId && uprising && localPresentation(world) && world.governance?.mode !== 'delegated') world.time.paused = true;
  return transferred;
}

function colonialLedger(world, country, good) {
  const ledger = world.ocean.totals[country] ??= {};
  return ledger[good] ??= { dispatched: 0, delivered: 0, returned: 0, lost: 0 };
}

function colonialRemittances(world, country) {
  world.ocean.remittances ??= {};
  return world.ocean.remittances[country] ??= { dispatched: 0, delivered: 0, returned: 0, lost: 0 };
}

function charterCargo(world, country, rule, state, routeBetween) {
  const area = colonyAuthority(world, rule);
  if (area.ownerId !== area.controllerId) return { error: '出港地を支配していません。' };
  if (world.ocean.convoys.some(row => row.colonyId === rule.id)) return { error: 'この地域の船団はすでに航海中です。' };
  const metropole = world.military.territory.get(rule.home);
  const destinations = metropole.controllerId === country ? [rule.home] : world.territory.filter(row =>
    row.controllerId === country && row.ownerId === country && world.military.provinces.get(row.id).port &&
    !world.military.provinces.get(row.id).overseas).map(row => row.id);
  const route = destinations.flatMap(destination => {
    const result = routeBetween(world, country, rule.port, destination);
    return result ? [{ destination, ...result }] : [];
  }).sort((a, b) => a.hours - b.hours)[0];
  if (!route) return { error: '本国まで開かれた航路がありません。' };
  const cargo = {};
  let available = route.capacity;
  const account = nationalAccount(world, country);
  const stocks = Object.entries(state.stocks);
  if (state.local && account.food < account.civilianWorkers * 9) stocks.sort(([a], [b]) => Number(b === 'food') - Number(a === 'food'));
  for (const [good, stock] of stocks) {
    const amount = Math.min(stock, available);
    if (!amount) continue;
    cargo[good] = amount;
    available -= amount;
  }
  const quantity = Object.values(cargo).reduce((a, b) => a + b, 0);
  const domestic = cabinetStrength(world.nations.states[country], 'overseas', 'domestic');
  const retained = state.local ? Math.max(35, state.local.expense * (state.local.market === 'open' ? 28 : 14 + 14 * domestic)) : 0;
  const fee = Math.ceil(24 + quantity * (.09 + route.hours / 5400));
  const charter = rule.id === 'british-india' && activeWestminsterGrant(world,country,'company');
  const remittedShare = Math.max(0, Math.min(.95, .8 - .25 * domestic + (charter ? .08 : 0) +
    statuteEffect(world, country, 'colonialRemittance')));
  const specie = state.local ? Math.floor(Math.max(0, state.treasury - retained - fee) * remittedShare) : 0;
  if (quantity < 35 && specie < 50) return { error: '積荷35単位または送金50リーヴルが必要です。' };
  const colonialFreight = state.local ? Math.min(fee, Math.max(0, state.treasury - retained - specie)) : 0;
  const nationalFreight = fee - colonialFreight;
  if (account.treasury < nationalFreight) return { error: '船団を雇うための国庫が不足しています。' };
  account.treasury -= nationalFreight;
  state.treasury -= colonialFreight + specie;
  const transfers = world.nations.states[country].transfers;
  transfers.convoyCost = (transfers.convoyCost ?? 0) + nationalFreight;
  for (const [good, amount] of Object.entries(cargo)) {
    state.stocks[good] -= amount;
    colonialLedger(world, country, good).dispatched += amount;
  }
  const voyage = { id: world.ocean.nextConvoy++, colonyId: rule.id, country, from: rule.port, to: route.destination,
    zones: route.zones, days: Math.max(1, Math.ceil(route.hours / 24)), elapsed: 0, blocked: 0, cargo, fee, departed: world.time.timestamp };
  if (state.local) {
    Object.assign(voyage, { specie, colonialFreight });
    colonialRemittances(world, country).dispatched += specie;
  }
  world.ocean.convoys.push(voyage);
  world.economy.revision++;
  return { title: '植民地船団が出航', convoy: voyage.id };
}

export function colonyCommand(world, actor, command, routeBetween) {
  const rule = world.colonyRules && Object.hasOwn(world.colonyRules, command.colonyId) && world.colonyRules[command.colonyId];
  if (!rule || world.time.ended) return { error: '海外領を選んでください。' };
  const area = colonyAuthority(world, rule);
  const state = world.colonies[rule.id];
  if (area.ownerId !== actor || area.controllerId !== actor || state.independent) return { error: '自国が統治する海外領で実行できます。' };
  if (command.action === 'charter') return charterCargo(world, actor, rule, state, routeBetween);
  if (command.action === 'auto') {
    state.auto = !state.auto;
    return { title: state.auto ? '自動船団を開始' : '自動船団を停止' };
  }
  if (command.action === 'market' && state.local) {
    state.local.market = state.local.market === 'monopoly' ? 'open' : 'monopoly';
    const title = state.local.market === 'open' ? '現地市場を開放' : '本国の通商独占を復活';
    worldDecision(world, 'colonial-policy', [actor], rule.name + 'で' + title + '。');
    return { title };
  }
  if (command.action === 'independence') {
    if (rule.successor) return { title: '独立を承認', territory: colonyTransfer(world, rule, actor, false) };
    if (!canNegotiateColony(world, rule, state)) return { error: '独立交渉には現地の独立要求70と全域の実効支配が必要です。' };
    const origin = world.statehood.foundations[actor]?.origin ?? actor;
    const successor = createSuccessorCountry(world, { origin, name: rule.name + '自治共和国', regime: 'republic',
      provinces: rule.provinces, capital: rule.port, sponsor: actor, status: 'independent' });
    handOverColonyReserve(state, nationalAccount(world, successor));
    const territory = rule.provinces.map(id => world.military.territory.get(id));
    worldDecision(world, 'colonial-independence', [actor, successor], rule.name + 'の独立を承認しました。');
    return { title: '独立を承認', territory };
  }
  if (command.action === 'autonomy') {
    if (state.autonomy >= 75) return { error: '自治を最大限認めています。' };
    state.autonomy += 19;
    state.unrest = limitColony(state.unrest - 13);
  } else if (command.action === 'abolish') {
    if (statuteEffect(world, actor, 'bondageProtection')) return { error: '宗主国の所有権保護法を廃止してから実行してください。' };
    if (!state.bondage) return { error: '奴隷制は廃止されています。' };
    const account = nationalAccount(world, actor);
    if (account.treasury < 4500) return { error: '法施行と移行支援に4,500リーヴルが必要です。' };
    account.treasury -= 4500;
    emancipateColony(world, state);
    world.economy.revision++;
  } else return { error: '海外領の政策が無効です。' };
  const title = command.action === 'autonomy' ? '現地自治を拡大' : '奴隷制廃止を施行';
  worldDecision(world, 'colonial-policy', [actor], rule.name + 'で' + title + '。');
  return { title };
}

function landConvoy(world, convoy) {
  const account = nationalAccount(world, convoy.country);
  const transfers = world.nations.states[convoy.country].transfers;
  for (const [good, amount] of Object.entries(convoy.cargo)) {
    account[good] += amount;
    transfers.imports[good] = (transfers.imports[good] ?? 0) + amount;
    transfers.colonialImports ??= {};
    transfers.colonialImports[good] = (transfers.colonialImports[good] ?? 0) + amount;
    colonialLedger(world, convoy.country, good).delivered += amount;
  }
  if (convoy.specie) {
    account.treasury += convoy.specie;
    transfers.colonialIncome = (transfers.colonialIncome ?? 0) + convoy.specie;
    colonialRemittances(world, convoy.country).delivered += convoy.specie;
  }
  world.colonies[convoy.colonyId].last = { outcome: 'delivered', goods: convoy.cargo, timestamp: world.time.timestamp,
    ...(convoy.specie === undefined ? {} : { specie: convoy.specie }) };
  world.economy.revision++;
}

function advanceConvoys(world, riskAt) {
  const result = [];
  for (const convoy of world.ocean.convoys) {
    const current = Math.min(convoy.zones.length - 1, Math.floor(convoy.elapsed * convoy.zones.length / convoy.days));
    const zone = convoy.zones[current];
    const risk = riskAt(world, zone, convoy);
    if (risk.closed) {
      convoy.blocked++;
      if (convoy.blocked < 4) {
        result.push(convoy);
        continue;
      }
      const port = world.military.territory.get(convoy.from);
      const returned = port.controllerId === convoy.country;
      const state = world.colonies[convoy.colonyId];
      const outcome = returned ? 'returned' : 'lost';
      for (const [good, amount] of Object.entries(convoy.cargo)) {
        if (returned) state.stocks[good] += amount;
        colonialLedger(world, convoy.country, good)[outcome] += amount;
      }
      if (convoy.specie) {
        if (returned) state.treasury += convoy.specie;
        colonialRemittances(world, convoy.country)[outcome] += convoy.specie;
      }
      state.last = { outcome, goods: convoy.cargo, timestamp: world.time.timestamp,
        ...(convoy.specie === undefined ? {} : { specie: convoy.specie }) };
      worldDecision(world, 'convoy-interrupted', [convoy.country], world.colonyRules[convoy.colonyId].name + 'の船団が' +
        (returned ? '封鎖により帰港。' : '積荷を喪失。'));
      continue;
    }
    convoy.blocked = 0;
    if (risk.raid) {
      for (const [good, amount] of Object.entries(convoy.cargo)) {
        const lost = Math.floor(amount * risk.raid);
        convoy.cargo[good] -= lost;
        colonialLedger(world, convoy.country, good).lost += lost;
      }
      if (convoy.specie) {
        const seized = Math.floor(convoy.specie * risk.raid);
        convoy.specie -= seized;
        colonialRemittances(world, convoy.country).lost += seized;
      }
      if (!convoy.raided) {
        convoy.raided = true;
        worldDecision(world, 'convoy-raided', [convoy.country], world.colonyRules[convoy.colonyId].name + 'の船団が通商破壊を受けました。');
      }
    }
    if (++convoy.elapsed >= convoy.days) {
      landConvoy(world, convoy);
      continue;
    }
    result.push(convoy);
  }
  world.ocean.convoys = result;
}

function colonialLocalEconomy(world, rule, state, administered, garrison, factor, capitalOpen) {
  const local = state.local;
  const region = administered.reduce((sum, id) => {
    const profile = world.population.provinces[id];
    sum.residents += world.nations.provinces[id].population;
    sum.workers += profile.workers;
    const terrain = world.military.provinces.get(id).terrain;
    sum.land += profile.workers * ({ 山岳: .72, 丘陵: .92, 沿岸: 1.07 }[terrain] ?? 1);
    return sum;
  }, { residents: 0, workers: 0, land: 0 });
  const openMarket = local.market === 'open';
  const production = Math.round(region.land * (.29 + (rule.goods.food ?? 0) * .7) * factor * (openMarket ? 1.13 : 1));
  const demand = Math.round(region.residents * .105 + garrison * .05);
  const available = Math.floor(local.food * .998) + production;
  const consumption = Math.min(available, demand);
  const shortfall = demand - consumption;
  const reserve = available - consumption;
  const foodCargo = capitalOpen && Object.hasOwn(rule.goods, 'food') ?
    Math.min(Math.max(0, reserve - demand * (openMarket ? 16 : 8)), Math.round(region.workers * rule.goods.food * factor)) : 0;
  const ceiling = Math.max(0, demand * 28);
  const price = Math.round((local.price + Math.min(240, Math.max(72,
    111 + 124 * shortfall / Math.max(1, demand) - 24 * reserve / Math.max(1, ceiling) + (capitalOpen ? 0 : 20)))) / 2);
  const expense = capitalOpen ? Math.round(region.residents * (.00075 + state.autonomy * .000006) + garrison * .018) : 0;
  const closing = Math.min(ceiling, reserve - foodCargo);
  Object.assign(local, { residents: region.residents, workers: region.workers, garrison, production, consumption,
    shortfall, openingFood: local.food, spoilage: local.food + production - available,
    discarded: reserve - foodCargo - closing, loaded: foodCargo, food: closing, price, expense });
  return { foodCargo, openMarket };
}

function emancipateColony(world, state) {
  state.bondage = false;
  state.unrest = limitColony(state.unrest - 23);
  state.transitionUntil = world.time.timestamp + 120 * colonyDay;
}

export function nationalColonyAuthority(world, actor) {
  return Object.values(world.colonyRules ?? {}).filter(rule => {
    const port = colonyAuthority(world, rule);
    return port.ownerId === actor && port.controllerId === actor && !world.colonies[rule.id].independent;
  }).map(rule => rule.id);
}

export function applyColonialStatute(world, actor, effects) {
  for (const id of nationalColonyAuthority(world, actor)) {
    const state = world.colonies[id];
    if (effects.emancipation && state.bondage) emancipateColony(world, state);
    if (effects.colonialAutonomy) state.autonomy = Math.max(state.autonomy, 48);
  }
}

export function advanceColonies(world, routeBetween, riskAt) {
  if (!world.colonies) return [];
  advanceConvoys(world, riskAt);
  const today = Math.floor(world.time.timestamp / colonyDay);
  const changes = [];
  const station = new Map();
  if (world.atlasEdition === 'expanded') for (const army of world.military.troops.values()) {
    if (!army.embarked && !army.battleId && world.military.provinces.get(army.provinceId)?.overseas &&
        world.military.territory.get(army.provinceId)?.controllerId === army.countryId) {
      station.set(army.provinceId, (station.get(army.provinceId) ?? 0) + army.soldiers);
    }
  }
  for (const [id, rule] of Object.entries(world.colonyRules)) {
    const state = world.colonies[id];
    const authority = colonyAuthority(world, rule);
    const country = authority.ownerId;
    if (state.independent) continue;
    const relieved = !state.bondage && (state.transitionUntil ?? -Infinity) <= world.time.timestamp;
    const administered = rule.provinces.filter(province => {
      const row = world.military.territory.get(province);
      return row.ownerId === country && row.controllerId === country;
    });
    const workers = administered.reduce((sum, key) => sum + world.population.provinces[key].workers, 0);
    const garrison = administered.reduce((sum, key) => sum + (station.get(key) ?? 0), 0);
    const rates = world.nations.states[country];
    const distress = Math.max(0, (rates.market.food - 118) * .47) + rates.fatigue * .11;
    const local = state.local;
    const open = authority.ownerId === authority.controllerId;
    const impact = local ? Math.max(0, local.price - 105) * .26 - (local.market === 'open' ? 7 : 0) -
      Math.min(9, garrison / 150) : 0;
    const pressure = 31 + distress + impact + statuteEffect(world, country, 'colonialStrain') + (state.bondage ? 26 : -12) - state.autonomy * .29 +
      (authority.ownerId === authority.controllerId ? 0 : 25) +
      (rule.successor && world.time.timestamp >= Date.UTC(1791, 7, 22) && state.bondage ? 31 : 0);
    state.unrest = limitColony(state.unrest + (pressure - state.unrest) * .055);
    if (local) {
      const grievance = state.unrest + state.autonomy * .25 - (local.market === 'open' ? 12 : 0) - Math.min(20, garrison / 90);
      local.petition = Math.round(limitColony(local.petition + Math.max(-2, Math.min(2, (grievance - 69) / 9))));
    }
    state.highDays = state.unrest >= 76 ? state.highDays + 1 : 0;
    if (rule.successor && state.highDays >= 18) {
      const revolt = colonyTransfer(world, rule, country, true);
      if (revolt.length) {
        changes.push(...revolt);
        continue;
      }
    }
    const factor = Math.max(.18, (1 - state.unrest * .006)) * (!state.bondage && !relieved ? .82 : 1);
    const colonial = local ? colonialLocalEconomy(world, rule, state, administered, garrison, factor, open) : null;
    const tax = Math.round(workers * .011 * factor * (1 - state.autonomy * .009) * (.45 + .55 * fiscalReadiness(rates, 'colonial')) *
      (colonial?.openMarket ? .75 : 1));
    state.lastTax = tax;
    state.treasury += tax;
    if (local) {
      local.expense = Math.min(state.treasury, local.expense);
      state.treasury -= local.expense;
    }
    for (const [good, units] of Object.entries(rule.goods)) {
      const output = colonial && good === 'food' ? colonial.foodCargo : Math.round(workers * units * factor * (colonial?.openMarket ? .82 : 1));
      state.stocks[good] = Math.min(Math.max(300, workers * 2), Math.floor(state.stocks[good] * .996) + output);
    }
    if (today % 7 !== 0) continue;
    if (local) {
      if (state.auto) charterCargo(world, country, rule, state, routeBetween);
      continue;
    }
    const account = nationalAccount(world, country);
    const reserve = Math.round(state.treasury * .8);
    if (administered.includes(rule.port) && reserve) {
      state.treasury -= reserve;
      account.treasury += reserve;
      rates.transfers.colonialIncome = (rates.transfers.colonialIncome ?? 0) + reserve;
    }
    if (state.auto) charterCargo(world, country, rule, state, routeBetween);
  }
  return changes;
}

export function coloniesView(world, actor) {
  if (!world.colonies) return undefined;
  const rows = [];
  for (const [id, rule] of Object.entries(world.colonyRules)) {
    const authority = colonyAuthority(world, rule);
    if (authority.ownerId !== actor && rule.owner !== actor) continue;
    const population = rule.provinces.reduce((sum, key) => sum + world.nations.provinces[key].population, 0);
    rows.push({ id, name: rule.name, port: world.military.provinces.get(rule.port).name, population,
      owned: authority.ownerId === actor && authority.controllerId === actor,
      successor: rule.successor ?? (canNegotiateColony(world, rule, world.colonies[id]) ? true : undefined),
      ...world.colonies[id] });
  }
  return { rows, totals: world.ocean.totals[actor] ?? {}, remittances: world.ocean.remittances?.[actor],
    convoys: world.ocean.convoys.filter(row => row.country === actor) };
}

export function restoreColonies(world, data) {
  if (!data || Object.keys(data).length !== Object.keys(world.colonies).length) throw Error('海外領セーブが無効です。');
  for (const [id, original] of Object.entries(world.colonies)) {
    const saved = data[id];
    if (!saved || !saved.stocks || Object.keys(original.stocks).some(good =>
      !Number.isSafeInteger(saved.stocks[good]) || saved.stocks[good] < 0) ||
      !Number.isFinite(saved.autonomy) || !Number.isFinite(saved.unrest) ||
      typeof saved.bondage !== 'boolean' || typeof saved.independent !== 'boolean' || typeof saved.auto !== 'boolean') {
      throw Error('海外領セーブが無効です。');
    }
    if (original.local && (!['monopoly', 'open'].includes(saved.local?.market) ||
      ['food', 'price', 'garrison', 'residents', 'workers', 'production', 'consumption', 'shortfall', 'expense', 'openingFood', 'spoilage', 'discarded', 'loaded', 'petition']
        .some(key => !Number.isSafeInteger(saved.local[key]) || saved.local[key] < 0) || saved.local.food !==
      saved.local.openingFood + saved.local.production - saved.local.consumption - saved.local.spoilage - saved.local.discarded - saved.local.loaded)) {
      throw Error('現地市場セーブが無効です。');
    }
  }
  world.colonies = data;
}
import { cabinetStrength } from './cabinet-policy.js';
