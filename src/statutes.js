import { HOUR_MS } from './world.js';
import { nationalAccount, nationalWar } from './nations.js';
import { politicalParties } from './politics.js';
import { withNationalContext } from './national-contexts.js';
import { hasWestminster, westminsterDivision } from './westminster.js';
import { worldCountryName, worldDecision } from './relations.js';
import { applyPoliticalUnrest } from './society.js';
import { applyColonialStatute, nationalColonyAuthority } from './colonies.js';
import { aiControls, issueAiOrder } from './governance.js';

const statuteDay = 24 * HOUR_MS;
const revisions = 90 * statuteDay;
const statuteProfiles = { '自由': 'liberal', '秩序': 'court', '商業': 'commercial', '戦時': 'military' };

export function setupStatuteCatalogue(world, rows) {
  const catalogue = new Map();
  for (const family of rows) {
    for (const law of family.laws) {
      if (catalogue.has(law.id)) throw Error('法律の識別子が重複しています。');
      catalogue.set(law.id, { ...law, family: family.id });
    }
  }
  world.statuteCatalogue = catalogue;
}

function activeStatute(world, nation, family) {
  const civic = world.institutions[nation];
  const saved = civic.statutes?.[family];
  if (saved) return saved;
  for (const id of Object.keys(civic.laws)) {
    if (world.statuteCatalogue.get(id)?.family === family) return { id, at: civic.laws[id] };
  }
}

export function statuteEffect(world, country, key) {
  const enacted = world.institutions?.[country]?.statutes;
  if (enacted) {
    let total = 0;
    for (const { id } of Object.values(enacted)) {
      const law = world.statuteCatalogue.get(id);
      if (Object.hasOwn(world.institutionRules.laws, id)) continue;
      const value = law.effects[key];
      if (value === true) return true;
      if (typeof value === 'number') total += value;
    }
    return total;
  }
  return 0;
}

export function statuteDissent(world, country, group) {
  const enacted = world.institutions?.[country]?.statutes;
  return enacted ? Object.values(enacted).reduce((total, { id }) => total +
    (Object.hasOwn(world.institutionRules.laws, id) ? 0 : world.statuteCatalogue.get(id).effects.unrest?.[group] ?? 0), 0) : 0;
}

export function isStatuteEnacted(world, actor, id) {
  const law = world.statuteCatalogue?.get(id);
  return Boolean(law && world.institutions?.[actor] && activeStatute(world, actor, law.family)?.id === id);
}

function legislationAvailable(world, actor) {
  const government = world.nations.states[actor]?.government;
  return Boolean(government?.seat && world.military.territory.get(government.seat)?.controllerId === actor &&
    ['stable', 'relocated'].includes(government.status) && (government.reopensAt ?? -Infinity) <= world.time.timestamp);
}

function statuteConditions(world, actor, law) {
  const settings = law.conditions;
  const nation = world.nations.states[actor];
  const { government } = nation;
  const parliament = world.politics.rules.regimes[nation.regime];
  const active = id => activeStatute(world, actor, world.statuteCatalogue.get(id).family)?.id === id;
  const names = ids => ids.map(id => world.statuteCatalogue.get(id).name).join('・');
  const requirements = [];
  const add = (applies, met, text) => {
    if (applies) requirements.push({ met: Boolean(met), text });
  };
  add(settings.year, new Date(world.time.timestamp).getUTCFullYear() >= settings.year, settings.year + '年以降の議会');
  add(settings.assembly, parliament.firstElectionHours, '選挙を行う議会');
  add(settings.regimes, settings.regimes?.includes(nation.regime), settings.regimes?.map(id => world.politics.rules.regimes[id].name).join('・'));
  add(settings.war, !settings.war || nationalWar(world, actor), '対外戦争が継続中');
  add(settings.legitimacy, government.legitimacy >= settings.legitimacy, '政府正統性 ' + settings.legitimacy + ' 以上');
  add(settings.research, world.development?.nations[actor]?.completed[settings.research] !== undefined,
    (world.developmentRules?.get(settings.research)?.name ?? settings.research) + 'の研究完了');
  add(settings.requires, settings.requires?.every(active), settings.requires && names(settings.requires) + 'の現行法');
  for (const alternatives of settings.requiresAny ?? []) {
    add(true, alternatives.some(active), names(alternatives) + 'のいずれかの現行法');
  }
  add(settings.after, settings.after?.every(active), settings.after && names(settings.after) + 'からの移行');
  add(settings.conflicts, !settings.conflicts?.some(active), settings.conflicts && names(settings.conflicts) + 'の廃止');
  if (settings.diets && actor === 'at') {
    for (const district of world.institutionRules.realms.habsburg.diets) {
      const approval = world.realmCouncils?.diets?.[district.id];
      add(true, approval?.policy === 'uniform', district.name + 'が統一税制を承認');
    }
  }
  if (settings.colony || settings.bondage) {
    const colonies = nationalColonyAuthority(world, actor);
    add(settings.colony, colonies.length, '実効支配する植民地');
    add(settings.bondage, colonies.some(id => world.colonies[id].bondage), '現に隷属制度がある統治下の植民地');
  }
  if (settings.port) add(true, world.territory.some(area => area.ownerId === actor && area.controllerId === actor &&
    world.military.provinces.get(area.id)?.port), '支配下の港湾');
  return requirements;
}

function replacementConflict(world, actor, law, prior) {
  const current = world.institutions[actor].statutes ?? {};
  const activeIds = new Set([...Object.values(current).map(row => row.id), ...Object.keys(world.institutions[actor].laws)]);
  const future = new Set(activeIds);
  if (prior) future.delete(prior);
  if (law) future.add(law.id);
  for (const id of activeIds) {
    const existing = world.statuteCatalogue.get(id);
    if (id === prior) continue;
    if (law?.conditions.conflicts?.includes(id) || law && existing.conditions.conflicts?.includes(law.id)) {
      return existing.name + 'との併存はできません。';
    }
    const dependent = prior && (existing.conditions.requires?.includes(prior) ||
      existing.conditions.requiresAny?.some(group => group.includes(prior) && !group.some(id => future.has(id))));
    if (dependent) return existing.name + 'が現行法を前提としています。先にその法律を廃止してください。';
  }
  return '';
}

function statuteBallot(world, actor, law, delegates, concession, repeal = false) {
  const nation = world.nations.states[actor];
  const regime = world.politics.rules.regimes[nation.regime];
  const reversal = value => repeal ? 103 - value : value;
  const votes = delegates.map(party => {
    const score = Math.max(0, Math.min(100, Math.round(reversal(law.votes[party.id]) + (party.approval - 64) * .44 +
      (party.governing ? 9 : 0) + (concession === party.id ? 35 : 0))));
    return { id: party.id, name: party.name, seats: party.seats, score, yes: score >= 50, governing: party.governing };
  });
  const yes = votes.reduce((sum, row) => sum + (row.yes ? row.seats : 0), 0);
  const required = regime.legislature ? 51 : 45;
  const chambers = hasWestminster(world, actor) ? westminsterDivision(world, 'law', {
    profile: statuteProfiles[law.profile], repeal, petition: Boolean(concession) && statuteEffect(world, actor, 'petition'),
  }) : null;
  const error = chambers?.error || (yes < required ? '議席または政府評議会の支持が不足しています。'
    : nation.government.legitimacy < (regime.crownThreshold ?? 0) ? '裁可に必要な政府正統性に届きません。' : '');
  return { votes, yes, required, chambers, error };
}

function statuteExpense(world, actor, cash) {
  const nation = world.nations.states[actor];
  nationalAccount(world, actor).treasury -= cash;
  nation.transfers.reformExpense = (nation.transfers.reformExpense ?? 0) + cash;
  world.economy.revision++;
}

function statuteTitle(law, repeal) {
  return law.name + (repeal ? 'の廃止' : '');
}

function statuteNote(world, actor, title, detail) {
  worldDecision(world, 'law', [actor], worldCountryName(world, actor) + '・' + title + '。' + detail);
  return { title, detail };
}

function proposalBlock(world, actor, law, repeal, prior, requirements) {
  if (!legislationAvailable(world, actor)) return '政府所在地の支配と機能する政府が必要です。';
  if (repeal && prior?.id !== law.id || !repeal && prior?.id === law.id) return '既施行の制度を確認してください。';
  if (!repeal && law.effects.bondageProtection && statuteEffect(world, actor, 'abolitionOnly')) return '奴隷貿易禁止法のもとでは奴隷所有権を拡張できません。';
  if (!repeal && requirements.some(row => !row.met)) return requirements.find(row => !row.met).text + 'が必要です。';
  return replacementConflict(world, actor, repeal ? null : law, prior?.id);
}

export function quoteStatuteOrder(world, actor, order, delegates) {
  if (!world.governance?.shared || !world.nationalContexts?.[actor] || world.time.ended) return { error: '全期間キャンペーンの機能です。' };
  const civic = world.institutions[actor];
  if (order.action === 'withdraw') return civic.bill ? { cost: 0 } : { error: '取り下げる法案がありません。' };
  const bill = civic.bill;
  const aid = order.action === 'negotiate';
  const repeal = aid ? bill?.repeal : order.action === 'repeal';
  const law = world.statuteCatalogue.get(aid ? bill?.law : order.law);
  if (!law) return { error: '法律を選択してください。' };
  const group = world.institutionRules.statutes.find(row => row.id === law.family);
  const prior = activeStatute(world, actor, law.family);
  const needs = statuteConditions(world, actor, law);
  const voters = delegates ?? politicalParties(world);
  const ballot = statuteBallot(world, actor, law, voters, bill?.concession, repeal);
  if (aid) {
    const faction = voters.find(row => row.id === order.faction);
    const vote = ballot.votes.find(row => row.id === order.faction);
    const cost = faction?.concession.cost ?? 0;
    const error = !legislationAvailable(world, actor) ? '政府所在地の支配と機能する政府が必要です。'
      : bill?.phase !== 'debate' || bill.concession ? '審議中の法案で、一つの勢力に譲歩できます。'
      : !vote || vote.governing || vote.yes ? '法案に反対する政権外の勢力を選んでください。'
      : nationalAccount(world, actor).treasury < cost ? '交渉費が国庫にありません。' : '';
    return { law, faction, cost, error };
  }
  const cost = repeal ? Math.ceil(law.cost * .55) : law.cost;
  const deposit = Math.ceil(cost * .2);
  const error = bill ? '審議・施行中の法案があります。'
    : proposalBlock(world, actor, law, repeal, prior, needs) ||
      (civic.statuteArchive?.some(row => row.law === law.id && row.repeal === repeal && row.status !== 'enacted' &&
        world.time.timestamp - row.at < revisions) ? '同じ法案の再提出は90日後から可能です。' : '') ||
      (world.nations.states[actor].government.administration + statuteEffect(world, actor, 'administration') < law.administration ? '行政能力が不足しています。' : '') ||
      (nationalAccount(world, actor).treasury < deposit ? '付議費が国庫にありません。' : '');
  return { law, group, active: prior?.id === law.id, name: statuteTitle(law, repeal), needs: repeal ? [] : needs, ballot, cost, deposit, error };
}

function archiveStatute(world, actor, status, detail) {
  const civic = world.institutions[actor];
  const bill = civic.bill;
  const list = civic.statuteArchive ??= [];
  list.unshift({ ...bill, at: world.time.timestamp, status, detail });
  if (list.length > 20) list.length = 20;
  delete civic.bill;
  const law = world.statuteCatalogue.get(bill.law);
  const labels = { withdrawn: '法案を撤回', rejected: '法案が否決・失効', enacted: '法律を施行' };
  return statuteNote(world, actor, labels[status] + ' · ' + statuteTitle(law, bill.repeal), detail);
}

export function commandStatuteOrder(world, actor, order) {
  if (!['file', 'repeal', 'withdraw', 'negotiate'].includes(order.action)) return { error: '法律の手続きを選択してください。' };
  const quote = quoteStatuteOrder(world, actor, order);
  if (quote.error) return quote;
  const civic = world.institutions[actor];
  if (order.action === 'withdraw') return archiveStatute(world, actor, 'withdrawn', '支払い済みの費用は返還されません。');
  if (order.action === 'negotiate') {
    const group = world.politics.groups.get(quote.faction.id);
    statuteExpense(world, actor, quote.cost);
    civic.bill.concession = quote.faction.id;
    civic.bill.spent += quote.cost;
    applyPoliticalUnrest(world, { title: quote.faction.name + 'との妥協', detail: '交渉費を支出しました。', members: group.members, relief: 4 });
    return statuteNote(world, actor, quote.faction.name + 'と法案について合意', '交渉費 ' + quote.cost + '。この法案への支持を上積みしました。');
  }
  statuteExpense(world, actor, quote.deposit);
  civic.bill = { law: quote.law.id, repeal: order.action === 'repeal', stageAt: world.time.timestamp, filed: world.time.timestamp,
    days: quote.law.debate, phase: 'debate', spent: quote.deposit, regime: world.nations.states[actor].regime };
  return statuteNote(world, actor, '法案を提出 · ' + quote.name, '付議費 ' + quote.deposit + '。審議 ' + quote.law.debate + '日。');
}

function applyStatute(world, actor, law, repeal) {
  const civic = world.institutions[actor];
  const previous = activeStatute(world, actor, law.family);
  if (previous) delete civic.laws[previous.id];
  if (repeal) {
    if (civic.statutes) delete civic.statutes[law.family];
  } else {
    (civic.statutes ??= {})[law.family] = { id: law.id, at: world.time.timestamp };
    if (Object.hasOwn(world.institutionRules.laws, law.id)) civic.laws[law.id] = world.time.timestamp;
    if (law.effects.emancipation || law.effects.colonialAutonomy) applyColonialStatute(world, actor, law.effects);
  }
  world.economy.revision++;
  world.society.revision++;
}

export function applyHistoricalStatute(world, actor, id) {
  const law = world.statuteCatalogue.get(id);
  const civic = world.institutions[actor];
  if (civic.laws[id]) return;
  if (civic.bill && world.statuteCatalogue.get(civic.bill.law).family === law?.family) {
    archiveStatute(world, actor, 'rejected', '同分野について歴史イベントで別の決定が成立しました。');
  }
  if (law && civic.statutes) delete civic.statutes[law.family];
  civic.laws[id] = world.time.timestamp;
}

export function advanceStatutes(world, actor) {
  const civic = world.institutions?.[actor];
  if (!world.governance?.shared || !civic) return;
  for (const { id } of Object.values(civic.statutes ?? {})) {
    const law = world.statuteCatalogue.get(id);
    if (!law.conditions.duringWar || nationalWar(world, actor)) continue;
    applyStatute(world, actor, law, true);
    statuteNote(world, actor, law.name + 'が終戦により失効', '平時の制度へ戻りました。');
  }
  const bill = civic.bill;
  if (!bill) return;
  const law = world.statuteCatalogue.get(bill.law);
  const nation = world.nations.states[actor];
  const expired = world.time.timestamp - bill.stageAt > (revisions + (bill.phase === 'debate' ? law.debate : law.implementation) * statuteDay);
  if (nation.regime !== bill.regime || nation.government.status === 'annexed' || expired) {
    archiveStatute(world, actor, 'rejected', expired ? '停滞が90日を超えたため失効しました。' : '政体の交代または併合で失効しました。');
    return;
  }
  const prior = activeStatute(world, actor, law.family);
  const obstruction = proposalBlock(world, actor, law, bill.repeal, prior, statuteConditions(world, actor, law));
  const administration = nation.government.administration + statuteEffect(world, actor, 'administration');
  bill.blocked = obstruction || (administration < law.administration ? '行政能力の回復を待っています。' : '');
  if (bill.blocked) return;
  if (bill.days > 0) bill.days--;
  if (bill.days > 0) return;
  if (bill.phase === 'debate') {
    const ballot = statuteBallot(world, actor, law, politicalParties(world), bill.concession, bill.repeal);
    if (ballot.error) {
      archiveStatute(world, actor, 'rejected', ballot.error);
      return;
    }
    Object.assign(bill, { phase: 'implementation', stageAt: world.time.timestamp, days: law.implementation,
      ballot: { yes: ballot.yes, required: ballot.required } });
    statuteNote(world, actor, '法案を可決 · ' + statuteTitle(law, bill.repeal), '採決を通過し、施行準備に ' + law.implementation + '日を要します。');
    return;
  }
  const cost = bill.repeal ? Math.ceil(law.cost * .55) : law.cost;
  const remaining = cost - Math.ceil(cost * .2);
  if (nationalAccount(world, actor).treasury < remaining) {
    bill.blocked = '残りの施行費が国庫にありません。';
    return;
  }
  statuteExpense(world, actor, remaining);
  bill.spent += remaining;
  applyStatute(world, actor, law, bill.repeal);
  archiveStatute(world, actor, 'enacted', bill.repeal ? '同分野の従来制度に戻りました。' : law.description);
}

export function statutePanelState(world, actor, selector) {
  if (!world.governance?.shared || !world.institutions?.[actor] || !world.nationalContexts[actor]) return null;
  return withNationalContext(world, actor, () => {
    const groups = world.institutionRules.statutes;
    const group = groups.find(row => row.id === selector) ?? groups.find(row => row.id === 'tax');
    const civic = world.institutions[actor];
    const prior = activeStatute(world, actor, group.id);
    const delegates = politicalParties(world);
    const bill = civic.bill;
    return { country: worldCountryName(world, actor), groups: groups.map(row => ({ id: row.id, name: row.name })), group: group.id, background: group.background,
      baseline: group.baseline, current: prior ? world.statuteCatalogue.get(prior.id).name : group.baseline, prior,
      agenda: bill ? { ...bill, name: statuteTitle(world.statuteCatalogue.get(bill.law), bill.repeal),
        negotiations: delegates.filter(party => !quoteStatuteOrder(world, actor, { action: 'negotiate', faction: party.id }, delegates).error)
          .map(party => ({ id: party.id, name: party.name, cost: party.concession.cost })) } : null,
      laws: group.laws.map(law => {
        const active = prior?.id === law.id;
        const { cost, deposit, needs, ballot, error } = quoteStatuteOrder(world, actor, { action: active ? 'repeal' : 'file', law: law.id }, delegates);
        return { ...law, active, cost, deposit, needs, ballot, error };
      }),
      archive: (civic.statuteArchive ?? []).slice(0, 5).map(row => ({ ...row, name: statuteTitle(world.statuteCatalogue.get(row.law), row.repeal) })) };
  });
}

export function validateStatuteSave(world, civic, timestamp) {
  const check = row => row && world.statuteCatalogue.has(row.law) && ['debate', 'implementation'].includes(row.phase) &&
    typeof row.repeal === 'boolean' && Object.hasOwn(world.politics.rules.regimes, row.regime) &&
    ['filed', 'stageAt'].every(key => Number.isSafeInteger(row[key]) && row[key] <= timestamp) && row.filed <= row.stageAt &&
    Number.isSafeInteger(row.days) && row.days >= 0 && row.days <= 180 &&
    Number.isSafeInteger(row.spent) && row.spent >= 0 && (!row.concession || world.politics.groups.has(row.concession));
  if (civic.statutes !== undefined && (!civic.statutes || Array.isArray(civic.statutes) || typeof civic.statutes !== 'object' ||
      Object.entries(civic.statutes).some(([family, row]) => !row || world.statuteCatalogue.get(row.id)?.family !== family ||
        !Number.isSafeInteger(row.at) || row.at > timestamp))) return false;
  if (civic.bill !== undefined && !check(civic.bill)) return false;
  return civic.statuteArchive === undefined || Array.isArray(civic.statuteArchive) && civic.statuteArchive.length <= 20 &&
    civic.statuteArchive.every(row => check(row) && ['enacted', 'withdrawn', 'rejected'].includes(row.status) &&
      Number.isSafeInteger(row.at) && row.at >= row.stageAt && row.at <= timestamp && typeof row.detail === 'string');
}

export function planStatutes(world, actor, plan, programme) {
  if (!aiControls(world, actor, 'politics') || !world.nationalContexts[actor]) return;
  const nation = world.nations.states[actor];
  const civic = world.institutions[actor];
  if (civic.bill || nation.credit < 37) return;
  const { crises } = plan;
  const priorities = [
    [crises.food >= 48, 'grain-market-patrol', '食料の廃棄を抑える'],
    [crises.revolution >= 44 || nation.budget.life < 66, 'land-tenure', '農村の不満を和らげる'],
    [crises.bankruptcy >= 40, 'equal-tax', '徴税を立て直す'],
    [programme?.law, programme?.law, '国家の長期方針を進める'],
    [plan.traits.reform >= .56 && plan.goal === 'industry', 'common-schools', '研究の人的基盤を整える'],
    [nationalWar(world, actor) && crises.revolution < 30 && nation.fatigue >= 18, 'district-lots', '訓練できる兵員を確保する'],
    [plan.traits.reform >= .6, 'franchise', '選挙資格を広げる'],
  ];
  const chosen = withNationalContext(world, actor, () => priorities.find(([use, id]) => {
    if (!use) return false;
    const law = world.statuteCatalogue.get(id);
    const active = activeStatute(world, actor, law.family);
    if (active && world.time.timestamp - active.at < 720 * statuteDay) return false;
    const quote = quoteStatuteOrder(world, actor, { action: 'file', law: id });
    return !quote.error && !quote.ballot.error &&
      nation.account.treasury >= quote.cost + Math.max(14000, nation.budget.spending * 14);
  }));
  if (chosen) issueAiOrder(world, actor, { type: 'institution', action: 'file', law: chosen[1] },
    { goal: chosen[2], reason: '議席、行政能力、施行費、運転資金を比較しました。' });
}
