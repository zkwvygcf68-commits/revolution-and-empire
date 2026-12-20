const statuteFormat = value => value.toLocaleString('ja-JP');
const statuteDate = timestamp => new Date(timestamp).toISOString().slice(0, 10);

export function mountStatutes(send, submit) {
  const panel = document.getElementById('pol-statutes');
  const filter = document.getElementById('pol-statute-family');
  const summary = document.getElementById('pol-statute-summary');
  const agenda = document.getElementById('pol-statute-agenda');
  const laws = document.getElementById('pol-statute-laws');
  const archive = document.getElementById('pol-statute-archive');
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
    paragraph(summary, view.background);
    agenda.replaceChildren();
    if (view.agenda) {
      const { name, phase, days, blocked, spent, negotiations } = view.agenda;
      paragraph(agenda, name + '　' + (phase === 'debate' ? '審議中' : '可決・施行準備中') + '　残り' + days + '日');
      paragraph(agenda, '支出済み ' + statuteFormat(spent) + (blocked ? '　停止中　' + blocked : ''));
      for (const faction of negotiations) button(agenda, faction.name + 'と交渉 · ' + statuteFormat(faction.cost),
        { action: 'negotiate', faction: faction.id });
      button(agenda, '法案を取り下げる', { action: 'withdraw' });
    }

    laws.replaceChildren(...view.laws.map(law => {
      const item = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = law.name + (law.active ? '　施行中' : '');
      item.append(name);
      paragraph(item, law.description);
      paragraph(item, '審議 ' + law.debate + '日 · 施行準備 ' + law.implementation + '日 · 必要な行政能力 ' +
        Math.round(law.administration * 100) + '%');
      paragraph(item, '付議費 ' + statuteFormat(law.deposit) + ' · 施行費込み ' + statuteFormat(law.cost));
      const ballot = law.ballot;
      if (ballot) {
        paragraph(item, (law.active ? '廃止案' : '提出案') + 'の賛成 ' + ballot.yes + ' / 必要 ' + ballot.required +
          (ballot.chambers ? ' · 庶民院 ' + ballot.chambers.commons.yes + ' / ' + ballot.chambers.commons.required +
          ' · 貴族院 ' + ballot.chambers.lords.yes + ' / ' + ballot.chambers.lords.required +
          ' · 裁可 ' + (ballot.chambers.assent ? '見込みあり' : '見込みなし') : ''));
        const opponents = ballot.votes.filter(vote => !vote.yes).map(vote => vote.name);
        if (opponents.length) paragraph(item, '反対　' + opponents.join('・'));
      }
      for (const rule of law.needs ?? []) paragraph(item, (rule.met ? '達成　' : '未達　') + rule.text);
      if (law.error) paragraph(item, law.error);
      button(item, law.active ? '廃止を提案 · ' + law.name : '提出 · ' + law.name,
        { action: law.active ? 'repeal' : 'file', law: law.id }, Boolean(law.error));
      return item;
    }));
    const statuses = { enacted: '施行', rejected: '否決・失効', withdrawn: '撤回' };
    archive.replaceChildren(...view.archive.map(row => {
      const item = document.createElement('li');
      item.textContent = statuteDate(row.at) + '　' + row.name + '　' + statuses[row.status] + '　' + row.detail;
      return item;
    }));
    archive.hidden = !view.archive.length;
  }

  filter.addEventListener('change', () => {
    section = filter.value;
    fetch();
  });
  panel.addEventListener('toggle', fetch);

  return {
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
