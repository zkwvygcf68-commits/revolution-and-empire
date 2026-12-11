import { aiControls } from './governance.js';
import { bilateral, worldDecision } from './relations.js';
import { executeFiscalPolicy, fiscalOrderQuote } from './finance.js';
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
    open: ['輸入を自由化', '工業品の公的輸入枠を通常量に戻し、公共事業・工場への予算は標準にします。', { works: 100 }],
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

export function cabinetChoice(nation, axis) {
  return nation?.cabinetPolicies?.[axis]?.choice;
}

export function cabinetImportVolume(nation, good, quantity, step) {
  return cabinetChoice(nation, 'commerce') === 'protect' && ['equipment', 'textiles', 'iron'].includes(good) ?
    Math.floor(quantity * .75 / step) * step : quantity;
}

export function cabinetRegionalPressure(nation, group) {
  const regional = cabinetChoice(nation, 'administration');
  const social = cabinetChoice(nation, 'society');
  return (regional === 'local' ? -5 : regional === 'central' && ['farmers', 'merchants'].includes(group) ? 6 : 0) +
    (social === 'reform' ? ({ farmers: -5, workers: -7, notables: 11 }[group] ?? -1) :
      social === 'order' ? ({ farmers: 4, workers: 7, notables: -7 }[group] ?? 0) : 0);
}

function quoteCabinetPolicy(world, id, axis, choice) {
  const group = Object.hasOwn(cabinetChoices, axis) && cabinetChoices[axis];
  const option = group && Object.hasOwn(group.choices, choice) && group.choices[choice];
  const nation = world.nations?.states[id];
  if (!option || !nation?.government.seat || world.time.ended) return { error: '政策を施行できる政府が必要です。' };
  if (aiControls(world, id, group.domain) || Object.keys(option[2]).length && aiControls(world, id, 'budget')) return { error: '必要な分野をAIに委任中です。' };
  if (group.overseas && !Object.values(world.colonyRules).some(rule => {
    const area = world.military.territory.get(rule.port);
    return area.ownerId === id && area.controllerId === id && !world.colonies[rule.id].independent;
  })) return { error: '統治中の海外領が必要です。' };
  const previous = nation.cabinetPolicies?.[axis];
  if (previous && world.time.timestamp < previous.at + 90 * cabinetDays) return { error: '同じ分野の変更は90日間隔です。' };
  if (previous?.choice === choice && Object.entries(option[2]).every(([key, rate]) => (nation.fiscal.budgets[key] ?? 100) === rate)) return { error: 'この政策を実施中です。' };
  const budget = fiscalOrderQuote(world, id, { type: 'budget-plan', rates: option[2] });
  if (budget.error) return budget;
  const cost = axis === 'administration' || axis === 'society' ? Math.max(120, Math.round(nation.account.civilianPopulation * .012)) : 0;
  if (nation.account.treasury < cost || (choice === 'reform' && nation.government.legitimacy < 40)) {
    return { error: '制度移行の資金と、社会改革には正統性40以上が必要です。' };
  }
  return { cost, spendingChange: budget.spendingChange, rates: option[2], title: option[0] };
}

export function cabinetPolicyView(world, id) {
  return Object.entries(cabinetChoices).map(([axis, entry]) => ({ axis, name: entry.name, active: cabinetChoice(world.nations.states[id], axis) ?? null,
    options: Object.entries(entry.choices).map(([choice, [name, effect]]) => ({ choice, name, effect, ...quoteCabinetPolicy(world, id, axis, choice) })) }));
}

export function enactCabinetPolicy(world, actor, axis, choice) {
  const quote = quoteCabinetPolicy(world, actor, axis, choice);
  if (quote.error) return quote;
  const state = world.nations.states[actor];
  if (Object.keys(quote.rates).length) {
    const result = executeFiscalPolicy(world, actor, { type: 'budget-plan', rates: quote.rates });
    if (result.error) return result;
  }
  state.account.treasury -= quote.cost;
  state.transfers.reformExpense = (state.transfers.reformExpense ?? 0) + quote.cost;
  if (choice === 'reform' && axis === 'society') {
    state.government.legitimacy = Math.max(0, state.government.legitimacy - 3);
    world.politics.legitimacy = Math.max(0, world.politics.legitimacy - 3);
  }
  state.cabinetPolicies ??= {};
  state.cabinetPolicies[axis] = { choice, at: world.time.timestamp };
  world.economy.revision++;
  worldDecision(world, 'cabinet-policy', [actor], quote.title + '。' + cabinetChoices[axis].choices[choice][1]);
  return quote;
}

export function cabinetPoliciesValid(saved, timestamp) {
  return !saved || typeof saved === 'object' && !Array.isArray(saved) && Object.entries(saved).every(([axis, row]) =>
    row && Object.hasOwn(cabinetChoices, axis) && Object.hasOwn(cabinetChoices[axis].choices, row.choice) &&
    Number.isSafeInteger(row.at) && row.at <= timestamp);
}

export function cabinetDiplomaticCost(world, from, to) {
  const relation = bilateral(world, from, to);
  if (relation) relation.opinion = Math.max(-85, relation.opinion - 9);
}
