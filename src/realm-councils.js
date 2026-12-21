import { aiControls, issueAiOrder } from './governance.js';
import { commandWestminster, enforceWestminsterSupply, hasWestminster, proposedWestminsterMotion, quoteWestminster, westminsterElection, westminsterView } from './westminster.js';
import { commandImperialMeasure, imperialElection, imperialView, proposedImperialMeasure, quoteImperialMeasure } from './imperial-diet.js';
import { commandHabsburgDiet, habsburgView, proposedHabsburgMotion, quoteHabsburgDiet } from './habsburg-diets.js';
import { realmDay } from './realm-ledger.js';
import { commandNationalCouncil, nationalCouncilView, quoteNationalCouncil } from './national-councils.js';

export function realmCouncilView(world, actor) {
  if (!world.governance?.shared || !world.institutionRules?.realms) return {};
  return {
    ...(hasWestminster(world,actor) ? { westminster:westminsterView(world) } : {}),
    ...(['hre','at','pr','gb'].includes(actor) ? { imperial:imperialView(world,actor) } : {}),
    ...(actor==='at' ? { habsburg:habsburgView(world) } : {}),
    ...(world.nationalCouncilRules?.has(actor) ? { national:nationalCouncilView(world,actor) } : {}),
  };
}

export function quoteRealmCouncil(world, actor, order) {
  if (!world.governance?.shared || !world.institutionRules?.realms) return { error:'全期間キャンペーンの固有制度です。' };
  if (order.council==='westminster') return quoteWestminster(world,actor,order.action);
  if (order.council==='imperial') return quoteImperialMeasure(world,actor,order);
  if (order.council==='habsburg') return quoteHabsburgDiet(world,actor,order);
  if (order.council==='national') return quoteNationalCouncil(world,actor,order);
  return { error:'制度と議案を選んでください。' };
}

export function commandRealmCouncil(world, actor, order) {
  const quote=quoteRealmCouncil(world,actor,order);
  if (quote.error) return quote;
  if (order.council==='westminster') return commandWestminster(world,actor,order.action);
  if (order.council==='imperial') return commandImperialMeasure(world,actor,order);
  if (order.council==='national') return commandNationalCouncil(world,actor,order);
  return commandHabsburgDiet(world,actor,order);
}

export function advanceRealmCouncils(world) {
  if (!world.governance?.shared || !world.institutionRules?.realms || world.time.ended) return;
  westminsterElection(world);
  enforceWestminsterSupply(world);
  imperialElection(world);
  const opening=Date.parse(world.definitions.scenario.start);
  if ((world.time.timestamp-opening) % (28*realmDay)!==0) return;
  for (const actor of ['gb','at','pr']) {
    if (!aiControls(world,actor,'politics')) continue;
    if (actor==='gb') {
      const action=proposedWestminsterMotion(world);
      if (action) issueAiOrder(world,actor,{ type:'realm-politics',council:'westminster',action },
        { goal:'議会から戦時の財政権限を確保',reason:'国庫と戦局を審査し、両院で可決できる議案を選んだ。' });
    } else {
      const imperial=proposedImperialMeasure(world,actor);
      if (imperial) issueAiOrder(world,actor,{ type:'realm-politics',council:'imperial',...imperial },
        { goal:'帝国の防衛と諸邦の協調',reason:'帝国権威と三会の議決を確認した。' });
      if (actor==='at') {
        const motion=proposedHabsburgMotion(world);
        if (motion) issueAiOrder(world,actor,{ type:'realm-politics',council:'habsburg',...motion },
          { goal:'世襲領の財政と地方統治',reason:'対外戦争・財政と地方の同意を調べた。' });
      }
    }
  }
}
