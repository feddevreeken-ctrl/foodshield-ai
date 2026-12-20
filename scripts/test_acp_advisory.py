"""Regression tests for the ACP advisory parser in refresh_shipping_gauges.py (no network).

2026-12-20: A-44-2026 came back date-only. CI read it from ACP's news item, which puts feet first and gives no year
("49 feet (14.94 meters) beginning December 27"); the parser only knew the PDF order "14.94 m (49.0 feet)"."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import refresh_shipping_gauges as g  # noqa: E402

A44_PDF = ("Advisory To Shipping No. A-44-2026 \n\n\nDecember 2, 2026 \nTO: All Shipping Agents, Owners, and Operators \n"
           "SUBJECT: Adjustment to the Maximum Allowable Draft in the Neopanamax Locks. \nBased on current and projected "
           "Gatun Lake levels for the upcoming weeks and the low precipitation \nrecorded during November 2026, the Panama "
           "Canal Authority (ACP) announces that, effective December \n27, 2026, the maximum authorized draft allowed for "
           "vessels transiting the Neopanamax Locks will be \n14.94 m (49.0 feet) Tropical Fresh Water (TFW).")
A44_NEWS = ("Today, the Panama Canal announced through an Advisory to Shipping that the maximum authorized draft for vessels "
            "transiting the Neopanamax locks will be 49 feet (14.94 meters) beginning December 27. The measure reflects "
            "current and projected levels of water at Gatun Lake for the coming weeks.")
A36_A = ("Advisory To Shipping No. A-36-2026 September 28, 2026 Due to improved water conditions in the Locks, effective "
         "immediately and until further notice, the maximum authorized draft, for vessels transiting the Neopanamax locks "
         "will be 14.94 m (49.0 feet).")
A36_B = ("Advisory To Shipping No. A-36-2026 September 28, 2026 Based on the favourable projections for the following weeks, "
         "the maximum authorized draft for vessels transiting the Neopanamax Locks is hereby set effective immediately and "
         "until further notice at 14.94 m (49.0 feet).")
# A news item in January about a step in December of the year before would be wrong; the rule only rolls forward.
JAN_NEWS = ("The maximum authorized draft for vessels transiting the Neopanamax locks will be 50 feet (15.24 meters) "
            "beginning January 5.")


def val(f, k):
    return (f.get(k) or {}).get("value")


def main():
    fails = []
    f = g.parse_advisory_text(A44_PDF, "A-44-2026")
    if (val(f, "draft_ft"), val(f, "draft_m"), val(f, "draft_effective"), val(f, "advisory_date")) != (49.0, 14.94, "2026-12-27", "2026-12-02"):
        fails.append(f"A-44 PDF: {f}")
    if "49.0 feet" not in f.get("draft_ft", {}).get("snippet", "") or "December 27, 2026" not in f.get("draft_effective", {}).get("snippet", ""):
        fails.append(f"A-44 PDF: the snippets must carry the source sentence: {f.get('draft_ft')}")
    f = g.parse_advisory_text(A44_NEWS, "A-44-2026", pub="Wed, 02 Dec 2026 23:40:53 +0000")
    if (val(f, "draft_ft"), val(f, "draft_m"), val(f, "draft_effective")) != (49.0, 14.94, "2026-12-27"):
        fails.append(f"A-44 news item (feet first, no year): {f}")
    elif "no year" not in f["draft_effective"].get("note", "") or "beginning December 27" not in f["draft_effective"]["snippet"]:
        fails.append(f"A-44 news item: an inferred year must say so and keep the sentence: {f['draft_effective']}")
    for name, text in (("A-36 first", A36_A), ("A-36 second", A36_B)):
        f = g.parse_advisory_text(text, "A-36-2026")
        if (val(f, "draft_ft"), val(f, "draft_m"), val(f, "draft_effective"), val(f, "draft_until"),
                val(f, "draft_effective_date")) != (49.0, 14.94, "immediately", "further notice", "2026-09-28"):
            fails.append(f"{name} phrasing: {f}")
    f = g.parse_advisory_text(JAN_NEWS, "A-1-2027", pub="Tue, 15 Dec 2026 10:00:00 +0000")
    if (val(f, "draft_ft"), val(f, "draft_effective")) != (50.0, "2027-01-05"):
        fails.append(f"a year-less January date after a December advisory is next year: {f}")
    f = g.parse_advisory_text("Advisory To Shipping No. A-9-2026 March 3, 2026 The maximum authorized draft will increase from "
                              "48 feet (14.63 meters) to 49 feet (14.94 meters). Effective March 20, 2026.", "A-9-2026")
    if val(f, "draft_ft") != 49.0:
        fails.append(f"from X to Y: the new limit is the last figure: {f.get('draft_ft')}")
    f = g.parse_advisory_text("Gatun Lake stands at 86.29 feet (26.30 meters) today.", "A-9-2026")
    if "draft_ft" in f:
        fails.append(f"a lake level is not a draft limit: {f['draft_ft']}")
    for x in fails:
        print("FAIL", x)
    print("PASS - ACP advisory parser" if not fails else f"{len(fails)} failure(s)")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
