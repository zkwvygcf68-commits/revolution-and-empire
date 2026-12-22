import { mountFocusCampaign } from './focus-campaign-ui.js';
import { renderHistoricArt } from './historic-art.js';
const strategyNode = id => document.getElementById(id);
const strategyNumber = value => value.toLocaleString('ja-JP');
const strategyDate = timestamp => {
  const date = new Date(timestamp);
  return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日 ${date.toISOString().slice(11, 16)}`;
};

function strategyText(tag, words) {
  const node = document.createElement(tag);
  node.textContent = words;
  return node;
}

export function createStrategyPanel(initial, send, openDispatch) {
  const panel = strategyNode('strategy-panel');
  const tab = strategyNode('strategy-tab');
  const mode = strategyNode('strategy-ai-mode');
  const country = strategyNode('strategy-country');
  const start = strategyNode('strategy-focus-start');
  const feed = strategyNode('strategy-feedback');
  const nav = [...panel.querySelectorAll('[data-strategy-view]')];
  let state = initial.strategy;
  let view = 'tree';
  let selected = 'root';
  let serial = 0;
  let pending = 0;
  let lastTree;
  let lastProgramme;
  let lastPeople;
  let lastDevelopment;
  let rollout;
  let lastRolloutMonth;
  const expandedFocuses=mountFocusCampaign(send);
  expandedFocuses.update(initial,false);
  const technologyChoice = strategyNode('technology-choice');
  const technologyProvince = strategyNode('technology-province');
  const technologyDeploy = strategyNode('technology-deploy');
  const rolloutGoods = { materials: '建設資材', timber: '木材', iron: '鉄', coal: '石炭', equipment: '軍需品' };

  function refreshRollout() {
    if (!state.development) return;
    const date = new Date(state.stamp);
    lastRolloutMonth = date.getUTCFullYear() * 12 + date.getUTCMonth();
    send({ type: 'development-sites' });
  }

  function renderRolloutTargets(keep = false) {
    const technology = rollout?.technologies.find(item => item.id === technologyChoice.value);
    const selected = keep ? technologyProvince.value : '';
    const candidates = technology?.candidates ?? [];
    technologyProvince.replaceChildren(new Option('地域を選択', ''), ...candidates.map(quote =>
      new Option(quote.name + '　' + quote.level + '%', quote.province)));
    if (candidates.some(quote => quote.province === selected)) technologyProvince.value = selected;
    technologyProvince.disabled = !candidates.length;
    const regions = technology?.regions ?? [];
    strategyNode('technology-coverage').replaceChildren(...(regions.length ? regions.map(row =>
      strategyText('li', row.name + '　' + row.level + '%' + (row.controlled ? '' : '（占領中）'))) :
      [strategyText('li', '導入済みの地域はありません。')]));
    renderRolloutQuote();
  }

  function renderRolloutQuote() {
    const current = rollout?.technologies.find(item => item.id === technologyChoice.value);
    const quote = current?.candidates.find(item => item.province === technologyProvince.value);
    const busy = rollout && rollout.projects.length >= rollout.max;
    const detail = strategyNode('technology-quote');
    if (quote) {
      const goods = Object.entries(quote.materials).map(([key, qty]) => rolloutGoods[key] + ' ' + strategyNumber(qty)).join('・');
      detail.textContent = '毎月 ' + strategyNumber(quote.cost) + ' リーヴルと' + goods +
        '。普及率 ' + quote.level + '% → ' + (quote.level + quote.rate) + '%。' +
        (quote.blocked ? ' ' + quote.blocked : '') + (busy ? ' 計画は上限に達しています。' : '');
    } else detail.textContent = current?.candidates.length ? '導入先を選ぶと、月額と必要資材を確認できます。' :
      current ? '適格な導入先がありません。' : '研究を終えると普及を始められます。';
    technologyDeploy.disabled = Boolean(!quote || busy || pending || state.ended);
  }

  function renderRollout() {
    const current = technologyChoice.value;
    technologyChoice.replaceChildren(new Option('技術を選択', ''), ...rollout.technologies.map(item => new Option(item.name, item.id)));
    if (rollout.technologies.some(item => item.id === current)) technologyChoice.value = current;
    technologyChoice.disabled = !rollout.technologies.length;
    const projects = rollout.projects.map(project => {
      const card = document.createElement('article');
      const cancel = strategyText('button', '一時停止');
      cancel.type = 'button';
      cancel.dataset.rolloutStop = project.id;
      cancel.dataset.province = project.provinceId;
      cancel.disabled = Boolean(pending || state.ended);
      card.append(strategyText('strong', project.province + ' · ' + project.name),
        strategyText('p', project.level + '%。' + (project.last?.blocked || '次の月次更新で実施します。')), cancel);
      return card;
    });
    strategyNode('technology-projects').replaceChildren(strategyText('p',
      '実施中 ' + rollout.projects.length + ' / ' + rollout.max + '件。累計支出 ' + strategyNumber(rollout.spent) + ' リーヴル。'), ...projects);
    renderRolloutTargets(true);
  }
  let personalPending = null;
  let personalOrders = [];
  const peopleOrder = strategyNode('strategy-people-order');
  const peopleExecute = strategyNode('strategy-people-execute');
  const peopleResult = strategyNode('strategy-people-result');

  function renderCourt(model) {
    strategyNode('strategy-dynasty').hidden = !model;
    if (!model) return;
    const details = [model.head && '元首　' + model.head, model.house && '王朝　' + model.house,
      model.sharedCrown?.localCourt && '国内宮廷　' + model.sharedCrown.localCourt,
      model.regent && '摂政　' + model.regent, model.claimant && '旧体制の請求者　' + model.claimant,
      model.heirs.length && '継承順位　' + model.heirs.map(heir => heir.name + '（' + heir.age + '歳）').join(' → '),
      model.dispute && '継承会議　' + strategyDate(model.dispute.expires) + 'まで。' + model.dispute.options.map(option =>
        option.name + ' ' + option.score + '点' + (option.supporters.length ? '・支持 ' + option.supporters.join('、') : '')).join('／')];
    const court = strategyNode('strategy-court');
    const head = document.createElement('figure');
    renderHistoricArt(head, model.headId, { label: model.head, miniature: true });
    const offices = model.offices.map(row => {
      const office = document.createElement('figure');
      renderHistoricArt(office, row.id, { label: row.name, miniature: true });
      return office;
    });
    court.replaceChildren(head, ...details.filter(Boolean).map(line => strategyText('p', line)),
      ...offices.map((portrait, index) => {
        const row = document.createElement('div');
        row.className = 'historic-person-line';
        row.append(portrait, strategyText('p', model.offices[index].office + '　' + model.offices[index].name));
        return row;
      }));
    const jobs = { head: '元首', heir: '王位継承者', consort: '王族', premier: '首相', finance: '財務', diplomacy: '外務',
      interior: '内務', army: '陸軍行政', navy: '海軍行政', general: '将軍', admiral: '提督', revolutionary: '革命家',
      legislator: '議会代表', diplomat: '外交官', governor: '総督', bureaucrat: '官僚', 'party-leader': '政党指導者' };
    const states = { living: '健在', dead: '死去', exiled: '亡命', retired: '引退', disgraced: '失脚' };
    const groups = { nobility: '貴族', bourgeoisie: '市民階級', lawyers: '法曹', clergy: '聖職者', military: '軍人', bureaucracy: '官僚' };
    const ideas = { royalist: '王党派', liberal: '自由主義', moderate: '穏健派', radical: '急進派', bonapartist: 'ボナパルト派' };
    strategyNode('strategy-person-dossiers').replaceChildren(...model.persons.map(person => {
      const card = document.createElement('article');
      const portrait = document.createElement('figure');
      renderHistoricArt(portrait, person.id, { label: person.name, credit: true });
      card.append(portrait);
      const status = person.status === 'living' && !person.available ? '登用前・療養中' : states[person.status];
      card.append(strategyText('strong', person.name), strategyText('p', [
        person.age + '歳', status, groups[person.class], ideas[person.ideology], person.roles.map(role => jobs[role]).join('・')].join('／')),
        strategyText('p', '健康 ' + person.health + '・忠誠 ' + person.loyalty + '・影響力 ' + person.influence + '・名声 ' + person.fame));
      const skill = person.abilities;
      card.append(strategyText('p', '軍事 ' + skill.military + '・行政 ' + skill.administration + '・外交 ' + skill.diplomacy +
        '・経済 ' + skill.economy + '・カリスマ ' + skill.charisma + '・野心 ' + skill.ambition));
      if (person.peak) card.append(strategyText('p', '最大指揮兵力 ' + strategyNumber(person.peak) + '人・' +
        person.victories + '勝 ' + person.defeats + '敗・昇進 ' + person.rank));
      if (person.spouse || person.ties.length) card.append(strategyText('p', [
        person.spouse && '配偶者 ' + person.spouse, ...person.ties.map(tie => tie.name + ' ' + tie.strength)].filter(Boolean).join('／')));
      for (const entry of person.record) card.append(strategyText('p', yearLabel(entry.at) + '　' + entry.detail));
      return card;
    }));
    personalOrders = model.orders;
    peopleOrder.replaceChildren(new Option('命令を選択', ''), ...personalOrders.map((order, index) => new Option(order.label, index)));
    peopleOrder.disabled = !personalOrders.length;
    peopleExecute.disabled = true;
  }
  const yearLabel = time => new Date(time).getUTCFullYear() + '年';
  for (const nation of state.ai) country.add(new Option(nation.name, nation.id));

  function run(type, fields) {
    if (pending) return;
    pending = ++serial;
    feed.textContent = '';
    send({ type, requestId: pending, ...fields });
    renderStrategy();
  }

  function nodeButton(focus) {
    const button = strategyText('button', focus.name);
    button.type = 'button';
    button.dataset.focus = focus.id;
    button.setAttribute('aria-pressed', focus.id === selected);
    const running = state.active?.id === focus.id;
    button.dataset.state = focus.completed ? 'done' : running ? 'running' : focus.blocked ? 'locked' : 'ready';
    const status = focus.completed ? '完了' : running ? '進行中' : focus.blocked ? '未解放' : `${focus.hours}時間`;
    button.append(strategyText('small', status));
    return button;
  }

  function renderProgramme() {
    const programme = state.programme;
    const key = JSON.stringify(programme);
    if (lastProgramme === key) return;
    lastProgramme = key;
    strategyNode('national-programme').hidden = !programme;
    if (!programme) return;
    strategyNode('national-programme-title').textContent = programme.title;
    strategyNode('national-programme-summary').textContent = programme.selected ? '採択済み　' + programme.selected :
      programme.expired ? '方針の決定期限が過ぎました。' : programme.description + ' ' +
      Number(programme.from.slice(0, 4)) + '年以降。' + programme.trigger;
    const button = strategyNode('national-programme-events');
    button.hidden = !(programme.ready || programme.milestone?.ready);
    strategyNode('national-programme-routes').replaceChildren(...programme.tracks.map(track => {
      const item = document.createElement('article');
      item.dataset.active = track.active;
      item.append(strategyText('strong', (track.active ? '採択済み · ' : '') + track.name), strategyText('p', track.description),
        strategyText('p', Number(track.episode.from.slice(0, 4)) + '年以降 · ' + track.episode.title),
        strategyText('p', track.episode.choice ? '決定済み　' + track.episode.choice : track.episode.text));
      return item;
    }));
  }

  function renderTree() {
    renderProgramme();
    const legacyActions = strategyNode('legacy-focus-actions');
    const legacyHistory = strategyNode('legacy-focus-record');
    legacyActions.hidden = state.focusCampaign;
    legacyHistory.hidden = !state.legacyRecord?.length;
    if (state.focusCampaign) {
      if (lastTree !== undefined) {
        for (const id of ['strategy-root', 'strategy-historical', 'strategy-alternate']) strategyNode(id).replaceChildren();
        lastTree = undefined;
      }
      strategyNode('legacy-focus-history').replaceChildren(...(state.legacyRecord ?? []).map(row =>
        strategyText('li', row.name + ' — ' + (row.finish === undefined ? '完了' : strategyDate(row.finish) + '完了予定'))));
      return;
    }
    const key = JSON.stringify([selected, state.focuses, state.active?.id]);
    if (key !== lastTree) {
      lastTree = key;
      strategyNode('strategy-root').replaceChildren(nodeButton(state.focuses.find(row => row.id === 'root')));
      for (const track of ['historical', 'alternate']) {
        strategyNode(`strategy-${track}`).replaceChildren(...state.focuses.filter(row => row.track === track && (!row.legacy || row.completed || state.active?.id === row.id)).map(focus => {
          const entry = document.createElement('li');
          entry.append(nodeButton(focus));
          return entry;
        }));
      }
      const foundations = state.focuses.filter(row => row.id !== 'root' && !row.track);
      strategyNode('strategy-root').append(...foundations.map(nodeButton));
    }
    const focus = state.focuses.find(row => row.id === selected);
    const running = state.active?.id === focus.id;
    const progress = running ? `残り${Math.max(0, Math.ceil((state.active.finish - state.stamp) / 3600000))}時間。` :
      focus.completed ? '完了。' : focus.blocked || `${focus.hours}時間で完了。`;
    strategyNode('strategy-focus-detail').textContent = `${focus.name}　${focus.text} ${focus.cost ? `実施費 ${strategyNumber(focus.cost)} リーヴル。 ` : ''}${progress}`;
    start.disabled = Boolean(pending || focus.completed || focus.blocked || running);
  }

  function showPeopleAndEvents() {
    const key = JSON.stringify([state.people, state.events, state.history, state.ended, Boolean(pending)]);
    if (lastPeople === key) return;
    lastPeople = key;
    strategyNode('strategy-roster').replaceChildren(...state.people.map(person => {
      const card = document.createElement('article');
      const title = strategyText('strong', person.name);
      const stats = strategyText('p', person.available
        ? `${person.role}・影響力 ${person.influence}/100${person.general ? `・軍功 ${person.victories}、${person.command ?? '配属なし'}` : ''}`
        : `${person.role}・${person.start > state.stamp ? yearLabel(person.start) + '以降に登場' : '現在は登用不可'}`);
      card.append(title, stats);
      if (person.career) {
        const career = person.career;
        const status = ({ commissioned: '任官', commanding: '現役指揮', relieved: '指揮を離脱', exiled: '亡命', ruler: '政権を担当' })[career.status];
        card.append(strategyText('p', `${status} ／ 前線 ${career.fieldDays}日・最大 ${career.peak}人を指揮・会戦 ${career.victories}勝${career.defeats}敗・占領 ${Object.keys(career.occupations).length}件`),
          strategyText('p', `軍の支持 ${career.militarySupport}・議会の支持 ${career.legislative}・市民支持 ${career.publicSupport}・政府の信頼 ${career.trust}`));
      }
      if (person.appointment) {
        const effect = person.appointment === 'political' ? '政権側の法案支持を補強' : '講和交渉を補強';
        const button = strategyText('button', person.appointed ? '登用済み' : `${person.name}を登用`);
        button.type = 'button';
        button.dataset.advisor = person.id;
        button.disabled = state.ended || !person.available || person.appointed || Boolean(pending);
        card.append(strategyText('p', effect), button);
      } else if (person.risk && person.available) {
        card.append(strategyText('p', '軍功は総裁政府への政治的圧力になります。'));
      }
      return card;
    }));
    const list = state.events.map(event => {
      const card = document.createElement('article');
      card.append(strategyText('strong', event.title), strategyText('p', event.text));
      if (event.detail) card.append(strategyText('p', event.detail));
      if (event.manual && !event.selected) {
        const dispatch = strategyText('button', '官報で読む');
        dispatch.type = 'button';
        dispatch.addEventListener('click', () => openDispatch(event.id));
        card.append(dispatch);
      }
      const choices = event.selected ? event.choices.filter(choice => choice.id === event.selected) : event.choices;
      for (const choice of choices) {
        if (event.selected) {
          card.append(strategyText('p', `選択済み　${choice.name}。 ${choice.text}`));
          continue;
        }
        const row = document.createElement('div');
        const button = strategyText('button', choice.name);
        button.type = 'button';
        button.dataset.event = event.id;
        button.dataset.choice = choice.id;
        button.disabled = Boolean(pending) || state.ended || choice.disabled;
        const estimate = choice.estimate;
        const financing = [estimate?.cost ? '費用 ' + strategyNumber(estimate.cost) + ' リーヴル' : '',
          estimate?.amount ? '公債元本 ' + strategyNumber(estimate.amount) + ' リーヴル' : '',
          estimate?.dailyCost ? '輸入費の見込 ' + strategyNumber(estimate.dailyCost) + ' リーヴル／日' : ''].filter(Boolean).join(' · ');
        row.append(button, strategyText('p', choice.text + (choice.reason ? ' ' + choice.reason : '') +
          (financing ? ' ' + financing + '。' : '')));
        card.append(row);
      }
      return card;
    });
    strategyNode('strategy-events').replaceChildren(...(list.length ? list : [strategyText('p', '発生した歴史イベントはここに表示されます。')]));
    strategyNode('strategy-journal').replaceChildren(...state.history.map(event => {
      const item = strategyText('li', `${strategyDate(event.timestamp)} · ${event.title}`);
      item.append(strategyText('p', event.detail));
      return item;
    }));
  }

  function showAI() {
    if (!pending) mode.value = state.mode;
    mode.disabled = Boolean(pending) || state.ended;
    strategyNode('strategy-ai-explanation').textContent = state.mode === 'historical'
      ? '史実AIは戦況・財政に加え、史実の日付に沿った参戦傾向を考慮します。判断は次の日次更新に反映されます。'
      : '情勢AIは、現在の脅威・戦争疲弊・国庫から参戦と守備、援助、講和を判断します。';
    const nation = state.ai.find(row => row.id === country.value);
    if (!nation) return;
    const budget = nation.budget;
    const plan = { neutral: '中立・停戦', advance: '前線を維持', defend: '守備', peace: '講和を模索' };
    strategyNode('strategy-budget').replaceChildren(...[
      ['国庫', strategyNumber(nation.treasury) + ' リーヴル'],
      ['税収 / 日', strategyNumber(budget.revenue)], ['維持費 / 日', strategyNumber(budget.upkeep)],
      ['収支 / 日', (budget.net > 0 ? '+' : '') + strategyNumber(budget.net)],
      ['戦争疲弊', `${nation.fatigue}/100`],
      ['外交・軍事方針', plan[budget.stance]],
    ].map(([label, value]) => {
      const row = document.createElement('div');
      row.append(strategyText('dt', label), strategyText('dd', value));
      return row;
    }));
    strategyNode('strategy-plan').textContent = budget.reason +
      (nation.treatyOffer ? '「外交」から相手国の打診を確認できます。' : '');
  }

  function showDevelopment() {
    const research = state.development;
    if (!research) return;
    const key = JSON.stringify([research, Boolean(pending), state.ended]);
    if (key === lastDevelopment) return;
    lastDevelopment = key;
    const funding = strategyNode('strategy-development-fund');
    funding.setAttribute('aria-pressed', research.funded);
    funding.textContent = research.funded ? '研究予算を停止' : '研究予算を承認';
    funding.disabled = Boolean(pending) || state.ended;
    strategyNode('strategy-development-stop').disabled = Boolean(pending) || !research.active || state.ended;
    strategyNode('strategy-development-budget').textContent =
      `月額 ${strategyNumber(research.cost)} リーヴル。資金不足の月は資金なしで進みます。累計支出 ${strategyNumber(research.spent)}。`;
    const sources = { administration: '行政', education: '識字・教育', academies: '大学', domain: '分野の経験', exchange: '対外交流', funding: '研究予算' };
    const lastPlan = research.plans.find(plan => plan.id === research.last?.id);
    strategyNode('strategy-development-last').textContent = lastPlan ? `前回 · ${lastPlan.name}` +
      (research.last.points === undefined ? '' : ` ＋${research.last.points}点。専門能力・資金の制約 −${research.last.penalty}点。`) +
      (research.last.partners?.length ? ' 伝播元 ' + research.last.partners.map(id => state.ai.find(row => row.id === id)?.name ?? id).join('・') + '。' : '') : '';
    strategyNode('strategy-development-breakdown').replaceChildren(...(research.last ? Object.entries(sources).map(([id, label]) => {
      const row = document.createElement('div');
      row.append(strategyText('dt', label), strategyText('dd', '+' + research.last.inputs[id]));
      return row;
    }) : []));
    strategyNode('strategy-development-list').replaceChildren(...research.plans.map(plan => {
      const card = document.createElement('article');
      const active = research.active === plan.id;
      const complete = plan.completed !== null;
      const progress = strategyText('p', complete ? `${yearLabel(plan.completed)}に研究完了` :
        `${active ? '研究中　' : ''}${plan.progress} / ${plan.points}点${plan.error ? '。' + plan.error : ''}`);
      card.append(strategyText('strong', `${plan.category} · ${plan.name}`), strategyText('p', plan.detail), progress);
      if (!complete) {
        const button = strategyText('button', active ? '研究中' : '研究する');
        button.type = 'button';
        button.dataset.research = plan.id;
        button.setAttribute('aria-label', plan.name + 'を研究');
        button.disabled = Boolean(pending || state.ended || plan.error || active);
        card.append(button);
      }
      return card;
    }));
  }

  function renderStrategy() {
    for (const button of nav) {
      if (button.dataset.strategyView === 'development') button.hidden = !state.development;
      const active = button.dataset.strategyView === view;
      button.setAttribute('aria-pressed', active);
      strategyNode(`strategy-${button.dataset.strategyView}`).hidden = !active;
      if (button.dataset.strategyView === 'people') button.toggleAttribute('data-event-waiting', state.events.some(event => !event.selected));
    }
    start.hidden = view !== 'tree' || state.focusCampaign;
    strategyNode('strategy-focus-detail').hidden = start.hidden;
    if (view === 'tree') renderTree();
    if (view === 'people') showPeopleAndEvents();
    if (view === 'ai') showAI();
    if (view === 'development') {
      showDevelopment();
      renderRolloutQuote();
    }
  }

  strategyNode('national-programme-events').addEventListener('click', () => {
    view = 'people';
    send({ type: 'people-state' });
    renderStrategy();
    const programme = state.programme;
    const event = programme.milestone?.ready ? programme.milestone.event : programme.event;
    [...strategyNode('strategy-events').querySelectorAll('button:not(:disabled)')]
      .find(button => button.dataset.event === event)?.focus();
  });
  technologyChoice.addEventListener('change', () => renderRolloutTargets());
  technologyProvince.addEventListener('change', renderRolloutQuote);
  strategyNode('technology-refresh').addEventListener('click', refreshRollout);
  strategyNode('technology-deployment-form').addEventListener('submit', event => {
    event.preventDefault();
    if (technologyDeploy.disabled) return;
    run('strategy-development', { action: 'deploy', id: technologyChoice.value, provinceId: technologyProvince.value });
  });
  strategyNode('strategy-development-fund').addEventListener('click', () =>
    run('strategy-development', { action: 'fund', enabled: !state.development.funded }));
  strategyNode('strategy-development-stop').addEventListener('click', () =>
    run('strategy-development', { action: 'pause' }));
  start.addEventListener('click', () => run('strategy-focus', { id: selected }));
  mode.addEventListener('change', () => run('strategy-ai-mode', { mode: mode.value }));
  country.addEventListener('change', showAI);
  panel.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.dataset.strategyView) {
      view = target.dataset.strategyView;
      if (view === 'tree') expandedFocuses.activate();
      if (view === 'people') send({ type: 'people-state' });
      if (view === 'development') refreshRollout();
      feed.textContent = '';
      renderStrategy();
    } else if (target.dataset.focus) {
      selected = target.dataset.focus;
      feed.textContent = '';
      renderStrategy();
      panel.querySelector(`[data-focus="${selected}"]`)?.focus({ preventScroll: true });
    } else if (target.dataset.rolloutStop) {
      run('strategy-development', { action: 'withdraw', id: target.dataset.rolloutStop, provinceId: target.dataset.province });
    } else if (target.dataset.research) {
      const id = target.dataset.research;
      run('strategy-development', { action: 'research', id });
    } else if (target.dataset.advisor) {
      run('strategy-advisor', { id: target.dataset.advisor });
    } else if (target.dataset.event) {
      run('strategy-event', { id: target.dataset.event, choice: target.dataset.choice });
    }
  });

  peopleOrder.addEventListener('change', () => {
    peopleExecute.disabled = peopleOrder.value === '' || personalPending !== null;
  });
  strategyNode('strategy-people-form').addEventListener('submit', event => {
    event.preventDefault();
    if (peopleOrder.value === '' || personalPending !== null) return;
    personalPending = ++serial;
    peopleExecute.disabled = true;
    peopleResult.textContent = '';
    send({ type: 'people-order', requestId: personalPending, order: personalOrders[Number(peopleOrder.value)] });
  });

  return {
    activate() {
      expandedFocuses.update({strategy:state},true);
      expandedFocuses.activate();
      send({ type: 'pause' });
      delete tab.dataset.news;
      if (view === 'people') send({ type: 'people-state' });
      if (view === 'development') refreshRollout();
      renderStrategy();
    },
    update(message) {
      expandedFocuses.update(message,!panel.hidden && view==='tree');
      if (message.rollout) rollout = message.rollout;
      if (pending && message.type === 'governance-denied' && message.requestId === pending && !panel.hidden) {
        pending = 0;
        feed.textContent = message.result.error;
        renderStrategy();
      }
      if (message.type === 'people-state' || message.type === 'people-result') renderCourt(message.view);
      if (personalPending !== null && message.requestId === personalPending &&
          ['people-result', 'governance-denied'].includes(message.type)) {
        personalPending = null;
        peopleResult.textContent = message.result.error ?? message.result.title;
        peopleExecute.disabled = peopleOrder.value === '';
      }
      if (!message.strategy) {
        if (message.rollout) renderRollout();
        return;
      }
      if (panel.hidden && message.strategy.alert !== state.alert) tab.dataset.news = 'true';
      state = message.strategy;
      if (message.type === 'strategy-result' && message.requestId === pending) {
        pending = 0;
        feed.textContent = message.result.error ?? message.result.title;
      }
      if (message.rollout) renderRollout();
      if (!panel.hidden) {
        renderStrategy();
        const date = new Date(state.stamp);
        if (view === 'development' && date.getUTCFullYear() * 12 + date.getUTCMonth() !== lastRolloutMonth) refreshRollout();
      }
    },
  };
}
