import { bilateral, worldCountryName, worldDecision } from './relations.js';
import { tradeConnections } from './maritime.js';

const accordTerms = { 'non-aggression': { years: 3, opinion: 8, field: 'nonAggressionUntil', label: '不可侵協定' },
  'commercial-agreement': { years: 4, opinion: 24, field: 'tradeAccordUntil', label: '通商協定' } };

export function quoteDiplomaticAccord(world, actor, target, type) {
  const spec = accordTerms[type];
  const pair = bilateral(world, actor, target);
  const day = world.relations.day;
  if (!spec || !pair || pair.war || world.time.ended || pair.opinion < spec.opinion ||
      !world.nations.states[actor]?.government.seat || !world.nations.states[target]?.government.seat) {
    return { error: '両政府が平時で、相互の友好度が協定を結べる水準にある必要があります。' };
  }
  if (type === 'commercial-agreement' && !tradeConnections(world, actor).has(target)) return { error: '陸路または海路で通商できる相手を選んでください。' };
  return { spec, pair, existing: pair[spec.field] > day };
}

export function diplomaticAccord(world, actor, target, type) {
  const quote = quoteDiplomaticAccord(world, actor, target, type);
  if (quote.error) return quote;
  if (quote.existing) return { error: '同じ協定が有効です。' };
  const { spec, pair } = quote;
  const day = world.relations.day;
  pair[spec.field] = day + spec.years * 365;
  world.diplomacy.revision++;
  const detail = worldCountryName(world, actor) + 'と' + worldCountryName(world, target) + 'が' + spec.years + '年間の' + spec.label + 'を締結。';
  worldDecision(world, type, [actor, target], detail);
  return { title: spec.label + 'を締結', detail };
}

export function containmentPact(world, aggressor) {
  const pact = world.relations.containment?.[aggressor];
  return pact?.until > world.relations.day ? pact : null;
}

export function containmentCommitment(world, actor, defender, aggressor) {
  const pact = containmentPact(world, aggressor);
  return Boolean(pact?.members.includes(actor) && pact.members.includes(defender));
}

export function signContainmentCharter(world, actor, aggressor, partner) {
  const day = world.relations.day;
  const countries = world.nations.states;
  const mutual = bilateral(world, actor, partner);
  if (!mutual || actor === partner || [actor, partner].includes(aggressor) || world.time.ended || mutual.opinion < 16 || mutual.war ||
      [actor, partner, aggressor].some(id => !countries[id]?.government.seat)) return { error: '共同防衛に必要な政府と友好関係がありません。' };
  const evidence = id => {
    const tie = bilateral(world, id, aggressor);
    const exposure = world.relations.nationalAi?.tension[id + ':' + aggressor]?.tension ?? 0;
    return tie && !tie.alliance && !tie.protector && (tie.war ? tie.war.attacker === aggressor :
      (tie.balanceAlarm ?? 0) >= 18 || (exposure >= 46 && tie.opinion <= -22));
  };
  if (![actor, partner].every(evidence)) return { error: '両国に同じ相手からの外交・軍事上の脅威が必要です。' };
  const active = containmentPact(world, aggressor);
  const members = [...new Set([...(active?.members ?? []), actor, partner])].sort();
  if (members.length === active?.members.length) return { error: '両国はすでに同じ共同防衛に参加しています。' };
  world.relations.containment ??= {};
  world.relations.containment[aggressor] = { started: active?.started ?? day, until: active?.until ?? day + 3 * 365, members };
  world.diplomacy.revision++;
  const detail = worldCountryName(world, aggressor) + 'の脅威に対し、' + worldCountryName(world, actor) + 'と' + worldCountryName(world, partner) + 'が共同防衛に合意。';
  worldDecision(world, 'containment', [actor, partner, aggressor], detail);
  return { title: '対抗連合で共同防衛を合意', detail };
}

export function diplomacyPactsValid(world, relations) {
  const rows = relations.containment;
  return rows === undefined || rows && typeof rows === 'object' && !Array.isArray(rows) && Object.entries(rows).every(([target, pact]) =>
    Object.hasOwn(world.nations.states, target) && pact && Number.isSafeInteger(pact.started) && pact.started <= relations.day &&
    pact.until === pact.started + 3 * 365 && Array.isArray(pact.members) && pact.members.length >= 2 &&
    new Set(pact.members).size === pact.members.length && pact.members.every(id => id !== target && Object.hasOwn(world.nations.states, id)));
}
