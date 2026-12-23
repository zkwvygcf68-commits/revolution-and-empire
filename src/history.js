import { applyHistoricalStatute, historicalStatuteBlock } from './statutes.js';
import { countryIdentity } from './country-identity.js';
import { applyProgrammeAction, programmeAuthority, programmeChoiceScore, programmeConditions, programmeManualBlock, quoteProgrammeAction } from './national-programmes.js';
import { peopleCanServe, quoteHistoricalExecutive, appointHistoricalExecutive, syncPersonalGovernment } from './people.js';
import { advanceBonaparteCareer, commissionBonaparteCommand, napoleonPoliticalBasis, newNapoleonCareer } from './political-career.js';
import { collectHistoryEvidence } from './history-evidence.js';
import { aiControls, issueAiOrder } from './governance.js';
import { withNationalContext } from './national-contexts.js';
import { notifyCampaign } from './quality.js';
import { developmentExpense, supportDevelopment } from './development.js';
import { HOUR_MS } from './world.js';
import { executeWorldOrder } from './world-orders.js';
import { applyPoliticalUnrest } from './society.js';
import { transitionNationalPolitics } from './politics.js';
import { nationalAccount, nationalWar } from './nations.js';
import { availableWarAims, bilateral, warDeclarationBlock, worldCountryName, worldDecision } from './relations.js';

const historicalDay = 24 * HOUR_MS;
const historyLimit = value => Math.max(0, Math.min(100, value));

export function setupHistory(world, definitions) {
  if (new Set(definitions.map(row => row.id)).size !== definitions.length) throw Error('歴史イベントIDが重複しています。');
  world.historyRules = definitions.map(row => ({ ...row, start: Date.parse(row.from), end: Date.parse(row.until) }));
  world.history = { events: {}, wars: {}, people: {}, day: Math.floor(world.time.timestamp / historicalDay) };
}

function historyFacts(world, id) {
  const nation = world.nations.states[id];
  const account = nationalAccount(world, id);
  const player = id === world.military.playerCountryId;
  const local = world.nationalContexts?.[id];
  const politics = local?.politics ?? (player ? world.politics : null);
  const society = local?.society ?? (player ? world.society : null);
  const legitimacy = politics?.legitimacy ?? nation.government.legitimacy;
  const unrest = society ? Math.max(...[...society.regions.values()].map(row => row.previousUnrest)) :
    27 + Math.max(0, nation.market.food - 100) * .7 + Math.max(0, 45 - nation.credit) * .6;
  const war = nationalWar(world, id);
  const government = nation.government;
  const effective = Boolean(government.seat && government.capital && historyControls(world, id, government.seat) &&
    historyControls(world, id, government.capital) && government.administration >= .68);
  const career = id === 'fr' && peopleCanServe(world, 'napoleon', id) ? napoleonPoliticalBasis(world, politics, society) : null;
  const instability = Math.max(0, unrest - 35) + Math.max(0, 74 - legitimacy) * .8 + (war ? 12 : 0) +
    (nation.government.lostAt === null ? 0 : 25);
  return { regime: nation.regime, legitimacy, war, instability, credit: nation.credit, id, capitalLost: nation.government.lostAt !== null,
    fatigue: nation.fatigue, losses: world.military.nationalCasualties.get(id) ?? 0, seat: nation.government.seat,
    debtPerWorker: nation.debt / Math.max(1, account.civilianWorkers), civilWar: Boolean(society?.civilWar),
    career, influence: career?.reputation ?? 0, effective, administration: government.administration, govtStatus: government.status,
    restorationCrisis: nation.government.lostAt !== null || nation.fatigue > 45 || (nation.credit < 28 && legitimacy < 53) };
}

function matchesHistory(world, when, facts) {
  return (!when.notBefore || world.time.timestamp >= Date.parse(when.notBefore)) &&
    programmeConditions(world, facts.id, when) && (!when.regimes || when.regimes.includes(facts.regime)) &&
    (!when.evidence || collectHistoryEvidence(world, facts.id, when.evidence)) &&
    (!when.after || when.after.every(id => world.history.events[id]?.choice)) &&
    (!when.afterChoice || Object.entries(when.afterChoice).every(([id, choices]) => choices.includes(world.history.events[id]?.choice))) &&
    (!when.controls || when.controls.every(id => historyControls(world, facts.id, id))) &&
    (!when.technology || world.development.nations[facts.id].completed[when.technology] !== undefined) &&
    (!when.opinionBelow || Object.entries(when.opinionBelow).every(([id, limit]) => bilateral(world, facts.id, id).opinion <= limit)) &&
    (!when.any || when.any.some(requirements => matchesHistory(world, requirements, facts))) &&
    (when.fatigue === undefined || facts.fatigue >= when.fatigue) &&
    (when.losses === undefined || facts.losses >= when.losses) &&
    (!when.capitalLost || facts.capitalLost) &&
    (when.maxCredit === undefined || facts.credit <= when.maxCredit) &&
    (when.debtPerWorker === undefined || facts.debtPerWorker >= when.debtPerWorker) &&
    (when.instability === undefined || facts.instability >= when.instability) &&
    (when.minCredit === undefined || facts.credit >= when.minCredit) &&
    (when.maxLegitimacy === undefined || facts.legitimacy <= when.maxLegitimacy) &&
    (when.minLegitimacy === undefined || facts.legitimacy >= when.minLegitimacy) &&
    (when.influence === undefined || facts.influence >= when.influence) &&
    (!when.effectiveGovernment || facts.effective) && (!when.war || facts.war) && (!when.civilWar || facts.civilWar) &&
    (!when.restorationCrisis || facts.restorationCrisis);
}

function historyControls(world, country, id) {
  const area = world.military.territory.get(id);
  return area?.ownerId === country && area.controllerId === country;
}

function militaryMandateBlock(world, facts, mandate) {
  const career = facts.career;
  if (!facts.effective) return '首都と政府所在地を実効支配し、行政能力68%以上が必要です。';
  if (facts.civilWar) return '内戦下では軍事政変の準備に必要な統治基盤がありません。';
  if (facts.credit < (mandate === 'consulate' ? 26 : 38) ||
      ['suspension', 'insolvent'].includes(world.nations.states.fr.fiscal?.stage)) return '公債の信用と政府の支払い能力を回復してください。';
  if (!career || career.status === 'exiled' || !career.credibleService || career.peak < 1800 || career.fieldDays < 28) {
    return '1,800人以上の指揮経験、28日の前線勤務、会戦勝利1回か占領2件が必要です。';
  }
  if (mandate === 'consulate' && (career.troops < 1200 || career.militarySupport < 30 || career.legislative < 62 || career.reputation < 14)) {
    return '1,200人以上の現役指揮、軍の支持30、議会の支持62、軍功による名声14が必要です。';
  }
  if (mandate === 'empire') {
    const armed = [...world.military.troops.values()].filter(army => army.countryId === 'fr' && army.morale >= 45)
      .reduce((sum, army) => sum + army.soldiers, 0);
    if (career.officeSince === null || world.time.timestamp - career.officeSince < 365 * historicalDay ||
        armed < 2400 || career.armySupport < 34 || career.legislative < 65 ||
        career.reputation < 18 || career.publicSupport < 37 || facts.legitimacy < 56 || facts.administration < .80) {
      return '統領政府の存続1年、正統性56、行政80%、軍の支持34、議会65、市民37、名声18と戦闘可能な陸軍2,400人が必要です。';
    }
  }
  return '';
}

function eligibleHistoryRivals(world, country, rivals) {
  return rivals.filter(target => world.nations.states[target]?.government.seat && !warDeclarationBlock(world, country, { target }));
}

function mandateOperationInProgress(world, facts) {
  const career = facts.career;
  if (!career || career.status !== 'commanding' || career.troops < 1200 || !facts.war || facts.civilWar || facts.credit < 26 ||
      ['insolvent','suspension'].includes(world.nations.states.fr.fiscal?.stage)) return false;
  const army = [...world.military.troops.values()].find(row => row.countryId === 'fr' && row.generalId === 'napoleon' && row.soldiers > 0);
  return Boolean(army && (army.battleId || Object.values(world.land.orders).some(row =>
    ['offensive','siege'].includes(row.kind) && ['staging','marching'].includes(row.status) && row.armyIds.includes(army.id))));
}

function historyOpponents(world, country, choice) {
  const eligible = eligibleHistoryRivals(world, country, choice.rivals);
  if (!choice.strainedRivals) return eligible;
  const evidence = collectHistoryEvidence(world, country, choice.when.evidence);
  return eligible.filter(id => evidence?.rivals.includes(id));
}

function historyChoiceBlock(world, country, choice, facts, action = quoteProgrammeAction(world, country, choice.action)) {
  if (choice.law) {
    const blocked = historicalStatuteBlock(world, country, choice.law);
    if (blocked) return blocked;
  }
  if (choice.when && !matchesHistory(world, choice.when, facts)) return choice.requirement ?? 'この選択肢に必要な制度や条件を満たしていません。';
  if (action.error) return action.error;
  if ((choice.cost ?? 0) + action.cost > nationalAccount(world, country).treasury) return '決定に必要な国庫資金が不足しています。';
  if (choice.capital && !historyControls(world, country, choice.capital)) return '移転先を自国が支配している必要があります。';
  if (choice.commission && !peopleCanServe(world, 'napoleon', country)) return 'ナポレオンは現在の条件では登用できません。';
  if (choice.commission && ![...world.military.troops.values()].some(army => army.countryId === country && army.soldiers >= 700)) {
    return '野戦の指揮権を与える現役軍が必要です。';
  }
  if (choice.effectiveGovernment && !facts.effective) return '政府と首都の実効支配が必要です。';
  if (choice.executive && (!facts.effective || facts.civilWar ||
      withNationalContext(world, country, () => quoteHistoricalExecutive(world, country, choice.executive)).error)) {
    return '文民首班には実効支配、本人の影響力、人脈と議会・閣僚の支持が必要です。';
  }
  if (choice.rivals && (!facts.effective || !historyOpponents(world, country, choice).length)) {
    return '実効支配のある政府と、同盟・停戦に反しない宣戦相手が必要です。';
  }
  if (choice.mandate) return militaryMandateBlock(world, facts, choice.mandate);
  return '';
}

function historyDecisionBlock(world, definition, state, facts) {
  if (world.time.ended || world.time.timestamp < definition.start || world.time.timestamp > state.expires ||
      world.time.timestamp > definition.end || !facts.seat) return '判断期限が過ぎたか、政府所在地を失いました。';
  return matchesHistory(world, definition.when, facts) ? '' : '政体・戦況・財政が変化し、このイベントの条件を満たしていません。';
}

function rankHistoricalChoices(world, definition, facts) {
  const mode = world.strategy.mode;
  const score = choice => choice[mode] + programmeChoiceScore(world, definition.country, choice, facts) + (choice.rivals ? (facts.credit - 60) / 18 - facts.instability / 35 : 0) +
    (choice.regime === 'directory' && facts.regime === 'terror' ? 2 : 0) +
    (mode === 'adaptive' ? (choice.cost ? -Math.min(5, 2 * choice.cost / Math.max(1, nationalAccount(world, facts.id).treasury)) : 0) +
      (choice.capital && facts.capitalLost ? 5 : 0) + (choice.credit && facts.credit < 45 ? 3 : 0) : 0);
  return definition.choices.filter(choice => !historyChoiceBlock(world, definition.country, choice, facts))
    .map(choice => ({ choice, score: score(choice) })).sort((a, b) => b.score - a.score);
}

function applyHistoryChoice(world, definition, choice) {
  const { country, title } = definition;
  const player = world.military.playerCountryId;
  const nation = world.nations.states[country];
  const state = world.history.events[definition.id];
  const result = choice.action ? applyProgrammeAction(world, country, choice.action) : null;
  if (result?.error) return result;
  if (choice.action) state.programmeEvidence = { action: choice.action.kind, cost: result.cost,
    target: result.target ?? null, provinces: result.provinces ?? [] };
  const evidence = definition.when.evidence ?? choice.when?.evidence;
  if (evidence) state.causalEvidence = collectHistoryEvidence(world, country, evidence);
  if (choice.executive) state.executiveEvidence = appointHistoricalExecutive(world, country, choice.executive);
  for (const [id, value] of Object.entries(choice.influenceChange ?? {})) {
    const person = world.people.persons[id];
    if (peopleCanServe(world, id, country)) person.influence = historyLimit(person.influence + value);
  }
  if (choice.mandate) {
    const facts = historyFacts(world, country);
    const { career } = facts;
    state.mandateEvidence = { mandate: choice.mandate, effective: facts.effective, governmentRegime: facts.regime,
      administration: facts.administration, credit: facts.credit, legitimacy: facts.legitimacy,
      civilWar: facts.civilWar, fieldDays: career.fieldDays, peak: career.peak, victories: career.victories,
      occupied: Object.keys(career.occupations).length, troops: career.troops, officeSince: career.officeSince,
      militarySupport: career.militarySupport, legislative: career.legislative, reputation: career.reputation,
      publicSupport: career.publicSupport };
  }
  Object.assign(state, { choice: choice.id, resolvedAt: world.time.timestamp });
  if (choice.cost) developmentExpense(world, country, choice.cost);
  for (const [key, points] of Object.entries(choice.study ?? {})) supportDevelopment(world, country, key, points);
  if (choice.law) applyHistoricalStatute(world, country, choice.law, definition.id);
  if (choice.credit) nation.credit = historyLimit(nation.credit + choice.credit);
  if (choice.currency) nation.currency = Math.max(.5, Math.min(1, nation.currency + choice.currency));
  for (const [other, change] of Object.entries(choice.opinion ?? {})) {
    const pair = bilateral(world, country, other);
    pair.opinion = Math.min(80, Math.max(-85, pair.opinion + change));
    world.diplomacy.revision++;
  }
  if (choice.capital) Object.assign(nation.government, { capital: choice.capital, seat: choice.capital,
    status: 'stable', administration: 1, lostAt: null, reopensAt: null, controller: null });
  if (choice.regime) {
    nation.regime = choice.regime;
    if (country === player) transitionNationalPolitics(world, choice.regime);

  }
  if (choice.legitimacy) {
    nation.government.legitimacy = historyLimit(nation.government.legitimacy + choice.legitimacy);
    if (country === player) world.politics.legitimacy = historyLimit(world.politics.legitimacy + choice.legitimacy);
  }
  if (choice.unrest && country === player) applyPoliticalUnrest(world, { title, detail: choice.text, national: choice.unrest });
  else if (choice.unrest) nation.historicalUnrest = Math.max(-12, Math.min(12, (nation.historicalUnrest ?? 0) + choice.unrest));
  if (choice.taxReform) {
    nation.taxReform = choice.taxReform;
    nation.credit = Math.min(100, nation.credit + 8);
  }
  if (choice.commission) {
    const general = world.politics.rules.branches.napoleon;
    world.military.generals.set(general.id, general);
    world.history.people.napoleon = newNapoleonCareer(world.time.timestamp);
    if (country !== player || world.governance?.shared && aiControls(world, country, 'army')) {
      commissionBonaparteCommand(world);
    }
  }
  if (choice.rivals) {
    let conflictId;
    for (const opponent of historyOpponents(world, country, choice)) {
      const preferred = choice.warAims?.[opponent];
      const aim = preferred && availableWarAims(world, country, opponent).find(candidate =>
        candidate.kind === preferred.kind && candidate.provinceId === preferred.provinceId);
      const result = executeWorldOrder(world, country, { type: 'war', target: opponent, conflictId, aim, reason: title + '。' + choice.text });
      if (!result.error) conflictId ??= bilateral(world, country, opponent).war.conflictId;
    }
  }
  if (choice.regime) syncPersonalGovernment(world, country);
  if (definition.text || world.governance?.shared) worldDecision(world, 'historical-choice', [country], title + '。' + choice.name + '。' + choice.text);
  const note = logNationalHistory(world, title, choice.name + '。' + choice.text);
  return result?.territory ? { ...note, territory: result.territory } : note;
}

function logNationalHistory(world, title, detail) {
  const note = { title, detail, timestamp: world.time.timestamp };
  world.strategy.history.unshift(note);
  world.strategy.history.length = Math.min(24, world.strategy.history.length);
  world.strategy.alert++;
  return note;
}

export function advanceHistory(world) {
  if (!world.history) return [];
  const stamp = world.time.timestamp;
  const day = Math.floor(stamp / historicalDay);
  if (day <= world.history.day) return [];
  world.history.day = day;
  advanceBonaparteCareer(world);
  const notes = [];
  for (const definition of world.historyRules) {
    const state = world.history.events[definition.id];
    if (state?.choice || state?.expired || stamp < definition.start || (!state && stamp >= definition.end)) continue;
    if (definition.chronicle) {
      const evidence = collectHistoryEvidence(world, definition.country, definition.when.evidence);
      if (evidence) {
        world.history.events[definition.id] = { country: definition.country, opened: stamp, expires: stamp,
          choice: 'recorded', resolvedAt: stamp, countryName: countryIdentity(world, definition.country).name, causalEvidence: evidence };
        worldDecision(world, 'historical-choice', [definition.country], definition.title + '。' + definition.text);
        notes.push(logNationalHistory(world, definition.title, definition.text));
      }
      continue;
    }
    const facts = historyFacts(world, definition.country);
    const isPlayer = world.military.playerCountryId === definition.country;
    const managed = world.governance?.shared && aiControls(world, definition.country, 'politics');
    if (!state && facts.seat && matchesHistory(world, definition.when, facts)) {
      world.history.events[definition.id] = { country: definition.country, opened: stamp,
        expires: Math.min(definition.end, stamp + (definition.window ?? 14) * historicalDay), choice: null,
        countryName: countryIdentity(world, definition.country).name };
      if (isPlayer && !managed) {
        notifyCampaign(world, 'history', definition.title, '官報または国家方針の「人物・イベント」で決定できます。');
        const deadline = definition.programme ? '判断を見送ると、この機会は期限後に失効します。' : '保留時は14日以内に政府が判断します。';
        notes.push(logNationalHistory(world, definition.title, '国家方針の「人物・イベント」で決定できます。' + deadline));
        continue;
      }
    }
    const pending = world.history.events[definition.id];
    if (definition.programme && pending && isPlayer && !managed) {
      if (stamp >= pending.expires) pending.expired = true;
      continue;
    }
    if (!pending || state && !managed && stamp < pending.expires) continue;
    if (managed && world.governance.pending.some(row => row.proposal.order.event === definition.id && stamp < row.expires)) continue;
    const blocked = historyDecisionBlock(world, definition, pending, facts);
    if (blocked) {
      if (stamp >= pending.expires) pending.expired = true;
      continue;
    }
    let ranked = rankHistoricalChoices(world, definition, facts);
    const waitForMandate = definition.preferMandate && (!isPlayer || managed) && world.strategy.mode === 'historical' &&
      !ranked.some(row => row.choice.mandate) && (stamp < Date.parse(definition.preferMandate) ||
        definition.id === 'brumaire' && stamp < definition.end && mandateOperationInProgress(world, facts));
    if (waitForMandate) {
      pending.expires = Math.min(definition.end, stamp + 14 * historicalDay);
      continue;
    }
    if (managed && isPlayer && world.governance.mode === 'partial' && stamp >= pending.expires) {
      ranked = ranked.filter(({ choice }) => (!choice.regime || !world.governance.approvals.includes('regime')) &&
        (!choice.rivals?.length || !world.governance.approvals.includes('war')));
    }
    if (isPlayer && world.governance.mode === 'partial') {
      ranked = ranked.filter(({ choice }) => {
        const authority = programmeAuthority(world, definition.country, { event: definition.id, choice: choice.id });
        return (!choice.action || authority?.allowed) && (stamp < pending.expires || !world.governance.approvals.includes(authority?.impact));
      });
    }
    const best = ranked[0];
    if (!best) {
      if (stamp >= pending.expires) pending.expired = true;
      continue;
    }
    if (managed) {
      const result = issueAiOrder(world, definition.country, { type: 'history-choice', event: definition.id,
        choice: best.choice.id, regime: best.choice.regime, rivals: best.choice.rivals }, {
        goal: definition.title, cost: (best.choice.cost ?? 0) + (quoteProgrammeAction(world, definition.country, best.choice.action).cost ?? 0), choices: ranked.map(row => ({ action: row.choice.name, score: row.score })),
        reason: best.choice.text, expires: pending.expires,
      });
      if (result.title) notes.push(result);
      else if (result.error && stamp >= pending.expires) pending.expired = true;
    } else notes.push(withNationalContext(world, definition.country, () => applyHistoryChoice(world, definition, best.choice)));
  }
  return notes;
}

export function nationalHistoryView(world) {
  if (!world.history) return [];
  return world.historyRules.flatMap(definition => {
    const state = world.history.events[definition.id];
    if (!state || state.expired || (!state.choice && state.country !== world.military.playerCountryId)) return [];
    const facts = state.choice ? null : historyFacts(world, state.country);
    const status = state.choice ? '' : historyDecisionBlock(world, definition, state, facts);
    return [{ id: definition.id, title: definition.title, chronicle: definition.chronicle, countryId: definition.country,
      manual: definition.country === world.military.playerCountryId && !aiControls(world, definition.country, 'politics'),
      text: state.countryName ?? countryIdentity(world, definition.country, { at: state.opened }).name,
      detail: definition.text, selected: state.choice, choices: definition.choices.map(choice =>
        {
          const action = !state.choice && choice.action ? quoteProgrammeAction(world, state.country, choice.action) : null;
          const reason = status || (!state.choice &&
            (programmeManualBlock(world, state.country, choice.action) || historyChoiceBlock(world, state.country, choice, facts, action ?? undefined))) || '';
          const estimate = action && !action.error ? { cost: action.cost + (choice.cost ?? 0), target: action.target,
            amount: action.amount, provinces: action.provinces, dailyCost: choice.action.kind === 'grain' ? action.authorization : undefined } : undefined;
          return { ...choice, disabled: Boolean(reason), reason, estimate };
        }), opened: state.opened, expires: state.expires }];
  });
}

export function quoteHistoricalOrder(world, actor, order) {
  const definition = world.historyRules.find(row => row.id === order.event && row.country === actor);
  const choice = definition?.choices.find(row => row.id === order.choice);
  if (!choice) return Infinity;
  const quote = quoteProgrammeAction(world, actor, choice.action);
  return (choice.cost ?? 0) + (quote.cost ?? Infinity);
}

export function commandNationalHistory(world, id, choiceId) {
  const actor = world.military.playerCountryId;
  const choice = world.historyRules.find(definition => definition.id === id)?.choices.find(row => row.id === choiceId);
  const blocked = programmeManualBlock(world, actor, choice?.action) ||
    (choice?.rivals && world.governance?.mode === 'partial' && aiControls(world, actor, 'diplomacy') ?
      'この選択肢には直接操作の宣戦権限が必要です。' : '');
  return blocked ? { error: blocked } : orderNationalHistoryChoice(world, actor, { event: id, choice: choiceId });
}

export function orderNationalHistoryChoice(world, actor, order) {
  const state = world.history.events[order.event];
  const definition = world.historyRules.find(row => row.id === order.event);
  const choice = definition?.choices.find(row => row.id === order.choice);
  if (!choice || !state || state.country !== actor || state.choice || state.expired ||
      !world.nations.states[actor].government.seat) return { error: '歴史上の選択肢が失効しています。' };
  const facts = historyFacts(world, actor);
  const error = historyDecisionBlock(world, definition, state, facts) || historyChoiceBlock(world, actor, choice, facts);
  return error ? { error } : withNationalContext(world, actor, () => applyHistoryChoice(world, definition, choice));
}
