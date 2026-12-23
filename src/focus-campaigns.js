import { HOUR_MS } from './world.js';
import { aiControls, issueAiOrder, localPresentation, noteWorldTimeline } from './governance.js';
import { withNationalContext } from './national-contexts.js';
import { canSendNationalAid, executeWorldOrder } from './world-orders.js';
import { quoteNationalConstruction } from './construction.js';
import { developmentBlock, quoteDevelopmentOrder } from './development.js';
import { fiscalOrderQuote, fiscalPercent } from './finance.js';
import { isStatuteEnacted, quoteStatuteOrder } from './statutes.js';
import { quoteRollout } from './technology-rollout.js';
import { quoteRealmCouncil } from './realm-councils.js';
import { quoteDiplomaticAccord } from './diplomatic-accords.js';
import { bilateral, worldCountryName } from './relations.js';
import { nationalWar } from './nations.js';
import { quoteStateFormation } from './state-formation.js';
import { quoteStatehood } from './statehood.js';
import { maritimeYardCommand } from './maritime.js';
import { quoteHistoricalOrder } from './history.js';
import { recordTurningPoint } from './campaign.js';
import { councilMotionEnacted, quoteNationalCouncil } from './national-councils.js';
import { legacyFocusRecord } from './strategy.js';

const focusDay = 24 * HOUR_MS;
const focusReviewDays = 500;
const focusCategories = { politics: '政治・制度', finance: '財政', diplomacy: '外交・国家形成', military: '陸軍・兵站',
  navy: '海軍', colonies: '海外領', industry: '地域経済', research: '研究・普及' };
const focusDomains = { institution: 'politics', 'realm-politics': 'politics', 'history-choice': 'politics', 'colonial-policy': 'politics',
  'budget-plan': 'budget', build: 'construction', 'strategy-development': 'technology', alliance: 'diplomacy', access: 'diplomacy',
  guarantee: 'diplomacy', 'commercial-agreement': 'diplomacy', 'non-aggression': 'diplomacy', statehood: 'diplomacy', yard: 'navy', aid: 'budget' };

function focusRecords(world, actor) {
  world.focusCampaigns ??= {};
  return world.focusCampaigns[actor] ??= { active: {}, done: {}, failed: {} };
}

function focusFacilityKey(province, type) {
  return 'facility:' + province + ':' + type;
}

function focusAsset(world, province, type) {
  return world.economy.industries.get('opening:' + province + ':' + type) ??
    world.economy.industries.get(focusFacilityKey(province, type));
}

function focusOwns(world, actor, id) {
  const area = world.military.territory.get(id);
  return area?.ownerId === actor && area.controllerId === actor;
}

function focusProject(world, actor, command) {
  const queue = world.nationalContexts?.[actor]?.construction ?? world.construction;
  return queue.current.get(focusFacilityKey(command.provinceId, command.projectType));
}

function baseFocusAsset(world, actor, province, type) {
  if (type === 'warehouse') return world.military.depots.some(row => row.provinceId === province && row.countryId === actor);
  if (type === 'fort') return Boolean(world.land.forts[province]);
  if (type === 'barracks') return world.maritime.rules.countries[actor]?.barracks?.includes(province) ||
    (world.construction.countryId === actor && world.construction.existingBarracks.has(province));
  return false;
}

const focusDependencies = node => [...node.parents, ...node.any.flat()];
const savedFocus = (world, actor, id) =>
  world.focusCatalogues?.get(actor)?.get(id) ?? world.retiredFocusCatalogues?.get(actor)?.get(id);

export function setupFocusCampaigns(world, data) {
  world.focusCatalogues = new Map();
  world.retiredFocusCatalogues = new Map();
  for (const [actor, spec] of Object.entries(data)) {
    const nodes = new Map();
    const add = node => {
      if (nodes.has(node.id) || !focusDomains[node.command.type] || !focusCategories[node.category]) throw Error('国家方針の定義が無効です。');
      const lane = ['build','yard','strategy-development'].includes(node.command.type) ? 'works' : 'civic';
      const days = node.command.type === 'build' ? 12 : node.command.action === 'deploy' ? 10 : 21;
      nodes.set(node.id, { route: 'historical', days, any: [], ...node, lane });
    };
    for (const row of spec.directives) {
      const cmd = row.command;
      if (cmd.law && !world.statuteCatalogue.has(cmd.law) || cmd.formation &&
        !world.formationRules.some(rule => rule.id === cmd.formation && rule.routes.includes(cmd.route)) ||
        cmd.target && !world.nations.states[cmd.target] || cmd.council==='national' && !world.nationalCouncilRules?.get(actor)?.motions.has(cmd.action)) {
        throw Error('国家方針の命令を解決できません。');
      }
      add(row);
    }
    for (const id of spec.research) {
      const tech = world.developmentRules.get(id);
      if (!tech) throw Error('国家方針の研究対象が無効です。');
      add({ id: 'research-' + id, name: tech.name + 'を研究', text: tech.detail, category: 'research',
        parents: tech.requires.filter(key => spec.research.includes(key)).map(key => 'research-' + key),
        command: { type: 'strategy-development', action: 'research', id } });
    }
    for (const [provinceId, projects] of Object.entries(spec.sites)) {
      const province = world.military.provinces.get(provinceId);
      if (!province) continue;
      let previous;
      let hasIndustrialProject = false;
      const area = province.stateId;
      const present = new Set();
      for (const item of projects.split(' ')) {
        const [type, grade] = item.split(':');
        const facility = world.construction.facilities.get(type);
        if (!facility) throw Error('国家方針の施設が無効です。');
        // Existing depots and barracks are used directly. A new investment remains a separate goal.
        const projectType = baseFocusAsset(world, actor, provinceId, type) ? type === 'academy' ? 'materials' : 'academy' : type;
        const replacement = world.construction.facilities.get(projectType);
        if (present.has(projectType) && !grade) continue;
        present.add(projectType);
        const existing = focusAsset(world, provinceId, projectType);
        const isIndustry = Boolean(world.industryRules.recipes[projectType]);
        const level = grade ? Number(grade) : existing ? Math.min(3,(existing.level ?? 1) + 1) : 1;
        const id = 'works-' + provinceId + '-' + projectType + (grade ? '-' + grade : '');
        const overseas = Boolean(province.overseas);
        const category = overseas ? 'colonies' : ['fort', 'warehouse', 'barracks', 'arsenal'].includes(projectType) ? 'military' : 'industry';
        // Regional schedules contain an economic and a defensive sequence. Local supply/industrial adjacencies still use the underlying systems.
        const parents = previous && (category === 'military' || isIndustry && hasIndustrialProject || Boolean(grade)) ? [previous] : [];
        add({ id, name: province.name + 'の' + replacement.name + (level > 1 ? ' 第' + level + '段階' : ''),
          text: province.name + 'で' + replacement.name + 'を整備し、現地の労働力・資材と建設条件を満たして完成させる。',
          category, area, parents, level, command: { type: 'build', projectType, provinceId } });
        if (category !== 'military' || grade) previous = id;
        if (isIndustry) hasIndustrialProject = true;
      }
    }
    for (const [id, provinces] of Object.entries(spec.deploy)) {
      const tech = world.developmentRules.get(id);
      for (const provinceId of provinces) {
        const province = world.military.provinces.get(provinceId);
        if (!province) continue;
        const parents = nodes.has('research-' + id) ? ['research-' + id] : [];
        const site = 'works-' + provinceId + '-' + tech.diffusion.target;
        if (nodes.has(site)) parents.push(site);
        add({ id: 'deploy-' + id + '-' + provinceId, name: province.name + 'に' + tech.name + 'を普及',
          text: '研究を終えた制度を地域へ普及し、国庫と現地資材を用いて導入率20%に達する。',
          category: 'research', area: province.stateId, parents,
          command: { type: 'strategy-development', action: 'deploy', id, provinceId } });
      }
    }
    const depth = (node, visiting = new Set()) => {
      if (node.depth !== undefined) return node.depth;
      if (visiting.has(node.id)) throw Error('国家方針の前提条件に循環があります。');
      visiting.add(node.id);
      const references = focusDependencies(node);
      if (node.any.some(group => group.length < 2) || new Set(references).size !== references.length) {
        throw Error('国家方針の前提グループが無効です。');
      }
      node.depth = Math.max(0, ...references.map(id => {
        if (!nodes.has(id)) throw Error('国家方針の前提がありません。');
        return depth(nodes.get(id), visiting) + 1;
      }));
      visiting.delete(node.id);
      return node.depth;
    };
    for (const node of nodes.values()) depth(node);
    const retained = new Set();
    function retain(id) {
      if (retained.has(id)) return;
      retained.add(id);
      focusDependencies(nodes.get(id)).forEach(retain);
    }
    for (const row of spec.directives) retain(row.id);
    for (const [id, context] of Object.entries(spec.featured)) {
      const node = nodes.get(id);
      if (!node && world.atlasEdition === 'classic' && /^(works|deploy)-/.test(id)) continue;
      if (!node) throw Error('国家方針の主要事業が見つかりません。' + id);
      node.context = context;
      retain(id);
    }
    const live = new Map([...nodes].filter(([id]) => retained.has(id)));
    world.focusCatalogues.set(actor, live);
    world.retiredFocusCatalogues.set(actor, new Map([...nodes].filter(([id]) => !retained.has(id))));
  }
}

function hasFocusResult(world, actor, node, progress) {
  const o = node.command;
  const state = world.nations.states[actor];
  switch (o.type) {
    case 'build': {
      if (!focusOwns(world, actor, o.provinceId)) return false;
      const site = focusAsset(world, o.provinceId, o.projectType);
      const project = focusProject(world, actor, o);
      return (site?.level ?? 0) >= node.level || Boolean(project?.remaining === 0 && project.level >= node.level) ||
        baseFocusAsset(world, actor, o.provinceId, o.projectType);
    }
    case 'institution': return isStatuteEnacted(world, actor, o.law);
    case 'strategy-development': return o.action === 'research' ? Object.hasOwn(world.development.nations[actor].completed,o.id) :
      focusOwns(world, actor, o.provinceId) && (world.development.installations[o.provinceId]?.[o.id]?.level ?? 0) >= 20;
    case 'yard': return progress?.projectId && world.ocean.projects.some(row => row.id === progress.projectId && row.completedAt !== null);
    case 'history-choice': return world.history.events[o.event]?.choice === o.choice;
    case 'statehood': return o.formation ? world.statehood.formations[o.formation]?.leader === actor &&
      world.statehood.formations[o.formation]?.endedAt === null : world.statehood.transformations[o.template] === actor;
    case 'budget-plan': return (state.fiscal.budgets[o.category] ?? 100) === o.rate;
    case 'alliance': return Boolean(bilateral(world, actor, o.target)?.alliance);
    case 'access': return bilateral(world, actor, o.target)?.access?.includes(actor);
    case 'guarantee': return bilateral(world, actor, o.target)?.guarantees?.includes(actor);
    case 'commercial-agreement': return bilateral(world, actor, o.target)?.tradeAccordUntil > world.relations.day;
    case 'non-aggression': return bilateral(world, actor, o.target)?.nonAggressionUntil > world.relations.day;
    case 'colonial-policy': {
      const area = world.military.territory.get(world.colonyRules[o.colonyId]?.port);
      if (!area || !focusOwns(world, actor, area.id)) return false;
      const colony = world.colonies[o.colonyId];
      return o.action === 'abolish' ? !colony.bondage : colony.autonomy >= (progress?.autonomy ?? 48);
    }
    case 'realm-politics':
      if (o.council === 'national') return councilMotionEnacted(world,actor,o.action);
      if (o.council === 'imperial') return world.realmCouncils?.empire?.reforms.includes(o.action);
      if (o.council === 'westminster') return world.realmCouncils?.westminster?.grants[o.action]?.until > world.time.timestamp;
      return o.action === 'austrian-crown' ? world.realmCouncils?.diets?.crown !== undefined :
        world.realmCouncils?.diets?.[o.district]?.policy === o.action;
    default: return false;
  }
}

function focusWorkPending(world, actor, node) {
  const o = node.command;
  const development = world.development.nations[actor];
  if (o.type === 'build') return (focusProject(world, actor, o)?.remaining ?? 0) > 0;
  if (o.type === 'institution') return world.institutions[actor]?.bill?.law === o.law && !world.institutions[actor].bill.repeal;
  if (o.type !== 'strategy-development') return false;
  return o.action === 'research' ? development.active === o.id : development.projects.some(row => row.id === o.id && row.provinceId === o.provinceId);
}

function focusWaitingText(world,actor,node) {
  const order = node.command;
  if (order.type === 'institution') {
    const bill = world.institutions[actor].bill;
    return bill.blocked || (bill.phase === 'debate' ? '法案を審議中です。' : '法律の施行準備中です。');
  }
  if (order.type === 'build') return focusProject(world,actor,order)?.status || '建設を進めています。';
  if (order.action === 'research' && !world.development.nations[actor].funded) return '研究予算を確保してください。';
  return '手続きの完了を待っています。';
}

function focusAuthority(world, actor, node, manager) {
  if (actor !== world.governance.actor) return '';
  const domain = focusDomains[node.command.type];
  if (!manager) {
    if (node.command.type === 'history-choice' && aiControls(world, actor, 'diplomacy')) return '歴史上の決定には外交の直接操作権限が必要です。';
    return aiControls(world, actor, domain) ? 'この実行分野は現在AIに委任されています。' : '';
  }
  if (world.governance.mode !== 'partial') return '';
  const allowed = world.governance.permissions[domain];
  return !allowed?.enabled || !allowed.orders.includes(node.command.type) ? '所管の命令が委任されていません。' : '';
}

function quoteFocusAction(world, actor, node, managed = false) {
  const o = node.command;
  if (hasFocusResult(world,actor,node) && !node.repeat) return { cost: 0, existing: true };
  if (focusWorkPending(world, actor, node)) return { cost: 0, pending: true };
  return withNationalContext(world, actor, () => {
    if (o.type === 'build') return quoteNationalConstruction(world, actor, o);
    if (o.type === 'institution') return quoteStatuteOrder(world, actor, o);
    if (o.council === 'national') return quoteNationalCouncil(world,actor,{ ...o,managed });
    if (o.type === 'realm-politics') return quoteRealmCouncil(world, actor, o);
    if (o.type === 'budget-plan') {
      const result = fiscalOrderQuote(world, actor, o);
      return { cost: result.cashCost, error: result.error };
    }
    if (o.type === 'statehood') return o.formation ? quoteStateFormation(world,actor,o) : quoteStatehood(world,actor,o);
    if (['commercial-agreement','non-aggression'].includes(o.type)) return quoteDiplomaticAccord(world,actor,o.target,o.type);
    if (o.type === 'yard') {
      const q = maritimeYardCommand(world,{ ...o, preview: true });
      return { cost:q.cash, error:q.error };
    }
    if (o.type === 'strategy-development') {
      if (o.action === 'research') {
        const current=world.development.nations[actor].active;
        const error = current && current!==o.id ? '現在の研究を終えるか保留してください。' :
          developmentBlock(world, actor, world.developmentRules.get(o.id));
        return { cost: 0, error };
      }
      const quote = quoteRollout(world,actor,o.id,o.provinceId);
      return { cost: quote.cost, error: quote.error || quote.blocked };
    }
    if (o.type === 'history-choice') {
      const entry = world.history.events[o.event];
      const cost = quoteHistoricalOrder(world,actor,o);
      return { cost, error: !entry || entry.expired || entry.choice ? '対応する歴史イベントの選択肢が開いていません。' : '' };
    }
    if (o.type === 'colonial-policy') {
      const colony = world.colonies[o.colonyId];
      const port = world.colonyRules[o.colonyId]?.port;
      return { cost:o.action === 'abolish' ? 4500 : 0, error:!colony || colony.independent || !focusOwns(world,actor,port) ?
        '対象植民地を実効支配する必要があります。' : '' };
    }
    if (o.type === 'aid') return { cost:Math.round(1500*fiscalPercent(world.nations.states[actor],'aid')),
      error:canSendNationalAid(world,actor,o.target) ? '' : '有効な歳出法・国庫・支援を要する交戦中の同盟国が必要です。' };
    const pair = bilateral(world, actor, o.target);
    const consent = { alliance:24, access:16, guarantee:5 }[o.type] ?? 0;
    return { cost:0, error:!pair || pair.war || !world.nations.states[o.target].government.seat || pair.opinion < consent ?
      '相手国との平和と、交渉に必要な友好度' + consent + '以上が必要です。' : '' };
  });
}

function focusBlockReason(world, actor, node, manager, running = false) {
  const { active = {}, done = {}, failed = {} } = world.focusCampaigns?.[actor] ?? {};
  const nodes = world.focusCatalogues.get(actor);
  const now = world.time.timestamp;
  const government = world.nations.states[actor].government;
  if (world.time.ended || !government.seat || !focusOwns(world,actor,government.seat) ||
      (government.reopensAt ?? -Infinity) > now) return '執務できる政府が必要です。';
  if (node.regimes && !node.regimes.includes(world.nations.states[actor].regime)) return '実施できる政体に移行してください。';
  const area = node.command.provinceId;
  if (area && !focusOwns(world,actor,area)) return '対象州を所有し、実効支配する必要があります。';
  if (running) return focusAuthority(world,actor,node,manager);
  if (done[node.id] && !node.repeat) return '完了済みです。';
  if (active[node.lane]) return (node.lane === 'civic' ? '政務' : '事業') + 'の担当枠は使用中です。';
  if (node.year && now < Date.UTC(node.year,0,1)) return node.year + '年以降に実施できます。';
  const missing = node.parents.filter(id => !done[id]);
  if (missing.length) return missing.map(id => nodes.get(id).name).join('・') + 'の完了が必要です。';
  const alternative = node.any.find(group => !group.some(id => done[id]));
  if (alternative) return alternative.map(id => nodes.get(id).name).join(' または ') + 'のいずれかを完了してください。';
  if (node.group && Object.keys(done).concat(Object.values(active).map(row => row.id)).some(id =>
    id !== node.id && nodes.get(id)?.group === node.group)) return '同じ争点の別の進路を採択済みです。';
  if (failed[node.id] && failed[node.id].at + 35 * focusDay > now) return '再協議まで35日の間隔が必要です。';
  if (now + node.days * focusDay >= world.end) return '終局までに準備できません。';
  return focusAuthority(world,actor,node,manager);
}

export function quoteNationalFocus(world, actor, order, manager = false) {
  const node = order.action === 'stop' ? savedFocus(world, actor, order.id) : world.focusCatalogues?.get(actor)?.get(order.id);
  if (!world.governance?.shared || !node) return { error: 'この国家方針は利用できません。' };
  const record = world.focusCampaigns?.[actor];
  if (order.action === 'stop') {
    const row = record?.active[node.lane];
    return row?.id === node.id && (row.phase === 'prepare' || node.repeat) ? { cost:0 } :
      { error:'準備中または継続中の方針を選んでください。施行手続き開始後は、各管理画面で取り消します。' };
  }
  const block = focusBlockReason(world, actor, node, manager);
  if (block) return { error:block };
  const quote = quoteFocusAction(world,actor,node,manager);
  if (quote.error) return quote;
  if (manager && actor === world.governance.actor && world.governance.mode === 'partial') {
    const limit = world.governance.permissions[focusDomains[node.command.type]]?.limit ?? 0;
    if (!Number.isFinite(quote.cost) || quote.cost > limit) return { error: '所管の委任予算を超えています。' };
  }
  return { cost:quote.cost ?? 0, existing:quote.existing, pending:quote.pending };
}

export function commandNationalFocus(world, actor, order) {
  if (!['start','stop'].includes(order.action)) return { error: '国家方針の手続きを選んでください。' };
  const manager = order.managed === true;
  const quote = quoteNationalFocus(world,actor,order,manager);
  if (quote.error) return quote;
  const node = savedFocus(world, actor, order.id);
  const { active } = focusRecords(world,actor);
  if (order.action === 'stop') {
    delete active[node.lane];
    return { title:'国家方針を停止', detail:node.name + 'の新たな執行を停止しました。' };
  }
  const now = world.time.timestamp;
  active[node.lane] = { id:node.id, started:now, next:now + node.days * focusDay, phase:'prepare', manager };
  return { title:'国家方針を開始', detail:node.name + '。準備に' + node.days + '日。' };
}

function finishNationalFocus(world, actor, node, active, reason) {
  const record = focusRecords(world,actor);
  const previous = record.done[node.id];
  record.done[node.id] = { at:world.time.timestamp, count:(previous?.count ?? 0) + 1 };
  const detail = node.name + '。' + reason;
  noteWorldTimeline(world,{ timestamp:world.time.timestamp,kind:'focus-completed',countries:[actor],detail });
  if (localPresentation(world, actor)) recordTurningPoint(world,'国家方針を完了',detail);
  if (node.repeat) Object.assign(active,{ phase:'prepare',next:world.time.timestamp + node.repeat * focusDay });
  else delete record.active[node.lane];
}

function progressNationalFocus(world, actor, node, row, now) {
  const record = world.focusCampaigns[actor];
  const limit = (node.repeat ? node.repeat * 3 : focusReviewDays) * focusDay;
  const blocked = focusBlockReason(world,actor,node,row.manager,true);
  const last = node.repeat ? Math.max(row.started,record.done[node.id]?.at ?? row.started) : row.started;
  if (now - last > limit && (!node.repeat || row.blocked)) {
    record.failed[node.id] = { at:now, reason:row.blocked || '計画の結果を確認できませんでした。' };
    delete record.active[node.lane];
    return;
  }
  if (blocked) {
    row.blocked = blocked;
    return;
  }
  if (now < row.next) return;
  if (!node.repeat && hasFocusResult(world,actor,node,row)) {
    finishNationalFocus(world,actor,node,row,row.phase === 'prepare' ? '既存の実績を確認しました。' : '目的の実現を確認しました。');
    return;
  }
  if (row.phase === 'waiting' && focusWorkPending(world,actor,node)) {
    row.blocked = focusWaitingText(world,actor,node);
    return;
  }
  if (row.phase === 'waiting' && !['build','yard'].includes(node.command.type)) {
    record.failed[node.id] = { at:now, reason:'研究・法案・技術普及が中断されました。' };
    delete record.active[node.lane];
    return;
  }
  if (row.phase === 'waiting' && node.command.type === 'yard') {
    row.blocked = '造船台で竣工を待っています。';
    return;
  }
  const quote = quoteFocusAction(world,actor,node,row.manager);
  if (quote.error) {
    row.blocked = quote.error;
    row.next = now + 7 * focusDay;
    return;
  }
  if (row.manager && actor === world.governance.actor && world.governance.mode === 'partial' &&
      quote.cost > world.governance.permissions[focusDomains[node.command.type]].limit) {
    row.blocked = '決済時に委任予算を超えています。';
    row.next = now + 7 * focusDay;
    return;
  }
  if (quote.pending) {
    Object.assign(row,{ phase:'waiting', next:now+focusDay, blocked:'実施中の手続きが完了するのを待っています。' });
    return;
  }
  if (node.command.type === 'colonial-policy' && node.command.action === 'autonomy') {
    row.autonomy = Math.min(75,world.colonies[node.command.colonyId].autonomy + 19);
  }
  const result = executeWorldOrder(world,actor,node.command.council === 'national' ? { ...node.command,managed:row.manager } : node.command);
  if (result.error) {
    row.blocked = result.error;
    row.next = now + 7 * focusDay;
    return;
  }
  delete row.blocked;
  if (node.command.type === 'yard') row.projectId = result.projectId;
  if (node.repeat || hasFocusResult(world,actor,node,row)) {
    finishNationalFocus(world,actor,node,row,result.title ?? '所管機関が命令を実行しました。');
  } else Object.assign(row,{ phase:'waiting', next:now+focusDay });
  return result.territory;
}

export function advanceNationalFocuses(world) {
  if (!world.governance?.shared || !world.focusCampaigns || world.time.ended) return [];
  const now = world.time.timestamp;
  const changed = [];
  for (const [actor, record] of Object.entries(world.focusCampaigns)) {
    for (const row of Object.values(record.active)) {
      const territory = progressNationalFocus(world,actor,savedFocus(world,actor,row.id),row,now);
      if (territory?.length) changed.push(...territory);
    }
  }
  return changed;
}

export function planNationalFocuses(world, actor, plan) {
  const nodes = world.focusCatalogues?.get(actor);
  if (!nodes || !aiControls(world,actor,'politics')) return;
  const state = world.nations.states[actor];
  if (state.credit < 40 || ['insolvent','suspension'].includes(state.fiscal.stage)) return;
  const active = world.focusCampaigns?.[actor]?.active;
  if (active?.works && active.civic) return;
  const historical = world.strategy.mode === 'historical';
  for (const lane of ['civic','works']) {
    if (active?.[lane]) continue;
    const candidates = [...nodes.values()].filter(node => node.lane === lane && !node.human && !node.repeat &&
      (!historical || node.route !== 'alternate') && !focusBlockReason(world,actor,node,true));
    for (const node of candidates) {
      const o = node.command;
      if (o.type === 'institution' && world.institutions[actor].bill) continue;
      if (o.type === 'budget-plan' && (state.budget.net <= 0 && o.rate > 100 || o.rate === (state.fiscal.budgets[o.category] ?? 100))) continue;
      if (o.type === 'build' && !['farm','materials','warehouse','academy','weaving','ironworks'].includes(o.projectType)) continue;
      if (o.type === 'build' && [...world.nationalContexts[actor].construction.current.values()].some(row => row.remaining > 0 && !row.private)) continue;
      if (o.type === 'strategy-development' && o.action === 'research' && world.development.nations[actor].active) continue;
      if (o.type === 'strategy-development' && o.action === 'deploy') continue;
      const quote = quoteFocusAction(world,actor,node,true);
      const reserve = Math.max(24000,state.budget.spending*22) + (quote.cost ?? 0);
      if (quote.error || quote.existing && o.council!=='national' || quote.pending || quote.ballot?.error || state.account.treasury < reserve) continue;
      if (o.type === 'build' && plan.crises.food >= 52 && o.projectType !== 'farm') continue;
      issueAiOrder(world,actor,{ type:'national-focus',action:'start',id:node.id,managed:true },
        { goal:node.name, cost:quote.cost ?? 0, reason:'必要な統治権限・工期と運転資金を比較しました。' });
      break;
    }
  }
}

export function nationalFocusView(world, actor, selected, readonly) {
  const nodes = world.governance?.shared && world.focusCatalogues?.get(actor);
  if (!nodes) return null;
  const record = world.focusCampaigns?.[actor] ?? { active:{},done:{},failed:{} };
  const retired = world.retiredFocusCatalogues.get(actor);
  const archive = [...new Set([...Object.keys(record.done), ...Object.keys(record.failed), ...Object.values(record.active).map(row => row.id)])]
    .flatMap(id => {
      const node = retired.get(id);
      if (!node) return [];
      const active = record.active[node.lane]?.id === id ? record.active[node.lane] : null;
      return [{ id, name:node.name, active, done:record.done[id], failure:record.failed[id], retired:true }];
    });
  const selectedNode = nodes.get(selected) ?? (archive.some(row => row.id === selected) ? retired.get(selected) : null);
  const quotes = new Map();
  const rows = [...nodes.values()].map(node => {
    const active = record.active[node.lane]?.id === node.id ? record.active[node.lane] : null;
    const done = record.done[node.id];
    const quote = !active && (!done || node.repeat) ? quoteNationalFocus(world,actor,{ id:node.id,action:'start' }) : null;
    if (quote) quotes.set(node.id, quote);
    const state = active ? 'active' : done ? 'done' : record.failed[node.id] ? 'interrupted' : quote?.error ? 'locked' : 'candidate';
    return { id:node.id,name:node.name,category:node.category,area:node.area,route:node.route,depth:node.depth,
      parents:node.parents,any:node.any,group:node.group,repeat:node.repeat,state };
  });
  const details = selectedNode && (() => {
    const { command, ...node } = selectedNode;
    const active = record.active[node.lane]?.id === node.id ? record.active[node.lane] : null;
    const archived = !nodes.has(node.id);
    const quote = readonly ? { error:'閲覧中の国家方針です。' } : archived ? { error:'引き継がれた記録です。新たな採択はできません。' } :
      quotes.get(node.id) ?? quoteNationalFocus(world,actor,{ id:node.id,action:'start' });
    const canStop = !readonly && active && !quoteNationalFocus(world,actor,{ id:node.id,action:'stop' }).error;
    const effect = command.type === 'budget-plan' ? command.rate + '%の予算率' :
      command.type === 'institution' ? world.statuteCatalogue.get(command.law).name :
      command.target ? worldCountryName(world,command.target) : '';
    return { ...node,active,archived,canStop,quote:{ cost:quote.cost, error:quote.error },done:record.done[node.id],
      failure:record.failed[node.id],effect,event:command.event };
  })();
  return { actor, country:worldCountryName(world,actor), now:world.time.timestamp,
    readonly, categories:focusCategories, rows, details, archive, legacy:legacyFocusRecord(world,actor),
    running:Object.values(record.active).map(row => ({ ...row,name:savedFocus(world,actor,row.id).name })) };
}

export function restoreFocusCampaigns(world, saved) {
  if (saved === undefined) return;
  const validObject = value => value && typeof value === 'object' && !Array.isArray(value);
  const timestamp = value => Number.isSafeInteger(value) && value <= world.time.timestamp;
  if (!validObject(saved) || !world.focusCatalogues) throw Error('国家方針のセーブが無効です。');
  for (const [actor, record] of Object.entries(saved)) {
    const lookup = id => savedFocus(world, actor, id);
    if (!world.focusCatalogues.has(actor) || !['active','done','failed'].every(key=>validObject(record?.[key])) ||
        Object.entries(record.active).some(([lane,row])=>lookup(row?.id)?.lane !== lane ||
          !timestamp(row.started) || !Number.isSafeInteger(row.next) || row.next < row.started ||
          typeof row.manager !== 'boolean' || !['prepare','waiting'].includes(row.phase) ||
          row.projectId !== undefined && !Number.isSafeInteger(row.projectId) ||
          row.autonomy !== undefined && (!Number.isSafeInteger(row.autonomy) || row.autonomy < 0 || row.autonomy > 75)) ||
        Object.entries(record.done).some(([id,row])=>!lookup(id) || !timestamp(row?.at) ||
          !Number.isSafeInteger(row.count) || row.count < 1 || !lookup(id).repeat && row.count > 1) ||
        Object.entries(record.failed).some(([id,row])=>!lookup(id) || !timestamp(row?.at) || typeof row.reason !== 'string')) {
      throw Error('国家方針のセーブが無効です。');
    }
  }
  world.focusCampaigns = saved;
}
