import { statuteEffect } from './statutes.js';
import { treatyRecruitmentRoom } from './war-aims.js';
import { regionalDevelopmentEffect } from './technology-rollout.js';
import { addCorps, applyLandRefit, demobilizeLandArmy, initializeLandArmy, landArmyMerge, landArmyMix, landArmySplit, landOrganizationView, landRefitQuote } from './landforces.js';
import { reconcilePopulation, updatePopulationPolitics } from './population.js';
import { HOUR_MS } from './world.js';
import { peopleCanServe } from './people.js';
import { assignGeneral, isPlayerArmy } from './military.js';
import { commitRecruitment, recruitmentFunding } from './economy.js';
import { hasBarracks } from './construction.js';
import { recordSocialDraft } from './society.js';
import { recordFieldActivity } from './operations.js';

const validFormationCount = value => Number.isSafeInteger(value) && value > 0;

export function setupFormation(world, rules) {
  if (['minimumArmySize', 'maximumPerTraining', 'cashPerRecruit', 'equipmentPerRecruit'].some(key => !validFormationCount(rules[key])) ||
      rules.minimumArmySize > rules.maximumPerTraining || !Number.isFinite(rules.trainedMorale) ||
      rules.trainedMorale < 0 || rules.trainedMorale > 100 || ['raise', 'reinforce'].some(kind =>
        ['baseHours', 'hoursPerBlock', 'blockSize'].some(key => !validFormationCount(rules.training?.[kind]?.[key])))) {
    throw new Error('軍編成データの定義が無効です。');
  }
  world.formation = { rules, nextArmy: 1, nextJob: 1, jobs: new Map() };
}

function ownBarracks(world, id) {
  return hasBarracks(world, id) &&
    world.military.territory.get(id)?.controllerId === world.military.playerCountryId;
}

function recruitHours(rules, type, amount) {
  const duration = rules.training[type];
  return duration.baseHours + Math.ceil(amount / duration.blockSize) * duration.hoursPerBlock;
}

function activeReinforcement(world, armyId) {
  return [...world.formation.jobs.values()].some(job => job.armyId === armyId && job.completedAt === null);
}

export function previewFormation(world, command) {
  const { action, armyId, amount } = command;
  const { jobs, rules } = world.formation;
  const { troops, playerCountryId } = world.military;
  const army = troops.get(armyId);
  if (world.time.ended) return { error: 'キャンペーンは終了しています。' };
  if (action !== 'raise') {
    if (!army?.soldiers || army.countryId !== playerCountryId) return { error: '自国軍の部隊を選んでください。' };
    if (army.order || army.battleId || army.embarked) return { error: '部隊が駐留中に実行できます。' };
  }
  if (action === 'assign') {
    const general = world.military.generals.get(command.generalId);
    if (command.generalId !== null && (!general || !peopleCanServe(world, command.generalId, playerCountryId) || general.countryId !== playerCountryId ||
        [...troops.values()].some(other => other.id !== armyId && other.soldiers > 0 && other.generalId === command.generalId))) {
      return { error: 'この将軍は任命できません。' };
    }
    return { action, armyId, generalId: command.generalId };
  }
  if (world.land && ['refit', 'merge', 'demobilize', 'corps'].includes(action)) {
    initializeLandArmy(world, army);
    const controls = id => world.military.territory.get(id)?.controllerId === playerCountryId;
    if (!controls(army.provinceId)) return { error: '自国支配地に駐留してください。' };
    if (action === 'refit') return { action, armyId, ...landRefitQuote(world, army, command.template) };
    if (activeReinforcement(world, armyId)) return { error: '未配属の補充兵がいます。' };
    if (action === 'demobilize') return { action, armyId, amount: army.soldiers };
    const other = troops.get(command.otherArmyId);
    if (!other || !other.soldiers || other.id === armyId || other.countryId !== playerCountryId ||
        other.order || other.battleId || other.embarked || !controls(other.provinceId) || activeReinforcement(world, other.id)) {
      return { error: '編成に加える別の自国軍を選んでください。' };
    }
    initializeLandArmy(world, other);
    if (action === 'merge' && (army.provinceId !== other.provinceId || army.land.template !== other.land.template)) {
      return { error: '同じ編制の軍を同じ地点に集結させると統合できます。' };
    }
    return { action, armyId, otherArmyId: other.id, amount: army.soldiers + other.soldiers };
  }
  if (!validFormationCount(amount)) return { error: '人数は正の整数で指定してください。' };
  if (action === 'split') {
    if (activeReinforcement(world, armyId)) return { error: '未配属の補充兵がいます。' };
    const minimum = rules.minimumArmySize;
    if (amount < minimum || army.soldiers - amount < minimum) {
      return { error: `分割後の両軍に最低 ${minimum} 人が必要です。` };
    }
    return { action, armyId, amount, provinceId: army.provinceId, left: army.soldiers - amount };
  }
  if (action !== 'raise' && action !== 'reinforce') return { error: '編成方法を選んでください。' };
  if (amount > treatyRecruitmentRoom(world, playerCountryId)) return { error: '講和条約の兵力上限に達しています。' };
  const provinceId = action === 'reinforce' ? army.provinceId : command.provinceId;
  if (!ownBarracks(world, provinceId)) {
    return { error: action === 'reinforce' ? '補充する軍を自軍支配下の兵舎へ移動してください。' : '自軍支配下の兵舎を選んでください。' };
  }
  if (action === 'raise' && amount < rules.minimumArmySize) {
    return { error: `新軍には最低 ${rules.minimumArmySize} 人が必要です。` };
  }
  const trainingCap = Math.floor(rules.maximumPerTraining * (1 + statuteEffect(world, playerCountryId, 'recruit')));
  if (amount > trainingCap) {
    return { error: `一度に訓練できる上限は ${trainingCap} 人です。` };
  }
  const recruitment = action === 'raise' && world.land ? (command.recruitment ?? 'volunteer') : 'volunteer';
  if (!['volunteer', 'reserve', 'emergency'].includes(recruitment)) return { error: '動員区分を選んでください。' };
  const nation = world.nations?.states[playerCountryId];
  if (recruitment === 'reserve' && amount > (world.land.strategy.reserves[playerCountryId] ?? 0)) {
    return { error: '利用できる予備役の人数を超えています。' };
  }
  if (recruitment === 'emergency' && (!(world.military.hostilities?.get(playerCountryId)?.size ||
      world.society?.civilWar) || nation.government.legitimacy < 40)) {
    return { error: '緊急動員には戦争または内戦と正統性40以上が必要です。' };
  }
  if (action === 'reinforce') {
    if (activeReinforcement(world, armyId)) return { error: 'この軍の補充は手配済みです。' };
    if (amount > army.authorizedStrength - army.soldiers) {
      return { error: `補充できるのは不足分の ${army.authorizedStrength - army.soldiers} 人までです。` };
    }
  }
  if ([...jobs.values()].some(job => job.provinceId === provinceId && job.remaining > 0)) {
    return { error: 'この兵舎では別の訓練が進行中です。' };
  }
  const template = world.land ? (action === 'reinforce' ? army.land?.template : command.template ?? 'line') : null;
  if (world.land && (!template || !Object.hasOwn(world.landRules.templates, template))) return { error: '兵種編制を選んでください。' };
  const mobilization = recruitment === 'reserve' ? .52 : recruitment === 'emergency' ? .72 : 1;
  const hours = recruitHours(rules, action, amount) * mobilization *
    (1 - regionalDevelopmentEffect(world, playerCountryId, provinceId, 'training')) *
    (1 + statuteEffect(world, playerCountryId, 'training')) *
    (world.land ? ({ siege: 1.45, guard: 1.5, mobile: 1.35, reserve: .78 }[template] ?? 1) : 1);
  const duration = Math.ceil(hours);
  if (world.time.timestamp + hours * HOUR_MS > world.end) {
    return { error: 'キャンペーン終了までに訓練が完了しません。' };
  }
  return { action, armyId: action === 'reinforce' ? armyId : null, provinceId, amount, hours: duration, template, recruitment,
    ...recruitmentFunding(world, amount, { ...rules, cashPerRecruit: recruitment === 'reserve' ?
      Math.ceil(rules.cashPerRecruit * .75) : rules.cashPerRecruit }) };
}

function createPlayerArmy(world, { provinceId, amount, morale, detached, template }) {
  const serial = world.formation.nextArmy++;
  const army = {
    id: `formed-${world.governance?.shared ? world.military.playerCountryId + '-' : ''}${serial}`, name: `第${serial}${detached ? '別働軍' : '新編軍'}`,
    countryId: world.military.playerCountryId, provinceId, soldiers: amount, authorizedStrength: amount,
    morale, generalId: null, order: null, battleId: null, lastBattleId: null, lastEvent: '編成が完了しました。',
  };
  initializeLandArmy(world, army, template);
  world.military.troops.set(army.id, army);
  return army;
}

export function issueFormation(world, command) {
  const plan = previewFormation(world, command);
  if (plan.error) return plan;
  const { action, amount, provinceId, armyId } = plan;
  const troops = world.military.troops;
  if (action === 'assign') {
    const result = assignGeneral(world, armyId, plan.generalId);
    return result.error ? result : { title: plan.generalId ? '将軍を任命しました。' : '将軍の任命を解除しました。' };
  }
  if (action === 'refit') {
    applyLandRefit(world, troops.get(armyId), plan);
    return { title: '編制を変更しました。' };
  }
  if (action === 'merge') {
    landArmyMerge(world, troops.get(armyId), troops.get(plan.otherArmyId));
    return { title: '両軍を統合しました。' };
  }
  if (action === 'demobilize') {
    demobilizeLandArmy(world, troops.get(armyId));
    reconcilePopulation(world, world.military.playerCountryId);
    updatePopulationPolitics(world);
    return { title: '兵員を復員させました。' };
  }
  if (action === 'corps') {
    const corps = addCorps(world, world.military.playerCountryId, [troops.get(armyId), troops.get(plan.otherArmyId)]);
    return { title: corps.name + 'を編成しました。' };
  }
  if (action === 'split') {
    const army = troops.get(armyId);
    const detached = createPlayerArmy(world, { provinceId, amount, morale: army.morale, detached: true });
    landArmySplit(world, army, detached);
    army.soldiers -= amount;
    army.authorizedStrength -= amount;
    army.lastEvent = `${detached.name}を分離しました。`;
    return { title: `${detached.name}を編成しました。`, newArmyId: detached.id };
  }
  commitRecruitment(world, amount, plan);
  if (world.land && action === 'raise') {
    const country = world.military.playerCountryId;
    if (plan.recruitment === 'reserve') world.land.strategy.reserves[country] -= amount;
    recordFieldActivity(world, country, 'mobilized:' + plan.recruitment, amount);
  }
  recordSocialDraft(world, amount, { voluntary: plan.recruitment !== 'emergency' });
  const job = { ...plan, id: world.formation.nextJob++, remaining: plan.hours, completedAt: null, result: '' };
  world.formation.jobs.set(job.id, job);
  return { title: action === 'raise' ? '新軍の訓練を開始しました。' : '補充兵の訓練を開始しました。' };
}

function trainingStatus(world, job) {
  if (job.completedAt !== null) return 'complete';
  if (!ownBarracks(world, job.provinceId)) return 'suspended';
  if (job.remaining > 0) return 'training';
  return 'waiting';
}

export function advanceFormation(world) {
  const { troops } = world.military;
  for (const job of world.formation.jobs.values()) {
    const status = trainingStatus(world, job);
    if (status === 'suspended' || status === 'complete') continue;
    if (job.remaining > 0 && --job.remaining > 0) continue;
    const target = job.armyId && troops.get(job.armyId);
    if (target?.soldiers && (target.order || target.battleId || target.provinceId !== job.provinceId)) continue;
    const morale = world.formation.rules.trainedMorale - (job.recruitment === 'emergency' ? 8 : 0);
    if (target?.soldiers) {
      target.morale = (target.soldiers * target.morale + job.amount * morale) / (target.soldiers + job.amount);
      landArmyMix(world, target, job.amount);
      target.soldiers += job.amount;
      target.lastEvent = `${job.amount.toLocaleString('ja-JP')} 人が補充されました。`;
      job.result = `${target.name}に補充しました。`;
    } else if (target) {
      target.provinceId = job.provinceId;
      target.soldiers = job.amount;
      initializeLandArmy(world, target, job.template);
      target.morale = morale;
      target.generalId = null;
      target.lastEvent = '兵舎で部隊を再編成しました。';
      job.result = `${target.name}を兵舎で再編成しました。`;
    } else {
      const army = createPlayerArmy(world, { provinceId: job.provinceId, amount: job.amount, morale, template: job.template });
      job.result = `${army.name}を編成しました。`;
    }
    job.completedAt = world.time.timestamp;
  }
}

export function formationView(world) {
  const { rules, jobs } = world.formation;
  return {
    minimumArmySize: rules.minimumArmySize, land: landOrganizationView(world),
    barracks: world.construction.sites.filter(id => hasBarracks(world, id)).map(id => ({
      id, name: world.military.provinces.get(id).name, available: ownBarracks(world, id),
    })),
    jobs: [...jobs.values()].reverse().map(job => ({
      ...job, status: trainingStatus(world, job),
      location: world.military.provinces.get(job.provinceId).name,
      targetName: world.military.troops.get(job.armyId)?.name,
    })),
  };
}
