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
  var LV = { alert: ['Alert', LC.alert], warning: ['Warning', LC.warning], watch: ['Watch', LC.watch], none: ['No flag', LC.none], no_data: ['No data', LC.no_data] };
  var CROP = { corn: 'maize', soybeans: 'soybeans', palm_oil: 'oil palm', sugarcane: 'sugarcane', groundnuts: 'groundnuts' };
  /* A crop name as a link to its Commodities page: the one shared mapping (FSCrop.cropLink), plain text when the crop has no page. */
  var cropA = function (c, label) { return window.FSCrop && FSCrop.cropLink ? FSCrop.cropLink(c, label) : (typeof fsCropLink === 'function' ? fsCropLink(c, label) : esc(label)); };
  var cropName = function (c) { return CROP[c] || String(c || '').replace(/_/g, ' '); };

  var CSS = '#sat-search{position:relative;width:260px;}' +
    '#map-canvas:not(.fs-sat-search-on) #sat-search{display:none;}' +
    '#sat-search input{width:100%;box-sizing:border-box;background:var(--bg2);border:1px solid var(--b2);color:var(--t1);font:500 12px/1 Geist,sans-serif;padding:9px 10px;border-radius:3px;min-height:34px;}' +
    '#sat-search input:focus-visible{outline:2px solid var(--accent);outline-offset:1px;}' +
    '#sat-sugg{position:absolute;top:calc(100% + 4px);left:0;right:0;z-index:990;background:var(--bg2);border:1px solid var(--b2);border-radius:3px;max-height:320px;overflow:auto;box-shadow:var(--shadow-md);}' +
    '#sat-sugg button{display:block;width:100%;text-align:left;background:none;border:0;border-bottom:1px solid var(--b1);color:var(--t1);padding:8px 10px;cursor:pointer;font:12px/1.35 Geist,sans-serif;}' +
    '#sat-sugg button:hover,#sat-sugg button:focus-visible{background:var(--bg3);outline:none;}' +
    '#sat-sugg button span{display:block;font-size:10.5px;color:var(--t-meta);}' +
    '.fsr-wait{padding:6px 10px;}' +
    '#sat-report{position:absolute;top:62px;right:18px;z-index:930;width:340px;max-height:calc(100% - 180px);overflow:auto;background:var(--bg2);border:1px solid var(--b2);border-radius:3px;font:12px/1.45 Geist,sans-serif;color:var(--t1);box-shadow:var(--shadow-md);}' +
    '#sat-report[hidden]{display:none;}#sat-report.is-region{width:400px;}' +
    '.fsr-head{position:sticky;top:0;background:var(--bg2);display:flex;justify-content:space-between;gap:8px;padding:10px 12px;border-bottom:1px solid var(--b1);z-index:1;}' +
    '.fsr-head h3{margin:0;font-size:14px;font-weight:600;}.fsr-sub{font-size:11px;color:var(--t-meta);}' +
    '.fsr-x{background:none;border:1px solid var(--b2);color:var(--t1);width:30px;height:30px;border-radius:3px;cursor:pointer;font-size:16px;flex:none;}' +
    '.fsr-body{padding:4px 12px 12px;}.fsr-sec{border-top:1px solid var(--b1);padding:8px 0;}.fsr-sec:first-child{border-top:0;}' +
    '.fsr-sec h4{margin:0 0 6px;font:500 10px/1.3 "Geist Mono",monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--t-meta);}' +
    '.fsr-rd{margin-bottom:9px;}.fsr-rh{display:flex;justify-content:space-between;align-items:center;gap:8px;}' +
    '.fsr-rv{font:11px/1.45 "Geist Mono",monospace;color:var(--t2);margin-top:2px;}.fsr-m{margin-top:3px;color:var(--t1);}' +
    '.fsr-s{font-size:10.5px;color:var(--t-meta);}.fsr-s a,.fsr-n a,.fsr-foot a{color:var(--accent);}' +
    '.fsr-c,.ew-satc{display:inline-flex;align-items:center;gap:5px;font:500 10.5px/1 Geist,sans-serif;color:var(--t1);border:1px solid var(--b2);border-radius:2px;padding:3px 6px;white-space:nowrap;}' +
    '.fsr-c i,.ew-satc i{width:9px;height:9px;background:var(--c);border:1px solid rgba(0,0,0,.35);flex:none;}' +
    '.fsr-c.is-none{color:var(--t-meta);}' +
    '.ew-satcs{display:flex;flex-wrap:wrap;gap:4px;margin-top:5px;}' +
    'a.ew-satc{text-decoration:none;cursor:pointer;}a.ew-satc:hover{border-color:var(--accent);}.ew-satc small{color:var(--t3);font-size:10px;}' +
    '.ew-drv span.ew-satcs{display:flex;}.ew-drv span.ew-satc{display:inline-flex;font-size:10.5px;}' +
    '.fsr-lv{display:inline-block;font:600 9.5px/1 "Geist Mono",monospace;letter-spacing:.06em;text-transform:uppercase;padding:3px 5px;border-radius:2px;background:color-mix(in srgb,var(--c) 30%,transparent);border:1px solid var(--c);}' +
    '.fsr-ew{margin-bottom:8px;}.fsr-n{margin-bottom:6px;}.fsr-ul{margin:0;padding-left:16px;}.fsr-ul li{margin-bottom:4px;}' +
    '.fsr-go{background:none;border:0;padding:0;color:var(--accent);cursor:pointer;font:inherit;text-align:left;}' +
    '.fsr-l{margin-top:6px;background:none;border:1px solid var(--accent-dim);color:var(--accent);font:500 11px Geist,sans-serif;padding:6px 9px;border-radius:3px;cursor:pointer;}' +
    '.fsr-note{border-left:3px solid var(--accent);padding:6px 9px;background:var(--bg1);margin:8px 0;}' +
    '.fsr-e{color:var(--t-meta);margin:0;}.fsr-t{margin:0 0 3px;}.fsr-foot{font-size:10.5px;color:var(--t-meta);margin:8px 0 0;}' +
    '.fsr-key{margin-top:7px;border-top:1px solid var(--b1);padding-top:6px;}.fsr-key .fssat-kh span{text-transform:none;letter-spacing:0;color:var(--t-meta);}' +
    '.fsr-ksw{display:flex;flex-wrap:wrap;gap:2px 9px;margin-top:5px;font-size:10.5px;line-height:1.35;color:var(--t2);}.fsr-ksw i{display:inline-block;width:8px;height:8px;border-radius:50%;border:1.5px solid #0b0d10;box-shadow:0 0 0 1px rgba(255,255,255,.25);margin-right:6px;vertical-align:0;}' +
    '#sat-report{overflow-x:hidden;overscroll-behavior:contain;}.fsr-body{overflow-wrap:anywhere;}' +
    '.fsr-lede{margin:8px 0 4px;font-size:12.5px;line-height:1.5;}.fsr-lb{margin:0 0 4px;color:var(--t2);}' +
    '.fsr-rv{font:10.5px/1.45 "Geist Mono",monospace;color:var(--t2);margin-top:4px;}.fsr-rv a{color:var(--accent);}.fsr-row{padding:6px 0;border-top:1px dashed var(--b1);}.fsr-sec h4+.fsr-row,.fsr-row.is-all{border-top:0;}' +
    '.fsr-rt{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 8px;}.fsr-rt b{font-weight:500;}' +
    '.fsr-chips{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:4px;}' +
    '.fsr-src{font-size:10.5px;line-height:1.45;color:var(--t-meta);margin-top:6px;}' +
    '.fsr-odds{position:relative;display:flex;height:8px;margin-top:6px;border-radius:1px;overflow:visible;background:var(--bg1);}' +
    '.fsr-odds span{height:100%;}.fsr-odds .is-d{background:#c98a3e;}.fsr-odds .is-m{background:#4a4f57;}.fsr-odds .is-w{background:#4f8fc6;}' +
    '.fsr-odds i{position:absolute;top:-2px;bottom:-2px;width:1px;background:var(--t1);opacity:.7;}' +
    '.fsr-oddsl{display:flex;justify-content:space-between;gap:6px;font:10px/1.4 "Geist Mono",monospace;color:var(--t2);margin-top:2px;}' +
    '.fsr-sm{font-size:11px;margin-top:3px;}.fsr-ew .fsr-rt{align-items:center;}.fsr-ew{padding-bottom:6px;border-bottom:1px dashed var(--b1);}.fsr-ew:last-of-type{border-bottom:0;}' +
    '#sat-report :focus-visible{outline:2px solid var(--accent);outline-offset:1px;}' +
    '@media (max-width:600px){#sat-search{width:100%;flex:1 1 100%;}.fsr-key .fssat-note{display:none;}.fsr-ksw{font-size:9.5px;}' +
    '#sat-report,#sat-report.is-region{top:auto;bottom:0;left:0;right:0;width:auto;max-height:calc(100% - 110px);z-index:1001;border-radius:6px 6px 0 0;}}';
  (function () { var st = document.createElement('style'); st.id = 'fs-sat-report-styles'; st.textContent = CSS; document.head.appendChild(st); })();
  var D = { p: null, p2: null, meta: {}, cal: {}, calMeta: {}, mkt: {}, enso: {}, fail: {}, kept: {}, veg: {}, rain: {}, fires: {}, ew: {}, eww: {}, cc: {}, news: [], gdacs: [], rows: [], idx: [] };
  var R = { layer: null, open: null, last: 0, timer: 0, hover: null };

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
  function satNow(iso, focus) {
    var cv = (D.veg.countries || {})[iso], regs = D.rows.filter(function (x) { return x.iso === iso; });
    regs.sort(function (a, b) { return (focus && a.id === focus ? -1 : 0) - (focus && b.id === focus ? -1 : 0) || worst(a.id).k - worst(b.id).k || String(a.area).localeCompare(String(b.area)); });
    var out = cv ? '<div class="fsr-row is-all"><div class="fsr-rt"><b>All cropland</b><span class="fsr-s">country average</span></div><div class="fsr-chips">' + chip(cv, '', 'VHI') +
      (cv.vhi != null ? '<span class="fsr-s">VHI ' + Math.round(cv.vhi) + (cv.vhi_pct_1991_2020 != null ? ', percentile ' + Math.round(cv.vhi_pct_1991_2020) + ' for the week' : '') + '</span>' : '') + '</div></div>'
      : (D.fail.sat_vegetation ? '<p class="fsr-e">Vegetation feed unavailable.</p>' : '<p class="fsr-e">NOAA publishes no cropland VHI series we read for this country.</p>');
    out += regs.length ? regs.map(function (x) { return regionRow(x, x.id === focus); }).join('') : '<p class="fsr-e">No covered crop region in this country.</p>';
    return out + '<div class="fsr-src">' + esc([srcVeg(), srcRain(), srcFire()].join(' · ')) + '. Classes: NOAA drought classes, WMO SPI classes, FoodShield fire rule.</div>' +
      feedLine('sat_vegetation', 'Vegetation feed') + feedLine('sat_rain', 'Rain feed') + feedLine('sat_fires', 'Fire feed');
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
    var html = on.length ? '<ul class="fsr-ul">' + on.map(function (x) { return '<li>' + cropA(x.c, cropName(x.c)) + ': <b>' + esc(x.st) + '</b><span class="fsr-s">' + esc(share(x.c)) + '</span></li>'; }).join('') + '</ul>'
      : '<p class="fsr-e">No calendar crop is in season in ' + MON[m - 1] + '.</p>';
    if (off.length) html += '<div class="fsr-s">Out of season in ' + MON[m - 1] + ': ' + esc(off.map(function (x) { return cropName(x.c); }).join(', ')) + '</div>';
    html += '<div class="fsr-src">Stage: USDA IPAD crop calendar months, reviewed ' + esc(fmt(D.calMeta.reviewed_at)) + ', read for ' + MON[m - 1] + ' ' + now.getUTCFullYear() + '. Area share: MIRCA2000 harvested area (about 2000) inside the 2° box, area not production.</div>';
    return { html: html, crops: on.map(function (x) { return x.c; }) };
  }
  var LVORD = { alert: 0, warning: 1, watch: 2, none: 3, no_data: 4 }, lvo = function (l) { return LVORD[l] == null ? 3 : LVORD[l]; };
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
  function ewHtml(rows) {
    if (!rows.length) return emptyOr('early_warning', 'No early-warning row in this country.');
    rows = rows.slice().sort(function (a, b) { return lvo(a.level) - lvo(b.level); });
    return rows.map(function (r) {
      var lv = LV[r.level] || LV.none;
      return '<div class="fsr-ew"><div class="fsr-rt"><span class="fsr-lv" style="--c:' + lv[1] + '">' + lv[0] + '</span><b>' + esc(r.crop_label || cropName(r.crop)) + ', ' + esc(r.area) + '</b></div>' +
        '<div class="fsr-s">Stage now: ' + esc(r.stage_now || 'n/a') + '</div>' + (r.why && r.why.length ? '<div class="fsr-m">' + esc(r.why.join('; ')) + '</div>' : '') + oddsHtml(r.id) +
        '<button type="button" class="fsr-go fsr-sm" data-ew-open="' + esc(r.id) + '">Open the row</button></div>';
    }).join('') + '<div class="fsr-src">Levels: FoodShield written rules on observed and forecast indicators, as of ' + esc(fmt(D.ew.as_of)) + '. Odds: ECMWF EC46 (51 runs) via Open-Meteo against ERA5 1991-2020, issued ' + esc(fmt(D.ewwIssued)) + ', modelled. Bar: driest fifth, middle, wettest fifth; ticks at the normal 20%.</div>';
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
      if (p.percentile_10y != null) out.push('<li>' + esc(D.mkt.crops[lead].label || lead) + ' price (' + esc(p.series) + ', ' + esc(p.value) + ' ' + esc(p.unit) + '): <b>' + esc(p.percentile_10y) + 'th percentile</b> of the last 10 years <span class="fsr-s">(' + esc(p.source || 'World Bank Pink Sheet') + ', ' + esc(p.month) + ')</span></li>');
    }
    if (D.fail.enso_outlook) out.push('<li class="fsr-e">El Niño outlook feed unavailable.</li>');
    else {
      (D.enso.regions || []).filter(function (r) { return (r.iso3 || []).indexOf(iso) >= 0; }).forEach(function (r) {
        out.push('<li>El Niño region ' + esc(r.label) + ': usually ' + esc(r.rain || r.sign) + ' (' + esc(r.confidence) + ' confidence)</li>');
      });
      var fit = (D.enso.rows_all || []).filter(function (r) { return r.iso === iso && r.status === 'shown'; }).map(function (r) { return cropName(r.crop) + (r.harvest ? ' (' + r.harvest + ')' : ''); });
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
  function lead(iso, focus) {
    var c = D.cc[iso] || {}, v = (c.fdrs_displayed && typeof c.fdrs_displayed === 'object') ? c.fdrs_displayed.value : c.fdrs_displayed;
    var band = v != null && typeof riskLabel === 'function' ? (riskLabel(+v) || (+v > 88 ? 'Severe' : '')) : '';
    var cc = c.crop_condition, ccv = cc && cc.value != null ? Math.round(cc.value) : null;
    var line = '<p class="fsr-lede"><b>' + esc(cname(iso)) + '</b>: FDRS ' + (v != null ? '<b>' + esc(v) + '</b>/100' + (band ? ', ' + esc(band) : '') : 'n/a') + ' <span class="fsr-s">(modelled, as of ' + esc(fmt(c.fdrs_displayed_at)) + ')</span>. ' +
      (ccv != null ? 'Crop-condition term <b>' + ccv + '</b>/100 <span class="fsr-s">(as of ' + esc(fmt(cc.as_of)) + ')</span>.' : '<span class="fsr-s">No crop-condition term: no covered early-warning region.</span>') + '</p>';
    var regs = D.rows.filter(function (x) { return x.iso === iso; }), ews = (D.ew.rows || []).filter(function (x) { return x.iso === iso; }), b = [];
    if (regs.length && regs.every(function (x) { return rec('veg', x.id) && worst(x.id).k >= 6; })) b.push('Satellites: no drought, rain or fire flag in the ' + regs.length + ' covered region' + (regs.length > 1 ? 's' : '') + ' (VHI week to ' + esc(fmtShort(D.veg.data_date)) + ')');
    else if (regs.length) { var w = regs.slice().sort(function (a, b2) { return worst(a.id).k - worst(b2.id).k; })[0], ww = worst(w.id); b.push('Worst satellite reading: ' + esc(w.area) + ', ' + esc(cropName(w.crop)) + (ww.l ? ': ' + esc(ww.l) + (ww.d ? ' (' + esc(fmtShort(ww.d)) + ')' : '') : '')); }
    if (ews.length) { var top = ews.slice().sort(function (a, b2) { return lvo(a.level) - lvo(b2.level); })[0], n = ews.filter(function (x) { return x.level === top.level; }).length; b.push('Highest early-warning level: ' + esc((LV[top.level] || LV.none)[0]) + (n > 1 ? ' (' + n + ' rows)' : '') + ', as of ' + esc(fmtShort(D.ew.as_of))); }
    return line + (b.length ? '<ul class="fsr-ul fsr-lb">' + b.map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ul>' : '');
  }
  function foot(iso, crops) {
    var cl = crops.filter(function (c, i, a) { return a.indexOf(c) === i; }).map(function (c) { return cropA(c, cropName(c)); }).filter(function (h) { return /<a /.test(h); });
    return '<p class="fsr-foot">' + (typeof fsCountryLink === 'function' ? fsCountryLink(iso, 'Country & Flows: ' + cname(iso)) : '') + (cl.length ? ' · Crop pages: ' + cl.join(', ') : '') +
      ' · <button type="button" class="fsr-go" data-ew-open="">Early warning</button></p>';
  }
  /* ---------- reports ---------- */
  /* 2026-12-16 (owner: "badge soup"): an analyst's briefing. One verdict sentence, then one aligned row per crop, then
     the trade consequence (js/fs-sat-crops.js). Provenance is a footer line per block; the 46-day odds and the trade
     lists and news sit in two folds. A region opens the region view (js/fs-region-view.js). Without the crop-signal
     file the report falls back to the earlier layout. */
  function foldSec(h, body, open) { return '<details class="fsr-fold"' + (open ? ' open' : '') + '><summary>' + esc(h) + '</summary>' + body + '</details>'; }
  function fdrsOf(iso) {
    var c = D.cc[iso] || {}, v = (c.fdrs_displayed && typeof c.fdrs_displayed === 'object') ? c.fdrs_displayed.value : c.fdrs_displayed;
    if (v == null) return null;
    return { v: v, band: typeof riskLabel === 'function' ? (riskLabel(+v) || '') : '', at: String(c.fdrs_displayed_at || '').slice(0, 10) };
  }
  /* ERA5 coverage of the early-warning points (soil and heat): {ok, total} from ew_weather.json, or null. */
  function ewCover() {
    var ids = Object.keys(D.eww); if (!ids.length) return null;
    return { ok: ids.filter(function (k) { return (D.eww[k].observed || {}).status === 'ok'; }).length, total: ids.length };
  }
  function report(iso) {
    var ews = (D.ew.rows || []).filter(function (x) { return x.iso === iso; }), regCrops = D.rows.filter(function (x) { return x.iso === iso; }).map(function (x) { return x.crop; });
    var cr = cropsHtml(iso), C = window.FSSatCrops && FSSatCrops.ok() ? FSSatCrops : null;
    if (!C) return { cr: cr, html: lead(iso) + sec('What satellites say now', satNow(iso)) + sec('Crops in season', cr.html) + sec('Early warning', ewHtml(ews)) +
      sec('Trade and price context', ctxHtml(iso, cr.crops.concat(regCrops))) + sec('News', newsHtml(iso, null, null)) + foot(iso, cr.crops.concat(regCrops)) };
    var b = C.brief(iso, { cname: cname(iso), fdrs: fdrsOf(iso), ew: ewCover() });
    return { cr: cr, html: b.verdict + (b.crops ? sec('Each crop', b.crops) : '') + (b.means ? sec('What it means for trade', b.means) : '') +
      (ews.length ? foldSec('Rain odds for the next 46 days', ewHtml(ews)) : '') +
      foldSec('Imports, exports, prices and news', ctxHtml(iso, cr.crops.concat(regCrops)) + '<div style="margin-top:8px">' + newsHtml(iso, null, null) + '</div>') +
      foot(iso, cr.crops.concat(regCrops)) };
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
    show(cname(iso), 'Country report · click a region row for its point', 'iso:' + iso, report(iso).html, null, null);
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
    return load().then(load2).then(function () { return window.FSCrop ? FSCrop.load().catch(function () {}) : null; }).then(function () {
      return q && !/^(iso|crop|place):/.test(q) && window.FSRegionView ? FSRegionView.load().catch(function () {}) : null;
    }).then(function () {
      if (!q) return;
      if (/^iso:/.test(q)) countryReport(q); else if (/^crop:/.test(q)) cropReport(q); else regionReport(resolve(q));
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
    el.className = cls || '';
    R.open = q.replace(/^r:/, '');
    el.innerHTML = '<div class="fsr-head"><div><h3>' + esc(title) + '</h3><div class="fsr-sub">' + esc(sub) + '</div></div>' +
      '<button type="button" class="fsr-x" data-satclose aria-label="Close report">×</button></div><div class="fsr-body">' + body +
      '<button type="button" class="fsr-l" data-satshare>Copy link to this report</button></div>';
    el.hidden = false; el.scrollTop = 0; if (window.FSSat && FSSat.layout) FSSat.layout();
    setUrl(R.open);
    var m = map(); if (m && center) m.flyTo(center, Math.max(zoom || 6, Math.min(m.getZoom(), 7)), { duration: 0.6 });
    highlight();
  }
  function close() { var el = panel(); if (el) { el.hidden = true; el.innerHTML = ''; } if (window.FSSat && FSSat.layout) FSSat.layout(); R.open = null; setUrl(null); var m = map(); if (m && R.pin) { m.removeLayer(R.pin); R.pin = null; } highlight(); }
  function setUrl(q) {
    try {
      var u = new URL(location.href), reg = q && !/^(iso|crop):/.test(q);
      u.searchParams.delete('sat_q'); u.searchParams.delete('region');
      if (q) { u.searchParams.set(reg ? 'region' : 'sat_q', q); if (reg) { u.searchParams.set('tab', 'map'); u.searchParams.delete('mode'); } }
      history.replaceState(history.state, '', u);
    } catch (e) {}
  }

  /* ---------- search box ---------- */
  function searchBox() {
    var wrap = document.getElementById('map-mode'); if (!wrap || document.getElementById('sat-search')) return;
    var el = document.createElement('div'); el.id = 'sat-search'; el.setAttribute('role', 'search');
    el.innerHTML = '<input type="search" id="sat-q" placeholder="Find a region, country or crop" aria-label="Find a region, country, crop or place" autocomplete="off" aria-controls="sat-sugg" aria-expanded="false">' +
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
      var col = r.colour || '#ddd', tip = esc(r.area + ' · ' + cropName(r.crop) + ' · VHI ' + (r.class_label || 'no reading') + ' · as of ' + fmtShort(r.data_date));
      var rect = L.rectangle([[r.lat - 1, r.lon - 1], [r.lat + 1, r.lon + 1]], { pane: 'fsSatReport', bubblingMouseEvents: false, color: col, weight: 1, opacity: boxes ? 0.9 : 0, fill: true, fillOpacity: 0, fillColor: col, interactive: boxes, keyboard: false });
      rect._fsId = r.id; R.byId[r.id] = rect; g.addLayer(rect);
      var on = function () { rect.setStyle({ opacity: 0.9, weight: 2.5, fillOpacity: 0.12 }); }, off = function () { if (R.open !== r.id) rect.setStyle({ opacity: boxes ? 0.9 : 0, weight: 1, fillOpacity: 0 }); };
      var hit = boxes ? rect : L.circleMarker([r.lat, r.lon], { pane: 'fsSatReport', radius: 4, color: '#0b0d10', weight: 1.5, fillColor: col, fillOpacity: 1, bubblingMouseEvents: false });
      hit.bindTooltip(tip, { sticky: boxes, direction: 'top', className: 'fssat-tip' });
      hit.on('mouseover', on); hit.on('mouseout', off); hit.on('click', function () { regionReport(r.id); });
      if (!boxes) g.addLayer(hit);
    });
    R.layer = g.addTo(m); highlight();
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
    var t = ev.target.closest && ev.target.closest('[data-satq],[data-satclose],[data-satshare]'); if (!t) return;
    if (t.hasAttribute('data-satclose')) return close();
    if (t.hasAttribute('data-satshare')) { try { navigator.clipboard.writeText(location.href); t.textContent = 'Link copied'; } catch (e) {} return; }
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
  var satHref = function (q) { return /^(iso|crop):/.test(String(q)) ? '?tab=global&mode=satellite&sat_q=' + encodeURIComponent(q) : '?tab=map&region=' + encodeURIComponent(q); };
  var SAFE_Q = /^[A-Za-z0-9:_ ,().'-]{2,120}$/;   /* ids, iso:/crop: keys, and "<area>, <country>" from older links */
  function go(q) {
    if (!q || !SAFE_Q.test(q)) return;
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
