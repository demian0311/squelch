#!/usr/bin/env python3
"""Writes ui/src/lib/depth.png: how deep the sea is all over the world, for the maps' sea floor (`lib/seafloor.ts`).

NOAA ETOPO1 (free to use and redistribute), every third arc minute from ERDDAP, about 40 MB, kept in the folder given.
Each pixel is 0.1 degrees: the mean depth of its samples that are under water, smoothed with its neighbours, as a code. 0
is no sea; else STEPS codes to each band of BANDS, so that a band's edge can be found between two pixels. The edge lies
between two codes: a flat sea bed coded right on it came out as a pattern of squares. Only water joined to a sea of SEAS counts: the beds
of the Great Lakes are below sea level too. A few pixels of the shore's land take their
neighbours' depth, because this coast is coarser than the map's. `BANDS` and `STEPS` are in `lib/seafloor.ts` too.
Run: python3 -I ui/scripts/depth.py <folder for the download>
"""
import array
import concurrent.futures as cf
import pathlib
import struct
import sys
import urllib.request
import zlib

URL = "https://coastwatch.pfeg.noaa.gov/erddap/griddap/etopo180.nc?altitude%5B({}):3:({})%5D%5B(-180):3:(179.95)%5D"
STRIPS = [(-90, -60.05), (-60, -30.05), (-30, -0.05), (0, 29.95), (30, 59.95), (60, 89.95)]
COLS, ROWS = 7200, 600
OUT = pathlib.Path(__file__).resolve().parent.parent / "src" / "lib" / "depth.png"
BANDS = [0, 60, 1000, 2500, 4500, 6000, 7500, 11000]
STEPS = 10
BLEED = 3
# latitude and longitude. The Mediterranean, Black, Baltic and Red seas and the Persian Gulf are joined to the ocean here
SEAS = {"ocean": (0, -30), "Caspian": (41, 51)}


def code(m):
    for i, (a, b) in enumerate(zip(BANDS, BANDS[1:])):
        if m < b:
            return 1 + STEPS * i + int(STEPS * (m - a) / (b - a))
    return STEPS * (len(BANDS) - 1)


def strip(path):
    """Rows of depths, south to north, -1 for dry. Altitude is the last variable of the file: 16 bit, big endian."""
    raw = path.read_bytes()[-COLS * ROWS * 2:]
    a = array.array("h")
    a.frombytes(raw)
    if sys.byteorder == "little":
        a.byteswap()
    out = []
    for y in range(0, ROWS, 2):
        s, n = a[y * COLS:(y + 1) * COLS], a[(y + 1) * COLS:(y + 2) * COLS]
        row = array.array("h", [-1]) * (COLS // 2)
        for x in range(0, COLS, 2):
            wet = [-v for v in (s[x], s[x + 1], n[x], n[x + 1]) if v < 0]
            if wet:
                row[x // 2] = min(11000, sum(wet) // len(wet))
        out.append(row)
    return out


def smooth(rows):
    """Codes: each depth with its eight neighbours that are wet, the middle counted four times, the sides twice."""
    w = len(rows[0])
    known = [code(m) for m in range(11001)]
    out = []
    for y, r in enumerate(rows):
        new = bytearray(w)
        near = [(rows[j], 2 if j == y else 1) for j in (y - 1, y, y + 1) if 0 <= j < len(rows)]
        for x, v in enumerate(r):
            if v < 0:
                continue
            total = count = 0
            for t, k in near:
                for q, s in ((t[x - 1], k), (t[x], 2 * k), (t[(x + 1) % w], k)):
                    if q >= 0:
                        total += q * s
                        count += s
            new[x] = known[total // count]
        out.append(new)
    return out


def joined(rows):
    """Only what can be reached from SEAS over water."""
    w, h = len(rows[0]), len(rows)
    keep = [bytearray(w) for _ in rows]
    for name, (lat, lon) in SEAS.items():
        x, y = round((lon + 180) * 10), round((90 - lat) * 10)
        if not rows[y][x]:
            sys.exit(f"{name} is dry at its seed")
        keep[y][x] = rows[y][x]
        todo = [(x, y)]
        while todo:
            x, y = todo.pop()
            for a, b in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                a %= w
                if 0 <= b < h and rows[b][a] and not keep[b][a]:
                    keep[b][a] = rows[b][a]
                    todo.append((a, b))
    return keep


def bleed(rows):
    w = len(rows[0])
    new = [bytearray(r) for r in rows]
    for y, r in enumerate(rows):
        near = [rows[j] for j in (y - 1, y, y + 1) if 0 <= j < len(rows)]
        for x in range(w):
            if not r[x]:
                q = [v for t in near for v in (t[x - 1], t[x], t[(x + 1) % w]) if v]
                if q:
                    new[y][x] = min(q)
    return new


def png(rows):
    w = len(rows[0])
    body = bytearray()
    for r in rows:
        body += b"\x01" + bytes((a - b) & 255 for a, b in zip(r, b"\0" + r))
    chunk = lambda k, d: struct.pack(">I", len(d)) + k + d + struct.pack(">I", zlib.crc32(k + d))
    head = struct.pack(">IIBBBBB", w, len(rows), 8, 0, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(bytes(body), 9)) + chunk(b"IEND", b"")


def fetch(folder, i):
    path = folder / f"s{i}.nc"
    if not path.exists():
        part = path.with_suffix(".part")
        with urllib.request.urlopen(URL.format(*STRIPS[i]), timeout=300) as r:
            part.write_bytes(r.read())
        part.rename(path)
    if path.stat().st_size < COLS * ROWS * 2:
        sys.exit(f"{path} is cut short: delete it and run again")
    return path


def main():
    folder = pathlib.Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    with cf.ThreadPoolExecutor(3) as ex:
        paths = list(ex.map(lambda i: fetch(folder, i), range(len(STRIPS))))
    with cf.ProcessPoolExecutor(3) as ex:
        rows = [r for s in ex.map(strip, paths) for r in s][::-1]
    rows = joined(smooth(rows))
    for _ in range(BLEED):
        rows = bleed(rows)
    OUT.write_bytes(png(rows))
    print(OUT, OUT.stat().st_size, len(rows[0]), len(rows))


if __name__ == "__main__":
    main()
