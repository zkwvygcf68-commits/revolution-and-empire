export const ROUND_HOURS = 3;
export const MAX_ROUNDS = 12;
export const RETREAT_MORALE = 24;
const DEFENSE = { 平地: 1.05, 丘陵: 1.18, 山岳: 1.35, 沿岸: 1.12 };
export const BATTLE_SIDES = ['player', 'enemy'];

function average(rows, name, soldiers) {
  return rows.reduce((sum, row) => sum + row.soldiers * row[name], 0) / soldiers;
}

export function formationScreen(armies, getStats) {
  let men = 0, formed = 0, cover = 0;
  for (const army of armies) {
    const branch = getStats(army);
    men += army.soldiers;
    if (!branch) continue;
    formed += army.soldiers * branch.regulars * (army.land.organization / 100) * (army.land.training / 100);
    cover += army.soldiers * branch.screen;
  }
  return { formed: formed / Math.max(1, men), cover: cover / Math.max(1, men) };
}

function localTactics(army, branch, terrain, defending, crossing, enemy) {
  const confined = terrain === '山岳' || terrain === '森林';
  const broken = confined || terrain === '丘陵';
  const ammo = Math.min(army.land.roundAmmo ?? 1, army.land.fulfilled?.ammunition ?? 1);
  const hardGoing = confined ? .65 : broken ? .24 : .06;
  const resistance = Math.min(.9, enemy.formed * 1.6 + enemy.cover * .65);
  const mounted = -branch.mounted * hardGoing +
    (crossing || defending ? 0 : branch.shock * (confined ? .20 : .9) * (1 - resistance) * (army.land.fulfilled?.fodder ?? 1));
  const skirmish = branch.light * (broken ? .48 : .15) * ammo;
  const guns = branch.artillery * ((confined ? .12 : .46) * ammo - .28 * (1 - ammo));
  const pioneers = branch.engineers * (crossing ? .88 : broken && defending ? .36 : .08);
  return 1 + mounted + skirmish + guns + pioneers;
}

export function battleStrength(armies, terrain, defending, getSupply, getGeneral, operations) {
  const total = armies.reduce((sum, row) => sum + row.soldiers, 0);
  const width = operations ? ({ 山岳: 6500, 森林: 8200, 丘陵: 9200, 沿岸: 10800 }[terrain] ?? 13500) : total;
  const reserves = Math.max(0, total - width);
  const frontage = total ? (total - reserves * .68) / total : 1;
  const river = operations?.crossing && !defending ? .88 : 1;
  const terrainFactor = defending ? DEFENSE[terrain] ?? 1 : 1;
  const rows = armies.map(army => {
    const { morale, soldiers } = army;
    const supply = getSupply(army).level;
    const general = getGeneral(army.generalId);
    const moraleFactor = .45 + .55 * morale / 100;
    const supplyFactor = .5 + .5 * supply / 100;
    const commandFactor = .9 + .05 * (general?.command ?? 0);
    const branch = operations?.stats(army);
    const readiness = operations?.readiness(army) ?? 1;
    const encircled = operations?.surrounded(army) ?? false;
    const screening = branch?.screen ?? 0;
    const tactics = branch ? localTactics(army, branch, terrain, defending, river < 1, operations.enemy) : 1;
    const power = (branch?.power ?? 1) * readiness * frontage * river * tactics * (encircled ? .83 : 1);
    return {
      soldiers, morale, supply, moraleFactor, supplyFactor, commandFactor, readiness, screening, encircled, tactics,
      power: soldiers * moraleFactor * supplyFactor * terrainFactor * commandFactor * power,
    };
  });
  const soldiers = rows.reduce((sum, row) => sum + row.soldiers, 0);
  return {
    soldiers,
    armies: armies.map(army => army.name),
    generals: armies.map(army => getGeneral(army.generalId)?.name ?? '将軍未任命'),
    morale: soldiers ? average(rows, 'morale', soldiers) : 0,
    supply: soldiers ? average(rows, 'supply', soldiers) : 0,
    moraleFactor: soldiers ? average(rows, 'moraleFactor', soldiers) : 0,
    supplyFactor: soldiers ? average(rows, 'supplyFactor', soldiers) : 0,
    commandFactor: soldiers ? average(rows, 'commandFactor', soldiers) : 0,
    terrainFactor,
    ...(operations ? { width, reserves, frontage, river, readiness: soldiers ? average(rows, 'readiness', soldiers) : 0,
      tactics: soldiers ? average(rows, 'tactics', soldiers) : 1,
      screen: soldiers ? average(rows, 'screening', soldiers) : 0, encircled: rows.some(row => row.encircled) } : {}),
    power: rows.reduce((sum, row) => sum + row.power, 0),
  };
}

export function fightRound(armies, own, opponent, onLoss) {
  const pressure = opponent.power / Math.max(1, own.power + opponent.power);
  const lossRate = (.006 + .024 * pressure) * (own.frontage ?? 1);
  const moraleLoss = 1.5 + 12 * pressure + 1.6 * (1 - own.supply / 100);
  let losses = 0;
  for (const army of armies) {
    const lost = Math.min(army.soldiers, Math.max(1, Math.round(army.soldiers * lossRate)));
    army.soldiers -= lost;
    onLoss?.(army.countryId, lost);
    army.morale = Math.max(0, army.morale - moraleLoss);
    if (army.land) {
      army.land.organization = Math.max(0, army.land.organization - 3.5 - pressure * 5);
      army.land.fatigue = Math.min(100, army.land.fatigue + 3.8);
      army.land.kit = Math.max(0, army.land.kit - .6 - pressure);
    }
    losses += lost;
  }
  return losses;
}
