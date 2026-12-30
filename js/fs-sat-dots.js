/* FoodShield - per-layer marks for Map > Satellite (2026-12-20; rebuilt 2026-12-21 to the court map spec).
   Owner: "dont think the dots on the map show/ mean much" and "I did like the boxes of crops". Every regional layer now draws
   its OWN footprint box, never a dot and never another layer's boxes:
     Vegetation = sat_vegetation.json on the 2-degree crop box (NOAA VHI; dashed box = the national average stands in),
     Rain = the crop_signals rain class (CHIRPS 30-day SPI) on the crop box, Fires = sat_fires.json on its 2-degree count box
     (against the busiest week of five earlier years), Heat = days past the crop's limit (NOAA CPC, observed), Soil = dashed dots at the
     early-warning points (ERA5, modelled; no box, court 21 Dec 2026), All signals = crop_signals.json levels on the crop box, plus fire spikes and GDACS.
   Worse is brown (two steps), better is a blue-teal outline (strong step only), levels are vermilion / amber / deep red.
   A region read as normal is a 3 px neutral tick at its centre; a region with no reading gets no mark at all.
   Labels and the rail share one ranking per layer (ranked()).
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
  var FILES = { veg: 'sat_vegetation', rain: 'sat_rain', fires: 'sat_fires', ew: 'early_warning', enso: 'enso', crop: 'crop_signals', fhot: 'flood_hotspots', soil: 'sat_soil' };
  var NEED = { ndvi: ['veg', 'crop'], rain: ['crop'], fires: ['fires', 'crop'], flood: ['fhot', 'crop'], lst: ['crop'], soil: ['soil', 'crop'], sst: ['enso'], none: ['crop'] };
  /* Court spec colours (21 Dec 2026). Brown/green was rejected: it fails the protan check and green fights the NDVI imagery. */
  var C = { mod: '#d98b3a', strong: '#a4531a', better: '#4aa3c7', tick: '#9aa3ad', case: '#0b0d10' };
  /* Court verdict 21 Dec 2026: three brown steps where a class scale has them (VHI, SPI dry); wet = blue-teal outline steps. */
  var B3 = { 1: '#e3b26f', 2: '#cf7d36', 3: '#9c4716' }, WET = { 1: '#86c6e0', 2: '#3f9fc9' }, GREY = '#9aa3ad';
  var LV = { alert: '#d0402f', warning: '#e8703a', monitor: '#eb9540', watch: '#e8c25a' };
  var X = { asked: {}, d: {}, m: {}, err: {}, layer: null, pts: [], info: null, group: null, labels: null, tok: 0, timer: 0, map: null, tap: null };

  (function () {
    var st = document.createElement('style'); st.id = 'fs-sat-dots-styles';
    st.textContent =
      /* The region-report boxes and dots (js/fs-sat-report.js) stay hidden under a layer's own marks; the open region's
         box (stroke 2.5) and its pin (white) still show. */
      '.fs-sat-own .leaflet-fsSatReport-pane path:not(.fsd-region):not([stroke-width="2.5"]):not([stroke="#fff"]){display:none;}' +
      '.fsdot{display:flex;align-items:center;justify-content:center;cursor:pointer;}' +
      '.fsd{display:block;width:10px;height:10px;box-sizing:border-box;border-radius:50%;background:var(--c);border:1.5px solid #0b0d10;}' +
      '.fsd.is-f{box-shadow:0 0 0 1.5px #fff,0 0 0 3px #0b0d10;}' +
      /* Modelled point readings (Heat, Soil: ERA5 at the early-warning points): a dashed outline, a lighter fill. */
      '.fsd.is-m{background:var(--c);border:1.5px solid #0b0d10;opacity:.8;}' +
      /* 2026-12-22 (owner: "for the heat and soil moisture you barely see the circles"): a flagged point is 16 px with a dashed
         white ring (dashed = modelled) on a dark casing; an unflagged point stays small. */
      '.fsd.is-m.is-f{width:16px;height:16px;opacity:1;border:2px dashed #fff;box-shadow:0 0 0 2px #0b0d10;}' +
      /* Zoomed out a 2-degree box is about 6 px, so a flagged box is a fixed 11 px round mark there: same colour, same meaning. */
      '.fsd-sq{display:block;width:14px;height:14px;box-sizing:border-box;border-radius:50%;background:var(--c);border:1.5px solid #f4f1ea;box-shadow:0 0 0 1.5px #0b0d10;}' +
      '#map-canvas:not(.fs-near) .fsd-sq:not(.is-o){width:11px;height:11px;border-width:1px;}' +
      '@media (max-width:600px){#map-canvas:not(.fs-near) .fsd-sq:not(.is-o){width:8px;height:8px;border-width:0;}}' +
      '.fsd-sq.is-m{border-style:dashed;}' +
      '.fsd-sq.is-o{background:rgba(11,13,16,.55);border:2.5px solid var(--c);width:13px;height:13px;}.fsd-sq.is-h{background:repeating-linear-gradient(135deg,var(--c) 0 2px,#0b0d10 2px 4px);}' +
      '.fsd-fl{display:flex;align-items:center;justify-content:center;width:20px;height:20px;box-sizing:border-box;border-radius:50%;background:#0e1218;border:2px solid var(--c);color:var(--c);box-shadow:0 0 0 1px #0b0d10;}.fsd-fl.is-much{background:var(--c);border-color:#f4f1ea;color:#fff;}' +
      '.fsdot:focus-visible .fsd-sq,.fsdot:focus-visible .fsd-fl{outline:2px solid var(--accent,#7ab8ff);outline-offset:2px;}.fsdot:hover .fsd-sq,.fsdot:hover .fsd-fl{filter:brightness(1.2);}' +
      '.fsd-q{display:block;width:7px;height:7px;box-sizing:border-box;border-radius:50%;background:#8f99a3;border:1px solid #0b0f14;opacity:.8;}.fsd-q.is-nd{background:#0b0f14;border:1.5px dashed #c3cbd3;}.fsd-q.is-past{width:9px;height:9px;border-radius:1px;transform:rotate(45deg);background:#0b0f14;border:1.5px solid var(--c);opacity:1;}.fsd-q.is-jrc{width:11px;height:11px;background:radial-gradient(circle,var(--c) 0 1.75px,#0b0f14 2.25px);border:1.5px solid var(--c);opacity:1;}' +
      '.fs-all-signals .leaflet-fsSatLabels-pane{opacity:.6;}.fsd-w.is-monitor{background:#0b0d10 !important;border:2.200px solid var(--c);box-sizing:border-box;}.fsd-w{display:block;border-radius:50%;background:var(--c);box-shadow:0 0 0 2px rgba(8,11,15,.9);}.fsdot.is-point{z-index:9000 !important;}.fsdot.is-point::after{content:"";position:absolute;inset:-7px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1.5px #0b0d10,inset 0 0 0 1.5px #0b0d10;pointer-events:none;}#map-canvas:not(.fs-near) .fsk-near{display:none;}.fsdot:has(.fsd-w){display:flex;align-items:center;justify-content:center;}.fsdot:hover .fsd-w{box-shadow:0 0 0 1px #0b0d10,0 0 0 2.5px #f2efe6;}' +
      '.fsd-t{display:block;width:3px;height:3px;border-radius:50%;background:' + C.tick + ';opacity:.55;}' +
      '.fsdot:focus-visible .fsd,.fsdot:focus-visible .fsd-t{outline:2px solid var(--accent,#7ab8ff);outline-offset:2px;}' +
      '.fsd-nlw{overflow:visible;}.fsd-nl{position:absolute;left:0;white-space:nowrap;padding:1px 5px;border-radius:2px;background:rgba(14,18,24,.82);color:#f2f2f2;font:600 11px/15px Geist,sans-serif;}' +
      '.fsd-nl.is-n{transform:translate(-50%,-100%);margin-top:-3px;}.fsd-nl.is-s{transform:translate(-50%,0);margin-top:3px;}.fsd-nl small{font:400 11px Geist,sans-serif;opacity:.8;}' +
      /* Box labels: an opaque dark pill, so it reads on desert and on forest; a click shows the region in the right rail. */
      '.fsd-lw{overflow:visible;}.fsd-ll{position:absolute;left:0;top:0;overflow:visible;pointer-events:none;}.fsd-ll path{stroke:rgba(255,255,255,.75);stroke-width:1;fill:none;}.fsd-lb{position:absolute;left:0;bottom:0;transform:translateX(-50%);white-space:nowrap;padding:2px 6px 2px 5px;border-radius:2px;background:#0e1218;border:1px solid rgba(255,255,255,.14);' +
      'color:#f2f2f2;font:500 11px/15px Geist,sans-serif;cursor:pointer;display:flex;align-items:center;gap:5px;box-shadow:0 1px 2px rgba(0,0,0,.5);}' +
      '.fsd-lb i{flex:none;width:7px;height:7px;border-radius:1px;background:var(--c);}.fsd-lb b{font:500 11px Geist, sans-serif;color:#fff;}' +
      '.fsd-lb.is-c{border-color:transparent;background:rgba(14,18,24,.88);color:#c9ced4;gap:4px;padding:2px 6px;font-weight:400;box-shadow:none;}.fsd-lb.is-c b{font:600 11px/15px Geist,sans-serif;}' +
      '.fsd-lb:hover,.fsd-lb:focus-visible{border-color:var(--accent,#7ab8ff);outline:none;}' +
      /* 2026-12-21: a Leaflet tooltip is absolutely positioned at left 0 of a zero-width pane, so with wrapping on it shrank
         to one word per line. width:max-content sizes it to the text, max-width caps it; same fix as the El Nino map tips. */
      '.leaflet-tooltip.fssat-tip{width:max-content;max-width:min(344px,86vw);white-space:normal;overflow-wrap:break-word;line-height:1.45;}' +
      '.fsdot-tw{padding:12px 14px;}.fsdot-t{font:11px/1.45 Geist,sans-serif;width:max-content;max-width:min(260px,76vw);white-space:normal;}.fsdot-t b{font-weight:600;}' +
      '.leaflet-tooltip.fsdot-tw::before{display:none;}#map-canvas .leaflet-tooltip-pane{z-index:950;}.leaflet-tooltip.fssat-tip{opacity:1!important;box-shadow:0 6px 20px rgba(0,0,0,.45);}' +
      '.fsbx{width:min(312px,76vw);font:13px/1.45 Geist,sans-serif;color:var(--t2);white-space:normal;}.fsbx p{margin:0;}.fsbx b{font-weight:600;color:var(--t1);}.fsbx-h{display:flex;align-items:center;gap:7px;font-size:16px;line-height:1.3;}.fsbx-h svg,.fsbx-h i{flex:none;}.fsbx-h span{margin-left:auto;font-size:13px;color:var(--t1);}.fsbx-p{font-size:13px;}' +
      '.fsbx-c{margin-top:9px;color:var(--t1);}.fsbx-c .fe-m{margin-top:6px;}.fsbx-w{margin-top:9px;color:var(--t1);}.fsbx-w p+p{margin-top:2px;}.fsbx-w .is-src{color:var(--t2);font-size:12px;}.fsbx-n{margin-top:10px;padding-top:9px;border-top:1px solid var(--b2);}.fsbx-r{display:grid;grid-template-columns:84px 1fr 148px;gap:10px;align-items:center;font-size:12px;padding:2px 0;}.fsbx-r .fe-m{height:6px;}.fsbx-r>span:first-child{text-align:left;}.fsbx-v{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}.fsbx-t{font-size:12px;}' +
      '.fsbx-f{margin-top:9px;font-size:12px;color:var(--t2);}.fsbx-m{width:min(312px,76vw);margin-top:9px;padding-top:8px;border-top:1px solid var(--b2);font:12px/1.6 Geist,sans-serif;color:var(--t1);}.fsbx-m>span{color:var(--t2);}.fsbx-m div{display:flex;align-items:center;gap:6px;}' +
      '.fsdot-big{font:600 14px/1.25 Geist, sans-serif;margin:3px 0 4px;}.fsdot-s{font-size:11px;color:var(--t-meta);margin-top:4px;}' +
      /* Legend in the Satellite panel: box swatches, the tick, the dashed box, and what no mark means. */
      '.fsk{display:grid;gap:5px;margin-top:2px;font:12px/1.35 Geist,sans-serif;color:var(--t2);}' +
      '.fsk-r{display:flex;align-items:center;gap:8px;}.fsk-r b{margin-left:auto;font:500 11px Geist, sans-serif;color:var(--t1);}' +
      '.fsk-b{display:inline-flex;align-items:center;gap:6px;margin:0;padding:3px 0;border:0;background:none;color:var(--t1);font:inherit;cursor:pointer;text-align:left;}.fsk-b>span:last-of-type{border-bottom:1px solid transparent;}.fsk-b:hover>span:last-of-type{border-bottom-color:var(--t3);}.fsk-b:focus-visible,.fsk-all:focus-visible{outline:2px solid var(--accent,#7ab8ff);outline-offset:2px;}' +
      '.fsk-b[aria-pressed="false"]{color:var(--t3);}.fsk-b[aria-pressed="false"]::after{content:"off";margin-left:auto;padding-left:8px;color:var(--t3);}.fsk-b[aria-pressed="false"]>:is(svg,i,.fsk-m){opacity:.35;}.fsk-all{margin:0;padding:3px 0;border:0;background:none;color:var(--accent,#7ab8ff);font:inherit;text-decoration:underline;text-underline-offset:2px;cursor:pointer;}' +
      '.fsk-s{flex:none;width:14px;height:11px;box-sizing:border-box;border:1.5px solid var(--c);background:color-mix(in srgb,var(--c) 60%,transparent);box-shadow:0 0 0 1px #0b0d10;}' +
      '.fsk-s.is-o{background:none;}.fsk-s.is-d{border-style:dashed;background:none;border-color:#c8ccd2;}' +
      /* Hatched = a published value standing in (national average, dry season), not a regional reading. */
      '.fsk-s.is-h{background:repeating-linear-gradient(135deg,var(--c) 0 1.5px,transparent 1.5px 4px);}' +
      '.fsk-m{flex:none;width:14px;display:flex;justify-content:center;}.fsk-m i{display:block;width:9px;height:9px;box-sizing:border-box;border-radius:50%;border:1.5px dashed var(--c);background:color-mix(in srgb,var(--c) 45%,transparent);}' +
      '.fsk-f{margin-top:4px;font:11px/1.45 Geist,sans-serif;color:var(--t-meta);}.fsk-f summary{cursor:pointer;color:var(--t2);}.fsk-f ul{margin:3px 0 0;padding-left:14px;}' +
      '.fsdot-more{margin-top:5px;padding-top:5px;border-top:1px solid var(--b1);}' +
      '.fsk-t{flex:none;width:14px;display:flex;justify-content:center;}.fsk-t::before{content:"";width:3px;height:3px;border-radius:50%;background:' + C.tick + ';opacity:.8;}' +
      '.fsk-n{flex:none;width:14px;height:11px;box-sizing:border-box;border:1px dotted var(--t-meta);}' +
      '.fsk-d{font:11px/1.4 Geist,sans-serif;color:var(--t-meta);margin-top:2px;}' +
      /* Phone: the legend is a compact two-column strip over the map; the method line is in the panel fold and the rail. */
      /* Court: on a phone the legend collapses to one row that scrolls sideways; the fold and method line stay in the panel. */
      '@media (max-width:600px){#sat-key .fsk{display:flex;flex-wrap:nowrap;gap:12px;overflow-x:auto;scrollbar-width:none;font-size:11px;padding-right:24px;-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 28px),transparent);mask-image:linear-gradient(90deg,#000 calc(100% - 28px),transparent);}#sat-key .fsk-r{flex:none;gap:5px;}#sat-key .fsk-d,#sat-key .fsk-f{display:none;}#sat-key .fsk-r b{font-size:11px;white-space:nowrap;margin-left:2px;}}';
    document.head.appendChild(st);
  })();

  /* SVG hatch patterns (one per colour), used as a rectangle's fill: url(#id) resolves anywhere in the document. */
  var HATCH = {};
  function hatch(col) {
    var id = 'fsdh-' + col.replace(/[^0-9a-z]/gi, '');
    if (HATCH[id]) return 'url(#' + id + ')';
    var defs = document.getElementById('fsd-hatch-defs');
    if (!defs) { var sv = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); sv.setAttribute('width', '0'); sv.setAttribute('height', '0'); sv.setAttribute('aria-hidden', 'true'); sv.style.position = 'absolute';
      defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs'); defs.id = 'fsd-hatch-defs'; sv.appendChild(defs); document.body.appendChild(sv); }
    defs.insertAdjacentHTML('beforeend', '<pattern xmlns="http://www.w3.org/2000/svg" id="' + id + '" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="' + col + '" stroke-width="1.6" stroke-opacity=".85"/></pattern>');
    HATCH[id] = 1; return 'url(#' + id + ')';
  }

  /* ---------- data ---------- */
  function get(k) {
    if (X.d[k] || X.err[k]) return Promise.resolve();
    /* The crop file is shared: the loader gives one name per country and reads a season state as "no flag". */
    if (k === 'crop' && window.FSCrop && FSCrop.load) return FSCrop.load().then(function (d) { X.d.crop = d; X.m.crop = d._meta || {}; }).catch(function (e) { X.err.crop = String((e && e.message) || e); });
    if (X.asked[k]) return X.asked[k];   /* the map redraws while a file is still on its way: ask for it once */
    return X.asked[k] = fetch('data/' + FILES[k] + '.json').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { X.d[k] = (j && j.data) || j || {}; X.m[k] = (j && j._meta) || {}; })
      .catch(function (e) { X.err[k] = String((e && e.message) || e); console.warn('[FoodShield] sat-dots feed failed', k, e); })
      .then(function () { delete X.asked[k]; });
  }
  function load(key) {
    /* sat_rain is optional for the rain layer (the boxes read crop_signals; only the "feed kept" note needs it). */
    var feeds = (NEED[key] || []).concat(key === 'none' ? ['fires', 'ew'] : key === 'rain' ? ['rain'] : []);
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
  /* The hover box of a growing region (25 Dec 2026): what and how serious, why, then the readings of today against the usual value.
     A level can rest on weather earlier in the season while today's readings are fine, so the reason always comes before them. */
  function card(r) {
    var E = window.FSEffect, g = r.signals || {}, v = g.vhi || {}, rn = g.rain || {}, W = (window.FSCrop && FSCrop.word) || {}, flag = !!LV[r.level], ch = flag && E && E.tested(r);
    var up = function (t) { t = String(t || ''); return t.charAt(0).toUpperCase() + t.slice(1); }, mm = function (n) { return n < 10 ? Math.round(n * 10) / 10 : Math.round(n); };
    var row = function (l, val, us, unit, max) { return '<div class="fsbx-r"><span>' + l + '</span>' + (E ? E.meter(val, us, max) : '') + '<span class="fsbx-v"><b>' + val + unit + '</b>' + (ok(us) ? ', usual ' + us + unit : '') + '</span></div>'; };
    var S1 = flag && window.FSEvidence ? FSEvidence.say(r) : null, now = '', hm = r.harvest_months || [], nh = r.next_harvest;
    if (ok(v.value)) now += row('Plant health', Math.round(v.value), ok(v.normal) ? Math.round(v.normal) : null, '', 100);
    if (ok(rn.mm_30d) && ok(rn.normal_mm_30d)) now += row('Rain, 30 days', mm(rn.mm_30d), mm(rn.normal_mm_30d), ' mm', 1.25 * Math.max(rn.mm_30d, rn.normal_mm_30d, 1));
    var ht = g.hot_days || {}; if (ht.points > 0) now += row('Days over ' + ht.limit_c + ' °C', ht.days, Math.round(ht.usual_days), '', ht.days_read || 30);
    var so = g.soil && g.soil.fired && /^([\d.]+) m3\/m3.*normal ([\d.]+)/.exec(g.soil.value_text || '');
    if (so) now += row('Soil, modelled', Math.round(100 * so[1] / so[2]), 100, '%', 150);
    var season = r.dormant ? 'Winter rest' : nh === 'all year' ? 'Harvested all year' : r.perennial && !nh ? 'Grows all year' : r.perennial && hm.indexOf(new Date().getUTCMonth() + 1) >= 0 ? 'Harvest on now, ' + nh : r.stage === 'harvest' ? 'Harvest on now, ' + r.next_harvest : up(r.stage) + (r.next_harvest ? ', harvest ' + r.next_harvest : '');
    return '<div class="fsbx"><div class="fsbx-h">' + (flag && E ? E.icon(r.level, 16) : '') + '<b>' + esc(up(r.crop_label || cropName(r.crop))) + '</b><span>' + esc(flag ? W[r.level] || r.level : r.level === 'none' ? (FSCrop.stateText ? FSCrop.stateText(r) : 'No flag') : 'Not enough data') + '</span></div>' +
      '<div class="fsbx-p">' + esc(plc(r)) + (r.country ? ', ' + esc(r.country) : '') + '</div>' +
      (ch ? '<div class="fsbx-c"><b>' + E.pctWord(ch.pct) + '</b> chance of a poor harvest, usual ' + E.pctWord(ch.usual_pct) + E.meter(ch.pct, ch.usual_pct, 100, r.level) + '</div>' : '') +
      (S1 ? '<div class="fsbx-w"><p>' + esc(S1.head) + '.' + (S1.more ? ' ' + esc(S1.more) : '') + '</p>' + (S1.witness ? '<p class="is-src">' + esc(S1.witness.source) + (S1.witness.date ? ', ' + dmy(S1.witness.date) : '') + '</p>' : '') + '</div>' : '') +
      (now ? '<div class="fsbx-n">' + now + '</div>' : '') +
      '<div class="fsbx-f">' + (r.months_of_effect && flag ? 'Harvest at risk: ' + esc(r.months_of_effect) + '. ' : season ? esc(season) + '. ' : '') + 'Readings to ' + dmy(r.as_of) + '. Click for the full report.</div></div>';
  }
  /* The box opens beside its mark and stays inside the map, under the buttons at the top (25 Dec 2026). A narrow map keeps it above or below. */
  var noHover = !!(window.matchMedia && matchMedia('(hover: none)').matches);
  function beside2(e) {
    var t = e.tooltip, m = this._map, el = t && t.getElement(); if (!m || !el) return;
    var s = m.getSize(), pt = m.latLngToContainerPoint(this.getLatLng()), w = el.offsetWidth, h = el.offsetHeight, top = 112, side = s.x > 2 * w + 60, clampX = Math.max(w / 2 + 8, Math.min(s.x - w / 2 - 8, pt.x)) - pt.x;
    if (side) {
      var y = Math.max(top + h / 2, Math.min(s.y - 12 - h / 2, pt.y));
      t.options.direction = pt.x + w + 24 < s.x ? 'right' : 'left'; t.options.offset = L.point(t.options.direction === 'right' ? 12 : -12, y - pt.y);
    } else { t.options.direction = pt.y - h > top ? 'top' : 'bottom'; t.options.offset = L.point(clampX, t.options.direction === 'top' ? -8 : 10); }
    t.update();
  }
  /* The growing regions (crop_signals), so every layer counts over the same 641 as the rail. */
  var inCrop = function () { var o = null, CR = (X.d.crop || {}).regions; if (Array.isArray(CR) && CR.length) { o = {}; CR.forEach(function (c) { o[c.id] = c; }); } return o; };
  var tick = function (r, id, when, word) { return { id: r.id || id, lat: r.lat, lon: r.lon, tick: true, pri: -1, plain: ttl(r) + ': ' + (word || 'normal') + ', ' + when, tip: '<div class="fsdot-t"><b>' + esc(ttl(r)) + '</b><div>' + esc((word || 'normal').replace(/^./, function (x) { return x.toUpperCase(); })) + ', ' + esc(when) + '</div></div>' }; };
  /* When a reading counts (26 Dec 2026, owner: "fix the overlay and triggers on the different maps ... and when they appear"): one rule for
     every crop layer. A mark needs a crop in the field (sown, not in winter rest, not cut) and a reading unusual for these weeks of the
     year. Anything else is the small grey dot, and its tooltip says why. */
  var LIVE_NOT = /^(not_in_season|season_result|winter_rest)$/;
  function live(c) { return !!c && !c.dormant && c.stage !== 'off season' && !LIVE_NOT.test(c.state || c.level); }
  var rest = function (c) { return c.dormant || c.state === 'winter_rest' ? 'winter rest, not judged' : 'crop not in the field, not judged'; };
  var watered = function (c) { return +((c.signals || {}).irrigated_pct) >= 70; };   /* the line of the level itself (_crop_ladder.py IRRIGATED) */
  /* 2026-12-21 (owner: "why is it only blocks at vegetation and not the other ones", "fix logic of all"): one grammar for every
     crop-region layer, and ONE ranking per layer shared by the map labels and the right rail (FSSatDots.ranked()):
     the layer's severity (0 = worst), then the crop-signal level, then the larger share of the national crop. */
  var LORD = { alert: 4, warning: 3, monitor: 2, watch: 1 };
  var rankRows = function (a, b) {
    return a.sev - b.sev || (LORD[b.row.level] || 0) - (LORD[a.row.level] || 0) || (+b.row.share_of_national || 0) - (+a.row.share_of_national || 0) || String(a.id).localeCompare(String(b.id));
  };
  /* A flagged region for the ranked list: id, severity, the crop-signal row, and the box colour and class word the rail repeats. */
  var flagRow = function (c, sev, col, word, val, kind) { return { id: c.id, sev: sev, row: c, col: col, word: word, val: val || '', kind: kind || '' }; };

  /* ---------- legend ---------- */
  /* 2026-12-27 (owner: "be able to turn off/on the overlays"): a row of the key with marks on the map is a switch for those marks. The choice
     is kept in the browser per layer. k: the level or kind on All signals, the mark colour on a single layer (markKey reads the same). */
  var OFF = {}; try { OFF = JSON.parse(localStorage.getItem('fs_map_off') || '{}') || {}; } catch (e) {}
  var markKey = function (p) { return p.lv || p.quiet || (p.tick ? 'tick' : p.col); }, DEF = { past: 1 },   /* off until the reader switches it on (owner, 27 Dec 2026); stored as 0 once on */
    isOff = function (k) { var v = OFF[X.layer + ':' + k]; return v == null ? !!DEF[k] : !!v; };
  var swtch = function (k, mark, txt, n, cls) { return '<button type="button" class="fsk-r fsk-b' + (cls ? ' ' + cls : '') + '" data-fsk="' + k + '" aria-pressed="true" title="Show or hide on the map">' + mark + '<span>' + txt + '</span>' + (n != null ? '<b>' + n + '</b>' : '') + '</button>'; };
  var sw = function (col, txt, n, cls) { var i = '<i class="fsk-s' + (cls ? ' ' + cls : '') + '" style="--c:' + col + '"></i>'; return n ? swtch(col, i, txt, n) : '<div class="fsk-r">' + i + '<span>' + txt + '</span>' + (n != null ? '<b>' + n + '</b>' : '') + '</div>'; };
  var tickRow = function (txt, n) { return '<div class="fsk-r"><i class="fsk-t"></i><span>' + txt + '</span>' + (n != null ? '<b>' + n + '</b>' : '') + '</div>'; };
  var noRow = function (txt, n) { return '<div class="fsk-r is-x"><i class="fsk-n"></i><span>' + txt + '</span>' + (n != null ? '<b>' + n + '</b>' : '') + '</div>'; };
  var hatchRow = function (txt, n, col) { return n ? '<div class="fsk-r"><i class="fsk-s is-h" style="--c:' + (col || '#c8ccd2') + '"></i><span>' + txt + '</span><b>' + n + '</b></div>' : ''; };
  /* Court legend: the swatch is the on-map mark, one count per row, one source line; the full class list sits in a fold. */
  var legend = function (rows, foot, fold) { return '<div class="fsk">' + rows.filter(Boolean).join('') + '</div>' + (foot ? '<div class="fsk-d">' + foot + '</div>' : '') +
    (fold ? '<details class="fsk-f" name="fsk"><summary>' + fold[0] + '</summary><ul>' + fold[1].map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul></details>' : ''); };

  /* ---------- builders: each returns {pts, line (legend HTML), count} ---------- */
  function cropBox(r) {
    var ew = ((X.d.ew || {}).rows || []).filter(function (e) { return e.id === r.id; })[0];
    var b = r.bbox || (r.geo && r.geo.bbox) || (ew && ew.geo && ew.geo.bbox);
    var f = r.box || ((((X.d.fires || {}).regions || {})[r.id] || {}).box);
    if (!b && f) b = [f.w, f.s, f.e, f.n];
    if (!b && ok(r.lat) && ok(r.lon)) b = [r.lon - 1, r.lat - 1, r.lon + 1, r.lat + 1];   /* the 2-degree crop box, as the region view draws it */
    return Array.isArray(b) && b.length === 4 && b.every(ok) && b[0] < b[2] && b[1] < b[3] ? b : null;
  }
  /* Vegetation (court, 21 Dec 2026): NOAA VHI classes, three drawn steps on the crop box: severe drought or worse (VHI 25 or
     lower), moderate drought (26-35), stressed (36-39). Normal and favorable are the quiet tick; no reading is no mark and is
     counted. A national average standing in for a region is HATCHED (a published value, not a regional reading). */
  var VSTEP = { stressed: 1, moderate: 2, severe: 3, extreme: 3, exceptional: 3 };
  var VWORD = { 1: 'Slightly weak plants', 2: 'Weak plants', 3: 'Very weak plants' };
  var VSEV = { exceptional: 0, extreme: 0, severe: 1, moderate: 2, stressed: 3 };
  var VCLS = [['exceptional', 'exceptional drought', 'VHI 0-5'], ['extreme', 'extreme drought', 'VHI 6-15'], ['severe', 'severe drought', 'VHI 16-25'], ['moderate', 'moderate drought', 'VHI 26-35'],
              ['stressed', 'stressed', 'VHI 36-39'], ['normal', 'no stress', 'VHI 40-60'], ['favorable', 'favorable', 'VHI above 60']];
  function bVeg() {
    var R = X.d.veg.regions || {}, CR = inCrop(), pts = [], nat = 0, last = '', n = { 3: 0, 2: 0, 1: 0, 0: 0 }, none = 0, off = 0, rk = [], byCls = {};
    Object.keys(R).forEach(function (id) {
      var r = R[id], p = r.vhi_pct; if (CR && !CR[r.id || id]) return;
      if (!ok(r.lat) || !ok(r.lon) || !ok(p) || !ok(r.vhi)) return;
      /* The class is crop_signals' (the one the rail and Early warning count); a region it reads as no data gets no mark. */
      var c = CR ? CR[r.id || id] : null, cv = c && c.signals && c.signals.vhi, cls = c ? cv && cv['class'] : r['class'], lab = (cv && cv.label) || r.class_label || '';
      if (!cls) return;
      if (r.data_date > last) last = r.data_date;
      var s = VSTEP[cls] || 0, fb = r.level === 'country', when = 'VHI ' + num(r.vhi) + ', week to ' + dm(r.week_end || r.data_date), pct = cv && ok(cv.pct) ? cv.pct : p;
      if (c && !live(c)) { off++; pts.push(tick(r, id, when, rest(c))); return; }
      byCls[cls] = (byCls[cls] || 0) + 1;
      if (s && pct > 20) { n[0]++; pts.push(tick(r, id, when, 'low, but usual for this week of the year')); return; }
      if (s && pct > 10 && c && watered(c)) { n[0]++; pts.push(tick(r, id, when, 'weak, but the crop is irrigated: only the lowest tenth counts')); return; }
      n[s]++;
      if (!s) { pts.push(tick(r, id, when, cls === 'favorable' ? 'better than normal' : 'normal')); return; }
      if (fb) nat++;
      var col = B3[s];
      if (c) rk.push(flagRow(c, VSEV[cls], col, VWORD[s], 'VHI ' + num(r.vhi)));
      pts.push({ id: r.id || id, lat: r.lat, lon: r.lon, box: cropBox(r), col: col, hatch: fb, flag: true, pri: s * 100 + (100 - r.vhi), lab: true,
        label: plc(r) + ', ' + cropName(r.crop), val: 'VHI ' + num(r.vhi), plain: ttl(r) + ': VHI ' + num(r.vhi, 1) + ', ' + lab,
        tip: tip(ttl(r), VWORD[s] + ', VHI ' + num(r.vhi, 1), col,
          ['NOAA class: ' + lab + ' (' + ((VCLS.filter(function (v) { return v[0] === cls; })[0] || [])[2] || '') + ').', 'Higher than ' + num(p) + '% of years for this week (NOAA, ' + (r.years || '1982-2025') + ').',
           'Week ' + dm(r.week_start) + ' to ' + dmy(r.week_end),
           fb ? 'Hatched: national average. NOAA has no sub-national cropland series here, so the country mean of ' + (r.name || r.iso) + ' stands in.' : 'Cropland mean of ' + (r.name || 'the province') + '.'],
          'NOAA STAR Vegetation Health, observed by satellite' + kept('veg')) });
    });
    var read = n[0] + n[1] + n[2] + n[3], total = CR ? Object.keys(CR).length : read;
    none = total - read - off;
    return { pts: pts, count: n[1] + n[2] + n[3], rank: rk, stat: { read: read, flagged: n[1] + n[2] + n[3], better: byCls.favorable || 0, off: off, total: total },
      line: legend([sw(B3[3], 'Very weak plants', n[3]), sw(B3[2], 'Weak', n[2]), sw(B3[1], 'Slightly weak', n[1]), tickRow('Usual or better', n[0]), tickRow('Not in season', off),
        hatchRow('National average', nat, B3[2])], '',
        ['How to read', ['A mark needs a crop in the field and plants weaker than in 4 of 5 years for this week.', 'Very weak: VHI 25 or lower. Weak: 26-35. Slightly weak: 36-39.', none > 0 ? none + ' regions have no reading (polar night, cloud).' : '', 'NOAA STAR plant health on cropland, observed, week to ' + dmy(last) + '.'].filter(Boolean)]) };
  }
  /* Rain (court, 21 Dec 2026): the crop_signals rain class (CHIRPS 30-day SPI) on the crop box. Flagged only at SPI -1 or
     lower: moderately, severely, extremely dry, three brown steps. Very and extremely wet are blue-teal outline steps, shown
     but not flagged. Near normal and moderately wet are the tick; dry season (normal under 15 mm) is a grey hatch; no
     30-day class is no mark and is counted. */
  var RSTEP = { moderately_dry: 1, severely_dry: 2, extremely_dry: 3, very_wet: -1, extremely_wet: -2 };
  var RSEV = { extremely_dry: 0, severely_dry: 1, moderately_dry: 2 };
  function bRain() {
    var CR = (X.d.crop || {}).regions || [], pts = [], rk = [], last = '', n = { 3: 0, 2: 0, 1: 0, 0: 0, '-1': 0, '-2': 0 }, ds = 0, none = 0, tooWet = 0, off = 0, wat = 0;
    CR.forEach(function (c) {
      var g = (c.signals || {}).rain || {}, cls = g['class'];
      if (!ok(c.lat) || !ok(c.lon) || !cls || g.label === 'no reading') { none++; return; }
      if (g.as_of > last) last = g.as_of;
      var mm = g.mm_30d, nmm = g.normal_mm_30d, pct = ok(mm) && nmm > 0 ? Math.round(100 * mm / nmm) : null;   /* this layer is the 30-day window; g.mm and g.pct_of_normal can be the season so far */
      var when = (ok(mm) ? num(mm) + ' mm in 30 days' : '30 days') + ' to ' + dm(g.as_of);
      if (!live(c)) { off++; pts.push(tick(c, c.id, when, rest(c))); return; }
      if (RSTEP[cls] > 0 && watered(c)) { wat++; n[0]++; pts.push(tick(c, c.id, when, (g.label || cls) + ', but the crop is irrigated')); return; }
      if (g.deluge) {   /* a dry coast under a flood of rain: Piura, 382 mm where 9 mm is normal */
        n[-2]++; tooWet++; rk.push(flagRow(c, 1, WET[2], 'far too wet for the season', num(mm) + ' mm', 'wet'));
        pts.push({ id: c.id, row: c, lat: c.lat, lon: c.lon, box: cropBox(c), col: WET[2], flag: true, pri: 2500, lab: true, label: plc(c) + ', ' + cropName(c.crop), val: num(mm) + ' mm', plain: ttl(c) + ': ' + num(mm) + ' mm, normal ' + num(nmm) + ' mm',
          tip: tip(ttl(c), num(mm) + ' mm in 30 days', WET[2], ['Normal is ' + num(nmm) + ' mm: this is the dry season here.', when], 'CHIRPS v3 (CHC, UC Santa Barbara), satellite and gauge' + kept('rain')) });
        return;
      }
      if (cls === 'dry_season') {
        ds++;
        pts.push({ id: c.id, row: c, lat: c.lat, lon: c.lon, box: cropBox(c), col: GREY, hatch: true, pri: -1, plain: ttl(c) + ': dry season, low rain is normal',
          tip: tip(ttl(c), 'dry season, low rain is normal', null, [when + (ok(nmm) ? '; normal ' + num(nmm) + ' mm' : ''), 'Normal under 15 mm in 30 days: not scored.'], 'CHIRPS v3 (CHC, UC Santa Barbara), satellite and gauge' + kept('rain')) });
        return;
      }
      var s = RSTEP[cls] || 0;
      n[s]++;
      if (!s) { pts.push(tick(c, c.id, when, g.label || 'near normal')); return; }
      /* 2026-12-22: too much rain now sets a level for dryland crops (build_crop_signals wet_rule), so those boxes are filled and listed. */
      var hit = s < 0 && c.level !== 'none' && (c.score || {}).direction === 'wet' && (c.score.families || []).indexOf('rain') >= 0;
      var col = s > 0 ? B3[s] : WET[-s], val = pct != null ? pct + '% of normal' : (g.label || cls);
      if (hit) tooWet++;
      if (s > 0 || hit) rk.push(flagRow(c, hit ? 1 : RSEV[cls], col, hit ? 'too wet for the crop' : g.label || cls, val, hit ? 'wet' : 'dry'));
      pts.push({ id: c.id, row: c, lat: c.lat, lon: c.lon, box: cropBox(c), col: col, outline: s < 0 && !hit, weight: s === -2 ? 2.5 : 1.5, flag: s > 0 || hit, pri: s > 0 ? s * 1000 + Math.abs((pct || 100) - 100) : hit ? 1500 : 10, lab: s > 0 || hit,
        label: plc(c) + ', ' + cropName(c.crop), val: val, plain: ttl(c) + ': ' + (ok(mm) ? num(mm) + ' mm, ' : '') + (g.label || cls),
        tip: tip(ttl(c), (ok(mm) ? num(mm) + ' mm' : '') + (pct != null ? ' · ' + pct + '% of normal' : ''), col,
          [(ok(nmm) ? 'Normal ' + num(nmm) + ' mm for the same 30 days (CHIRPS 1991-2020); ' : '') + (g.label || cls) + (ok(g.spi_30d) ? ' (SPI ' + sgn(g.spi_30d, 2) + ')' : ''), '30 days to ' + dmy(g.as_of),
           hit ? 'Too wet for this crop now, by the crop-level rules.' : s < 0 ? 'Very wet, but not a problem for this crop at this stage by our rules.' : ''],
          'CHIRPS v3 (CHC, UC Santa Barbara), satellite and gauge' + kept('rain')) });
    });
    var flagged = n[1] + n[2] + n[3];
    return { pts: pts, count: flagged, rank: rk, stat: { read: CR.length - none - off, off: off, flagged: flagged, dry: flagged, wet: n['-1'] + n['-2'], tooWet: tooWet, total: CR.length },
      line: legend([sw(B3[3], 'Extremely dry', n[3]), sw(B3[2], 'Severely dry', n[2]), sw(B3[1], 'Moderately dry', n[1]),
        sw(WET[2], 'Very wet', n['-2'] + n['-1'], 'is-o'), tooWet ? sw(WET[1], 'Too wet for the crop', tooWet) : '', tickRow('Usual', n[0]), tickRow('Not in season', off),
        hatchRow('Dry season', ds, GREY)], '',
        ['How to read', ['Marks compare the last 30 days with 1991-2020, only where a crop is in the field.', 'Moderately dry: SPI -1 to -1.49, about 1 year in 6. Severely: -1.5 to -1.99. Extremely: -2 or lower. Wet: +1.5 or higher.', wat ? wat + ' dry regions carry no mark because at least 70% of the crop is irrigated.' : '', none ? none + ' regions have no 30-day reading.' : '', 'CHIRPS v3 satellite and gauge rain, observed, to ' + dmy(last) + '.'].filter(Boolean)]) };
  }
  /* Fires: VIIRS detections in the 2-degree box. Colour = the fire step (_hazard_ladder.py): more than the busiest of five earlier years.
     Before 2026-12-26 it was against last year alone: Higher = light brown, much higher = dark
     brown; similar, lower and few are ticks; no last-year baseline gets no mark. Not a cropland count. */
  var FSTEP = { watch: 1, monitor: 1, warning: 1, alert: 1 };   /* one colour (27 Dec 2026): on past harvests record fire years were hardly worse */
  function bFires() {
    var R = X.d.fires.regions || {}, CR = inCrop(), pts = [], seen = {}, last = '', n = [0, 0, 0], nob = 0, rk = [];
    Object.keys(R).forEach(function (id) {
      var r = R[id], w7 = r.days_7 || {}, c = w7.count_own_country != null ? w7.count_own_country : w7.count; if (CR && !CR[r.id || id]) return;   /* the seven whole days the test uses, not the part-filled newest file */
      if (!ok(r.lat) || !ok(r.lon) || !ok(c)) return;
      if (w7.to > last) last = w7.to;
      if (!r.class || r.class === 'no_baseline' || r.class === 'no_reading') { nob++; return; }
      var lv = (r.ladder || {}).level, s = FSTEP[lv] || 0, b = r.box || {}, k = [b.s, b.n, b.w, b.e].join(), top = r.busiest_week_5y, dl = ok(top) ? c - top : null, why = (r.crop_risk || {}).why, held = s && ok(top) && c <= top, word = held ? 'more fires earlier this week' : s === 2 ? 'far more fires than usual' : 'more fires than usual';
      /* Every region counts (the rail counts regions); regions sharing a box share its count and draw it once. */
      n[s]++;
      var col = s === 2 ? '#d6451f' : '#f0a24a', cr = CR && CR[r.id || id];
      if (s && cr) rk.push(flagRow(cr, s === 2 ? 0 : 1, col, word, c + ' fires' + (ok(top) ? ', at most ' + top + ' in five earlier years' : '')));
      if (seen[k]) return; seen[k] = 1;
      if (!s) { pts.push(tick(r, id, c + ' fires in 7 days' + (ok(top) ? ', at most ' + top + ' in a week in five earlier years' : ''))); return; }
      pts.push({ id: r.id || id, lat: r.lat, lon: r.lon, box: cropBox(r), col: s === 2 ? '#d6451f' : '#f0a24a', flag: true, fire: true, much: s === 2, pri: s * 1e6 + (dl || 0), lab: true, lrank: dl || 0, delta: dl,
        label: plc(r) + ', ' + cropName(r.crop), val: c + ' fires' + (ok(top) ? ', at most ' + top + ' in 5 years' : ''), plain: ttl(r) + ': ' + c + ' fires in 7 days',
        tip: tip(ttl(r), word.charAt(0).toUpperCase() + word.slice(1), col,
          [c + ' fire detections in 7 days' + (ok(top) ? '; busiest week at this time of year in the last five years: ' + top : '') + (why ? '. ' + String(why).charAt(0).toUpperCase() + String(why).slice(1) : ''),
           'Counted in the 2° box around the region point, not on a cropland map: forest, grass, flares and towns are in the box.', '7 days to ' + dmy(w7.to)].concat(held ? ['The mark stays for a week after the fires passed the line.'] : []),
          'NASA FIRMS VIIRS NOAA-20, observed by satellite' + kept('fires')) });
    });
    return { pts: pts, count: n[1] + n[2], regions: n[1] + n[2], rank: rk, stat: { read: n[0] + n[1] + n[2], flagged: n[1] + n[2], total: CR ? Object.keys(CR).length : n[0] + n[1] + n[2] + nob },
      line: legend([sw('#f0a24a', 'More than the busiest week of five years', n[1]), tickRow('No unusual fire', n[0])], '', ['How to read', [
      'A flame needs more fires in 7 days than last year, and more than in the busiest week at this time of year in the last five years.', 'It counts places near a crop, in and out of season.', 'Fires are counted in a 2° box round the region, so forest and grass count too.', ((CR ? Object.keys(CR).length - n[0] - n[1] - n[2] : nob) || 0) + ' regions have no earlier years to compare.', 'The mark stays for a week after the line was passed. It does not set the crop level.', 'NASA FIRMS VIIRS, observed, 7 days to ' + dmy(last) + '.']]) };
  }
  /* Floods (27 Dec 2026, owner: "the floods layer in depth"): how much of a region's own cropland stands in water, over fifteen days of pictures
     (flood_hotspots.json, build_flood_hotspots.py). Before, a mark meant water anywhere within 100 km, mostly rivers and marsh. Three answers:
     under water, no water of note, or cloud hid the land. */
  function bFlood() {
    var F = X.d.fhot || {}, CR = inCrop() || {}, pts = [], rk = [], n = { on: 0, dry: 0, hid: 0, un: 0, nc: 0 }, by = {}, veil = {}, col = '#4d9dff', pc = function (v) { return (v >= 10 ? Math.round(v) : Math.round(v * 10) / 10) + '%'; };
    (F.normal_water_regions || []).concat(F.uncompared_regions || [], F.crop_regions || []).forEach(function (h) { by[h.id] = h; });
    (F.cloud_regions || []).forEach(function (id) { veil[id] = 1; }); (F.unscanned_regions || []).forEach(function (id) { veil[id] = 2; });
    var span = F.window_from ? dmy(F.window_from) + ' to ' + dmy(F.date) : '15 days to ' + dmy(F.date), src = 'NASA VIIRS flood pictures over the cropland of the NASA MODIS land map, observed' + kept('fhot');
    Object.keys(CR).forEach(function (id) {
      var c = CR[id], h = by[id], lv = h && (h.ladder || {}).level; if (!ok(c.lat) || !ok(c.lon)) return;
      if (lv && lv !== 'none') {
        n.on++;
        var gone = h.carried || h.crop_wet_pct == null, big = gone ? 'flooded in the last week, less or not seen now' : pc(h.crop_wet_pct) + ' of cropland under water', days = h.days_wet ? 'seen over ' + h.days_wet + ' days' : '';
        rk.push(flagRow(c, live(c) ? 0 : 1, col, 'flooded cropland', big + (days ? ', ' + days : '') + (live(c) ? '' : '; crop not in the field'), 'wet'));
        pts.push({ id: id, row: c, lat: c.lat, lon: c.lon, col: col, flag: true, pri: (h.crop_wet_pct || 0) * 1000, lab: true, label: plc(c) + ', ' + cropName(c.crop), val: big, plain: ttl(c) + ': ' + big,
          tip: tip(ttl(c), big, col, [h.crop_wet_km2 == null || h.crop_wet_pct == null ? 'No cropland seen in this check' : Math.round(h.crop_wet_km2).toLocaleString('en-GB') + ' km² of the ' + Math.round(h.crop_seen_km2).toLocaleString('en-GB') + ' km² the satellite could see' + (days ? ', ' + days : ''), h.usual_max_pct != null ? 'Most in the same weeks of earlier years: ' + pc(h.usual_max_pct) : 'No earlier year to compare with', live(c) ? 'Crop stage: ' + c.stage : 'The crop is not in the field now', span], src) });
        return;
      }
      if (veil[id] === 2) { n.un++; return; }
      if (veil[id] || h && h.state === 'not_seen') { n.hid++; pts.push(tick(c, id, span, 'cloud hid most of the cropland')); pts[pts.length - 1].dim = true; return; }
      if (h && h.state === 'not_judged') { n.un++; return; }
      if (h && h.state === 'not_compared') { n.nc++; pts.push(tick(c, id, span, pc(h.crop_wet_pct || 0) + ' of cropland under water; too few earlier years to say if that is usual')); return; }
      n.dry++; pts.push(tick(c, id, span, h && h.crop_wet_pct >= 1 ? pc(h.crop_wet_pct) + ' of cropland under water' + (h.usual_max_pct != null ? ', up to ' + pc(h.usual_max_pct) + ' is usual' : ', too little to mark') : 'no flood on the cropland'));
    });
    return { pts: pts, count: rk.length, rank: rk, stat: { flagged: rk.length, seen: n.on + n.dry + n.nc, nc: n.nc, total: Object.keys(CR).length, unread: n.un, hid: n.hid, date: F.date, span: span, ready: Array.isArray(F.crop_regions) && !!F.window_days },
      line: legend([sw(col, 'Cropland under water', n.on), tickRow('No flood on the cropland', n.dry), n.nc ? tickRow('Water, not compared yet', n.nc) : '', noRow('Cloud hid the cropland', n.hid)], '', ['How to read', ['A mark needs at least 2% of the cropland the satellite could see under water, and twice the most of the same weeks in earlier years where those are on file. Rice fields are flooded on purpose, so the usual water of the season does not count.', 'The share covers all cropland within about 100 km, so a small local flood can be missed.', 'Blue in the picture is any flood water, also in marsh and beside rivers.', n.un ? n.un + ' regions are not judged: winter snow looks like water, there is no picture, or the map shows too little cropland.' : '', 'NASA VIIRS, observed, ' + span + '.'].filter(Boolean)]) };
  }
  /* Heat (26 Dec 2026; it was a model reading at 12 points): days past the crop's own limit in the last 30, measured by weather stations
     (NOAA CPC) and set against the usual number, only in a stage that heat or frost can harm. The same reading feeds the crop level. */
  function bHeat() {
    var CR = (X.d.crop || {}).regions || [], pts = [], rk = [], last = '', n = { 2: 0, 1: 0, 0: 0, '-1': 0 }, off = 0, lim0 = 0;
    CR.forEach(function (c) {
      var g = c.signals || {}, h = g.hot_days, f = g.cold_nights, cold = !!(f && f.points > 0), t = cold ? f : h || f;
      if (!ok(c.lat) || !ok(c.lon)) return;
      if (!live(c)) { off++; pts.push(tick(c, c.id, c.stage || 'stage unknown', rest(c))); return; }
      if (!t) { lim0++; return; }
      if (t.as_of > last) last = t.as_of;
      var s = !(t.points > 0) ? 0 : cold ? -1 : t.points > 1 ? 2 : 1, what = cold ? (t.limit_c > 3 ? 'cold nights' : 'frost') : s === 2 ? 'many hot days' : 'more hot days than usual', lim = t.limit_c + ' °C', side = t === f ? ' nights of ' + lim + ' or colder' : ' days of ' + lim + ' or more', val = t.days + side + ', usual ' + t.usual_days;
      n[s]++;
      if (!s) { pts.push(tick(c, c.id, val + ', 30 days to ' + dm(t.as_of), 'no unusual heat or frost')); return; }
      var col = s === 2 ? '#b3261e' : s === 1 ? '#e8703a' : '#4aa3c7';
      rk.push(flagRow(c, s === 2 ? 0 : 1, col, what, val, cold ? 'cold' : 'hot'));
      pts.push({ id: c.id, row: c, lat: c.lat, lon: c.lon, box: cropBox(c), col: col, flag: true, pri: 100 * Math.abs(s) + Math.min(99, t.days - t.usual_days), lab: true, label: plc(c) + ', ' + cropName(c.crop), val: t.days + (cold ? (t.limit_c > 3 ? ' cold nights' : ' frost nights') : ' days over ' + lim), plain: ttl(c) + ': ' + val,
        tip: tip(ttl(c), what.charAt(0).toUpperCase() + what.slice(1), col, [val + ', in the 30 days to ' + dmy(t.as_of), (cold ? 'Coldest night: ' : 'Hottest day: ') + num(t.extreme_c, 1) + ' °C', 'Limit for this crop: ' + (t.limit_source || 'published source') + '. Stage: ' + c.stage], 'NOAA CPC daily temperature, observed') });
    });
    var read = n[0] + n[1] + n[2] + n['-1'];
    return { pts: pts, count: read - n[0], rank: rk, stat: { read: read, off: off, flagged: read - n[0], hot: n[1] + n[2], cold: n['-1'], total: CR.length, last: last },
      line: legend([sw('#b3261e', 'Many hot days', n[2]), sw('#e8703a', 'More hot days than usual', n[1]), sw('#4aa3c7', 'Frost', n['-1']), tickRow('Usual', n[0]), tickRow('Not in season', off)], '',
        ['How to read', ['A mark needs more days past the crop\'s own limit than usual, in a stage that heat or frost can harm.', lim0 + ' regions in season have no mark: no published limit for this crop and stage, or no reading.', 'NOAA CPC daily station temperature, observed, 30 days to ' + dmy(last) + '.']]) };
  }
  /* Soil (26 Dec 2026; it was 36 early-warning points): every growing region, NOAA's daily soil water against the same time of year since
     1995 (refresh_sat_soil.py). Modelled, so the box is dashed. Wet soil is an outline and never counted: no more poor harvests came after it. */
  var SCLS = { driest: 2, dry: 1, wet: -1 };
  function bSoil() {
    var CR = (X.d.crop || {}).regions || [], D = X.d.soil || {}, S = D.regions || {}, pts = [], rk = [], n = { 2: 0, 1: 0, 0: 0, '-1': 0 }, off = 0, wat = 0, none = 0, since = (D.years || [])[0];
    CR.forEach(function (c) {
      var g = S[c.id]; if (!g || !ok(c.lat) || !ok(c.lon)) { none++; return; }
      var val = Math.abs(g.off_pct) + '% ' + (g.off_pct < 0 ? 'less' : 'more') + ' soil water than usual', s = SCLS[g['class']] || 0;
      if (!live(c)) { off++; pts.push(tick(c, c.id, val, rest(c))); return; }
      if (s > 0 && watered(c)) { wat++; n[0]++; pts.push(tick(c, c.id, val, 'dry soil, but the crop is irrigated')); return; }
      n[s]++;
      if (!s) { pts.push(tick(c, c.id, val, 'soil water near usual')); return; }
      var col = s === 2 ? B3[3] : s === 1 ? B3[1] : WET[1], what = s === 2 ? 'driest since ' + since : s === 1 ? 'very dry soil' : 'very wet soil';
      if (s > 0) rk.push(flagRow(c, s === 2 ? 0 : 1, col, what, val, 'dry'));
      pts.push({ id: c.id, row: c, lat: c.lat, lon: c.lon, box: cropBox(c), col: col, modelled: true, outline: s < 0, flag: s > 0, pri: s > 0 ? s * 1000 - g.off_pct : 10, lab: s > 0,
        label: plc(c) + ', ' + cropName(c.crop), val: Math.abs(g.off_pct) + '% ' + (g.off_pct < 0 ? 'less' : 'more') + ' soil water', plain: ttl(c) + ': ' + what + ', ' + val,
        tip: tip(ttl(c), what.charAt(0).toUpperCase() + what.slice(1), col, [val + ' (' + g.mm + ' mm, usual ' + g.usual_mm + ' mm)', s > 0 ? (g.drier_years ? g.drier_years + ' of ' + g.years + ' years since ' + since + ' were drier at this time' : 'Every year since ' + since + ' had more water at this time') : (g.years - g.drier_years) + ' of ' + g.years + ' years since ' + since + ' were wetter at this time. Not counted as a problem.', 'On ' + dmy(D.date) + '. Modelled from measured rain and temperature.'], 'NOAA CPC soil moisture, 0.5 degree' + kept('soil')) });
    });
    var read = n[0] + n[1] + n[2] + n['-1'];
    return { pts: pts, count: n[1] + n[2], rank: rk, stat: { read: read, off: off, flagged: n[1] + n[2], driest: n[2], wet: n['-1'], total: CR.length, date: D.date, since: since, record: D.record },
      line: legend([sw(B3[3], 'Driest since ' + since, n[2]), sw(B3[1], 'Very dry soil', n[1]), sw(WET[1], 'Very wet soil', n['-1'], 'is-o'), tickRow('Usual', n[0]), tickRow('Not in season', off)], '',
        ['How to read', ['Marks compare the water in the top 1.6 m of soil with the same time of year since ' + since + '.', 'Very dry: drier than in 9 of 10 years. Very wet: wetter than in 9 of 10.', wat ? wat + ' dry regions carry no mark because at least 70% of the crop is irrigated.' : '', none ? none + ' regions have no reading.' : '', 'NOAA CPC, modelled from measured rain and temperature, on ' + dmy(D.date) + '. The picture is another model, NASA SMAP, for the top 1 m, so the two can differ.'].filter(Boolean)]) };
  }
  /* All signals (court, 21 Dec 2026): flagged growing regions only, coloured by level; no normal ticks and no fire pills
     (fires live on the Fires layer). Below zoom 4 every flagged region is one mark sized by its level;
     neighbours under the pointer are named in the tooltip. The label reads "Place, crop: reading" (the level is the box colour); the tooltip lists the signals. */
  function reading(r) {
    var g = r.signals || {}, f = (r.score || {}).families || [], dv = r.driver;
    if (dv && dv.when === 'earlier' && dv.stage_label) return ({ dry: 'very dry ', wet: 'very wet ', hot: 'hot ', cold: 'frost in ' }[dv.side] || '') + dv.stage_label;   /* today's reading did not set the level */
    var rn = g.rain || {}, vh = g.vhi || {};
    if (f.indexOf('rain') >= 0) return ok(rn.pct_of_normal) && ((r.score || {}).direction === 'wet' ? rn.pct_of_normal >= 120 : rn.pct_of_normal <= 80) ? Math.round(rn.pct_of_normal) + '% of normal rain this season' : rn.label;   /* the season total can point the other way than the 30-day index that fired: then name the class */
    if (f.indexOf('veg') >= 0 && ok(vh.value)) return 'VHI ' + Math.round(vh.value);
    if (f.indexOf('soil') >= 0) return (g.soil && g.soil.direction === 'wet' ? 'wet' : 'dry') + ' root zone';
    if (f.indexOf('heat') >= 0) return 'run of hot days';
    return (rn.label && rn['class'] !== 'near_normal') ? rn.label : (FSCrop && FSCrop.word && FSCrop.word[r.level]) || r.level;
  }
  /* A harvest that ended at Warning or Alert stays on the map for two months after its last harvest month: a poor crop is felt after it is in. */
  function justIn(r) {
    if (r.state !== 'season_result' || !(r.result === 'warning' || r.result === 'alert')) return false;
    var m = new Date().getUTCMonth() + 1, h = r.harvest_months || [];
    return r.stage === 'harvest' || h.some(function (x) { return (m - x + 12) % 12 <= 2; });
  }
  /* Countries the European Commission's crop monitor lists as a hotspot while our own levels are lower (crop_signals.outside). One mark each, at the largest growing region. */
  function outsideMarks(R) {
    var O = (X.d.crop || {}).outside || {};
    return Object.keys(O).filter(function (iso) { return O[iso].gap; }).map(function (iso) {
      var r = R.filter(function (x) { return x.iso === iso && ok(x.lat) && ok(x.lon); }).sort(function (a, b) { return (b.share_of_national || 0) - (a.share_of_national || 0); })[0], o = O[iso]; if (!r) return null;
      var ours = (window.FSCrop && FSCrop.word && FSCrop.word[o.our_level]) || (o.our_level ? 'No flag' : 'not judged');
      return { id: r.id, row: r, lat: r.lat - 0.6, lon: r.lon + 0.6, quiet: 'jrc', col: '#c3cbd3', pri: -1, plain: r.country + ': the EU crop monitor lists a ' + o.label + ', our highest level is ' + ours,
        tip: '<div class="fsbx"><div class="fsbx-h"><b>' + esc(r.country) + '</b><span>EU crop monitor: ' + esc(o.label) + '</span></div><div class="fsbx-w">' + (o.text ? '<p>' + esc(o.text) + '</p>' : '') + '<p>Our own highest level there is ' + esc(ours) + '.</p></div><div class="fsbx-f">JRC ASAP, judged ' + dmy(o.date) + '.</div></div>' };
    }).filter(Boolean);
  }
  function bLevel() {
    var R = (X.d.crop || {}).regions || [], pts = [], W = (window.FSCrop && FSCrop.word) || {}, ORD = { alert: 5, warning: 4, monitor: 3, watch: 2, none: 1 }, last = '', n = { alert: 0, warning: 0, monitor: 0, watch: 0 }, ticks = 0, nod = 0, past = 0, jrc = outsideMarks(R);
    R.forEach(function (r) {
      /* 2026-12-22 (owner: "you dont have a lot of european farm data"): from zoom 4 a tracked region without a flag is a small dot, so a
         calm part of the world does not look untracked. Zoomed out they stay off (draw() skips p.near). */
      if (r.level === 'none' || r.level === 'no_data') {
        if (r.level === 'none') ticks++; else nod++;
        if (justIn(r) && ok(r.lat) && ok(r.lon)) { past++; pts.push({ id: r.id, row: r, lat: r.lat, lon: r.lon, quiet: 'past', col: LV[r.result], pri: -1, plain: ttl(r) + ': ' + FSCrop.stateText(r).toLowerCase(), tip: card(r) }); return; }
        if (ok(r.lat) && ok(r.lon)) pts.push({ id: r.id, row: r, lat: r.lat, lon: r.lon, near: true, quiet: r.level === 'no_data' ? 'nd' : 'ok', pri: -1,
          plain: ttl(r) + ': ' + (r.level === 'none' ? String(window.FSCrop && FSCrop.stateText ? FSCrop.stateText(r) : 'No flag').toLowerCase() : 'no data'),
          tip: card(r) });
        return;
      }
      if (!ok(r.lat) || !ok(r.lon) || !(ORD[r.level] > 1)) return;
      if (r.as_of > last) last = r.as_of;
      n[r.level]++;
      pts.push({ id: r.id, row: r, lat: r.lat, lon: r.lon, box: cropBox(r), share: +r.share_of_national || 0, col: LV[r.level], lv: r.level, flag: r.level !== 'watch', pri: ORD[r.level],
        lab: true, label: plc(r) + ', ' + cropName(r.crop), val: reading(r),
        plain: ttl(r) + ': ' + (W[r.level] || r.level),
        tip: card(r) });
    });
    jrc.forEach(function (p) { pts.push(p); });
    var count = n.alert + n.warning + n.monitor + n.watch;
    /* Fires are not drawn here (court); the count of flagged fire boxes is named in the legend, pointing at the Fires layer. */
    var fire = X.err.fires ? 0 : bFires().regions;
    X.floods = X.err.gdacs ? [] : FSSat.floodMarkers({ data: X.d.gdacs }, X.pane);
    var fh = typeof window.fsFlaggedHarvests === 'function' ? window.fsFlaggedHarvests(X.d.crop) : null;  /* as-of date, shared with the answer line */
    var line = legend(LVS.filter(function (k) { return n[k]; }).map(function (k) { return swtch(k, FSWarnMap.icon(k, 13), W[k] || k); }).concat([
      swtch('ok', '<span class="fsk-m"><span class="fsd-q"></span></span>', 'No flag', null, 'fsk-near'),   /* drawn from zoom 4, so the key shows it from there */ nod ? swtch('nd', '<span class="fsk-m"><span class="fsd-q is-nd"></span></span>', 'Not enough data', nod) : '',
      past ? swtch('past', '<span class="fsk-m"><span class="fsd-q is-past" style="--c:' + LV.warning + '"></span></span>', 'Harvested under stress', past) : '',
      jrc.length ? swtch('jrc', '<span class="fsk-m"><span class="fsd-q is-jrc" style="--c:#c3cbd3"></span></span>', 'EU monitor more worried', jrc.length) : '',
      X.err.fires ? noRow('Fire feed missing (sat_fires feed missing)') : '', X.err.gdacs ? noRow('Flood feed missing (GDACS), so no floods are shown') : '',
      '<div class="fsn-key" data-fsn-key>' + (window.FSNews && FSNews.key ? FSNews.key() : '') + '</div>']),
      '', ['About these marks', [
        'Each mark is one growing region. A bigger mark is a higher level, not a larger crop. ' + (window.FSTap || 'Click') + ' a name in this key to hide or show its marks.',
        'Hatched area: a province where fighting killed people, by ACLED. Cross: the country it belongs to. Diamond: a sea strait with fewer ships. They come with "News and conflict", which is off until you switch it on.',
        past ? 'Harvested under stress: the harvest ended in the last two months, and the region stood at Warning or Alert when it began. The official yield is not out yet.' : '',
        jrc.length ? 'EU monitor more worried: the European Commission lists that country as a crop hotspot, and our own levels there are lower.' : '',
        'Marks move a little so that none covers another. Zoom in for the exact place, and for the ' + ticks.toLocaleString('en-GB') + ' regions without a flag.',
        X.err.gdacs || !X.floods.length ? '' : pl(X.floods.length, 'flood alert', 'flood alerts') + ' on ' + dm(X.m.gdacs.generated_at) + ' (GDACS).',
        X.err.fires || !fire ? '' : pl(fire, 'region has', 'regions have') + ' more fires than in five earlier years: see the Fires layer.',
        'Sources: NOAA plant health, CHIRPS rain, NOAA CPC heat and frost and ERA5 soil, as of ' + (fh ? fh.asOf : dmy(X.d.crop.as_of_date)) + '.'].filter(Boolean)]);
    return { pts: pts, count: count + X.floods.length, line: line };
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
  var FLAME = '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M13 2c1 4-4 6-4 10 0 1 .5 2 1.2 2.6C10 12.500 12 11.500 12.500 9.500 15 11.500 17 13.500 17 16.500A5.500 5.500 0 0 1 6 16.500C6 10 12 8 13 2z"/></svg>';
  var LVS = ['alert', 'warning', 'monitor', 'watch'];
  /* 24 Dec 2026 (owner, on the count pills: "dont think these dots are grouped together and the best yet"; map court the same day):
     nothing is left out and no pill stands for several. Every flagged region is one mark and the size follows the level only, so a
     stressed belt reads as a belt. From zoom 4 two marks at one place stand side by side (fan); below it they settle by country (settle). */
  var MARK = { alert: 18, warning: 9, monitor: 9, watch: 5 }, GAP = 12, BESIDE = 9;
  /* pts: [{ x, y }], the most serious first. Returns [dx, dy] per point, so that no two are closer than GAP px. */
  function fan(pts, gap) {
    var put = [], GAP_ = gap || GAP;
    return pts.map(function (p) {
      var o = [0, 0];
      [0, 1, 2, 3].some(function (r) {
        return (r ? [[1, 0], [-1, 0], [0, -1], [0, 1], [0.8, -0.8], [-0.8, -0.8], [0.8, 0.8], [-0.8, 0.8]] : [[0, 0]]).some(function (d) {
          var x = p.x + d[0] * r * GAP_, y = p.y + d[1] * r * GAP_;
          if (put.some(function (q) { return Math.hypot(q.x - x, q.y - y) < GAP_ - 0.01; })) return false;
          o = [Math.round(d[0] * r * GAP_), Math.round(d[1] * r * GAP_)]; return true;
        });
      });
      put.push({ x: p.x + o[0], y: p.y + o[1] }); return o;
    });
  }
  /* 2026-12-25 (owner: "dont think these dots are grouped together"): at world zoom the marks of West Africa and Central America ran into one
     band. Each mark steps aside until none covers another: marks of one country may touch, marks of two countries keep a gap, so a country
     reads as one group. pts: [{ x, y, lv, iso }]; returns [dx, dy] per point, never more than STEP px; a more serious mark moves less. */
  var STEP = 14, WEIGHT = { alert: 8, warning: 3, monitor: 2, watch: 1 };
  function settle(pts) {
    var q = pts.map(function (p) { return { x: p.x, y: p.y, r: (p.size || MARK[p.lv]) / 2, w: WEIGHT[p.lv] || 1, iso: p.iso }; });
    for (var t = 0; t < 80; t++) {
      var moved = false;
      for (var i = 0; i < q.length; i++) for (var j = i + 1; j < q.length; j++) {
        var a = q[i], b = q[j], dx = b.x - a.x, dy = b.y - a.y, need = a.r + b.r + (a.iso === b.iso ? 1 : 5);
        if (Math.abs(dx) >= need || Math.abs(dy) >= need) continue;
        var d = Math.hypot(dx, dy); if (d >= need - 0.05) continue;
        if (d < 0.01) { dx = Math.cos(j * 2.4); dy = Math.sin(j * 2.4); d = 1; need += 1; }
        var push = (need - d) / d * 0.5, k = b.w / (a.w + b.w);
        a.x -= dx * push * k; a.y -= dy * push * k; b.x += dx * push * (1 - k); b.y += dy * push * (1 - k); moved = true;
      }
      q.forEach(function (o, n) { var ex = o.x - pts[n].x, ey = o.y - pts[n].y, e = Math.hypot(ex, ey); if (e > STEP) { o.x = pts[n].x + ex * STEP / e; o.y = pts[n].y + ey * STEP / e; } });
      if (!moved) break;
    }
    return q.map(function (o, n) { return [Math.round((o.x - pts[n].x) * 2) / 2, Math.round((o.y - pts[n].y) * 2) / 2]; });
  }
  /* The other flagged regions under the pointer, most serious first: they share the tooltip. */
  function beside(p, pts) {
    return pts.filter(function (q) { return q !== p && Math.hypot(q.x - p.x, q.y - p.y) < BESIDE; }).sort(function (a, b) { return LVS.indexOf(a.lv) - LVS.indexOf(b.lv) || a.rank - b.rank; });
  }
  function iconFor(p, o) {
    if (p.box && p.lv && map().getZoom() < 4) return L.divIcon({ className: 'fsdot', iconSize: [18, 18], iconAnchor: [9 - (o ? o[0] : 0), 9 - (o ? o[1] : 0)], html: p.lv === 'alert' ? FSWarnMap.icon('alert', MARK.alert) : '<span class="fsd-w is-' + p.lv + '" style="width:' + MARK[p.lv] + 'px;height:' + MARK[p.lv] + 'px;--c:' + p.col + '"></span>' });
    if (p.box) return L.divIcon({ className: 'fsdot', iconSize: [22, 22], iconAnchor: [11 - (o ? o[0] : 0), 11 - (o ? o[1] : 0)], html: p.lv ? FSWarnMap.icon(p.lv, 18) : p.fire ? '<span class="fsd-fl' + (p.much ? ' is-much' : '') + '" style="--c:' + p.col + '">' + FLAME + '</span>'
      : '<span class="fsd-sq' + (p.outline ? ' is-o' : p.hatch ? ' is-h' : '') + (p.modelled ? ' is-m' : '') + '" style="--c:' + p.col + '"></span>' });
    return p.icon || (p.icon = p.tick ? L.divIcon({ className: 'fsdot', iconSize: [9, 9], html: '<span class="fsd-t"></span>' })
      : L.divIcon({ className: 'fsdot', iconSize: [20, 20], html: '<span class="fsd' + (p.modelled ? ' is-m' : '') + (p.flag ? ' is-f' : '') + '" style="--c:' + p.col + '"></span>' }));
  }
  function go(id) { if (window.FSSatReport && FSSatReport.go) FSSatReport.go(id); }
  /* A label click shows the region's row in the right rail; with no row there (or no rail on screen) it opens the region. */
  function toRail(id) {
    var row = document.querySelector('#sat-rail [data-satq="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"], #sat-rail [data-ids~="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"] .fsrl-go');
    var li = row && row.closest('li'), vis = li && li.getBoundingClientRect().width > 0;
    if (!vis) { go(id); return; }
    li.scrollIntoView({ behavior: 'smooth', block: 'center' }); li.classList.add('fsrl-flash'); setTimeout(function () { li.classList.remove('fsrl-flash'); }, 1600);
    try { row.focus({ preventScroll: true }); } catch (e) {}
  }
  /* Phone: the first tap on a box shows its label, a second tap opens the region. */
  function boxClick(id) { X.tap = phone() ? id : null; if (X.tap) labels(); go(id); }   /* one tap names the mark and opens its report */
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
  /* 2026-12-22: the 2-degree boxes overlapped into a patchwork from zoom 4. A round mark stands for the box until zoom 7,
     where neighbouring boxes no longer cover each other. */
  var BOX_ZOOM = 7;
  /* The marks are the newest reading. Under a picture from more than ten days before the newest one they would tell another story, so they go. */
  var stale = function () { return X.layer !== 'none' && window.FSSat && FSSat.behind > 10; };
  function draw() {
    var m = map(); if (!m) return;
    if (X.layer !== 'sst') clear();
    var all = X.layer === 'none', report = {};
    m.getContainer().classList.toggle('fs-all-signals', all); var cv = document.getElementById('map-canvas'); if (cv) cv.classList.toggle('fs-near', m.getZoom() >= 4);
    m.getContainer().classList.toggle('fs-sat-own', !!X.layer);
    if (!X.layer || X.layer === 'sst') return;
    if (stale()) { X.drawn = []; X.marks = []; X.at = {}; labels(); return; }
    /* All signals from BOX_ZOOM reuses the report's rectangles (their hover and nearest-centre click), restoring their
       styles and tooltips on exit. Below that zoom our own round marks draw. */
    if (all && m.getZoom() >= BOX_ZOOM) m.eachLayer(function (l) {
      if (l.options && l.options.pane === 'fsSatReport' && l.getBounds && l._fsId) report[l._fsId] = l;  /* js/fs-sat-report.js tags each box with its region id */
    });
    var pts = X.pts.filter(function (p) { return !isOff(markKey(p)) && (!all || !X.flt || X.flt(p.row)); }), far = m.getZoom() < 4, boxed = m.getZoom() >= BOX_ZOOM;   /* X.flt: the side panel's filters */
    var b = m.getBounds().pad(0.08), g = L.layerGroup(), cases = [], mains = [], top = [];
    /* Ticks first, then boxes lowest level first (last on top), then dots. Every casing is drawn before every stroke. */
    var order = pts.filter(function (p) { return p.tick; }).concat(pts.filter(function (p) { return p.box; }).sort(boxRank), pts.filter(function (p) { return !p.tick && !p.box; }));
    X.drawn = []; X.marks = []; X.at = {};
    /* All signals below zoom 4: keys are id and copy of the world (2026-12-21 review). */
    var off = {}, more = {};
    if (all) {
      var seen = [];
      order.forEach(function (p, i) {
        if (!p.box || LVS.indexOf(p.lv) < 0) return;
        for (var k = -2; k <= 2; k++) {
          var lo = p.lon + 360 * k; if (lo < b.getWest() || lo > b.getEast()) continue;
          var q = m.latLngToContainerPoint([p.lat, lo]); seen.push({ x: q.x, y: q.y, lv: p.lv, rank: -i, iso: p.row.iso, p: p, key: p.id + ':' + k });
        }
      });
      /* Zoomed out every mark settles beside its neighbours; closer in, two crops flagged at one place stand side by side, the more serious one at the place itself. */
      var al = seen.slice().sort(function (a, c) { return LVS.indexOf(a.lv) - LVS.indexOf(c.lv) || a.rank - c.rank; });
      (far ? settle(al) : fan(al, 16)).forEach(function (o, i) { off[al[i].key] = o; });
      if (far) seen.forEach(function (s) { var l = beside(s, seen); if (l.length) more[s.key] = l.map(function (x) { return x.p.row; }); });
    }
    else if (far) {   /* a data layer's marks settle the same way */
      var sq = [];
      order.forEach(function (p) { if (!p.box || p.tick || p.pri < 0) return; for (var k = -2; k <= 2; k++) { var lo = p.lon + 360 * k; if (lo < b.getWest() || lo > b.getEast()) continue; var q = m.latLngToContainerPoint([p.lat, lo]); sq.push({ x: q.x, y: q.y, size: p.fire ? 20 : phone() ? 9 : 12, iso: String(p.id).slice(0, 3), key: p.id + ':' + k }); } });
      settle(sq).forEach(function (o, i) { off[sq[i].key] = o; });
    }
    order.forEach(function (p) {
      if (p.near && far) return;
      if (p.box ? p.box[3] < b.getSouth() || p.box[1] > b.getNorth() : p.lat < b.getSouth() || p.lat > b.getNorth()) return;
      for (var k = -2; k <= 2; k++) {
        var lo = p.lon + 360 * k, sh = 360 * k;
        if (p.box ? p.box[2] + sh < b.getWest() || p.box[0] + sh > b.getEast() : lo < b.getWest() || lo > b.getEast()) continue;
        /* A dry-season box is context, so zoomed out it is the quiet tick. */
        if (far && p.box && p.pri < 0) { p.tick = true; }
        else if (p.tick && p.box) p.tick = false;
        if (p.box && boxed) {
          var bounds = [[p.box[1], p.box[0] + sh], [p.box[3], p.box[2] + sh]];
          /* 1.5 px solid stroke, 28% fill, a 1 px dark casing under the stroke; hatched = a published stand-in (national average,
             dry season); wet = outline only (weight is its step). Dashed is kept for modelled marks, never a box. */
          var style = { color: p.col, weight: p.weight || 1.5, opacity: 1, fillColor: p.col, fill: !p.outline, fillOpacity: 0.28, dashArray: p.modelled ? '4 3' : null };
          if (p.outline) style.fillOpacity = 0;
          if (p.hatch) { style.fillColor = hatch(p.col); style.fillOpacity = 1; }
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
          if (!noHover) rect.bindTooltip(p.tip, { sticky: true, direction: 'top', className: 'fssat-tip fsdot-tw' });
          if (p.lab) X.drawn.push({ p: p, lat: p.box[3], lon: (p.box[0] + p.box[2]) / 2 + sh });
          continue;
        }
        var o = off[p.id + ':' + k], mk = L.marker([p.lat, lo], { pane: X.pane, icon: p.quiet ? L.divIcon({ className: 'fsdot', iconSize: [15, 15], html: '<span class="fsd-q' + (p.quiet === 'ok' ? '' : ' is-' + p.quiet) + '"' + (p.col ? ' style="--c:' + p.col + '"' : '') + '></span>' }) : p.tick && p.box ? L.divIcon({ className: 'fsdot', iconSize: [9, 9], html: '<span class="fsd-t"></span>' }) : iconFor(p, o), keyboard: !p.tick, zIndexOffset: p.tick || p.quiet ? -500 : p.lv === 'alert' ? 3000 : p.flag ? 1000 + Math.min(900, order.indexOf(p)) : 0 });
        var by = more[p.id + ':' + k];
        /* A touch screen has no hover: a tap names the mark or opens the region, so no box covers the small map. */
        if (!noHover) mk.bindTooltip(p.tip + (by ? '<div class="fsbx-m"><span>Also here</span>' + by.slice(0, 3).map(function (q) { return '<div>' + (window.FSEffect ? FSEffect.icon(q.level, 12) : '') + esc(cropName(q.crop_label || q.crop).replace(/^./, function (c) { return c.toUpperCase(); }) + ', ' + plc(q)) + '</div>'; }).join('') + (by.length > 3 ? '<div>' + (by.length - 3) + ' more, zoom in to see each</div>' : '') + '</div>' : ''), { direction: 'top', offset: [0, p.tick ? -4 : -8], className: 'fssat-tip fsdot-tw' });
        if (p.row) mk.on('tooltipopen', beside2);
        mk.on('click', function () { boxClick(p.id); });
        if (p.lv && p.lv !== 'watch') X.marks.push({ lat: p.lat, lon: lo, lv: p.lv, dx: o ? o[0] : 0, dy: o ? o[1] : 0 });
        if (p.lab && !p.tick) X.drawn.push({ p: p, lat: p.lat, lon: lo, up: 11, dx: o ? o[0] : 0, dy: o ? o[1] : 0 });
        mk.on('add', function () { var el = this.getElement(); if (el && !p.tick) { el.setAttribute('role', 'button'); el.setAttribute('aria-label', p.plain + (by ? '. ' + by.length + ' more flagged beside it' : '') + '. Open the region.'); } });
        (X.at[p.id] = X.at[p.id] || []).push(mk); g.addLayer(mk);
      }
    });
    cases.forEach(function (r) { g.addLayer(r); }); mains.forEach(function (r) { g.addLayer(r); });
    if (all) (X.floods || []).forEach(function (mk) { g.addLayer(mk); });
    X.group = g.addTo(m);
    mains.forEach(function (r) { try { r.bringToFront(); } catch (e) {} });
    top.forEach(function (r) { try { r.bringToFront(); } catch (e) {} });   /* reused report boxes: above their casings, same bottom-to-top order */
    labels(); try { document.dispatchEvent(new CustomEvent('fssat:drawn')); } catch (e) {}
  }
  /* Labels: the worst visible boxes (3 at world zoom, 5 from zoom 4; All signals in the shared fsRankFlagged order). A label that would
     overlap a placed label or a map control is skipped and the next one is tried. Phone: only the tapped box. */
  function labels() {
    var m = map(); if (!m) return;
    if (X.labels) { m.removeLayer(X.labels); X.labels = null; }
    if (!X.drawn || !X.drawn.length) return;
    if (!m.getPane('fsSatLabelPins')) { var pe = m.createPane('fsSatLabelPins'); pe.style.zIndex = 649; }
    /* All signals at world zoom: a country is named once, with its crops, beside its most serious mark. Else 3 labels, 5 from zoom 4. */
    var size = m.getSize(), world = !phone() && X.layer === 'none' && m.getZoom() < 4, cap = world ? 7 : m.getZoom() < 4 ? 3 : 5, placed = [], g = L.layerGroup(), mc = m.getContainer().getBoundingClientRect();
    /* A label keeps clear of the news pins and of every Alert, whichever side it stands on. */
    [].forEach.call(m.getContainer().querySelectorAll('.fsn-pin'), function (el) { var r = el.getBoundingClientRect(); if (r.width) placed.push({ l: r.left - mc.left - 3, t: r.top - mc.top - 3, r: r.right - mc.left + 3, b: r.bottom - mc.top + 6 }); });
    var soft = [];   /* Warnings: a label covers one only when no other place is left */
    if (!phone()) X.marks.forEach(function (k) { var q = m.latLngToContainerPoint([k.lat, k.lon]).add([k.dx, k.dy]); (k.lv === 'alert' ? placed : soft).push(k.lv === 'alert' ? { l: q.x - 9, t: q.y - 8, r: q.x + 9, b: q.y + 8 } : { l: q.x - 4, t: q.y - 4, r: q.x + 4, b: q.y + 4 }); });
    ['map-mode', 'sat-panel', 'sat-key', 'sat-report'].forEach(function (id) {
      var el = document.getElementById(id); if (!el || el.hidden) return; var r = el.getBoundingClientRect(); if (!r.width) return;
      placed.push({ l: r.left - mc.left - 4, t: r.top - mc.top - 4, r: r.right - mc.left + 4, b: r.bottom - mc.top + 4 });
    });
    var rk = X.layer === 'none' && typeof window.fsRankFlagged === 'function' ? function (a, b) { return window.fsRankFlagged(a.p.row, b.p.row); } : function (a, b) { var ia = X.rix[a.p.id], ib = X.rix[b.p.id]; return (ia == null ? 1e9 : ia) - (ib == null ? 1e9 : ib); };
    var list = X.drawn.slice().sort(rk), n = 0;   /* the same order as the right rail on every layer (All signals: fsRankFlagged) */
    /* Zoomed out a label names a country and its crops: first every country with an Alert, then the ones with the most exports at risk. */
    if (world) {
      var seen = {}, by = [];
      list.filter(function (d) { return d.p.lv === 'alert'; }).concat(list.filter(function (d) { return d.p.lv === 'warning'; }), list.filter(function (d) { return d.p.lv === 'monitor'; })).forEach(function (d) {
        var k = d.p.row.iso + ':' + Math.round(d.lon - d.p.lon), c = cropName(d.p.row.crop), o = seen[k];
        if (!o) { o = seen[k] = Object.assign({}, d, { crops: [c], lv: d.p.lv }); by.push(o); } else if (o.lv === 'alert' && d.p.lv === 'alert' && o.crops.indexOf(c) < 0) o.crops.push(c);
      });
      list = by;
    }
    if (phone()) list = list.filter(function (d) { return d.p.id === X.tap; });
    list.forEach(function (d) {
      if (n >= cap) return;
      var q = m.latLngToContainerPoint([d.lat, d.lon]).add([d.dx || 0, (d.dy || 0) - (d.up || 0)]), all = X.layer === 'none', name = world ? d.p.row.country + ' ' + d.crops.join(', ') : d.p.label, txt = name + (all ? '' : ': ' + d.p.val), w = txt.length * (world ? 5.6 : 6.1) + (world ? 12 : 22), h = 19;
      /* Eight places round the mark: above, right, left, below, then the corners. [centre x, bottom y] from the mark. */
      var up = d.up || 0, cy = up + h / 2, at = null, bx = null, line = '';
      var near = [[0, 0], [w / 2 + up + 2, cy], [-w / 2 - up - 2, cy], [0, 2 * up + h + 2], [w / 2, 0], [-w / 2, 0], [w / 2, 2 * up + h + 2], [-w / 2, 2 * up + h + 2]], hits = function (c, set) { return set.some(function (s) { return c.l < s.r && c.r > s.l && c.t < s.b && c.b > s.t; }); };
      var tryAt = function (spots, sets) { return spots.some(function (o) {
        var x = q.x + o[0], y = q.y + o[1], c = { l: x - w / 2, r: x + w / 2, t: y - h, b: y };
        if (c.l < 2 || c.r > size.x - 2 || c.t < 2 || c.b > size.y - 2) return false;
        if (sets.some(function (s) { return hits(c, s); })) return false;
        at = o; bx = c; return true;
      }); };
      /* Beside the mark and clear of everything; else, at world view, a little further off with a thin line back; else over a Warning. */
      if (!tryAt(near, [placed, soft])) {
        var ring = []; if (world) [26, 44, 62, 84].forEach(function (R) { [[0, -1], [0, 1], [1, 0], [-1, 0], [0.7, -0.7], [-0.7, -0.7], [0.7, 0.7], [-0.7, 0.7]].forEach(function (v) { ring.push([v[0] * (R + (v[0] ? w / 2 : 0)), up + h / 2 + v[1] * R]); }); });
        if (tryAt(ring, [placed, soft])) {
          /* From the label's nearest edge to the mark, in the label's own frame (0, 0 = middle of its lower edge). */
          var mx = -at[0], my = up - at[1], ex = Math.max(-w / 2, Math.min(w / 2, mx)), ey = Math.max(-h, Math.min(0, my));
          line = '<svg class="fsd-ll" width="1" height="1" aria-hidden="true"><path d="M' + [ex, ey].map(Math.round).join(' ') + 'L' + [mx, my].map(Math.round).join(' ') + '"/></svg>';
          /* Later labels keep off this line: small boxes along it. */
          for (var s = 0; s <= 1; s += 0.1) { var lx = q.x + at[0] + ex + (mx - ex) * s, ly = q.y + at[1] + ey + (my - ey) * s; placed.push({ l: lx - 3, r: lx + 3, t: ly - 3, b: ly + 3 }); }
        } else if (!tryAt(near, [placed])) return;
      }
      placed.push(bx); n++;
      var p = d.p, mk = L.marker([d.lat, d.lon], { pane: 'fsSatLabelPins', keyboard: false, zIndexOffset: 2000, icon: L.divIcon({ className: 'fsd-lw', iconSize: [0, 0], iconAnchor: [-at[0] - (d.dx || 0), up - at[1] - (d.dy || 0)],
        html: line + '<span class="fsd-lb' + (world ? ' is-c' : '') + '" role="button" tabindex="0" style="--c:' + p.col + '" aria-label="' + esc(p.label + ', ' + p.val + '. Show it in the list.') + '">' + (world ? '' : p.lv && window.FSWarnMap ? FSWarnMap.icon(p.lv, 11) : '<i></i>') + (world ? '<b>' + esc(p.row.country) + '</b> ' + esc(d.crops.join(', ')) : esc(name)) + (all ? '' : ': <b>' + esc(p.val) + '</b>') + '</span>' }) });
      mk.on('click', function () { toRail(p.id); });
      mk.on('add', function () { var el = this.getElement(), s = el && el.querySelector('.fsd-lb'); if (s) s.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toRail(p.id); } }); });
      g.addLayer(mk);
    });
    X.labels = g.addTo(m);
  }
  var later = function () { clearTimeout(X.timer); X.timer = setTimeout(draw, 90); };
  /* The stored choice on the switches, and one way back when something is hidden. */
  function keyState(h) {
    var any = 0; h = h.replace(/data-fsk="([^"]+)" aria-pressed="true"/g, function (t, k) { if (!isOff(k)) return t; if (!DEF[k]) any++; return 'data-fsk="' + k + '" aria-pressed="false"'; });
    return any ? h.replace('</div><details class="fsk-f"', '<button type="button" class="fsk-all" data-fsk-all>Show all</button></div><details class="fsk-f"') : h;
  }
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-fsk],[data-fsk-all]'); if (!t || !X.layer) return;
    var k = t.getAttribute('data-fsk');
    if (k) OFF[X.layer + ':' + k] = isOff(k) ? 0 : 1; else Object.keys(OFF).forEach(function (q) { if (q.indexOf(X.layer + ':') === 0) delete OFF[q]; });
    try { localStorage.setItem('fs_map_off', JSON.stringify(OFF)); } catch (x) {}
    draw(); fire(); var b = document.querySelector(k ? '#sat-key [data-fsk="' + k + '"]' : '#sat-key [data-fsk]'); if (b) b.focus({ preventScroll: true });
  });
  function fire() { try { document.dispatchEvent(new CustomEvent('fssat:dots', { detail: X.layer })); } catch (e) {} }

  function sync() {
    var m = map(), mode = window.FSSat && FSSat.mode, ov = window.FSSat && FSSat.overlay, key = mode === 'satellite' ? (ov || 'none') : null;
    clear(); X.floods = []; X.pts = []; X.drawn = []; X.info = null; X.rank = null; X.rix = {}; X.stat = null; X.layer = key; X.tap = null; var tok = ++X.tok;
    if (!m || !key || !(key in NEED)) { X.layer = null; draw(); fire(); return; }
    if (!X.pane) { X.pane = 'fsSatDots'; if (!m.getPane(X.pane)) { var el = m.createPane(X.pane); el.style.zIndex = 647; } }  /* above fsSatReport (646) */
    if (X.map !== m) { X.map = m; m.on('moveend', later); m.on('layeradd', function (e) { if (e.layer.options && e.layer.options.pane === 'fsSatReport' && e.layer.getBounds && X.layer === 'none') later(); }); }
    if (key !== 'sst') draw();
    load(key).then(function () {
      if (tok !== X.tok) return;
      var need = (NEED[key] || []).filter(function (k) { return k !== 'crop' || /^(none|rain|flood|lst|soil)$/.test(key); }), bad = need.filter(function (k) { return X.err[k] || !X.d[k] || (k === 'crop' && !(X.d.crop.regions || []).length); });
      if (bad.length) {
        X.info = { n: 0, line: '<div class="fsk-d">Signals unavailable: ' + esc(bad.map(function (k) { return (FILES[k] || 'crop_signals') + ' feed missing'; }).join(', ')) + '.</div>' };
        X.rank = []; X.stat = { failed: bad.map(function (k) { return FILES[k] || 'crop_signals'; }) }; fire(); return;   /* the rail says "feed missing", not "Reading..." */
      }
      var r = { ndvi: bVeg, rain: bRain, fires: bFires, lst: bHeat, soil: bSoil, sst: bNino, flood: bFlood, none: bLevel }[key]();
      X.pts = r.pts.sort(function (a, b) { return b.pri - a.pri; }); X.info = { n: r.count != null ? r.count : r.pts.length, line: r.line };
      X.rank = (r.rank || []).sort(rankRows); X.rix = {}; X.rank.forEach(function (f, i) { if (!(f.id in X.rix)) X.rix[f.id] = i; }); X.stat = r.stat || null;
      draw(); fire();
    });
  }
  function boot() { if (!map() || !window.FSSat || !window.L) return setTimeout(boot, 200); sync(); }
  ['fssat:mode', 'fssat:layer'].forEach(function (ev) { document.addEventListener(ev, function () { setTimeout(sync, 0); }); });
  document.addEventListener('fssat:date', function () { draw(); });
  window.addEventListener('resize', function () { if (X.layer) { clearTimeout(X.rt); X.rt = setTimeout(labels, 150); } });
  window.FSSatDots = { drawsNino: true, beside: beside2, refresh: sync, relabel: labels, point: function (id) { Object.keys(X.at || {}).forEach(function (k) { X.at[k].forEach(function (mk) { var e = mk.getElement(); if (e) e.classList.toggle('is-point', k === id); }); }); },   /* the side panel's row under the pointer */
                       filter: function (f) { X.flt = f; if (X.layer === 'none') draw(); }, get layer() { return X.layer; }, get marks() { return X.layer ? X.marks || [] : []; }, get count() { return X.info ? X.info.n : 0; },
                       keyLine: function () { return X.info ? (stale() ? '<div class="fsk"><div class="fsk-r"><span>Marks are for the newest date only, so they are hidden here.</span></div></div>' : keyState(X.info.line)) : ''; },
                       /* The flagged growing regions of the drawn layer in the map's label order, for the right rail: one list, one count. */
                       ranked: function (key) { return X.layer === key && X.rank ? { list: X.rank, stat: X.stat } : null; } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
