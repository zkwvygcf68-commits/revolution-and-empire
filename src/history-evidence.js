import { bilateral } from './relations.js';
import { peopleCanServe } from './people.js';
import { HOUR_MS } from './world.js';

const evidenceDay = 24 * HOUR_MS;

export function collectHistoryEvidence(world, actor, rule) {
  actor = rule.country ?? actor;
  const now = world.time.timestamp;
  const pair = rule.opponent && bilateral(world, actor, rule.opponent);
  if (rule.type === 'court') {
    const court = world.people.courts[actor];
    const person = world.people.persons[rule.person];
    return court.head === rule.person && peopleCanServe(world, rule.person, actor) &&
      person.loyalty <= (rule.maxLoyalty ?? 100) ? { person: rule.person, loyalty: person.loyalty } : null;
  }
  if (rule.type === 'rivalry') {
    const rivals = rule.opponents.filter(id => {
      const relation = bilateral(world, actor, id);
      return relation && (relation.war || !relation.alliance && !relation.protector &&
        (relation.opinion <= rule.opinion || relation.balanceAlarm >= 14 || relation.rival));
    });
    return rivals.length ? { rivals } : null;
  }
  if (rule.type === 'occupation') {
    if (!pair?.war) return null;
    const provinces = rule.provinces.filter(id => {
      const province = world.military.territory.get(id);
      return province?.ownerId === rule.opponent && province.controllerId === actor;
    });
    const troops = [...world.military.troops.values()].filter(row => row.countryId === actor &&
      !row.embarked && provinces.includes(row.provinceId)).reduce((sum, row) => sum + row.soldiers, 0);
    return provinces.length >= (rule.count ?? 1) && troops >= rule.troops ?
      { provinces, troops, conflict: pair.war.conflictId ?? pair.war.id } : null;
  }
  if (rule.type === 'treaty') {
    const peace = pair?.lastPeace;
    return peace && !pair.war && peace.endedAt > now - 365 * evidenceDay &&
      peace.endedAt - peace.since >= rule.days * evidenceDay ?
      { opponent: rule.opponent, treaty: peace.id, date: peace.endedAt } : null;
  }
  if (rule.type === 'partition') {
    const transfers = Object.entries(world.statehood.territories).filter(([id, claim]) =>
      claim.from === actor && rule.recipients.includes(claim.to) &&
      world.nations.provinces[id]?.origin === actor && world.military.territory.get(id)?.ownerId === claim.to);
    const recipients = [...new Set(transfers.map(([, claim]) => claim.to))];
    return transfers.length >= rule.count && recipients.length >= 2 ?
      { provinces: transfers.map(([id]) => id), recipients } : null;
  }
  if (rule.type === 'reorganization') {
    const foundations = world.statehood.foundations;
    const states = Object.entries(foundations).filter(([id, record]) => record.origin === rule.origin &&
      world.nations.states[id]?.government.seat && world.nations.states[id].government.protector === actor);
    const target = world.nations.states[rule.origin];
    const dissolved = !target.government.seat && !world.territory.some(area => area.ownerId === rule.origin);
    if (rule.dissolved) return dissolved ? { former: rule.origin } : null;
    return states.length ? { states: states.map(([id]) => id) } : null;
  }
  if (rule.type === 'war-coalition') {
    const conflicts = new Map();
    for (const row of Object.values(world.relations.pairs)) {
      if (!row.war || !row.countries.includes(actor)) continue;
      const key = row.war.conflictId ?? row.war.id;
      const enemies = conflicts.get(key) ?? [];
      enemies.push(row.countries.find(id => id !== actor));
      conflicts.set(key, enemies);
    }
    const match = [...conflicts].find(([, enemies]) => enemies.length >= rule.count);
    return match ? { conflict: match[0], opponents: match[1] } : null;
  }
  if (rule.type === 'secession') {
    const colonies = rule.colonies.filter(id => world.colonies[id]?.independent);
    return colonies.length ? { colonies } : null;
  }
  if (rule.type === 'battle') {
    const battle = [...world.military.battles.values()].find(row => row.provinceId === rule.province &&
      row.countries.includes(actor) && row.endedAt !== null && row.winner && now - row.endedAt < 90 * evidenceDay);
    return battle ? { battle: battle.id, date: battle.endedAt, winner: battle.countries[battle.winner === 'player' ? 0 : 1] } : null;
  }
  if (rule.type === 'congress') {
    const peace = world.relations.settlements.find(row => row.signatories?.includes(actor) &&
      row.signatories.length >= rule.count && row.endedAt >= now - 365 * evidenceDay && row.clauses.length);
    return peace ? { treaty: peace.id, signatories: peace.signatories, date: peace.endedAt } : null;
  }
  return null;
}
