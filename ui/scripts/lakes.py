#!/usr/bin/env python3
"""Writes ui/src/lib/lakes.json: the world's larger lakes, as rings the maps cut out of the land (even-odd).

Natural Earth 10m lakes and reservoirs (public domain). Thinned to THIN_KM, rounded to 0.001 degrees (about 100 m).
A lake that is already water in world-atlas land-10m is left out: cut out twice, it would be land.
Run: python3 -I ui/scripts/lakes.py, then maplines.py --states, which leaves these shores out of the state lines.
"""
import json
import math
import pathlib
import urllib.request

LAKES = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_lakes.geojson"
UI = pathlib.Path(__file__).resolve().parent.parent
OUT = UI / "src" / "lib" / "lakes.json"
LAND = UI.parent / "node_modules" / "world-atlas" / "land-10m.json"
THIN_KM = 0.15
# a lake with more than this share of its shore in the sea is a lagoon the coastline already has
SEA_SHARE = 0.1


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "squelch lakes"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def land_rings():
    t = json.loads(LAND.read_text())
    (sx, sy), (tx, ty) = t["transform"]["scale"], t["transform"]["translate"]
    arcs = []
    for arc in t["arcs"]:
        x = y = 0
        pts = []
        for dx, dy in arc:
            x += dx
            y += dy
            pts.append((x * sx + tx, y * sy + ty))
        arcs.append(pts)
    for g in t["objects"]["land"]["geometries"]:
        for poly in g["arcs"] if g["type"] == "MultiPolygon" else [g["arcs"]]:
            for ring in poly:
                pts = []
                for a in ring:
                    pts += arcs[a] if a >= 0 else arcs[~a][::-1]
                yield pts


class Land:
    """Even-odd test by rows of latitude."""

    def __init__(self):
        self.rows = {}
        for ring in land_rings():
            # over the date line without a jump, else its long edge crosses the whole world
            flat = [ring[0]]
            for p in ring[1:]:
                step = p[0] - flat[-1][0]
                flat.append((p[0] - 360 * round(step / 360), p[1]))
            ring = flat
            for a, b in zip(ring, ring[1:] + ring[:1]):
                for row in range(math.floor(min(a[1], b[1]) * 10), math.floor(max(a[1], b[1]) * 10) + 1):
                    self.rows.setdefault(row, []).append((a, b))

    def holds(self, p):
        x, y = p
        return any(self.at(x + turn, y) for turn in (-360, 0, 360))

    def at(self, x, y):
        odd = False
        for (ax, ay), (bx, by) in self.rows.get(math.floor(y * 10), ()):
            if (ay > y) != (by > y) and x < ax + (y - ay) / (by - ay) * (bx - ax):
                odd = not odd
        return odd


def thin(line):
    """Douglas-Peucker."""
    k = math.cos(math.radians(line[0][1]))
    keep = {0, len(line) - 1}
    todo = [(0, len(line) - 1)]
    while todo:
        i, j = todo.pop()
        ax, ay = line[i][0] * k, line[i][1]
        dx, dy = line[j][0] * k - ax, line[j][1] - ay
        d2 = dx * dx + dy * dy
        far, at = 0, None
        for m in range(i + 1, j):
            px, py = line[m][0] * k - ax, line[m][1] - ay
            t = max(0, min(1, (px * dx + py * dy) / d2)) if d2 else 0
            d = math.hypot(px - t * dx, py - t * dy) * 111.19
            if d > far:
                far, at = d, m
        if far > THIN_KM:
            keep.add(at)
            todo += [(i, at), (at, j)]
    return [[round(line[i][0], 3), round(line[i][1], 3)] for i in sorted(keep)]


def main():
    land = Land()
    out = []
    left = []
    for f in fetch(LAKES)["features"]:
        g = f["geometry"]
        for poly in g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]:
            shore = poly[0][:: max(1, len(poly[0]) // 60)]
            wet = sum(not land.holds(p[:2]) for p in shore) / len(shore)
            if wet > SEA_SHARE:
                left.append((f["properties"].get("name"), round(wet, 2)))
                continue
            if wet:
                print("partly in the sea:", f["properties"].get("name"), round(wet, 2))
            out += [r for r in map(thin, poly) if len(r) > 3]
    OUT.write_text(json.dumps(out, separators=(",", ":")))
    print("left out:", left)
    print(OUT, OUT.stat().st_size, len(out), sum(map(len, out)))


main()
