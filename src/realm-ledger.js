import { HOUR_MS } from './world.js';
import { worldDecision } from './relations.js';

export const realmDay = 24 * HOUR_MS;
export const realmYear = 365 * realmDay;

export function realmLedger(world) {
  world.realmCouncils ??= {};
  return world.realmCouncils;
}

export function realmGovernment(world, country) {
  const office = world.nations?.states[country]?.government;
  const area = world.military.territory.get(office?.seat);
  return Boolean(area?.controllerId === country && area.ownerId === country && office.status === 'stable' &&
    (office.reopensAt ?? -Infinity) <= world.time.timestamp);
}

export function recordRealmResolution(world, countries, title, detail) {
  worldDecision(world, 'realm-resolution', countries, title + '。' + detail);
  return { title, detail };
}

export function restoreRealmCouncils(world, saved) {
  if (saved === undefined) return;
  const invalid = () => { throw Error('固有制度のセーブが無効です。'); };
  if (!world.institutionRules?.realms || !saved || typeof saved !== 'object' || Array.isArray(saved) ||
      Object.keys(saved).some(key => !['westminster', 'empire', 'diets'].includes(key))) invalid();
  const time = n => Number.isSafeInteger(n) && n <= world.time.timestamp;
  const gb = saved.westminster;
  const empire = saved.empire;
  if (gb && (!Number.isSafeInteger(gb.nextElection) || !['tory','whig'].includes(gb.party) ||
    !gb.commons || ['tory','whig','independent'].some(id => !Number.isSafeInteger(gb.commons[id]) || gb.commons[id] < 0) ||
    Object.values(gb.commons).reduce((sum,n) => sum+n,0) !== 558 ||
    (gb.dissolvedAt !== undefined && (!time(gb.dissolvedAt) || gb.nextElection <= gb.dissolvedAt)) ||
    (gb.lastElection !== null && !time(gb.lastElection)) || !gb.grants ||
    Object.entries(gb.grants).some(([key,row]) => !['supply','credit','subsidy','company'].includes(key) ||
      !time(row?.from) || !Number.isSafeInteger(row.until) || row.until <= row.from ||
      !Number.isSafeInteger(row.remaining) || row.remaining < 0))) invalid();
  if (empire && (!['at','pr',null].includes(empire.emperor) ||
    (empire.figure !== null && !world.peopleRules.people[empire.figure]) ||
    !Number.isSafeInteger(empire.authority) || empire.authority < 0 || empire.authority > 100 ||
    !Array.isArray(empire.reforms) || new Set(empire.reforms).size !== empire.reforms.length ||
    empire.reforms.some(id => !['arbitration','imperial-defense'].includes(id)) ||
    empire.dissolved !== null && !time(empire.dissolved) ||
    empire.elected !== null && !time(empire.elected) ||
    empire.defense && (!Number.isSafeInteger(empire.defense.warId) ||
      !Number.isSafeInteger(empire.defense.until) || !world.nations.states[empire.defense.defender]))) invalid();
  const diets = saved.diets;
  if (diets && ((diets.crown !== undefined && !time(diets.crown)) ||
    Object.entries(diets).some(([key,row]) => key !== 'crown' &&
      (!world.institutionRules.realms.habsburg.diets.some(item => item.id === key) ||
        !['compact','contribution','uniform'].includes(row?.policy) || !time(row.at))))) invalid();
  world.realmCouncils = saved;
}
