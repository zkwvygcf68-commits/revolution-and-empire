const formationNumber = new Intl.NumberFormat('ja-JP');

export function mountStateFormation(initial, send) {
  const node = id => document.getElementById(id);
  const panel = node('state-formation-panel');
  if (!initial.worldRelations?.statehood) return { update() {} };
  panel.hidden = false;
  const choose = node('state-formation-plan');
  const route = node('state-formation-route');
  const measure = node('state-formation-check');
  const confirm = node('state-formation-sign');
  const alert = node('state-formation-feedback');
  const conditions = node('state-formation-conditions');
  const agreements = node('state-formation-agreements');
  const names = new Map(initial.definitions.countries.map(row => [row.id, row.short]));
  let options = [];
  let quote;
  let currentOrder;
  let request = 0;
  let revision = initial.worldRelations.statehood.formationRevision;
  let governance = initial.governance;
  let ended = initial.time.ended;
  const humanMaySign = () => !ended && (governance.mode === 'direct' ||
    governance.mode === 'partial' && !governance.permissions?.diplomacy?.enabled);
  const title = id => names.get(id) ?? id;

  function populate(element, items) {
    const previous = element.value;
    element.replaceChildren(...items.map(({ id, name }) => new Option(name, id)));
    if (items.some(row => row.id === previous)) element.value = previous;
  }

  function setRoutes() {
    const plan = options.find(row => row.id === choose.value);
    populate(route, plan?.routes.map(item => ({ id: item.value, name: item.name })) ?? []);
    node('state-formation-plan-note').textContent = plan ? plan.goal + '。交渉開始 ' + plan.from + '。' : '発議できる構想がありません。';
    measure.disabled = !plan;
  }

  function clearQuote() {
    currentOrder = null;
    quote = null;
    confirm.disabled = true;
    alert.textContent = '';
    conditions.replaceChildren();
  }

  function render(view) {
    const before = choose.value;
    options = view.options;
    populate(choose, options.map(row => ({ id: row.id, name: row.name + (row.alternate ? '（IF）' : '') })));
    setRoutes();
    if (before !== choose.value) clearQuote();
    agreements.replaceChildren(...view.agreements.map(row => {
      const li = document.createElement('li');
      li.textContent = [row.name, row.routeName, ...row.names, '承認 ' + row.recognition.length + 'か国'].join(' · ');
      if (row.canWithdraw && humanMaySign()) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'path-button';
        button.textContent = '協定を離脱';
        button.addEventListener('click', () => preview({ action: 'withdraw', formation: row.id }));
        li.append(' ', button);
      }
      return li;
    }));
  }

  function preview(order) {
    clearQuote();
    currentOrder = order;
    send({ type: 'statehood-preview', requestId: --request, ...order });
  }

  function showQuote(result) {
    const rows = result.seats?.map(row => row.name + '　' + title(row.owner) + (row.controlled ? 'が支配' : '・支配条件未達')) ?? [];
    for (const vote of result.votes ?? []) rows.push(title(vote.id) + 'の署名評価 ' + vote.score + '／必要 ' + vote.required);
    if (result.recognition) rows.push('第三国承認 ' + result.recognition.length + '／必要 ' + result.minimum +
      (result.recognition.length ? '　' + result.recognition.map(title).join('、') : ''));
    if (result.transfer) rows.push('統合により移管される州 ' + result.transfer + '州');
    rows.push(...(result.requirements ?? []));
    conditions.replaceChildren(...rows.map(text => {
      const row = document.createElement('li');
      row.textContent = text;
      return row;
    }));
    alert.textContent = result.error ?? (currentOrder.action === 'withdraw' ? result.name + 'から離脱します。' :
      result.name + 'の署名条件を満たしています。行政費 ' + formationNumber.format(result.cost) + 'リーヴル。');
    quote = result.error ? null : result;
    confirm.disabled = !quote || !humanMaySign();
  }

  panel.addEventListener('toggle', () => {
    if (panel.open) send({ type: 'state-formation-list' });
  });
  choose.addEventListener('change', () => { clearQuote(); setRoutes(); });
  route.addEventListener('change', clearQuote);
  measure.addEventListener('click', () => preview({ action: 'form', formation: choose.value, route: route.value }));
  confirm.addEventListener('click', () => {
    if (quote && humanMaySign() && window.confirm(quote.name + 'の協定を' + (currentOrder.action === 'withdraw' ? '終了' : '締結') + 'しますか？')) {
      confirm.disabled = true;
      send({ type: 'statehood-order', requestId: --request, ...currentOrder });
    }
  });
  return {
    update(message) {
      if (message.time) ended = message.time.ended;
      if (message.type === 'governance-state') {
        governance = message.view;
        confirm.disabled = !quote || !humanMaySign();
        if (panel.open) send({ type: 'state-formation-list' });
      }
      for (const row of message.identities ?? []) names.set(row.id, row.short);
      const changed = message.worldRelations?.statehood?.formationRevision;
      if (changed !== undefined && changed !== revision) {
        revision = changed;
        if (panel.open && !message.formations) send({ type: 'state-formation-list' });
      }
      if (message.type === 'state-formation-list') render(message.view);
      if (message.formations) render(message.formations);
      if (message.requestId !== request || !currentOrder) return;
      if (message.type === 'statehood-result' && message.preview) showQuote(message.result);
      else if (message.type === 'statehood-result' || message.type === 'governance-denied') {
        clearQuote();
        alert.textContent = message.result.error ?? message.result.title;
      }
    },
  };
}
