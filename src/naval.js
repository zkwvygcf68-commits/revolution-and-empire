import { personalAdmiral } from './people.js';
import { recordTreatyNavalLoss } from './war-aims.js';
import { fiscalReadiness } from './finance.js';
import { regionalDevelopmentEffect } from './technology-rollout.js';
import { HOUR_MS } from './world.js';
import { apportion, nationalAccount } from './nations.js';
import { reconcilePopulation } from './population.js';
import { worldDecision } from './relations.js';

const oceanDay = 24 * HOUR_MS;
const reserveDaysAtSea = 28;
const navalClamp = (value, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, value));

export function setupNaval(world, rules) {
  world.navalRules = rules;
  world.navalManifests = new WeakMap();
  world.ocean = { nextProject: 1, projects: [], battles: [], totals: {}, convoys: [], nextConvoy: 1 };
  migrateFleets(world);
}

export function migrateFleets(world) {
  if (!world.ocean) return;
  for (const fleet of world.maritime.fleets) {
    initializeFlotilla(world, fleet);
  }
}

function initializeFlotilla(world, fleet) {
  const classes = world.navalRules.classes;
  const ids = Object.keys(classes);
  const weights = world.navalRules.formations[fleet.mission === 'patrol' ? 'battle' : 'escort'];
  const counts = apportion(fleet.ships, ids.map(id => weights[id]));
  fleet.hulls = Object.fromEntries(ids.map((id, index) => [id, counts[index]]));
  fleet.integrity = 100;
  fleet.navalMorale = 82;
  fleet.training = 75;
  fleet.navalSupply = 100;
  fleet.navalRest = null;
  fleet.rations = 0;
}

function fleetManifest(world, fleet) {
  const empty = { capacity: 0, crew: 0, fire: 0, hull: 0, upkeep: 0, privateers: 0 };
  if (!fleet.hulls) return { ...empty, capacity: fleet.ships * 850, fire: fleet.ships, hull: fleet.ships, upkeep: fleet.ships * 36 };
  const previous = world.navalManifests.get(fleet);
  if (previous?.ships === fleet.ships) return previous.manifest;
  for (const [id, count] of Object.entries(fleet.hulls)) {
    const spec = world.navalRules.classes[id];
    if (!spec) continue;
    empty.capacity += count * spec.hold;
    empty.crew += count * spec.crew;
    empty.fire += count * spec.fire;
    empty.hull += count * spec.hull;
    empty.upkeep += count * spec.upkeep;
    if (id === 'privateer') empty.privateers += count;
  }
  world.navalManifests.set(fleet, { ships: fleet.ships, manifest: empty });
  return empty;
}

export function navalCapacity(world, fleet) {
  return fleetManifest(world, fleet).capacity;
}

export function flotillaPower(world, fleet) {
  const escort = fleet.mission === 'escort' ? 1.25 : 1;
  if (!world.ocean || !fleet.hulls) return fleet.ships * escort;
  const { fire, hull } = fleetManifest(world, fleet);
  const appointed = personalAdmiral(world, fleet);
  const admiral = appointed ? appointed.abilities.military / 2 : world.navalRules.admirals[fleet.id]?.command ?? 3;
  return (fire * .85 + hull * .15) * escort * (.65 + fleet.integrity * .0035) *
    (.70 + fleet.navalMorale * .003) * (.88 + fleet.training * .0016) *
    (.55 + fleet.navalSupply * .0045) * (.88 + admiral * .04);
}

export function flotillaUpkeep(world, fleet) {
  return fleetManifest(world, fleet).upkeep;
}

export function flotillaRations(world, fleet) {
  return Math.round(fleetManifest(world, fleet).crew * .07);
}

export function flotillaLoading(world, fleet, departure = false) {
  const daily = flotillaRations(world, fleet);
  return Math.max(0, Math.min(daily * (departure ? reserveDaysAtSea : 3), daily * reserveDaysAtSea - (fleet.rations ?? 0)));
}

function rationLedger(fleet) {
  return fleet.rationLedger ??= { loaded: 0, consumed: 0, lost: 0 };
}

export function provisionFlotilla(world, fleet, departure = false) {
  const account = nationalAccount(world, fleet.countryId);
  const ration = Math.min(flotillaLoading(world, fleet, departure), account.food);
  if (!ration) return 0;
  fleet.rations = (fleet.rations ?? 0) + ration;
  rationLedger(fleet).loaded += ration;
  account.food -= ration;
  const transfers = world.nations.states[fleet.countryId].transfers;
  transfers.navalFood = (transfers.navalFood ?? 0) + ration;
  return ration;
}

export function flotillaView(world, fleet) {
  if (!world.ocean) return fleet;
  const manifest = fleetManifest(world, fleet);
  const admiral = personalAdmiral(world, fleet);
  return { ...fleet, capacity: manifest.capacity, crew: manifest.crew, rationDays: (fleet.rations ?? 0) / Math.max(1, flotillaRations(world, fleet)),
    power: Math.round(flotillaPower(world, fleet) * 10) / 10,
    admiralId: admiral?.id ?? null, admiral: admiral?.name ?? world.navalRules.admirals[fleet.id]?.name };
}

function navalProjectQuote(world, fleet, command, portIsOpen) {
  const { action, portId, shipClass } = command;
  if (!fleet || !['build', 'repair'].includes(action)) return { error: '艦隊と整備計画を選んでください。' };
  const port = world.military.provinces.get(portId);
  const zone = world.maritime.zones.get(fleet.zone);
  if (fleet.order || !port?.port || !zone.ports.includes(portId) || !portIsOpen(world, fleet, portId)) {
    return { error: '艦隊がいる海域に開港中の自国港が必要です。' };
  }
  if (world.ocean.projects.some(project => !project.completedAt &&
      (project.portId === portId || project.fleetId === fleet.id))) return { error: 'この港または艦隊では既に作業中です。' };
  const account = nationalAccount(world, fleet.countryId);
  let plan;
  if (action === 'build') {
    const spec = Object.hasOwn(world.navalRules.classes, shipClass) && world.navalRules.classes[shipClass];
    if (!spec) return { error: '艦種を選んでください。' };
    if (fleet.ships >= 36) return { error: '一艦隊の上限は36隻です。' };
    plan = { action, shipClass, cash: spec.cash, days: spec.days, materials: spec.materials, title: spec.name + 'を建造', crew: spec.crew };
  } else {
    const damage = 100 - fleet.integrity;
    if (!fleet.ships || damage < 2) return { error: '修理が必要な艦隊を選んでください。' };
    const hull = fleetManifest(world, fleet).hull;
    plan = { action, cash: Math.ceil(damage * hull * 8), days: Math.max(2, Math.ceil(damage / 5)),
      materials: { timber: Math.ceil(damage * hull * .27), iron: Math.ceil(damage * hull * .09) },
      title: '艦隊の修理', crew: 0 };
  }
  plan.days = Math.max(2, Math.ceil(plan.days * (1 - regionalDevelopmentEffect(world, fleet.countryId, portId, 'shipyard'))));
  const error = world.time.ended ? 'キャンペーンは終了しています。' :
    account.treasury < plan.cash || account.civilianWorkers < plan.crew ||
    Object.entries(plan.materials).some(([good, qty]) => account[good] < qty) ? '国庫、資材、または乗員が不足しています。' : '';
  return { ...plan, error };
}

export function orderYard(world, actor, command, portIsOpen) {
  if (!world.ocean) return { error: '全期間キャンペーンで利用できます。' };
  const fleet = world.maritime.fleets.find(row => row.id === command.fleetId && row.countryId === actor);
  const plan = navalProjectQuote(world, fleet, command, portIsOpen);
  if (plan.error || command.preview) return plan;
  const account = nationalAccount(world, actor);
  account.treasury -= plan.cash;
  for (const [good, qty] of Object.entries(plan.materials)) account[good] -= qty;
  account.civilianWorkers -= plan.crew;
  account.civilianPopulation -= plan.crew;
  if (plan.crew) reconcilePopulation(world, actor);
  const project = { ...plan, id: world.ocean.nextProject++, portId: command.portId, fleetId: fleet.id, actor,
    started: world.time.timestamp, remaining: plan.days, completedAt: null, blocked: false };
  world.ocean.projects.push(project);
  if (plan.action === 'repair') fleet.order = { kind: 'yard', projectId: project.id };
  world.economy.revision++;
  world.maritime.supplyCache.clear();
  return { title: plan.title + 'を開始', projectId: project.id };
}

export function advanceYards(world, portIsOpen) {
  if (!world.ocean) return;
  for (const project of world.ocean.projects) {
    if (project.completedAt !== null) continue;
    const fleet = world.maritime.fleets.find(row => row.id === project.fleetId);
    project.blocked = !portIsOpen(world, fleet, project.portId);
    if (project.blocked || world.time.timestamp - project.started < oceanDay || --project.remaining > 0) continue;
    if (project.action === 'repair') {
      fleet.integrity = 100;
      fleet.navalMorale = Math.max(60, fleet.navalMorale);
      fleet.order = null;
    } else {
      fleet.hulls[project.shipClass]++;
      fleet.ships++;
    }
    project.completedAt = world.time.timestamp;
    worldDecision(world, 'shipyard', [fleet.countryId], fleet.name + 'で' + project.title + 'が完了。');
  }
  const completed = world.ocean.projects.filter(project => project.completedAt !== null).slice(-20);
  world.ocean.projects = [...completed, ...world.ocean.projects.filter(project => project.completedAt === null)];
}

export function sustainFlotillas(world, resupply) {
  if (!world.ocean) return;
  for (const fleet of world.maritime.fleets) {
    if (!fleet.ships) continue;
    const harbor = resupply(world, fleet);
    const demand = flotillaRations(world, fleet);
    if (harbor) provisionFlotilla(world, fleet);
    const food = Math.min(demand, fleet.rations ?? 0);
    if (food) {
      fleet.rations -= food;
      rationLedger(fleet).consumed += food;
    }
    const funding = fiscalReadiness(world.nations.states[fleet.countryId], 'navy');
    fleet.training = navalClamp(fleet.training + (funding - 1) * .32, 38, 100);
    if (funding < .8) fleet.integrity = navalClamp(fleet.integrity - (.8 - funding) * .28, 45, 100);
    fleet.navalSupply = navalClamp(fleet.navalSupply + (food === demand ? (harbor ? 6 : 2) : -4));
    fleet.navalMorale = navalClamp(fleet.navalMorale + (food === demand && harbor ? 1 : fleet.navalSupply < 35 ? -.8 : 0), 30, 95);
  }
}

function damageSquadron(world, fleet, hits) {
  fleet.integrity = navalClamp(fleet.integrity - hits, 0, 100);
  fleet.navalMorale = navalClamp(fleet.navalMorale - hits * .43, 20, 100);
  if (!fleet.ships || fleet.integrity >= 46) return null;
  const types = Object.keys(fleet.hulls).filter(id => fleet.hulls[id]);
  const shipClass = types.sort((a, b) => world.navalRules.classes[b].fire - world.navalRules.classes[a].fire)[0];
  fleet.hulls[shipClass]--;
  fleet.ships--;
  if (!fleet.ships && fleet.rations) {
    rationLedger(fleet).lost += fleet.rations;
    fleet.rations = 0;
  }
  fleet.integrity = Math.min(77, fleet.integrity + 28);
  return shipClass;
}

export function resolveFleetEngagement(world, zone, forces, opponents) {
  const [a, b] = opponents;
  const sides = opponents.map(id => forces.filter(fleet => fleet.countryId === id && fleet.ships &&
    (fleet.navalRest ?? -Infinity) <= world.time.timestamp).sort((first, second) => flotillaPower(world, second) - flotillaPower(world, first)));
  const power = sides.map(side => side.reduce((sum, fleet) => sum + flotillaPower(world, fleet), 0));
  if (power.some(amount => amount <= 0)) return null;
  const damage = power.map((own, i) => Math.round(navalClamp(3 + 12 * power[1 - i] / (own + power[1 - i]), 4, 14)));
  const losses = sides.map((side, i) => damageSquadron(world, side[0], damage[i]));
  recordTreatyNavalLoss(world, a, b, losses);
  for (const side of sides) {
    const fleet = side[0];
    if (fleet.integrity < 59 || fleet.navalMorale < 47) fleet.navalRest = world.time.timestamp + oceanDay * 8;
  }
  const report = { at: world.time.timestamp, zoneId: zone.id, countries: [a, b], power: power.map(value => Math.round(value * 10) / 10), damage, losses };
  world.ocean.battles.unshift(report);
  world.ocean.battles.length = Math.min(24, world.ocean.battles.length);
  const summary = sides.map((side, i) => side[0].name + ' 船体 −' + damage[i] + (losses[i] ? '・' + world.navalRules.classes[losses[i]].name + '1隻喪失' : '')).join(' ／ ');
  worldDecision(world, 'naval-battle', [a, b], zone.name + 'で' + summary + '。');
  return summary;
}

export function verifyNavalSave(world, ocean) {
  const integer = value => Number.isSafeInteger(value) && value >= 0;
  const bounded = value => Number.isFinite(value) && value >= 0 && value <= 100;
  if (!ocean || !integer(ocean.nextProject) || !integer(ocean.nextConvoy) || !ocean.totals ||
      ['projects', 'battles', 'convoys'].some(key => !Array.isArray(ocean[key]))) throw Error('海軍セーブが無効です。');
  const ids = Object.keys(world.navalRules.classes);
  for (const fleet of world.maritime.fleets) {
    if (!fleet.hulls || !ids.every(id => integer(fleet.hulls[id])) ||
        ids.reduce((sum, id) => sum + fleet.hulls[id], 0) !== fleet.ships ||
        !['integrity', 'navalMorale', 'training', 'navalSupply'].every(key => bounded(fleet[key]))) throw Error('艦隊セーブが無効です。');
    const ledger = fleet.rationLedger;
    if ((fleet.rations !== undefined && !integer(fleet.rations)) ||
        (ledger ? !['loaded', 'consumed', 'lost'].every(key => integer(ledger[key])) ||
          ledger.loaded !== ledger.consumed + ledger.lost + fleet.rations : fleet.rations > 0)) throw Error('艦隊の食料台帳が無効です。');
  }
  const fleetIds = new Set(world.maritime.fleets.map(fleet => fleet.id));
  if (ocean.projects.some(row => !fleetIds.has(row.fleetId) || !world.military.provinces.get(row.portId)?.port || !integer(row.remaining))) {
    throw Error('造船計画が無効です。');
  }
  if (world.atlasEdition === 'expanded') {
    const afloat = {};
    for (const row of ocean.convoys) {
      if (!world.colonyRules[row.colonyId] || !world.nations.states[row.country] || !integer(row.specie) ||
          !integer(row.colonialFreight) || row.colonialFreight > row.fee || !integer(row.elapsed) || row.elapsed >= row.days ||
          !Array.isArray(row.zones) || !row.zones.length || row.zones.some(id => !world.maritime.zones.has(id))) {
        throw Error('輸送中の船団セーブが無効です。');
      }
      afloat[row.country] = (afloat[row.country] ?? 0) + row.specie;
    }
    const ledger = ocean.remittances;
    if (Object.keys(afloat).some(id => !ledger?.[id]) || Object.entries(ledger ?? {}).some(([id, row]) =>
      !world.nations.states[id] || !['dispatched', 'delivered', 'returned', 'lost'].every(key => integer(row?.[key])) ||
      row.dispatched !== row.delivered + row.returned + row.lost + (afloat[id] ?? 0))) throw Error('船団の送金記録が一致しません。');
  }
  world.ocean = ocean;
}
