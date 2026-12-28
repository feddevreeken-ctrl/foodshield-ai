#!/usr/bin/env python3
"""End-to-end checks for the El Niño panel.

Written after a long session of driving a live browser over CDP, where every
probe that slept through a map repaint timed out and told me nothing. Headless
Playwright with an explicit networkidle wait is deterministic and repeatable,
which is what a check like this has to be.

Uses the installed Chrome (channel="chrome") rather than downloading a browser.

    pip install playwright
    python tests/test_elnino_panel.py            # serves the repo itself
    python tests/test_elnino_panel.py --port 8801
"""
from __future__ import annotations

import argparse
import functools
import http.server
import re
import socketserver
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright
from playwright.sync_api import Page as _Page

# 2026-12-16 (owner: "fully redesign the El Niño tabs"): each lens now keeps one answer open and moves its evidence
# (Panama since-chart, bulletins, crop-belt test, ...) into one named fold. A wait for a visible element that exists
# but sits in a closed <details> opens that fold first, then waits as before; the checks still read the same element.
_orig_wfs = _Page.wait_for_selector
def _wfs_open_folds(self, selector, **kw):
    if kw.get("state") not in (None, "visible"):
        return _orig_wfs(self, selector, **kw)
    _orig_wfs(self, selector, **dict(kw, state="attached"))
    self.evaluate("""s => document.querySelectorAll(s).forEach(n => { for (let d = n.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) d.open = true; })""", selector)
    return _orig_wfs(self, selector, **kw)
_Page.wait_for_selector = _wfs_open_folds

ROOT = Path(__file__).resolve().parent.parent
FAILURES: list[str] = []
CHECKS = 0


# 2026-12-22: the chart writes CPC's season letters out as months (SON -> Sep-Nov).
SEASON_MONTHS = {'DJF': 'Dec-Feb', 'JFM': 'Jan-Mar', 'FMA': 'Feb-Apr', 'MAM': 'Mar-May', 'AMJ': 'Apr-Jun', 'MJJ': 'May-Jul',
                 'JJA': 'Jun-Aug', 'JAS': 'Jul-Sep', 'ASO': 'Aug-Oct', 'SON': 'Sep-Nov', 'OND': 'Oct-Dec', 'NDJ': 'Nov-Jan'}

STRIP_PROBE = """() => {
    const svg = document.querySelector('.enso-strip');
    if (!svg) return null;
    return {bars: svg.querySelectorAll('rect').length,
            now: (document.querySelector('.enso-analog-now-lab') || {}).textContent || null,
            hasLabel: !!svg.getAttribute('aria-label'),
            textInSvg: svg.querySelectorAll('text').length};
}"""

PANAMA_PROBE = """async () => {
    const svg = document.querySelector('.enso-pan-since');
    if (!svg) return null;
    const p = (await (await fetch('data/enso_lanes.json')).json()).data.lanes.find(l => l.id === 'panama');
    // 2026-09-29 audit: the slot limits read as a dated ladder in words under the chart, one step per advisory.
    const cap = svg.closest('.enso-plate').querySelector('.enso-log');
    return {steps: svg.closest('.enso-plate').querySelectorAll('.enso-pan-slots .enso-pan-step').length, want: p.precedent_2023.steps.length + p.live_2026.steps.length,
            years: [...svg.querySelectorAll('text')].map(t => t.textContent).filter(t => /^20\\d\\d(-\\d\\d)?$/.test(t)), cap: cap ? cap.textContent : ''};
}"""

NOW_PROBE = """() => {
    const plot = document.querySelector('.enso-analog');
    const svg = plot && plot.querySelector('svg');
    const lab = document.querySelector('.enso-analog-now-lab');
    const point = svg && svg.querySelector('.enso-live-point');
    if (!svg || !plot || !lab || !point) return null;
    const pr = svg.getBoundingClientRect(), gr = point.getBoundingClientRect();
    const pointY = gr.top + gr.height / 2, lr = lab.getBoundingClientRect();
    return {offset: Math.round((lr.top + lr.height / 2) - pointY),
            ruleY: Math.round(pointY - pr.top), label: lab.textContent,
            past: [...svg.querySelectorAll('.enso-analog-past')].map(p => p.getAttribute('d')),
            ticks: [...plot.querySelectorAll('.enso-y-tick')].map(e => e.textContent),
            overflow: (document.querySelector('.enso-overflow') || {}).textContent || ''};
}"""


def iso_text(d):
    # The page prints ISO dates as "21 Sep 2025" (isoText in index.html).
    import re as _re
    m = _re.match(r"^(\d{4})-(\d{2})-(\d{2})", str(d))
    mo = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
    return f"{int(m.group(3))} {mo[int(m.group(2)) - 1]} {m.group(1)}" if m else str(d)

def check(label: str, ok: bool, detail: str = "") -> None:
    global CHECKS
    CHECKS += 1
    if ok:
        print(f"  ok   {label}")
    else:
        print(f"  FAIL {label}" + (f" — {detail}" if detail else ""))
        FAILURES.append(label)


def serve(port: int) -> socketserver.TCPServer:
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))

    class Quiet(socketserver.TCPServer):
        allow_reuse_address = True

    httpd = Quiet(("127.0.0.1", port), handler)
    httpd.RequestHandlerClass.log_message = lambda *a, **k: None  # type: ignore[assignment]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def open_panel(page, base: str, tab: str = "elnino"):
    page.goto(f"{base}/index.html?tab={tab}", wait_until="networkidle")
    page.wait_for_selector("#enso-hero", state="attached")
    page.wait_for_function(
        "() => document.getElementById('enso-indices')"
        "        && document.getElementById('enso-indices').innerHTML.length > 0",
        timeout=25_000)
    resolved = "elnino" if tab == "ensomech" else tab
    page.wait_for_selector(f"#subview-{resolved}.active .enso-subview-meta", timeout=25_000)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8809)
    args = ap.parse_args()
    base = f"http://127.0.0.1:{args.port}"
    httpd = serve(args.port)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, channel="chrome")
        # 2026-12-21: the Sentinel-2 ground imagery (tiles.maps.eox.at) is a decorative third-party basemap;
        # on slow days its tiles take 35-40 s each and every networkidle wait times out. Stub it in the gate
        # only (the site still loads it): each tile is answered with a 1x1 dark JPEG, so no request fails and no
        # console error is raised; the credit/src check below reads the img src, which stays the EOX URL.
        _new_page = browser.new_page
        _eox_tile = __import__("base64").b64decode("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDiqKKKYj//2Q==")

        def _page_without_eox(*a, **k):
            pg = _new_page(*a, **k)
            # GIBS and OpenFreeMap tiles can take 35 s on a bad day; networkidle then needs more than the 30 s default.
            pg.set_default_navigation_timeout(90_000)
            pg.route("**/tiles.maps.eox.at/**", lambda r: r.fulfill(status=200, content_type="image/jpeg", body=_eox_tile,
                                                                   headers={"Access-Control-Allow-Origin": "*"}))
            return pg
        browser.new_page = _page_without_eox
        page = browser.new_page(viewport={"width": 1440, "height": 1000})
        # The Quick Start modal and the first-visit hint sit over the nav on a fresh
        # profile and swallow real clicks; the site stores both opt-outs in localStorage.
        page.add_init_script(
            "try { localStorage.setItem('foodshield_skip_intro', '1');"
            " localStorage.setItem('foodshield_hint_shown', '1'); } catch (e) {}")
        errors: list[str] = []
        # Serving the repo over a plain file server is not production: Vercel's
        # analytics shim does not exist here, and third-party APIs rate-limit a
        # loop of test loads. Those are environment noise. Anything else is not.
        IGNORE = ("_vercel/insights", "api.reliefweb.int", "tiles.openfreemap.org",
                  "basemaps.cartocdn.com")

        def note(text: str, where: str = "") -> None:
            # "Failed to load resource: ... 404" carries the URL in the message's
            # location, not its text, so both have to be checked.
            if not any(k in (text + " " + where) for k in IGNORE):
                errors.append(f"{text} [{where}]" if where else text)

        def on_console(m) -> None:
            if m.type != "error":
                return
            loc = m.location or {}
            note(m.text, loc.get("url", "") if isinstance(loc, dict) else "")

        page.on("pageerror", lambda e: note(str(e)))
        page.on("console", on_console)
        # A fetch cut off by the test's own navigation (the live-alerts poll) is not an application error. Nor is a
        # publisher's news thumbnail that refuses a headless browser (2026-09-30: ReliefWeb answers the HeadlessChrome
        # user agent with a 403 HTML page, which Chrome blocks as ERR_BLOCKED_BY_ORB; real Chrome gets the image, and the
        # page's onerror drops a failed thumbnail). First-party failures still count.
        page.on("requestfailed",
                lambda r: None if 'ERR_ABORTED' in str(r.failure or '')
                or ('ERR_BLOCKED_BY_ORB' in str(r.failure or '') and not r.url.startswith(base))
                else note(f"request failed: {r.failure or ''}", r.url))

        print("\nindex strip — comparability")
        open_panel(page, base)
        # 2026-12-26: True once a harvest model passes the past-winter test. Until then the page gives no modelled harvest, and
        # `if tested:` checks wait (the untested page has its own checks: no modelled number anywhere).
        tested = page.evaluate("""async () => (await (await fetch('/data/enso_outlook.json')).json()).data.rows_all.some(r => r.status === 'shown' && !r.in_season && !(r.model_quality && r.model_quality.tier === 'exploratory') && Math.abs(r.change_kt_record || 0) >= 1)""")
        switcher = page.locator('#enso-view-nav')
        # The switcher is the tab's jump nav: first in the tab, ahead of the status
        # header, the map and every view, pinned as a translucent hairline bar
        # (the owner: "this should stick but elegantly").
        leads = switcher.evaluate("el => !!(el.compareDocumentPosition(document.getElementById('enso-hero')) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(el.compareDocumentPosition(document.getElementById('enso-map')) & Node.DOCUMENT_POSITION_FOLLOWING) && !!el.closest('#tab-elnino') && getComputedStyle(el).position === 'sticky' && getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)' && el.getBoundingClientRect().bottom <= document.getElementById('enso-lead-elnino').getBoundingClientRect().top + 1")  # 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the lead header, not the folded hero, opens Ocean
        visible_here = switcher.is_visible()
        page.evaluate("showTab('global')")
        hidden_elsewhere = not switcher.is_visible()
        page.evaluate("showTab('elnino')")
        # 2026-09-22: the bar is opaque and docks flush under the site nav (owner:
        # content bleeding through the translucent bar read as a gap).
        check("view switcher leads the tab, pins as an opaque docked bar, and only shows on its host tab",
              leads and visible_here and hidden_elsewhere and switcher.is_visible())
        # 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): one chain replaces the five-cell bar
        # and the status band: six equal steps, Ocean to People, each a state and one number; the mark under a step is solid when
        # observed and dashed when expected or modelled; Rain opens Reported's rain-pattern check.
        check("lens bar is one six-step chain: equal steps, a state and one number each, observed solid and expected dashed, orange top rule",
              switcher.evaluate("""el => {
                const tabs = [...el.querySelectorAll('[role="tab"]')];
                const widths = tabs.map(t => t.getBoundingClientRect().width);
                const lab = tabs.map(t => ((t.querySelector('.enso-view-label') || {}).textContent || '').trim());
                return tabs.length === 6 && lab.join('|') === 'Ocean|Rain|Harvests|Shipping|Prices|People'  // 2026-12-24 (owner: "first tab of el nino tab needs to be the ocean one"): the cause first, then what it does
                    && tabs.every(t => t.querySelector('.ch-s')?.textContent.trim() && t.querySelector('.ch-n')?.textContent.trim())
                    && tabs.every(t => t.title && /\\((observed|forecast|our model|published|projection|past harvests)\\)$/.test(t.title))
                    && tabs.every(t => t.classList.contains('is-obs') !== t.classList.contains('is-exp'))
                    && tabs.every(t => getComputedStyle(t, '::before').borderBottomStyle === (t.classList.contains('is-exp') ? 'dashed' : 'solid'))
                    && document.getElementById('viewbtn-ensorain').getAttribute('aria-controls') === 'subview-ensorain'  // 2026-12-16 (owner: Rain step "doesnt open anything"): Rain is its own lens
                    && Math.max(...widths) - Math.min(...widths) < 1
                    && el.getBoundingClientRect().height <= 96
                    && getComputedStyle(el.querySelector('[aria-selected="true"]')).borderTopColor === 'rgb(201, 119, 58)';
              }"""))
        # Like the other content tabs, .content-page alone scrolls; #main is clipped.
        top_before = page.evaluate("""() => {
            const s = document.querySelector('#tab-elnino .content-page');
            s.scrollTop = 1400;
            return getComputedStyle(document.getElementById('main')).overflowY === 'hidden' ? s.scrollTop : 0;
        }""")
        check("switcher pins flush below site navigation without a shadow", switcher.evaluate("""el => {
            const r = el.getBoundingClientRect(), nav = document.getElementById('nav').getBoundingClientRect();
            return Math.abs(r.top-nav.bottom) <= 1 && getComputedStyle(el).boxShadow === 'none';
        }"""))
        page.evaluate("showTab('ensowater')")
        page.wait_for_selector('#subview-ensowater.active .enso-subview-meta')
        top_after = page.evaluate("() => { const s = document.querySelector('#tab-elnino .content-page'); return s ? s.scrollTop : window.scrollY; }")
        page.evaluate("showTab('elnino')")
        page.wait_for_selector('#subview-elnino.active .enso-subview-meta')
        check("a view change resets the sole content-page scroller", top_before > 0 and top_after == 0,
              f"{top_before} -> {top_after}")
        page.locator('#enso-map').scroll_into_view_if_needed()
        page.locator('#enso-map').hover(position={"x": 120, "y": 100})
        wheel_before = page.eval_on_selector('#tab-elnino .content-page', 'e => e.scrollTop')
        page.mouse.wheel(0, 240)
        page.wait_for_timeout(250)
        wheel_after = page.eval_on_selector('#tab-elnino .content-page', 'e => e.scrollTop')
        check("a wheel over the map scrolls the content page", wheel_after > wheel_before,
              f"{wheel_before} -> {wheel_after}")
        # A layer picked by hand belongs to the view it was picked on. Pressing
        # "Food inflation" on Ocean must not paint Reported with it. Off-lens
        # layers sit in the "All layers" fold, so open it first.
        page.evaluate("() => document.querySelectorAll('#tab-elnino details:is(.enso-all-layers,.enso-more-layers)').forEach(d => d.open = true)")
        page.locator('[data-native="enso-mode"][data-value="rtfp"]:visible').first.click()
        page.wait_for_timeout(600)
        picked_here = page.input_value('#enso-mode')
        page.evaluate("showTab('ensolive')")
        page.wait_for_selector('#subview-ensolive.active .enso-subview-meta')
        page.wait_for_timeout(600)
        after_switch = page.input_value('#enso-mode')
        url_after = page.evaluate("() => location.search")
        page.evaluate("showTab('elnino')")
        page.wait_for_selector('#subview-elnino.active .enso-subview-meta')
        check("a hand-picked layer stays on its view; the next view opens on its own lens",
              picked_here == 'rtfp' and after_switch == 'none' and 'enso_mode=rtfp' not in url_after,  # 2026-12-16 (coordinator: People map "opens in 'rain' mode"; drop the rain pattern there): People's own default is no land layer
              f"{picked_here} -> {after_switch} {url_after}")
        page.eval_on_selector_all(".enso-idx", "els => els.forEach(e => e.open = true)")
        kinds = page.eval_on_selector_all(
            ".enso-idx-grp-h b", "els => els.map(e => e.textContent)")
        check("rows are grouped by averaging window", len(kinds) >= 3, str(kinds))
        # Stage J replaced the shared per-group peak with each index's own
        # published threshold, so there is deliberately no 100% bar any more and
        # nothing is scaled against a different index. The bar carries its
        # threshold and a track that spans a whole number of thresholds. The
        # selector takes the fill span directly: the page's number walker wraps
        # digits in spans, and the tick labels now hold digits.
        bars = page.evaluate("""() => [...document.querySelectorAll('.enso-idx-grp')].map(g =>
            [...g.querySelectorAll('.enso-idx-bar')].map(b => ({
                threshold: Number(b.dataset.threshold),
                width: parseFloat((b.querySelector(':scope > span') || {style:{}}).style.width),
                ticks: b.querySelectorAll('.enso-idx-tick').length})))""")
        check("every index bar is scaled to its own published threshold, not a shared peak",
              bool(bars) and any(g for g in bars) and all(
                  b["threshold"] and b["ticks"] == 2 and b["width"] == b["width"] and 0 <= b["width"] <= 100
                  for g in bars for b in g), str(bars))
        frees = page.eval_on_selector_all(
            ".enso-idx-cmp:not(.enso-idx-cmp-bad) .enso-idx-cmp-v", "els => els.map(e => e.textContent)")
        check("every published pair names exactly one free variable",
              bool(frees) and all(t.count(":") == 1 for t in frees), str(frees))
        check("the incomparable pair is shown as incomparable",
              page.locator(".enso-idx-cmp-bad").count() >= 1)

        check("Ocean defaults to observed SST with the backdrop enabled",
              page.input_value('#enso-mode') == 'sst' and page.is_checked('#enso-tog-sst')
              and page.locator('.enso-tag-interpolation').count() == 0)
        page.evaluate("showTab('ensoharvest')")
        page.wait_for_selector('#subview-ensoharvest.active .enso-cal', state='attached')  # 2026-09-27: the calendar is a folded reference
        # 2026-09-30 court: Harvests opens on the 2027 outlook at one winter (harvest27); the ONI-scaled production shock is an
        # alternate layer, so the scenario checks below read it.
        check("Harvests defaults to the 2027 harvest outlook without the ocean backdrop",
              page.input_value('#enso-mode') == 'harvest27' and not page.is_checked('#enso-tog-sst'))
        page.select_option('#enso-mode', 'impact')
        print("\nscenario disclosure")
        tag = page.locator(".enso-tag-interpolation")
        # 2026-12-14: observed ONI (SON +2.73) passed the strongest rung; the page then says the values are held, which is also a disclosure.
        check("modelled layer discloses interpolation at the observed ONI", tag.count() == 1 and ("interpolated between" in tag.text_content() or "beyond the strongest fitted winter; modelled values held at" in tag.text_content()))
        # Read expected values from the feeds rather than hardcoding them.
        feed = page.evaluate("async () => (await (await fetch('data/enso.json')).json()).data.latest")
        indices = page.evaluate("async () => (await (await fetch('data/enso_indices.json')).json()).data.indices")
        # The state sentence sits in the hero on Ocean and in the status row on
        # every other view (2026-09-22), so read both.
        hero = page.locator("#enso-hero").text_content() + page.locator("#enso-status-home").text_content()
        val = ("%+.2f" % feed["anom"])
        # 2026-12-15 pass 3 (owner: "reprioritize ... what it says on all el nino tabs"): the band now states three plain facts;
        # RONI and ONI moved into the hero's "The index readings" fold, which textContent still reads.
        check("hero leads with the CPC outlook and distinguishes the observed indices",
              all(t in hero for t in ("RONI", "ONI", "more than 90%"))
              and all(("%+.2f" % next(r["value"] for r in indices if r["key"] == key)) in hero
                      for key in ("roni", "oni")), hero[:240])

        page.evaluate("showTab('elnino')")
        print("\nthe record strip is the whole record")
        strip = page.evaluate(STRIP_PROBE)
        hist = page.evaluate("async () => (await (await fetch('data/enso.json')).json()).data.history.length")
        check("one bar per winter in the published record",
              bool(strip) and strip["bars"] == hist,
              "%s bars vs %s winters" % (strip and strip["bars"], hist))
        check("the analog plate marks and labels the latest current reading",
              bool(strip) and strip["now"] and SEASON_MONTHS[feed["season"]] in strip["now"] and val in strip["now"],
              str(strip and strip["now"]))
        weekly = page.evaluate("async () => (await (await fetch('data/enso.json')).json()).data.weekly_nino34")
        # The evidence sits in a closed fold, so read text_content, not rendered text.
        upwelling = " ".join((page.locator('.enso-mechanism-evidence section', has_text='The Humboldt upwelling is capped').text_content() or "").split())
        check("the CPC strength table prints the agency's percentages for every season", page.evaluate("""async () => {
            const T = (await (await fetch('data/enso_strengths.json')).json()).data;
            const rows = [...document.querySelectorAll('.enso-strength-table tbody tr')];
            // 2026-09-29: the header is a calendar (a year row over a middle-month row); seasons are the month row's columns.
            return rows.length > 0 && T.seasons.length === document.querySelectorAll('.enso-strength-table thead tr:last-child th').length - 1
                && rows.every(r => { const c = r.querySelector('th').textContent;
                    return [...r.querySelectorAll('td')].every((td, i) => (T.seasons[i].classes[c] ? T.seasons[i].classes[c] + '%' : '<1%') === td.textContent); });
        }"""))
        check("capped-upwelling evidence follows the weekly Niño 1+2 feed",
              ("%+.1f °C" % weekly["nino12_anom"]) in upwelling, upwelling)
        # preserveAspectRatio="none" stretches glyphs, so no text may live in the SVG
        check("no text inside the stretched chart",
              bool(strip) and strip["textInSvg"] == 0, str(strip and strip["textInSvg"]))
        check("the strip carries an accessible description", bool(strip and strip["hasLabel"]))

        page.wait_for_timeout(1100)  # opening plot animation has completed
        marker = page.evaluate(NOW_PROBE)
        # 2026-12-24: the label sits just above and left of its point, clear of the line (at most 20 px up); never below it.
        check("the analog callout sits on its plotted point",
              bool(marker) and -20 <= marker["offset"] <= 3, str(marker))

        axis = page.evaluate("""() => {
            // The ONI plate lives in the Ocean view since 2026-09-22; the hero keeps the heading.
            const h = document.querySelector('.enso-oni-plate') || document.querySelector('#enso-hero');
            return !!h.querySelector('svg .enso-y-axis') &&
              [...h.querySelectorAll('.enso-threshold-label')].some(e => e.textContent.includes('+0.5 El Niño threshold')) &&
              [...h.querySelectorAll('.enso-threshold-label')].some(e => e.textContent.includes('-0.5 La Niña threshold'));
        }""")
        check("analog plate has fixed anchors and both labelled thresholds", axis and marker["ticks"] == ["-1", "0", "+4"])  # 2026-09-27: −1/+4 hold the CPC band

        # Inject an out-of-range current value: preserve fixed anchors and
        # historical geometry while printing the true value and overflow.
        base_past = marker["past"] if marker else None
        hist_max = page.evaluate(
            "async () => Math.max(...(await (await fetch('data/enso.json')).json())"
            ".data.history.map(r => Math.abs(r.anom)))")
        spike = round(hist_max + 2.5, 2)  # beyond the +4 anchor

        def spike_enso(route):
            # The page's freshness poll sends HEAD requests; they carry no body to rewrite.
            if route.request.method == "HEAD":
                return route.continue_()
            r = route.fetch()
            body = r.json()
            body["data"]["latest"]["anom"] = spike
            route.fulfill(json=body)

        page.route("**/data/enso.json", spike_enso)
        try:
            open_panel(page, base)
            page.wait_for_selector(".enso-strip", state="attached", timeout=20_000)
            page.wait_for_timeout(1100)
            spiked = page.evaluate(NOW_PROBE)
        finally:
            page.unroute("**/data/enso.json")

        check("a reading above the record is printed at its true value",
              bool(spiked) and ("%.2f" % spike) in (spiked["label"] or ""),
              f'want {spike:.2f} in {spiked and spiked["label"]}')
        check("the marker stays inside the plot",
              bool(spiked) and spiked["ruleY"] > 2,
              f'rule at {spiked and spiked["ruleY"]}px')
        check("fixed anchors retain historical geometry and disclose overflow",
              bool(spiked) and spiked["past"] == base_past
              and spiked["ticks"] == ["-1", "0", "+4"]
              and ("%.2f" % spike) in spiked["overflow"] and 'exceed' in spiked["overflow"],
              str(spiked))

        open_panel(page, base)   # back to real data for everything downstream
        page.wait_for_selector(".enso-strip", state="attached", timeout=20_000)



        page.evaluate("showTab('ensoharvest')")
        page.select_option('#enso-mode', 'impact')   # the scenario checks read the ONI-scaled production shock, now an alternate layer
        # 2026-10-02: the "Show per country" block (country chooser, fitted slope table, #enso-detail) is deleted from Harvests.
        # Its checks (selected marker follows the phase, ranking follows the phase) are replaced by one assertion that the block is gone.
        print("\nphase follows the selected scenario")
        page.select_option("#enso-country", "USA")
        page.wait_for_timeout(250)
        page.select_option("#enso-level", "-1.5")
        page.wait_for_timeout(250)
        check("the per-country fitted table and its fold are gone from Harvests",
              page.locator('#enso-detail, #enso-harvest-fig, .enso-harvest-pair, #enso-coeffs, #enso-land-head, .enso-land-card').count() == 0)
        check("explicit scenario replaces interpolation once chosen by hand",
              "Explicit scenario:" in page.locator(".enso-tag-interpolation").text_content())

        # 2026-10-02: the slope-table colour checks (data-direction cells, "La Niña reverses the slope sign" note) went with the table.
        print("\nthe crop legend describes what the fill encodes")
        page.select_option("#enso-mode", "crop")
        page.select_option("#enso-level", "1.5")  # 2026-10-01: an earlier check that set this scenario was removed with the per-country table
        page.wait_for_timeout(350)
        leg = page.locator("#enso-legend").text_content()
        check("crop legend does not call the fill a %/ONI slope",
              "%/ONI" not in leg, leg[:120])
        check("crop legend names the scenario the colour is scaled to",
              "Strong El" in leg and "ONI" in leg, leg[:160])
        page.select_option("#enso-level", "-1.5")
        page.wait_for_timeout(350)
        leg_nina = page.locator("#enso-legend").text_content()
        check("crop legend follows the selected scenario",
              "La Ni" in leg_nina and leg_nina != leg, leg_nina[:160])
        page.select_option("#enso-level", "1.5")
        page.select_option("#enso-mode", "impact")
        page.wait_for_timeout(250)

        print("\nnon-ENSO-specific pairs are out of the aggregate")
        # 2026-10-02: the Indonesia coverage / IOD-shared readout lived in #enso-detail, which is deleted; the map selection still works.
        page.select_option("#enso-level", "1.5")
        page.select_option("#enso-country", "IDN")
        page.wait_for_timeout(250)
        check("selecting a country no longer renders the per-country table", page.locator('#enso-detail').count() == 0)

        print("\npanel styling stays inside the panel")
        # .viewswitch is site-wide (Rankings, Scenario, About & Method, Data all
        # use it) and --fs-* are the site's own five-step scale. A previous pass
        # restyled both globally while only the El Nino panel was in scope.
        style = page.evaluate("""() => {
            const pick = sel => { const e = document.querySelector(sel); if (!e) return null;
              const cs = getComputedStyle(e);
              return {ff: cs.fontFamily.split(',')[0].replace(/"/g,''), tt: cs.textTransform}; };
            const root = getComputedStyle(document.documentElement);
            return {
              scenario: pick('#tab-scenario .viewswitch-btn'),
              about:    pick('#tab-about .viewswitch-btn'),
              elnino:   pick('#enso-view-nav .viewswitch-btn'),
              fsBody: root.getPropertyValue('--fs-body').trim(),
              fsMeta: root.getPropertyValue('--fs-meta').trim(),
              fsHead: root.getPropertyValue('--fs-head').trim(),
            };
        }""")
        for other in ("scenario", "about"):
            v = style[other]
            check(f"site tab bar ({other}) keeps its own treatment",
                  # 2026-12-24 (owner: redo the Analyse tab): plain sans labels there; About keeps its own
              # 2026-12-25 consistency round: About uses the same plain sans labels
              bool(v) and (v["tt"], v["ff"]) == ("none", "Geist"), str(v))
        check("El Nino tab bar uses the panel register",
              style["elnino"] and style["elnino"]["tt"] == "none", str(style["elnino"]))
        check("site type tokens are untouched",
              # 2026-12-25 (owner: one consistent design throughout): the smallest site size is 11px, was 10px
              (style["fsBody"], style["fsMeta"], style["fsHead"]) == ("12px", "11px", "18px"),
              f'{style["fsBody"]}/{style["fsMeta"]}/{style["fsHead"]}')

        print("\nHarvests map: outlook and now on one map, one ONI, no lines until a click (2026-09-30 court)")
        # Modelled = hatched, at ONI +2.5 only; observed = solid (export measures, harvests under way, dated ASAP sentence);
        # flow lines wait for a callout or chip click; "Other usual suppliers" is its own layer.
        page.evaluate("showTab('ensoharvest')")
        page.wait_for_selector('#subview-ensoharvest.active .enso-subview-meta')
        page.select_option('#enso-mode', 'harvest27')   # the earlier scenario checks left the alternate layer picked on this view
        # 2026-12-26: no harvest passes the past-winter test at the moment (all rows exploratory). The map then shows the published
        # effect only and gives no modelled number; the callout checks below run again as soon as one row passes.
        if not tested:
            page.wait_for_timeout(2500)
            plain = page.evaluate("""() => { const x = s => (document.querySelector(s) || {}).textContent || '';
                const all = ['#enso-mapwrap', '#enso-legend', '#enso-map-ranking', '#enso-maptag'].map(x).join(' ');
                return {calls: document.querySelectorAll('#enso-map .enso-hcall').length, lines: document.querySelectorAll('#enso-map path.enso-flow').length,
                    light: document.querySelectorAll('#enso-map path.enso-pub-fall, #enso-map path.enso-pub-rise, #enso-map path.enso-pub-mixed').length, model: document.querySelectorAll('#enso-map path.enso-mod-fall, #enso-map path.enso-mod-rise').length,
                    words: /our model at|Modelled supply loss|2027 harvests/.test(all), list: document.querySelectorAll('#enso-map-ranking [data-map-country]').length,
                    past: document.querySelectorAll('#subview-ensoharvest .hp li').length}; }""")
            check("Harvests without a tested harvest: published effect only, no modelled mark, word or line, and the counts of past harvests above it",
                  plain["calls"] == plain["lines"] == plain["model"] == 0 and plain["light"] > 0 and not plain["words"] and plain["list"] > 10 and plain["past"] > 3, str(plain))

        def tested_harvest_map():
            page.wait_for_function("() => document.querySelectorAll('#enso-map .enso-hcall').length > 0", timeout=20_000)
            page.wait_for_timeout(1500)
            marks = page.evaluate("""async () => {
                const O = (await (await fetch('data/enso_outlook.json')).json()).data;
                const A = (await (await fetch('data/asap.json')).json()).data;
                const R = (await (await fetch('data/trade_restrictions.json')).json()).data;
                // owner verdict 2026-12-14: one unit per callout list, Mt with one decimal (was kt below 1 Mt).
                const fk = v => { const a = Math.abs(v), g = v > 0 ? '+' : v < 0 ? '-' : ''; return g + (a / 1000).toFixed(1) + ' million MT'; };
                const shown = O.rows_all.filter(r => r.status === 'shown' && typeof r.change_pct_record === 'number');
                const isos = [...new Set(shown.map(r => r.iso))];
                // owner verdict 2026-12-14 (new crops): cash and root crops are counted in their own unit, so grain rows rank first by tonnes.
                const dirOf = iso => { const rs = shown.filter(r => r.iso === iso).sort((a, b) => ((a.crop_group === 'cash_root') - (b.crop_group === 'cash_root')) || Math.abs(b.change_kt_record || 0) - Math.abs(a.change_kt_record || 0) || Math.abs(b.change_pct_record) - Math.abs(a.change_pct_record)); return rs[0].change_pct_record < 0 ? 'fall' : 'rise'; };
                // 2026-10-05 court (C3): exploratory rows are not headline figures, so they get no callout.
                const rows = O.rows_all.filter(r => r.status === 'shown' && !(r.model_quality && r.model_quality.tier === 'exploratory') && !r.in_season && typeof r.change_kt_record === 'number' && Math.abs(r.change_kt_record) >= 150);
                // 2026-12-15 (coordinator: callouts on open water beside their country): a callout with no near spot at this width is
                // hidden and stays in "Follow a harvest", so overlap and inside are measured over the callouts on show.
                const calls = [...document.querySelectorAll('#enso-map .enso-hcall')], map = document.getElementById('enso-map').getBoundingClientRect(), boxes = calls.filter(c => getComputedStyle(c.closest('.enso-flab-b') || c).visibility !== 'hidden').map(c => c.getBoundingClientRect());
                const overlap = boxes.some((a, i) => boxes.some((b, j) => j > i && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1));
                const inside = boxes.every(b => b.width > 0 && b.left >= map.left - 1 && b.right <= map.right + 1 && b.top >= map.top - 1 && b.bottom <= map.bottom + 1);
                const newest = Object.values(A).map(a => a.assessment_date).sort().at(-1);
                const date = new Date(newest + 'T12:00:00Z').toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'}).replace('Sept ', 'Sep ');   // newer ICU prints Sept; the page prints Sep
                const hot = Object.keys(A).filter(k => A[k].hotspot_code >= 1 && !isos.includes(k)).length;
                const now = (document.querySelector('#enso-map .enso-now') || {}).textContent || '';
                const live = R.filter(m => m.status !== 'historical' && (!m.ends_date || Date.parse(m.ends_date + 'T23:59:59Z') >= Date.now())).length;
                const under = new Set(shown.filter(r => r.in_season).map(r => r.iso)).size;
                const wrap = ['enso-map', 'enso-maptag', 'enso-legend', 'enso-map-ranking'].map(id => document.getElementById(id).textContent).join(' '), wcOni = O.cases[O.who_pays_case].oni, obs = O.cases.observed.oni;
                const cls = k => document.querySelectorAll('#enso-map path.enso-mod-' + k).length;
                // 2026-12-20 (gate r15: Cambodia maize arrived with the new calendars as an exploratory-only row): the 2026-10-05 court rule (C3)
                // says exploratory rows are not headline figures, and the page hatches only countries with a non-exploratory fitted row.
                const fitIsos = isos.filter(i => shown.some(r => r.iso === i && !(r.model_quality && r.model_quality.tier === 'exploratory')));
                const dirFit = iso => { const rs = shown.filter(r => r.iso === iso && !(r.model_quality && r.model_quality.tier === 'exploratory')).sort((a, b) => ((a.crop_group === 'cash_root') - (b.crop_group === 'cash_root')) || Math.abs(b.change_kt_record || 0) - Math.abs(a.change_kt_record || 0) || Math.abs(b.change_pct_record) - Math.abs(a.change_pct_record)); return rs[0].change_pct_record < 0 ? 'fall' : rs[0].change_pct_record > 0 ? 'rise' : null; };
                return {mode: document.getElementById('enso-mode').value, isos: fitIsos.length, fall: cls('fall'), rise: cls('rise'), wantFall: fitIsos.filter(i => dirFit(i) === 'fall').length,
                        wantRise: fitIsos.filter(i => dirFit(i) === 'rise').length, light: document.querySelectorAll('#enso-map path.enso-pub-fall, #enso-map path.enso-pub-rise, #enso-map path.enso-pub-mixed').length,
                        calls: calls.length, shown: boxes.length, want: rows.length, click: document.querySelectorAll('#enso-map .enso-flab.is-call').length, overlap, inside,
                        plateNums: rows.every(r => calls.some(c => c.textContent.includes(fk(r.change_kt_record)) && c.textContent.includes(r.harvest.replace(/[\u2013\u2212]/g, '-')))),
                        lines: document.querySelectorAll('#enso-map path.enso-flow').length, pressed: document.querySelectorAll('#enso-map .enso-follow [aria-pressed="true"]').length,
                        tag: document.getElementById('enso-maptag').textContent, tagTitle: document.getElementById('enso-maptag').title || '', tagOni: ('ONI +' + wcOni.toFixed(1)), otherOni: wrap.includes('ONI +' + obs.toFixed(1)) && obs.toFixed(1) !== wcOni.toFixed(1),
                        onceInMap: (document.getElementById('enso-map').textContent.match(/ONI/g) || []).length,
                        now, wantNow: ['JRC ASAP', date, hot + ' elsewhere', 'not attributed to El Niño'], nowMarks: document.querySelectorAll('#enso-map .enso-nowmk').length, wantMarks: live + under,
                        asapOff: !document.getElementById('enso-tog-asapout').checked,
                        oneLine: [...document.querySelectorAll('#enso-map .enso-hcall-t')].every(l => l.getBoundingClientRect().height < 20)};
            }""")
            check("Harvests opens on one ONI: the fitted countries hatched by direction, published-only ones lighter, land otherwise neutral",
                  marks["mode"] == "harvest27" and marks["fall"] == marks["wantFall"] > 0 and marks["rise"] == marks["wantRise"] > 0
                  and marks["fall"] + marks["rise"] == marks["isos"] and marks["light"] > 0
                  and (marks["tagOni"] in marks["tag"] or marks["tagOni"] in marks["tagTitle"]) and not marks["otherOni"]  # 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the index name moved to the tag's tooltip
                  and marks["onceInMap"] == 0, str({k: v for k, v in marks.items() if k not in ('now', 'tag')}))
            check("Harvests callouts: one clickable badge per 2027 harvest with the plate's numbers, none overlapping, all on the world view",
                  marks["calls"] == marks["want"] == marks["click"] and marks["shown"] >= 3 and marks["plateNums"] and marks["oneLine"] and not marks["overlap"] and marks["inside"], str({k: marks[k] for k in ('calls', 'shown', 'want', 'click', 'plateNums', 'overlap', 'inside')}))
            page.set_viewport_size({'width': 1280, 'height': 800})
            page.locator('#enso-mapwrap [data-z="0"]').click()
            page.wait_for_timeout(1600)
            laptop = page.evaluate("""() => {
                // 2026-12-15 (coordinator: callouts on open water beside their country): a callout with no near spot at this width is
                // hidden and stays in "Follow a harvest", so overlap and inside are measured over the callouts on show.
                const calls = [...document.querySelectorAll('#enso-map .enso-hcall')], map = document.getElementById('enso-map').getBoundingClientRect(), boxes = calls.filter(c => getComputedStyle(c.closest('.enso-flab-b') || c).visibility !== 'hidden').map(c => c.getBoundingClientRect());
                const overlap = boxes.some((a, i) => boxes.some((b, j) => j > i && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1));
                return {n: calls.length, shown: boxes.length, overlap, inside: boxes.every(b => b.width > 0 && b.left >= map.left - 1 && b.right <= map.right + 1 && b.top >= map.top - 1 && b.bottom <= map.bottom + 1)};
            }""")
            page.set_viewport_size({'width': 1440, 'height': 1000})
            page.locator('#enso-mapwrap [data-z="0"]').click()
            page.wait_for_timeout(900)
            check("Harvests callouts also clear each other and stay on the map at 1280 by 800", laptop["n"] == marks["want"] and laptop["shown"] >= 2 and not laptop["overlap"] and laptop["inside"], str(laptop))
            check("Harvests draws no flow lines and follows no harvest until a click", marks["lines"] == 0 and marks["pressed"] == 0, str((marks["lines"], marks["pressed"])))
            check("Harvests NOW: a dated ASAP sentence computed from the file, an icon per export measure in force and per harvest under way, outlines off",
                  all(t in marks["now"] for t in marks["wantNow"]) and marks["nowMarks"] == marks["wantMarks"] > 0 and marks["asapOff"], str((marks["now"], marks["nowMarks"], marks["wantMarks"])))
            asap = page.evaluate("""() => { const n = () => [...document.querySelectorAll('#enso-map path.leaflet-interactive')].filter(p => p.getAttribute('stroke') === '#f2efe6' && Number(p.getAttribute('stroke-width')) >= 1.6).length; const off = n();
                const t = document.getElementById('enso-tog-asapout'); t.checked = true; t.dispatchEvent(new Event('change', {bubbles: true})); return {off, on: 0, t: !!t}; }""")
            page.wait_for_timeout(1200)
            asap["on"] = page.evaluate("() => [...document.querySelectorAll('#enso-map path.leaflet-interactive')].filter(p => p.getAttribute('stroke') === '#f2efe6' && Number(p.getAttribute('stroke-width')) >= 1.6).length")
            check("ASAP outlines are an optional layer, off by default, labelled as observed and not attributed to El Niño",
                  asap["off"] == 0 and asap["on"] > 5 and 'not El Niño attribution' in page.locator('#enso-legend').text_content(), str(asap))
            page.evaluate("() => { const t = document.getElementById('enso-tog-asapout'); t.checked = false; t.dispatchEvent(new Event('change', {bubbles: true})); }")
            page.wait_for_timeout(800)
            # a callout or chip click: zoom to the producer and buyers, dashed who_pays arrows with named ends and tonnes
            clicked = page.evaluate("""async () => {
                const O = (await (await fetch('data/enso_outlook.json')).json()).data;
                const fk = v => { const a = Math.abs(v), g = v > 0 ? '+' : v < 0 ? '-' : ''; return a >= 1000 ? g + (a / 1000).toFixed(1) + ' million MT' : g + (Math.round(a) * 1000).toLocaleString('en-GB') + ' MT'; };
                const box = document.getElementById('enso-map').getBoundingClientRect();
                const seen = () => [...document.querySelectorAll('#enso-map .enso-hcall')].filter(c => { const r = c.getBoundingClientRect(); return r.width > 0 && getComputedStyle(c.closest('.enso-flab-b') || c).visibility !== 'hidden' && r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1; }).length;
                const all = document.querySelectorAll('#enso-map .enso-hcall').length, before = seen();
                const w = O.who_pays.filter(x => (x.buyers || []).length)[0];
                document.querySelector(`#enso-map .enso-flab.is-call .enso-hcall`).closest('.enso-flab').click();
                await new Promise(r => setTimeout(r, 1300));
                const buyerLabs = [...document.querySelectorAll('#enso-map .enso-flab-b.is-buy')].map(e => e.textContent);
                const t = [...document.querySelectorAll('#enso-map .enso-flab-b')];
                return {all, before, zoomed: seen(), pressed: [...document.querySelectorAll('#enso-map .enso-follow [aria-pressed="true"]')].map(b => b.dataset.story),
                        lost: document.querySelectorAll('#enso-map path.enso-flow.is-lost').length, want: w.buyers.length, arcs: document.querySelectorAll('#enso-map path.enso-flow').length,
                        dashed: [...document.querySelectorAll('#enso-map path.enso-flow.is-lost')].every(p => p.getAttribute('stroke-dasharray')),
                        labelled: w.buyers.every(b => buyerLabs.some(x => x.includes(fk(-b.kt)))), turn: document.querySelectorAll('#enso-map path.enso-flow.is-turn').length,
                        once: t.filter(e => /no other usual supplier/.test(e.textContent)).length, onCall: t.filter(e => /no other usual supplier/.test(e.textContent) && e.classList.contains('is-on')).length,
                        supp: !!document.querySelector('#enso-map .enso-follow [data-supp]')};
            }""")
            # 2026-12-15: callouts with no open water near their country are hidden, so at least three on show, not all.
            check("a callout click zooms in and draws dashed supply-at-risk arrows to each named buyer with tonnes, and no other lines",
                  clicked["all"] >= clicked["before"] >= 3 and clicked["zoomed"] < clicked["all"] and len(clicked["pressed"]) == 1
                  and clicked["lost"] == clicked["want"] and clicked["arcs"] == clicked["lost"] and clicked["dashed"] and clicked["labelled"] and clicked["turn"] == 0 and clicked["supp"], str(clicked))
            check("Harvests says 'no other usual supplier' once, on the producer callout, not under each buyer",
                  clicked["once"] == 1 and clicked["onCall"] == 1, str((clicked["once"], clicked["onCall"])))
            supp = page.evaluate("""async () => {
                document.querySelector('#enso-map .enso-follow [data-supp]').click();
                await new Promise(r => setTimeout(r, 1000));
                const O = (await (await fetch('data/enso_outlook.json')).json()).data, w = O.who_pays.filter(x => (x.buyers || []).length)[0];
                const turn = [...document.querySelectorAll('#enso-map path.enso-flow.is-turn')], lost = [...document.querySelectorAll('#enso-map path.enso-flow.is-lost')];
                return {turn: turn.length, lost: lost.length, buyers: w.buyers.length, turnSolid: turn.every(p => !p.getAttribute('stroke-dasharray')), lostDashed: lost.every(p => !!p.getAttribute('stroke-dasharray')),
                        key: document.getElementById('enso-legend').textContent, tip: 'no spare capacity implied'};
            }""")
            # 2026-10-01 line grammar: measured existing trade is solid; modelled lost supply stays dashed.
            check("usual trade is solid and modelled supply loss is dashed",
                  supp["turn"] > 0 and supp["turn"] <= 3 * supp["buyers"] and supp["turnSolid"] and supp["lostDashed"]
                  and supp["tip"] in supp["key"] and 'Measured usual trade · solid' in supp["key"] and 'Modelled supply loss · dashed' in supp["key"], str({k: supp[k] for k in ('turn', 'lost', 'buyers', 'turnSolid', 'lostDashed')}))
            page.evaluate("document.querySelector('#enso-map path.enso-flow:not(.is-lost)').dispatchEvent(new MouseEvent('click', {bubbles: true, clientX: 10, clientY: 10}))")
            card = page.locator('#enso-map .flow-pop .flow-card')
            check("a where-buyers-bought-before line opens the shared flow card on the El Niño map",
                  card.count() == 1 and "not a forecast of trade" in card.inner_text(), card.inner_text()[:160] if card.count() else "no card")
            page.evaluate("document.querySelectorAll('#enso-map .leaflet-popup-close-button').forEach(b => b.click())")
            reset = page.evaluate("""async () => {
                document.querySelector('#enso-mapwrap [data-z="0"]').click();
                await new Promise(r => setTimeout(r, 1300));
                const box = document.getElementById('enso-map').getBoundingClientRect();
                const seen = [...document.querySelectorAll('#enso-map .enso-hcall')].filter(c => { const r = c.getBoundingClientRect(); return r.width > 0 && getComputedStyle(c.closest('.enso-flab-b') || c).visibility !== 'hidden' && r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1; }).length;
                return {seen, all: document.querySelectorAll('#enso-map .enso-hcall').length, lines: document.querySelectorAll('#enso-map path.enso-flow').length, pressed: document.querySelectorAll('#enso-map .enso-follow [aria-pressed="true"]').length};
            }""")
            # 2026-12-15: every callout that fits beside its country, the same set as before the click (hidden ones stay in the chooser).
            check("Reset returns to the world view with every callout on screen and no lines", reset["seen"] == clicked["before"] > 1 and reset["lines"] == 0 and reset["pressed"] == 0, str(reset))
            rise = page.evaluate("""async () => {
                const O = (await (await fetch('data/enso_outlook.json')).json()).data;
                // owner verdict 2026-12-14 (new crops): exploratory rows (Brazil sugarcane) get no story chip, so the rising harvest is a headline one.
                const up = O.rows_all.filter(r => r.status === 'shown' && !r.in_season && r.change_kt_record >= 150 && !(r.model_quality && r.model_quality.tier === 'exploratory'))[0];
                document.querySelector(`#enso-map .enso-follow [data-story="${up.iso}/${up.crop}"]`).click();
                await new Promise(r => setTimeout(r, 1300));
                const on = (document.querySelector('#enso-map .enso-hcall.is-on') || {}).textContent || '';
                const out = {lines: document.querySelectorAll('#enso-map path.enso-flow').length, on};
                document.querySelector('#enso-mapwrap [data-z="0"]').click(); await new Promise(r => setTimeout(r, 900));
                return out;
            }""")
            check("a rising harvest names its usual buyers as text and draws no lines", rise["lines"] == 0 and "usual buyers" in rise["on"], str(rise))
            flows = page.evaluate("""async () => {
                const O = (await (await fetch('data/enso_outlook.json')).json()).data;
                const R = (await (await fetch('data/trade_restrictions.json')).json()).data;
                const d = await ensoTradeFlows('compensate'), a = await ensoTradeFlows('atrisk');
                const shortOf = new Set(O.rows_all.filter(r => r.status === 'shown' && r.change_pct_record < 0).map(r => r.iso + '/' + r.crop));
                const rep = d.flows.filter(f => f.role === 'replace'), lost = d.flows.filter(f => f.role === 'lost');
                const wantLost = O.who_pays.reduce((n, w) => n + (w.buyers || []).length, 0);
                const perBuyer = {}; rep.forEach(f => { const k = f.to + '/' + f.crop; perBuyer[k] = (perBuyer[k] || 0) + 1; });
                return {shape: ['mode', 'oni', 'year', 'flows', 'buyers'].every(k => k in d) && d.oni === O.cases[O.who_pays_case].oni,
                        lost: lost.length === wantLost, noShort: rep.every(f => !shortOf.has(f.from + '/' + f.crop)),
                        cap: Object.values(perBuyer).every(n => n <= 2), noBan: rep.every(f => !R.some(m => m.iso === f.from && /ban/i.test(m.measure || '') && m.status !== 'historical' && (f.crop === 'corn' ? /maize|corn/i : new RegExp(f.crop, 'i')).test(m.commodity || ''))),
                        atrisk: a && a.mode === 'atrisk' && a.flows.every(f => f.role === 'export'),
                        // 2026-09-30 logic check: a replacement ships at least 10 kt a year to that buyer (no 7 kt Swiss record).
                        floor: rep.every(f => f.t >= 10000 && f.share_pct >= 1)};
            }""")
            check("ensoTradeFlows: one lost arc per named buyer, replacements capped and never from a short or banned exporter, atrisk mode ready",
                  all(flows.values()), str(flows))

        if tested:
            tested_harvest_map()

        print("\nagency bulletins in the news view")
        # 2026-09-24: the official outlooks plate lives on Ocean now.
        open_panel(page, base, "elnino")
        page.wait_for_selector(".enso-bul", timeout=20_000)
        ags = page.eval_on_selector_all(".enso-bul-ag", "e => e.map(x => x.textContent)")
        check("BoM weekly appears in news", any("BoM" in a for a in ags), str(ags))
        check("more than one agency is represented", len(set(ags)) >= 2, str(set(ags)))
        # 2026-09-29 (audit, "declutter"): the unreached-sources note sits in the strength plate's closed notes fold.
        skip_note = " ".join((page.locator(".enso-bul-skip").text_content() or "").split())
        check("the frozen NOAA ENSO blog is named without a derived age",
              "NOAA’s ENSO blog is left out: its latest post is 25 June 2025." in skip_note
              and "days old" not in skip_note)
        check("unreached agencies are named locally without a partial-feed warning",
              page.evaluate("""async () => {
                const feed = await (await fetch('data/enso_bulletins.json')).json();
                const names = {jma_monthly:'JMA', enfen_monthly:'ENFEN', iri_monthly:'IRI', bom_weekly:'BoM', cpc_monthly:'NOAA CPC', wmo_news:'WMO'};
                const skip = document.querySelector('.enso-bul-skip').textContent;
                return (feed.data.unavailable || []).filter(u => u.key !== 'climate_gov_enso_blog')
                    .every(u => skip.includes((names[u.key] || u.key.replaceAll('_', ' ')) + ' not reached this cycle'))
                    && !document.querySelector('#enso-failures').textContent.includes('source reports partial');
              }"""))
        hrefs = page.eval_on_selector_all(
            ".enso-news-t", "e => e.map(x => x.getAttribute('href') || '')")
        check("no feed link escapes the http(s) allow-list",
              all(h.startswith("http") for h in hrefs) if hrefs else True, str(hrefs[:3]))

        print("\nthe Panama slot limits sit in true time")
        page.goto(f"{base}/index.html?tab=ensowater", wait_until="networkidle")
        page.wait_for_selector(".enso-pan-since", timeout=20_000)
        page.wait_for_timeout(2000)
        pan = page.evaluate(PANAMA_PROBE)
        check("every dated slot advisory is a step on the Panama plate's slot ladder",
              bool(pan) and pan["steps"] == pan["want"], str(pan and (pan["steps"], pan["want"])))
        check("the Panama chart sets the last El Niño against this one",
              bool(pan) and "2023-24" in pan["years"] and "2026" in pan["years"], str(pan and pan["years"]))
        check("the caption says where the 2023-24 line stops",
              bool(pan) and "last one it dates" in (pan["cap"] or ""), (pan or {}).get("cap", "")[:160])

        # Back to the view the layout checks below were written against — they
        # measure the news rail and bulletin strip, which only exist there.
        # 2026-09-24: the official outlooks plate lives on Ocean now.
        open_panel(page, base, "elnino")
        page.wait_for_selector(".enso-bul", timeout=20_000)

        print("\nlayout")
        # Plate grammar: bulletin rows carry an agency column and the indices
        # comparison sits at its plate's inner edge, so the tab no longer has one
        # global text edge. Text inside each container must still share one edge.
        edges = page.evaluate("""() => {
            const groups = {
              bulletins: ['.enso-bul .enso-bul-k', '.enso-bul .enso-bul-sub'],
              indices:   ['.enso-idx-cmps .enso-idx-cmp-h', '.enso-idx-cmps .enso-idx-cmp-b'],
            };
            const out = {};
            for (const [name, sels] of Object.entries(groups)) {
              const seen = new Set();
              for (const sel of sels) for (const n of document.querySelectorAll(sel)) {
                if (!n.offsetParent) continue;            // hidden (closed details, other view)
                const r = n.getBoundingClientRect(), cs = getComputedStyle(n);
                seen.add(Math.round(r.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth)));
              }
              out[name] = [...seen];
            }
            return out;
        }""")
        check("text inside each container shares one left edge",
              all(len(v) <= 1 for v in edges.values()) and len(edges["bulletins"]) == 1, str(edges))
        desktop_ok = page.evaluate(
            "() => document.documentElement.scrollWidth <= document.documentElement.clientWidth")
        mobile_overflow = []
        rounded = []
        page.set_viewport_size({"width": 390, "height": 844})
        for tab in ("elnino", "ensomech", "ensoharvest", "ensowater", "ensomoney", "ensolive"):
            open_panel(page, base, tab)
            resolved = "elnino" if tab == "ensomech" else tab
            page.wait_for_selector(f"#subview-{resolved} .enso-subview-meta")
            page.eval_on_selector_all("#tab-elnino details", "els => els.forEach(e => e.open = true)")
            page.wait_for_timeout(350)
            rounded.extend(page.evaluate("""() => [...document.querySelectorAll('#tab-elnino *')]
                .filter(e => !e.matches('.enso-sat-mark i, i.enso-satk, i.hp-d, i.hp-o'))  // 2026-12-24: crop readings on the map are dots, a data mark, not a box; 2026-12-28: so are the two dots of the yield chart
                .filter(e => { const c = getComputedStyle(e); return [c.borderTopLeftRadius, c.borderTopRightRadius, c.borderBottomLeftRadius, c.borderBottomRightRadius]
                    .some(r => parseFloat(r) > 0); })
                .map(e => e.id || e.className).slice(0, 10)"""))
            # 2026-09-30 phone pass: #enso-view-nav is a deliberate sideways strip, and .subview.active carries the edge-to-edge plates'
            # 16 px negative margins in its scroll width; the page itself (html, .content-page) must not scroll sideways.
            overflow = page.evaluate("""() => {
                const selectors = ['html', '#nav', '#tab-elnino',
                    '#tab-elnino .content-page',
                    '#tab-elnino .subview.active .enso-tblwrap'];
                return selectors.filter(s => [...document.querySelectorAll(s)].some(e =>
                    e.clientWidth && e.scrollWidth > e.clientWidth + 1));
            }""")
            inner_scrollers = page.evaluate("""() => [...document.querySelectorAll('#tab-elnino .content-page *')]
                .filter(e => e.tagName !== 'SELECT' && e.getClientRects().length
                    && /auto|scroll/.test(getComputedStyle(e).overflowY))
                .map(e => e.id || e.className)""")
            check(f"{tab} has no inner vertical scroll containers", not inner_scrollers, str(inner_scrollers))
            print(f"  390px {tab}: " + (", ".join(overflow) if overflow else "no horizontal overflow"))
            mobile_overflow.extend(f"{tab}: {s}" for s in overflow)
        check("no horizontal overflow", desktop_ok and not mobile_overflow, "; ".join(mobile_overflow))

        check("every element in the El Niño tab has square corners", not rounded, str(rounded))
        page.set_viewport_size({"width": 1440, "height": 1000})
        open_panel(page, base, "ensomech")
        page.wait_for_selector('#pac-stack')
        page.wait_for_timeout(300)
        # 2026-09-27: the engraved states live inside the Pacific explainer, blended by the ONI; the five
        # steps, their readings and the evidence are in the same plate.
        check("mechanism alias activates Ocean and scrolls to the Pacific explainer",
              page.locator('#viewbtn-elnino').get_attribute('aria-selected') == 'true'
              and page.locator('#subview-elnino').evaluate("e => e.classList.contains('active')")
              and abs(page.locator('#enso-pacific').bounding_box()['y']
                      - page.locator('#tab-elnino .content-page').bounding_box()['y'] - 110) < 5)   # 2026-12-25: 120 -> 110, the empty band above the explainer is gone
        ticks = page.locator('#enso-pacific [data-ruler]')
        check("five named longitude tabs replace the scroll tour", ticks.count() == 5
              and page.locator('.tour-step').count() == 0 and page.locator('.enso-mechanism-plate').count() == 0
              and ticks.evaluate_all("els => els.every(e => e.title && e.querySelector('.enso-ruler-longitude') && e.querySelector('.enso-ruler-name'))"))
        ticks.first.focus()
        page.keyboard.press('ArrowRight')
        check("step arrow key updates focus and visible text",
              ticks.nth(1).get_attribute('aria-selected') == 'true'
              and page.locator('#enso-step-soi').is_visible()
              and not page.locator('#enso-step-trades').is_visible())
        page.keyboard.press('End')
        check("step End key selects eastern upwelling, the plate showing today's El Niño state",
              ticks.last.get_attribute('aria-selected') == 'true'
              and page.locator('#enso-step-upwelling').is_visible()
              and page.locator('#pac-stack').get_attribute('data-state') == 'elnino')
        check("three registered illustrations are stacked; at today's ONI the El Niño plate is the one shown", page.evaluate("""() => {
            const layers = [...document.querySelectorAll('#pac-stack > .enso-raster')];
            const imgs = layers.map(l => l.querySelector('img'));
            const el = document.querySelector('#pac-stack [data-pacific-state="elnino"]');
            return layers.length === 3 && ['walker', 'elnino', 'lanina'].every((n, i) => imgs[i].src.includes(n))
                && getComputedStyle(el).opacity === '1' && el.classList.contains('is-dom') && el.getAttribute('aria-hidden') === 'false'
                && imgs.every(img => img.complete && img.naturalWidth > 0 && img.loading === 'eager'
                    && img.getAttribute('width') === '1536' && img.getAttribute('height') === '1024');
        }"""))
        labels = []
        for button, state in (('[data-pac-set="0"]', 'normal'), ('[data-pac-set]:not([data-pac-set="0"]):not([data-pac-set="now"])', 'lanina')):
            page.locator(button).click()
            page.wait_for_timeout(1100)
            layer = page.locator(f'#pac-stack [data-pacific-state="{state}"]')
            labels.append(layer.get_attribute('aria-label'))
            check(f"{state} illustration takes over when the dial moves there", layer.evaluate("""(r, state) =>
                r.classList.contains('is-dom') && getComputedStyle(r.querySelector('.enso-raster-label')).visibility === 'visible'
                    && [...r.parentElement.querySelectorAll('.enso-raster:not(.is-dom)')].every(o => getComputedStyle(o.querySelector('.enso-raster-label')).visibility === 'hidden')
                    && (state === 'normal' ? [...r.parentElement.querySelectorAll('.enso-raster:not(.is-dom)')].every(o => getComputedStyle(o).opacity === '0')
                        : getComputedStyle(r).opacity === '1')""", state))
        check("each state carries its own description", len(set(labels)) == 2 and all(labels))
        for i in range(5):
            ticks.nth(i).click()
            check(f"step {i + 1} moves the rectangle to its place on the La Niña plate", page.evaluate("""i => {
                const rect = document.querySelector('#pac-stack .enso-ruler-highlight');
                const lanina = [[18,34,92,42],[5,6,88,40],[10,38,42,50],[3,5,32,38],[78,38,92,62]];
                const values = rect.style.transform.match(/-?\\d*\\.?\\d+/g).map(Number);
                const box = lanina[i];
                return JSON.stringify(values) === JSON.stringify([box[0], box[1], (box[2] - box[0]) / 100, (box[3] - box[1]) / 100])
                    && document.getElementById('pac-stack').dataset.step === String(i);
            }""", i))
        check("illustration overlays run only transform and opacity animations", page.evaluate("""() => {
            const animations = document.querySelector('.pac-plate').getAnimations({subtree:true})
                .filter(a => a instanceof CSSAnimation && a.playState === 'running'
                    && a.effect.target && a.effect.target.closest('.enso-flow'));
            const metadata = new Set(['offset', 'computedOffset', 'easing', 'composite']);
            const properties = animations.flatMap(a => a.effect.getKeyframes().flatMap(frame =>
                Object.keys(frame).filter(key => !metadata.has(key))));
            return animations.length >= 8 && properties.length > 0
                && properties.every(key => key === 'transform' || key === 'opacity');
        }"""))
        page.emulate_media(reduced_motion='reduce')
        ticks.nth(2).click()
        page.wait_for_timeout(700)
        check("reduced motion leaves no running animations in the Pacific explainer", page.evaluate("""() =>
            document.querySelector('.pac-plate').getAnimations({subtree:true})
              .filter(a => a instanceof CSSAnimation && a.playState === 'running').length === 0"""))
        page.emulate_media(reduced_motion='no-preference')
        for width, height in ((1440, 900), (1280, 800)):
            page.set_viewport_size({"width": width, "height": height})
            check(f"Pacific explainer fits a laptop at {width}px: illustration beside the readout and the selected step",
                  page.evaluate("""() => {
                    const ev0 = document.getElementById('enso-evfold-elnino'); if (ev0) ev0.open = true;  // 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the explainer is in Ocean's evidence fold
                    const stack = document.getElementById('pac-stack').getBoundingClientRect();
                    const side = document.querySelector('.pac-read').getBoundingClientRect();
                    const card = document.querySelector('.pac-stepcard').getBoundingClientRect();
                    // 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): no rail gutter, so the column is 30 px wider and the scaled stack about 5 px taller: 620 -> 640.
                    return stack.height <= 640 && side.left >= stack.right && card.left >= stack.right && card.height > 0
                        && document.getElementById('enso-view-nav').getBoundingClientRect().height <= 96;  /* 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the three-line chain row */
                  }"""))
            # 2026-09-29 round 2 (owner: "this takes too much space", "try condense", "the top explanation cuts of the bottom"):
            # the explainer is a full-width row above the figure, the readout column ends before the figure does, the play
            # control shares the tabs' row, and the Nino-region and past-peak labels each sit on one line without overlap.
            page.wait_for_timeout(300)
            check(f"Pacific explainer at {width}px: intro row above the figure, readout fits beside it, compact tab row, one-line labels", page.evaluate("""() => {
                const ev = document.getElementById('enso-evfold-elnino'); if (ev) ev.open = true;  // 2026-12-16 (owner: "barely changed in logic and design"; one named evidence fold per lens): the explainer sits in Ocean's evidence fold; measure it open
                const p = document.querySelector('#enso-pacific .pac-plate'), what = p.querySelector(':scope > .pac-what'), read = p.querySelector('.pac-read');
                const stack = document.getElementById('pac-stack').getBoundingClientRect(), r = read.getBoundingClientRect(), m = p.querySelector('.pac-main').getBoundingClientRect();
                const tabs = [...p.querySelectorAll('.pac-main > .enso-ruler [role="tab"]')].map(t => t.getBoundingClientRect()), play = p.querySelector('[data-pac-story]').getBoundingClientRect();
                const one = els => { const rs = els.map(e => e.getBoundingClientRect()).sort((a, b) => a.left - b.left); return rs.length > 1 && rs.every(x => Math.abs(x.top - rs[0].top) < 2) && rs.every((x, i) => !i || x.left >= rs[i - 1].right); };
                return !!what && !read.querySelector('.pac-what') && what.getBoundingClientRect().bottom <= stack.top && r.bottom <= m.bottom + 1
                    && tabs.length === 5 && tabs.every(t => Math.abs(t.top - tabs[0].top) < 2 && t.height <= 48) && Math.abs(play.top + play.height / 2 - (tabs[0].top + tabs[0].height / 2)) < 12
                    && one([...p.querySelectorAll('.pac-lane .pac-box em')]) && one([...p.querySelectorAll('.pac-peak b')]);
            }"""))
        page.set_viewport_size({"width":390,"height":844})
        page.wait_for_timeout(700)   # the phone script re-fits labels a beat after a resize
        # 2026-09-30 phone pass: the lens strip is one 46 px row of 44 px buttons that scrolls sideways; the explainer stacks.
        sw = page.evaluate("""() => {
            const root = document.querySelector('#tab-elnino .content-page'), bar = document.getElementById('enso-view-nav');
            const stack = document.getElementById('pac-stack').getBoundingClientRect(), side = document.querySelector('.pac-read').getBoundingClientRect();
            return {h: bar.getBoundingClientRect().height, sw: bar.scrollWidth, cw: bar.clientWidth, side: side.top, stack: stack.bottom, r: [root.scrollWidth, root.clientWidth]};
        }""")
        # 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the chain steps carry a state and a number, so the phone row is taller than the old 46 px strip.
        check("phone chain stays one scrolling row under 125 px and the explainer stacks without overflow",
              sw["h"] <= 125 and sw["sw"] > sw["cw"] and sw["side"] >= sw["stack"] and sw["r"][0] <= sw["r"][1] + 1, str(sw))
        PHONE_PROBE = """() => {
            const tab = document.getElementById('tab-elnino'), root = tab.querySelector('.content-page'), doc = document.scrollingElement;
            const vw = innerWidth, vh = innerHeight, sub = tab.dataset.sub;
            const bar = document.getElementById('enso-view-nav'), on = bar.querySelector('.viewswitch-btn.active'), bb = bar.getBoundingClientRect(), ob = on.getBoundingClientRect();
            const skip = e => e.closest('svg, script, style, .enso-sr');
            const smallText = [], smallCopy = [];
            const tw = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT); let n;
            while ((n = tw.nextNode())) {
                const p = n.parentElement; if (!n.nodeValue.trim() || !p || skip(p) || !p.getClientRects().length) continue;
                const cs = getComputedStyle(p), fs = parseFloat(cs.fontSize); if (!(fs >= 1)) continue;
                const mono = /Mono/.test(cs.fontFamily), copy = !mono && p.closest('p, li, dd, figcaption');
                if (fs < 12) smallText.push(fs + ' ' + (p.className || p.tagName) + ': ' + n.nodeValue.trim().slice(0, 24));
                else if (copy && fs < 14) smallCopy.push(fs + ' ' + (p.className || p.tagName) + ': ' + n.nodeValue.trim().slice(0, 24));
            }
            const solo = [...tab.querySelectorAll('button, summary, [role="tab"], a.enso-now-link')].filter(e => {
                if (e.closest('.leaflet-container, .enso-sr') || e.matches('.enso-asap-btn, .enso-chip, .enso-inline-link, .enso-next12-bar, .enso-rq-inl')) return false;
                const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== 'hidden' && r.height < 43.5;
            }).map(e => Math.round(e.getBoundingClientRect().height) + ' ' + (e.id || e.className || e.tagName) + ' ' + (e.textContent || '').trim().slice(0, 20));
            const plates = [...tab.querySelectorAll('#subview-' + sub + ' .enso-plate:not(.enso-plate .enso-plate), #subview-' + sub + ' #enso-mapwrap')].filter(e => e.getClientRects().length);
            const map = document.getElementById('enso-map').getBoundingClientRect(), mrect = b => b ? b.getBoundingClientRect() : null;
            const dock = [...tab.querySelectorAll('.enso-now, .enso-follow')].filter(e => !e.hidden && e.getClientRects().length).map(e => e.getBoundingClientRect().top >= map.bottom - 1);
            const band = document.getElementById('enso-foodband');  // 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the status band is gone
            return {sub, sw: [root.scrollWidth, root.clientWidth, doc.scrollWidth, doc.clientWidth], vw, vh, smallText: smallText.slice(0, 8), nSmall: smallText.length, smallCopy: smallCopy.slice(0, 8), nCopy: smallCopy.length, solo: solo.slice(0, 8), nSolo: solo.length,
                nav: {h: bar.getBoundingClientRect().height, scrolls: bar.scrollWidth > bar.clientWidth, onIn: ob.left >= bb.left - 1 && ob.right <= bb.right + 1, minBtn: Math.min(...[...bar.querySelectorAll('.viewswitch-btn')].map(b => b.getBoundingClientRect().height))},
                wide: plates.filter(e => Math.abs(e.getBoundingClientRect().width - vw) > 1).map(e => e.className || e.id),
                mapH: map.height, dock, legendBelow: !document.getElementById('enso-legend') || document.getElementById('enso-legend').getBoundingClientRect().top >= map.bottom - 1,
                bandGone: !band || !band.getClientRects().length,
                eqBtn: (hs => Math.max(...hs) - Math.min(...hs) < 1)([...bar.querySelectorAll('.viewswitch-btn')].map(b => b.getBoundingClientRect().height))};
        }"""
        # 2026-09-30 phone pass 2: "On this page" is the last cell of the lens strip; walking the whole page, it never meets a plate head.
        ONPAGE_PROBE = """async () => {
            const btn = document.getElementById('enso-onpage-btn'), bar = document.getElementById('enso-view-nav'), root = document.querySelector('#tab-elnino .content-page');
            if (!btn) return {ok: false, why: 'no button'};
            const hits = []; const heads = () => [...document.querySelectorAll('#tab-elnino .enso-plate-h')].filter(e => e.getClientRects().length);
            const max = root.scrollHeight - root.clientHeight; let n = 0;
            for (let y = 0; y <= max + 300 && n < 80; y += 300, n++) {
                root.scrollTop = Math.min(y, max); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
                const b = btn.getBoundingClientRect();
                heads().forEach(h => { const r = h.getBoundingClientRect(), top = Math.max(r.top, bar.getBoundingClientRect().bottom); if (b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > top) hits.push(Math.round(root.scrollTop) + ' ' + (h.textContent || '').trim().slice(0, 24)); });
            }
            root.scrollTop = 0; await new Promise(r => requestAnimationFrame(r)); const b = btn.getBoundingClientRect(), bb = bar.getBoundingClientRect(), top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
            return {ok: btn.parentNode === bar && Math.round(b.width) >= 44 && Math.round(b.height) >= 44 && b.left >= bb.left && b.right <= bb.right + 1 && b.top >= bb.top - 1 && b.bottom <= bb.bottom + 1 && !hits.length && (top === btn || btn.contains(top)),
                    inBar: btn.parentNode === bar, size: [b.width, b.height], hits: hits.slice(0, 5)};
        }"""
        # Prices at a phone: the controls sit under the map, cards replace the tables, the map labels fit inside the map and clear of one another.
        PRICES_PROBE = """() => {
            const q = s => document.querySelector(s), all = s => [...document.querySelectorAll(s)];
            const map = q('#enso-map').getBoundingClientRect(), ctl = q('#enso-controls').getBoundingClientRect(), vis = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
            const btns = all('#enso-controls .enso-instrument-row button, #enso-controls summary').filter(vis).map(e => e.getBoundingClientRect().height);
            const rows = all('.enso-ptable tbody tr'), pw = all('.enso-pw-table tbody tr');
            const cardOk = (t, trs) => !!t && getComputedStyle(t.querySelector('thead')).display === 'none' && trs.length > 0 && trs.every(r => r.getBoundingClientRect().width <= t.getBoundingClientRect().width + 1 && [...r.children].every(c => /^(block|none)$/.test(getComputedStyle(c).display)) && getComputedStyle(r.children[0]).display === 'block');   /* 27 Dec 2026: two near-empty columns stand in the fold */
            const rail = q('#enso-map-ranking'), chips = all('#enso-map .leaflet-marker-icon.enso-pchip').map(e => e.getBoundingClientRect());
            const inside = chips.every(c => c.left >= map.left - 1 && c.right <= map.right + 1 && c.top >= map.top - 1 && c.bottom <= map.bottom + 1);
            let clash = 0; chips.forEach((a, i) => chips.forEach((b, j) => { if (j > i && a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) clash++; }));
            const cells = all('.enso-pa-cell').map(e => e.getBoundingClientRect()), dc = all('.pr2-bench-svg').map(e => e.getBoundingClientRect().width);
            const fan = q('.enso-fan-band'), fb = fan ? fan.getBoundingClientRect() : null;
            return {ctlBelow: ctl.top >= map.bottom - 1, ctlH: btns, ptable: cardOk(q('.enso-ptable'), rows), nRows: rows.length, pw: cardOk(q('.enso-pw-table'), pw), nPw: pw.length,
                railScroll: [rail.scrollWidth, rail.clientWidth], nChips: chips.length, inside, clash,
                oneCol: cells.length > 3 && cells.every(c => Math.abs(c.left - cells[0].left) < 1 && c.width > 300), dcW: Math.min(...dc), fanW: fb ? fb.width : 0};
        }"""
        phone_lens = {}
        for width in (390, 430, 360):
            page.set_viewport_size({"width": width, "height": 844 if width < 430 else 932})
            for tab in ("elnino", "ensoharvest", "ensowater", "ensomoney", "ensolive"):
                open_panel(page, base, tab)
                page.wait_for_timeout(2500)
                page.eval_on_selector_all("#tab-elnino details", "els => els.forEach(e => e.open = true)")
                page.wait_for_timeout(500)
                r = page.evaluate(PHONE_PROBE)
                phone_lens[(width, tab)] = r
                check(f"phone {width}px {tab}: no horizontal page scroll (page and .content-page)",
                      r["sw"][0] <= r["sw"][1] + 1 and r["sw"][2] <= r["sw"][3] + 1, str(r["sw"]))
                check(f"phone {width}px {tab}: no text node under 12 px, and no running copy (p, li, dd) under 14 px",
                      r["nSmall"] == 0 and r["nCopy"] == 0, f"{r['nSmall']} small {r['smallText']}; {r['nCopy']} copy {r['smallCopy']}")
                check(f"phone {width}px {tab}: chain strip one row under 125 px, scrolls, equal steps at least 44 px, the open lens in view; the status band is gone",
                      r["nav"]["h"] <= 125 and r["nav"]["scrolls"] and r["nav"]["onIn"] and r["nav"]["minBtn"] >= 44 and r["eqBtn"] and r["bandGone"], str(r["nav"]) + f" eq {r['eqBtn']} band gone {r['bandGone']}")
                # 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the "On this page" rail only repeated plate titles, so it is gone.
                check(f"phone {width}px {tab}: no 'On this page' rail", page.evaluate("() => !document.getElementById('enso-onpage') && !document.getElementById('enso-onpage-btn')"))
                if tab == "ensolive":
                    # 2026-12-16 (coordinator: point the tap-target check at the new People controls and make it fail when nothing matches)
                    ph = page.evaluate("""() => { const vis = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
                        const h = [...document.querySelectorAll('#enso-controls .enso-layer-row > .enso-overlay, #enso-controls .enso-layer-row > details.enso-all-layers > summary')].filter(vis).map(e => e.getBoundingClientRect().height);
                        return {n: h.length, min: h.length ? Math.min(...h) : 0}; }""")
                    check(f"phone {width}px People: the layer toggles and All layers are 44 px targets (none found fails)", ph['n'] >= 3 and ph['min'] >= 43.5, str(ph))
                if tab == "ensomoney" and width == 390:
                    pr = page.evaluate(PRICES_PROBE)
                    phone_lens["prices_probe"] = pr
                    check("phone Prices: the controls sit under the map (never over it), every one 44 px tall",
                          pr["ctlBelow"] and pr["ctlH"] and min(pr["ctlH"]) >= 43.5, str(pr["ctlH"]) + f" below {pr['ctlBelow']}")
                    check("phone Prices: the rail table and the watch table are cards (no header row, every cell a block, none wider than its card)",
                          pr["ptable"] and pr["nRows"] >= 5 and pr["pw"] and pr["nPw"] >= 3 and pr["railScroll"][0] <= pr["railScroll"][1] + 1, str({k: pr[k] for k in ('ptable', 'nRows', 'pw', 'nPw', 'railScroll')}))
                    check("phone Prices: map labels stay inside the map and clear of one another",
                          pr["nChips"] >= 3 and pr["inside"] and pr["clash"] == 0, f"{pr['nChips']} chips, inside {pr['inside']}, clashes {pr['clash']}")
                    check("phone Prices: maize panels one per row, the price strips fill the card, the grey fan is wide enough to read, comparison-table country names are 44 px targets",
                          pr["oneCol"] and pr["dcW"] >= 300 and pr["fanW"] >= 14, f"oneCol {pr['oneCol']} dc {pr['dcW']} fan {pr['fanW']}")
                    # 2026-12-16 (coordinator: "the whoH tap-target check measures .pr2-compare button, which no longer exists, so it always passes"):
                    # the comparison table left Prices; the 44 px target check moved to the People layer controls below, and fails when none match.
                if width == 390:
                    expected_map_h = max(280, min(400, 0.48 * r["vh"]))
                    check(f"phone {width}px {tab}: plates are one edge-to-edge column; map follows the 280px/48svh/400px clamp with its legend, chooser and Now box under it",
                          not r["wide"] and expected_map_h - 2 <= r["mapH"] <= expected_map_h + 2 and r["legendBelow"] and all(r["dock"]),
                          f"wide {r['wide']} map {r['mapH']} legend {r['legendBelow']} dock {r['dock']}")
                    check(f"phone {width}px {tab}: standalone buttons and summaries are 44 px tall (words set inside a sentence get a 44 px hit area instead)",
                          r["nSolo"] == 0, f"{r['nSolo']} {r['solo']}")
        # Shipping and Ocean figures drawn for a phone.
        page.set_viewport_size({"width": 390, "height": 844})
        open_panel(page, base, "ensowater")
        page.wait_for_timeout(2500)
        page.eval_on_selector_all("#tab-elnino details", "els => els.forEach(e => e.open = true)")
        page.wait_for_timeout(400)
        check("phone Shipping: the Panama pair and the Gatun section and fit are stacked, one above the other, each the width of its plate", page.evaluate("""() => {
            const pan = document.querySelector('.enso-pan-since'), pr = pan.getBoundingClientRect(), vb = pan.viewBox.baseVal;
            const st = document.querySelector('.enso-gfit-stack'), a = st && st.querySelector('.is-ph-a'), b = st && st.querySelector('.is-ph-t'), hist = document.querySelector('.enso-gatunfit-plate details .enso-gatun-fit.is-ph-b');  // 2026-12-24: the season panel is the second of the stack; the 60-year fit sits in the plate's fold
            const ar = a && a.getBoundingClientRect(), br = b && b.getBoundingClientRect();
            const ports = document.querySelector('.enso-ports-dots');
            return pan.classList.contains('is-stacked') && vb.height / vb.width > 0.7 && !!a && !!b && br.top >= ar.bottom - 1 && Math.abs(ar.width - br.width) < 2 && ar.width > 300 && !!hist
                && !!ports && ports.classList.contains('is-ph') && ports.viewBox.baseVal.width <= 400;
        }"""))
        page.set_viewport_size({"width": 1440, "height": 900})
        page.wait_for_timeout(1500)
        check("crossing back to a laptop width redraws the Shipping figures side by side", page.evaluate("""() => {
            const pan = document.querySelector('.enso-pan-since'), fit = document.querySelector('.enso-gatun-fit');
            // owner verdict 2026-12-14: the Gatún figure gained a live season panel between the section and the fit (viewBox 1210 -> 1300).
            return !pan.classList.contains('is-stacked') && pan.viewBox.baseVal.width === 960 && !document.querySelector('.enso-gfit-stack') && fit.viewBox.baseVal.width === 1300;
        }"""))
        page.set_viewport_size({"width": 390, "height": 844})
        open_panel(page, base, "elnino")
        page.wait_for_timeout(2500)
        page.eval_on_selector_all("#tab-elnino details", "els => els.forEach(e => e.open = true)")
        page.wait_for_timeout(400)
        check("phone Ocean: the five explainer steps are a strip that scrolls and snaps; the strength table scrolls in its own box; the analog labels moved under the chart", page.evaluate("""() => {
            const rl = document.querySelector('.pac-main > .enso-ruler'), rs = getComputedStyle(rl), tb = document.querySelector('.enso-strength-table'), ts = getComputedStyle(tb);
            const names = [...document.querySelectorAll('.enso-analog-names .enso-analog-note')].map(e => e.textContent);
            return rl.scrollWidth > rl.clientWidth && /auto|scroll/.test(rs.overflowX) && /mandatory|proximity/.test(rs.scrollSnapType)
                && tb.scrollWidth > tb.clientWidth && /auto|scroll/.test(ts.overflowX) && names.length >= 2
                && getComputedStyle(document.querySelector('.enso-analog-fc-lab')).display === 'none';
        }"""))
        page.set_viewport_size({"width": 1440, "height": 1000})
        page.set_viewport_size({"width": 1440, "height": 1000})
        page.locator('#viewbtn-ensowater').click()
        page.wait_for_selector('#subview-ensowater.active .enso-pan-since')
        page.locator('#viewbtn-ensowater').focus()
        page.keyboard.press('ArrowRight')
        page.wait_for_selector('#subview-ensomoney.active #enso-c-record', state='attached')
        check("view switcher works with clicks and arrow keys",
              page.locator('#viewbtn-ensomoney').get_attribute('aria-selected') == 'true')

        print("\nstage A shared structure and lens contracts")
        open_panel(page, base)
        lens_results, headings, frames, lens_texts, spill = [], [], [], [], []
        heights = {}
        page.evaluate("window._stageAMap = document.getElementById('enso-map'); window._stageAMapId = window._stageAMap._leaflet_id")
        for tab, mode in (("elnino", "sst"), ("ensoharvest", "harvest27"), ("ensowater", "none"), ("ensomoney", "staple"), ("ensolive", "none")):  # 2026-12-16 (coordinator: People map "opens in 'rain' mode"; the Rain lens owns the rain pattern)
            page.evaluate("tab => showTab(tab)", tab)
            page.wait_for_selector(f'#subview-{tab}.active .enso-subview-meta')
            lens_results.append(page.input_value('#enso-mode') == mode
                and page.is_checked('#enso-tog-sst') == (tab == 'elnino')
                and page.is_checked('#enso-tog-lanes') == (tab == 'ensowater')
                and page.is_checked('#enso-tog-alerts') == (tab == 'ensolive')
                and page.is_checked('#enso-tog-headlines') is False  # 2026-12-16 (coordinator): headline badges only when toggled on or zoomed in
                and page.evaluate("t => { const c = document.getElementById('enso-tog-confirmed'); return t === 'ensolive' ? !!c && c.checked : !c; }", tab)
                and page.is_checked('#enso-tog-elsewhere') is False
                and page.evaluate("() => { const c = document.getElementById('enso-tog-responses'); return !c || !c.checked; }"))
            lens_texts.append(page.locator('#tab-elnino').inner_text())
            if tab == "ensomoney":
                legend = page.locator('#enso-legend').text_content()
                tag = page.locator('#enso-maptag').text_content()
                # 2026-09-26: staple prices (FAO GIEWS FPMA) over the published harvest effect. The key states sizes,
                # the harvest encoding and the countries with no series; the map tag counts from the same data.
                counts = page.evaluate("""async () => {
                    const F = (await (await fetch('data/fpma_prices.json')).json()).data;
                    const R = (await (await fetch('data/enso_regions.json')).json()).data.regions;
                    const tele = [...new Set(R.flatMap(r => r.iso3 || []))];
                    const has = tele.filter(i => F[i] && (typeof F[i].staple_price_real_yoy_pct === 'number' || typeof F[i].staple_price_yoy_pct === 'number'));
                    return [has.length, tele.length, tele.filter(i => !has.includes(i)).sort().join(', ')];
                }""")
                # 2026-09-29 audit ("doesn't really show food prices"): the map leads with real staple prices since March in
                # the high-effect countries (data/enso_price_outlook.json); its one-line tag states the price model's verdict
                # from the file. The older 37-country layer is the "Year on year" view and keeps its checks there.
                pout = page.evaluate("async () => (await (await fetch('data/enso_price_outlook.json')).json()).data")
                # 2026-09-30 court verdict: the tag says the fill is observed and what the labels compare with; no model
                # verdict or replay wording is left on the map.
                check("Prices map leads with observed staple prices since March; the tag names the comparison, no replay wording",
                      'Staple price since March' in legend and tag.startswith('Observed, after inflation, Mar')
                      and 'The table compares each with 2023-24 at the same stage' in tag and not re.search(r'replay|model tested|not shown', tag + legend, re.I), tag)
                page.click('[data-pview="change"]'); page.wait_for_timeout(300)
                legend = page.locator('#enso-legend').text_content()
                tag = page.locator('#enso-maptag').text_content()
                check("staple legend states sizes, the harvest encoding and the countries without a series",
                      # owner verdict 2026-12-14 (colour grammar): ochre is harm-only, so the ramp is blue/grey/red; the
                      # stale reading is a light solid outline because dashes mean modelled.
                      all(t in legend for t in ('Staple price, year on year', 'Blue falling', 'red rising', 'Light outline'))
                      and ('No staple series' in legend) == bool(counts[2]), str(counts))
                check("staple map tag counts the countries with a series from the data", tag.startswith(f"{counts[0]} of {counts[1]} El Niño countries have staple prices"), tag)
                page.click('[data-pview="since"]'); page.wait_for_timeout(300)
            page.evaluate("() => " + """document.querySelectorAll('#tab-elnino .enso-evfold').forEach(d => d.open = false);""")  # 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): measure the open view, folds closed
            headings.append(page.locator('#tab-elnino h2:visible').count())
            # 2026-09-24: a no-wrap table once pushed the Reported ledger 557px past its plate.
            heights[tab] = page.evaluate("() => document.querySelector('#tab-elnino .content-page').scrollHeight")
            spill.append(page.evaluate("""() => { const bad = []; document.querySelectorAll('#tab-elnino .enso-plate').forEach(pl => { if (!pl.offsetParent) return;
                const pr = pl.getBoundingClientRect(); pl.querySelectorAll('table, canvas, p').forEach(e => { const r = e.getBoundingClientRect(); if (r.width && r.right > pr.right + 2) bad.push(((pl.querySelector('.enso-plate-t') || {}).textContent || '?') + ' ' + e.tagName); }); });
                return bad; }"""))
            frames.append(page.evaluate("""() => [...document.querySelectorAll('#tab-elnino .enso-plate[data-kind], #enso-mapwrap[data-kind]')].every(e =>
                !['modelled','estimated'].includes(e.dataset.kind) || /model|estimate/i.test(e.textContent))"""))
        # 2026-10-01: Reported opens on three kinds of mark only: rain-pattern hatch, hazard discs, headline count tabs.
        # Impact diamonds and IPC phase outlines belong to the IPC and Hotspots views.
        # 2026-12-16 (coordinator, People map: "default view: hazards plus confirmed only ... show headline-count badges only when
        # zoomed in or toggled on"; the Rain lens owns the rain pattern): hazards and confirmed marks open, headline tabs only after
        # the Headlines toggle, IPC from All layers brings the diamonds. A missing control fails the check instead of crashing the run.
        check("Reported default map shows hazard discs and confirmed marks, no headline tabs and no impact diamonds; Headlines and IPC from All layers bring theirs",
              page.evaluate("""async () => {
                  const n = sel => document.querySelectorAll(sel).length, wait = () => new Promise(r => setTimeout(r, 800));
                  const shape = () => (document.querySelector('#enso-legend .rptsem-shape-block') || {}).textContent || '';
                  const dflt = n('#enso-map .enso-hz-marker') > 0 && n('#enso-map .enso-cf-tab') > 0 && n('#enso-map .enso-hl-wrap') === 0
                      && !shape().includes('Diamond') && shape().includes('Pin') && shape().includes('Reported event') && !shape().includes('Confirmed')
                      && /headlines? in the last 7 days/.test(document.getElementById('enso-maptag').textContent);
                  const hz0 = n('#enso-map .enso-hz-marker');
                  const hl = document.getElementById('enso-tog-headlines'); if (!hl) return false;
                  hl.checked = true; hl.dispatchEvent(new Event('change', {bubbles: true})); await wait();
                  const hlOn = n('#enso-map .enso-hl-wrap') > 0;
                  const hl2 = document.getElementById('enso-tog-headlines'); if (!hl2) return false;
                  hl2.checked = false; hl2.dispatchEvent(new Event('change', {bubbles: true})); await wait();
                  const hlOff = n('#enso-map .enso-hl-wrap') === 0;
                  const b = [...document.querySelectorAll('[data-native="enso-mode"]')].find(x => x.dataset.value === 'ipc'); if (!b) return false; b.click();
                  await wait();
                  const ipc = n('#enso-map .enso-hz-marker') > hz0 && shape().includes('Diamond');
                  const r = [...document.querySelectorAll('[data-native="enso-mode"]')].find(x => x.dataset.value === 'none'); if (!r) return false; r.click();
                  await wait();
                  return dflt && hlOn && hlOff && ipc && n('#enso-map .enso-hz-marker') === hz0
                      && ![...document.querySelectorAll('[data-native="enso-mode"]')].some(x => x.dataset.value === 'rain');
              }"""))
        check("Reported response squares are absent by default and appear only with their chip and key",
              page.evaluate("""() => {
                  const off = !document.querySelector('.rptsem-response-marker')
                      && !document.querySelector('#enso-legend .rptsem-shape-block').textContent.includes('Square')
                      && !document.querySelector('#subview-ensolive').textContent.includes('Policy responses are the square marks');
                  const t = document.getElementById('enso-tog-responses'); t.checked = true; t.dispatchEvent(new Event('change', {bubbles:true}));
                  return off && document.querySelectorAll('.rptsem-response-marker').length > 0
                      && document.querySelector('#enso-legend .rptsem-shape-block').textContent.includes('Square')
                      && document.querySelector('#subview-ensolive').textContent.includes('Policy responses are the square marks');
              }"""))
        check("each view applies its layer and overlay defaults", all(lens_results), str(lens_results))
        check("one visible sans H2 per view"  # 2026-12-24: one typeface on the tab
             , headings == [1] * 5
              and page.locator('#tab-elnino h2:visible').evaluate("e => getComputedStyle(e).fontFamily.split(',')[0].includes('Geist')"), str(headings))
        check("every modelled or estimated plate says so in words"  # 2026-12-24: the dashed frames went; dashes stay on the marks themselves
             , all(frames), str(frames))
        check("no table, chart or paragraph runs past its plate on any lens", not any(spill), str([x for x in spill if x]))
        # 2026-09-24 (court): the lenses may not grow unnoticed. Ceilings sit about 5% above the
        # heights at 1440x1000 on 24 Sep 2026; adding a plate means removing or folding another.
        # Lowered 24 Sep after the duplicate displays were removed (Ocean 4.2k, Shipping 6.9k, Prices 4.9k at 1440x900).
        # 2026-09-24: Harvests gains the published-estimates plate, Shipping the freight plate.
        # 2026-09-27: Ocean gains the Pacific explainer, which now carries the engraved states and the five steps (5.0k).
        # 2026-09-27: Prices folds the published models into the past-price plate (5.5k -> 4.7k); its cap drops to 5000.
        # 2026-09-27 (later): Shipping folds the ordinal slot chart into the monthly Panama chart and the freight plate
        # into the river chain (7.4k -> 6.9k), so its cap drops to 7300; Prices gains the southern-Africa maize analog
        # from FPMA (+0.6k) and pays part of it back: prices beside their sparklines, a one-line map key (5.26k), cap 5400.
        # 2026-09-30 (external review, "the tabs do not link to food security"): every lens opens with the food-security
        # band (about 0.3k). Ocean gives up its 5250 cap by 100; Prices gains the access ledger (5 rows + fold) and keeps 5400.
        # 2026-09-30: Harvests gains the NOAA-forecast distribution plate (measured +725 px at 1440x1000: 4260 -> 4985), cap 5000 -> 5725.
        # 2026-10-01 consolidation: Harvests joins fixed-winter and distribution answers; Prices joins payer, replacement and access tables. Ceilings do not grow.
        # 2026-10-01 evening: Harvests grew from 2 to 5 diagrams (chain, exposure x absorption, open replay chart): ceiling 5725 -> 6450.
        # 2026-12-14: Harvests gained the field-weather plate (season so far + 46-day odds, six rows open, rest folded): 6450 -> 7000.
        # 2026-12-16 (owner: "barely changed in logic and design"): each lens keeps only the plates that answer its link in
        # the chain open and folds the rest into one evidence fold; measured at 1440x1000: Ocean 3582, Harvests 4340,
        # Shipping 4616, Prices 2585, Reported 4571. Ceilings come down to about 8% above that.
        # 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): headline, three numbers, one lead chart and a short
        # who-is-hit list per lens, the rest in the evidence fold; measured at 1440x1000: Ocean 3250, Harvests 2634, Shipping 2776,
        # Prices 2304, People 2276. Ceilings come down to about 8% above that.
        # 2026-12-16 round 4 (owner: "keep the gatun lake model unfolded", lanes "restricted now ... important", Rain "doesnt open anything"):
        # Shipping now opens the lane table and the Gatún model, Rain is its own lens, People gained the dated timeline and decision strip;
        # measured at 1440x1000: Ocean 2416, Rain 2396, Harvests 2861, Shipping 4184, Prices 2335, People 2498. About 8% above that.
        # 2026-12-20 (gate r15, data): the threads file now holds five confirmed impacts (two Paraguay floods added, was three); after
        # trimming each row to one line People measures 2699 at 1440x1000, so its ceiling moves to 2850 for one or two more rows.
        # 2026-12-24 (owner: redo the tabs, show the effect): Harvests opens a row per modelled harvest with crop level, date and buyers,
        # palm oil included; measured 3378 at 1440x1000.
        # 2026-12-24 court 2: the importer table moved from Shipping to Harvests (it follows from the harvest): 4211 and about 3500.
        # 2026-12-24 (owner: "think about what the viewer wants to see first"): People opens with the ranked need table and WFP's regions, Shipping with the
        # freight chart; the Prices normal-year test moved to its evidence fold (2357 -> 1825), so Prices comes down to 2000. Measured at 1440x1000: Shipping 3778, Prices 1825, People 3273; ceilings about 5% above.
        # 2026-12-26 (data): three export measures are confirmed in force, was one; each row is about 110 px, People measures 3631.
        # 2026-12-26 (owner: "take away fluff, declutter"): one answer block per lens; the export table moved from People to Prices. Measured: 2519, 2106, 2238, 3239, 2285, 1627.
        CEIL = {'elnino': 2700, 'ensorain': 2250, 'ensoharvest': 2400, 'ensowater': 3450, 'ensomoney': 2450, 'ensolive': 1800}
        check("no lens grows past its height ceiling", all(heights.get(k, 0) <= v for k, v in CEIL.items()), str(heights))
        # 2026-09-30 (crop belt): the "Is the expected pattern showing up?" plate weights the 30-day SPI by harvested crop area
        # (data/ref/crop_area_2p5.json.gz, MIRCA2000). Weights sum to 1 per region and crop, and every status is recomputed here from the file.
        # 2026-12-16 (owner: Rain step "doesnt open anything"): the crop-belt reading is the Rain lens; its detail table sits in that lens's fold.
        page.evaluate("showTab('ensorain')"); page.wait_for_timeout(6000)
        cb = page.evaluate("""async () => {
            const raw = await (await fetch('data/ref/crop_area_2p5.json.gz')).arrayBuffer();
            const u = new Uint8Array(raw);
            const txt = (u[0] === 0x1f && u[1] === 0x8b) ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : new TextDecoder().decode(u);
            const F = JSON.parse(txt), regs = (await (await fetch('data/enso_regions.json')).json()).data.regions.filter(r => r.crop_belt);
            const sums = [], missing = [];
            regs.forEach(r => { const e = F.regions[r.id]; if (!e) { missing.push(r.id); return; } r.crop_belt.crops.forEach(c => { const x = e.crops[c]; if (!x) missing.push(r.id + '/' + c); else sums.push(Math.abs(x.cells.reduce((a, p) => a + p[1], 0) - 1)); }); });
            const RA = (await (await fetch('data/rain_anomaly.json')).json()).data, mon = new Date().getUTCMonth() + 1, bad = [];
            const SP = RA.spi.slice(); /* 2026-12-16: the collector writes no fill block when CHIRPS (CHC) is down; the page then reads CPC alone */ (RA.fill ? RA.fill.cells : []).forEach((c, i) => { if (RA.fill.anom[i] == null && RA.fill.mm[i] == null) return; if (RA.fill.spi[i] != null) SP[c] = RA.fill.spi[i]; });
            const W = { showing: 'Showing up', leaning: 'Leaning that way', notyet: 'Not yet', against: 'Running against', season: 'Not in season', small: 'Too small to test' };
            const dom = {}; document.querySelectorAll('#enso-confirm table.enso-confirm-table tbody tr').forEach(tr => { dom[tr.children[0].firstChild.textContent.trim()] = tr.lastElementChild.textContent.trim(); });
            regs.filter(r => r.rain === 'drier' || r.rain === 'wetter').forEach(r => {
                const e = r.rain === 'drier' ? -1 : 1, F1 = F.regions[r.id], names = Object.keys(F1.crops), tot = names.reduce((a, k) => a + F1.crops[k].ha, 0), w = {}; let act = 0;
                names.forEach(k => { const c = F1.crops[k], sh = c.ha / tot, st = c.stage[mon] || {}; c.cells.forEach(p => { w[p[0]] = (w[p[0]] || 0) + p[1] * sh; }); act += sh * ((st.plant || 0) + (st.veg || 0) + (st.fill || 0) + (st.year || 0)); });
                const it = Object.keys(w).filter(i => SP[+i] != null).map(i => [SP[+i], w[i]]).sort((a, b) => a[0] - b[0]), cover = it.reduce((a, p) => a + p[1], 0);
                let cum = 0, med = null; for (const p of it) { cum += p[1]; if (cum >= cover / 2 - 1e-12) { med = p[0]; break; } }
                const months = r.rain_season_months, inRain = !months || months.includes(mon);
                let st; if (!inRain || (!months && act < 0.5)) /* 2026-12-22 (coordinator round 2), data audit: the published rain window decides the season */ st = 'season'; else if (!it.length || cover < 0.5) st = 'small'; else { const v = med * e; st = v >= 50 ? 'showing' : v > 0 ? 'leaning' : v > -50 ? 'notyet' : 'against'; }
                if (dom[r.label] !== W[st]) bad.push(r.id + ': file says ' + W[st] + ', page says ' + dom[r.label]);
            });
            return { n: regs.length, maxdev: Math.max(...sums), missing, bad, rows: document.querySelectorAll('#enso-confirm table.enso-confirm-table tbody tr').length };
        }""")
        check("crop-area weights sum to 1 for every region and crop in the regions file", cb['n'] >= 10 and not cb['missing'] and cb['maxdev'] < 1e-6, str(cb))
        check("every crop-belt status on the Reported lens is recomputed from the weight file and the live SPI", not cb['bad'] and cb['rows'] >= cb['n'], str(cb))
        # 2026-09-30: the five feed-derived figures moved into the tabs; the frame now holds only the readout and closed evidence fold.
        band = page.evaluate("""async () => {
            document.querySelectorAll('#tab-elnino .enso-evfold').forEach(d => d.open = false);
            const W = (await (await fetch('data/enso_situation.json')).json()).data.wfp_projection, f = document.getElementById('enso-foodband');
            // owner verdict 2026-12-14 (El Niño redesign): the Harvests cell ranks grain only; palm-oil fruit bunches
            // (crop_group cash_root) are not ranked against grain tonnes, and non-headline rows are skipped.
            // 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the chain carries the band's facts; the band's trust notes
            // ("Watch next, what changed, how much to trust each number") sit in the open lens's one closed evidence fold.
            // One fact, one number: the Harvests step quotes the Harvests lead's first figure.
            const tabs = [...document.querySelectorAll('#enso-view-nav [role="tab"]')], figures = tabs.map(t => t.querySelector('.ch-n').textContent.trim());
            const folds = [...document.querySelectorAll('#tab-elnino .subview > details.enso-evfold')];
            return { wfp: W.added_m + ' million', figures, harv: (document.querySelector('#enso-lead-ensoharvest [data-fig="loss"]') /* 2026-12-25 design round (owner: "think what should be first there"): the picture comes first, the figures behind the headline stand in their own block right under it */ /* 2026-12-24: the lead answers in sentences, the figure sits in the first */ || {}).textContent || '',
                     gone: !f || !f.getClientRects().length, noRail: !document.getElementById('enso-onpage'),
                     folds: folds.length, closed: folds.every(d => !d.open), named: folds.every(d => (d.querySelector(':scope > summary .ev-t') || {}).textContent === 'Evidence and method'),
                     fsmore: document.querySelectorAll('.enso-evfold details.enso-fs-more').length, leads: document.querySelectorAll('#tab-elnino .enso-story-lead').length,
                     scen: (document.getElementById('enso-hvbars') || {}).textContent || '' };
        }""")
        check("the chain replaces the status band: band and rail gone, each step a live figure, every lens ends in one closed 'Evidence and method' fold that holds the trust notes",
              bool(band) and band['gone'] and band['noRail'] and len(band['figures']) == 6 and all(band['figures'])
              and (not tested or bool(band['harv']) and band['harv'] in band['figures'][2]) and band['figures'][5].startswith(band['wfp'])
              and band['folds'] == 6 and band['closed'] and band['named'] and band['fsmore'] == 1 and band['leads'] == 6  # 2026-12-16 (owner: Rain step "doesnt open anything"): Rain is a sixth lens with its own lead and fold
              and (not tested or 'A scenario, not a forecast' in band['scen']), str({k: band[k] for k in band if k != 'scen'})[:400])
        check("the tonnage copy never says grain has to be found elsewhere, and east-based is east-weighted", page.evaluate("""() => !/to find from other exporters|Grain to find|east-based/i.test(document.getElementById('tab-elnino').innerText)"""))
        # 2026-09-24: the Ocean lens leads with a dated calendar joined from the other lenses' data.
        page.evaluate("showTab('elnino')")
        page.wait_for_selector('#subview-elnino.active .enso-next12-bar', state='attached')  # 2026-12-16 (owner: "barely changed in logic and design"; one named evidence fold per lens): in the evidence fold
        # 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): Ocean opens with its plain headline, the strength odds,
        # the map and where El Nino shifts rain; the hero readings, the explainer, the twelve months and the ONI record sit in the fold.
        check("Ocean opens with the headline, the strength odds, the map and where rain shifts; the next twelve months has each line typed and linked to its lens", page.evaluate("""async () => {
            const O = (await (await fetch('data/enso_outlook.json')).json()).data;
            const items = [...document.querySelectorAll('.enso-next12 li')];
            const first = document.querySelector('#subview-elnino > *:not([hidden])');
            const harv = O.rows_all.filter(r => r.status === 'shown' && r.headline !== false && !r.in_season && Math.abs(r.change_kt_record || 0) >= 150);
            const text = document.querySelector('.enso-next12').textContent;
            // 2026-09-29 (audit, owner: "second block should be ... 'What is El Nino'"): map, the Pacific explainer, CPC's odds,
            // the dated twelve months, then the ONI record. Round 2 (owner: "switch position of This El Niño against the five
            // strongest since 1950 with The next twelve months"): the ONI record is fourth, the twelve months fifth.
            const second = first && first.nextElementSibling, facts = first && first.querySelectorAll('.enso-pts > li') /* 2026-12-26 (owner: declutter): the facts stand beside the headline, once */, third = second && second.nextElementSibling, fourth = third && third.nextElementSibling, fifth = fourth && fourth.nextElementSibling;
            // 2026-12-16 (owner: "barely changed in logic and design"; one named evidence fold per lens): Ocean answers where the event is and when it ends: map, CPC's odds, the run against past events;
            // the explainer and the twelve months sit, in that order, in the one evidence fold that follows.
            document.querySelectorAll('#tab-elnino .enso-evfold').forEach(d => d.open = false);
            const ev = document.getElementById('enso-evfold-elnino'), evk = ev ? [...ev.children].map(c => c.id) : [];
            return first && first.id === 'enso-lead-elnino' && second && second.classList.contains('enso-mapgrid') && facts.length > 0 && facts.length <= 6 && third && third.classList.contains('enso-oni-plate') && fourth && fourth.id === 'enso-strengths' && fifth === ev && !ev.open  /* 2026-12-24 (owner: Ocean first, think what opens it): the sea map leads, then the run against past events and the odds */  /* 2026-12-22 (coordinator round 2): the run against past events opens Ocean, unfolded, above the odds table */  /* 2026-12-16 (owner: "too much duplicate info" on Ocean): the where-rain-shifts table moved to the Rain lens */
                && evk.indexOf('enso-hero') > 0 && evk.indexOf('enso-pacific') > 0 && evk.indexOf('enso-next12') > evk.indexOf('enso-pacific')
                && items.length >= 6 && items.every(li => /^is-(forecast|published|modelled|precedent)$/.test(li.className) && li.querySelector('[data-goto-lens]'))
                // 2026-09-27: the fitted harvests are one pointer row naming each (sizes live on Harvests).
                && harv.every(r => text.includes(r.iso === 'USA' ? 'United States' : r.iso === 'ZAF' ? 'South Africa' : ''))
                && (text.match(/harvests the model says El Niño moves/g) || []).length === (harv.length ? 1 : 0)
                && (text.match(/more maize from abroad/g) || []).length <= 1;
        }"""))
        # The month-axis timeline: one bar per line, each bar inside its own row (the tab's 44px
        # touch minimum once made every bar 44px tall and pushed them off their labels).
        check("next-twelve-months timeline draws one bar per line, each inside its row", page.evaluate("""() => {
            const bars = [...document.querySelectorAll('.enso-next12-bar')], items = document.querySelectorAll('.enso-next12 li');
            return bars.length === items.length && bars.every(b => { const r = b.getBoundingClientRect(), row = b.parentElement.getBoundingClientRect(); return r.top >= row.top - 1 && r.bottom <= row.bottom + 1; });
        }"""))
        # 2026-09-29 audit (Ocean): read everything from the data files, never from typed numbers.
        check("Ocean audit: the strip says when the newest El Niño feed was collected", page.evaluate("""async () => {
            // The page's rule: every loaded feed named enso*, sst_*, rain_* or seasonal_outlook, except the hand-run forecast track record.
            const names = ['enso','enso_exposure','enso_model','enso_regions','enso_lanes','enso_corridors','enso_econ','enso_mechanism','enso_indices','enso_bulletins','sst_anomaly','enso_news','enso_outlook','enso_gauges','enso_situation','enso_strengths','enso_ports','enso_hindcast','enso_freight','enso_price_analogs','enso_published_effects','sst_composites','seasonal_outlook','rain_anomaly','enso_past_events','sst_months','rain_months','enso_recent_events','enso_auto_events','enso_outlook_events','enso_price_outlook','enso_price_risk','enso_price_forecast_log','enso_changes','enso_replacement','enso_price_counterfactual','enso_event_threads'];
            const ds =(await Promise.all(names.map(n => fetch('data/' + n + '.json').then(r => r.json()).catch(() => null)))).filter(Boolean).map(j => new Date(j._meta.generated_at || j._meta.generated)).filter(d => !isNaN(d));
            const t = (document.querySelector('#enso-lead-elnino .enso-story-upd') || {}).textContent || '';  // 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the freshness line closes each lens lead
            const hm = d => String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
            const newest = new Date(Math.max(...ds));
            return /^Data as of/.test(t) && / UTC/.test(t) && t.includes(hm(newest));
        }"""))
        # 2026-09-30 (pipeline audit): the derived El Niño files must agree with their inputs and with each other. The checker runs on
        # the committed data (clean), then on in-memory copies with one deliberate break each (must fail for that reason).
        sys.path.insert(0, str(ROOT / "scripts"))
        import copy
        import check_consistency as cc
        import pipeline_dag as dag
        clean = [r for r in cc.check_all() if r[0] == "FAIL"]
        check("Pipeline: derived El Niño files are consistent with their inputs and with each other", not clean, "; ".join(m for _, _, m in clean)[:400])

        def broken(mut):
            docs = {}

            def reader(name):
                if name not in docs:
                    docs[name] = copy.deepcopy(dag.read(name))
                return docs[name]
            mut(reader)
            return {c for lvl, c, _ in cc.check_all(reader) if lvl == "FAIL"}

        def old_advisory(rd):
            rd("enso_replacement.json")["data"]["panama"]["advisory"] = "A-29-2026"
            rd("enso_replacement.json")["data"]["panama"]["slots_now"] = 31

        def wrong_oni(rd):
            rd("enso_distribution.json")["data"]["target"]["record_oni"] = 9.9

        def stale_neutral(rd):
            rd("enso_outlook.json")["data"]["neutral_generated_at"] = "2026-01-01T00:00:00+00:00"

        def old_build(rd):
            rd("enso_replacement.json")["_meta"]["generated_at"] = "2026-01-01T00:00:00+00:00"

        def wide_window(rd):
            rd("enso_outlook.json")["_meta"]["generated_at"] = "2099-01-01T00:00:00+00:00"
            rd("enso_replacement.json")["_meta"]["generated_at"] = "2099-01-02T00:00:00+00:00"

        got = {"advisory": broken(old_advisory), "oni": broken(wrong_oni), "neutral": broken(stale_neutral),
               "order": broken(old_build), "window": broken(wide_window)}
        check("Pipeline: a copy with a stale Panama advisory, a disagreeing ONI scenario, a stale neutral vintage, a file older than its input, "
              "or a build far from its feeds fails the consistency checker",
              "panama_advisory" in got["advisory"] and "panama_slots" in got["advisory"] and "oni_scenario" in got["oni"]
              and "neutral_vintage" in got["neutral"] and "older_than_input" in got["order"] and "window" in got["window"], str(got))
        a = dag.data_as_of()
        check("Pipeline: one data-as-of stamp reports the newest and the oldest cron feed and stays inside its window", bool(a["newest"]) and bool(a["oldest"]) and not a["wide"], str(a)[:300])
        check("Ocean audit: 'What is El Niño' follows the map, explains in a lede and four points, and stays near 1000 px", page.evaluate("""() => {
            const p = document.querySelector('#enso-pacific .pac-plate'), t = p && p.querySelector('.enso-plate-t');
            return !!t && t.textContent === 'What is El Niño' && !!p.querySelector('.pac-what-lede') && p.querySelectorAll('.pac-what li').length === 4
                // 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the "On this page" gutter is gone, so the column is 30 px wider and the scaled illustration about 30 px taller: 1060 -> 1100.
                && p.querySelectorAll(':scope > details').length === 1 && p.getBoundingClientRect().height <= 1100
                && [...p.querySelectorAll('.pac-how-src a')].every(a => /^https:/.test(a.href));
        }"""))
        check("Ocean audit: the strength table reads as a calendar and the agencies are one compact row", page.evaluate("""async () => {
            const T = (await (await fetch('data/enso_strengths.json')).json()).data;
            const top = T.roni_outlook.slice().sort((a, b) => b.median - a.median)[0];
            const pk = document.querySelector('.enso-strength-table thead th.is-peakcol');
            const plate = document.querySelector('.enso-strength-plate'), rows = plate.querySelectorAll('.enso-bul > .enso-bul-row');
            return !!document.querySelector('.enso-strength-table .enso-cal-y') && !!document.querySelector('.enso-strength-table th.is-ybreak')
                && !!pk && pk.title.startsWith(top.season) && rows.length >= 2 && [...rows].every(r => r.getBoundingClientRect().height < 40)
                && !!plate.querySelector('details.enso-strength-notes .enso-bul-skip');
        }"""))
        check("Ocean audit: the hero leads with season-by-season CPC odds from the strength table", page.evaluate("""async () => {
            const T = (await (await fetch('data/enso_strengths.json')).json()).data;
            const li = document.querySelector('#enso-agency-status > li'), t = li.textContent.replace(/\\s+/g, ' ');
            const odds = T.seasons.filter(x => x.classes['very strong El Niño'] > 0).map(x => x.classes['very strong El Niño'] + '%');
            // 2026-12-15 pass 3 (owner: "reprioritize ... what it says"): the bullet reads as NOAA's odds in plain words, then when neutral is most likely.
            return t.startsWith('NOAA’s odds that it stays very strong:') && odds.every(x => t.includes(x)) && !/beats every event/.test(t);
        }"""))
        check("Ocean audit: the twelve months adds the map's forecasts by region and stays within 14 rows", page.evaluate("""async () => {
            const J = await (await fetch('data/enso_outlook_events.json')).json(), E = (J.data || J).events || [];
            const rows = document.querySelectorAll('#enso-next12 .enso-next12-rows > .enso-next12-row'), text = document.querySelector('#enso-next12 .enso-next12').innerHTML;
            const linked = E.filter(e => e.source && e.source.url && text.includes(e.source.url.replace(/&/g, '&amp;'))).length;
            return rows.length <= 14 && document.querySelectorAll('.enso-next12 li.is-modelled').length >= 2 && /modelled: (drier|wetter)/.test(text) && linked >= 10;
        }"""))
        check("Ocean audit: the forecast plate gives the September forecasts' track record from the data file", page.evaluate("""async () => {
            // 2026-12-22 (coordinator round 2): the forecast-error strip left the open chart for the evidence fold; the same numbers are checked there.
            const F = (await (await fetch('data/enso_forecast_skill.json')).json()).data, t = (document.querySelector('#enso-evfold-elnino .enso-skill') || {}).textContent || '';
            const title = document.querySelector('.enso-oni-plate .enso-plate-t').textContent;
            // 2026-09-30 round 3 (owner: "improve"): a shorter lead plus one tick per winter, strong El Ninos highlighted.
            const ticks = document.querySelectorAll('#enso-evfold-elnino .enso-skill-strip .enso-skill-tick');
            const strongN = F.rows.filter(r => typeof r.error === 'number' && r.observed_oni >= 1.5).length;
            return !/ONI|RONI/.test(title) && t.includes(F.summary.mae.toFixed(2)) && t.includes(F.summary.years + ' winters')
                && ticks.length === F.rows.filter(r => typeof r.error === 'number').length
                && document.querySelectorAll('#enso-evfold-elnino .enso-skill-tick.is-strong').length === strongN
                && !document.querySelector('.enso-oni-plate .enso-skill-mark, .enso-oni-plate .enso-skill');
        }"""))
        check("one persistent map instance across all five views", page.evaluate("""() =>
            document.querySelectorAll('#enso-map').length === 1 && document.getElementById('enso-map') === window._stageAMap
            && window._stageAMap._leaflet_id === window._stageAMapId
            && document.querySelectorAll('#enso-map .leaflet-map-pane').length === 1"""))
        check("El Niño user-facing text contains no hex colour codes",
              not any(re.search(r'#[0-9a-f]{6}', text, re.I) for text in lens_texts))
        option_texts = page.locator('#enso-country option').all_text_contents()
        check("France is named in the country selector", "France" in option_texts and "FRA" not in option_texts)
        # 2026-09-22: the limits fold shows once, on Ocean; the state sentence
        # follows the reader to every view (hero on Ocean, status row elsewhere).
        # 2026-09-24: the limits describe the fitted harvest layer and price
        # evidence, so the fold moved from Ocean to Harvests.
        page.evaluate("showTab('ensoharvest')")
        page.wait_for_selector('#subview-ensoharvest.active .enso-subview-meta')
        # 2026-09-24 (court): off Ocean the state follows as one line (#enso-status-short) with a link back.
        # 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the limits sit in the Harvests evidence fold; the Ocean state follows every view as the chain's first step.
        limits_ocean = page.locator('#enso-limits').evaluate("e => e.parentElement.id === 'enso-evfold-ensoharvest'") and page.locator('#viewbtn-elnino .ch-s').is_visible()
        page.evaluate("showTab('ensowater')")
        page.wait_for_selector('#subview-ensowater.active .enso-subview-meta')
        limits_elsewhere = (not page.locator('#enso-limits').is_visible()) and page.locator('#viewbtn-elnino .ch-s').is_visible() \
            and page.locator('#enso-limits').count() == 1 and page.locator('#viewbtn-elnino').get_attribute('title').startswith('Ocean: ')
        check("limits show once, in the Harvests evidence fold, and the Ocean state follows every view in the chain",
              limits_ocean and limits_elsewhere
              and page.locator('#enso-limits').evaluate("e => !!e.closest('#subview-ensoharvest')"))
        page.evaluate("showTab('ensoharvest')")
        calendar = page.evaluate("""async () => {
            const model = (await (await fetch('data/enso_model.json')).json()).data;
            const cal = (await (await fetch('data/crop_calendars.json')).json()).data;
            let expected = 0;
            for (const [iso, crops] of Object.entries(model)) for (const [crop, c] of Object.entries(crops))
                if (c.signal && cal[iso] && cal[iso][crop] && (cal[iso][crop].harvest || []).length) expected++;
            const rows = [...document.querySelectorAll('#enso-calendar .cal-row:not(.cal-head)')];
            return {expected: Math.min(30, expected), actual: rows.length,
                    complete: rows.every(r => r.querySelectorAll('.cal-c').length === 12)};
        }""")
        check("moved calendar retains every eligible row and all twelve months",
              calendar['actual'] == calendar['expected'] and calendar['actual'] > 0 and calendar['complete'], str(calendar))
        page.select_option('#enso-mode', 'impact')
        palette = page.eval_on_selector_all('#enso-legend .enso-ramp i', "els => els.map(e => getComputedStyle(e).backgroundColor)")
        # 2026-09-27: zero is a dark neutral that recedes; falls step up in ochre, rises in teal
        # (2026-09-28 audit: green rises failed protan/deutan contrast against the weak ochre step).
        check("yield ramp has fixed ochre, dark neutral and teal anchors",
              palette[0] == 'rgb(224, 103, 60)' and palette[len(palette)//2] == 'rgb(78, 80, 84)' and palette[-1] == 'rgb(134, 199, 204)', str(palette))
        page.goto(f"{base}/index.html?tab=ensomoney&enso_level=-1.5&enso_mode=crop", wait_until='networkidle')
        page.wait_for_selector('#subview-ensomoney.active .enso-subview-meta')
        check("explicit URL scenario and mode override view defaults",
              page.input_value('#enso-level') == '-1.5' and page.input_value('#enso-mode') == 'crop')
        page.evaluate("async () => await ensoRetry()")
        check("retry rebuilds one map and preserves explicit selections",
              page.locator('#enso-map .leaflet-map-pane').count() == 1
              and page.input_value('#enso-level') == '-1.5' and page.input_value('#enso-mode') == 'crop')

        print("\nmodel quality tags (2026-09-30): tiers come from the file, exploratory rows are headline false and greyed")
        page.evaluate("showTab('ensoharvest')")
        if tested:
            page.wait_for_selector('#enso-outlook .enso-mq', state='attached', timeout=25_000)
        # 2026-10-01 consolidation: quality now belongs to the forecast-distribution answer rows, not the retired fixed-winter table.
        mq = page.evaluate("""async () => {
            const O = (await (await fetch('data/enso_outlook.json')).json()).data;
            const shown = O.rows_all.filter(r => r.status === 'shown' && !r.in_season);
            const rows = [...document.querySelectorAll('#enso-outlook .enso-hv-row[data-k]')];
            const match = rows.length > 0 && rows.every(r => { const f = shown.filter(x => x.iso + '/' + x.crop === r.getAttribute('data-k'))[0];
                const t = r.querySelector('.enso-mq'); return f && t && t.textContent === f.model_quality.tier && r.classList.contains('is-exploratory') === (f.model_quality.tier === 'exploratory'); });
            const expl = O.rows_all.filter(r => r.model_quality.tier === 'exploratory');
            return {match, n: rows.length, allHave: O.rows_all.every(r => r.model_quality && typeof r.headline === 'boolean' && r.headline === (r.model_quality.tier !== 'exploratory')),
                    explHeadline: expl.length > 0 && expl.every(r => r.headline === false), rule: !!O.model_quality_rule};
        }""")
        if tested:
            check("outlook rows show the tier from the file and exploratory rows are greyed", mq["match"] and mq["n"] > 0, str(mq))
        check("every row carries model_quality and headline; exploratory rows are headline false", mq["allHave"] and mq["explHeadline"] and mq["rule"], str(mq))

        print("\nstage B instruments and consolidated plates")
        page.evaluate("showTab('ensoharvest')")
        if tested:
            page.wait_for_selector('#subview-ensoharvest.active #enso-chain .enso-plate', state='attached')  # 2026-12-16 (owner: "barely changed in logic and design"; one named evidence fold per lens)
        page.select_option('#enso-mode', 'impact')   # 2026-09-30: the rungs sit with the ONI-scaled layers; the default outlook is one fixed winter
        check("nine scenario rungs remain in All layers beside one instrument row",
              page.locator('[data-native="enso-level"]:not([data-value="observed"])').count() == 9
              and page.locator('[data-native="enso-level"][data-value="observed"]').count() == 1
              and page.locator('.is-observed-rung').count() == 1
              and page.locator('.enso-instrument-row').count() == 1
              and page.locator('.enso-all-layers > summary').text_content() == 'All layers')
        page.locator('.enso-all-layers').evaluate('e => e.open = true')
        page.locator('[data-native="enso-level"][data-value="-1.5"]').click()
        page.locator('[data-native="enso-mode"][data-value="crop"]').click()
        check("visible scenario and layer buttons drive the native change handlers",
              page.input_value('#enso-level') == '-1.5' and page.input_value('#enso-mode') == 'crop'
              and page.locator('[data-native="enso-level"][data-value="-1.5"]').get_attribute('aria-pressed') == 'true'
              and 'La Ni' in page.locator('#enso-legend').inner_text())
        country_name = page.locator('#enso-country option[value="ZWE"]').text_content()
        # 2026-10-02: the per-country fold is deleted; the select still drives the shared selection (and the map card).
        page.select_option('#enso-country', 'ZWE')
        page.wait_for_function("() => document.getElementById('enso-country').value === 'ZWE'")
        check("no country search box; the country select drives the shared selection",
              page.locator('#enso-country-search, .enso-country-search').count() == 0 and
              page.input_value('#enso-country') == 'ZWE' and page.locator('#enso-detail, #enso-harvest-fig').count() == 0)
        page.evaluate("ensoFocus('USA')")
        page.wait_for_function("() => document.getElementById('enso-country').value === 'USA'")
        check("ensoFocus selects the country without a per-country fold",
              page.input_value('#enso-country') == 'USA'
              and page.locator('.enso-harvest-pair, #enso-coeffs').count() == 0
              and page.locator('#enso-harvest-story').count() == 0)
        grouped = page.evaluate("""() => {
            const rows = [...document.querySelectorAll('#enso-calendar .cal-row:not(.cal-head)')];
            const order = ['harvesting now','planting','in the ground','between seasons'];
            const ranks = rows.map(r => order.indexOf(r.dataset.st));
            return document.querySelectorAll('#enso-calendar .cal-group').length === 4
                && ranks.every((v, i) => v >= 0 && (!i || v >= ranks[i - 1]))
                && [...document.querySelectorAll('#enso-calendar .cal-group b')]
                     .reduce((n, el) => n + Number(el.textContent), 0) === rows.length;
        }""")
        months = page.locator('#enso-calendar .cal-head .cal-c').all_text_contents()
        check("calendar groups retain counts and explicit Jan to Dec columns",
              grouped and months == ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'])
        register_count = page.evaluate("async () => (await (await fetch('data/enso_econ.json')).json()).data.do_not_publish.rows.length")
        check("shared How to read retains all eight limits and rejected claims",
              page.locator('#enso-limits .enso-lim').count() == 8
              and page.locator('#enso-limits .enso-reg-row').count() == register_count
              and page.locator('#enso-limits #enso-gate').count() == 1
              and 'How to read' in page.locator('#enso-limits summary').first.text_content())
        page.evaluate("showTab('ensowater')")
        page.wait_for_selector('#subview-ensowater.active .enso-pan-since')
        water = page.evaluate("""() => {
            const slot = document.querySelector('.enso-pan-since'), ais = document.getElementById('enso-c-panama-daily');
            return {lead: !!(slot.compareDocumentPosition(ais) & Node.DOCUMENT_POSITION_FOLLOWING),
                    slot: slot.closest('figure').dataset.kind, ais: ais.closest('figure').dataset.kind,
                    source: ais.closest('details').querySelector('summary').textContent};
        }""")
        history = page.evaluate("async () => (await (await fetch('data/portwatch_history.json')).json()).data.chokepoints.panama.dates")
        lane_count = page.evaluate("async () => (await (await fetch('data/enso_lanes.json')).json()).data.lanes.length")
        check("the monthly Panama chart with its slot limits leads the daily AIS with its actual coverage",
              water['lead'] and water['slot'] == 'observed' and water['ais'] == 'observed'
              and iso_text(history[0]) in water['source'] and iso_text(history[-1]) in water['source'])
        board_slots = page.evaluate("async () => (await (await fetch('data/enso_lanes.json')).json()).data.lanes.find(l => l.id === 'panama').live_2026.steps.filter(x => (x.booking_from || x.effective) <= new Date().toISOString().slice(0, 10)).at(-1).total")
        # 2026-09-29 audit: El Niño-linked lanes as tight rows, the lanes with no ENSO link in one closed fold.
        check("Shipping answers every lane from the current JSON: linked lanes as rows, the rest folded",
              page.locator('.enso-lb-row[data-board-lane]').count() + page.locator('.enso-lanes-other li[data-board-lane]').count() == lane_count
              and page.locator('.enso-lanes-other').get_attribute('open') is None
              and f'{board_slots} slots/day' in page.locator('[data-board-lane="panama"]').text_content())
        # 2026-09-30 court (Shipping = transport): the outlook is three thin constant-width dashed El Niño-side corridors,
        # never tonnage bands; the Panama callout cites the file's route shares and the freight spread; Gatún and Manaus
        # carry values with dates; the 10 African gateway ports are small solid marks; no harvest story, no view toggle.
        page.wait_for_function("() => document.querySelectorAll('#enso-map path.enso-corridor').length > 0", timeout=20_000)
        page.wait_for_timeout(1200)
        # 2026-12-25 design round (owner: the Shipping map is crowded): the ports start off; the chip turns them on, and everything below is still checked with them on.
        check("Shipping opens on the lanes alone; the African ports are one click away", page.evaluate("""() => {
            const t = document.getElementById('enso-tog-ports'), off = document.querySelectorAll('#enso-map .enso-portmk').length;
            if (!t || t.checked || off) return false;
            t.checked = true; t.dispatchEvent(new Event('change', {bubbles: true})); return document.querySelectorAll('#enso-map .enso-portmk').length > 0;
        }"""))
        page.wait_for_timeout(700)
        ship_map = page.evaluate("""async () => {
            const J = async f => (await (await fetch('data/' + f)).json()).data;
            const L = (await J('enso_lanes.json')).lanes, C = (await J('enso_corridors.json')).corridors, F = (await J('enso_freight.json')).series.ocean_gulf_pnw_spread;
            const G = (await J('enso_gauges.json')).gauges, P = (await J('enso_ports.json')).ports;
            const pan = L.find(l => l.id === 'panama'), lines = [...document.querySelectorAll('#enso-map path.enso-corridor')];
            const elNino = C.filter(c => L.some(l => l.id === c.lane && l.phase === 'el_nino'));
            const label = id => document.querySelector('.enso-choke-label[data-lane="' + id + '"]'), text = id => (label(id) || {}).textContent || '';
            const tip = id => { const pin = label(id) && label(id).closest('.enso-choke'); if (!pin) return ''; pin.focus(); const t = [...document.querySelectorAll('#enso-map .leaflet-tooltip')].map(e => e.textContent).join(' '); pin.blur(); return t; };
            const day = v => { const d = new Date(v); return d.getUTCDate() + ' ' + ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()]; };
            const cite = pan.food_role.split(/(?<=\\.)\\s/)[0], today = new Date().toISOString().slice(0, 10);
            const state = id => ((label(id) || {}).querySelector('.enso-lc-s') || {}).textContent || '';
            return {story: document.querySelectorAll('#enso-map .enso-follow:not([hidden]) [data-story], #enso-map path.enso-flow, #enso-map .enso-hcall').length,
                    bands: document.querySelectorAll('#enso-map path.enso-xtrade').length, toggle: document.querySelectorAll('[data-sview]').length,
                    lines: lines.length, want: elNino.length, elNinoOnly: L.filter(l => l.phase === 'la_nina').every(l => !label(l.id)) && L.filter(l => l.phase === 'none').every(l => !label(l.id)),
                    // owner verdict 2026-12-14 (El Niño redesign, line grammar): dashed means modelled only; a schematic corridor is a thin double line (3 px stroke, 1 px core).
                    constant: lines.every(p => p.getAttribute('stroke-width') === '3' && !p.getAttribute('stroke-dasharray')),
                    weakMuted: lines.every(p => { const c = C.find(x => x.id === p.dataset.corridor), ln = L.find(l => l.id === c.lane); return p.getAttribute('stroke') === (ln.attribution === 'weak' ? '#b39d8a' : '#e0673c'); }),
                    stub: [...document.querySelectorAll('.enso-stub-lab')].some(e => e.textContent === 'to Asia and the Pacific coast of South America'),
                    // 2026-12-24 (owner: map labels "still crowded"): the callout is two lines (name and state, then the change in ships); the outlook, the dated readings
                    // and the freight gap open on hover or focus and are read there, with the same numbers as before.
                    twoLines: elNino.every(c => { const l = label(c.lane); return !!l && l.children.length === 2 && l.children[0].matches('.enso-lc-h') && l.children[1].matches('.enso-lc-r')
                        && !/Outlook|Freight|Gatún/.test(text(c.lane)) && (/^(dry-bulk )?ships [+-]?\d+\.\d%$/.test(l.children[1].textContent) || l.children[1].textContent === 'no current reading' || /^Manaus /.test(l.children[1].textContent)); }),
                    noContextLines: ![...document.querySelectorAll('#enso-map .enso-ctx-lab')].some(e => /no El Niño link/.test(e.textContent)) && !document.querySelector('#enso-map .enso-staff, #enso-map .enso-portcap') && document.getElementById('enso-legend').textContent.includes('Grey: no El Niño link'),
                    panama: tip('panama').includes('Outlook') && tip('panama').includes(cite) && tip('panama').includes('Volume via Panama this season not measured')
                        && tip('panama').includes('Buyers can reroute; the cost shows up here') && tip('panama').includes('$' + F.latest.value.toFixed(2)) && tip('panama').includes('Gulf minus Pacific NW'),
                    /* owner verdict 2026-12-14: one Now format on the Shipping lens, two decimals */
                    gauges: tip('panama').includes('Gatún ' + G.gatun.latest.value.toFixed(2) + ' ft') && tip('panama').includes('(' + day(G.gatun.latest.date) + ')')
                        && (G.manaus ? text('amazon').includes('Manaus ' + G.manaus.latest.value.toFixed(2) + ' m') && text('amazon').includes('(' + day(G.manaus.latest.date) + ')') : !/Manaus \\d/.test(text('amazon'))),  /* 2026-10-01: when the ANA service is down the feed lists manaus under unavailable; the page must then print no Manaus reading */
                    pairs: elNino.every(c => tip(c.lane).includes('Outlook') && tip(c.lane).includes('Now')),
                    stateOk: ((pan.live_2026 || {}).steps || []).some(x => (x.booking_from || x.effective) <= today) ? state('panama') === 'restricted now' : state('panama').length > 3,
                    ports: document.querySelectorAll('#enso-map .enso-portmk').length, wantPorts: P.length,
                    portLabels: P.every(p => [...document.querySelectorAll('#enso-map .enso-flab-b.is-port')].some(e => e.textContent.includes(p.name) && (p.dry_bulk_calls === 0 ? /no ships/ : /[+−-]?\d+%/).test(e.textContent))),
                    portNote: document.getElementById('enso-legend').textContent.includes('AIS-estimated dry-bulk imports against the 2019-2025 average') && document.getElementById('enso-legend').textContent.includes('not grain availability or restrictions'),
                    title: document.querySelector('#enso-mapwrap .enso-plate-t').textContent};
        }""")
        check("Shipping draws three thin constant-width dashed El Niño-side corridors (weak link muted), no tonnage bands, no harvest story, no view toggle",
              ship_map["bands"] == 0 and ship_map["story"] == 0 and ship_map["toggle"] == 0 and ship_map["lines"] == ship_map["want"] == 3 and ship_map["elNinoOnly"]
              and ship_map["constant"] and ship_map["weakMuted"] and ship_map["stub"] and 'El Niño' in ship_map["title"], str(ship_map))
        check("Lane callouts are two lines; Panama's tooltip carries the file's route shares and citation, volume via Panama not measured, the Gulf-Pacific NW freight spread, Gatún and Manaus with dates",
              ship_map["twoLines"] and ship_map["noContextLines"] and ship_map["panama"] and ship_map["gauges"] and ship_map["pairs"] and ship_map["stateOk"], str({k: ship_map[k] for k in ('twoLines', 'noContextLines', 'panama', 'gauges', 'pairs', 'stateOk')}))
        check("Shipping shows the 10 African gateway ports as small marks with the change against 2019-2025 and the AIS-estimate label",
              ship_map["ports"] == ship_map["wantPorts"] == 10 and ship_map["portLabels"] and ship_map["portNote"], str({k: ship_map[k] for k in ('ports', 'wantPorts', 'portLabels', 'portNote')}))
        ports_key = page.evaluate("""async () => {
            const O = (await (await fetch('data/enso_outlook.json')).json()).data;
            const kt = O.who_pays.filter(w => w.crop === 'corn').reduce((n, w) => n + (w.extra_import_kt || 0), 0);
            return {key: document.getElementById('enso-legend').textContent, want: 'scenario: about ' + (kt / 1000).toFixed(1) + ' million MT additional maize imports', onMap: document.getElementById('enso-map').textContent.includes('additional maize imports')};
        }""")
        lanina = page.evaluate("""async () => {
            const t = document.getElementById('enso-tog-lanina'), off = document.querySelectorAll('#enso-map path.enso-corridor').length;
            t.checked = true; t.dispatchEvent(new Event('change', {bubbles: true})); await new Promise(r => setTimeout(r, 900));
            const on = document.querySelectorAll('#enso-map path.enso-corridor').length, labs = ['mississippi', 'parana'].every(id => !!document.querySelector('.enso-choke-label[data-lane="' + id + '"]'));
            const t2 = document.getElementById('enso-tog-lanina'); t2.checked = false; t2.dispatchEvent(new Event('change', {bubbles: true})); await new Promise(r => setTimeout(r, 700));
            return {off, on, labs, back: document.querySelectorAll('#enso-map path.enso-corridor').length};
        }""")
        check("Mississippi and Parana (the La Nina side) are an optional layer: off by default, two more corridors when on", lanina["off"] == 3 and lanina["on"] == 5 and lanina["labs"] and lanina["back"] == 3, str(lanina))
        check("the southern-Africa import need is text in the ports key only, read from the outlook, never drawn or worded as a must", (ports_key["want"] in ports_key["key"] if tested else "additional maize" not in ports_key["key"]) and not ports_key["onMap"] and "must import" not in ports_key["key"], ports_key["want"])
        check("Panama reads month by month, with the last twelve months day by day in a fold of the same plate", page.evaluate("""() => {
            const a = document.querySelector('.enso-pansince-plate'), b = document.querySelector('.enso-panama-daily');
            return !!a && !!b && a.contains(b) && b.tagName === 'DETAILS' && !document.querySelector('.enso-panama-pair');
        }"""))
        # Shipping logic (2026-09-23): every lane gets a stated outlook, the gauges
        # print the agencies' own latest readings, and Gatún is read against its record.
        check("Shipping gives every lane an outlook and prints each gauge's latest reading", page.evaluate("""async () => {
            const G = (await (await fetch('data/enso_gauges.json')).json()).data.gauges;
            const lanes = (await (await fetch('data/enso_lanes.json')).json()).data.lanes.filter(l => l.phase && l.phase !== 'none');
            const verdicts = [...document.querySelectorAll('.enso-lb-row[data-board-lane] td:nth-child(3)'),  /* 2026-12-16 (owner: restricted now vs to watch): one table row per lane */
                ...lanes.filter(l => l.phase === 'la_nina').map(l => document.querySelector('.enso-lanes-other li[data-board-lane="' + l.id + '"]')).filter(Boolean)]  /* 2026-12-22: La Niña lanes sit in the other-lanes fold, each with its outlook */.map(b => b.textContent.trim());
            const cards = [...document.querySelectorAll('.enso-gauge:not(.is-freight) .enso-gauge-v b')].map(b => parseFloat(b.textContent));
            const want = ['stlouis', 'barge_stlouis', 'gulf_loadings', 'kaub', 'rosario', 'manaus'].filter(k => G[k]).map(k => G[k].latest.value);
            const g = Chart.getChart(document.getElementById('enso-c-gatun'));
            const labels = g ? g.data.datasets.map(d => d.label) : [];
            return verdicts.length === lanes.length && verdicts.every(v => v.length > 0)
                && cards.length === want.length && cards.every((v, i) => Math.abs(v - want[i]) < 1)
                && ['1997-98', '2015-16', '2023-24', '2026'].every(l => labels.includes(l))
                && document.getElementById('enso-lane-record-panama').textContent.includes('Japan maize');
        }"""))
        # 2026-09-27: Panama through the last El Niño (observed) and the Gatún dry-season outlook (this site's model).
        check("Shipping shows Panama since 2019 and a scored Gatún outlook that prints its file's numbers", page.evaluate("""async () => {
            const g = (await (await fetch('data/enso_gauges.json')).json()).data.gauges.gatun, O = g.outlook;
            const pm = (await (await fetch('data/portwatch_history.json')).json()).data.panama_monthly || [];
            const since = document.querySelector('.enso-pansince-plate'), fit = document.querySelector('.enso-gatunfit-plate');
            if (!O || !since || !fit || pm.length < 24) return false;
            const D = O.distribution, t = fit.textContent;
            const sonar = fit.querySelector('.enso-gatun-sonar'), st = sonar ? sonar.textContent : '';
            // owner verdict 2026-12-14: "Now" prints two decimals across the lens (was toFixed(1)).
            return !!sonar && st.includes('Now ' + g.latest.value.toFixed(2) + ' ft') && st.includes('median ' + D.p50.toFixed(1) + ' ft') && st.includes('Record low ' + D.record_ft.toFixed(1) + ' ft')
                && fit.querySelector('.enso-gatun-fit').closest('details:not(.enso-evfold)') === null  // 2026-12-16 rebuild: no fold of its own inside the evidence fold
                && fit.dataset.kind === 'modelled' && /modelled/.test(fit.textContent)  // 2026-12-24: said in words, no dashed frame
                && D.p10 <= D.p50 && D.p50 <= D.p90 && O.loo_rmse_ft < O.loo_rmse_average_ft && O.n_seasons >= 40
                && t.includes(D.p50.toFixed(1) + ' ft') && t.includes(D.p10.toFixed(1) + '-' + D.p90.toFixed(1))
                && fit.querySelectorAll('.enso-gatun-fit circle').length === O.points.length
                && since.querySelectorAll('svg.enso-pan-since path').length >= 3;
        }"""))
        # 2026-09-30 round 3: the lake section (Codex art) and the fit are one figure on one feet scale; dashed guides for
        # today, the 2027 median and 80% edges and the record low run from the water across both panels.
        check("Gatún: the lake section and the fit share one feet scale, guides run across both", page.evaluate("""async () => {
            const g = (await (await fetch('data/enso_gauges.json')).json()).data.gauges.gatun, D = g.outlook.distribution;
            // 2026-12-24 (simplify): two drawings on the same feet, the lake with this season (open) and the fit (method fold); each keeps its own guides.
            const svg = document.querySelector('.enso-gatunfit-plate svg.enso-gatun-fit'), fit = document.querySelector('.enso-gatunfit-plate details.enso-gfit-more svg.enso-gatun-fit'); if (!svg || !fit || svg === fit) return false;
            const img = svg.querySelector('image.enso-gx-art'), href = img ? img.getAttribute('href') : '';
            if (!/gatun-section(-768)?\.webp$/.test(href) || !(await fetch(href)).ok) return false;
            const gs = [...svg.querySelectorAll('.enso-gx-guide')].map(l => ({ ft: +l.dataset.ft, y: +l.getAttribute('y1'), x1: +l.getAttribute('x1'), x2: +l.getAttribute('x2') }));
            const want = [g.latest.value, D.p50, D.p10, D.p90, D.record_ft];
            if (!want.every(v => gs.some(q => Math.abs(q.ft - v) < 1e-9))) return false;
            const a = gs[0], b = gs.find(q => Math.abs(q.ft - a.ft) > 0.5), k = (b.y - a.y) / (b.ft - a.ft), yOf = v => a.y + k * (v - a.ft);
            const artW = +svg.querySelector('#enso-gx-clip rect').getAttribute('width');
            const dots = [...fit.querySelectorAll('circle[data-v]')], maxCx = Math.max(...dots.map(c => +c.getAttribute('cx')));
            const fg = [...fit.querySelectorAll('.enso-gx-guide')].map(l => ({ ft: +l.dataset.ft, y: +l.getAttribute('y1'), x2: +l.getAttribute('x2') })), season = svg.querySelector('.enso-gx-2026');
            const water = svg.querySelector('.enso-gx-water').getAttribute('d').match(/^M[\d.]+,([\d.]+)/);
            return k < 0 && gs.every(q => Math.abs(q.y - yOf(q.ft)) < 0.2 && q.x1 < artW && q.x2 >= season.getBBox().x + season.getBBox().width)
                && want.every(v => fg.some(q => Math.abs(q.ft - v) < 1e-9)) && fg.every(q => Math.abs(q.y - yOf(q.ft)) < 0.2 && q.x2 > maxCx) && !svg.querySelector('circle[data-v]')
                && dots.length === g.outlook.points.length && dots.every(c => Math.abs(+c.getAttribute('cy') - yOf(+c.dataset.v)) < 0.2)
                && !!water && Math.abs(+water[1] - yOf(g.latest.value)) < 0.2;
        }"""))
        # 2026-09-24: the import end of the chain, from PortWatch's daily ports feed.
        check("Shipping measures the gateway import ports, one row per port in the feed", page.evaluate("""async () => {
            const P = (await (await fetch('data/enso_ports.json')).json()).data.ports;
            const rows = [...document.querySelectorAll('.enso-ports-table tbody tr:not(.enso-ol-year)')];
            return P.length >= 5 && rows.length === P.length && rows.every((r, i) => r.textContent.includes(P[i].name.replace(/[\u2013\u2212]/g, '-')) || P.some(p => r.textContent.includes(p.name.replace(/[\u2013\u2212]/g, '-'))))
                && !document.querySelector('.enso-meet-plate') && document.querySelector('.enso-ports-plate').textContent.includes('South Africa’s maize')
                && (() => { const f = [...document.querySelectorAll('#enso-water > figure')];  // 2026-09-30: Gatún leads, ports second
                    // 2026-12-16 (owner: "barely changed in logic and design"; one named evidence fold per lens): Gatún leads; the dry-bulk port proxy (not grain-specific) moved into the Shipping evidence fold.
                    // 2026-12-16 round 4 (owner: "keep the gatun lake model unfolded but improve it"): Gatún sits open in #enso-gatun-open, ahead of the water figures; ports stay in the fold.
                    const g = document.getElementById('enso-gatun-open'), w = document.getElementById('enso-water');
                    return !!g && !!g.querySelector(':scope > .enso-gatunfit-plate') && !g.closest('details') && !!w && !!(g.compareDocumentPosition(w) & Node.DOCUMENT_POSITION_FOLLOWING)
                        && !!document.querySelector('#enso-water > details.enso-evfold-water > .enso-ports-plate'); })();
        }"""))
        # 2026-09-24 (court): hand-checked facts expire. A hand-kept file older than its review window,
        # or an export measure past its end date still marked in force, fails the gate.
        import json as _json, datetime as _dt
        _today = _dt.date.today()
        _stale = []
        for _f, _days in (("enso_situation", 30), ("trade_restrictions", 14), ("enso_lanes", 30),
                          ("enso_mechanism", 30), ("enso_econ", 45), ("enso_regions", 45)):
            _m = _json.load(open(f"data/{_f}.json"))["_meta"]
            _stamps = [str(_m.get(k) or "")[:10] for k in ("generated_at", "reviewed_at") if _m.get(k)]
            _age = (_today - max(_dt.date.fromisoformat(x) for x in _stamps)).days if _stamps else 999
            if _age > _days:
                _stale.append(f"{_f} {_age}d > {_days}d")
        for _r in _json.load(open("data/trade_restrictions.json"))["data"]:
            if _r.get("status") in ("official", "reported") and _r.get("ends_date") and _dt.date.fromisoformat(_r["ends_date"]) < _today:
                _stale.append(f"{_r['country']} {_r['commodity']} ended {_r['ends_date']} but still marked {_r['status']}")
        check("hand-checked El Niño facts are within their review windows", not _stale, str(_stale))
        # 2026-10-01 consolidation: held-out performance remains a separate closed fold immediately below the one answer plate.
        page.evaluate("showTab('ensoharvest')")
        page.wait_for_selector('#subview-ensoharvest.active .enso-rp-plate', state='attached')
        # 2026-12-15 (owner: "el nino tabs need major improving", round 2): the answer plate states the track record in one
        # line, so the replay fold is closed by default to shorten Harvests.
        if tested:
            check("Harvests keeps held-out performance in a closed fold under the answer", page.evaluate("""() => {
                const answer = document.getElementById('enso-outlook'), hind = document.getElementById('enso-hindcast');
                const fold = hind && hind.querySelector(':scope > details.enso-fold-plate');
                return !!answer.querySelector('.enso-hv-answer') && !!fold && !fold.open
                    && fold.querySelector(':scope > summary').textContent.includes('How the model has performed')
                    // 2026-12-16 (owner: "barely changed in logic and design"; one named evidence fold per lens): the track record is the first item of the Harvests evidence fold; the answer is followed by the crop table.
                    // 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the crop table opens the lens; the full answer plate and, after it, the track record sit in the evidence fold.
                    && document.querySelector('#subview-ensoharvest > :not(.enso-story-lead)').id === 'enso-hvbars'  // 2026-12-22 (coordinator round 2): the change bars come before the crop table
                    && answer.parentElement.id === 'enso-evfold-ensoharvest' && hind.parentElement === answer.parentElement
                    && [...hind.parentElement.children].indexOf(hind) > [...hind.parentElement.children].indexOf(answer);
            }"""))
        # 2026-10-01 (round 2): the causal path stops at Trade; access and IPC remain a separate baseline.
        # Exposure keeps two same-scenario panels, now with rightward linear concern scales.
        # 2026-10-01 (final audit): regression checks for the logic fixed this day, run on the page's own pure functions.
        check("regression: reported-thread rule, corroboration direction, display priority with model last, lane vocabulary, price verdict vs direction, physical Movement", page.evaluate("""async () => {
            const L = window.__ensoLogic; if (!L) return false;
            const dir = L.cmDirectionMatch('drier', 'extended dry spells, high temperatures') && L.cmDirectionMatch('drier', 'rainfall deficits across most areas')
                && !L.cmDirectionMatch('drier', 'flooding after heavy rain') && L.cmDirectionMatch('wetter', 'river flooding')
                && !L.cmDirectionMatch('wetter', 'prolonged dry spells') && !L.cmDirectionMatch(null, 'drought');
            const a = {iso: 'AAA', priority: [0,0,0,0,0,0,0,0,0,0, 1,1]}, b = {iso: 'BBB', priority: [0,0,0,0,0,0,0,0,0,1, 0,0]};
            const prio = L.rptPriorityCompare(a, b) > 0 && L.rptPriorityCompare(b, a) < 0;
            const lanes = (await (await fetch('data/enso_lanes.json')).json()).data.lanes;
            const vocab = lanes.every(l => L.laneState(l) !== 'at risk');
            const row = {placebo: {current_outside_normal_spread: false, max: 10}, excess_pct: {vs_fx_and_world: -5}, actual_index: 80, base_month: '2026-03'};
            const price = L.priceCfVerdict(row) === 'Normal range' && L.priceCfDirection(row).text === '↓ 20% since March';
            const mv = L.traceFacts({iso: 'ZWE', crop: 'corn'}).ensowater;
            const move = !/usual suppliers cover/.test(mv) && /dry bulk|Panama|no route-specific|no import need/.test(mv);
            // 2026-10-04: reported threads move the rail only with two independent publishers, the expected direction, open and recent.
            const now = new Date('2026-10-04T00:00:00Z'), re = /\\b(maize|corn)\\b/i;
            const T = (id, hz, n, st, last, title) => ({id, hazard: hz, iso3: ['ZWE'], state: st, last_reported: last, title, chain: [], event_confidence: {n_independent: n}});
            const one = L.reportedFor('ZWE', 'drier', re, now, [T('a', 'drought', 1, 'new', '2026-10-01', 'Dry spell')]);
            const wet = L.reportedFor('ZWE', 'drier', re, now, [T('b', 'flood', 3, 'active', '2026-10-01', 'Floods')]);
            const old = L.reportedFor('ZWE', 'drier', re, now, [T('c', 'drought', 3, 'resolved', '2026-10-01', 'Drought'), T('d', 'drought', 3, 'active', '2026-07-01', 'Drought')]);
            const two = L.reportedFor('ZWE', 'drier', re, now, [T('e', 'drought', 2, 'confirmed', '2026-09-30', 'Drought wilts maize')]);
            const rpt = !one.hit && one.one && !wet.hit && !wet.one && !old.hit && !old.one && two.hit && two.hit.id === 'e' && two.crop && two.crop.id === 'e'
                && !L.reportedFor('ZWE', 'wetter', re, now, [T('f', 'drought', 3, 'active', '2026-10-01', 'Drought')]).hit;
            return dir && prio && vocab && price && move && rpt;
        }"""))
        if tested:
            check("Harvests chain is one rule with five nodes and a two-column absorb bracket; exposure has two linear same-scenario panels", page.evaluate("""() => {
                const ch = document.querySelector('#enso-chain .enso-plate'), ex = document.querySelector('#enso-exabs .enso-plate');
                if (!ch || !ex) return false;
                const shock = [...ch.querySelectorAll('.enso-cp-flow > .enso-cp-node')];
                const baseline = [...ch.querySelectorAll('.enso-cp-absorb-list > .enso-cp-absorb-node')];
                const cards = [...shock, ...baseline], states = cards.map(c => {
                    const s = c.querySelectorAll(':scope .enso-cp-state');
                    return s.length === 1 ? s[0].textContent.trim().toUpperCase() : 'INVALID';
                });
                const fixed = /^(SCENARIO|PUBLISHED|MODELLED|OBSERVED|BEYOND PAST WINTERS|NOT YET MEASURED)$/;
                const answerBullets = document.querySelectorAll('#enso-outlook .enso-hv-answer .enso-ol-lead .enso-bullets > li');
                const ownMarks = [...ex.querySelectorAll('[data-exabs-panel="own"]')];
                const gapMarks = [...ex.querySelectorAll('[data-exabs-panel="gap"]')];
                const key = ch.querySelector('.enso-cp-key'), absorb = ch.querySelector('.enso-cp-absorb');
                return shock.length === 5 && baseline.length === 2 && states.every(s => fixed.test(s))
                    && states[0] === 'SCENARIO' && states[1] === 'PUBLISHED' && /^(MODELLED|BEYOND PAST WINTERS)$/.test(states[2]) && states[3] === 'SCENARIO'
                    && /^(SCENARIO|NOT YET MEASURED)$/.test(states[4]) && states[5] === 'MODELLED' && states[6] === 'OBSERVED'
                    && shock.every(n => n.querySelectorAll('.enso-cp-value').length === 1 && n.querySelectorAll('.enso-cp-dot').length === 1)
                    && ch.querySelectorAll('.enso-cp-flow > .enso-cp-node .enso-cp-segment').length === 4
                    && !!key && (() => { const cls = el => [...el.classList].find(c => /^is-/.test(c)), used = new Set([...ch.querySelectorAll('.enso-cp-flow .enso-cp-segment')].map(cls)), keyed = [...key.querySelectorAll('svg')].map(cls);
                        const NAME = {'is-observed': 'Observed', 'is-published': 'Published', 'is-modelled': 'Modelled', 'is-scenario': 'Scenario', 'is-extrapolated': 'Beyond past winters', 'is-unmeasured': 'Not yet measured'};
                        return used.size > 0 && keyed.length === used.size && [...used].every(c => keyed.includes(c) && key.textContent.includes(NAME[c])) && !/Modelled, published or scenario/.test(key.textContent); })()
                    && !!absorb && /Ability to absorb \(existing vulnerability, not the scenario's impact\)/.test(absorb.textContent)
                    && !ch.querySelector('.enso-chain-card, .enso-chain-shock, .enso-chain-baseline')
                    && ch.querySelectorAll('details.enso-cp-details').length === 1
                    && ch.querySelector('details.enso-cp-details > summary').textContent.trim() === 'Details by stage'
                    && ch.querySelectorAll('.enso-cp-picker select[data-chain-pick]').length === 1 && !ch.querySelector('.enso-chain-chip')
                    && /forecast/.test(ch.textContent) && !/—/.test(ch.textContent + ex.textContent)
                    && ex.querySelectorAll('svg.enso-exabs-svg g[data-exabs-iso]').length >= 4 && /Panel A/.test(ex.textContent) && /Panel B/.test(ex.textContent)
                    && gapMarks.every(m => !!m.dataset.exabsCrop) && new Set(gapMarks.map(m => m.dataset.exabsIso + '|' + m.dataset.exabsCrop)).size === gapMarks.length
                    && !/satellite confirmation/i.test(ch.textContent) && ch.querySelector('.enso-cp-scroll[tabindex="0"]')
                    && /Same harvest scenario in both panels/.test(ex.textContent) && /under the scenario/.test(ex.textContent)
                    && /Modelled harvest loss [(]%[)]/.test(ex.textContent) && /Gap as % of normal annual consumption/.test(ex.textContent)
                    && ownMarks.length > 0 && gapMarks.length > 0 && [...ownMarks, ...gapMarks].every(m => +m.dataset.exabsX >= 0 && m.querySelector('title'))
                    && ownMarks.every(m => m.querySelector('text') && !/[−-][0-9]/.test(m.querySelector('text').textContent))
                    && /Linear scales start at zero/.test(ex.textContent) && !/square-root|enso-exabs-whisk/i.test(ex.innerHTML)
                    && new Set([...ex.querySelectorAll('svg.enso-exabs-svg circle')].map(c => c.getAttribute('r'))).size === 1
                    && ex.querySelectorAll('.enso-exabs-ipc > li').length + (ex.querySelector('.enso-exabs-ipc-none') ? 1 : 0) > 0
                    && ex.querySelectorAll('.enso-exabs-zone').length === 2 && ex.querySelectorAll('.enso-exabs-line').length === 2
                    && answerBullets.length <= 3 && ex.querySelectorAll('.enso-bullets > li').length === 0
                    && ex.querySelector('.enso-exabs-scroll[tabindex="0"]')
                    ;
            }"""))
        # 2026-10-02: the confirmation rail under the pipeline: one current step from a fixed set, a rule fold, no 0-100 score.
        if tested:
            check("Harvests state rail: exactly one current step from the fixed set, rule fold present, no 0-100 score", page.evaluate("""() => {
                const rail = document.querySelector('#enso-chain #enso-confirm-rail'); if (!rail) return false;
                const steps = [...rail.querySelectorAll('.enso-cf-rail > .enso-cf-step')], cur = rail.querySelectorAll('.enso-cf-rail [aria-current="step"]');
                const word = rail.querySelector('.enso-cf-word'), fold = rail.querySelector('details.enso-cf-fold');
                const SET = ['Scenario', 'Emerging', 'Corroborated', 'Outcome evidence'];
                return steps.length === 4 && steps.map(x => x.querySelector('.enso-cf-name').textContent.trim()).join() === SET.join()
                    && cur.length === 1 && rail.querySelectorAll('.enso-cf-step.is-current').length === 1 && cur[0].classList.contains('is-current')
                    && !!word && SET.includes(word.textContent.trim()) && word.textContent.trim() === cur[0].querySelector('.enso-cf-name').textContent.trim()
                    && rail.getAttribute('data-cf-state') === cur[0].getAttribute('data-cf-step') && word.textContent.trim().toLowerCase().startsWith(rail.getAttribute('data-cf-state'))
                    && !!fold && fold.querySelector('summary').textContent.trim() === 'How the state is set' && !fold.open
                    && /Outcome evidence.*Not reached|Reached/.test(rail.textContent) && !rail.querySelector('[data-cf-step="observed"]') && !/\\b(Observed|Realised)\\b/.test(steps.map(x => x.textContent).join())
                    && (!/Reached:/.test(rail.textContent) || /magnitude not confirmed/.test(rail.textContent))
                    && rail.querySelector('.enso-cf-title').textContent.trim() === 'Crop-risk confirmation: ' + word.textContent.trim() && word.closest('.enso-cf-title')
                    && rail.querySelectorAll('.enso-cfk > li').length === 5 && /Reported hazard/.test(rail.querySelector('.enso-cfk').textContent) && /JRC ASAP/.test(rail.querySelector('.enso-cfk').textContent) && /Crop Monitor/.test(rail.querySelector('.enso-cfk').textContent) && [...rail.querySelectorAll('.enso-cfk > li')].every(li => /^[✓✕–-]$/.test(li.querySelector('.enso-cfk-g').textContent.trim()))
                    && !/(\d{1,3}\s*\/\s*100|\bscore of\b|\b\d{1,3}\s*%\s*(confidence|likely))/i.test(rail.textContent) && !/—/.test(rail.textContent) && !/as_of/.test(rail.textContent);
            }"""))
        # 2026-10-04: a hand-run build is not on the cron; before its next_review_due it is never "collector has not run".
        check("feed review line skips hand-run builds before their review date", page.evaluate("""async () => {
            const F = {enso_model: 'Crop fit', enso_hindcast: 'Past-winter test', enso_portfolio_hindcast: 'Portfolio past-winter test', enso_forecast_skill: 'Forecast track record',
                       'ref/access_thresholds': 'ref/access thresholds', enso_replay: 'enso replay', enso_outlook_contest: 'enso outlook contest'};
            const t = (document.getElementById('enso-failures') || {}).textContent || '';
            let n = 0;
            for (const [f, label] of Object.entries(F)) {
                const m = ((await (await fetch('data/' + f + '.json')).json())._meta) || {};
                if (!m.hand_run || !(Date.parse(m.next_review_due) > Date.now())) continue;
                n++; if (t.includes(label)) return false;
            }
            return n >= 5;
        }"""))
        # 2026-10-01 consolidation: the answer joins outlook baselines to forecast percentiles; the record winter is one tick.
        if tested:
            check("Harvests answer prints neutral, USDA and forecast percentiles with one record-winter tick per row", page.evaluate("""async () => {
                const O = (await (await fetch('data/enso_outlook.json')).json()).data;
                const D = (await (await fetch('data/enso_distribution.json')).json()).data;
                // 2026-12-15 (owner: "more crops"): exploratory rows moved to the weak-evidence fold; the table is Supported and Moderate only.
                const eligible = D.pairs.filter(p => { const r = O.rows_all.find(x => x.iso === p.iso && x.crop === p.crop); return !r.in_season && r.model_quality.tier !== 'exploratory'; });
                const unit = kt => { const a = Math.abs(kt); return a >= 1000 ? (a / 1000).toFixed(1) + ' million MT' : (Math.round(a) * 1000).toLocaleString('en-GB') + ' MT'; };
                // owner verdict 2026-12-14 (new crops): Malaysia palm p95 is -0.3, which the page prints as 0%; sign follows the rounded value.
                const n0 = v => { const a = Math.abs(v).toFixed(0); return (a === '0' ? '' : v > 0 ? '+' : '-') + a + '%'; };
                const dom = [...document.querySelectorAll('.enso-hv-row[data-k]')];
                const rowsOk = dom.length === eligible.length && dom.every(d => {
                    const p = D.pairs.find(x => x.key === d.dataset.k), r = O.rows_all.find(x => x.iso === p.iso && x.crop === p.crop);
                    const lab = d.querySelector('.enso-hv-track').getAttribute('aria-label');
                    // owner verdict 2026-12-14 (new crops): palm fruit and cane have no USDA series; the cell then says so.
                    return r && d.textContent.includes(unit(r.neutral_kt)) && (r.usda_kt == null ? d.textContent.includes('no current figure') : d.textContent.includes(unit(r.usda_kt)))
                        && d.textContent.includes(n0(p.change_pct.p50)) && lab.includes(n0(p.change_pct.p05)) && lab.includes(n0(p.change_pct.p95))
                        && d.querySelectorAll('.enso-hv-record').length === 1;
                });
                const txt = document.querySelector('.enso-outlook-plate').textContent;
                return rowsOk && /Neutral baseline/.test(txt) && /USDA now/.test(txt) && /Forecast-implied change/.test(txt)
                    && txt.includes('extrapolation: no fitted winter here') && !document.querySelector('#enso-dist .enso-plate');
            }"""))
        check("Harvests neutral baseline is the trend yield without the El Niño term: neutral is not USDA times the change", page.evaluate("""async () => {
            const O = (await (await fetch('data/enso_outlook.json')).json()).data;
            const rows = O.rows_all.filter(r => r.status === 'shown' && !r.in_season);
            return rows.length > 0 && rows.every(r => Math.abs(r.change_kt_record - r.neutral_kt * r.change_pct_record / 100) <= 0.001 * r.neutral_kt + 1   // pct is stored to 0.1
                && Math.abs(r.scenario_kt - r.neutral_kt - r.change_kt_record) <= 1) && O.who_pays.every(w => {
                    const r = rows.find(x => x.iso === w.iso && x.crop === w.crop); return r && Math.abs(w.loss_kt + r.change_kt_record) <= 1; });
        }"""))
        # 2026-10-01 consolidation: the heading no longer repeats USDA, model tiers or loss figures from the answer plate.
        if tested:
            check("Harvests lens head does not duplicate the answer plate", page.evaluate("""() =>
                !document.querySelector('.enso-view-heading .enso-lens-lede')
                && !!document.querySelector('.enso-outlook-plate .enso-hv-grid')
            """))
        check("the shared evidence fold states maturity by surface once", page.evaluate("""() => {
            const d = document.querySelector('#tab-elnino .enso-evfold .enso-maturity'); if (!d) return false;  // 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the band's trust notes moved into the evidence fold
            const rows = [...d.querySelectorAll('tbody tr')].map(r => [...r.cells].map(c => c.textContent.trim()).join('|'));
            return !d.open && rows.join('||') === [
                'ENSO observations|observed, operational',
                'Fitted crop relationships|historically fitted',
                'Pair hindcast direction|backtested (held-out)',
                'Portfolio total|conditionally backtested, not a vintage forecast',
                'Outcomes above ONI +2.5|extrapolation',
                '2027 production|scenario, not forecast'
            ].join('||');
        }"""))
        # 2026-09-30: the production-weighted aggregate is scored as an aggregate (build_enso_portfolio_hindcast.py).
        # 2026-10-02: the "portfolio hindcast, pairs chosen on the full record" plate (portfolioPlate) is removed; the replay is the one performance plate.
        # The old check recounted that plate's rows from enso_portfolio_hindcast.json; it now asserts the plate is gone and the replay stands alone.
        check("portfolio hindcast plate is gone; the selection-safe replay is the only performance plate", page.evaluate("""() => {
            const hind = document.getElementById('enso-hindcast'); if (!hind) return false;
            return !document.querySelector('.enso-pf-plate, .enso-rp-second, .enso-pf-row, .enso-pf-fold')
                && hind.querySelectorAll('.enso-plate').length === 1 && hind.querySelectorAll('.enso-rp-plate').length === 1
                && hind.querySelectorAll('details.enso-fold-plate').length === 1;
        }"""))
        # 2026-10-01: the selection-safe replay leads the fold (open since 10-01 evening, dumbbell chart above its table); every printed count is recounted from data/enso_replay.json.
        check("replay fold prints the file's rows, counts and error figures", page.evaluate("""async () => {
            const R = (await (await fetch('data/enso_replay.json')).json()).data;
            const sc = R.events.filter(e => e.scored), pl = document.querySelector('.enso-rp-plate'); if (!pl) return false;
            const fold = pl.closest('details.enso-fold-plate'), right = sc.filter(e => e.sign_right).length;
            const t = pl.querySelector('.enso-pf-lede').textContent.replace(/\\s+/g, ' '), P = R.summary.portfolio, F = R.comparison_full_record_selection.on_common_winters.same_harness_pairs_chosen_on_full_record;
            const mt = k => { const a = Math.abs(k); return a >= 1000 ? (a / 1000).toFixed(1) + ' million MT' : (Math.round(a) * 1000).toLocaleString('en-GB') + ' MT'; };
            const rows = [...pl.querySelectorAll('tbody tr')];
            const plume = sc.filter(e => e.enso_input.kind === 'iri_plume_september').length;
            // 2026-12-15 (owner: "el nino tabs need major improving", round 2): the replay fold is closed by default and its summary reads "direction right in N of M past winters".
            return !!fold && !fold.open && pl.querySelectorAll('svg.enso-rp-chart g[data-winter]').length === sc.length && fold.querySelector(':scope > summary').textContent.includes('direction right in ' + right + ' of ' + sc.length + ' past winters')
                && rows.length === sc.length && rows.filter(r => r.classList.contains('is-hit')).length === right
                && rows.every((r, i) => { const e = sc.slice().sort((a, b) => b.djf_year - a.djf_year)[i]; return r.textContent.includes(e.said.issued) && r.textContent.includes(mt(e.predicted_kt)) && r.textContent.includes(mt(e.actual_kt)) && r.textContent.includes(e.said.top3[0].pair.split('/')[0]); })
                && t.includes('Direction right in ' + right + ' of ' + sc.length + ' winters') && t.includes(mt(P.mae_kt) + ' against ' + mt(P.mae_yardstick_kt))
                && (P.mae_kt > P.mae_yardstick_kt) === /does not beat the yardstick/.test(t)
                && t.includes('direction right in ' + F.sign_right + ' of ' + F.winters) && t.includes('(' + plume + ' of ' + sc.length + ' winters)')
                && pl.querySelector('.enso-rp-zero-top')?.textContent === 'no effect' && pl.querySelectorAll('svg.enso-rp-chart g.is-miss').length === sc.filter(e => !e.sign_right).length
                && !!pl.querySelector('svg.enso-rp-chart desc') && [...pl.querySelectorAll('svg.enso-rp-chart g.is-miss .enso-rp-verdict')].every(n => /^(miss|false alarm)$/i.test(n.textContent.trim()))
                && [...pl.querySelectorAll('svg.enso-rp-chart g.is-hit .enso-rp-verdict')].every(n => /^hit$/i.test(n.textContent.trim()))
                && pl.querySelectorAll('svg.enso-rp-chart g[data-outcome="false-alarm"]').length === sc.filter(e => !e.sign_right && e.false_alarm).length
                && !pl.querySelector('svg.enso-rp-chart .enso-rp-miss-flag')
                && !pl.closest('.enso-fold-plate').querySelector('.enso-rp-second, .enso-pf-plate') && !/—/.test(pl.textContent);
        }"""))
        check("'What each number is' reads its statuses from _meta.maturity", page.evaluate("""async () => {
            const M = (await (await fetch('data/enso_model.json')).json())._meta.maturity;
            const rows = [...document.querySelectorAll('#tab-elnino .enso-evfold .enso-maturity tbody tr')];
            return rows.length === Object.keys(M).length && rows.every(r => { const [k, v] = r.dataset.maturity.split(':'); return M[k] === v && r.cells[1].textContent.trim().length > 0 && !/status not in the data/.test(r.textContent); });
        }"""))
        # 2026-10-01 consolidation: the retired distribution container is empty; hindcast now follows the joined answer directly.
        if tested:
            check("the replay plate sits in the open fold directly after the answer", page.evaluate("""() => {
                const pl = document.querySelector('.enso-rp-plate'), pn = document.getElementById('subview-ensoharvest');
                const kids = [...pn.children].map(c => c.id || c.className);
                // 2026-12-16 (owner: "barely changed in logic and design"; one named evidence fold per lens): the replay fold leads the Harvests evidence fold.
                const ev = document.getElementById('enso-evfold-ensoharvest');
                // 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): lead, crop table and change bars open the lens; in the fold the answer plate comes first, the replay after it.
                const hk = ev ? [...ev.children].map(c => c.id) : [];
                return !!pl && kids[0] === 'enso-lead-ensoharvest' && kids[1] === 'enso-hvbars' && kids[2] === 'enso-flags' && /enso-mapgrid/.test(kids[3]) && kids[4] === 'enso-whopays' /* 2026-12-26 (owner: declutter): the crops flagged now follow the bars */ && hk.indexOf('enso-outlook') === 1 && hk.indexOf('enso-hitlist') > 0 && hk.indexOf('enso-hindcast') > 1
                    && !document.querySelector('#enso-dist .enso-plate') && /is-modelled/.test(pl.className);
            }"""))
        # 2026-10-01 consolidation: forecast percentiles, extrapolation share and optional capped response live in the answer plate.
        if tested:
            check("Harvests answer prints distribution ranges, extrapolation share and any capped-response ticks", page.evaluate("""async () => {
                const D = (await (await fetch('data/enso_distribution.json')).json()).data;
                const O = (await (await fetch('data/enso_outlook.json')).json()).data;
                const plate = document.querySelector('.enso-hv-answer'); if (!plate) return false;
                const rows = [...plate.querySelectorAll('.enso-hv-row[data-k]')];
                // owner verdict 2026-12-14 (new crops): Malaysia palm p95 is -0.3, which the page prints as 0%; sign follows the rounded value.
                const n0 = v => { const a = Math.abs(v).toFixed(0); return (a === '0' ? '' : v > 0 ? '+' : '-') + a + '%'; };
                // owner verdict 2026-12-14 (new crops): the 5-8 bound is for grain rows; cash and tree crops sit in their own folded group.
                const grainN = rows.filter(r => !r.classList.contains('is-cash')).length;
                return grainN >= 5 && grainN <= 8 && rows.every(r => {
                    const p = D.pairs.find(q => q.key === r.dataset.k); if (!p) return false;
                    const o = O.rows_all.find(q => q.iso === p.iso && q.crop === p.crop), c = p.change_pct;
                    const cp = p.change_pct_capped != null ? p.change_pct_capped : o.change_pct_capped;
                    const capped = typeof cp === 'number' || cp && (typeof cp.p50 === 'number' || typeof cp.median === 'number');
                    const lab = r.querySelector('.enso-hv-track').getAttribute('aria-label');
                    return r.textContent.includes(n0(c.p50)) && lab.includes(n0(c.p05)) && lab.includes(n0(c.p95))
                        && (!!r.querySelector('.enso-hv-capped') === capped);
                }) && plate.textContent.includes(Math.round(D.target.prob_oni_above_record * 100) + '% of simulated winters exceed ONI +' + D.target.record_oni.toFixed(1))
                    && plate.textContent.includes('extrapolation: no fitted winter here') && plate.dataset.kind !== 'observed'
                    && !!plate.querySelector('details.enso-evidence-note') && !document.querySelector('#enso-dist .enso-plate');
            }"""))
        check("Distribution percentiles are ordered and the aggregate sits inside its pairs' range", page.evaluate("""async () => {
            const D = (await (await fetch('data/enso_distribution.json')).json()).data;
            const ord = c => ['p05','p10','p25','p50','p75','p90','p95'].every((k, i, a) => i === 0 || c[a[i - 1]] <= c[k]) && c.prob_fall >= 0 && c.prob_fall <= 1;
            const o = D.target.oni_draw;
            return D.pairs.length > 0 && D.pairs.every(p => ord(p.change_pct)) && Object.values(D.crops).every(c => ord(c.change_pct))
                && o.p05 <= o.p50 && o.p50 <= o.p95 && D.bridge.DJF.n > 60;
        }"""))
        page.evaluate("showTab('ensowater')")
        page.wait_for_selector('#subview-ensowater.active .enso-lane-board')
        page.evaluate("document.querySelector('.enso-lanes-other').open = true")
        page.locator('[data-open-lane="rhine"]').click()
        check("lane board opens the matching folded record",
              page.locator('#enso-lane-record-rhine details').get_attribute('open') is not None
              and page.locator('.enso-lanes-more').get_attribute('open') is not None)
        # 2026-09-22: three lanes lead, the rest sit in a "N more lanes" fold with
        # the same two-column table, so rows are counted across both tables.
        check("one two-column lane record retains every lane",
              page.locator('.enso-lanes-table tbody tr').count() == lane_count
              and page.locator('#enso-lane-story').count() == 0
              and page.locator('.enso-lanes-table').first.locator('th').count() == 2)
        page.evaluate("showTab('ensomoney')")
        page.wait_for_selector('#subview-ensomoney.active #enso-c-record', state='attached')
        # 2026-10-01 consolidation: trade loss, replacement and access are one five-row country summary; full detail stays folded.
        if tested:
            check("Market absorption answers for one selected country and crop with four labelled levels (need, usual suppliers on one need-scale bar, the crop's global headroom as a number from the file, confirmed deliverable not confirmed, with delivery checks from the loaded feeds) and a Prices link over three market columns, a five-column comparison table, the seven-column detail folded, and validated access lines", page.evaluate("""async () => {
                const R = (await (await fetch('data/enso_replacement.json')).json()).data;
                const T = (await (await fetch('data/ref/access_thresholds.json')).json()).data;
                const pl = document.querySelector('.enso-absorb-plate'); if (!pl) return false;
                const cmp = pl.querySelector('table.awb-table'), rows = cmp ? [...cmp.querySelectorAll('tbody tr')] : []; if (!cmp) return false;  // 2026-12-16 (owner: absorb block "as table/small chart per exposed importer"): one row per importer and crop
                const want = new Set(R.pairs.flatMap(p => p.buyers.map(b => b.iso)));
                const fold = pl.querySelector('details.pr2-calc');
                const detail = [...pl.querySelectorAll('.enso-absorb-detail tbody tr')];
                const groups = [...pl.querySelectorAll('.pr2-group-h')].map(x => x.textContent);
                const labels = [...pl.querySelectorAll('.pr2-ladder .pr2-label')].map(x => x.textContent);
                const bar = pl.querySelector('.pr2-absorb-track');
                return !!fold && !fold.open && cmp.querySelectorAll('thead th').length === 6 && rows.length >= want.size
                    && groups.join('|') === 'Physical absorption|Market and households'
                    && labels.join('|') === 'Price signal|Economic access|People in IPC Phase 3+'
                    && !!bar && !!bar.querySelector('.pr2-absorb-full') && !bar.querySelector('.pr2-head-mark') && /Potential import need under a scenario/i.test(pl.querySelector('.pr2-absorb').textContent)
                    && [...pl.querySelectorAll('.pr2-absorb .pr2-lvl > .pr2-label')].map(x => x.textContent).join('|') === 'Needed|Plausible through usual suppliers|Available globally, shared by every buyer|Confirmed deliverable'
                    && (() => { const crop = (pl.querySelector('#pr2-pay-select').value || '').split('|')[1], G = R.aggregate[crop].mid.open, g = pl.querySelector('.pr2-lvl.is-global');
                        const kt = v => v >= 1000 ? (v / 1000).toFixed(1) + ' million MT' : (Math.round(v) * 1000).toLocaleString('en-GB') + ' MT';
                        return !!g && g.querySelector('.pr2-figure').textContent === kt(G.headroom_total_kt) && g.textContent.includes(G.headroom_exporters + ' exporters') && g.textContent.includes(kt(G.headroom_left_kt) + ' left after all buyers in the scenario'); })()
                    && pl.querySelector('.pr2-lvl.is-confirmed .pr2-figure').textContent === 'not confirmed'
                    // 2026-12-16 (owner: one chain across the lenses): the plate now opens Shipping, so its pointer goes on to Prices. 2026-12-24: on Harvests now.
                    && !!pl.querySelector('.pr2-absorb [data-goto-lens="ensomoney"]') && !!pl.closest('#subview-ensoharvest')
                    && !/capacity ceiling|capacity exists/i.test(pl.textContent)
                    && !!pl.querySelector('.pr2-answer') && !!pl.querySelector('.pr2-verdict-line') && !!pl.querySelector('#pr2-pay-select')
                    && fold.querySelector('.enso-absorb-table') && detail.length >= want.size && detail.every(r => r.cells.length === 7 && /Usual suppliers/.test(r.cells[2].textContent) && /Drawn from global headroom/.test(r.cells[2].textContent))
                    && !pl.querySelector(':scope > .plate-body > .enso-absorb-table')
                    && (() => { const t = pl.querySelector('.pr2-lvl.is-confirmed').textContent;  // 2026-10-04: checks, not a blanket "not modelled"
                        return /Port of .+ dry bulk unloaded|No gateway port for .+ is monitored here/.test(t) && /Export measure in force|No export measure on/.test(t)
                            && (!R.freight_signal || /Grain freight, .+\/MT/.test(t)) && t.includes('Not in the loaded feeds: contracts and tenders'); })()
                    && (() => { const u = pl.querySelector('.pr2-lvl.is-usual').textContent; return /From .+ \\d|usual suppliers cannot step up|No usual supplier of/.test(u); })()
                    && pl.textContent.includes('Theoretical export headroom: a ceiling on what exporters could ship, not a confirmed route: landlocked access, ports, contracts, grain type (white vs yellow maize) and freight are not modelled.')
                    && pl.textContent.includes('line ' + T.lines.economic_access.line + ' · validated')
                    && pl.textContent.includes('line ' + T.lines.ipc_phase3plus_pct.line + '% · validated')
                    && pl.textContent.includes('The scenario does not imply a food crisis.') && /own shortfall/.test(cmp.textContent)
                    && rows.every(r => /^(thin|exposed|covered|n\\/a)$/.test(r.cells[5].textContent.trim()) && /^\\d+$|^n\\/a$/.test(r.cells[3].textContent.trim()) && /% of .+ need|^n\\/a/.test(r.cells[4].textContent))
                    && (fold.textContent.match(/Display band, not a validated threshold/g) || []).length === 2
                    && !document.querySelector('#enso-replace .enso-plate, .enso-access-plate');
            }"""))
        if tested:
            check("Who absorbs the loss keeps context unflagged and the line evidence folded", page.evaluate("""async () => {
                const T = (await (await fetch('data/ref/access_thresholds.json')).json()).data, pl = document.querySelector('.enso-absorb-plate');
                const fold = [...pl.querySelectorAll('details.enso-evidence-note')].find(d => /Where the lines come from/.test(d.querySelector('summary').textContent));
                return !!fold && !fold.open && fold.textContent.includes('AUC ' + T.price_shock_primary.economic_access.auc.toFixed(2))
                    && /Import dependence/.test(pl.textContent) && /Grain reserve/.test(pl.textContent)
                    && pl.querySelectorAll('.enso-absorb-table tbody tr .enso-acc-track u').length > 0;
            }"""))
        # 2026-09-30 replacement engine (data/enso_replacement.json, scripts/build_enso_replacement.py): the file's own
        # arithmetic is gated (conservation per buyer, no source past its headroom, no banned or short exporter used),
        # and the plate must print the file's numbers.
        if tested:
            check("replacement file: replaced + residual = need for every buyer, case and scope; no source above its headroom; no banned or fitted-short exporter used", page.evaluate("""async () => {
                const R = (await (await fetch('data/enso_replacement.json')).json()).data;
                const O = (await (await fetch('data/enso_outlook.json')).json()).data, X = (await (await fetch('data/trade_restrictions.json')).json()).data;
                const rx = c => c === 'corn' ? /maize|corn/i : new RegExp(c, 'i'), today = new Date().toISOString().slice(0, 10);
                let bad = [];
                const used = {};
                R.pairs.forEach(p => p.buyers.forEach(b => Object.keys(b.cases).forEach(k => ['usual', 'open'].forEach(sc => {
                    const c = b.cases[k][sc];
                    if (Math.abs(c.replaced_kt + c.residual_kt - b.need_kt) > 0.06 || c.residual_kt < -0.001) bad.push('conserve ' + p.iso + '>' + b.iso + ' ' + k + sc);
                    c.replaced.forEach(l => {
                        const q = p.crop + k + sc + l.from; used[q] = (used[q] || 0) + l.kt;
                        if (X.some(m => m.iso === l.from && /ban/i.test(m.measure) && rx(p.crop).test(m.commodity) && m.status !== 'historical' && (!m.ends_date || m.ends_date >= today))) bad.push('banned ' + l.from);
                        if (O.rows_all.some(r => r.iso === l.from && r.crop === p.crop && r.status === 'shown' && r.change_pct_record < 0)) bad.push('short ' + l.from);
                    });
                }))));
                R.exporters.forEach(e => Object.keys(e.cases).forEach(ck => {
                    const [k, sc] = ck.split('_'), u = used[e.crop + k + sc + e.iso] || 0;
                    if (u > e.cases[ck].headroom_kt + 0.5 * R.pairs.length) bad.push('headroom ' + e.iso + ' ' + ck);
                }));
                window.__replBad = bad;
                return R.pairs.length > 0 && bad.length === 0;
            }"""), str(page.evaluate("window.__replBad")))
        # 2026-10-01 consolidation: replacement cases are summaries in the market-absorption plate, not a second plate.
        if tested:
            check("Market absorption prints usual and global-capacity outcomes from the replacement file", page.evaluate("""async () => {
                const R = (await (await fetch('data/enso_replacement.json')).json()).data;
                const pl = document.querySelector('#enso-whopays .enso-absorb-plate'); if (!pl) return false;
                const txt = pl.textContent, open = Object.values(R.aggregate).reduce((n, c) => n + c.mid.open.residual_kt, 0);
                return pl.classList.contains('is-modelled') && txt.includes('Who runs short if the harvest fails') && txt.includes('Who absorbs the loss')
                    && txt.includes('Usual suppliers') && txt.includes('Global export headroom') && txt.includes('usual suppliers')
                    && (open >= 1 || txt.includes('nothing short')) && /export headroom/.test(txt)
                    && !document.querySelector('#enso-replace .enso-plate') && getComputedStyle(pl).borderTopLeftRadius === '0px';
            }"""))
        # 2026-09-24: past El Niños and world prices are one dot plot; food inflation by country is the
        # map and its ranked list only (the bar chart and 37-row table repeated it).
        # 2026-09-30 court verdict: the world-price event study, the published models and the other drivers are one fold,
        # "What history can and cannot say"; the incomparable 2026 FAO row is gone from the World Bank graphic.
        check("Prices shows past El Niño paths closed as the third reading step with the finding in its summary, and the dot plot in the closed Sources and method fold, without the 2026 FAO row, and food inflation once",
              page.locator('#enso-c-record .enso-event').count() == 7
              and page.locator('#enso-c-record .enso-pp-prev').count() == 7
              and page.locator('#enso-c-ffpi, #enso-c-rtfp, #enso-c-ffpilive, #enso-money-story').count() == 0
              and page.locator('#enso-pricewatch > details.pr2-past').count() == 1
              and page.locator('#enso-pricewatch > details.pr2-past').get_attribute('open') is not None  # 2026-10-01 owner: the past paths are the evidence behind the verdict, open
              and re.search(r'^Past El Niño price paths: median [+−-]\d+% after inflation in 2015-16, [+−-]\d+% in 2023-24; this year below the March level in \d+ of \d+ markets$', page.locator('#enso-pricewatch > details.pr2-past > summary').text_content()) is not None
              and page.locator('#enso-money > details.pr2-sources').count() == 1
              and page.locator('#enso-money > details.pr2-sources').get_attribute('open') is None
              and page.locator('#enso-money > details.pr2-sources .enso-pastprice-plate').count() == 1
              and page.locator('.enso-pp-nowrow').count() == 0
              and '2026 so far' not in page.locator('#enso-money').text_content())
        # 2026-09-30: the watch calendar is a compact dated trigger table: World price, now against a year earlier, next dated
        # trigger, exposed places; the ECB 16-month lag is one cited text line, not a shaded band.
        check("Which prices to watch is a dated trigger table with priced rows and the ECB lag as one line", page.evaluate("""async () => {
            const O = (await (await fetch('data/enso_outlook.json')).json()).data, R = (await (await fetch('data/trade_restrictions.json')).json()).data;
            const pl = document.querySelector('.enso-pricewatch-plate'); if (!pl) return false;
            const heads = [...pl.querySelectorAll('thead th')].map(e => e.textContent);
            const rows = [...pl.querySelectorAll('tbody tr')];
            const live = R.filter(r => r.status !== 'historical' && (r.ends_date || (r.next_step && r.next_step.date)));
            return JSON.stringify(heads) === JSON.stringify(['World price', 'Now, against a year earlier', 'Next dated trigger', 'Exposed places'])
                && rows.length >= 5 && rows.filter(r => /\\$[\\d,]+\\/MT/.test(r.cells[1].textContent)).length >= 5
                && pl.querySelectorAll('.enso-pw-d').length >= 3
                && live.every(r => pl.textContent.includes(r.country))
                && /ECB lag:.*16 months after onset.*Economic Bulletin 6\\/2023/.test(pl.textContent)
                && !pl.querySelector('.enso-pw-bar, .enso-pw-lag, .enso-pw-timeline');
        }"""))
        # 2026-10-01 code audit: the humanitarian record moves to Reported (that lens's checks own its presence); Prices no
        # longer renders it, and the estimates still fold into the past-price plate.
        check("Prices no longer carries the humanitarian record; the published models sit inside the past-price plate",
              page.locator('#subview-ensomoney .pr2-past-need').count() == 0
              and 'humanitarian need' not in page.locator('#subview-ensomoney').text_content().lower()
              and page.locator('.enso-pastprice-plate .enso-estimates-fold tr').count() >= 5)
        page.evaluate("showTab('ensolive')")
        check("reported humanitarian need is its own closed fold at the end of Reported, labelled reported, not attributed",
              page.evaluate("""() => {
                  const f = document.querySelector('#subview-ensolive #enso-live-pastneed > details.enso-rq-pastneed'); if (!f) return false;
                  const kids = [...document.querySelectorAll('#subview-ensolive > *')].filter(e => !e.classList.contains('enso-source-fold'));
                  return !f.open && !!f.closest('#enso-evfold-ensolive') && kids.length > 0  // 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): in People's evidence fold
                      && f.querySelectorAll('.pr2-past-need tr').length >= 5
                      && f.textContent.toLowerCase().includes('humanitarian')
                      && f.querySelector('summary').textContent === 'Past El Niño humanitarian need (reported, not attributed)';
              }"""))
        # 2026-10-01 (R4): below the map the lens follows the status queue: the pattern check, confirmed impacts, responses,
        # early signals, the reporting feed; the long country ledger is one closed fold after them.
        # 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): People answers who is hit now: confirmed
        # impacts and export decisions stay open; single-source signals, the press feed and the country ledger sit in its evidence fold.
        check("People keeps its event reports, early signals, feed and ledger in its evidence fold; export decisions stand on Prices",
              page.evaluate("""() => {
                  const kind = e => e.classList.contains('enso-threads-plate') ? 'confirmed'
                      : e.classList.contains('enso-policy-plate') ? 'response' : e.classList.contains('enso-rq-early-plate') ? 'early'
                      : e.classList.contains('enso-wire-plate') ? 'feed' : e.classList.contains('enso-rq-ledger-fold') ? 'ledger' : '?';
                  const order = document.querySelectorAll('#enso-live > *').length, ev = document.getElementById('enso-evfold-ensolive');
                  const more = ev ? [...ev.children].map(kind).filter(k => k !== '?') : [];
                  const led = document.querySelector('#subview-ensolive .enso-rq-ledger-fold');
                  return order === 0 && document.querySelector('#enso-exports .enso-policy-plate') && more.join('|') === 'confirmed|early|feed|ledger' && !ev.open && !led.open && !!led.querySelector('.enso-ledger-plate');
              }"""))
        check("Reported board distinguishes published stories and reported assessments",
              'Everything on this board is observed' not in page.locator('#enso-live').inner_text()
              and page.locator('#subview-ensolive .enso-wire-plate').get_attribute('data-kind') == 'published'
              and page.locator('#subview-ensolive figure[data-kind="reported"]').count() >= 1)
        # 2026-09-30 (eventsprices): event threads. Reports of one event are merged by rule into threads with two separate
        # measures, event confidence and El Nino attribution; the plate shows the file's top rows and its counts.
        check("Reported: event-thread plate lists the top threads with confidence, attribution and source chain, equal to the file", page.evaluate("""async () => {
            const T = (await (await fetch('data/enso_event_threads.json')).json()).data;
            const R = (await (await fetch('data/enso_recent_events.json')).json()).data.events;
            const plate = document.querySelector('#subview-ensolive .enso-threads-plate'); if (!plate) return false;
            // 2026-10-01 (R4): the threads follow the status queue in two plates: Confirmed impacts (every thread with two or more
            // independent publishers, open) and Early signals (material single-source threads, five open, the rest folded).
            const early = document.querySelector('#subview-ensolive .enso-rq-early-plate'); if (!early) return false;
            const hi = T.threads.filter(t => t.event_confidence.n_independent >= 2);
            // 2026-12-16 (owner, People: "full redesign incl. 'Confirmed impacts' ... with better visuals"): confirmed threads are dated
            // timeline rows (.p4-row); each still carries its thread id, title, independent-publisher count and attribution (bar class);
            // the thread totals moved into the plate's method fold. Early signals keep the old rows.
            const confRows = [...plate.querySelectorAll('.p4-row[data-thread]')];
            const rows = [...early.querySelectorAll('.plate-body .enso-th-row')], top = T.threads.filter(t => t.event_confidence.n_independent >= 2 || t.material);   // confirmed by independent publishers, plus material early signals
            const ATT = { attributed: 'Source names El Niño', pattern_consistent: 'Fits the usual pattern, cause not shown', not_assessed: 'Cause not checked' };
            const st = T.stats;
            return rows.length >= 1 && rows.every(r => {
                const t = top.find(x => x.id === r.dataset.thread); if (!t) return false; const c = t.event_confidence;
                return r.dataset.thread === t.id && r.querySelector('.enso-th-ev b').textContent === t.title.replace(/[\u2013\u2212]/g, '-')
                    && r.querySelector('.enso-th-conf').textContent.includes(c.n_independent + ' independent source')
                    && r.querySelector('.enso-th-att b').textContent === ATT[t.el_nino_attribution.status]
                    && r.querySelectorAll('.enso-th-chain a, .enso-th-chain span:not(.enso-th-arrow):not(.enso-th-more)').length >= 1;
            }) && confRows.length === hi.length && confRows.every(r => { const t = hi.find(x => x.id === r.dataset.thread); if (!t) return false;
                    const nm = r.querySelector('.p4-name b'), bar = r.querySelector('.p4-bar');
                    return !!nm && nm.getAttribute('title') === t.title.replace(/[\u2013\u2212]/g, '-') && !!bar && bar.classList.contains('p4-' + t.el_nino_attribution.status)
                        && r.textContent.includes(t.event_confidence.n_independent + ' source'); })
              && plate.textContent.includes(st.threads + ' threads, ' + st.threads_with_2_or_more_reports + ' with two or more reports.')
              && top.length === st.shown_by_default && top.length < st.threads
              && early.querySelectorAll('details.enso-th-rest:not(.enso-th-mat) .enso-th-row').length === st.threads - top.length
              && confRows.length + rows.length + early.querySelectorAll('details.enso-th-mat .enso-th-row').length === top.length
              && st.threads <= st.event_reports && st.event_reports <= st.raw_items
              && T.threads.every(t => t.el_nino_attribution.status !== 'attributed'
                    || R.some(e => e.id === t.el_nino_attribution.basis.id && e.enso_link === 'attributed'))   // the machine never attributes
              && T.threads.every(t => t.event_confidence.n_independent <= t.n_reports);
        }"""))
        # 2026-09-30 (evfix): silence is not resolution. Resolved needs positive evidence; stale is a per-hazard window.
        check("Reported: no thread is resolved without positive evidence; stale means silent past the hazard window; states add up", page.evaluate("""async () => {
            const T = (await (await fetch('data/enso_event_threads.json')).json()).data;
            const G = (await (await fetch('data/gdacs.json')).json()).data, R = (await (await fetch('data/enso_recent_events.json')).json()).data.events;
            const SD = T.rule.stale_days, st = T.stats.by_state;
            const gd = t => t.chain.filter(c => c.feed === 'gdacs').map(c => Object.values(G).find(v => v && v.url === c.url)).filter(Boolean);
            return T.threads.length === Object.values(st).reduce((a, b) => a + b, 0)
                && !('reported' in st) && ['new','active','confirmed','worsening','easing','stale','resolved'].every(k => k in st)
                && T.threads.every(t => {
                    const n = T.threads.length && t.days_silent, w = t.stale_after_days;
                    if (t.state === 'resolved') {
                        const ev = t.end_evidence; if (!ev) return false;
                        const gdacsOk = /^GDACS/.test(ev.what) && gd(t).some(v => v.is_current === false && v.to_date === ev.date);
                        const curOk = /curated/.test(ev.what) && R.some(e => e.ended && e.ended.date === ev.date && t.chain.some(c => c.url === (e.source || {}).url));
                        const headOk = /agency headline/.test(ev.what) && t.chain.some(c => c.url === ev.url && c.class === 'agency');
                        return gdacsOk || curOk || headOk;
                    }
                    if (t.state === 'stale') return n > w;
                    return n <= w && t.end_evidence == null;
                })
                && SD.drought >= 90 && SD.crop >= 90 && SD['flash flood'] <= 14 && SD['flash flood'] < SD.flood && SD.flood < SD.drought
                && T.threads.every(t => t.stale_after_days === (t.hazard === 'flood' && t.stale_after_days === SD['flash flood'] ? SD['flash flood'] : SD[t.hazard] || SD.other));
        }"""))
        check("Reported: threads plate keeps confidence and attribution separate and never calls an event an El Nino effect", page.evaluate("""() => {
            const plate = document.querySelector('#subview-ensolive .enso-threads-plate'); if (!plate) return false;
            const t = plate.textContent;
            return plate.querySelectorAll('.enso-th-conf').length === plate.querySelectorAll('.enso-th-att').length
                && /Two readings, kept apart/.test(t) && plate.querySelector('details.enso-evidence-note')
                && !/caused by El Ni|proves El Ni/i.test(t) && !/\u2014/.test(t);
        }"""))
        # Reported redesign (2026-09-23): decisions, regional concern, a country
        # ledger joined across feeds, then a deduplicated, food-first wire.
        check("Reported shows FEWS NET's regions, a country ledger and in-force measures with a countdown", page.evaluate("""async () => {
            const sit = (await (await fetch('data/enso_situation.json')).json()).data;
            const regions = [...document.querySelectorAll('#subview-ensolive .enso-region-table tbody tr')];
            const ledger = document.querySelectorAll('#subview-ensolive .enso-ledger tbody tr').length;
            const policy = document.querySelector('#subview-ensomoney .enso-policy-plate').textContent;
            return regions.length === sit.fewsnet.regions.length
                && regions.every((r, i) => r.textContent.includes(sit.fewsnet.regions[i].region) && r.textContent.includes(sit.fewsnet.regions[i].concern))
                && ledger >= 8 && (/\\d+ days?/.test(policy) || /No end date/.test(policy));   // a countdown while a measure with an end date is in force, else the no-end-date line
        }"""))
        check("the wire shows each story once and no raw HTML entities leak", page.evaluate("""() => {
            const t = [...document.querySelectorAll('#subview-ensolive .enso-wire-plate .enso-news-t')].map(a => a.textContent.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\\s+/g, ' ').trim().slice(0, 70));
            return t.length > 0 && new Set(t).size === t.length && !document.getElementById('enso-live').textContent.includes('&amp;');
        }"""))
        # 2026-09-24: press headlines and ReliefWeb reports are one stream; reports skip
        # monsoon/cyclone/earthquake sitreps and donor notices, and never repeat a wire story.
        check("humanitarian reports keep to El Niño, drought and food security",
              page.evaluate("""() => {
                  const r = [...document.querySelectorAll('#subview-ensolive .enso-wire-plate .is-report .enso-news-t')].map(a => a.textContent.toLowerCase());
                  return r.every(x => !/earthquake|monsoon|cyclone|charity/.test(x));
              }"""))

        # 2026-09-29 audit (Reported): the three plates follow the Ocean and Harvests grammar (one lede, at most three
        # bullets), the ledger has one small "note" marker per hotspot row instead of a fold per row, the note opens in
        # place, and no plate runs past ~820 px at 1440 wide.
        check("Reported plates carry one lede and at most three bullets, and stay under ~820 px",
              page.evaluate("""() => [...document.querySelectorAll('#enso-live > .enso-plate, #enso-evfold-ensolive > .enso-plate')].every(f =>
                  f.querySelectorAll(':scope > .plate-body > .enso-plate-lede').length === 1
                  && f.querySelectorAll(':scope > .plate-body > .enso-bullets > li').length <= 3
                  && f.getBoundingClientRect().height <= 830)"""))
        check("ledger hotspot notes are one marker per row, closed by default, and open in place",
              page.evaluate("""() => {
                  const led = document.querySelector('#subview-ensolive .enso-ledger-plate'); if (!led) return false;  // 2026-12-16 (coordinator: "guard every .click() so a missing control FAILS the check")
                  if (led.querySelector('details.enso-live-comment')) return false;
                  const b = led.querySelector('.enso-asap-btn'); if (!b) return false;
                  const n = document.getElementById(b.getAttribute('aria-controls'));
                  const closed = n.hidden && b.getAttribute('aria-expanded') === 'false';
                  b.click();
                  const open = !n.hidden && b.getAttribute('aria-expanded') === 'true' && n.textContent.trim().length > 20;
                  b.click();
                  return closed && open && n.hidden;
              }"""))

        print("\nstage H map interactions and ranked readings")
        # Capture the actual rebuilt Leaflet instance without adding a production test API.
        page.evaluate("""async () => {
            const create = L.map;
            L.map = function(host, options) {
                const map = create.call(this, host, options);
                if (host.id === 'enso-map') window._stageHMap = map;
                return map;
            };
            try { await ensoRetry(); } finally { L.map = create; }
        }""")
        check("Stage H map instance disables gesture and keyboard zoom but retains dragging", page.evaluate("""() => {
            const m = window._stageHMap;
            return ['scrollWheelZoom','doubleClickZoom','touchZoom','boxZoom','keyboard'].every(k =>
                m.options[k] === false && !m[k].enabled()) && m.dragging.enabled();
        }"""))
        page.locator('#enso-mapwrap [data-z="0"]').click()
        page.wait_for_timeout(500)
        initial_zoom = page.evaluate("_stageHMap.getZoom()")
        page.locator('#enso-mapwrap [data-z="1"]').click()
        page.wait_for_timeout(500)
        zoomed = page.evaluate("_stageHMap.getZoom()")
        page.locator('#enso-mapwrap [data-z="-1"]').click()
        page.wait_for_timeout(500)
        zoomed_out = page.evaluate("_stageHMap.getZoom()")
        page.locator('#enso-mapwrap [data-z="1"]').click()
        page.wait_for_timeout(500)
        page.locator('#enso-mapwrap [data-z="0"]').click()
        page.wait_for_timeout(500)
        check("Stage H plate buttons zoom in, zoom out and reset", zoomed == initial_zoom + 1
              and zoomed_out == initial_zoom and page.evaluate("_stageHMap.getZoom()") == initial_zoom)  # 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): reset returns to the fitted zoom, which follows the wider column (no rail gutter)
        # The controls sentence lives in the Ocean fold only (2026-09-22); the
        # other views carry a shorter "Map sources" fold.
        page.evaluate("showTab('elnino')")
        page.wait_for_selector('#subview-elnino.active .enso-subview-meta')
        check("Stage H fold explains button zoom and page scrolling",
              'so the page can scroll over it' in page.locator('#enso-legend details').text_content())
        page.locator('#enso-map').scroll_into_view_if_needed()
        pacific = page.evaluate("""() => {
            const m = window._stageHMap, box = m.getContainer().getBoundingClientRect();
            /* 2026-12-15: the redesigned Ocean view puts 150°W 34 px from the map's left edge at zoom 2; hover the
               central Pacific (120°W), still inside the Niño belt, so the probe is not on the edge strip. */
            const p = m.latLngToContainerPoint([0,-120]);
            return {x:box.left+p.x,y:box.top+p.y};
        }""")
        page.mouse.move(pacific['x'] + 20, pacific['y'] + 20)
        page.mouse.move(pacific['x'], pacific['y'], steps=4)
        check("Ocean sea-cell hover follows the cursor and shows an anomaly",
              page.locator('.enso-sst-readout').is_visible()
              and '°C' in page.locator('.enso-sst-readout').inner_text())
        land = page.evaluate("""() => {
            const m = window._stageHMap, box = m.getContainer().getBoundingClientRect();
            /* 2026-12-15 (owner brief: Ocean framed on the Pacific, 160°E to about 0°): central Africa left the frame, so
               the land probe is the Amazon (5°S, 60°W), inside the CPC rain grid. */
            const p = m.latLngToContainerPoint([-5,-60]); return {x:box.left+p.x,y:box.top+p.y};
        }""")
        page.mouse.move(land['x'],land['y'])
        # 2026-09-28 (owner: "it should show rain that there is this week"): over land the readout quotes the last
        # 30 days of rain when data/rain_anomaly.json has the cell, never a sea temperature. Later that day (owner:
        # "when hovering over a country you get both of the info"): it is the only hover on the sea layer, so it
        # names the country and no crop tooltip opens.
        ro_land = page.locator('.enso-sst-readout')
        check("over land the readout names the country and quotes rain, never a sea temperature, and no crop tooltip opens",
              ro_land.is_visible() and '°C' not in ro_land.inner_text() and len(ro_land.inner_text().split('\n')[0]) > 2
              and page.evaluate("() => ![...document.querySelectorAll('#enso-map .leaflet-tooltip')].some(t => /measured|coverage|log points/.test(t.textContent))"))
        page.mouse.move(1,1)
        check("SST readout hides on pointer leave", not page.locator('.enso-sst-readout').is_visible())
        # 2026-12-20 (owner: "the el nino sea temp block is broken"): on a fresh load of the Ocean lens the daily GIBS sea map must
        # be the drawn layer (a GIBS tile image decoded, not just requested), the four CPC boxes must read once under it, the
        # legend must not still describe the OISST map it replaced (the +-5 seven-day key and the "Time bar" key under a map with
        # no time bar) and the load must raise no console error. The legend was drawn before GIBS answered and never redrawn, so
        # this needs a cold load: clicking the Now stop on a warm page redraws the legend and hides the fault.
        _mp = browser.new_page(viewport={"width": 1440, "height": 1000})
        _merr: list[str] = []
        _mp.add_init_script("try { localStorage.setItem('foodshield_skip_intro', '1'); localStorage.setItem('foodshield_hint_shown', '1'); } catch (e) {}")
        _mp.on("pageerror", lambda e: _merr.append(str(e)))
        _mp.on("console", lambda m: _merr.append(m.text) if m.type == "error" and not any(k in m.text + str(m.location) for k in IGNORE) else None)
        _mp.goto(f"{base}/index.html?tab=elnino", wait_until="networkidle")
        _mp.evaluate("() => document.getElementById('enso-map').scrollIntoView({block:'center'})")
        try:
            _mp.wait_for_function(
                "() => window.FSEnsoSST && FSEnsoSST.active() && ([...document.querySelectorAll('#enso-map img.leaflet-tile')]"
                ".some(i => /gibs\\.earthdata\\.nasa\\.gov/.test(i.src) && i.complete && i.naturalWidth > 0)"
                " || !!document.querySelector('#enso-map canvas.leaflet-tile[data-src*=\"gibs.earthdata.nasa.gov\"][data-ok=\"1\"]'))", timeout=25000)
        except Exception:
            pass
        _mp.wait_for_timeout(800)
        _mur = _mp.evaluate("""() => {
            // The recoloured sea map draws canvas tiles (js/fs-enso-sst.js); the plain fallback keeps img tiles. Accept both.
            const imgs = [...document.querySelectorAll('#enso-map img.leaflet-tile')].filter(i => /gibs\\.earthdata\\.nasa\\.gov/.test(i.src));
            const cans = [...document.querySelectorAll('#enso-map canvas.leaflet-tile[data-src*="gibs.earthdata.nasa.gov"]')];
            const tiles = imgs.concat(cans);
            const leg = document.getElementById('enso-legend').textContent;
            return {active: !!(window.FSEnsoSST && FSEnsoSST.active()), tiles: tiles.length, ok: imgs.filter(i => i.complete && i.naturalWidth > 0).length + cans.filter(c => c.dataset.ok === '1').length,
                    boxes: document.querySelectorAll('#enso-weekly b').length, daily: /Sea temperature against normal as of /.test((document.getElementById('enso-mur-bar') || {}).textContent || ''),
                    oisstKey: /Sea-surface anomaly, °C, .* mean/.test(leg), timeBar: /Time bar: central Pacific/.test(leg)};
        }""")
        _mp.close()
        check("Ocean lens, cold load: GIBS sea tiles decode, the four boxes read once, the legend matches the daily map and the load raises no console error",
              _mur['active'] and _mur['ok'] > 0 and _mur['boxes'] == 4 and _mur['daily'] and not _mur['oisstKey'] and not _mur['timeBar'] and not _merr,
              f"{_mur}; errors: {'; '.join(_merr[:2])}")
        collapse = []
        for tab in ('elnino', 'ensowater', 'ensomoney', 'ensolive'):
            page.evaluate("tab => showTab(tab)", tab)
            page.wait_for_selector(f'#subview-{tab}.active .enso-subview-meta')
            # 2026-09-22: the "Scenario" toggle that expanded the modelled rungs on
            # observed lenses is gone; a control that paints nothing on the lens it
            # sits on was one of the parts the owner asked to take away. The rungs
            # live on Harvests only, and the deep link still lands there.
            collapse.append(not page.locator('#enso-scenario-rungs').is_visible()
                            and not page.locator('#enso-scenario-toggle').is_visible())
        page.evaluate("showTab('ensoharvest')")
        page.wait_for_selector('#subview-ensoharvest.active .enso-subview-meta')
        page.select_option('#enso-mode', 'impact')   # 2026-09-30: the scenario rungs belong to the ONI-scaled layers; the default 2027 outlook is fixed at one winter
        page.locator('.enso-all-layers').evaluate('e => e.open = true')
        page.locator('[data-native="enso-level"][data-value="-1.5"]').click()
        explicit = page.input_value('#enso-level') == '-1.5' and 'enso_level=-1.5' in page.url
        check("Stage H scenario is absent on observed lenses and lives on Harvests without losing deep links",
              all(collapse) and explicit and page.locator('#enso-scenario-rungs').is_visible()
              and not page.locator('#enso-scenario-toggle').is_visible()
              and page.input_value('#enso-level') == '-1.5')
        ranked = []
        for tab, feed in (('ensomoney', 'staple'), ('ensolive', 'reported')):
            page.evaluate("tab => showTab(tab)", tab)
            page.wait_for_selector('#enso-map-ranking button')
            # The price rail no longer ranks the twelve highest inflations in the
            # whole RTFP feed. The owner asked for "all countries of the el nino",
            # so it lists every country the published teleconnection layer names,
            # valued ones first in descending order, then those with no monitored
            # market, then the monitored countries outside the layer.
            valid = page.evaluate("""async feed => {
                if (feed === 'staple') {
                    // 2026-09-29: the Prices rail lists every staple series in the price outlook, largest rise since March
                    // first; the title counts series and countries; Zimbabwe, with no series before 2024, is named as such.
                    const P = (await (await fetch('data/enso_price_outlook.json')).json()).data;
                    const rows = P.rows.filter(r => r.aftermath && r.aftermath.now);
                    const btn = [...document.querySelectorAll('#enso-map-ranking button')];
                    // 2026-09-30: the rail is a table; its Now column carries the value
                    const vals = [...document.querySelectorAll('#enso-map-ranking tbody tr')].map(tr => parseFloat(tr.querySelector('.enso-pt-now').textContent.replace('−', '-')));
                    const title = document.querySelector('#enso-map-ranking .enso-legend-t').textContent;
                    const m = document.getElementById('enso-map').getBoundingClientRect();
                    const a = document.getElementById('enso-map-ranking').getBoundingClientRect();
                    const zwe = P.excluded.some(x => x.iso3 === 'ZWE' && /no El Niño on record/.test(x.reason));
                    return a.left >= m.right - 1 && btn.length === rows.length && vals.every((v, i) => !i || v <= vals[i - 1])
                        && title.includes(P.rows.length + ' staples, ' + new Set(P.rows.map(r => r.iso3)).size + ' countries')
                        && (!zwe || document.getElementById('enso-map-ranking').textContent.includes('Zimbabwe'));
                }
                if (feed === 'reported') {
                    // 2026-10-01 (R4): the Reported rail is a status queue, not a country ranking. Confirmed holds the open threads with
                    // two or more independent publishers, Early signal the open material single-source ones, each newest first, with
                    // the headline count equal to the rows and each row's title, source count and attribution word from the file;
                    // Response holds every country the Responses chip marks for the appeal and anticipatory action.
                    const T = (await (await fetch('data/enso_event_threads.json')).json()).data;
                    const sit = (await (await fetch('data/enso_situation.json')).json()).data;
                    const ATT = { attributed: 'Source names El Niño', pattern_consistent: 'Fits the usual pattern, cause not shown', not_assessed: 'Cause not checked' };
                    const open = T.threads.filter(t => t.state !== 'resolved' && t.state !== 'stale' && t.iso3.length);
                    const want = { confirmed: open.filter(t => t.event_confidence.n_independent >= 2), early: open.filter(t => t.event_confidence.n_independent < 2 && t.material) };
                    const sec = k => document.querySelector('#enso-map-ranking [data-rq="' + k + '"]');
                    const threadsOk = ['confirmed', 'early'].every(k => {
                        const s = sec(k); if (!s) return false;
                        const rows = [...s.querySelectorAll('.enso-rq-row')], found = rows.map(r => want[k].find(x => x.id === r.dataset.rqId));
                        return +s.querySelector('.enso-rq-h i').textContent === want[k].length && rows.length === want[k].length
                            && s.querySelectorAll(':scope > .enso-rq-list > li').length <= 5
                            && rows.every((r, i) => { const t = found[i]; return t && t.iso3.includes(r.dataset.mapCountry)
                                && r.querySelector('.enso-rq-what').textContent === t.title.replace(/[\u2013\u2212]/g, '-')
                                && r.querySelector('.enso-rq-n').textContent === String(t.event_confidence.n_independent)
                                && r.querySelector('.enso-rq-att').textContent === ATT[t.el_nino_attribution.status]; })
                            && found.every((t, i) => !i || t.last_dated_report <= found[i - 1].last_dated_report);
                    });
                    const rs = sec('response'), rrows = rs ? [...rs.querySelectorAll('.enso-rq-row')] : [];
                    const respIsos = [...(sit.fao_wfp_appeal || {}).priority_iso3 || [], ...((sit.wfp_projection || {}).aa_triggered || {}).iso3 || []];
                    const respOk = !!rs && +rs.querySelector('.enso-rq-h i').textContent === rrows.length
                        && respIsos.every(i => rrows.some(r => r.dataset.mapCountry === i))
                        && rrows.every(r => ['Source names El Niño', 'Cause not checked'].includes(r.querySelector('.enso-rq-att').textContent)
                            && (!/FAO and WFP joint/.test(r.querySelector('.enso-rq-what').textContent) || r.querySelector('.enso-rq-att').textContent === 'Source names El Niño'));
                    const m = document.getElementById('enso-map').getBoundingClientRect();
                    const a = document.getElementById('enso-map-ranking').getBoundingClientRect();
                    const title = document.querySelector('#enso-map-ranking .enso-legend-t').textContent;
                    return a.left >= m.right - 1 && threadsOk && respOk && title === 'Where each report stands'
                        && !/\u2014/.test(document.getElementById('enso-map-ranking').textContent);
                }
                const data = (await (await fetch('data/' + feed + '.json')).json()).data;
                const buttons = [...document.querySelectorAll('#enso-map-ranking button')];
                const isos = buttons.map(b => b.dataset.mapCountry);
                const m = document.getElementById('enso-map').getBoundingClientRect();
                const a = document.getElementById('enso-map-ranking').getBoundingClientRect();
                if (a.left < m.right - 1) return false;
                if (feed !== 'rtfp') {
                    const rows = isos.map(i => data[i]);
                    // 2026-09-26: the Reported rail lists hotspots in El Niño regions only, like its pins.
                    const regs = (await (await fetch('data/enso_regions.json')).json()).data.regions;
                    const teleSet = new Set(regs.flatMap(r => r.iso3 || []));
                    const expected = Object.entries(data).filter(([i, r]) => teleSet.has(i) && [1,2].includes(r.hotspot_code)).map(([, r]) => r);
                    const top = expected.map(r => r.hotspot_code).sort((x,y) => y-x);
                    return JSON.stringify(rows.map(r => r.hotspot_code)) === JSON.stringify(top)
                        && rows.every((r,i) => buttons[i].textContent.includes(
                            new Date(r.assessment_date).toLocaleDateString('en-US', {month:'long',year:'numeric',timeZone:'UTC'})));
                }
                const regions = (await (await fetch('data/enso_regions.json')).json()).data.regions;
                const tele = [...new Set(regions.flatMap(r => r.iso3 || []))];
                const valuedOf = i => Number.isFinite((data[i] || {}).food_inflation_pct);
                if (!tele.every(i => isos.includes(i))) return false;
                const outside = Object.keys(data).filter(i => valuedOf(i) && !tele.includes(i));
                if (!outside.every(i => isos.includes(i))) return false;
                const teleRows = isos.filter(i => tele.includes(i));
                const teleValued = teleRows.filter(valuedOf);
                if (teleRows.slice(0, teleValued.length).some(i => !valuedOf(i))) return false;
                const vals = teleValued.map(i => data[i].food_inflation_pct);
                if (vals.some((v,i) => i && v > vals[i-1])) return false;
                return isos.every((iso,i) => valuedOf(iso)
                    ? buttons[i].textContent.includes(data[iso].markets + ' markets')
                      && buttons[i].textContent.includes(((d) => { const m = String(d).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m[2] - 1] + ' ' + m[1] : d; })(data[iso].as_of))
                    // 2026-09-24: a country with no monitored market ranks by its official food CPI
                    // (FAOSTAT, same month a year earlier) or is named as having no value in either source.
                    : (buttons[i].textContent.includes('official food CPI')
                       || (buttons[i].closest('.enso-rank-missing') || {textContent: ''}).textContent.includes('No value in either source')));
            }""", feed)
            first = page.locator('#enso-map-ranking button').first
            iso = first.get_attribute('data-map-country')
            # Each lens fits its own view on open; read the zoom once that settles.
            page.wait_for_timeout(800)
            before_zoom = page.evaluate('_stageHMap.getZoom()')
            first.click()
            ranked.append(valid and page.locator(f'#subview-{tab}').evaluate("e => e.classList.contains('active')")
                          and page.input_value('#enso-country') == iso and first.get_attribute('aria-pressed') == 'true'
                          and page.evaluate('_stageHMap.getZoom()') == before_zoom)
        check("Stage H ranked lists retain values, dates, order and lens when selecting a country", all(ranked))
        # 2026-09-26: Reported draws the Disturbances events that fit El Niño's usual sign; the key counts countries drawn.
        check("Stage H Reported key counts the countries it draws", page.evaluate("""() => {
            let n = 0;
            _stageHMap.eachLayer(l => { if (l.options && l.options.ensoSource === 'event') n++; });
            const key = document.getElementById('enso-legend').textContent;
            const tag = document.getElementById('enso-maptag').textContent;
            const m = tag.match(/^(\d+) of (\d+) hazard reports/);
            return n > 0 && key.includes('Fitting is not attribution') && !!m && key.includes(m[2] + ' reports');
        }"""))
        page.set_viewport_size({'width':390,'height':844})
        stacked = []
        for tab in ('ensomoney','ensolive'):
            page.evaluate("tab => showTab(tab)", tab)
            stacked.append(page.evaluate("""() => document.getElementById('enso-map-ranking').getBoundingClientRect().top >=
                document.getElementById('enso-map').getBoundingClientRect().bottom - 1"""))
        check("Stage H both ranked lists stack below the map on phones", all(stacked))
        page.evaluate("showTab('ensowater')")
        # 2026-09-29 audit: only lanes (and their corridors) with a published ENSO link are drawn; 2026-09-30 court: on the El Niño side (the La Niña rivers are an optional layer).
        linked_corridors = page.evaluate("""async () => { const L = (await (await fetch('data/enso_lanes.json')).json()).data.lanes, C = (await (await fetch('data/enso_corridors.json')).json()).data.corridors;
            return C.filter(c => L.some(l => l.id === c.lane && l.phase === c.phase && l.phase === 'el_nino')).length; }""")
        linked_lanes = page.evaluate("async () => (await (await fetch('data/enso_lanes.json')).json()).data.lanes.filter(l => l.phase === 'el_nino').length")
        check("Stage H phones show no corridor chips and retain all routes in the fold",
              page.locator('.enso-corridor-chip').count() == 0
              and page.locator('path.enso-corridor').count() == linked_corridors
              and 'all corridors are listed here' in page.locator('#enso-legend details').text_content())
        page.set_viewport_size({'width':1440,'height':1000})
        page.locator('#enso-mapwrap [data-z="0"]').click()
        check("Stage H Panama is one corridor into a labelled Pacific stub: no world-spanning chord, no wrap across the map edge", page.evaluate("""() => {
            let found = false;
            _stageHMap.eachLayer(l => {
                if (l.options.className !== 'enso-corridor' || !l.getTooltip().getContent().includes('US Gulf grain to East Asia')) return;
                const arcs = l.getLatLngs();
                found = arcs.length === 1 && arcs[0].length > 2 && arcs[0].every((p,i) => !i || Math.abs(p.lng-arcs[0][i-1].lng) <= 180) && arcs[0].every(p => p.lng > -180 && p.lng < 180);
            });
            return found && [...document.querySelectorAll('.enso-stub-lab')].some(e => e.textContent === 'to Asia and the Pacific coast of South America');
        }"""))
        check("Stage H chokepoint callouts carry a ground halo, no border, two lines, and their tooltip pairs Outlook with Now", page.evaluate("""() => {
            const labels = [...document.querySelectorAll('.enso-choke-label')];
            return labels.length === LINKED && document.querySelectorAll('.enso-anno').length === 0 && labels.every(label => {
                const style = getComputedStyle(label);
                return style.borderTopWidth === '0px' && style.textShadow !== 'none' && label.querySelector('.enso-lc-h b') && label.children.length === 2
                    && (() => { const pin = label.closest('.enso-choke'); pin.focus(); const t = [...document.querySelectorAll('#enso-map .leaflet-tooltip')].map(e => e.textContent).join(' '); pin.blur(); return t.includes('Outlook') && t.includes('Now'); })();
            });
        }""".replace("LINKEDC", str(linked_corridors)).replace("LINKED", str(linked_lanes))))

        print("\nStage I shipping marks and measurements")
        # owner verdict 2026-12-14 (El Niño redesign, line grammar): dashes mean modelled, so a published corridor is a
        # thin double line (3 px stroke, undashed, with a 1 px dark core) instead of the 6 4 dash.
        check("Stage I corridor polylines are double lines and lane polylines remain solid", page.evaluate("""() => {
            const corridors = [], lanes = [];
            _stageHMap.eachLayer(l => {
                if (l.options.className === 'enso-corridor') corridors.push(l);
                if (l.options.className === 'enso-lane') lanes.push(l);
            });
            // The supplied lanes have no line geometry; Stage D exercises solid lane fixtures.
            return corridors.length === LINKEDC && corridors.every(l => !l.options.dashArray && l.options.weight === 3
                && !l.getElement().hasAttribute('stroke-dasharray') && l._core && _stageHMap.hasLayer(l._core))
                && lanes.every(l => !l.options.dashArray && !l.getElement().hasAttribute('stroke-dasharray'));
        }""".replace("LINKEDC", str(linked_corridors)).replace("LINKED", str(linked_lanes))))
        visible_key = page.locator('#enso-legend').text_content()  # 2026-09-27: meanings sit in the key's fold
        # The key used to show a solid-line swatch for "observed transits". No
        # lane in enso_lanes.json carries a geometry, so that line is never
        # drawn and the key described a mark the map does not have. The observed
        # mark is the diamond. 2026-09-29 (owner: no size-scaled circles on maps): the ring is gone.
        check("Stage I visible key distinguishes observed transits from published schematic corridors",
              'diamond: observed, measured at the chokepoint' in visible_key and 'Ring size' not in visible_key
              and 'thin double line: published schematic corridor through named ports' in visible_key)  # owner verdict 2026-12-14 (line grammar)
        # 2026-09-30: Shipping opens on the world view with the El Niño-side corridors drawn (no bands, no harvest story).
        check("Stage I Shipping opens on the world view: every El Niño lane on screen, the corridors drawn, no bands", page.evaluate("""() => {
            const box = document.getElementById('enso-map').getBoundingClientRect();
            /* owner verdict 2026-12-14: Suez and Bab el-Mandeb context pins (.enso-choke-ctx, no ENSO link) sit beside the linked lanes; count the linked ones, keep every pin on screen. */
            const all = [...document.querySelectorAll('.enso-choke')], pins = all.filter(p => !p.classList.contains('enso-choke-ctx'));
            return pins.length === LINKED && all.every(p => { const r = p.getBoundingClientRect(); return r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom; })
                && document.querySelectorAll('#enso-map path.enso-corridor').length > 0 && !document.querySelector('#enso-map path.enso-xtrade') && !document.querySelector('#enso-map path.enso-flow');
        }""".replace("LINKED", str(linked_lanes))))
        check("Stage I magnitude joins each lane to PortWatch and names missing values", page.evaluate("""async () => {
            const lanes = (await (await fetch('data/enso_lanes.json')).json()).data.lanes;
            const feed = await (await fetch('data/portwatch.json')).json();
            const rings = document.querySelectorAll('.enso-choke > i[data-yoy]');
            const key = document.getElementById('enso-legend').textContent;
            const date = s => new Date(s).toLocaleDateString('en-GB', {day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
            let measured = 0, missing = 0;
            return lanes.filter(ln => ln.phase === 'el_nino').every(ln => {
                const label = document.querySelector('.enso-choke-label[data-lane="' + ln.id + '"]');
                if (!label) return false;
                const pin = label.closest('.enso-choke'), ring = pin.querySelector('i[data-yoy]');
                const pw = feed.data[ln.portwatch_key], dry = pw && Number.isFinite(pw.yoy.dry_bulk_pct) && Number.isFinite(pw.transits_per_day.dry_bulk), pct = pw && pw.yoy && (dry ? pw.yoy.dry_bulk_pct : pw.yoy.total_pct);
                if (!pw || !Number.isFinite(pct) || !Number.isFinite(pw.transits_per_day.total)) {
                    missing++;
                    return !ring && !pin.querySelector('.enso-transit-ring') && pin.classList.contains('no-transit') && !label.textContent.includes('no transit data')
                        && key.includes('no PortWatch transit change available')
                        && key.includes(label.querySelector('.enso-lc-h b').textContent);
                }
                measured++;
                // 2026-09-29: the mark is a fixed-size diamond filled by the transit-change class, not a ring scaled by the change.
                const want = pct <= -25 ? '#b8452a' : pct <= -10 ? '#d9824a' : pct < -3 ? '#e2b27c' : pct <= 3 ? '#77797d' : pct < 10 ? '#a9c3da' : '#5f8fbf';
                const rgb = 'rgb(' + [1, 3, 5].map(i => parseInt(want.slice(i, i + 2), 16)).join(', ') + ')';
                const signed = (pct > 0 ? '+' : pct < 0 ? '-' : '') + Math.abs(pct).toFixed(1) + '%';
                return ring && Number(ring.dataset.yoy) === pct
                    && getComputedStyle(ring).backgroundColor === rgb && !pin.querySelector('.enso-transit-ring')
                    && label.querySelector('.enso-lc-r').textContent === (dry ? 'dry-bulk ships ' : 'ships ') + signed
                    && !pin.classList.contains('no-transit')
                    && key.includes(pw.window_days + '-day mean to ' + date(pw.latest_date))
                    && pin.getAttribute('aria-label').includes(pw.transits_per_day.total.toFixed(1) + ' transits/day');
            }) && measured === rings.length && measured > 0 && missing > 0
                && key.includes('per day against a year earlier, all vessels where dry bulk is missing, IMF PortWatch')
                && key.includes('collected ' + date(feed._meta.generated_at))
                && key.includes('Every diamond is the same size') && !key.includes('Ring area grows');
        }"""))
        # 2026-09-26: corridors are weighted by the lane's published ENSO link (tier 1 phase ink 2px, tier 2 1.25px, tier 3 grey 1px).
        # 2026-09-29 audit: only the corridors of lanes with a published ENSO link are drawn; 2026-09-30 court: constant width, weak link muted.

        check("Stage I routes of ENSO-linked lanes are focusable, weighted by ENSO link, with corridor names in tooltips", page.evaluate("""async () => {
            const lanes = (await (await fetch('data/enso_lanes.json')).json()).data.lanes;
            const feed = (await (await fetch('data/enso_corridors.json')).json()).data.corridors.filter(c => lanes.some(l => l.id === c.lane && l.phase === c.phase && l.phase === 'el_nino'));
            const lines = [...document.querySelectorAll('path.enso-corridor')];
            return lines.length === feed.length && !document.querySelector('.enso-corridor-chip') && feed.every(c => {
                const line = lines.find(e => e.dataset.corridor === c.id), ln = lanes.find(l => l.id === c.lane);
                const tier = ln.phase === 'none' ? 3 : ln.attribution === 'weak' ? 2 : 1;
                const ink = tier === 2 ? '#b39d8a' : {el_nino: '#e0673c', la_nina: '#5b9bd0'}[ln.phase];
                return line && line.tabIndex === 0 && line.getAttribute('aria-label').includes(c.name.replace(/[\u2013\u2212]/g, '-'))
                    && line.getAttribute('stroke') === ink
                    && Number(line.getAttribute('stroke-width')) === 3  /* owner verdict 2026-12-14 (line grammar): thin double line, 3 px with a 1 px core */
                    && Number(line.getAttribute('stroke-opacity')) === [0, .95, .8][tier]
                    && document.querySelector('#enso-legend details').textContent.includes(c.name.replace(/[\u2013\u2212]/g, '-'));
            });
        }"""))
        routes = page.locator('path.enso-corridor')
        focus_results = []
        for i in range(routes.count()):
            route = routes.nth(i)
            route.focus()
            focus_results.append(page.locator('.enso-corridor-tip').is_visible())
            route.evaluate('e => e.blur()')
            focus_results.append(page.locator('.enso-corridor-tip').count() == 0)
        check("Stage I route tooltips open on keyboard focus and close on blur", len(focus_results) == 2 * linked_corridors and all(focus_results))
        route = routes.first
        route.dispatch_event('mouseover')
        hovered = page.locator('.enso-corridor-tip').is_visible()
        route.dispatch_event('mouseout')
        check("Stage I hovering a route reveals its corridor name", hovered and page.locator('.enso-corridor-tip').count() == 0)
        # Rings are orange on lanes with a published ENSO link and blue-grey where
        # the change has other causes (2026-09-23), so a war ring is not read as El Niño.
        # 2026-09-27 (map research): the map opens on the change now; the driver inks are the El Niño link view.
        check("Stage I corridors have no destination triangles and chokepoint diamonds carry the driver ink", page.evaluate("""async () => {
            const lanes = (await (await fetch('data/enso_lanes.json')).json()).data.lanes;
            // 2026-09-29: the ring is gone (no size-scaled circles on maps); the diamond carries the phase ink and stays one size per tier.
            const phase = Object.fromEntries(lanes.map(l => [l.id, l.phase]));
            const marks = [...document.querySelectorAll('.enso-choke > i[data-yoy]')];
            return !document.querySelector('.enso-corridor-arrow') && !document.querySelector('.enso-transit-ring') && marks.length > 0 && marks.every(mark => {
                const id = mark.closest('.enso-choke').querySelector('.enso-choke-label').dataset.lane;
                const want = {el_nino: '#e0673c', la_nina: '#5b9bd0'}[phase[id]] || '#7b8491';
                return mark.style.getPropertyValue('--ink-phase') === want && mark.style.background !== ''
                    && ['13px', '11px', '8px'].includes(getComputedStyle(mark).width);
            });
        }"""))

        print("\nStage J chart and geometry gates")
        page.set_viewport_size({"width": 390, "height": 1000})
        page.evaluate("showTab('ensowater')")
        page.locator('#enso-mapwrap [data-z="0"]').click()
        page.wait_for_timeout(350)
        # 2026-09-30 phone pass: on a 390 px map the lane callouts collide, so they drop out; the marks stay and the lane cards under the map carry the words.
        check("Stage J at 390px the chokepoint callouts drop out of the map (one per lane, all hidden) and every lane keeps its mark", page.evaluate("""() => {
            const labels = [...document.querySelectorAll('.enso-choke-label')];
            return labels.length === LINKED && labels.every(e => getComputedStyle(e).display === 'none')
                && document.querySelectorAll('#enso-map .enso-choke').length >= LINKED && !!document.querySelector('.enso-lane-board');
        }""".replace("LINKEDC", str(linked_corridors)).replace("LINKED", str(linked_lanes))))
        check("Stage J Panama has dated advisories and no ordinal slot chart", page.evaluate("""() => !document.getElementById('enso-c-panama') && !!document.querySelector('.enso-pansince-plate .enso-pan-step')"""))
        page.set_viewport_size({"width": 1440, "height": 1000})
        page.locator('#enso-mapwrap [data-z="0"]').click()
        page.wait_for_timeout(350)
        check("Stage J default Amazon label clears graticule text", page.evaluate("""() => {
            const r = document.querySelector('.enso-choke-label[data-lane="amazon"]').getBoundingClientRect();
            const labs = [...document.querySelectorAll('.enso-grat-lab')];
            return labs.length > 0 && labs.every(e => {
                const g = e.getBoundingClientRect();
                return r.right <= g.left || r.left >= g.right || r.bottom <= g.top || r.top >= g.bottom;
            });
        }"""))
        page.evaluate("showTab('elnino')")
        page.wait_for_selector('.enso-analog-endlabels', state='visible')
        check("Stage J five visible analog connectors meet their label edges at 1440px", page.evaluate("""() => {
            const plot = document.querySelector('.enso-analog'), svg = plot.querySelector('svg');
            const lines = [...plot.querySelectorAll('.enso-analog-leaders line')];
            const labels = [...plot.querySelectorAll('.enso-analog-endlabels .enso-analog-lab')];
            return lines.length === 5 && lines.every((line,i) => {
                const pt = svg.createSVGPoint(); pt.x = line.x2.baseVal.value; pt.y = line.y2.baseVal.value;
                const p = pt.matrixTransform(svg.getScreenCTM()), r = labels[i].getBoundingClientRect();
                return line.getBoundingClientRect().width > 0 && r.width > 0
                    && Math.abs(p.x-r.left) < 1 && Math.abs(p.y-(r.top+r.height/2)) < 1;
            });
        }"""))
        page.locator('#enso-indices details').evaluate('e => e.open = true')
        check("Stage J indices use own thresholds and SOI is not the longest bar", page.evaluate("""() => {
            const row = key => document.querySelector('[data-index="'+key+'"]');
            const bar = key => row(key).querySelector('.enso-idx-bar');
            const width = key => parseFloat(bar(key).querySelector('span').style.width);
            return !bar('wk34') && row('wk34').textContent.includes('value only')
                && [['oni',.5],['roni',.5],['bom_rel',.8],['soi',-7]].every(([key,t]) =>
                    Number(bar(key).dataset.threshold) === t && bar(key).querySelectorAll('.enso-idx-tick').length === 2)
                && width('soi') < width('oni') && width('soi') < width('bom_rel');
        }"""))
        page.evaluate("showTab('ensoharvest')")
        # 2026-09-28: coverage follows the phase in view (La Niña reads coverage_la_nina, which after the
        # phase-specific refit is Pakistan maize alone), so read the ramp at the observed El Niño ONI.
        page.select_option('#enso-level', 'observed')
        page.select_option('#enso-mode', 'coverage')   # 2026-09-30: Coverage sits under All layers now (the row leads with the 2027 outlook)
        # paint() throttles a layer change behind a burst guard and a globe-wide
        # ripple, so reading fillColor in the same tick reads the previous layer.
        page.wait_for_selector('.enso-coverage-ramp')
        page.wait_for_timeout(1500)
        check("Stage J coverage shows three anchors and distinct USA and ZAF fills", page.evaluate("""() => {
            const ramp = document.querySelector('.enso-coverage-ramp'), fills = {};
            // The basemap does not always carry ISO_A3; the page falls back
            // through ADM0_A3, iso_a3 and id, so the check must too. More than
            // one layer can carry the same country's feature (the teleconnection
            // overlay holds unfilled copies), so keep the painted one rather
            // than whichever eachLayer happens to reach last.
            const isoOf = f => { const p = (f && f.properties) || {};
                return p.ISO_A3 || p.ADM0_A3 || p.iso_a3 || p.id || ''; };
            _stageHMap.eachLayer(layer => {
                const iso = isoOf(layer.feature);
                if ((iso === 'USA' || iso === 'ZAF') && layer.options.fillColor) fills[iso] = layer.options.fillColor;
            });
            return ramp && ramp.nextElementSibling.textContent === '0%50%100%'
                && fills.USA && fills.ZAF && fills.USA !== fills.ZAF;
        }"""))
        import json as _pjson
        _pout_year = _pjson.load(open(ROOT / 'data' / 'enso_price_outlook.json'))['data']['rows'][0]['aftermath']['now']['from'][:4]
        for width, height in ((1280, 800), (1440, 900)):
            page.set_viewport_size({'width': width, 'height': height})
            for tab, labels in (
                ('ensowater', ['Shipping', 'African ports']),  # 2026-12-25 design round: the lone 'No land layer' button chose nothing; it moved into All layers
                # 2026-09-29 round 2 (owner picked one map): the past sits on the chips, so the stage switch is gone; the
                # chips compare with one past El Niño, picked by a 2023-24 / 2015-16 switch.
                ('ensomoney', ['Staple prices', 'Grain imports', 'Since MarchWho paysYear on year', '2023-242015-16']),
                ('elnino', []),  # 2026-09-29 round 2 (owner: "remove Sea-surface"): one layer, no chip
                ('ensoharvest', ['2027 harvests', 'Crop warnings now', 'Satellite now'] if tested else ['Usual effect', 'Crop warnings now', 'Satellite now']),  # 2026-12-15 (owner: "overlay important satellite data"): NOAA VHI chip; source in its legend row
                ('ensolive', ['Hazards', 'Reported events'])):  # 2026-12-16 (coordinator: "8 layer chips ... default view: hazards plus confirmed only"; the rest in All layers)
                # was 2026-12-15:  # 2026-12-15: CHIRPS SPI chip, short label so the row fits one line at 1280
                page.evaluate('tab => showTab(tab)', tab)
                page.wait_for_timeout(150)
                # Zoom sits on the map (2026-09-23; search removed 2026-09-30 round 3), so the header is
                # title/source, one layer row and a caption: map within 110px.
                check(f"map instruments at {width}: {tab} has its lens chips, map within 110px of the plate head, zoom on the map, no search", page.evaluate("""expected => {
                    const row = document.querySelector('.enso-instrument-row');
                    const labels = [...row.children].filter(e => e.tagName !== 'DETAILS').map(e => e.textContent.trim());
                    const head = document.querySelector('#enso-mapwrap > .enso-plate-h').getBoundingClientRect();
                    const map = document.querySelector('#enso-map').getBoundingClientRect();
                    const search = document.querySelector('.enso-country-search');
                    const zb = [...document.querySelectorAll('#enso-map .enso-map-tools button')].map(b => b.querySelector('.sr-only')?.textContent.trim()), zoom = ['Zoom in', 'Zoom out', 'Reset'].every(t => zb.includes(t));
                    const tools = document.querySelector('#enso-map .enso-map-tools');
                    const t = tools && tools.getBoundingClientRect();
                    return JSON.stringify(labels) === JSON.stringify(expected)
                        && !row.querySelector('details').open && map.top - head.top <= 110
                        && !search && zoom && !!t && t.left >= map.left && t.right <= map.right && t.top >= map.top && t.bottom <= map.bottom;
                }""", labels))
                if tab == 'elnino':
                    # 2026-09-29 round 2 (owner: "remove Sea-surface. so its one straight line"): title, source and All layers on one line.
                    check(f"Ocean map head at {width}: title, source and All layers on one line", page.evaluate("""() => {
                        const t = document.querySelector('#enso-mapwrap > .enso-plate-h .enso-plate-t').getBoundingClientRect();
                        const sub = document.querySelector('#enso-mapwrap > .enso-plate-h .enso-plate-sub').getBoundingClientRect();
                        const s = document.querySelector('#enso-mapwrap .enso-all-layers > summary').getBoundingClientRect();
                        return t.height < 34 && sub.top < t.bottom && s.top < t.bottom && s.bottom > t.top && s.left > sub.right;
                    }"""))
            page.evaluate("showTab('ensomoney')")
            page.wait_for_timeout(150)
            # 2026-09-29: the default view shades the price-outlook countries by their real change since March, the larger
            # move where a country has two staples; other land stays neutral.
            check(f"Prices at {width}: El Niño countries shaded by their staple price class, one-line labels (or, if crowded, the 10% moves only)", page.evaluate("""async () => {
                const P = (await (await fetch('data/enso_price_outlook.json')).json()).data;
                const tele = new Set(P.rows.map(r => r.iso3)), seen = new Set();
                const lead = {}; P.rows.forEach(r => { const v = r.aftermath.now && r.aftermath.now.pct; if (typeof v === 'number' && (lead[r.iso3] == null || Math.abs(v) > Math.abs(lead[r.iso3]))) lead[r.iso3] = v; });
                // owner verdict 2026-12-14 (colour grammar): a symmetric diverging ramp, three equal steps each side of a grey ±3%.
                const cls = v => { const B = [-20, -10, -3, 3, 10, 20]; for (let i = 0; i < B.length; i++) if (v < B[i]) return i; return B.length; };
                let good = true;
                _stageHMap.eachLayer(l => {
                    const p = l.feature && l.feature.properties, iso = p && (p.ISO_A3 || p.ADM0_A3 || p.iso_a3 || p.id);
                    if (!iso) return;
                    if (tele.has(iso) && l.options.fillColor) { seen.add(iso); good = good && l.options.opacity >= .6 && l.options.weight >= .7
                        && l.options.fillColor === ['#2f5a88', '#5d8fbf', '#a9c6e3', '#8a8c90', '#e8b0a4', '#d8695a', '#a8322a'][cls(lead[iso])]; }
                });
                // 2026-09-27 (map research): a signed seven-class choropleth replaces the circles.
                const classes = ['#2f5a88', '#5d8fbf', '#a9c6e3', '#8a8c90', '#e8b0a4', '#d8695a', '#a8322a'];
                let shaded = 0, circles = 0; _stageHMap.eachLayer(l => { if (l.feature && classes.includes(l.options.fillColor)) shaded++; if (l instanceof L.CircleMarker && !l.feature && l.options.radius >= 4) circles++; });
                const pane = _stageHMap.getPane('ensoGraticule');
                // 2026-09-29 round 2: text labels became one chip per country (no size encoding); every country fits.
                // 2026-09-30 verdict: every country carries a one-line "name +x%" label; where 17 labels cannot fit without
                // covering one another, only the moves of 10% or more (five at most) are labelled and names wait for hover.
                const big = Object.values(lead).filter(v => Math.abs(v) >= 10).length, n = document.querySelectorAll('#enso-map .enso-pchip').length;
                // 2026-12-15 (owner: satellite ground): graticule pane 210 -> 385, above the now opaque sea raster, still under the fills.
                return good && seen.size === tele.size && shaded >= 10 && circles === 0 && pane.style.zIndex === '385'
                    && pane.querySelectorAll('.enso-grat-lab').length === 3
                    && (n === tele.size || n === Math.min(5, big));
            }"""))

        # 2026-09-29 audit, Prices, round 2 ("I prefer not to have circles on maps"; ?pmap default a). The same months
        # of 2023-24 and 2015-16 sit on each country's chip instead of behind a stage switch; "Who pays" is a second,
        # modelled view (dashed frame) that fills buyers by tonnes, with no circles; no price-model number anywhere.
        page.evaluate("showTab('ensomoney')"); page.wait_for_timeout(900)
        # 2026-09-29 round 2, final map (owner: "I like C but have main % be the price now … under what it was last el
        # nino … price should have the forecast"; "adjust price forward view to inflation and pressure that has nothing to
        # do with el nino"). Each chip: now; the picked past El Niño at this stage and at its peak; the El Niño-effect
        # replay (normal year, then with the effect) from effect_replay. Every number must equal the file's fields.
        page.evaluate("showTab('ensomoney')"); page.wait_for_timeout(900)
        _chip_js = """async ev => {
            const P = (await (await fetch('data/enso_price_outlook.json')).json()).data;
            const pct = v => Math.round(v) === 0 ? '0%' : (v > 0 ? '+' : '-') + Math.abs(v).toFixed(0) + '%';
            // 2026-12-16 (gate r11: the rebuilt outlook excludes ZAF and THA, "no current CPI-deflated monthly series", listed in its
            // excluded block): the labels are read for every country the file carries, not a fixed six.
            const NAME = {ZAF: 'South Africa', MOZ: 'Mozambique', ZMB: 'Zambia', THA: 'Thailand', HND: 'Honduras', MWI: 'Malawi', SWZ: 'eSwatini', LSO: 'Lesotho', NAM: 'Namibia',
                BWA: 'Botswana', MDG: 'Madagascar', GTM: 'Guatemala', ETH: 'Ethiopia', IDN: 'Indonesia', PHL: 'Philippines', IND: 'India', BRA: 'Brazil'};
            const lead = {};
            P.rows.forEach(r => { const v = r.aftermath.now && r.aftermath.now.pct; if (typeof v === 'number' && (!lead[r.iso3] || Math.abs(v) > Math.abs(lead[r.iso3].v))) lead[r.iso3] = {v, r}; });
            const chips = [...document.querySelectorAll('#enso-map .enso-pchip')];
            const nTo = {}; P.rows.forEach(r => { const m = r.aftermath.now && r.aftermath.now.to; if (m) nTo[m] = (nTo[m] || 0) + 1; });
            const common = Object.keys(nTo).sort((a, b) => nTo[b] - nTo[a] || (a < b ? 1 : -1))[0];
            const rail = document.getElementById('enso-map-ranking').textContent, bad = rail.includes(ev) ? [] : ['the table does not name ' + ev];
            // one-line label per country: name, then the change since March on a coloured block; nothing forward
            if (chips.length !== Object.keys(lead).length) bad.push(chips.length + ' labels for ' + Object.keys(lead).length + ' countries in the file');
            const excl = (P.excluded || []).map(x => x.iso3);
            for (const iso of Object.keys(NAME)) {
                if (!lead[iso]) { if (!excl.includes(iso)) bad.push(iso + ' missing from the file without an exclusion reason'); continue; }
                const q = lead[iso], chip = chips.find(c => c.textContent.startsWith(NAME[iso]));
                if (!chip) { if (chips.length === Object.keys(lead).length) bad.push(iso + ' has no label'); continue; }
                const main = chip.querySelector('.enso-pchip-v'), t = chip.textContent.replace(/\s+/g, ' ');
                if (!main || main.textContent !== pct(q.v)) bad.push(iso + ' main number');
                // 2026-12-24 (owner: map labels "still crowded"): one line only; the crop stands only where the country's staples moved in
                // opposite directions, the month only where the market is behind the month most markets reach,
                // and the last El Niño at the same stage is read in the table and the tooltip.
                if (chip.querySelector('.enso-pchip-p') || chip.getBoundingClientRect().height > 26) bad.push(iso + ' label is not one line');
                const to = q.r.aftermath.now.to, late = to < common, split = P.rows.some(x => x.iso3 === iso && x.aftermath.now && x.aftermath.now.pct * q.v < 0), mon = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+to.slice(5, 7) - 1];
                if (t.replace(NAME[iso], '').replace(pct(q.v), '').trim() !== [split ? q.r.commodity.split(' ')[0].toLowerCase() : '', late ? 'to ' + mon : ''].filter(Boolean).join(' ')) bad.push(iso + ' label says more than name, change and an older month: ' + t);
                if (/normal|with El Niño|replay|peak|by [A-Z][a-z]{2} \d{4}/.test(t)) bad.push(iso + ' carries a forward or replay number: ' + t);
            }
            return bad.length ? bad.join('; ') : true;
        }"""
        _r = page.evaluate(_chip_js, '2023-24')
        check("Prices labels: one line per country, name and change, the month only on an older market" + ('' if _r is True else f' ({_r})'), _r is True and page.evaluate("""() => {
            const tag = document.getElementById('enso-maptag').textContent;
            return !document.querySelector('[data-pstage]') && tag.startsWith('Observed, after inflation, Mar')
                && !/forecast:|replay/i.test(tag) && document.querySelectorAll('[data-pev]').length === 2
                && !!document.querySelector('.enso-fill-switch [data-pview="since"]');
        }"""))
        page.click('[data-pev="2015-16"]'); page.wait_for_timeout(1200)
        _r = page.evaluate(_chip_js, '2015-16')
        check("Prices 2015-16 switch: the table re-reads the same stage of 2015-16, the labels stay one line" + ('' if _r is True else f' ({_r})'), _r is True)
        page.click('[data-pev="2023-24"]'); page.wait_for_timeout(900)
        page.click('[data-pview="pays"]'); page.wait_for_timeout(900)
        check("Prices 'Who pays' view: buyers filled by tonnes from the outlook file, a chip each, no circles, modelled frame", page.evaluate("""async () => {
            const W = (await (await fetch('data/enso_outlook.json')).json()).data.who_pays;
            const isos = new Set(W.flatMap(c => (c.extra_import_kt ? [c.iso] : []).concat((c.buyers || []).map(b => b.iso))));
            const cols = ['#2c3f52', '#3f5f7d', '#6388ab', '#9dbfdc']; const filled = new Set(); let circles = 0;
            _stageHMap.eachLayer(l => { const p = l.feature && l.feature.properties, iso = p && (p.ISO_A3 || p.ADM0_A3);
                if (iso && isos.has(iso) && cols.includes(l.options.fillColor)) filled.add(iso);
                if (l instanceof L.CircleMarker && !l.feature && l.options.radius >= 4) circles++; });
            return filled.size === isos.size && circles === 0 && document.querySelectorAll('#enso-map .enso-pchip').length === isos.size
                && document.getElementById('enso-mapwrap').dataset.kind === 'modelled'
                && document.getElementById('enso-legend').textContent.includes('lost from its own harvest');
        }"""))
        page.click('[data-pview="since"]'); page.wait_for_timeout(600)
        # 2026-09-30 court verdict: no El Niño forward % anywhere on the lens. The retired replay traces, the hatched chip line,
        # the "normal year plus El Niño effect" estimate and the model-test line must not come back.
        check("no El Niño forward number or replay on Prices (map, rail, plates, hover)", page.evaluate("""async () => {
            const P = (await (await fetch('data/enso_price_outlook.json')).json()).data;
            const t = document.getElementById('subview-ensomoney').textContent + document.getElementById('enso-mapwrap').textContent;
            return P.rows.every(r => r.model == null) && !/replay|normal year plus|with El Niño [+−-]|Price model tested|est\\. [+−-]|±\\d+ pts/i.test(t)
                && !document.querySelector('.enso-pchip-f, .enso-pchip-bar, .enso-est-block, .enso-pa-miss, .is-est, #enso-pchip-hatch, #enso-pchip-key-h');
        }"""))
        # 2026-10-01 consolidation: verdict and market absorption lead, followed by the open historical price paths.
        check("Prices leads with verdict, market absorption and open historical price paths in that order", page.evaluate("""async tested => {
            // 2026-12-16 (owner: "barely changed in logic and design"; one named evidence fold per lens): Prices answers "did prices move" with the verdict; "who can supply the loss" moved to open Shipping (the
            // replace-or-move link), and the past price paths (still open) sit in the Prices evidence fold.
            // 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the lead header opens each lens and is skipped here.
            const order = [...document.querySelectorAll('#subview-ensomoney > *')].map(e => e.id || e.className).filter(i => i !== 'enso-mapgrid' && !/^enso-(lead|facts)-/.test(i));
            // 2026-12-16 round 4 (owner: lanes "restricted now ... which to watch" prominent, "keep the gatun lake model unfolded"): Shipping opens
            // lanes, then Gatún, then the absorb table; the absorb plate is still the first answer after the two water views.
            const shipFirst = [...document.querySelectorAll('#subview-ensowater > *')].map(e => e.id || e.className).filter(i => i !== 'enso-mapgrid' && !/^enso-(lead|facts)-/.test(i)).slice(0, 3).join('|');
            const plate = document.querySelector('.enso-whopays-plate .enso-plate-sub'), sub = plate ? plate.textContent : '';  // no plate while no harvest model passes its test
            const titles = [...document.querySelectorAll('#enso-priceanalog > figure .enso-plate-t, #enso-whopays > figure .enso-plate-t, #enso-pricewatch > figure .enso-plate-t, #enso-pricewatch > details.pr2-past figure .enso-plate-t')].map(x => x.textContent);
            return order.filter(i => !/enso-exports/.test(i)).slice(0, 2).join('|') === 'enso-priceanalog|enso-evfold-ensomoney' && !!document.querySelector('#subview-ensomoney > #enso-exports') && shipFirst === 'enso-lanes-open|enso-gatun-open|enso-evfold-ensowater' && [...document.querySelectorAll('#subview-ensoharvest > *')].map(e => e.id).filter(i => /hvbars|whopays|hitlist/.test(i)).join('|') === 'enso-hvbars|enso-whopays'  // 2026-12-24 court 2: who runs short follows the harvests  // 2026-12-24: the lake that sets the draft follows the lanes  // 2026-12-22 (coordinator round 2): the importer table moves up
                && !!plate === tested && document.querySelector('#enso-evfold-ensomoney > #enso-pricewatch')
                // 2026-12-16: Shipping comes before Prices in the page, so the absorb title now reads first in document order.
                && titles.join('|') === (plate ? 'Who runs short if the harvest fails|' : '') + 'Maize prices now against the last two El Niños|Is the shock in prices yet?|Maize prices in southern Africa through the last two El Niños, and now'
                && (!plate || sub.includes('FAOSTAT trade matrix') && sub.includes('FoodShield access scores')) && !document.querySelector('#enso-replace .enso-plate')
                && document.querySelector('#enso-pricewatch > details.pr2-past').open
                && [...document.querySelectorAll('#enso-priceanalog > details, #enso-pricewatch > details:not(.pr2-past), #enso-money > details, #enso-people > details')].every(d => !d.open);
        }""", tested))
        check("maize panels keep their own y-axes and carry the normal-season benchmark (median, dashed); replay lines and ± badges are gone", page.evaluate("""() => {
            const tops = [...document.querySelectorAll('.enso-pa-svg')].map(s => Math.max(...[...s.querySelectorAll('text.enso-hw-t')].map(t => +t.textContent).filter(Number.isFinite)));
            return tops.length >= 6 && new Set(tops).size >= 3
                && document.querySelectorAll('.enso-pa-svg .enso-season').length >= 6
                && !document.querySelector('.enso-pa-miss, .is-est, .enso-est-block');
        }"""))
        # 2026-09-30: the grey fan is the price-risk band, drawn only for a market whose band passed its test, from the data
        # file; the p50 line and the fan keep stable class names for the motion pass.
        check("maize panels: a grey fan and p50 line only where the price-risk band passed, equal to the risk file", page.evaluate("""async () => {
            const R = (await (await fetch('data/enso_price_risk.json')).json()).data;
            const A = (await (await fetch('data/enso_price_analogs.json')).json()).data;
            const cells = [...document.querySelectorAll('.enso-pa-cell')];
            let ok = true, fans = 0;
            for (const c of A.countries) {
                const e = R.series.find(x => x.iso3 === c.iso && x.staple === 'maize');
                const cell = cells.find(x => x.querySelector('h4').textContent.startsWith(({ZAF: 'South Africa', ZMB: 'Zambia', MWI: 'Malawi', MOZ: 'Mozambique', SWZ: 'eSwatini', LSO: 'Lesotho', NAM: 'Namibia', BWA: 'Botswana'})[c.iso]));
                if (!e || !cell) { ok = false; continue; }
                let reach = 0; for (const h of [3, 6, 12]) { if (!e.h[h].pass) break; reach = h; }   // the longest run of passing horizons from 3 months
                const has = !!cell.querySelector('.enso-fan .enso-fan-band') && !!cell.querySelector('.enso-fan .enso-fan-mid');
                if (reach > 0) { fans++; ok = ok && has && new RegExp(reach + '-month range').test(cell.querySelector('.is-band').textContent); }
                else ok = ok && !has && !cell.querySelector('.is-band');
            }
            return ok && (fans === 0 || document.querySelectorAll('.enso-pa-cell .enso-fan').length === fans);
        }"""))
        # 2026-10-01 terminology: this is a small-sample normal-season benchmark; FX/world controls appear only when retained.
        check("normal-season benchmark ledger: one row per series, range from the file, never labelled an El Nino effect", page.evaluate("""async () => {
            const C = (await (await fetch('data/enso_price_counterfactual.json')).json()).data;
            const sg = v => (Math.round(v) > 0 ? '+' : Math.round(v) < 0 ? '-' : '') + Math.abs(Math.round(v)) + '%';
            const plate = document.querySelector('.enso-pa-plate'), rows = [...plate.querySelectorAll('.enso-cf-row')];
            const cells = [...plate.querySelectorAll('.enso-pa-cell')];
            const sorted = C.rows.slice().sort((a, b) => b.placebo.unusual_score - a.placebo.unusual_score);   // 2026-09-30: ledger sorted by how unusual
            return C.rows.length >= 6 && rows.length === C.rows.length
                && sorted.every((r, i) => {
                    const t = rows[i].textContent, e = r.excess_pct;
                    return t.includes(sg(e.vs_fx_and_world)) && t.includes('(' + sg(e.range_fx_and_world[0]) + ' to ' + sg(e.range_fx_and_world[1]) + ')')
                        && t.includes(r.price_type) && rows[i].querySelector('svg.enso-cf-bar rect') && rows[i].textContent.includes(r.placebo.n + ' comparable non-El-Niño years');
                })
                && C.rows.every(r => cells.some(c => c.querySelector('h4').textContent.includes(r.price_type) && c.querySelector('.is-cf') && c.querySelector('.enso-season-band') && c.querySelector('.enso-season')))
                && /FoodShield tests seasonality, currency and world-price movements; adjustments are kept only where the historical relationship is supported\\./.test(plate.textContent)
                && !/caused by El Ni|El Ni.o effect is|because of El Ni/i.test(plate.textContent.replace(/not an El Ni.o effect/g, ''))
                && C.rows.every(r => r.regression.n_years === r.normal_years.n && r.normal_years.years.every(y => !C.excluded_years.includes(y)));
        }"""))

        # 2026-09-30 (evfix): percentile of the current excess among the placebo excesses, recomputed here from the file alone.
        check("benchmark percentile: recomputed from each row's own placebo values, shown with the small n, inside/outside stated", page.evaluate("""async () => {
            const C = (await (await fetch('data/enso_price_counterfactual.json')).json()).data;
            const ord = n => n + ((n % 100 >= 11 && n % 100 <= 13) ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th');
            const rows = [...document.querySelectorAll('.enso-pa-plate .enso-cf-row')];
            return C.rows.every(r => {
                const ex = r.excess_pct.vs_fx_and_world, y = Object.values(r.placebo.by_year), n = y.length;
                const pc = Math.round((y.filter(v => v < ex).length + 0.5 * y.filter(v => v === ex).length) / n * 100);
                const out = ex < Math.min(...y) || ex > Math.max(...y);
                const row = rows.find(x => x.textContent.includes(r.price_type) && x.textContent.includes((r.name || '').replace(/[\u2013\u2212]/g, '-')));
                return r.placebo.current_percentile === pc && r.placebo.current_outside_normal_spread === out && n === r.normal_years.n && n >= 3 && n <= 8
                    && rows.some(x => x.querySelector('.enso-cf-pct') && x.querySelector('.enso-cf-pct').textContent.includes(out ? 'outside the benchmark-year spread' : 'inside the benchmark-year spread')
                        && x.querySelector('.enso-cf-pct').textContent.includes(n + ' comparable non-El-Niño years')
                        && (out || x.querySelector('.enso-cf-pct').textContent.includes('higher than ' + y.filter(v => v < ex).length + ' of ' + n)));
            }) && C.rows.some(r => !r.placebo.current_outside_normal_spread);
        }"""))

        check("Prices plate 1 derives verdicts from the benchmark, keeps the two primary markets first, adds every non-thin market on one shared scale, keeps thin rows out of the strip, and the selected decomposition table closes arithmetically", page.evaluate("""async () => {
            const C = (await (await fetch('data/enso_price_counterfactual.json')).json()).data;
            const verdict = r => !r.placebo.current_outside_normal_spread ? 'Normal range'
                : r.excess_pct.vs_fx_and_world > r.placebo.max ? 'Unusually high' : 'Unusually low';
            const dir = r => { const d = Math.round(r.actual_index - 100); return d === 0 ? '→ unchanged since March' : (d > 0 ? '↑ ' : '↓ ') + Math.abs(d) + '% since March'; };
            const included = C.rows.filter(r => !r.normal_years.thin);
            const above = included.filter(r => r.excess_pct.vs_fx_and_world > r.placebo.max).length, head = (document.querySelector('.pr2-price-plate .pr2-headline') || {}).textContent || '';
            const hero = document.querySelector('.pr2-price-plate'), rowsEl = [...hero.querySelectorAll('.pr2-strip > .pr2-bench-row')];
            const za = rowsEl.find(b => b.dataset.priceCf === 'ZAF'), zm = rowsEl.find(b => b.dataset.priceCf === 'ZMB');
            const thinRows = C.rows.filter(r => r.normal_years.thin), thin = hero.querySelector('.pr2-thin');
            const selected = C.rows.find(r => r.iso === 'ZAF'), mv = selected.moves_since_base_pct, rg = selected.regression;
            const round1 = v => Math.round(v * 10) / 10, total = round1(selected.actual_index - 100), season = round1(selected.expected_index.seasonal - 100);
            const world = rg.used_world ? round1(rg.b_world_used * (mv.world_actual - mv.world_normal_median)) : 0;
            const fx = rg.used_fx ? round1(rg.b_fx_used * (mv.fx_actual - mv.fx_normal_median)) : 0, residual = round1(total - season - world - fx);
            const d = hero.querySelector('details.pr2-method .pr2-decomp-table'), txt = hero.textContent;
            const rows = d ? [...d.querySelectorAll('.pr2-decomp-row')] : [];
            return rowsEl.length === included.length && included.every(r => rowsEl.some(b => b.dataset.priceCf === r.iso && b.textContent.includes(verdict(r))))
                && rowsEl[0].dataset.priceCf === 'ZAF' && rowsEl[1].dataset.priceCf === 'ZMB'
                && !!hero.querySelector('.pr2-strip-legend') && !!hero.querySelector('.pr2-strip-scale') && /Other monitored markets/.test(txt) && /Falling prices after harvest are normal/.test(txt)
                && za.textContent.includes('South Africa') && za.textContent.includes('WHOLESALE') && za.textContent.includes('Normal range') && za.textContent.includes(Math.abs(selected.excess_pct.vs_fx_and_world).toFixed(1) + '% vs benchmark') && za.textContent.includes(dir(selected)) && za.textContent.includes('higher than ' + Object.values(selected.placebo.by_year).filter(v => v < selected.excess_pct.vs_fx_and_world).length + ' of ' + selected.placebo.n + ' normal years')
                && zm.textContent.includes('Zambia') && zm.textContent.includes('RETAIL') && zm.textContent.includes(verdict(C.rows.find(r => r.iso === 'ZMB'))) && zm.textContent.includes(dir(C.rows.find(r => r.iso === 'ZMB')))
                && !/PRICES FALLING|NOT YET UNUSUAL/.test(hero.textContent)
                && (above === 0 ? head.startsWith('No unusual price pressure in any of ' + included.length + ' markets with a normal-year benchmark') : above * 2 >= included.length ? head.startsWith('Broad unusual price pressure: ' + above + ' of ' + included.length) : head.startsWith('Unusual price pressure is visible in ' + above + ' of ' + included.length))
                && !/El Niño/.test(head)
                && (!thinRows.length || (!!thin && thinRows.every(r => thin.textContent.includes(r.normal_years.n + ' normal years')) && !thin.open))
                && (() => { const f = hero.querySelector('.pr2-fwd'); return !!f && f.querySelector('.pr2-label').textContent === 'Forward price forecast' && f.querySelector('.pr2-fwd-v').textContent === 'Not published'
                    && f.textContent.includes('No tested model meets FoodShield’s release standard for these markets.') && !!f.querySelector('details.pr2-fwd-why .pr2-release') && !f.querySelector('details.pr2-fwd-why').open; })()
                && !document.querySelector('.pr2-decomp-plate, .pr2-waterfall') && !hero.querySelector('details.pr2-method').open
                && !!d && txt.includes('Arithmetic decomposition, not causal attribution') && txt.includes('Local residual')
                && (rg.used_world && rg.used_fx || txt.includes('tested, not supported'))
                && round1(season + world + fx + residual) === total && rows.length === 3 + Number(rg.used_world) + Number(rg.used_fx)
                && +d.dataset.total === total;
        }"""))

        # 2026-09-30 court verdict: the rail is one ranked table (Now, the last El Niño at the same stage, the grey 12-month
        # range or "no reliable band", the next watch date); the notes under it carry the band's label, the ONI finding
        # (only while the file's verdict is "adds_nothing") and the forecast-log line with its first date.
        check("Prices rail: ranked table with grey 12-month range only where the band passed, plus label, ONI finding and log line", page.evaluate("""async () => {
            const P = (await (await fetch('data/enso_price_outlook.json')).json()).data, R = (await (await fetch('data/enso_price_risk.json')).json()).data;
            const L = (await (await fetch('data/enso_price_forecast_log.json')).json()).data;
            const pct = v => Math.round(v) === 0 ? '0%' : (v > 0 ? '+' : '-') + Math.abs(v).toFixed(0) + '%';
            const rail = document.getElementById('enso-map-ranking'), rows = [...rail.querySelectorAll('tbody tr')];
            // 2026-12-24: the eight largest moves stand open and the rest sit in a fold with the same head, so each table's head is held to the same five names.
            const headsOf = [...rail.querySelectorAll('thead')].map(h => [...h.querySelectorAll('th')].map(t => t.textContent)), heads = headsOf.every(h => h.join('|') === headsOf[0].join('|')) ? headsOf[0] : [];
            const want = P.rows.filter(r => r.aftermath.now && typeof r.aftermath.now.pct === 'number').sort((a, b) => b.aftermath.now.pct - a.aftermath.now.pct);
            let ok = heads.length === 5 && heads[1] === 'Now' && heads[2].startsWith('2023-24') && heads[3] === '12-month range' && heads[4] === 'Next watch' && rows.length === want.length;
            let bands = 0;
            want.forEach((r, i) => {
                const row = rows[i]; if (!row) { ok = false; return; }
                const e = R.series.find(x => x.key === r.iso3 + ':' + r.commodity), h = e && e.h['12'];
                const shown = h && h.pass && e.latest_month === r.latest.month;
                ok = ok && row.querySelector('button').dataset.mapCountry === r.iso3 && row.cells[1].textContent === pct(r.aftermath.now.pct)
                    && row.cells[2].textContent === (r.aftermath['2023-24'] ? pct(r.aftermath['2023-24'].pct) : 'none')
                    && (shown ? row.cells[3].textContent === pct(h.p10) + ' to ' + pct(h.p90) && !!row.cells[3].querySelector('.enso-pr-band')
                              : row.cells[3].textContent === 'no reliable band' && !row.cells[3].querySelector('svg'));
                bands += shown ? 1 : 0;
            });
            const notes = rail.querySelector('.enso-pt-notes').textContent, first = L.entries[0].run_date;
            const oni = R.oni_test.verdict === 'adds_nothing' ? notes.includes('Adding El Niño did not improve these ranges at 3-12 months (tested ' + R.spec.first_origin.slice(0, 4) + '-' + R.last_origin.slice(0, 4) + ').') : !notes.includes('did not improve');
            // 2026-12-16 (gate r11: PHL rice's band is read for 2026-11 while the outlook row ends 2026-08): a band counts only where the rail can show
            // it, the same month as the row, the rule each row is held to above.
            return ok && bands === R.series.filter(e => e.h['12'].pass && want.some(r => r.iso3 + ':' + r.commodity === e.key && r.latest.month === e.latest_month)).length
                && notes.includes('Price-risk band: seasonality and pull back toward the 3-year level, not an El Niño forecast.')
                && oni && notes.includes('Ranges first published ') && notes.includes(first.slice(0, 4)) && notes.includes(String(+first.slice(8, 10))) && notes.includes('checked against prices as months arrive');
        }"""))
        # 2026-12-20: a series whose FPMA fetch failed keeps its last good row, marked stale with no model numbers; the rail says
        # so on the row, prints "-" where it has no number, and a kept-last-good outlook is named once on the data line.
        check("Prices rail: every stale row shows 'last good reading <Mon YYYY>, fetch failed <date>' and no model number or band; a kept outlook says so once", page.evaluate("""async () => {
            const P = (await (await fetch('data/enso_price_outlook.json')).json()).data;
            const rows = P.rows.map(r => Object.assign({}, r)), z = rows.find(r => r.aftermath.now && typeof r.aftermath.now.pct === 'number');
            if (!z || !window.__ensoPoutRail) return false;
            Object.assign(z, { model: null, stale: { reason: 'FPMA price fetch failed: ConnectionResetError', as_of: '2026-11', since: '2026-12-20' } });
            z.aftermath = Object.assign({}, z.aftermath); delete z.aftermath['2023-24'];
            const box = document.createElement('div');
            box.innerHTML = window.__ensoPoutRail(rows, { generated_at: '2026-12-19T03:00:00+00:00', kept_last_good: { since: '2026-12-20T12:00:00+00:00', reason: 'GET https://fred.stlouisfed.org/graph/fredgraph.csv failed: 403' } });
            const tr = [...box.querySelectorAll('tbody tr')], st = tr.filter(t => t.querySelector('.enso-pr-stale'));
            const want = rows.filter(r => r.stale && r.aftermath.now && typeof r.aftermath.now.pct === 'number').length;
            const kept = [...box.querySelectorAll('.enso-pout-kept')].map(p => p.textContent);
            const clean = document.createElement('div'); clean.innerHTML = window.__ensoPoutRail(P.rows.filter(r => !r.stale), {});
            return st.length === want && want === 1 && st.every(t => t.querySelector('.enso-pr-stale').textContent === 'last good reading Nov 2026, fetch failed 20 Dec 2026'
                    && t.cells[2].textContent === '-' && t.cells[3].textContent === '-' && !t.querySelector('.enso-pr-band, svg'))
                && kept.length === 1 && kept[0] === 'Outlook kept from 19 Dec 2026: US CPI (FRED) refused the refresh since 20 Dec 2026.'
                && !clean.querySelector('.enso-pr-stale, .enso-pout-kept');
        }"""))
        # the status sentence leads the lens head, computed from the rows (southern African maize panel countries, biggest risers)
        check("Prices lens head opens with the status sentence from the data, then the world-price finding", page.evaluate("""async () => {
            const P = (await (await fetch('data/enso_price_outlook.json')).json()).data, A = (await (await fetch('data/enso_price_analogs.json')).json()).data;
            const lead = {}; P.rows.forEach(r => { const v = r.aftermath.now && r.aftermath.now.pct; if (typeof v === 'number' && (lead[r.iso3] == null || Math.abs(v) > Math.abs(lead[r.iso3]))) lead[r.iso3] = v; });
            const sa = A.countries.map(c => c.iso).filter(i => lead[i] != null), down = sa.filter(i => lead[i] <= -3).length, up = sa.filter(i => lead[i] >= 3).length;  // 2026-12-22 (coordinator round 2), data audit: the map's own 3% neutral class
            // 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the headline is the lens lead; the lede bullets moved into the fold's "In detail" section.
            const li = [...document.querySelectorAll('#enso-evdetail-ensomoney .enso-lens-lede > li')].map(x => x.textContent.replace(/\s+/g, ' '));
            const head = down * 2 > sa.length ? 'Staple prices are down in ' + down + ' of ' + sa.length + ' southern African countries since March' : up * 2 > sa.length ? 'Staple prices are up in ' + up + ' of ' + sa.length + ' southern African countries since March' : 'Staple prices are mixed in southern Africa since March';
            const E = (await (await fetch('data/enso_econ.json')).json()).data, pk = E.record.peaks, upk = pk.filter(q => q.prev6m > 0 && q.yoy > 0).length;
            // 2026-12-15 pass 3: the lens H2 now states the answer ("No El Niño price surge yet: x of y ... cost more than in March");
            // the first bullet keeps only what the heading does not say (the biggest risers elsewhere).
            const h2 = (document.querySelector('#enso-lead-ensomoney .enso-story-h') || {}).textContent || '';
            // 2026-12-22 (coordinator round 2): the headline names the largest rise too, so it cannot contradict its map.
            const now = P.rows.filter(r => r.aftermath.now && typeof r.aftermath.now.pct === 'number'), top = now.slice().sort((a, b) => b.aftermath.now.pct - a.aftermath.now.pct)[0];
            const kpi = ((document.querySelector('#enso-lead-ensomoney .enso-pts > li b') || {}).textContent || '').trim();
            // 2026-12-24: the headline is the finding; the largest rise stands in the line under it, so it still cannot contradict its map.
            const sub = ['lead', 'facts'].map(k => (document.getElementById('enso-' + k + '-ensomoney') || {}).textContent || '').join(' ');  // 2026-12-25 design round (owner: "think what should be first there"): the picture comes first, the figures behind the headline stand in their own block right under it
            // 2026-12-24: the headline also says when the last strong event's surge peaked, from the file's own median peak month.
            const Q = A.summary['2015-16'], pm = new Date(Date.UTC(+Q.peak_month.slice(0, 4), +Q.peak_month.slice(5, 7) - 1 + Q.median_peak_k, 1));
            const viaHead = h2 === 'No El Niño price surge in southern Africa yet. In 2015-16 it came later and peaked around ' + pm.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) && kpi === up + ' of ' + sa.length && (top.aftermath.now.pct < 10
                || (sub.includes('largest rise among the ' + now.length + ' staples tracked') && sub.includes('+' + Math.round(top.aftermath.now.pct) + '% since March') && sub.includes('not attributed to El Niño'))) && /^Biggest rises elsewhere:/.test(li[0] || '');
            // 2026-12-16 (gate r11: the rebuilt outlook has 5 of 7 southern African staples down, not mixed): the generic heading states the
            // no-surge finding, so the first bullet opens with the data's status sentence and does not repeat it.
            const viaGeneric = h2 === 'No El Niño price surge in staple prices yet' && (li[0] || '').startsWith(head) && !/price surge/.test(li[0] || '');
            return li.length === 2 && (viaHead || viaGeneric || (li[0].startsWith(head) && /(no El Niño price surge yet|median [+−-]?\d+% across \d+ countries)\.$/.test(li[0])))
                && li[1].includes(upk + ' of ' + pk.length + ' past El Niños') && !/2026 so far|FAO food index/.test(li[1]);
        }"""))

        # 2026-09-28: the El Niño month slider was removed at the owner's request (it mixed observed, estimated
        # and fitted values in one control); each lens keeps its dated plates instead.
        check("no month slider on the El Niño lenses", page.evaluate("() => !document.querySelector('[data-tl], #enso-tl')"))
        # 2026-09-28 (owner): the Ocean map can show the average December-February anomaly of past El Niño winters by
        # strength, from data/sst_composites.json. The strip, key and caption follow the slider; leaving Ocean resets it.
        page.evaluate("showTab('elnino')")
        # 2026-09-28 (owner: "a bar you can drag back n forth with months"): the time control is a scrubber under the
        # map; its Past zone opens the class average that matches CPC's forecast strength.
        page.wait_for_selector('#enso-scrub [data-sst-view="past"]')
        check("Ocean period switch keeps its pinned labels and asks the Now question separately", page.evaluate("""() => {
            const sw = document.querySelector('#enso-scrub .sst-mode-buttons'), q = document.querySelector('#enso-scrub .sst-mode-question');
            return sw.textContent === 'Past El NiñosNowOutlook' && q.textContent === 'What is happening?';
        }"""))
        # 2026-10-01: the Outlook state is visibly a forecast, asks its own question, and its source fold carries the rain-blend test.
        # 2026-12-16 (owner: Ocean "too much duplicate info"): the time bar and past-El Niño controls sit in the folded
        # #enso-sst-dock; open it before each click so a hidden control is never clicked blind.
        page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
        page.click('#enso-scrub [data-sst-view="outlook"]')
        page.wait_for_timeout(1500)
        check("Ocean Outlook state: FORECAST tag, dashed frame, its own question", page.evaluate("""() => {
            const tag = document.querySelector('#enso-mapwrap .enso-forecast-tag'), h = document.querySelector('#enso-mapwrap');
            return !!tag && !tag.hidden && tag.getBoundingClientRect().width > 0 && tag.textContent === 'Forecast'
                && document.querySelector('#enso-scrub .sst-mode-question').textContent === 'What is expected next?'
                && getComputedStyle(h).borderTopStyle === 'dashed' || h.classList.contains('is-modelled') || h.dataset.kind === 'modelled';
        }"""))
        check("Ocean outlook: the rain-blend test sentence and error figures come from data/enso_outlook_contest.json", page.evaluate("""async () => {
            const O = (await (await fetch('data/enso_outlook_contest.json')).json()).data;
            const sec = [...document.querySelectorAll('.enso-srcs .enso-src')].find(x => /Was the rain blend tested/.test(x.textContent)); if (!sec) return false;
            const t = sec.textContent.replace(/\\s+/g, ' '), f = m => m.rmse.toFixed(2), S = O.summary;
            return t.includes(O.verdict.reading.replace(/[\u2013\u2212]/g, '-')) && t.includes('hybrid ' + f(S.skilful_cells_only.hybrid) + ', NMME alone ' + f(S.skilful_cells_only.nmme) + ', regression alone ' + f(S.skilful_cells_only.regression) + ', climatology ' + f(S.skilful_cells_only.climatology))
                && t.includes('hybrid ' + f(S.all_cells.hybrid) + ', NMME alone ' + f(S.all_cells.nmme)) && t.includes(S.skilful_cells_only.cell_years.toLocaleString('en-US') + ' cell-years');
        }"""))
        page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
        page.click('#enso-scrub [data-sst-view="now"]')
        page.wait_for_timeout(700)
        page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
        page.click('#enso-scrub [data-sst-view="past"]')
        page.wait_for_timeout(700)
        check("the Ocean composite shows past very strong El Niño winters, sea and rain, from the composite file", page.evaluate("""async () => {
            const C = (await (await fetch('data/sst_composites.json')).json()).data, vs = C.classes.find(c => c.key === 'very_strong');
            const tag = document.getElementById('enso-maptag').textContent, key = document.getElementById('enso-legend').textContent;
            const strip = document.getElementById('enso-weekly').textContent, head = document.querySelector('#enso-mapwrap > .enso-plate-h').textContent;
            const cap = tag;  // 2026-09-28: the map description names the winters averaged
            return !!vs && tag.includes('not a forecast') && key.includes('average of ' + vs.n + ' past winters') && key.includes('Rain on land')
                && document.querySelector('#enso-scrub .sst-mode-question').textContent === 'What happened in comparable El Niños?'
                && vs.events.every(e => cap.includes(e.label)) && strip.includes('Very strong') && /very strong El Niños, Dec/.test(head)
                && !!document.querySelector('.enso-rain-canvas') && document.querySelectorAll('#enso-scrub .sc-win').length === C.classes.reduce((n, c) => n + c.events.length, 0)
                && document.querySelectorAll('#enso-scrub .sc-win.is-cls').length === vs.n;
        }"""))
        page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
        page.click('[data-sst-season="SON"]')
        page.wait_for_timeout(500)
        check("the Ocean composite season switch changes the maps and says so", page.evaluate("() => /Sep/.test(document.querySelector('#enso-mapwrap > .enso-plate-h').textContent) && /Sep/.test(document.getElementById('enso-weekly').textContent)"))
        # 2026-09-28 (owner: "past el nino should map historical el nino from data"): one observed winter on its own,
        # from data/sst_winters/<label>.json, named as observed; the outlook is a forecast with the dashed frame.
        page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
        page.click('[data-sst-season="DJF"]')
        page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
        page.click('[data-sst-win="2015-16"]')
        page.wait_for_function("() => /in the 2015-16 El Niño/.test(document.querySelector('#enso-mapwrap > .enso-plate-h').textContent)", timeout=15000)
        check("one past winter opens from its own observed file and says so", page.evaluate("""async () => {
            const W = (await (await fetch('data/sst_winters/2015-16.json')).json()).data, tag = document.getElementById('enso-maptag').textContent;
            const strip = document.getElementById('enso-weekly').textContent, n = W.box_means_c.DJF.nino34;
            return W.label === '2015-16' && !!W.maps.DJF && tag.includes('2015-16') && tag.includes('Observed, not a forecast')
                && strip.includes('Central Pacific ' + (n >= 0 ? '+' : '-') + Math.abs(n).toFixed(1))  // 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): boxes named by place, index in the tooltip
                && document.querySelector('[data-sst-win="2015-16"]').classList.contains('is-pick') && !!document.querySelector('.enso-rain-canvas');
        }"""))
        # 2026-09-28 (owner: "include where there were natural events"): the winter's sourced events are marked on the
        # map, one https source each; the time bar's thumb sits on the pressed view.
        check("a past winter marks its sourced natural events, and the time bar thumb sits on Past", page.evaluate("""async () => {
            const E = (await (await fetch('data/enso_past_events.json')).json()).data.events.filter(e => e.winter === '2015-16');
            const marks = [...document.querySelectorAll('#enso-map .enso-pev')].reduce((n, m) => n + (+(m.querySelector('[data-n]') || {dataset: {n: 1}}).dataset.n), 0), sc = document.getElementById('enso-scrub'), hd = sc.querySelector('.sc-handle');
            return E.length > 0 && marks === E.length && E.every(e => /^https:\\/\\//.test(e.source.url))
                && sc.dataset.v === 'past' && hd.getAttribute('aria-valuetext').startsWith('2015-16');
        }"""))
        # The scrubber drags and steps: from a past winter, the "2026" switch brings back this year's track; pull the knob
        # to the far right (the last outlook season), then Home from the keyboard lands on the first month shown.
        page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
        page.click('#enso-scrub .sc-mode[data-sst-view="now"]')
        page.wait_for_timeout(500)
        page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
        # 2026-12-16 (owner: Ocean "too much duplicate info"): the time bar now sits in the dock fold under the key, lower on the page;
        # bring it into the viewport so the mouse drag lands on it.
        page.locator('#enso-scrub .sc-track').scroll_into_view_if_needed()
        page.wait_for_timeout(300)
        box = page.locator('#enso-scrub .sc-track').bounding_box()
        knob = page.locator('#enso-scrub .sc-knob').bounding_box()
        page.mouse.move(knob['x'] + knob['width'] / 2, knob['y'] + knob['height'] / 2)
        page.mouse.down()
        page.mouse.move(box['x'] + box['width'] * .6, box['y'] + 40, steps=6)
        page.mouse.move(box['x'] + box['width'] - 2, box['y'] + 40, steps=6)
        page.mouse.up()
        page.wait_for_timeout(600)
        dragged = page.evaluate("() => document.getElementById('enso-scrub').dataset.v + '|' + (document.querySelector('#enso-scrub .is-ol.is-pick') || {getAttribute() { return ''; }}).getAttribute('data-sst-ol')")
        page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
        page.focus('#enso-scrub .sc-handle')
        page.keyboard.press('Home')
        page.wait_for_timeout(900)
        check("the time scrubber drags to the last outlook season and Home steps to the first month shown", page.evaluate("""d => {
            const hd = document.querySelector('#enso-scrub .sc-handle'), first = document.querySelector('#enso-scrub .sc-track [data-i="0"]');
            const last = [...document.querySelectorAll('#enso-scrub [data-sst-ol]')].pop();
            return d === 'outlook|' + last.dataset.sstOl && hd.getAttribute('aria-valuenow') === '0' && first.classList.contains('is-pick') && !!first.dataset.sstMon
                && /^Sea temperature (and rain )?against normal, \\w+ \\d{4}/.test(document.querySelector('#enso-mapwrap > .enso-plate-h').textContent);
        }""", dragged))
        if page.locator('#enso-scrub [data-sst-view="outlook"]').count():
            page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
            page.click('#enso-scrub [data-sst-view="outlook"]')
            page.wait_for_timeout(500)
            check("the outlook view is a labelled forecast in the modelled frame", page.evaluate("""async () => {
                const O = (await (await fetch('data/seasonal_outlook.json')).json()).data, head = document.querySelector('#enso-mapwrap > .enso-plate-h').textContent;
                const tag = document.getElementById('enso-maptag').textContent, strip = document.getElementById('enso-weekly').textContent;
                // 2026-09-28 (owner: "outlook should be 6 months"): six monthly NMME maps, lead 1 to 6.
                const list = O.months && O.months.length ? O.months : O.seasons;
                const wrap = document.getElementById('enso-mapwrap'), note = document.getElementById('enso-legend').textContent;
                return list.length === (O.months ? 6 : 3) && head.startsWith('Forecast sea temperature') && head.includes(list[0].label.replace(/[\u2013\u2212]/g, '-')) && tag.includes('A forecast, not observed') && strip.includes('forecast')
                    && wrap.classList.contains('is-modelled') && wrap.querySelector('.enso-forecast-tag').textContent === 'Forecast' && !wrap.querySelector('.enso-forecast-tag').hidden
                    && note.includes('Forecast colours use a weaker scale than observed colours; saturation is not comparable across Now and Outlook.')
                    && document.querySelector('#enso-scrub .sst-mode-question').textContent === 'What is expected next?'
                    && document.querySelectorAll('#enso-scrub [data-sst-ol]').length === list.length;
            }"""))
            # 2026-09-28, fifth pass (owner: "the drought/ rain overlay in the outlook seems to have failed ... use real
            # data real modelling ... the outlook adjusts to this live data"): the outlook paints the drought index of the
            # three months to each forecast month (NMME joined with the 1951-2020 El Niño fit, observed months carried in),
            # and every forecast month shows the official forecasts that name it.
            # 2026-09-29 (owner: "the outlook needs to have real predictions make sure to check them"): each month paints
            # its own forecast, scored in the key against the official forecasts it marks; observed months stay in the hover.
            check("the outlook paints each month's forecast, scores it against the official forecasts, and marks them", page.evaluate("""async () => {
                const O = (await (await fetch('data/seasonal_outlook.json')).json()).data, m = O.months[0], W = (O.rain_model || {}).windows || [];
                const key = document.getElementById('enso-legend').textContent, tag = document.getElementById('enso-maptag').textContent;
                const ev = await fetch('data/enso_outlook_events.json').then(r => r.ok ? r.json() : null).catch(() => null);
                const n = ev ? ev.data.events.filter(e => e.months.includes(m.key)).length : 0;
                const marks = [...document.querySelectorAll('#enso-map .enso-pev.is-now')].reduce((k, x) => k + (+(x.querySelector('[data-n]') || {dataset: {n: 1}}).dataset.n), 0);
                const col = document.querySelector('#enso-scrub [data-sst-ol="' + m.key + '"] .sc-c').textContent;
                return Array.isArray(m.maps.rain_spi) && m.maps.rain_spi.length === 7488 && Array.isArray(m.maps.rain_spi3) && !!document.querySelector('.enso-rain-canvas')
                    && /Rain on land, \\w+ \\d{4}: forecast/.test(key) && /Rain: the forecast for/.test(tag) && W.length === O.months.length && W[0].observed.length > 0
                    && (!ev || /official forecasts for these months: at their places it agrees on \\d+ month points, differs on \\d+/.test(key))
                    && marks === n && col === (n ? String(n) : '');
            }"""))
        page.evaluate("showTab('ensowater')")
        page.evaluate("showTab('elnino')")
        page.wait_for_selector('[data-sst-view="now"]')
        # Rain on land in this view only when the rain feed is loaded, and then the key names its window.
        check("leaving Ocean resets the map to now, rain on land only with a dated key", page.evaluate("""() => {
            const key = document.getElementById('enso-legend').textContent;
            return document.querySelector('[data-sst-view="now"]').getAttribute('aria-pressed') === 'true'
                && !!document.querySelector('.enso-rain-canvas') === /last (7|30) days/.test(key)
                && document.getElementById('enso-weekly').textContent.includes('CPC weekly');
        }"""))
        # 2026-09-28 (owner: "go back 6 months ... change based on 30 day and 7 day to show the movement"): the 2026 track
        # steps through the last complete months (OISST monthly means), the last 30 days and the last 7; sea and rain
        # switch window together, and the Now view marks only reported floods and droughts, never past-winter events.
        if page.locator('[data-sst-now="30"]').count():
            page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
            page.click('[data-sst-now="30"]')
            page.wait_for_timeout(500)
            check("the 30-day stop switches sea and rain to the last 30 days and says so in key, caption and strip", page.evaluate("""() =>
                /last 30 days/.test(document.getElementById('enso-legend').textContent) && /30-day mean/.test(document.getElementById('enso-maptag').textContent)
                && /last 30 days/.test(document.getElementById('enso-maptag').textContent) && /^Last 30 days/.test(document.getElementById('enso-weekly').textContent)
                && document.querySelector('#enso-scrub .sc-handle').getAttribute('aria-valuetext').startsWith('Last 30 days')
                && !document.querySelector('#enso-map .enso-pev:not(.is-now)')"""))
            page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
            page.click('[data-sst-now="7"]')
            page.wait_for_timeout(400)
            # 2026-09-28 (owner: "the 30 d should have its own headlines ... only add headlines that can be a result or
            # impact of el nino"): a stop marks only the checked headlines of its own window, and the count on the track
            # is the same number.
            # 2026-09-28, fifth pass (owner: "make sure teh 7 day automatically updates with new info"): the week also shows
            # marks picked by rule every six hours from the Reported feeds (data/enso_auto_events.json), never unlabelled.
            # 2026-12-16 (owner, Ocean: "too much duplicate info"; headlines become a count linking to People): the week's headline marks
            # start off on Ocean; the track still counts them, and ticking the marks box must draw exactly that many.
            page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; const t = document.getElementById('enso-tog-pev'); if (t && !t.checked) { t.checked = true; t.dispatchEvent(new Event('change', {bubbles: true})); } }")
            page.wait_for_timeout(900)
            check("the 7-day stop marks the checked El Niño headlines of its own week plus the wire's, and the track counts them", page.evaluate("""async () => {
                const E0 = (await (await fetch('data/enso_recent_events.json')).json()).data.events, w = (await (await fetch('data/rain_anomaly.json')).json()).data.week;
                const A = await fetch('data/enso_auto_events.json').then(r => r.ok ? r.json() : null).then(j => j ? j.data.events : []).catch(() => []);
                if (!A.every(e => e.checked === false && /^https:\\/\\//.test(e.source.url))) return false;
                const E = E0.concat(A), n = E.filter(e => e.date_start <= w.end && e.date_end >= w.start).length;
                const marks = [...document.querySelectorAll('#enso-map .enso-pev.is-now')].reduce((k, m) => k + (+(m.querySelector('[data-n]') || {dataset: {n: 1}}).dataset.n), 0), col = document.querySelector('#enso-scrub [data-sst-now="7"] .sc-c').textContent;
                return n > 0 && marks === n && col === String(n) && E0.every(e => ['attributed', 'consistent'].includes(e.enso_link) && /^https:\\/\\//.test(e.source.url));
            }"""))
        # 2026-09-28 (owner: "make wetter on 7 day and more drought be an overlay on 30 day"): the 7-day stop keeps the
        # 30-day picture as its base and stripes the week on top; the 30-day stop has no stripes. The Past El Niños
        # button sits at the left end of the 2026 track.
        check("the 7-day stop glazes the week over the 30-day picture, the 30-day stop does not, and Past El Niños sits left of the track", page.evaluate("""() => {
            const over = !!document.querySelector('#enso-map .enso-rain-over'), key = document.getElementById('enso-legend').textContent;
            const btn = document.querySelector('#enso-scrub .sc-end[data-sst-view="past"]'), track = document.querySelector('#enso-scrub .sc-track');
            return over && /last 30 days/.test(key) && /darker where the week adds/.test(key) && !!btn && btn.getBoundingClientRect().right <= track.getBoundingClientRect().left;
        }"""))
        page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
        page.click('[data-sst-now="30"]')
        page.wait_for_timeout(400)
        check("the 30-day stop has no week overlay", page.evaluate("() => !document.querySelector('#enso-map .enso-rain-over') && !/darker where the week adds/.test(document.getElementById('enso-legend').textContent)"))
        page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
        page.click('[data-sst-now="7"]')
        page.wait_for_timeout(400)
        mons = page.evaluate("() => [...document.querySelectorAll('#enso-scrub [data-sst-mon]')].map(b => b.getAttribute('data-sst-mon'))")
        check("the 2026 track carries six past months, then the last 30, 14 and 7 days, then the outlook", len(mons) == 6 and page.evaluate("""() => {
            const k = [...document.querySelectorAll('#enso-scrub .sc-track [data-i]')].map(b => b.dataset.sstMon ? 'm' : b.dataset.sstNow ? 'n' + b.dataset.sstNow : b.dataset.sstOl ? 'o' : '?').join('');
            return /^m{6}n30(n14)?n7o{6}$/.test(k);
        }"""))
        # 2026-09-29 (owner: "look back 14 days then 30 days not per week. so its last 7, 14, 30 thats the recent ones that
        # should auto update"): a rolling 14-day stop between 30 and 7 days, its sea and rain from the same newest day,
        # glazed over the 30-day picture, with its own headlines.
        if page.locator('[data-sst-now="14"]').count():
            page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
            page.click('[data-sst-now="14"]')
            page.wait_for_timeout(600)
            check("the 14-day stop paints the last 14 days of sea and rain over the 30-day picture, with its own headlines", page.evaluate("""async () => {
                const R = (await (await fetch('data/rain_anomaly.json')).json()).data, w = R.d14;
                const E = (await (await fetch('data/enso_recent_events.json')).json()).data.events.filter(e => e.date_start <= w.end && e.date_end >= w.start).length;
                const A = await fetch('data/enso_auto_events.json').then(r => r.ok ? r.json() : null).then(j => j ? j.data.events.filter(e => e.date_start <= w.end && e.date_end >= w.start).length : 0).catch(() => 0);
                const head = document.querySelector('#enso-mapwrap > .enso-plate-h').textContent, key = document.getElementById('enso-legend').textContent;
                const col = document.querySelector('#enso-scrub [data-sst-now="14"] .sc-c').textContent;
                return /Sea temperature over the last 14 days and rain over the last 30, against normal/.test(head)  // 2026-12-28: the rain under the glaze covers 30 days, so the title names both
                     && /^Last 14 days/.test(document.getElementById('enso-weekly').textContent)
                    && !!document.querySelector('#enso-map .enso-rain-over') && /darker where the 14 days add/.test(key) && /last 30 days/.test(key)
                    && w.end === R.week.end && col === ((E + A) ? String(E + A) : '') && document.querySelector('#enso-scrub .sc-handle').getAttribute('aria-valuetext').startsWith('Last 14 days');
            }"""))
            page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
            page.click('[data-sst-now="7"]')
            page.wait_for_timeout(400)
        if mons:
            page.click(f'[data-sst-mon="{mons[-1]}"]')
            page.wait_for_timeout(500)
            check("a month stop paints that month's observed sea mean and says which", page.evaluate("""m => {
                const [y, mo] = m.split('-'), name = ['January','February','March','April','May','June','July','August','September','October','November','December'][+mo - 1] + ' ' + y;
                // The month's own rain too (data/rain_months.json, CPC gauges + CHIRPS), and its checked El Niño headlines only.
                return document.querySelector('#enso-mapwrap > .enso-plate-h').textContent.includes('Sea temperature and rain against normal, ' + name)
                    && document.getElementById('enso-weekly').textContent.includes('OISST monthly mean') && !!document.querySelector('.enso-rain-canvas')
                    && new RegExp('last 30 days|' + name).test(document.getElementById('enso-legend').textContent)
                    && !document.querySelector('#enso-map .enso-pev:not(.is-now)');
            }""", mons[-1]))
            # 2026-09-28 (owner: "this prompt is on all of the last couple look backs"): hover a headline, then step the
            # scrubber with the keyboard: no tooltip may stay open on the next stops.
            marks = page.locator('#enso-map .enso-pev.is-now')
            if marks.count():
                box = marks.first.bounding_box()
                page.mouse.move(box['x'] + box['width'] / 2 - 6, box['y'] + box['height'] / 2 - 6)
                page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2, steps=3)
                page.wait_for_timeout(250)
                page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
                page.focus('#enso-scrub .sc-handle')
                page.keyboard.press('ArrowLeft')
                page.wait_for_timeout(400)
                page.keyboard.press('ArrowLeft')
                page.wait_for_timeout(400)
                check("stepping the scrubber leaves no headline tooltip open", page.evaluate("() => ![...document.querySelectorAll('#enso-map .leaflet-tooltip')].some(t => t.offsetParent && !t.classList.contains('enso-price-lbl'))"))
            page.evaluate("() => { const d = document.getElementById('enso-sst-dock'); if (d) d.open = true; }")
            page.click('#enso-scrub [data-sst-view="now"]')
            page.wait_for_timeout(400)

        print("\nTier 1: figures come from the feeds (court 2026-09-23)")
        src = (ROOT / "index.html").read_text()
        check("no hand-typed feed figures left in the page",
              not any(s in src for s in ("SOI −18.7", "up to 40 records", "a European drought among them")))
        # 2026-12-20 (owner: "on first page put satellite first, risk score second then early warning"; "take away sea
        # temperature part, fix live disturbances ... or add more about conflicts"; "the image on map for flood should be a
        # better visual"): structural checks on the Map views. Honesty stays: conflict marks are ACLED, flood water observed.
        _sat = (ROOT / "js" / "fs-satellite.js").read_text()
        _dm = (ROOT / "js" / "fs-dist-map.js").read_text()
        check("Map views: Satellite then Risk score; ?mode=warning opens All signals (owner 2026-12-22); Satellite is the default; ?mode=risk and ?country= keep Risk score",
              "b('satellite', 'Satellite') + b('risk', 'Risk and trade');" in _sat and "if (mode === 'warning') { mode = 'satellite'; opts = { layer: '', base: opts.base }; }" in _sat
              and "if (!mode) mode = p.get('country') ? 'risk' : 'satellite';" in _sat
              and "mode: S.mode === 'satellite' ? null : S.mode" in _sat)
        check("Risk score layers: Conflict and shocks (ACLED via HDX HAPI outlines, sourced shocks) with trade in its own row of views (2026-12-26); no Sea temperature row",
              "'Conflict and shocks'" in src and "row('mlToggleSST'" not in src and "row('mlToggleFlows'" not in src and "'risk', 'Trade at risk'" in (ROOT / "js" / "fs-risk-view.js").read_text()
              and "ACLED via HDX HAPI" in _dm and "fatalities_90d >= 100" in _dm and "Derived by written rules" in src)
        check("Satellite floods: water-blue footprint with no growing, no red squares, GDACS badge carries its start date",
              "[47, 140, 255]" in _sat and "var rr = [0, 0, 0]" in _sat and "r0 >= 235 && g0 <= 50" in _sat and "['rgb(250,30,36)', 'Flood water" not in _sat and "red squares" not in _sat and "fssat-fl-d" in _sat)
        # 2026-12-20 (owner: "dont you think switching from these maps should show other things like dots"): each Satellite
        # layer loads js/fs-sat-dots.js points from the published files; no dot without a reading, fixed size, Nino boxes drawn there.
        _dots = (ROOT / "js" / "fs-sat-dots.js").read_text()
        check("Satellite layers bring their own points: fs-sat-dots.js is loaded, fixed-size, draws the Nino boxes, no dot without a reading",
              '<script src="js/fs-sat-dots.js">' in src and "drawsNino: true" in _dots and "FSSatDots.drawsNino" in _sat
              and "if (!ok(r.lat) || !ok(r.lon) || !ok(p) || !ok(r.vhi)) return;" in _dots and "circleMarker" not in _dots and "L.circle(" not in _dots)
        check("Satellite defaults to All signals first, preserves explicit layers and leaves the layer URL empty",
              "setOverlay(opts.layer !== undefined ? opts.layer : (S.overlay || ''))" in _sat
              and _sat.index('>All signals</button>') < _sat.index('OVERLAY_ORDER.map')
              and "layer: S.mode === 'satellite' && S.overlay ? S.overlay : null" in _sat)
        check("All signals uses feed boxes, reuses report rectangles, and keeps only flagged fire badges",
              "ew.geo.bbox" in _dots and "[f.w, f.s, f.e, f.n]" in _dots
              and "report[l._fsId] = l" in _dots and "fillOpacity: 0.28" in _dots
              and "!(ORD[r.level] > 1)) return;" in _dots
              and "var fire = X.err.fires ? 0 : bFires().regions" in _dots and "regions: n[1] + n[2]" in _dots)
        check("All signals requires only crop data and counts current GDACS alerts through the shared loader",
              "none: ['crop']" in _dots and "FSSat.loadGdacs()" in _dots
              and "pl(X.floods.length, 'flood alert', 'flood alerts') + ' on ' + dm(X.m.gdacs.generated_at) + ' (GDACS).'" in _dots  # shorter note, 2026-12-25
              and "need.push(FSSat.loadGdacs()" in _dots
              and "sat_fires feed missing" in _dots and "Flood feed missing (GDACS), so no floods are shown" in _dots)
        page.evaluate("showTab('ensoharvest')")
        page.wait_for_selector('#subview-ensoharvest.active .enso-subview-meta')
        # 2026-10-01 consolidation: only forecast-distribution pairs are rows; coverage distinctions moved to the literature fold.
        check("the Harvests answer shows every forecast-distribution pair and no in-season row", page.evaluate("""async () => {
            const O = (await (await fetch('data/enso_outlook.json')).json()).data;
            const D = (await (await fetch('data/enso_distribution.json')).json()).data;
            const keys = [...document.querySelectorAll('.enso-hv-row[data-k]')].map(r => r.dataset.k);
            // 2026-12-15 (owner: "more crops"): exploratory rows moved to the weak-evidence fold; the table is Supported and Moderate only.
            const eligible = D.pairs.filter(p => { const r = O.rows_all.find(x => x.iso === p.iso && x.crop === p.crop); return !r.in_season && r.model_quality.tier !== 'exploratory'; });
            return keys.length === eligible.length && eligible.every(p => keys.includes(p.key))
                && eligible.every(p => { const r = O.rows_all.find(x => x.iso === p.iso && x.crop === p.crop); return r && r.q_nino < 0.10; });
        }"""))
        # 2026-12-15 (owner: "the harvest el nino tab needs to be highly better"): the distribution total sums exactly the
        # grain rows of the main table (no exploratory BRA rice, no in-season or cash rows); the lede prints it; the answer
        # opens the lens and the map follows the track-record fold.
        if tested:   # no plate and no total while no harvest model passes: the untested checks are at the top of the Harvests part
            tot = page.evaluate("""async () => {
            const D = (await (await fetch('data/enso_distribution.json')).json()).data;
            const grain = [...document.querySelectorAll('#enso-outlook .enso-hv-row[data-k]:not(.is-cash)')].map(r => r.dataset.k).sort().join(',');
            const pairs = D.total.pairs.slice().sort().join(',');
            const fk = v => { const a = Math.abs(v), g = v > 0 ? '+' : v < 0 ? '-' : ''; return g + (a >= 1000 ? (a / 1000).toFixed(1) + ' million MT' : (Math.round(a) * 1000).toLocaleString('en-GB') + ' MT'); };
            const lede = document.querySelector('.enso-outlook-plate .enso-ol-lede').textContent;
            const pn = document.getElementById('subview-ensoharvest'), kids = [...pn.children];
            // 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the answer plate sits first in the evidence fold.
            const order = document.getElementById('enso-outlook').parentElement.id === 'enso-evfold-ensoharvest';
            // 2026-12-15 pass 3 (owner: "add more crops ... link everything"): the crops-El-Niño-can-hit list sits between the answer's track record and the map.
            // 2026-12-16 (owner: "barely changed in logic and design"; one named evidence fold per lens): the crop table follows the answer directly (the track record moved into the evidence fold), then the map.
            const mapAfter = kids[0].id === 'enso-lead-ensoharvest' && kids[1].id === 'enso-hvbars' && kids[2].id === 'enso-flags' && kids[3] === pn.querySelector(':scope > .enso-mapgrid') && kids[4].id === 'enso-whopays' && !!document.querySelector('#enso-evfold-ensoharvest > #enso-hitlist') /* 2026-12-26 (owner: declutter): the bars, then the crops flagged now, then the map; the crop list is evidence */;
            return {ok: grain === pairs && lede.includes(fk(D.total.change_kt.p50)) && order && mapAfter, grain, pairs, order, mapAfter};
        }""")
            check("Harvests total sums only the main table's grain rows, printed in the answer lede; the change bars lead, the map follows, then the crop table", tot["ok"], str(tot))
        # 2026-12-15 (owner: "make sure the harvest part of el nino is improved with more crops and links to the satellite data"):
        # exploratory pairs sit in a closed weak-evidence fold with tier, q and n, never in the table; every table row with a
        # satellite area carries chips linking to /?tab=map&sat_q=<region id>; the map has the Sentinel-2 ground and its credit.
        weak = page.evaluate("""async () => {
            const O = (await (await fetch('data/enso_outlook.json')).json()).data;
            const V = (await (await fetch('data/sat_vegetation.json')).json()).data.regions;
            const fold = document.querySelector('#enso-outlook details.enso-hv-weak'); if (!fold || fold.open) return 'fold';
            const li = [...fold.querySelectorAll('li[data-w]')];
            const weakOk = li.length === O.weak_evidence.length && O.weak_evidence.every(w => w.tier === 'exploratory' && w.q_nino >= 0 && w.n_years > 0)
                && li.every(l => l.querySelector('.enso-mq.is-exploratory') && /q \d\.\d\d of \d+ · n \d+/.test(l.textContent));
            const rows = [...document.querySelectorAll('.enso-hv-row[data-k]')], keys = rows.map(r => r.dataset.k);
            const apart = O.weak_evidence.every(w => !keys.includes(w.iso + '/' + w.crop));
            const chipsOk = rows.every(r => { const [iso, crop] = r.dataset.k.split('/'); const has = Object.values(V).some(v => v.iso === iso && v.crop === crop);
                const a = r.querySelector('.enso-hv-sat a[data-ensosat]'); return has ? !!a && /^\/\?tab=map&sat_q=[a-z0-9-]+$/.test(a.getAttribute('href')) && !!V[a.dataset.ensosat] : !a; });
            const dashed = rows.every(r => !r.querySelector('.enso-hv-sat') || getComputedStyle(r.querySelector('.enso-hv-sat-mod')).borderTopStyle === 'dashed');
            const img = document.querySelector('#enso-map .leaflet-ensoImagery-pane img.leaflet-tile');
            const credit = document.getElementById('enso-img-credit');
            const ok = weakOk && apart && chipsOk && dashed && !!img && /s2cloudless-2024/.test(img.src) && !!credit
                && /Sentinel-2 cloudless 2024 by EOX/.test(credit.textContent) && /CC BY-NC-SA 4\.0/.test(credit.textContent);
            return ok ? true : JSON.stringify({weakOk, apart, chipsOk, dashed, img: !!img, credit: !!credit});
        }""")
        if tested:
            check("Harvests weak-evidence fold, satellite chips linking to the map report, Sentinel-2 ground with credit", weak is True, str(weak))
        check("published direction and coverage distinctions share one closed fold", page.evaluate("""() => {
            const fold = document.querySelector('#enso-pubfx > details.enso-pubfx-fold');
            return !!fold && !fold.open && fold.querySelector(':scope > summary').textContent.includes('Regions where published studies expect an effect, direction only')
                && /Not modelled/.test(fold.textContent) && /No detected relationship/.test(fold.textContent);
        }"""))
        # 2026-12-15 (owner: "be able to click like for example siera leonne -> cocoa production"): the country and crop
        # lookup lists every main-table and weak-evidence pair (O.drill), its country picker reaches every country, and the
        # deep link ?tab=elnino&sub=ensoharvest&h=ISO-crop opens that crop page with history, tier, harvest months and buyers.
        drill = page.evaluate("""async () => {
            const O = (await (await fetch('data/enso_outlook.json')).json()).data, D = O.drill || [];
            const main = O.rows_all.filter(r => r.status === 'shown' && r.model_quality.tier !== 'exploratory').map(r => r.iso + '/' + r.crop);
            const want = main.concat(O.weak_evidence.map(w => w.iso + '/' + w.crop)), have = D.map(d => d.iso + '/' + d.crop);
            const sel = [...document.querySelectorAll('#enso-hvdrill select[data-hvd="iso"] option')].map(o => o.value).filter(Boolean);
            const isos = [...new Set(D.map(d => d.iso))];
            const weakLabelled = D.filter(d => d.where === 'weak').every(d => d.tier === 'exploratory');
            const pick = D.find(d => d.where === 'weak' && d.crop === 'cocoa') || D.find(d => d.where === 'weak') || D[0];
            return {ok: want.every(k => have.includes(k)) && isos.every(i => sel.includes(i)) && sel.length === isos.length && weakLabelled,
                    key: pick ? pick.iso + '-' + pick.crop : null, weak: pick && pick.where === 'weak'};
        }""")
        p2 = page.context.browser.new_page()
        try:
            p2.set_viewport_size({"width": 1440, "height": 900})
            p2.goto(f"{base}/index.html?tab=elnino&sub=ensoharvest&h={drill['key']}", wait_until="networkidle")
            p2.wait_for_selector('#enso-hvdrill .enso-hvd-page', timeout=25_000)
            dl = p2.evaluate("""(key) => {
                const pg = document.querySelector('#enso-hvdrill .enso-hvd-page');
                return {key: pg.dataset.hv === key, active: !!document.querySelector('#subview-ensoharvest.active'),
                        line: !!pg.querySelector('svg .enso-hvd-line'), cal: pg.querySelectorAll('.enso-hvd-cal i.on').length > 0,
                        tag: (pg.querySelector('.enso-mq') || {}).textContent || '', buyers: /Who buys it/.test(pg.textContent),
                        url: new URLSearchParams(location.search).get('h') === key || location.search.includes('h=' + key)};
            }""", drill['key'])
        finally:
            p2.close()
        check("Harvests lookup reaches every listed pair and country; ?h=ISO-crop deep link opens its crop page, weak evidence labelled",
              drill["ok"] and all(dl[k] for k in ("key", "active", "line", "cal", "buyers", "url"))
              and (dl["tag"] == "weak evidence" if drill["weak"] else bool(dl["tag"])), str({**drill, **dl}))
        # 2026-09-24: the list uses the outlook's own predicate, an El Niño slope
        # that passes on its own (shared-IOD and La Niña-only pairs are out).
        # 2026-10-02: the country chooser under the answer plate is deleted; the old count-of-chips check is now an assertion that it is gone.
        # 2026-12-15: the owner asked for a country -> crop lookup; it lives in #enso-hvdrill with its own classes, so this check still holds.
        check("the harvest country list is gone from Harvests", page.locator('#enso-land-head, .enso-country-list, .enso-chip.enso-land-card').count() == 0)
        # 2026-10-01 consolidation audit: one short lede, three bullets, one visible range key, then folded evidence.
        audit = page.evaluate("""async () => {
            const O = (await (await fetch('data/enso_outlook.json')).json()).data;
            const shown = O.rows_all.filter(r => r.status === 'shown');
            const lede = document.querySelector('.enso-outlook-plate .enso-ol-lead > p.enso-ol-lede');
            const bullets = document.querySelectorAll('.enso-outlook-plate .enso-ol-lead > ul > li').length;
            const key = document.querySelector('.enso-outlook-plate .enso-hv-key');
            const cal = document.querySelector('#enso-calendar .enso-cal');
            const visible = () => [...cal.querySelectorAll('.cal-row:not(.cal-head)')].filter(r => r.firstElementChild.getBoundingClientRect().height > 0).length;
            // owner verdict 2026-12-14 (new crops): the short calendar lists the grain pairs; cash and tree crops wait behind "All pairs".
            const calRows = [...cal.querySelectorAll('.cal-row:not(.cal-head)')].filter(r => shown.some(o => o.crop_group !== 'cash_root' && o.iso === r.dataset.iso && o.crop === r.dataset.crop)).length;
            const shortRows = visible(), plateH = document.querySelector('#enso-calendar .enso-cal-plate').getBoundingClientRect().height;
            const btn = document.querySelector('#enso-calendar .enso-cal-all'); btn.click();
            const allRows = [...document.querySelectorAll('#enso-calendar .cal-row:not(.cal-head)')].filter(r => r.firstElementChild.getBoundingClientRect().height > 0).length;
            document.querySelector('#enso-calendar .enso-cal-all').click();
            return {lede: !!lede && lede.textContent.trim().split(/\s+/).length <= 35,
                    bullets: bullets > 0 && bullets <= 3, key: !!key && /median/.test(key.textContent) && /50% range/.test(key.textContent) && /90% range/.test(key.textContent),
                    noCoefPlate: [...document.querySelectorAll('#tab-elnino .enso-plate-t')].every(t => t.textContent !== 'Fitted crop responses')
                        && !document.getElementById('enso-harvest-fig') && !/Show per country/.test(document.getElementById('subview-ensoharvest').textContent),
                    calOpen: !document.querySelector('#enso-calendar details.enso-cal-fold') && shortRows === calRows && allRows === cal.querySelectorAll('.cal-row:not(.cal-head)').length && allRows > shortRows,
                    calH: Math.round(plateH)};
        }""")
        if tested:
            check("2027 plate: short lede, at most three bullets and one range key",
                  audit["lede"] and audit["bullets"] and audit["key"], str(audit))
        check("no per-country fold remains; the calendar is open with the outlook's pairs first",
              # 2026-12-15 (round 2 leftover: basis tag on the calendar): the "2027 change at ONI +2.5" tag adds one key line, so 520 -> 545.
              audit["noCoefPlate"] and audit["calOpen"] and audit["calH"] <= 545, str(audit))
        # The Reported tab figure is WFP's projection from enso_situation.json, not a static descriptor.
        _wfp_added = _pjson.load(open(ROOT / 'data' / 'enso_situation.json'))['data']['wfp_projection']['added_m']
        check("the Reported tab prints WFP's live projection",
              page.locator('#viewbtn-ensolive .ch-n').inner_text().strip().startswith(f'{_wfp_added} m'))  # 2026-12-16 rebuild (owner: "dont see concise changes in the el nino tabs yet with improvement etc and logic/ link"): the People step  # 2026-10-05: plus a short caption

        # 2026-09-30 court verdict: the price-risk file obeys its own frozen rule, and the forecast log is append-only and dated.
        _rk = _pjson.load(open(ROOT / 'data' / 'enso_price_risk.json'))['data']
        _lg = _pjson.load(open(ROOT / 'data' / 'enso_price_forecast_log.json'))['data']['entries']
        _bad = []
        for _e in _rk['series']:
            for _h, _x in _e['h'].items():
                if not _x['pass']:
                    continue
                _s, _w = _x['select'], _x['windows']
                _tot = sum(v['n'] for v in _w.values())
                _hit = sum(v['n'] * v['coverage'] for v in _w.values() if v['n'])
                if not (_s['n'] >= 36 and all(_s[f'model_{q}'] < _s[f'{b}_{q}'] for q in ('p10', 'p90') for b in ('uncond', 'calmonth'))
                        and 0.70 <= _s['coverage'] <= 0.90 and (_tot < 8 or _hit / _tot >= 0.70) and _x['p10'] <= _x['p50'] <= _x['p90']):
                    _bad.append(f"{_e['key']} h{_h}")
        _tails = {e['iso3']: e['dropped_tail'] for e in _rk['series'] if e['iso3'] in ('MDG', 'ETH')}
        _bra = [e for e in _rk['series'] if e['key'].startswith('BRA:Maize')][0]
        check("price-risk file: every shown band passed the early-fold rule, the log is dated, hashed and one entry per run date, MDG/ETH tails dropped, BRA gap flagged",
              not _bad and [e['run_date'] for e in _lg] == sorted({e['run_date'] for e in _lg}) and all(e['spec_hash'] for e in _lg)
              and _lg[0]['spec_hash'] == _rk['spec_hash'] and _lg[0]['run_date'] <= _rk['run_date']
              and all(len(v) == 3 for v in _tails.values()) and set(_tails) == {'MDG', 'ETH'} and (_bra['gap'] or {}).get('months', 0) >= 48
              and _rk['oni_test']['verdict'] in ('adds_nothing', 'improves'), str(_bad))
        # 2026-09-30 intelligence plumbing: server-side changes, ACP extraction, evidence cards.
        _ch = _pjson.load(open(ROOT / 'data' / 'enso_changes.json'))['data']
        _sn = _pjson.load(open(ROOT / 'data' / 'enso_snapshots.json'))['data']['snapshots']
        _cl = [c for w in _ch['windows'].values() for c in w['changes']]
        intel = page.evaluate("""() => { const I = window.__ensoIntel; if (!I) return null;
            const out = { chg: ['6h', '24h', '7d'].map(w => I.changesHTML(w)), x: I.acpExtracted(), xh: I.acpExtractedHTML(), cards: {} };
            for (const k of ['panama', 'nino_forecast', 'zimbabwe_maize', 'pattern_sa', 'food_access']) { const d = I.evidenceCardData(k);
                out.cards[k] = d && { rating: d.rating, n: d.checks.length, kinds: d.checks.map(c => c.k).join(','), html: I.evidenceCardHTML(k).length, dash: I.evidenceCardHTML(k).indexOf('\u2014') >= 0 }; }
            return out; }""")
        check("what changed: a server file with a written rank rule, snapshots in time order, every window says its baseline, no em dash",
              bool(intel) and _ch['rank_rule']['score'] and set(_ch['windows']) == {'6h', '24h', '7d'} and [x['t'] for x in _sn] == sorted({x['t'] for x in _sn})
              and all((w['status'] == 'ok') == bool(w['baseline_t']) for w in _ch['windows'].values())
              and all(abs(c['materiality'] * c['confidence'] * c['relevance'] - c['score']) < 0.002 and '\u2014' not in c['text'] for c in _cl)
              and all(len(h) > 20 for h in intel['chg']), str(intel and intel['chg'][0][:120]))
        _gx = _pjson.load(open(ROOT / 'data' / 'enso_gauges.json'))['data']['acp_advisories']['latest']
        _xf = (_gx.get('extracted') or {}).get('fields', {})
        _a36 = _gx['id'] != 'A-36-2026' or (_xf['draft_ft']['value'] == 49.0 and _xf['neopanamax_slots']['value'] == 10 and _xf['total_slots']['value'] == 33
                                            and _xf['first_booking_date']['value'] == '2026-10-15' and _xf['advisory_date']['value'] == '2026-09-28')
        # 2026-12-20: A-44-2026 had come back date-only (the news-item fallback puts feet first and gives no year); the parser
        # now reads both orders, so an advisory whose title is about the draft must yield a draft, and the page must show it.
        _a44 = _gx['id'] != 'A-44-2026' or (_xf['draft_ft']['value'] == 49.0 and _xf['draft_effective']['value'] == '2026-12-27')
        _draft_adv = 'draft' in _gx['title'].lower()
        _has_op = any(_xf.get(k, {}).get('value') is not None for k in ('draft_ft', 'neopanamax_slots', 'total_slots'))
        check("ACP advisory: the newest one is read into draft, slots and booking date with the source sentence; marked pending review; the curated live_2026 draft is untouched",
              _a36 and _a44 and (not _draft_adv or _xf.get('draft_ft', {}).get('value') is not None)
              and _gx['extracted']['status'] == 'automated extraction, pending review' and all(v['snippet'] for k, v in _xf.items() if v['value'] is not None)
              and bool(intel and intel['x'] and ('pending review' in intel['xh'] if _has_op else not intel['xh']) and intel['x']['curated_draft_ft'] == float(__import__('re').search(r'\((\d{2}(?:\.\d)?)\s*ft\)', next(l for l in _pjson.load(open(ROOT / 'data' / 'enso_lanes.json'))['data']['lanes'] if l['id'] == 'panama')['live_2026']['draft']).group(1))), str(intel and intel['xh'][:160]))
        check("evidence cards: five claims, each with the same seven checks and a High, Moderate or Low word from the written rule, no em dash",
              bool(intel) and set(intel['cards']) == {'panama', 'nino_forecast', 'zimbabwe_maize', 'pattern_sa', 'food_access'}
              and all(c and c['rating'] in ('High', 'Moderate', 'Low') and c['n'] == 7 and c['kinds'] == 'source,age,validation,coverage,fvo,attr,confirm' and not c['dash']
                      for c in intel['cards'].values()), str(intel and intel['cards']))
        check("no console errors", not errors, "; ".join(errors[:2]))
        browser.close()

    httpd.shutdown()
    print(f"\n{CHECKS - len(FAILURES)}/{CHECKS} passed")
    if FAILURES:
        print("failed: " + ", ".join(FAILURES))
    return 1 if FAILURES else 0


if __name__ == "__main__":
    raise SystemExit(main())
