import { nationalWar } from './nations.js';
import { transitionNationalPolitics } from './politics.js';
import { withNationalContext } from './national-contexts.js';
import { realmGovernment, realmLedger, realmYear, recordRealmResolution } from './realm-ledger.js';

const dietPolicies = {
  compact: { name:'等族の自治と特権を確認', cost:10500, required:50 },
  contribution: { name:'期限付き防衛拠出を採決', cost:2500, required:56 },
  uniform: { name:'徴税制度を統一', cost:20500, required:68 },
};

function dietAreas(world, rule) {
  return world.territory.filter(area=>area.ownerId==='at' && rule.states.includes(world.military.provinces.get(area.id).stateId));
}

function dietCohesion(world,rule,areas) {
  const country=world.nations.states.at;
  const population=areas.reduce((sum,area)=>sum+world.nations.provinces[area.id].population,0);
  const secured=areas.reduce((sum,area)=>sum+(area.controllerId==='at' ? world.nations.provinces[area.id].population : 0),0);
  const autonomy=world.realmCouncils?.diets?.[rule.id]?.policy==='compact';
  const life=country.budget?.life ?? 70;
  return { population, secured,
    approval: Math.round(49 + (country.government.legitimacy-60)*.38 + (life-65)*.35 -
      country.fatigue*.24 - (1-secured/Math.max(1,population))*42 + (autonomy?12:0)) };
}

export function habsburgTaxFromDiets(world, id) {
  const diets=world.realmCouncils?.diets;
  if (id !== 'at' || !diets) return 1;
  const total=Math.max(1,world.nations.states.at.account.civilianWorkers);
  let allowance=0;
  for (const rule of world.institutionRules.realms.habsburg.diets) {
    const row=diets[rule.id];
    if (row?.policy!=='uniform' && !(row?.policy==='contribution' && world.time.timestamp < row.at+realmYear)) continue;
    const labor=dietAreas(world,rule).reduce((sum,area)=>sum+
      (area.controllerId==='at' ? world.population.provinces[area.id].workers : 0),0);
    allowance += labor * (row.policy==='uniform' ? .14 : .09);
  }
  return 1 + Math.min(1,allowance/total);
}

export function quoteHabsburgDiet(world, actor, { action, district }) {
  if (actor!=='at' || !realmGovernment(world,actor) || !world.institutionRules?.realms || world.time.ended) {
    return { error:'ハプスブルク世襲領を統治できる政府が必要です。' };
  }
  const state=world.nations.states.at;
  if (action==='austrian-crown') {
    const imperial=world.realmCouncils?.empire;
    const cost=28000;
    const error=world.realmCouncils?.diets?.crown ? 'オーストリア帝冠はすでに受諾済みです。'
      : world.time.timestamp < Date.UTC(1804,0,1) ? '1804年以降が宣言可能時期です。'
      : !['royal','constitutional','empire'].includes(state.regime) || state.government.legitimacy<54 ?
        '君主政と正統性54以上が必要です。'
      : !imperial?.dissolved && world.military.territory.get('cologne')?.controllerId==='hre' &&
          !world.statehood?.transformations.rhine && state.fatigue<35 ?
        '帝冠の空位・解体、ライン再編または大きな対外危機が必要です。'
      : state.account.treasury<cost ? '世襲領の再編費が不足しています。' : '';
    return { name:'オーストリア世襲帝冠を宣言', cost, error };
  }
  const rules=world.institutionRules.realms.habsburg.diets;
  const rule=rules.find(row=>row.id===district);
  const policy=dietPolicies[action];
  if (!rule || !policy) return { error:'地方議会と議題を選んでください。' };
  const areas=dietAreas(world,rule);
  const facts=dietCohesion(world,rule,areas);
  const prior=world.realmCouncils?.diets?.[district];
  const controls=world.military.territory.get(rule.seat)?.controllerId==='at';
  const atWar=nationalWar(world,'at');
  const score=Math.max(0,Math.min(100,facts.approval + (action==='compact' ? 17+rule.privileges :
    action==='contribution' ? (atWar?16:0)-rule.privileges*.4 : 11-rule.privileges+(state.fiscal.taxReformed?12:0))));
  const error=!controls || facts.secured < facts.population*.65 ? '州都および住民の65%以上を実効支配してください。'
    : prior?.at > world.time.timestamp-realmYear ? '前年の議決から1年後に再審議できます。'
    : prior?.policy==='uniform' && action==='uniform' ? '統一税制はすでに施行済みです。'
    : action==='contribution' && !atWar ? 'この防衛拠出は対外戦争中に審議できます。'
    : score<policy.required ? '地方等族の賛成が成立基準に届きません。'
    : state.account.treasury<policy.cost ? '承認手続きと行政費が不足しています。' : '';
  return { name:policy.name,district,cost:policy.cost,score,required:policy.required,population:facts.population,error };
}

export function commandHabsburgDiet(world,actor,order) {
  const quote=quoteHabsburgDiet(world,actor,order);
  if (quote.error) return quote;
  const at=world.time.timestamp;
  const diets=realmLedger(world).diets ??= {};
  const country=world.nations.states.at;
  country.account.treasury-=quote.cost;
  country.transfers.reformExpense=(country.transfers.reformExpense ?? 0)+quote.cost;
  if (order.action==='austrian-crown') {
    diets.crown=at;
    country.regime='empire';
    withNationalContext(world,'at',()=>transitionNationalPolitics(world,'empire'));
    return recordRealmResolution(world,['at'],'オーストリア帝国を宣言','世襲領の帝冠を置き、神聖ローマ帝国の帝位とは別に扱う。');
  }
  diets[order.district]={ policy:order.action,at };
  const rule=world.institutionRules.realms.habsburg.diets.find(row=>row.id===order.district);
  if (order.action==='compact') {
    country.autonomousProvinces ??= {};
    for (const area of dietAreas(world,rule)) {
      country.autonomousProvinces[area.id]=Math.max(country.autonomousProvinces[area.id] ?? -Infinity,at+5*realmYear);
    }
    country.historicalUnrest=Math.max(-30,(country.historicalUnrest ?? 0)-3);
  }
  if (order.action==='uniform') {
    for (const area of dietAreas(world,rule)) if (country.autonomousProvinces) delete country.autonomousProvinces[area.id];
    country.historicalUnrest=(country.historicalUnrest ?? 0)+4;
  }
  return recordRealmResolution(world,['at'],rule.name+'で'+quote.name,factsForDiet(order.action));
}

function factsForDiet(policy) {
  return policy==='compact' ? '属州に5年の自治を認め、徴税は既存の自治基準に従う。'
    : policy==='contribution' ? '一年間、実効支配する州の労働人口に応じて拠出を徴収する。'
    : '自治の課税権を中央に移し、地元の特権層に反発が残る。';
}

export function habsburgView(world) {
  const districts=world.institutionRules.realms.habsburg.diets.map(rule=>({ id:rule.id,name:rule.name,
    ...dietCohesion(world,rule,dietAreas(world,rule)),decision:world.realmCouncils?.diets?.[rule.id]?.policy }));
  return { heading:'ハプスブルク世襲領',districts,crown:world.realmCouncils?.diets?.crown ?? null,
    multiplier:habsburgTaxFromDiets(world,'at'),
    actions:districts.flatMap(row=>Object.keys(dietPolicies).map(action=>({ action,district:row.id,
      ...quoteHabsburgDiet(world,'at',{action,district:row.id}) })))
      .concat({ action:'austrian-crown',...quoteHabsburgDiet(world,'at',{action:'austrian-crown'}) }) };
}

export function proposedHabsburgMotion(world) {
  const crown={ action:'austrian-crown' };
  if (!quoteHabsburgDiet(world,'at',crown).error) return crown;
  const nation=world.nations.states.at;
  if (nation.budget?.net>=0 && nation.fatigue<18) return null;
  return world.institutionRules.realms.habsburg.diets.flatMap(row=>[
    { action:'contribution',district:row.id },{ action:'compact',district:row.id },
  ]).find(row=>!quoteHabsburgDiet(world,'at',row).error);
}
