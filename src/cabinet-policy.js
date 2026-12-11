import { aiControls } from './governance.js';
import { bilateral, worldDecision } from './relations.js';
import { politicalParties } from './politics.js';
import { withNationalContext } from './national-contexts.js';
import { HOUR_MS } from './world.js';

const cabinetDays = 24 * HOUR_MS;
const cabinetChoices = {
  readiness: { name: '軍備と財政', domain: 'budget', choices: {
    prepare: ['備えを厚くする', '陸軍・備蓄に予算を配分します。装備の維持と備蓄に有利ですが、経常支出が増えます。', { army: 125, storage: 125 }],
    reserve: ['財政余力を確保する', '陸軍・備蓄の予算を圧縮します。装備充足の回復と備蓄維持が遅くなります。', { army: 75, storage: 75 }],
  } },
  investment: { name: '成長と社会安定', domain: 'budget', choices: {
    works: ['公共投資を優先', '公共工事・教育を増やし、食料救済を縮小します。', { works: 125, education: 125, relief: 75 }],
    relief: ['救済を優先', '食料救済を増やし、公共工事と教育への予算配分を抑えます。', { works: 75, education: 75, relief: 125 }],
  } },
  administration: { name: '中央集権と地方自治', domain: 'politics', choices: {
    central: ['中央集権', '直轄徴税を8%増やします。農民・商人の反発が強まります。', {}],
    local: ['地方裁量を認める', '地方の不満を抑えます。直轄徴税は8%下がります。', {}],
  } },
  commerce: { name: '自由貿易と保護貿易', domain: 'trade', choices: {
    open: ['輸入を自由化', '工業品の公的輸入枠を通常量に戻します。', {}],
    protect: ['国内調達を優先', '軍需品・織物・鉄の公的輸入枠を最大75%に縮小し、公共事業に予算を配分します。', { works: 125 }],
  } },
  services: { name: '陸軍と海軍', domain: 'budget', choices: {
    land: ['陸軍優先', '陸軍の装備維持と作戦力を支え、艦隊維持を抑えます。', { army: 125, navy: 75 }],
    sea: ['海軍優先', '艦隊の補給と維持を支え、陸軍費を抑えます。', { army: 75, navy: 125 }],
  } },
  diplomacy: { name: '領土拡張と勢力均衡', domain: 'diplomacy', choices: {
    expand: ['併合地を早期統合', '併合後の統合期間を20%短縮します。領土を失った国との関係がさらに悪化します。', { aid: 75 }],
    balance: ['同盟と均衡を優先', '併合時の追加の外交摩擦を避け、同盟国への支援枠を拡充します。', { aid: 125 }],
  } },
  society: { name: '社会改革と政治秩序', domain: 'politics', choices: {
    reform: ['社会改革を進める', '農民・労働者の不満を抑えます。既得権層が反発し、施行時に正統性が3下がります。', {}],
    order: ['社会の秩序を優先', '既得権層の反発を抑えます。労働者と農民の不満が高まります。', {}],
  } },
  overseas: { name: '植民地統治と国内発展', domain: 'politics', overseas: true, choices: {
    imperial: ['海外統治と輸送に集中', '植民地行政と海軍を重視し、国内公共投資を抑えます。', { colonial: 125, navy: 125, works: 75 }],
    domestic: ['現地に裁量を残して国内へ投資', '海外行政費と本国送金率を下げます。現地備蓄と国内の公共投資に資金を残します。', { colonial: 75, works: 125 }],
  } },
};

const emergencyChoices = new Set(['reserve', 'relief', 'open', 'local']);
const cabinetPriorities = {
  prepare: [8, -3, 4, 3], reserve: [0, 7, -5, -2],
  works: [2, 8, 1, 0], relief: [-5, 1, 9, 7],
  central: [8, 5, -8, -1], local: [-3, 3, 5, 9],
  open: [-3, 10, 4, 3], protect: [5, -6, 5, -5],
  land: [8, -3, 3, 5], sea: [3, 9, 1, 0],
  expand: [8, -2, 2, 0], balance: [3, 9, 3, 2],
  reform: [-18, 4, 13, 10], order: [13, 3, -12, -4],
  imperial: [8, 9, -3, -4], domestic: [0, 5, 5, 4],
};
const cabinetFactions = ['aristocrats', 'constitutional', 'popular', 'rural'];
const boundedRate = value => Math.max(25, Math.min(150, value));

export function cabinetStrength(nation, axis, choice) {
  const row = nation?.cabinetPolicies?.[axis];
  if (!row || !choice) return 0;
  const active = row.duration ? row.progress / row.duration : 1;
  return (row.choice === choice ? active : 0) + (row.from === choice ? 1 - active : 0);
}

export function cabinetBudgetRate(nation, category, base = nation?.fiscal?.budgets, replacement) {
  let adjustment = 0;
  for (const [axis, row] of Object.entries(nation?.cabinetPolicies ?? {})) {
    if (axis === replacement?.axis) continue;
    const choices = cabinetChoices[axis].choices;
    for (const choice of [row.choice, row.from]) {
      const rate = choices[choice]?.[2][category];
      if (rate !== undefined) adjustment += (rate - 100) * cabinetStrength(nation, axis, choice);
    }
  }
  const rate = replacement && cabinetChoices[replacement.axis].choices[replacement.choice]?.[2][category];
  return boundedRate((base?.[category] ?? 100) + adjustment + (rate === undefined || !replacement ? 0 : rate - 100));
}

export function cabinetImportVolume(nation, good, quantity, step) {
  const strength = cabinetStrength(nation, 'commerce', 'protect');
  return strength && ['equipment', 'textiles', 'iron'].includes(good) ?
    Math.floor(quantity * (1 - .25 * strength) / step) * step : quantity;
}

export function cabinetRegionalPressure(nation, group) {
  return -5 * cabinetStrength(nation, 'administration', 'local') +
    (['farmers', 'merchants'].includes(group) ? 6 * cabinetStrength(nation, 'administration', 'central') : 0) +
    ({ farmers: -5, workers: -7, notables: 11 }[group] ?? -1) * cabinetStrength(nation, 'society', 'reform') +
    ({ farmers: 4, workers: 7, notables: -7 }[group] ?? 0) * cabinetStrength(nation, 'society', 'order');
}

function cabinetMandate(world, nation, id, choice) {
  const civic = world.institutions[id];
  const regime = world.politics.rules.regimes[nation.regime];
  const parties = world.nationalContexts?.[id] || id === world.military.playerCountryId ?
    withNationalContext(world, id, () => politicalParties(world)) :
    Object.entries(civic.seats).map(([key, seats]) => ({ id: key, seats, governing: civic.coalition.includes(key), approval: civic.approval[key] ?? 64 }));
  const votes = parties.map(party => {
    const score = 47 + (party.approval - 60) * .47 + (party.governing ? 11 : 0) +
      (cabinetPriorities[choice]?.[cabinetFactions.indexOf(party.id)] ?? 0);
    return { id: party.id, seats: party.seats, supports: score >= 50 };
  });
  return { votes, support: votes.reduce((sum, row) => sum + (row.supports ? row.seats : 0), 0),
    required: regime.legislature ? 51 : 45, crown: regime.crownThreshold ?? 0 };
}

function cabinetDomains(group, choices) {
  return new Set(['politics', group.domain, ...choices.flatMap(option => Object.keys(option?.[2] ?? {}).length ? ['budget'] : [])]);
}

export function quoteCabinetPolicy(world, id, axis, choice, ai = false, emergency = false, mandate) {
  const group = Object.hasOwn(cabinetChoices, axis) && cabinetChoices[axis];
  const previous = world.nations?.states[id]?.cabinetPolicies?.[axis];
  const option = group && (choice === null ? previous?.choice && ['政策を撤回', '', {}] :
    Object.hasOwn(group.choices, choice) && group.choices[choice]);
  const nation = world.nations?.states[id];
  if (!option || !nation?.government.seat || nation.government.status === 'exiled' || world.time.ended)
    return { error: '政策を施行できる政府が必要です。' };
  const outgoing = group.choices[previous?.choice];
  const domains = cabinetDomains(group, [option, outgoing]);
  const managed = world.governance?.actor === id && world.governance.mode === 'partial';
  if ([...domains].some(domain => ai !== aiControls(world, id, domain))) return { error: '必要な分野の直接操作または委任権限を確認してください。' };
  if (group.overseas && choice !== null && !Object.values(world.colonyRules).some(rule => {
    const area = world.military.territory.get(rule.port);
    return area.ownerId === id && area.controllerId === id && !world.colonies[rule.id].independent;
  })) return { error: '統治中の海外領が必要です。' };
  if (previous?.choice === choice) return { error: 'この政策を採択済みです。' };
  if (previous && (previous.progress < previous.duration || world.time.timestamp < previous.at + 90 * cabinetDays))
    return { error: '実施中の移行を終え、前回の決定から90日後に見直せます。' };
  if (emergency && (!emergencyChoices.has(choice) || !['liquidity', 'suspension', 'negotiation', 'insolvent'].includes(nation.fiscal.stage) &&
      nation.market.food < 125 && !nation.distribution?.civilianFoodShortage))
    return { error: '資金繰り危機または食料不足の間だけ選べる措置です。' };
  const government = nation.government;
  if (government.administration < (emergency ? .38 : .56) || (government.reopensAt ?? -Infinity) > world.time.timestamp && !emergency)
    return { error: '政策導入に必要な行政能力を回復してください。' };
  const { support, required, votes, crown } = choice === null || emergency ? { support: null, required: null } :
    mandate ?? cabinetMandate(world, nation, id, choice);
  const legit = world.nationalContexts?.[id]?.politics.legitimacy ?? government.legitimacy;
  const sensitive = ['administration', 'society', 'overseas'].includes(axis);
  const cost = choice === null ? 0 : Math.max(120, Math.round(nation.account.civilianPopulation * (sensitive ? .012 : .002) * (emergency ? .25 : 1)));
  const categories = [...new Set([...Object.keys(option[2]), ...Object.keys(outgoing?.[2] ?? {})])];
  const rates = Object.fromEntries(categories.map(key => [key, Math.round(cabinetBudgetRate(nation, key, undefined, { axis, choice }))]));
  const lastDay = nation.budget?.appropriations ?? {};
  const spendingChange = Math.round(categories.reduce((delta, key) =>
    delta + (lastDay[key] ?? 0) * (rates[key] / cabinetBudgetRate(nation, key) - 1), 0));
  const requiredCash = cost + Math.max(0, spendingChange) * 14;
  let error = '';
  if (nation.account.treasury < cost || (emergency && legit < 24)) error = '制度移行の国庫資金または政府の正統性が不足しています。';
  else if (!emergency && choice !== null && (support < required || legit < crown)) error = '議会・評議会の支持または裁可が不足しています。';
  else if (managed && ai && [...domains].some(domain => requiredCash > world.governance.permissions[domain].limit ||
      (domain === 'budget' && !world.governance.permissions.budget.orders.includes('budget-plan'))))
    error = '政策費用または予算への委任が許可範囲を超えています。';
  return { cost, requiredCash, spendingChange, rates, support, required, votes, error,
    duration: emergency ? 7 : choice === null ? 21 : sensitive ? 60 : 30, title: option[0] };
}

export function cabinetPolicyView(world, id) {
  const nation = world.nations.states[id];
  return Object.entries(cabinetChoices).map(([axis, entry]) => {
    const current = nation.cabinetPolicies?.[axis];
    return { axis, name: entry.name, active: current?.choice ?? null, current,
      withdrawal: current?.choice ? quoteCabinetPolicy(world, id, axis, null) : null,
      options: Object.entries(entry.choices).map(([choice, [name, effect]]) => ({
        choice, name, effect, ...quoteCabinetPolicy(world, id, axis, choice),
        emergency: emergencyChoices.has(choice) ? quoteCabinetPolicy(world, id, axis, choice, false, true) : null,
      })) };
  });
}

export function enactCabinetPolicy(world, actor, axis, choice, ai = false, emergency = false) {
  const quote = quoteCabinetPolicy(world, actor, axis, choice, ai, emergency);
  if (quote.error) return { error: quote.error };
  return withNationalContext(world, actor, () => {
    const state = world.nations.states[actor];
    state.account.treasury -= quote.cost;
    state.transfers.reformExpense = (state.transfers.reformExpense ?? 0) + quote.cost;
    const legitimacyLoss = emergency ? 5 : choice === 'reform' ? 3 : 0;
    state.government.legitimacy = Math.max(0, state.government.legitimacy - legitimacyLoss);
    if (world.military.playerCountryId === actor) world.politics.legitimacy = Math.max(0, world.politics.legitimacy - legitimacyLoss);
    state.cabinetPolicies ??= {};
    const from = state.cabinetPolicies[axis]?.choice ?? null;
    state.cabinetPolicies[axis] = { choice, from, at: world.time.timestamp, duration: quote.duration, progress: 0 };
    world.economy.revision++;
    worldDecision(world, 'cabinet-policy', [actor], (emergency ? '非常措置。' : '') + quote.title + '。施行期間' + quote.duration + '日。');
    return quote;
  });
}

export function advanceCabinetPolicies(world) {
  for (const [id, nation] of Object.entries(world.nations?.states ?? {})) {
    const readiness = nation.government.administration;
    if (!nation.government.seat || nation.government.status === 'exiled') continue;
    for (const row of Object.values(nation.cabinetPolicies ?? {})) {
      if (row.progress >= row.duration || readiness < (row.duration === 7 ? .38 : .5) ||
          (nation.government.reopensAt ?? -Infinity) > world.time.timestamp && row.duration !== 7) continue;
      row.progress++;
      if (id === world.military.playerCountryId) world.economy.revision++;
      if (row.progress === row.duration) worldDecision(world, 'cabinet-policy', [id], '採択した政策の移行を完了。');
    }
  }
}

export function cabinetPoliciesValid(saved, timestamp) {
  const validChoice = (axis, choice) => choice === null || Object.hasOwn(cabinetChoices[axis].choices, choice);
  return !saved || typeof saved === 'object' && !Array.isArray(saved) && Object.entries(saved).every(([axis, row]) =>
    row && Object.hasOwn(cabinetChoices, axis) && validChoice(axis, row.choice) &&
    Number.isSafeInteger(row.at) && row.at <= timestamp &&
    (row.duration === undefined ? row.choice !== null : validChoice(axis, row.from) && row.from !== row.choice &&
      [7, 21, 30, 60].includes(row.duration) && Number.isSafeInteger(row.progress) && row.progress >= 0 && row.progress <= row.duration));
}

export function migrateCabinetPolicies(nation) {
  const rows = Object.entries(nation.cabinetPolicies ?? {});
  const applied = {};
  // Under the former rules only the last package could have written a given budget.
  for (const [axis, row] of rows.sort((a, b) => a[1].at - b[1].at)) {
    Object.assign(applied, cabinetChoices[axis].choices[row.choice][2]);
    Object.assign(row, { from: null, duration: 30, progress: 30 });
  }
  for (const [key, rate] of Object.entries(applied)) if (nation.fiscal.budgets[key] === rate) delete nation.fiscal.budgets[key];
}

export function cabinetDiplomaticCost(world, from, to, strength) {
  const relation = bilateral(world, from, to);
  if (relation) relation.opinion = Math.max(-85, relation.opinion - Math.round(9 * strength));
}
