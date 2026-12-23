const statuteFormat = value => value.toLocaleString('ja-JP');
const statuteDate = timestamp => new Date(timestamp).toISOString().slice(0, 10);
const statuteAuthorities = { ordinary:'通常の採決', decree:'勅令・執行機関', emergency:'非常権限',
  historical:'歴史上の決定', legacy:'旧セーブから継承' };
const statuteStages = { debate:'審議中', assent:'裁可待ち', implementation:'施行準備中' };
const statuteRates = { tax:'徴税', harvest:'収穫', upkeep:'行政費', research:'研究の進捗',
  recruit:'一度の編成で訓練できる兵員数', training:'訓練期間', spoilage:'食料の腐敗率', education:'教育支出' };

function statuteTallies(ballot) {
  const tally = (name, row) => `${name}　賛成 ${row.yes}／必要 ${row.required}` +
    (row.total === undefined ? '' : `・反対 ${row.no}・棄権 ${row.abstain}・出席 ${row.attending}／定足数 ${row.quorum}`);
  if (ballot.chambers) return [tally('庶民院',ballot.chambers.commons),tally('貴族院',ballot.chambers.lords)];
  if (ballot.kind === 'decree') return [ballot.name + 'による勅令手続き'];
  return [tally(ballot.name ?? '旧方式の記録',ballot)];
}

export function mountStatutes(send, submit) {
  const panel = document.getElementById('pol-statutes');
  const filter = document.getElementById('pol-statute-family');
  const summary = document.getElementById('pol-statute-summary');
  const agenda = document.getElementById('pol-statute-agenda');
  const laws = document.getElementById('pol-statute-laws');
  const archive = document.getElementById('pol-statute-archive');
  const ledger = document.getElementById('pol-statute-ledger');
  let section = 'tax';
  let requested;
  let available = false;
  let readOnly = false;

  function fetch() {
    if (available && panel.open) send({ type: 'statutes-state', family: section });
  }

  function paragraph(parent, value) {
    const node = document.createElement('p');
    node.textContent = value;
    parent.append(node);
  }

  function button(parent, label, command, disabled = false) {
    const node = document.createElement('button');
    node.className = 'path-button';
    node.type = 'button';
    node.textContent = label;
    node.disabled = readOnly || disabled;
    node.addEventListener('click', () => submit(command));
    parent.append(node);
  }

  function render(view) {
    if (!view || !panel.open) return;
    if (!filter.options.length) filter.replaceChildren(...view.groups.map(row => new Option(row.name, row.id)));
    filter.value = view.group;
    summary.replaceChildren();
    paragraph(summary, view.country + 'の現行制度　' + view.current);
    if (view.prior) paragraph(summary, statuteDate(view.prior.at) + '施行 · ' +
      (statuteAuthorities[view.prior.authority] ?? '成立経路の記録なし') + (view.prior.ground ? ' · ' + view.prior.ground : ''));
    paragraph(summary, view.background);
    agenda.replaceChildren();
    if (view.agenda) {
      const { name, phase, days, blocked, spent, negotiations, filing, ballot, assent } = view.agenda;
      paragraph(agenda, name + '　' + statuteStages[phase] + '　残り' + days + '日');
      paragraph(agenda, '支出済み ' + statuteFormat(spent) + (blocked ? '　停止中　' + blocked : ''));
      if (filing) for (const row of statuteTallies(filing)) paragraph(agenda, '提出時の見込み · ' + row);
      if (ballot) for (const row of statuteTallies(ballot)) paragraph(agenda, '採決の記録 · ' + row);
      if (assent) paragraph(agenda, assent.name + (assent.granted ? 'を取得済み' : 'は得られませんでした'));
      for (const faction of negotiations) button(agenda, faction.name + 'と交渉 · ' + statuteFormat(faction.cost),
        { action: 'negotiate', faction: faction.id });
      if (phase === 'debate') button(agenda, '法案を取り下げる', { action: 'withdraw' });
    }

    laws.replaceChildren(...view.laws.map(law => {
      const item = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = law.name + (law.active ? '　施行中' : '');
      item.append(name);
      paragraph(item, law.description);
      const rates = Object.entries(statuteRates).filter(([key]) => typeof law.effects[key] === 'number')
        .map(([key, label]) => {
          const change = law.effects[key] * 100;
          return label + ' ' + (change > 0 ? '+' : '') + change.toLocaleString('ja-JP', { maximumFractionDigits:2 }) + '%';
        });
      if (rates.length) paragraph(item, rates.join(' ／ '));
      paragraph(item, '審議 ' + law.debate + '日 · 施行準備 ' + law.implementation + '日 · 必要な行政能力 ' +
        Math.round(law.administration * 100) + '%');
      paragraph(item, '付議費 ' + statuteFormat(law.deposit) + ' · 施行費込み ' + statuteFormat(law.cost));
      const ballot = law.ballot;
      if (ballot) {
        for (const row of statuteTallies(ballot)) paragraph(item, '見込み · ' + row);
        if (ballot.assent.required) paragraph(item, ballot.assent.name + (ballot.assent.granted ? ' · 見込みあり' : ' · 見込みなし'));
        const opponents = ballot.votes.filter(vote => !vote.yes).map(vote => vote.name);
        if (opponents.length) paragraph(item, '反対の利益集団　' + opponents.join('・'));
        if (ballot.error) paragraph(item, '現在の見込み · ' + ballot.error);
      }
      for (const rule of law.needs ?? []) paragraph(item, (rule.met ? '達成　' : '未達　') + rule.text);
      if (law.error) paragraph(item, law.error);
      button(item, law.active ? '廃止を提案 · ' + law.name : '提出 · ' + law.name,
        { action: law.active ? 'repeal' : 'file', law: law.id }, Boolean(law.error));
      if (law.emergency && !law.active) {
        paragraph(item, '非常権限 · ' + (law.emergency.error || '即時施行。正統性の低下と時間差の反発を伴います。'));
        button(item, '非常権限を使う · ' + law.name, { action:'emergency', law:law.id }, Boolean(law.emergency.error));
      }
      return item;
    }));
    const statuses = { enacted: '施行', rejected: '否決・失効', withdrawn: '撤回', expired:'失効' };
    archive.replaceChildren(...view.archive.map(row => {
      const item = document.createElement('li');
      item.textContent = statuteDate(row.at) + '　' + row.name + '　' + statuses[row.status];
      paragraph(item, (statuteAuthorities[row.authority] ?? '旧方式の記録') + ' · ' + row.detail);
      if (row.ballot) for (const line of statuteTallies(row.ballot)) paragraph(item,line);
      if (row.assent) paragraph(item, statuteDate(row.assent.at) + ' · ' + row.assent.name + (row.assent.granted ? 'あり' : 'なし'));
      return item;
    }));
    ledger.hidden = !view.archive.length;
  }

  filter.addEventListener('change', () => {
    section = filter.value;
    fetch();
  });
  panel.addEventListener('toggle', fetch);

  return {
    open(family) {
      section = family;
      panel.open = true;
      fetch();
      panel.querySelector('summary').focus();
    },
    update(data) {
      if (data.type === 'statutes-state' && data.view?.group === section) {
        render(data.view);
      }
      const control = data.governance ?? (data.type === 'governance-state' ? data.view : undefined);
      if (control) readOnly = ['spectator', 'delegated'].includes(control.mode) ||
        control.mode === 'partial' && Boolean(control.permissions?.politics?.enabled);
      if (data.type === 'governance-state') fetch();
      const state = data.politics?.institutions?.legislation;
      if (data.politics) {
        available = Boolean(state);
        panel.hidden = !available;
        const key = state && [state.actor, state.day, state.agenda, readOnly].join('|');
        if (key !== requested || ['politics-result', 'governance-state'].includes(data.type)) {
          requested = key;
          fetch();
        }
      }
    },
  };
}
