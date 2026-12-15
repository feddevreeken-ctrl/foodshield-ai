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
  var LV = { alert: ['Alert', '#c44b3c'], warning: ['Warning', '#d27a3e'], watch: ['Watch', '#c9a957'], none: ['No flag', '#8a887e'], no_data: ['No data', '#6b6b6b'] };
  var CROP = { corn: 'maize', soybeans: 'soybeans', palm_oil: 'oil palm', sugarcane: 'sugarcane', groundnuts: 'groundnuts' };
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
    '#sat-report[hidden]{display:none;}' +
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
    '.ew-drv span.ew-satcs{display:flex;}.ew-drv span.ew-satc{display:inline-flex;font-size:10.5px;}' +
    '.fsr-lv{display:inline-block;font:600 9.5px/1 "Geist Mono",monospace;letter-spacing:.06em;text-transform:uppercase;padding:3px 5px;border-radius:2px;background:color-mix(in srgb,var(--c) 30%,transparent);border:1px solid var(--c);}' +
    '.fsr-ew{margin-bottom:8px;}.fsr-n{margin-bottom:6px;}.fsr-ul{margin:0;padding-left:16px;}.fsr-ul li{margin-bottom:4px;}' +
    '.fsr-go{background:none;border:0;padding:0;color:var(--accent);cursor:pointer;font:inherit;text-align:left;}' +
    '.fsr-l{margin-top:6px;background:none;border:1px solid var(--accent-dim);color:var(--accent);font:500 11px Geist,sans-serif;padding:6px 9px;border-radius:3px;cursor:pointer;}' +
    '.fsr-note{border-left:3px solid var(--accent);padding:6px 9px;background:var(--bg1);margin:8px 0;}' +
    '.fsr-e{color:var(--t-meta);margin:0;}.fsr-t{margin:0 0 3px;}.fsr-foot{font-size:10.5px;color:var(--t-meta);margin:8px 0 0;}' +
    '.fsr-key{margin-top:8px;border-top:1px solid var(--b1);padding-top:7px;}.fsr-key .fssat-kh span{text-transform:none;letter-spacing:0;color:var(--t-meta);}' +
    '.fsr-ksw{display:flex;flex-wrap:wrap;gap:3px 10px;margin-top:6px;font-size:10.5px;color:var(--t2);}.fsr-ksw i{display:inline-block;width:11px;height:9px;border:2px solid;margin-right:6px;vertical-align:-1px;}' +
    '#sat-report :focus-visible{outline:2px solid var(--accent);outline-offset:1px;}' +
    '@media (max-width:600px){#sat-search{width:100%;flex:1 1 100%;}.fsr-key .fssat-note{display:none;}.fsr-ksw{font-size:9.5px;}' +
    '#sat-report{top:auto;bottom:0;left:0;right:0;width:auto;max-height:calc(100% - 110px);z-index:1001;border-radius:6px 6px 0 0;}}';
  (function () { var st = document.createElement('style'); st.id = 'fs-sat-report-styles'; st.textContent = CSS; document.head.appendChild(st); })();
  var D = { p: null, fail: {}, kept: {}, veg: {}, rain: {}, fires: {}, ew: {}, eww: {}, cc: {}, news: [], gdacs: [], rows: [], idx: [] };
  var R = { layer: null, open: null, last: 0, timer: 0, hover: null };

  /* A feed that failed, or that its collector kept from an earlier run (_meta.kept_last_good), is recorded and shown as
     "feed unavailable" / "kept from <date>: <reason>", never as an empty "No ..." statement. */
  function get(p) {
    var n = p.replace(/^data\//, '').replace(/\.json$/, '');
    return fetch(p).then(function (r) { if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); }).then(function (j) {
      var m = (j && j._meta) || {};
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
      (r[4].rows || []).forEach(function (x) { D.eww[x.id] = x; });
      D.cc = (r[5].countries) || {};
      D.news = Array.isArray(r[6].stories) ? r[6].stories : [];
      D.gdacs = Object.keys(r[7] || {}).map(function (k) { return r[7][k]; }).filter(function (e) { return e && e.is_current && isFinite(e.lat) && isFinite(e.lng); });
      var vr = D.veg.regions || {};
      D.rows = Object.keys(vr).map(function (id) { return vr[id]; });
      buildIndex();
    });
    return D.p;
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
  function rec(file, id) { return ((D[file] || {}).regions || {})[id] || null; }
  function chip(r, fallback) {
    if (!r || !r.class_label) return '<span class="fsr-c is-none">' + esc(fallback || 'no reading') + '</span>';
    return '<span class="fsr-c" style="--c:' + esc(r.colour || '#888') + '"><i></i>' + esc(r.class_label) + '</span>';
  }
  function readings(id) {
    var v = rec('veg', id), r = rec('rain', id), f = rec('fires', id), out = [];
    if (v) out.push('<div class="fsr-rd"><div class="fsr-rh"><b>Vegetation health</b>' + chip(v) + '</div><div class="fsr-rv">' + (v.vhi != null ? 'VHI ' + Math.round(v.vhi) : 'VHI no reading') +
      (v.vhi_pct_1991_2020 != null ? ' · percentile ' + Math.round(v.vhi_pct_1991_2020) + ' for the week (1991-2020)' : '') +
      (v.trend ? ' · ' + esc(v.trend) + (v.change_4w != null ? ' (' + (v.change_4w > 0 ? '+' : '') + Math.round(v.change_4w) + ' in 4 weeks)' : '') : '') +
      '</div><div class="fsr-m">' + esc(v.meaning || '') + '</div><div class="fsr-s">NOAA STAR VHI, week to ' + esc(fmt(v.data_date || v.week_end)) + ' · <a href="' + esc(v.source_url || '#') + '" target="_blank" rel="noopener">as of ' + esc(fmt(v.data_date || v.week_end)) + '</a></div></div>');
    else out.push('<div class="fsr-rd"><div class="fsr-rh"><b>Vegetation health</b>' + chip(null, D.fail.sat_vegetation ? 'feed unavailable' : 'no reading') + '</div></div>');
    if (r) out.push('<div class="fsr-rd"><div class="fsr-rh"><b>Rain, last 30 days</b>' + chip(r.class ? r : null) + '</div><div class="fsr-rv">' +
      (r.spi_30d != null ? 'SPI ' + (r.spi_30d > 0 ? '+' : '') + r.spi_30d.toFixed(1) : 'SPI: no reading') + (r.trend ? ' · ' + (r.trend === 'steady' ? 'about the same as 15 days earlier' : esc(r.trend) + ' than 15 days earlier') : '') +
      (r.season_pct_of_normal != null ? ' · season so far ' + r.season_pct_of_normal + '% of normal' : '') +
      '</div><div class="fsr-m">' + esc(r.meaning || '') + '</div><div class="fsr-s">CHIRPS, 2.5° cell · <a href="' + esc(r.source_url || '#') + '" target="_blank" rel="noopener">as of ' + esc(fmt(r.data_date || r.to)) + '</a></div></div>');
    if (f) out.push('<div class="fsr-rd"><div class="fsr-rh"><b>Fires, 7 days</b>' + chip(f) + '</div><div class="fsr-rv">' + (function (n) { return n == null ? 'no reading' : n + (n === 1 ? ' detection' : ' detections'); })((f.days_7 || {}).count != null ? f.days_7.count : f.count_7d) +
      (f.last_year_7d != null ? ' · ' + f.last_year_7d + ' in the same week last year' : ' · no baseline yet' + (f.class_reason ? ' (' + esc(f.class_reason) + ')' : '')) + (f.prev_7d != null ? ' · ' + f.prev_7d + ' the week before' : '') +
      '</div><div class="fsr-s">NASA FIRMS VIIRS, 2° box, approximate · as of ' + esc(fmt(f.data_date || f.to)) + '</div></div>');
    if (!r) out.push('<div class="fsr-rd"><div class="fsr-rh"><b>Rain, last 30 days</b>' + chip(null, D.fail.sat_rain ? 'feed unavailable' : 'no reading') + '</div></div>');
    if (!f) out.push('<div class="fsr-rd"><div class="fsr-rh"><b>Fires, 7 days</b>' + chip(null, D.fail.sat_fires ? 'feed unavailable' : 'no reading') + '</div></div>');
    return out.join('') + feedLine('sat_vegetation', 'Vegetation feed') + feedLine('sat_rain', 'Rain feed') + feedLine('sat_fires', 'Fire feed');
  }
  function ewRows(filter) { return (D.ew.rows || []).filter(filter); }
  function ewHtml(rows) {
    if (!rows.length) return emptyOr('early_warning', 'No early-warning row here.');
    return rows.map(function (r) {
      var lv = LV[r.level] || LV.none;
      return '<div class="fsr-ew"><span class="fsr-lv" style="--c:' + lv[1] + '">' + lv[0] + '</span> <b>' + esc(r.crop_label || cropName(r.crop)) + ', ' + esc(r.area) + '</b>' +
        '<div class="fsr-s">stage now: ' + esc(r.stage_now || 'n/a') + (r.why && r.why.length ? ' · ' + esc(r.why.join('; ')) : '') + '</div>' +
        '<button type="button" class="fsr-l" data-ew-open="' + esc(r.id) + '">Open in the Early warning table</button></div>';
    }).join('');
  }
  function oddsHtml(id) {
    var w = D.eww[id], f = w && w.forecast;
    if (!f || f.status !== 'ok') return emptyOr('ew_weather', 'No 46-day forecast for this point.');
    var pc = function (x) { return Math.round(x * 100) + '%'; }, parts = [];
    if (f.dry) parts.push('dry: ' + pc(f.dry.share) + ' of runs in the driest fifth (normal 20%)');
    if (f.wet) parts.push('wet: ' + pc(f.wet.share) + ' in the wettest fifth (normal 20%)');
    if (f.heat && f.heat.status === 'ok') parts.push('heat: ' + pc(f.heat.share) + ' of runs (normal 10%)');
    return '<p class="fsr-t">' + esc(parts.join(' · ')) + '</p><div class="fsr-s">ECMWF EC46, 51 runs, ' + esc(fmtShort(f.window.from)) + ' to ' + esc(fmtShort(f.window.to)) + ' (modelled)</div>';
  }
  function countryHtml(iso) {
    var c = D.cc[iso] || {}, v = (c.fdrs_displayed && typeof c.fdrs_displayed === 'object') ? c.fdrs_displayed.value : c.fdrs_displayed;
    var cc = c.crop_condition || null, ccv = cc && (cc.value != null ? cc.value : null);
    return '<p class="fsr-t">FoodShield risk score ' + (v != null ? '<b>' + esc(v) + '</b>/100' : 'n/a') + ' (modelled)' +
      (ccv != null ? ' · crop-condition term ' + esc(Math.round(ccv)) + '/100' : ' · no crop-condition term') + '</p>' +
      '<div class="fsr-s">' + (typeof fsCountryLink === 'function' ? fsCountryLink(iso, cname(iso) + ' country page') : esc(cname(iso))) + '</div>';
  }
  var km = function (a, b, c, d) { var r = Math.PI / 180, x = Math.sin((c - a) * r / 2), y = Math.sin((d - b) * r / 2); return 12742 * Math.asin(Math.sqrt(x * x + Math.cos(a * r) * Math.cos(c * r) * y * y)); };
  function newsHtml(iso, lat, lon) {
    var st = D.news.filter(function (s) { return s.place_iso === iso || (s.countries || []).indexOf(iso) >= 0; }).slice(0, 3);
    var gd = D.gdacs.filter(function (e) { return (e.affected_iso3 || [e.iso3]).indexOf(iso) >= 0 || (lat != null && km(lat, lon, e.lat, e.lng) < 500); }).slice(0, 3);
    var down = (D.fail.commodity_news ? 'news' : '') + (D.fail.commodity_news && D.fail.gdacs ? ' and ' : '') + (D.fail.gdacs ? 'disaster alerts' : '');
    if (!st.length && !gd.length) return down ? '<p class="fsr-e">' + esc(down) + ' feed unavailable.</p>' : '<p class="fsr-e">No linked news or current disaster alert.</p>';
    return (down ? '<p class="fsr-e">' + esc(down) + ' feed unavailable.</p>' : '') + st.map(function (s) { return '<div class="fsr-n"><a href="' + esc(/^https?:/.test(s.url || '') ? s.url : '#') + '" target="_blank" rel="noopener">' + esc(s.title) + '</a><div class="fsr-s">' + esc(s.source || '') + ' · ' + esc(fmtShort(s.last_seen || s.first_seen)) + '</div></div>'; }).join('') +
      gd.map(function (e) { return '<div class="fsr-n"><a href="' + esc(e.url || '#') + '" target="_blank" rel="noopener">' + esc(e.title) + '</a><div class="fsr-s">GDACS ' + esc(e.alert_level || '') + ' · ' + esc(e.severity_text || '') + '</div></div>'; }).join('');
  }
  function sec(h, body) { return '<section class="fsr-sec"><h4>' + esc(h) + '</h4>' + body + '</section>'; }

  /* ---------- reports ---------- */
  function regionReport(id, note) {
    var r = D.rows.filter(function (x) { return x.id === id; })[0]; if (!r) return countryReport(id);
    var here = D.rows.filter(function (x) { return x.series_key === r.series_key || km(r.lat, r.lon, x.lat, x.lon) < 150; });
    var crops = here.map(function (x) { var rr = rec('rain', x.id) || {}; return '<li>' + (typeof fsCropLink === 'function' ? fsCropLink(x.crop, cropName(x.crop)) : esc(cropName(x.crop))) + ': ' + esc(x.stage || rr.stage || 'n/a') + ' <span class="fsr-s">(' + esc(x.area) + ')</span></li>'; }).join('');
    var rows = ewRows(function (x) { return here.some(function (h) { return h.id === x.id; }); });
    show(fold(r.area).indexOf(fold(cropName(r.crop))) >= 0 ? r.area : r.area + ' · ' + cropName(r.crop), cname(r.iso) + (r.name && r.name !== r.area ? ' · NOAA unit: ' + r.name : ''), 'r:' + id,
      (note ? '<p class="fsr-note">' + note + '</p>' : '') +
      sec('Satellite readings', readings(id)) +
      sec('Crops here and their stage now', '<ul class="fsr-ul">' + crops + '</ul>') +
      sec('Early warning', ewHtml(rows)) +
      sec('Next 46 days, forecast odds', oddsHtml(id)) +
      sec('Country', countryHtml(r.iso)) +
      sec('News and disaster alerts', newsHtml(r.iso, r.lat, r.lon)) +
      '<p class="fsr-foot">Region = NOAA province or 2.5° rain cell or 2° fire box around ' + r.lat + ', ' + r.lon + ', not a field outline. Classes and rules: the <b>classes</b> block of each data/sat_*.json.</p>',
      [r.lat, r.lon], 6);
  }
  function countryReport(key) {
    var iso = String(key).replace(/^iso:/, ''), cv = (D.veg.countries || {})[iso];
    var regs = D.rows.filter(function (x) { return x.iso === iso; });
    var list = regs.length ? '<ul class="fsr-ul">' + regs.map(function (x) {
      return '<li><button type="button" class="fsr-go" data-satq="' + esc(x.id) + '">' + esc(x.area) + ' · ' + esc(cropName(x.crop)) + '</button> ' + chip(x) + ' ' + chip(rec('rain', x.id)) + '</li>'; }).join('') + '</ul>'
      : (D.fail.sat_vegetation ? '<p class="fsr-e">Vegetation feed unavailable.</p>' : '<p class="fsr-e">No covered crop region in this country. Country-level vegetation health only.</p>');
    var vh = cv ? '<div class="fsr-rd"><div class="fsr-rh"><b>Vegetation health, all cropland</b>' + chip(cv) + '</div><div class="fsr-rv">' + (cv.vhi != null ? 'VHI ' + Math.round(cv.vhi) : 'VHI no reading') +
      (cv.vhi_pct_1991_2020 != null ? ' · percentile ' + Math.round(cv.vhi_pct_1991_2020) + ' for the week (1991-2020)' : '') + (cv.trend ? ' · ' + esc(cv.trend) : '') + '</div><div class="fsr-m">' + esc(cv.meaning || '') +
      '</div><div class="fsr-s">NOAA STAR, country cropland average · as of ' + esc(fmt(cv.data_date || cv.week_end)) + '</div></div>' : (D.fail.sat_vegetation ? '<p class="fsr-e">Vegetation feed unavailable.</p>' : '<p class="fsr-e">NOAA publishes no cropland series we read for this country.</p>');
    var crops = {}; regs.forEach(function (x) { crops[x.crop] = (crops[x.crop] || []).concat(x.stage || 'n/a'); });
    var cropsHtml = Object.keys(crops).length ? '<ul class="fsr-ul">' + Object.keys(crops).map(function (c) { return '<li>' + (typeof fsCropLink === 'function' ? fsCropLink(c, cropName(c)) : esc(cropName(c))) + ': ' + esc(crops[c].filter(function (v, i, a) { return a.indexOf(v) === i; }).join(', ')) + '</li>'; }).join('') + '</ul>' : '';
    var lat = regs[0] ? regs[0].lat : null, lon = regs[0] ? regs[0].lon : null;
    show(cname(iso), 'Country report', 'iso:' + iso,
      sec('Vegetation health', vh) + sec('Covered crop regions', list) + (cropsHtml ? sec('Crops and their stage now', cropsHtml) : '') +
      sec('Early warning', ewHtml(ewRows(function (x) { return x.iso === iso; }))) + sec('Country', countryHtml(iso)) + sec('News and disaster alerts', newsHtml(iso, null, null)),
      null, null);
  }
  function cropReport(key) {
    var c = key.replace(/^crop:/, ''), regs = D.rows.filter(function (x) { return x.crop === c; });
    show(cropName(c), regs.length + ' covered regions', 'crop:' + c,
      sec('Regions', '<ul class="fsr-ul">' + regs.map(function (x) { return '<li><button type="button" class="fsr-go" data-satq="' + esc(x.id) + '">' + esc(x.area) + ', ' + esc(cname(x.iso)) + '</button> ' + chip(x) + ' ' + chip(rec('rain', x.id)) + '</li>'; }).join('') + '</ul>') +
      '<p class="fsr-foot">' + (typeof fsCropLink === 'function' ? fsCropLink(c, cropName(c) + ' commodity page') : '') + '</p>', null, null);
  }
  function placeReport(p) {
    var best = null; D.rows.forEach(function (x) { var d = km(p.lat, p.lon, x.lat, x.lon); if (!best || d < best.d) best = { r: x, d: d }; });
    if (!best) return;
    var m = map(); if (m) { if (R.pin) m.removeLayer(R.pin); R.pin = L.circleMarker([p.lat, p.lon], { radius: 5, color: '#fff', weight: 2, fillColor: '#111', fillOpacity: 1, pane: 'fsSatReport' }).addTo(m); }
    regionReport(best.r.id, esc(p.name) + ' is not a covered region. Nearest covered region: <b>' + esc(best.r.area) + '</b>, ' + Math.round(best.d) + ' km away. The readings below are for that region, not for ' + esc(p.name.split(',')[0]) + '.');
    if (m) m.flyTo([p.lat, p.lon], 6, { duration: 0.6 });
  }
  function open(q) {
    return load().then(function () {
      if (!q) return;
      if (/^iso:/.test(q)) countryReport(q); else if (/^crop:/.test(q)) cropReport(q); else regionReport(q);
    });
  }

  /* ---------- panel ---------- */
  function panel() {
    var cv = document.getElementById('map-canvas'); if (!cv) return null;
    var el = document.getElementById('sat-report');
    if (!el) { el = document.createElement('aside'); el.id = 'sat-report'; el.setAttribute('aria-label', 'Region report'); el.hidden = true; cv.appendChild(el); }
    return el;
  }
  function show(title, sub, q, body, center, zoom) {
    var el = panel(); if (!el) return;
    R.open = q.replace(/^r:/, '');
    el.innerHTML = '<div class="fsr-head"><div><h3>' + esc(title) + '</h3><div class="fsr-sub">' + esc(sub) + '</div></div>' +
      '<button type="button" class="fsr-x" data-satclose aria-label="Close report">×</button></div><div class="fsr-body">' + body +
      '<button type="button" class="fsr-l" data-satshare>Copy link to this report</button></div>';
    el.hidden = false; el.scrollTop = 0;
    setUrl(R.open);
    var m = map(); if (m && center) m.flyTo(center, Math.max(zoom || 6, Math.min(m.getZoom(), 7)), { duration: 0.6 });
    highlight();
  }
  function close() { var el = panel(); if (el) { el.hidden = true; el.innerHTML = ''; } R.open = null; setUrl(null); var m = map(); if (m && R.pin) { m.removeLayer(R.pin); R.pin = null; } highlight(); }
  function setUrl(q) {
    try { var u = new URL(location.href); if (q) u.searchParams.set('sat_q', q); else u.searchParams.delete('sat_q'); history.replaceState(history.state, '', u); } catch (e) {}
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
  function drawLayer() {
    var m = map(); if (!m) return;
    if (!m.getPane('fsSatReport')) { var p = m.createPane('fsSatReport'); p.style.zIndex = 646; }
    if (R.layer) { m.removeLayer(R.layer); R.layer = null; }
    if (!window.FSSat || FSSat.mode !== 'satellite') return;
    var g = L.layerGroup();
    D.rows.forEach(function (r) {
      var rect = L.rectangle([[r.lat - 1, r.lon - 1], [r.lat + 1, r.lon + 1]], { pane: 'fsSatReport', bubblingMouseEvents: false, color: r.colour || '#ddd', weight: 1, opacity: 0.9, fill: true, fillOpacity: 0, keyboard: false });
      rect._fsId = r.id;
      rect.bindTooltip(esc(r.area + ' · ' + cropName(r.crop) + ' · VHI ' + (r.class_label || 'no reading') + ' · as of ' + fmtShort(r.data_date)), { sticky: true, className: 'fssat-tip' });
      rect.on('mouseover', function () { rect.setStyle({ weight: 2.5, fillOpacity: 0.12, fillColor: r.colour || '#ddd' }); });
      rect.on('mouseout', function () { if (R.open !== r.id) rect.setStyle({ weight: 1, fillOpacity: 0 }); });
      rect.on('click', function () { regionReport(r.id); });
      g.addLayer(rect);
    });
    R.layer = g.addTo(m); highlight();
  }
  function highlight() {
    if (!R.layer) return;
    R.layer.eachLayer(function (l) { var on = l._fsId === R.open; l.setStyle({ weight: on ? 3 : 1, fillOpacity: on ? 0.12 : 0 }); });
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
      var inBox = D.rows.some(function (r) { return Math.abs(ev.latlng.lat - r.lat) <= 1 && Math.abs(ev.latlng.lng - r.lon) <= 1; });
      var iso = inBox ? null : isoAt(ev.latlng), cv = iso && (D.veg.countries || {})[iso];
      if (!iso) { if (R.hover) { m.removeLayer(R.hover); R.hover = null; } return; }
      var txt = cname(iso) + (cv ? ' · VHI ' + (cv.class_label || 'no reading') + ' · as of ' + fmtShort(cv.data_date) : (D.fail.sat_vegetation ? ' · vegetation feed unavailable' : ' · no country VHI'));
      if (!R.hover) R.hover = L.tooltip({ className: 'fssat-tip', direction: 'top', offset: [0, -8] });
      R.hover.setLatLng(ev.latlng).setContent(esc(txt)); if (!m.hasLayer(R.hover)) R.hover.addTo(m);
    });
    m.on('mouseout', function () { if (R.hover) { m.removeLayer(R.hover); R.hover = null; } });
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
    var q = new URLSearchParams(location.search).get('sat_q');
    if (q && /^[A-Za-z0-9:_-]{2,40}$/.test(q)) {
      if (FSSat.mode !== 'satellite') { if (typeof showTab === 'function') showTab('global'); FSSat.setMode('satellite'); }
      open(q);
    }
  }
  function keyHtml() {
    var cl = ((D.veg.classes || {}).classes) || []; if (!cl.length) return D.fail.sat_vegetation ? '<div class="fsr-key"><div class="fssat-kh"><b>Crop regions</b><span>vegetation feed unavailable</span></div></div>' : '';
    return '<div class="fsr-key"><div class="fssat-kh"><b>Crop regions</b><span>NOAA VHI class · as of ' + esc(fmtShort(D.veg.data_date || D.veg.as_of)) + (D.kept.sat_vegetation ? ' · ' + esc(feedNote('sat_vegetation')) : '') + '</span></div>' +
      '<div class="fsr-ksw">' + cl.map(function (c) { return '<span><i style="border-color:' + esc(c.colour) + '"></i>' + esc(c.label) + '</span>'; }).join('') + '</div>' +
      '<p class="fssat-note">Thin outline = 2° around a covered region. Click it, or any country, for a report with what the readings mean.</p></div>';
  }
  window.FSSatReport = { open: open, close: close, keyHtml: keyHtml, chips: function (r) {
    var s = (r && r.satellite) || {}, out = [];
    [['vhi', 'VHI'], ['spi', 'Rain'], ['fires', 'Fires']].forEach(function (k) {
      var x = s[k[0]]; if (!x || !x.class_label) return;
      out.push('<span class="ew-satc" style="--c:' + esc(x.colour || '#888') + '" title="' + esc((x.meaning || '') + ' Source: ' + (x.source || '') + ', as of ' + fmt(x.data_date)) + '"><i></i>' + k[1] + ': ' + esc(x.class_label) + '</span>');
    });
    return out.length ? '<span class="ew-satcs">' + out.join('') + '</span>' : '';
  } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
