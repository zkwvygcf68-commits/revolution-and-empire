import { apportion, nationalWar } from './nations.js';
import { bilateral } from './relations.js';
import { politicalParties } from './politics.js';
import { institutionalEffects } from './institutions.js';
import { commandPersonalOrder, peopleCanServe } from './people.js';
import { withNationalContext } from './national-contexts.js';
import { realmDay, realmGovernment, realmLedger, realmYear, recordRealmResolution } from './realm-ledger.js';

const commonsNames = { tory: 'トーリー', whig: 'ホイッグ', independent: '無所属' };
const lordsNames = { court: '政府支持の世俗貴族', opposition: '野党系・独立の世俗貴族', bishops: '聖職貴族' };
const parliamentaryActs = {
  supply: { title: '国防歳出法', cost: 2800, grant: 150, sides: [68,47,54], peers: [72,53,67] },
  credit: { title: '戦時公債法', cost: 3000, grant: 120000, sides: [72,51,55], peers: [73,51,64] },
  subsidy: { title: '大陸同盟国への補助金法', cost: 1800, grant: 18000, sides: [67,43,54], peers: [75,51,62] },
  company: { title: '東インド会社の特許更新', cost: 4800, grant: 0, years: 5, sides: [65,49,61], peers: [68,53,57] },
  union: { title: 'アイルランド合同法', cost: 0, sides: [69,50,59], peers: [78,55,52] },
  tax: { title: '戦時増税法', cost: 0, sides: [70,47,47], peers: [72,50,59] },
  draft: { title: '徴兵法', cost: 0, sides: [66,43,49], peers: [73,49,62] },
  law: { title: '公共法', cost: 0, sides: [57,64,52], peers: [61,56,55] },
};

export function hasWestminster(world, actor) {
  return actor === 'gb' && world.governance?.shared && world.nations.states.gb.regime === 'westminster' &&
    Boolean(world.institutionRules?.realms?.westminster);
}

function westminsterModel(world) {
  const rules = world.institutionRules.realms.westminster;
  return world.realmCouncils?.westminster ?? { nextElection: Date.parse(rules.firstElection), lastElection: null,
    party: 'tory', commons: { ...rules.commons }, grants: {} };
}

function liveCommons(world, model) {
  const union = world.statehood?.transformations['britain-ireland-union'] === 'gb';
  const extra = union ? apportion(world.institutionRules.realms.westminster.ireland, Object.values(model.commons)) : [0,0,0];
  return Object.fromEntries(Object.entries(model.commons).map(([id,count], index) => [id,count + extra[index]]));
}

function divideChamber(seats, names, scores) {
  const rows = Object.entries(seats).map(([id, count], i) => {
    const approval = Math.max(0, Math.min(100, scores[i]));
    const yes = Math.round(count * approval / 100);
    return { id, name: names[id], count, yes, no: count - yes };
  });
  const votes = rows.reduce((sum,row) => sum + row.yes,0);
  const total = rows.reduce((sum,row) => sum + row.count,0);
  return { rows, yes: votes, no: total - votes, abstain: 0, attending: total, quorum: Math.floor(total / 2) + 1,
    required: Math.floor(total / 2) + 1, total };
}

export function westminsterPremierAllowed(world,actor,person) {
  return !hasWestminster(world,actor) ||
    world.institutionRules.realms.westminster.leaders[westminsterModel(world).party].includes(person);
}

export function westminsterDivision(world, action, statute) {
  const model = westminsterModel(world);
  const law = parliamentaryActs[action];
  const nation = world.nations.states.gb;
  const war = nationalWar(world, 'gb');
  const need = war && ['credit','tax','draft','supply'].includes(action) ? 8 : 0;
  const burden = Math.max(0, nation.fatigue - 32) * .2 + Math.max(0, 55 - (nation.budget?.life ?? 70)) * .22;
  const majority = liveCommons(world, model);
  const bias = [model.party === 'tory' ? 8 : -4, model.party === 'whig' ? 9 : -3, 0];
  const offsets = { liberal: [[-9, 17, 1], [-14, 11, -6]], court: [[11, -13, -4], [9, -8, 5]],
    commercial: [[5, 9, 9], [5, 8, -1]], military: [[13, -2, 0], [11, 0, 5]] };
  const [lower, upper] = offsets[statute?.profile] ?? [[0, 0, 0], [0, 0, 0]];
  const direction = statute?.repeal ? -1 : 1;
  const commons = divideChamber(majority, commonsNames, law.sides.map((value,i) =>
    value + lower[i] * direction + (statute?.petition ? 4 : 0) + need + bias[i] - burden));
  const lords = divideChamber(world.institutionRules.realms.westminster.lords, lordsNames,
    law.peers.map((value,i) => value + upper[i] * direction + need - burden - (action === 'draft' ? 5 : 0)));
  const assent = Boolean(world.people?.courts.gb?.head || world.people?.courts.gb?.regent) && nation.government.legitimacy >= 37;
  const voteError = !realmGovernment(world, 'gb') ? '議会の会期には支配下の政府所在地が必要です。'
    : model.dissolvedAt !== undefined ? '議会は解散中です。総選挙まで採決できません。'
    : commons.yes < commons.required ? '庶民院の過半数に届きません。'
    : lords.yes < lords.required ? '貴族院の過半数に届きません。' : '';
  return { commons, lords, assent, voteError, error:voteError || (!assent ? '国王または摂政の裁可が得られません。' : '') };
}

export function westminsterBillBlock(world, actor, bill) {
  return hasWestminster(world, actor) ? westminsterDivision(world, bill).error : '';
}

export function irishUnionDivision(world) {
  if (!hasWestminster(world, 'gb')) return null;
  const chambers = westminsterDivision(world, 'union');
  const ireland = world.nations.states.ie;
  const tie = bilateral(world, 'gb', 'ie');
  const score = Math.round((tie?.opinion ?? 0) * .58 + (ireland?.government.legitimacy ?? 0) * .31 +
    (tie?.alliance ? 7 : 0) - (ireland?.fatigue ?? 0) * .19 - (world.nationalContexts.ie?.society.civilWar ? 25 : 0));
  const irish = { yes: Math.max(0, Math.min(300, Math.round(score * 3))), required: 151 };
  const error = chambers.error || (!realmGovernment(world, 'ie') || irish.yes < irish.required ? 'ダブリン議会の合同法に必要な賛成151議席に届きません。' : '');
  return { ...chambers, irish, error };
}

export function activeWestminsterGrant(world, actor, key) {
  if (!hasWestminster(world, actor)) return;
  const row = world.realmCouncils?.westminster?.grants[key];
  if (row?.until > world.time.timestamp) return row;
}

export function westminsterBudgetBlock(world, actor, rates) {
  if (!hasWestminster(world, actor)) return '';
  const ceiling = activeWestminsterGrant(world, actor, 'supply')?.remaining ?? 100;
  return Math.max(rates.army ?? 100, rates.navy ?? 100) > ceiling ?
    '陸海軍の歳出増額には「ウェストミンスター議会」の国防歳出法が必要です。' : '';
}

export function westminsterCreditBlock(world, actor, order) {
  if (!hasWestminster(world, actor) || !nationalWar(world, actor) || !['domestic','foreign'].includes(order.action)) return '';
  return order.amount > (activeWestminsterGrant(world, actor, 'credit')?.remaining ?? 0) ?
    '戦時の公債と借入には議会の戦時公債枠が必要です。' : '';
}

export function spendWestminsterGrant(world, actor, key, amount) {
  const row = activeWestminsterGrant(world, actor, key);
  if (row) row.remaining = Math.max(0, row.remaining - amount);
}

export function quoteWestminster(world, actor, action) {
  if (!hasWestminster(world, actor) || world.time.ended) return { error: 'ウェストミンスター議会が利用できません。' };
  const model = westminsterModel(world);
  if (action === 'dissolve') {
    const error = !realmGovernment(world, actor) || world.nations.states.gb.government.legitimacy < 52 ? '国王または摂政による解散の承認が必要です。'
      : model.nextElection <= world.time.timestamp + 60 * realmDay || model.lastElection !== null && model.lastElection > world.time.timestamp - 365 * realmDay ?
        '総選挙まで60日超、前回の総選挙から1年以上が必要です。'
      : world.nations.states.gb.account.treasury < 5500 ? '総選挙の事務費が不足しています。' : '';
    return { name: '議会を解散して総選挙を告示', cost: 5500, error };
  }
  const act = parliamentaryActs[action];
  if (!act || !['supply','credit','subsidy','company'].includes(action)) return { error: '採決する議案を指定してください。' };
  const quote = westminsterDivision(world, action);
  const war = nationalWar(world, actor);
  const error = quote.error || (activeWestminsterGrant(world, actor, action) ? 'この会期の議決は有効です。'
    : action === 'credit' && !war ? '戦時公債の議決には交戦が必要です。'
    : action === 'subsidy' && ![...(world.military.alliances.get(actor) ?? [])].some(id => nationalWar(world, id)) ? '防衛同盟国が交戦している必要があります。'
    : action === 'company' && world.military.territory.get('calcutta')?.controllerId !== actor ? 'カルカッタと会社の管轄が必要です。'
    : world.nations.states.gb.account.treasury < act.cost ? '議事と執行の準備費が不足しています。' : '');
  return { ...quote, name: act.title, cost: act.cost, limit: act.grant, error };
}

export function commandWestminster(world, actor, action) {
  const quote = quoteWestminster(world, actor, action);
  if (quote.error) return quote;
  const model = realmLedger(world).westminster ??= westminsterModel(world);
  const now = world.time.timestamp;
  const nation = world.nations.states.gb;
  nation.account.treasury -= quote.cost;
  nation.transfers.reformExpense = (nation.transfers.reformExpense ?? 0) + quote.cost;
  if (action === 'dissolve') {
    model.nextElection = now + 35 * realmDay;
    model.dissolvedAt = now;
    return recordRealmResolution(world, ['gb'], '国王が議会を解散', '35日後に庶民院の総選挙を行う。');
  }
  const term = (parliamentaryActs[action].years ?? 1) * realmYear;
  model.grants[action] = { from: now, until: now + term, remaining: quote.limit };
  return recordRealmResolution(world, ['gb'], quote.name + 'が成立',
    '庶民院 ' + quote.commons.yes + '票、貴族院 ' + quote.lords.yes + '票で可決し、裁可を得た。');
}

export function westminsterElectionDate(world) {
  return westminsterModel(world).nextElection;
}

export function westminsterView(world) {
  const model = westminsterModel(world);
  const court = world.people.courts.gb;
  const person = id => world.peopleRules.people[id]?.name;
  const union = world.statehood.transformations['britain-ireland-union'];
  return { heading: 'ウェストミンスター議会', party: commonsNames[model.party], nextElection: model.nextElection,
    head: person(court.head ?? court.regent), premier: person(court.offices.premier),
    commons: Object.entries(liveCommons(world, model)).map(([id,count]) => ({ name: commonsNames[id], count })),
    lords: Object.entries(world.institutionRules.realms.westminster.lords).map(([id,count]) => ({ name: lordsNames[id], count })),
    union: union ? null : irishUnionDivision(world), unionEnacted: Boolean(union),
    grants: Object.entries(model.grants).filter(([,row]) => row.until > world.time.timestamp)
      .map(([key,row]) => ({ ...row, name: parliamentaryActs[key].title })),
    actions: ['supply','credit','subsidy','company','dissolve'].map(action => ({ action, ...quoteWestminster(world, 'gb', action) })) };
}

export function westminsterElection(world) {
  if (!hasWestminster(world, 'gb') || !realmGovernment(world, 'gb')) return;
  const model = westminsterModel(world);
  const now = world.time.timestamp;
  const court = world.people.courts.gb;
  if (model.nextElection > now) {
    if (!court.offices.premier) seatWestminsterPremier(world, model.party);
    return;
  }
  const next = realmLedger(world).westminster ??= model;
  const nation = world.nations.states.gb;
  const facts = withNationalContext(world, 'gb', () => politicalParties(world));
  const support = id => facts.find(row => row.id === id)?.approval ?? 55;
  const wartime = nationalWar(world, 'gb');
  const seatWeights = [
    296 + support('aristocrats') * 1.08 + (wartime ? 20 : 0) - nation.fatigue * .8 - Math.max(0,62-(nation.budget?.life ?? 70)) * 3,
    210 + support('constitutional') * 1.35 + 40 - (wartime ? 14 : 0) + nation.fatigue * .66,
    65 + support('rural') * .46,
  ];
  const rights = institutionalEffects(world, 'gb');
  if (rights.franchise > 0 || rights.franchiseCeiling < 1) {
    const electorate = Object.fromEntries(facts.map(row => [row.id, row.votes]));
    const ballots = [
      electorate.aristocrats + electorate.rural * .53,
      electorate.constitutional + electorate.popular * .74,
      electorate.rural * .47 + electorate.popular * .26,
    ];
    const eligibleVotes = ballots.reduce((sum, ballot) => sum + ballot, 0);
    const existingWeight = seatWeights.reduce((sum, weight) => sum + weight, 0);
    // Preserve the established constituency blocs while letting the revised electorate contest a share of seats.
    if (eligibleVotes > 0) ballots.forEach((ballot, index) => {
      seatWeights[index] = seatWeights[index] * .72 + existingWeight * .28 * ballot / eligibleVotes;
    });
  }
  const votes = apportion(558, seatWeights);
  next.commons = Object.fromEntries(Object.keys(commonsNames).map((id,index) => [id,votes[index]]));
  const former = next.party;
  next.party = votes[0] >= votes[1] ? 'tory' : 'whig';
  next.lastElection = now;
  delete next.dissolvedAt;
  next.nextElection = now + world.institutionRules.realms.westminster.termYears * realmYear;
  if (former !== next.party || !court.offices.premier || !peopleCanServe(world, court.offices.premier, 'gb')) {
    seatWestminsterPremier(world,next.party,former !== next.party);
  }
  recordRealmResolution(world, ['gb'], '庶民院の総選挙', commonsNames[next.party] + 'が第1党。政権を委任した。');
}

function seatWestminsterPremier(world,party,transferred=false) {
  const candidates = world.institutionRules.realms.westminster.leaders[party];
  const candidate = candidates.find(id => Object.hasOwn(world.peopleRules.people,id) && peopleCanServe(world,id,'gb'));
  const cabinet=world.people.courts.gb.offices;
  if (candidate && cabinet.premier !== candidate) commandPersonalOrder(world,'gb',{ action:'appoint',office:'premier',person:candidate });
  else if (!candidate && transferred && cabinet.premier) commandPersonalOrder(world,'gb',{ action:'dismiss',office:'premier' });
}

export function enforceWestminsterSupply(world) {
  if (!hasWestminster(world,'gb') || activeWestminsterGrant(world,'gb','supply')) return;
  const keys = ['army','navy'];
  const rates=world.nations.states.gb.fiscal.budgets;
  const reduced=keys.filter(key=>rates[key]>100);
  if (!reduced.length) return;
  for (const key of reduced) rates[key]=100;
  recordRealmResolution(world,['gb'],'国防の追加歳出権限が失効','陸海軍の支出枠を通常枠へ戻した。');
}

export function proposedWestminsterMotion(world) {
  if (!hasWestminster(world,'gb')) return null;
  const nation = world.nations.states.gb;
  if (nationalWar(world,'gb') && nation.budget?.net < 0 && nation.account.treasury < nation.budget.spending * 25 &&
      !quoteWestminster(world,'gb','credit').error) return 'credit';
  if (nation.budget?.net > 0 && nation.account.treasury > 180000 && (nationalWar(world,'gb') || nation.fatigue > 22) &&
      !quoteWestminster(world,'gb','supply').error) return 'supply';
  if (nation.budget?.net > 0 && nation.account.treasury > 140000 && !quoteWestminster(world,'gb','subsidy').error) return 'subsidy';
  if (world.colonies['british-india']?.treasury > 8000 && nation.account.treasury > 160000 && !quoteWestminster(world,'gb','company').error) return 'company';
  return null;
}

export function westminsterAutoCredit(world,actor) {
  return hasWestminster(world,actor) && nationalWar(world,actor) ?
    activeWestminsterGrant(world,actor,'credit')?.remaining ?? 0 : undefined;
}

export function migrateWestminsterBudget(world) {
  if (!hasWestminster(world,'gb') || world.realmCouncils?.westminster) return;
  const budget = world.nations.states.gb.fiscal.budgets;
  const remaining = Math.max(budget.army ?? 100,budget.navy ?? 100);
  if (remaining===100) return;
  const model = realmLedger(world).westminster = westminsterModel(world);
  model.grants.supply = { from:world.time.timestamp,until:world.time.timestamp+realmYear,remaining };
}
