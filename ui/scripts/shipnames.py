#!/usr/bin/env python3
"""Writes data/ship-names.txt: the names of US ships by MMSI, from the FCC's ship station licences (public record,
https://www.fcc.gov/uls/transactions/daily-weekly). Only the ship's name is kept, never who holds the licence.

Kept: active licences with a nine-digit MMSI. An MMSI goes to a new ship after an old one, so the newest licence wins.
The app reads the file from the main branch, so a push updates it; a new layout needs a new file name.
Run: python3 -I ui/scripts/shipnames.py [l_ship.zip]
"""
import io
import pathlib
import re
import sys
import urllib.request
import zipfile

URL = "https://data.fcc.gov/download/pub/uls/complete/l_ship.zip"
OUT = pathlib.Path(__file__).resolve().parent.parent.parent / "data" / "ship-names.txt"
# the first line; `shipinfo.rs` checks it
HEAD = "squelch ship names 1"
NO_NAME = {"NONE", "NO NAME", "TBD", "TBN", "TBA", "UNKNOWN", "UNNAMED", "NOT NAMED", "N/A", "NA"}


def rows(z, name):
    for line in z.read(name).split(b"\n"):
        try:
            text = line.decode("utf8")
        except UnicodeDecodeError:
            text = line.decode("cp1252", "replace")
        yield text.rstrip("\r").split("|")


def main():
    if len(sys.argv) > 1:
        data = pathlib.Path(sys.argv[1]).read_bytes()
    else:
        with urllib.request.urlopen(URL, timeout=60) as r:
            data = r.read()
    z = zipfile.ZipFile(io.BytesIO(data))
    # HD: 2 licence id, 6 status. SH: 2 licence id, 10 ship name, 22 MMSI (counted from 1).
    active = {f[1] for f in rows(z, "HD.dat") if len(f) > 5 and f[5] == "A"}
    best = {}
    for f in rows(z, "SH.dat"):
        if len(f) < 22 or f[1] not in active or not re.fullmatch(r"[2-7]\d{8}", f[21]):
            continue
        name = " ".join(f[9].split()).upper()
        if name in NO_NAME or not re.search(r"\w", name):
            continue
        best[f[21]] = max(best.get(f[21], (0, "")), (int(f[1]), name))
    if len(best) < 30_000:
        sys.exit(f"only {len(best)} ships: has the FCC changed the file?")
    OUT.write_text(HEAD + "\n" + "".join(f"{m}|{best[m][1]}\n" for m in sorted(best)), encoding="utf8")
    print(f"{len(best)} ships, {OUT.stat().st_size // 1000} KB")


main()
