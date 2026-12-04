import { aiControls, issueAiOrder } from './governance.js';
import { withNationalContext } from './national-contexts.js';
import { notifyCampaign } from './quality.js';
import { developmentExpense, supportDevelopment } from './development.js';
import { HOUR_MS } from './world.js';
import { executeWorldOrder } from './world-orders.js';
import { applyPoliticalUnrest } from './society.js';
import { transitionNationalPolitics } from './politics.js';
import { nationalAccount, nationalWar } from './nations.js';
import { bilateral, worldDecision } from './relations.js';

const historicalDay = 24 * HOUR_MS;
const historyLimit = value => Math.max(0, Math.min(100, value));

export function setupHistory(world, definitions) {
  if (new Set(definitions.map(row => row.id)).size !== definitions.length) throw Error('歴史イベントIDが重複しています。');
  world.historyRules = definitions.map(row => ({ ...row, start: Date.parse(row.from), end: Date.parse(row.until) }));
  world.history = { events: {}, wars: {}, people: {}, day: Math.floor(world.time.timestamp / historicalDay) };
}

function historyFacts(world, id) {
  const nation = world.nations.states[id];
  const account = nationalAccount(world, id);
  const player = id === world.military.playerCountryId;
  const local = world.nationalContexts?.[id];
  const politics = local?.politics ?? (player ? world.politics : null);
  const society = local?.society ?? (player ? world.society : null);
  const legitimacy = politics?.legitimacy ?? nation.government.legitimacy;
  const unrest = society ? Math.max(...[...society.regions.values()].map(row => row.previousUnrest)) :
    27 + Math.max(0, nation.market.food - 100) * .7 + Math.max(0, 45 - nation.credit) * .6;
  const war = nationalWar(world, id);
  const instability = Math.max(0, unrest - 35) + Math.max(0, 74 - legitimacy) * .8 + (war ? 12 : 0) +
    (nation.government.lostAt === null ? 0 : 25);
  return { regime: nation.regime, legitimacy, war, instability, credit: nation.credit, id, capitalLost: nation.government.lostAt !== null,
    fatigue: nation.fatigue, losses: world.military.nationalCasualties.get(id) ?? 0, seat: nation.government.seat,
    debtPerWorker: nation.debt / Math.max(1, account.civilianWorkers), civilWar: Boolean(society?.civilWar),
    influence: (world.history.people.napoleon?.influence ?? 0) + ((world.nationalContexts?.fr?.strategy ?? world.strategy).merits.napoleon?.influence ?? 0),
    restorationCrisis: nation.government.lostAt !== null || nation.fatigue > 45 || (nation.credit < 28 && legitimacy < 53) };
}

function matchesHistory(world, when, facts) {
  return (!when.regimes || when.regimes.includes(facts.regime)) &&
    (!when.after || when.after.every(id => world.history.events[id]?.choice)) &&
    (!when.afterChoice || Object.entries(when.afterChoice).every(([id, choices]) => choices.includes(world.history.events[id]?.choice))) &&
    (!when.controls || when.controls.every(id => historyControls(world, facts.id, id))) &&
    (!when.technology || world.development.nations[facts.id].completed[when.technology] !== undefined) &&
    (!when.opinionBelow || Object.entries(when.opinionBelow).every(([id, limit]) => bilateral(world, facts.id, id).opinion <= limit)) &&
    (!when.any || when.any.some(requirements => matchesHistory(world, requirements, facts))) &&
    (when.fatigue === undefined || facts.fatigue >= when.fatigue) &&
    (when.losses === undefined || facts.losses >= when.losses) &&
    (!when.capitalLost || facts.capitalLost) &&
    (when.maxCredit === undefined || facts.credit <= when.maxCredit) &&
    (when.debtPerWorker === undefined || facts.debtPerWorker >= when.debtPerWorker) &&
    (when.instability === undefined || facts.instability >= when.instability) &&
    (when.minCredit === undefined || facts.credit >= when.minCredit) &&
    (when.minLegitimacy === undefined || facts.legitimacy >= when.minLegitimacy) &&
    (when.influence === undefined || facts.influence >= when.influence) &&
    (!when.war || facts.war) && (!when.civilWar || facts.civilWar) &&
    (!when.restorationCrisis || facts.restorationCrisis);
}

function historyControls(world, country, id) {
  const area = world.military.territory.get(id);
  return area?.ownerId === country && area.controllerId === country;
}

function historyChoiceBlock(world, country, choice) {
  if (choice.cost && nationalAccount(world, country).treasury < choice.cost) return '決定に必要な国庫資金が不足しています。';
  if (choice.capital && !historyControls(world, country, choice.capital)) return '移転先を自国が支配している必要があります。';
  return '';
}

function rankHistoricalChoices(world, definition, facts) {
  const mode = world.strategy.mode;
  const score = choice => choice[mode] + (choice.rivals ? (facts.credit - 60) / 18 - facts.instability / 35 : 0) +
    (choice.regime === 'directory' && facts.regime === 'terror' ? 2 : 0) +
    (mode === 'adaptive' ? (choice.cost ? -Math.min(5, 2 * choice.cost / Math.max(1, nationalAccount(world, facts.id).treasury)) : 0) +
      (choice.capital && facts.capitalLost ? 5 : 0) + (choice.credit && facts.credit < 45 ? 3 : 0) : 0);
  return definition.choices.filter(choice => !historyChoiceBlock(world, definition.country, choice))
    .map(choice => ({ choice, score: score(choice) })).sort((a, b) => b.score - a.score);
}

function applyHistoryChoice(world, definition, choice) {
  const { country, title } = definition;
  const player = world.military.playerCountryId;
  const nation = world.nations.states[country];
  const state = world.history.events[definition.id];
  Object.assign(state, { choice: choice.id, resolvedAt: world.time.timestamp });
  if (choice.cost) developmentExpense(world, country, choice.cost);
  for (const [key, points] of Object.entries(choice.study ?? {})) supportDevelopment(world, country, key, points);
  if (choice.law) world.institutions[country].laws[choice.law] ??= world.time.timestamp;
  if (choice.credit) nation.credit = historyLimit(nation.credit + choice.credit);
  if (choice.currency) nation.currency = Math.max(.5, Math.min(1, nation.currency + choice.currency));
  for (const [other, change] of Object.entries(choice.opinion ?? {})) {
    const pair = bilateral(world, country, other);
    pair.opinion = Math.min(80, Math.max(-85, pair.opinion + change));
    world.diplomacy.revision++;
  }
  if (choice.capital) Object.assign(nation.government, { capital: choice.capital, seat: choice.capital,
    status: 'stable', administration: 1, lostAt: null, reopensAt: null, controller: null });
  if (choice.regime) {
    nation.regime = choice.regime;
    if (country === player) transitionNationalPolitics(world, choice.regime);
  }
  if (choice.legitimacy) {
    nation.government.legitimacy = historyLimit(nation.government.legitimacy + choice.legitimacy);
    if (country === player) world.politics.legitimacy = historyLimit(world.politics.legitimacy + choice.legitimacy);
  }
  if (choice.unrest && country === player) applyPoliticalUnrest(world, { title, detail: choice.text, national: choice.unrest });
  else if (choice.unrest) nation.historicalUnrest = Math.max(-12, Math.min(12, (nation.historicalUnrest ?? 0) + choice.unrest));
  if (choice.taxReform) {
    nation.taxReform = choice.taxReform;
    nation.credit = Math.min(100, nation.credit + 8);
  }
  if (choice.commission) {
    const general = world.politics.rules.branches.napoleon;
    world.military.generals.set(general.id, general);
    world.history.people.napoleon = { influence: nationalWar(world, country) || world.history.events.war1792?.choice === 'declare' ? 20 : 12 };
    if (country !== player || world.governance?.shared && aiControls(world, country, 'army')) {
      const army = [...world.military.troops.values()].filter(row => row.countryId === country && row.soldiers > 0)
        .sort((a, b) => b.soldiers - a.soldiers)[0];
      if (army) army.generalId = general.id;
    }
  }
  if (choice.rivals) {
    let conflictId;
    for (const opponent of choice.rivals) {
      const result = executeWorldOrder(world, country, { type: 'war', target: opponent, conflictId, reason: title + '。' + choice.text });
      if (!result.error) conflictId ??= bilateral(world, country, opponent).war.conflictId;
    }
  }
  if (definition.text || world.governance?.shared) worldDecision(world, 'historical-choice', [country], title + '。' + choice.name + '。' + choice.text);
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
  for (const definition of world.historyRules) {
    const state = world.history.events[definition.id];
    if (state?.choice || state?.expired || stamp < definition.start || (!state && stamp >= definition.end)) continue;
    const facts = historyFacts(world, definition.country);
    const isPlayer = world.military.playerCountryId === definition.country;
    const managed = world.governance?.shared && aiControls(world, definition.country, 'politics');
    if (!state && facts.seat && matchesHistory(world, definition.when, facts)) {
      world.history.events[definition.id] = { country: definition.country, opened: stamp,
        expires: Math.min(definition.end, stamp + 14 * historicalDay), choice: null };
      if (isPlayer && !managed) {
        notifyCampaign(world, 'history', definition.title, '国家方針の「人物・イベント」で決定できます。');
        notes.push(logNationalHistory(world, definition.title, '国家方針の「人物・イベント」で決定できます。保留時は14日以内に政府が判断します。'));
        continue;
      }
    }
    const pending = world.history.events[definition.id];
    if (!pending || state && !managed && stamp < pending.expires) continue;
    if (managed && world.governance.pending.some(row => row.proposal.order.event === definition.id && stamp < row.expires)) continue;
    let ranked = rankHistoricalChoices(world, definition, facts);
    if (managed && isPlayer && world.governance.mode === 'partial' && stamp >= pending.expires) {
      ranked = ranked.filter(({ choice }) => (!choice.regime || !world.governance.approvals.includes('regime')) &&
        (!choice.rivals?.length || !world.governance.approvals.includes('war')));
    }
    const best = ranked[0];
    if (!best) {
      if (stamp >= pending.expires) pending.expired = true;
      continue;
    }
    if (managed) {
      const result = issueAiOrder(world, definition.country, { type: 'history-choice', event: definition.id,
        choice: best.choice.id, regime: best.choice.regime, rivals: best.choice.rivals }, {
        goal: definition.title, cost: best.choice.cost ?? 0, choices: ranked.map(row => ({ action: row.choice.name, score: row.score })),
        reason: best.choice.text, expires: pending.expires,
      });
      if (result.title) notes.push(result);
      else if (result.error && stamp >= pending.expires) pending.expired = true;
    } else notes.push(applyHistoryChoice(world, definition, best.choice));
  }
  return notes;
}

export function nationalHistoryView(world) {
  if (!world.history) return [];
  return world.historyRules.flatMap(definition => {
    const state = world.history.events[definition.id];
    if (!state || state.expired || (!state.choice && state.country !== world.military.playerCountryId)) return [];
    return [{ id: definition.id, title: definition.title, text: world.definitions.countries.find(row => row.id === state.country).short,
      detail: definition.text, selected: state.choice, choices: definition.choices.map(choice =>
        ({ ...choice, disabled: Boolean(historyChoiceBlock(world, state.country, choice)) })), opened: state.opened, expires: state.expires }];
  });
}

export function commandNationalHistory(world, id, choiceId) {
  const state = world.history.events[id];
  const definition = world.historyRules.find(row => row.id === id);
  const choice = definition?.choices.find(row => row.id === choiceId);
  if (!state || state.expired || state.country !== world.military.playerCountryId || state.choice || !choice || world.time.ended) {
    return { error: '現在選べる歴史イベントの決定を確認してください。' };
  }
  const error = historyChoiceBlock(world, state.country, choice);
  return error ? { error } : applyHistoryChoice(world, definition, choice);
}

export function orderNationalHistoryChoice(world, actor, order) {
  const state = world.history.events[order.event];
  const definition = world.historyRules.find(row => row.id === order.event);
  const choice = definition?.choices.find(row => row.id === order.choice);
  if (!choice || !state || state.country !== actor || state.choice || state.expired ||
      !world.nations.states[actor].government.seat) return { error: '歴史上の選択肢が失効しています。' };
  const error = historyChoiceBlock(world, actor, choice);
  return error ? { error } : withNationalContext(world, actor, () => applyHistoryChoice(world, definition, choice));
}
