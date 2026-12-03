export const ROUND_HOURS = 3;
export const MAX_ROUNDS = 12;
export const RETREAT_MORALE = 24;
const DEFENSE = { 平地: 1.05, 丘陵: 1.18, 山岳: 1.35, 沿岸: 1.12 };
export const BATTLE_SIDES = ['player', 'enemy'];

function average(rows, name, soldiers) {
  return rows.reduce((sum, row) => sum + row.soldiers * row[name], 0) / soldiers;
}

export function battleStrength(armies, terrain, defending, getSupply, getGeneral) {
  const terrainFactor = defending ? DEFENSE[terrain] ?? 1 : 1;
  const rows = armies.map(army => {
    const { morale, soldiers } = army;
    const supply = getSupply(army).level;
    const general = getGeneral(army.generalId);
    const moraleFactor = .45 + .55 * morale / 100;
    const supplyFactor = .5 + .5 * supply / 100;
    const commandFactor = .9 + .05 * (general?.command ?? 0);
    return {
      soldiers, morale, supply, moraleFactor, supplyFactor, commandFactor,
      power: soldiers * moraleFactor * supplyFactor * terrainFactor * commandFactor,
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
    power: rows.reduce((sum, row) => sum + row.power, 0),
  };
}

export function fightRound(armies, own, opponent, onLoss) {
  const pressure = opponent.power / (own.power + opponent.power);
  const lossRate = .006 + .024 * pressure;
  const moraleLoss = 1.5 + 12 * pressure + 1.6 * (1 - own.supply / 100);
  let losses = 0;
  for (const army of armies) {
    const lost = Math.min(army.soldiers, Math.max(1, Math.round(army.soldiers * lossRate)));
    army.soldiers -= lost;
    onLoss?.(army.countryId, lost);
    army.morale = Math.max(0, army.morale - moraleLoss);
    losses += lost;
  }
  return losses;
}
