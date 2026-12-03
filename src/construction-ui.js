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
  const output = plan.output ?? {};
  const increases = [
    output.food && `食料 +${count(output.food)} kg`,
    output.equipment && `軍需品 +${count(output.equipment)} 箱`,
    output.ore && `鉱石 +${count(output.ore)} 単位`,
    output.revenue && `施設収入 +${count(output.revenue)} リーヴル`,
  ].filter(Boolean);
  return increases.length ? `一日あたりの基準値　${increases.join('・')}` : '';
}

export function createConstructionPanel(initial, send) {
  const panel = byId('construction-panel');
  const province = byId('construction-province');
  const destination = byId('construction-destination');
  const kind = byId('construction-kind');
  const start = byId('construction-start');
  const feedback = byId('construction-feedback');
  let state = initial;
  let sequence = 0;
  let pending = 0;

  function updateSites() {
    const signature = state.sites.map(site => site.id).join('|');
    if (province.dataset.signature === signature) return;
    const selected = province.value || state.defaultProvinceId;
    province.replaceChildren(...state.sites.map(site => new Option(site.name, site.id)));
    if (state.sites.some(site => site.id === selected)) province.value = selected;
    province.dataset.signature = signature;
  }
  updateSites();
  const facilityOptions = state.sites[0].facilities;
  kind.add(new Option('道路改良', 'road'));
  for (const facility of facilityOptions) kind.add(new Option(facility.name, facility.type));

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
        ? old : (options.find(road => road.currentQuality === '未整備路') ?? options[0])?.destinationId ?? '';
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
    byId('construction-effect').textContent = plan ? effectLabel(plan) : '';
    const reason = plan?.error || (plan ? '' : 'この建設地には選択できる接続先がありません。');
    error.textContent = reason;
    error.hidden = !reason;
    start.disabled = Boolean(!plan || reason || pending);
  }

  function showProjects() {
    const active = state.projects.filter(project => project.remaining > 0).length;
    byId('construction-empty').hidden = state.projects.length > 0;
    byId('construction-total').textContent = `着工中 ${active} · 完成 ${state.projects.length - active}`;
    byId('construction-projects').replaceChildren(...state.projects.map(project => {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      const status = document.createElement('p');
      const progress = document.createElement('progress');
      title.textContent = `${project.location} · ${project.name}${project.nextQuality ? `（${project.nextQuality}）` : ''}`;
      if (project.remaining) {
        progress.max = project.hours;
        progress.value = project.hours - project.remaining;
        progress.setAttribute('aria-label', `${title.textContent}の進捗`);
        status.textContent = project.suspended
          ? `支配を失ったため中断 · 残り ${duration(project.remaining)}`
          : `施工中 · 残り ${duration(project.remaining)} · 完成見込み ${dateLabel(project.eta)}`;
        row.append(title, status, progress);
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
  }

  function changePlan() {
    feedback.textContent = '';
    render();
  }

  province.addEventListener('change', changePlan);
  kind.addEventListener('change', changePlan);
  destination.addEventListener('change', changePlan);

  start.addEventListener('click', () => {
    const plan = currentPlan();
    if (!plan || plan.error || pending) return;
    pending = ++sequence;
    send({ type: 'start-construction', requestId: pending, provinceId: province.value,
      projectType: kind.value, destinationId: destination.value,
      currentQuality: plan.currentQuality });
    feedback.textContent = '';
    showEstimate();
  });

  return {
    activate() { render(); },
    update(message) {
      if (!message.construction) return;
      state = message.construction;
      if (message.type === 'construction-result' && message.requestId === pending) {
        pending = 0;
        feedback.textContent = message.result.error ?? `${message.result.name}に着工しました。`;
      }
      render();
    },
  };
}
