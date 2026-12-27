"""
Build a source-health manifest for the frontend.

This manifest gives the UI a truthful view of which feeds are healthy, which are
manual/slow-moving, which are degraded, and which still need setup. It prevents
the app from treating "file exists" as equivalent to "source is healthy".
"""
from __future__ import annotations

import json
import re
import sys
from datetime import date, datetime
from pathlib import Path

import _schedule
from _common import DATA_DIR, write_json

TODAY = date.today()

SOURCES = [
    # v90 — "wfp_hungermap" retired: WFP put its food-consumption (FCS) and alert
    # layers behind a login (HTTP 401) and the public remainder was the IPC table
    # that "ipc" below already serves, so registering it counted one upstream twice.
    {
        "key": "wfp_country",
        "file": "wfp_country.json",
        # v79j — no longer a WFP mirror. WFP closed the HungerMap v2 tree to
        # anonymous clients, so this file is now derived from fx_rates.json +
        # worldbank_bulk.json. The key and filename are kept so the six existing
        # consumers stay untouched; the label is what readers actually see.
        "label": "Per-country FX shock + child nutrition (derived)",
        "cadence": "6h derived",
        "mode": "live",
    },
    {
        "key": "ipc",
        "file": "ipc.json",
        "label": "IPC via HungerMap mirror",
        "cadence": "daily",
        "mode": "live",
    },
    {
        "key": "worldbank_wdi",
        "file": "worldbank_wdi.json",
        "label": "World Bank WDI",
        "cadence": "daily fetch / annual upstream",
        "mode": "reference",
    },
    {
        "key": "worldbank_pink_sheet",
        "file": "worldbank_pink_sheet.json",
        "label": "World Bank Pink Sheet",
        "cadence": "daily fetch / monthly upstream",
        "mode": "market",
    },
    {
        "key": "fao_ffpi",
        "file": "fao_ffpi.json",
        "label": "FAO Food Price Index",
        "cadence": "daily fetch / monthly upstream",
        "mode": "market",
    },
    {
        "key": "eurostat_food",
        "file": "eurostat_food.json",
        "label": "Eurostat food HICP",
        "cadence": "daily fetch / monthly upstream",
        "mode": "reference",
    },
    {
        "key": "eurostat_crops",
        "file": "eurostat_crops.json",
        "label": "Eurostat crop area, yield and production",
        "cadence": "6h fetch / annual statistics, revised through the year",
        "mode": "reference",
    },
    {
        "key": "us_drought",
        "file": "us_drought.json",
        "label": "US drought by state and crop",
        "cadence": "6h fetch / weekly map",
        "mode": "reference",
    },
    {
        "key": "us_crop_condition",
        "file": "us_crop_condition.json",
        "label": "US crop condition and progress (NASS)",
        "cadence": "6h fetch / weekly April to November",
        "mode": "reference",
    },
    {
        "key": "us_crop_production",
        "file": "us_crop_production.json",
        "label": "US crop area, yield and production (NASS)",
        "cadence": "6h fetch / monthly upstream",
        "mode": "reference",
    },
    {
        "key": "usda_psd_more",
        "file": "usda_psd_more.json",
        "label": "USDA PSD oilseeds, oils, cotton, sugar, coffee, oats, rye",
        "cadence": "6h fetch / monthly upstream (WASDE)",
        "mode": "trade",
    },
    {
        "key": "faostat_food",
        "file": "faostat_food.json",
        "label": "FAOSTAT food CPI",
        "cadence": "daily fetch / quarterly upstream",
        "mode": "reference",
    },
    {
        "key": "reliefweb_alerts",
        "file": "reliefweb_alerts.json",
        "label": "ReliefWeb",
        "cadence": "daily",
        "mode": "live",
    },
    # v90 — "acled" (direct myACLED tier) retired: the licence only serves data
    # >=12 months old, its is_live gate kept it out of every score, and the site
    # reads ACLED through HDX HAPI instead (hapi_conflict below).
    {
        "key": "comtrade_staples",
        "file": "comtrade_staples.json",
        "label": "UN Comtrade Plus",
        "cadence": "weekly / quota-limited",
        "mode": "trade",
    },
    {
        "key": "comtrade_exports",
        "file": "comtrade_exports.json",
        "label": "UN Comtrade exports by destination",
        "cadence": "checked every run; a country is read again when it files",
        "mode": "trade",
    },
    {
        "key": "comtrade_imports",
        "file": "comtrade_imports.json",
        "label": "UN Comtrade imports by origin",
        "cadence": "checked every run; a country is read again when it files",
        "mode": "trade",
    },
    {
        "key": "feeding_america_states",
        "file": "feeding_america_states.json",
        "label": "Feeding America",
        "cadence": "manual annual",
        "mode": "manual",
    },
    {
        "key": "openmeteo",
        "file": "openmeteo.json",
        "label": "Open-Meteo Weather",
        "cadence": "daily",
        "mode": "live",
    },
    {
        "key": "openmeteo_flood",
        "file": "openmeteo_flood.json",
        "label": "Open-Meteo Flood",
        "cadence": "daily",
        "mode": "live",
    },
    {
        "key": "usgs_water",
        "file": "usgs_water.json",
        "label": "USGS Water Services",
        "cadence": "daily",
        "mode": "live",
    },
    {
        "key": "openaq",
        "file": "openaq.json",
        "label": "OpenAQ",
        "cadence": "daily",
        "mode": "live",
    },
    {
        "key": "wb_wfso",
        "file": "wb_wfso.json",
        "label": "World Bank WFSO (Food Security Outlook)",
        "cadence": "daily fetch / quarterly upstream",
        "mode": "forecast",
    },
    {
        "key": "net_food_trade",
        "file": "net_food_trade.json",
        "label": "FAOSTAT TCL net food trade",
        "cadence": "daily fetch / annual upstream",
        "mode": "trade",
    },
    {
        "key": "worldbank_bulk",
        "file": "worldbank_bulk.json",
        "label": "World Bank WDI bulk (22 indicators)",
        "cadence": "6h fetch / quarterly upstream",
        "mode": "reference",
    },
    {
        "key": "fx_rates",
        "file": "fx_rates.json",
        "label": "FX rates (ER-API + ECB Frankfurter)",
        "cadence": "6h fetch / daily upstream",
        "mode": "market",
    },
    {
        "key": "usda_psd",
        "file": "usda_psd.json",
        "label": "USDA PSD staples (wheat/rice/corn/soybeans)",
        "cadence": "6h fetch / monthly upstream (WASDE)",
        "mode": "trade",
    },
    {
        "key": "ndgain",
        "file": "ndgain.json",
        "label": "ND-GAIN climate vulnerability + readiness",
        "cadence": "6h fetch / annual upstream",
        "mode": "reference",
    },
    {
        "key": "aqueduct",
        "file": "aqueduct.json",
        "label": "WRI Aqueduct 4.0 water risk",
        "cadence": "6h fetch / 3-5yr upstream",
        "mode": "reference",
    },
    # v83 — the feeds that give the score a present tense, plus the two that
    # replace hand-authored FDRS components. Registered here so Data Status can
    # date them: an audit found the trade atlas had been running as an
    # unregistered static snapshot for twelve weeks precisely because nothing
    # outside the manifest can be freshness-checked.
    {
        "key": "gdacs",
        "file": "gdacs.json",
        "label": "GDACS hazard alerts (drought/flood/cyclone)",
        "cadence": "daily fetch / continuous upstream",
        "mode": "live",
    },
    {
        "key": "asap",
        "file": "asap.json",
        "label": "JRC ASAP crop-stress hotspots",
        "cadence": "daily fetch / monthly upstream",
        "mode": "live",
    },
    {
        "key": "crop_reports",
        "file": "crop_reports.json",
        "label": "Reported crop losses in the news (allAfrica, CNBC Africa, Cocoa Post)",
        "cadence": "every refresh",
        "mode": "live",
    },
    {
        "key": "storm_regions",
        "file": "storm_regions.json",
        "label": "GDACS cyclone wind fields over growing regions",
        "cadence": "every refresh",
        "mode": "live",
    },
    {
        "key": "trade_policy_reports",
        "file": "trade_policy_reports.json",
        "label": "AMIS Market Monitor: export measures (FAO)",
        "cadence": "daily fetch / monthly upstream",
        "mode": "live",
    },
    {
        "key": "hapi_conflict",
        "file": "hapi_conflict.json",
        "label": "ACLED conflict events (HDX HAPI)",
        "cadence": "daily fetch / weekly upstream",
        "mode": "live",
    },
    {
        # Feeds the nowcast's displacement term (up to +4 points); it had no entry,
        # so a live input was invisible on Data Status and missing from the count.
        "key": "hapi_idps",
        "file": "hapi_idps.json",
        "label": "Internally displaced people (IOM DTM via HDX HAPI)",
        "cadence": "daily fetch / per reporting round upstream",
        "mode": "live",
    },
    {
        # Staple caloric shares from the FAOSTAT Food Balance Sheets (run_all step
        # "Country caloric shares"): the weights behind the staple mix.
        "key": "country_caloric_shares",
        "file": "country_caloric_shares.json",
        "label": "FAOSTAT Food Balance Sheets: staple caloric shares",
        "cadence": "daily fetch / annual upstream",
        "mode": "reference",
    },
    {
        "key": "rtfp",
        "file": "rtfp.json",
        "label": "World Bank Real-Time Food Prices",
        "cadence": "daily fetch / weekly upstream",
        "mode": "live",
    },
    {
        "key": "portwatch",
        "file": "portwatch.json",
        "label": "IMF PortWatch chokepoint transits",
        "cadence": "daily fetch / weekly upstream release (Tuesdays)",
        "mode": "live",
    },
    # El Nino tab feeds (v85). The live ones ride the six-hourly cron; the
    # manual ones are rebuilt by hand and say so, because the tab's harvest
    # map is built on them and a reader of "every public pipeline" should see
    # that they do not refresh on the automated cycle.
    {
        "key": "enso",
        "file": "enso.json",
        "label": "NOAA CPC ENSO state: ONI, weekly Nino regions, event analogs",
        "cadence": "6-hourly fetch / CPC weekly and monthly upstream",
        "mode": "live",
    },
    {
        "key": "enso_indices",
        "file": "enso_indices.json",
        "label": "ENSO indices side by side: ONI, RONI, weekly Nino 3.4, BoM relative Nino 3.4, SOI",
        "cadence": "6-hourly fetch / weekly upstream",
        "mode": "live",
    },
    {
        "key": "enso_bulletins",
        "file": "enso_bulletins.json",
        "label": "Agency ENSO bulletins: NOAA CPC, BoM, IRI, WMO",
        "cadence": "6-hourly fetch / weekly and monthly upstream",
        "mode": "live",
    },
    {
        "key": "sst_anomaly",
        "file": "sst_anomaly.json",
        "label": "NOAA OISST v2.1 sea-surface anomaly grid (CoastWatch ERDDAP)",
        "cadence": "6-hourly fetch / daily upstream (1-2d lag, preliminary)",
        "mode": "live",
    },
    {
        "key": "portwatch_history",
        "file": "portwatch_history.json",
        "label": "IMF PortWatch daily transits, 365 days, 8 chokepoints",
        "cadence": "6-hourly fetch / weekly upstream release (Tuesdays)",
        "mode": "live",
    },
    {
        "key": "enso_model",
        "file": "enso_model.json",
        "label": "ENSO crop-yield response fit (FAOSTAT 1961-2024 x ONI)",
        "cadence": "manual rebuild (build_enso_model.py); FAOSTAT updates yearly",
        "mode": "manual",
    },
    {
        "key": "enso_exposure",
        "file": "enso_exposure.json",
        "label": "ENSO production exposure in tonnes (fit x USDA PSD)",
        "cadence": "manual rebuild (build_enso_exposure.py) after each USDA PSD release",
        "mode": "manual",
    },
    {
        "key": "crop_calendars",
        "file": "crop_calendars.json",
        "label": "USDA IPAD crop calendars, read from archived charts",
        "cadence": "manual; upstream retired",
        "mode": "manual",
    },
    {
        "key": "enso_regions",
        "file": "enso_regions.json",
        "label": "Published ENSO teleconnection regions, curated and cited",
        "cadence": "curated text, 30-day review; observed crop-belt rain sentence refreshed every 6h",
        "mode": "manual",
    },
    {
        "key": "enso_corridors",
        "file": "enso_corridors.json",
        "label": "Grain corridors, published schematic routes through named waypoints",
        "cadence": "manual, review every 365 days",
        "review_days": 365,
        "mode": "manual",
    },
    {
        "key": "enso_lanes",
        "file": "enso_lanes.json",
        "label": "Shipping lanes by ENSO phase, curated (ACP advisories, PortWatch joins)",
        "cadence": "manual, after each Panama Canal advisory",
        "mode": "manual",
    },
    {
        "key": "enso_econ",
        "file": "enso_econ.json",
        "label": "ENSO and prices: record, models, disagreement, curated and cited",
        "cadence": "curated text, 30-day review; FAO Food Price Index figures refreshed every 6h",
        "mode": "manual",
    },
    {
        "key": "enso_mechanism",
        "file": "enso_mechanism.json",
        "label": "ENSO mechanism evidence: CPC, BoM, IRI, JMA citations",
        "cadence": "manual, after each CPC Diagnostic Discussion",
        "mode": "manual",
    },
    {
        "key": "trade_matrix",
        "file": "trade_matrix.json",
        "label": "FAOSTAT Detailed Trade Matrix: bilateral food trade in tonnes",
        "cadence": "checked against FAOSTAT on the 1st and 16th (rebuild-models.yml), rebuilt when FAOSTAT publishes a new file (about yearly)",
        "mode": "manual",
    },
    {
        "key": "faostat_import_dep",
        "file": "faostat_import_dep.json",
        "label": "FAOSTAT cereal import dependency",
        "cadence": "daily fetch / annual upstream",
        "mode": "reference",
    },
    {
        "key": "faostat_prod_index",
        "file": "faostat_prod_index.json",
        "label": "FAOSTAT gross food production index",
        "cadence": "daily fetch / annual upstream",
        "mode": "reference",
    },
    {
        "key": "inform_risk",
        "file": "inform_risk.json",
        "label": "EU JRC INFORM Risk Index",
        "cadence": "6h fetch / annual upstream",
        "mode": "reference",
    },
    {
        "key": "wgi",
        "file": "wgi.json",
        "label": "WB Worldwide Governance Indicators",
        "cadence": "6h fetch / annual upstream",
        "mode": "reference",
    },
    {
        "key": "daily_summary",
        "file": "daily_summary.json",
        "label": "FoodShield daily 'what changed' summary",
        "cadence": "6h derived",
        "mode": "live",
    },
    {
        "key": "lpi",
        "file": "lpi.json",
        "label": "WB Logistics Performance Index",
        "cadence": "6h fetch / biennial upstream",
        "mode": "reference",
    },
    {
        "key": "hdi",
        "file": "hdi.json",
        "label": "UNDP Human Development Index",
        "cadence": "6h fetch / annual upstream",
        "mode": "reference",
    },
    {
        "key": "cckp",
        "file": "cckp.json",
        "label": "WB Climate Change Knowledge Portal",
        "cadence": "6h fetch / multi-year upstream",
        "mode": "reference",
    },
    # ── Static deep-link helpers ────────────────────────────────────────────
    # These four sources don't have automated refresh pipelines — they are
    # curated static lookups + per-country deep links into the upstream
    # publications. They're surfaced in the country panel as "Read the
    # official brief" buttons. Tracked here so the manifest's total_sources
    # count matches the "33 public pipelines" claim used across the UI.
    {
        "key": "fao_giews",
        "file": "fao_giews.json",
        "label": "FAO GIEWS Country Briefs (static helper)",
        "cadence": "manual / quarterly upstream",
        "mode": "static_helper",
    },
    {
        "key": "fews",
        "file": "fews.json",
        "label": "FEWS NET IPC Outlook (live FDW API)",
        "cadence": "6h fetch / quarterly upstream",
        "mode": "forecast",
    },
    {
        "key": "wfp_acr",
        "file": "wfp_acr.json",
        "label": "WFP Annual Country Reports (static helper)",
        "cadence": "manual / annual upstream",
        "mode": "static_helper",
    },
    {
        "key": "usda_gain",
        "file": "usda_gain.json",
        "label": "USDA GAIN Attaché Reports (static helper)",
        "cadence": "manual / rolling upstream",
        "mode": "static_helper",
    },
    # v46 — commodity headlines from GDELT DOC 2.0 + the European Commission
    # agriculture RSS. Both keyless. mode='live' because it refreshes every cron,
    # but note the payload is third-party CLAIMS with links, not measured data —
    # the count below is HEADLINES, not countries or commodities.
    # v84 — the trade atlas itself. The v83 note above says an unregistered
    # snapshot is one nobody can date, and commodity_flows.json was still exactly
    # that: 4,122 corridors, cut in June, invisible to every freshness check.
    # It is rebuilt by hand, not on cron, so it registers as manual — the point of
    # listing it is that its age becomes visible, not that it looks live.
    {
        "key": "commodity_flows",
        "file": "commodity_flows.json",
        "label": "Trade Flow Atlas: curated corridors, with USDA PSD balances and FAOSTAT corridor values refreshed",
        "cadence": "6h derived (balances, rankings, FAOSTAT corridors) / curated remainder",
        "mode": "manual",
    },
    # 2026-12-14: standing_events.json, chokepoints.json, precedents.json and scenario_spec.json are not registered here yet:
    # registering them moves source_manifest.summary.total_sources from 67 to 71, and index.html states the count in
    # its head (lines 14, 24, 34, 50), which qa_checks holds to the manifest. Add the four rows with that copy change.
    {
        "key": "commodity_news",
        "file": "commodity_news.json",
        "label": "Commodity news (GDELT DOC 2.0 + EC agriculture RSS)",
        "cadence": "6h fetch / continuous upstream",
        "mode": "live",
    },
    {
        "key": "enso_news",
        "file": "enso_news.json",
        "label": "El Niño newswire (ReliefWeb reports, publisher RSS, GDELT), stories naming the event",
        "cadence": "6h fetch / continuous upstream",
        "mode": "live",
    },
    # 2026-09 — official market-price and crisis-list feeds (keyless).
    {
        "key": "fpma_prices",
        "file": "fpma_prices.json",
        "label": "FAO GIEWS FPMA: staple food prices, year-on-year (domestic markets)",
        "cadence": "6h fetch / monthly upstream",
        "mode": "market",
    },
    {
        "key": "giews_crea",
        "file": "giews_crea.json",
        "label": "FAO GIEWS: countries requiring external assistance for food",
        "cadence": "6h fetch / 3x-yearly upstream",
        "mode": "forecast",
    },
    {
        "key": "seasonal_outlook",
        "file": "seasonal_outlook.json",
        "label": "NOAA CPC NMME seasonal outlook maps: sea-surface temperature and land rain, next three seasons",
        "cadence": "6-hourly check / monthly upstream (new NMME start ~8th of each month)",
        "mode": "forecast",
    },
    {
        "key": "rain_anomaly",
        "file": "rain_anomaly.json",
        "label": "NOAA CPC gauge rain on land, last 30, 14 and 7 days vs 1991-2020 (same-product daily normal); "
                 "CHIRPS v3 satellite+station where gauges are sparse (its own 1991-2020 pentad normal)",
        "cadence": "6-hourly fetch / daily upstream (1-2d lag, newest days re-issued)",
        "mode": "live",
    },
    {
        "key": "rain_months",
        "file": "rain_months.json",
        "label": "NOAA CPC gauge rain on land and CHIRPS v3, each of the last six calendar months vs 1991-2020",
        "cadence": "6-hourly check / monthly upstream (a month closes, then CHIRPS turns final)",
        "mode": "live",
    },
    {
        "key": "rain_weeks",
        "file": "rain_weeks.json",
        "label": "Stored weekly rain on land (Monday to Sunday, last 12 weeks) with each week's 30 days: CPC gauges, CHIRPS v3",
        "cadence": "6-hourly fetch / a week freezes 7 days after its Sunday",
        "mode": "live",
    },
    {
        "key": "sst_weeks",
        "file": "sst_weeks.json",
        "label": "Stored weekly sea-surface temperature anomaly (NOAA OISST v2.1), the same weeks as the rain",
        "cadence": "6-hourly fetch / daily upstream",
        "mode": "live",
    },
    {
        "key": "enso_outlook_events",
        "file": "enso_outlook_events.json",
        "label": "Official seasonal forecasts for Oct 2026 to Mar 2027 (national weather services, climate outlook forums, FEWS NET, SADC), hand-checked",
        "cadence": "manual, reviewed every 14 days",
        "mode": "forecast",
    },
    {
        "key": "enso_auto_events",
        "file": "enso_auto_events.json",
        "label": "El Niño map marks picked by rule from GDACS, ReliefWeb and the El Niño news wire (not checked by a person)",
        "cadence": "6-hourly, from the feeds above",
        "mode": "live",
    },
    {
        "key": "imf_food_cpi",
        "file": "imf_food_cpi.json",
        "label": "IMF CPI: food and non-alcoholic beverages, year-on-year",
        "cadence": "6h fetch / monthly upstream",
        "mode": "reference",
    },
    # v90 — "nasa_firms" retired: MAP_KEY rejected since 2026-08-03 (0 rows) and
    # nothing on the site reads it. Wildfire is a declared coverage gap, not a feed.
    # 2026-12-14 — the early-warning stack (Watch group): four upstream fetchers and
    # the two rule builds that read them. All run in run_all.py on the 6-hourly cron,
    # so they are pipelines the site depends on and belong in the health count.
    {
        "key": "ew_weather",
        "file": "ew_weather.json",
        "label": "Early-warning weather (ECMWF EC46 via Open-Meteo, NASA POWER, ERA5)",
        "cadence": "6h",
        "mode": "live",
    },
    {
        "key": "crop_stress",
        "file": "crop_stress.json",
        "label": "Field weather outlook: EC46 heat days and dry spells at growing areas",
        "cadence": "6h",
        "mode": "forecast",
    },
    {
        "key": "crop_temps",
        "file": "ref/crop_temp_days.json",
        "label": "Daily maximum and minimum temperature at crop regions (NOAA CPC)",
        "cadence": "6h fetch / daily upstream",
        "mode": "live",
    },
    {
        "key": "sat_rain",
        "file": "sat_rain.json",
        "label": "Satellite rain at crop regions (CHIRPS v3)",
        "cadence": "6h fetch / pentad upstream",
        "mode": "live",
    },
    {
        "key": "sat_soil",
        "file": "sat_soil.json",
        "label": "Soil water at crop regions (NOAA CPC)",
        "cadence": "6h fetch / daily upstream",
        "mode": "live",
    },
    {
        "key": "sat_fires",
        "file": "sat_fires.json",
        "label": "Satellite fires at crop regions (NASA FIRMS VIIRS, 7 days)",
        "cadence": "6h",
        "mode": "live",
    },
    {
        "key": "flood_hotspots",
        "file": "flood_hotspots.json",
        "label": "Flood water on cropland (NASA VIIRS, 15 days)",
        "cadence": "6h fetch / daily upstream",
        "mode": "live",
    },
    {
        "key": "edo_drought",
        "file": "edo_drought.json",
        "label": "Copernicus European Drought Observatory, Combined Drought Indicator",
        "cadence": "6h fetch / ten-day maps, posted about two weeks later",
        "mode": "live",
    },
    {
        "key": "sat_vegetation",
        "file": "sat_vegetation.json",
        "label": "Satellite vegetation health at crop regions (NOAA STAR VHI)",
        "cadence": "6h fetch / weekly upstream",
        "mode": "live",
    },
    {
        "key": "wfp_prices",
        "file": "wfp_prices.json",
        "label": "WFP market prices via HDX",
        "cadence": "6h fetch / monthly upstream",
        "mode": "market",
    },
    {
        "key": "early_warning",
        "file": "early_warning.json",
        "label": "Early-warning table: region x crop levels by rule over the feeds above",
        "cadence": "6-hourly, from the feeds above",
        "mode": "live",
    },
    {
        "key": "market_briefs",
        "file": "market_briefs.json",
        "label": "Market briefs per crop and region, by rule (Pink Sheet, USDA PSD, early warning)",
        "cadence": "6-hourly, from the feeds above",
        "mode": "market",
    },
]

# Data-vintage freshness. A file regenerated today can still carry months-old
# DATA: Eurostat's discontinued prc_hicp_manr kept returning 2025-12 readings
# every night and the manifest called it "ok · healthy" because it only looked
# at generated_at. For each feed below, the named payload field is the date of
# the observation itself; the newest one across the payload is compared with a
# threshold for the granularity of the data (not the fetch cadence). Monthly
# values are dated at the END of their month, so a normal ~6-week publication
# lag does not trip the check. Feeds whose dates are irregular analysis dates
# (IPC, HungerMap) or annual/structural vintages are deliberately not listed.
DATA_STALE_DAYS = {"daily": 7, "weekly": 21, "monthly": 60}
# Per-feed threshold for a publisher whose RELEASE cadence is slower than its row
# granularity. PortWatch rows are daily, but the chokepoint layer is "updated
# weekly, Tuesdays 9 AM ET" (https://portwatch.imf.org/pages/data-and-methodology)
# and each release ends on the previous Sunday. So the newest row is 2 days old on
# release day and 9 days old the next Tuesday morning, and the 7-day daily rule
# flagged both files stale every Monday and Tuesday with nothing wrong. This repo's
# history agrees: Aug-Sep 2026 releases ended 08-23, 08-30, 09-06, 09-13, 09-20
# (all Sundays), and two of the four landed a day late (Wednesday). 10 = one full
# weekly cycle (9) + that observed one-day slip; a release missed for longer than
# that still goes stale.
DATA_STALE_OVERRIDE = {
    "portwatch": (10, "daily rows released weekly on Tuesdays"),
    "portwatch_history": (10, "daily rows released weekly on Tuesdays"),
}
DATA_DATE = {
    "crop_temps": ("_newest", "daily"),
    "worldbank_pink_sheet": ("as_of_month", "monthly"),
    "fao_ffpi": ("month", "monthly"),
    "eurostat_food": ("month", "monthly"),
    "us_drought": ("as_of", "weekly"),
    "sat_soil": ("date", "daily"),
    "flood_hotspots": ("date", "daily"),
    "reliefweb_alerts": ("date", "daily"),
    "gdacs": ("to_date", "daily"),
    "asap": ("assessment_date", "monthly"),
    # Calendar-monthly buckets (see the collector's notes), so monthly granularity.
    "hapi_conflict": ("window_end", "monthly"),
    # RTFP is a monthly index; as_of is the first day of the reporting month.
    "rtfp": ("as_of", "monthly"),
    "portwatch": ("latest_date", "daily"),
    "portwatch_history": ("end", "daily"),
    "sst_anomaly": ("time_end", "daily"),
    "rain_anomaly": ("end", "daily"),  # window.end / week.end: the newest CPC day
    "enso_bulletins": ("published", "weekly"),
    "commodity_news": ("published_at", "daily"),
    "crop_reports": ("as_of", "daily"),
    "enso_news": ("published_at", "daily"),
    # FPMA / IMF: newest month across countries (per-country months vary; each row
    # carries its own). giews_crea is a 3x-yearly list, so not date-gated here.
    "fpma_prices": ("latest_month", "monthly"),
    "imf_food_cpi": ("month", "monthly"),
    # NMME start month ("YYYY-MM"); a new one is posted each month around the 8th.
    "seasonal_outlook": ("initialized", "monthly"),
}


def read_envelope(path: Path):
    if not path.exists():
        return None
    return json.loads(path.read_text())


def payload_count(key, payload):
    if key == "enso_corridors" and isinstance(payload, dict):
        return len(payload.get("corridors") or [])
    if isinstance(payload, list):
        return len(payload)
    if not isinstance(payload, dict):
        return 0
    if key == "fao_ffpi":
        return len(payload.get("series") or [])
    if key == "worldbank_pink_sheet":
        return len((payload.get("series") or {}).keys())
    if key == "reliefweb_alerts":
        return len(payload.get("events") or [])
    # v46 — mirrors the reliefweb_alerts case: the payload is an object holding a
    # list plus per-commodity status, so the generic key count would report "3"
    # (items/commodity_status/sources) instead of the number of HEADLINES. The
    # Data Status page counts stories here, not commodities.
    if key in ("commodity_news", "enso_news"):
        return len(payload.get("items") or [])
    # Land cells with a 30-day reading, not the payload's 15 keys.
    if key == "rain_anomaly":
        return int(payload.get("n_valid") or 0) + int((payload.get("fill") or {}).get("n_valid") or 0)
    # The atlas's unit is the corridor, not the commodity: a bare key count would
    # publish "46" on the Data Status page for a file that ships 4,000+ flows.
    if key == "commodity_flows":
        return sum(
            len((v or {}).get("flows") or [])
            for v in (payload.get("commodities") or {}).values()
        )
    # Early-warning stack: count the rows/regions/crops, not the payload's keys.
    if key in ("ew_weather", "early_warning"):
        return len(payload.get("rows") or [])
    if key == "crop_stress":
        return len(payload.get("points") or [])
    if key in ("sat_rain", "sat_soil", "sat_fires", "sat_vegetation", "edo_drought"):
        return len(payload.get("regions") or {})
    if key == "flood_hotspots":
        return int(payload.get("tiles_scanned") or 0)
    if key == "us_drought":
        return len(payload.get("states") or {})
    if key in ("us_crop_condition", "us_crop_production"):
        return len(payload.get("areas") or {})
    if key == "market_briefs":
        return len(payload.get("crops") or {})
    # Ignore internal underscore-prefixed keys (e.g. fx_rates' _ccy_history rolling
    # store) so they don't inflate the per-source country count on the Data Status page.
    return len([k for k in payload if not str(k).startswith("_")])


def parse_iso_date(value):
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).date()
    except Exception:
        return None


def parse_month_token(value):
    if not value:
        return None
    try:
        if len(value) == 7 and value[4] == "-":
            return datetime.strptime(value, "%Y-%m").date()
        return datetime.strptime(value, "%b-%y").date()
    except Exception:
        return None


def _period_end(value, every):
    """Parse YYYY-MM / YYYY-MM-DD (or an ISO datetime) into the date the datum
    describes; monthly data resolve to the last day of their month."""
    if not isinstance(value, str) or len(value) < 7 or value[4] != "-":
        return None
    try:
        y, m = int(value[:4]), int(value[5:7])
        d = date(y, m, int(value[8:10])) if len(value) >= 10 and value[7] == "-" else date(y, m, 1)
    except ValueError:
        return None
    if every == "monthly":
        nxt = date(y + (m == 12), m % 12 + 1, 1)
        d = date.fromordinal(nxt.toordinal() - 1)
    return d


def latest_data_date(payload, field, every, _depth=0):
    """Newest date stored under `field` anywhere in the payload (bounded walk)."""
    if _depth > 6:
        return None
    best = None
    items = (payload.items() if isinstance(payload, dict)
             else enumerate(payload) if isinstance(payload, list) else ())
    for k, v in items:
        if k == field:
            d = _period_end(v, every)
        elif isinstance(v, (dict, list)):
            d = latest_data_date(v, field, every, _depth + 1)
        else:
            d = None
        if d and (best is None or d > best):
            best = d
    return best


def infer_period(key, payload):
    if not isinstance(payload, dict):
        return None
    if key == "fao_ffpi":
        return (payload.get("latest") or {}).get("month")
    if key == "worldbank_pink_sheet":
        return payload.get("as_of_month")
    if key == "feeding_america_states":
        years = [v.get("year") for v in payload.values() if isinstance(v, dict) and v.get("year")]
        return str(max(years)) if years else None
    return None


def _kept_text(kept):
    """What _meta.kept_last_good says, or None when it is unset (2026-12-21 review: a dict without a reason, a bare True
    and a string are all said plainly, never as "True")."""
    if not kept:
        return None
    if isinstance(kept, dict):
        since = str(kept.get("since") or "")[:10]
        text = str(kept.get("reason") or "").strip()
        text = text[:200] + "..." if len(text) > 200 else text
        if text:
            return f"last refresh failed{f' since {since}' if since else ''}: {text}"
        return f"previous file kept{f' since {since}' if since else ''} (no reason recorded)"
    if kept is True:
        return "previous file kept (no reason recorded)"
    return f"last refresh failed, previous file kept: {str(kept)[:200]}"


def _rows_detail(meta):
    """The collector's own account of a partial run: countries stuck on an older month, or points that failed."""
    _sr = meta.get("stale_rows")
    if isinstance(_sr, list) and _sr:
        # 2026-12-21: name each country's own latest month ("ETH 2026-08"), so the panel says how far behind it is
        # one entry per country (two series for one country count once, keeping its oldest month); an as_of that is
        # not an ISO month is not sliced into a fake one
        _old = {}
        for r in _sr:
            if not (isinstance(r, dict) and r.get('iso3')):
                continue
            m = str(r.get('as_of') or '')
            m = m[:7] if re.match(r"\d{4}-\d{2}", m) else ""
            k = str(r['iso3'])
            if k not in _old or (m and (not _old[k] or m < _old[k])):
                _old[k] = m
        _iso = [f"{k} {m}" if m else k for k, m in _old.items()]
        _more = f" +{len(_iso) - 12} more" if len(_iso) > 12 else ""
        _n = len(_old) or len(_sr)
        _list = f" ({', '.join(_iso[:12])}{_more})" if _iso else ""
        # A second source that could not be read is our failure, not upstream lag: never call that "nothing newer"
        _wb = meta.get("wb_fallback")
        _why = "no newer upstream month found"
        if isinstance(_wb, dict) and not _wb.get("used") and str(_wb.get("reason") or "").strip():
            _why = f"World Bank country series not used ({str(_wb['reason'])[:160]})"
        return (f"{_n} {'country still shows' if _n == 1 else 'countries still show'} an older month: "
                f"{_why}{_list}")
    _fl = meta.get("failed")
    if isinstance(_fl, list) and _fl:
        _nm = [str(x.get('name') or x.get('id') or x.get('key') or '?') if isinstance(x, dict) else str(x) for x in _fl]
        _more = f" +{len(_nm) - 8} more" if len(_nm) > 8 else ""
        return f"{len(_fl)} of the requested points failed in the last run ({', '.join(_nm[:8])}{_more})"
    return None


def _meta_reason(meta):
    """Why a feed is degraded. The reason safe_run / keep_last_good stamped when the step was killed or failed and the
    last good file was kept comes first: it is newer than the kept file's own _meta.reason, which is joined after it as
    "previous file: ..." (2026-12-21 review; before, an old reason hid a new failure). None when neither is set."""
    if not isinstance(meta, dict):
        return None
    why = meta.get("reason")
    why = why.strip() if isinstance(why, str) and why.strip() else None
    kept = _kept_text(meta.get("kept_last_good") or meta.get("check_missed"))
    if kept and why:
        return f"{kept}; previous file: {why}"
    return kept or why


def infer_status(spec, envelope, count, period):
    meta = (envelope or {}).get("_meta") or {}
    source = str(meta.get("source") or "").lower()
    notes = str(meta.get("notes") or "").lower()
    combined = f"{source} {notes}"

    # Static deep-link helpers don't have a data file — they're just curated
    # per-country links into the upstream publication. Always render as manual.
    if spec.get("mode") == "static_helper":
        return "manual", "static deep-link helper (curated lookup)"

    if envelope is None:
        return "failed", "missing file"

    # v84 — the trade atlas is a hand-rebuilt snapshot, not a cron feed. Report it
    # as manual so it isn't counted as a live pipeline, and put the cut date in the
    # reason: registering a snapshot is pointless if the page still can't see its age.
    if spec["key"] == "commodity_flows":
        cut = str(meta.get("generated_at") or "")[:10]
        live = str(meta.get("live_refreshed_at") or "")[:10]
        if live:
            return "manual", (f"atlas cut by hand {cut}; balances and rankings (6 grains, USDA PSD) and FAOSTAT corridor "
                              f"values refreshed {live}")
        return "manual", f"static atlas snapshot, rebuilt by hand{f' — cut {cut}' if cut else ''}"
    if spec["key"] == "trade_matrix" and meta.get("checked_at"):
        return "manual", (f"FAOSTAT bulk file of {meta.get('bulk_last_modified') or '?'}; last checked for a newer one "
                          f"{str(meta['checked_at'])[:10]}")
    # 2026-12-14 — legitimately static files (history, route geography, engine documentation, a retired upstream) carry
    # _meta.reference + reviewed_at + next_review_due; say what they are and when they are next due, overdue included.
    if meta.get("reference") is True:
        due = str(meta.get("next_review_due") or "")
        late = " (overdue)" if due and due < TODAY.isoformat() else ""
        live = f"; measured part refreshed {str(meta['live_refreshed_at'])[:10]}" if meta.get("live_refreshed_at") else ""
        return "manual", f"static reference, reviewed {meta.get('reviewed_at') or '?'}, next review {due or '?'}{late}{live}"

    # v43 — an EXPLICIT _meta.status from the refresh script wins over the
    # note-sniffing below. Inferring state by string-matching prose is how
    # three feeds sat at a generic "empty payload" for months while the real
    # causes were entirely different: a rejected API key, a schema misread,
    # and a stale download URL. A script that knows why it failed should say
    # so in a field, and that field should be believed.
    explicit = str(meta.get("status") or "").lower()
    # 2026-12-21 review: a kept file is a failed refresh whatever status the kept file itself carries (a kept "ok"
    # file read healthy). Its own account of the earlier run follows as "previous file: ...".
    # 2026-12-24: unless the source only gave no answer and the copy is not behind its release calendar; main() then reports the miss.
    if (meta.get("kept_last_good") or meta.get("check_missed")) and not _schedule.excused(spec.get("file"), envelope):
        _detail = _rows_detail(meta)
        return "degraded", _meta_reason(dict(meta, reason=_detail) if _detail else meta)
    if explicit == "manual":
        return ("manual", f"curated snapshot; {spec['cadence']}") if count else ("degraded", "manual source has no rows")
    if explicit == "auth_failed":
        # No rows at all means nothing is being served: that is a failure, not a
        # pending setup step. With last-good rows still present it stays setup_required.
        if not count:
            return "failed", "API key rejected by upstream — 0 rows served; re-provision the secret"
        return "setup_required", "API key rejected by upstream — re-provision the secret"
    if explicit == "degraded_fallback":
        return "degraded", "serving a fallback tier, not the primary source"
    # 2026-10-04 — collectors may report these literal statuses; a full row
    # count must not promote their explicitly incomplete output to healthy.
    if explicit in ("degraded", "partial"):
        _why = _rows_detail(meta) or _meta_reason(meta)
        return "degraded", _why if _why else "source reported degraded or partial results"
    if explicit == "degraded_feeds":
        # A multi-source feed where a large share of sources failed. The item
        # count stays healthy because the survivors fill the page, which is
        # exactly why the count cannot be trusted as a health signal here.
        return "degraded", "a significant share of upstream sources failed this run"
    if explicit == "degraded_partial":
        _why = _meta_reason(meta)
        return "degraded", _why if _why else "incomplete result; the collector gave no reason"
    # Only treat as setup_required when the meta explicitly signals missing
    # credentials / pending approval. The earlier "appname" token matched
    # ReliefWeb's healthy source string (which embeds "appname=foodshield"
    # in the URL) and falsely flagged it. Now we require explicit setup
    # language, and only allow the "appname" token through the notes field
    # paired with a stronger phrase like "API key needed".
    setup_tokens = [
        "not configured",
        "set acled_api_key",
        "set comtrade_api_key",
        "registration pending",
        "secret to enable",
        "api key needed",
        "setup required",
        "key not provided",
    ]
    if any(token in combined for token in setup_tokens):
        return "setup_required", "setup or approval required"
    if "could not obtain guest token" in combined or "403" in combined:
        return "degraded", "upstream auth or access failure"
    if count == 0:
        if spec["mode"] == "manual":
            return "degraded", "manual source has no rows"
        if spec["file"] == "storm_regions.json" and isinstance(meta.get("storms_read"), int):
            return "ok", f"no storm wind over a growing region ({meta['storms_read']} storms read)"
        return "degraded", "empty payload"
    # One rule for every hand-built file: it is a curated snapshot, not a healthy feed.
    if spec["mode"] == "manual":
        return "manual", f"curated snapshot; {spec['cadence']}"

    if spec["key"] == "fao_ffpi":
        period_date = parse_month_token(period)
        if period_date and (TODAY.year - period_date.year) * 12 + (TODAY.month - period_date.month) > 2:
            return "degraded", f"stale release ({period})"
    if spec["key"] == "worldbank_pink_sheet":
        period_date = parse_month_token(period)
        if period_date and (TODAY.year - period_date.year) * 12 + (TODAY.month - period_date.month) > 2:
            return "degraded", f"stale release ({period})"
    if spec["key"] == "feeding_america_states":
        try:
            period_year = int(period)
        except Exception:
            period_year = None
        if period_year is not None and period_year < TODAY.year - 2:
            return "manual", f"manual annual snapshot ({period_year})"
        return "manual", "manual annual snapshot"

    return "ok", "healthy"


def main():
    rows = {}
    # Previous manifest, read only to carry each feed's "last clean run" forward (see last_ok_at below).
    try:
        _prev = (read_envelope(DATA_DIR / "source_manifest.json") or {}).get("data", {}).get("sources", {}) or {}
    except (OSError, ValueError, AttributeError, TypeError) as e:
        print(f"[WARN] source_manifest.json unreadable, last_ok_at carried from git HEAD instead: {e}", file=sys.stderr)
        try:
            import subprocess
            _raw = subprocess.run(["git", "show", "HEAD:data/source_manifest.json"], capture_output=True, text=True,
                                  timeout=30, cwd=str(DATA_DIR.parent), check=True).stdout
            _prev = ((json.loads(_raw) or {}).get("data", {}) or {}).get("sources", {}) or {}
        except Exception as e2:  # noqa: BLE001 - logged; history then starts empty
            print(f"[WARN] git HEAD manifest unavailable too, last_ok_at history starts empty: {e2}", file=sys.stderr)
            _prev = {}
    summary = {
        "total_sources": len(SOURCES),
        "ok_sources": 0,
        "manual_sources": 0,
        "degraded_sources": 0,
        "setup_required_sources": 0,
        "failed_sources": 0,
        "healthy_sources": 0,
        "stale_sources": 0,
        "stale_data_sources": 0,
        "loaded_at": None,
    }

    # v38 — freshness threshold. Feeds that haven't refreshed in this many days are
    # flagged stale so the headline can fold freshness in (previously the pill counted
    # only status buckets, so a 12-day-old feed still read "healthy"). Manual annual
    # snapshots are exempt — they're SUPPOSED to be old.
    STALE_AFTER_DAYS = 5

    newest = None
    for spec in SOURCES:
        envelope = read_envelope(DATA_DIR / spec["file"])
        meta = (envelope or {}).get("_meta") or {}
        payload = (envelope or {}).get("data")
        # commodity_flows.json predates the {_meta, data} envelope and keeps its
        # payload at the top level. Without this it reads as an empty file and gets
        # demoted to "empty payload" the moment it is finally registered.
        if payload is None and envelope is not None and "commodities" in envelope:
            payload = envelope
        if spec["key"] == "crop_temps" and envelope:      # one line per day, no "data" wrapper
            payload = {**(envelope.get("days") or {}), "_newest": meta.get("newest")}
        count = payload_count(spec["key"], payload)
        period = infer_period(spec["key"], payload)
        status, reason = infer_status(spec, envelope, count, period)
        generated_at = meta.get("generated_at")
        dt = parse_iso_date(generated_at) if generated_at else None
        if generated_at and (newest is None or generated_at > newest):
            newest = generated_at
        rows[spec["key"]] = {
            "label": spec["label"],
            "file": spec["file"],
            "status": status,
            "reason": reason,
            "cadence": spec["cadence"],
            "mode": spec["mode"],
            "generated_at": generated_at,
            "count": count,
            "source": meta.get("source"),
            "notes": meta.get("notes"),
            "latest_period": period,
            "age_days": (TODAY - dt).days if dt else None,
        }
        if "review_days" in spec:
            rows[spec["key"]]["review_days"] = spec["review_days"]
        _miss = meta.get("check_missed") or meta.get("kept_last_good")
        _on_schedule = bool(_miss) and _schedule.excused(spec["file"], envelope)
        if _miss and (_plan := _schedule.schedule(spec["file"], envelope)):
            rows[spec["key"]]["schedule"] = _plan
            rows[spec["key"]]["missed"] = {"since": _miss.get("since") if isinstance(_miss, dict) else None, "reason": _kept_text(_miss),
                                           "kind": _miss.get("kind") if isinstance(_miss, dict) else None}
        # Data-vintage check (see DATA_DATE). Only an "ok" feed is demoted; a feed
        # already degraded/failed keeps the more specific reason.
        _data_stale = False
        if spec["key"] in DATA_DATE:
            _field, _every = DATA_DATE[spec["key"]]
            _latest = latest_data_date(payload, _field, _every)
            _limit, _rule = DATA_STALE_OVERRIDE.get(
                spec["key"], (DATA_STALE_DAYS[_every], f"{_every} data"))
            _data_age = (TODAY - _latest).days if _latest else None
            # The age test uses the END of the latest period (a monthly figure is not late
            # until its month is over); the published date is the period's START, so a
            # month still in progress is never shown as a date in the future.
            _shown = _latest.replace(day=1) if (_latest and _every == "monthly") else _latest
            rows[spec["key"]].update({
                "latest_data_date": _shown.isoformat() if _shown else None,
                "data_age_days": _data_age,
                "data_granularity": _every,
                "data_stale_after_days": _limit,
            })
            if _data_age is not None and _data_age > _limit:
                _data_stale = True
                if status == "ok":
                    status = "stale"
                    reason = (f"latest data {_latest.isoformat()} is {_data_age}d old "
                              f"(> {_limit}d for {_rule}), although the file was "
                              f"regenerated {rows[spec['key']]['age_days']}d ago")
                    rows[spec["key"]]["status"] = status
                    rows[spec["key"]]["reason"] = reason
        # v38 — flag stale (refresh overdue). Exempt manual/annual snapshots and
        # static deep-link helpers, which are expected to be old by design.
        _age = rows[spec["key"]]["age_days"]
        _is_manual = (status == "manual") or (spec.get("mode") == "manual")
        _is_stale = (_age is not None) and (_age > STALE_AFTER_DAYS) and not _is_manual and not _on_schedule
        rows[spec["key"]]["stale"] = bool(_is_stale or _data_stale)
        if _data_stale:
            summary["stale_data_sources"] += 1
        if _is_stale or _data_stale:
            summary["stale_sources"] += 1
        if _is_stale:
            # v79i — a stale feed is not a healthy feed. Until now `stale` was
            # computed and stored but never allowed to touch `status`, so a feed
            # that had not refreshed in four weeks still rendered as
            # "LIVE · Healthy" in the Data Status table and still counted toward
            # the 32/34 healthy pill in the header. Open-Meteo Weather — cadence
            # "daily", last successful run 2026-08-03 — was doing exactly that.
            # Demote it to degraded and say why, so the age the row already
            # displays and the status next to it stop contradicting each other.
            if status == "ok":
                status = "degraded"
                reason = f"stale — no successful refresh in {_age}d (cadence: {spec['cadence']})"
                rows[spec["key"]]["status"] = status
                rows[spec["key"]]["reason"] = reason
        # last_ok_at: when this feed last finished a complete, healthy run. A healthy row is its own
        # generated_at; an unhealthy one keeps the date carried over from the previous manifest, so the
        # page can say "last clean run <date>" next to a degraded feed (None until one has been seen).
        if spec.get("mode") != "manual":
            _p = _prev.get(spec["key"]) or {}
            _carried = _p.get("last_ok_at") or (_p.get("generated_at") if _p.get("status") == "ok" else None)
            if status == "ok" and generated_at:
                _new = generated_at
                rows[spec["key"]]["last_ok_at"] = max(_new, _carried) if _carried else _new  # never move backwards
            else:
                rows[spec["key"]]["last_ok_at"] = _carried
        if status == "ok":
            summary["ok_sources"] += 1
            summary["healthy_sources"] += 1
        elif status == "manual":
            summary["manual_sources"] += 1
            summary["healthy_sources"] += 1
        elif status == "degraded":
            summary["degraded_sources"] += 1
        elif status == "setup_required":
            summary["setup_required_sources"] += 1
        elif status == "stale":
            pass  # counted in stale_sources / stale_data_sources above; not healthy
        else:
            summary["failed_sources"] += 1

    summary["loaded_at"] = newest
    # v38 — headline now folds in freshness: stale feeds also raise "attention" so the
    # top-line signal can't read healthy while feeds are days overdue for a refresh.
    summary["headline_status"] = (
        "healthy"
        if summary["degraded_sources"] == 0
        and summary["setup_required_sources"] == 0
        and summary["failed_sources"] == 0
        and summary["stale_sources"] == 0
        else "attention"
    )

    write_json(
        "source_manifest.json",
        {"summary": summary, "sources": rows},
        source="FoodShield source manifest",
        notes=(
            "Derived from the current data/ snapshots. Status categories: ok, manual, "
            "stale (file refreshed but newest DATA older than 7d daily / 21d weekly / "
            "60d monthly; 10d for PortWatch's weekly release — see latest_data_date), "
            "degraded, setup_required, failed."
        ),
    )


if __name__ == "__main__":
    main()
