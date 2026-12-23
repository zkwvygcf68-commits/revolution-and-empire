import { authorizationLaws, commandStatuteOrder, isStatuteEnacted, socialLawLevel, statuteEffect } from './statutes.js';
import { hasWestminster, westminsterBillBlock, westminsterElectionDate } from './westminster.js';
import { napoleonInOffice } from './political-career.js';
import { notifyCampaign } from './quality.js';
import { HOUR_MS } from './world.js';
import { economyView, fundPublicPolicy } from './economy.js';
import { applyPoliticalUnrest } from './society.js';
import { advisorModifier, nationalInfluence } from './strategy.js';
import { appointElectionCabinet, cabinetModifier, institutionalEffects, institutionsView, refreshInstitutions } from './institutions.js';

const billNames = { tax: '戦時増税法', draft: '徴兵法' };
const politicalBounds = value => Math.max(0, Math.min(100, value));
const isDayOfElection = (state, time) => state.nextElection !== null && state.nextElection <= time;

export function setupPolitics(world, rules, regimeId) {
  const regime = rules.regimes[regimeId];
  const groups = new Map(world.society.definition.interestGroups.map(group => [group.id, group]));
  if (!regime || rules.parties.some(party => !groups.has(party.id)) ||
      regime.initialSeats.reduce((total, seats) => total + seats, 0) !== 100) {
    throw new Error('政治データの定義が無効です。');
  }
  const timestamp = world.time.timestamp;
  world.politics = {
    rules, regime, regimeId, groups, seats: appointedSeats(rules, regime),
    government: [...regime.government], legitimacy: regimeId === 'directory' ? rules.branches.directoryLegitimacy : 70, taxEnacted: false, draftRemaining: 0,
    nextDraft: timestamp, nextEmergency: timestamp, backlash: null,
    nextElection: regime.firstElectionHours ? timestamp + regime.firstElectionHours * HOUR_MS : null,
    lastElection: null, events: [],
    paths: regimeId === 'directory' ? { napoleon: false, victories: [], platformAt: null, changedAt: null, rationAt: null } : null,
  };
}

const appointedSeats = (rules, regime) => Object.fromEntries(rules.parties.map((party, index) => [party.id, regime.initialSeats[index]]));

function partyStanding(world) {
  const { politics } = world;
  const pops = [...world.society.regions.values()].flatMap(region => region.pops);
  const broadFranchise = politics.regimeId === 'constitutional' && socialLawLevel(world, 'rights') === 'reformed';
  const { franchise, franchiseCeiling = 1 } = institutionalEffects(world, world.military.playerCountryId);
  return politics.rules.parties.map(party => {
    const group = politics.groups.get(party.id);
    let size = 0;
    let votes = 0;
    let dissent = 0;
    for (const pop of pops) {
      const members = pop.size * (group.members[pop.id] ?? 0);
      const access = Math.max(franchise, politics.regime.franchise[pop.id]);
      size += members;
      dissent += members * pop.anger;
      votes += members * Math.min(franchiseCeiling, broadFranchise ? Math.max(access, .75) : access) * (1 - pop.anger * .005);
    }
    if (party.id === 'popular' && politics.paths?.platformAt != null) votes *= politics.rules.branches.platform.electoralMultiplier;
    return { ...party, group: group.name, demand: group.demand, seats: politics.seats[party.id],
      governing: politics.government.includes(party.id), approval: size ? Math.round(100 - dissent / size) : 0, votes };
  });
}

function politicalEvent(world, title, detail) {
  const events = world.politics.events;
  const row = { timestamp: world.time.timestamp, title, detail };
  events.unshift(row);
  if (events.length > 18) events.pop();
  return row;
}

function politicalSeatAllocation(rows) {
  const votes = rows.reduce((total, party) => total + party.votes, 0);
  const shares = rows.map(party => {
    const exact = votes ? party.votes / votes * 100 : party.seats;
    return { id: party.id, won: Math.floor(exact), remainder: exact % 1 };
  });
  let left = 100 - shares.reduce((total, party) => total + party.won, 0);
  shares.sort((a, b) => b.remainder - a.remainder);
  for (const party of shares) {
    if (left-- <= 0) break;
    party.won++;
  }
  return Object.fromEntries(shares.map(party => [party.id, party.won]));
}

function holdElection(world) {
  const { politics, time } = world;
  const rows = partyStanding(world);
  const previous = politics.government.join(',');
  const seats = politicalSeatAllocation(rows);
  const bySeats = (a, b) => seats[b.id] - seats[a.id];
  const [leading, ...others] = [...rows].sort(bySeats);
  let support = seats[leading.id];
  const cabinet = [leading.id];
  if (politics.regime.electiveCabinet) {
    others.sort((a, b) => Math.abs(leading.affinity - a.affinity) - Math.abs(leading.affinity - b.affinity) || bySeats(a, b));
    for (const party of others) {
      if (support > 50) break;
      if (!seats[party.id]) continue;
      cabinet.push(party.id);
      support += seats[party.id];
    }
  }
  politics.seats = seats;
  politics.government = cabinet;
  appointElectionCabinet(world);
  politics.legitimacy = politicalBounds(politics.legitimacy + (politics.regime.electiveCabinet ? 7 : 4));
  politics.lastElection = time.timestamp;
  politics.nextElection += politics.regime.termHours * HOUR_MS;
  const names = cabinet.map(id => rows.find(party => party.id === id).name).join('・');
  const title = cabinet.join(',') === previous ? '選挙結果　政権側が続投' : '選挙結果　政権側が交代';
  const detail = `${leading.name}が第1党。政権側は${names}、${support} / 100議席。`;
  notifyCampaign(world, 'election', title, detail);
  return politicalEvent(world, title, detail);
}

export function advancePolitics(world) {
  const { politics, time } = world;
  if (!politics || time.ended) return [];
  const events = [];
  if (politics.paths && !politics.paths.napoleon && time.timestamp >= napoleonArrives(world)) {
    politics.paths.napoleon = true;
    refreshPoliticalIdentity(world);
    notifyCampaign(world, 'history', 'ナポレオンが登場', '軍編成からナポレオンを将軍に任命できます。');
    events.push(politicalEvent(world, 'ナポレオンが登場', '軍編成からナポレオンを将軍に任命できます。'));
  }
  if (politics.backlash && time.timestamp >= politics.backlash.at) {
    const pending = politics.backlash;
    const title = `${pending.name ?? politics.regime.emergencyName}への反発`;
    const detail = `${billNames[pending.bill]}の強行により、全国の不満が+${politics.rules.emergency.unrest}。`;
    applyPoliticalUnrest(world, { title, detail, national: politics.rules.emergency.unrest });
    politics.backlash = null;
    events.push(politicalEvent(world, title, detail));
  }
  const administration = world.nations?.states[world.military.playerCountryId].government;
  if (!hasWestminster(world, world.military.playerCountryId) && isDayOfElection(politics, time.timestamp) && (!administration ||
      (administration.seat && (administration.reopensAt === null || time.timestamp >= administration.reopensAt)))) {
    events.push(holdElection(world));
  }
  return events;
}

function votingContext(world) {
  const { politics, time, society, diplomacy } = world;
  const parties = partyStanding(world);
  const war = [...diplomacy.nations.values()].some(country => country.atWar);
  const crisis = war || society.civilWar || [...society.regions.values()].some(region =>
    region.stage === 'riot' || region.rebellion);
  const support = Math.round(parties.reduce((total, party) => total + party.seats * party.approval, 0) / 100);
  const crown = Math.round(politics.legitimacy * .58 + support * .42);
  return { parties, war, crisis, support, crown, timestamp: time.timestamp };
}

function billError(world, bill) {
  const government = world.nations?.states[world.military.playerCountryId].government;
  if (government && (!government.seat || (government.reopensAt !== null && world.time.timestamp < government.reopensAt))) {
    return '首都の喪失で議会と行政が停止しています。';
  }
  const { politics, time } = world;
  if (time.ended) return 'キャンペーンは終了しています。';
  if (bill === 'tax' && politics.taxEnacted) return '戦時増税法は施行済みです。';
  if (bill === 'draft' && politics.draftRemaining > 0) return '承認済みの徴兵枠が残っています。';
  if (bill === 'draft' && time.timestamp < politics.nextDraft) return '前回の徴兵法から48時間が必要です。';
  return '';
}

function assessPoliticalBill(world, bill, concessionId, context) {
  const { politics, economy } = world;
  const { parties, war, crisis, support, crown, timestamp } = context;
  const candidate = parties.find(party => party.id === concessionId);
  const concessions = candidate?.concession;
  const costs = economy.account;
  const votes = parties.map(party => {
    const advisory = party.governing ? advisorModifier(world, 'political') : 0;
    const cabinet = party.governing ? 8 + advisory + cabinetModifier(world, world.military.playerCountryId, 'premier') * 2 : 0;
    const conditions = bill === 'draft' && war ? 6 : 0;
    const deal = candidate?.id === party.id ? 36 : 0;
    const supportEffect = Math.round((party.approval - 50) * .7);
    const legitimacyEffect = Math.round((politics.legitimacy - 70) * .22);
    const base = party[bill];
    const baseScore = base + cabinet + conditions + supportEffect + legitimacyEffect;
    const score = politicalBounds(baseScore + deal);
    return { id: party.id, seats: party.seats, yes: score >= 50, score, base, baseScore, cabinet, advisory, conditions, deal, supportEffect, legitimacyEffect };
  });
  const yes = votes.reduce((total, vote) => total + (vote.yes ? vote.seats : 0), 0);
  const withoutDeal = votes.reduce((total, vote) => total + (vote.baseScore >= 50 ? vote.seats : 0), 0);
  const billBlock = billError(world, bill);
  let regular = billBlock || westminsterBillBlock(world, world.military.playerCountryId, bill);
  if (!regular && candidate && (candidate.governing || votes.find(vote => vote.id === candidate.id).baseScore >= 50)) regular = '現在反対している政権外の勢力と交渉できます。';
  if (!regular && concessions && (costs.treasury < concessions.cost || costs.food < concessions.food)) regular = '譲歩に必要な国庫または食料が不足しています。';
  if (!regular && politics.regime.legislature && yes < 51) regular = '議会の過半数に届きません。';
  if (!regular && !politics.regime.legislature && yes < 45) regular = '王室評議会と利益集団の支持が不足しています。';
  if (!regular && politics.regime.crownThreshold && crown < politics.regime.crownThreshold) regular = `「${politics.regime.approvalName}」に必要な支持が不足しています。`;
  let emergency = billBlock || westminsterBillBlock(world, world.military.playerCountryId, bill);
  if (!emergency && statuteEffect(world, world.military.playerCountryId, 'emergencyBlock')) emergency = '司法令状の法律により議会外の非常決裁が停止されています。';
  if (!emergency && !crisis) emergency = '対外戦争または国内の騒乱が必要です。';
  if (!emergency && timestamp < politics.nextEmergency) emergency = '前回の発動から72時間が必要です。';
  if (!emergency && (politics.regime.electiveCabinet ? withoutDeal : crown) < politics.regime.emergencyThreshold) {
    emergency = politics.regime.electiveCabinet ? '非常委任に必要な賛成票が不足しています。' : `非常権限には「${politics.regime.approvalName}」が不足しています。`;
  }
  return { yes, votes, regular, emergency, crown, support, concessions };
}

export function quoteEmergencyMeasures(world, bill) {
  if (hasWestminster(world, world.military.playerCountryId)) return 'ウェストミンスターでは両院と裁可の手続きが必要です。';
  return assessPoliticalBill(world, bill, null, votingContext(world)).emergency;
}

export function executeEmergencyMeasures(world, bill) {
  const { politics, time } = world;
  const rules = politics.rules.emergency;
  politics.legitimacy = politicalBounds(politics.legitimacy - rules.legitimacyCost);
  if (world.governance?.shared) {
    const government = world.nations.states[world.military.playerCountryId].government;
    government.legitimacy = politicalBounds(government.legitimacy - rules.legitimacyCost);
  }
  politics.nextEmergency = time.timestamp + rules.cooldownHours * HOUR_MS;
  politics.backlash = { at: time.timestamp + rules.delayHours * HOUR_MS, bill, name: politics.regime.emergencyName };
  return `${politics.regime.emergencyName}。正統性 -${rules.legitimacyCost}。 ${rules.delayHours} 時間後に全国の不満 +${rules.unrest}。`;
}

function nationalGovernmentView(world) {
  const government = world.nations.states[world.military.playerCountryId].government;
  return { ...government, seatName: world.military.provinces.get(government.seat)?.name,
    suspended: !government.seat || (government.reopensAt !== null && world.time.timestamp < government.reopensAt) };
}

export function politicsView(world) {
  if (!world.politics) return undefined;
  const { politics, economy, time } = world;
  const taxEnacted = world.governance?.shared ?
    isStatuteEnacted(world, world.military.playerCountryId, authorizationLaws.tax) : politics.taxEnacted;
  const context = votingContext(world);
  const { parties, crown, support } = context;
  const baseline = economyView(world).flows.tax;
  const projected = world.nations ? Math.round(baseline * politics.rules.taxMultiplier) :
    Math.max(0, Math.round(economy.account.civilianWorkers * economy.rates.taxPerWorker * politics.rules.taxMultiplier) + economy.treatyTax);
  const tickets = world.governance?.shared ? null : Object.fromEntries(Object.keys(billNames).map(id => [id, {
    name: billNames[id], quotes: Object.fromEntries(['', ...parties.filter(party => !party.governing).map(party => party.id)]
      .map(option => [option, assessPoliticalBill(world, id, option, context)])),
  }]));
  return {
    regime: politics.regime, regimeId: politics.regimeId, legitimacy: politics.legitimacy,
    parties, tickets, crown, support, taxEnacted, taxIncrease: taxEnacted ? 0 : projected - baseline,
    taxPercent: Math.round((politics.rules.taxMultiplier - 1) * 100),
    draftRemaining: politics.draftRemaining, draftQuota: politics.rules.draftQuota,
    governmentStatus: world.nations ? nationalGovernmentView(world) : undefined,
    institutions: institutionsView(world, parties),
    nextElection: hasWestminster(world,world.military.playerCountryId) ? westminsterElectionDate(world) : politics.nextElection, lastElection: politics.lastElection, backlash: politics.backlash,
    emergency: politics.rules.emergency, events: politics.events, ended: time.ended,
    countryName: world.definitions.countries.find(country => country.id === world.military.playerCountryId).name,
    branches: branchOptions(world, context),
  };
}

export function enactPoliticalBill(world, { bill, route, concessionId }) {
  const { politics, time } = world;
  if (!politics || !Object.hasOwn(billNames, bill) || !['regular', 'emergency'].includes(route)) {
    return { error: '法案と提出方法を選んでください。' };
  }
  if (world.governance?.shared) {
    if (concessionId) return { error: '法案提出後に法律・議会画面で交渉してください。' };
    return commandStatuteOrder(world, world.military.playerCountryId,
      { law:authorizationLaws[bill], action:route === 'emergency' ? 'emergency' : 'file' });
  }
  const context = votingContext(world);
  const candidate = route === 'regular' && concessionId ? context.parties.find(party => party.id === concessionId) : null;
  if (route === 'regular' && concessionId && !candidate) return { error: '譲歩先が見つかりません。' };
  const quote = assessPoliticalBill(world, bill, candidate?.id, context);
  if (quote[route]) return { error: quote[route] };
  let detail = bill === 'tax' ? `労働者一人あたりの税額 +${Math.round((politics.rules.taxMultiplier - 1) * 100)}%。`
    : `${politics.rules.draftQuota.toLocaleString('ja-JP')} 人の徴兵枠を承認。`;
  if (candidate) {
    const plan = candidate.concession;
    if (!fundPublicPolicy(world, plan)) return { error: '譲歩に必要な資金または食料が不足しています。' };
    detail += `${candidate.name}と「${plan.name}」で合意。`;
    applyPoliticalUnrest(world, { title: plan.name, detail, members: politics.groups.get(candidate.id).members, relief: plan.relief });
  }
  if (route === 'emergency') {
    detail += executeEmergencyMeasures(world, bill);
  }
  if (bill === 'tax') {
    politics.taxEnacted = true;
    world.economy.revision++;
  } else {
    politics.draftRemaining = politics.rules.draftQuota;
    politics.nextDraft = time.timestamp + politics.rules.draftCooldownHours * HOUR_MS;
  }
  const method = route === 'emergency' ? politics.regime.emergencyName : politics.regime.legislature ? '議決' : '国王の承認';
  return politicalEvent(world, `${billNames[bill]}が成立（${method}）`, detail);
}

const napoleonArrives = world => Date.parse(world.definitions.scenario.start) + world.politics.rules.branches.arrivalHours * HOUR_MS;

export function transitionNationalPolitics(world, regimeId) {
  if (world.history && world.military.playerCountryId === 'fr') napoleonInOffice(world, regimeId);
  const state = world.politics;
  const definition = state.rules.regimes[regimeId];
  state.regimeId = regimeId;
  state.regime = { ...definition, termHours: 365 * 24 * 4 };
  state.seats = appointedSeats(state.rules, definition);
  state.government = [...definition.government];
  state.nextElection = definition.firstElectionHours ? world.time.timestamp + 365 * 24 * HOUR_MS : null;
  refreshInstitutions(world, false);
}

export const politicalParties = partyStanding;

export function refreshPoliticalIdentity(world) {
  const politics = world.politics;
  if (!politics?.paths) return;
  const currentName = politics.regimeId === 'empire' ? 'フランス帝国' : 'フランス共和国';
  const previousName = world.definitions.countries.find(country => country.id === 'fr').name;
  if (previousName !== currentName) {
    world.definitions.countries = world.definitions.countries.map(country => country.id === 'fr'
      ? { ...country, name: currentName } : country);
    world.definitions.atlas = { ...world.definitions.atlas, labels: world.definitions.atlas.labels.map(([name, ...label]) =>
      [name === previousName ? currentName : name, ...label]) };
  }
  const general = politics.rules.branches.napoleon;
  if (politics.paths.napoleon) world.military.generals.set(general.id, general);
}

export function recognizeNapoleonVictory(world, battle) {
  const politics = world.politics;
  if (!politics?.paths?.napoleon || battle.winner !== 'player' || politics.paths.victories.includes(battle.id)) return null;
  const general = politics.rules.branches.napoleon;
  if (!battle.armyIds.some(id => world.military.troops.get(id)?.generalId === general.id)) return null;
  politics.paths.victories.push(battle.id);
  return politicalEvent(world, 'ナポレオンが軍功を得る', `${world.military.provinces.get(battle.provinceId).name}で勝利。軍功 ${politics.paths.victories.length}。`);
}

function branchOptions(world, context) {
  const { paths, regimeId, legitimacy, lastElection, government, rules } = world.politics;
  if (!paths) return null;
  const plan = rules.branches;
  const account = world.economy.account;
  const timestamp = world.time.timestamp;
  const canSwitch = !world.time.ended && world.military.territory.get('paris').controllerId === world.military.playerCountryId &&
    !world.society.civilWar && !world.society.regions.get('paris-basin').rebellion;
  const seats = context.parties.filter(party => party.governing).reduce((total, party) => total + party.seats, 0);
  const canFund = proposal => account.treasury >= proposal.cost && account.food >= proposal.food;
  const records = [];
  function option(id, label, description, requirements) {
    records.push({ id, label, description, requirements, available: canSwitch && requirements.every(row => row.met) });
  }
  const requirement = (text, met) => ({ text, met });
  if (regimeId === 'directory') {
    const politicalPressure = Math.min(6, Math.max(0, nationalInfluence(world, 'napoleon') - 12));
    const maximumLegitimacy = plan.directoryLegitimacyMaximum + politicalPressure;
    option('consulate', '統領政府を樹立', 'ナポレオンを第一統領に任命し、元老院を設置します。定期選挙は停止し、全国の不満が6上がります。', [
      requirement('ナポレオンが登場', paths.napoleon),
      requirement(`ナポレオンが指揮した会戦で勝利 ${paths.victories.length}/${plan.victoriesRequired}`, paths.victories.length >= plan.victoriesRequired),
      requirement(`総裁政府の正統性 ${legitimacy}/100（${maximumLegitimacy}以下${politicalPressure ? `、ナポレオンの影響力で基準 +${politicalPressure}` : ''}）`, legitimacy <= maximumLegitimacy),
    ]);
    const platform = plan.platform;
    if (paths.platformAt === null) option('platform', '労働者・農民綱領を採択', '民衆派が選挙運動を組織します。職人と農民の不満を和らげ、次の選挙で民衆派の得票力が上がります。', [
      requirement(`国庫 ${platform.cost.toLocaleString('ja-JP')} リーヴル・食料 ${platform.food.toLocaleString('ja-JP')} kg`, canFund(platform)),
    ]);
    option('socialist', '社会主義政権を成立', '民衆派を中心とする連立政府と労働者・農民公会を発足させます。定期選挙は続き、公的配給が可能になります。', [
      requirement('労働者・農民綱領を採択', paths.platformAt !== null),
      requirement('綱領採択後の選挙で民衆派が第1党', lastElection !== null && paths.platformAt !== null &&
        lastElection > paths.platformAt && government[0] === 'popular'),
      requirement(`政権を支える過半数 ${seats}/100議席`, seats > 50),
    ]);
  }
  if (regimeId === 'consulate') {
    const hours = Math.max(0, (timestamp - paths.changedAt) / HOUR_MS);
    option('empire', '帝政を宣言', 'ナポレオンが即位し、皇帝の勅令が使えます。全国の不満はさらに8上がります。支持は「内政・革命」の改革や食料救済で回復できます。', [
      requirement(`統領政府で${plan.empireWaitHours}時間経過（現在 ${hours}時間）`, hours >= plan.empireWaitHours),
      requirement(`利益集団の支持 ${context.support}/100（${plan.empireSupport}以上）`, context.support >= plan.empireSupport),
    ]);
  }
  if (regimeId === 'socialist') {
    const ration = plan.rationing;
    option('rationing', '公的配給を実施', `備蓄の穀物を配給し、全国の不満を${ration.relief}下げます。`, [
      requirement('前回の配給から48時間経過', paths.rationAt === null || timestamp >= paths.rationAt + ration.cooldownHours * HOUR_MS),
      requirement(`国庫 ${ration.cost.toLocaleString('ja-JP')} リーヴル・食料 ${ration.food.toLocaleString('ja-JP')} kg`, canFund(ration)),
    ]);
  }
  return { canSwitch, records, arrival: napoleonArrives(world), arrived: paths.napoleon, victories: paths.victories.length };
}

export function enactPoliticalPath(world, action) {
  const state = world.politics;
  if (!state?.paths) return { error: 'このシナリオでは政体の分岐を利用できません。' };
  const option = branchOptions(world, votingContext(world)).records.find(row => row.id === action);
  if (!option?.available) return { error: '現在はこの決定の条件を満たしていません。' };
  const { paths, rules } = state;
  const plan = rules.branches;
  const stamp = world.time.timestamp;
  if (action === 'platform' || action === 'rationing') {
    const program = action === 'platform' ? plan.platform : plan.rationing;
    if (!fundPublicPolicy(world, program)) return { error: '国庫または食料備蓄が不足しています。' };
    const title = action === 'platform' ? '労働者・農民綱領を採択' : '公的配給を実施';
    if (action === 'platform') {
      paths.platformAt = stamp;
      applyPoliticalUnrest(world, { title, detail: option.description, members: { workers: 1, farmers: .5 }, relief: program.relief });
    } else {
      paths.rationAt = stamp;
      applyPoliticalUnrest(world, { title, detail: option.description, national: -program.relief });
    }
    return politicalEvent(world, title, option.description);
  }

  state.regimeId = action;
  state.regime = rules.regimes[action];
  paths.changedAt = stamp;
  if (action !== 'socialist') {
    state.government = [...state.regime.government];
    state.seats = appointedSeats(rules, state.regime);
    state.nextElection = null;
  }
  if (action === 'consulate') state.legitimacy = plan.consulateLegitimacy;
  if (action === 'empire') state.legitimacy = politicalBounds(state.legitimacy + 4);
  const title = action === 'consulate' ? '統領政府が成立' : action === 'empire' ? 'ナポレオンが皇帝に即位' : '社会主義政権が成立（架空）';
  if (action !== 'socialist') applyPoliticalUnrest(world, { title, detail: option.description, national: action === 'consulate' ? 6 : 8 });
  refreshPoliticalIdentity(world);
  return politicalEvent(world, title, option.description);
}
