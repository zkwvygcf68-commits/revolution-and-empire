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

export function createStrategyPanel(initial, send) {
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
  let lastPeople;
  let lastDevelopment;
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

  function renderTree() {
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
        row.append(button, strategyText('p', choice.text + (choice.reason ? ' ' + choice.reason : '')));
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
    strategyNode('strategy-development-last').textContent = lastPlan ? `前回の月次集計 · ${lastPlan.name}` : '';
    strategyNode('strategy-development-breakdown').replaceChildren(...(research.last ? Object.entries(sources).map(([id, label]) => {
      const row = document.createElement('div');
      row.append(strategyText('dt', label), strategyText('dd', '+' + research.last.inputs[id]));
      return row;
    }) : []));
    strategyNode('strategy-development-list').replaceChildren(...research.plans.map(plan => {
      const card = document.createElement('article');
      const active = research.active === plan.id;
      const complete = plan.completed !== null;
      const progress = strategyText('p', complete ? `${yearLabel(plan.completed)}に導入` :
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
    start.hidden = view !== 'tree';
    strategyNode('strategy-focus-detail').hidden = view !== 'tree';
    if (view === 'tree') renderTree();
    if (view === 'people') showPeopleAndEvents();
    if (view === 'ai') showAI();
    if (view === 'development') showDevelopment();
  }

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
      feed.textContent = '';
      renderStrategy();
    } else if (target.dataset.focus) {
      selected = target.dataset.focus;
      feed.textContent = '';
      renderStrategy();
      panel.querySelector(`[data-focus="${selected}"]`)?.focus({ preventScroll: true });
    } else if (target.dataset.research) {
      const id = target.dataset.research;
      run('strategy-development', { action: 'research', id });
    } else if (target.dataset.advisor) {
      run('strategy-advisor', { id: target.dataset.advisor });
    } else if (target.dataset.event) {
      run('strategy-event', { id: target.dataset.event, choice: target.dataset.choice });
    }
  });

  return {
    activate() {
      send({ type: 'pause' });
      delete tab.dataset.news;
      renderStrategy();
    },
    update(message) {
      if (!message.strategy) return;
      if (panel.hidden && message.strategy.alert !== state.alert) tab.dataset.news = 'true';
      state = message.strategy;
      if (message.type === 'strategy-result' && message.requestId === pending) {
        pending = 0;
        feed.textContent = message.result.error ?? message.result.title;
      }
      if (!panel.hidden) renderStrategy();
    },
  };
}
