const movementLevels = ['quiet', 'organizing', 'demands', 'standoff', 'protest', 'split', 'armed'];
export const movementNames = { quiet: '沈静', organizing: '組織化', demands: '改革要求', standoff: '政府と対立',
  protest: '大規模抗議', split: '勢力の分裂', armed: '武装蜂起' };
const movementBound = value => Math.max(0, Math.min(100, value));

export function civicMovement(day) {
  return { stage: 'quiet', since: day, organization: 0, radicalism: 0, demand: null, cooldown: day };
}

export function advanceCivicMovement(region, day, unrest, pressures, thresholds, legitimacy) {
  const movement = region.movement;
  if (region.rebellion || day < movement.cooldown) return false;
  const start = thresholds.petition - 5;
  const demand = [
    ['food', pressures.food],
    ['tax', pressures.tax + pressures.fiscal],
    ['draft', pressures.levy],
    ['rights', pressures.law + pressures.backlash],
  ].sort((a, b) => b[1] - a[1])[0][0];
  const organizing = unrest >= start;
  movement.organization = movementBound(movement.organization + (organizing ?
    1.3 + (unrest - start) * .19 : -2.4));
  movement.radicalism = movementBound(movement.radicalism + (unrest >= thresholds.petition ?
    (unrest - thresholds.petition) * .19 + (55 - legitimacy) * .035 - .2 : -2));
  if (organizing) movement.demand = demand;
  if (!movement.organization) movement.demand = null;
  const target = movement.organization >= 61 && movement.radicalism >= 44 && unrest >= thresholds.riot ? 5 :
    movement.organization >= 44 && unrest >= thresholds.riot ? 4 :
    movement.organization >= 34 && movement.radicalism >= 21 && unrest >= thresholds.petition ? 3 :
    movement.organization >= 20 && unrest >= thresholds.petition ? 2 :
    movement.organization >= 6 && organizing ? 1 : 0;
  const current = movementLevels.indexOf(movement.stage);
  const upcoming = current + Math.sign(target - current);
  if (target !== current && (target < current || day - movement.since >= 3)) {
    movement.stage = movementLevels[upcoming];
    movement.since = day;
  }
  return movement.stage === 'split' && movement.organization >= 68 && movement.radicalism >= 49;
}

export function coolCivicMovement(region, day, delay, strength) {
  const movement = region.movement;
  movement.organization = movementBound(movement.organization - strength);
  movement.radicalism = movementBound(movement.radicalism - strength);
  if (delay) movement.cooldown = Math.max(movement.cooldown, day + delay);
  if (movement.organization < 16) {
    movement.stage = 'quiet';
    movement.since = day;
    movement.demand = null;
  }
}
