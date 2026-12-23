const focusCardWidth = 184;
const focusCardHeight = 80;
const focusColumnStep = 264;
const focusRowStep = 100;

export function focusTreeLayout(rows, categories, matches, pinned) {
  const included = new Set();
  const byId = new Map(rows.map(row => [row.id, row]));
  function trace(id) {
    if (included.has(id)) return;
    included.add(id);
    const row = byId.get(id);
    for (const parent of [...row.parents, ...row.any.flat()]) trace(parent);
  }
  for (const id of matches) trace(id);
  if (byId.has(pinned)) trace(pinned);
  const visible = rows.filter(row => included.has(row.id));
  const columns = [...new Set(visible.map(row => row.depth))].sort((a, b) => a - b);
  const bands = [];
  const cards = new Map();
  let y = 12;
  for (const [category, title] of Object.entries(categories)) {
    const members = visible.filter(row => row.category === category)
      .sort((a, b) => Number(a.route === 'alternate') - Number(b.route === 'alternate'));
    if (!members.length) continue;
    const positions = new Map();
    for (const row of members) {
      const slot = positions.get(row.depth) ?? 0;
      positions.set(row.depth, slot + 1);
      cards.set(row.id, { row, bandTop:y, context: !matches.has(row.id), x: 22 + columns.indexOf(row.depth) * focusColumnStep,
        y: y + 46 + slot * focusRowStep });
    }
    const height = 48 + Math.max(...positions.values()) * focusRowStep;
    bands.push({ category, title, y, height });
    y += height + 12;
  }
  const width = Math.max(300, 44 + (columns.length - 1) * focusColumnStep + focusCardWidth);
  const edges = [];
  for (const { row } of cards.values()) {
    for (const parent of row.parents) edges.push({ from: parent, to: row.id, kind: 'all' });
    for (const group of row.any) {
      for (const parent of group) edges.push({ from: parent, to: row.id, kind: 'any' });
    }
  }
  return { width, height: Math.max(y, 155), cards, bands, edges };
}

export function paintFocusTree(context, layout, selected) {
  for (const band of layout.bands) {
    context.fillStyle = '#222b29';
    context.strokeStyle = '#46534d';
    context.lineWidth = 1;
    context.fillRect(8, band.y, layout.width - 16, band.height);
    context.strokeRect(8, band.y, layout.width - 16, band.height);
  }
  const active = layout.cards.get(selected);
  const rivals = active?.row.group ? [...layout.cards.values()].filter(card =>
    card !== active && card.row.group === active.row.group).map(card => ({ from:selected, to:card.row.id, kind:'exclusive' })) : [];
  const paths = [...layout.edges, ...rivals];
  const isSelected = edge => edge.from === selected || edge.to === selected;
  paths.sort((a, b) => Number(isSelected(a)) - Number(isSelected(b)));
  const incoming = new Map();
  for (const edge of paths) {
    if (edge.kind !== 'exclusive') incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
  }
  const ports = new Map();
  for (const edge of paths) {
    const from = layout.cards.get(edge.from), to = layout.cards.get(edge.to);
    const emphasized = isSelected(edge);
    const exclusive = edge.kind === 'exclusive';
    const optional = edge.kind === 'any';
    const count = incoming.get(edge.to) ?? 0;
    const port = ports.get(edge.to) ?? 0;
    if (!exclusive) ports.set(edge.to, port + 1);
    const x1 = from.x + (exclusive ? focusCardWidth / 2 : focusCardWidth);
    const x2 = to.x + (exclusive ? focusCardWidth / 2 : 0);
    const y1 = from.y + (exclusive ? focusCardHeight : focusCardHeight / 2);
    const y2 = to.y + (exclusive ? focusCardHeight : focusCardHeight / 2 + (port - (count - 1) / 2) * 12);
    context.strokeStyle = exclusive ? '#df958a' : optional ? '#bcaedc' : emphasized ? '#f0d395' : '#a48d65';
    context.fillStyle = context.strokeStyle;
    context.lineWidth = emphasized ? 3 : 1.7;
    context.setLineDash(exclusive ? [3, 5] : optional ? [7, 5] : []);
    context.beginPath();
    context.moveTo(x1, y1);
    if (exclusive) {
      const gutter = Math.max(y1,y2) + 14;
      context.bezierCurveTo(x1, gutter, x2, gutter, x2, y2);
    } else if (x2 - x1 > focusColumnStep) {
      const gutter = to.bandTop - 6 - (port % 3) * 3;
      const depart = x1 + 20 + (port % 4) * 5;
      const arrive = x2 - 20 - (port % 4) * 5;
      context.lineTo(depart,y1);
      context.lineTo(depart,gutter);
      context.lineTo(arrive,gutter);
      context.lineTo(arrive,y2);
      context.lineTo(x2-2,y2);
    } else {
      const bend = Math.min(54, (x2 - x1) * .42);
      context.bezierCurveTo(x1 + bend, y1, x2 - bend, y2, x2 - 2, y2);
    }
    context.stroke();
    if (exclusive) continue;
    context.beginPath();
    context.moveTo(x2-2,y2);
    context.lineTo(x2-9,y2-4);
    context.lineTo(x2-9,y2+4);
    context.fill();
  }
  context.setLineDash([]);
}

export { focusCardWidth, focusCardHeight };
