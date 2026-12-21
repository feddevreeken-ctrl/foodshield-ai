/* FoodShield - per-layer point overlays for Map > Satellite (2026-12-20).
   Owner: "dont you think switching from these maps should show other things like dots". Each raster layer brings the points
   FoodShield monitors for that variable, from the files the region reports read: Vegetation = sat_vegetation.json (one dot per
   crop region, NOAA VHI against the same week in 1982-2025; hollow = the national average stands in), Rain = sat_rain.json
   (CHIRPS 30-day rain, class colours; grey = dry season), Heat and Soil moisture = early_warning.json indicators that read ERA5
   via Open-Meteo (only those points), Fires = sat_fires.json (7-day VIIRS count within 1 degree of the region, a fixed-size
   badge, not a cropland count), Sea temp = the four CPC Nino boxes with the weekly anomaly from enso.json, All signals = crop_signals.json
   level boxes plus fire spikes and current GDACS alerts. The Floods layer has its own marks in the parent. Dots are fixed-size and never scaled; solid = an
   observed reading, hollow = a fallback. A region with no reading gets no dot. A click opens the region view (FSSatReport.go).
   Thinned by a pixel grid at zoom 4 and below (flagged first), everything from zoom 5.
   window.FSSatDots = { drawsNino: true, keyLine(): HTML for the Satellite key (one line, '' when there are no dots), refresh(), layer }.
   Fires 'fssat:dots' on document when the line changes. */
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
  var map = function () { return window.Globe && Globe.state && Globe.state.map; };
  var FILES = { veg: 'sat_vegetation', rain: 'sat_rain', fires: 'sat_fires', ew: 'early_warning', enso: 'enso', crop: 'crop_signals' };
  var NEED = { ndvi: ['veg'], rain: ['rain'], fires: ['fires'], lst: ['ew'], soil: ['ew'], sst: ['enso'], none: ['crop'] };
  var X = { d: {}, m: {}, err: {}, layer: null, pts: [], info: null, group: null, tok: 0, timer: 0, map: null };

  (function () {
    var st = document.createElement('style'); st.id = 'fs-sat-dots-styles';
    st.textContent =
      '.fs-all-signals .leaflet-fsSatReport-pane path:not(.fsd-region){display:none;}' +
      '.fsdot{display:flex;align-items:center;justify-content:center;cursor:pointer;}' +
      '.fsd{display:block;width:10px;height:10px;box-sizing:border-box;border-radius:50%;background:var(--c);border:1.5px solid #0b0d10;}' +
      '.fsd.is-h{width:12px;height:12px;background:rgba(11,13,16,.45);border:2px dashed var(--c);}' +
      '.fsd.is-f{box-shadow:0 0 0 1.5px #fff,0 0 0 3px #0b0d10;}' +
      '.fsdot:focus-visible .fsd,.fsdot:focus-visible .fsd-b{outline:2px solid var(--accent,#7ab8ff);outline-offset:2px;}' +
      '.fsd-b{display:flex;align-items:center;justify-content:center;width:28px;height:16px;box-sizing:border-box;border-radius:8px;background:rgba(14,18,24,.9);' +
      'border:1.5px solid var(--c);color:#fff;font:600 9.5px/1 "Geist Mono",monospace;}.fsd-b.is-f{box-shadow:0 0 0 1.5px #fff;}' +
      '.fsd-nlw{overflow:visible;}.fsd-nl{position:absolute;left:0;white-space:nowrap;padding:1px 5px;border-radius:2px;background:rgba(14,18,24,.82);color:#f2f2f2;font:600 11px/15px Geist,sans-serif;}' +
      '.fsd-nl.is-n{transform:translate(-50%,-100%);margin-top:-3px;}.fsd-nl.is-s{transform:translate(-50%,0);margin-top:3px;}.fsd-nl small{font:400 10px Geist,sans-serif;opacity:.8;}' +
      /* 2026-12-21: a Leaflet tooltip is absolutely positioned at left 0 of a zero-width pane, so with wrapping on it shrank
         to one word per line. width:max-content sizes it to the text, max-width caps it; same fix as the El Nino map tips. */
      '.leaflet-tooltip.fssat-tip{width:max-content;max-width:min(280px,80vw);white-space:normal;overflow-wrap:break-word;line-height:1.45;}' +
      '.fsdot-tw{padding:8px 10px;}.fsdot-t{font:11px/1.45 Geist,sans-serif;width:max-content;max-width:min(260px,76vw);white-space:normal;}.fsdot-t b{font-weight:600;}' +
      '.fsdot-big{font:600 14px/1.25 "Geist Mono",monospace;margin:3px 0 4px;}.fsdot-s{font-size:10px;color:var(--t-meta);margin-top:4px;}' +
      '.fsdot-kl{display:inline-flex;align-items:center;flex-wrap:wrap;gap:2px 6px;font:11px/1.4 Geist,sans-serif;color:var(--t2);}' +
      '.fsd-k{display:inline-block;width:9px;height:9px;border-radius:50%;box-sizing:border-box;border:1px solid #0b0d10;}';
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

  /* ---------- point builders: each returns {pts, line} ---------- */
  var swatch = function (cols) { return cols.map(function (c) { return '<i class="fsd-k" style="background:' + c + '"></i>'; }).join(''); };
  var VEG = [[10, '#8c510a', 'far below normal'], [25, '#d8a35c', 'below normal'], [75, '#c4c6ca', 'near normal'], [90, '#7fbf7b', 'above normal'], [101, '#1b7837', 'far above normal']];
  function bVeg() {
    var R = X.d.veg.regions || {}, pts = [], nat = 0, last = '';
    Object.keys(R).forEach(function (id) {
      var r = R[id], p = r.vhi_pct; if (!ok(r.lat) || !ok(r.lon) || !ok(p) || !ok(r.vhi)) return;
      var bin = VEG.filter(function (b) { return p < b[0]; })[0], fb = r.level === 'country'; if (fb) nat++;
      if (r.data_date > last) last = r.data_date;
      pts.push({ id: r.id || id, lat: r.lat, lon: r.lon, col: bin[1], hollow: fb, flag: p < 10, pri: 100 - p, plain: ttl(r) + ': VHI ' + num(r.vhi, 1) + ', ' + bin[2],
        tip: tip(ttl(r), 'VHI ' + num(r.vhi, 1) + ' · ' + bin[2], bin[1],
          ['Higher than ' + num(p) + '% of years for this week (NOAA, ' + (r.years || '1982-2025') + '); the normal is the middle, 50%.', r.class_label ? 'NOAA class: ' + r.class_label + (ok(r.vhi_pct_1991_2020) ? '; rank ' + num(r.vhi_pct_1991_2020) + '% in 1991-2020' : '') : '',
           'Week ' + dm(r.week_start) + ' to ' + dmy(r.week_end),
           fb ? 'National average: NOAA has no sub-national cropland series for this region, so the country mean of ' + (r.name || r.iso) + ' stands in.' : 'Cropland mean of ' + (r.name || 'the province') + '.'],
          'NOAA STAR Vegetation Health, observed by satellite' + kept('veg')) });
    });
    return { pts: pts, line: swatch(VEG.map(function (b) { return b[1]; })) + pl(pts.length, 'crop region', 'crop regions') + ', VHI against the same week in 1982-2025, ' + dm(last) + '. Dashed ring: ' + nat + ' use the national average.' };
  }
  function bRain() {
    var R = X.d.rain.regions || {}, pts = [], dry = 0, last = '', cls = (((X.d.rain.classes || {}).classes) || []).map(function (c) { return c.colour; });
    Object.keys(R).forEach(function (id) {
      var r = R[id], d = r.d30 || {}; if (!ok(r.lat) || !ok(r.lon) || !ok(d.mm) || !ok(d.normal_mm)) return;
      var base = ttl(r), src = 'CHIRPS v3 (CHC, UC Santa Barbara), satellite and gauge; 2.5-degree cell around the point' + kept('rain'), when = '30 days to ' + dmy(d.to || r.to);
      if (r.to > last) last = r.to;
      if (!r.class) {
        if (d.normal_mm >= 5) return;  /* no class and not a dry month: nothing to say, so no dot */
        dry++; pts.push({ id: r.id || id, lat: r.lat, lon: r.lon, col: '#8d9199', pri: -1, plain: base + ': dry season',
          tip: tip(base, 'Dry season', '#aab0b8', [num(d.mm, 1) + ' mm in 30 days; normal ' + num(d.normal_mm, 1) + ' mm (1991-2020)', 'Too dry a month to rate against a normal.', when], src) });
        return;
      }
      var pct = d.normal_mm > 0 ? Math.round(d.mm / d.normal_mm * 100) : null, dryc = /dry/.test(r.class), wet = r.class === 'very_wet' || r.class === 'extremely_wet';
      pts.push({ id: r.id || id, lat: r.lat, lon: r.lon, col: r.colour || '#e6e6e6', flag: (dryc && r.class !== 'near_normal') || wet, pri: Math.abs(d.anom_pct || 0) + (dryc || wet ? 1000 : 0),
        plain: base + ': ' + num(d.mm) + ' mm, ' + r.class_label,
        tip: tip(base, num(d.mm) + ' mm' + (pct != null ? ' · ' + pct + '% of normal' : ''), r.colour,
          ['Normal ' + num(d.normal_mm) + ' mm for the same 6 pentads (CHIRPS 1991-2020); ' + r.class_label + (ok(d.spi) ? ' (SPI ' + sgn(d.spi, 2) + ')' : ''), when], src) });
    });
    return { pts: pts, line: swatch(cls) + pl(pts.length, 'crop-belt CHIRPS cell', 'crop-belt CHIRPS cells') + ', 30-day rain against the 1991-2020 normal, ' + dm(last) + '. Grey: ' + dry + ' in dry season.' };
  }
  function bFires() {
    var R = X.d.fires.regions || {}, pts = [], seen = {}, last = '', hi = 0;
    Object.keys(R).forEach(function (id) {
      var r = R[id], n = r.count_7d; if (!ok(r.lat) || !ok(r.lon) || !ok(n) || n < 1) return;
      var b = r.box || {}, k = [b.s, b.n, b.w, b.e].join(); if (seen[k]) return; seen[k] = 1;  /* regions sharing a box share its count */
      var up = r.class === 'higher' || r.class === 'much_higher'; if (up) hi++; if (r.to > last) last = r.to;
      pts.push({ id: r.id || id, lat: r.lat, lon: r.lon, col: r.class === 'much_higher' ? '#ff4d3a' : (r.colour || '#f0f0f0'), flag: up, pri: (up ? 1e6 : 0) + n, badge: n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n),
        plain: ttl(r) + ': ' + n + ' fires in 7 days',
        tip: tip(ttl(r), n + ' fire detections in 7 days', null,
          [ok(r.last_year_7d) ? 'Same 7 days last year: ' + r.last_year_7d + (r.class_label ? ' (' + r.class_label + ')' : '') : 'No same-week baseline for last year in the feed.',
           'Counted within 1 degree of the region point, not on a cropland map: forest, grass, flares and towns are in the box.', '7 days to ' + dmy(r.to)],
          'NASA FIRMS VIIRS NOAA-20, observed by satellite' + kept('fires')) });
    });
    return { pts: pts, line: pl(pts.length, 'count badge', 'count badges') + ': VIIRS fire detections in 7 days within 1 degree of a crop region, to ' + dm(last) + ' (' + hi + ' above last year). Not a cropland count.' };
  }
  /* Heat and Soil: only the early-warning rows that carry an ERA5 indicator for the variable. */
  function bEra(key) {
    var heat = key === 'obs_heat', pts = [], flagged = 0, last = '';
    ((X.d.ew || {}).rows || []).forEach(function (r) {
      var ind = (r.indicators || []).filter(function (i) { return i.key === key; })[0], g = r.geo || {}, lat = ok(g.lat) ? g.lat : r.lat, lon = ok(g.lon) ? g.lon : r.lon;
      if (!ind || !ok(lat) || !ok(lon)) return;
      var col = !ind.fired ? '#9aa0a8' : heat ? '#ef4b2d' : ind.direction === 'soil_wet' ? '#4aa3ff' : '#c98a3a', what = !ind.fired ? 'not stressed' : heat ? 'hotter than usual' : ind.direction === 'soil_wet' ? 'wetter than usual' : 'drier than usual';
      if (ind.fired) flagged++; if (ind.as_of > last) last = ind.as_of;
      pts.push({ id: r.id, lat: lat, lon: lon, col: col, flag: !!ind.fired, pri: (ind.fired ? 100 : 0) + (ind.strong ? 10 : 0), plain: ttl(r) + ': ' + what,
        tip: tip(ttl(r), what, ind.fired ? col : null, [ind.label + ': ' + ind.value_text, ind.percentile_text, 'Flag rule: ' + ind.threshold, 'To ' + dmy(ind.as_of)], ind.source + ', observed' + kept('ew')) });
    });
    return { pts: pts, line: swatch(heat ? ['#ef4b2d', '#9aa0a8'] : ['#c98a3a', '#4aa3ff', '#9aa0a8']) + (heat ? 'Hot days' : 'Root-zone soil moisture') + ' from ERA5 via Open-Meteo, read at ' + pl(pts.length, 'early-warning point', 'early-warning points') + ' only: ' + flagged + ' flagged (ring), to ' + dm(last) + '. No dot elsewhere.' };
  }
  function cropBox(r) {
    var ew = ((X.d.ew || {}).rows || []).filter(function (e) { return e.id === r.id; })[0];
    var b = r.bbox || (r.geo && r.geo.bbox) || (ew && ew.geo && ew.geo.bbox);
    var f = r.box || ((((X.d.fires || {}).regions || {})[r.id] || {}).box);
    if (!b && f) b = [f.w, f.s, f.e, f.n];
    return Array.isArray(b) && b.length === 4 && b.every(ok) && b[0] < b[2] && b[1] < b[3] ? b : null;
  }
  function bLevel() {
    var R = (X.d.crop || {}).regions || [], pts = [], C = (window.FSCrop && FSCrop.colour) || {}, W = (window.FSCrop && FSCrop.word) || {}, ORD = { alert: 4, warning: 3, watch: 2, none: 1 }, last = '';
    R.forEach(function (r) {
      /* 2026-12-21 (owner: "not too cluttered"): only watch, warning and alert are drawn; unflagged regions get no box. */
      if (!ok(r.lat) || !ok(r.lon) || !(ORD[r.level] > 1)) return;
      if (r.as_of > last) last = r.as_of;
      pts.push({ id: r.id, lat: r.lat, lon: r.lon, box: cropBox(r), col: C[r.level] || '#8a887e', flag: r.level === 'alert' || r.level === 'warning', pri: ORD[r.level], plain: ttl(r) + ': ' + (W[r.level] || r.level),
        tip: tip(ttl(r), W[r.level] || r.level, C[r.level], [r.reason, r.stage ? 'Crop stage: ' + r.stage : '', 'As of ' + dmy(r.as_of)], 'FoodShield rules over NOAA VHI, CHIRPS, ERA5; observed inputs set the level') });
    });
    var count = pts.length, fire = X.err.fires ? [] : bFires().pts.filter(function (p) { return p.flag; });
    X.floods = X.err.gdacs ? [] : FSSat.floodMarkers({ data: X.d.gdacs }, X.pane);
    var dates = Object.keys((X.d.fires || {}).regions || {}).map(function (id) { return X.d.fires.regions[id].to || ''; }).sort();
    var line = count + ' flagged crop ' + (count === 1 ? 'region' : 'regions') + ' (of ' + R.length + ' tracked), as of ' + dm(last || X.d.crop.as_of_date) +
      (X.err.fires ? '; sat_fires feed missing' : '; ' + pl(fire.length, 'fire spike', 'fire spikes') + ' above last year (NASA FIRMS), ' + dm(dates[dates.length - 1]) + kept('fires')) +
      (X.err.gdacs ? '; GDACS flood feed missing' : '; ' + pl(X.floods.length, 'flood alert', 'flood alerts') + ' (GDACS), ' + dm(X.m.gdacs.generated_at)) +
      (X.err.ew ? '; early_warning box feed missing' : '') + '. Levels: FoodShield rules on NOAA VHI, CHIRPS, ERA5. Unflagged regions are not drawn.';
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
    return { pts: [], count: have, line: 'Outlined boxes: CPC Niño 1+2, 3, 3.4 and 4, weekly anomaly against 1991-2020' + (iso ? ', week of ' + dm(iso) : '') + (have < 4 ? '; ' + (4 - have) + ' without a reading' : '') + '. No separate Peru-coast index in the data.' };
  }

  /* ---------- drawing ---------- */
  function clear() {
    (X.reused || []).forEach(function (r) {
      r.layer.off('mouseover mouseout click', r.paint); r.layer.setStyle(r.style); r.layer.setBounds(r.bounds);
      if (r.tip) r.layer.bindTooltip(r.tip, r.tipOptions); else r.layer.unbindTooltip();
      var el = r.layer.getElement(); if (el) el.classList.remove('fsd-region');
    }); X.reused = [];
    var m = map(); if (X.group && m) m.removeLayer(X.group); X.group = null; }
  function iconFor(p) {
    return p.icon || (p.icon = p.badge ? L.divIcon({ className: 'fsdot', iconSize: [30, 20], html: '<span class="fsd-b' + (p.flag ? ' is-f' : '') + '" style="--c:' + p.col + '">' + esc(p.badge) + '</span>' })
      : L.divIcon({ className: 'fsdot', iconSize: [20, 20], html: '<span class="fsd' + (p.hollow ? ' is-h' : '') + (p.flag ? ' is-f' : '') + '" style="--c:' + p.col + '"></span>' }));
  }
  function go(id) { if (window.FSSatReport && FSSatReport.go) FSSatReport.go(id); }
  function draw() {
    var m = map(); if (!m) return;
    if (X.layer !== 'sst') clear();
    var all = X.layer === 'none', report = {}, rp = m.getPane('fsSatReport');
    m.getContainer().classList.toggle('fs-all-signals', all);
    if (rp) rp.style.display = all ? '' : X.layer && X.pts.length && m.getZoom() < 4 ? 'none' : '';
    if (!X.layer || X.layer === 'sst') return;
    /* At regional zoom reuse the report's rectangles, restoring their styles/tooltips on exit.
       Below zoom 4 its dots stay hidden and our feed bounds draw at every zoom. */
    if (all && m.getZoom() >= 4) m.eachLayer(function (l) {
      if (l.options && l.options.pane === 'fsSatReport' && l.getBounds && l._fsId) report[l._fsId] = l;  /* js/fs-sat-report.js tags each box with its region id */
    });
    var z = m.getZoom(), wide = X.layer === 'fires' ? 10 : 0, cell = all ? 0 : z <= 3 ? 24 + wide : z < 5 ? 14 + wide : 0, b = m.getBounds().pad(0.08), seen = {}, g = L.layerGroup();
    X.pts.forEach(function (p) {
      if (p.box ? p.box[3] < b.getSouth() || p.box[1] > b.getNorth() : p.lat < b.getSouth() || p.lat > b.getNorth()) return;
      for (var k = -2; k <= 2; k++) {
        var lo = p.lon + 360 * k, sh = 360 * k;
        if (p.box ? p.box[2] + sh < b.getWest() || p.box[0] + sh > b.getEast() : lo < b.getWest() || lo > b.getEast()) continue;
        if (p.box) {
          var bounds = [[p.box[1], p.box[0] + sh], [p.box[3], p.box[2] + sh]];
          var style = { color: p.col, weight: 1.5, opacity: 1, fillColor: p.col, fill: true, fillOpacity: 0.28, dashArray: null };
          var rect = k === 0 && report[p.id] ? report[p.id] : null; if (rect) delete report[p.id];
          if (rect) {
            var old = rect.getTooltip(), paint = (function (r, st) { return function (e) { r.setStyle(st); if (e.type === 'click') later(); }; })(rect, style);
            X.reused.push({ layer: rect, style: Object.assign({}, rect.options, { weight: 1, opacity: 0.9, fillOpacity: 0 }), bounds: rect.getBounds(), tip: old && old.getContent(), tipOptions: old && old.options, paint: paint });
            rect.setBounds(bounds).setStyle(style); rect.on('mouseover mouseout click', paint);
            var el = rect.getElement(); if (el) el.classList.add('fsd-region');
          } else {
            rect = L.rectangle(bounds, Object.assign({ pane: X.pane, bubblingMouseEvents: false }, style));
            rect.on('click', (function (id) { return function () { go(id); }; })(p.id)); g.addLayer(rect);
          }
          rect.bindTooltip(p.tip, { sticky: true, direction: 'top', className: 'fssat-tip fsdot-tw' });
          continue;
        }
        if (cell) {  /* keep a point only when no kept point is within `cell` px: spacing is guaranteed, and flagged points are tried first */
          var q = m.project([p.lat, lo], z), cx = Math.floor(q.x / cell), cy = Math.floor(q.y / cell), near = false;
          for (var i = -1; i <= 1 && !near; i++) for (var j = -1; j <= 1 && !near; j++) (seen[(cx + i) + ':' + (cy + j)] || []).forEach(function (o) { if (Math.abs(o[0] - q.x) < cell && Math.abs(o[1] - q.y) < cell) near = true; });
          if (near) continue; (seen[cx + ':' + cy] = seen[cx + ':' + cy] || []).push([q.x, q.y]);
        }
        var mk = L.marker([p.lat, lo], { pane: X.pane, icon: iconFor(p), keyboard: true, zIndexOffset: p.flag ? 1000 : 0 });
        mk.bindTooltip(p.tip, { direction: 'top', offset: [0, -8], className: 'fssat-tip fsdot-tw' });
        mk.on('click', function () { go(p.id); });
        mk.on('add', function () { var el = this.getElement(); if (el) { el.setAttribute('role', 'button'); el.setAttribute('aria-label', p.plain + '. Open the region.'); } });
        g.addLayer(mk);
      }
    });
    if (all) (X.floods || []).forEach(function (mk) { g.addLayer(mk); });
    X.group = g.addTo(m);
  }
  var later = function () { clearTimeout(X.timer); X.timer = setTimeout(draw, 90); };
  function fire() { try { document.dispatchEvent(new CustomEvent('fssat:dots', { detail: X.layer })); } catch (e) {} }

  function sync() {
    var m = map(), mode = window.FSSat && FSSat.mode, ov = window.FSSat && FSSat.overlay, key = mode === 'satellite' && ov !== 'flood' ? (ov || 'none') : null;
    clear(); X.floods = []; X.pts = []; X.info = null; X.layer = key; var tok = ++X.tok;
    if (!m || !key || !(key in NEED)) { X.layer = null; draw(); fire(); return; }
    if (!X.pane) { X.pane = 'fsSatDots'; if (!m.getPane(X.pane)) { var el = m.createPane(X.pane); el.style.zIndex = 647; } }  /* above fsSatReport (646), whose own region dots sit under these */
    if (X.map !== m) { X.map = m; m.on('moveend', later); m.on('layeradd', function (e) { if (e.layer.options && e.layer.options.pane === 'fsSatReport' && e.layer.getBounds && X.layer === 'none') later(); }); }
    if (key !== 'sst') draw();
    load(key).then(function () {
      if (tok !== X.tok) return;
      var need = NEED[key] || [], bad = need.filter(function (k) { return X.err[k] || !X.d[k] || (k === 'crop' && !(X.d.crop.regions || []).length); });
      if (bad.length) { X.info = { n: 0, line: 'Signals unavailable: ' + bad.map(function (k) { return (FILES[k] || 'crop_signals') + ' feed missing'; }).join(', ') + '.' }; fire(); return; }
      var r = { ndvi: bVeg, rain: bRain, fires: bFires, lst: function () { return bEra('obs_heat'); }, soil: function () { return bEra('soil'); }, sst: bNino, none: bLevel }[key]();
      X.pts = r.pts.sort(function (a, b) { return b.pri - a.pri; }); X.info = { n: r.count != null ? r.count : r.pts.length, line: r.line };
      draw(); fire();
    });
  }
  function boot() { if (!map() || !window.FSSat || !window.L) return setTimeout(boot, 200); sync(); }
  ['fssat:mode', 'fssat:layer'].forEach(function (ev) { document.addEventListener(ev, function () { setTimeout(sync, 0); }); });
  window.FSSatDots = { drawsNino: true, refresh: sync, get layer() { return X.layer; }, get count() { return X.info ? X.info.n : 0; },
                       keyLine: function () { return X.info ? '<span class="fsdot-kl">' + X.info.line.replace(/(<[^>]*>)|([^<]+)/g, function (m, tag, txt) { return tag || esc(txt); }) + '</span>' : ''; } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
