#!/usr/bin/env python3
"""Writes data/harbours.json: the shoreline, piers and main roads of cruise and big ports, which a user can download in
Settings so the Ships map works there with no network. The app reads it from the main branch: a push updates it.

Data: OpenStreetMap through the Overpass API, © OpenStreetMap contributors, ODbL. (Not OpenFreeMap: its terms do not
let an app repackage its tiles.) Each port is one box of about HALF_KM * 2 a side, as SVG paths in units of the box
(0..UNITS, y down, Web Mercator); `water` lies over land.
Run (needs `pip install shapely`): python3 ui/scripts/harbours.py <folder for the raw answers> [--fetch] [port ...]
With Overpass too busy, regional files (https://download.geofabrik.de, https://download.openstreetmap.fr/extracts) do
the same: `--pbf <file.osm.pbf> ...` in place of ports writes the raw answers for every port they hold (needs `osmium`).
A raw answer already in the folder is not asked for again; --fetch stops after asking.
"""
import concurrent.futures
import json
import math
import pathlib
import sys
import time
import urllib.parse
import urllib.request

from shapely import STRtree
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import linemerge, polygonize, unary_union

API = "https://overpass-api.de/api/interpreter"
OUT = pathlib.Path(__file__).resolve().parent.parent.parent / "data" / "harbours.json"
HALF_KM = 6
UNITS = 8192
SIMPLIFY = 2.0  # units, about 3 m
MIN_AREA = 60 * 60 / 2  # units²: smaller ponds and islets go
ROADS = "motorway|trunk|primary|secondary"

# slug: name, lat, lon of the middle of the harbour
PORTS = {
    "port-canaveral": ("Port Canaveral", 28.410, -80.610), "miami": ("Miami", 25.775, -80.165),
    "port-everglades": ("Port Everglades", 26.085, -80.115), "palm-beach": ("Port of Palm Beach", 26.768, -80.050),
    "tampa": ("Tampa", 27.935, -82.440), "key-west": ("Key West", 24.555, -81.800),
    "jacksonville": ("Jacksonville", 30.400, -81.545), "savannah": ("Savannah", 32.100, -81.110),
    "charleston": ("Charleston", 32.785, -79.920), "norfolk": ("Norfolk", 36.900, -76.310),
    "baltimore": ("Baltimore", 39.255, -76.575), "philadelphia": ("Philadelphia", 39.910, -75.135),
    "new-york": ("New York", 40.690, -74.040), "cape-liberty": ("Cape Liberty", 40.665, -74.075),
    "manhattan": ("Manhattan piers", 40.768, -73.998), "boston": ("Boston", 42.350, -71.030),
    "newport": ("Newport", 41.485, -71.330), "portland-maine": ("Portland, Maine", 43.655, -70.245),
    "bar-harbor": ("Bar Harbor", 44.392, -68.200), "halifax": ("Halifax", 44.650, -63.565),
    "mobile": ("Mobile", 30.690, -88.035), "new-orleans": ("New Orleans", 29.940, -90.060),
    "galveston": ("Galveston", 29.310, -94.795), "houston": ("Houston", 29.735, -95.200),
    "corpus-christi": ("Corpus Christi", 27.815, -97.400),
    "los-angeles": ("Los Angeles", 33.745, -118.265), "long-beach": ("Long Beach", 33.755, -118.200),
    "san-diego": ("San Diego", 32.710, -117.180), "san-francisco": ("San Francisco", 37.800, -122.390),
    "oakland": ("Oakland", 37.800, -122.310), "seattle": ("Seattle", 47.605, -122.350),
    "vancouver": ("Vancouver", 49.290, -123.100), "victoria": ("Victoria", 48.420, -123.390),
    "ketchikan": ("Ketchikan", 55.342, -131.650), "juneau": ("Juneau", 58.297, -134.405),
    "skagway": ("Skagway", 59.450, -135.325), "honolulu": ("Honolulu", 21.305, -157.870),
    "nassau": ("Nassau", 25.080, -77.340), "freeport": ("Freeport", 26.520, -78.770),
    "coco-cay": ("CocoCay", 25.818, -77.940), "great-stirrup-cay": ("Great Stirrup Cay", 25.825, -77.900),
    "half-moon-cay": ("Half Moon Cay", 24.580, -75.955), "castaway-cay": ("Castaway Cay", 26.085, -77.535),
    "ocean-cay": ("Ocean Cay", 25.420, -79.210), "bimini": ("Bimini", 25.735, -79.285),
    "princess-cays": ("Princess Cays", 24.640, -76.160), "bermuda-dockyard": ("Bermuda Dockyard", 32.325, -64.835),
    "hamilton-bermuda": ("Hamilton, Bermuda", 32.290, -64.785), "st-georges-bermuda": ("St George's, Bermuda", 32.380, -64.675),
    "havana": ("Havana", 23.140, -82.340), "cozumel": ("Cozumel", 20.490, -86.965),
    "playa-del-carmen": ("Playa del Carmen", 20.620, -87.075), "costa-maya": ("Costa Maya", 18.735, -87.695),
    "progreso": ("Progreso", 21.310, -89.670), "veracruz": ("Veracruz", 19.205, -96.130),
    "belize-city": ("Belize City", 17.490, -88.185), "roatan": ("Roatan", 16.315, -86.545),
    "grand-cayman": ("George Town, Grand Cayman", 19.295, -81.385), "montego-bay": ("Montego Bay", 18.465, -77.930),
    "falmouth-jamaica": ("Falmouth, Jamaica", 18.495, -77.655), "ocho-rios": ("Ocho Rios", 18.412, -77.108),
    "kingston": ("Kingston", 17.965, -76.820), "labadee": ("Labadee", 19.785, -72.245),
    "amber-cove": ("Amber Cove", 19.835, -70.730), "puerto-plata": ("Puerto Plata", 19.805, -70.695),
    "la-romana": ("La Romana", 18.415, -68.955), "santo-domingo": ("Santo Domingo", 18.470, -69.880),
    "grand-turk": ("Grand Turk", 21.430, -71.150), "san-juan": ("San Juan", 18.455, -66.105),
    "ponce": ("Ponce", 17.970, -66.620), "st-thomas": ("St Thomas", 18.332, -64.935),
    "st-john": ("Cruz Bay, St John", 18.332, -64.800), "tortola": ("Road Town, Tortola", 18.420, -64.612),
    "st-croix": ("Frederiksted, St Croix", 17.715, -64.885), "st-maarten": ("Philipsburg, St Maarten", 18.015, -63.045),
    "st-kitts": ("Basseterre, St Kitts", 17.290, -62.720), "antigua": ("St John's, Antigua", 17.122, -61.855),
    "guadeloupe": ("Pointe-a-Pitre", 16.230, -61.540), "dominica": ("Roseau, Dominica", 15.300, -61.390),
    "martinique": ("Fort-de-France", 14.595, -61.060), "st-lucia": ("Castries, St Lucia", 14.012, -60.995),
    "barbados": ("Bridgetown, Barbados", 13.105, -59.630), "st-vincent": ("Kingstown, St Vincent", 13.150, -61.230),
    "grenada": ("St George's, Grenada", 12.048, -61.755), "trinidad": ("Port of Spain", 10.650, -61.520),
    "aruba": ("Oranjestad, Aruba", 12.520, -70.045), "curacao": ("Willemstad, Curacao", 12.110, -68.935),
    "bonaire": ("Kralendijk, Bonaire", 12.150, -68.280), "cartagena": ("Cartagena", 10.405, -75.535),
    "santa-marta": ("Santa Marta", 11.250, -74.215), "colon": ("Colon", 9.360, -79.905),
    "balboa": ("Balboa", 8.945, -79.560), "limon": ("Puerto Limon", 9.995, -83.050),
}


def bounds(lat, lon):
    dla = HALF_KM / 111.195
    dlo = dla / math.cos(math.radians(lat))
    return lat - dla, lon - dlo, lat + dla, lon + dlo


def ask(raw, slug):
    f = raw / f"{slug}.json"
    if f.exists():
        return True
    _, lat, lon = PORTS[slug]
    b = ",".join(f"{v:.5f}" for v in bounds(lat, lon))
    q = f"""[out:json][timeout:90];(way["natural"="coastline"]({b});way["natural"="water"]({b});relation["natural"="water"]({b});
way["waterway"~"riverbank|dock"]({b});way["man_made"~"^(pier|breakwater|groyne|quay)$"]({b});relation["man_made"="pier"]({b});way["highway"~"^({ROADS})$"]({b}););out geom;"""
    for wait in (5, 15, 30, 60, 60, 120, 0):
        try:
            req = urllib.request.Request(API, urllib.parse.urlencode({"data": q}).encode(), {"User-Agent": "harbour-pack-script/1.0"})
            with urllib.request.urlopen(req, timeout=60) as r:
                d = json.load(r)
            if d.get("remark"):
                raise ValueError(d["remark"])
            f.write_text(json.dumps(d))
            print(slug, "ok", flush=True)
            time.sleep(1)
            return True
        except Exception as e:
            print(slug, "retry:", str(e)[:80], flush=True)
            time.sleep(wait)
    return False


def wanted(t):
    """The same choice as the query in `ask`."""
    return t.get("natural") in ("coastline", "water") or t.get("waterway") in ("riverbank", "dock") or t.get("man_made") in ("pier", "breakwater", "groyne", "quay") or t.get("highway") in ROADS.split("|")


def split(raw, file):
    """The elements of each port that has no raw answer yet, from one regional file."""
    import osmium

    ports = {s: bounds(lat, lon) for s, (_, lat, lon) in PORTS.items() if not (raw / f"{s}.json").exists()}
    relations = []
    for o in osmium.FileProcessor(file, osmium.osm.RELATION):
        t = dict(o.tags)
        if t.get("natural") == "water" or t.get("man_made") == "pier":
            relations.append((o.id, t, [(m.ref, m.role) for m in o.members if m.type == "w"]))
    members = {ref for _, _, ms in relations for ref, _ in ms}
    ways, near = {}, {s: set() for s in ports}
    for o in osmium.FileProcessor(file, osmium.osm.NODE | osmium.osm.WAY).with_locations():
        if not o.is_way() or not (o.id in members or wanted(o.tags)):
            continue
        g = [{"lat": n.lat, "lon": n.lon} for n in o.nodes if n.location.valid()]
        if len(g) < 2:
            continue
        ways[o.id] = (dict(o.tags), g)
        s, n = min(p["lat"] for p in g), max(p["lat"] for p in g)
        w, e = min(p["lon"] for p in g), max(p["lon"] for p in g)
        for slug, b in ports.items():
            if s < b[2] and n > b[0] and w < b[3] and e > b[1]:
                near[slug].add(o.id)
    found = {}
    for slug, ids in near.items():
        kinds = [ways[i][0] for i in ids]
        # a file's edge can touch a port it does not hold
        if not any("natural" in t for t in kinds):
            continue
        els = [{"type": "way", "id": i, "tags": ways[i][0], "geometry": ways[i][1]} for i in sorted(ids) if wanted(ways[i][0])]
        els += [{"type": "relation", "id": i, "tags": t, "members": [{"type": "way", "ref": r, "role": role, "geometry": ways[r][1]} for r, role in ms if r in ways]} for i, t, ms in relations if any(r in ids for r, _ in ms)]
        found[slug] = els
    return found


def build(raw, slug):
    name, lat, lon = PORTS[slug]
    s, w, n, e = bounds(lat, lon)
    merc = lambda la: math.asinh(math.tan(math.radians(la)))
    top, bottom = merc(n), merc(s)
    xy = lambda p: ((p["lon"] - w) / (e - w) * UNITS, (top - merc(p["lat"])) / (top - bottom) * UNITS)
    frame = box(0, 0, UNITS, UNITS)
    coast, water, piers, pier_lines, roads = [], [], [], [], []
    for el in json.loads((raw / f"{slug}.json").read_text())["elements"]:
        t = el.get("tags", {})
        if el["type"] == "relation":
            parts = {"outer": [], "inner": []}
            for m in el["members"]:
                if m.get("geometry") and len(m["geometry"]) > 1:
                    parts["inner" if m.get("role") == "inner" else "outer"].append(LineString([xy(p) for p in m["geometry"] if p]))
            rings = {k: unary_union([p.buffer(0) for p in polygonize(linemerge(v) if len(v) > 1 else v)]) if v else Polygon() for k, v in parts.items()}
            (piers if t.get("man_made") else water).append(rings["outer"].difference(rings["inner"]).intersection(frame))
            continue
        g = [xy(p) for p in el["geometry"]]
        if len(g) < 2:
            continue
        closed = g[0] == g[-1] and len(g) > 3
        if t.get("natural") == "coastline":
            coast.append(LineString(g))
        elif t.get("man_made"):
            (piers.append(Polygon(g).buffer(0).intersection(frame)) if closed else pier_lines.append(LineString(g).intersection(frame)))
        elif t.get("highway"):
            roads.append(LineString(g).intersection(frame))
        elif closed:
            water.append(Polygon(g).buffer(0).intersection(frame))
    # OSM coastlines run with the land on the left. y points down here, so the water is on the side found below.
    if coast:
        clipped = [c.intersection(frame) for c in coast]
        faces = list(polygonize(unary_union([*clipped, frame.exterior])))
        votes = [0.0] * len(faces)
        tree = STRtree(faces)
        for c in clipped:
            for line in getattr(c, "geoms", [c]):
                if line.geom_type != "LineString":
                    continue
                for (x1, y1), (x2, y2) in zip(line.coords, line.coords[1:]):
                    d = math.hypot(x2 - x1, y2 - y1)
                    if d < 1e-6:
                        continue
                    mx, my, ox, oy = (x1 + x2) / 2, (y1 + y2) / 2, -(y2 - y1) / d * 0.05, (x2 - x1) / d * 0.05
                    # heading (dx, dy) with y down, the right hand is (-dy, dx): water
                    for sign in (1, -1):
                        p = Point(mx + sign * ox, my + sign * oy)
                        for i in tree.query(p):
                            if faces[i].contains(p):
                                votes[i] += sign * d
        water += [f for f, v in zip(faces, votes) if v > 0]
    wet = unary_union(water).simplify(SIMPLIFY)
    pier = unary_union([*piers, *[p.buffer(4) for p in pier_lines]]).simplify(1)

    def ring(r):
        pts = [(round(x), round(y)) for x, y in r.coords[:-1]]
        out, last = "", None
        for p in pts:
            if p == last:
                continue
            out += f"M{p[0]} {p[1]}l" if last is None else f"{p[0] - last[0]} {p[1] - last[1]} "
            last = p
        return out.replace(" -", "-").rstrip() + "z"

    # holes run the other way round: the map fills water by that
    def area(g):
        polys = [p for p in getattr(g, "geoms", [g]) if isinstance(p, Polygon) and p.area >= MIN_AREA]
        return "".join(ring(r) for p in map(orient, polys) for r in [p.exterior, *[i for i in p.interiors if Polygon(i).area >= MIN_AREA]])

    def lines(gs):
        m = unary_union([g for g in gs if not g.is_empty])
        m = linemerge(m) if m.geom_type == "MultiLineString" else m
        out = ""
        for g in getattr(m, "geoms", [m]):
            if g.geom_type != "LineString" or g.length < 40:
                continue
            c = [(round(x), round(y)) for x, y in g.simplify(4).coords]
            out += f"M{c[0][0]} {c[0][1]}l" + " ".join(f"{b[0] - a[0]} {b[1] - a[1]}" for a, b in zip(c, c[1:]))
        return out.replace(" -", "-")

    small = MIN_AREA
    globals()["MIN_AREA"] = 60  # a pier is thin
    pier_path = area(pier)
    globals()["MIN_AREA"] = small
    data = {"id": slug, "name": name, "north": round(n, 6), "west": round(w, 6), "south": round(s, 6), "east": round(e, 6), "units": UNITS, "water": area(wet), "pier": pier_path, "road": lines(roads) if roads else ""}
    print(f"{slug:22} {len(json.dumps(data)) // 1024:4} KB  water {wet.area / UNITS**2:4.0%}  piers {len(getattr(pier, 'geoms', [pier])) if not pier.is_empty else 0}", flush=True)
    return data


if __name__ == "__main__":
    raw = pathlib.Path(sys.argv[1])
    raw.mkdir(parents=True, exist_ok=True)
    if sys.argv[2:3] == ["--pbf"]:
        # together, because an island can be in two files: St Maarten is half Dutch, half French
        files, ports = sys.argv[3:], {}
        with concurrent.futures.ProcessPoolExecutor(4) as pool:
            for found in pool.map(split, [raw] * len(files), files):
                for slug, els in found.items():
                    held = ports.setdefault(slug, {})
                    for el in els:
                        k = (el["type"], el["id"])
                        if k not in held or len(el.get("members", [])) > len(held[k].get("members", [])):
                            held[k] = el
        for slug, held in ports.items():
            els = list(held.values())
            if sum("highway" in el["tags"] or "man_made" in el["tags"] for el in els) < 3:
                continue
            (raw / f"{slug}.json").write_text(json.dumps({"elements": els}))
            print(slug, len(els), flush=True)
        raise SystemExit
    names = [a for a in sys.argv[2:] if a != "--fetch"]
    pick = names or list(PORTS)
    # one at a time: the server is often too busy. A port with no answer is named at the end; run again for it.
    late = [s for s in pick if not ask(raw, s)]
    if late:
        print("no answer:", *late)
    if "--fetch" in sys.argv:
        raise SystemExit
    # ports not built now keep what the file has
    held = {p["id"]: p for p in json.loads(OUT.read_text())["ports"]} if OUT.exists() else {}
    with concurrent.futures.ProcessPoolExecutor(4) as pool:
        ready = [s for s in pick if s not in late]
        held.update({p["id"]: p for p in pool.map(build, [raw] * len(ready), ready)})
    lines = ",\n".join(json.dumps(held[s], separators=(",", ":"), ensure_ascii=False) for s in PORTS if s in held)
    OUT.write_text('{"format":1,"credit":"© OpenStreetMap contributors, ODbL","ports":[\n' + lines + "\n]}\n")
