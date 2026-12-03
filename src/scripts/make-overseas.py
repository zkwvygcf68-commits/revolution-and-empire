"""Generate the optional 1789 overseas atlas from Natural Earth 1:50m coastlines.

Usage: python3 make-overseas.py ne_50m_admin_0_countries.geojson output.json
Requires Shapely 2.1+. City locations and historical assignments are game data.
"""
import json
import math
import sys
from pathlib import Path

from shapely import MultiPoint, Point, box, unary_union, voronoi_polygons
from shapely.geometry import shape

geo = json.loads(Path(sys.argv[1]).read_text())
places = {feature["properties"]["ADM0_A3"]: shape(feature["geometry"]).buffer(0) for feature in geo["features"]}

panels = {
    "america": ([-100, -57, -33, 54], [2280, -415], 9.2, "アメリカ・カリブ海"),
    "india": ([67, 5, 94, 29], [3035, 28], 19, "インド洋・南アジア"),
    "africa": ([-25, -1, 7, 17], [3035, -402], 15, "西アフリカ"),
}

# Place ID, Japanese name, longitude, latitude, owner in 1789, seaport.
regions = [
    ("canada", "ケベックと沿海諸州", ["CAN"], [-82, 43, -59, 53], "america", [
        ("quebec", "ケベック", -71.21, 46.82, "gb", True), ("montreal", "モントリオール", -73.57, 45.52, "gb", False),
        ("kingston", "カタラキ", -76.48, 44.23, "gb", False), ("halifax", "ハリファクス", -63.56, 44.65, "gb", True),
        ("saguenay", "サグネ", -71.06, 48.41, "gb", False), ("gaspesie", "ガスペ", -64.49, 48.83, "gb", False),
        ("fredericton", "フレデリクトン", -66.64, 45.95, "gb", False),
    ]),
    ("usa-atlantic", "アメリカ合衆国東部", ["USA"], [-89.9, 30.65, -66, 49.6], "america", [
        ("boston", "ボストン", -71.06, 42.35, "us", True), ("portsmouth-us", "ポーツマス", -70.77, 43.07, "us", False),
        ("portland-us", "ファルマス", -70.27, 43.66, "us", False), ("burlington", "バーリントン", -73.22, 44.48, "us", False),
        ("new-york", "ニューヨーク", -74.00, 40.73, "us", True), ("albany", "オールバニ", -73.75, 42.65, "us", False),
        ("philadelphia", "フィラデルフィア", -75.16, 39.95, "us", True), ("pittsburgh", "ピッツバーグ", -79.98, 40.44, "us", False),
        ("baltimore", "ボルチモア", -76.61, 39.30, "us", True), ("richmond", "リッチモンド", -77.44, 37.54, "us", False),
        ("norfolk", "ノーフォーク", -76.27, 36.85, "us", True), ("wilmington", "ウィルミントン", -77.94, 34.23, "us", True),
        ("charleston", "チャールストン", -79.94, 32.78, "us", True), ("savannah", "サヴァナ", -81.09, 32.08, "us", True),
        ("lexington", "レキシントン", -84.50, 38.05, "us", False), ("nashville", "ナッシュビル", -86.78, 36.16, "us", False),
        ("marietta", "マリエッタ", -81.45, 39.42, "us", False), ("knoxville", "テネシー東部", -83.92, 35.96, "us", False),
    ]),
    ("florida", "スペイン領フロリダ", ["USA"], [-88.5, 24.4, -79.7, 30.65], "america", [
        ("pensacola", "ペンサコーラ", -87.22, 30.42, "es", True), ("st-augustine", "サン・アグスティン", -81.32, 29.89, "es", True),
    ]),
    ("louisiana", "スペイン領ルイジアナ下流", ["USA"], [-93.9, 28.8, -89.9, 33], "america", [
        ("new-orleans", "ヌエバ・オルレアンス", -90.07, 29.95, "es", True),
        ("baton-rouge", "バトン・ルージュ", -91.16, 30.45, "es", False),
    ]),
    ("new-spain", "ヌエバ・エスパーニャ沿岸", ["MEX"], [-100, 15, -86, 25], "america", [
        ("veracruz", "ベラクルス", -96.14, 19.18, "es", True), ("campeche", "カンペチェ", -90.54, 19.85, "es", True),
        ("merida", "メリダ", -89.62, 20.97, "es", False), ("tampico", "タンピコ", -97.86, 22.23, "es", True),
        ("oaxaca", "オアハカ", -96.73, 17.07, "es", False), ("tabasco", "タバスコ", -92.92, 17.99, "es", False),
    ]),
    ("cuba", "スペイン領キューバ", ["CUB"], None, "america", [
        ("havana", "ハバナ", -82.37, 23.11, "es", True), ("matanzas", "マタンサス", -81.58, 23.04, "es", False),
        ("trinidad-cu", "トリニダ", -79.98, 21.80, "es", True), ("camaguey", "プエルト・プリンシペ", -77.92, 21.38, "es", False),
        ("santiago-cu", "サンティアゴ・デ・クーバ", -75.83, 20.02, "es", True),
    ]),
    ("saint-domingue", "サン＝ドマング", ["HTI"], None, "america", [
        ("cap-francais", "カプ＝フランセ", -72.20, 19.76, "fr", True), ("port-au-prince", "ポルトープランス", -72.29, 18.58, "fr", True),
        ("les-cayes", "レカイ", -73.75, 18.19, "fr", False),
    ]),
    ("santo-domingo", "サント・ドミンゴ", ["DOM"], None, "america", [
        ("santo-domingo", "サント・ドミンゴ", -69.88, 18.48, "es", True), ("santiago-do", "サンティアゴ・デ・ロス・カバリェロス", -70.68, 19.45, "es", False),
    ]),
    ("jamaica", "英領ジャマイカ", ["JAM"], None, "america", [
        ("kingston-jm", "キングストン", -76.8, 17.98, "gb", True), ("montego-bay", "モンテゴ湾", -77.92, 18.45, "gb", True),
    ]),
    ("antilles", "小アンティル諸島", [], None, "america", [
        ("guadeloupe", "グアドループ", -61.53, 16.23, "fr", True), ("martinique", "マルティニーク", -61.01, 14.63, "fr", True),
        ("basse-terre-kn", "セントクリストファー", -62.74, 17.31, "gb", True),
        ("antigua", "アンティグア", -61.77, 17.08, "gb", True), ("dominica", "ドミニカ島", -61.36, 15.41, "gb", True),
        ("saint-lucia", "セントルシア", -60.98, 13.91, "fr", True), ("barbados", "バルバドス", -59.56, 13.19, "gb", True),
        ("grenada", "グレナダ", -61.68, 12.12, "gb", True), ("trinidad-tt", "トリニダード島", -61.34, 10.48, "es", True),
        ("puerto-rico", "プエルトリコ", -66.49, 18.24, "es", True), ("curacao", "キュラソー", -68.97, 12.15, "nl", True),
    ]),
    ("guianas", "ギアナ沿岸", ["GUY", "SUR", "FRA"], [-61.2, 2, -51, 8.8], "america", [
        ("demerara", "デメララ", -58.16, 6.80, "nl", True), ("paramaribo", "パラマリボ", -55.16, 5.82, "nl", True),
        ("cayenne", "カイエンヌ", -52.33, 4.93, "fr", True),
    ]),
    ("brazil", "ポルトガル領ブラジル沿岸", ["BRA"], [-59, -33.8, -34, 2], "america", [
        ("belem", "ベレン", -48.48, -1.45, "pt", True), ("maranhao", "サン・ルイス", -44.28, -2.53, "pt", True),
        ("ceara", "フォルタレザ", -38.53, -3.72, "pt", True), ("recife", "レシフェ", -34.88, -8.05, "pt", True),
        ("paraiba", "パライバ", -34.86, -7.12, "pt", False), ("salvador", "サルヴァドール", -38.50, -12.96, "pt", True),
        ("porto-seguro", "ポルト・セグーロ", -39.07, -16.45, "pt", False), ("vitoria-br", "ヴィトーリア", -40.31, -20.31, "pt", True),
        ("minas-gerais", "ミナス・ジェライス", -43.50, -20.38, "pt", False),
        ("rio-janeiro", "リオデジャネイロ", -43.21, -22.91, "pt", True), ("santos", "サントス", -46.33, -23.96, "pt", True),
        ("curitiba", "クリチバ", -49.27, -25.43, "pt", False), ("desterro", "デステロ", -48.55, -27.60, "pt", True),
        ("porto-alegre", "ポルト・アレグレ", -51.22, -30.04, "pt", True),
    ]),
    ("west-africa", "西アフリカの沿岸拠点", [], None, "africa", [
        ("cape-verde", "カーボベルデ", -23.64, 15.08, "pt", True), ("saint-louis", "サンルイ", -16.50, 16.05, "fr", True),
        ("goree", "ゴレ島", -17.40, 14.67, "fr", True), ("james-island", "ジェームズ島", -16.36, 13.32, "gb", True),
        ("sierra-leone", "シエラレオネ湾", -13.20, 8.49, "gb", True), ("elmina", "エルミナ", -1.34, 5.08, "nl", True),
        ("cape-coast", "ケープ・コースト", -1.23, 5.12, "gb", True),
    ]),
    ("south-asia", "インド諸邦と欧州商館", ["IND", "BGD", "LKA"], [67, 5, 94, 29], "india", [
        ("calcutta", "カルカッタ", 88.35, 22.56, "gb", True), ("dhaka", "ダッカ", 90.41, 23.81, "gb", False),
        ("murshidabad", "ムルシダーバード", 88.28, 24.18, "gb", False), ("patna", "パトナ", 85.13, 25.61, "gb", False),
        ("benares", "ベナレス", 82.97, 25.32, "gb", False), ("midnapore", "ミドナープル", 87.32, 22.43, "gb", False),
        ("madras", "マドラス", 80.27, 13.08, "gb", True), ("cuddalore", "カダルール", 79.77, 11.74, "gb", True),
        ("bombay", "ボンベイ", 72.88, 19.08, "gb", True), ("pondicherry", "ポンディシェリ", 79.81, 11.94, "fr", True),
        ("karikal", "カリカル", 79.84, 10.92, "fr", True), ("mahe", "マエ", 75.53, 11.70, "fr", True),
        ("goa", "ゴア", 73.83, 15.49, "pt", True), ("daman", "ダマン", 72.86, 20.42, "pt", True),
        ("colombo", "コロンボ", 79.86, 6.93, "nl", True), ("galle", "ガル", 80.22, 6.04, "nl", True),
        ("jaffna", "ジャフナ", 80.02, 9.66, "nl", True), ("kandy", "キャンディ", 80.63, 7.29, "lk", False),
        ("mysore", "マイソール", 76.64, 12.30, "my", False), ("bangalore", "バンガロール", 77.59, 12.97, "my", False),
        ("mangalore", "マンガロール", 74.85, 12.87, "my", True), ("malabar", "マラバール", 75.78, 11.26, "my", True),
        ("coimbatore", "コインバトール", 76.96, 11.01, "my", False), ("bidnur", "ビドヌール", 75.03, 13.83, "my", False),
        ("pune", "プーナ", 73.85, 18.52, "ma", False), ("satara", "サタラ", 73.99, 17.68, "ma", False),
        ("nagpur", "ナーグプル", 79.09, 21.15, "ma", False), ("indore", "インドール", 75.86, 22.72, "ma", False),
        ("gwalior", "グワリオル", 78.18, 26.22, "ma", False), ("surat", "スーラト", 72.83, 21.17, "ma", True),
        ("baroda", "バローダ", 73.18, 22.31, "ma", False), ("ahmedabad", "アフマダーバード", 72.57, 23.02, "ma", False),
        ("hyderabad", "ハイデラバード", 78.49, 17.39, "hy", False), ("aurangabad", "アウランガーバード", 75.34, 19.88, "hy", False),
        ("warangal", "ワランガル", 79.59, 17.97, "hy", False), ("masulipatnam", "マスリパトナム", 81.13, 16.18, "gb", True),
        ("vizag", "ヴィシャーカパトナム", 83.23, 17.69, "gb", True), ("cuttack", "カタック", 85.88, 20.46, "ma", False),
    ]),
]

island_codes = {"basse-terre-kn":"KNA", "antigua":"ATG", "dominica":"DMA", "saint-lucia":"LCA", "barbados":"BRB",
                "grenada":"GRD", "trinidad-tt":"TTO", "puerto-rico":"PRI", "curacao":"CUW", "cape-verde":"CPV"}

def output_point(panel_id, longitude, latitude):
    (left, _, _, top), (x, y), scale, _ = panels[panel_id]
    return [round(x + (longitude - left) * scale, 2), round(y + (top - latitude) * scale, 2)]

def major_polygon(geometry, point):
    polygons = [item for item in getattr(geometry, "geoms", [geometry]) if item.geom_type == "Polygon"]
    return max(polygons, key=lambda item: ((item.buffer(.01).contains(point)), item.area)) if polygons else None

def city_geometry(name, point, panel, mask):
    if mask is not None:
        return mask
    if name in island_codes and island_codes[name] in places:
        return major_polygon(places[island_codes[name]], point)
    if name in {"guadeloupe", "martinique"}:
        french = places["FRA"].intersection(point.buffer(.65))
        island = major_polygon(french, point)
        if island:
            return island
    scale = panels[panel][2]
    radius = 4.5 / scale if panel == "africa" else .25
    if name in {"elmina", "cape-coast"}:
        # Exaggerate the small forts in separate quadrants for selection.
        point = Point(-1.70 if name == "elmina" else -.93, 5.10)
        radius = .32
    return point.buffer(radius, quad_segs=4)

provinces, states, land_edges, labels = [], [], [], []
for id_, name, codes, bounds, panel, towns in regions:
    outline = unary_union([places[key] for key in codes]) if codes else None
    if bounds:
        outline = outline.intersection(box(*bounds))
    anchors = [Point(town[2], town[3]) for town in towns]
    cells = (list(voronoi_polygons(MultiPoint(anchors), extend_to=outline, ordered=True).geoms)
             if outline is not None else [None] * len(towns))
    shapes = []
    for (key, title, longitude, latitude, owner, port), point, cell in zip(towns, anchors, cells, strict=True):
        if cell is not None:
            polygon = major_polygon(outline.intersection(cell), point)
        else:
            polygon = city_geometry(key, point, panel, None)
        if polygon is None:
            raise ValueError(key)
        polygon = polygon.simplify(.026, preserve_topology=True)
        center = point if polygon.covers(point) else polygon.representative_point()
        line = [output_point(panel, x, y) for x, y in list(polygon.exterior.coords)[:-1]]
        shapes.append((key, polygon, point))
        provinces.append({"id": key, "stateId": id_, "name": title, "seat": title, "terrain": "沿岸" if port else "平地",
                          "ownerId": owner, "controllerId": owner, "latin": "", "port": port, "overseas": True,
                          "description": name, "center": output_point(panel, center.x, center.y), "polygon": line})
    for i, (a, first, start) in enumerate(shapes):
        for b, second, end in shapes[i + 1:]:
            if first.boundary.intersection(second.buffer(.008)).length < .065:
                continue
            distance = math.hypot((end.x - start.x) * .89, end.y - start.y) * 111
            land_edges.append({"fromId": a, "toId": b, "kind": "land", "distanceKm": max(24, round(distance)), "road": "地方道"})
    states.append({"id": id_, "name": name, "provinceIds": [town[0] for town in towns]})

for a, b, km in [("montreal", "burlington", 150), ("kingston", "albany", 335), ("fredericton", "portland-us", 420),
                 ("savannah", "st-augustine", 250), ("nashville", "baton-rouge", 735), ("les-cayes", "santo-domingo", 405),
                 ("port-au-prince", "santo-domingo", 255)]:
    land_edges.append({"fromId": a, "toId": b, "kind": "land", "distanceKm": km, "road": "未整備路"})

for panel, (bounds, origin, scale, name) in panels.items():
    labels.append([name, origin[0] + (bounds[2] - bounds[0]) * scale / 2, origin[1] - 28, "water", 0])
views = [
    {"id":"atlantic-overseas","name":"カリブ海・北米","center":[2547,-94],"span":[575,420]},
    {"id":"brazil-overseas","name":"南米沿岸","center":[2770,405],"span":[365,625]},
    {"id":"india-overseas","name":"インド洋","center":[3290,245],"span":[590,510]},
    {"id":"africa-overseas","name":"西アフリカ","center":[3280,-260],"span":[530,400]},
]
data = {"provinces": provinces, "states": states, "adjacencies": land_edges, "labels": labels, "views":views, "width":3660}
Path(sys.argv[2]).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")
print(f"{len(provinces)} provinces in {len(states)} overseas states")
