import { HOUR_MS } from './world.js';

const careerDay = 24 * HOUR_MS;
const bonaparte = 'napoleon';
const french = 'fr';

export function newNapoleonCareer(at) {
  return { commissionedAt: at, status: 'commissioned', days: 0, commandDays: 0, fieldDays: 0, peak: 0,
    victories: 0, defeats: 0, occupations: {}, record: [], merit: 0, trust: 50, armySupport: 20,
    fame: 0, lastCommand: null, officeSince: null };
}

function activeNapoleonArmy(world) {
  return [...world.military.troops.values()].find(army =>
    army.countryId === french && army.generalId === bonaparte && army.soldiers > 0 && !army.embarked);
}

export function commissionBonaparteCommand(world) {
  const military = world.military;
  const hostilities = military.hostilities.get(french);
  const rank = army => {
    const area = military.territory.get(army.provinceId);
    const border = military.neighbors.get(army.provinceId).some(edge => edge.kind !== 'sea' &&
      military.territory.get(edge.to).controllerId !== french);
    const front = military.neighbors.get(army.provinceId).some(edge => edge.kind !== 'sea' &&
      hostilities?.has(military.territory.get(edge.to).controllerId));
    return Math.min(10000, army.soldiers) / 1000 + army.morale / 18 +
      (hostilities?.has(area.controllerId) || front ? 18 : border ? 6 : 0) + (army.order?.kind === 'march' ? 3 : 0);
  };
  const army = [...military.troops.values()].filter(row => row.countryId === french && row.soldiers >= 700 && !row.battleId && !row.embarked)
    .sort((a, b) => rank(b) - rank(a))[0];
  if (army) army.generalId = bonaparte;
}

export function markBonaparteBattle(world, battle, army) {
  const career = world.history?.people.napoleon;
  if (!career || career.status === 'exiled' || army.countryId !== french || army.generalId !== bonaparte ||
      !battle.countries?.includes(french) || army.soldiers < 700) return;
  battle.bonaparte = { armyId: army.id, soldiers: army.soldiers, side: battle.countries[0] === french ? 'player' : 'enemy' };
}

export function recordBonaparteBattle(world, battle) {
  const career = world.history?.people.napoleon;
  const command = battle.bonaparte;
  if (!career || !command || career.record.some(row => row.id === battle.id)) return;
  const won = battle.winner === command.side;
  const lost = Boolean(battle.winner && !won);
  if (won) career.victories++;
  if (lost) career.defeats++;
  const achievement = Math.min(13, 5 + Math.floor(command.soldiers / 1800));
  career.merit = Math.max(0, Math.min(85, career.merit + (won ? achievement : lost ? -8 : 0)));
  career.trust = Math.max(0, Math.min(100, career.trust + (won ? 9 : lost ? -13 : 0)));
  career.armySupport = Math.max(0, Math.min(100, career.armySupport + (won ? 9 : lost ? -10 : 0)));
  career.fame = Math.max(0, Math.min(100, career.fame + (won ? achievement + 3 : lost ? -6 : 0)));
  career.record.push({ id: battle.id, at: battle.endedAt, provinceId: battle.provinceId,
    troops: command.soldiers, result: won ? 'victory' : lost ? 'defeat' : 'draw' });
  if (career.record.length > 24) career.record.shift();
  const army = world.military.troops.get(command.armyId);
  if (lost && (career.trust < 22 || !army?.soldiers)) {
    career.status = !army?.soldiers && battle.surrendered[command.side] ? 'exiled' : 'relieved';
    if (army?.generalId === bonaparte) army.generalId = null;
    if (career.status === 'exiled') world.military.generals.delete(bonaparte);
  }
}

export function recordBonaparteObjective(world, army, province, previousController) {
  const career = world.history?.people.napoleon;
  if (!career || career.status === 'exiled' || army.countryId !== french || army.generalId !== bonaparte ||
      army.soldiers < 1000 || province.controllerId !== french || career.occupations[province.id]) return;
  const key = french < previousController ? french + ':' + previousController : previousController + ':' + french;
  const pair = world.relations?.pairs[key];
  if (!pair?.war) return;
  const target = pair.war.aims?.fr?.provinceId === province.id;
  const fortress = world.land?.forts[province.id] ?? 0;
  const capital = world.nations.states[previousController].government.capital === province.id;
  career.occupations[province.id] = { at: world.time.timestamp, objective: target, fortress, capital };
  career.merit = Math.min(85, career.merit + (target ? 9 : capital || fortress ? 6 : 3));
  career.trust = Math.min(100, career.trust + 4);
  career.fame = Math.min(100, career.fame + (target ? 9 : 4));
  career.armySupport = Math.min(100, career.armySupport + 3);
}

export function advanceBonaparteCareer(world) {
  const career = world.history.people.napoleon;
  if (!career || career.status === 'exiled') return;
  career.days++;
  const army = activeNapoleonArmy(world);
  const ruler = ['consulate', 'empire'].includes(world.nations.states.fr.regime) && career.officeSince !== null;
  if (army) {
    career.status = ruler ? 'ruler' : 'commanding';
    career.lastCommand = world.time.timestamp;
    career.commandDays++;
    career.peak = Math.max(career.peak, army.soldiers);
    const controller = world.military.territory.get(army.provinceId)?.controllerId;
    const enemies = world.military.hostilities.get(french);
    const deployed = army.battleId || army.order?.kind === 'march' || enemies?.has(controller) ||
      world.military.neighbors.get(army.provinceId).some(edge =>
        edge.kind !== 'sea' && enemies?.has(world.military.territory.get(edge.to).controllerId));
    if (deployed && enemies?.size && army.soldiers >= 1000 && army.morale >= 42) {
      career.fieldDays++;
      if (career.fieldDays % 21 === 0) {
        career.merit = Math.min(85, career.merit + 1);
        career.armySupport = Math.min(100, career.armySupport + 2);
        career.trust = Math.min(100, career.trust + 1);
      }
    }
  } else if ((career.status === 'commanding' || career.status === 'ruler') && !ruler) career.status = 'relieved';
  if (!army && !ruler && career.days % 45 === 0) {
    career.armySupport = Math.max(0, career.armySupport - 1);
    career.fame = Math.max(0, career.fame - 1);
  }
}

export function napoleonPoliticalBasis(world, politics, society) {
  const career = world.history.people.napoleon;
  if (!career) return null;
  const army = activeNapoleonArmy(world);
  const credibleService = career.victories > 0 || Object.keys(career.occupations).length >= 2;
  const seats = politics?.seats ?? world.institutions.fr.seats;
  const approval = Object.entries(seats).reduce((sum, [faction, number]) => {
    const favor = { constitutional: .72, aristocrats: .25, popular: .38, rural: .64 };
    return sum + number * (favor[faction] ?? .48);
  }, 0);
  const unrest = society ? [...society.regions.values()].reduce((sum, region) => sum + region.previousUnrest, 0) /
    Math.max(1, society.regions.size) : Math.max(0, (world.nations.states.fr.market.food - 65) * .65);
  const militarySupport = Math.round(career.armySupport + (army?.soldiers >= 1600 ? (army.morale - 55) / 4 : -10));
  const legislative = Math.round(approval + career.trust * .25 + Math.min(career.fame, 65) * .16 -
    (world.nations.states.fr.fatigue ?? 0) * .17);
  const reputation = Math.round(career.merit + career.fame * .25);
  return { ...career, army: army?.name ?? null, troops: army?.soldiers ?? 0, credibleService,
    militarySupport, legislative, reputation, publicSupport: Math.round(100 - unrest + career.fame * .18) };
}

export function napoleonInOffice(world, regime) {
  const career = world.history.people.napoleon;
  if (!career) return;
  if (regime === 'consulate') {
    career.officeSince = world.time.timestamp;
    career.status = 'ruler';
  } else if (regime === 'empire') career.status = 'ruler';
  else if (career.status === 'ruler') career.status = activeNapoleonArmy(world) ? 'commanding' : 'relieved';
}
