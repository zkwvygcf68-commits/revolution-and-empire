import { quoteCabinetPolicy } from './cabinet-policy.js';
import { nationalPlan, strategicReserve } from './national-ai.js';
import { nationalProgramme } from './national-programmes.js';
import { aiControls, issueAiOrder } from './governance.js';
import { withNationalContext } from './national-contexts.js';
import { hasBarracks, quoteNationalConstruction } from './construction.js';
import { previewFormation } from './formation.js';
import { fiscalReformEligible, quoteWorldOrder } from './world-orders.js';
import { nationalWar } from './nations.js';
import { bilateral } from './relations.js';
import { quoteInstitutionLaw } from './institutions.js';

function planDevelopmentWorks(world, id, plan, sites, agenda) {
  const nation = world.nations.states[id];
  const { budget, account } = nation;
  const queue = world.nationalContexts[id]?.construction.current;
  if (!queue || !budget || nation.credit < 30) return;
  const building = [...queue.values()].filter(row => row.remaining > 0);
  const reserve = strategicReserve(world, id, budget.spending, 28);
  const distressed = plan.crises.food >= 45 || plan.rebuilt;
  const defensive = plan.crises.supply >= 36 || plan.crises.capital >= 44;
  const preparation = world.relations.nationalAi?.decisions[id]?.preparation;
  const programme = [...new Set([...(distressed ? ['farm'] : []), ...(defensive || preparation ? ['warehouse', 'road'] : []),
    ...(!distressed && !defensive ? agenda?.works ?? [] : []), ...plan.policy.construction])];
  if (building.some(row => row.remaining && row.status === '待機中') && building.length >= 2) return;
  const rank = (projectType, provinceId, crossing) => {
    const entry = world.nations.provinces[provinceId];
    const atBorder = world.military.neighbors.get(provinceId).some(edge =>
      edge.kind === 'land' && world.military.territory.get(edge.to).ownerId !== id);
    const staging = preparation && (projectType === 'warehouse' && provinceId === preparation ||
      projectType === 'road' && [provinceId, crossing].includes(preparation));
    const plannedDistrict = !distressed && !defensive && agenda?.works.includes(projectType) && agenda.regions.includes(provinceId);
    return (programme.length - programme.indexOf(projectType)) * 11 + (staging && !distressed ? 47 : 0) + (plannedDistrict ? 12 : 0) +
      (atBorder && ['warehouse', 'road', 'barracks'].includes(projectType) ? 8 : 0) +
      (entry?.agriculture && projectType === 'farm' ? entry.agriculture * 4 : 0);
  };
  const candidates = withNationalContext(world, id, () => programme.flatMap(projectType => sites.flatMap(area => {
    const edges = projectType === 'road' ? world.military.neighbors.get(area.id).filter(edge =>
      edge.kind === 'land' && world.military.territory.get(edge.to).ownerId === id && area.id < edge.to) : [null];
    return edges.map(edge => {
      const order = { type: 'build', provinceId: area.id, projectType, ...(edge ? { destinationId: edge.to, currentQuality: edge.road } : {}) };
      const quote = quoteNationalConstruction(world, id, order);
      return { order, quote, score: rank(projectType, area.id, edge?.to) - (quote.cost ?? 0) / Math.max(3500, budget.tax * 8) };
    });
  })));
  candidates.sort((a, b) => b.score - a.score);
  for (const mode of ['construction', 'investment']) {
    if (!aiControls(world, id, mode) || building.filter(row => Boolean(row.private) === (mode === 'investment')).length >= 1) continue;
    const investor = mode === 'investment';
    for (const { order, quote, score } of candidates) {
      const price = investor ? withNationalContext(world, id, () => quoteNationalConstruction(world, id, order, true)) : quote;
      if (price.error || (!distressed && !defensive && (price.goods?.materials ?? 0) > account.materials * 2) ||
          (!investor && account.treasury < price.cost + reserve)) continue;
      const result = issueAiOrder(world, id, { ...order, type: investor ? 'invest' : 'build' }, {
        goal: distressed ? '食料生産と地域経済の再建' : defensive || preparation ? '補給拠点と輸送路の整備' :
          agenda?.works.includes(order.projectType) ? agenda.name : '年間の産業投資計画',
        choices: candidates.filter(row => !row.quote.error).slice(0, 4).map(row => ({ action: row.quote.name, score: Math.round(row.score) })),
        score: Math.round(score), reason: '施設の用途、着工費、備蓄資材と運転資金を比較した。',
      });
      if (!result.error) break;
    }
  }
}

function adjustNationalForces(world, id, plan, sites) {
  const nation = world.nations.states[id];
  const jobs = world.nationalContexts[id]?.formation.jobs;
  if (!jobs || !aiControls(world, id, 'army') || [...jobs.values()].some(row => row.completedAt === null)) return;
  const threatened = nationalWar(world, id) || plan.civil || plan.crises.isolation >= 58 ||
    plan.crises.capital >= 50 || plan.crises.buildup >= 37;
  const field = world.land?.strategy.countries[id];
  const desired = field?.atWar ? Math.max(field.target, field.reserveTarget + field.fronts.reduce((sum, row) => sum + row.allocation, 0)) :
    plan.policy.armyTarget * (threatened ? 1.35 : 1);
  if (plan.crises.food >= 58 || plan.crises.bankruptcy >= 70 || plan.crises.supply >= 55 ||
      nation.soldiers >= desired * .86 || nation.credit < 37 ||
      nation.account.treasury < strategicReserve(world, id, nation.budget.spending, 24) * .7 ||
      !threatened && !['balance', 'expansion'].includes(plan.goal)) return;
  const site = withNationalContext(world, id, () => sites.find(area => hasBarracks(world, area.id)));
  if (!site) return;
  const amount = Math.max(1200, Math.min(2400, Math.floor((desired - nation.soldiers) / 100) * 100));
  const reserve = world.land?.strategy.reserves[id] ?? 0;
  const recruitment = reserve >= amount ? 'reserve' :
    field?.atWar && nation.soldiers < desired * .53 && nation.government.legitimacy >= 52 && plan.crises.revolution < 55 ?
      'emergency' : 'volunteer';
  const order = { type: 'raise', amount, provinceId: site.id, recruitment,
    ...(recruitment === 'emergency' ? { template: 'reserve' } : {}) };
  const quote = withNationalContext(world, id, () => previewFormation(world, { ...order, action: 'raise' }));
  if (quote.error || quote.cashCost > nation.account.treasury) return;
  issueAiOrder(world, id, order, { goal: threatened ? '脅威に応じた防衛軍の再建' : '年間の防衛兵力を確保',
    military: { target: Math.round(desired), actual: nation.soldiers, supply: plan.crises.supply },
    reason: '防衛戦力の不足を、現有の兵舎・兵站・財政で補える。' });
}

function planContingencies(world, id, plan, map) {
  const nation = world.nations.states[id];
  if (aiControls(world, id, 'politics') && plan.crises.colony >= 63) {
    const unrest = map.colonial[id].filter(row => row.unrest >= 77).sort((a, b) => b.unrest - a.unrest)[0];
    if (unrest) {
      const colony = world.colonies[unrest.key];
      const action = colony.bondage && plan.traits.reform >= .56 && nation.account.treasury >= 9500 ? 'abolish' :
        colony.local?.market === 'monopoly' && colony.local.price >= 128 ? 'market' :
        colony.autonomy < 75 ? 'autonomy' : '';
      if (action) issueAiOrder(world, id, { type: 'colonial-policy', action, colonyId: unrest.key },
        { goal: '植民地の反乱を予防し、通商を維持', reason: '植民地の不満と現地統治費を比較し、移行政策を選択。' });
    }
  }
  if (aiControls(world, id, 'budget') && (plan.crises.food >= 50 || plan.rebuilt)) {
    const target = Object.entries(map.geography[id]).filter(([candidate]) => {
      const partner = world.nations.states[candidate];
      const tie = bilateral(world, id, candidate);
      const sponsor = nationalPlan(world, candidate);
      const friendly = tie?.alliance || tie?.guarantees?.includes(candidate) || (tie?.opinion ?? -1) >= 24;
      const stabiliseBorder = (tie?.opinion ?? -1) >= 0 && sponsor?.traits.balance >= .58 &&
        plan.crises.food >= 58 && (sponsor?.crises.food ?? 100) < 29;
      return !tie?.war && (friendly || stabiliseBorder) && aiControls(world, candidate, 'budget') && partner.government.seat;
    }).map(([candidate]) => candidate).find(donor =>
      Number.isFinite(quoteWorldOrder(world, donor, { type: 'grain-aid', target: id })));
    if (target) issueAiOrder(world, target, { type: 'grain-aid', target: id },
      { goal: '友好国の食料危機と戦後復旧を支援', reason: '通行可能な交易路と国内用備蓄を確保した上で穀物を供与。' });
  }
}

function planCabinet(world, id, plan) {
  if (!world.programmeRules[id] || !aiControls(world, id, 'politics')) return;
  const nation = world.nations.states[id];
  const crises = plan.crises;
  const limited = plan.goal === 'survival' || crises.bankruptcy >= 35;
  const coastal = ['gb', 'es', 'pt', 'nl'].includes(id);
  const decisions = [
    { axis: 'investment', choice: 'relief', score: crises.food + crises.revolution * .35, reason: '穀物不足と生活水準の低下を抑える' },
    { axis: 'readiness', choice: 'reserve', score: limited ? crises.bankruptcy + 16 : 0, reason: '軍備と備蓄の経常費を圧縮して資金繰りを確保する' },
    { axis: 'readiness', choice: 'prepare', score: limited ? 0 : crises.capital + crises.supply * .45, reason: '首都防衛に必要な装備と備蓄を確保する' },
    { axis: 'services', choice: 'sea', score: coastal && !limited ? crises.blockade + 12 : 0, reason: '輸入港と船団を維持する' },
    { axis: 'administration', choice: 'local', score: crises.revolution - crises.bankruptcy * .6, reason: '地方の不満を抑え、政府への協力を取りつける' },
    { axis: 'investment', choice: 'works', score: !limited && nation.budget.net > 0 && crises.food < 16 &&
      crises.revolution < 25 && plan.goal === 'industry' ? 39 : 0, reason: '歳入の余裕を教育と公共工事へ配分する' },
  ].filter(row => row.score >= (nation.cabinetPolicies?.[row.axis]?.choice ? 55 : 35))
    .sort((a, b) => b.score - a.score);
  for (const { axis, choice, score, reason } of decisions) {
    let emergency = false;
    let estimate = quoteCabinetPolicy(world, id, axis, choice, true);
    if (estimate.error && score >= 65 && ['reserve','relief','local'].includes(choice)) {
      emergency = true;
      estimate = quoteCabinetPolicy(world, id, axis, choice, true, true);
    }
    const operatingReserve = Math.max(1, nation.budget.spending) * (emergency ? 4 : 18);
    if (estimate.error || nation.account.treasury < estimate.requiredCash + operatingReserve) continue;
    const result = issueAiOrder(world, id, { type: 'cabinet-policy', axis, choice, emergency },
      { goal: plan.goal, score: Math.round(score), cost: estimate.requiredCash, reason,
        choices: decisions.map(row => ({ action: row.choice, score: Math.round(row.score) })) });
    if (!result.error) return;
  }
}

export function runNationalPolicies(world, map, elapsed) {
  for (const id of Object.keys(map.strength)) {
    const plan = nationalPlan(world, id);
    const nation = world.nations.states[id];
    if (!plan || !nation.government.seat || !nation.budget || !world.nationalContexts[id]) continue;
    planContingencies(world, id, plan, map);
    if (elapsed % 28 !== 0) continue;
    planCabinet(world, id, plan);
    const agenda = nationalProgramme(world, id);
    const sites = world.territory.filter(area => area.ownerId === id && area.controllerId === id);
    if (aiControls(world, id, 'tax') && (nation.budget.net <= 0 || plan.goal === 'survival') &&
        fiscalReformEligible(world, id)) issueAiOrder(world, id, { type: 'fiscal-reform' },
      { goal: '再建期間に安定した徴税を回復', reason: '徴税能力を回復できる正統性と政府所在地を確認。' });
    if (aiControls(world, id, 'politics') && (plan.traits.reform >= .56 || plan.rebuilt || agenda?.law) && nation.credit >= 30) {
      const priority = plan.crises.revolution >= 44 || nation.budget.life < 66 ? 'land-tenure' :
        plan.crises.bankruptcy >= 40 ? 'equal-tax' :
          ['constitutional', 'directory', 'republic'].includes(nation.regime) ? 'franchise' : null;
      const urgent = plan.crises.revolution >= 44 || plan.crises.bankruptcy >= 40 || nation.budget.life < 66;
      const law = withNationalContext(world, id, () => [!urgent && agenda?.law, priority]
        .find(key => key && !world.institutions[id].laws[key] && !quoteInstitutionLaw(world, id, key).error));
      if (law) {
        issueAiOrder(world, id, { type: 'institution', action: 'enact', law }, {
          goal: !urgent && agenda?.law === law ? agenda.name : '社会階層の要求に応じた改革',
          reason: '議会の支持と施行費を確認して法案を選択。',
        });
      }
    }
    planDevelopmentWorks(world, id, plan, sites, agenda);
    adjustNationalForces(world, id, plan, sites);
  }
}
