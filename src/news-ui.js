import { historicArtworkForEvent, renderHistoricArt } from './historic-art.js';

const bulletinDate = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'long', timeZone: 'UTC' });

export function mountWorldNews(initial, launch) {
  if (!initial.press) return { update() {} };
  const node = id => document.getElementById(id);
  const dialog = node('world-news-dialog');
  const openFromAlerts = node('open-world-news');
  const openFromChronicle = node('open-chronicle-news');
  const scope = node('news-scope');
  const category = node('news-category');
  const priority = node('news-priority');
  const listing = node('news-items');
  const detail = node('news-article');
  const key = 're-world-news:' + initial.definitions.scenario.id + ':' + (launch.seed ?? 'default');
  let prefs;
  try { prefs = JSON.parse(localStorage.getItem(key)); } catch { /* storage disabled */ }
  const read = new Set(Array.isArray(prefs?.read) ? prefs.read : []);
  if (['world', 'local'].includes(prefs?.scope)) scope.value = prefs.scope;
  let press = initial.press;
  let chronicle = initial.strategy.events.filter(row => row.chronicle);
  let current;
  let signature;

  function storeNews() {
    try { localStorage.setItem(key, JSON.stringify({ scope: scope.value, read: [...read].slice(-500) })); } catch { /* storage disabled */ }
  }
  const archiveId = row => 'archive-' + row.id + '-' + row.opened;
  function availableNews() {
    const archive = chronicle.filter(row => scope.value === 'world' || row.countryId === press.focus)
      .map(row => ({ ...row, id: archiveId(row), category: 'archive', important: true, people: [],
        artwork: historicArtworkForEvent(row.id) }));
    return [...(scope.value === 'local' ? press.localNews : press.news), ...archive]
      .filter(row => (!category.value || row.category === category.value) && (!priority.checked || row.important))
      .sort((a, b) => b.opened - a.opened);
  }
  function renderNews() {
    const archiveIds = chronicle.map(row => archiveId(row));
    const unread = new Set([...press.news.map(row => row.id), ...press.localNews.map(row => row.id),
      ...archiveIds].filter(id => !read.has(id)));
    openFromAlerts.hidden = false;
    openFromChronicle.hidden = false;
    openFromAlerts.textContent = unread.size ? `世界ニュース（未読 ${unread.size}）` : '世界ニュース';
    if (!dialog.open) return;
    const rows = availableNews();
    node('news-empty').hidden = rows.length > 0;
    const id = JSON.stringify(rows.map(row => [row.id, row.detail, read.has(row.id)]));
    if (id === signature) return;
    signature = id;
    listing.replaceChildren(...rows.map(row => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'path-button';
      button.textContent = (read.has(row.id) ? '' : '未読 · ') + row.title;
      const caption = document.createElement('small');
      caption.textContent = bulletinDate.format(row.opened) + ' · ' + row.text;
      button.append(caption);
      button.addEventListener('click', () => showArticle(row));
      item.append(button);
      return item;
    }));
    // A change of spectator, information access, or filter can withdraw an open story.
    if (!rows.some(row => row.id === current?.id && row.detail === current.detail)) goToList();
  }

  function showArticle(row) {
    current = row;
    if (!read.has(row.id)) {
      read.add(row.id);
      storeNews();
      renderNews();
    }
    detail.hidden = false;
    node('news-title').textContent = row.title;
    node('news-title').focus();
    node('news-date').textContent = bulletinDate.format(row.opened) + ' · ' + row.text;
    node('news-copy').textContent = row.detail;
    renderHistoricArt(node('news-art'), row.artwork ?? row.people[0]?.id, {
      shape: row.category === 'person' ? 'portrait' : 'document',
      label: row.people[0]?.name ?? (row.category === 'archive' ? row.title : undefined), credit: true,
    });
    node('news-people').textContent = row.people.map(row => row.name).join('・');
    listing.hidden = true;
  }
  function goToList() {
    current = undefined;
    detail.hidden = true;
    listing.hidden = false;
  }
  function open(parent) {
    node(parent).close();
    goToList();
    dialog.showModal();
    renderNews();
  }
  for (const [button, parent] of [[openFromAlerts, 'notification-dialog'], [openFromChronicle, 'world-dialog']]) {
    button.addEventListener('click', () => open(parent));
  }
  node('news-list-back').addEventListener('click', () => {
    goToList();
    listing.querySelector('button')?.focus();
  });
  node('world-news-close').addEventListener('click', () => dialog.close());
  for (const input of [scope, category, priority]) input.addEventListener('change', () => {
    storeNews();
    goToList();
    renderNews();
  });
  renderNews();
  return {
    update(message) {
      let changed = Boolean(message.press);
      if (message.press) press = message.press;
      if (message.strategy) {
        const next = message.strategy.events.filter(row => row.chronicle);
        if (next.length !== chronicle.length || next.some((row, index) => archiveId(row) !== archiveId(chronicle[index]))) changed = true;
        chronicle = next;
      }
      if (changed) renderNews();
    },
  };
}
