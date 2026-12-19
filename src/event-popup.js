import { historicArtworkForEvent, renderHistoricArt } from './historic-art.js';
const eventDate = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'long', timeZone: 'UTC' });

export function historyDispatchQueue(events, actor, filter, hidden = new Set()) {
  return events.filter(event => {
    if (hidden.has(event.id)) return false;
    if (!event.chronicle) return event.manual && !event.selected;
    return filter !== 'decisions' && (filter === 'public' || event.countryId === actor);
  }).sort((a, b) => Number(Boolean(a.chronicle)) - Number(Boolean(b.chronicle)) ||
    a.opened - b.opened || a.id.localeCompare(b.id));
}

export function mountHistoryDispatch(initial, launch, send) {
  const node = id => document.getElementById(id);
  const dialog = node('history-dispatch');
  const trigger = node('open-history-dispatch');
  const filter = node('history-dispatch-filter');
  const body = node('history-dispatch-options');
  const feedback = node('history-dispatch-feedback');
  const scenario = initial.definitions.scenario;
  const actor = scenario.playerCountryId ?? 'fr';
  let observed = initial.governance?.mode === 'spectator' ? initial.governance.nation.id : actor;
  const key = 're-history-dispatch:' + scenario.id + ':' + (launch.save?.seed ?? launch.seed ?? '');
  function preference() {
    try { return JSON.parse(localStorage.getItem(key)) ?? {}; } catch { return {}; }
  }
  const saved = preference();
  const dismissed = new Set(Array.isArray(saved.dismissed) ? saved.dismissed : []);
  if (['decisions', 'national', 'public'].includes(saved.filter)) filter.value = saved.filter;
  const write = () => {
    try { localStorage.setItem(key, JSON.stringify({ dismissed: [...dismissed], filter: filter.value })); } catch { /* private mode */ }
  };
  let events = initial.strategy.events;
  let quality = initial.quality;
  let ended = initial.time.ended;
  let active;
  let pending;
  let sequence = 0;
  let signature = '';
  const stamp = event => event.id + ':' + event.opened;
  const shown = new Set((initial.restored ? events : []).map(stamp));
  const forCurrentFilter = () => historyDispatchQueue(ended ? [] : events, observed, filter.value,
    new Set(events.filter(event => event.chronicle && dismissed.has(stamp(event))).map(event => event.id)));
  const text = (tag, value) => {
    const element = document.createElement(tag);
    element.textContent = value;
    return element;
  };
  function present(event) {
    active = event.id;
    shown.add(stamp(event));
    node('history-dispatch-title').textContent = event.title;
    node('history-dispatch-meta').textContent = [eventDate.format(event.opened), event.text,
      event.chronicle ? '史料' : '決定期限 ' + eventDate.format(event.expires)].join(' · ');
    node('history-dispatch-text').textContent = event.detail || '取るべき方針を選んでください。';
    renderHistoricArt(node('history-dispatch-art'), historicArtworkForEvent(event.id), { shape: 'document', label: event.title, credit: true });
    const nextSignature = JSON.stringify([event, Boolean(pending)]);
    if (signature === nextSignature) return;
    signature = nextSignature;
    body.replaceChildren(...(event.chronicle ? [] : event.choices.map(choice => {
      const card = document.createElement('section');
      const button = text('button', choice.name);
      button.type = 'button';
      button.disabled = Boolean(pending || choice.disabled);
      const estimate = choice.estimate;
      const cost = estimate?.cost ?? choice.cost;
      const effects = [
        cost > 0 && '費用 ' + Math.round(cost).toLocaleString('ja-JP') + ' リーヴル',
        estimate?.dailyCost && '輸入費 ' + Math.round(estimate.dailyCost).toLocaleString('ja-JP') + '／日',
        choice.legitimacy && '正統性 ' + (choice.legitimacy > 0 ? '+' : '') + choice.legitimacy,
        choice.unrest && '国内不満 ' + (choice.unrest > 0 ? '+' : '') + choice.unrest,
        estimate?.target && '対象 ' + estimate.target,
      ].filter(Boolean);
      card.append(button, text('p', [choice.text, ...effects].filter(Boolean).join(' · ')));
      if (choice.reason) card.append(text('p', choice.reason));
      button.addEventListener('click', () => {
        pending = 'dispatch-' + ++sequence;
        feedback.textContent = '';
        send({ type: 'strategy-event', requestId: pending, id: event.id, choice: choice.id });
        present(event);
      });
      return card;
    })));
  }

  function refresh(auto = true) {
    const queue = forCurrentFilter();
    trigger.hidden = queue.length === 0;
    trigger.textContent = '官報 ' + queue.length;
    node('history-dispatch-next').hidden = queue.length < 2;
    const selected = queue.find(event => event.id === active);
    if (dialog.open) {
      if (selected || queue[0]) present(selected ?? queue[0]);
      else dialog.close();
    } else if (auto && quality?.preferences.pause.includes('history') &&
        !document.querySelector('dialog[open]')) {
      const next = queue.find(event => !event.chronicle && !shown.has(stamp(event)));
      if (next) open(next);
    }
  }

  function open(event) {
    if (!event) return;
    feedback.textContent = '';
    present(event);
    if (!dialog.open) dialog.showModal();
  }

  function dismiss() {
    const event = events.find(event => event.id === active);
    if (event?.chronicle) {
      dismissed.add(stamp(event));
      write();
    }
    dialog.close();
  }

  filter.addEventListener('change', () => { write(); refresh(false); });
  trigger.addEventListener('click', () => open(forCurrentFilter().find(event => !shown.has(stamp(event))) ?? forCurrentFilter()[0]));
  node('history-dispatch-close').addEventListener('click', dismiss);
  node('history-dispatch-next').addEventListener('click', () => {
    const queue = forCurrentFilter();
    const index = queue.findIndex(event => event.id === active);
    open(queue[(index + 1) % queue.length]);
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
  dialog.addEventListener('close', () => refresh(false));

  refresh(false);
  return {
    open(id) { open(forCurrentFilter().find(event => event.id === id)); },
    update(message) {
      if (message.quality) quality = message.quality;
      if (message.view?.nation && ['governance-state', 'governance-result'].includes(message.type)) {
        observed = message.view.mode === 'spectator' ? message.view.nation.id : actor;
        refresh(false);
      }
      if (message.time) ended = message.time.ended;
      if (message.strategy) events = message.strategy.events;
      if (pending && message.requestId === pending && ['strategy-result', 'governance-denied'].includes(message.type)) {
        pending = undefined;
        feedback.textContent = message.result.error ?? '';
      } else if (!message.strategy && !message.quality && !message.time) return;
      refresh();
    },
  };
}
