import { westminsterPremierAllowed } from './westminster.js';
import { formationCrown } from './state-formation.js';
import { isMonarchy } from './institutions.js';
import { aiControls, issueAiOrder } from './governance.js';
import { assignGeneral } from './military.js';
import { bilateral, worldCountryName, worldDecision } from './relations.js';
import { HOUR_MS } from './world.js';

const personalDay = 24 * HOUR_MS;
const personalMonth = 28 * personalDay;
const lifeStatuses = ['living', 'dead', 'exiled', 'retired', 'disgraced'];
const personalNumbers = ['health', 'loyalty', 'influence', 'fame', 'experience', 'victories', 'defeats', 'rank', 'peak'];
const clampPerson = value => Math.max(0, Math.min(100, value));
const officeSkills = {
  premier: 'administration', finance: 'economy', diplomacy: 'diplomacy', army: 'military',
  navy: 'military', interior: 'administration', diplomat: 'diplomacy', governor: 'administration',
  bureaucrat: 'administration', legislator: 'charisma', 'party-leader': 'charisma',
};

export const personalOfficeNames = {
  premier: '首相・首席閣僚', finance: '財務大臣', diplomacy: '外務大臣', army: '陸軍大臣', navy: '海軍大臣',
  interior: '内務大臣', diplomat: '外交官', governor: '植民地総督', bureaucrat: '官僚',
  legislator: '議会代表', 'party-leader': '政党指導者',
};

function personAge(definition, stamp) {
  const date = new Date(stamp);
  const birth = new Date(definition.birth);
  return date.getUTCFullYear() - birth.getUTCFullYear() -
    (date.toISOString().slice(5, 10) < birth.toISOString().slice(5, 10) ? 1 : 0);
}

function personRoll(world, id, month, use) {
  let hash = (world.relations.seed ^ month) >>> 0;
  for (const character of id + use) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0;
  return ((hash ^ (hash >>> 16)) >>> 0) % 1000 / 10;
}

function emptyCourt() {
  return { head: null, house: null, offices: {}, regent: null, dispute: null, claim: null, former: [], lastMarriage: null };
}

export function setupPeople(world, definitions, hydrate = false) {
  if (!definitions) return;
  const stamp = world.time.timestamp;
  const people = Object.fromEntries(Object.values(definitions.people).map(row => [row.id, {
    ...row, birth: Date.parse(row.born), debut: Date.parse(row.available),
  }]));
  world.peopleRules = { ...definitions, people };
  world.people = {
    persons: Object.fromEntries(Object.values(people).map(row => [row.id, {
      status: 'living', since: stamp, health: 86, loyalty: row.abilities.loyalty, influence: 0, fame: 0, experience: 0,
      victories: 0, defeats: 0, rank: 0, peak: 0, crisis: false, spouse: null, ties: {}, record: [],
    }])),
    courts: Object.fromEntries(Object.keys(world.nations.states).map(id => [id, emptyCourt()])),
    bonds: [], month: Math.floor(stamp / personalMonth),
  };
  for (const [country, house] of Object.entries(definitions.houses)) {
    const court = world.people.courts[country];
    if (court && hasCrown(world, country)) {
      court.head = house.head;
      court.house = house.id;
      court.former = [house.head];
      world.people.persons[house.head].influence = 62;
    }
  }
  for (const [country, assignments] of Object.entries(definitions.offices)) {
    const court = world.people.courts[country];
    if (court) court.offices = { ...assignments };
  }
  for (const [a, b, when] of definitions.marriages) {
    const at = Date.parse(when);
    if (at <= stamp) setPersonalBond(world, a, b, at, true);
  }
  if (hydrate) {
    for (const country of Object.keys(world.people.courts)) {
      if (!world.nations.states[country].government.capital) {
        Object.assign(world.people.courts[country], emptyCourt());
        continue;
      }
      const state = world.nations.states[country];
      const court = world.people.courts[country];
      for (const id of [court.head, ...Object.values(court.offices)].filter(Boolean)) {
        const rules = people[id];
        if (rules.referenceDeath >= new Date(stamp).getUTCFullYear()) continue;
        const personal = world.people.persons[id];
        personal.status = 'retired';
        if (court.head === id) {
          const heir = eligibleHeirs(world, country)[0];
          court.head = heir ?? null;
          if (heir) court.former.push(heir);
        }
        for (const key of Object.keys(court.offices)) if (court.offices[key] === id) delete court.offices[key];
      }
      if (country === 'fr' && ['consulate', 'empire'].includes(state.regime) &&
          world.history?.people.napoleon && world.history.people.napoleon.status !== 'exiled') {
        court.head = 'napoleon';
        court.house = state.regime === 'empire' ? 'bonaparte' : null;
      }
    }
  }
  maintainPersonalGenerals(world);
}

export function peopleCanServe(world, id, country) {
  const roster = world.peopleRules?.people;
  if (!roster || !Object.hasOwn(roster, id)) return true;
  const definition = roster[id];
  const state = world.people.persons[id];
  if (id === 'napoleon' && world.history?.people.napoleon?.status === 'exiled') return false;
  return Boolean(definition.country === country && state.status === 'living' && state.health >= 26 &&
    (definition.debut <= world.time.timestamp || id === 'napoleon' && world.history?.people.napoleon));
}

function personRecord(world, id, detail) {
  const row = world.people.persons[id];
  row.record.push({ at: world.time.timestamp, detail });
  if (row.record.length > 24) row.record.shift();
}

function personTie(world, a, b, change) {
  if (!a || !b || a === b) return;
  const first = world.people.persons[a], second = world.people.persons[b];
  const result = clampPerson((first.ties[b] ?? 50) + change);
  first.ties[b] = second.ties[a] = result;
}

function setPersonalBond(world, a, b, at, opening = false) {
  world.people.persons[a].spouse = b;
  world.people.persons[b].spouse = a;
  world.people.bonds.push({ people: [a, b], at, ended: null, opening });
  personTie(world, a, b, 24);
}

function personalNation(world, id) {
  const definition = world.peopleRules.people[id];
  return definition.origin ?? definition.country;
}

function hasCrown(world, id) {
  const regime = world.nations.states[id].regime;
  return isMonarchy(regime) || (world.peopleRules.houses[id]?.openingRegimes ?? []).includes(regime) ||
    Boolean(world.peopleRules.houses[id]?.elective && regime === 'royal');
}

function eligibleHeirs(world, country) {
  const { courts, persons } = world.people;
  return (world.peopleRules.houses[country]?.line ?? []).filter(id =>
    peopleCanServe(world, id, country) && !courts[country].former.includes(id) && persons[id].loyalty >= 20);
}

function successionScore(world, country, id, priority) {
  const definition = world.peopleRules.people[id];
  const person = world.people.persons[id];
  return Math.round(48 - priority * 11 + (personAge(definition, world.time.timestamp) >= 18 ? 12 : 0) +
    definition.abilities.charisma + person.loyalty * .14 + person.influence * .17 +
    (world.people.courts[country].head ? (person.ties[world.people.courts[country].head] ?? 50) * .06 : 3));
}

function personalLegitimacy(world, country, change) {
  const government = world.nations.states[country].government;
  government.legitimacy = clampPerson(government.legitimacy + change);
  const politics = world.nationalContexts?.[country]?.politics ??
    (world.military.playerCountryId === country ? world.politics : null);
  if (politics) politics.legitimacy = clampPerson(politics.legitimacy + change);
}

function announcePerson(world, kind, countries, detail, people, options = {}) {
  worldDecision(world, kind, [...new Set(countries)], detail, people ? { people, ...options } : undefined);
}

function installHead(world, country, id, legitimate, reason) {
  const court = world.people.courts[country];
  const previous = court.head;
  const dispute = court.dispute;
  const person = world.people.persons[id];
  const definition = world.peopleRules.people[id];
  if (previous === id && !court.dispute) return;
  court.head = id;
  court.house = definition.house ?? court.house;
  court.former = [...new Set([...court.former, id])];
  court.dispute = null;
  court.regent = null;
  if (court.claim === id) court.claim = null;
  for (const [sponsor, claimant] of Object.entries(dispute?.endorsements ?? {})) {
    const pair = bilateral(world, country, sponsor);
    if (pair) pair.opinion = Math.max(-85, Math.min(80, pair.opinion + (claimant === id ? 8 : -9)));
  }
  if (hasCrown(world, country) && definition.house) world.nations.states[country].government.dynasty = court.house;
  person.influence = Math.max(legitimate ? 52 : 42, person.influence);
  personalLegitimacy(world, country, legitimate ? 3 : -8);
  personRecord(world, id, reason);
  announcePerson(world, 'ruler-changed', [country], worldCountryName(world, country) + 'で' + definition.name + 'が' + reason, [id]);
}

function beginSuccession(world, country, reason) {
  const court = world.people.courts[country];
  if (court.dispute || !world.nations.states[country].government.capital || !hasCrown(world, country)) return;
  const options = eligibleHeirs(world, country).map((id, index) => ({
    id, score: successionScore(world, country, id, index),
  }));
  if (!options.length) {
    announcePerson(world, 'succession-dispute', [country], worldCountryName(world, country) + 'では有資格の後継者がなく、政府が執務を継続。');
    return;
  }
  const government = world.nations.states[country].government;
  if (options.length > 1 && (government.legitimacy < 49 || government.lostAt !== null ||
      options[1].score >= options[0].score + 2)) {
    court.dispute = { opened: world.time.timestamp, expires: world.time.timestamp + 84 * personalDay,
      options, endorsements: {} };
    personalLegitimacy(world, country, -6);
    announcePerson(world, 'succession-dispute', [country], worldCountryName(world, country) + 'で複数の王位請求が競合。' + reason);
  } else installHead(world, country, options[0].id, true, '王位を継承しました。');
}

function updateRegent(world, country) {
  const court = world.people.courts[country];
  if (!court.head || !hasCrown(world, country)) {
    court.regent = null;
    return;
  }
  const head = world.peopleRules.people[court.head];
  const needsRegent = personAge(head, world.time.timestamp) < 18 || world.people.persons[court.head].health < 35;
  const heirs = eligibleHeirs(world, country);
  const contenders = world.nations.states[country].regime === 'westminster' ? [...heirs, court.offices.premier] :
    [court.offices.premier, ...heirs];
  const candidate = [...contenders, world.people.persons[court.head].spouse]
    .filter(id => id && id !== court.head).find(id => peopleCanServe(world, id, country) &&
      personAge(world.peopleRules.people[id], world.time.timestamp) >= 18);
  const regent = needsRegent ? candidate ?? 'council' : null;
  if (regent === court.regent) return;
  court.regent = regent;
  const name = regent === 'council' ? '評議会' : world.peopleRules.people[regent]?.name;
  announcePerson(world, 'regency', [country], worldCountryName(world, country) + (regent ? 'で' + name + 'が摂政に就任。' : 'で摂政が終了。'));
}

function clearPersonalDuties(world, id) {
  for (const court of Object.values(world.people.courts)) {
    if (court.regent === id) court.regent = null;
    for (const [office, appointed] of Object.entries(court.offices)) if (appointed === id) delete court.offices[office];
  }
  for (const army of world.military.troops.values()) if (army.generalId === id) army.generalId = null;
  for (const fleet of world.maritime.fleets) if (fleet.admiralId === id) fleet.admiralId = null;
}

function personalDeparture(world, id, status, reason) {
  const row = world.people.persons[id];
  const definition = world.peopleRules.people[id];
  row.status = status;
  row.since = world.time.timestamp;
  if (id === 'napoleon' && world.history?.people.napoleon) world.history.people.napoleon.status = 'exiled';
  if (status === 'dead') {
    row.health = 0;
    if (row.spouse) {
      world.people.persons[row.spouse].spouse = null;
      const bond = world.people.bonds.findLast(entry => entry.people.includes(id) && entry.ended === null);
      if (bond) bond.ended = world.time.timestamp;
      row.spouse = null;
    }
  }
  clearPersonalDuties(world, id);
  world.military.generals.delete(id);
  personRecord(world, id, reason);
  announcePerson(world, 'person-departure', [definition.country], definition.name + '。' + reason, [id],
    { status, public: world.people.courts[definition.country]?.head === id });
  const court = world.people.courts[definition.country];
  if (court?.head === id) {
    court.head = null;
    if (status !== 'dead') court.claim ??= id;
    beginSuccession(world, definition.country, reason);
  }
}

function maintainPersonalGenerals(world) {
  for (const definition of Object.values(world.peopleRules.people)) {
    const { id, country, roles, name, abilities } = definition;
    if (!roles.includes('general') || id === 'napoleon') continue;
    if (!peopleCanServe(world, id, country)) world.military.generals.delete(id);
    else if (!world.military.generals.has(id)) {
      world.military.generals.set(id, { id, countryId: country, name, command: Math.min(6, Math.round(abilities.military / 2)) });
    }
  }
}

export function registerPeopleCourt(world, id) {
  if (world.people) world.people.courts[id] ??= emptyCourt();
}

export function syncPersonalGovernment(world, country) {
  const court = world.people?.courts[country];
  if (!court) return;
  const nation = world.nations.states[country];
  if (!nation.government.capital) {
    if (court.head && world.people.persons[court.head].status === 'living') {
      personalDeparture(world, court.head, 'exiled', '政府解体により亡命しました。');
    }
    Object.assign(court, { offices: {}, head: null, regent: null, dispute: null });
    return;
  }
  const crowned = hasCrown(world, country);
  const napoleon = world.history?.people.napoleon;
  if (country === 'fr' && ['empire', 'consulate'].includes(nation.regime) && napoleon?.officeSince !== null &&
      napoleon?.status === 'ruler' && peopleCanServe(world, 'napoleon', country)) {
    if (court.head !== 'napoleon') installHead(world, country, 'napoleon', true, '国家元首に就きました。');
    if (nation.regime === 'empire') {
      court.house = nation.government.dynasty = 'bonaparte';
    } else court.house = null;
    return;
  }
  if (court.head === 'napoleon' && !['empire', 'consulate'].includes(nation.regime)) {
    court.head = null;
    court.house = world.peopleRules.houses.fr.id;
    court.regent = null;
    if (crowned) personalDeparture(world, 'napoleon', 'exiled', '旧王朝の復活により亡命しました。');
  }
  if (!crowned && court.head && world.peopleRules.people[court.head].house) {
    const head = court.head;
    court.head = null;
    court.claim = head;
    court.regent = null;
    const status = nation.regime === 'terror' && head === 'louis-xvi' ? 'dead' : 'exiled';
    personalDeparture(world, head, status, status === 'dead' ? '革命政府により処刑されました。' : '政体変更により退位し、亡命しました。');
  }
  if (!crowned) {
    const claimant = court.claim && world.people.persons[court.claim];
    if (country === 'fr' && nation.regime === 'terror' && court.claim === 'louis-xvi' && claimant.status === 'exiled' &&
        nation.government.lostAt === null && nation.government.legitimacy >= 49 && world.military.territory.get('paris')?.controllerId === country) {
      personalDeparture(world, court.claim, 'dead', '革命政府の裁判で処刑されました。');
    }
    court.dispute = null;
    return;
  }
  if (!court.head && !court.dispute && court.claim && nation.regime !== 'empire' && nation.government.seat &&
      nation.government.legitimacy >= 48 && court.house === world.peopleRules.houses[country]?.id) {
    const claimant = world.people.persons[court.claim];
    if (claimant.status === 'exiled') {
      claimant.status = 'living';
      installHead(world, country, court.claim, true, '復位しました。');
    } else if (claimant.status === 'dead' && eligibleHeirs(world, country).length) {
      court.claim = null;
      beginSuccession(world, country, '王政の復活。');
    }
  }
}

export function personalOfficeModifier(world, country, office) {
  const court = world.people?.courts[country];
  const id = court?.offices[office];
  if (!id || !peopleCanServe(world, id, country)) return 0;
  const candidate = world.peopleRules.people[id];
  return (candidate.abilities[officeSkills[office]] ?? 0) / 10 * world.people.persons[id].loyalty / 100;
}

export function personalExecutiveFactor(world, country) {
  const court = world.people?.courts[country];
  if (!court) return 1;
  return court.dispute ? .90 : court.regent === 'council' ? .93 : court.regent ? .97 : 1;
}

export function markPersonalBattle(world, battle, army, side) {
  const id = army.generalId;
  if (!id || !world.people?.persons[id] || !peopleCanServe(world, id, army.countryId) || army.soldiers < 500) return;
  battle.commands ??= {};
  battle.commands[id] ??= { army: army.id, country: army.countryId, side, troops: army.soldiers };
}

export function recordPersonalBattle(world, battle) {
  if (!world.people || !battle.commands) return;
  for (const [id, command] of Object.entries(battle.commands)) {
    const row = world.people.persons[id];
    if (!row || row.status === 'dead') continue;
    const won = battle.winner === command.side;
    const lost = Boolean(battle.winner && !won);
    if (won) row.victories++;
    if (lost) row.defeats++;
    row.peak = Math.max(row.peak, command.troops);
    row.experience = clampPerson(row.experience + 2 + Math.min(5, Math.floor(command.troops / 1200)));
    row.fame = clampPerson(row.fame + (won ? 8 : lost ? -7 : 0));
    row.influence = clampPerson(row.influence + (won ? 5 : lost ? -5 : 0));
    row.loyalty = clampPerson(row.loyalty + (won ? 3 : lost ? -9 : 0));
    const head = world.people.courts[command.country]?.head;
    personTie(world, id, head, won ? 6 : lost ? -10 : 0);
    personRecord(world, id, (won ? '会戦に勝利' : lost ? '会戦に敗北' : '双方撤退') + '。指揮兵力 ' + command.troops + '人。');
    if (id !== 'napoleon' && lost && row.defeats >= 2 && row.loyalty < 36) {
      personalDeparture(world, id, 'disgraced', '度重なる敗戦と政府の信任低下により解任されました。');
    }
  }
}

function politicalFit(regime, ideology) {
  if (ideology === 'moderate') return 2;
  if (ideology === 'royalist') return isMonarchy(regime) ? 6 : -13;
  if (ideology === 'liberal') return ['constitutional', 'westminster', 'directory', 'republic'].includes(regime) ? 6 : -2;
  if (ideology === 'bonapartist') return ['consulate', 'empire'].includes(regime) ? 8 : -5;
  return ['terror', 'socialist', 'republic'].includes(regime) ? 8 : -12;
}

function personalCandidates(world, country, office) {
  const state = world.nations.states[country];
  const court = world.people.courts[country];
  return Object.values(world.peopleRules.people)
    .filter(definition => definition.country === country && definition.roles.includes(office) &&
      peopleCanServe(world, definition.id, country) && definition.id !== court.head &&
      personAge(definition, world.time.timestamp) >= 18 &&
      world.people.persons[definition.id].loyalty >= 30)
    .map(definition => {
      const person = world.people.persons[definition.id];
      return { id: definition.id, score: definition.abilities[officeSkills[office]] * 4 + person.influence / 3 +
        person.loyalty / 4 + politicalFit(state.regime, definition.ideology) +
        (court.head ? ((person.ties[court.head] ?? 50) - 50) / 8 : 0) };
    }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

export function quoteHistoricalExecutive(world, country, id) {
  const court = world.people.courts[country];
  const person = world.people.persons[id];
  const nation = world.nations.states[country];
  if (!person || hasCrown(world, country) || !world.politics.regime.legislature ||
      !personalCandidates(world, country, 'premier').some(row => row.id === id)) return { error: '首班の資格がありません。' };
  const allies = [...new Set(Object.values(court.offices))].filter(other => other !== id &&
    peopleCanServe(world, other, country) && (person.ties[other] ?? 50) >= 57);
  const seats = Object.entries(world.politics.seats).reduce((sum, [faction, count]) =>
    sum + count * ({ constitutional: .85, rural: .65, popular: .45, aristocrats: .30 }[faction] ?? .5), 0);
  const support = Math.round(seats + (person.influence - 40) * .32 + Math.min(3, allies.length) * 4 + (nation.government.legitimacy - 50) * .15);
  return person.influence >= 40 && support >= 60 ? { person: id, allies, support, influence: person.influence } :
    { error: '政治的影響力と議会の支持が不足しています。', support };
}

export function appointHistoricalExecutive(world, country, id) {
  const evidence = quoteHistoricalExecutive(world, country, id);
  if (evidence.error) return evidence;
  const court = world.people.courts[country];
  if (court.offices.premier !== id) commandPersonalOrder(world, country, { action: 'appoint', office: 'premier', person: id });
  installHead(world, country, id, true, '議会の支持を受けて国家元首に選出されました。');
  return evidence;
}

function personalMarriageCandidates(world, country) {
  return Object.values(world.peopleRules.people).filter(definition => definition.country === country &&
    definition.house && !world.people.persons[definition.id].spouse && peopleCanServe(world, definition.id, country) &&
    personAge(definition, world.time.timestamp) >= 18 && personAge(definition, world.time.timestamp) <= 55);
}

function validMarriage(world, country, a, b) {
  const participants = world.peopleRules.people;
  if (!Object.hasOwn(participants, a) || !Object.hasOwn(participants, b)) return false;
  const foreign = participants[b].country;
  const relation = bilateral(world, country, foreign);
  if (foreign === country || !relation || !hasCrown(world, country) || !hasCrown(world, foreign) ||
      !world.nations.states[foreign].government.seat || relation.war || relation.opinion < 20 ||
      participants[a]?.female === participants[b]?.female || participants[a]?.house === participants[b]?.house ||
      Math.abs(personAge(participants[a], world.time.timestamp) - personAge(participants[b], world.time.timestamp)) > 22) return false;
  return personalMarriageCandidates(world, country).some(person => person.id === a) &&
    personalMarriageCandidates(world, foreign).some(person => person.id === b);
}

function marriageOptions(world, country) {
  const options = [];
  for (const a of personalMarriageCandidates(world, country)) {
    for (const b of Object.values(world.peopleRules.people)) {
      if (validMarriage(world, country, a.id, b.id)) options.push({ person: a.id, targetPerson: b.id,
        label: a.name + '・' + b.name + '（' + worldCountryName(world, b.country) + '）' });
    }
  }
  return options;
}

export function quotePersonalOrder(world, country, order) {
  const court = world.people?.courts[country];
  const state = world.nations?.states[country];
  if (!court || !state.government.seat || world.time.ended) return { error: '執務できる政府が必要です。' };
  const { action, person, office, target, targetPerson, fleetId } = order;
  const row = world.people.persons[person];
  const definition = Object.hasOwn(world.peopleRules.people, person) ? world.peopleRules.people[person] : null;
  if (action === 'appoint' && office === 'premier' && !westminsterPremierAllowed(world,country,person)) {
    return { error:'首相の任命には庶民院の政権側からの指名が必要です。' };
  }
  if (action === 'appoint' && Object.hasOwn(officeSkills, office) && court.offices[office] !== person &&
      personalCandidates(world, country, office).some(candidate => candidate.id === person)) return { cost: 0 };
  if (action === 'dismiss' && Object.hasOwn(officeSkills, office) && court.offices[office]) return { cost: 0 };
  if (['abdicate', 'settle'].includes(action) && formationCrown(world, country)) return { error: '連合君主の継承は盟主の宮廷が扱います。' };
  if (action === 'abdicate' && court.head && !court.dispute && hasCrown(world, country) && eligibleHeirs(world, country).length &&
      (world.people.persons[court.head].health < 50 || state.government.legitimacy < 52 || state.government.lostAt !== null)) return { cost: 0 };
  if (action === 'settle' && court.dispute?.options.some(option => option.id === person) && peopleCanServe(world, person, country)) return { cost: 0 };
  if (action === 'endorse' && target !== country && world.people.courts[target]?.dispute?.options.some(option => option.id === person) &&
      !world.people.courts[target].dispute.endorsements[country] && peopleCanServe(world, person, target) &&
      hasCrown(world, country) && bilateral(world, country, target)?.opinion >= 5 &&
      !bilateral(world, country, target)?.war) return { cost: 0 };
  if (action === 'marry' && validMarriage(world, country, person, targetPerson)) return { cost: 0 };
  if (action === 'general' && definition?.roles.includes('general') && peopleCanServe(world, person, country) &&
      world.military.generals.has(person)) {
    const army = world.military.troops.get(order.armyId);
    if (army?.countryId === country && army.soldiers > 0 && !army.order && !army.battleId && !army.embarked &&
        army.generalId !== person && ![...world.military.troops.values()].some(other => other.soldiers > 0 && other.generalId === person)) return { cost: 0 };
  }
  if (action === 'promote' && row?.rank < 2 && row.victories > row.rank && row.experience >= (row.rank + 1) * 6 &&
      definition?.roles.includes('general') && peopleCanServe(world, person, country)) return { cost: 0 };
  if (action === 'admiral' && definition?.roles.includes('admiral') && peopleCanServe(world, person, country) &&
      world.maritime.fleets.some(fleet => fleet.id === fleetId && fleet.countryId === country && fleet.ships > 0 && !fleet.repair &&
        fleet.admiralId !== person) && !world.maritime.fleets.some(fleet => fleet.ships > 0 && fleet.admiralId === person)) return { cost: 0 };
  return { error: '人事・継承の条件を満たしていません。' };
}

export function commandPersonalOrder(world, country, order) {
  const quote = quotePersonalOrder(world, country, order);
  if (quote.error) return quote;
  const { action, person, office, target, targetPerson, fleetId } = order;
  const court = world.people.courts[country];
  const name = world.peopleRules.people[person]?.name;
  const row = world.people.persons[person];
  let title;
  let subject = person;
  if (action === 'appoint') {
    if (court.offices[office]) commandPersonalOrder(world, country, { action: 'dismiss', office });
    court.offices[office] = person;
    row.influence = clampPerson(row.influence + 4);
    const occupant = world.peopleRules.people[person];
    personalLegitimacy(world, country, Math.sign(politicalFit(world.nations.states[country].regime, occupant.ideology)));
    personTie(world, person, court.head, 8);
    title = name + 'を' + personalOfficeNames[office] + 'に任命しました。';
  } else if (action === 'dismiss') {
    const id = court.offices[office];
    subject = id;
    delete court.offices[office];
    const removed = world.people.persons[id];
    removed.loyalty = clampPerson(removed.loyalty - 7);
    personTie(world, id, court.head, -12);
    title = world.peopleRules.people[id].name + 'を' + personalOfficeNames[office] + 'から解任しました。';
    personRecord(world, id, title);
  } else if (action === 'abdicate') {
    const id = court.head;
    personalDeparture(world, id, 'retired', '王位を退きました。');
    return { title: '退位と継承の手続きを開始しました。' };
  } else if (action === 'settle') {
    const lawful = person === court.dispute.options[0].id;
    installHead(world, country, person, lawful, lawful ? '継承会議で王位を確認されました。' : '競合する王位請求を認められました。');
    updateRegent(world, country);
    return { title: name + 'の継承を決定しました。' };
  } else if (action === 'endorse') {
    world.people.courts[target].dispute.endorsements[country] = person;
    title = worldCountryName(world, country) + 'が' + name + 'の王位請求を支持しました。';
    announcePerson(world, 'succession-endorsement', [country, target], title);
    return { title };
  } else if (action === 'marry') {
    const foreign = world.peopleRules.people[targetPerson].country;
    setPersonalBond(world, person, targetPerson, world.time.timestamp);
    const pair = bilateral(world, country, foreign);
    pair.opinion = Math.min(80, pair.opinion + 14);
    pair.dynasty = true;
    court.lastMarriage = world.people.courts[foreign].lastMarriage = world.time.timestamp;
    title = name + 'と' + world.peopleRules.people[targetPerson].name + 'が結婚し、両宮廷の関係が改善しました。';
    personRecord(world, person, title);
    personRecord(world, targetPerson, title);
    announcePerson(world, 'dynastic-marriage', [country, foreign], title, [person, targetPerson]);
    return { title };
  } else if (action === 'general') {
    const result = assignGeneral(world, order.armyId, person);
    if (result.error) return result;
    title = name + 'を' + world.military.troops.get(order.armyId).name + 'の司令官に任命しました。';
  } else if (action === 'promote') {
    row.rank++;
    row.influence = clampPerson(row.influence + 4);
    row.loyalty = clampPerson(row.loyalty + 4);
    title = name + 'を軍功により昇進させました。';
  } else {
    world.maritime.fleets.find(fleet => fleet.id === fleetId).admiralId = person;
    title = name + 'を艦隊司令官に任命しました。';
  }
  if (row) personRecord(world, person, title);
  announcePerson(world, action === 'promote' ? 'military-promotion' : 'person-appointed', [country], title, [subject], { action });
  return { title };
}

function advancePersonalHealth(world, definition, month, year) {
  const { id, country, healthCrisis } = definition;
  const row = world.people.persons[id];
  if (definition.birth > world.time.timestamp || row.status === 'dead') return;
  const age = personAge(definition, world.time.timestamp);
  const nation = world.nations.states[country];
  const court = world.people.courts[country];
  const incumbent = court?.head === id;
  if (healthCrisis && !row.crisis && year >= healthCrisis.year) {
    row.crisis = true;
    row.health = Math.min(row.health, healthCrisis.health);
    personRecord(world, id, '健康を害しました。');
  }
  const oldAge = Math.max(0, (age - 55) * .10);
  const hardship = incumbent && nation.government.lostAt !== null ? 1.3 : 0;
  row.health = clampPerson(row.health + (row.crisis ? (id === 'george-iii' || id === 'maria-i' ? 0 : -.85) :
    age > 63 ? -.15 : .15) - hardship);
  const illness = row.health < 62 ? (62 - row.health) * .62 : 0;
  const illnessRisk = illness * (id === 'george-iii' || id === 'maria-i' ? .10 : 1);
  if (personRoll(world, id, month, 'health') < oldAge + illnessRisk + (row.health < 25 ? 18 : 0)) {
    personalDeparture(world, id, 'dead', '死去しました。');
    return;
  }
  if (id === 'paul-i' && incumbent && year >= 1799 && nation.government.legitimacy < 56 &&
      eligibleHeirs(world, country).length && personRoll(world, id, month, 'palace') < 4 + (56 - nation.government.legitimacy) / 6) {
    personalDeparture(world, id, 'dead', '宮廷の支持を失い、宮廷政変で命を落としました。');
  }
}

function assessPersonalRival(world, country, court, nation) {
  const offices = Object.entries(court.offices);
  const position = offices.find(([, id]) => {
    const row = world.people.persons[id];
    const definition = world.peopleRules.people[id];
    return definition.abilities.ambition >= 7 && politicalFit(nation.regime, definition.ideology) < 0 &&
      nation.government.legitimacy < 52 && row.ties[court.head] < 48;
  });
  if (!position) return;
  const [, id] = position;
  const row = world.people.persons[id];
  if (row.loyalty < 27) {
    personalDeparture(world, id, 'disgraced', '宮廷・議会の対立で支持を失い失脚しました。');
    personalLegitimacy(world, country, -3);
  } else {
    row.loyalty = clampPerson(row.loyalty - 5);
    row.influence = clampPerson(row.influence + 2);
    personTie(world, id, court.head, -6);
    if (row.loyalty <= 35) personalLegitimacy(world, country, -1);
  }
}

function selectMilitaryCareerOrder(world, country, fields) {
  const { role, action, assetKey, assets } = fields;
  const candidates = Object.values(world.peopleRules.people).filter(row => row.country === country && row.roles.includes(role) &&
    row.id !== 'napoleon' && peopleCanServe(world, row.id, country));
  const score = row => row.abilities.military * 6 + world.people.persons[row.id].experience * .3 +
    world.people.persons[row.id].loyalty * .2;
  candidates.sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id));
  const orders = candidates.flatMap(row => assets.map(asset => ({ action, person: row.id, [assetKey]: asset.id })));
  const chosen = orders.find(order => !quotePersonalOrder(world, country, order).error);
  if (!chosen) return;
  return { order: chosen, score: Math.round(score(world.peopleRules.people[chosen.person])) };
}

function advanceOfficerAi(world, country) {
  if (aiControls(world, country, 'army')) {
    const field = [...world.military.troops.values()].filter(row => row.countryId === country && !row.generalId && row.soldiers >= 700)
      .sort((a, b) => b.soldiers - a.soldiers);
    const candidate = selectMilitaryCareerOrder(world, country, { role: 'general', action: 'general', assetKey: 'armyId', assets: field });
    if (candidate) issueAiOrder(world, country, { type: 'promotion-order', ...candidate.order },
      { goal: '将軍の任命', reason: '指揮官のいない軍を優先し、経験・能力・信任から選任。', score: candidate.score });
    else {
      const officer = Object.values(world.peopleRules.people).find(row => row.country === country && row.id !== 'napoleon' &&
        !quotePersonalOrder(world, country, { action: 'promote', person: row.id }).error);
      if (officer) issueAiOrder(world, country, { type: 'promotion-order', action: 'promote', person: officer.id },
        { goal: '軍功人事', reason: '指揮記録と戦績に基づく昇進。' });
    }
  }
  if (aiControls(world, country, 'navy')) {
    const fleets = world.maritime.fleets.filter(fleet => fleet.countryId === country && !fleet.admiralId && fleet.ships > 0);
    const candidate = selectMilitaryCareerOrder(world, country, { role: 'admiral', action: 'admiral', assetKey: 'fleetId', assets: fleets });
    if (candidate) issueAiOrder(world, country, { type: 'admiral-order', ...candidate.order },
      { goal: '艦隊指揮の強化', reason: '指揮官のいない艦隊に登用可能な提督を配属。', score: candidate.score });
  }
}

function advanceCourtPolitics(world, country, day, month) {
  const court = world.people.courts[country];
  const nation = world.nations.states[country];
  if (!nation.government.seat) return;
  const politicalAI = aiControls(world, country, 'politics');
  const diplomacyAI = aiControls(world, country, 'diplomacy');
  assessPersonalRival(world, country, court, nation);
  if (day % 3 === 0) advanceOfficerAi(world, country);
  if (court.dispute) {
    const ranked = court.dispute.options.filter(option => peopleCanServe(world, option.id, country)).map(option => ({
      id: option.id, score: option.score + Object.values(court.dispute.endorsements).filter(id => id === option.id).length * 9,
    })).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    const expires = court.dispute.expires;
    const needsApproval = country === world.governance.actor && world.governance.mode === 'partial' &&
      world.governance.approvals.includes('regime');
    const now = world.time.timestamp;
    if (!ranked.length) court.dispute = null;
    else if (politicalAI && needsApproval && now < expires && expires - now <= 2 * personalMonth) {
      const candidate = ranked[0];
      issueAiOrder(world, country, { type: 'personal-order', action: 'settle', person: candidate.id },
        { goal: '王位継承', reason: world.peopleRules.people[candidate.id].name + 'の継承を提案。継承権、国内支持、外国の承認を比較。',
          expires, choices: ranked.map(row => ({ action: row.id, score: row.score })) });
    } else if (now >= expires) {
      const legal = court.dispute.options.find(option => ranked.some(candidate => candidate.id === option.id)).id;
      if (politicalAI && !needsApproval) {
        issueAiOrder(world, country, { type: 'personal-order', action: 'settle', person: ranked[0].id },
          { goal: '王位継承', reason: '継承権、国内の支持、外国の承認を比較。', choices: ranked.map(row => ({ action: row.id, score: row.score })) });
        if (!court.dispute) return;
      }
      const winner = needsApproval ? legal : ranked[0].id;
      installHead(world, country, winner, winner === legal, '継承会議の審議期限により即位しました。');
      updateRegent(world, country);
    }
  }
  if (politicalAI && day % 3 === 0) {
    const offices = ['premier', 'finance', 'diplomacy', 'army', 'navy', 'interior'];
    const office = offices[((month % offices.length) + offices.length) % offices.length];
    const ranked = personalCandidates(world, country, office);
    const incumbent = ranked.find(candidate => candidate.id === court.offices[office]);
    const candidate = ranked[0];
    if (candidate && (!incumbent || candidate.score >= incumbent.score + 12)) {
      issueAiOrder(world, country, { type: 'personal-order', action: 'appoint', person: candidate.id, office },
        { goal: '政府人事', reason: '能力、信任、思想と政権の適合性を比較。', choices: ranked.slice(0, 3)
          .map(row => ({ action: row.id, score: Math.round(row.score) })) });
    }
  }
  if (diplomacyAI && month % 6 === 0 && hasCrown(world, country) && nation.government.legitimacy > 45) {
    for (const [target, foreignCourt] of Object.entries(world.people.courts)) {
      const dispute = foreignCourt.dispute;
      const pair = bilateral(world, country, target);
      if (!dispute || !pair || pair.opinion < 32 || dispute.endorsements[country]) continue;
      const candidate = dispute.options.filter(option => quotePersonalOrder(world, country, { action: 'endorse', person: option.id, target }).cost === 0)[0];
      if (candidate) issueAiOrder(world, country, { type: 'dynastic-order', action: 'endorse', person: candidate.id, target },
        { goal: '王朝外交', reason: '親交のある宮廷の優先継承者を承認。' });
    }
    const cooldown = court.lastMarriage === null || world.time.timestamp - court.lastMarriage > 3 * 365 * personalDay;
    if (cooldown) {
      const option = marriageOptions(world, country).find(row => {
        const target = world.peopleRules.people[row.targetPerson].country;
        return bilateral(world, country, target).opinion >= (world.strategy.mode === 'historical' ? 37 : 50);
      });
      if (option) issueAiOrder(world, country, { type: 'dynastic-order', action: 'marry', ...option },
        { goal: '宮廷間の関係安定', reason: '相手国の友好度と婚姻の条件を確認。' });
    }
  }
}

export function advancePeople(world) {
  if (!world.people) return;
  const stamp = world.time.timestamp;
  const month = Math.floor(stamp / personalMonth);
  if (month <= world.people.month) return;
  world.people.month = month;
  const year = new Date(stamp).getUTCFullYear();
  for (const definition of Object.values(world.peopleRules.people)) advancePersonalHealth(world, definition, month, year);
  maintainPersonalGenerals(world);
  const countries = Object.keys(world.people.courts);
  for (const [index, country] of countries.entries()) {
    syncPersonalGovernment(world, country);
    updateRegent(world, country);
    advanceCourtPolitics(world, country, index + month, month);
  }
}

export function personalAdmiral(world, fleet) {
  const id = fleet.admiralId;
  if (!id || !world.people?.persons[id] || !peopleCanServe(world, id, fleet.countryId)) return null;
  return world.peopleRules.people[id];
}

export function peopleView(world, country, full = false) {
  const court = world.people?.courts[country];
  if (!court) return null;
  const person = id => world.peopleRules.people[id]?.name ?? (id === 'council' ? '評議会' : null);
  const delegatedExecutive = !isMonarchy(world.nations.states[country].regime) && !hasCrown(world, country);
  const crown = formationCrown(world, country);
  const headId = crown ? crown.id : court.head ?? (delegatedExecutive ? court.offices.premier : null);
  const info = { head: person(headId), headId, sharedCrown: crown ? { leader: crown.leader, localCourt: person(court.head) } : null, house: world.peopleRules.houses[country]?.id === court.house ?
      world.peopleRules.houses[country].name : court.house === 'bonaparte' ? 'ボナパルト家' : court.house,
    regent: person(court.regent), claimant: person(court.claim),
    offices: Object.entries(court.offices).map(([key, id]) => ({ id, office: personalOfficeNames[key], name: person(id), key })),
    heirs: hasCrown(world, country) ? eligibleHeirs(world, country).map(id =>
      ({ id, name: person(id), age: personAge(world.peopleRules.people[id], world.time.timestamp) })) : [],
    dispute: court.dispute ? { expires: court.dispute.expires, options: court.dispute.options.filter(option =>
      peopleCanServe(world, option.id, country)).map(option => ({ ...option, name: person(option.id),
        supporters: Object.keys(court.dispute.endorsements).filter(id => court.dispute.endorsements[id] === option.id)
          .map(id => worldCountryName(world, id)) })) } : null };
  if (!full) return info;
  const persons = Object.values(world.peopleRules.people).filter(row => row.country === country && row.birth <= world.time.timestamp)
    .map(definition => {
      const { id, name, ideology, abilities, roles } = definition;
      const row = world.people.persons[id];
      return { id, name, ideology, abilities, roles, class: definition.class,
        age: personAge(definition, world.time.timestamp), available: peopleCanServe(world, id, country), since: row.since,
        status: row.status, ...Object.fromEntries(personalNumbers.map(key => [key, Math.round(row[key])])),
        spouse: person(row.spouse), ties: Object.entries(row.ties).map(([id, strength]) => ({ name: person(id), strength })),
        record: row.record.slice(-6).reverse() };
    });
  const orders = [];
  const add = (label, order) => {
    if (!quotePersonalOrder(world, country, order).error) orders.push({ label, ...order });
  };
  for (const row of persons) {
    for (const office of row.roles.filter(role => Object.hasOwn(officeSkills, role))) {
      add(row.name + 'を' + personalOfficeNames[office] + 'に任命', { action: 'appoint', person: row.id, office });
    }
    if (row.roles.includes('general')) add(row.name + 'を昇進', { action: 'promote', person: row.id });
    if (row.roles.includes('admiral')) for (const fleet of world.maritime.fleets.filter(fleet => fleet.countryId === country)) {
      add(row.name + 'を' + fleet.name + 'に任命', { action: 'admiral', person: row.id, fleetId: fleet.id });
    }
  }
  for (const row of info.offices) add(row.name + 'を' + row.office + 'から解任', { action: 'dismiss', office: row.key });
  for (const option of info.dispute?.options ?? []) add(option.name + 'の継承を承認', { action: 'settle', person: option.id });
  for (const [target, foreign] of Object.entries(world.people.courts)) {
    for (const option of foreign.dispute?.options ?? []) add(worldCountryName(world, target) + 'の' + person(option.id) + 'を支持',
      { action: 'endorse', target, person: option.id });
  }
  add('元首の退位と継承を開始', { action: 'abdicate' });
  for (const { label, ...order } of marriageOptions(world, country)) add(label + 'の婚姻を承認', { action: 'marry', ...order });
  return { ...info, persons, orders };
}

export function restorePeople(world, saved) {
  const invalid = () => { throw new Error('人物・王朝セーブが無効です。'); };
  if (!world.people) {
    if (saved !== null) invalid();
    return;
  }
  const person = id => Boolean(world.peopleRules.people[id]);
  const time = value => Number.isSafeInteger(value) && value <= world.time.timestamp;
  if (!saved?.persons || !saved.courts || !Array.isArray(saved.bonds) || !Number.isSafeInteger(saved.month) ||
      saved.month > Math.floor(world.time.timestamp / personalMonth) ||
      Object.keys(saved.persons).length !== Object.keys(world.people.persons).length ||
      Object.keys(saved.courts).length !== Object.keys(world.nations.states).length) invalid();
  for (const [id, row] of Object.entries(saved.persons)) {
    if (!person(id) || !row || !lifeStatuses.includes(row.status) || !time(row.since) || !row.ties ||
        !Array.isArray(row.record) || row.record.length > 24 || row.record.some(entry => !time(entry?.at) || typeof entry.detail !== 'string') ||
        personalNumbers.some(key => !Number.isFinite(row[key]) || row[key] < 0) || row.rank > 2 || row.health > 100 ||
        typeof row.crisis !== 'boolean' || (row.status === 'dead' && (row.health !== 0 || row.spouse)) ||
        Object.keys(row.ties).some(other => !person(other) || saved.persons[other]?.ties?.[id] !== row.ties[other] ||
          !Number.isFinite(row.ties[other]) || row.ties[other] < 0 || row.ties[other] > 100) ||
        row.spouse && (!person(row.spouse) || saved.persons[row.spouse]?.spouse !== id)) invalid();
  }
  for (const [id, court] of Object.entries(saved.courts)) {
    const validResident = value => person(value) && world.peopleRules.people[value].country === id;
    const inService = value => validResident(value) && saved.persons[value].status === 'living';
    if (!world.nations.states[id] || !court?.offices || !Array.isArray(court.former) || court.former.some(head => !validResident(head)) ||
        (court.head !== null && !inService(court.head)) || (court.claim !== null && !validResident(court.claim)) ||
        (court.regent !== null && court.regent !== 'council' && !inService(court.regent)) ||
        (court.lastMarriage !== null && !time(court.lastMarriage)) ||
        Object.entries(court.offices).some(([office, occupant]) => !Object.hasOwn(officeSkills, office) || !inService(occupant) ||
          !world.peopleRules.people[occupant].roles.includes(office)) ||
        court.dispute && (!time(court.dispute.opened) || !Number.isSafeInteger(court.dispute.expires) ||
          court.dispute.expires <= court.dispute.opened || !Array.isArray(court.dispute.options) || !court.dispute.endorsements ||
          court.dispute.options.some(option => !validResident(option.id) || !Number.isFinite(option.score)) ||
          Object.entries(court.dispute.endorsements).some(([country, claimant]) => !world.nations.states[country] ||
            !court.dispute.options.some(option => option.id === claimant)))) invalid();
  }
  if (saved.bonds.some(bond => !Array.isArray(bond?.people) || bond.people.length !== 2 || bond.people[0] === bond.people[1] ||
      bond.people.some(id => !person(id)) || !time(bond.at) || (bond.ended !== null && (!time(bond.ended) || bond.ended < bond.at)) ||
      (bond.ended === null && !bond.people.every(id => saved.persons[id].spouse === bond.people.find(other => other !== id))))) invalid();
  const commanders = world.maritime.fleets.filter(fleet => fleet.ships > 0 && fleet.admiralId);
  if (new Set(commanders.map(fleet => fleet.admiralId)).size !== commanders.length || commanders.some(fleet => {
    const def = world.peopleRules.people[fleet.admiralId];
    return !def || def.country !== fleet.countryId || !def.roles.includes('admiral') ||
      saved.persons[fleet.admiralId].status !== 'living';
  })) invalid();
  world.people = saved;
  maintainPersonalGenerals(world);
}
