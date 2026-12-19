const byId = id => document.getElementById(id);
const numbers = new Intl.NumberFormat('ja-JP');
const count = value => numbers.format(Math.round(value));

function duration(hours) {
  const days = Math.floor(hours / 24);
  const remainder = hours % 24;
  return `${days ? `${days}日` : ''}${remainder ? `${remainder}時間` : ''}`;
}

function dateLabel(timestamp) {
  const iso = new Date(timestamp).toISOString();
  return `${iso.slice(0, 10).replaceAll('-', '/')} ${iso.slice(11, 16)}`;
}

function effectLabel(plan) {
  if (plan.type === 'road') {
    if (!plan.toFactors) return '';
    return `移動速度 ${count(plan.fromFactors.speed * 100)}% → ${count(plan.toFactors.speed * 100)}% ／ 道路の補給損失 ${count(plan.fromFactors.supplyLoss * 100)}% → ${count(plan.toFactors.supplyLoss * 100)}%`;
  }
  if (plan.type === 'warehouse') {
    return `既存拠点から届く補給の輸送損失を、倉庫までの区間で ${count((1 - plan.relayFactor) * 100)}% 減らします。`;
  }
  if (plan.type === 'barracks') return '新軍を編成する新兵と、既存軍の補充兵を訓練できます。';
  if (plan.type === 'fort') return `要塞を建て、敵軍の進行を攻城で足止めします。`;
  if (plan.recipeId) {
    const names = { food: '穀物', equipment: '軍需品', ore: '鉄鉱石', timber: '木材', coal: '石炭', iron: '製鉄', textiles: '織物', materials: '建築資材', fodder: '飼料', ammunition: '弾薬' };
    const formatGoods = goods => Object.entries(goods ?? {}).map(([id, qty]) => names[id] + ' ' + count(qty)).join('・');
    return '第' + plan.level + '段階。第1段階の基準日産 ' + formatGoods(plan.yields) +
      (Object.keys(plan.inputs ?? {}).length ? ' ／ 基準原材料 ' + formatGoods(plan.inputs) : '');
  }
  const output = plan.output ?? {};
  const increases = [
    output.food && `食料 +${count(output.food)} kg`,
    output.equipment && `軍需品 +${count(output.equipment)} 箱`,
    output.ore && `鉱石 +${count(output.ore)} 単位`,
    output.revenue && `施設収入 +${count(output.revenue)} リーヴル`,
  ].filter(Boolean);
  return increases.length ? `一日あたりの基準値　${increases.join('・')}` : '';
}

export function createConstructionPanel(initial, send, openMap) {
  const panel = byId('construction-panel');
  const province = byId('construction-province');
  const destination = byId('construction-destination');
  const kind = byId('construction-kind');
  const start = byId('construction-start');
  const feedback = byId('construction-feedback');
  let state = initial;
  let sequence = 0;
  let pending = 0;

  const criteria = ['search', 'continent', 'jurisdiction', 'sort', 'buildable'].map(id => byId('construction-' + id));
  const [search, continent, jurisdiction, sort, buildable] = criteria;
  const stage = byId('construction-stage');
  const submit = byId('construction-submit-draft');
  const draft = [];
  let selectedSiteId = initial.defaultProvinceId;
  let mapSelection = '';
  let submitted = false;

  function candidatePlans(site) {
    return kind.value === 'road' ? site.roads : site.facilities.filter(facility => facility.type === kind.value);
  }

  function updateSites() {
    const needle = search.value.trim().normalize('NFKC').toLowerCase();
    const resourceName = id => state.goods?.[id]?.name ?? id;
    const rows = state.sites.filter(site => {
      const label = [site.name, site.state, site.latin, site.terrain, ...site.resources.map(resourceName)].join(' ');
      const matches = (!continent.value || site.continent === continent.value) &&
        (!jurisdiction.value || (jurisdiction.value === 'capital' ? site.capital :
          jurisdiction.value === 'port' ? site.port : site.jurisdiction === jurisdiction.value));
      return matches && label.normalize('NFKC').toLowerCase().includes(needle) &&
        (!buildable.checked || candidatePlans(site).some(plan => !plan.error));
    });
    function value(site) {
      const plans = candidatePlans(site);
      if (sort.value === 'level') return Math.max(0, ...plans.map(plan => Math.max(0, (plan.level ?? 1) - 1)));
      if (sort.value === 'cost') return -Math.min(Infinity, ...plans.flatMap(plan => plan.cost && !plan.error ? [plan.cost] : []));
      return site[sort.value] ?? 0;
    }
    rows.sort((a, b) => (sort.value === 'name' ? 0 : value(b) - value(a)) || a.name.localeCompare(b.name, 'ja'));
    const signature = rows.map(site => site.id).join('|');
    if (province.dataset.signature !== signature) {
      province.replaceChildren(...rows.map(site => new Option(site.name, site.id)));
      province.dataset.signature = signature;
    }
    province.value = rows.some(site => site.id === selectedSiteId) ? selectedSiteId : mapSelection ? '' : rows[0]?.id ?? '';
    const site = currentSite();
    const metadata = !site ? '条件に合う建設地がありません。' : [
      site.state, site.port && '港湾', site.capital && '首都圏',
      site.population !== null && '人口 ' + count(site.population),
      site.workers !== null && '労働力 ' + count(site.workers),
      site.resources.map(resourceName).join('・'),
    ].filter(Boolean).join(' · ');
    byId('construction-site-summary').textContent = rows.length + '州 · ' + metadata;
  }

  kind.add(new Option('道路改良', 'road'));
  for (const facility of state.sites[0]?.facilities ?? []) kind.add(new Option(facility.name, facility.type));

  function currentSite() {
    return state.sites.find(site => site.id === province.value);
  }

  function currentPlan() {
    const site = currentSite();
    if (!site) return null;
    return kind.value === 'road'
      ? site.roads.find(road => road.destinationId === destination.value)
      : site.facilities.find(facility => facility.type === kind.value);
  }

  function updateRoads() {
    const options = currentSite()?.roads ?? [];
    const old = destination.value;
    const signature = options.map(road => `${road.destinationId}:${road.currentQuality}`).join('|');
    if (destination.dataset.signature !== signature) {
      destination.replaceChildren(...options.map(road =>
        new Option(`${road.name}（${road.currentQuality}）`, road.destinationId)));
      destination.dataset.signature = signature;
      destination.value = options.some(road => road.destinationId === old)
        ? old : (options.find(road => !road.error) ?? options[0])?.destinationId ?? '';
    }
  }

  function showEstimate() {
    const isRoad = kind.value === 'road';
    byId('construction-road-row').hidden = !isRoad;
    const plan = currentPlan();
    const name = byId('construction-plan-name');
    const cost = byId('construction-cost');
    const error = byId('construction-error');
    name.textContent = isRoad && plan?.nextQuality
      ? `${plan.currentQuality} → ${plan.nextQuality}` : plan?.name ?? '道路改良';
    cost.textContent = plan?.cost ? `費用 ${count(plan.cost)} リーヴル · 工期 ${duration(plan.hours)}` : '';
    if (plan?.goods) cost.textContent += ' · 建築資材 ' + count(plan.goods.materials) + ' · 作業員 ' + count(plan.crew);
    if (plan?.freight) cost.textContent += ' · うち輸送費 ' + count(plan.freight) + ' リーヴル';
    byId('construction-effect').textContent = plan ? effectLabel(plan) : '';
    const reason = plan?.error || (plan ? '' : mapSelection && !currentSite() ? 'この州には建設命令を出せません。' :
      'この建設地には選択できる接続先がありません。');
    error.textContent = reason;
    error.hidden = !reason;
    start.disabled = Boolean(!plan || reason || pending);
    stage.disabled = start.disabled || draft.length >= 12 || draft.some(row => row.key === plan?.key);
    byId('construction-map-location').disabled = !currentSite() && !mapSelection;
  }

  const projectFilter = byId('construction-filter');

  function showProjects() {
    const active = state.projects.filter(project => project.remaining > 0).length;
    byId('construction-total').textContent = `着工中 ${active} · 完成 ${state.projects.length - active}`;
    const queue = state.projects.filter(project => project.remaining && project.goods && !project.private)
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.id - b.id);
    const positions = new Map(queue.map((project, index) => [project.id, index]));
    const visible = state.projects.filter(project => projectFilter.value === 'all' ||
      (projectFilter.value === 'queue' ? project.remaining > 0 : project.remaining === 0))
      .sort((a, b) => (positions.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (positions.get(b.id) ?? Number.MAX_SAFE_INTEGER));
    byId('construction-empty').hidden = visible.length > 0;
    byId('construction-projects').replaceChildren(...visible.map(project => {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      const status = document.createElement('p');
      const progress = document.createElement('progress');
      title.textContent = `${project.location} · ${project.name}${project.private ? '（民間）' : ''}${project.nextQuality ? `（${project.nextQuality}）` : ''}`;
      if (project.remaining) {
        progress.max = project.hours;
        progress.value = project.hours - project.remaining;
        progress.setAttribute('aria-label', `${title.textContent}の進捗`);
        const reason = project.suspended ? '支配を失ったため中断' : project.status ?? '施工中';
        status.textContent = reason + ' · 残り ' + duration(project.remaining) +
          (project.eta !== null ? ' · 最短の完成 ' + dateLabel(project.eta) : '');
        row.append(title, status, progress);
        const position = positions.get(project.id);
        if (position !== undefined) {
          const actions = document.createElement('div');
          actions.className = 'construction-queue-order';
          for (const [direction, label, disabled] of [['up', '上へ', !position], ['down', '下へ', position === queue.length - 1]]) {
            const shift = document.createElement('button');
            shift.type = 'button';
            shift.className = 'path-button';
            shift.textContent = label;
            shift.setAttribute('aria-label', title.textContent + 'を' + label + '移動');
            shift.disabled = Boolean(pending || disabled);
            shift.addEventListener('click', () => {
              pending = 'construction-' + ++sequence;
              send({ type: 'construction-priority', requestId: pending, projectId: project.id, direction });
              render();
            });
            actions.append(shift);
          }
          status.textContent = `${position + 1}番目 · ${status.textContent}`;
          row.append(actions);
        }
        if (!project.private) {
          const toggle = document.createElement('button');
          toggle.type = 'button';
          toggle.className = 'path-button';
          toggle.textContent = project.paused ? '再開' : '中断';
          toggle.setAttribute('aria-label', title.textContent + 'を' + toggle.textContent);
          toggle.disabled = Boolean(pending);
          toggle.addEventListener('click', () => {
            pending = 'construction-' + ++sequence;
            send({ type: 'construction-pause', requestId: pending, projectId: project.id, paused: !project.paused });
            render();
          });
          row.append(toggle);
        }
      } else {
        status.textContent = `完成 ${dateLabel(project.completedAt)}${project.operational ? '' : ' · 占領中'}`;
        const effect = document.createElement('p');
        effect.textContent = effectLabel(project);
        row.append(title, status, effect);
      }
      return row;
    }));
  }

  function render() {
    if (panel.hidden) return;
    byId('construction-treasury').textContent = `国庫 ${count(state.treasury)} リーヴル`;
    updateSites();
    updateRoads();
    showEstimate();
    showProjects();
    byId('construction-draft').hidden = !draft.length;
    byId('construction-draft-list').replaceChildren(...draft.map((order, index) => {
      const item = document.createElement('li');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'path-button';
      remove.textContent = '削除';
      remove.disabled = Boolean(pending);
      remove.onclick = () => { draft.splice(index, 1); render(); };
      item.append(order.label + ' · ' + count(order.cost) + ' リーヴル ', remove);
      return item;
    }));
    submit.disabled = Boolean(pending);
    submit.textContent = draft.length + '件を発注 · 見積 ' + count(draft.reduce((sum, row) => sum + row.cost, 0)) + ' リーヴル';
  }

  function changePlan() {
    feedback.textContent = '';
    render();
  }

  projectFilter.addEventListener('change', showProjects);
  for (const input of criteria) input.addEventListener(input.type === 'search' ? 'input' : 'change', () => {
    mapSelection = '';
    changePlan();
  });
  province.addEventListener('change', () => {
    selectedSiteId = province.value;
    mapSelection = '';
    changePlan();
  });
  kind.addEventListener('change', changePlan);
  destination.addEventListener('change', changePlan);

  function currentOrder(plan) {
    return { provinceId: province.value, projectType: kind.value, destinationId: destination.value,
      currentQuality: plan.currentQuality };
  }
  byId('construction-map-location').addEventListener('click', () => openMap(currentSite()?.id ?? mapSelection));
  stage.addEventListener('click', () => {
    const plan = currentPlan();
    if (stage.disabled || !plan) return;
    draft.push({ ...currentOrder(plan), key: plan.key, cost: plan.cost, label: currentSite().name + ' · ' + plan.name });
    render();
  });
  submit.addEventListener('click', () => {
    if (pending || !draft.length) return;
    pending = 'construction-' + ++sequence;
    submitted = true;
    send({ type: 'construction-batch', requestId: pending, orders: draft });
    render();
  });
  start.addEventListener('click', () => {
    const plan = currentPlan();
    if (!plan || plan.error || pending) return;
    pending = 'construction-' + ++sequence;
    send({ type: 'start-construction', requestId: pending, ...currentOrder(plan) });
    feedback.textContent = '';
    showEstimate();
  });

  return {
    activate() { render(); },
    selectSite(id) {
      selectedSiteId = id;
      mapSelection = id;
      search.value = continent.value = jurisdiction.value = '';
      buildable.checked = false;
      changePlan();
    },
    update(message) {
      if (message.construction) state = message.construction;
      if (['construction-result', 'governance-denied'].includes(message.type) && pending && message.requestId === pending) {
        pending = 0;
        const { orders, error, title, name } = message.result;
        if (submitted && orders) {
          const remaining = draft.filter((order, i) => orders[i].error);
          const errors = draft.flatMap((order, i) => orders[i].error ? [order.label + '　' + orders[i].error] : []);
          feedback.textContent = (draft.length - remaining.length) + '件に着工。' + errors.join(' ');
          draft.splice(0, draft.length, ...remaining);
        } else feedback.textContent = error ?? title ?? `${name}に着工しました。`;
        submitted = false;
      } else if (!message.construction) return;
      render();
    },
  };
}
