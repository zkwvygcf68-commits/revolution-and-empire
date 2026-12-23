import { commandStatuteOrder, isStatuteEnacted, setupStatuteCatalogue, statuteDissent, statuteEffect, validateStatuteSave } from './statutes.js';
import { westminsterBillBlock } from './westminster.js';
import { personalOfficeModifier } from './people.js';
import { politicalParties } from './politics.js';
import { HOUR_MS } from './world.js';
import { apportion, nationalAccount } from './nations.js';
import { worldCountryName, worldDecision } from './relations.js';
import { recordTurningPoint } from './campaign.js';

const institutionYear = 365 * 24 * HOUR_MS;
const institutionLimit = value => Math.max(0, Math.min(100, value));

export function isMonarchy(regime) {
  return ['royal', 'constitutional', 'westminster', 'empire'].includes(regime);
}

export function setupInstitutions(world, rules) {
  world.institutionRules = rules;
  setupStatuteCatalogue(world, rules.statutes);
  world.institutions = Object.fromEntries(Object.keys(world.nations.states).map(id => [id, {
    regime: null, cabinet: {}, laws: {}, seats: {}, coalition: [], approval: {}, nextElection: null, lastElection: null,
  }]));
  refreshInstitutions(world, false);
}

function institutionalDissent(world, country) {
  const nation = world.nations.states[country];
  const counts = {};
  const pressures = Math.max(15, Math.min(75, 47 - (nation.budget?.life ?? 62) * .51 -
    (nation.government.legitimacy - 55) * .21 + nation.fatigue * .25 + (nation.historicalUnrest ?? 0)));
  for (const area of world.territory) {
    if (area.ownerId !== country) continue;
    for (const [index, pop] of world.population.provinces[area.id].cohorts.entries()) {
      const group = world.industryRules.occupations[index].group;
      const row = counts[group] ??= { people: 0, dissent: 0 };
      row.people += pop.size;
      const integration = world.statehood?.territories[area.id];
      row.dissent += pop.size * (pressures + (area.controllerId === country ? 0 : 22) +
        (integration?.until > world.time.timestamp ? 8 : 0) +
        institutionalUnrest(world, country, group));
    }
  }
  return counts;
}

function cabinetSelection(definitions, coalition, seats, approval) {
  const first = coalition[0];
  const second = coalition.slice(1).sort((a, b) => (seats[b] ?? 0) - (seats[a] ?? 0) ||
    (approval[b] ?? 0) - (approval[a] ?? 0))[0] ?? first;
  return Object.fromEntries(definitions.map(role => [role.id, coalition.includes(role.affinity) ?
    role.affinity : ['foreign', 'justice', 'navy'].includes(role.id) ? second : first]));
}

export function refreshInstitutions(world, elections = true) {
  if (!world.institutions) return;
  const { timestamp } = world.time;
  const player = world.military.playerCountryId;
  const parties = world.politics.rules.parties;
  for (const [id, nation] of Object.entries(world.nations.states)) {
    const civic = world.institutions[id];
    if (civic.regime === nation.regime && id === player) continue;
    const definition = world.politics.rules.regimes[nation.regime];
    if (civic.regime !== nation.regime) {
      civic.regime = nation.regime;
      civic.seats = Object.fromEntries(parties.map((party, index) => [party.id, definition.initialSeats[index]]));
      civic.coalition = [...definition.government];
      civic.cabinet = cabinetSelection(world.institutionRules.offices, civic.coalition, civic.seats, civic.approval);
      civic.nextElection = definition.firstElectionHours ? timestamp + institutionYear : null;
      if (!isMonarchy(nation.regime)) {
        for (const pact of Object.values(world.relations.pairs)) {
          if (pact.dynasty && pact.countries.includes(id)) {
            pact.dynasty = false;
            world.diplomacy.revision++;
          }
        }
      }
    }
    if (id === player || !elections || !nation.government.seat) continue;
    const populations = institutionalDissent(world, id);
    const votes = parties.map(party => {
      let base = 0, total = 0, dissent = 0;
      const group = world.politics.groups.get(party.id);
      for (const [occupation, pop] of Object.entries(populations)) {
        const weight = group.members[occupation] ?? 0;
        total += pop.people * weight;
        dissent += pop.dissent * weight;
        const rights = institutionalEffects(world, id);
        const franchise = Math.min(rights.franchiseCeiling ?? 1, Math.max(definition.franchise[occupation] ?? 0, rights.franchise));
        base += Math.max(0, pop.people - pop.dissent * .005) * weight * franchise;
      }
      civic.approval[party.id] = total ? Math.round(institutionLimit(100 - dissent / total)) : 50;
      return base;
    });
    if (civic.nextElection === null || civic.nextElection > timestamp || (nation.government.reopensAt ?? -Infinity) > timestamp ||
        !votes.some(Boolean)) continue;
    const seats = apportion(100, votes);
    civic.seats = Object.fromEntries(parties.map((party, i) => [party.id, seats[i]]));
    const ranked = [...parties].sort((a, b) => civic.seats[b.id] - civic.seats[a.id]);
    const leader = ranked.shift();
    const cabinet = [leader.id];
    if (definition.electiveCabinet) {
      ranked.sort((a, b) => Math.abs(a.affinity - leader.affinity) - Math.abs(b.affinity - leader.affinity));
      for (const party of ranked) {
        if (cabinet.reduce((sum, key) => sum + civic.seats[key], 0) >= 51) break;
        if (civic.seats[party.id]) cabinet.push(party.id);
      }
    }
    civic.coalition = cabinet;
    civic.cabinet = cabinetSelection(world.institutionRules.offices, cabinet, civic.seats, civic.approval);
    civic.lastElection = timestamp;
    civic.nextElection = timestamp + institutionYear * 4;
    nation.government.legitimacy = institutionLimit(nation.government.legitimacy + 4);
    worldDecision(world, 'election', [id], worldCountryName(world, id) + 'で' + leader.name + 'が第1党。');
  }
}

export function appointElectionCabinet(world) {
  if (!world.institutions) return;
  const civic = world.institutions[world.military.playerCountryId];
  const { government, seats } = world.politics;
  civic.cabinet = cabinetSelection(world.institutionRules.offices, government, seats, {});
}

export function institutionalEffects(world, country) {
  if (!world.institutions?.[country]) return { tax: 1, harvest: 1, franchise: 0 };
  const definitions = world.institutionRules.laws;
  return { tax: (isStatuteEnacted(world, country, 'equal-tax') ? definitions['equal-tax'].tax : 1) * (1 + statuteEffect(world, country, 'tax')),
    harvest: (isStatuteEnacted(world, country, 'land-tenure') ? definitions['land-tenure'].harvest : 1) * (1 + statuteEffect(world, country, 'harvest')),
    franchise: Math.max(isStatuteEnacted(world, country, 'franchise') ? definitions.franchise.franchise : 0, statuteEffect(world, country, 'franchise')),
    franchiseCeiling: statuteEffect(world, country, 'franchiseCeiling') || 1 };
}

export function institutionalUnrest(world, country, group) {
  let result = 0;
  const civic = world.institutions?.[country];
  if (civic) for (const [id, law] of Object.entries(world.institutionRules.laws)) {
    if (isStatuteEnacted(world, country, id)) result += law.unrest[group] ?? 0;
  }
  return result + statuteDissent(world, country, group);
}

export function cabinetModifier(world, country, office) {
  if (!world.institutions) return 0;
  const civic = world.institutions?.[country];
  const role = world.institutionRules?.offices.find(row => row.id === office);
  return (role && role.affinity === civic?.cabinet[office] ? 1 : 0) + personalOfficeModifier(world, country, office) * .65;
}

export function restoreInstitutions(world, saved) {
  if (!saved || Object.keys(saved).length !== Object.keys(world.institutions).length) throw Error('政府セーブが無効です。');
  const parties = new Set(world.politics.rules.parties.map(party => party.id));
  const time = value => value === null || Number.isSafeInteger(value);
  for (const id of Object.keys(world.institutions)) {
    const row = saved[id];
    if (!row || !world.politics.rules.regimes[row.regime] || !row.laws || !row.seats || !row.approval ||
        !Array.isArray(row.coalition) || row.coalition.some(faction => !parties.has(faction)) ||
        !time(row.nextElection) || !time(row.lastElection) || !row.cabinet || !validateStatuteSave(world, row, world.time.timestamp) ||
        Object.entries(row.laws).some(([law, at]) => !Object.hasOwn(world.institutionRules.laws, law) || !Number.isSafeInteger(at)) ||
        world.institutionRules.offices.some(role => !parties.has(row.cabinet[role.id]))) throw Error('政府セーブが無効です。');
  }
  world.institutions = saved;
}

export function quoteInstitutionLaw(world, actor, lawId, parties) {
  const law = Object.hasOwn(world.institutionRules.laws, lawId) ? world.institutionRules.laws[lawId] : null;
  if (!law) return { error: '改正案を選んでください。' };
  const civic = world.institutions[actor], nation = world.nations.states[actor];
  const government = nation.government;
  const definition = world.politics.rules.regimes[nation.regime];
  const player = actor === world.military.playerCountryId;
  const coalition = player ? world.politics.government : civic.coalition;
  const seats = player ? world.politics.seats : civic.seats;
  const delegates = parties ?? (player ? politicalParties(world) : null);
  const approval = delegates ? Object.fromEntries(delegates.map(row => [row.id, row.approval])) : civic.approval;
  const votes = Object.keys(law.votes).map(id => ({
    id, seats: seats[id], score: institutionLimit(law.votes[id] + ((approval[id] ?? 64) - 64) * .47 + (coalition.includes(id) ? 8 : 0)),
  })).map(row => ({ ...row, yes: row.score >= 50 }));
  const yes = votes.reduce((sum, row) => sum + (row.yes ? row.seats : 0), 0);
  const legit = player ? world.politics.legitimacy : government.legitimacy;
  const required = definition.legislature ? 51 : 45;
  let error = '';
  if (world.time.ended || !government.seat || (government.reopensAt ?? -Infinity) > world.time.timestamp) error = '政府が施行できる状態にありません。';
  else if (civic.laws[lawId]) error = 'すでに施行されています。';
  else if (law.legislature && !definition.firstElectionHours) error = '選挙を行う議会が必要です。';
  else if (nationalAccount(world, actor).treasury < law.cost) error = '施行費が国庫にありません。';
  else if (westminsterBillBlock(world,actor,'law')) error = westminsterBillBlock(world,actor,'law');
  else if (yes < required || (definition.crownThreshold && legit < definition.crownThreshold)) error = '議席または裁可に必要な支持に届きません。';
  return { id: lawId, name: law.name, cost: law.cost, description: law.description, votes, yes, required, error, active: Boolean(civic.laws[lawId]) };
}

export function commandInstitution(world, actor, order, parties) {
  if (!world.institutions?.[actor] || world.time.ended) return { error: '政府を確認してください。' };
  const civic = world.institutions[actor];
  if (world.governance?.shared && order.action !== 'appoint') {
    return commandStatuteOrder(world, actor, { ...order, action:order.action === 'enact' ? 'file' : order.action });
  }
  if (order.action === 'appoint') {
    const nation = world.nations.states[actor];
    const coalition = actor === world.military.playerCountryId ? world.politics.government : civic.coalition;
    if (!nation.government.seat || (nation.government.reopensAt ?? -Infinity) > world.time.timestamp || !coalition.includes(order.faction) ||
        !world.institutionRules.offices.some(role => role.id === order.office)) return { error: '閣内の勢力と役職を選んでください。' };
    civic.cabinet[order.office] = order.faction;
    return { title: '閣僚を任命' };
  }
  if (order.action !== 'enact') return { error: '政府の命令が無効です。' };
  const quote = quoteInstitutionLaw(world, actor, order.law, parties);
  if (quote.error) return quote;
  nationalAccount(world, actor).treasury -= quote.cost;
  civic.laws[order.law] = world.time.timestamp;
  world.economy.revision++;
  const title = quote.name + 'を施行';
  worldDecision(world, 'law', [actor], worldCountryName(world, actor) + 'が' + title + '。');
  if (actor === world.military.playerCountryId) recordTurningPoint(world, title, quote.description);
  return { title, detail: quote.description };
}

export function institutionsView(world, parties) {
  if (!world.institutions) return undefined;
  const id = world.military.playerCountryId;
  const regime = world.nations.states[id].regime;
  const civic = world.institutions[id];
  const head = regime === 'empire' && id === 'fr' ? '皇帝ナポレオン1世' : regime === 'consulate' ? '第一統領' :
    isMonarchy(regime) ? world.institutionRules.crowns[id] ?? '王室' : world.politics.regime.executive;
  return { head, legislation: world.governance?.shared ? { day: Math.floor(world.time.timestamp / (24 * HOUR_MS)), actor: id, agenda: civic.bill?.law } : null, offices: world.institutionRules.offices.map(role => ({ ...role, faction: civic.cabinet[role.id] })),
    laws: world.governance?.shared ? [] : Object.keys(world.institutionRules.laws).map(law => quoteInstitutionLaw(world, id, law, parties)) };
}
