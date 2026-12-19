import { aiControls } from './governance.js';
import { isMonarchy } from './institutions.js';
import { nationalWar } from './nations.js';
import { bilateral, worldCountryName } from './relations.js';
import { congressWars } from './congress.js';
import { realmDay, realmGovernment, realmLedger, realmYear, recordRealmResolution } from './realm-ledger.js';

const imperialColleges = { electors: '選帝侯会', princes: '諸侯会', cities: '帝国都市会' };
const imperialCircles = { rhine: 'ライン', austria: 'オーストリア', 'upper-saxon': '上ザクセン',
  'lower-saxon': '下ザクセン', bavaria: 'バイエルン' };
const imperialMeasures = {
  arbitration: { title: '帝国議会の調停権を強化', cost: 7200 },
  'imperial-defense': { title: '帝国防衛規約', cost: 9500 },
  muster: { title: '帝国軍の招集と負担金', cost: 6000 },
  mediate: { title: '帝国内の対立に調停を提案', cost: 2800 },
  dissolve: { title: '帝冠を放棄し帝国議会を解散', cost: 0 },
};

function imperialModel(world) {
  const rules = world.institutionRules.realms.empire;
  return world.realmCouncils?.empire ?? { emperor: rules.incumbent, figure: rules.figure, authority: 62,
    reforms: [], dissolved: null, elected: null, defense: null };
}

function imperialDelegate(world, row) {
  const area = world.military.territory.get(row.seat);
  return Boolean(area?.ownerId === row.owner && area.controllerId === row.owner && realmGovernment(world,row.owner) &&
    (!row.crown || realmGovernment(world,row.crown)));
}

function imperialElectors(world) {
  return world.institutionRules.realms.empire.electors.map(row =>
    ({ ...row, active: imperialDelegate(world,row), circle: imperialCircles[row.circle] }));
}

export function imperialMembers(world) {
  if (!world.institutionRules?.realms || imperialModel(world).dissolved !== null) return [];
  const rules = world.institutionRules.realms.empire;
  return [...new Set([...rules.electors,...rules.estates].filter(row => imperialDelegate(world,row)).map(row => row.owner))];
}

function imperialAuthority(world, model, electors) {
  if (model.dissolved !== null) return 0;
  const damaged = electors.filter(row => !row.active).length;
  const nation = world.nations.states[model.emperor];
  return Math.max(0, Math.min(100, model.authority - damaged * 7 -
    (nation && !realmGovernment(world,model.emperor) ? 22 : 0) - (nation ? Math.floor(nation.fatigue * .15) : 15)));
}

function imperialCandidate(world,id) {
  const figure = world.people?.courts[id]?.head;
  return realmGovernment(world,id) && isMonarchy(world.nations.states[id].regime) &&
    world.people?.persons[figure]?.status === 'living' ? figure : null;
}

export function imperialElection(world) {
  if (!world.governance?.shared || !world.institutionRules?.realms) return;
  const former = imperialModel(world);
  if (former.dissolved !== null || imperialCandidate(world,former.emperor) === former.figure && former.figure) return;
  const rules = world.institutionRules.realms.empire;
  const electors = imperialElectors(world).filter(row => row.active);
  const valid = rules.candidates.map(id => ({ id, figure: imperialCandidate(world,id), votes: 0 })).filter(row => row.figure);
  for (const elector of electors) {
    const owner = elector.crown ?? elector.owner;
    const scored = valid.map(row => ({ row, score: (owner === row.id ? 36 : (bilateral(world,owner,row.id)?.opinion ?? 0) * .5) +
      (row.id === 'at' ? 22 : 0) + world.nations.states[row.id].government.legitimacy * .31 -
      (bilateral(world,owner,row.id)?.war ? 80 : 0) })).sort((a,b) => b.score-a.score);
    if (scored[0]?.score >= 23) scored[0].row.votes++;
  }
  const winner = valid.find(row => row.votes > rules.electors.length / 2);
  if (!winner && former.emperor === null) return;
  const model = realmLedger(world).empire ??= former;
  model.emperor = winner?.id ?? null;
  model.figure = winner?.figure ?? null;
  model.elected = winner ? world.time.timestamp : null;
  if (winner) recordRealmResolution(world,[winner.id,'hre'],'選帝侯会が皇帝を選出',
    world.peopleRules.people[winner.figure].name + 'が' + winner.votes + '票を得た。ハプスブルク世襲領の元首職とは別の選出。');
  else recordRealmResolution(world,['hre'],'帝冠が空位','選帝侯会で過半数を形成できなかった。');
}

function imperialBallot(world, actor, action) {
  const rules = world.institutionRules.realms.empire;
  const rows = [...rules.electors.map(row => ({ ...row, college:'electors', weight:1 })), ...rules.estates];
  return Object.entries(imperialColleges).map(([key,name]) => {
    const votes = rows.filter(row => row.college === key).map(row => {
      const active = imperialDelegate(world,row);
      const owner = row.crown ?? row.owner;
      const attitude = owner === actor ? 14 : (bilateral(world,actor,owner)?.opinion ?? 0) * .45;
      const centralizing = action === 'imperial-defense' ? 9 : 0;
      const support = Math.round(53 + attitude + (action === 'muster' ? 12 : 0) - centralizing -
        (world.nations.states[owner]?.fatigue ?? 0) * .3 + (key === 'cities' && action === 'arbitration' ? 10 : 0));
      return { id:row.id,name:row.name,active,support,yes:active && support>=50 ? row.weight : 0,weight:row.weight };
    });
    const available = votes.reduce((sum,row) => sum+(row.active ? row.weight : 0),0);
    return { id:key,name,votes,yes:votes.reduce((sum,row) => sum+row.yes,0),
      required:Math.max(Math.floor(available/2)+1,Math.ceil(votes.reduce((sum,row)=>sum+row.weight,0)/3)) };
  });
}

function imperialDefenseWars(world) {
  const members = imperialMembers(world);
  return [...congressWars(world).values()].flatMap(group => {
    const war = group.pairs.find(row => row.war.id === group.id)?.war;
    return war && members.includes(war.defender) && !members.includes(war.attacker) && world.time.timestamp - war.since <= 90 * realmDay ?
      [{ id: war.id, defender: war.defender, attacker: war.attacker,
        name: worldCountryName(world,war.defender) + 'を' + worldCountryName(world,war.attacker) + 'から防衛' }] : [];
  });
}

export function quoteImperialMeasure(world, actor, { action, warId, target }) {
  const measure = imperialMeasures[action];
  const model = imperialModel(world);
  const authority = imperialAuthority(world,model,imperialElectors(world));
  if (!measure || model.dissolved !== null || actor !== model.emperor || !realmGovernment(world,actor) || world.time.ended) {
    return { error:'現職皇帝と機能している帝国議会が必要です。' };
  }
  const colleges = imperialBallot(world,actor,action);
  const war = action === 'muster' ? imperialDefenseWars(world).find(row => row.id === warId && row.defender !== actor) : null;
  const member = action === 'mediate' && imperialMembers(world).includes(target) && target !== actor;
  const tie = member ? bilateral(world,actor,target) : null;
  const error = action === 'dissolve' ? (world.time.timestamp >= Date.UTC(1803,0,1) && authority <= 46 ?
    '' : '1803年以降で、帝国権威46以下の解体危機が必要です。')
    : authority < 30 ? '議事を続ける帝国権威30以上が必要です。'
    : colleges.some(college=>college.yes<college.required) ? '選帝侯会・諸侯会・帝国都市会のすべてで承認が必要です。'
    : model.reforms.includes(action) ? '同じ改革は施行済みです。'
    : action === 'muster' && (!war || !model.reforms.includes('imperial-defense') || model.defense?.until > world.time.timestamp) ?
      '帝国防衛規約、90日以内の域外からの攻撃、招集できる会期が必要です。'
    : action === 'mediate' && (!tie || tie.war || tie.opinion < -30 || tie.opinion >= 24 ||
        !model.reforms.includes('arbitration') || tie.nonAggressionUntil > world.relations.day) ?
      '調停権、平時の加盟国、友好度−30〜23、既存の不可侵協定がないことが必要です。'
    : world.nations.states[actor].account.treasury < measure.cost ? '帝国議会の費用が不足しています。' : '';
  return { name:measure.title,cost:measure.cost,authority,colleges,war,target,error };
}

export function imperialFormationBlock(world,actor) {
  if (!world.governance?.shared || !world.institutionRules?.realms) return '';
  const model=imperialModel(world);
  if (model.dissolved !== null || model.emperor !== actor || !['arbitration','imperial-defense'].every(id=>model.reforms.includes(id))) {
    return '統一帝国には現職皇帝による発議と、調停権・帝国防衛規約の両議決が必要です。';
  }
  return '';
}

export function imperialDefenseCommitment(world, actor, defender, aggressor) {
  const model = world.realmCouncils?.empire;
  const defense = model?.defense;
  if (!defense || model.dissolved !== null || defense.until <= world.time.timestamp ||
    defense.defender !== defender || defense.attacker !== aggressor) return false;
  return imperialMembers(world).includes(actor);
}

export function commandImperialMeasure(world, actor, order) {
  const quote = quoteImperialMeasure(world,actor,order);
  if (quote.error) return quote;
  const model = realmLedger(world).empire ??= imperialModel(world);
  const sender = world.nations.states[actor];
  const { action } = order;
  sender.account.treasury -= quote.cost;
  if (action === 'muster') {
    const war = quote.war;
    const recipient = world.nations.states[war.defender];
    recipient.account.treasury += quote.cost;
    sender.transfers.aidOut = (sender.transfers.aidOut ?? 0) + quote.cost;
    recipient.transfers.aidIn = (recipient.transfers.aidIn ?? 0) + quote.cost;
    model.defense = { ...war, warId:war.id, until:world.time.timestamp + 90 * realmDay };
    return recordRealmResolution(world,[actor,war.defender],'帝国軍の招集を承認','負担金を防衛国に移し、加盟国に共同防衛参戦を認めた。');
  }
  sender.transfers.reformExpense = (sender.transfers.reformExpense ?? 0) + quote.cost;
  if (action === 'dissolve') {
    model.dissolved = world.time.timestamp;
    model.defense = null;
    return recordRealmResolution(world,[actor,'hre'],'神聖ローマ帝国の帝冠を放棄','帝国議会と選帝侯選挙が終了し、世襲領の政府は存続する。');
  }
  if (action === 'mediate') {
    const tie = bilateral(world,actor,quote.target);
    tie.nonAggressionUntil = world.relations.day + 2 * 365;
    tie.opinion = Math.min(80,tie.opinion+8);
    return recordRealmResolution(world,[actor,quote.target],'帝国議会で調停が成立','両政府が二年間の不可侵協定を受諾。');
  }
  model.reforms.push(action);
  model.authority = Math.min(100,model.authority + 6);
  return recordRealmResolution(world,[actor,'hre'],quote.name + 'が成立','選帝侯会・諸侯会・帝国都市会で可決した。');
}

export function imperialView(world, actor) {
  const model = imperialModel(world);
  const electors = imperialElectors(world);
  const wars = imperialDefenseWars(world);
  const members = imperialMembers(world);
  return { heading:'神聖ローマ帝国議会', figure:world.peopleRules.people[model.figure]?.name, emperor:model.emperor,
    authority:imperialAuthority(world,model,electors), electors, dissolved:model.dissolved,
    colleges:imperialBallot(world,model.emperor,'arbitration'), members:members.map(id=>({ id,name:worldCountryName(world,id) })),
    wars, defense:model.defense, reforms:model.reforms.map(id=>imperialMeasures[id].title),
    actions:Object.keys(imperialMeasures).map(action=>({ action,name:imperialMeasures[action].title,
      ...quoteImperialMeasure(world,actor,{ action,warId:wars[0]?.id,target:members.find(id=>id!==actor) }) })) };
}

export function proposedImperialMeasure(world, actor) {
  const model = imperialModel(world);
  if (actor!==model.emperor || model.dissolved!==null) return null;
  const wars = imperialDefenseWars(world);
  const candidates = wars.length ? [{ action:'muster', warId:wars[0].id },{ action:'imperial-defense' }] : [];
  if (imperialAuthority(world,model,imperialElectors(world)) < 30) candidates.push({ action:'dissolve' });
  if (!nationalWar(world,actor) && world.nations.states[actor].account.treasury >= 140000) candidates.push({ action:'arbitration' });
  return candidates.find(order => !quoteImperialMeasure(world,actor,order).error);
}
