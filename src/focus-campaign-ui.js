import { focusCardHeight, focusCardWidth, focusTreeLayout, paintFocusTree } from './focus-tree.js';
import { historicArtworkForEvent, openingPortrait, renderHistoricArt } from './historic-art.js';

const focusStateText = { active:'進行中', done:'完了', candidate:'採択可能', locked:'未解放', interrupted:'中断' };
const focusSigns = { politics:'法', finance:'会', diplomacy:'盟', military:'陸', navy:'海', colonies:'港', industry:'工', research:'研' };

export function mountFocusCampaign(send) {
  const byId = id => document.getElementById(id);
  const panel = byId('focus-campaign');
  const filter = byId('focus-category');
  const route = byId('focus-route');
  const search = byId('focus-search');
  const status = byId('focus-status');
  const scroller = byId('focus-viewport');
  const space = byId('focus-space');
  const graph = byId('focus-graph');
  const edges = byId('focus-edges');
  const minimap = byId('focus-minimap');
  const detail = byId('focus-description');
  const running = byId('focus-running');
  const archive = byId('legacy-focus-record');
  const feed = byId('focus-feedback');
  const begin = byId('focus-begin');
  const stop = byId('focus-stop');
  const locate = byId('focus-locate');
  const jump = byId('focus-detail-link');
  let model, layout, treeKey;
  let selected = '', pinned = '', serial = 0, pending = 0, visible = false, sentDay;
  let scale = 1, frame = 0, suppressClickUntil = 0;
  const points = new Map();
  let gesture;

  function focusRequest() {
    if (visible && !panel.hidden && panel.open) send({ type:'focus-campaign-state',id:selected });
  }

  function node(tag, content, className) {
    const result = document.createElement(tag);
    if (content) result.textContent = content;
    if (className) result.className = className;
    return result;
  }

  function button(text, action) {
    const result = node('button',text);
    result.type = 'button';
    result.addEventListener('click',action);
    return result;
  }

  function selectFocus(id, reveal = false) {
    selected = id;
    if (reveal && !layout?.cards.has(id)) pinned = id;
    feed.textContent = '';
    drawTree();
    drawDetail();
    if (layout?.cards.has(id) && scale < .78) {
      scale = .78;
      syncScale();
    }
    centerSelection();
    if (reveal) {
      const card = graph.querySelector(`[data-plan="${CSS.escape(id)}"]`);
      (card ?? byId('focus-inspector')).focus({ preventScroll: Boolean(card) });
    }
    focusRequest();
  }

  function drawTree() {
    if (!model || !panel.open) return;
    const term = search.value.trim().toLocaleLowerCase('ja');
    const matches = new Set(model.rows.filter(row => (filter.value === 'all' || row.category === filter.value) &&
      (route.value === 'all' || row.route === route.value) && (status.value === 'all' || row.state === status.value) &&
      (!term || (row.name + ' ' + row.id).toLocaleLowerCase('ja').includes(term))).map(row => row.id));
    byId('focus-matches').textContent = matches.size + '件 / ' + model.rows.length + '件';
    const key = JSON.stringify([pinned, [...matches], model.rows.map(row => [row.id,row.state])]);
    if (key !== treeKey) {
      treeKey = key;
      layout = focusTreeLayout(model.rows,model.categories,matches,pinned);
      const layers = layout.bands.map(band => {
        const label = node('h4',band.title,'focus-band-label');
        label.style.top = band.y + 9 + 'px';
        return label;
      });
      for (const card of layout.cards.values()) {
        const { row, x, y, context } = card;
        const token = node('button',null,'focus-node');
        token.type = 'button';
        token.dataset.plan = row.id;
        token.dataset.status = row.state;
        token.dataset.route = row.route;
        token.toggleAttribute('data-context',context);
        token.style.left = x + 'px';
        token.style.top = y + 'px';
        token.setAttribute('aria-pressed',String(row.id === selected));
        const symbol = node('span',focusSigns[row.category],'focus-symbol');
        symbol.setAttribute('aria-hidden','true');
        const name = node('strong',row.name);
        const label = focusStateText[row.state] + ' · ' + (row.route === 'alternate' ? 'IF' : '史実') +
          (row.group ? ' · 排他' : '') + (context ? ' · 関連' : '');
        token.append(symbol,name,node('small',label));
        layers.push(token);
      }
      if (!layout.cards.size) layers.push(node('p','条件に該当する国家方針がありません。','focus-empty'));
      graph.replaceChildren(...layers);
      graph.style.width = layout.width + 'px';
      graph.style.height = layout.height + 'px';
      scroller.style.setProperty('--focus-content-height',layout.height + 'px');
      syncScale();
    }
    for (const token of graph.querySelectorAll('button[data-plan]')) {
      token.setAttribute('aria-pressed',String(token.dataset.plan === selected));
    }
    locate.disabled = !layout.cards.has(selected);
    drawSoon();
  }

  function drawDetail() {
    if (!model) return;
    const days = date => Math.max(0,Math.ceil((date - model.now) / 86400000));
    const active = model.running.map(row => {
      const item = node('li');
      const progress = row.blocked || (row.phase === 'prepare' ? '執行まで' + days(row.next) + '日' : '施策の完了を待っています');
      item.append(button(row.name,()=>selectFocus(row.id,true)),node('span',progress));
      return item;
    });
    running.replaceChildren(...(active.length ? active : [node('li','実行中の方針はありません。')]));

    archive.hidden = !model.archive.length && !model.legacy.length;
    const legacy = model.legacy.map(row=>node('li',row.name + ' · ' + (row.finish === undefined ? '完了' : '完了まで' + days(row.finish) + '日')));
    const retired = model.archive.map(row => {
      const entry = node('li');
      entry.append(button(row.name,()=>selectFocus(row.id,true)),node('span',row.active ? '進行中' : row.done ? '完了' : '中断'));
      return entry;
    });
    byId('legacy-focus-history').replaceChildren(...retired,...legacy);

    const current = model.details;
    const isCurrent = current?.id === selected;
    begin.disabled = !isCurrent || Boolean(current.quote.error || pending);
    stop.hidden = !isCurrent || !current.canStop;
    stop.disabled = Boolean(pending);
    jump.disabled = !selected;
    const illustration = byId('focus-art');
    if (!isCurrent) {
      illustration.hidden = true;
      detail.textContent = selected ? '方針の条件を確認中です。' : '方針を選ぶと、前提条件、費用、準備期間と効果を確認できます。';
      return;
    }

    const eventArt = historicArtworkForEvent(current.event);
    const portrait = openingPortrait(model.actor);
    illustration.hidden = !eventArt && !portrait;
    renderHistoricArt(illustration,eventArt ?? portrait?.id, { shape:'auto',miniature:true });
    illustration.dataset.context = eventArt ? '関連史料' : '開幕時の肖像';
    const facts = [current.route === 'alternate' ? 'IFルート' : '史実に基づく方針',
      current.lane === 'works' ? '事業枠' : '政務枠', '準備' + current.days + '日'];
    if (current.year) facts.push(current.year + '年以降');
    if (current.repeat) facts.push(current.repeat + '日ごとに継続');
    const cash = current.quote.cost;
    detail.replaceChildren(node('h4',current.name),node('p',facts.join(' · '),'focus-facts'),
      node('p',current.context ?? current.text));
    if (current.context && current.context !== current.text) detail.append(node('p',current.text));
    if (current.effect) detail.append(node('p',current.effect));
    if (cash !== undefined) detail.append(node('p',cash ?
      '執行費の見積もり ' + cash.toLocaleString('ja-JP') + 'リーヴル。執行日に再確認します。' : '採択時の徴収はありません。'));
    if (current.quote.error) detail.append(node('p',current.quote.error,'focus-blocked'));
    if (current.done) detail.append(node('p','完了 ' + current.done.count + '回'));
    if (current.failure) detail.append(node('p','中断理由　' + current.failure.reason,'focus-blocked'));
    if (current.active) detail.append(node('p',current.active.blocked || (current.active.phase === 'prepare' ?
      '執行まで' + days(current.active.next) + '日' : '施策の完了を待っています'),'focus-progress'));
    if (current.archived) return;

    function listRelations(label, ids, prefix) {
      if (!ids.length) return;
      const links = node('div',null,'focus-prereqs');
      for (const id of ids) {
        const related = model.rows.find(row => row.id === id);
        const caption = prefix + ' · ' + related.name + ' · ' + focusStateText[related.state];
        links.append(button(caption,()=>selectFocus(id,true)));
      }
      detail.append(node('h5',label), links);
    }
    listRelations('すべて必要（AND）',current.parents,'前提');
    for (const group of current.any) listRelations('いずれか1つが必要（OR）',group,'選択前提');
    const rivals = current.group ? model.rows.filter(row => row.group === current.group && row.id !== current.id).map(row => row.id) : [];
    listRelations('同時に採択できない方針',rivals,'排他');
  }

  function syncScale() {
    if (!layout) return;
    space.style.width = Math.ceil(layout.width * scale) + 'px';
    space.style.height = Math.ceil(layout.height * scale) + 'px';
    graph.style.transform = 'scale(' + scale + ')';
    byId('focus-zoom-level').textContent = Math.round(scale * 100) + '%';
    drawSoon();
  }

  function zoom(next, screenX = scroller.clientWidth / 2, screenY = scroller.clientHeight / 2) {
    const x = (scroller.scrollLeft + screenX) / scale, y = (scroller.scrollTop + screenY) / scale;
    scale = Math.max(.06,Math.min(1.7,next));
    syncScale();
    scroller.scrollTo(x * scale - screenX,y * scale - screenY);
  }

  function centerSelection() {
    const card = layout?.cards.get(selected);
    if (!card) return;
    scroller.scrollTo((card.x + focusCardWidth/2)*scale-scroller.clientWidth/2,
      (card.y + focusCardHeight/2)*scale-scroller.clientHeight/2);
  }

  function miniGeometry() {
    const { clientWidth:width,clientHeight:height } = minimap;
    const ratio = Math.min((width-8)/layout.width,(height-8)/layout.height);
    return { ratio, x:(width-layout.width*ratio)/2, y:(height-layout.height*ratio)/2 };
  }

  function canvasContext(canvas) {
    const { clientWidth:w,clientHeight:h } = canvas;
    const ratio = Math.min(2,devicePixelRatio || 1);
    const width = Math.ceil(w * ratio), height = Math.ceil(h * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext('2d');
    context.setTransform(ratio,0,0,ratio,0,0);
    context.clearRect(0,0,w,h);
    return context;
  }

  function drawSoon() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!visible || !panel.open || !layout || !scroller.clientWidth) return;
      const context = canvasContext(edges);
      context.translate(-scroller.scrollLeft,-scroller.scrollTop);
      context.scale(scale,scale);
      paintFocusTree(context,layout,selected);

      const map = canvasContext(minimap);
      const { ratio, x, y } = miniGeometry();
      map.save();
      map.translate(x,y);
      map.scale(ratio,ratio);
      paintFocusTree(map,layout,selected);
      for (const card of layout.cards.values()) {
        map.fillStyle = card.row.id === selected ? '#f2d594' : card.row.route === 'alternate' ? '#af9ccf' : '#9aa998';
        map.fillRect(card.x,card.y,focusCardWidth,focusCardHeight);
      }
      map.restore();
      map.strokeStyle = '#ffe29f';
      map.strokeRect(x + scroller.scrollLeft / scale * ratio,y + scroller.scrollTop / scale * ratio,
        Math.min(layout.width,scroller.clientWidth / scale)*ratio,Math.min(layout.height,scroller.clientHeight / scale)*ratio);
    });
  }

  function submit(action) {
    pending = 'focus-' + ++serial;
    feed.textContent = '';
    drawDetail();
    send({ type:'focus-campaign-order',requestId:pending,action,id:selected });
  }

  for (const element of [filter,route,search,status]) element.addEventListener(element === search ? 'input' : 'change',() => {
    pinned = '';
    drawTree();
    scroller.scrollTo(0,0);
  });
  panel.addEventListener('toggle',() => { focusRequest(); drawSoon(); });
  begin.addEventListener('click',()=>submit('start'));
  stop.addEventListener('click',()=>submit('stop'));
  locate.addEventListener('click',centerSelection);
  jump.addEventListener('click',()=>byId('focus-inspector').focus());
  graph.addEventListener('click',event=>{
    if (event.detail && performance.now() < suppressClickUntil) return;
    const token = event.target.closest('button[data-plan]');
    if (token) selectFocus(token.dataset.plan);
  });
  byId('focus-zoom-in').addEventListener('click',()=>zoom(scale*1.25));
  byId('focus-zoom-out').addEventListener('click',()=>zoom(scale/1.25));
  byId('focus-fit').addEventListener('click',() => {
    if (!layout) return;
    const best = Math.min(1,scroller.clientWidth/layout.width,scroller.clientHeight/layout.height);
    // An overview may be smaller than interactive zoom. The minimap and zoom buttons remain accessible.
    scale = Math.max(.06,best);
    syncScale();
    scroller.scrollTo(0,0);
  });
  scroller.addEventListener('scroll',drawSoon,{ passive:true });
  new ResizeObserver(drawSoon).observe(scroller);
  scroller.addEventListener('wheel',event => {
    if (!layout) return;
    event.preventDefault();
    const bounds = scroller.getBoundingClientRect();
    zoom(scale * (event.deltaY < 0 ? 1.12 : 1/1.12),event.clientX-bounds.left,event.clientY-bounds.top);
  },{ passive:false });

  function pointerCenter() {
    const [a,b] = points.values();
    return b ? { x:(a.x+b.x)/2, y:(a.y+b.y)/2, distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)) } : a;
  }
  function beginGesture() {
    if (!points.size) { gesture = null; return; }
    gesture = { start:pointerCenter(), left:scroller.scrollLeft, top:scroller.scrollTop, scale, moved:points.size>1 };
  }
  scroller.addEventListener('pointerdown',event => {
    if (event.button !== 0 || points.size === 2) return;
    if (!points.size) suppressClickUntil = 0;
    points.set(event.pointerId,{ x:event.clientX,y:event.clientY });
    beginGesture();
  });
  scroller.addEventListener('pointermove',event => {
    if (!points.has(event.pointerId)) return;
    points.set(event.pointerId,{ x:event.clientX,y:event.clientY });
    const position = pointerCenter();
    const { start } = gesture;
    const dx = position.x - start.x, dy = position.y - start.y;
    if (!gesture.moved && Math.hypot(dx,dy) < 7) return;
    gesture.moved = true;
    for (const id of points.keys()) if (!scroller.hasPointerCapture(id)) scroller.setPointerCapture(id);
    if (points.size === 2) {
      const bounds = scroller.getBoundingClientRect();
      const x = start.x - bounds.left, y = start.y - bounds.top;
      scale = Math.max(.06,Math.min(1.7,gesture.scale * position.distance / start.distance));
      syncScale();
      scroller.scrollTo((gesture.left+x)*scale/gesture.scale-x-dx,(gesture.top+y)*scale/gesture.scale-y-dy);
    } else scroller.scrollTo(gesture.left-dx,gesture.top-dy);
  });
  function endGesture(event) {
    if (!points.delete(event.pointerId)) return;
    if (gesture.moved) suppressClickUntil = performance.now()+240;
    beginGesture();
  }
  for (const type of ['pointerup','pointercancel','lostpointercapture']) scroller.addEventListener(type,endGesture);
  scroller.addEventListener('pointerleave',event => {
    if (!scroller.hasPointerCapture(event.pointerId)) endGesture(event);
  });
  minimap.addEventListener('click',event => {
    if (!layout) return;
    const box = minimap.getBoundingClientRect();
    const { ratio,x,y } = miniGeometry();
    scroller.scrollTo((event.clientX-box.left-x)*scale/ratio-scroller.clientWidth/2,
      (event.clientY-box.top-y)*scale/ratio-scroller.clientHeight/2);
  });
  minimap.addEventListener('keydown',event => {
    const step = { ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1] }[event.key];
    if (!step) return;
    event.preventDefault();
    scroller.scrollBy(step[0]*scroller.clientWidth/3,step[1]*scroller.clientHeight/3);
  });

  return {
    update(message, isVisible) {
      visible = isVisible;
      if (message.strategy) panel.hidden = !message.strategy.focusCampaign;
      if (message.type === 'focus-campaign-state' && message.requestId === pending && message.result) {
        pending = 0;
        feed.textContent = message.result.error ?? (message.result.title + '。' + message.result.detail);
      }
      if (!visible || panel.hidden) return;
      if (message.type === 'focus-campaign-state') {
        const next = message.view;
        if (!next) {
          model = null;
          layout = null;
          graph.replaceChildren(node('p','この国には国家方針ツリーがありません。','focus-empty'));
          running.replaceChildren();
          detail.replaceChildren();
          archive.hidden = true;
          begin.disabled = true;
          stop.hidden = true;
          return;
        }
        if (next.actor !== model?.actor) {
          treeKey = null;
          pinned = '';
          selected = '';
          scale = 1;
          scroller.scrollTo(0,0);
        }
        model = next;
        byId('focus-country').textContent = next.country;
        if (filter.options.length === 1) {
          for (const [id,name] of Object.entries(next.categories)) filter.add(new Option(name,id));
        }
        drawTree();
        drawDetail();
        return;
      }
      if (message.type === 'governance-denied' && pending && message.requestId === pending) {
        pending = 0;
        feed.textContent = message.result.error;
        drawDetail();
      }
      const day = message.strategy ? Math.floor(message.strategy.stamp / 86400000) : undefined;
      if (message.type === 'governance-state' || message.type === 'governance-result' || day !== undefined && day !== sentDay) {
        sentDay = day;
        focusRequest();
      }
    },
    activate() { focusRequest(); },
  };
}
