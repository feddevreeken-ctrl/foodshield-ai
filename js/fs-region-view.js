/* FoodShield - region view: one crop growing in one region, and what is happening there (2026-12-16).
   Owner: "should be able to showcase a crop growing in a region and whats happening there".
   Opened by ?tab=map&region=<crop_signals region id>, by a region name in the satellite report, by the Early warning
   row's satellite chips and by a click on a region on the satellite map (all through js/fs-sat-report.js, which shows
   it in its #sat-report panel). Shows: level with its reason and as-of date, a locator inset (country outline, the
   region's point and its 2.5-degree CHIRPS rain cell; there is no field outline in the data), the crop's share of
   national area, the season strip with today marked, and the season so far as sparklines against 1991-2020 (weekly
   VHI, 30-day rain) from data/crop_history.json (scripts/build_crop_history.py). A null in the history is drawn as a
   gap, never bridged. Soil and heat keep no history: their newest reading only, or why there is none.
   2026-12-21 phone (600 px and below): the panel is a bottom sheet at 50% of the map with a drag handle (tap or swipe to go
   full height), and the map is fitted to the region's 2-degree box with paddingBottom = the sheet height, so the region
   stays visible above it. The rain number is stated once, in Why; the answer line names the signal without it. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var day = function (s) { s = String(s || ''); var d = new Date((s.length === 7 ? s + '-01' : s.slice(0, 10)) + 'T00:00:00Z'); return isNaN(d) ? (s || 'n/a') : (s.length === 7 ? '' : d.getUTCDate() + ' ') + MON[d.getUTCMonth()] + (s.length === 7 ? ' ' + d.getUTCFullYear() : ''); };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var sgn = function (v, dp) { return (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(dp || 0); };
  var H = { p: null, data: null, err: null }, M = { map: null, seq: 0 };

  var CSS = '.frv-lv{margin:8px 0 2px;font-size:14px;line-height:1.5;color:var(--t1);}.frv-lv .fsc-lv{margin-right:4px;}.frv-lv .is-none i{background:#8a887e;}' +
    '.frv-meta{font-size:11px;color:var(--t-meta);margin:2px 0 0;line-height:1.45;}' +
    '.frv-map{height:150px;margin:8px 0 2px;border:1px solid var(--b1);border-radius:3px;background:#15151b;}' +
    '.frv-map .leaflet-container{background:#15151b !important;}' +
    '.frv-facts{display:grid;grid-template-columns:auto minmax(0,1fr);gap:3px 10px;margin:8px 0 0;font-size:12px;}.frv-facts dt{color:var(--t-meta);}.frv-facts dd{margin:0;color:var(--t1);}' +
    '.frv-season .fsc-strip{height:16px;}.fsc-mon{display:flex;gap:1px;font:10px/1.6 "Geist Mono",monospace;color:var(--t-meta);}.fsc-mon span{flex:1;text-align:center;}' +
    '.frv-sp{margin-top:10px;}.frv-sph{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:12px;}.frv-sph b{font-weight:600;}.frv-sph span{font-variant-numeric:tabular-nums;color:var(--t1);}' +
    '.frv-svg{position:relative;margin-top:3px;}.frv-svg svg{display:block;width:100%;height:64px;overflow:visible;}' +
    '.frv-ax{display:flex;justify-content:space-between;font:10px/1.5 "Geist Mono",monospace;color:var(--t-meta);}' +
    '.frv-y{position:absolute;left:0;font:9.5px/1 "Geist Mono",monospace;color:var(--t-meta);background:var(--bg2);padding:0 2px 0 0;pointer-events:none;}.frv-y::before{content:attr(data-v);}' +
    '.frv-x{position:absolute;top:0;bottom:0;width:1px;background:var(--t2);pointer-events:none;display:none;}' +
    '.frv-tip{position:absolute;top:-6px;transform:translate(-50%,-100%);background:var(--bg3,#24242c);border:1px solid var(--b2);border-radius:3px;padding:3px 6px;font-size:11px;white-space:nowrap;color:var(--t1);pointer-events:none;display:none;z-index:2;}' +
    '.frv-k{display:inline-block;width:14px;height:0;border-top:2px solid var(--t1);vertical-align:3px;margin-right:4px;}.frv-k.is-n{border-top:1.5px dashed #8a887e;}.frv-k.is-b{height:7px;border:0;background:rgba(138,136,126,.22);vertical-align:0;}' +
    '.frv-lines{margin:8px 0 0;padding:0;list-style:none;font-size:12px;line-height:1.45;}.frv-lines li{display:grid;grid-template-columns:96px minmax(0,1fr);gap:8px;padding:4px 0;border-top:1px solid var(--b1);}.frv-lines em{font-style:normal;color:var(--t-meta);}' +
    '.frv-h{margin:16px 0 4px;font:600 10.5px/1.4 "Geist Mono",monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--t-meta);}.frv-h:first-child{margin-top:4px;}' +
    '.frv-keys{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px 16px;margin:10px 0 4px;}.frv-key span{display:block;font-size:11px;color:var(--t-meta);}.frv-key b{display:block;font:600 26px/1.15 "Geist Mono",monospace;font-variant-numeric:tabular-nums;color:var(--t1);}.frv-key.is-low b{color:#e2a35c;}.frv-key small{display:block;font-size:11px;color:var(--t2,#b9b7ae);line-height:1.35;}.frv-key small+small{color:var(--t-meta);}' +
    '.frv-play{margin:8px 0 0;font-size:12.5px;line-height:1.5;color:var(--t1);}.frv-play a{color:var(--accent);}' +
    '.frv-k.is-h{width:12px;height:8px;border:0;vertical-align:-1px;background:repeating-linear-gradient(45deg,#8a887e 0 1.5px,transparent 1.5px 4px);}' +
    '.frv-fold{margin-top:14px;font-size:11.5px;color:var(--t-meta);}.frv-fold summary{cursor:pointer;color:var(--t2,#b9b7ae);}.frv-fold .frv-src{margin:6px 0 0;padding-left:16px;line-height:1.5;}' +
    '.frv-ans{font-size:14.5px;}.frv-ans .fsc-lv{margin-right:0;}.frv-why{margin:6px 0 0;padding-left:16px;font-size:12.5px;line-height:1.5;color:var(--t1);}.frv-why li{margin:3px 0;}.frv-why b{font-weight:600;}.frv-more .frv-sp:first-of-type{margin-top:6px;}' +
    '.frv-dots{font-size:11px;}.frv-w{font-size:12px;color:var(--t2);}.frv-w span{color:var(--t-meta);}.frv-miss{margin-top:12px;}.frv-lv b{font-weight:600;}' +
    '@media (max-width:600px){#sat-report.is-region{height:50%;max-height:50%;transition:height .2s ease,max-height .2s ease;}#sat-report.is-region.is-full{height:calc(100% - 110px);max-height:calc(100% - 110px);}' +
    '#sat-report.is-region .fsr-head{top:22px;}.frv-grab{position:sticky;top:0;z-index:2;display:block;width:100%;height:22px;padding:0;margin:0;border:0;background:var(--bg2);cursor:grab;touch-action:none;}' +
    '#map-canvas:has(#sat-report.is-region:not([hidden])) #map-mode{display:none;}' +
    '.frv-grab::before{content:"";display:block;width:36px;height:4px;border-radius:2px;background:var(--t-meta);margin:9px auto 0;}.frv-grab:focus-visible{outline:2px solid var(--accent);outline-offset:-2px;}}' +
    '@media (min-width:601px){.frv-grab{display:none;}}' +
    '.frv-links{display:flex;flex-wrap:wrap;gap:3px 14px;font-size:12px;margin-top:10px;}.frv-links a,.frv-links .fsr-go{color:var(--accent);text-decoration:none;font-size:12px;}.frv-links a:hover,.frv-links .fsr-go:hover{text-decoration:underline;}';
  (function () { var st = document.createElement('style'); st.id = 'fs-region-view-styles'; st.textContent = CSS; document.head.appendChild(st); })();

  function load() {
    if (H.data) return Promise.resolve(H.data);
    if (H.p) return H.p;
    H.p = fetch('data/crop_history.json').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (j) {
      H.data = (j && j.data) || {}; H.meta = (j && j._meta) || {}; return H.data;
    }).catch(function (e) { H.err = String(e.message || e); H.p = null; throw e; });
    return H.p;
  }

  /* A sparkline: the observed line (solid), the normal (dashed), an optional normal band; gaps hatched, not bridged.
     pts: [[date, value|null, normal|null, lo|null, hi|null]]. y: [min, max]. */
  function spark(key, pts, y, unit, dots) {
    var W = 300, Ht = 64, n = pts.length; if (n < 2) return '';
    var X = function (i) { return (i / (n - 1)) * W; }, Y = function (v) { return Ht - (Math.max(y[0], Math.min(y[1], v)) - y[0]) / (y[1] - y[0]) * Ht; };
    var path = function (k) { var d = '', on = false; pts.forEach(function (p, i) { if (p[k] == null) { on = false; return; } d += (on ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(p[k]).toFixed(1); on = true; }); return d; };
    var band = '';
    if (pts.some(function (p) { return p[3] != null && p[4] != null; })) {
      var top = [], bot = [];
      pts.forEach(function (p, i) { if (p[3] != null && p[4] != null) { top.push(X(i).toFixed(1) + ' ' + Y(p[4]).toFixed(1)); bot.unshift(X(i).toFixed(1) + ' ' + Y(p[3]).toFixed(1)); } });
      band = '<path d="M' + top.join('L') + 'L' + bot.join('L') + 'Z" fill="rgba(138,136,126,.22)"/>';
    }
    var gaps = '', id = 'frvh' + (++M.seq), i = 0;
    while (i < n && !dots) { if (pts[i][1] == null) { var j = i; while (j + 1 < n && pts[j + 1][1] == null) j++; var a = Math.max(0, X(i) - W / (n - 1) / 2), b = Math.min(W, X(j) + W / (n - 1) / 2); gaps += '<rect x="' + a.toFixed(1) + '" y="0" width="' + (b - a).toFixed(1) + '" height="' + Ht + '" fill="url(#' + id + ')"/>'; i = j + 1; } else i++; }
    var thr = key === 'vhi' ? '<line x1="0" x2="' + W + '" y1="' + Y(40).toFixed(1) + '" y2="' + Y(40).toFixed(1) + '" stroke="#c44b3c" stroke-opacity=".45" stroke-width="1" stroke-dasharray="1 3" vector-effect="non-scaling-stroke"/>' : '';
    var last = pts.filter(function (p) { return p[1] != null; }).pop();
    var dot = dots ? pts.map(function (p, i) { return p[1] == null ? '' : '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(p[1]).toFixed(1) + '" r="2.6" fill="#ebe9e2" vector-effect="non-scaling-stroke"/>'; }).join('') : last ? '<circle cx="' + X(pts.indexOf(last)).toFixed(1) + '" cy="' + Y(last[1]).toFixed(1) + '" r="3" fill="#ebe9e2" stroke="#1a1a21" stroke-width="2" vector-effect="non-scaling-stroke"/>' : '';
    var lab = key === 'vhi' ? 'VHI by week against 1991-2020' : '30-day rain against 1991-2020';
    return '<div class="frv-svg" data-frv="' + esc(JSON.stringify({ k: key, u: unit, p: pts })) + '"><svg viewBox="0 0 ' + W + ' ' + Ht + '" preserveAspectRatio="none" role="img" aria-label="' + esc(lab + ', ' + day(pts[0][0]) + ' to ' + day(pts[n - 1][0]) + ', axis ' + Math.round(y[0]) + unit + ' to ' + Math.round(y[1]) + unit) + '">' +
      '<defs><pattern id="' + id + '" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="#55545e" stroke-width="1.5"/></pattern></defs>' +
      '<line x1="0" x2="' + W + '" y1="' + Ht + '" y2="' + Ht + '" stroke="#2d2d38" vector-effect="non-scaling-stroke"/>' + band + gaps + thr +
      '<path d="' + path(2) + '" fill="none" stroke="#8a887e" stroke-width="1.5" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>' +
      (dots ? '' : '<path d="' + path(1) + '" fill="none" stroke="#ebe9e2" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>') + dot +
      '</svg><span class="frv-y" aria-hidden="true" style="top:-2px" data-v="' + esc(Math.round(y[1]) + unit) + '"></span><span class="frv-y" aria-hidden="true" style="bottom:-2px" data-v="' + esc(Math.round(y[0]) + unit) + '"></span><div class="frv-x"></div><div class="frv-tip"></div></div>' +
      '<div class="frv-ax"><span>' + esc(day(pts[0][0])) + '</span> <span>' + esc(day(pts[n - 1][0])) + '</span></div>';
  }
  /* VHI axis: the data and its normal band with 10 points of room, always holding the 40 stress line, within 0-100 */
  function vRange(pts) {
    var xs = [40]; pts.forEach(function (p) { [p[1], p[3], p[4]].forEach(function (v) { if (v != null) xs.push(v); }); });
    return [Math.max(0, Math.floor((Math.min.apply(null, xs) - 10) / 10) * 10), Math.min(100, Math.ceil((Math.max.apply(null, xs) + 10) / 10) * 10)];
  }
  function nGaps(pts) { return pts.filter(function (p) { return p[1] == null; }).length; }
  /* Empty charts are not drawn (round 5): a missing history goes into the one quiet "not on file" line. */
  function vhiBlock(h, cr, miss) {
    var v = h && h.vhi;
    if (!v || !v.points || !v.points.length) { miss.push('weekly vegetation history' + (H.err ? ' (history file unavailable)' : '')); return ''; }
    var g = nGaps(v.points), last = v.points.filter(function (p) { return p[1] != null; }).pop() || [];
    return '<div class="frv-sp"><div class="frv-sph"><b>' + (v.scope === 'country' ? 'Vegetation health (VHI), national average' : 'Vegetation health (VHI), weekly') + '</b><span>' + (last[1] != null ? Math.round(last[1]) : 'n/a') + (last[2] != null ? ' vs ' + Math.round(last[2]) + ' normal' : '') + '</span></div>' + spark('vhi', v.points, vRange(v.points), '') +
      '<p class="frv-meta"><i class="frv-k"></i>this season <i class="frv-k is-n"></i>1991-2020 median <i class="frv-k is-b"></i>20th-80th percentile; red dots: 40, the stress line. NOAA STAR ' + (v.scope === 'country' ? 'national cropland average, province series pending: not this region\'s own reading' : 'province cropland average') + ', observed, week to ' + esc(day(last[0])) + '.' + (g ? ' ' + g + ' week' + (g > 1 ? 's' : '') + ' missing, hatched.' : '') + '</p></div>';
  }
  function rainBlock(h, cr, miss) {
    var r = h && h.rain, s = (cr.signals || {}).rain || {};
    /* Round 6: with no scored rain signal this run (basis no_data), the newest history point stands in, labelled as such. */
    var lastR = ((r && r.points) || []).filter(function (p) { return p[1] != null; }).pop();
    var now = s.dry_season ? 'dry season, ' + s.mm_30d + ' mm' : s.pct_of_normal != null ? Math.round(s.pct_of_normal) + '% of normal' : s.spi_30d != null ? 'SPI ' + sgn(s.spi_30d, 1) :
      lastR ? Math.round(lastR[1]) + ' mm' + (lastR[2] != null ? ' vs ' + Math.round(lastR[2]) + ' normal' : '') : 'no reading for the latest 30 days';
    var to = s.as_of || (lastR && lastR[0]), unscored = s.basis === 'no_data' && lastR ? ' Newest history point; the level did not use rain this run.' : '';
    if (r && r.sparse && r.points && r.points.some(function (p) { return p[1] != null; })) {
      var mx0 = Math.max.apply(null, r.points.map(function (p) { return Math.max(p[1] || 0, p[2] || 0); })) || 1;
      return '<div class="frv-sp"><div class="frv-sph"><b>Rain, 30-day total</b><span>' + esc(now) + '</span></div>' + spark('rain', r.points, [0, mx0 * 1.08], ' mm', true) +
        '<p class="frv-meta"><i class="frv-k"></i>dots: the ' + r.have + ' complete 30-day totals cached so far <i class="frv-k is-n"></i>1991-2020 normal. CHIRPS v3, observed (preliminary), to ' + esc(day(to)) + '.' + unscored + ' History building since ' + esc(day(r.building_since)) + ': this CHIRPS cell was added recently, so the line fills in one pentad at a time.</p></div>';
    }
    if (!r || !r.points || !r.points.some(function (p) { return p[1] != null; })) { miss.push('rain history' + (h && h.rain_note ? ' (' + h.rain_note + ')' : '')); return ''; }
    var mx = Math.max.apply(null, r.points.map(function (p) { return Math.max(p[1] || 0, p[2] || 0); })) || 1, g = nGaps(r.points);
    return '<div class="frv-sp"><div class="frv-sph"><b>Rain, 30-day total</b><span>' + esc(now) + '</span></div>' + spark('rain', r.points, [0, mx * 1.08], ' mm') +
      '<p class="frv-meta"><i class="frv-k"></i>30-day total, mm <i class="frv-k is-n"></i>1991-2020 normal of the same days. CHIRPS v3, 2.5-degree cell, observed (preliminary), to ' + esc(day(to)) + '.' + unscored + (g ? ' ' + g + ' of ' + r.points.length + ' points missing (pentads not cached), hatched.' : '') + '</p></div>';
  }
  function era5Line(cr, k, ctx) {
    var s = (cr.signals || {})[k] || {}, ew = ctx.d && ctx.d.eww && ctx.d.eww[cr.id];
    if (s.basis === 'observed' && s.value_text) return esc(days1(s.value_text)) + (s.fired ? ', flagged' : '') + ' <span class="frv-meta">(ERA5, ' + esc(day(s.as_of)) + ')</span>';
    if (cr.early_warning_problem) return '<span class="frv-meta">No ERA5 reading this run: ' + esc(cr.early_warning_problem) + '.</span>';
    if (!cr.early_warning_row) return '<span class="frv-meta">Not monitored: ERA5 is read only at the early-warning points.</span>';
    if (ew && (ew.observed || {}).status === 'no_history') return '<span class="frv-meta">Not read yet: this point\'s ERA5 1991-2020 history is still loading (one point each 6-hour run).</span>';
    return '<span class="frv-meta">No reading this run' + (k === 'heat' ? ' (heat days are counted only in season, for crops with a heat limit)' : '') + '.</span>';
  }
  function title(cr) { return cap(cr.crop_label || cr.crop) + ' in ' + (cr.place || cr.area); }
  function sub(cr) { return (cr.country || cr.iso) + ' · region view'; }
  var sec = function (t, body) { return '<h4 class="frv-h">' + t + '</h4>' + body; };
  /* Round 6 (owner: "not too cluttered, the point on top", Minto order): the answer in one bold line, then why (2-4
     evidence bullets: what fired first, then the 46-day forecast), then so what (price, El Nino once), the season
     strip, one fold with the charts and sources, the links. Presentation only: levels and data selection unchanged. */
  var days1 = function (t) { return String(t || '').replace(/^1 days\b/, '1 day'); };
  var RULE_HEADS = null;
  /* True when a clause opens like one of the written stage rules (FSSatCrops.rules), so it can be lower-cased safely. */
  function ruleHead(t) {
    if (!RULE_HEADS) { RULE_HEADS = []; var R = (window.FSSatCrops && FSSatCrops.rules) || {}; Object.keys(R).forEach(function (st) { Object.keys(R[st]).forEach(function (k) { var x = String(R[st][k]).split(/[;:{]/)[0]; if (x) RULE_HEADS.push(x); }); }); }
    return RULE_HEADS.some(function (x) { return t.indexOf(x) === 0; });
  }
  /* True when why() prints a "Rain N% of normal" bullet (the same test), so the answer line must not repeat the number. */
  function rainInWhy(cr) {
    var r = (cr.signals || {}).rain || {};
    return r.basis === 'observed' && !r.dry_season && r.pct_of_normal != null && r.pct_of_normal < 70 && (r.mm == null || r.normal_mm == null || Math.abs(r.mm - r.normal_mm) >= 10);
  }
  function answer(cr, im, wt, lvh, flag) {
    var crop = cr.crop_label || cr.crop, where = cr.place || cr.area, parts = String(im.text || '').replace(/\.$/, '').split(/;\s*/);
    /* "Rain 32% below normal since Oct 2026" -> "Rain below normal since Oct 2026": the figure lives in Why. */
    if (rainInWhy(cr)) parts = parts.map(function (t) { return t.replace(/^(Rain) \d+(?:\.\d+)?% (below|above) normal/i, '$1 $2 normal'); });
    var clause = parts.shift() || '', rest = parts.join('; '), rule = ruleHead(clause), nh = cr.next_harvest && !/\bharvest\b/i.test(clause) ? cr.next_harvest : '';
    if (rest && cr.next_harvest && rest.indexOf(cr.next_harvest) >= 0) rest = '';
    var lead = (flag ? lvh + '<b>: ' + esc(crop) : '<b>' + esc(cap(crop))) + ' in ' + esc(where);
    var head = rule ? lead + (clause ? ', ' + esc(clause.replace(/^[A-Z](?=[a-z])/, function (c) { return c.toLowerCase(); })) : '') + (nh ? ', harvest ' + esc(nh) : '') + '.</b>'
      : lead + '.</b> ' + esc(clause) + (clause ? '.' : '') + (nh ? ' Harvest ' + esc(nh) + '.' : '');
    /* 2026-12-21: the reason (soil, El Nino, VHI) is in the Why bullets; this line keeps only the area weight and the date. */
    var sub = [wt && wt.text ? cap(wt.text) : '', 'Level as of ' + day(cr.as_of)].filter(Boolean);
    return '<p class="frv-lv frv-ans">' + head + '</p><p class="frv-meta frv-w">' + esc(sub.join('. ')) + '.</p>';
  }
  function era5Main(k, x) {
    var t = days1(x.value_text), m = k === 'soil' && /^([\d.]+) (m3\/m3)\b.*\(normal ([\d.]+)\)\s*$/.exec(t);
    return m ? '<b>Soil moisture ' + esc(m[1]) + '</b> vs normal ' + esc(m[3]) + ' ' + esc(m[2]) + '.' : '<b>' + (k === 'soil' ? 'Soil moisture' : 'Heat') + '</b>: ' + esc(t) + '.';
  }
  /* Why: the observed signals that fired (VHI under 40, rain under 70% of normal, ERA5 soil or heat flagged), then a
     normal VHI as context, at most three; then the 46-day forecast. A quiet signal stays in the fold. */
  function why(cr, h, fc) {
    var s = cr.signals || {}, v = s.vhi || {}, r = s.rain || {}, hit = [], calm = [];
    var li = function (main, src) { return '<li>' + main + ' <span class="frv-meta">' + src + '.</span></li>'; };
    if (v.value != null) {
      var last = h.vhi && h.vhi.points ? (h.vhi.points.filter(function (p) { return p[1] != null; }).pop() || []) : [];
      var nrm = v.normal != null ? v.normal : last[2] != null ? Math.round(last[2]) : null, nat = v.basis_scope === 'national';
      (v.value < 40 && !nat ? hit : calm).push(li('<b>Vegetation ' + esc(v.value) + '</b>' + (nrm != null ? ', normal ' + esc(nrm) + ' for the week' : ', no 1991-2020 normal') + ' (stress under 40)' + (nat ? ', national average, province series pending' : '') + '.',
        'NOAA VHI, week to ' + esc(day(v.as_of)) + ', observed'));
    }
    if (rainInWhy(cr))
      hit.push(li('<b>Rain ' + Math.round(r.pct_of_normal) + '% of normal</b>' + (r.mm != null && r.normal_mm != null ? ', ' + Math.round(r.mm) + ' vs ' + Math.round(r.normal_mm) + ' mm' : '') + ' over ' + esc(!r.window || r.window === 'last 30 days' ? '30 days' : r.window) + '.',
        'CHIRPS v3, to ' + esc(day(r.as_of)) + ', observed'));
    ['soil', 'heat'].forEach(function (k) { var x = s[k] || {}; if (x.basis === 'observed' && x.fired && x.value_text) hit.push(li(era5Main(k, x), 'ERA5, ' + esc(day(x.as_of)) + ', observed')); });
    var out = hit.concat(calm).slice(0, 3); if (fc) out.push(li(fc[0], fc[1]));
    return out.length ? '<ul class="frv-why">' + out.join('') + '</ul>' : '';
  }
  /* The 46-day forecast bullet, the El Nino line (printed once: modelled fit, else the published sentence as written)
     and the ENSO state for the fold. Never a certainty: each says modelled or published, not a forecast. */
  function next(cr, miss) {
    var o = cr.outlook || {}, e = o.enso, s = cr.signals || {}, crop = cr.crop_label || cr.crop, where = cr.place || cr.area, out = { fc: null, enso: '', state: '' };
    if (s.forecast) {
      var fx = ['dry', 'wet', 'heat'].filter(function (k) { return s.forecast[k] && s.forecast[k].fired; });
      out.fc = ['<b>Next 46 days</b>: ' + (fx.length ? fx.map(function (k) { return esc(String(s.forecast[k].value_text || '').replace(/ of runs\b/, ' of forecast runs')); }).join('; ') : 'no dry, wet or heat signal in the forecast') + '.',
        'ECMWF EC46' + (s.forecast.as_of ? ', issued ' + esc(day(s.forecast.as_of)) : '') + ', modelled'];
    } else miss.push('46-day forecast (ECMWF EC46 is read only at the early-warning points)');
    if (e && e.basis === 'modelled') {
      out.enso = '<i class="frv-k is-n"></i>If El Niño plays out like the ' + esc(e.years) + ' record, the fit puts ' + esc(cr.country || cr.iso) + '\'s ' + esc(crop) + ' yield ' + (e.change_pct < 0 ? 'down ' : 'up ') + Math.abs(e.change_pct).toFixed(1) + '% for the ' + esc(e.harvest || 'next') + ' harvest at ONI ' + esc(e.oni) + ', which ' + esc(where) + ' shares in.' +
        ' <span class="frv-meta">(modelled, not a forecast: FoodShield fit of FAOSTAT yields on DJF ONI, ' + esc(e.years) + ', ' + esc(e.scenario || 'scenario') + '; ' + (e.tier === 'supported' ? 'supported' : 'exploratory, weak evidence') +
        (e.clamped && e.oni_raw != null ? '; ONI capped from ' + Number(e.oni_raw).toFixed(1) + ', the top of the model\'s range' : '') + '.)</span>';
    } else if (e && e.basis === 'published') {
      out.enso = '<i class="frv-k is-h"></i>El Niño: ' + esc(e.text) + (e.harvest ? ' Harvest: ' + esc(e.harvest) + '.' : '') +
        ' <span class="frv-meta">(published, not a forecast: ' + (e.url && /^https?:/.test(e.url) ? '<a href="' + esc(e.url) + '" target="_blank" rel="noopener" style="color:inherit">' + esc(e.source) + '</a>' : esc(e.source)) + (e.match === 'cereals' ? '; about cereals, not this crop alone' : '') + '.)</span>';
    } else out.enso = 'El Niño has no published effect on ' + esc(crop) + ' here.';
    if (e && e.lookup && out.enso) out.enso += ' <a href="' + esc(e.lookup) + '">El Niño harvest lookup</a>';
    if (e && o.enso_state) out.state = esc(o.enso_state);
    return out;
  }
  function html(cr, ctx) {
    var D = H.data || {}, e = (D.regions || {})[cr.id] || {}, h = { vhi: e.vhi ? (D.vhi || {})[e.vhi] : null, rain: e.rain ? (D.rain || {})[e.rain] : null, rain_note: e.rain_note }, s = cr.signals || {}, lv = FSCrop.colour[cr.level] ? cr.level : 'no_data';
    var lvh = (window.FSSatCrops && FSSatCrops.lv(lv)) || '<span class="fsc-lv is-none"><i></i>' + esc(FSCrop.word[lv]) + '</span>';
    var rc = ctx.d && ctx.d.rain && (ctx.d.rain.regions || {})[cr.id], vg = ctx.d && ctx.d.veg && (ctx.d.veg.regions || {})[cr.id];
    M.cell = rc && rc.cell ? [rc.cell.center_lat, rc.cell.center_lon, rc.cell.size_deg] : null;
    var nm = ['soil', 'heat'].filter(function (k) { return !((s[k] || {}).basis === 'observed' && s[k].value_text); });
    /* ERA5 lines in the fold: only the readings the Why bullets did not already give. */
    var era = ['soil', 'heat'].filter(function (k) { return nm.indexOf(k) < 0 && !s[k].fired; }).map(function (k) { return '<li><em>' + cap(k) + '</em><span>' + era5Line(cr, k, ctx) + '</span></li>'; }).join('');
    var nmWhy = !cr.early_warning_row ? 'ERA5 is read only at the early-warning points' : ((ctx.d && ctx.d.eww && ctx.d.eww[cr.id] || {}).observed || {}).status === 'no_history' ? 'this point\'s ERA5 1991-2020 history is still loading (one point each 6-hour run)' : 'no ERA5 reading this run';
    var C = window.FSSatCrops && FSSatCrops.implication ? FSSatCrops : null, im = C ? C.implication(cr) : null, wt = C ? C.weight(cr) : null, miss = [];
    if (nm.length) miss.push(nm.join(' and ') + ' (' + nmWhy + ')');
    var nx = next(cr, miss), charts = vhiBlock(h, cr, miss) + rainBlock(h, cr, miss), flag = FSCrop.colour[cr.level] && /^(alert|warning|watch)$/.test(cr.level);
    var top = im ? answer(cr, im, wt, lvh, flag) : '<p class="frv-lv">' + lvh + ' ' + esc(cr.reason || '') + '</p><p class="frv-meta">Level as of ' + esc(day(cr.as_of)) + '.</p>';
    var p = s.price, price = p && p.change_pct != null ? '<p class="frv-play"><b>Staple price ' + esc(sgn(p.change_pct, 1)) + '%</b> on the year. <span class="frv-meta">FAO FPMA' + (p.as_of ? ', ' + esc(day(p.as_of)) : '') + ', observed.</span></p>' : '';
    var wy = why(cr, h, nx.fc), fl = era + (nx.state ? '<li><em>ENSO now</em><span>' + nx.state + '</span></li>' : '');
    return top + (wy ? sec('Why', wy) : '') +
      sec('So what', price + '<p class="frv-play">' + nx.enso + '</p>') +
      sec('Season', '<div class="frv-season">' + (window.FSSatCrops ? FSSatCrops.strip(cr.season_strip, { labels: true }) : '') + '<p class="frv-meta"><b style="color:var(--t1);font-weight:500">Now ' + esc(cr.stage || 'n/a') + (cr.next_harvest ? ', harvest ' + esc(cr.next_harvest) : '') + '.</b> ' +
        (window.FSSatCrops ? ['p', 'g', 'f', 'h'].map(function (c) { return '<i style="display:inline-block;width:8px;height:8px;background:' + FSSatCrops.stage[c][1] + ';margin:0 3px 0 4px;vertical-align:-1px"></i>' + FSSatCrops.stage[c][0]; }).join(' ') : '') + '; bar = today.</p></div>') +
      '<details class="frv-fold frv-more"><summary>Season charts, ENSO and sources</summary>' + charts +
        (fl ? '<ul class="frv-lines">' + fl + '</ul>' : '') +
        '<div class="frv-map" id="frv-map" role="img" aria-label="' + esc('Locator: ' + (cr.place || cr.area) + ' in ' + (cr.country || cr.iso)) + '"></div>' +
        '<h4 class="frv-h">Method and sources</h4><ul class="frv-src">' +
        '<li>Map: the dot is the region\'s point (' + cr.lat + ', ' + cr.lon + '); the dashed square is its 2.5-degree CHIRPS rain cell. VHI is NOAA STAR\'s ' + (vg && !/:0$/.test(vg.series_key || '') ? 'cropland average for ' + esc(vg.name) : 'national cropland average (province series pending)') + '. No field outline exists in the data.</li>' +
        '<li>Share: ' + (cr.share_of_national != null ? esc(cr.share_of_national) + '% of ' + esc(cr.country || cr.iso) + '\'s ' + esc(cr.crop_label) + ' area (MIRCA2000 harvested area, about 2000).' : 'no cited area share.') + '</li>' +
        '<li>Season: USDA IPAD crop calendar, <a href="' + esc(/^https?:/.test(cr.calendar_source || '') ? cr.calendar_source : '#') + '" target="_blank" rel="noopener" style="color:inherit">source</a>.</li>' +
        '<li>Level: FoodShield written rules over the readings, the forecast and published effects, as of ' + esc(day(cr.as_of)) + '.</li>' +
        '</ul>' + (miss.length ? '<p class="frv-meta frv-miss">Not on file here: ' + esc(miss.join('; ')) + '.</p>' : '') + '</details>' +
      '<div class="frv-links">' + FSCrop.linksHtml(cr.iso, cr.crop, { skip: ['satellite'], region: cr.id }) + '<button type="button" class="fsr-go" data-satq="iso:' + esc(cr.iso) + '">All crops in ' + esc(cr.country || cr.iso) + '</button></div>';
  }
  /* Phone bottom sheet: a handle (tap or swipe up/down) toggles half and full height; the map is refitted so the region sits in
     the visible top half. A fit is skipped once the reader has moved the map themselves. */
  var PHONE = '(max-width:600px)', SH = { moved: false, hooked: null };
  function fitRegion(el, cr, tries) {
    var m = window.Globe && Globe.state && Globe.state.map; if (!m || !m._loaded || !window.L || !window.matchMedia(PHONE).matches) return;
    if (SH.moved || !el || el.hidden || el.classList.contains('is-full')) return;
    var h = el.offsetHeight, sz = m.getSize();
    if ((!h || sz.y < 2) && tries < 6) { setTimeout(function () { fitRegion(el, cr, tries + 1); }, 200); return; }
    if (!h || h > sz.y * 0.75) return;
    m.stop(); m.invalidateSize();
    /* The map-mode controls (Satellite / Risk score tabs, News, search) float over the top of the map and are hidden while the sheet is open (CSS above); if they show anyway, keep the box clear of them. */
    var cv = m.getContainer().getBoundingClientRect(), mm = document.getElementById('map-mode'), top = mm && mm.offsetParent ? Math.max(0, mm.getBoundingClientRect().bottom - cv.top) : 0;
    if (top + h + 80 > sz.y) top = 0;
    m.fitBounds(L.latLngBounds([[cr.lat - 1, cr.lon - 1], [cr.lat + 1, cr.lon + 1]]), { paddingTopLeft: [16, top + 12], paddingBottomRight: [16, h + 12], maxZoom: 6, animate: false });
  }
  function sheet(el, cr) {
    var old = el.querySelector('.frv-grab'); if (old) old.parentNode.removeChild(old);
    var g = document.createElement('button'); g.type = 'button'; g.className = 'frv-grab'; g.setAttribute('aria-expanded', 'false'); g.setAttribute('aria-label', 'Expand the region report to full height');
    el.insertBefore(g, el.firstChild);
    var set = function (full) {
      el.classList.toggle('is-full', full); g.setAttribute('aria-expanded', String(full));
      g.setAttribute('aria-label', full ? 'Shrink the region report to half height' : 'Expand the region report to full height');
      if (!full) setTimeout(function () { fitRegion(el, cr, 0); }, 230);
    };
    var y0 = null;
    g.addEventListener('click', function () { set(!el.classList.contains('is-full')); });
    g.addEventListener('touchstart', function (e) { y0 = e.touches[0] ? e.touches[0].clientY : null; }, { passive: true });
    g.addEventListener('touchend', function (e) {
      var t = e.changedTouches[0]; if (y0 == null || !t) return;
      var dy = t.clientY - y0; y0 = null;
      if (Math.abs(dy) > 24) { set(dy < 0); e.preventDefault(); }
    });
    SH.moved = false;
    var m = window.Globe && Globe.state && Globe.state.map;
    if (m && SH.hooked !== m) { SH.hooked = m; m.on('dragstart', function () { SH.moved = true; }); m.getContainer().addEventListener('wheel', function () { SH.moved = true; }, { passive: true }); }
    if (window.matchMedia(PHONE).matches) { fitRegion(el, cr, 0); setTimeout(function () { fitRegion(el, cr, 0); }, 700); }
  }
  /* After the html is in the panel: the locator inset and the sparkline hover. */
  function mount(el, cr) {
    if (!el) return;
    sheet(el, cr);
    Array.prototype.forEach.call(el.querySelectorAll('.frv-svg'), function (box) {
      var d; try { d = JSON.parse(box.getAttribute('data-frv')); } catch (e) { return; }
      var x = box.querySelector('.frv-x'), tip = box.querySelector('.frv-tip'), n = d.p.length;
      var move = function (ev) {
        var r = box.getBoundingClientRect(), i = Math.round(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * (n - 1)), p = d.p[i], px = i / (n - 1) * r.width;
        x.style.display = tip.style.display = 'block'; x.style.left = px + 'px'; tip.style.left = Math.max(60, Math.min(r.width - 60, px)) + 'px';
        tip.textContent = (d.k === 'vhi' ? 'Week to ' : '30 days to ') + day(p[0]) + ': ' + (p[1] == null ? 'not read (gap)' : (d.k === 'vhi' ? 'VHI ' + Math.round(p[1]) : Math.round(p[1]) + ' mm')) + (p[2] != null ? ', normal ' + Math.round(p[2]) + d.u : '');
      };
      box.addEventListener('mousemove', move); box.addEventListener('touchstart', function (ev) { if (ev.touches[0]) move(ev.touches[0]); }, { passive: true });
      box.addEventListener('mouseleave', function () { x.style.display = tip.style.display = 'none'; });
    });
    if (M.map) { try { M.map.remove(); } catch (e) {} M.map = null; }
    var host = el.querySelector('#frv-map'); if (!host || !window.L) return;
    var fs = (window.Globe && Globe.state && Globe.state.features) || [];
    var isoOf = function (f) { var p = f.properties || {}; return [p.ISO_A3_EH, p.ISO_A3, p.ADM0_A3, p.iso_a3, p.iso, f.id].filter(function (v) { return v && v !== '-99'; })[0]; };
    var m = L.map(host, { zoomControl: false, attributionControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, tap: false, zoomSnap: 0.25 });
    M.map = m; m.setView([cr.lat, cr.lon], 4);   /* a view before any layer: Leaflet clips paths against it */
    var own = fs.filter(function (f) { return isoOf(f) === cr.iso; });
    if (fs.length) L.geoJSON({ type: 'FeatureCollection', features: fs }, { interactive: false, style: function (f) { var me = isoOf(f) === cr.iso; return { color: me ? '#8a887e' : '#2d2d38', weight: me ? 1 : 0.6, fillColor: me ? '#2a2a33' : '#1c1c23', fillOpacity: 1 }; } }).addTo(m);
    if (M.cell) L.rectangle([[M.cell[0] - M.cell[2] / 2, M.cell[1] - M.cell[2] / 2], [M.cell[0] + M.cell[2] / 2, M.cell[1] + M.cell[2] / 2]], { interactive: false, color: '#8aa6c4', weight: 1.2, dashArray: '3 3', fill: false }).addTo(m);
    L.circleMarker([cr.lat, cr.lon], { interactive: false, radius: 5, color: '#1a1a21', weight: 2, fillColor: FSCrop.colour[cr.level] && cr.level !== 'none' ? FSCrop.colour[cr.level] : '#ebe9e2', fillOpacity: 1 }).addTo(m);
    /* fit to the country's polygons near the point, so far islands (Canaries, Alaska) do not shrink the mainland */
    var near = [];
    own.forEach(function (f) { var g = f.geometry || {}; (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []).forEach(function (c) { near.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: c } }); }); });
    near = near.filter(function (f) { var c = L.geoJSON(f).getBounds().getCenter(); return Math.abs(c.lat - cr.lat) < 12 && Math.abs(c.lng - cr.lon) < 14; });
    var b = near.length ? L.geoJSON({ type: 'FeatureCollection', features: near }).getBounds() : null;
    /* The 120 ms refit and the fold's toggle can fire after the next report replaced this map (M.map.remove() above deletes its map pane): Leaflet then throws "_leaflet_pos" of undefined. Only a live, sized map is refitted. */
    var fit = function () { if (M.map !== m || !m._loaded || !m._mapPane) return; m.invalidateSize(); var sz = m.getSize(); if (!(sz.x > 0 && sz.y > 0)) return; if (b && b.isValid()) { b = b.extend([cr.lat, cr.lon]); m.fitBounds(b, { padding: [10, 10], maxZoom: 6, animate: false }); } else m.setView([cr.lat, cr.lon], 4, { animate: false }); }   /* no zoom animation: its timer fires after a remove() and throws */;
    fit(); setTimeout(fit, 120);
    var fold = host.closest && host.closest('details'); if (fold) fold.addEventListener('toggle', function () { if (fold.open) fit(); });   /* the inset sits in the fold (round 6) */
  }
  window.FSRegionView = { load: load, html: html, mount: mount, title: title, sub: sub };
})();
