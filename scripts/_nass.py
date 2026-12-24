"""
_nass.py - shared reading of USDA NASS releases at esmis.nal.usda.gov (keyless) and the state list. A release zip holds
one all-tables CSV: table number, row type (t title, h header, u unit, d data, f footnote), then the cells.
"""
from __future__ import annotations

import csv
import io
import json
import re
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime

from _common import DATA_DIR, NoAnswer, http_get, newer_seen

SITE = "https://esmis.nal.usda.gov"
# Generic on purpose: these hosts get no project name.
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; data-refresh/1.0)"}

_STATES = (
    "AL 01 Alabama,AK 02 Alaska,AZ 04 Arizona,AR 05 Arkansas,CA 06 California,CO 08 Colorado,CT 09 Connecticut,"
    "DE 10 Delaware,FL 12 Florida,GA 13 Georgia,HI 15 Hawaii,ID 16 Idaho,IL 17 Illinois,IN 18 Indiana,IA 19 Iowa,"
    "KS 20 Kansas,KY 21 Kentucky,LA 22 Louisiana,ME 23 Maine,MD 24 Maryland,MA 25 Massachusetts,MI 26 Michigan,"
    "MN 27 Minnesota,MS 28 Mississippi,MO 29 Missouri,MT 30 Montana,NE 31 Nebraska,NV 32 Nevada,NH 33 New Hampshire,"
    "NJ 34 New Jersey,NM 35 New Mexico,NY 36 New York,NC 37 North Carolina,ND 38 North Dakota,OH 39 Ohio,"
    "OK 40 Oklahoma,OR 41 Oregon,PA 42 Pennsylvania,RI 44 Rhode Island,SC 45 South Carolina,SD 46 South Dakota,"
    "TN 47 Tennessee,TX 48 Texas,UT 49 Utah,VT 50 Vermont,VA 51 Virginia,WA 53 Washington,WV 54 West Virginia,"
    "WI 55 Wisconsin,WY 56 Wyoming,PR 72 Puerto Rico")
STATES = {a: (f, n) for a, f, n in (s.split(" ", 2) for s in _STATES.split(","))}
ABBR = {n: a for a, (_, n) in STATES.items()}


def get(url: str, deadline: float, headers: dict | None = None, **kw):
    """http_get with the generic agent. `deadline` is a time.monotonic() value no attempt may pass."""
    if time.monotonic() >= deadline:
        raise NoAnswer(f"out of time before GET {url}")
    return http_get(url, headers={**HEADERS, "Accept": "*/*", **(headers or {})}, timeout=25, deadline=deadline, **kw)


def fetch_all(fn, items, workers=6) -> list:
    """fn over items in threads, in order. The first failure raises: a feed is never built from half its requests."""
    with ThreadPoolExecutor(workers) as pool:
        return list(pool.map(fn, items))


def unchanged(filename: str, urls: list, parser: int) -> dict | None:
    """The stored envelope when it was built whole from exactly these release files by this parser version, else None.
    Release files never change once out (a reissue gets a new name), so there is nothing to download again."""
    try:
        env = json.loads((DATA_DIR / filename).read_text())
        m = env["_meta"]
        same = m.get("status") == "ok" and m.get("release_urls") == sorted(urls) and m.get("parser") == parser
        return env if same and env.get("data") else None
    except (OSError, ValueError, KeyError, AttributeError, TypeError):
        return None


def note_new(filename: str, urls) -> None:
    """Remember that the listing shows a release our stored copy was not built from (_common.newer_seen)."""
    try:
        have = set(json.loads((DATA_DIR / filename).read_text())["_meta"]["release_urls"])
    except (OSError, ValueError, KeyError, AttributeError, TypeError):
        return   # nothing stored to compare with
    if set(urls) - have:
        newer_seen(filename)


def nothing_new(filename: str, links: dict, parser: int) -> dict | None:
    """The stored envelope when the first listing page (`links`) shows no issue of the newest season that it was not built
    from: one request instead of the whole listing. A reissue of an issue further back is found at the next new issue."""
    try:
        env = json.loads((DATA_DIR / filename).read_text())
        season = max(y for y, _ in links)
        new = {u for (y, _), u in links.items() if y == season} - set(env["_meta"]["release_urls"])
        return None if new or env["data"]["season"] != season else unchanged(filename, env["_meta"]["release_urls"], parser)
    except (OSError, ValueError, KeyError, AttributeError, TypeError):
        return None


def zip_links(html: str, stem: str) -> dict:
    """{(year, part): url} of the release zips named <stem><NN><YY>[_n].zip on a publication page. A reissue (_n) wins."""
    out = {}
    for path, nn, yy, rev in re.findall(rf'href="([^"]*/{stem}(\d\d)??(\d\d)(?:_(\d+))?\.zip)"', html):
        key, r = (2000 + int(yy), int(nn or 0)), int(rev or 0)
        if key not in out or r >= out[key][0]:
            out[key] = (r, path if path.startswith("http") else SITE + path)
    return {k: v[1] for k, v in out.items()}


def tables(zip_bytes: bytes) -> list:
    """[(title, [(type, cells)])] from the release zip's all-tables CSV."""
    z = zipfile.ZipFile(io.BytesIO(zip_bytes))
    name = next(n for n in z.namelist() if n.endswith("all_tables.csv"))
    by = {}
    for r in csv.reader(io.StringIO(z.read(name).decode("cp1252", "replace"))):
        if len(r) > 1:
            by.setdefault(r[0], []).append((r[1], r[2:]))
    out = []
    for rows in by.values():
        titles = [c[0] for t, c in rows if t == "t" and c]
        if len(titles) > 1:
            title = re.sub(r"\s+", " ", re.sub(r"[^\x20-\x7e]", " - ", titles[1])).strip()
            out.append((title, rows))
    return out


def released(zip_tables: list) -> date:
    """Release date printed on every table of the zip."""
    for _, rows in zip_tables:
        for t, c in rows:
            m = t == "t" and c and re.search(r"Released (\w+ \d{1,2}, \d{4})", c[0])
            if m:
                return datetime.strptime(m.group(1), "%B %d, %Y").date()
    raise ValueError("release zip without a release date")


def number(cell: str):
    """Table cell to float. '-' is zero; (NA), (D), (X), (Z) and blanks are None."""
    s = cell.strip().replace(",", "")
    if s == "-":
        return 0.0
    try:
        return float(s)
    except ValueError:
        return None


def row_name(cell: str) -> str:
    return re.sub(r"(\s+\d+/)+$", "", cell).strip()
