import { countryIdentity } from './country-identity.js';
import { programmeAuthority } from './national-programmes.js';
import { HOUR_MS } from './world.js';
import { executeWorldOrder, quoteWorldOrder } from './world-orders.js';
import { enableNationalContexts, switchWorldActor } from './national-contexts.js';

export const governanceDomains = {
  budget: ['budget-policy', 'budget-plan', 'aid', 'grain-aid'], tax: ['fiscal-reform', 'fiscal-equity'], debt: ['debt-policy', 'fiscal-debt'], construction: ['build'],
  investment: ['invest'], trade: ['trade'], technology: ['strategy-development'],
  politics: ['cabinet-policy', 'constitutional-reform', 'institution', 'realm-politics', 'national-focus', 'social-policy', 'history-choice', 'revolution-accord', 'colonial-policy', 'personal-order'],
  army: ['raise', 'reinforce', 'fiscal-demobilize', 'promotion-order'], operations: ['move', 'field-retreat', 'land-operation'],
  navy: ['yard', 'admiral-order'], navalOperations: ['fleet-mission'],
  diplomacy: ['war', 'join-war', 'peace', 'congress', 'alliance', 'guarantee', 'access', 'dynasty', 'improve', 'statehood', 'dynastic-order', 'non-aggression', 'commercial-agreement', 'containment'],
};
const governanceModes = ['direct', 'partial', 'delegated', 'spectator'];
const highImpact = ['war', 'join-war', 'cession', 'regime', 'borrowing'];
const dayHours = 24 * HOUR_MS;
const orderDomains = Object.fromEntries(Object.entries(governanceDomains).flatMap(([domain, types]) => types.map(type => [type, domain])));
const worldTimelineKinds = new Set(['war', 'peace', 'congress', 'civil-war-start', 'battle', 'naval-battle', 'colonial-independence',
  'historical-choice', 'commercial-agreement', 'revolution', 'bankruptcy', 'constitutional-reform', 'development', 'law', 'election', 'fiscal-recovery', 'debt-accord', 'technology-rollout', 'national-strategy', 'country-identity', 'grain-aid', 'colonial-policy', 'field-operation',
  'state-founded', 'state-dissolved', 'state-restored', 'capital-changed', 'autonomy-granted', 'state-reorganized', 'dynasty-changed', 'ruler-changed', 'regency', 'succession-dispute', 'succession-endorsement',
  'dynastic-marriage', 'person-appointed', 'person-departure', 'military-promotion', 'alliance', 'guarantee', 'border-change', 'cabinet-policy', 'realm-resolution', 'focus-completed', 'non-aggression', 'containment']);

export function initializeGovernance(world, actor) {
  if (!world.nations) return;
  const permissions = Object.fromEntries(Object.entries(governanceDomains).map(([domain, orders]) =>
    [domain, { enabled: false, limit: 30000, orders }]));
  world.governance = { actor, mode: 'direct', shared: false, anchor: actor, permissions, approvals: [...highImpact],
    pending: [], next: 0, decisions: [], timeline: [], highlights: [], totals: {} };
}

export function aiControls(world, country, domain) {
  const governance = world.governance;
  if (!governance) return country !== world.military.playerCountryId;
  if (country !== governance.actor) return true;
  return ['delegated', 'spectator'].includes(governance.mode) ||
    (governance.mode === 'partial' && Boolean(governance.permissions[domain]?.enabled));
}

export function localPresentation(world, actor = world.military.playerCountryId) {
  return !world.governance?.shared || (world.governance.mode !== 'spectator' && world.governance.actor === actor);
}

export function noteWorldTimeline(world, event) {
  const governance = world.governance;
  if (!governance?.shared || !worldTimelineKinds.has(event.kind)) return;
  event.countryNames = Object.fromEntries(event.countries.map(id => [id, countryIdentity(world, id).name]));
  governance.timeline.push(event);
  if (['war', 'peace', 'congress', 'historical-choice', 'revolution', 'colonial-independence', 'state-founded', 'state-dissolved', 'state-restored', 'ruler-changed', 'regency', 'succession-dispute', 'dynastic-marriage'].includes(event.kind)) {
    governance.highlights.push(event);
  }
}

export function recordAiDecision(world, country, domain, proposal, adopted, result) {
  const governance = world.governance;
  if (!governance?.shared) return;
  const nation = world.nations.states[country];
  const { order, goal, choices, reason, cost } = proposal;
  const entry = { id: ++governance.next, at: world.time.timestamp, country, domain, goal, choices,
    action: order.type, adopted, reason: result.error ?? reason,
    constraints: { treasury: nation.account.treasury, projectedCost: Number.isFinite(cost) ? cost : null, credit: Math.round(nation.credit),
      fatigue: Math.round(nation.fatigue), opponents: world.military.hostilities.get(country)?.size ?? 0,
      military: proposal.military ?? null, financial: proposal.financial ?? null, diplomatic: proposal.diplomatic ?? null },
    fallback: adopted === 'accepted' ? null : proposal.fallback ?? '現状を維持し、次の定期評価で再検討。' };
  governance.decisions.push(entry);
  if (governance.decisions.length > 240) governance.decisions.shift();
  const count = governance.totals[domain] ??= { accepted: 0, blocked: 0, pending: 0, rejected: 0 };
  count[adopted]++;
}

function governanceOrderKey(actor, order) {
  return [actor, order.type, order.event, order.choice, order.target, order.warId, order.summit, order.opponent, order.limit, order.action, order.amount, order.person, order.office, order.targetPerson, order.fleetId, order.formation, order.route, order.council, order.district, order.law, order.faction, order.id].join(':');
}

function approvalKind(order) {
  if (order.type === 'realm-politics' && ['austrian-crown','dissolve'].includes(order.action)) return 'regime';
  if (order.type === 'revolution-accord' && order.action === 'independence') return 'cession';
  if (order.type === 'personal-order' && ['abdicate', 'settle'].includes(order.action)) return 'regime';
  if (order.type === 'revolution-accord' && order.regime) return 'regime';
  if (order.type === 'war' || order.type === 'join-war') return order.type;
  if (order.type === 'constitutional-reform' || order.type === 'history-choice' && order.regime) return 'regime';
  if (order.type === 'history-choice' && order.rivals?.length) return 'war';
  if ((order.type === 'debt-policy' && order.limit >= 30000) ||
      (order.type === 'fiscal-debt' && ['domestic', 'foreign', 'notes'].includes(order.action) && order.amount >= 30000)) return 'borrowing';
  if (order.type === 'statehood' && order.formation && order.action === 'form') return order.route === 'integration' ? 'cession' : 'regime';
  if (order.type === 'statehood' && ['charter','union','protectorate'].includes(order.action) ||
    order.type === 'peace' && order.provinceId || order.type === 'congress' &&
    order.clauses?.some(row => ['cession', 'annex', 'release', 'charter'].includes(row.kind))) return 'cession';
  if (order.type === 'congress' && order.clauses?.some(row => ['restore', 'regime', 'succession', 'subject', 'sphere'].includes(row.kind))) return 'regime';
  return null;
}

export function issueAiOrder(world, actor, order, evidence = {}) {
  const governance = world.governance;
  if (!governance?.shared && governance?.mode !== 'partial') return executeWorldOrder(world, actor, order);
  const domain = orderDomains[order.type];
  const requestKey = governanceOrderKey(actor, order);
  if (!aiControls(world, actor, domain)) return { error: 'この分野は直接操作中です。' };
  if (order.type === 'land-operation' && order.kind === 'landing' && !aiControls(world, actor, 'navalOperations')) {
    return { error: '上陸作戦には海軍作戦の権限が必要です。' };
  }
  const managed = actor === governance.actor && governance.mode === 'partial';
  const permission = managed ? governance.permissions[domain] : null;
  const impacts = [approvalKind(order)];
  if (managed && order.type === 'history-choice') {
    const authority = programmeAuthority(world, actor, order);
    if (authority && !authority.allowed) return { error: '国家の進路に必要な分野の委任権限または予算がありません。' };
    if (authority?.impact) impacts.push(authority.impact);
  }
  if (order.type === 'congress' && order.clauses?.some(row => ['restore', 'regime', 'succession', 'subject', 'sphere'].includes(row.kind))) impacts.push('regime');
  if (order.type === 'history-choice' && order.rivals?.length) {
    impacts.push('war');
    if (managed && (!aiControls(world, actor, 'diplomacy') || !governance.permissions.diplomacy.orders.includes('war'))) {
      return { error: 'この選択肢には外交分野の宣戦権限が必要です。' };
    }
  }
  const cost = evidence.cost ?? quoteWorldOrder(world, actor, order);
  if (permission && (!permission.orders.includes(order.type) || !Number.isFinite(cost) || cost > permission.limit)) {
    return { error: '許可された命令または予算上限を超えています。' };
  }
  for (let index = governance.pending.length - 1; index >= 0; index--) {
    if (governance.pending[index].expires <= world.time.timestamp) governance.pending.splice(index, 1);
  }
  const proposal = { order, goal: evidence.goal ?? domain, choices: evidence.choices ?? [
    { action: order.type, score: evidence.score ?? null }, { action: '維持', score: 0 },
  ], reason: evidence.reason ?? order.reason ?? '現在の国力と実行条件を満たしています。', cost, ...evidence };
  if (managed && impacts.some(kind => governance.approvals.includes(kind))) {
    if (order.type === 'history-choice' && evidence.expires <= world.time.timestamp) return { error: '承認期限が過ぎました。' };
    if (governance.denials?.[requestKey] > world.time.timestamp) return { error: 'この提案はすでに見送られています。' };
    if (governance.pending.some(item => item.key === requestKey) || governance.pending.length >= 24) {
      return { error: '承認結果を待っています。' };
    }
    governance.pending.push({ id: governance.next + 1, key: requestKey, expires: evidence.expires ?? world.time.timestamp + 28 * dayHours,
      actor, domain, proposal });
    recordAiDecision(world, actor, domain, proposal, 'pending', {});
    return { pending: true };
  }
  const failures = world.relations?.nationalAi?.rejected;
  const attempt = [actor, order.type, order.action, order.target, order.armyId ?? order.armyIds?.join(','), order.provinceId,
    order.destinationId, order.good, order.law, order.event, order.choice, order.id, order.category, order.person, order.office, order.targetPerson, order.fleetId, order.partner,
    ...(order.type === 'cabinet-policy' ? [order.axis] : [])].join(':');
  const rejected = failures?.[attempt];
  if (rejected && rejected.until > world.time.timestamp) return { error: rejected.error };
  const result = executeWorldOrder(world, actor, order);
  if (failures) {
    if (result.error) {
      const repeats = (rejected?.repeats ?? 0) + 1;
      failures[attempt] = { error: result.error, repeats,
        until: world.time.timestamp + Math.min(42, repeats * 7) * dayHours };
    } else delete failures[attempt];
  }
  recordAiDecision(world, actor, domain, proposal, result.error ? 'blocked' : 'accepted', result);
  return result;
}

export function resolveAiApproval(world, id, accepted) {
  const governance = world.governance;
  if (governance?.mode !== 'partial' || typeof accepted !== 'boolean' || world.time.ended) return { error: '承認できる命令がありません。' };
  const index = governance.pending.findIndex(row => row.id === id && row.expires > world.time.timestamp);
  if (index < 0) return { error: '承認期限が切れたか、対象の命令がありません。' };
  const [{ proposal, actor, domain }] = governance.pending.splice(index, 1);
  const permission = governance.permissions[domain];
  const cost = quoteWorldOrder(world, actor, proposal.order);
  if (!accepted) (governance.denials ??= {})[governanceOrderKey(actor, proposal.order)] = world.time.timestamp + 90 * dayHours;
  const authority = proposal.order.type === 'history-choice' ? programmeAuthority(world, actor, proposal.order) : null;
  const result = !accepted ? { title: '提案を見送りました。' } :
    !permission.enabled || !permission.orders.includes(proposal.order.type) || !Number.isFinite(cost) || cost > permission.limit ||
      (authority && !authority.allowed) ||
      (proposal.order.rivals?.length && (!governance.permissions.diplomacy.enabled || !governance.permissions.diplomacy.orders.includes('war')))
      ? { error: '現在の権限または予算では実施できません。' } : executeWorldOrder(world, actor, proposal.order);
  recordAiDecision(world, actor, domain, proposal, accepted ? result.error ? 'blocked' : 'accepted' : 'rejected', result);
  return result;
}

export function configureGovernance(world, command) {
  const governance = world.governance;
  if (!governance || world.time.ended) return { error: '全期間キャンペーンで設定できます。' };
  const mode = command.mode ?? governance.mode;
  if (!governanceModes.includes(mode) || (governance.mode === 'spectator' && mode !== 'spectator')) {
    return { error: '観戦から操作に戻るには国家を引き継いでください。' };
  }
  const permissions = { ...governance.permissions };
  for (const [key, row] of Object.entries(command.permissions ?? {})) {
    if (!Object.hasOwn(governanceDomains, key) || !validGovernancePermission(key, row)) return { error: '委任権限が無効です。' };
    permissions[key] = { enabled: row.enabled, limit: row.limit, orders: [...new Set(row.orders)] };
  }
  const approvals = command.approvals ?? governance.approvals;
  if (!Array.isArray(approvals) || approvals.some(kind => !highImpact.includes(kind))) return { error: '承認項目が無効です。' };
  if (mode !== 'direct') enableNationalContexts(world);
  Object.assign(governance, { mode, permissions, approvals: [...new Set(approvals)] });
  if (mode !== 'partial') governance.pending = [];
  return {};
}

function validGovernancePermission(domain, row) {
  return row && typeof row.enabled === 'boolean' && Number.isSafeInteger(row.limit) && row.limit >= 0 &&
    row.limit <= 1000000 && Array.isArray(row.orders) && row.orders.every(type => governanceDomains[domain].includes(type));
}

export function takeWorldCountry(world, country) {
  if (!world.governance?.shared || world.time.ended || !world.nationalContexts[country] ||
      !world.nations.states[country]?.government.seat) return { error: '存続している国家を選んでください。' };
  switchWorldActor(world, country);
  Object.assign(world.governance, { actor: country, mode: 'direct', pending: [] });
  world.time.paused = true;
  return {};
}

export function restoreGovernance(world, saved) {
  if (!saved || !governanceModes.includes(saved.mode) || !world.nations.states[saved.actor] ||
      saved.actor !== world.military.playerCountryId || saved.anchor !== world.governance.anchor ||
      typeof saved.shared !== 'boolean' || !Number.isSafeInteger(saved.next) || saved.next < 0 ||
      !Array.isArray(saved.pending) || saved.pending.length > 24 || !Array.isArray(saved.decisions) || saved.decisions.length > 240 ||
      !Array.isArray(saved.timeline) || !Array.isArray(saved.highlights) ||
      !Array.isArray(saved.approvals) || saved.approvals.some(kind => !highImpact.includes(kind)) ||
      !Object.keys(governanceDomains).every(key => validGovernancePermission(key, saved.permissions?.[key])) ||
      saved.pending.some(row => !row || !Number.isSafeInteger(row.id) || row.id > saved.next || row.actor !== saved.actor ||
        !Number.isSafeInteger(row.expires) || orderDomains[row.proposal?.order?.type] !== row.domain)) throw Error('委任モードのセーブが無効です。');
  // Older releases built shorter keys. Keep the pending order and its approval ID.
  for (const row of saved.pending) row.key = governanceOrderKey(row.actor, row.proposal.order);
  world.governance = saved;
}

const playerCommandDomains = {
  'quality-config': 'budget', 'fleet-mission': 'navalOperations', 'fleet-transport': 'navalOperations',
  'fleet-cancel': 'navalOperations', 'yard-order': 'navy', 'colony-order': 'politics',
  'trade-order': 'trade', 'naval-war': 'diplomacy', 'strategy-development': 'technology',
  'strategy-advisor': 'politics', 'strategy-focus': 'politics', 'focus-campaign-order': 'politics', 'strategy-event': 'politics',
  'realm-council-order': 'politics', 'political-path': 'politics', 'political-bill': 'politics', 'institution-order': 'politics',
  'world-diplomatic-order': 'diplomacy', 'statehood-order': 'diplomacy', 'revolution-accord': 'politics', 'conclude-treaty': 'diplomacy',
  'land-operation': 'operations', 'issue-formation': 'army', 'construction-priority': 'construction',
  'construction-pause': 'construction', 'construction-batch': 'construction',
  'start-construction': 'construction', 'issue-levy': 'army', 'social-policy': 'politics',
  'issue-march': 'operations', 'retreat-army': 'operations', 'assign-general': 'army',
};

export function personalOrderType(action) {
  if (['marry', 'endorse'].includes(action)) return 'dynastic-order';
  if (['general', 'promote'].includes(action)) return 'promotion-order';
  if (action === 'admiral') return 'admiral-order';
  return 'personal-order';
}

export function governanceCommandDomain(command, shared = false) {
  if (command.type === 'people-order') return orderDomains[personalOrderType(command.order?.action)];
  if (command.preview === true && ['trade-order', 'yard-order', 'colony-order'].includes(command.type)) return null;
  if (command.type === 'finance-order') {
    return command.preview === true ? null : (orderDomains[command.order?.type] ?? 'budget');
  }
  if (!shared && command.type === 'political-bill' && command.bill === 'tax') return 'tax';
  return playerCommandDomains[command.type];
}

export function governedBorrowingCeiling(world, actor) {
  const governance = world.governance;
  if (!governance?.shared || !aiControls(world, actor, 'debt')) return undefined;
  const limit = world.nations.states[actor].aiBorrowingLimit;
  if (governance.actor !== actor || governance.mode !== 'partial') return limit;
  const permission = governance.permissions.debt;
  return permission.orders.includes('debt-policy') ? Math.min(limit ?? 0, Math.floor(permission.limit / 30)) : 0;
}
