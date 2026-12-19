import { renderHistoricArt } from './historic-art.js';
const byId = id => document.getElementById(id);
const percent = value => `${Math.round(value * 100)}%`;
const points = value => Math.round(value) ? `−${Math.round(value)}pt` : '0pt';
const integer = new Intl.NumberFormat('ja-JP');
const factor = value => `×${value.toFixed(2)}`;
const number = value => integer.format(Math.round(value));

function arrivalLabel(timestamp) {
  const iso = new Date(timestamp).toISOString();
  return `${iso.slice(0, 10).replaceAll('-', '/')} ${iso.slice(11, 16)}`;
}

function movement(order) {
  if (!order) return { legs: [], progress: 0 };
  const legs = order.legs.slice(order.index);
  return { legs, progress: 1 - order.remainingKm / (legs[0].travelKm ?? legs[0].distanceKm) };
}

export function createArmyPanel({ rows, initialBattles, depots, generals, provinces, countries, map, send, open, close, playerName = 'フランス' }) {
  const armies = new Map(rows.map(row => [row.id, row]));
  const generalById = new Map(generals.map(general => [general.id, general]));
  const markers = new Map();
  const picker = byId('army-picker');
  const button = byId('issue-march');
  const notice = byId('battle-notice');
  const noticeDetails = byId('battle-notice-details');
  const noticeDismiss = byId('battle-notice-dismiss');
  const secondary = byId('show-supply');
  const generalPicker = byId('general-picker');
  const together = byId('march-together');
  let battles = initialBattles;
  const dismissedBattles = new Set();
  let depotRows = depots;
  let activeId = null;
  let reportId = null;
  let destinationId = null;
  let sequence = 0;
  let previewId = 0;
  let orderId = 0;
  let commandError = '';
  let forecast = null;

  const optionRows = new Map();
  const ownOptions = document.createElement('optgroup');
  const enemyOptions = document.createElement('optgroup');
  const ownName = playerName + '軍';
  ownOptions.label = ownName;
  byId('battle-player-title').textContent = ownName;
  enemyOptions.label = '敵軍';
  const neutralOptions = document.createElement('optgroup');
  neutralOptions.label = '中立・停戦中';
  picker.append(ownOptions, enemyOptions, neutralOptions);
  const optionGroup = army => army.player ? ownOptions : army.atWar ? enemyOptions : neutralOptions;
  function registerMarker(army) {
    const marker = document.createElement('button');
    marker.type = 'button';
    marker.className = army.player ? 'army-marker' : 'army-marker enemy';
    marker.setAttribute('aria-label', army.player ? army.name : `敵軍 ${army.name}`);
    marker.setAttribute('aria-pressed', 'false');
    const label = document.createElement('span');
    label.textContent = army.name;
    marker.append(label);
    marker.addEventListener('click', () => select(army.id));
    markers.set(army.id, marker);
    byId('army-markers').append(marker);
    const option = new Option(army.name, army.id);
    optionRows.set(army.id, option);
    optionGroup(army).append(option);
  }
  for (const army of armies.values()) registerMarker(army);

  picker.addEventListener('change', () => {
    if (picker.value) select(picker.value, true);
    else if (activeId) close(armies.get(activeId).provinceId);
  });
  noticeDetails.addEventListener('click', () => {
    const battle = mostRecentBattle();
    const armyId = battle?.armyIds.find(id => armies.get(id)?.player);
    if (!armyId) return;
    select(armyId, true, battle.id);
    scrollToHeading('battle-heading');
  });
  noticeDismiss.addEventListener('click', () => {
    const battle = mostRecentBattle();
    if (!battle) return;
    dismissedBattles.add(battle.id);
    notice.hidden = true;
    picker.focus({ preventScroll: true });
  });
  secondary.addEventListener('click', () => {
    open();
    scrollToHeading(battleFor(armies.get(activeId)) ? 'battle-heading' : 'supply-heading');
  });
  byId('dismiss-army').addEventListener('click', () => close(destinationId ?? armies.get(activeId).provinceId));
  button.addEventListener('click', () => {
    if (!activeId || orderId) return;
    const army = armies.get(activeId);
    if (army.battleId) {
      if (army.retreatTo) submit('retreat-army');
    } else if (forecast?.legs) {
      submit('issue-march', { destinationId, group: together.checked });
    }
  });
  generalPicker.addEventListener('change', () => submit('assign-general', { generalId: generalPicker.value || null }));

  function submit(type, args = {}) {
    if (orderId) return;
    commandError = '';
    orderId = ++sequence;
    send({ type, armyId: activeId, requestId: orderId, ...args });
    render();
  }

  function scrollToHeading(id) {
    const heading = byId(id);
    const body = byId('detail-body');
    body.scrollTop += heading.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
    heading.focus({ preventScroll: true });
  }

  function select(id, center = false, battleId = null) {
    const army = armies.get(id);
    if (!army) return;
    activeId = id;
    reportId = battleId;
    clearTarget();
    together.checked = false;
    picker.value = id;
    open(army.order?.destinationId ?? army.provinceId, army.id);
    map.select(army.provinceId, center);
    render();
  }

  function clearTarget() {
    destinationId = null;
    forecast = null;
    previewId = 0;
    orderId = 0;
    commandError = '';
  }

  function requestPreview() {
    previewId = ++sequence;
    send({ type: 'preview-march', armyId: activeId, destinationId, requestId: previewId });
  }

  function target(id, center) {
    const army = armies.get(activeId);
    if (!army?.player || !army.soldiers || army.embarked || army.order?.kind === 'retreat' || army.battleId || orderId) return false;
    destinationId = id;
    forecast = null;
    commandError = '';
    map.select(id, center);
    open();
    requestPreview();
    render();
    return true;
  }

  function name(id) {
    return provinces.get(id).name;
  }

  function mostRecentBattle() {
    let recent;
    for (const battle of battles) {
      if (!recent || (battle.endedAt ?? battle.startedAt) >= (recent.endedAt ?? recent.startedAt)) recent = battle;
    }
    return recent;
  }

  function battleFor(army) {
    return army && battles.find(battle => battle.id === (reportId ?? army.lastBattleId));
  }

  function outcome(battle) {
    if (!battle.endedAt) return '会戦中';
    if (!battle.winner) return '双方撤退';
    return battle.winner === 'player' ? ownName + 'の勝利' : '敵軍の勝利';
  }

  function renderBattle(battle) {
    byId('battle-report').hidden = !battle;
    if (!battle) return;
    const { player, enemy } = battle.factors;
    byId('battle-heading').textContent = `${name(battle.provinceId)}の会戦`;
    byId('battle-result').textContent = outcome(battle);
    const reasons = {
      morale: battle.winner ? '士気が24以下になった部隊は離脱しました。戦列を維持できた側が勝利しました。'
        : '両陣営とも戦列を維持できず、撤退しました。',
      power: '12ラウンド後の実効戦力を比較して勝敗が決まりました。',
      retreat: '一方が会戦から撤退したため終了しました。',
    };
    const defending = battle.defender === 'player' ? ownName : '敵軍';
    byId('battle-reason').textContent = battle.endedAt
      ? reasons[battle.reason]
      : `${battle.terrain}を${defending}が防御。3時間ごとに戦況が更新されます。`;
    byId('battle-round').textContent = battle.rounds
      ? `第${battle.rounds}ラウンドの比較 · ${battle.terrain}`
      : `開戦時の比較 · ${battle.terrain}`;
    const values = row => [
      `${number(row.soldiers)}人`, `${number(row.morale)}% ${factor(row.moraleFactor)}`,
      `${number(row.supply)}% ${factor(row.supplyFactor)}`, factor(row.terrainFactor),
      factor(row.commandFactor), number(row.power),
    ];
    const [left, right] = [values(player), values(enemy)];
    const labels = ['兵数', '士気', '補給', '防御地形', '将軍', '実効戦力'];
    if (player.width !== undefined) {
      labels.push('戦線幅と予備', '戦備', '渡河', '包囲');
      for (const [side, cells] of [[player, left], [enemy, right]]) {
        cells.push(`${number(side.width)}人 / ${number(side.reserves)}人`, factor(side.readiness), factor(side.river), side.encircled ? '包囲' : '開通');
      }
    }
    if (player.tactics !== undefined) {
      labels.push('兵種と戦場の相性');
      left.push(factor(player.tactics));
      right.push(factor(enemy.tactics));
    }
    labels.push('累計損失', '降伏');
    left.push(`${number(battle.losses.player)}人`);
    right.push(`${number(battle.losses.enemy)}人`);
    if (battle.surrendered.player || battle.surrendered.enemy) {
      left.push(`${number(battle.surrendered.player)}人`);
      right.push(`${number(battle.surrendered.enemy)}人`);
    }
    byId('battle-factors').replaceChildren(...left.map((value, index) => {
      const tr = document.createElement('tr');
      const key = document.createElement('th');
      key.scope = 'row';
      key.textContent = labels[index];
      const a = document.createElement('td');
      const b = document.createElement('td');
      a.textContent = value;
      b.textContent = right[index];
      tr.append(key, a, b);
      return tr;
    }));
    const comparisons = [
      ['兵数', 'soldiers'], ['士気', 'moraleFactor'], ['補給', 'supplyFactor'],
      ['防御地形', 'terrainFactor'], ['将軍', 'commandFactor'],
    ];
    const edges = (side, opponent) => comparisons.filter(([, key]) => side[key] > opponent[key] * 1.02)
      .map(([label]) => label).join('・');
    const playerEdges = edges(player, enemy);
    const enemyEdges = edges(enemy, player);
    byId('battle-comparison').textContent = [
      playerEdges && `${ownName}は${playerEdges}で優位。`,
      enemyEdges && `敵軍は${enemyEdges}で優位。`,
    ].filter(Boolean).join('');
    byId('battle-generals').textContent = `指揮官 ${player.generals.join('・')} ／ ${enemy.generals.join('・')}`;
    const retreats = byId('battle-retreats');
    retreats.hidden = !battle.retreats.length;
    retreats.textContent = battle.retreats.map(entry => entry.destinationId
      ? `${entry.armyName}は${name(entry.destinationId)}へ撤退`
      : `${entry.armyName}は撤退路を失い降伏`).join('。');
  }

  function renderArmyDetails(army) {
    const land = army.land;
    byId('land-readiness').hidden = !land;
    if (land) {
      byId('land-status').textContent = [land.name, land.corpsName,
        `装備 ${number(land.kit)}% · 組織率 ${number(land.organization)}% · 練度 ${number(land.training)}% · 疲労 ${number(land.fatigue)}%`].filter(Boolean).join(' ／ ');
      byId('land-units').textContent = land.units.map(unit => `${unit.name} ${number(unit.count)}人`).join(' · ');
      byId('land-stores').textContent = Object.entries({ food: '食料', fodder: '飼料', equipment: '装備', ammunition: '弾薬' })
        .map(([id, label]) => `${label} ${number(land.stocks[id])}（直近の充足 ${percent(land.fulfilled?.[id] ?? 1)}）`).join(' · ');
      if (land.lastPath?.dailyFreight) byId('land-stores').append(
        ` ／ 補給輸送枠 ${number(land.lastPath.allocated)} / 日次需要 ${number(land.lastPath.dailyFreight)}（重量換算）`);
      if (land.lastForage) byId('land-stores').append(` ／ 占領地の徴発 ${number(land.lastForage)}`);
      byId('land-siege').textContent = land.siege && land.siege.progress < 100
        ? `攻城進捗 ${land.siege.progress}% · 要塞レベル ${land.fort}`
        : land.fort ? `要塞レベル ${land.fort}` : '';
    }
    const general = generalById.get(army.generalId);
    renderHistoricArt(byId('army-general-portrait'), general?.id, { label: general?.name, miniature: true });
    byId('army-general').textContent = general
      ? `${general.name} · 指揮 ${general.command}/5（戦力 ${factor(.9 + .05 * general.command)}）`
      : '将軍未任命（戦力 ×0.90）';
    const assigned = new Set([...armies.values()].filter(other => other.id !== army.id && other.soldiers)
      .map(other => other.generalId));
    const available = [...generalById.values()].filter(candidate => candidate.countryId === army.countryId && !assigned.has(candidate.id));
    const allowed = army.player && army.soldiers && !army.order && !army.battleId && !army.embarked;
    byId('general-assignment').hidden = !allowed;
    generalPicker.disabled = Boolean(orderId || !allowed || !available.length);
    const key = available.map(candidate => candidate.id).join(',');
    if (generalPicker.dataset.key !== key) {
      generalPicker.replaceChildren(new Option('将軍なし', ''), ...available.map(candidate =>
        new Option(`${candidate.name} · 指揮 ${candidate.command}/5`, candidate.id)));
      generalPicker.dataset.key = key;
    }
    if (!orderId) generalPicker.value = army.generalId ?? '';
    const gathered = army.formation.map(id => armies.get(id));
    const names = gathered.map(member => member.name).join('・');
    const strength = gathered.reduce((sum, member) => sum + member.soldiers, 0);
    byId('army-formation').textContent = gathered.length > 1
      ? `${name(army.provinceId)}に${gathered.length}軍が集結 · 合計 ${number(strength)}人（${names}）`
      : army.player && gathered.length === 1 ? '同じプロヴィンスに味方の軍を集めると、まとめて出撃できます。' : '';
  }

  function render() {
    const army = armies.get(activeId);
    const battle = battleFor(army);
    const march = movement(army?.order);
    const revising = Boolean(destinationId);
    const planned = revising ? forecast : army?.order;
    const visibleLegs = revising ? forecast?.legs ?? [] : march.legs;
    const first = visibleLegs[0];
    const routeProgress = revising && first ? 1 - (first.travelKm ?? first.distanceKm) / first.distanceKm : march.progress;
    const recent = mostRecentBattle();
    notice.hidden = !recent || dismissedBattles.has(recent.id);
    if (!notice.hidden) {
      notice.dataset.result = recent.winner ?? '';
      noticeDetails.textContent = `${name(recent.provinceId)} · ${outcome(recent)}`;
    }
    map.showMilitary({
      depots: depotRows.map(depot => depot.provinceId),
      supply: army?.supply.legs,
      bottleneck: army?.supply.bottleneck,
      route: visibleLegs,
      progress: routeProgress,
    });

    const priorSelection = picker.value;
    for (const [id, marker] of markers) {
      const row = armies.get(id);
      marker.setAttribute('aria-pressed', id === activeId);
      marker.classList.toggle('in-battle', Boolean(row.battleId));
      marker.classList.toggle('enemy', row.atWar);
      marker.classList.toggle('neutral-army', !row.atWar && !row.player);
      marker.setAttribute('aria-label', row.player ? row.name : `${row.atWar ? '敵軍' : '中立軍'} ${row.name}`);
      const option = optionRows.get(id);
      const group = optionGroup(row);
      if (option.parentElement !== group) group.append(option);
    }
    if (picker.value !== priorSelection) picker.value = priorSelection;
    if (!army) return;

    const owner = countries.get(army.countryId);
    byId('detail-title').textContent = army.name;
    byId('detail-color').style.background = owner.land;
    byId('detail-category').textContent = `${army.player ? '' : army.atWar ? '敵軍 · ' : '中立軍 · '}${owner.short} · 補給 ${army.supply.level}%`;
    const location = name(army.provinceId);
    const activity = army.order?.kind === 'retreat' ? '撤退中' : '行軍中';
    byId('army-status').textContent = !army.soldiers ? army.lastEvent : army.embarked ? '海上輸送中' : army.battleId
      ? `${location}で会戦中${army.retreatTo ? ` · 撤退先 ${name(army.retreatTo)}` : ' · 安全な撤退先なし'}`
      : army.order ? `${activity} · ${name(march.legs[0].from)} から ${name(march.legs[0].to)} へ`
      : `${location}に${army.player ? '駐留' : '駐留・守備'}${army.lastEvent ? ` · ${army.lastEvent}` : ''}`;
    byId('army-strength').textContent = `兵数 ${number(army.soldiers)}人 / 定員 ${number(army.authorizedStrength)}人 · 士気 ${number(army.morale)}%`;
    button.textContent = army.battleId ? '撤退を命令' : army.order?.kind === 'march' ? '目的地を変更' : '移動を命令';
    const hint = byId('march-hint');
    hint.hidden = !(army.player && army.order?.kind === 'march' && !revising);
    button.hidden = !army.player;
    button.disabled = Boolean(orderId || army.embarked || !army.soldiers || (army.battleId ? !army.retreatTo : army.order?.kind === 'retreat' || !forecast?.legs));
    secondary.textContent = battle ? '会戦を見る' : '補給を見る';
    const group = Boolean(army.player && army.formation.length > 1 && forecast?.legs && !army.order && !army.battleId);
    byId('formation-option').hidden = !group;
    byId('details').dataset.group = group;
    byId('formation-label').textContent = `同地の${army.formation.length}軍で移動`;
    renderBattle(battle);
    renderArmyDetails(army);

    const summary = byId('march-summary');
    if (commandError) {
      summary.textContent = commandError;
    } else if (planned?.legs) {
      let occupation = '';
      if (revising && planned.battleRiskId) {
        occupation = ` · ${name(planned.battleRiskId)}に敵軍（会戦の可能性）`;
      } else if (revising && planned.willOccupy) {
        occupation = ' · 到着時に占領';
      }
      summary.textContent = `${name(planned.destinationId)}まで ${planned.distanceKm} km · ${planned.hours}時間 · 到着見込み ${arrivalLabel(planned.arrival)}${occupation}`;
    } else if (destinationId) {
      summary.textContent = planned?.error ?? '到着見込みを計算中…';
    } else {
      summary.textContent = army.player ? '地図から目的地を選択' : army.atWar ? '敵軍は会戦と守備を自動で判断します。' : 'この軍との戦闘は停止しています。';
    }

    byId('march-legs').replaceChildren(...visibleLegs.map(leg => {
      const item = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = `${name(leg.from)} → ${name(leg.to)}`;
      const season = leg.seasonSpeed === null ? leg.season : `${leg.season} ${percent(leg.seasonSpeed)}`;
      item.append(title, `${Math.round(leg.travelKm ?? leg.distanceKm)} km · ${leg.road} ${percent(leg.roadSpeed)} · ${season} · ${leg.hours}時間`);
      return item;
    }));

    const { supply } = army;
    byId('supply-level').textContent = `${supply.level}%`;
    byId('supply-source').textContent = supply.sourceId
      ? `拠点 ${name(supply.sourceId)} から ${location} まで · ${supply.distanceKm} km`
      : '支配地でつながる補給拠点がありません。';
    byId('supply-factors').textContent = supply.sourceId
      ? `距離 ${points(supply.distanceLoss)} · 道路 ${points(supply.roadLoss)} · ${supply.season} ${points(supply.seasonLoss)}`
      : `季節 ${supply.season}`;
    if (supply.seaLoss) byId('supply-factors').append(' · 海上補給を経由');
    const warehouse = byId('supply-warehouse');
    warehouse.hidden = !supply.warehouseId;
    warehouse.textContent = supply.warehouseId
      ? `経由　${name(supply.warehouseId)}の補給倉庫（輸送損失 −${Math.round(supply.warehouseBonus)}pt）` : '';
    const national = byId('supply-national');
    national.hidden = !supply.national || (supply.national.foodRate === 1 && supply.national.equipmentRate === 1);
    if (!national.hidden) {
      national.textContent = `国内の物資配給　食料 ${percent(supply.national.foodRate)}・軍需品 ${percent(supply.national.equipmentRate)}`;
    }
    const bottleneck = supply.bottleneck;
    byId('supply-bottleneck').textContent = bottleneck
      ? `最大の損失区間は ${name(bottleneck.from)} → ${name(bottleneck.to)}（${bottleneck.road}・${points(bottleneck.loss)}）`
      : '';
  }

  function update(message) {
    for (const general of message.generals ?? []) generalById.set(general.id, general);
    const previousBattle = armies.get(activeId)?.battleId;
    for (const army of message.armies ?? []) {
      if (!armies.has(army.id)) registerMarker(army);
      armies.set(army.id, army);
    }
    if (message.depots) depotRows = message.depots;
    if (message.battles) battles = message.battles;
    const army = armies.get(activeId);
    if (message.type === 'march-preview') {
      if (message.requestId !== previewId || orderId || army?.battleId) return;
      forecast = message.result;
    } else if (message.type === 'military-result' && message.requestId === orderId) {
      if (message.error) {
        commandError = message.error;
        orderId = 0;
      } else clearTarget();
    } else if (message.type === 'tick' && army && destinationId && !orderId && !army.battleId) {
      requestPreview();
    }
    const enteredBattle = army?.battleId && !previousBattle;
    if (enteredBattle) {
      reportId = null;
      clearTarget();
    }
    if (army && !destinationId && !army.order) map.select(army.provinceId);
    render();
    if (enteredBattle) {
      open();
      scrollToHeading('battle-heading');
    }
  }

  render();
  return {
    update, target, select,
    dismiss() {
      activeId = null;
      reportId = null;
      picker.value = '';
      clearTarget();
      render();
    },
    placeMarkers(project, width, height) {
      const placed = new Map();
      for (const army of armies.values()) {
        const { legs, progress } = movement(army.order);
        const [x, y] = project(legs[0]?.from ?? army.provinceId, legs[0]?.to, progress);
        const key = `${Math.round(x)},${Math.round(y)}`;
        const offset = (placed.get(key) ?? 0) * 32;
        if (army.soldiers) placed.set(key, offset / 32 + 1);
        const marker = markers.get(army.id);
        marker.hidden = !army.soldiers || Boolean(army.embarked) || x < -35 || x > width + 35 || y - offset < -22 || y - offset > height + 22;
        marker.style.transform = `translate(${x}px, ${y - offset}px) translate(-50%, -50%)`;
      }
    },
  };
}
