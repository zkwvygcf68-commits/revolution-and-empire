import { aiControls, issueAiOrder } from './governance.js';
import { nationalAccount, nationalWar } from './nations.js';
import { realmDay, recordRealmResolution } from './realm-ledger.js';
import { bilateral } from './relations.js';
import { fiscalOrderQuote } from './finance.js';
import { quoteDiplomaticAccord } from './diplomatic-accords.js';
import { executeWorldOrder } from './world-orders.js';

const councilEffectDomains = { 'budget-plan':'budget', 'commercial-agreement':'diplomacy',
  'non-aggression':'diplomacy', 'colonial-policy':'politics' };
const councilVoteRules = { majority:'過半数', supermajority:'3分の2以上', unanimous:'全代表の賛成' };

export function setupNationalCouncils(world, data) {
  world.nationalCouncilRules = new Map();
  const parties = new Set(world.politics.rules.parties.map(row=>row.id));
  for (const [actor, spec] of Object.entries(data)) {
    const motions = new Map(spec.motions.map(row=>[row.id,row]));
    if (!world.nations.states[actor] || motions.size !== spec.motions.length || !councilVoteRules[spec.rule] ||
      !councilVoteRules[spec.reformedRule ?? spec.rule] || spec.reform && !motions.has(spec.reform) ||
      spec.blocs.some(bloc=>!parties.has(bloc.party) || !Number.isSafeInteger(bloc.seats) || bloc.seats<1 ||
        bloc.province && !world.military.provinces.has(bloc.province)) ||
      spec.motions.some(row=>row.base.length!==spec.blocs.length || row.base.some(value=>value<0 || value>100) ||
        row.requires?.some(id=>!motions.has(id)) || row.rule && !councilVoteRules[row.rule] ||
        row.effect && (!councilEffectDomains[row.effect.type] ||
          row.effect.target && !world.nations.states[row.effect.target] ||
          row.effect.colonyId && !world.colonyRules[row.effect.colonyId]))) throw Error('国別評議会の定義が無効です。');
    world.nationalCouncilRules.set(actor,{ ...spec,motions });
  }
}

export function councilMotionEnacted(world, actor, action) {
  return Boolean(world.nationalCouncilMinutes?.[actor]?.[action]);
}

function councilTerritory(world, actor, id) {
  const area = world.military.territory.get(id);
  return area?.ownerId===actor && area.controllerId===actor;
}

export function nationalStatuteChamber(world, actor, regime, votes) {
  const spec = world.nationalCouncilRules?.get(actor);
  if (!spec?.regimes?.includes(regime)) return null;
  const rows = spec.blocs.map(bloc => ({
    name: bloc.name, seats: bloc.seats, present: !bloc.province || councilTerritory(world, actor, bloc.province),
    yes: votes.find(vote => vote.id === bloc.party)?.yes === true,
  }));
  const total = rows.reduce((sum, row) => sum + row.seats, 0);
  const rule = spec.reform && councilMotionEnacted(world, actor, spec.reform) ? spec.reformedRule : spec.rule;
  const required = rule === 'unanimous' ? total : rule === 'supermajority' ? Math.ceil(total * 2 / 3) : Math.floor(total / 2) + 1;
  return { name: spec.heading, rows, required, total, quorum: Math.ceil(total * .6) };
}

function councilEffectQuote(world, actor, effect) {
  if (!effect) return { cost:0 };
  if (effect.type==='budget-plan') {
    const quote=fiscalOrderQuote(world,actor,effect);
    return { cost:quote.cashCost ?? 0,error:quote.error };
  }
  if (effect.type==='colonial-policy') {
    const colony=world.colonies[effect.colonyId];
    const port=world.colonyRules[effect.colonyId].port;
    return { cost:0,error: !colony || colony.independent || !councilTerritory(world,actor,port) || colony.autonomy>=75 ?
      '提案先の植民地を実効支配し、自治を拡張できることが必要です。' : '' };
  }
  const quote=quoteDiplomaticAccord(world,actor,effect.target,effect.type);
  return { cost:quote.cost ?? 0,error:quote.error,existing:quote.existing };
}

function councilEffectAccess(world, actor, effect, managed, cost) {
  if (!effect || actor!==world.governance.actor || world.governance.mode!=='partial') return '';
  const domain=councilEffectDomains[effect.type];
  const permission=world.governance.permissions[domain];
  if (managed) return !permission.enabled || !permission.orders.includes(effect.type) || cost>permission.limit ?
    '議決の執行には所管分野の委任権限と決済枠が必要です。' : '';
  return permission.enabled ? '議決の執行分野は現在AIに委任されています。' : '';
}

export function quoteNationalCouncil(world, actor, order) {
  const spec=world.nationalCouncilRules?.get(actor);
  const motion=spec?.motions.get(order.action);
  if (!world.governance?.shared || !motion) return { error:'この国の評議会で扱う議案を選んでください。' };
  const nation=world.nations.states[actor];
  const civic=world.institutions[actor];
  const { government }=nation;
  const now=world.time.timestamp;
  const debates=spec.blocs.map((bloc,index)=>{
    const present=!bloc.province || councilTerritory(world,actor,bloc.province);
    const approval=civic.approval[bloc.party] ?? 64;
    const score=Math.round(motion.base[index]+(approval-64)*.32+(government.legitimacy-60)*.22);
    const seats=present ? bloc.seats : 0;
    return { name:bloc.name, seats, yes:score>=50 ? seats : 0, score, present };
  });
  const total=spec.blocs.reduce((sum,row)=>sum+row.seats,0);
  const attending=debates.reduce((sum,row)=>sum+row.seats,0);
  const yes=debates.reduce((sum,row)=>sum+row.yes,0);
  const rule=motion.rule ?? (spec.reform && councilMotionEnacted(world,actor,spec.reform) ? spec.reformedRule : spec.rule);
  const required=rule==='unanimous' ? total : rule==='supermajority' ? Math.ceil(total*2/3) : Math.floor(total/2)+1;
  const records=world.nationalCouncilMinutes?.[actor] ?? {};
  const conditions=[];
  const require=(valid,text)=>conditions.push({ met:Boolean(valid),text });
  require(!world.time.ended && councilTerritory(world,actor,government.seat) && ['stable','relocated'].includes(government.status) &&
    (government.reopensAt ?? -Infinity)<=now,'機能する政府と議事の開催地');
  if (spec.regimes) require(spec.regimes.includes(nation.regime),'制度を維持する政体');
  if (motion.year) require(now>=Date.UTC(motion.year,0,1),motion.year+'年以降');
  if (motion.war) require(nationalWar(world,actor),'継続中の対外戦争');
  if (motion.seat) require(government.seat===motion.seat,'政府所在地 '+world.military.provinces.get(motion.seat).name);
  if (motion.owns) for (const id of motion.owns) require(councilTerritory(world,actor,id),(world.military.provinces.get(id)?.name ?? id)+'の実効支配');
  if (motion.requires) for (const id of motion.requires) require(records[id],spec.motions.get(id).name+'の承認');
  if (motion.after) {
    const [event,choice]=motion.after;
    require(world.history.events[event]?.choice===choice,motion.evidence);
  }
  if (motion.group) require(!Object.keys(records).some(id=>id!==motion.id && spec.motions.get(id).group===motion.group),'同じ争点で別の議案を承認していないこと');
  if (spec.assent) require(government.legitimacy>=spec.assent,'裁可に必要な正統性 '+spec.assent+'以上');
  require(attending>=Math.ceil(total*.60),'開会定足数');
  require(yes>=required,councilVoteRules[rule]+'の議決');
  const effect=councilEffectQuote(world,actor,motion.effect);
  const cost=motion.cost+effect.cost;
  const error=records[motion.id] ? '施行済みの議決です。' : conditions.find(row=>!row.met)?.text;
  return { name:motion.name,description:motion.text,conditions,delegates:debates,yes,required,total,rule:councilVoteRules[rule],
    cost,existingEffect:effect.existing,error:(error && !records[motion.id] ? error+'が必要です。' : error) ||
      councilEffectAccess(world,actor,motion.effect,order.managed===true,effect.cost) || effect.error ||
      (nationalAccount(world,actor).treasury<cost ? '事務費を国庫から支出できません。' : '') };
}

export function commandNationalCouncil(world, actor, order) {
  const quote=quoteNationalCouncil(world,actor,order);
  if (quote.error) return quote;
  const motion=world.nationalCouncilRules.get(actor).motions.get(order.action);
  const result=quote.existingEffect ? { title:'既存の協定を批准' } : motion.effect ? executeWorldOrder(world,actor,motion.effect) : null;
  if (result?.error) return result;
  const country=world.nations.states[actor];
  nationalAccount(world,actor).treasury-=motion.cost;
  country.transfers.reformExpense=(country.transfers.reformExpense ?? 0)+motion.cost;
  world.economy.revision++;
  const ledger=world.nationalCouncilMinutes ??= {};
  const records=ledger[actor] ??= {};
  records[motion.id]={ at:world.time.timestamp,yes:quote.yes,required:quote.required,total:quote.total,cost:quote.cost };
  return recordRealmResolution(world,[actor,...(motion.effect?.target ? [motion.effect.target] : [])],motion.name,
    quote.yes+'／'+quote.total+'票。'+(result?.title ? result.title+'。' : '')+motion.text);
}

export function nationalCouncilView(world, actor) {
  const spec=world.nationalCouncilRules?.get(actor);
  if (!spec) return null;
  const adopted=world.nationalCouncilMinutes?.[actor] ?? {};
  return { heading:spec.heading, description:spec.description,
    blocs:spec.blocs.map(row=>({ name:row.name,seats:row.seats,present:!row.province || councilTerritory(world,actor,row.province) })),
    rule:councilVoteRules[spec.reform && adopted[spec.reform] ? spec.reformedRule : spec.rule],
    adopted:Object.entries(adopted).map(([id,row])=>({ ...row,name:spec.motions.get(id).name })),
    actions:[...spec.motions.values()].filter(row=>!adopted[row.id]).map(row=>({ action:row.id,name:row.name })) };
}

export function planNationalCouncils(world, actor, plan) {
  const motions=world.nationalCouncilRules?.get(actor)?.motions;
  if (!motions || !aiControls(world,actor,'politics') || plan.crises.bankruptcy>=80) return;
  const state=world.nations.states[actor];
  const historical=world.strategy.mode==='historical';
  const managed=world.governance.mode==='partial' && world.governance.actor===actor;
  const matches=[...motions.values()].filter(row=>!councilMotionEnacted(world,actor,row.id) && (!historical || !row.alternate))
    .map(row=>({ order:{ type:'realm-politics',council:'national',action:row.id,managed },row,
      score:10+(row.priority==='defense' ? Math.max(plan.crises.capital,plan.crises.supply)*.25 : row.priority==='finance' ? plan.crises.bankruptcy*.25 : 6) +
        (row.after ? 7 : 0) + (row.effect?.target ? (bilateral(world,actor,row.effect.target)?.opinion ?? 0)*.16 : 0) }));
  const ranked=matches.sort((a,b)=>b.score-a.score || a.row.id.localeCompare(b.row.id));
  for (const { row,order,score } of ranked) {
    const quote=quoteNationalCouncil(world,actor,order);
    if (quote.error || state.account.treasury<Math.max(12000,(state.budget?.spending ?? 0)*16)+quote.cost) continue;
    issueAiOrder(world,actor,order,{ goal:row.name,cost:quote.cost,score,reason:'開会・実効支配・票数と、通常歳出を維持できる国庫を確認。' });
    break;
  }
}

export function restoreNationalCouncils(world, saved) {
  if (saved===undefined) return;
  const object=row=>row && typeof row==='object' && !Array.isArray(row);
  if (!object(saved) || Object.entries(saved).some(([actor,records])=>!object(records) ||
      Object.entries(records).some(([id,row])=>{
        const spec=world.nationalCouncilRules?.get(actor);
        return !spec?.motions.has(id) || !object(row) || ![row.at,row.yes,row.total,row.required,row.cost].every(Number.isSafeInteger) ||
          row.at<Date.parse(world.definitions.scenario.start) || row.at>world.time.timestamp ||
          row.total!==spec.blocs.reduce((sum,bloc)=>sum+bloc.seats,0) || row.required<1 ||
          row.yes<row.required || row.yes>row.total || row.cost<spec.motions.get(id).cost;
      }))) throw Error('国別評議会の議事録が無効です。');
  world.nationalCouncilMinutes=saved;
}
