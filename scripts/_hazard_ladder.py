"""_hazard_ladder.py - Watch, Monitor, Warning, Alert for what is not weather: conflict, trade measures, routes, flood, fire.

Beside the crop level, never added to it. The four words mean the same thing in every ladder:
  watch    a first sign, not yet a problem for a crop         note it and check the crop calendar
  monitor  a real event near a crop or on its route           ask the supplier or carrier every week
  warning  it now touches field work, trade or passage        line up a second origin or route
  alert    large, at a place or moment that decides supply    use the second origin or route, check contracts
A level starts the day its line is crossed. Route, flood and fire levels fall only after END_DAYS under the line, so one good
reading does not switch them off. A conflict level falls when the rolling three-month total does, a trade measure when it ends.

The lines are FoodShield judgement on top of the measured trigger. How often they were reached in the past:
  route  28 straits, 155 weeks to 20 Dec 2026: watch 5%, monitor 16%, warning 13%, alert 6% of strait-weeks.
         Red Sea attacks (19 Nov 2023): Bab el-Mandeb monitor after 55 days, warning after 65; Suez after 72 and 84.
         Panama drought: warning already on 1 Nov 2023, alert after 19 days. End of the Black Sea deal (17 Jul 2023): monitor
         after 32 days, never a warning in 60: a miss.
  flood  25 Dec 2026: 17 of 1,344 regions read (3 watch, 4 monitor, 7 warning, 3 alert). False alarms remain: 5 of 9 Bangladesh regions on
         20 Jul 2023 and 4 of 13 around the Tonle Sap in Oct 2023, both ordinary wet seasons.
  fire   25 Dec 2026: 18 of 1,616 regions (4 watch, 12 monitor, 2 warning). Against last year alone it would have been 80 at risk.
"""
from __future__ import annotations

from datetime import date

STEPS = ("watch", "monitor", "warning", "alert")
ACTION = {"watch": "Note it and check the crop calendar.", "monitor": "Ask the supplier or carrier every week.",
          "warning": "Line up a second origin or route.", "alert": "Use the second origin or route and check contracts."}
# floods and fires hit a place, not a route: first find out how much of the crop was hit
FIELD = {"flood": {"alert": "Ask today if the fields stood in water, and hold a second origin ready. The water is seen near the crop, not on it.", "monitor": "Ask the supplier how much of the crop stood in water.", "warning": "Ask for a damage report, and look for a second origin if you buy from this region."},
         "fire": {"monitor": "Ask the supplier if fields or stores burned.", "warning": "Ask for a damage report, and look for a second origin if you buy from this region."}}


def action(level, kind=None):
    return FIELD.get(kind, {}).get(level) or ACTION[level]


MEANING = {
    "conflict": {"watch": "10 to 24 people killed in three months in a province where the crop grows.",
                 "monitor": "25 or more killed there, or a national total that is heavy for the country.",
                 "warning": "25 or more killed there while the crop is being planted or harvested.",
                 "alert": "100 or more killed there while the crop is being planted or harvested."},
    "trade": {"watch": "News of an export measure on this crop. We have not seen the official text.",
              "monitor": "A measure reported by AMIS, or officially announced and not yet in force.",
              "warning": "An official measure is in force in a country with 1% or more of world exports of the crop. A smaller exporter is a Monitor, and so is a licence rule in a country with under 5%: exports go on.",
              "alert": "An export ban is in force in a country with 5% or more of world exports of the crop."},
    "route": {"watch": "Fewer ships than in any of the years 2019-2023, by less than 10% of the usual.",
              "monitor": "10% fewer ships than usual, or 15% fewer dry-bulk ships.",
              "warning": "20% fewer ships than usual, or 25% fewer dry-bulk ships while all ships are fewer too.",
              "alert": "Half the usual ships or less."},
    "flood": {"watch": "More flood water than in these weeks of the last five years, but on under 120 km2 or by less than half.",
              "monitor": "Half as much again as the wettest of those years, on 120 km2 or more, with a crop in the field.",
              "warning": "Twice the wettest of those years, on 240 km2 or more, with a crop in the field. Rice before its harvest stays at Monitor: it stands in water by design.",
              "alert": "Three times the wettest of those years, on 480 km2 or more, with a crop in the field."},
    "river": {"watch": "The highest day of the last week reached a flow seen every other year.",
              "monitor": "It reached a flow seen once in five years: a flood on this river, read at one point per country.",
              "warning": "It reached a flow seen once in twenty years."},
    "fire": {"watch": "More fires than in any of the last five years near a crop that can burn, but by less than half, or the crop is not dry now.",
             "monitor": "Half as many fires again as in the busiest of the last five years, and 25 more, while the crop can burn.",
             "warning": "Twice the busiest of those years while the crop can burn.",
             "alert": "Three times the busiest of those years, at least 100 in a week, while the crop can burn."},
    # one step each: the source gives no size to grade by
    "storm": {"warning": "Storm-force winds passed over the region while the crop could be hurt."},
    "news": {"watch": "A strike, transport or policy story that names the crop or its route."},
}
ENDS = {"conflict": "Ends when the three-month total falls under the line.", "trade": "Ends when the measure ends or is not confirmed for 90 days.",
        "route": "Ends after a week above the line. After a year in which passage falls no further it shows as Monitor.", "flood": "Ends after a week under the line.", "river": "Ends when a week passes under the line.", "fire": "Ends after a week under the line.",
        "storm": "Ends two weeks after the storm.", "news": "Ends two weeks after the last story."}
END_DAYS = 7
BIG_EXPORTER_PCT = 5.0     # % of world exports
SMALL_EXPORTER_PCT = 1.0   # under it no buyer abroad has to look for a second origin (our choice)
# straits that food imports on file depend on (chokepoint_flows.json), the way round Africa and the way out of the Sea of Azov. The
# other PortWatch straits keep their ship counts and get no level: fewer ships there touch no food flow we know of.
FOOD_STRAITS = {"suez", "panama", "bosporus", "bab_el_mandeb", "malacca", "hormuz", "gibraltar", "dover", "cape_of_good_hope", "kerch"}
OLD_ROUTE_DAYS = 364       # a year at a level without getting worse is the new normal: carriers and prices have adapted
BULK_MIN_PER_DAY = 3.0     # 84 ships in four weeks; chance alone moves that by about 11%, one a day (28 ships) by 19%
FLOOD_SMALL_PX, FLOOD_WARN_PX = 20, 40      # some 120 and 240 km2: under them a reservoir or a few wet pixels double the usual (our choice)
FLOOD_ALERT_PX = 80        # map pixels of about 6 km2 at the equator: some 480 km2 in the box
FIRE_ALERT_N = 100
FIRE_MORE, FIRE_MIN = 1.5, 25      # half as many again and 25 more: 111 against 109 is the same season (our choice)
CONFLICT_WATCH, CONFLICT_ALERT = 10, 100
BUSY = ("planting", "harvest")
IDLE = ("off season", None)


def rank(level) -> int:
    return STEPS.index(level) + 1 if level in STEPS else 0


def highest(levels):
    return max(levels, key=rank, default=None)


def conflict(deaths, stage, line):
    """One province and the stage of a crop there. line: the deaths at which the province counts (_conflict_rules)."""
    if deaths < CONFLICT_WATCH:
        return None
    if deaths < line:
        return "watch"
    if stage not in BUSY:
        return "monitor"
    return "alert" if deaths >= CONFLICT_ALERT else "warning"


def trade(state, measure="", export_share=None):
    """state: 'news' | 'reported' | 'announced' | 'in_force'."""
    if state == "news":
        return "watch"
    if state in ("reported", "announced"):
        return "monitor"
    words = str(measure).lower()
    ban = any(w in words for w in ("ban", "prohibit", "suspen")) and not any(w in words for w in ("duty", "tax", "tariff", "levy"))      # a duty suspended is an easing
    if ban and (export_share or 0) >= BIG_EXPORTER_PCT:
        return "alert"
    if not ban and ("licen" in words or "permit" in words) and (export_share or 0) < BIG_EXPORTER_PCT:
        return "monitor"                  # exports go on with a paper: slower, not stopped
    return "monitor" if export_share is not None and export_share < SMALL_EXPORTER_PCT else "warning"


def route(total_pct, bulk_pct, usual_total, usual_bulk, below_all_years):
    """% against the usual. Straits with under one usual ship a day have no level: a % there is noise."""
    if total_pct is None or not usual_total or usual_total < 1:
        return None
    bulk = bulk_pct if bulk_pct is not None and (usual_bulk or 0) >= BULK_MIN_PER_DAY else 0
    if total_pct <= -50:
        return "alert"                    # dry bulk alone never makes an Alert: other ships still pass
    if total_pct <= -20 or bulk <= -25 and total_pct < 0:
        return "warning"
    if total_pct <= -10 or bulk <= -15:
        return "monitor"
    return "watch" if below_all_years and total_pct < 0 else None


def settled(step, day, year_on_year_pct):
    """A Warning or Alert of over a year in which passage is no longer falling (10% at most under last year) shows as Monitor."""
    if not step or rank(step["level"]) < 3 or year_on_year_pct is None or year_on_year_pct < -10:
        return step
    old = (date.fromisoformat(day) - date.fromisoformat(step.get("high_since") or step["since"])).days > OLD_ROUTE_DAYS
    return {**step, "level": "monitor", "action": action("monitor"), "long_running": True} if old else step


def flood(flooded, water_px, usual_max_px, stage, crop=None):
    """flooded: build_flood_hotspots.judge(). usual_max_px: the wettest of the earlier years."""
    if not flooded:
        return None
    if stage in IDLE:
        return None                       # nothing in the field to drown
    times = water_px / max(usual_max_px or 0, 1)
    if water_px < FLOOD_SMALL_PX or times < 1.5:
        return "watch"
    if crop == "rice" and stage != "harvest":
        return "monitor"                  # paddy stands in water by design: more of it is a question, not yet damage
    if times >= 3 and water_px >= FLOOD_ALERT_PX:
        return "alert"
    return "warning" if times >= 2 and water_px >= FLOOD_WARN_PX else "monitor"


def river(return_years):
    """Highest of 2, 5 and 20 years that the last seven days reached (refresh_openmeteo_flood.py)."""
    return {2: "watch", 5: "monitor", 20: "warning"}.get(return_years)


def fire(at_risk, now, busiest, can_burn):
    """at_risk: _sat_interpret.fire_risk. busiest: most fires in a week in the same half month of the last five years. can_burn:
    the crop carries fire and stands in the field."""
    if now is None or busiest is None or now <= busiest:
        return None
    times = now / max(busiest, 1)
    if not at_risk or times < FIRE_MORE or now - busiest < FIRE_MIN:
        return "watch" if can_burn else None
    if times >= 3 and now >= FIRE_ALERT_N:
        return "alert"
    return "warning" if times >= 2 else "monitor"


def carry(level, day: str, before: dict | None, kind=None) -> dict | None:
    """The step to show on `day`, given the last run's: {"level", "since", "met", "action"}, or None when there is none.
    since: first day at any level without a break; met: last day the shown level's own line was crossed."""
    old = before if before and before.get("level") in STEPS and before.get("met") else None
    gap = (date.fromisoformat(day) - date.fromisoformat(old["met"])).days if old else None
    if old and gap <= END_DAYS and rank(old["level"]) > rank(level):
        return old
    if not level:
        return None
    # a higher step that has just run out keeps its start date; after a longer gap (no data) the count starts again
    near = old if old and gap <= 2 * END_DAYS else None
    out = {"level": level, "since": near["since"] if near else day, "met": day, "action": action(level, kind)}
    if rank(level) >= 3:       # how long at Warning or higher: settled() may only call that old. Files from before this field held one start date
        out["high_since"] = (near.get("high_since") or (near["since"] if rank(near["level"]) >= 3 or near.get("long_running") else None) if near else None) or day
    return out


def legend(kind) -> dict:
    """What a page needs to explain one ladder: written into the data file, so page text and rule cannot drift apart."""
    return {"steps": [{"level": s, "meaning": MEANING[kind][s], "action": action(s, kind)} for s in STEPS if s in MEANING[kind]], "ends": ENDS[kind],
            "note": "Beside the crop level, never part of it. The lines are FoodShield judgement."}
