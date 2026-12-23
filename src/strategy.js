import { noteWorldTimeline } from './governance.js';
import { nationalProgrammeView } from './national-programmes.js';
import { napoleonPoliticalBasis } from './political-career.js';
import { developmentExpense, developmentView, supportDevelopment } from './development.js';
import { nationalAccount } from './nations.js';
import { incomingPeaceOffer } from './relations.js';
import { executeWorldOrder } from './world-orders.js';
import { commandNationalHistory, nationalHistoryView } from './history.js';
import { HOUR_MS } from './world.js';
import { economyView, fundPublicPolicy } from './economy.js';
import { applyPoliticalUnrest } from './society.js';
import { socialLawLevel } from './statutes.js';

export const STRATEGY_AI_MODES = ['adaptive', 'historical'];

export function setupStrategy(world, rules, stories) {
  const scenario = world.definitions.scenario.id;
  const player = world.military.playerCountryId;
  const people = player === 'fr' ? rules.people.filter(person => !person.scenario || person.scenario === scenario || (world.definitions.scenario.grand && person.id === "napoleon"))
    : [...world.military.generals.values()].filter(person => person.countryId === player)
      .map(person => ({ ...person, role: '将軍', influence: 8, general: true }));
  const profile = stories?.profiles[player];
  const focuses = [...rules.focuses.filter(focus => !focus.scenario || focus.scenario === scenario), ...(profile?.focuses ?? [])];
  people.push(...(profile?.people ?? []).map(person => ({ ...person, start: Date.parse(person.fromDate),
    end: person.untilDate ? Date.parse(person.untilDate) : Infinity })));
  const nationalEvents = rules.events.filter(event => event.scenario === scenario);
  if (!world.politics || new Set(focuses.map(focus => focus.id)).size !== focuses.length ||
      focuses.some(focus => focus.parent && !focuses.some(parent => parent.id === focus.parent)) ||
      rules.ai.countries.some(id => id !== player && !world.diplomacy.nations.has(id))) throw new Error('国家方針データが無効です。');
  world.strategy = {
    rules, people, focuses, nationalEvents, mode: 'adaptive', completed: [], active: null,
    appointments: {}, merits: {}, recordedBattles: [], events: {}, history: [], alert: 0,
  };
  const actors = world.definitions.scenario.grand ? [...world.diplomacy.nations.keys()] :
    [...rules.ai.countries, ...(player === 'fr' ? [] : ['fr'])].filter(id => id !== player);
  for (const id of actors) {
    const country = world.diplomacy.nations.get(id);
    country.budget = { revenue: 0, upkeep: 0, net: 0, stance: country.atWar ? 'advance' : 'neutral',
      reason: '翌日の収支を集計します。', offer: null };
  }
}

const strategyClamp = value => Math.max(0, Math.min(100, value));
const nationalScenarioHour = world => (world.time.timestamp - Date.parse(world.definitions.scenario.start)) / HOUR_MS;

function usesCampaignFocuses(world) {
  return Boolean(world.governance?.shared && world.focusCatalogues?.has(world.military.playerCountryId));
}

function personAvailable(world, person) {
  return (!person.general || world.military.generals.has(person.id)) &&
    (person.start === undefined || (person.start <= world.time.timestamp && world.time.timestamp < person.end)) &&
    (!person.regimes || person.regimes.includes(world.politics.regimeId));
}

export function nationalInfluence(world, id) {
  const person = world.strategy?.people.find(row => row.id === id);
  if (!person || !personAvailable(world, person)) return 0;
  if (id === 'napoleon' && world.history) return napoleonPoliticalBasis(world, world.politics, world.society)?.reputation ?? 0;
  return strategyClamp(person.influence + (world.strategy.merits[id]?.influence ?? 0));
}

export function advisorModifier(world, office) {
  const id = world.strategy?.appointments[office];
  return id ? Math.min(6, Math.floor(nationalInfluence(world, id) / 4)) : 0;
}

function strategyLog(world, title, detail, alert = true) {
  const event = { timestamp: world.time.timestamp, title, detail };
  world.strategy.history.unshift(event);
  world.strategy.history.length = Math.min(24, world.strategy.history.length);
  if (alert) world.strategy.alert++;
  return event;
}

export function recognizeNationalVictory(world, battle) {
  const strategy = world.strategy;
  if (!strategy || battle.winner !== 'player' || strategy.recordedBattles.includes(battle.id)) return [];
  const commanded = new Set(battle.armyIds.map(id => world.military.troops.get(id)?.generalId));
  const winners = strategy.people.filter(person => person.general && commanded.has(person.id) && !(world.history && person.id === 'napoleon'));
  strategy.recordedBattles.push(battle.id);
  if (!winners.length) return [];
  for (const person of winners) {
    const previous = strategy.merits[person.id] ?? { victories: 0, influence: 0 };
    strategy.merits[person.id] = { victories: previous.victories + 1, influence: Math.min(100, previous.influence + 6) };
  }
  const challenger = world.politics.regimeId === 'directory' && winners.some(person => person.risk);
  const legitimacy = challenger ? -2 : 1;
  world.politics.legitimacy = strategyClamp(world.politics.legitimacy + legitimacy);
  return [strategyLog(world, '会戦の軍功と政権への影響',
    `${winners.map(person => person.name).join('・')}の影響力 +6。政権の正統性 ${legitimacy > 0 ? '+' : ''}${legitimacy}。`)];
}

function applyStrategyEffect(world, effect, title, text) {
  const economy = world.economy;
  for (const key of ['treasury', 'food', 'equipment']) {
    if (effect[key]) {
      economy.account[key] += effect[key];
      economy.revision++;
    }
  }
  if (effect.legitimacy) world.politics.legitimacy = strategyClamp(world.politics.legitimacy + effect.legitimacy);
  if (effect.unrest) applyPoliticalUnrest(world, { title, detail: text, national: effect.unrest });
  for (const [id, influence] of Object.entries(effect.influence ?? {})) {
    const prior = world.strategy.merits[id] ?? { victories: 0, influence: 0 };
    world.strategy.merits[id] = { ...prior, influence: Math.min(100, prior.influence + influence) };
  }
}

function focusBlock(world, focus) {
  const { active, completed, focuses } = world.strategy;
  if (completed.includes(focus.id)) return '';
  if (world.time.ended) return 'キャンペーンは終了しています。';
  if (focus.cost && nationalAccount(world, world.military.playerCountryId).treasury < focus.cost) return '方針を実行する国庫資金が不足しています。';
  if (focus.whenChoice && world.history.events[focus.whenChoice[0]]?.choice !== focus.whenChoice[1]) {
    const rule = world.historyRules.find(row => row.id === focus.whenChoice[0]);
    const choice = rule.choices.find(row => row.id === focus.whenChoice[1]);
    return `「${rule.title}」で「${choice.name}」を選ぶと実行できます。`;
  }
  if (focus.effect.study && world.development.nations[world.military.playerCountryId].completed[focus.effect.study] !== undefined && focus.cost) {
    return '対象の技術・制度は導入済みです。';
  }
  if (focus.regime && world.politics.regimeId !== focus.regime) return `${world.politics.rules.regimes[focus.regime].name}で実行できます。`;
  if (focus.parent && !completed.includes(focus.parent)) return `「${focuses.find(row => row.id === focus.parent).name}」の完了が必要です。`;
  if (focus.track && focuses.some(row => completed.includes(row.id) && row.track && Boolean(row.whenChoice) === Boolean(focus.whenChoice) && row.track !== focus.track)) return '対立するルートを選択済みです。';
  if (active) return '実行中の国家方針が完了すると選べます。';
  if (world.time.timestamp + focus.hours * HOUR_MS >= world.end) return 'キャンペーン終了までに完了できません。';
  return '';
}

function eventMatches(world, branch, endOfWindow) {
  if (branch.afterDeadline && !endOfWindow) return false;
  const where = branch.when ?? {};
  if (where.priceAtLeast !== undefined && economyView(world).price < where.priceAtLeast) return false;
  if (where.rightsReformed && socialLawLevel(world, 'rights') !== 'reformed') return false;
  if (where.napoleonVictory && !world.politics.paths?.victories.length) return false;
  return where.legitimacyAtMost === undefined || world.politics.legitimacy <= where.legitimacyAtMost;
}

export function settleLegacyFocus(world) {
  const { strategy, time } = world;
  if (!strategy?.active || time.ended || strategy.active.finish > time.timestamp) return;
  const focus = strategy.focuses.find(row => row.id === strategy.active.id);
  strategy.active = null;
  if (focus.regime && world.politics.regimeId !== focus.regime) {
    return strategyLog(world, `方針を中止　${focus.name}`, '前提となる政体が変わりました。');
  }
  strategy.completed.push(focus.id);
  if (focus.effect.study) supportDevelopment(world, world.military.playerCountryId, focus.effect.study, focus.effect.studyAmount ?? 28);
  applyStrategyEffect(world, focus.effect, focus.name, focus.text);
  noteWorldTimeline(world, { timestamp: time.timestamp, kind: 'focus-completed',
    countries: [world.military.playerCountryId], detail: focus.name + '。' + focus.text });
  return strategyLog(world, `方針を完了　${focus.name}`, focus.text);
}

export function advanceStrategy(world) {
  const { strategy, time } = world;
  if (!strategy || time.ended) return [];
  const settled = settleLegacyFocus(world);
  const notes = settled ? [settled] : [];
  const hours = nationalScenarioHour(world);
  for (const event of strategy.nationalEvents) {
    if (Object.hasOwn(strategy.events, event.id) || hours < event.hours) continue;
    const branch = event.branches.find(row => eventMatches(world, row, hours >= (event.deadline ?? event.hours)));
    if (!branch) continue;
    strategy.events[event.id] = { branch: branch.id, choice: null };
    notes.push(strategyLog(world, event.title, branch.text));
  }
  return notes;
}

export function commandStrategy(world, command) {
  const { strategy, time } = world;
  const error = text => ({ error: text });
  if (!strategy || time.ended) return error('現在は国家方針を変更できません。');
  switch (command.type) {
    case 'strategy-development':
      return executeWorldOrder(world, world.military.playerCountryId, command);
    case 'strategy-ai-mode':
      if (!STRATEGY_AI_MODES.includes(command.mode)) return error('AIの設定が無効です。');
      strategy.mode = command.mode;
      return { title: command.mode === 'historical' ? '史実AIを選択しました。' : '情勢AIを選択しました。' };
    case 'strategy-focus': {
      if (usesCampaignFocuses(world)) return error('この国の方針は国家方針ツリーで採択してください。');
      const focus = strategy.focuses.find(row => row.id === command.id);
      if (!focus || strategy.completed.includes(focus.id)) return error('選べる方針が見つかりません。');
      const blocked = focusBlock(world, focus);
      if (blocked) return error(blocked);
      if (focus.cost) developmentExpense(world, world.military.playerCountryId, focus.cost);
      strategy.active = { id: focus.id, finish: time.timestamp + focus.hours * HOUR_MS };
      return strategyLog(world, `方針を開始　${focus.name}`, `${focus.hours}時間で完了。`, false);
    }
    case 'strategy-advisor': {
      const person = strategy.people.find(row => row.id === command.id && row.appointment);
      if (!person || !personAvailable(world, person)) return error('現在登用できる人物を選んでください。');
      if (strategy.appointments[person.appointment] === person.id) return error('この人物は任命済みです。');
      strategy.appointments[person.appointment] = person.id;
      return strategyLog(world, `${person.name}を登用`,
        person.appointment === 'political' ? '政権側の法案支持を底上げします。' : '交渉相手の講和許容度を引き上げます。', false);
    }
    case 'strategy-event': {
      if (world.history) return commandNationalHistory(world, command.id, command.choice);
      const event = strategy.nationalEvents.find(row => row.id === command.id);
      const entry = event && strategy.events[event.id];
      const branch = entry && event.branches.find(row => row.id === entry.branch);
      const choice = branch && !entry.choice && branch.choices.find(row => row.id === command.choice);
      if (!choice) return error('選べる選択肢がありません。');
      if (choice.cost && !fundPublicPolicy(world, { cost: choice.cost })) return error('必要な国庫資金が不足しています。');
      entry.choice = choice.id;
      applyStrategyEffect(world, choice.effect, event.title, choice.text);
      return strategyLog(world, `${event.title}・${choice.name}`, choice.text, false);
    }
    default:
      return error('この国家方針コマンドは無効です。');
  }
}

export function legacyFocusRecord(world, actor) {
  const strategy = world.nationalContexts?.[actor]?.strategy ??
    (actor === world.military.playerCountryId ? world.strategy : null);
  return strategy?.focuses.flatMap(({ id, name }) => {
    if (strategy.active?.id === id) return [{ id, name, finish: strategy.active.finish }];
    return strategy.completed.includes(id) ? [{ id, name }] : [];
  }) ?? [];
}

export function strategyView(world) {
  const { strategy, time } = world;
  if (!strategy) return undefined;
  const focusCampaign = usesCampaignFocuses(world);
  const legacyRecord = focusCampaign ? legacyFocusRecord(world, world.military.playerCountryId) : undefined;
  return {
    focusCampaign, legacyRecord,
    programme: nationalProgrammeView(world, world.military.playerCountryId, true), development: developmentView(world), mode: strategy.mode, active: strategy.active, stamp: time.timestamp, alert: strategy.alert, history: strategy.history,
    focuses: focusCampaign ? [] : strategy.focuses.map(focus => ({ ...focus, legacy: Boolean(world.development && focus.track && !focus.whenChoice), completed: strategy.completed.includes(focus.id), blocked: focusBlock(world, focus) })),
    people: strategy.people.map(person => ({
      ...person, available: personAvailable(world, person), influence: nationalInfluence(world, person.id),
      ...(person.id === 'napoleon' && world.history ? {
        career: napoleonPoliticalBasis(world, world.politics, world.society),
      } : {}),
      victories: (person.id === 'napoleon' && world.history ? world.history.people.napoleon?.victories : strategy.merits[person.id]?.victories) ?? 0, appointed: strategy.appointments[person.appointment] === person.id,
      command: [...world.military.troops.values()].find(army => army.soldiers && army.generalId === person.id)?.name ?? null,
    })),
    events: world.history ? nationalHistoryView(world) : strategy.nationalEvents.flatMap(event => {
      const entry = strategy.events[event.id];
      if (!entry) return [];
      const branch = event.branches.find(row => row.id === entry.branch);
      return [{ id: event.id, title: event.title, text: branch.text, selected: entry.choice, choices: branch.choices.map(choice =>
        ({ ...choice, disabled: time.ended || Boolean(choice.cost && world.economy.account.treasury < choice.cost) })) }];
    }),
    ai: [...world.diplomacy.nations.values()].filter(nation => nation.budget).map(nation => ({
      id: nation.id, name: nation.name, treasury: nation.treasury, budget: nation.budget, atWar: nation.atWar,
      fatigue: Math.round(nation.fatigue), treatyOffer: nation.atWar ?
        (world.relations ? incomingPeaceOffer(world, nation.id) : nation.budget.offer) : null,
    })),
    ended: time.ended,
  };
}
