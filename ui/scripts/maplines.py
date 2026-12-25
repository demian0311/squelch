#!/usr/bin/env python3
"""Writes ui/src/lib/maplines.json: US state lines and highways for the local map.

States: us-atlas 3.0.1 states-10m (Census cartographic boundaries, ISC), without their sea coast: the maps draw that
themselves from world-atlas land-10m, and two coasts that differ by a mile look untidy. The same for the shores of the
lakes in lakes.json (`lakes.py`, run it first). The borders with Canada and Mexico stay.
Highways: Natural Earth 10m roads (public domain), major and secondary, inside US boxes.
Coordinates are rounded to 0.01 degrees (about 1 km), which is all a 400 km map shows.
Run: python3 -I ui/scripts/maplines.py [--states]   (--states keeps the roads the file has; they take minutes to fetch)
"""
import json
import math
import pathlib
import sys
import urllib.request

STATES = "https://cdn.jsdelivr.net/npm/us-atlas@3.0.1/states-10m.json"
ROADS = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_roads.geojson"
OUT = pathlib.Path(__file__).resolve().parent.parent / "src" / "lib" / "maplines.json"
LAND = OUT.parents[3] / "node_modules" / "world-atlas" / "land-10m.json"
LAKES = OUT.parent / "lakes.json"
# a state's outer edge this near the coast or a lake shore is that shore, km
COAST_KM = 10
# what is left of an outer edge is a bay or an islet, not a border, when shorter than this, km
LEAST_KM = 60
# lower 48, Alaska, Hawaii: (west, south, east, north)
BOXES = [(-125.5, 24, -66, 49.5), (-170, 51, -129, 72), (-161, 18.5, -154, 22.5)]
KINDS = {"Major Highway": 1, "Beltway": 1, "Secondary Highway": 0}


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "squelch maplines"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)


def inside(x, y):
    return any(w <= x <= e and s <= y <= n for w, s, e, n in BOXES)


def squeeze(line):
    out = []
    for x, y in line:
        p = [round(x, 2), round(y, 2)]
        if not out or out[-1] != p:
            out.append(p)
    return out if len(out) > 1 else None


def arcs(t):
    (sx, sy), (tx, ty) = t["transform"]["scale"], t["transform"]["translate"]
    for arc in t["arcs"]:
        x = y = 0
        pts = []
        for dx, dy in arc:
            x += dx
            y += dy
            pts.append((x * sx + tx, y * sy + ty))
        yield pts


def km(a, b):
    return math.hypot((a[0] - b[0]) * math.cos(math.radians(a[1])), a[1] - b[1]) * 111.19


def dense(line, step=2):
    """The line with a point at least every `step` km."""
    for a, b in zip(line, line[1:]):
        # from one side of the date line to the other is no line across the map
        n = 1 if abs(a[0] - b[0]) > 180 else max(1, math.ceil(km(a, b) / step))
        for i in range(n):
            yield (a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)
    yield line[-1]


class Coast:
    CELL = 0.5

    def __init__(self):
        self.cells = {}
        for line in [*arcs(json.loads(LAND.read_text())), *json.loads(LAKES.read_text())]:
            if not any(-180 <= x <= -60 and 15 <= y <= 73 for x, y in line):
                continue
            for p in dense(line):
                self.cells.setdefault(self.cell(p), []).append(tuple(p))

    def cell(self, p):
        return math.floor(p[0] / self.CELL), math.floor(p[1] / self.CELL)

    def near(self, p):
        cx, cy = self.cell(p)
        return any(km(p, q) < COAST_KM for i in (-1, 0, 1) for j in (-1, 0, 1) for q in self.cells.get((cx + i, cy + j), ()))


def leaves(x):
    if isinstance(x, int):
        yield x if x >= 0 else ~x
    else:
        for y in x:
            yield from leaves(y)


def states():
    t = fetch(STATES)
    uses = {}
    for g in t["objects"]["states"]["geometries"]:
        for a in set(leaves(g.get("arcs", []))):
            uses[a] = uses.get(a, 0) + 1
    coast = Coast()
    out = []
    for i, pts in enumerate(arcs(t)):
        runs = [pts]
        # an edge of one state only: the sea, a lake or another country
        if uses.get(i, 0) < 2:
            # a straight border has few points, so it is cut between them
            runs = [[]]
            for p in dense(pts):
                if coast.near(p):
                    runs.append([])
                else:
                    runs[-1].append(p)
            corners = set(pts)
            runs = [[p for k, p in enumerate(r) if k in (0, len(r) - 1) or p in corners] for r in runs]
            runs = [r for r in runs if sum(km(a, b) for a, b in zip(r, r[1:])) >= LEAST_KM]
        out += [line for line in map(squeeze, runs) if line]
    return out


def roads():
    out = []
    for f in fetch(ROADS)["features"]:
        kind = KINDS.get(f["properties"].get("type"))
        g = f["geometry"]
        if kind is None or not g:
            continue
        for ln in g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]:
            if any(inside(x, y) for x, y in ln):
                line = squeeze(ln)
                if line:
                    out.append({"major": kind, "c": line})
    return out


OUT.write_text(json.dumps({"states": states(), "roads": json.loads(OUT.read_text())["roads"] if "--states" in sys.argv else roads()}, separators=(",", ":")))
print(OUT, OUT.stat().st_size)
