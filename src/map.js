import { mapCountryComponents } from './map-country-labels.js';
import { portraitLayout } from './play-ui.js';
const TAU = Math.PI * 2;
const POINT_FONT = 'Georgia, "Noto Serif CJK JP", "Yu Mincho", serif';
const LAND_FONT = '"Noto Serif CJK JP", "Yu Mincho", serif';
const MAX_SCALE = 5;
const OVERVIEW_LABELS = new Set([
  '大西洋', '北 海', '黒 海', 'ノルウェー', 'スウェーデン王国', 'イギリス', 'フランス王国',
  'スペイン王国', 'プロイセン王国', 'ポーランド＝リトアニア', 'ロシア帝国', 'オスマン帝国',
]);
const MAJOR_CITIES = new Set(['paris', 'london', 'madrid', 'vienna', 'berlin', 'rome', 'amsterdam', 'lisbon', 'christiania', 'stockholm', 'warsaw',
  'st-petersburg', 'moscow', 'constantinople', 'naples', 'bari', 'reggio-calabria']);

function edgeKey(a, b) {
  const first = a.join(',');
  const second = b.join(',');
  return first < second ? `${first}|${second}` : `${second}|${first}`;
}

function pathFor(points, close = false) {
  const path = new Path2D();
  path.moveTo(...points[0]);
  for (const point of points.slice(1)) path.lineTo(...point);
  if (close) path.closePath();
  return path;
}

function randomStream(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function paperTexture(context) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 160;
  const tileContext = tile.getContext('2d');
  const pixels = tileContext.createImageData(160, 160);
  const random = randomStream(57);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const shade = random() > 0.49 ? 255 : 22;
    pixels.data.set([shade, shade, shade, Math.floor(random() * 16)], i);
  }
  tileContext.putImageData(pixels, 0, 0);
  return context.createPattern(tile, 'repeat');
}

function drawRelief(context, ridges) {
  const random = randomStream(47);
  for (const [x, y, x2, y2, count, spread] of ridges) {
    for (let index = 0; index < count; index++) {
      const t = index / count;
      const px = x + (x2 - x) * t + (random() - .5) * spread * 2;
      const py = y + (y2 - y) * t + (random() - .5) * spread * 2;
      const size = 2 + random() * 6;
      context.fillStyle = '#64574143';
      context.beginPath();
      context.moveTo(px - size * .65, py + size * .35);
      context.lineTo(px, py - size * .8);
      context.lineTo(px + size * .76, py + size * .35);
      context.lineTo(px + size * .16, py + size * .10);
      context.lineTo(px - size * .12, py + size * .28);
      context.closePath();
      context.fill();
      context.strokeStyle = '#f2e7c695';
      context.lineWidth = .55;
      context.beginPath();
      context.moveTo(px - size * .52, py + size * .24);
      context.lineTo(px, py - size * .75);
      context.stroke();
    }
  }
}

function paintLand(layer, definitions, geometry, countries, territory, mode) {
  const { width, height, origin: [left, top] } = definitions.atlas;
  const pixelBudget = matchMedia('(pointer: coarse)').matches ? 4_000_000 : 8_000_000;
  const resolution = Math.min(2, Math.sqrt(pixelBudget / (width * height)));
  const columns = Math.ceil(width * resolution);
  const rows = Math.ceil(height * resolution);
  if (layer.width !== columns) layer.width = columns;
  if (layer.height !== rows) layer.height = rows;
  const context = layer.getContext('2d');
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, columns, rows);
  context.scale(columns / width, rows / height);
  context.translate(-left, -top);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  const outline = new Path2D();
  const outside = pathFor(definitions.atlas.outsideLand, true);
  context.fillStyle = '#a4aa91';
  context.fill(outside);
  outline.addPath(outside);
  const edges = new Map();

  const terrainColor = { 平地: '#aaa879', 丘陵: '#9d8c68', 山岳: '#776f66', 森林: '#65846b', 沿岸: '#a1b7a3',
    湿地: '#84a58e', 都市: '#b38d73', 草原: '#b7a46c', 砂漠: '#d4aa73' };
  for (const province of geometry) {
    const ownerId = territory.get(province.id).ownerId;
    const country = countries.get(ownerId);
    outline.addPath(province.path);
    const color = mode === 'terrain' ? terrainColor[province.terrain] ?? '#889287' : country.land;
    context.fillStyle = color;
    context.strokeStyle = color;
    context.lineWidth = 1;
    context.stroke(province.path);
    context.fill(province.path);

    for (let index = 0; index < province.polygon.length; index++) {
      const a = province.polygon[index];
      const b = province.polygon[(index + 1) % province.polygon.length];
      const key = edgeKey(a, b);
      const edge = edges.get(key);
      if (edge) edge.border = edge.ownerId !== ownerId ? 'national' : 'internal';
      else edges.set(key, { a, b, ownerId, border: 'coast' });
    }
  }
  const lines = { coast: new Path2D(), national: new Path2D(), internal: new Path2D() };
  for (const { a, b, border } of edges.values()) {
    lines[border].moveTo(...a);
    lines[border].lineTo(...b);
  }

  context.save();
  context.clip(outline);
  const shade = context.createLinearGradient(left, top, left + width * .72, top + height);
  shade.addColorStop(0, '#fff7da38');
  shade.addColorStop(.52, '#f4eac112');
  shade.addColorStop(1, '#544d4623');
  context.fillStyle = shade;
  context.fillRect(left, top, width, height);
  drawRelief(context, definitions.atlas.ridges);
  context.strokeStyle = '#567f8e83';
  context.lineWidth = 1.15;
  for (const river of definitions.atlas.rivers) context.stroke(pathFor(river));
  context.fillStyle = paperTexture(context);
  context.fillRect(left, top, width, height);
  context.restore();

  const styles = [
    ['coast', '#e3debe60', 4],
    ['coast', '#4e645eac', 1.15],
    ['national', '#5b574fd6', 1.2],
    ['internal', '#545a537e', .7],
  ];
  for (const [kind, color, thickness] of styles) {
    context.strokeStyle = color;
    context.lineWidth = thickness;
    context.stroke(lines[kind]);
  }
}

export function createMap(canvas, definitions, countries, territory, onSelect, onFrame) {
  const context = canvas.getContext('2d');
  const { atlas, provinces } = definitions;
  const [atlasX, atlasY] = atlas.origin;
  const views = new Map(atlas.views.map(view => [view.id, view]));
  let activeView = atlas.views[0];
  const geometry = provinces.map(province => {
    const xs = province.polygon.map(point => point[0]);
    const ys = province.polygon.map(point => point[1]);
    return { ...province, path: pathFor(province.polygon, true),
      left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
  });
  const byId = new Map(geometry.map(province => [province.id, province]));
  let mode = 'political';
  let countryComponents = mapCountryComponents(provinces, definitions.adjacencies, territory);
  const land = document.createElement('canvas');
  let landDirty = true;
  const texture = paperTexture(context);
  const pointers = new Map();
  let width = 0;
  let height = 0;
  let scale = 1;
  let minScale = .35;
  let x = 0;
  let y = 0;
  let frame = 0;
  let selected;
  let military = {};
  let tap;
  let framed = true;
  let visible = false;

  function invalidate() {
    if (visible && !document.hidden && !frame) frame = requestAnimationFrame(draw);
  }

  function setPosition(cx, cy) {
    x = width / 2 - cx * scale;
    y = height / 2 - cy * scale;
    invalidate();
  }

  function reset() {
    framed = true;
    const compact = width < 920 && matchMedia('(max-width: 950px)').matches;
    const [spanWidth, spanHeight] = (compact && activeView.compactSpan) || activeView.span;
    const fit = activeView.compactSpan ? Math.max : Math.min;
    scale = Math.max(minScale, Math.min(MAX_SCALE, fit(width / spanWidth, height / spanHeight)));
    setPosition(...((compact && activeView.compactCenter) || activeView.center));
  }

  function resize() {
    const lastCenter = width ? [(width / 2 - x) / scale, (height / 2 - y) / scale] : null;
    const bounds = canvas.getBoundingClientRect();
    visible = Boolean(bounds.width && bounds.height);
    if (!visible) {
      endGesture();
      return;
    }
    const ratio = Math.min(portraitLayout.matches ? 1.5 : 2, devicePixelRatio);
    if (bounds.width === width && bounds.height === height && canvas.width === Math.round(width * ratio) &&
        canvas.height === Math.round(height * ratio)) {
      invalidate();
      return;
    }
    width = bounds.width;
    height = bounds.height;
    endGesture();
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    minScale = Math.min(.6, width / atlas.width, height / atlas.height) * .85;
    if (lastCenter && !framed) {
      scale = Math.max(minScale, scale);
      setPosition(...lastCenter);
    } else reset();
  }

  function drawOcean() {
    const gradient = context.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, '#8da8a8');
    gradient.addColorStop(.53, '#78999b');
    gradient.addColorStop(1, '#6a8a90');
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    context.fillStyle = texture;
    context.fillRect(0, 0, width, height);

    context.strokeStyle = '#e1e4c75b';
    context.lineWidth = .6;
    const grid = Math.max(36, 80 * scale);
    const offsetX = ((x % grid) + grid) % grid;
    const offsetY = ((y % grid) + grid) % grid;
    context.beginPath();
    for (let gx = offsetX; gx < width; gx += grid) {
      context.moveTo(gx, 0);
      context.lineTo(gx, height);
    }
    for (let gy = offsetY; gy < height; gy += grid) {
      context.moveTo(0, gy);
      context.lineTo(width, gy);
    }
    context.stroke();
  }

  function paintLabel(label) {
    const [name, px, py, kind, angle] = label;
    const water = kind === 'water';
    if (kind !== 'country' && scale < (water ? .35 : .44) && !OVERVIEW_LABELS.has(name)) return;
    const fontSize = water
      ? Math.max(11, Math.min(26, scale * (name === '大西洋' ? 25 : 16)))
      : Math.max(10, Math.min(22, scale * 16));
    context.save();
    context.translate(x + px * scale, y + py * scale);
    context.rotate(angle * Math.PI / 180);
    context.font = `${water ? '500' : '800'} ${fontSize}px ${LAND_FONT}`;
    context.letterSpacing = water ? '.21em' : '.10em';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.lineWidth = water ? 2 : 2.5;
    context.strokeStyle = water ? '#b3c4ba65' : '#ede5bd85';
    context.fillStyle = water || kind === 'outside' ? '#314c52' : '#444b42';
    context.strokeText(name, 0, 0);
    context.fillText(name, 0, 0);
    context.restore();
  }

  function paintCities() {
    for (const province of geometry) {
      const [px, py] = province.center;
      const sx = x + px * scale;
      const sy = y + py * scale;
      const active = selected === province.id;
      if (sx < -80 || sx > width + 80 || sy < -30 || sy > height + 30) continue;
      if (!active && (scale < .35 || (!MAJOR_CITIES.has(province.id) && scale < .58) || (province.surveyParent && scale < 1.05))) continue;
      context.beginPath();
      context.arc(sx, sy, active ? 5 : MAJOR_CITIES.has(province.id) ? 3 : 1.7, 0, TAU);
      context.fillStyle = active ? '#f5d791' : '#4d4c3c';
      context.strokeStyle = active ? '#252e28' : '#efe5c9c9';
      context.lineWidth = active ? 1.7 : .8;
      context.fill();
      context.stroke();

      if (!active && ((!province.latin && !(province.coordinates && province.port && scale >= .9)) ||
          (scale < .89 && !MAJOR_CITIES.has(province.id)))) continue;
      context.font = `${active ? '700' : '500'} ${active ? 15 : Math.min(15, 9 + scale * 1.8)}px ${POINT_FONT}`;
      context.textAlign = 'left';
      context.textBaseline = 'middle';
      const text = province.latin || province.name;
      context.strokeStyle = active ? '#f5e8bf' : '#e9e3c6ba';
      context.fillStyle = '#252f29';
      context.lineWidth = active ? 3.6 : 2.3;
      context.strokeText(text, sx + 7, sy - 7);
      context.fillText(text, sx + 7, sy - 7);
    }
  }

  function paintOccupation() {
    for (const { id, ownerId, controllerId } of territory.values()) {
      if (ownerId === controllerId) continue;
      const { path, left, top, right, bottom } = byId.get(id);
      if (x + right * scale < 0 || x + left * scale > width || y + bottom * scale < 0 || y + top * scale > height) continue;
      const depth = bottom - top;
      context.save();
      context.clip(path);
      context.fillStyle = `${countries.get(controllerId).land}55`;
      context.fill(path);
      context.beginPath();
      for (let offset = left; offset < right + depth; offset += 6 / scale) {
        context.moveTo(offset, top);
        context.lineTo(offset - depth, bottom);
      }
      context.lineWidth = 1.1 / scale;
      context.strokeStyle = '#263d49bb';
      context.stroke();
      context.restore();
    }
  }

  function paintRoute(legs, color, dash, progress = 0) {
    if (!legs?.length) return;
    const first = legs[0];
    const origin = byId.get(first.from).center;
    const next = byId.get(first.to).center;
    const start = origin.map((value, index) => value + (next[index] - value) * progress);
    const path = pathFor([start, ...legs.map(leg => byId.get(leg.to).center)]);
    context.save();
    context.lineJoin = 'round';
    context.lineCap = 'round';
    context.strokeStyle = '#21342ee0';
    context.lineWidth = 5 / scale;
    context.stroke(path);
    context.setLineDash(dash.map(value => value / scale));
    context.strokeStyle = color;
    context.lineWidth = 2.5 / scale;
    context.stroke(path);
    context.restore();
  }

  function paintDepots() {
    for (const id of military.depots ?? []) {
      const [px, py] = byId.get(id).center;
      const sx = x + px * scale - 10;
      const sy = y + py * scale + 9;
      context.save();
      context.translate(sx, sy);
      context.rotate(Math.PI / 4);
      context.fillStyle = '#c1ede2';
      context.strokeStyle = '#23493f';
      context.lineWidth = 1.5;
      context.fillRect(-4, -4, 8, 8);
      context.strokeRect(-4, -4, 8, 8);
      context.restore();
    }
  }

  function projectMarker(id, toId, progress = 0) {
    const [px, py] = byId.get(id).center;
    const [tx, ty] = byId.get(toId ?? id).center;
    return [x + (px + (tx - px) * progress) * scale, y + (py + (ty - py) * progress) * scale - 29];
  }

  function draw() {
    frame = 0;
    if (!visible || document.hidden) return;
    if (landDirty) {
      paintLand(land, definitions, geometry, countries, territory, mode);
      landDirty = false;
    }
    context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    drawOcean();
    context.save();
    context.translate(x, y);
    context.scale(scale, scale);
    context.drawImage(land, atlasX, atlasY, atlas.width, atlas.height);
    paintOccupation();
    if (selected) {
      const path = byId.get(selected).path;
      context.fillStyle = '#f6d98572';
      context.strokeStyle = '#3e4a44';
      context.lineWidth = 4.8 / scale;
      context.lineJoin = 'round';
      context.fill(path);
      context.stroke(path);
      context.strokeStyle = '#fff0bb';
      context.lineWidth = 2.65 / scale;
      context.stroke(path);
    }
    paintRoute(military.supply, '#a4e8d9', [3, 5]);
    if (military.bottleneck) paintRoute([military.bottleneck], '#ccf6e9', [5, 2, 1, 2]);
    paintRoute(military.route, '#ffdb8d', [8, 5], military.progress);
    context.restore();
    for (const label of atlas.labels) if (label[3] !== 'land') paintLabel(label);
    const labelBoxes = [];
    for (const { owner, anchor: [px, py], area, overseas } of countryComponents) {
      const name = countries.get(owner)?.identity?.mapName ?? countries.get(owner)?.short;
      const sx = x + px * scale, sy = y + py * scale;
      if (!name || sx < 0 || sx > width || sy < 8 || sy > height - 8) continue;
      const half = Math.max(22, name.length * Math.max(10, Math.min(22, scale * 16)) * .56);
      if (Math.sqrt(area) * scale < half * (overseas ? 1.45 : 1.1)) continue;
      if (labelBoxes.some(box => Math.abs(box.x - sx) < box.half + half && Math.abs(box.y - sy) < 21)) continue;
      labelBoxes.push({ x: sx, y: sy, half });
      paintLabel([name, px, py, 'country', 0]);
    }
    paintCities();
    paintDepots();
    onFrame(projectMarker, width, height, scale / minScale);
  }

  function pick(point) {
    const px = (point.x - x) / scale;
    const py = (point.y - y) / scale;
    context.save();
    context.resetTransform();
    const province = geometry.find(item => px >= item.left && px <= item.right && py >= item.top && py <= item.bottom &&
      context.isPointInPath(item.path, px, py));
    context.restore();
    if (province) onSelect(province.id);
  }

  function zoom(factor, anchor = { x: width / 2, y: height / 2 }, to = anchor) {
    framed = false;
    const next = Math.max(minScale, Math.min(MAX_SCALE, scale * factor));
    x = to.x - (anchor.x - x) / scale * next;
    y = to.y - (anchor.y - y) / scale * next;
    scale = next;
    constrain();
    invalidate();
  }

  function constrain() {
    const margin = Math.min(width, height) * .22;
    x = Math.max(margin - (atlasX + atlas.width) * scale, Math.min(width - margin - atlasX * scale, x));
    y = Math.max(margin - (atlasY + atlas.height) * scale, Math.min(height - margin - atlasY * scale, y));
  }

  function local(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function midpoint(a, b) {
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    const point = local(event);
    tap = pointers.size ? null : { ...point, id: event.pointerId };
    pointers.set(event.pointerId, point);
  });

  canvas.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    const point = local(event);
    const before = [...pointers.values()];
    if (tap && distance(tap, point) <= 6) return;
    tap = null;
    pointers.set(event.pointerId, point);
    const after = [...pointers.values()];
    canvas.classList.add('is-moving');
    if (after.length >= 2) {
      const from = midpoint(before[0], before[1]);
      const to = midpoint(after[0], after[1]);
      zoom(distance(after[0], after[1]) / Math.max(1, distance(before[0], before[1])), from, to);
    } else {
      framed = false;
      x += point.x - before[0].x;
      y += point.y - before[0].y;
      constrain();
      invalidate();
    }
  });

  function release(event) {
    if (!pointers.delete(event.pointerId)) return;
    const point = local(event);
    if (event.type === 'pointerup' && tap?.id === event.pointerId && distance(tap, point) <= 6) {
      pick(point);
    }
    tap = null;
    if (!pointers.size) canvas.classList.remove('is-moving');
  }

  function endGesture() {
    tap = null;
    const captured = [...pointers.keys()];
    pointers.clear();
    for (const id of captured) {
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    }
    canvas.classList.remove('is-moving');
  }

  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, release);
  }

  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1;
    const delta = Math.max(-180, Math.min(180, event.deltaY * unit));
    zoom(Math.exp(-delta * .002), local(event));
  }, { passive: false });

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) endGesture();
    else invalidate();
  });
  resize();
  return {
    reset,
    zoom,
    showRegion(id) {
      activeView = views.get(id);
      reset();
    },
    showMode(value) {
      if (value === mode) return;
      mode = value;
      landDirty = true;
      invalidate();
    },
    refreshIdentity: invalidate,
    refreshOwnership() {
      countryComponents = mapCountryComponents(provinces, definitions.adjacencies, territory);
      landDirty = true;
      invalidate();
    },
    showMilitary(overlay) {
      military = overlay;
      invalidate();
    },
    select(id, center = false) {
      selected = id;
      if (center) {
        framed = false;
        setPosition(...byId.get(id).center);
      } else invalidate();
    },
  };
}
