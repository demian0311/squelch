#!/usr/bin/env python3
"""Writes ui/src/lib/logocolours.json: the main colours of each airline's logo, for airlines not drawn by hand.

Wikidata says which logo belongs to an ICAO code (P230, P154); Wikimedia Commons draws it small. Only its colours are
kept, never the logo. A logo in black, white or grey gives nothing, and that airline stays plain.
Run: python3 -I ui/scripts/logocolours.py <cache folder>. It asks slowly, because Wikimedia refuses a hurry, and goes on
where it stopped.
"""
import collections
import csv
import json
import pathlib
import re
import struct
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib

LIB = pathlib.Path(__file__).resolve().parent.parent / "src" / "lib"
CACHE = pathlib.Path(sys.argv[1])
AGENT = {"User-Agent": "squelch-logocolours/1.0 (https://github.com/demian0311/squelch)"}
QUERY = """SELECT ?code ?links ?logo ?ended WHERE {
  ?a wdt:P230 ?code ; wikibase:sitelinks ?links ; wdt:P154 ?logo . OPTIONAL { ?a wdt:P576 ?ended } }"""
PAUSE_S = 4
#: an airline that airlines.json does not have counts with this many Wikipedia articles
LINKS = 15
#: a pixel whose channels differ less than this is grey
GREY = 40
#: colours nearer than this are one colour
NEAR = 70
#: a second colour covers at least this much of the logo
LEAST = 0.1


def get(url, **headers):
    for wait in (0, 60, 120):
        time.sleep(wait)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={**AGENT, **headers}), timeout=30) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code != 429:
                raise
    sys.exit("refused for asking too much; run it again later")


def pixels(png):
    """Every pixel as (r, g, b, a) of a PNG that is not interlaced."""
    at, data, palette, clear = 8, b"", b"", b""
    while at < len(png):
        size, kind = struct.unpack(">I4s", png[at : at + 8])
        body = png[at + 8 : at + 8 + size]
        at += 12 + size
        if kind == b"IHDR":
            width, height, depth, colour, _, _, laced = struct.unpack(">IIBBBBB", body)
        elif kind == b"PLTE":
            palette = body
        elif kind == b"tRNS":
            clear = body
        elif kind == b"IDAT":
            data += body
    if laced:
        raise ValueError("interlaced")
    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[colour]
    step, row = max(1, channels * depth // 8), (width * channels * depth + 7) // 8
    raw, before = zlib.decompress(data), bytearray(row)
    for y in range(height):
        start = y * (row + 1)
        how, line = raw[start], bytearray(raw[start + 1 : start + 1 + row])
        for i in range(row):
            left, up = line[i - step] if i >= step else 0, before[i]
            corner = before[i - step] if i >= step else 0
            if how == 4:
                p = left + up - corner
                guess = min((abs(p - left), 0, left), (abs(p - up), 1, up), (abs(p - corner), 2, corner))[2]
            else:
                guess = (0, left, up, (left + up) // 2)[how]
            line[i] = (line[i] + guess) & 255
        before = line
        if depth == 16:
            line = line[::2]
        elif depth < 8:
            line = [(line[i * depth // 8] >> (8 - depth - i * depth % 8)) & ((1 << depth) - 1) for i in range(width * channels)]
        for x in range(width):
            v = line[x * channels : (x + 1) * channels]
            if colour == 3:
                yield (*palette[v[0] * 3 : v[0] * 3 + 3], clear[v[0]] if v[0] < len(clear) else 255)
            elif colour in (2, 6):
                yield (*v[:3], v[3] if colour == 6 else 255)
            else:
                grey = v[0] * 255 // ((1 << min(depth, 8)) - 1)
                yield (grey, grey, grey, v[1] if colour == 4 else 255)


def main_colours(png):
    """The one or two colours that cover most of the logo, as #rrggbb."""
    ink, sums = 0, collections.defaultdict(lambda: [0, 0, 0, 0])
    for r, g, b, a in pixels(png):
        if a < 200 or min(r, g, b) > 235:
            continue
        ink += 1
        if max(r, g, b) - min(r, g, b) >= GREY:
            s = sums[r // 24, g // 24, b // 24]
            for i, v in enumerate((r, g, b, 1)):
                s[i] += v
    found = []
    for r, g, b, count in sorted(sums.values(), key=lambda s: -s[3]):
        colour = (r // count, g // count, b // count)
        same = next((f for f in found if sum((x - y) ** 2 for x, y in zip(f[0], colour)) < NEAR**2), None)
        if same:
            same[1] += count
        else:
            found.append([colour, count])
    found = [f for f in sorted(found, key=lambda f: -f[1]) if f[1] / ink >= LEAST]
    return ["#%02x%02x%02x" % f[0] for f in found[:2]]


def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    table = CACHE / "airlines.csv"
    if not table.exists():
        table.write_bytes(get("https://query.wikidata.org/sparql?" + urllib.parse.urlencode({"query": QUERY}), Accept="text/csv"))
    known = json.loads((LIB / "airlines.json").read_text())
    ts = (LIB / "liveries.ts").read_text()
    drawn = set(re.findall(r"\b[A-Z]{3}\b", ts[ts.index("const DRAWN") : ts.index("/** Written by")]))
    logos = {}
    for row in csv.DictReader(table.read_text().splitlines()):
        code, links = row["code"], int(row["links"])
        # a code used by several airlines: the best known one that still flies
        if row["logo"] and not row["ended"] and (code in known or links >= LINKS) and code not in drawn and links > logos.get(code, (-1,))[0]:
            logos[code] = (links, urllib.parse.unquote(row["logo"].split("FilePath/")[1]))
    out, missed = {}, 0
    for code, (_, name) in sorted(logos.items()):
        kept = CACHE / f"{code}.png"
        if not kept.exists():
            time.sleep(PAUSE_S)
            try:
                kept.write_bytes(get(f"https://commons.wikimedia.org/wiki/Special:FilePath/{urllib.parse.quote(name)}?width=250"))
            except (urllib.error.URLError, TimeoutError) as e:
                print(code, name, e, file=sys.stderr)
                missed += 1
                continue
        body = kept.read_bytes()
        if body[:4] != b"\x89PNG":
            continue  # a photo of a logo
        try:
            colours = main_colours(body)
        except (ValueError, zlib.error, KeyError) as e:
            print(code, name, e, file=sys.stderr)
            continue
        if colours:
            out[code] = colours
    lines = ",\n".join(f"  {json.dumps(c)}: {json.dumps(v)}" for c, v in out.items())
    (LIB / "logocolours.json").write_text("{\n" + lines + "\n}\n")
    print(len(logos), "logos,", len(out), "with colours,", missed, "not fetched: run again" if missed else "missing")


main()
