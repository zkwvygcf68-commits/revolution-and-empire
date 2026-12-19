export function mapCountryComponents(provinces, adjacencies, territory) {
  const remaining = new Set(provinces.map(row => row.id));
  const byId = new Map(provinces.map(row => [row.id, row]));
  const links = new Map(provinces.map(row => [row.id, []]));
  for (const { fromId, toId, kind } of adjacencies) {
    if (kind === 'sea' || !links.has(fromId) || !links.has(toId)) continue;
    links.get(fromId).push(toId);
    links.get(toId).push(fromId);
  }
  const components = [];
  for (const province of provinces) {
    if (!remaining.delete(province.id)) continue;
    const owner = territory.get(province.id)?.ownerId;
    if (!owner) continue;
    const group = [province];
    for (const member of group) {
      for (const neighbor of links.get(member.id)) {
        if (!remaining.has(neighbor) || territory.get(neighbor)?.ownerId !== owner) continue;
        const candidate = byId.get(neighbor);
        if (Boolean(candidate.overseas) !== Boolean(province.overseas)) continue;
        remaining.delete(neighbor);
        group.push(candidate);
      }
    }
    let total = 0;
    let cx = 0;
    let cy = 0;
    for (const member of group) {
      const area = Math.max(1, Math.abs(member.polygon.reduce((area, [x, y], i, points) => {
        const [nextX, nextY] = points[(i + 1) % points.length];
        return area + x * nextY - y * nextX;
      }, 0)) / 2);
      total += area;
      cx += member.center[0] * area;
      cy += member.center[1] * area;
    }
    const distance = member => (member.center[0] - cx / total) ** 2 + (member.center[1] - cy / total) ** 2;
    const anchor = group.reduce((best, member) => distance(member) < distance(best) ? member : best);
    components.push({ owner, anchor: anchor.center, province: anchor.id, area: total, overseas: Boolean(province.overseas) });
  }
  return components.sort((a, b) => b.area - a.area || a.province.localeCompare(b.province));
}
