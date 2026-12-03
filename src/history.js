import { HOUR_MS } from './world.js';
import { declareNavalWar } from './diplomacy.js';
import { applyPoliticalUnrest } from './society.js';
import { transitionNationalPolitics } from './politics.js';
import { nationalAccount, nationalWar } from './nations.js';

const historicalDay = 24 * HOUR_MS;
const historyLimit = value => Math.max(0, Math.min(100, value));

export function setupHistory(world, definitions) {
  world.historyRules = definitions.map(row => ({ ...row, start: Date.parse(row.from), end: Date.parse(row.until) }));
  world.history = { events: {}, wars: {}, people: {}, day: Math.floor(world.time.timestamp / historicalDay) };
}

function historyFacts(world, id) {
  const nation = world.nations.states[id];
  const account = nationalAccount(world, id);
  const player = id === world.military.playerCountryId;
  const politics = world.politics;
  const legitimacy = player ? politics.legitimacy : nation.government.legitimacy;
  const unrest = player ? Math.max(...[...world.society.regions.values()].map(row => row.previousUnrest)) :
    27 + Math.max(0, nation.market.food - 100) * .7 + Math.max(0, 45 - nation.credit) * .6;
  const war = nationalWar(world, id);
  const instability = Math.max(0, unrest - 35) + Math.max(0, 74 - legitimacy) * .8 + (war ? 12 : 0) +
    (nation.government.lostAt === null ? 0 : 25);
  return { regime: nation.regime, legitimacy, war, instability, credit: nation.credit,
    debtPerWorker: nation.debt / Math.max(1, account.civilianWorkers), civilWar: player && world.society.civilWar,
    influence: (world.history.people.napoleon?.influence ?? 0) + (world.strategy.merits.napoleon?.influence ?? 0),
    restorationCrisis: nation.government.lostAt !== null || nation.fatigue > 45 || (nation.credit < 28 && legitimacy < 53) };
}

function matchesHistory(world, definition, facts) {
  const when = definition.when;
  return (!when.regimes || when.regimes.includes(facts.regime)) &&
    (!when.after || when.after.every(id => world.history.events[id]?.choice)) &&
    (when.debtPerWorker === undefined || facts.debtPerWorker >= when.debtPerWorker) &&
    (when.instability === undefined || facts.instability >= when.instability) &&
    (when.minCredit === undefined || facts.credit >= when.minCredit) &&
    (when.minLegitimacy === undefined || facts.legitimacy >= when.minLegitimacy) &&
    (when.influence === undefined || facts.influence >= when.influence) &&
    (!when.war || facts.war) && (!when.civilWar || facts.civilWar) &&
    (!when.restorationCrisis || facts.restorationCrisis);
}

function selectHistoryChoice(world, definition, facts) {
  const mode = world.strategy.mode;
  const score = choice => choice[mode] + (choice.rivals ? (facts.credit - 60) / 18 - facts.instability / 35 : 0) +
    (choice.regime === 'directory' && facts.regime === 'terror' ? 2 : 0);
  return [...definition.choices].sort((a, b) => score(b) - score(a))[0];
}

function applyHistoryChoice(world, definition, choice) {
  const { country, title } = definition;
  const player = world.military.playerCountryId;
  const nation = world.nations.states[country];
  const state = world.history.events[definition.id];
  Object.assign(state, { choice: choice.id, resolvedAt: world.time.timestamp });
  if (choice.regime) {
    nation.regime = choice.regime;
    if (country === player) transitionNationalPolitics(world, choice.regime);
  }
  if (choice.legitimacy) {
    nation.government.legitimacy = historyLimit(nation.government.legitimacy + choice.legitimacy);
    if (country === player) world.politics.legitimacy = historyLimit(world.politics.legitimacy + choice.legitimacy);
  }
  if (choice.unrest && country === player) applyPoliticalUnrest(world, { title, detail: choice.text, national: choice.unrest });
  if (choice.taxReform) {
    nation.taxReform = choice.taxReform;
    nation.credit = Math.min(100, nation.credit + 8);
  }
  if (choice.commission) {
    const general = world.politics.rules.branches.napoleon;
    world.military.generals.set(general.id, general);
    world.history.people.napoleon = { influence: nationalWar(world, country) || world.history.events.war1792?.choice === 'declare' ? 20 : 12 };
    if (country !== player) {
      const army = [...world.military.troops.values()].filter(row => row.countryId === country && row.soldiers > 0)
        .sort((a, b) => b.soldiers - a.soldiers)[0];
      if (army) army.generalId = general.id;
    }
  }
  if (choice.rivals) {
    for (const opponent of choice.rivals) {
      if (country === player || opponent === player) {
        declareNavalWar(world, country === player ? opponent : country);
      } else {
        world.history.wars[definition.id + ':' + opponent] = { countries: [country, opponent],
          started: world.time.timestamp, ends: world.time.timestamp + Math.round(choice.warYears * 365.25) * historicalDay };
      }
    }
  }
  return logNationalHistory(world, title, choice.name + '。' + choice.text);
}

function logNationalHistory(world, title, detail) {
  const note = { title, detail, timestamp: world.time.timestamp };
  world.strategy.history.unshift(note);
  world.strategy.history.length = Math.min(24, world.strategy.history.length);
  world.strategy.alert++;
  return note;
}

export function advanceHistory(world) {
  if (!world.history) return [];
  const stamp = world.time.timestamp;
  const day = Math.floor(stamp / historicalDay);
  if (day <= world.history.day) return [];
  world.history.day = day;
  const notes = [];
  for (const [id, war] of Object.entries(world.history.wars)) {
    if (war.ends > stamp) continue;
    delete world.history.wars[id];
    const names = war.countries.map(id => world.definitions.countries.find(country => country.id === id).short);
    notes.push(logNationalHistory(world, names.join('・') + 'が停戦', '歴史イベントで始まった戦争の停戦期限を迎えました。'));
  }
  for (const definition of world.historyRules) {
    const state = world.history.events[definition.id];
    if (state?.choice || stamp < definition.start || (!state && stamp >= definition.end)) continue;
    const facts = historyFacts(world, definition.country);
    if (state && stamp >= state.expires) {
      notes.push(applyHistoryChoice(world, definition, selectHistoryChoice(world, definition, facts)));
    } else if (!state && matchesHistory(world, definition, facts)) {
      const isPlayer = world.military.playerCountryId === definition.country;
      world.history.events[definition.id] = { country: definition.country, opened: stamp,
        expires: Math.min(definition.end, stamp + 14 * historicalDay), choice: null };
      if (isPlayer) {
        world.time.paused = true;
        notes.push(logNationalHistory(world, definition.title, '国家方針の「人物・イベント」で決定できます。保留時は14日以内に政府が判断します。'));
      } else {
        notes.push(applyHistoryChoice(world, definition, selectHistoryChoice(world, definition, facts)));
      }
    }
  }
  return notes;
}

export function nationalHistoryView(world) {
  if (!world.history) return [];
  return world.historyRules.flatMap(definition => {
    const state = world.history.events[definition.id];
    if (!state || (!state.choice && state.country !== world.military.playerCountryId)) return [];
    return [{ id: definition.id, title: definition.title, text: world.definitions.countries.find(row => row.id === state.country).short,
      selected: state.choice, choices: definition.choices, opened: state.opened, expires: state.expires }];
  });
}

export function commandNationalHistory(world, id, choiceId) {
  const state = world.history.events[id];
  const definition = world.historyRules.find(row => row.id === id);
  const choice = definition?.choices.find(row => row.id === choiceId);
  if (!state || state.country !== world.military.playerCountryId || state.choice || !choice || world.time.ended) {
    return { error: '現在選べる歴史イベントの決定を確認してください。' };
  }
  return applyHistoryChoice(world, definition, choice);
}
