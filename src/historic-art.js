import artManifest from '../assets/art/manifest.json' with { type: 'json' };

const historicArtBase = new URL('../assets/art/', import.meta.url);
const historicArtById = new Map(artManifest.items.map(item => [item.id, item]));
const historicEventArt = new Map(artManifest.items.flatMap(item => (item.events ?? []).map(id => [id, item.id])));

export function openingPortrait(country) {
  return artManifest.items.find(item => item.openingCountry === country);
}

export function historicArtworkForEvent(eventId) {
  return historicEventArt.get(eventId);
}

export function renderHistoricArt(container, assetId, { label, shape = 'portrait', credit = false, miniature = false } = {}) {
  const item = historicArtById.get(assetId);
  const file = item && (miniature ? item.thumbnail : item.image);
  if (shape === 'auto') shape = file?.width > file?.height ? 'scene' : 'portrait';
  const key = JSON.stringify([file?.path ?? null, label, shape, credit]);
  if (container.dataset.historicArt === key) return;
  container.dataset.historicArt = key;
  container.className = 'historic-art historic-art-' + shape + (miniature ? ' historic-art-small' : '');
  container.hidden = !item && !label;
  container.replaceChildren();
  if (container.hidden) return;

  const fallback = () => {
    const symbol = document.createElement('span');
    symbol.className = 'historic-art-placeholder';
    symbol.setAttribute('role', 'img');
    symbol.setAttribute('aria-label', (label ? label + ' · ' : '') + (shape === 'portrait' ? '肖像未収録' : '史料画像未収録'));
    return symbol;
  };
  if (!file) {
    container.append(fallback());
    return;
  }

  const picture = document.createElement('img');
  picture.loading = 'lazy';
  picture.decoding = 'async';
  picture.alt = item.alt;
  picture.width = file.width;
  picture.height = file.height;
  picture.addEventListener('error', () => picture.replaceWith(fallback()), { once: true });
  picture.src = new URL(file.path, historicArtBase);
  container.append(picture);
  if (credit) {
    const caption = document.createElement('figcaption');
    const source = document.createElement('a');
    source.href = item.source;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    source.textContent = '出典と利用条件';
    const attribution = item.attribution ? ' · 画像 ' + item.attribution : '';
    caption.append('史実資料　' + item.title + ' · ' + item.artist + ' · ' + item.date + attribution + ' · ' + item.licenseLabel + '　', source);
    container.append(caption);
  }
}

export function mountHistoricArtCredits() {
  const details = document.getElementById('art-credits');
  const list = document.getElementById('art-credits-list');
  details.addEventListener('toggle', () => {
    if (!details.open || list.children.length) return;
    list.replaceChildren(...artManifest.items.map(item => {
      const row = document.createElement('li');
      const source = document.createElement('a');
      source.href = item.source;
      source.target = '_blank';
      source.rel = 'noopener noreferrer';
      source.textContent = item.title;
      row.append(source, ' · ' + [item.artist, item.date, item.attribution, item.licenseLabel, item.alterations].filter(Boolean).join(' · '));
      return row;
    }));
  });
}
