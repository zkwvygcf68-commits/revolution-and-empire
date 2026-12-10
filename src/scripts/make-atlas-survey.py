"""Generate the Phase 19 districts from reviewed city anchors and Natural Earth 1:50m.

Usage: PYTHONPATH=<Shapely 2.1+> python src/scripts/make-atlas-survey.py ne_50m_admin_0_countries.geojson
The European atlas is illustrative. Compass bearings place each named town inside
its existing jurisdiction. New overseas panels use geographic coordinates.
"""
import json
import math
import sys
from collections import defaultdict
from pathlib import Path
from shapely import MultiPoint, Point, Polygon, box, unary_union, voronoi_polygons
from shapely.geometry import shape

root = Path(__file__).resolve().parents[1] / 'data'

def read(name):
    return json.loads((root / name).read_text())

base = [*read('europe-1789.json')['provinces'], *read('overseas-1789.json')['provinces']]
original = {row['id']: row for row in base}
survey = defaultdict(list)
for line in (root / 'atlas-survey.tsv').read_text().splitlines():
    if not line or line.startswith('#'):
        continue
    parent, key, name, direction, terrain, road = line.split('\t')
    survey[parent].append((key, name, direction, terrain, road))

config = read('atlas-regions.json')
geo = json.loads(Path(sys.argv[1]).read_text())
places = {row['properties']['ADM0_A3']: shape(row['geometry']).buffer(0) for row in geo['features']}

compass = {name: i * math.pi / 4 - math.pi / 2 for i, name in enumerate(('N','NE','E','SE','S','SW','W','NW'))}

def component(geometry, anchor):
    parts = [item for item in getattr(geometry, 'geoms', [geometry]) if item.geom_type == 'Polygon']
    return max(parts, key=lambda item: (item.covers(anchor), item.area))


def cells(mask, anchors):
    if len(anchors) == 1:
        return [component(mask, anchors[0])]
    shapes = voronoi_polygons(MultiPoint(anchors), extend_to=mask, ordered=True).geoms
    return [component(mask.intersection(cell), anchor) for anchor, cell in zip(anchors, shapes, strict=True)]


def points(polygon, project):
    return [project(x, y) for x, y in list(polygon.exterior.coords)[:-1]]


def compass_anchor(mask, centre, direction, existing):
    left, top, right, bottom = mask.bounds
    dx, dy = math.cos(compass[direction]), math.sin(compass[direction])
    target = Point(centre.x + dx * (right - left) * .37, centre.y + dy * (bottom - top) * .37)
    best = []
    for row in range(1, 20):
        for col in range(1, 20):
            pos = Point(left + col * (right - left) / 20, top + row * (bottom - top) / 20)
            if not mask.contains(pos):
                continue
            clearance = min(pos.distance(item) for item in existing)
            cost = pos.distance(target) - .42 * clearance - .27 * pos.distance(mask.boundary)
            best.append((cost, row, col, pos))
    return min(best, key=lambda entry: entry[:3])[-1]


def road_link(a, b, km, road):
    return {'fromId': a, 'toId': b, 'kind': 'land', 'distanceKm': km, 'road': road}


def local_links(features, distance):
    output = []
    for index, (a, first, start, _) in enumerate(features):
        for b, second, end, road in features[index + 1:]:
            if first.boundary.intersection(second.buffer(.00001)).length > .002:
                output.append(road_link(a, b, distance(start, end), road))
    return output

adjusted, districts, edges, states, labels, views = {}, [], [], [], [], []
for parent, rows in survey.items():
    entry = original[parent]
    mask = Polygon(entry['polygon']).buffer(0)
    centre = Point(entry['center'])
    if not mask.contains(centre):
        centre = mask.representative_point()
    anchors = [centre]
    for _, _, direction, _, _ in rows:
        anchors.append(compass_anchor(mask, centre, direction, anchors))
    polygons = cells(mask, anchors)
    project = lambda x, y: [round(x, 3), round(y, 3)]
    adjusted[parent] = {'polygon': points(polygons[0], project), 'fraction': round(polygons[0].area / mask.area, 5)}
    new_rows = [(parent, polygons[0], centre, '地方道')]
    for (key, name, _, terrain, road), anchor, polygon in zip(rows, anchors[1:], polygons[1:], strict=True):
        districts.append({'id': key,'parent': parent,'center': project(anchor.x, anchor.y), 'polygon': points(polygon, project),
                          'fraction': round(polygon.area / mask.area, 5),'name': name,'terrain': terrain})
        new_rows.append((key, polygon, anchor, road))
    roads = local_links(new_rows, lambda a, b: max(12, round(a.distance(b) * (4 if entry.get('overseas') else 2.8))))
    connected = {parent}
    while len(connected) < len(new_rows):
        for edge in roads:
            if edge['fromId'] in connected or edge['toId'] in connected:
                connected.update([edge['fromId'], edge['toId']])
        if len(connected) < len(new_rows):
            a, b = min(((a,b) for a in new_rows if a[0] in connected for b in new_rows if b[0] not in connected),
                       key=lambda pair: pair[0][2].distance(pair[1][2]))
            roads.append(road_link(a[0], b[0], max(12, round(a[2].distance(b[2]) * 2.8)), b[3]))
            connected.add(b[0])
    edges.extend(roads)

for panel in config['panels'].values():
    left, low, right, high = panel['bounds']
    x, y = panel['origin']
    scale = panel['scale']
    title = panel['name']
    width, height = (right-left)*scale, (high-low)*scale
    centre = [round(x+width/2), round(y+height/2)]
    labels.append([title, centre[0], y-15, 'water', 0])
    views.append({'id': f'survey-{len(views)}', 'name': title, 'center': centre, 'span': [round(width)+45, round(height)+38]})

for region in config['regions']:
    panel = config['panels'][region['panel']]
    left, _, _, top = panel['bounds']
    x, y = panel['origin']
    scale = panel['scale']
    def project(longitude, latitude):
        return [round(x + (longitude-left)*scale, 2), round(y + (top-latitude)*scale, 2)]
    anchors = [Point(town[2], town[3]) for town in region['towns']]
    mask = unary_union([places[country] for country in region['codes']]).intersection(box(*region['bounds'])) if 'codes' in region else None
    polygons = cells(mask, anchors) if mask is not None else [point.buffer(.23, quad_segs=5) for point in anchors]
    features = []
    for (key, name, longitude, latitude, owner, terrain, port), anchor, polygon in zip(region['towns'], anchors, polygons, strict=True):
        polygon = polygon.simplify(.024, preserve_topology=True)
        point = anchor if polygon.covers(anchor) else polygon.representative_point()
        districts.append({'id': key, 'stateId': region['id'], 'name': name, 'seat': name, 'terrain': terrain, 'ownerId': owner,
                          'controllerId': owner,'latin': '', 'port': port, 'overseas': True,'description': region['name'],
                          'coordinates':[longitude,latitude], 'center': project(point.x, point.y),'polygon': points(polygon, project)})
        features.append((key, polygon, anchor, '地方道'))
    edges.extend(local_links(features, lambda a,b: max(12, round(111 * math.hypot((a.x-b.x)*math.cos(math.radians((a.y+b.y)/2)), a.y-b.y)))))
    states.append({'id':region['id'],'name':region['name'],'provinceIds':[town[0] for town in region['towns']]})

out = {'adjusted': adjusted, 'districts': districts, 'states': states, 'adjacencies': edges, 'labels': labels, 'views': views, 'width': 4680}
assert len({row['id'] for row in districts}) == len(districts) and all(row['id'] not in original for row in districts)
(root / 'atlas-1789-expanded.json').write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')) + '\n')
print(len(base) + len(districts), 'provinces', len(edges), 'new roads')
