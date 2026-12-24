#!/usr/bin/env python3
"""Writes ui/src/lib/places.json: names of seas, nations and islands for the Ships map.

Seas and nations: Natural Earth 10m (public domain). Islands: Wikidata (CC0) through QLever, which answers in seconds
where Wikidata's own endpoint needs most of a minute or times out. An island is kept only if Natural Earth draws it,
one name to a drawn island, and its size is that of the drawn island: the map names what it shows. Natural Earth's own
name comes first where it has one, and a small islet's name never stands for the big island beside it (`known_enough`).
Seas carry `min_label`, the web map zoom at which Natural Earth starts to name them.
Run: python3 -I ui/scripts/places.py [folder to keep the downloads in]
"""
import csv
import io
import json
import math
import pathlib
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

NE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/%s.geojson"
QLEVER = "https://qlever.dev/api/wikidata"
QUERY = """PREFIX wd: <http://www.wikidata.org/entity/> PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#> PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?i ?l ?c ?n WHERE { ?i wdt:P31/wdt:P279* wd:%s . ?i wikibase:sitelinks ?n . FILTER(?n >= 5)
?i wdt:P625 ?c . ?i rdfs:label ?l . FILTER(lang(?l)="en") }"""
OUT = pathlib.Path(__file__).resolve().parent.parent / "src" / "lib" / "places.json"
KEEP = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None

# rivers and reefs are too small or not water by this coast
SEAS = {"ocean", "sea", "gulf", "bay", "strait", "channel", "sound", "fjord", "inlet", "lagoon", "generic"}
SEA_STEPS = 150  # points kept along a sea's width: its edge only decides which name an open spot gets
LEAST_KM2 = 2
# a point this far off the drawn shore still means that island
NEAR_KM = 3
SAME_DEG = 2
ONE_ISLAND = 0.8  # an island with this share of its nation needs no name beside the nation's: Cuba, not Viti Levu in Fiji
NE_LINKS = 1000  # Natural Earth's own name beats any number of Wikipedia languages
# a group's name may stand for its main island ("Abaco Islands" for Great Abaco), but not for a big one
GROUP_KM2 = 10_000
GROUP_BETTER = 3
CONTINENT_KM2 = 5_000_000
NATIONS = {"United States of America": "United States", "Bahamas": "The Bahamas"}
# Natural Earth's point lies on the northernmost islands
NATION_AT = {"The Bahamas": (-76.75, 23.75)}
KM = 111.32


def get(name, url):
    f = KEEP / name if KEEP else None
    if f and f.exists():
        return f.read_bytes()
    req = urllib.request.Request(url, headers={"User-Agent": "squelch places", "Accept": "text/csv, */*"})
    with urllib.request.urlopen(req, timeout=60) as r:
        data = r.read()
    if f:
        f.write_bytes(data)
    return data


def features(name):
    return json.loads(get(name + ".geojson", NE % name))["features"]


def islands_of(cls):
    text = get(cls + ".csv", QLEVER + "?" + urllib.parse.urlencode({"query": QUERY % cls})).decode()
    out = {}
    for r in csv.DictReader(io.StringIO(text)):
        c = r["c"].upper()
        if not c.startswith("POINT("):
            continue
        lon, lat = map(float, c[6:-1].split())
        out.setdefault(r["i"].rsplit("/", 1)[1], (r["l"], lon, lat, int(r["n"])))
    return out


def polygons(g):
    return [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]


def inside(ring, x, y):
    k = False
    a = ring[-1]
    for b in ring:
        if (a[1] > y) != (b[1] > y) and x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]:
            k = not k
        a = b
    return k


def km2(ring):
    s = 0
    a = ring[-1]
    for b in ring:
        s += (b[0] - a[0]) * (math.sin(math.radians(a[1])) + math.sin(math.radians(b[1])))
        a = b
    return abs(s) / 2 * math.pi / 180 * 6371**2


def off_km(ring, x, y):
    c = math.cos(math.radians(y))
    return min(math.hypot((p[0] - x) * c, p[1] - y) for p in ring) * KM


def title(name):
    return name.title() if name.isupper() else name


def bare(name):
    return name.lower().removeprefix("the ")


def known_enough(links, a):
    """A big island is known in many languages; a name with few on a big shape is a bay's islet or a cape."""
    return links >= min(20, math.sqrt(a) / 8)


def thin(ring):
    xs, ys = [p[0] for p in ring], [p[1] for p in ring]
    step = min(0.2, max(0.02, max(max(xs) - min(xs), max(ys) - min(ys)) / SEA_STEPS))
    out = [ring[0]]
    for p in ring[1:-1]:
        if math.hypot(p[0] - out[-1][0], p[1] - out[-1][1]) >= step:
            out.append(p)
    return [[round(p[0], 2), round(p[1], 2)] for p in out]


def main():
    if KEEP:
        KEEP.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(5) as pool:
        marine, countries, regions, land, single, groups = [
            f.result()
            for f in [
                pool.submit(features, "ne_10m_geography_marine_polys"),
                pool.submit(features, "ne_10m_admin_0_countries"),
                pool.submit(features, "ne_10m_geography_regions_polys"),
                pool.submit(features, "ne_10m_land"),
                pool.submit(islands_of, "Q23442"),
                pool.submit(islands_of, "Q1402592"),
            ]
        ]

    seas = []
    for f in marine:
        p = f["properties"]
        if p["featurecla"].lower() not in SEAS or not p["name"]:
            continue
        rings = [r for g in polygons(f["geometry"]) for r in map(thin, g) if len(r) > 2]
        if rings:
            seas.append({"name": title(p["name"]), "zoom": p["min_label"], "rings": rings})

    nations, nation_km2 = [], {}
    for f in countries:
        p = {k.upper(): v for k, v in f["properties"].items()}
        nation_km2[p["WIKIDATAID"]] = sum(km2(g[0]) for g in polygons(f["geometry"]))
        name = NATIONS.get(p["NAME_LONG"], p["NAME_LONG"])
        lon, lat = NATION_AT.get(name, (p["LABEL_X"], p["LABEL_Y"]))
        nations.append([name, round(lon, 2), round(lat, 2), p["MIN_LABEL"]])
    taken = {bare(n[0]) for n in nations}

    shapes = []
    for f in land:
        for g in polygons(f["geometry"]):
            r = g[0]
            a = km2(r)
            if LEAST_KM2 <= a < CONTINENT_KM2:
                xs, ys = [p[0] for p in r], [p[1] for p in r]
                shapes.append({"r": r, "a": a, "box": (min(xs), min(ys), max(xs), max(ys)), "one": [], "group": []})
    cells = {}
    for s in shapes:
        w, so, e, n = s["box"]
        for i in range(math.floor(w) - 1, math.floor(e) + 2):
            for j in range(math.floor(so) - 1, math.floor(n) + 2):
                cells.setdefault((i, j), []).append(s)

    def drawn(lon, lat):
        near = cells.get((math.floor(lon), math.floor(lat)), [])
        for s in near:
            w, so, e, n = s["box"]
            if w <= lon <= e and so <= lat <= n and inside(s["r"], lon, lat):
                return s
        m = NEAR_KM / KM
        mx = m / max(0.05, math.cos(math.radians(lat)))
        close = [(off_km(s["r"], lon, lat), i) for i, s in enumerate(near) if s["box"][0] - mx <= lon <= s["box"][2] + mx and s["box"][1] - m <= lat <= s["box"][3] + m]
        d = min(close, default=(NEAR_KM + 1, 0))
        return near[d[1]] if d[0] <= NEAR_KM else None

    # Natural Earth's own islands: the drawn shape of about the same size at the middle of its outline
    for f in regions:
        p = {k.upper(): v for k, v in f["properties"].items()}
        if p["FEATURECLA"] != "Island" or not p["NAME"]:
            continue
        for g in polygons(f["geometry"]):
            a = km2(g[0])
            for s in shapes:
                w, so, e, n = s["box"]
                x, y = (w + e) / 2, (so + n) / 2
                gx, gy = [q[0] for q in g[0]], [q[1] for q in g[0]]
                if 0.7 < s["a"] / max(a, 1) < 1.4 and abs((min(gx) + max(gx)) / 2 - x) < 0.3 and abs((min(gy) + max(gy)) / 2 - y) < 0.3:
                    s["one"].append((NE_LINKS, p["NAME_EN"] or title(p["NAME"]), x, y, False))
    # a nation that is one island is in the running too, and when it wins the island needs no second name
    for kind, found in (("group", {k: v for k, v in groups.items() if k not in single}), ("one", single)):
        for q, (name, lon, lat, n) in found.items():
            hit = drawn(lon, lat)
            if hit:
                if q in nation_km2 and hit["a"] <= nation_km2[q] * ONE_ISLAND:
                    continue  # The Bahamas' point lies on New Providence, which is not The Bahamas
                hit[kind].append((n, name, lon, lat, q in nation_km2))

    islands = []
    for s in shapes:
        one = max(s["one"], default=None)
        group = max(s["group"], default=None) if s["a"] < GROUP_KM2 else None
        best = group if group and (not one or group[0] >= GROUP_BETTER * one[0]) else one
        if not best or best[4] or bare(best[1]) in taken or not known_enough(best[0], s["a"]):
            continue
        # the point Wikidata gives is where people put the island; Natural Earth's is only the middle of the box
        at = next((c for c in s["one"] if c[1] == best[1] and c[0] < NE_LINKS), best)
        islands.append([best[1], round(at[2], 2), round(at[3], 2), round(math.sqrt(s["a"]), 1)])
    islands.sort(key=lambda i: -i[3])
    # Andros is drawn in several pieces: the biggest carries the name
    first = {}
    for i in islands:
        same = first.setdefault(i[0], [])
        if all(math.hypot(i[1] - j[1], i[2] - j[2]) > SAME_DEG for j in same):
            same.append(i)
    islands = [i for i in islands if any(i is j for j in first[i[0]])]

    OUT.write_text(json.dumps({"seas": seas, "nations": nations, "islands": islands}, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(len(seas), "seas,", len(nations), "nations,", len(islands), "islands of", len(shapes), "drawn,", OUT.stat().st_size // 1024, "KB")


main()
