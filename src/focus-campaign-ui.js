const focusStateText = { active:'進行中', done:'完了', candidate:'候補', locked:'前提を満たしていません' };

export function mountFocusCampaign(send) {
  const byId = id => document.getElementById(id);
  const panel = byId('focus-campaign');
  const filter = byId('focus-category');
  const route = byId('focus-route');
  const search = byId('focus-search');
  const status = byId('focus-status');
  const scroller = byId('focus-viewport');
  const graph = byId('focus-graph');
  const detail = byId('focus-description');
  const running = byId('focus-running');
  const feed = byId('focus-feedback');
  const begin = byId('focus-begin');
  const stop = byId('focus-stop');
  let model;
  let selected = '';
  let serial = 0;
  let pending = 0;
  let visible = false;
  let sentDay;
  let size = 170;
  let graphKey;
  let drag;
  let suppressClickUntil = 0;

  function focusRequest() {
    if (visible && panel.open) send({ type:'focus-campaign-state',id:selected });
  }
  function node(tag, content) {
    const result = document.createElement(tag);
    result.textContent = content;
    return result;
  }
  function selectFocus(id) {
    selected = id;
    feed.textContent = '';
    for (const button of graph.querySelectorAll('button[data-plan]')) button.setAttribute('aria-pressed',String(button.dataset.plan === id));
    focusRequest();
  }

  function drawTree() {
    if (!model) return;
    const term = search.value.trim().toLocaleLowerCase('ja');
    const visibleRows = model.rows.filter(row => (filter.value === 'all' || row.category === filter.value) &&
      (route.value === 'all' || row.route === route.value) && (status.value === 'all' || row.state === status.value) &&
      (!term || row.name.toLocaleLowerCase('ja').includes(term)));
    byId('focus-matches').textContent = visibleRows.length + '件 / ' + model.rows.length + '件';
    const key = JSON.stringify(visibleRows.map(row=>[row.id,row.state]));
    if (key === graphKey) return;
    graphKey = key;
    const depths = new Map();
    for (const row of visibleRows) {
      const nodes = depths.get(row.depth) ?? [];
      nodes.push(row);
      depths.set(row.depth,nodes);
    }
    graph.replaceChildren(...[...depths.entries()].sort(([a],[b])=>a-b).map(([depth, nodes]) => {
      const column = node('div','');
      column.className = 'focus-column';
      for (const item of nodes) {
        const button = node('button',item.name);
        button.type = 'button';
        button.dataset.plan = item.id;
        button.dataset.status = item.state;
        button.setAttribute('aria-pressed',String(item.id === selected));
        button.append(node('small',focusStateText[item.state]));
        if (item.parents.length) {
          button.append(node('small','↳ ' + item.parents.map(parent=>model.rows.find(row=>row.id===parent).name).join('・')));
        }
        column.append(button);
      }
      column.dataset.depth = depth;
      return column;
    }));
    if (!visibleRows.length) graph.append(node('p','条件に該当する方針がありません。'));
  }

  function drawDetail() {
    if (!model) return;
    const days = date => Math.max(0,Math.ceil((date - model.now) / 86400000));
    const active = model.running.map(row => node('li', row.name + ' · ' + (row.blocked || (row.phase === 'prepare' ?
      '執行まで' + days(row.next) + '日' : '施策の完了を待っています'))));
    running.replaceChildren(...(active.length ? active : [node('li','実行中の方針はありません。')]));
    const current = model.details;
    const isCurrent = current?.id === selected;
    begin.disabled = !isCurrent || Boolean(current.quote.error || pending);
    stop.hidden = !isCurrent || !current.canStop;
    stop.disabled = Boolean(pending);
    if (!isCurrent) {
      detail.textContent = '方針を選ぶと、効果、費用と前提条件を確認できます。';
      return;
    }
    const facts = [current.route === 'alternate' ? '架空ルート' : '史実に基づく方針',
      current.lane === 'works' ? '事業枠' : '政務枠', '準備' + current.days + '日'];
    if (current.repeat) facts.push(current.repeat + '日ごとに継続');
    const quote = current.quote.error || (current.quote.cost ?
      '見積 ' + current.quote.cost.toLocaleString('ja-JP') + ' リーヴル。執行日に再確認します。' : '付議準備の費用はかかりません。');
    detail.replaceChildren(node('h4',current.name),node('p',current.text),node('p',facts.join(' · ')),
      node('p',current.effect),node('p',quote));
    if (current.done) detail.append(node('p','完了 ' + current.done.count + '回'));
    if (current.failure) detail.append(node('p','前回の中断理由　' + current.failure.reason));
    if (current.parents.length) {
      const links = node('div','');
      links.className = 'focus-prereqs';
      for (const id of current.parents) {
        const parent = model.rows.find(row=>row.id===id);
        const button = node('button', '前提 · ' + parent.name);
        button.type = 'button';
        button.addEventListener('click',()=>selectFocus(id));
        links.append(button);
      }
      detail.append(links);
    }
  }

  function submit(action) {
    pending = 'focus-' + ++serial;
    feed.textContent = '';
    drawDetail();
    send({ type:'focus-campaign-order',requestId:pending,action,id:selected });
  }

  for (const element of [filter,route,search,status]) element.addEventListener(element === search ? 'input' : 'change',drawTree);
  panel.addEventListener('toggle',focusRequest);
  begin.addEventListener('click',()=>submit('start'));
  stop.addEventListener('click',()=>submit('stop'));
  graph.addEventListener('click',event=>{
    if (performance.now() < suppressClickUntil) return;
    const button = event.target.closest('button[data-plan]');
    if (button) selectFocus(button.dataset.plan);
  });
  for (const [id,difference] of [['focus-zoom-in',25],['focus-zoom-out',-25]]) {
    byId(id).addEventListener('click',()=>{
      size=Math.max(120,Math.min(270,size+difference));
      graph.style.setProperty('--focus-node-width',size+'px');
    });
  }
  scroller.addEventListener('pointerdown',event=>{
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    drag={ id:event.pointerId,x:event.clientX,y:event.clientY,left:scroller.scrollLeft,top:scroller.scrollTop };
  });
  scroller.addEventListener('pointermove',event=>{
    if (!drag || drag.id !== event.pointerId) return;
    const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
    if (!drag.moved && Math.hypot(dx,dy)<8) return;
    drag.moved=true;
    scroller.setPointerCapture(event.pointerId);
    scroller.scrollLeft=drag.left-dx;
    scroller.scrollTop=drag.top-dy;
  });
  for (const event of ['pointerup','pointercancel','lostpointercapture','pointerleave']) scroller.addEventListener(event,()=>{
    if (drag?.moved) suppressClickUntil=performance.now()+150;
    drag=null;
  });
  return {
    update(message, isVisible) {
      visible=isVisible;
      if (message.strategy) panel.hidden=!message.strategy.focusCampaign;
      if (!visible || panel.hidden) return;
      if (message.type==='focus-campaign-state') {
        if (message.requestId && message.requestId===pending) {
          pending=0;
          feed.textContent=message.result.error ?? (message.result.title+'。'+message.result.detail);
        }
        const next=message.view;
        if (!next) {
          model=null;
          graph.replaceChildren();
          detail.textContent='この国には拡張方針ツリーがありません。';
          running.replaceChildren();
          begin.disabled=true;
          stop.hidden=true;
          return;
        }
        if (next.actor!==model?.actor) {
          graphKey=null;
          if (!next.rows.some(row=>row.id===selected)) selected='';
        }
        model=next;
        byId('focus-country').textContent=next.country;
        if (filter.options.length===1) {
          for(const [id,name] of Object.entries(next.categories)) filter.add(new Option(name,id));
        }
        drawTree();
        drawDetail();
        return;
      }
      if (message.type==='governance-denied' && pending && message.requestId===pending) {
        pending=0;
        feed.textContent=message.result.error;
        drawDetail();
      }
      const day = message.strategy ? Math.floor(message.strategy.stamp / 86400000) : undefined;
      if (message.type==='governance-state' || message.type==='governance-result' || day!==undefined && day!==sentDay) {
        sentDay=day;
        focusRequest();
      }
    },
    activate() { focusRequest(); },
  };
}
