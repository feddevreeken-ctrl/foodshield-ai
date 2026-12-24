"""
refresh_us_crop_condition.py - USDA NASS Crop Progress per state and crop (data/us_crop_condition.json). Keyless.

Every issue of the newest season is read, and each state, crop and measure keeps its newest week, so corn condition
stays available (with its own week_ending) after its last October table. The report stops from December to early April:
the feed then keeps the last in-season values and says season_paused. Any unreadable issue keeps the last good file.
"""
from __future__ import annotations

import re
import time
from datetime import date, datetime

import _nass
from _common import keep_last_good, write_json

OUT = "us_crop_condition.json"
PAGE = _nass.SITE + "/publication/crop-progress"
PARSER = 1   # raise it when parse_table or merge changes: the stored result is then read again from the releases
CLASSES = ("very_poor", "poor", "fair", "good", "excellent")
CROPS = {"Winter Wheat": "winter_wheat", "Spring Wheat": "spring_wheat", "Corn": "corn", "Soybean": "soybeans",
         "Soybeans": "soybeans", "Cotton": "cotton", "Rice": "rice", "Sorghum": "sorghum", "Peanut": "peanuts",
         "Peanuts": "peanuts", "Sugarbeets": "sugarbeets", "Sunflowers": "sunflowers", "Oat": "oats", "Oats": "oats",
         "Barley": "barley", "Pasture and Range": "pasture_range"}
TITLE = re.compile(rf"^({'|'.join(sorted(CROPS, key=len, reverse=True))}) (.*?)[\s-]*Selected States")


def _day(text: str, year) -> str:
    return datetime.strptime(f"{text.strip().rstrip(',')} {year}", "%B %d %Y").date().isoformat()


def _area(name: str):
    """(key, display name, states in the aggregate) for a row label, or None."""
    name = _nass.row_name(name)
    if name in _nass.ABBR:
        return _nass.ABBR[name], name, None
    m = re.fullmatch(r"(\d+) States", name)
    return ("US", "Selected states", int(m.group(1))) if m else None


def parse_table(title: str, rows: list) -> list:
    """[(area, name, crop, measure, record)] from one table; [] when it is not a crop table. Raises on a bad layout."""
    m = TITLE.match(title)
    if not m:
        return []
    crop, stage = CROPS[m.group(1)], m.group(2).strip(" -").lower().replace(" ", "_")
    heads = [c for t, c in rows if t == "h" and any(c)]
    body = [c for t, c in rows if t == "d" and c and c[0].strip()]
    out = []
    if stage == "condition":
        week = re.search(r"Week Ending (\w+ \d{1,2}), (\d{4})", title)
        labels = [x.lower().replace(" ", "_") for x in next(h for h in heads if h[0] == "State")[1:6]]
        if labels != list(CLASSES) or not week:
            raise ValueError(f"unknown condition layout: {title}")
        ending, before = _day(week.group(1), week.group(2)), {}
        for c in body:
            values = [_nass.number(x) for x in c[1:6]]
            if all(v is None for v in values):
                continue
            compare = c[0] in ("Previous week", "Previous year")   # NASS leaves single classes (NA) in these two
            if not compare and (any(v is None for v in values) or not 97 <= sum(values) <= 103):
                raise ValueError(f"condition row does not add up in {title}: {c}")
            rec = dict(zip(CLASSES, (None if v is None else int(v) for v in values)))
            for key, i, j in (("good_excellent", 3, 4), ("poor_very_poor", 0, 1)):
                rec[key] = None if values[i] is None or values[j] is None else int(values[i] + values[j])
            if compare:
                before[c[0].lower().replace(" ", "_")] = rec
            elif (a := _area(c[0])):
                out.append((a[0], a[1], crop, "condition", dict(week_ending=ending, **rec, **({"states": a[2]} if a[2] else {}))))
        for area, _, _, _, rec in out:
            if area == "US":
                rec.update(before)
    else:
        i = next((i for i, h in enumerate(heads) if h[0] == "State"), None)
        if i is None or len(heads) <= i + 1 or heads[i + 1][4].strip() != "Average":
            raise ValueError(f"unknown progress layout: {title}")
        days, years, span = heads[i][1:4], heads[i + 1][1:4], heads[i][4].strip()
        last_year, prev_week, ending = (_day(d, y) for d, y in zip(days, years))
        if not (last_year < prev_week < ending):
            raise ValueError(f"progress dates out of order in {title}: {last_year}, {prev_week}, {ending}")
        for c in body:
            if not (a := _area(c[0])):
                continue
            ly, pw, now, avg = (_nass.number(x) for x in c[1:5])
            if now is None:
                continue
            if not 0 <= now <= 100:
                raise ValueError(f"progress outside 0-100 in {title}: {c}")
            out.append((a[0], a[1], crop, stage, {"week_ending": ending, "pct": now, "previous_week": pw, "last_year": ly,
                                                  "average_5y": avg, "average_years": span, **({"states": a[2]} if a[2] else {})}))
    if not out:
        raise ValueError(f"no rows read from {title}")
    return out


def merge(issues: list) -> dict:
    """issues: parsed tables of each release, any order. Newest week_ending wins per area, crop and measure."""
    areas = {}
    for area, name, crop, measure, rec in (x for issue in issues for x in issue):
        c = areas.setdefault(area, {"name": name, "crops": {}})["crops"].setdefault(crop, {})
        slot, key = (c, "condition") if measure == "condition" else (c.setdefault("progress", {}), measure)
        if key not in slot or rec["week_ending"] > slot[key]["week_ending"]:
            slot[key] = rec
    return areas


def season_paused(release: date, today: date) -> bool:
    """No weekly report between early December and early April. The last report must be this winter's: a listing that froze
    in August, or a year ago, is an outage and not a pause."""
    last_autumn = date(today.year if today.month == 12 else today.year - 1, 11, 20)
    return ((today - release).days > 9 and release >= last_autumn
            and (today.month in (12, 1, 2, 3) or (today.month == 4 and today.day <= 10)))


def main() -> int:
    deadline, today = time.monotonic() + 170, date.today()
    try:
        links, same = {}, None
        for page in range(8):
            found = _nass.zip_links(_nass.get(f"{PAGE}?page={page}", deadline).text, "prog")
            links.update(found)
            if page == 0 and (same := _nass.nothing_new(OUT, found, PARSER)):
                break
            if page == 0 and found:
                newest = max(y for y, _ in found)
                _nass.note_new(OUT, [u for (y, _), u in found.items() if y == newest])
            if links and min(y for y, _ in found or links) < max(y for y, _ in links):
                break
        else:
            raise ValueError("the listing never reached the season before, so this season may be incomplete")
        season = max(y for y, _ in links)
        wanted = same["_meta"]["release_urls"] if same else [links[k] for k in sorted(links) if k[0] == season]
        first, last = min(w for y, w in links if y == season), max(w for y, w in links if y == season)
        if not same and len(wanted) < (last - first + 1) - 2:
            raise ValueError(f"only {len(wanted)} of the {season} issues {first}-{last} are listed")

        def issue(url):
            t = _nass.tables(_nass.get(url, deadline).content)
            return _nass.released(t), [row for title, rows in t for row in parse_table(title, rows)]

        same = same or _nass.unchanged(OUT, wanted, PARSER)
        if same:
            release, latest = date.fromisoformat(same["data"]["released"]), []
        else:
            issues = _nass.fetch_all(issue, wanted)
            release, latest = max(issues, key=lambda x: x[0])
            if not latest:
                raise ValueError(f"no crop tables in the {release} issue")
        paused = season_paused(release, today)
        if not paused and (today - release).days > 16:
            raise ValueError(f"newest issue listed is {release}, in season")
        areas = same["data"]["areas"] if same else merge([rows for _, rows in issues])
        if "condition" not in areas.get("US", {}).get("crops", {}).get("winter_wheat", {}):
            raise ValueError("no winter wheat condition in the whole season")
    except Exception as e:
        keep_last_good(OUT, f"NASS Crop Progress: {type(e).__name__}: {e}", e)

    week_ending = same["data"]["week_ending"] if same else max(r[4]["week_ending"] for r in latest)
    write_json(OUT, {"season": season, "released": release.isoformat(), "week_ending": week_ending, "season_paused": paused,
                     "areas": areas},
               source="USDA NASS Crop Progress (esmis.nal.usda.gov/publication/crop-progress)",
               notes=("Condition in percent of the crop; progress in percent of planted area. Each record carries its own "
                      "week_ending; autumn winter wheat records belong to the next harvest. US is NASS's aggregate of the "
                      "surveyed states, not all states. No weekly report from December to early April."),
               status="ok", meta={"as_of": week_ending, "season_paused": paused, "issues_read": len(wanted), "url": PAGE,
                                  "release_urls": sorted(wanted), "parser": PARSER})
    print(f"[OK] us_crop_condition: {len(wanted)} issues{' (unchanged)' if same else ''}, {len(areas) - 1} states, released {release}, paused {paused}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
