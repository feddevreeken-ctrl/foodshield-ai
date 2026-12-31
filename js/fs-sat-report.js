/* FoodShield - Satellite mode: find a place, click the map, read its report (2026-12-15).
   Reads the classes the collectors write (data/sat_vegetation.json, sat_rain.json, sat_fires.json: class, class_label,
   colour, trend, data_date, meaning; rule table in each file's "classes"). The page never classifies a reading itself.
   - Search: our own covered places first (59 crop regions, NOAA provinces, countries, crops). Any other place goes to
     OpenStreetMap Nominatim (at most one request a second, after typing stops), and the report names the nearest
     covered region and its distance. No reading is ever made up for a point we do not cover.
   - Map: each covered region is a thin 2-degree outline around its point (the box the fire counts use), coloured by
     its VHI class; hover names it, click opens its report. A click elsewhere in a country opens the country report.
   - URL: ?sat_q=<region id> or ?sat_q=iso:<ISO3> so a report can be shared. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var fmt = function (s) { var d = new Date(String(s || '').slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? String(s || 'n/a') : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  var fmtShort = function (s) { var d = new Date(String(s || '').slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? String(s || 'n/a') : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }); };
  var map = function () { return window.Globe && Globe.state && Globe.state.map; };
  var LC = window.FSCrop.colour;   /* single level palette: js/fs-crop-signal.js */
  var LV = { alert: ['Alert', LC.alert], warning: ['Warning', LC.warning], monitor: ['Raised risk', LC.monitor], watch: ['Early sign', LC.watch], none: ['No flag', LC.none], no_data: ['No data', LC.no_data] };
  var CROP = { corn: 'maize', soybeans: 'soybeans', palm_oil: 'palm oil', sugarcane: 'sugarcane', groundnuts: 'groundnuts', lemons_limes: 'lemons and limes' };
  /* A crop name as a link to its Commodities page: the one shared mapping (FSCrop.cropLink), plain text when the crop has no page. */
  var cropA = function (c, label) { return window.FSCrop && FSCrop.cropLink ? FSCrop.cropLink(c, label) : (typeof fsCropLink === 'function' ? fsCropLink(c, label) : esc(label)); };
  var cropName = function (c) { return CROP[c] || String(c || '').replace(/_/g, ' '); };

  /* Styles: js/fs-sat-crops.js (FSSatCrops.reportCss), injected there before this file runs. */
  var D = { p: null, p2: null, meta: {}, cal: {}, calMeta: {}, mkt: {}, enso: {}, fail: {}, kept: {}, veg: {}, rain: {}, fires: {}, ew: {}, eww: {}, cc: {}, news: [], gdacs: [], rows: [], idx: [] };
  var R = { layer: null, open: null, last: 0, timer: 0, hover: null, seq: 0 };

  /* A feed that failed, or that its collector kept from an earlier run (_meta.kept_last_good), is recorded and shown as
     "feed unavailable" / "kept from <date>: <reason>", never as an empty "No ..." statement. */
  function get(p) {
    var n = p.replace(/^data\//, '').replace(/\.json$/, '');
    return fetch(p).then(function (r) { if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); }).then(function (j) {
      var m = (j && j._meta) || {}; D.meta[n] = m;
      if (m.kept_last_good) D.kept[n] = { from: m.generated_at, reason: m.kept_last_good.reason || 'collector failed' };
      return (j && j.data) || j || {};
    }).catch(function (e) { D.fail[n] = String((e && e.message) || e); return {}; });
  }
  function feedNote(n) { return D.fail[n] ? 'feed unavailable' : (D.kept[n] ? 'kept from ' + fmt(D.kept[n].from) + ': ' + D.kept[n].reason : ''); }
  function feedLine(n, label) { var t = feedNote(n); return t ? '<div class="fsr-s fsr-feed">' + esc(label) + ' ' + esc(t) + '</div>' : ''; }
  function emptyOr(n, text) { return D.fail[n] ? '<p class="fsr-e">' + esc(n.replace(/_/g, ' ')) + ' feed unavailable.</p>' : '<p class="fsr-e">' + esc(text) + '</p>' + feedLine(n, n.replace(/_/g, ' ') + ':'); }
  function load() {
    if (D.p) return D.p;
    D.p = Promise.all(['sat_vegetation', 'sat_rain', 'sat_fires', 'early_warning', 'ew_weather', 'countries', 'commodity_news', 'gdacs'].map(function (n) { return get('data/' + n + '.json'); })).then(function (r) {
      D.veg = r[0]; D.rain = r[1]; D.fires = r[2]; D.ew = r[3];
      (r[4].rows || []).forEach(function (x) { D.eww[x.id] = x; }); D.ewwIssued = r[4].issued;
      D.cc = (r[5].countries) || {};
      D.news = Array.isArray(r[6].stories) ? r[6].stories : [];
      D.gdacs = Object.keys(r[7] || {}).map(function (k) { return r[7][k]; }).filter(function (e) { return e && e.is_current && isFinite(e.lat) && isFinite(e.lng); });
      var vr = D.veg.regions || {};
      D.rows = Object.keys(vr).map(function (id) { return vr[id]; });
      buildIndex();
    });
    return D.p;
  }
  /* Context for the reports, fetched on the first report only (crop calendars, market briefs, El Niño outlook). */
  function load2() {
    if (D.p2) return D.p2;
    D.p2 = Promise.all(['crop_calendars', 'market_briefs', 'enso_outlook'].map(function (n) { return get('data/' + n + '.json'); })).then(function (r) {
      D.cal = r[0]; D.calMeta = D.meta.crop_calendars || {}; D.mkt = r[1]; D.enso = r[2]; D.ensoAt = (D.meta.enso_outlook || {}).generated_at;
    });
    return D.p2;
  }
  function cname(iso) {
    var r = (D.ew.rows || []).filter(function (x) { return x.iso === iso; })[0];
    return (r && r.country) || ((D.veg.countries || {})[iso] || {}).country_name || (typeof _nameFromISO === 'function' && _nameFromISO(iso)) || iso;
  }
  function buildIndex() {
    var idx = [], seen = {};
    D.rows.forEach(function (r) {
      var inArea = fold(r.area).indexOf(fold(cropName(r.crop))) >= 0;
      idx.push({ t: 'region', id: r.id, label: inArea ? r.area : r.area + ' · ' + cropName(r.crop), sub: cname(r.iso) + (r.name && r.name !== r.area ? ' · ' + r.name : ''), key: [r.area, r.name, r.crop, cropName(r.crop), cname(r.iso)].join(' ') });
      if (r.name && !seen['p:' + r.series_key] && r.level === 'admin1') { seen['p:' + r.series_key] = 1; idx.push({ t: 'region', id: r.id, label: r.name, sub: 'Province · ' + cname(r.iso), key: r.name + ' ' + cname(r.iso) }); }
    });
    var isos = {}; Object.keys(D.veg.countries || {}).forEach(function (k) { isos[k] = 1; }); D.rows.forEach(function (r) { isos[r.iso] = 1; });
    Object.keys(isos).forEach(function (k) { idx.push({ t: 'country', id: 'iso:' + k, label: cname(k), sub: 'Country', key: cname(k) + ' ' + k }); });
    var crops = {}; D.rows.forEach(function (r) { crops[r.crop] = 1; });
    Object.keys(crops).forEach(function (c) { idx.push({ t: 'crop', id: 'crop:' + c, label: cropName(c), sub: 'Crop · ' + D.rows.filter(function (r) { return r.crop === c; }).length + ' regions', key: cropName(c) + ' ' + c }); });
    D.idx = idx;
  }
  var fold = function (s) { return String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); };
  function search(q) {
    q = fold(q).trim(); if (!q) return [];
    var words = q.split(/\s+/);
    return D.idx.map(function (e) {
      var k = fold(e.key + ' ' + e.label), l = fold(e.label);
      if (!words.every(function (w) { return k.indexOf(w) >= 0; })) return null;
      return { e: e, s: (l.indexOf(q) === 0 ? 0 : 1) + (e.t === 'country' ? 0 : e.t === 'region' ? 0.2 : 0.4) };
    }).filter(Boolean).sort(function (a, b) { return a.s - b.s; }).slice(0, 8).map(function (x) { return x.e; });
  }

  /* ---------- readings ---------- */
  /* 2026-12-15 (owner: "improve the country reports"): built for a grain buyer. A lead line, then what the satellites
     say per covered region (worst first), crops in season, early warning with the 46-day odds, trade and price context,
     news. Every figure carries its source and date; a feed that did not load says so. */
  function rec(file, id) { return ((D[file] || {}).regions || {})[id] || null; }
  function chip(r, fallback, pre) {
    if (!r || !r.class_label) return '<span class="fsr-c is-none">' + esc((pre ? pre + ': ' : '') + (fallback || 'no reading')) + '</span>';
    return '<span class="fsr-c" style="--c:' + esc(r.colour || '#888') + '"' + (r.data_date ? ' title="as of ' + esc(fmt(r.data_date)) + '"' : '') + '><i></i>' + esc((pre ? pre + ': ' : '') + r.class_label) + '</span>';
  }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /* Worst first: lower = worse. Drought classes lead; rain extremes either way; a jump in fires next. */
  var RANK = { v: { exceptional: 0, extreme: 1, severe: 2, moderate: 3, stressed: 4, normal: 6, favorable: 7 },
               r: { extremely_dry: 1, extremely_wet: 1, severely_dry: 2, very_wet: 3, moderately_dry: 4, moderately_wet: 5, near_normal: 7 },
               f: { much_higher: 3, higher: 5 } };
  function worst(id) {
    var c = [['v', rec('veg', id)], ['r', rec('rain', id)], ['f', rec('fires', id)]].filter(function (p) { return p[1]; }).map(function (p) {
      var k = RANK[p[0]][p[1].class]; return { k: k == null ? 8 : k, m: p[1].meaning || '', l: ({ v: 'VHI ', r: 'rain ', f: 'fires ' })[p[0]] + (p[1].class_label || 'no reading'), d: p[1].data_date }; }).sort(function (a, b) { return a.k - b.k; });
    return { k: c.length ? c[0].k : 9, l: c.length ? c[0].l : '', d: c.length ? c[0].d : '', m: (c.filter(function (x) { return x.m; })[0] || {}).m || '' };
  }
  var srcVeg = function () { return 'VHI: NOAA STAR, week to ' + fmt(D.veg.data_date); }, srcRain = function () { return 'Rain: CHIRPS SPI, 30 days to ' + fmt(D.rain.data_date); },
      srcFire = function () { return 'Fires: NASA FIRMS VIIRS, 7 days to ' + fmt(D.fires.data_date); };
  /* The focus region of a region report also shows its numbers, each linked to its source. */
  function detail(id) {
    var v = rec('veg', id), r = rec('rain', id), f = rec('fires', id), out = [], a = function (u, t) { return /^https?:/.test(u || '') ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + t + '</a>' : t; };
    if (v && v.vhi != null) out.push(a(v.source_url, 'VHI ' + Math.round(v.vhi)) + (v.vhi_pct_1991_2020 != null ? ', percentile ' + Math.round(v.vhi_pct_1991_2020) + ' for the week (1991-2020)' : '') + (v.change_4w != null ? ', ' + (v.change_4w > 0 ? '+' : '') + Math.round(v.change_4w) + ' in 4 weeks' : ''));
    if (r && r.spi_30d != null) out.push(a(r.source_url, 'SPI ' + (r.spi_30d > 0 ? '+' : '') + r.spi_30d.toFixed(1)) + (r.season_pct_of_normal != null ? ', season so far ' + r.season_pct_of_normal + '% of normal' : ''));
    var n = f && ((f.days_7 || {}).count != null ? f.days_7.count : f.count_7d);
    if (n != null) out.push(n + (n === 1 ? ' fire detection' : ' fire detections') + (f.last_year_7d != null ? ' (' + f.last_year_7d + ' same week last year)' : ''));
    return out.length ? '<div class="fsr-rv">' + out.join(' · ') + '</div>' : '';
  }
  function regionRow(x, focus) {
    var w = worst(x.id);
    return '<div class="fsr-row"><div class="fsr-rt"><button type="button" class="fsr-go" data-satq="' + esc(x.id) + '">' + esc(x.area) + '</button><span class="fsr-s">' + cropA(x.crop, cropName(x.crop)) + '</span></div>' +
      '<div class="fsr-chips">' + chip(rec('veg', x.id), D.fail.sat_vegetation ? 'feed unavailable' : '', 'VHI') + chip(rec('rain', x.id), D.fail.sat_rain ? 'feed unavailable' : '', 'Rain') + chip(rec('fires', x.id), D.fail.sat_fires ? 'feed unavailable' : '', 'Fires') + '</div>' +
      (focus ? detail(x.id) : '') + (w.m ? '<div class="fsr-m">' + esc(w.m) + '</div>' : '') + '</div>';
  }
  /* Stage from the USDA IPAD calendar months: harvest, planting, growing (between them) or out of season. */
  function stageOf(cal, m) {
    var P = cal.plant || [], H = cal.harvest || [];
    if (H.indexOf(m) >= 0) return P.indexOf(m) >= 0 ? 'planting and harvest' : 'harvest';
    if (P.indexOf(m) >= 0) return 'planting';
    if (cal.perennial) return 'between harvests';
    for (var i = 1; i < 12; i++) { var n = (m + i - 1) % 12 + 1; if (H.indexOf(n) >= 0) return 'growing'; if (P.indexOf(n) >= 0) return null; }
    return null;
  }
  function cropsHtml(iso, only) {
    if (D.fail.crop_calendars) return { html: '<p class="fsr-e">Crop calendar feed unavailable.</p>', crops: [] };
    var cal = (D.cal || {})[iso]; if (!cal) return { html: '<p class="fsr-e">No USDA crop calendar for this country in our data.</p>', crops: [] };
    var now = new Date(), m = now.getUTCMonth() + 1, on = [], off = [];
    Object.keys(cal).filter(function (c) { return !only || only.indexOf(c) >= 0; }).forEach(function (c) { var st = stageOf(cal[c], m); (st ? on : off).push({ c: c, st: st }); });
    var share = function (c) {
      var rs = (D.ew.rows || []).filter(function (r) { return r.iso === iso && r.crop === c && r.production_share != null; });
      if (!rs.length) return '';
      var lap = rs.some(function (a, i) { return rs.some(function (b, j) { return j > i && Math.abs(a.lat - b.lat) < 2 && Math.abs(a.lon - b.lon) < 2; }); });
      var t = rs.reduce(function (s, r) { return s + r.production_share; }, 0), mx = Math.max.apply(null, rs.map(function (r) { return r.production_share; }));
      var pc = function (v) { return (v * 100 >= 10 ? Math.round(v * 100) : (v * 100).toFixed(1)) + '%'; };
      return ' · covered box' + (rs.length > 1 ? 'es' : '') + ': ' + (lap ? 'at least ' + pc(mx) : pc(t)) + ' of harvested area';
    };
    var html = on.length ? '<ul class="fsr-ul">' + on.map(function (x) { return '<li>' + cropA(x.c, cropName(x.c)) + (cal[x.c].season ? ', ' + esc(cal[x.c].season) + ' only' : '') + ': <b>' + esc(x.st) + '</b><span class="fsr-s">' + esc(share(x.c)) + '</span></li>'; }).join('') + '</ul>'
      : '<p class="fsr-e">No calendar crop is in season in ' + MON[m - 1] + '.</p>';
    if (off.length) html += '<div class="fsr-s">Out of season in ' + MON[m - 1] + ': ' + esc(off.map(function (x) { return cropName(x.c); }).join(', ')) + '</div>';
    html += '<div class="fsr-src">Stage: USDA IPAD crop calendar months, reviewed ' + esc(fmt(D.calMeta.reviewed_at)) + ', read for ' + MON[m - 1] + ' ' + now.getUTCFullYear() + '. Area share: MIRCA2000 harvested area (about 2000) inside the 2° box, area not production.</div>';
    return { html: html, crops: on.map(function (x) { return x.c; }) };
  }
  var LVORD = { alert: 0, warning: 1, monitor: 2, watch: 3, none: 4, no_data: 5 }, lvo = function (l) { return LVORD[l] == null ? 4 : LVORD[l]; };
  function oddsHtml(id) {
    var w = D.eww[id], f = w && w.forecast;
    if (D.fail.ew_weather) return '<div class="fsr-s">46-day odds: forecast feed unavailable.</div>';
    if (!f || f.status !== 'ok' || !f.dry || !f.wet) return '<div class="fsr-s">46-day odds: ' + esc(!f ? 'no forecast for this point' : f.status === 'out_of_season' ? 'not run, crop out of season' : 'not available (' + String(f.status || 'no rain odds').replace(/_/g, ' ') + ')') + '.</div>';
    var d = Math.round(f.dry.share * 100), wt = Math.round(f.wet.share * 100), mid = Math.max(0, 100 - d - wt);
    var lab = '46-day rain odds: ' + d + '% of runs in the driest fifth, ' + wt + '% in the wettest fifth; normal 20% each';
    return '<div class="fsr-odds" role="img" aria-label="' + esc(lab) + '"><span class="is-d" style="width:' + d + '%"></span><span class="is-m" style="width:' + mid + '%"></span><span class="is-w" style="width:' + wt + '%"></span><i style="left:20%"></i><i style="left:80%"></i></div>' +
      '<div class="fsr-oddsl"><span>Dry ' + d + '%</span><span>' + esc(fmtShort(f.window.from)) + ' - ' + esc(fmtShort(f.window.to)) + '</span><span>Wet ' + wt + '%</span></div>' +
      (f.heat && f.heat.status === 'ok' ? '<div class="fsr-s">Heat: ' + Math.round(f.heat.share * 100) + '% of runs (normal 10%)</div>' : '');
  }
  /* 2026-12-21: one public level. The level and its reason come from the crop-signal row with the same id
     (data/crop_signals.json); the early-warning row only adds the stage and the forecast odds. */
  /* No crop-signal row means no public level: never the raw early-warning level (2026-12-21). */
  var csOf = function (r) { var c = window.FSCrop && FSCrop.region(r.id); return c ? { level: c.level, why: c.reason ? [c.reason] : [] } : { level: 'unavailable', why: [] }; };
  var CS_DOWN = 'Crop-signal level unavailable (feed failed to load)';
  function ewHtml(rows) {
    if (!rows.length) return emptyOr('early_warning', 'No early-warning row in this country.');
    rows = rows.map(function (r) { var c = csOf(r); return Object.assign({}, r, { level: c.level, why: c.why }); }).sort(function (a, b) { return lvo(a.level) - lvo(b.level); });
    return rows.map(function (r) {
      var down = r.level === 'unavailable', lv = LV[r.level] || LV.none;
      return '<div class="fsr-ew"><div class="fsr-rt">' + (down ? '' : '<span class="fsr-lv" style="--c:' + lv[1] + '">' + lv[0] + '</span>') + '<b>' + esc(r.crop_label || cropName(r.crop)) + ', ' + esc(r.area) + '</b></div>' +
        (down ? '<div class="fsr-s">' + CS_DOWN + '</div>' : '') + '<div class="fsr-s">Stage now: ' + esc(r.stage_now || 'n/a') + '</div>' + (r.why && r.why.length ? '<div class="fsr-m">' + esc(r.why.join('; ')) + '</div>' : '') + oddsHtml(r.id) +
        '<button type="button" class="fsr-go fsr-sm" data-ew-open="' + esc(r.id) + '">Open the row</button></div>';
    }).join('') + (D.ew.levels_from && D.ew.levels_from.used === false ? '<div class="fsr-s">Levels from fallback rules; crop-signal file was stale</div>' : '') +
      '<div class="fsr-src">' + (rows.every(function (r) { return r.level === 'unavailable'; }) ? CS_DOWN + '.' : 'Levels: FoodShield crop-signal rules on observed satellite and reanalysis readings and, where it is tested, the chance of a poor harvest; El Niño counts where past harvests prove its harm; forecasts never set a level.') + ' Table as of ' + esc(fmt(D.ew.as_of)) + '. Odds: ECMWF EC46 (51 runs) via Open-Meteo against ERA5 1991-2020, issued ' + esc(fmt(D.ewwIssued)) + ', modelled. Bar: driest fifth, middle, wettest fifth; ticks at the normal 20%.</div>';
  }
  var MKT = { wheat: 'wheat', maize: 'maize', corn: 'maize', rice: 'rice', soybeans: 'soybeans', 'palm oil': 'palm_oil', palm_oil: 'palm_oil', sugar: 'sugar', coffee: 'coffee', cocoa: 'cocoa', 'soybean oil': 'soybean_oil' };
  function ctxHtml(iso, crops) {
    var c = D.cc[iso] || {}, out = [], src = [];
    var list = function (f, lab) {
      if (!f || !Array.isArray(f.value) || !f.value.length) return;
      out.push('<li>' + lab + ': ' + esc(f.value.slice(0, 4).join(', ')) + ' <span class="fsr-s">(' + esc(f.source || 'source n/a') + (f.as_of && String(f.source || '').indexOf(f.as_of) < 0 ? ', ' + esc(f.as_of) : '') + (f.quality_flag ? ', ' + esc(f.quality_flag) : '') + ')</span></li>');
    };
    if (D.fail.countries) out.push('<li class="fsr-e">Country file unavailable.</li>');
    list(c.imports, 'Top imports by value'); list(c.exports, 'Top exports by value');
    if (c.import_dep && c.import_dep.value != null) out.push('<li>Cereal import dependency: <b>' + esc(Math.round(c.import_dep.value)) + '%</b> <span class="fsr-s">(FAOSTAT food balance, ' + esc(c.import_dep.as_of || 'n/a') + ')</span></li>');
    var lead = ((c.imports && c.imports.value) || []).concat(crops || []).map(function (x) { return MKT[String(x).toLowerCase()]; }).filter(function (k) { return k && D.mkt.crops && D.mkt.crops[k]; })[0];
    if (D.fail.market_briefs) out.push('<li class="fsr-e">Market brief feed unavailable.</li>');
    else if (lead) {
      var p = D.mkt.crops[lead].price || {};
      if (p.percentile_10y != null) out.push('<li>' + esc(D.mkt.crops[lead].label || lead) + ' price (' + esc(p.series) + ', ' + esc(p.value) + ' ' + esc(p.unit) + '): higher than in <b>' + esc(p.percentile_10y) + '%</b> of months in the last 10 years <span class="fsr-s">(' + esc(p.source || 'World Bank Pink Sheet') + ', ' + esc(p.month) + ')</span></li>');
    }
    if (D.fail.enso_outlook) out.push('<li class="fsr-e">El Niño outlook feed unavailable.</li>');
    else {
      (D.enso.regions || []).filter(function (r) { return (r.iso3 || []).indexOf(iso) >= 0; }).forEach(function (r) {
        out.push('<li>El Niño region ' + esc(r.label) + ': usually ' + esc(r.rain || r.sign) + ' (' + esc(r.confidence) + ' confidence)</li>');
      });
      var fit = (D.enso.rows_all || []).filter(function (r) { return r.iso === iso && r.status === 'shown'; }).map(function (r) { return cropName(r.crop) + (r.harvest ? ' (' + String(r.harvest).replace(/\u2013/g, '-') + ')' : ''); });
      if (fit.length) out.push('<li>El Niño yield response fitted for: ' + esc(fit.join(', ')) + '</li>');
      if (out.length && /El Niño/.test(out.join(''))) src.push('El Niño: FoodShield outlook, pattern-consistent, not attributed, built ' + fmt(D.ensoAt));
    }
    return out.length ? '<ul class="fsr-ul">' + out.join('') + '</ul>' + (src.length ? '<div class="fsr-src">' + esc(src.join(' · ')) + '</div>' : '') : '<p class="fsr-e">No trade or price context for this country.</p>';
  }
  var km = function (a, b, c, d) { var r = Math.PI / 180, x = Math.sin((c - a) * r / 2), y = Math.sin((d - b) * r / 2); return 12742 * Math.asin(Math.sqrt(x * x + Math.cos(a * r) * Math.cos(c * r) * y * y)); };
  function newsHtml(iso, lat, lon) {
    var st = D.news.filter(function (s) { return s.place_iso === iso || (s.countries || []).indexOf(iso) >= 0; }).map(function (s) { return { d: s.last_seen || s.first_seen, t: s.title, u: s.url, s: s.source }; });
    var gd = D.gdacs.filter(function (e) { return (e.affected_iso3 || [e.iso3]).indexOf(iso) >= 0 || (lat != null && km(lat, lon, e.lat, e.lng) < 500); }).map(function (e) { return { d: e.date_modified || e.from_date, t: e.title, u: e.url, s: 'GDACS ' + (e.alert_level || '') + ' alert' }; });
    var all = st.concat(gd).sort(function (a, b) { return String(b.d || '').localeCompare(String(a.d || '')); }).slice(0, 3);
    var down = [D.fail.commodity_news ? 'news' : '', D.fail.gdacs ? 'disaster alerts' : ''].filter(Boolean).join(' and ');
    if (!all.length) return '<p class="fsr-e">' + (down ? esc(down) + ' feed unavailable.' : 'No linked news or current disaster alert.') + '</p>';
    return (down ? '<p class="fsr-e">' + esc(down) + ' feed unavailable.</p>' : '') + all.map(function (n) { return '<div class="fsr-n"><a href="' + esc(/^https?:/.test(n.u || '') ? n.u : '#') + '" target="_blank" rel="noopener">' + esc(n.t) + '</a><div class="fsr-s">' + esc(n.s || '') + ' · ' + esc(fmt(n.d)) + '</div></div>'; }).join('');
  }
  function sec(h, body) { return '<section class="fsr-sec"><h4>' + esc(h) + '</h4>' + body + '</section>'; }
  function foot(iso, crops) {
    var cl = crops.filter(function (c, i, a) { return a.indexOf(c) === i; }).map(function (c) { return cropA(c, cropName(c)); }).filter(function (h) { return /<a /.test(h); });
    return '<p class="fsr-foot">' + (typeof fsCountryLink === 'function' ? fsCountryLink(iso, 'Country & Flows') : '') +
      ' · <button type="button" class="fsr-go" data-fsr-risk="' + esc(iso) + '">Risk score panel</button>' + (cl.length ? ' · Crop pages: ' + cl.join(', ') : '') +
      ' · <button type="button" class="fsr-go" data-ew-open="">Early warning</button></p>';
  }
  /* ---------- reports ---------- */
  /* The country report is written by js/fs-country-report.js; here it gets its folds and links. Without the crop-signal file
     the report falls back to the earlier layout. */
  /* "Risk score panel": the Risk-score mode with this country's side panel open (js/ctry-panel.js), same crop lines. */
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-fsr-risk]'); if (!t || typeof openPanel !== 'function' || typeof byISO !== 'function') return;
    var c = byISO(t.getAttribute('data-fsr-risk')); if (!c) return;
    ev.preventDefault(); close(); if (window.FSSat && FSSat.setMode) FSSat.setMode('risk'); openPanel(c);
  });
  function foldSec(h, body, open) { return '<details class="fsr-fold"' + (open ? ' open' : '') + '><summary>' + esc(h) + '</summary>' + body + '</details>'; }
  /* ERA5 coverage of the early-warning points (soil and heat): {ok, total} from ew_weather.json, or null. */
  function ewCover() {
    var ids = Object.keys(D.eww); if (!ids.length) return null;
    return { ok: ids.filter(function (k) { return (D.eww[k].observed || {}).status === 'ok'; }).length, total: ids.length };
  }
  function report(iso) {
    var ews = (D.ew.rows || []).filter(function (x) { return x.iso === iso; }), regCrops = D.rows.filter(function (x) { return x.iso === iso; }).map(function (x) { return x.crop; });
    var cr = cropsHtml(iso), b = window.FSCountryReport ? FSCountryReport.html(iso, { cname: cname(iso), ew: ewCover() }) : null;
    if (!b) return { cr: cr, html: '<p class="fsr-e">The crop-signal file did not load (data/crop_signals.json), so there is no crop read.</p>' + sec('Crops in season', cr.html) + sec('Early warning', ewHtml(ews)) + foot(iso, cr.crops.concat(regCrops)) };
    return { cr: cr, html: b.top + '<div class="fcr-folds">' + (b.numbers ? foldSec(b.n > 1 ? 'All ' + b.n + ' crops in numbers' : 'The crop in numbers', b.numbers) : '') +
      (ews.length ? foldSec('Rain odds for the next 46 days', ewHtml(ews)) : '') +
      (b.method ? foldSec('Method and coverage', b.method) : '') + '</div>' +
      '<div class="frv-links">' + (typeof fsCountryLink === 'function' ? fsCountryLink(iso, 'Open the country page') : '') + '</div>' };
  }
  /* 2026-12-16: a region can arrive as its id or, from older links, as "<area>, <country>" (crop_signals report_href
     before today). Either resolves to the region id, so a region-titled link always opens that region, never the
     country's crop list. */
  function resolve(q) {
    if (D.rows.some(function (x) { return x.id === q; }) || (window.FSCrop && FSCrop.region(q))) return q;
    var f = fold(q), hit = D.rows.filter(function (x) { return fold(x.area + ', ' + cname(x.iso)) === f || fold(x.area) === f; })[0];
    return hit ? hit.id : q;
  }
  function regionReport(id, note) {
    var cr = window.FSCrop && FSCrop.region(id), V = window.FSRegionView;
    var r = D.rows.filter(function (x) { return x.id === id; })[0] || (cr ? { id: cr.id, iso: cr.iso, crop: cr.crop, area: cr.area, lat: cr.lat, lon: cr.lon } : null);
    if (!r) return /^[A-Z]{3}$/.test(id) ? countryReport('iso:' + id) : null;
    if (V && cr) {
      show(V.title(cr), V.sub(cr), 'r:' + id, (note ? '<p class="fsr-note">' + note + '</p>' : '') + V.html(cr, { d: D, cname: cname(r.iso) }), [r.lat, r.lon], 6, 'is-region');
      return V.mount(document.getElementById('sat-report'), cr);
    }
    show(fold(r.area).indexOf(fold(cropName(r.crop))) >= 0 ? r.area : r.area + ' · ' + cropName(r.crop), cname(r.iso) + ' · region report', 'r:' + id,
      (note ? '<p class="fsr-note">' + note + '</p>' : '') + sec('What satellites say now', regionRow(r, true)) + foot(r.iso, [r.crop]), [r.lat, r.lon], 6);
  }
  function countryReport(key) {
    var iso = String(key).replace(/^iso:/, '');
    /* the map goes to the country, so its marks stand beside the report */
    var at = typeof fsCoord === 'function' ? fsCoord(iso) : null;
    show(cname(iso), 'Country report', 'iso:' + iso, report(iso).html, at, /^(RUS|CAN|USA|CHN|BRA|AUS)$/.test(iso) ? 3 : 4, 'is-country');
  }
  function cropReport(key) {
    var c = key.replace(/^crop:/, ''), regs = D.rows.filter(function (x) { return x.crop === c; });
    regs.sort(function (a, b) { return worst(a.id).k - worst(b.id).k; });
    show(cropName(c), regs.length + ' covered regions, worst first', 'crop:' + c,
      sec('What satellites say now', regs.map(function (x) { return regionRow(x).replace('<span class="fsr-s">' + cropA(x.crop, cropName(x.crop)) + '</span>', '<span class="fsr-s">' + esc(cname(x.iso)) + '</span>'); }).join('') + '<div class="fsr-src">' + esc([srcVeg(), srcRain(), srcFire()].join(' · ')) + '.</div>') +
      '<p class="fsr-foot">' + cropA(c, cropName(c) + ' commodity page') + '</p>', null, null);
  }
  function placeReport(p) {
    var best = null; D.rows.forEach(function (x) { var d = km(p.lat, p.lon, x.lat, x.lon); if (!best || d < best.d) best = { r: x, d: d }; });
    if (!best) return;
    var m = map(); if (m) { if (R.pin) m.removeLayer(R.pin); R.pin = L.circleMarker([p.lat, p.lon], { radius: 5, color: '#fff', weight: 2, fillColor: '#111', fillOpacity: 1, pane: 'fsSatReport' }).addTo(m); }
    regionReport(best.r.id, esc(p.name) + ' is not a covered region. Nearest covered region: <b>' + esc(best.r.area) + '</b>, ' + Math.round(best.d) + ' km away. The readings below are for that region, not for ' + esc(p.name.split(',')[0]) + '.');
    if (m) m.flyTo([p.lat, p.lon], 6, { duration: 0.6 });
  }
  function open(q) {
    var tok = ++R.seq, live = function () { return tok === R.seq; };   /* a newer report, or Close, wins over one still loading */
    return load().then(load2).then(function () { return window.FSCrop ? FSCrop.load().catch(function (e) { console.warn('[FoodShield] crop-signal feed failed to load', e); }) : null; }).then(function () {
      return q && !/^(iso|crop|place):/.test(q) && window.FSRegionView ? FSRegionView.load().catch(function () {}) : null;
    }).then(function () {
      if (!q || !live()) return;
      if (/^iso:/.test(q)) return (typeof loadCountryTrade === 'function' ? loadCountryTrade(q.slice(4)).catch(function () {}) : Promise.resolve()).then(function () { if (live()) countryReport(q); }); else if (/^crop:/.test(q)) cropReport(q); else regionReport(resolve(q));
    });
  }

  /* ---------- panel ---------- */
  function panel() {
    var cv = document.getElementById('map-canvas'); if (!cv) return null;
    var el = document.getElementById('sat-report');
    if (!el) { el = document.createElement('aside'); el.id = 'sat-report'; el.setAttribute('aria-label', 'Region report'); el.hidden = true; cv.appendChild(el); }
    return el;
  }
  function show(title, sub, q, body, center, zoom, cls) {
    var el = panel(); if (!el) return;
    R.seq++;
    el.className = cls || '';
    R.open = q.replace(/^r:/, '');
    el.innerHTML = '<div class="fsr-head">' + (R.from ? '<button type="button" class="fsr-back" data-satback><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>Back to ' + esc(R.from.name) + '</button>' : '') + '<div><h3>' + esc(title) + '</h3><div class="fsr-sub">' + esc(sub) + '</div></div>' +
      '<button type="button" class="fsr-x" data-satclose aria-label="Close report">×</button></div><div class="fsr-body">' + body +
      '<button type="button" class="fsr-l" data-satshare>Copy link to this report</button></div>';
    document.dispatchEvent(new CustomEvent('fs:card', { detail: 'report' }));   /* one docked card at a time */
    var side = document.getElementById('sidepanel'); if (side && !side.classList.contains('hidden') && typeof closePanel === 'function') closePanel();
    el.hidden = false; el.scrollTop = 0; if (window.FSSat && FSSat.layout) FSSat.layout();
    setUrl(R.open);
    var m = map();
    if (m && center) { var z = Math.max(zoom || 6, Math.min(m.getZoom(), 7)); if (window.FSSat && FSSat.focusOn) FSSat.focusOn(center, z); else m.flyTo(center, z, { duration: 0.6 }); }
    else if (window.FSSat && FSSat.unfocus) FSSat.unfocus();   /* a country or crop report has no point: back to the crop-belt fit */
    highlight();
    if (cls !== 'is-region' && window.FSRegionView) FSRegionView.sheet(el, center ? { lat: center[0], lon: center[1], d: zoom < 4 ? 14 : 6 } : null);   /* a region's own mount() does this */
  }
  /* The page a report was opened from (early warning, a crop, a country, El Niño): its address and how far it was scrolled. */
  function origin() {
    var t = document.querySelector('.tab-page.active'), b = document.querySelector('.subnav-btn.active');
    if (!t || t.id === 'tab-global' || !b) return null;
    var at = [document.getElementById('main'), t].concat([].slice.call(t.querySelectorAll('.content-page'))).filter(function (e) { return e && e.scrollTop > 0; }).map(function (e) { return [e, e.scrollTop]; });
    return { url: location.href, name: b.textContent.trim(), at: at };
  }
  function back() {
    var f = R.from; close(); if (!f) return;
    history.pushState(null, '', f.url); window.dispatchEvent(new PopStateEvent('popstate'));
    [80, 500].forEach(function (ms) { setTimeout(function () { f.at.forEach(function (x) { x[0].scrollTop = x[1]; }); }, ms); });
  }
  function close() { R.seq++; R.from = null; var el = panel(); if (el) { el.hidden = true; el.innerHTML = ''; } if (window.FSSat && FSSat.layout) FSSat.layout(); R.open = null; setUrl(null); if (window.FSSat && FSSat.unfocus) FSSat.unfocus(); var m = map(); if (m && R.pin) { m.removeLayer(R.pin); R.pin = null; } highlight(); }
  function setUrl(q) {
    try {
      var u = new URL(location.href), reg = q && !/^(iso|crop):/.test(q);
      u.searchParams.delete('sat_q'); u.searchParams.delete('region');
      if (q) { if (reg) { u.searchParams.delete('tab'); u.searchParams.set('tab', 'map'); u.searchParams.delete('mode'); } u.searchParams.set(reg ? 'region' : 'sat_q', q); }   /* ?tab=map&region=<id>, the canonical order */
      history.replaceState(history.state, '', u);
    } catch (e) {}
  }

  /* ---------- search box ---------- */
  function searchBox() {
    var wrap = document.getElementById('map-mode'); if (!wrap || document.getElementById('sat-search')) return;
    var el = document.createElement('div'); el.id = 'sat-search'; el.setAttribute('role', 'search');
    el.innerHTML = '<input type="search" id="sat-q" placeholder="' + (window.matchMedia && matchMedia('(max-width:600px)').matches ? 'Region, country or crop' : 'Find a region, country or crop') + '" aria-label="Find a region, country, crop or place" autocomplete="off" aria-controls="sat-sugg" aria-expanded="false">' +
      '<div id="sat-sugg" role="listbox" hidden></div>';
    wrap.appendChild(el);
    var inp = el.querySelector('input'), box = el.querySelector('#sat-sugg');
    var render = function (items, extra) {
      box.innerHTML = items.map(function (e, i) { return '<button type="button" role="option" data-satq="' + esc(e.id) + '"' + (e.lat != null ? ' data-lat="' + e.lat + '" data-lon="' + e.lon + '" data-name="' + esc(e.label) + '"' : '') + ' id="sat-o' + i + '"><b>' + esc(e.label) + '</b><span>' + esc(e.sub) + '</span></button>'; }).join('') + (extra || '');
      box.hidden = !box.innerHTML; inp.setAttribute('aria-expanded', String(!box.hidden));
    };
    inp.addEventListener('input', function () {
      var q = inp.value.trim();
      load().then(function () {
        var hits = search(q); render(hits, q.length >= 3 ? '<div class="fsr-s fsr-wait">' + (hits.length ? 'Other places: searching OpenStreetMap…' : 'Searching OpenStreetMap…') + '</div>' : '');
        clearTimeout(R.timer);
        if (q.length < 3) return;
        R.timer = setTimeout(function () { nominatim(q, hits, render); }, 700);
      });
    });
    inp.addEventListener('keydown', function (ev) {
      var opts = Array.prototype.slice.call(box.querySelectorAll('[role=option]')); if (!opts.length) return;
      if (ev.key === 'ArrowDown') { ev.preventDefault(); opts[0].focus(); }
      if (ev.key === 'Enter') { ev.preventDefault(); opts[0].click(); }
    });
    box.addEventListener('keydown', function (ev) {
      var opts = Array.prototype.slice.call(box.querySelectorAll('[role=option]')), i = opts.indexOf(document.activeElement);
      if (ev.key === 'ArrowDown' && i < opts.length - 1) { ev.preventDefault(); opts[i + 1].focus(); }
      if (ev.key === 'ArrowUp') { ev.preventDefault(); (i > 0 ? opts[i - 1] : inp).focus(); }
      if (ev.key === 'Escape') { box.hidden = true; inp.focus(); }
    });
  }
  function nominatim(q, hits, render) {
    var wait = Math.max(0, R.last + 1100 - Date.now());   /* Nominatim usage policy: at most 1 request a second */
    setTimeout(function () {
      var inp = document.getElementById('sat-q'); if (!inp || inp.value.trim() !== q) return;
      R.last = Date.now();
      fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=4&accept-language=en&q=' + encodeURIComponent(q), { referrerPolicy: 'strict-origin', headers: { Accept: 'application/json' } })
        .then(function (r) { if (!r.ok) throw new Error('Nominatim ' + r.status); return r.json(); }).then(function (js) { return { js: js, err: false }; }, function () { return { js: [], err: true }; }).then(function (res) {
          var js = res.js;
          if (!inp || inp.value.trim() !== q) return;
          var places = (js || []).map(function (p, i) { return { id: 'place:' + i, label: p.display_name.split(',').slice(0, 3).join(','), sub: 'Place (OpenStreetMap) · shows the nearest covered region', lat: +p.lat, lon: +p.lon }; });
          render(hits.concat(places), places.length ? '<div class="fsr-s fsr-wait">Place search © OpenStreetMap contributors (Nominatim)</div>' : (res.err ? '<div class="fsr-s fsr-wait">Place search unavailable.</div>' : (hits.length ? '' : '<div class="fsr-s fsr-wait">No match.</div>')));
        });
    }, wait);
  }

  /* ---------- map layer: outlines, hover, click ---------- */
  /* 2026-12-15 (owner: the 2° squares read as rendering glitches): below zoom 4 each covered region is a small dot in its
     VHI class colour, fixed size; its 2° box shows on hover and while its report is open. From zoom 4 the boxes draw. */
  var BOX_Z = 4;
  function drawLayer() {
    var m = map(); if (!m) return;
    if (!m.getPane('fsSatReport')) { var p = m.createPane('fsSatReport'); p.style.zIndex = 646; }
    if (R.layer) { m.removeLayer(R.layer); R.layer = null; }
    if (!window.FSSat || FSSat.mode !== 'satellite') return;
    var g = L.layerGroup(), boxes = m.getZoom() >= BOX_Z; R.boxes = boxes; R.byId = {};
    D.rows.forEach(function (r) {
      var cs = csOf(r).level, col = LV[cs] && cs !== 'none' && cs !== 'no_data' ? LV[cs][1] : r.colour || '#ddd', tip = esc(r.area + ' · ' + cropName(r.crop) + ' · VHI ' + (r.class_label || 'no reading') + ' · as of ' + fmtShort(r.data_date));
      var rect = L.rectangle([[r.lat - 1, r.lon - 1], [r.lat + 1, r.lon + 1]], { pane: 'fsSatReport', bubblingMouseEvents: false, color: col, weight: 1, opacity: boxes ? 0.9 : 0, fill: true, fillOpacity: 0, fillColor: col, interactive: boxes, keyboard: false });
      rect._fsId = r.id; R.byId[r.id] = rect; g.addLayer(rect);
      var on = function () { rect.setStyle({ opacity: 0.9, weight: 2.5, fillOpacity: 0.12 }); }, off = function () { if (R.open !== r.id) rect.setStyle({ opacity: boxes ? 0.9 : 0, weight: 1, fillOpacity: 0 }); };
      var hit = boxes ? rect : L.circleMarker([r.lat, r.lon], { pane: 'fsSatReport', radius: 4, color: '#0b0d10', weight: 1.5, fillColor: col, fillOpacity: 1, bubblingMouseEvents: false });
      hit.bindTooltip(tip, { sticky: boxes, direction: 'top', className: 'fssat-tip' });
      hit.on('mouseover', on); hit.on('mouseout', off); hit.on('click', function (e) { regionReport(pickBox(e.latlng, r.id)); });
      if (!boxes) g.addLayer(hit);
    });
    R.layer = g.addTo(m); highlight();
  }
  /* The 2-degree boxes overlap: a click inside several opens the one whose centre is nearest. */
  function pickBox(latlng, id) {
    if (!R.boxes || !R.byId || !latlng) return id;
    var best = id, bd = Infinity, cs = Math.cos(latlng.lat * Math.PI / 180);
    Object.keys(R.byId).forEach(function (k) {
      var bb = R.byId[k].getBounds(); if (!bb.contains(latlng)) return;
      var c = bb.getCenter(), d = Math.pow(latlng.lat - c.lat, 2) + Math.pow((latlng.lng - c.lng) * cs, 2);
      if (d < bd) { bd = d; best = k; }
    });
    return best;
  }
  function highlight() {
    if (!R.layer || !R.byId) return;
    Object.keys(R.byId).forEach(function (id) { var on = id === R.open; R.byId[id].setStyle({ weight: on ? 2.5 : 1, fillOpacity: on ? 0.12 : 0, opacity: on || R.boxes ? 0.9 : 0 }); });
  }
  function isoAt(latlng) {
    var fs = (window.Globe && Globe.state && Globe.state.features) || [], x = latlng.lng, y = latlng.lat;
    var inRing = function (ring) { var c = false; for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) { var a = ring[i], b = ring[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
    var inPoly = function (poly) { return inRing(poly[0]) && !poly.slice(1).some(inRing); };
    for (var k = 0; k < fs.length; k++) {
      var g = fs[k].geometry; if (!g) continue;
      var polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      if (polys.some(inPoly)) { var p = fs[k].properties || {}; var c = [p.ISO_A3_EH, p.ISO_A3, p.ADM0_A3, p.iso_a3, p.iso, fs[k].id].filter(function (v) { return v && v !== '-99'; })[0]; if (c) return c; }
    }
    return null;
  }
  function bindMap() {
    var m = map(); if (!m || m._fsSatReport) return;
    m._fsSatReport = true;
    m.on('click', function (ev) {
      if (!window.FSSat || FSSat.mode !== 'satellite') return;
      var iso = isoAt(ev.latlng); if (iso) load().then(function () { countryReport('iso:' + iso); });
    });
    var t = 0;
    m.on('mousemove', function (ev) {
      if (!window.FSSat || FSSat.mode !== 'satellite' || Date.now() - t < 120) return; t = Date.now();
      /* Over a map mark (river point, flood alert): its own tooltip speaks, not the country line (2026-12-15). */
      var tg = ev.originalEvent && ev.originalEvent.target;
      if (tg && tg.closest && tg.closest('.leaflet-marker-icon')) { if (R.hover) { m.removeLayer(R.hover); R.hover = null; } return; }
      var inBox = R.boxes && D.rows.some(function (r) { return Math.abs(ev.latlng.lat - r.lat) <= 1 && Math.abs(ev.latlng.lng - r.lon) <= 1; });
      var iso = inBox ? null : isoAt(ev.latlng), cv = iso && (D.veg.countries || {})[iso];
      if (!iso) { if (R.hover) { m.removeLayer(R.hover); R.hover = null; } return; }
      var txt = cname(iso) + (cv ? ' · VHI ' + (cv.class_label || 'no reading') + ' · as of ' + fmtShort(cv.data_date) : (D.fail.sat_vegetation ? ' · vegetation feed unavailable' : ' · no country VHI'));
      if (!R.hover) R.hover = L.tooltip({ className: 'fssat-tip', direction: 'top', offset: [0, -8] });
      R.hover.setLatLng(ev.latlng).setContent(esc(txt)); if (!m.hasLayer(R.hover)) R.hover.addTo(m);
    });
    m.on('mouseout', function () { if (R.hover) { m.removeLayer(R.hover); R.hover = null; } });
    m.on('zoomend', function () { if (window.FSSat && FSSat.mode === 'satellite' && (m.getZoom() >= BOX_Z) !== R.boxes) drawLayer(); });
  }

  /* ---------- wiring ---------- */
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-satq],[data-satclose],[data-satshare],[data-satback]'); if (!t) return;
    if (t.hasAttribute('data-satback')) return back();
    if (t.hasAttribute('data-satclose')) return close();
    if (t.hasAttribute('data-satshare')) {
      /* The canonical link (/?tab=map&region=<id>), not whatever path the address bar shows. */
      var link = R.open ? new URL(satHref(R.open), location.href).href : location.href;
      var failed = function () {
        t.textContent = 'Copy failed, link selected';
        var box = t.parentNode && t.parentNode.querySelector('.fsr-linkbox');
        if (!box) { box = document.createElement('input'); box.type = 'text'; box.readOnly = true; box.className = 'fsr-linkbox'; box.setAttribute('aria-label', 'Link to this report'); box.style.cssText = 'display:block;width:100%;box-sizing:border-box;margin-top:6px;font:11px/1.3 Geist, sans-serif;'; t.after(box); }
        box.value = link; box.focus(); box.select(); try { box.scrollIntoView({ block: 'nearest' }); } catch (e) {}
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(function () { t.textContent = 'Link copied'; }, failed); else failed();
      return;
    }
    var q = t.getAttribute('data-satq'), box = document.getElementById('sat-sugg'); if (box) box.hidden = true;
    if (/^place:/.test(q)) return load().then(function () { placeReport({ lat: +t.getAttribute('data-lat'), lon: +t.getAttribute('data-lon'), name: t.getAttribute('data-name') }); });
    open(q);
  });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && R.open && !(ev.target.closest && ev.target.closest('#sat-search'))) close(); });
  document.addEventListener('fssat:mode', function (ev) {
    var on = ev.detail === 'satellite', cv = document.getElementById('map-canvas');
    if (cv) cv.classList.toggle('fs-sat-search-on', on);
    if (!on) { var el = document.getElementById('sat-report'); if (el) el.hidden = true; if (R.layer && map()) { map().removeLayer(R.layer); R.layer = null; } return; }
    searchBox(); bindMap();
    load().then(function () { drawLayer(); if (FSSat.renderKey) FSSat.renderKey(); var el = document.getElementById('sat-report'); if (el && R.open && el.innerHTML) el.hidden = false; });
  });
  function boot() {
    if (!map() || !window.FSSat) return setTimeout(boot, 250);
    if (FSSat.mode === 'satellite') document.dispatchEvent(new CustomEvent('fssat:mode', { detail: 'satellite' }));
    var sp = new URLSearchParams(location.search), q = sp.get('region') || sp.get('sat_q');
    if (q && SAFE_Q.test(q)) {
      if (FSSat.mode !== 'satellite') { if (typeof showTab === 'function') showTab('global'); FSSat.setMode('satellite'); }
      open(q);
    }
  }
  function keyHtml() {
    var cl = ((D.veg.classes || {}).classes) || []; if (!cl.length) return D.fail.sat_vegetation ? '<div class="fsr-key"><div class="fssat-kh"><b>Crop regions</b><span>vegetation feed unavailable</span></div></div>' : '';
    return '<div class="fsr-key"><div class="fssat-kh"><b>Crop regions</b><span>NOAA VHI class · as of ' + esc(fmtShort(D.veg.data_date || D.veg.as_of)) + (D.kept.sat_vegetation ? ' · ' + esc(feedNote('sat_vegetation')) : '') + '</span></div>' +
      '<div class="fsr-ksw">' + cl.map(function (c) { return '<span><i style="background:' + esc(c.colour) + '"></i>' + esc(c.label) + '</span>'; }).join('') + '</div>' +
'</div>';
  }
  /* Open Map > Satellite with a report: a region id or iso:XXX (2026-12-15). Real hrefs (?tab=global&mode=satellite&sat_q=...) keep
     open-in-new-tab working; a plain click is routed here so the page does not reload. */
  /* 2026-12-16: a region id links to its region view, ?tab=map&region=<id>; a country or crop to its report. */
  /* A leading "/" keeps the link valid from clean paths such as /countryflows/egypt (middle-click, new tab); file: previews stay relative. */
  var satHref = function (q) { var b = location.protocol === 'file:' ? '' : '/'; return b + (/^(iso|crop):/.test(String(q)) ? '?tab=global&mode=satellite&sat_q=' + encodeURIComponent(q) : '?tab=map&region=' + encodeURIComponent(q)); };
  var SAFE_Q = /^[A-Za-z0-9:_ ,().'-]{2,120}$/;   /* ids, iso:/crop: keys, and "<area>, <country>" from older links */
  function go(q) {
    if (!q || !SAFE_Q.test(q)) return;
    if (!document.getElementById('tab-global').classList.contains('active')) R.from = origin();
    if (typeof showTab === 'function') showTab('global');
    var run = function () { var m = map(); if (m) m.invalidateSize(); if (FSSat.mode !== 'satellite') FSSat.setMode('satellite'); open(q); };
    if (map() && window.FSSat) setTimeout(run, 60); else setTimeout(function () { go(q); }, 250);
  }
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-satgo]');
    if (!t || ev.button || ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
    ev.preventDefault(); ev.stopPropagation(); go(t.getAttribute('data-satgo'));
  }, true);
  /* The readings of one early-warning row as chips; each chip opens the row's report on the satellite map. opts.dates adds the as-of day. */
  function chips(r, opts) {
    var s = (r && r.satellite) || {}, out = [], q = r && r.id;
    [['vhi', 'VHI'], ['spi', 'Rain'], ['fires', 'Fires']].forEach(function (k) {
      var x = s[k[0]]; if (!x || !x.class_label) return;
      out.push('<a class="ew-satc" href="' + (q ? esc(satHref(q)) : '#') + '"' + (q ? ' data-satgo="' + esc(q) + '"' : '') + ' style="--c:' + esc(x.colour || '#888') + '" title="' + esc((x.meaning || '') + ' Source: ' + (x.source || '') + ', as of ' + fmt(x.data_date) + '. Open the satellite report.') + '"><i></i>' + k[1] + ': ' + esc(x.class_label) + (opts && opts.dates && x.data_date ? ' <small>' + esc(fmtShort(x.data_date)) + '</small>' : '') + '</a>');
    });
    return out.length ? '<span class="ew-satcs">' + out.join('') + '</span>' : '';
  }
  /* data(): the loaded files, for the satellite rail (js/fs-sat-rail.js), so they are fetched once (2026-12-15). */
  window.FSSatReport = { open: open, close: close, keyHtml: keyHtml, go: go, href: satHref, chips: chips,
                         data: function () { return load().then(load2).then(function () { return D; }); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
