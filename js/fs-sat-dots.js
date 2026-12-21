/* FoodShield - per-layer marks for Map > Satellite (2026-12-20; rebuilt 2026-12-21 to the court map spec).
   Owner: "dont think the dots on the map show/ mean much" and "I did like the boxes of crops". Every regional layer now draws
   its OWN footprint box, never a dot and never another layer's boxes:
     Vegetation = sat_vegetation.json on the 2-degree crop box (NOAA VHI; dashed box = the national average stands in),
     Rain = sat_rain.json on its 2.5-degree CHIRPS cell, Fires = sat_fires.json on its 2-degree count box (class against the
     same week last year), All signals = crop_signals.json levels on the crop box, plus fire spikes (delta badges) and GDACS.
   Worse is brown (two steps), better is a blue-teal outline (strong step only), levels are vermilion / amber / deep red.
   A region read as normal is a 3 px neutral tick at its centre; a region with no reading gets no mark at all.
   Dots stay only for point readings: Heat and Soil moisture at the early-warning points (ERA5 via Open-Meteo).
   Sea temp = the four CPC Nino boxes. The 5 worst visible boxes per layer get a label (All signals: the same 5 in the shared fsRankFlagged order),
   collision-avoided and re-picked on every move; a label click shows the region's row in the right rail. Phone: no labels
   on load, the first tap on a box shows its label, the second opens the region view (FSSatReport.go).
   window.FSSatDots = { drawsNino: true, keyLine(): legend HTML for the Satellite panel ('' when nothing is drawn), refresh(), layer }.
   Fires 'fssat:dots' on document when the legend changes. */
(function () {
  'use strict';
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var dt = function (s) { var d = new Date(String(s || '').slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? null : d; };
  var dmy = function (s) { var d = dt(s); return d ? d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear() : 'n/a'; };
  var dm = function (s) { var d = dt(s); return d ? d.getUTCDate() + ' ' + MON[d.getUTCMonth()] : 'n/a'; };
  var num = function (v, dp) { return typeof v === 'number' && isFinite(v) ? v.toFixed(dp == null ? 0 : dp) : 'n/a'; };
  var sgn = function (v, dp) { return (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(dp); };
  var ok = function (v) { return typeof v === 'number' && isFinite(v); };
  var cropName = function (c) { return c === 'corn' ? 'maize' : String(c || '').replace(/_/g, ' '); };
  var pl = function (n, one, many) { return n + ' ' + (n === 1 ? one : many); };
  var ttl = function (r) { return (r.crop_label || cropName(r.crop)) + ', ' + (r.area || r.id); };
  /* Label text: "Manica, maize". The place is the short name before any bracket. */
  var plc = function (r) { var c = (window.FSCrop && FSCrop.region && FSCrop.region(r.id)) || {}; return String(c.place || r.area || r.id).replace(/\s*\(.*\)\s*$/, ''); };
  var map = function () { return window.Globe && Globe.state && Globe.state.map; };
  var phone = function () { return window.matchMedia && window.matchMedia('(max-width:600px)').matches; };
  var FILES = { veg: 'sat_vegetation', rain: 'sat_rain', fires: 'sat_fires', ew: 'early_warning', enso: 'enso', crop: 'crop_signals' };
  var NEED = { ndvi: ['veg', 'crop'], rain: ['rain', 'crop'], fires: ['fires', 'crop'], lst: ['ew'], soil: ['ew'], sst: ['enso'], none: ['crop'] };
  /* Court spec colours (21 Dec 2026). Brown/green was rejected: it fails the protan check and green fights the NDVI imagery. */
  var C = { mod: '#d98b3a', strong: '#a4531a', better: '#4aa3c7', tick: '#9aa3ad', case: '#0b0d10' };
  var LV = { alert: '#c62828', warning: '#e8603a', watch: '#e8c25a' };
  var X = { d: {}, m: {}, err: {}, layer: null, pts: [], info: null, group: null, labels: null, tok: 0, timer: 0, map: null, tap: null };

  (function () {
    var st = document.createElement('style'); st.id = 'fs-sat-dots-styles';
    st.textContent =
      /* The region-report boxes and dots (js/fs-sat-report.js) stay hidden under a layer's own marks; the open region's
         box (stroke 2.5) and its pin (white) still show. */
      '.fs-sat-own .leaflet-fsSatReport-pane path:not(.fsd-region):not([stroke-width="2.5"]):not([stroke="#fff"]){display:none;}' +
      '.fsdot{display:flex;align-items:center;justify-content:center;cursor:pointer;}' +
      '.fsd{display:block;width:10px;height:10px;box-sizing:border-box;border-radius:50%;background:var(--c);border:1.5px solid #0b0d10;}' +
      '.fsd.is-f{box-shadow:0 0 0 1.5px #fff,0 0 0 3px #0b0d10;}' +
      '.fsd-t{display:block;width:3px;height:3px;border-radius:50%;background:' + C.tick + ';opacity:.55;}' +
      '.fsdot:focus-visible .fsd,.fsdot:focus-visible .fsd-b,.fsdot:focus-visible .fsd-t{outline:2px solid var(--accent,#7ab8ff);outline-offset:2px;}' +
      '.fsd-bw{overflow:visible;}.fsd-b{position:absolute;left:0;top:0;transform:translate(-50%,-50%);white-space:nowrap;padding:1px 5px;border-radius:8px;background:rgba(14,18,24,.92);' +
      'border:1.5px solid var(--c);color:#fff;font:600 11px/14px "Geist Mono",monospace;cursor:pointer;}' +
      '.fsd-nlw{overflow:visible;}.fsd-nl{position:absolute;left:0;white-space:nowrap;padding:1px 5px;border-radius:2px;background:rgba(14,18,24,.82);color:#f2f2f2;font:600 11px/15px Geist,sans-serif;}' +
      '.fsd-nl.is-n{transform:translate(-50%,-100%);margin-top:-3px;}.fsd-nl.is-s{transform:translate(-50%,0);margin-top:3px;}.fsd-nl small{font:400 10px Geist,sans-serif;opacity:.8;}' +
      /* Box labels: an opaque dark pill, so it reads on desert and on forest; a click shows the region in the right rail. */
      '.fsd-lw{overflow:visible;}.fsd-lb{position:absolute;left:0;bottom:0;transform:translateX(-50%);white-space:nowrap;padding:2px 6px 2px 5px;border-radius:2px;background:#0e1218;border:1px solid rgba(255,255,255,.14);' +
      'color:#f2f2f2;font:500 11px/15px Geist,sans-serif;cursor:pointer;display:flex;align-items:center;gap:5px;box-shadow:0 1px 2px rgba(0,0,0,.5);}' +
      '.fsd-lb i{flex:none;width:7px;height:7px;border-radius:1px;background:var(--c);}.fsd-lb b{font:500 10.5px "Geist Mono",monospace;color:#fff;}' +
      '.fsd-lb:hover,.fsd-lb:focus-visible{border-color:var(--accent,#7ab8ff);outline:none;}' +
      /* 2026-12-21: a Leaflet tooltip is absolutely positioned at left 0 of a zero-width pane, so with wrapping on it shrank
         to one word per line. width:max-content sizes it to the text, max-width caps it; same fix as the El Nino map tips. */
      '.leaflet-tooltip.fssat-tip{width:max-content;max-width:min(280px,80vw);white-space:normal;overflow-wrap:break-word;line-height:1.45;}' +
      '.fsdot-tw{padding:8px 10px;}.fsdot-t{font:11px/1.45 Geist,sans-serif;width:max-content;max-width:min(260px,76vw);white-space:normal;}.fsdot-t b{font-weight:600;}' +
      '.fsdot-big{font:600 14px/1.25 "Geist Mono",monospace;margin:3px 0 4px;}.fsdot-s{font-size:10px;color:var(--t-meta);margin-top:4px;}' +
      /* Legend in the Satellite panel: box swatches, the tick, the dashed box, and what no mark means. */
      '.fsk{display:grid;gap:5px;margin-top:2px;font:11.5px/1.35 Geist,sans-serif;color:var(--t2);}' +
      '.fsk-r{display:flex;align-items:center;gap:8px;}.fsk-r b{margin-left:auto;font:500 11px "Geist Mono",monospace;color:var(--t1);}' +
      '.fsk-s{flex:none;width:14px;height:11px;box-sizing:border-box;border:1.5px solid var(--c);background:color-mix(in srgb,var(--c) 28%,transparent);box-shadow:0 0 0 1px #0b0d10;}' +
      '.fsk-s.is-o{background:none;}.fsk-s.is-d{border-style:dashed;background:none;border-color:#c8ccd2;}' +
      '.fsk-t{flex:none;width:14px;display:flex;justify-content:center;}.fsk-t::before{content:"";width:3px;height:3px;border-radius:50%;background:' + C.tick + ';opacity:.8;}' +
      '.fsk-n{flex:none;width:14px;height:11px;box-sizing:border-box;border:1px dotted var(--t-meta);}' +
      '.fsk-b{flex:none;padding:0 4px;border-radius:7px;border:1.5px solid var(--c);font:600 9px/12px "Geist Mono",monospace;color:#fff;background:#0e1218;}' +
      '.fsk-d{font:10.5px/1.4 Geist,sans-serif;color:var(--t-meta);margin-top:2px;}' +
      /* Phone: the legend is a compact two-column strip over the map; the method line is in the panel fold and the rail. */
      '@media (max-width:600px){#sat-key .fsk{grid-template-columns:1fr 1fr;gap:3px 10px;font-size:11px;}#sat-key .fsk-d,#sat-key .fsk-r.is-x{display:none;}#sat-key .fsk-r b{font-size:11px;white-space:nowrap;}}';
    document.head.appendChild(st);
  })();

  /* ---------- data ---------- */
  function get(k) {
    if (X.d[k] || X.err[k]) return Promise.resolve();
    return fetch('data/' + FILES[k] + '.json').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { X.d[k] = (j && j.data) || j || {}; X.m[k] = (j && j._meta) || {}; })
      .catch(function (e) { X.err[k] = String((e && e.message) || e); console.warn('[FoodShield] sat-dots feed failed', k, e); });
  }
  function load(key) {
    var feeds = (NEED[key] || []).concat(key === 'none' ? ['fires', 'ew'] : []);
    feeds.concat(['gdacs']).forEach(function (k) { delete X.err[k]; });
    var need = feeds.map(get);
    if (key === 'none') need.push(FSSat.loadGdacs().then(function (j) { X.d.gdacs = j.data || {}; X.m.gdacs = j._meta || {}; }, function (e) { X.err.gdacs = 'GDACS feed missing: ' + String((e && e.message) || e); console.warn('[FoodShield] sat-dots GDACS feed failed', e); }));
    return Promise.all(need);
  }
  var kept = function (k) { var q = X.m[k] && X.m[k].kept_last_good; return q ? ' (feed kept from ' + dmy(X.m[k].generated_at) + ')' : ''; };
  var tip = function (title, big, col, rows, src) {
    return '<div class="fsdot-t"><b>' + esc(title) + '</b><div class="fsdot-big"' + (col ? ' style="color:' + col + '"' : '') + '>' + esc(big) + '</div>' +
      rows.filter(Boolean).map(function (x) { return '<div>' + esc(x) + '</div>'; }).join('') + '<div class="fsdot-s">' + esc(src) + ' · click to open the region</div></div>';
  };
  /* The growing regions (crop_signals), so every layer counts over the same 641 as the rail. */
  var inCrop = function () { var o = null, CR = (X.d.crop || {}).regions; if (Array.isArray(CR) && CR.length) { o = {}; CR.forEach(function (c) { o[c.id] = c; }); } return o; };
  var tick = function (r, id, when) { return { id: r.id || id, lat: r.lat, lon: r.lon, tick: true, pri: -1, plain: ttl(r) + ': normal, ' + when, tip: '<div class="fsdot-t"><b>' + esc(ttl(r)) + '</b><div>Normal, ' + esc(when) + '</div></div>' }; };

  /* ---------- legend ---------- */
  var sw = function (col, txt, n, cls) { return '<div class="fsk-r"><i class="fsk-s' + (cls ? ' ' + cls : '') + '" style="--c:' + col + '"></i><span>' + txt + '</span>' + (n != null ? '<b>' + n + '</b>' : '') + '</div>'; };
  var tickRow = function (txt, n) { return '<div class="fsk-r"><i class="fsk-t"></i><span>' + txt + '</span>' + (n != null ? '<b>' + n + '</b>' : '') + '</div>'; };
  var noRow = function (txt, n) { return '<div class="fsk-r is-x"><i class="fsk-n"></i><span>' + txt + '</span>' + (n != null ? '<b>' + n + '</b>' : '') + '</div>'; };
  var dashRow = function (n) { return n ? '<div class="fsk-r is-x"><i class="fsk-s is-d"></i><span>Dashed: national average, not a regional reading</span><b>' + n + '</b></div>' : ''; };
  var legend = function (rows, foot) { return '<div class="fsk">' + rows.filter(Boolean).join('') + '</div>' + (foot ? '<div class="fsk-d">' + foot + '</div>' : ''); };

  /* ---------- builders: each returns {pts, line (legend HTML), count} ---------- */
  function cropBox(r) {
    var ew = ((X.d.ew || {}).rows || []).filter(function (e) { return e.id === r.id; })[0];
    var b = r.bbox || (r.geo && r.geo.bbox) || (ew && ew.geo && ew.geo.bbox);
    var f = r.box || ((((X.d.fires || {}).regions || {})[r.id] || {}).box);
    if (!b && f) b = [f.w, f.s, f.e, f.n];
    if (!b && ok(r.lat) && ok(r.lon)) b = [r.lon - 1, r.lat - 1, r.lon + 1, r.lat + 1];   /* the 2-degree crop box, as the region view draws it */
    return Array.isArray(b) && b.length === 4 && b.every(ok) && b[0] < b[2] && b[1] < b[3] ? b : null;
  }
  /* Vegetation: NOAA VHI classes. Light brown = stressed (VHI 36-39), dark brown = drought (VHI under 36, NOAA moderate to
     exceptional). Normal and favorable are ticks. */
  var VSTEP = { stressed: 1, moderate: 2, severe: 2, extreme: 2, exceptional: 2 };
  function bVeg() {
    var R = X.d.veg.regions || {}, CR = inCrop(), pts = [], nat = 0, last = '', n = [0, 0, 0], none = 0;
    Object.keys(R).forEach(function (id) {
      var r = R[id], p = r.vhi_pct; if (CR && !CR[r.id || id]) return;
      if (!ok(r.lat) || !ok(r.lon) || !ok(p) || !ok(r.vhi)) return;
      if (r.data_date > last) last = r.data_date;
      var s = VSTEP[r.class] || 0, fb = r.level === 'country', when = 'VHI ' + num(r.vhi) + ', week to ' + dm(r.week_end || r.data_date);
      n[s]++;
      if (!s) { pts.push(tick(r, id, when)); return; }
      if (fb) nat++;
      var col = s === 2 ? C.strong : C.mod;
      pts.push({ id: r.id || id, lat: r.lat, lon: r.lon, box: cropBox(r), col: col, dash: fb, flag: true, pri: s * 100 + (100 - r.vhi), lab: !fb, lrank: 100 - r.vhi,
        label: plc(r) + ', ' + cropName(r.crop), val: 'VHI ' + num(r.vhi), plain: ttl(r) + ': VHI ' + num(r.vhi, 1) + ', ' + (r.class_label || ''),
        tip: tip(ttl(r), 'VHI ' + num(r.vhi, 1) + ' · ' + (r.class_label || ''), col,
          ['Higher than ' + num(p) + '% of years for this week (NOAA, ' + (r.years || '1982-2025') + '); the normal is the middle, 50%.',
           'Week ' + dm(r.week_start) + ' to ' + dmy(r.week_end),
           fb ? 'National average: NOAA has no sub-national cropland series here, so the country mean of ' + (r.name || r.iso) + ' stands in.' : 'Cropland mean of ' + (r.name || 'the province') + '.'],
          'NOAA STAR Vegetation Health, observed by satellite' + kept('veg')) });
    });
    if (CR) none = Object.keys(CR).length - n[0] - n[1] - n[2];
    return { pts: pts, count: n[1] + n[2], line: legend([sw(C.strong, 'Drought, VHI under 36', n[2]), sw(C.mod, 'Stressed, VHI 36-39', n[1]), tickRow('Normal or better', n[0]), dashRow(nat), noRow('No mark: no reading (polar night, cloud)', none || null)],
      'NOAA VHI on cropland, week to ' + dmy(last) + '. Box: the 2° crop box.') };
  }
  /* Rain: CHIRPS 30-day SPI classes on the 2.5-degree cell. Dry is brown (moderately / severely or extremely), very or
     extremely wet is a blue-teal outline; near normal and moderately wet are ticks; no class (dry season) gets no mark. */
  var RSTEP = { moderately_dry: 1, severely_dry: 2, extremely_dry: 2, very_wet: -1, extremely_wet: -1 };
  function bRain() {
    var R = X.d.rain.regions || {}, CR = inCrop(), pts = [], last = '', cells = {}, n = { 1: 0, 2: 0, '-1': 0, 0: 0 }, none = 0;
    Object.keys(R).forEach(function (id) {
      var r = R[id], d = r.d30 || {}, c = r.cell || {}; if (CR && !CR[r.id || id]) return;
      if (!ok(r.lat) || !ok(r.lon) || !ok(d.mm) || !ok(d.normal_mm) || !r.class) { none++; return; }
      if (r.to > last) last = r.to;
      var s = RSTEP[r.class] || 0, pct = d.normal_mm > 0 ? Math.round(d.mm / d.normal_mm * 100) : null, when = num(d.mm) + ' mm in 30 days to ' + dm(d.to || r.to);
      n[s]++;
      if (!s) { pts.push(tick(r, id, when)); return; }
      var half = (ok(c.size_deg) ? c.size_deg : 2.5) / 2, cy = ok(c.center_lat) ? c.center_lat : r.lat, cx = ok(c.center_lon) ? c.center_lon : r.lon, k = c.index != null ? c.index : cy + ':' + cx;
      var name = ttl(r);
      if (cells[k]) { cells[k].also.push(name); return; }   /* regions in one CHIRPS cell share its reading: one box */
      var col = s === 2 ? C.strong : s === 1 ? C.mod : C.better, p = { id: r.id || id, lat: cy, lon: cx, box: [cx - half, cy - half, cx + half, cy + half], col: col, outline: s < 0, flag: true, also: [],
        pri: (s > 0 ? s * 1000 : 500) + Math.abs(d.anom_pct || 0), lab: s > 0, lrank: s * 1000 - (pct == null ? 0 : pct),
        label: plc(r) + ', ' + cropName(r.crop), val: pct != null ? pct + '% of normal' : r.class_label, plain: name + ': ' + num(d.mm) + ' mm, ' + r.class_label };
      p.mk = function () { return tip(name, num(d.mm) + ' mm' + (pct != null ? ' · ' + pct + '% of normal' : ''), col,
          ['Normal ' + num(d.normal_mm) + ' mm for the same 6 pentads (CHIRPS 1991-2020); ' + r.class_label + (ok(d.spi) ? ' (SPI ' + sgn(d.spi, 2) + ')' : ''), '30 days to ' + dmy(d.to || r.to),
           p.also.length ? 'Same cell: ' + p.also.join('; ') : ''], 'CHIRPS v3 (CHC, UC Santa Barbara), satellite and gauge; 2.5° cell' + kept('rain')); };
      cells[k] = p; pts.push(p);
    });
    pts.forEach(function (p) { if (p.mk) { p.tip = p.mk(); delete p.mk; } });
    if (CR) none = Object.keys(CR).length - n[0] - n[1] - n[2] - n['-1'];
    return { pts: pts, count: n[1] + n[2] + n['-1'], line: legend([sw(C.strong, 'Severely or extremely dry', n[2]), sw(C.mod, 'Moderately dry', n[1]), sw(C.better, 'Very or extremely wet', n['-1'], 'is-o'), tickRow('Near normal or a little wet', n[0]),
      noRow('No mark: dry season or no reading', none || null)], 'CHIRPS 30-day rain against 1991-2020, to ' + dmy(last) + '. Box: the 2.5° CHIRPS cell; a region counts once, a shared cell draws once.') };
  }
  /* Fires: VIIRS detections in the 2-degree box against the same 7 days last year. Higher = light brown, much higher = dark
     brown; similar, lower and few are ticks; no last-year baseline gets no mark. Not a cropland count. */
  var FSTEP = { higher: 1, much_higher: 2 };
  function bFires() {
    var R = X.d.fires.regions || {}, CR = inCrop(), pts = [], seen = {}, last = '', n = [0, 0, 0], nob = 0;
    Object.keys(R).forEach(function (id) {
      var r = R[id], c = r.count_7d; if (CR && !CR[r.id || id]) return;
      if (!ok(r.lat) || !ok(r.lon) || !ok(c)) return;
      if (r.to > last) last = r.to;
      if (!r.class || r.class === 'no_baseline' || r.class === 'no_reading') { nob++; return; }
      var s = FSTEP[r.class] || 0, b = r.box || {}, k = [b.s, b.n, b.w, b.e].join(), dl = ok(r.last_year_7d) ? c - r.last_year_7d : null;
      if (seen[k]) return; seen[k] = 1;  /* regions sharing a box share its count */
      n[s]++;
      if (!s) { pts.push(tick(r, id, c + ' fires in 7 days, ' + (r.class_label || ''))); return; }
      var col = s === 2 ? C.strong : C.mod;
      pts.push({ id: r.id || id, lat: r.lat, lon: r.lon, box: cropBox(r), col: col, flag: true, much: s === 2, pri: s * 1e6 + (dl || 0), lab: true, lrank: dl || 0, delta: dl,
        label: plc(r) + ', ' + cropName(r.crop), val: dl != null ? sgn(dl, 0) + ' fires vs last year' : r.class_label, plain: ttl(r) + ': ' + c + ' fires in 7 days',
        tip: tip(ttl(r), (dl != null ? sgn(dl, 0) + ' vs last year' : c + ' detections'), col,
          [c + ' fire detections in 7 days' + (ok(r.last_year_7d) ? '; same 7 days last year: ' + r.last_year_7d : '') + (r.class_label ? ' (' + r.class_label + ')' : ''),
           'Counted in the 2° box around the region point, not on a cropland map: forest, grass, flares and towns are in the box.', '7 days to ' + dmy(r.to)],
          'NASA FIRMS VIIRS NOAA-20, observed by satellite' + kept('fires')) });
    });
    return { pts: pts, count: n[1] + n[2], line: legend([sw(C.strong, 'Far more fires than last year', n[2]), sw(C.mod, 'More fires than last year', n[1]), tickRow('Similar, fewer or few fires', n[0]),
      noRow('No mark: no last-year baseline', nob || null)], 'NASA FIRMS VIIRS, 7 days to ' + dmy(last) + ', against the same week last year. Box: the 2° count box, not cropland.') };
  }
  /* Heat and Soil: only the early-warning rows that carry an ERA5 indicator for the variable (point readings: dots stay). */
  function bEra(key) {
    var heat = key === 'obs_heat', pts = [], flagged = 0, last = '';
    ((X.d.ew || {}).rows || []).forEach(function (r) {
      var ind = (r.indicators || []).filter(function (i) { return i.key === key; })[0], g = r.geo || {}, lat = ok(g.lat) ? g.lat : r.lat, lon = ok(g.lon) ? g.lon : r.lon;
      if (!ind || !ok(lat) || !ok(lon)) return;
      var col = !ind.fired ? '#9aa0a8' : heat ? '#ef4b2d' : ind.direction === 'soil_wet' ? C.better : C.strong, what = !ind.fired ? 'not stressed' : heat ? 'hotter than usual' : ind.direction === 'soil_wet' ? 'wetter than usual' : 'drier than usual';
      if (ind.fired) flagged++; if (ind.as_of > last) last = ind.as_of;
      pts.push({ id: r.id, lat: lat, lon: lon, col: col, flag: !!ind.fired, pri: (ind.fired ? 100 : 0) + (ind.strong ? 10 : 0), plain: ttl(r) + ': ' + what,
        tip: tip(ttl(r), what, ind.fired ? col : null, [ind.label + ': ' + ind.value_text, ind.percentile_text, 'Flag rule: ' + ind.threshold, 'To ' + dmy(ind.as_of)], ind.source + ', observed' + kept('ew')) });
    });
    var dot = function (c, t) { return '<div class="fsk-r"><i class="fsd" style="--c:' + c + ';width:9px;height:9px;flex:none"></i><span>' + t + '</span></div>'; };
    return { pts: pts, line: legend(heat ? [dot('#ef4b2d', 'Hotter than usual'), dot('#9aa0a8', 'Not stressed')] : [dot(C.strong, 'Drier than usual'), dot(C.better, 'Wetter than usual'), dot('#9aa0a8', 'Not stressed')],
      (heat ? 'Hot days' : 'Root-zone soil moisture') + ' from ERA5 via Open-Meteo, read at ' + pl(pts.length, 'early-warning point', 'early-warning points') + ' only (' + flagged + ' flagged, ringed), to ' + dmy(last) + '. No dot elsewhere.') };
  }
  /* All signals: flagged crop boxes by level, coverage ticks, fire spikes as delta badges, current GDACS floods. */
  function bLevel() {
    var R = (X.d.crop || {}).regions || [], pts = [], W = (window.FSCrop && FSCrop.word) || {}, ORD = { alert: 4, warning: 3, watch: 2, none: 1 }, last = '', n = { alert: 0, warning: 0, watch: 0 }, ticks = 0;
    R.forEach(function (r) {
      if (r.level === 'none' && ok(r.lat) && ok(r.lon)) { ticks++; pts.push(tick(r, r.id, dm(r.as_of))); return; }
      /* 2026-12-21 (owner: "not too cluttered"): only watch, warning and alert are boxes; an unflagged region is a tick. */
      if (!ok(r.lat) || !ok(r.lon) || !(ORD[r.level] > 1)) return;
      if (r.as_of > last) last = r.as_of;
      n[r.level]++;
      pts.push({ id: r.id, row: r, lat: r.lat, lon: r.lon, box: cropBox(r), share: +r.share_of_national || 0, col: LV[r.level], flag: r.level === 'alert' || r.level === 'warning', pri: ORD[r.level],
        lab: r.level === 'alert' || r.level === 'warning', lrank: ORD[r.level] * 1000 + (+r.share_of_national || 0), label: plc(r) + ', ' + cropName(r.crop), val: W[r.level] || r.level,
        plain: ttl(r) + ': ' + (W[r.level] || r.level),
        tip: tip(ttl(r), W[r.level] || r.level, LV[r.level], [r.reason, r.stage ? 'Crop stage: ' + r.stage : '', 'As of ' + dmy(r.as_of)], 'FoodShield rules over NOAA VHI, CHIRPS, ERA5; observed inputs set the level') });
    });
    var count = n.alert + n.warning + n.watch;
    var fire = X.err.fires ? [] : bFires().pts.filter(function (p) { return p.flag; }).map(function (p) {
      return { id: p.id, lat: p.lat, lon: p.lon, badge: p.delta != null ? sgn(p.delta, 0) + ' vs last year' : 'fires up', rise: p.delta || 0, col: p.much ? '#ff4d3a' : '#ffffff', pri: -2, plain: p.plain, tip: p.tip };
    });
    X.floods = X.err.gdacs ? [] : FSSat.floodMarkers({ data: X.d.gdacs }, X.pane);
    var dates = Object.keys((X.d.fires || {}).regions || {}).map(function (id) { return X.d.fires.regions[id].to || ''; }).sort();
    var fh = typeof window.fsFlaggedHarvests === 'function' ? window.fsFlaggedHarvests(X.d.crop) : null;  /* as-of date, shared with the answer line */
    var badge = function (c, t) { return '<div class="fsk-r"><i class="fsk-b" style="--c:' + c + '">+</i><span>' + t + '</span></div>'; };
    var line = legend([n.alert ? sw(LV.alert, 'Alert:', n.alert + ' regions') : '', sw(LV.warning, 'Warning:', n.warning + ' regions'), sw(LV.watch, 'Watch:', n.watch + ' regions'), tickRow('Tracked, no flag:', ticks + ' regions'),
      X.err.fires ? noRow('Fire feed missing (sat_fires feed missing)') : badge('#ff4d3a', 'Fires far above last year') + badge('#ffffff', 'Fires above last year')],
      'As of ' + (fh ? fh.asOf : dmy(X.d.crop.as_of_date)) + '. ' +
      (X.err.fires ? '' : pl(fire.length, 'fire spike', 'fire spikes') + ' (NASA FIRMS, ' + dm(dates[dates.length - 1]) + kept('fires') + '); ') +
      (X.err.gdacs ? 'GDACS flood feed missing' : pl(X.floods.length, 'flood alert', 'flood alerts') + ' (GDACS), ' + dm(X.m.gdacs.generated_at)) +
      (X.err.ew ? '; early_warning box feed missing' : '') + '. Levels: FoodShield rules on NOAA VHI, CHIRPS, ERA5.');
    return { pts: pts.concat(fire), count: count + fire.length + X.floods.length, line: line };
  }

  /* ---------- sea temp: the four CPC Nino boxes ---------- */
  var BOXES = [{ k: 'nino12', n: 'Niño 1+2', s: -10, N: 0, w: -90, e: -80, lab: 's', note: 'Off the coast of Peru and Ecuador. FoodShield holds no separate Peru-coast index (ICEN); this box is the nearest reading.' },
               { k: 'nino3', n: 'Niño 3', s: -5, N: 5, w: -150, e: -90, lab: 'n', note: '' }, { k: 'nino34', n: 'Niño 3.4', s: -5, N: 5, w: -170, e: -120, lab: 's', note: 'The box NOAA uses to call El Niño.' },
               { k: 'nino4', n: 'Niño 4', s: -5, N: 5, w: 160, e: 210, lab: 'n', note: '' }];
  function bNino() {
    var wr = (X.d.enso || {}).weekly_regions || {}, rows = wr.rows || [], row = null, iso = null;
    rows.forEach(function (r) { var m = /^(\d{2})([A-Z]{3})(\d{4})$/.exec(r.date || ''), i = m ? MON.map(function (x) { return x.toUpperCase(); }).indexOf(m[2]) : -1; if (i < 0) return;
      var d = m[3] + '-' + String(i + 1).padStart(2, '0') + '-' + m[1]; if (!iso || d > iso) { iso = d; row = r; } });
    var g = L.layerGroup(), have = 0;
    BOXES.forEach(function (b) {
      var v = row && ok(row[b.k]) ? row[b.k] : null; if (v != null) have++;
      var col = v == null ? '#f2f2f2' : v > 0.5 ? '#ffa58a' : v < -0.5 ? '#8fc2ff' : '#f2f2f2';
      var t = tip(b.n, v == null ? 'No reading in the data' : sgn(v, 1) + ' °C', v == null ? null : col, [v == null ? '' : 'Anomaly against the 1991-2020 base, week centred ' + dmy(iso), b.note, b.s + ' to ' + b.N + ' degrees latitude'], 'NOAA CPC weekly Niño indices (wksst9120), observed');
      [-360, 0, 360].forEach(function (sh) {
        g.addLayer(L.rectangle([[b.s, b.w + sh], [b.N, b.e + sh]], { pane: X.pane, color: '#f2f2f2', weight: 1.5, fill: false, interactive: false }));
        var lab = L.marker([b.lab === 'n' ? b.N : b.s, (b.w + b.e) / 2 + sh], { pane: X.pane, keyboard: false, icon: L.divIcon({ className: 'fsd-nlw', iconSize: [0, 0],
          html: '<span class="fsd-nl is-' + b.lab + '"><b>' + esc(b.n) + '</b> ' + (v == null ? 'no reading' : '<span style="color:' + col + '">' + sgn(v, 1) + ' °C</span> <small>' + dm(iso) + '</small>') + '</span>' }) });
        lab.bindTooltip(t, { direction: 'top', offset: [0, -14], className: 'fssat-tip fsdot-tw' }); g.addLayer(lab);
      });
    });
    X.group = g.addTo(map());
    return { pts: [], count: have, line: legend(['<div class="fsk-r"><i class="fsk-s is-o" style="--c:#f2f2f2"></i><span>CPC Niño boxes 1+2, 3, 3.4 and 4</span></div>'],
      'Weekly anomaly against 1991-2020' + (iso ? ', week of ' + dmy(iso) : '') + (have < 4 ? '; ' + (4 - have) + ' without a reading' : '') + '. No separate Peru-coast index in the data.') };
  }

  /* ---------- drawing ---------- */
  function clear() {
    (X.reused || []).forEach(function (r) {
      r.layer.off('mouseover mouseout click', r.paint); r.layer.setStyle(r.style); r.layer.setBounds(r.bounds);
      if (r.tip) r.layer.bindTooltip(r.tip, r.tipOptions); else r.layer.unbindTooltip();
      var el = r.layer.getElement(); if (el) el.classList.remove('fsd-region');
    }); X.reused = [];
    var m = map(); if (X.group && m) m.removeLayer(X.group); X.group = null;
    if (X.labels && m) m.removeLayer(X.labels); X.labels = null; }
  function iconFor(p) {
    return p.icon || (p.icon = p.tick ? L.divIcon({ className: 'fsdot', iconSize: [9, 9], html: '<span class="fsd-t"></span>' })
      : p.badge ? L.divIcon({ className: 'fsd-bw', iconSize: [0, 0], html: '<span class="fsd-b" style="--c:' + p.col + '">' + esc(p.badge) + '</span>' })
      : L.divIcon({ className: 'fsdot', iconSize: [20, 20], html: '<span class="fsd' + (p.flag ? ' is-f' : '') + '" style="--c:' + p.col + '"></span>' }));
  }
  function go(id) { if (window.FSSatReport && FSSatReport.go) FSSatReport.go(id); }
  /* A label click shows the region's row in the right rail; with no row there (or no rail on screen) it opens the region. */
  function toRail(id) {
    var row = document.querySelector('#sat-rail [data-satq="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]');
    var li = row && row.closest('li'), vis = li && li.getBoundingClientRect().width > 0;
    if (!vis) { go(id); return; }
    li.scrollIntoView({ behavior: 'smooth', block: 'center' }); li.classList.add('fsrl-flash'); setTimeout(function () { li.classList.remove('fsrl-flash'); }, 1600);
    try { row.focus({ preventScroll: true }); } catch (e) {}
  }
  /* Phone: the first tap on a box shows its label, a second tap opens the region. */
  function boxClick(id) { if (phone() && X.tap !== id) { X.tap = id; labels(); return; } X.tap = null; go(id); }
  /* Boxes overlap (a 2-degree box sits on its neighbours). The top box is the higher level, then the larger share of the national crop;
     a click that lands in several boxes opens the one whose centre is nearest. */
  var boxRank = function (a, b) { return (a.pri || 0) - (b.pri || 0) || (a.share || 0) - (b.share || 0); };
  function pickAt(latlng, fallback) {
    var best = fallback, bd = Infinity, cs = Math.cos(latlng.lat * Math.PI / 180);
    (X.pts || []).forEach(function (p) {
      if (!p.box) return;
      var sh = 360 * Math.round((latlng.lng - (p.box[0] + p.box[2]) / 2) / 360), lo = latlng.lng - sh;
      if (lo < p.box[0] || lo > p.box[2] || latlng.lat < p.box[1] || latlng.lat > p.box[3]) return;
      var d = Math.pow(latlng.lat - (p.box[1] + p.box[3]) / 2, 2) + Math.pow((lo - (p.box[0] + p.box[2]) / 2) * cs, 2);
      if (d < bd) { bd = d; best = p.id; }
    });
    return best;
  }
  function draw() {
    var m = map(); if (!m) return;
    if (X.layer !== 'sst') clear();
    var all = X.layer === 'none', report = {};
    m.getContainer().classList.toggle('fs-all-signals', all);
    m.getContainer().classList.toggle('fs-sat-own', !!X.layer && X.layer !== 'sst');
    if (!X.layer || X.layer === 'sst') return;
    /* All signals at regional zoom reuses the report's rectangles (their hover and nearest-centre click), restoring their
       styles and tooltips on exit. Below zoom 4 our own boxes draw. */
    if (all && m.getZoom() >= 4) m.eachLayer(function (l) {
      if (l.options && l.options.pane === 'fsSatReport' && l.getBounds && l._fsId) report[l._fsId] = l;  /* js/fs-sat-report.js tags each box with its region id */
    });
    var b = m.getBounds().pad(0.08), g = L.layerGroup(), cases = [], mains = [], top = [], bset = [];
    /* Ticks first, then boxes lowest level first (last on top), then badges. Every casing is drawn before every stroke. */
    var order = X.pts.filter(function (p) { return p.tick; }).concat(X.pts.filter(function (p) { return p.box; }).sort(boxRank), X.pts.filter(function (p) { return !p.tick && !p.box; }).sort(function (a, c) { return (c.rise || 0) - (a.rise || 0); }));
    X.drawn = [];
    order.forEach(function (p) {
      if (p.box ? p.box[3] < b.getSouth() || p.box[1] > b.getNorth() : p.lat < b.getSouth() || p.lat > b.getNorth()) return;
      for (var k = -2; k <= 2; k++) {
        var lo = p.lon + 360 * k, sh = 360 * k;
        if (p.box ? p.box[2] + sh < b.getWest() || p.box[0] + sh > b.getEast() : lo < b.getWest() || lo > b.getEast()) continue;
        if (p.box) {
          var bounds = [[p.box[1], p.box[0] + sh], [p.box[3], p.box[2] + sh]];
          /* 1.5 px solid stroke, 28% fill, a 1 px dark casing under the stroke; dashed = national average; better = outline only. */
          var style = { color: p.col, weight: 1.5, opacity: 1, fillColor: p.col, fill: !p.outline, fillOpacity: 0.28, dashArray: p.dash ? '4 3' : null };
          if (p.outline) style.fillOpacity = 0;
          var rect = k === 0 && report[p.id] ? report[p.id] : null; if (rect) delete report[p.id];
          cases.push(L.rectangle(bounds, { pane: rect ? 'fsSatReport' : X.pane, color: C.case, weight: 3.5, opacity: 0.85, fill: false, interactive: false, className: 'fsd-region' }));
          if (rect) {
            var old = rect.getTooltip(), paint = (function (r, st) { return function (e) { r.setStyle(st); if (e.type === 'click') later(); }; })(rect, style);
            X.reused.push({ layer: rect, style: Object.assign({}, rect.options, { weight: 1, opacity: 0.9, fillOpacity: 0 }), bounds: rect.getBounds(), tip: old && old.getContent(), tipOptions: old && old.options, paint: paint });
            rect.setBounds(bounds).setStyle(style); rect.on('mouseover mouseout click', paint); if (rect.bringToFront) top.push(rect);
            var el = rect.getElement(); if (el) el.classList.add('fsd-region');
          } else {
            rect = L.rectangle(bounds, Object.assign({ pane: X.pane, bubblingMouseEvents: false }, style));
            rect.on('click', (function (id) { return function (e) { boxClick(pickAt(e.latlng, id)); }; })(p.id)); mains.push(rect);
          }
          rect.bindTooltip(p.tip, { sticky: true, direction: 'top', className: 'fssat-tip fsdot-tw' });
          if (p.lab) X.drawn.push({ p: p, lat: p.box[3], lon: (p.box[0] + p.box[2]) / 2 + sh });
          continue;
        }
        if (p.badge) {  /* badges never overlap: the bigger rise is placed first (pri order), a clashing one is skipped */
          var bq = m.latLngToContainerPoint([p.lat, lo]), bw = p.badge.length * 6.8 + 16, bb = { l: bq.x - bw / 2, r: bq.x + bw / 2, t: bq.y - 10, b: bq.y + 10 }, bsz = m.getSize();
          if (bb.l < 2 || bb.r > bsz.x - 2 || bb.t < 2 || bb.b > bsz.y - 2) continue;   /* a pill that would cross the map edge is skipped */
          if (bset.some(function (o) { return bb.l < o.r && bb.r > o.l && bb.t < o.b && bb.b > o.t; })) continue;
          bset.push(bb);
        }
        var mk = L.marker([p.lat, lo], { pane: X.pane, icon: iconFor(p), keyboard: !p.tick, zIndexOffset: p.badge ? 500 : p.tick ? -500 : p.flag ? 1000 : 0 });
        mk.bindTooltip(p.tip, { direction: 'top', offset: [0, p.tick ? -4 : -8], className: 'fssat-tip fsdot-tw' });
        mk.on('click', function () { go(p.id); });
        mk.on('add', function () { var el = this.getElement(); if (el && !p.tick) { el.setAttribute('role', 'button'); el.setAttribute('aria-label', p.plain + '. Open the region.'); } });
        g.addLayer(mk);
      }
    });
    cases.forEach(function (r) { g.addLayer(r); }); mains.forEach(function (r) { g.addLayer(r); });
    if (all) (X.floods || []).forEach(function (mk) { g.addLayer(mk); });
    X.group = g.addTo(m);
    mains.forEach(function (r) { try { r.bringToFront(); } catch (e) {} });
    top.forEach(function (r) { try { r.bringToFront(); } catch (e) {} });   /* reused report boxes: above their casings, same bottom-to-top order */
    labels();
  }
  /* Labels: the worst visible boxes (5 per layer; All signals: the 5 worst in the shared fsRankFlagged order). A label that would
     overlap a placed label or a map control is skipped and the next one is tried. Phone: only the tapped box. */
  function labels() {
    var m = map(); if (!m) return;
    if (X.labels) { m.removeLayer(X.labels); X.labels = null; }
    if (!X.drawn || !X.drawn.length) return;
    if (!m.getPane('fsSatLabelPins')) { var pe = m.createPane('fsSatLabelPins'); pe.style.zIndex = 649; }
    var size = m.getSize(), cap = 5, placed = [], g = L.layerGroup(), mc = m.getContainer().getBoundingClientRect();
    ['map-mode', 'sat-panel', 'sat-key', 'sat-report'].forEach(function (id) {
      var el = document.getElementById(id); if (!el || el.hidden) return; var r = el.getBoundingClientRect(); if (!r.width) return;
      placed.push({ l: r.left - mc.left - 4, t: r.top - mc.top - 4, r: r.right - mc.left + 4, b: r.bottom - mc.top + 4 });
    });
    var rk = X.layer === 'none' && typeof window.fsRankFlagged === 'function' ? function (a, b) { return window.fsRankFlagged(a.p.row, b.p.row); } : function (a, b) { return b.p.lrank - a.p.lrank; };
    var list = X.drawn.slice().sort(rk), n = 0;   /* All signals: the same order as the answer line and the rail */
    if (phone()) list = list.filter(function (d) { return d.p.id === X.tap; });
    list.forEach(function (d) {
      if (n >= cap) return;
      var q = m.latLngToContainerPoint([d.lat, d.lon]), txt = d.p.label + ': ' + d.p.val, w = txt.length * 6.1 + 22, h = 19;
      var bx = { l: q.x - w / 2, r: q.x + w / 2, t: q.y - h - 2, b: q.y };
      if (bx.l < 2 || bx.r > size.x - 2 || bx.t < 2 || bx.b > size.y - 2) return;
      if (placed.some(function (o) { return bx.l < o.r && bx.r > o.l && bx.t < o.b && bx.b > o.t; })) return;
      placed.push(bx); n++;
      var p = d.p, mk = L.marker([d.lat, d.lon], { pane: 'fsSatLabelPins', keyboard: false, zIndexOffset: 2000, icon: L.divIcon({ className: 'fsd-lw', iconSize: [0, 0],
        html: '<span class="fsd-lb" role="button" tabindex="0" style="--c:' + p.col + '" aria-label="' + esc(p.label + ', ' + p.val + '. Show it in the list.') + '"><i></i>' + esc(p.label) + ': <b>' + esc(p.val) + '</b></span>' }) });
      mk.on('click', function () { toRail(p.id); });
      mk.on('add', function () { var el = this.getElement(), s = el && el.querySelector('.fsd-lb'); if (s) s.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toRail(p.id); } }); });
      g.addLayer(mk);
    });
    X.labels = g.addTo(m);
  }
  var later = function () { clearTimeout(X.timer); X.timer = setTimeout(draw, 90); };
  function fire() { try { document.dispatchEvent(new CustomEvent('fssat:dots', { detail: X.layer })); } catch (e) {} }

  function sync() {
    var m = map(), mode = window.FSSat && FSSat.mode, ov = window.FSSat && FSSat.overlay, key = mode === 'satellite' && ov !== 'flood' ? (ov || 'none') : null;
    clear(); X.floods = []; X.pts = []; X.drawn = []; X.info = null; X.layer = key; X.tap = null; var tok = ++X.tok;
    if (!m || !key || !(key in NEED)) { X.layer = null; draw(); fire(); return; }
    if (!X.pane) { X.pane = 'fsSatDots'; if (!m.getPane(X.pane)) { var el = m.createPane(X.pane); el.style.zIndex = 647; } }  /* above fsSatReport (646) */
    if (X.map !== m) { X.map = m; m.on('moveend', later); m.on('layeradd', function (e) { if (e.layer.options && e.layer.options.pane === 'fsSatReport' && e.layer.getBounds && X.layer === 'none') later(); }); }
    if (key !== 'sst') draw();
    load(key).then(function () {
      if (tok !== X.tok) return;
      var need = (NEED[key] || []).filter(function (k) { return k !== 'crop' || key === 'none'; }), bad = need.filter(function (k) { return X.err[k] || !X.d[k] || (k === 'crop' && !(X.d.crop.regions || []).length); });
      if (bad.length) { X.info = { n: 0, line: '<div class="fsk-d">Signals unavailable: ' + esc(bad.map(function (k) { return (FILES[k] || 'crop_signals') + ' feed missing'; }).join(', ')) + '.</div>' }; fire(); return; }
      var r = { ndvi: bVeg, rain: bRain, fires: bFires, lst: function () { return bEra('obs_heat'); }, soil: function () { return bEra('soil'); }, sst: bNino, none: bLevel }[key]();
      X.pts = r.pts.sort(function (a, b) { return b.pri - a.pri; }); X.info = { n: r.count != null ? r.count : r.pts.length, line: r.line };
      draw(); fire();
    });
  }
  function boot() { if (!map() || !window.FSSat || !window.L) return setTimeout(boot, 200); sync(); }
  ['fssat:mode', 'fssat:layer'].forEach(function (ev) { document.addEventListener(ev, function () { setTimeout(sync, 0); }); });
  window.addEventListener('resize', function () { if (X.layer) { clearTimeout(X.rt); X.rt = setTimeout(labels, 150); } });
  window.FSSatDots = { drawsNino: true, refresh: sync, relabel: labels, get layer() { return X.layer; }, get count() { return X.info ? X.info.n : 0; },
                       keyLine: function () { return X.info ? X.info.line : ''; } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
