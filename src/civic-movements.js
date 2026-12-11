const movementLevels = ['quiet', 'organizing', 'demands', 'standoff', 'protest', 'split', 'armed'];
export const movementNames = { quiet: '沈静', organizing: '組織化', demands: '改革要求', standoff: '政府と対立',
  protest: '大規模抗議', split: '勢力の分裂', armed: '武装蜂起' };
const movementBound = value => Math.max(0, Math.min(100, value));

export function civicMovement(day) {
  return { stage: 'quiet', since: day, organization: 0, radicalism: 0, demand: null, cooldown: day };
}

export function civicGrievances(pressures, legitimacy) {
  return { food: Math.round(pressures.food), tax: Math.round(pressures.tax + pressures.fiscal),
    draft: Math.round(pressures.levy), rights: Math.round(pressures.law + pressures.backlash),
    government: Math.round(Math.max(0, 60 - legitimacy)) };
}

export function postwarMandate(region, outcome, day) {
  const grievances = region.rebellion?.mandate ?? region.movement.grievances;
  if (!grievances) return;
  region.settlement = { outcome, day, grievances: { ...grievances }, breachDays: 0 };
}

export function civicSettlementValid(record, day) {
  return record === undefined || record && typeof record.outcome === 'string' && Number.isSafeInteger(record.day) && record.day <= day &&
    Number.isSafeInteger(record.breachDays) && record.breachDays >= 0 && ['food', 'tax', 'draft', 'rights', 'government']
      .every(key => Number.isSafeInteger(record.grievances?.[key]));
}

export function advanceCivicMovement(region, day, unrest, pressures, thresholds, legitimacy) {
  const movement = region.movement;
  if (region.rebellion || day < movement.cooldown) return false;
  const start = thresholds.petition - 5;
  const grievances = movement.grievances = civicGrievances(pressures, legitimacy);
  const demands = ['food', 'tax', 'draft', 'rights'];
  const demand = demands.reduce((highest, key) => grievances[key] > grievances[highest] ? key : highest);
  const settlement = region.settlement;
  if (settlement) {
    const breach = Object.entries(grievances).some(([key, weight]) => weight >= 18 && weight - settlement.grievances[key] >= (key === 'government' ? 22 : 12));
    settlement.breachDays = breach && unrest >= thresholds.petition ? settlement.breachDays + 1 : 0;
  }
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
  return movement.stage === 'split' && movement.organization >= 68 && movement.radicalism >= 49 &&
    (!settlement || settlement.breachDays >= 24);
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
