"""
Orchestrator — run all refresh scripts and build nowcast.

Used by .github/workflows/refresh-data.yml on a 6h cron.
Failures in any individual feed are caught and logged so the workflow keeps going.

v20.32 — each STEP now carries an explicit `output` filename. safe_run uses
that to write a graceful empty payload on failure (instead of a label-based
stub like `wb_lpi_logistics_FAILED.json` that nothing fetches). After all
steps run, we audit which expected outputs actually carry non-trivial data
on disk and report counts. If too many steps failed (safe_run returns
False per step) or a critical set of outputs is missing/empty, exit
non-zero so the workflow status reflects reality instead of always being
green.
"""
import os
import sys
import time
import traceback
from pathlib import Path

import _schedule
from _common import DATA_DIR, DEFAULT_STEP_TIMEOUT, MISSED_ANSWERS, _has_existing_data, safe_run, stored

# Import each refresh module
import refresh_wfp_country
import refresh_worldbank
import refresh_worldbank_pink_sheet
import refresh_fao_ffpi
import refresh_reliefweb
import refresh_ipc
import refresh_comtrade
import refresh_comtrade_partners
import refresh_feeding_america
import refresh_openmeteo
import refresh_openmeteo_flood
import build_flood_hotspots
import refresh_crop_stress   # EC46 heat-day and dry-spell outlook at El Nino-exposed growing areas (Open-Meteo)
import refresh_ew_weather    # early-warning weather at 56 growing areas: EC46 odds and frost vs NASA POWER 1991-2020; ERA5 soil and season rain
import refresh_sat_vegetation  # NOAA STAR Vegetation Health, cropland averages per country and province (keyless)
import refresh_sat_soil        # NOAA CPC daily soil water at the crop regions, against 1995 on (keyless)
import refresh_sat_rain        # CHIRPS 30-day, 90-day and season-to-date rain vs 1991-2020 at the crop rows (keyless)
import refresh_sat_fires       # NASA FIRMS VIIRS 7-day fire detections in boxes around the crop rows (keyless)
import refresh_usgs_water
import refresh_openaq
import refresh_eurostat
import refresh_eurostat_crops  # Eurostat area, yield and production by country and crop (keyless)
import refresh_us_drought        # US Drought Monitor by state and crops in drought (keyless)
import refresh_us_crop_condition # USDA NASS Crop Progress by state and crop (keyless)
import refresh_us_crop_production  # USDA NASS area, yield and production by state and crop (keyless)
import refresh_edo_drought     # Copernicus EDO Combined Drought Indicator at the European crop regions (keyless)
import refresh_crop_temps      # NOAA CPC daily max/min temperature at every crop region (keyless, about 1 day old)
import refresh_winter_temps    # NASA POWER 1991-2020 monthly temperature at autumn-sown regions (only new points)
import refresh_faostat
import refresh_faostat_fbs
import refresh_net_food_trade
import refresh_wb_wfso
import refresh_worldbank_bulk
import refresh_fx
import build_company_overlay
# Trade-field re-verification (sources suppliers/supPct/imports/exports from the
# Comtrade pulls). Lives in the trade_pipeline/ package; import its build().
import os as _os, sys as _sys
_sys.path.insert(0, _os.path.join(_os.path.dirname(__file__), "trade_pipeline"))
import build_fields as _trade_build_fields
# v41 — re-derive query-level trade lineage (source_url + trade_scope) that the
# Trade re-verify step clobbers back to homepage URLs. Must run right after it.
import honesty_remediation as _trade_honesty_remediation
import refresh_usda_psd
import refresh_ndgain
import refresh_enso
import refresh_enso_indices
import refresh_enso_bulletins
import refresh_sst_anomaly   # v84 -- OISST anomaly grid for the El Nino map
import refresh_sst_months    # OISST monthly means (last 6 complete months) + last 30 and 14 days, El Nino scrubber
import refresh_sst_weeks     # OISST weekly means (Monday-Sunday, rolling 12 weeks), the same weeks as rain_weeks.json
import refresh_aqueduct
import refresh_asap
import refresh_faostat_prodindex
import refresh_gdacs
import refresh_hapi_conflict
import refresh_inform
import refresh_portwatch
import refresh_rtfp
import refresh_wfp_prices   # WFP market prices (HDX) -> median YoY; refresh_rtfp uses it where newer than RTFP
import refresh_wgi
import refresh_lpi
import refresh_hdi
import refresh_cckp
import refresh_fews
import refresh_hapi_idps   # v43 — HDX HAPI internal displacement (new nowcast signal)
import build_storm_regions
import refresh_trade_policy_reports
import refresh_trade_restrictions
import refresh_fpma_prices      # FAO GIEWS FPMA: staple-food price YoY, ~125 countries, monthly
import refresh_enso_price_analogs  # FAO GIEWS FPMA: southern African maize, real prices, around past El Niños
import build_enso_price_outlook   # derived: FPMA staple prices in high-effect El Niño countries, analog path, skill-gated model
import build_enso_price_counterfactual  # derived: actual real maize price vs normal-year, currency and world-price expectation (stdlib)
import build_enso_event_threads   # derived: reports of one event merged into threads (no network)
import build_price_risk_band      # derived: grey 3/6/12-month price-risk bands (quantile regression, tested out of sample) + append-only forecast log; needs numpy
import refresh_giews_crea       # FAO GIEWS countries requiring external assistance (3x/yr list)
import refresh_imf_food_cpi     # IMF CPI food (CP01) YoY, monthly, fresher than FAOSTAT's CPI
import refresh_commodity_news   # v46 — GDELT + EC RSS commodity headlines (claims, not data)
import refresh_crop_reports    # dated news sentences on a fall of one crop in one country (keyless)
import refresh_enso_news        # El Niño wire: headlines that name the event (claims, not data)
import refresh_enso_auto_events  # El Niño map marks picked by rule from GDACS, ReliefWeb and the El Niño wire (no network)
import refresh_cpc_strengths    # CPC RONI strength odds by season (how strong, how long)
import refresh_cpc_roni_outlook  # CPC RONI outlook: median and 5th/95th percentile per season
import refresh_seasonal_outlook  # CPC NMME seasonal outlook maps (sea + land rain) for the El Nino map
import refresh_rain_anomaly     # CPC gauge rain, last 30 and 7 days vs 1991-2020, for the El Nino map
import refresh_rain_weeks       # CPC + CHIRPS rain per calendar week (rolling 12 weeks), El Nino scrubber
import refresh_rain_months      # CPC + CHIRPS rain for the last six complete months (cached per month), El Nino scrubber
import refresh_shipping_gauges  # Gatún, St. Louis (+ barge rate), Kaub, Rosario, Manaus: the water behind the lanes
import refresh_import_ports     # PortWatch dry-bulk imports at the gateway ports of the El Niño concern regions
import refresh_enso_freight     # USDA AgTransport: Gulf/PNW->Japan grain freight, export inspections, barged grain
import build_enso_exposure       # El Niño exposure: fitted slopes x USDA balances per country (stdlib, no network)
import build_enso_distribution   # El Niño harvest distribution: CPC RONI outlook -> ONI bridge -> Monte Carlo (numpy, lazy; cached pair residuals)
import build_enso_replacement   # El Niño replacement trades: who replaces a lost export, who is left short (stdlib, no network)
import build_enso_outlook       # El Niño outlook: fitted pairs x production x harvest, plus live signals per region
import build_enso_changes       # El Niño "what changed": snapshot of every tracked measure + 6 h / 24 h / 7 d differences
import build_countries_dataset
import snapshot_fdrs
import validate_fdrs
import build_nowcast
import build_source_manifest
import build_daily_summary
import build_page_facts
import build_early_warning   # region x crop early-warning table (rules over the feeds above; no network)
import build_us_crop_area    # US harvested area by state (USDA NASS annual summary)
import build_crop_signals    # shared crop-signal table for every page (early warning + satellite regions; no network)
import build_trade_risk      # which trade starts at a harvest at Warning or Alert, and who depends on it (no network)
import build_crop_history    # season-so-far VHI and 30-day rain per crop region from the cached histories (no network)
import build_market_briefs   # 2026-12-14: rule-based market briefs per crop and region (Pink Sheet, USDA PSD bulk cached in data/ref)
import build_alerts   # rule-based alert feed (data/alerts.json + Atom data/alerts.xml) over the feeds above
import build_companies
# Build-time AI interpretation per commodity. Consumes commodity_news.json, so it
# MUST stay after the commodity-news ingest step. Provider-agnostic: NEWS_LLM_PROVIDER
# + GROQ_API_KEY / GEMINI_API_KEY / ANTHROPIC_API_KEY. With no key at all it still
# writes a complete deterministic (zero-cost) output and exits 0.
import build_news_interpretation
import build_scenario_profiles
import build_chokepoints_live        # 2026-12-14: PortWatch transits into chokepoints.json; FAOSTAT Black Sea shares into chokepoint_flows.json
import build_commodity_flows_live    # 2026-12-14: atlas balances/rankings from USDA PSD, corridor values from the FAOSTAT trade matrix
import build_standing_events         # 2026-12-14: rule-derived standing crises for the Disturbances board (replaces BASELINE_EVENTS)
import build_enso_reference_numbers  # 2026-12-14: FAO FFPI and observed crop-belt rain refreshed inside enso_econ / enso_regions


def _sst_composites():
    """Past El Niño composites. numpy and scipy are imported here, so a runner without them fails this step only."""
    import build_sst_composites
    return build_sst_composites.main([])


# v20.32 — (label, fn, expected_output_file). The third field is what the
# frontend fetches; safe_run writes an empty envelope there on failure.
STEPS = [
    ("World Bank WDI",         refresh_worldbank.main,          "worldbank_wdi.json"),
    ("World Bank Pink Sheet",  refresh_worldbank_pink_sheet.main, "worldbank_pink_sheet.json"),
    ("FAO FFPI",               refresh_fao_ffpi.main,           "fao_ffpi.json"),
    ("ReliefWeb",              refresh_reliefweb.main,          "reliefweb_alerts.json"),
    ("IPC",                    refresh_ipc.main,                "ipc.json"),
    ("Comtrade",               refresh_comtrade.main,           "comtrade_staples.json"),
    ("Comtrade exports",       refresh_comtrade_partners.main,  "comtrade_exports.json"),   # keyless, a few countries a run
    ("Comtrade imports",       refresh_comtrade_partners.main_imports, "comtrade_imports.json"),
    ("Feeding America",        refresh_feeding_america.main,    "feeding_america_states.json"),
    ("Open-Meteo Weather",     refresh_openmeteo.main,          "openmeteo.json"),
    ("Open-Meteo Flood",       refresh_openmeteo_flood.main,    "openmeteo_flood.json"),
    ("Flood water hotspots",   build_flood_hotspots.main,       "flood_hotspots.json"),
    ("Field weather outlook",  refresh_crop_stress.main,        "crop_stress.json"),
    ("Winter temperatures",    refresh_winter_temps.main,       "ref/winter_temps.json"),  # before every step that reads crop stages
    ("Daily temperatures",     refresh_crop_temps.main,         "ref/crop_temp_days.json"),  # hot and frost days, read by Crop signals
    ("Early-warning weather",  refresh_ew_weather.main,         "ew_weather.json"),
    # Satellite crop signals at the same rows (scripts/_sat_regions.py), read by build_early_warning.py.
    ("Satellite vegetation",   refresh_sat_vegetation.main,     "sat_vegetation.json"),  # NOAA STAR VHI/VCI/TCI
    ("Satellite rain",         refresh_sat_rain.main,           "sat_rain.json"),        # CHIRPS 30d/90d/season
    ("Soil water",             refresh_sat_soil.main,           "sat_soil.json"),        # NOAA CPC daily, 0.5 degree
    ("Satellite fires",        refresh_sat_fires.main,          "sat_fires.json"),       # FIRMS VIIRS 7-day
    ("EDO drought",            refresh_edo_drought.main,        "edo_drought.json"),     # Copernicus EDO CDI, European regions
    ("USGS Water",            refresh_usgs_water.main,         "usgs_water.json"),
    ("OpenAQ Air Quality",     refresh_openaq.main,             "openaq.json"),
    ("Eurostat food HICP",     refresh_eurostat.main,           "eurostat_food.json"),
    ("Eurostat crops",         refresh_eurostat_crops.main,     "eurostat_crops.json"),
    ("FAOSTAT food CPI",       refresh_faostat.main,            "faostat_food.json"),
    ("FAOSTAT FBS shares",     refresh_faostat_fbs.main,        "country_caloric_shares.json"),
    ("FAOSTAT net food trade", refresh_net_food_trade.main,     "net_food_trade.json"),
    ("USDA PSD",               refresh_usda_psd.main,           "usda_psd.json"),
    ("USDA PSD more crops",    refresh_usda_psd.main_more,      "usda_psd_more.json"),
    ("US drought",             refresh_us_drought.main,         "us_drought.json"),      # USDM states + crops in drought
    ("US crop condition",      refresh_us_crop_condition.main,  "us_crop_condition.json"),
    # after both PSD steps: it records where NASS and PSD US totals differ
    ("US crop production",     refresh_us_crop_production.main, "us_crop_production.json"),
    # Derived, no network: needs this run's USDA PSD; the FAOSTAT matrix is checked twice a month by rebuild-models.yml.
    ("Trade atlas live numbers", build_commodity_flows_live.main, "commodity_flows.json"),
    ("ND-GAIN climate",        refresh_ndgain.main,             "ndgain.json"),
    ("ENSO state (CPC)",       refresh_enso.main,               "enso.json"),
    ("ENSO indices",           refresh_enso_indices.main,       "enso_indices.json"),
    ("ENSO bulletins",         refresh_enso_bulletins.main,     "enso_bulletins.json"),
    # v84 -- the observed SST anomaly field for the El Nino map (OISST via ERDDAP).
    ("OISST SST anomaly",      refresh_sst_anomaly.main,        "sst_anomaly.json"),
    ("OISST monthly SST",      refresh_sst_months.main,         "sst_months.json"),
    # Weekly archive: reuses the 30 daily fields the step above just fetched (no second ERDDAP request), so it
    # must run right after it; without them it fails fast and safe_run keeps the last-good file.
    ("OISST weekly SST",       refresh_sst_weeks.main,          "sst_weeks.json"),
    ("WRI Aqueduct water",     refresh_aqueduct.main,           "aqueduct.json"),
    # v83 — the three feeds that give this dashboard a PRESENT tense. Until now
    # the climate component was baseline hydrology (1979-2019) plus 1991-2020
    # normals, the conflict component was annual indices with ACLED contributing
    # to nothing, and food inflation compared 3 months of this year against all
    # of last. None of them could move if something happened this week.
    ("JRC ASAP crop stress",   refresh_asap.main,               "asap.json"),
    ("GDACS hazard events",    refresh_gdacs.main,              "gdacs.json"),
    ("Storms over crops",      build_storm_regions.main,        "storm_regions.json"),   # growing regions of the last crop-signals run
    ("FAOSTAT prod index",     refresh_faostat_prodindex.main,  "faostat_prod_index.json"),
    ("HAPI conflict events",   refresh_hapi_conflict.main,      "hapi_conflict.json"),
    ("WFP market prices",      refresh_wfp_prices.main,         "wfp_prices.json"),  # before RTFP: read by its merge
    ("WB RTFP food prices",    refresh_rtfp.main,               "rtfp.json"),
    ("IMF PortWatch straits",  refresh_portwatch.main,          "portwatch.json"),
    # v84 -- a year of daily transits for the lane chokepoints (same layer, own file).
    ("IMF PortWatch history",  refresh_portwatch.main_history,  "portwatch_history.json"),
    ("Chokepoints (PortWatch join)", build_chokepoints_live.main, "chokepoints.json"),   # derived, no network
    ("INFORM risk index",      refresh_inform.main,             "inform_risk.json"),
    ("WB WGI governance",      refresh_wgi.main,                "wgi.json"),
    ("WB LPI logistics",       refresh_lpi.main,                "lpi.json"),
    ("UNDP HDI",               refresh_hdi.main,                "hdi.json"),
    ("WB CCKP climate",        refresh_cckp.main,               "cckp.json"),
    ("FEWS NET IPC outlook",   refresh_fews.main,               "fews.json"),
    ("HDX HAPI displacement",  refresh_hapi_idps.main,          "hapi_idps.json"),
    ("WB WDI bulk",            refresh_worldbank_bulk.main,     "worldbank_bulk.json"),
    ("WB WFSO",                refresh_wb_wfso.main,            "wb_wfso.json"),
    # Official market-price and crisis-list feeds (2026-09). Keyless, fail-safe,
    # run before "Countries dataset" so a future consumer there sees this cycle's rows.
    ("FAO GIEWS FPMA prices",  refresh_fpma_prices.main,        "fpma_prices.json"),
    ("FPMA El Niño analogs",   refresh_enso_price_analogs.main, "enso_price_analogs.json"),
    # (El Niño price outlook reads the harvest outlook, so it runs after it: see "El Niño price outlook" below.)
    # Own step after the outlook: its rolling-origin test (about 80 s) must not eat the outlook's time, and a failure
    # keeps the last good bands and log (the log is append-only; safe_run never touches it).
    ("Price-risk band",        build_price_risk_band.main,      "enso_price_risk.json"),
    ("Price counterfactual",   build_enso_price_counterfactual.main, "enso_price_counterfactual.json"),  # movement not explained by season, currency or world prices
    ("FAO GIEWS CREA list",    refresh_giews_crea.main,         "giews_crea.json"),
    # Derived, no network: needs IPC, FEWS, GIEWS, HAPI, ASAP, GDACS and FPMA, all above.
    ("Standing crises",        build_standing_events.main,      "standing_events.json"),
    ("IMF food CPI",           refresh_imf_food_cpi.main,       "imf_food_cpi.json"),
    ("FX rates (v23)",         refresh_fx.main,                 "fx_rates.json"),
    # 2026-12-14: moved after FX rates and WB WDI bulk, its two inputs; first in the list it read the previous run's.
    ("WFP per-country",        refresh_wfp_country.main,        "wfp_country.json"),
    # v40 — trade-restriction monitor. Preserve-safe stub: ships empty and never
    # clobbers owner-curated cited entries. restrictionExposure() in the app computes
    # who's exposed live from the atlas; restrictions must be sourced, never fabricated.
    ("Trade restrictions",     refresh_trade_restrictions.main, "trade_restrictions.json"),
    ("Export measures (AMIS)", refresh_trade_policy_reports.main, "trade_policy_reports.json"),
    # v46 — commodity news headlines. Third-party CLAIMS with links, never data:
    # nothing from this feed drives the nowcast or any score. Ships empty when
    # GDELT throttles (routine under CI egress), so it's in EMPTY_OK; the script
    # preserves last-good items rather than blanking them on a zero-item run.
    ("Commodity news",         refresh_commodity_news.main,     "commodity_news.json"),
    ("Reported crop losses",   refresh_crop_reports.main,       "crop_reports.json"),      # reads the commodity news; read by crop signals
    # El Niño wire: ReliefWeb reports, the same publisher feeds, one GDELT query,
    # all asked for the event by name. Keeps last-good items across a bad run.
    ("El Niño news",           refresh_enso_news.main,          "enso_news.json"),
    # Reads the three feeds above (GDACS and ReliefWeb run earlier); marks for the map's 30-day and week stops.
    ("El Niño auto marks",     refresh_enso_auto_events.main,   "enso_auto_events.json"),
    ("El Niño event threads",  build_enso_event_threads.main,   "enso_event_threads.json"),   # after GDACS, ReliefWeb, news and auto marks
    ("CPC strength odds",      refresh_cpc_strengths.main,      "enso_strengths.json"),
    ("CPC RONI outlook",       refresh_cpc_roni_outlook.main,   "enso_strengths.json"),
    # 2026-12-15: the three shipping feeds (small JSON/CSV reads, seconds each) run ahead of the heavy rain steps. The
    # 15 Dec 01:10 refresh committed no gauges, ports or freight while the rain files grew by ~240k lines, so the
    # Shipping lens showed 14 Dec levels; placed after the rain they are the first to fall to the run budget.
    ("Shipping gauges",        refresh_shipping_gauges.main,    "enso_gauges.json"),
    ("Import ports",           refresh_import_ports.main,       "enso_ports.json"),
    ("Grain freight (USDA)",   refresh_enso_freight.main,       "enso_freight.json"),
    # Observed rain now: 30 CPC daily files (~55 MB of Range requests, ~1 min) against the
    # committed 1991-2020 normal in data/ref, plus the CHIRPS fill for cells CPC leaves blank
    # (three 66 MB CHC files, capped at chirps_rain_fill.BUDGET_S; on its failure the CPC layers
    # are written without it). On a CPC failure safe_run keeps the last-good file.
    ("CPC observed rain",      refresh_rain_anomaly.main,       "rain_anomaly.json"),
    # Weekly archive: reuses the CPC days and the CHIRPS pentad the step above just read (a few more CPC days and,
    # about once a week, one CHIRPS pentad of its own), so it must run right after it; without them it fails fast
    # and safe_run keeps the last-good file.
    ("CPC weekly rain",        refresh_rain_weeks.main,         "rain_weeks.json"),
    ("Monthly rain",           refresh_rain_months.main,        "rain_months.json"),
    # NMME seasonal outlook maps: a monthly upstream (~8th), so most runs only re-stamp; it runs after the observed
    # rain because the drought outlook carries the months already observed into its first forecast months.
    # On an upstream failure safe_run keeps the last-good file.
    # Past El Niño winters by strength class (Ocean map slider; the outlook below reads its grids). A cheap
    # check of ONI, ERSST and PREC/L re-stamps the file; a completed winter or a revision rebuilds it (~1 min).
    ("Past El Niño composites", _sst_composites,                "sst_composites.json"),
    ("NMME seasonal outlook",  refresh_seasonal_outlook.main,   "seasonal_outlook.json"),
    # Derived, no network: reads the feeds above and the fitted model, so it runs after them.
    # Order follows scripts/pipeline_dag.py: exposure (model + PSD) -> outlook -> distribution -> replacement -> price outlook -> changes.
    # Hand-run, NOT here: build_enso_model / neutral (FAOSTAT + USDA bulks, scipy), hindcast, portfolio hindcast, access thresholds
    # (scipy), forecast skill (yearly IRI scrape). Each carries _meta.hand_run + next_review_due; validate_data warns when overdue.
    # Before the outlook, which copies each region's `quantified` text: FFPI and observed crop-belt rain into the curated files.
    ("El Niño curated numbers", build_enso_reference_numbers.main, "enso_regions.json"),
    ("El Niño exposure",       build_enso_exposure.main,        "enso_exposure.json"),
    ("El Niño outlook",        build_enso_outlook.main,         "enso_outlook.json"),
    # Needs numpy (lazy import: the step fails fast without it and the last good file stays). The FAOSTAT-derived pair
    # residuals come from the committed data/ref/enso_pair_residuals.json, keyed to enso_model.json.
    ("El Niño distribution",   build_enso_distribution.main,    "enso_distribution.json"),
    ("El Niño replacement",    build_enso_replacement.main,     "enso_replacement.json"),
    ("El Niño price outlook",  build_enso_price_outlook.main,   "enso_price_outlook.json"),
    # Derived, no network: must run after every El Niño step above (it snapshots their outputs). Also appends data/enso_snapshots.json.
    ("El Niño what changed",   build_enso_changes.main,         "enso_changes.json"),
    # 2026-12-14: Early warning moved up from after "Daily summary": "Countries dataset" reads its rows (and the
    # satellite files above) for crop condition now, which feeds the displayed score. All its inputs run above.
    # Still before Market briefs and Alerts, which read its Warning/Alert rows.
    ("US crop area",           build_us_crop_area.main,         "ref/us_state_crop_area.json"),   # before the two readers below
    ("Early warning",          build_early_warning.main,        "early_warning.json"),
    # 2026-12-15: after Early warning (reads its rows) and the satellite, El Niño and price steps above.
    ("Crop signals",           build_crop_signals.main,         "crop_signals.json"),
    ("Trade at risk",          build_trade_risk.main,           "trade_risk.json"),     # joins Crop signals with the trade matrix
    ("Crop history",           build_crop_history.main,         "crop_history.json"),   # 2026-12-16: region view sparklines
    ("Countries dataset",      build_countries_dataset.main,    "countries.json"),
    # v23 — re-verify trade fields (suppliers/supPct/imports/exports) from the
    # Comtrade pulls, patching countries.json AFTER it's built. Must run after
    # "Countries dataset". build_fields.build() is the entrypoint.
    ("Trade re-verify (v23)",  _trade_build_fields.build,       "reverify_records.json"),
    # v41 — Trade re-verify above rewrites supplier/import panels with the Comtrade
    # homepage URL and no trade_scope; this step re-derives the query-level source_url
    # and trade_scope from each row's own metadata so the displayed lineage stays honest
    # every cron (not just after a manual --apply). Refuses to write on assertion failure;
    # the downstream validate_data gate then catches any missing trade_scope.
    ("Trade lineage honesty (v41)", _trade_honesty_remediation.build, "countries.json"),
    ("Nowcast build",          build_nowcast.main,              "nowcast.json"),
    ("Displayed FDRS",         build_countries_dataset.publish_displayed, "countries.json"),
    # v40 — structural validation (runs after the nowcast so its structural+nowcast
    # tier scores this run's nowcast, not the previous one) of FDRS against independent IPC/FEWS crisis ground
    # truth (ROC-AUC / Spearman / hits+misses). Keeps data/fdrs_validation.json fresh so
    # the methodology whitepaper and any in-app credibility surface stay current.
    ("FDRS validation",        validate_fdrs.main,              "fdrs_validation.json"),
    # v40 — daily point-in-time snapshot of the structural FDRS (idempotent/preserve-safe);
    # builds the immutable history the hindcast/validation needs. Runs after "Displayed
    # FDRS" so each entry can also record structural (fdrs_displayed_base), displayed and
    # the re-based f2030 — "Countries dataset" drops the displayed tier until then.
    ("FDRS snapshot",          snapshot_fdrs.main,              "fdrs_history.json"),
    ("Daily summary",          build_daily_summary.main,        "daily_summary.json"),
    ("Market briefs",          build_market_briefs.main,        "market_briefs.json"),  # after Early warning (reads its Alert/Warning rows)
    ("Alerts",                 build_alerts.main,               "alerts.json"),
    ("Page facts",             build_page_facts.main,           "page_facts.json"),      # text version of each page for AI search engines (middleware.js)
    ("Source manifest",        build_source_manifest.main,      "source_manifest.json"),
    ("Companies aggregate",    build_companies.main,            "companies.json"),
    # v23 — modeled origin overlay (USDA PSD × disclosed footprint). After companies.
    ("Company overlay (v23)",  build_company_overlay.main,      "company_overlay.json"),
    # Build-time commodity interpretation. MUST run AFTER the commodity-news ingest
    # step (it reads data/commodity_news.json) and after the price/balance feeds it
    # summarises. No client-side key: the provider key lives in Actions secrets and
    # only the finished text is committed. Every number in the output is computed in
    # Python and the model's prose is regex-validated against it, so a cheap free-tier
    # model cannot introduce a figure.
    ("Commodity interpretation", build_news_interpretation.main, "commodity_interpretation.json"),
    # Per-article notes: their own step and timeout, so a slow model queue in the step
    # above can no longer stop them being written.
    ("Article notes", build_news_interpretation.main_articles, "commodity_article_notes.json"),
    ("Scenario profiles",      build_scenario_profiles.main,    "scenario_profiles.json"),
]


# Strict failure mode kicks in only when a substantial chunk of the pipeline is
# broken — one or two failures (e.g. an upstream API hiccup; feed isolation
# preserves last-good data) shouldn't tank the daily commit + Vercel redeploy.
# More than this means something structural is broken and the workflow status
# should reflect that.
FAIL_THRESHOLD = 4


def _fpma_down(failed_labels):
    """The failed steps whose output is on its last good copy because FPMA had no usable prices or gave no answer at all."""
    def why(filename):
        mark = ((stored(filename) or {}).get("_meta") or {}).get("kept_last_good")
        return str(mark.get("reason") or "") if isinstance(mark, dict) else ""
    return [s[0] for s in STEPS if s[0] in failed_labels
            and why(s[2]).startswith(("FPMA ", "refresh failed: NoAnswer: GET https://fpma.fao.org/"))]


# Feeds that legitimately ship an empty payload — key-gated or upstream-blocked —
# so the post-flight audit must not count their empty envelope as "missing":
#   openaq.json             OPENAQ_API_KEY-gated
#   ndgain.json             upstream bulk download sits behind a browser-session
#                           redirect (see the feed's own _meta.notes)
#   trade_restrictions.json ships-empty-by-design preserve-safe stub (v40 note
#                           on the step above); entries are owner-curated
#   commodity_news.json     GDELT throttles per-IP under CI egress; a fully
#                           throttled run legitimately yields zero items (v46)
# (v90: nasa_firms.json, acled.json and wfp_hungermap.json are retired, not refreshed — see
#  build_source_manifest.py.)
EMPTY_OK = {"openaq.json", "ndgain.json",
            "trade_restrictions.json", "commodity_news.json", "enso_news.json",
            "trade_policy_reports.json", "storm_regions.json"}   # no measure or no storm is a real answer

# Outputs that legitimately do not exist at all on a first run. v46: the
# interpretation step does NOT skip when no provider key is set — it degrades
# to deterministic templates and still writes the file with
# status=deterministic_only. Keys are resolved GROQ_API_KEY -> GEMINI_API_KEY
# -> ANTHROPIC_API_KEY (build_news_interpretation.PROVIDER_PRIORITY), so a
# missing key changes the prose, never the file's presence.
OPTIONAL_OUTPUTS = {"commodity_interpretation.json", "commodity_article_notes.json"}

# v73 — per-step wall-clock overrides. The Comtrade retry-queue (v45) makes
# ~290 sequential calls at 1.5s throttle plus 30s backoffs on every 429, so the
# default 900s cap kills it before the queue drains — every CI run since the
# dedup fix landed hit [TIMEOUT] and kept serving the pre-dedup (over-counted)
# file. 2700s covers the observed worst case (~55 rate-limited calls × up to
# 3 × 30s backoff) with headroom; all other steps keep the 900s default.
STEP_TIMEOUTS = {"Comtrade": 2700, "Commodity interpretation": 900, "Article notes": 900,  # ~55 model calls at 6 s spacing
                 "CPC observed rain": 450,  # CPC ~30 s (4 parallel Range requests, 2026-12-15) + the CHIRPS fill's 150 s budget
                 "Price-risk band": 600,
                 "Field weather outlook": 420,  # 2026-12-15: ERA5 season-to-date batched (3 requests, ~15 s locally), own 300 s deadline
                 "Winter temperatures": 600,  # own 500 s budget; no request unless a region is new
                 "Early-warning weather": 600,  # EC46 in 6 requests + batched ERA5 recent data; one new ERA5 history point (~200 s with pauses) only when 330 s of its own 420 s deadline remain; 2026-12-14: 40 -> 56 rows
                 "Satellite rain": 600,  # own 540 s read budget (2026-12-15: 20 pentads a run for backfills); normally one new pentad or none
                 # 2026-12-14 review: these four ran close to the 300 s default (many year files, NOAA provinces,
                 # FIRMS satellites, PSD/Pink downloads in the briefs)
                 "Market briefs": 600, "WFP market prices": 600, "Satellite vegetation": 600, "Satellite fires": 600,
                 # 2026-12-14 audit: CHIRPS gives each month its own 150 s budget, and the bulk FAOSTAT pulls run
                 # patient retries (15+30+60+120 s) that a 300 s cap cut off before the second attempt.
                 "CPC weekly rain": 600,  # 2026-12-22: CPC days for four weeks + the 150 s CHIRPS budget ran past the 300 s default
                 "Monthly rain": 600, "FAOSTAT net food trade": 600, "FAOSTAT food CPI": 600,  # forecast pull + at most one new ERA5 history point (~200 s with pauses)
                 "Past El Niño composites": 600,
                 # 2026-12-21: ~1500 FPMA series in ~20 sequential requests (7-14 s each, server throttles
                 # parallel); the collector stops new batches at 400 s and every request at 450 s.
                 # 2026-12-21: Open-Meteo Flood retries a minute-limit (up to 65 s a wait); own budget 210 s, 30 s under this
                 "Open-Meteo Flood": 240,
                 "FAO GIEWS FPMA prices": 480}  # a cold rebuild reads ~100 MB of ERSST and PREC/L  # ~80 s of rolling-origin quantile fits, plus the FPMA, Pink Sheet and ONI pulls


# v79 — GLOBAL WALL-CLOCK BUDGET.
#
# The refresh had not committed since 2026-08-03: every scheduled run failed and
# the whole site went stale, news included. The cause is arithmetic, not a
# broken feed. There are 46 steps and each may burn the per-step timeout before
# safe_run gives up, so a run where a handful of upstreams hang can spend
# 9 x 15min = 135 min just waiting — past the workflow's 120-minute ceiling.
# GitHub then kills the job mid-pipeline, so validate / QA / commit never run.
# Nothing names a bad feed; the run simply vanishes and every dataset ages
# together. Exactly the silent-staleness failure this project keeps designing
# against.
#
# Per-step caps alone cannot bound a 46-step total, so this caps the SUM. Once
# the budget is spent the remaining feeds are skipped rather than started.
# safe_run already preserves last-good data, so a skipped feed goes honestly
# stale instead of empty — and, critically, the run always reaches the gates and
# the commit step, so whatever DID refresh actually ships.
#
# Skipped steps still count as failures, so the exit gate and the workflow email
# fire as before. The goal is not to hide the problem; it is to stop one slow
# upstream from silently freezing every other feed on the site.
RUN_BUDGET_SECONDS = int(os.environ.get("FOODSHIELD_RUN_BUDGET", "5400"))  # 90 min

# 2026-12-14 — steps that still run after the budget is spent. "Displayed FDRS" is local (node, seconds) and stamps
# countries.json with hashes of its input files. Run 49200389959 spent 5430 s (budget gone), so it was skipped after the
# feeds had rewritten usda_psd.json etc.; validate_data's honesty gate then fails all 264 rows ("displayed input versions
# differ from current files", reproduced locally) and nothing that DID refresh is committed. Re-stamping from whatever
# files are on disk takes under a second and is always honest.
ALWAYS_RUN = {"Displayed FDRS"}


# 2026-12-24 - a second try later in the same run. That day five publishers were silent for 20 minutes while the run
# went on for another half hour. Label -> the steps that read its file and had already run by then. The pass comes just
# before RETRY_BEFORE: after the last download, and before the builders that read these files for scores and warnings.
# Left out on purpose: "Commodity news" also reads gdacs.json, for one of its importance rules, but asks many news hosts.
RETRY_BEFORE = "El Niño curated numbers"
RETRY = {
    "USDA PSD": ("US crop production", "Trade atlas live numbers"), "USDA PSD more crops": ("US crop production",), "US crop condition": (), "US crop production": (),
    "OISST SST anomaly": (), "OISST monthly SST": ("OISST weekly SST",), "JRC ASAP crop stress": ("Standing crises",),
    "GDACS hazard events": ("Standing crises", "El Niño auto marks", "El Niño event threads"),
    # 29 Dec 2026: PortWatch's shared per-minute quota was spent, which failed these three and the join, and the run went red
    "IMF PortWatch straits": ("Chokepoints (PortWatch join)",), "IMF PortWatch history": (), "Import ports": (),
}
RETRY_SECONDS = 600             # for the whole pass
RETRY_LEAVES_SECONDS = 900      # of the run budget for the steps after it (they took 11 minutes on 24 Dec 2026)


def retry_missed(failed_labels, run_step, seconds_left):
    """Run the failed RETRY steps once more, and after a success the steps that read them. Returns the labels that now
    succeeded. run_step(label, timeout) -> bool; seconds_left() is what remains of the run budget."""
    started, recovered, readers, tried = time.monotonic(), [], [], []
    room = lambda: min(RETRY_SECONDS - (time.monotonic() - started), seconds_left() - RETRY_LEAVES_SECONDS)
    for label in RETRY:
        if label not in failed_labels:
            continue
        if room() < 30:
            print(f"[SKIP] second try of {label}: no time left in this run")
            continue
        print(f"[RETRY] {label}")
        tried.append(label)
        if run_step(label, int(min(room(), DEFAULT_STEP_TIMEOUT))):
            recovered.append(label)
            readers += [r for r in RETRY[label] if r not in readers]
    for label in (s[0] for s in STEPS if s[0] in readers and s[0] not in tried):
        ok = run_step(label, DEFAULT_STEP_TIMEOUT)
        if ok and label in failed_labels:
            recovered.append(label)
        elif not ok and label not in failed_labels:
            failed_labels.append(label)
    return recovered


def main():
    failures = 0
    failed_labels = []
    skipped_labels = []
    run_started = time.monotonic()
    by_label = {s[0]: s for s in STEPS}

    def again(label, timeout):
        return safe_run(label, by_label[label][1], output_name=by_label[label][2], timeout=timeout)

    for step in STEPS:
        if step[0] == RETRY_BEFORE and failed_labels:
            left = lambda: RUN_BUDGET_SECONDS - (time.monotonic() - run_started)
            for label in retry_missed(failed_labels, again, left):
                failed_labels.remove(label)
            failures = len(failed_labels)
        elapsed = time.monotonic() - run_started
        if elapsed > RUN_BUDGET_SECONDS and step[0] not in ALWAYS_RUN:
            label_only = step[0]
            skipped_labels.append(label_only)
            failures += 1
            failed_labels.append(label_only)
            print(f"[SKIP] {label_only} — run budget ({RUN_BUDGET_SECONDS}s) "
                  f"exhausted at {elapsed:.0f}s; keeping last-good data so the "
                  f"run still reaches validation and commit")
            continue
        # Tolerate the legacy 2-tuple form during the rollout, but new code uses 3-tuples.
        if len(step) == 3:
            label, fn, output = step
        else:
            label, fn = step
            output = None
        # safe_run catches everything internally and returns True/False; the
        # except arms are belt-and-braces for anything that escapes it.
        #
        # v79 — clamp this step's cap to whatever budget is left. Checking the
        # budget only BEFORE a step is not sufficient: Comtrade carries a 2700s
        # override, so starting it at minute 89 would run to minute 134 and blow
        # the 120-min ceiling anyway — the exact failure the budget exists to
        # prevent. Clamping makes the total genuinely bounded rather than
        # bounded-until-the-last-long-step.
        remaining = max(120 if step[0] in ALWAYS_RUN else 30, int(RUN_BUDGET_SECONDS - (time.monotonic() - run_started)))
        step_timeout = min(STEP_TIMEOUTS.get(label, DEFAULT_STEP_TIMEOUT), remaining)
        try:
            ok = safe_run(label, fn, output_name=output, timeout=step_timeout)
        except SystemExit:
            ok = False
        except Exception:
            ok = False
            traceback.print_exc()
        if not ok:
            failures += 1
            failed_labels.append(label)

    # A source that gave no answer, about a file not behind its release calendar (_schedule.py), is reported but does not
    # turn the run red. Any other failure does (_common._stamp_kept decides).
    on_schedule = [s[0] for s in STEPS if s[0] in failed_labels and s[0] not in skipped_labels
                   and s[2] in MISSED_ANSWERS and _schedule.readers_may_use(s[2], stored(s[2]))]
    if on_schedule:
        failures -= len(on_schedule)
        failed_labels = [x for x in failed_labels if x not in on_schedule]
        maybe = [s[0] for s in STEPS if s[0] in on_schedule and _schedule.may_be_out(s[2], stored(s[2]))]
        print(f"\n=== No answer from the source, no release due yet: {[x for x in on_schedule if x not in maybe]}")
        print(f"=== No answer from the source, and a new release may be out: {maybe}")

    # v20.32 — Post-flight audit. Every step is supposed to leave a NON-TRIVIAL
    # payload at data/<output> (safe_run preserves last-good data on failure, so
    # an empty stub means the feed has never worked). Mere file existence is not
    # enough — a stub envelope would pass that while the frontend shows nothing.
    # Feeds in EMPTY_OK legitimately ship empty and are exempt from the
    # non-trivial requirement (but must still exist).
    expected_files = [s[2] for s in STEPS
                      if len(s) == 3 and s[2] not in OPTIONAL_OUTPUTS]
    missing = [f for f in expected_files
               if not (DATA_DIR / f).exists()
               or (f not in EMPTY_OK and not _has_existing_data(f))]
    present = len(expected_files) - len(missing)
    print(f"\n=== Done — {len(STEPS) - failures}/{len(STEPS)} steps succeeded ===")
    if failed_labels:
        print(f"=== Failed steps: {failed_labels}")
    if skipped_labels:
        print(f"=== Skipped (run budget exhausted): {skipped_labels}")
        print("=== These kept their previous data. If this list is non-empty on "
              "consecutive runs, a slow upstream is crowding out the tail of the "
              "pipeline — reorder STEPS or raise FOODSHIELD_RUN_BUDGET.")
    print(f"=== Output audit — {present}/{len(expected_files)} expected files present with data ===")
    if missing:
        print(f"=== Missing/empty files: {missing}")
    # Soft-fail, loudly: the consistency checker prints every mismatch between derived files and their inputs, but a
    # mismatch never blocks the commit (honest degradation; the gate test and validate_data are the authoritative stops).
    try:
        import check_consistency
        check_consistency.main(["--soft"])
        if any(r[0] == "FAIL" for r in check_consistency.check_all()):
            print("!!! CONSISTENCY FAILURES above: derived El Niño files disagree with their inputs or each other !!!")
    except Exception as e:  # noqa: BLE001
        print(f"!!! consistency check could not run: {type(e).__name__}: {e}")
    # One service that is down is one failure, however many files read it. 27 Dec 2026: an empty FPMA answer failed four price files
    # and turned an otherwise complete run red. Only a kept file whose own marker names FPMA is grouped; a crash still counts on its own.
    fpma = _fpma_down([x for x in failed_labels if x not in skipped_labels])   # a skipped step carries an older marker
    if len(fpma) > 1:
        failures -= len(fpma) - 1
        print(f"=== FAO FPMA gave no usable prices; counted as one failure: {fpma}")
    if failures > FAIL_THRESHOLD:
        print(f"=== {failures} steps failed (> {FAIL_THRESHOLD}); exiting non-zero ===")
        sys.exit(1)
    if len(missing) > 4:
        print(f"=== >4 expected outputs missing/empty; exiting non-zero ===")
        sys.exit(1)
    sys.exit(0)


if __name__ == "__main__":
    main()
