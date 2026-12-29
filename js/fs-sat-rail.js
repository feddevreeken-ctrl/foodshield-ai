/* FoodShield - Satellite mode right rail: "What the satellite says now" (2026-12-15).
   Owner: "the todays read side should go and should be a better one for vegetation etc" and "a button of 'what this means'
   under like vegetation so people can understand it". In Satellite mode the Explore rail's Today's read, Most vulnerable,
   Risk distribution and Least exposed cards fold away and this rail reads the active layer: which covered crop regions
   it flags, the crop, the stage and harvest timing, and what a loss would mean for that country's trade. Risk score keeps
   the normal rail. 2026-12-22 (owner): All signals took over the Early warning map, with one card per place, two gauges and
   filters that also filter the map.
   2026-12-21: the counts and ranked lists for vegetation, heat, rain and fires run over the 641 crop_signals growing regions
   (FSCrop), joined by region id to sat_vegetation / sat_rain / sat_fires. early_warning.json (56 rows) only supplies detail
   (forecast indicators), never a count.
   Reads only published files: crop_signals.json, early_warning.json rows (indicators), sat_vegetation /
   sat_rain / sat_fires (via FSSatReport), countries.json (Comtrade exports, USDA PSD imports, FAOSTAT import dependency),
   enso.json (NOAA CPC), enso_outlook.json, openmeteo_flood.json (GloFAS), gdacs.json. Nothing is classified here: every
   class, level and number comes from its collector. The trade sentence is a conditional ("if it lasts to harvest"),
   never a forecast. FSSatRail.means(key) gives the "What this means" text for js/fs-satellite.js. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var day = function (s) { var d = new Date(String(s || '').slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? String(s || 'n/a') : d.getUTCDate() + ' ' + MON[d.getUTCMonth()]; };
  var mon = function (s) { var d = new Date(String(s || '').slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? '' : MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
  var CROP = { corn: 'maize', soybeans: 'soybeans', palm_oil: 'palm oil', sugarcane: 'sugarcane', groundnuts: 'groundnuts', lemons_limes: 'lemons and limes' };
  var cropName = function (c) { return CROP[c] || String(c || '').replace(/_/g, ' '); };
  /* Crop key -> the names countries.json uses in its imports (USDA PSD) and exports (Comtrade) lists. */
  var TRADE = { corn: 'Maize', soybeans: 'Soybeans', wheat: 'Wheat', rice: 'Rice', palm_oil: 'Palm oil', sugarcane: 'Sugar', cocoa: 'Cocoa', coffee: 'Coffee', sorghum: 'Sorghum', barley: 'Barley' };
  var X = { p: null, D: null, enso: null, flood: null, fhot: null, fail: {} };
  var CAP = 8, F = { lv: '', crop: '', zone: '' };   /* cards shown before "Show all"; the All signals filters */
  var ORD = { alert: 0, warning: 1, monitor: 2, watch: 3 };
  var zoneOf = function (iso) { var c = typeof byISO === 'function' ? byISO(iso) : null; return (c && (typeof regionOf === 'function' ? regionOf(c) : c.region)) || 'Other'; };
  var up1 = function (t) { return String(t || '').replace(/^./, function (x) { return x.toUpperCase(); }); };

  var CSS = '#sat-rail{display:flex;flex-direction:column;gap:10px;font:12px/1.45 Geist,sans-serif;color:var(--t1);}' +
    '#sat-rail[hidden],#global-rail:not(.fs-sat-rail) #sat-rail{display:none;}' +
    '#global-rail.fs-sat-rail>.signal-card,#global-rail.fs-sat-rail>.rail-card,#global-rail.fs-sat-rail>#rail-insights{display:none !important;}' +
    '.fsrl-card{background:var(--bg2);border:1px solid var(--b1);border-radius:3px;padding:12px 12px 10px;}' +
    '.fsrl-h{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;}' +
    '.fsrl-h2,.fsrl-card h2{margin:0;font:600 16px/1.3 Geist,sans-serif;color:var(--t1);text-wrap:balance;}' +
    '.fsrl-sub{font:11px/1.4 Geist,sans-serif;color:var(--t-meta);}' +
    '.fsrl-tr{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 12px;margin:8px 0 0;font-size:12px;line-height:1.45;}.fsrl-tr dt{color:var(--t3);white-space:nowrap;}.fsrl-tr dd{margin:0;color:var(--t2);}.fsrl-tr b{color:var(--t1);font-weight:600;}' +
    '.fsrl-lede{margin:8px 0 0;font-size:12px;line-height:1.45;color:var(--t1);}' +
    '.fsrl-list{list-style:none;margin:6px 0 0;padding:0;counter-reset:fsrl;}' +
    '.fsrl-it{padding:12px 0;border-top:1px solid var(--b1);transition:background-color .3s;}.fsrl-it.fsrl-flash{background:var(--accent-bg,rgba(122,184,255,.12));}' +   /* a map label click lands here */
    '.fsrl-t{display:grid;grid-template-columns:14px minmax(0,1fr) auto;align-items:baseline;gap:0 8px;}.fsrl-t>:first-child{align-self:center;justify-self:center;}.fsrl-sq{width:11px;height:11px;border-radius:2px;background:var(--c);}' +
    '.fsrl-lw{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--t2);}' +
    '.fsrl-go{background:none;border:0;padding:0;color:var(--t1);font:600 14px/1.3 Geist,sans-serif;text-align:left;cursor:pointer;}' +
    '.fsrl-go:hover{text-decoration:underline;text-underline-offset:3px;}' +
    '.fsrl-row{padding-left:22px;}' +
    /* The same facts in the same place on every row, so the eye runs down one column. */
    '.fsrl-dl{display:grid;grid-template-columns:92px minmax(0,1fr);gap:4px 8px;margin:8px 0 0;font-size:12px;line-height:1.35;}.fsrl-dl dt{color:var(--t3);}.fsrl-dl dd{margin:0;color:var(--t2);}.fsrl-dl b{font-weight:600;color:var(--t1);font-variant-numeric:tabular-nums;}' +
    /* Gauges: one bar per observed reading, with the line it is judged against (VHI 40 = stress; 100% = normal rain). */
    '.fsrl-g{display:grid;grid-template-columns:68px minmax(0,1fr) 44px;align-items:center;gap:0 8px;margin-top:6px;font-size:11px;color:var(--t2);}.fsrl-g b{font:500 11px/1 Geist, sans-serif;color:var(--t1);text-align:right;white-space:nowrap;}' +
    '.fsrl-b{position:relative;height:6px;border-radius:3px;background:var(--bg4,#2a2d33);}.fsrl-b i{position:absolute;left:0;top:0;bottom:0;border-radius:3px;background:var(--c);}.fsrl-b u{position:absolute;top:-3px;bottom:-3px;width:1.5px;background:#f4f1ea;}' +
    '.fsrl-f{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0;}.fsrl-f select{width:100%;min-width:0;min-height:32px;background-color:var(--bg1);border:1px solid var(--b2);border-radius:3px;color:var(--t1);font:12px Geist,sans-serif;padding:5px 22px 5px 8px;text-overflow:ellipsis;}.fsrl-f select:first-child{grid-column:1/-1;}' +
    '.fsrl-all{width:100%;margin-top:8px;min-height:34px;background:none;border:1px solid var(--b2);border-radius:3px;color:var(--t1);font:500 12px Geist,sans-serif;cursor:pointer;}.fsrl-all:hover{border-color:var(--b3);}' +
    '.fsrl-sea{display:grid;gap:8px;margin-top:10px;}.fsrl-sea b{display:block;white-space:nowrap;font:600 24px/1.2 Geist,sans-serif;color:var(--t1);}.fsrl-sea span{font-size:11px;color:var(--t2);}.fsrl-sea svg{flex:none;}' +
    '.fsrl-nb{display:grid;grid-template-columns:76px minmax(0,1fr) 54px;align-items:center;gap:0 8px;margin-top:7px;font-size:12px;color:var(--t2);}.fsrl-nb b{font:500 12px/1 Geist, sans-serif;color:var(--t1);text-align:right;}' +
    '.fsrl-say{margin-top:8px;font-size:14px;line-height:1.4;color:var(--t1);}.fsrl-say a{font-size:12px;color:var(--t2);white-space:nowrap;}.fsrl-c{margin-top:5px;}.fsrl-m{font-size:12px;color:var(--t2);margin-top:2px;}.fsrl-m a{color:var(--accent);}' +
    '.fsrl-l{display:flex;flex-wrap:wrap;align-items:center;gap:3px 6px;margin-top:8px;font-size:12px;line-height:1.4;color:var(--t1);}' +
    '.fsrl-k{color:var(--t1);}' +
    '.fsrl-why{margin-top:8px;font-size:12px;color:var(--t2);}.fsrl-why summary{cursor:pointer;color:var(--t2);line-height:1.35;}.fsrl-why summary:hover{color:var(--t1);}' +
    '.fsrl-why ul{margin:4px 0 0;padding-left:14px;line-height:1.45;}.fsrl-why li{margin-top:2px;}.fsrl-why em{font-style:normal;color:var(--t-meta);}' +
    '.fsrl-i{font-size:12px;line-height:1.45;color:var(--t1);margin-top:5px;}' +
    '.fsrl-s{font-size:12px;line-height:1.45;color:var(--t1);margin-top:6px;}.fsrl-sl{display:inline-block;margin-right:2px;vertical-align:1px;}' +
    '.fsrl-a{display:flex;flex-wrap:wrap;gap:2px 10px;font-size:11px;margin-top:5px;}.fsrl-a a,.fsrl-a button{color:var(--accent);background:none;border:0;padding:0;font:inherit;cursor:pointer;text-decoration:none;}' +
    '.fsrl-a a:hover,.fsrl-a button:hover{text-decoration:underline;}' +
    '.fsrl-more{font-size:11px;color:var(--t-meta);margin:6px 0 0;}' +
    '.fsrl-srcd{margin:8px 0 0;border-top:1px solid var(--b1);padding-top:6px;}.fsrl-srcd>summary{cursor:pointer;font-size:12px;color:var(--t2);list-style:none;}.fsrl-srcd>summary::-webkit-details-marker{display:none;}.fsrl-srcd>summary::before{content:"\\25B8";display:inline-block;margin-right:6px;font-size:11px;}.fsrl-srcd[open]>summary::before{content:"\\25BE";}' +
    '.fsrl-src{font-size:11px;line-height:1.45;color:var(--t-meta);margin:6px 0 0;}' +
    '.fsrl-src a{color:var(--accent);}' +
    '.fsrl-hd{font:500 12px/1.3 Geist,sans-serif;color:var(--t2);margin:12px 0 2px;}' +
    '.fsrl-enso{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin-top:8px;align-items:baseline;}' +
    '.fsrl-enso b{font:500 18px/1.1 Geist, sans-serif;color:#f08a6a;}.fsrl-enso span{font-size:11px;color:var(--t2);}' +
    '.fsrl-rv{display:grid;grid-template-columns:minmax(0,1fr) 64px 52px;align-items:center;gap:0 8px;width:100%;background:none;border:0;border-top:1px solid var(--b1);padding:6px 0;color:var(--t1);font:inherit;text-align:left;cursor:pointer;}' +
    '.fsrl-wl{list-style:none;margin:0;padding:0;}.fsrl-wl button{width:100%;min-height:32px;background:none;border:0;border-top:1px solid var(--b1);padding:0;color:var(--t2);font:inherit;text-align:left;cursor:pointer;}.fsrl-wl small{float:right;font-size:12px;color:var(--t2);}.fsrl-wl b{font-weight:600;color:var(--t1);}.fsrl-wl button:hover b{text-decoration:underline;}.fsrl-wl button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px;}' +
    '.fsrl-rv:hover .fsrl-rn{color:var(--accent);}.fsrl-rv:focus-visible{outline:2px solid var(--accent);outline-offset:1px;}' +
    '.fsrl-rn{font-size:12px;line-height:1.3;}.fsrl-rn small{display:block;font:11px/1.35 Geist, sans-serif;color:var(--t-meta);}' +
    '.fsrl-rp{font:500 11px/1 Geist, sans-serif;text-align:right;}' +
    '.fsrl-clr{background:none;border:0;padding:0;color:var(--accent);font:inherit;cursor:pointer;text-decoration:underline;}' +
    '#sat-rail :focus-visible{outline:2px solid var(--accent);outline-offset:1px;}';
  (function () { var st = document.createElement('style'); st.id = 'fs-sat-rail-styles'; st.textContent = CSS; document.head.appendChild(st); })();

  function getJ(p, name) {
    return fetch(p).then(function (r) { if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); })
      .then(function (j) { return { data: (j && j.data) || j || {}, meta: (j && j._meta) || {} }; })
      .catch(function (e) { X.fail[name] = String((e && e.message) || e); return { data: {}, meta: {} }; });
  }
  function load() {
    if (X.p) return X.p;
    if (!window.FSSatReport || !FSSatReport.data) return Promise.reject(new Error('report module missing'));
    /* 2026-12-15: the crop-signal levels (window.FSCrop) load with the rest, so each item can say what struggles there. */
    X.p = Promise.all([FSSatReport.data(), getJ('data/enso.json', 'enso'), getJ('data/openmeteo_flood.json', 'flood'), getJ('data/flood_hotspots.json', 'fhot'),
                       window.FSCrop ? FSCrop.load().catch(function (e) { X.fail.crop = String((e && e.message) || e); }) : null]).then(function (r) {
      X.D = r[0]; X.enso = r[1]; X.flood = r[2]; X.fhot = r[3]; X.crop = r[4] || null;
    });
    return X.p;
  }

  /* ---------- row helpers ---------- */
  var rows = function () { return ((X.D && X.D.ew) || {}).rows || []; };
  /* The 641 crop_signals growing regions, shaped like an early-warning row so item() and implication() read them unchanged.
     Satellite classes come from crop_signals (vhi, rain) and the collector files (colour, fires, TCI); the early-warning row,
     where one exists, only adds its forecast and soil indicators. 'dormant' counts as out of season, as crop_signals does. */
  function cs() {
    if (X.cs) return X.cs;
    if (!X.crop || !Array.isArray(X.crop.regions)) throw new Error('crop-signal file not loaded');
    var D = X.D, ew = {}; rows().forEach(function (r) { ew[r.id] = r; });
    var vg = (D.veg || {}).regions || {}, rn = (D.rain || {}).regions || {}, fr = (D.fires || {}).regions || {};
    X.cs = X.crop.regions.map(function (c) {
      var g = c.signals || {}, v = vg[c.id] || {}, rr = rn[c.id] || {}, f = fr[c.id] || {}, e = ew[c.id] || {};
      return { id: c.id, iso: c.iso, country: c.country, crop: v.crop || (c.crop === 'maize' ? 'corn' : c.crop), area: c.area, _c: c,
        stage_now: c.stage_raw === 'dormant' ? 'out of season' : c.stage_raw, production_share: c.share_of_national != null ? c.share_of_national / 100 : null,
        indicators: e.indicators || [], tci: v.tci, tci_pct: v.tci_pct,
        satellite: {
          vhi: g.vhi && g.vhi.class ? { class: g.vhi.class, class_label: g.vhi.label, colour: v.colour } : null,
          spi: g.rain && g.rain.class ? { class: g.rain.class, class_label: g.rain.label, colour: rr.colour } : null,
          fires: f.class ? { class: f.class, class_label: f.class_label, colour: f.colour, value_text: n7(f) != null ? n7(f) + ' fire detections in 7 days' + (f.busiest_week_5y != null ? ', at most ' + f.busiest_week_5y + ' in a week at this time in five earlier years' : '') : (f.meaning || '') } : null } };   /* the numbers the map label uses (the meaning text can lag them) */
    });
    return X.cs;
  }
  var ind = function (r, key) { return (r.indicators || []).filter(function (i) { return i.key === key; })[0] || null; };
  var fired = function (r, key) { var i = ind(r, key); return i && i.fired ? i : null; };
  var n7 = function (f) { var w = f.days_7 || {}; return w.count_own_country != null ? w.count_own_country : w.count; };   /* the seven whole days the test uses */
  var inSeason = function (r) { return r.stage_now && r.stage_now !== 'out of season'; };
  var cname = function (r) { return r.country || r.iso; };
  function harvest(r) {
    if (r._c) {
      if (r.stage_now === 'year-round') return 'harvest year-round';
      if (r.stage_now === 'harvest') return 'harvesting now' + (r._c.next_harvest ? ', ' + r._c.next_harvest : '');
      return r._c.next_harvest ? 'harvest ' + r._c.next_harvest : '';
    }
    if (r.stage_now === 'year-round') return 'harvest year-round';
    var h = ((r.season && r.season.stages) || []).filter(function (s) { return s.stage === 'harvest'; })[0];
    if (!h) return '';
    if (r.stage_now === 'harvest') return 'harvesting now, to ' + mon(h.to);
    var a = mon(h.from), b = mon(h.to);
    return 'harvest ' + (a.slice(-4) === b.slice(-4) ? a.slice(0, 3) + '-' + b : a + '-' + b);
  }
  function pct(v) { return (v * 100 >= 10 ? Math.round(v * 100) : (v * 100).toFixed(1)) + '%'; }
  /* What a smaller crop here would mean, from the country's own trade rows. Conditional, never a forecast. */
  function implication(r, what) {
    if (!inSeason(r)) return '';
    var c = ((X.D && X.D.cc) || {})[r.iso] || {}, nm = TRADE[r.crop], crop = cropName(r.crop), who = cname(r);
    var ex = (c.exports && c.exports.value) || [], im = (c.imports && c.imports.value) || [], dep = c.import_dep && c.import_dep.value;
    var lead = 'If the ' + (what || 'stress') + ' lasts to harvest: ';
    var share = r.production_share != null ? ' This box: about ' + pct(r.production_share) + ' of ' + who + "'s " + crop + ' area.' : '';
    /* Both lists are ranked (exports by Comtrade value, imports by USDA PSD tonnage): the crop counts as an export crop when
       it ranks at least as high in exports as in imports (Malaysia palm oil 1st vs 4th), else as an import crop (Morocco
       wheat 6th vs 1st, Zimbabwe maize 2nd vs 1st). Cereal import dependency is quoted for cereals only. */
    var ei = nm ? ex.indexOf(nm) : -1, ii = nm ? im.indexOf(nm) : -1, cereal = /^(wheat|corn|rice|sorghum|barley)$/.test(r.crop);
    var depT = cereal && dep != null ? ' and ' + Math.round(dep) + '% of its cereals' : '';
    if (ei >= 0 && (ii < 0 || ei <= ii)) return lead + 'less ' + crop + ' for ' + who + ' to export, which tightens supply for importers and can lift the world price.' + share;
    if (ii >= 0) return lead + who + ' already imports ' + crop + depT + ', so a smaller crop raises its import need.' + share;
    if (cereal && dep != null) return lead + 'mainly a domestic-supply loss; ' + who + ' imports ' + Math.round(dep) + '% of its cereals.' + share;
    if (nm) return lead + 'mainly a domestic-supply loss: ' + crop + ' is not among ' + who + "'s top traded staples." + share;
    return share.trim();
  }
  function ensoHref(r) {
    var o = (X.D && X.D.enso) || {};
    var hit = (o.rows_all || []).some(function (x) { return x.iso === r.iso && x.crop === r.crop && x.status === 'shown'; });
    return hit ? '?tab=ensoharvest&h=' + encodeURIComponent(r.iso + '-' + r.crop) : '';
  }
  /* Every link for the crop-country pair comes from FSCrop.links (js/fs-crop-signal.js): Country & Flows, this region's
     Early warning row, the crop's Commodities page and, where the model has the pair, the El Niño harvest lookup.
     The rail's own El Niño test (rows shown in the harvest model) decides that link; the region report is the title button. */
  function links(r, withEnso) {
    var eh = withEnso !== false && ensoHref(r), out = '';
    if (window.FSCrop && FSCrop.linksHtml) out = FSCrop.linksHtml(r.iso, r.crop, { region: r.id, skip: ['satellite'], elnino: eh || false });
    else if (typeof fsCountryLink === 'function') out = fsCountryLink(r.iso, 'Country & Flows');
    return '<div class="fsrl-a">' + out + '</div>';
  }
  /* One card per place (2026-12-22, owner: "use the side panel from early warning but better"): the same place used to come
     back once per crop. Line 1: level mark, place, level word. Then country, crops and harvest; the observed readings as two
     gauges; one plain sentence; and a closed fold with the full readings, the trade line and the links. */
  var ISO = /(\d{4})-(\d{2})-(\d{2})/g;
  /* A percentile in plain words: 0 is the lowest of the 30 years. */
  var pctWords = function (p) { p = Math.round(p); return p <= 0 ? 'lowest for this week since 1991' : p < 50 ? 'lower than in ' + (100 - p) + '% of years for this week' : 'higher than in ' + p + '% of years for this week'; };
  var human = function (t) { return String(t || '').replace(ISO, function (m, y, mo, d) { return (+d) + ' ' + MON[+mo - 1] + ' ' + y; }); };
  var plain = function (h) { return String(h || '').replace(/<em>[^<]*<\/em>\s*/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&'); };
  /* What it could do: past weak seasons of this country's crop, and its part of world exports (same row as every tab). */
  function effectLine(c) {
    var x = FSCrop.country(c.iso).filter(function (y) { return y.crop === (c.crop === 'corn' ? 'maize' : c.crop); })[0], e = x && x.effect; if (!e) return '';
    var h = e.harvest, m = h && h.linked && h.fits !== 'no' ? Math.round(h.mean_pct) : null, p = e.exports && e.exports.world_pct >= 1 ? Math.round(e.exports.world_pct) : 0;
    return [m != null ? 'Weak seasons here cost the national harvest <b>' + m + '%</b> on average' : '', p ? (m != null ? 'it ships ' : 'The country ships ') + '<b>' + p + '%</b> of world exports' + (e.exports.season ? ' (USDA forecast, ' + e.exports.season + ')' : e.exports.year ? ' (' + e.exports.year + ')' : '') : ''].filter(Boolean).join('; ') + (m != null || p ? '.' : '');
  }
  /* The facts a reader needs per place, always in this order: what the country ships, this place's part of the crop, the harvest. */
  function facts(r, c, timing, Y) {
    var x = c && FSCrop.country(c.iso).filter(function (y) { return y.crop === c.crop; })[0], w = x && x.effect && x.effect.exports, sh = r.production_share, who = cname(r);
    var row = function (k, v) { return '<dt>' + k + '</dt><dd>' + v + '</dd>'; };
    var ch = Y && window.FSEffect && FSEffect.tested ? FSEffect.tested(c) : null;
    return '<dl class="fsrl-dl">' + (Y && Y.harvest ? row('Harvest at risk', '<b>' + esc(Y.harvest) + '</b>') : '') + (ch ? row('Poor harvest', '<b>' + FSEffect.pctWord(ch.pct) + '</b> chance, usual ' + FSEffect.pctWord(ch.usual_pct)) : '') + (w && w.world_pct >= 1 ? row('Exports', esc(who) + ' <b>' + Math.round(w.world_pct) + '%</b> of world') : '') +
      (sh != null ? row('Area', '<b>' + pct(sh) + '</b> of national area') : '') + (timing && !(Y && Y.harvest) ? row('Harvest', esc(up1(timing.replace(/^harvest(ing)? /, '')))) : '') + '</dl>';
  }
  function gauge(name, val, pos, mark, col, title) {
    return '<div class="fsrl-g" title="' + esc(title) + '"><span>' + name + '</span><span class="fsrl-b"><i style="width:' + Math.max(2, Math.min(100, pos)).toFixed(0) + '%;--c:' + col + '"></i><u style="left:' + mark + '%"></u></span><b>' + esc(val) + '</b></div>';
  }
  /* A 30-day rain flag beside a season total can disagree ("extremely dry" at 104% of the season): then the class is the honest reading. */
  function gauges(c) {
    var g = (c && c.signals) || {}, v = g.vhi || {}, w = g.rain || {}, out = '';
    if (typeof v.value === 'number') out += gauge('Plant health', 'VHI ' + Math.round(v.value), v.value, 40, v.value < 26 ? '#c0501f' : v.value < 40 ? '#e0a050' : '#8a9a86', 'NOAA vegetation health, 0 to 100. The line is 40: below it plants are stressed.' + (v.as_of ? ' Week to ' + day(v.as_of) + '.' : ''));
    /* A 30-day wet spell set the level: show those 30 days, not the season total beside it. */
    var wet30 = c.score && c.score.direction === 'wet' && w.spi_30d >= 1.5 && w.normal_mm_30d > 0;
    var p = wet30 ? 100 * w.mm_30d / w.normal_mm_30d : w.pct_of_normal;
    var side = /_dry$/.test(w['class'] || '') ? -1 : /_wet$/.test(w['class'] || '') ? 1 : 0;
    if (side && (typeof p !== 'number' || (p - 100) * side < 10)) out += '<div class="fsrl-g" title="CHIRPS rain, last 30 days, against 1991-2020 (SPI).' + (w.as_of ? ' To ' + day(w.as_of) + '.' : '') + '"><span>30-day rain</span><span style="grid-column:2/-1;color:var(--t1)">' + esc(w.label) + (typeof w.spi_30d === 'number' ? ' (SPI ' + (w.spi_30d > 0 ? '+' : '') + w.spi_30d.toFixed(1) + ')' : '') + '</span></div>';
    else if (typeof p === 'number' && w['class'] && w['class'] !== 'dry_season') out += gauge('Rain / usual', Math.round(p) + '%', p / 2, 50, p <= 60 ? '#c0501f' : p < 85 ? '#e0a050' : p > 150 ? '#4aa3c7' : '#8a9a86', 'CHIRPS rain against the 1991-2020 normal, ' + (wet30 ? 'last 30 days' : w.window || 'last 30 days') + '. The line is normal (100%).' + (w.as_of ? ' To ' + day(w.as_of) + '.' : ''));
    else if (w['class'] === 'dry_season') out += '<div class="fsrl-g"><span>Rain</span><span style="grid-column:2/-1">dry season, low rain is normal</span></div>';
    return out;
  }
  /* rs: the regions of one place, worst first. chip: [colour, word] on a data layer, null on All signals. */
  function card(rs, chip, vals, impl, withEnso) {
    var r = rs[0], c = (window.FSCrop && FSCrop.region(r.id)) || r._c || null, flagged = c && ORD[c.level] != null;
    var ctry = typeof fsCountryLink === 'function' ? fsCountryLink(r.iso, cname(r)) : esc(cname(r)), W = (window.FSCrop && FSCrop.word) || {};
    var names = rs.map(function (x) { return cropName(x.crop); }).filter(function (x, i, a) { return a.indexOf(x) === i; });
    var timing = harvest(r);
    var place = String((c && c.place) || r.area).replace(/\s*\([^()]*\)\s*$/, ''), one = flagged && c.score && c.score.one_signal;
    /* One flagged place: the crop, what is wrong, the harvest it can hurt, the chance when it is tested, who sells it (js/fs-evidence.js say()). */
    var key = vals.length ? plain(vals[0]) : '', Y = !chip && flagged && window.FSEvidence ? FSEvidence.say(c) : null, why = !chip && flagged && c.driver && c.driver.say || '', fx = !chip && flagged ? plain(effectLine(c)) : '';
    var more = (why ? '<li>' + esc(why) + '</li>' : '') + (fx ? '<li>' + esc(fx) + '</li>' : '') + vals.map(function (v) { return '<li>' + human(v) + '</li>'; }).join('') + (Y ? Y.why : flagged && c.reason ? [human(c.reason)] : []).concat(Y ? Y.limits : []).map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') +
      (one ? '<li>The level rests on one kind of signal, so treat it with care.</li>' : '') + (c && c.approximate_place ? '<li>Approximate place: the crop map has no area per region for this country.</li>' : '') + [].concat(impl || []).map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('');
    var mark = !chip && flagged && window.FSWarnMap ? FSWarnMap.icon(c.level, 14) : '<i class="fsrl-sq" style="--c:' + esc(chip ? chip[0] : '#888') + '"></i>';
    var early = !chip && flagged && c.driver && c.driver.when === 'earlier' ? '<div class="fsrl-m">Readings today. The level comes from ' + esc(c.driver.stage_label || 'earlier in the season') + '.</div>' : '';
    return '<li class="fsrl-it" data-ids="' + esc(rs.map(function (x) { return x.id; }).join(' ')) + '"><div class="fsrl-t">' + mark + '<button type="button" class="fsrl-go" data-satq="' + esc(r.id) + '" title="Open the region report">' + esc(up1(names.join(', ')) + ', ' + (/^(north|south|east|west|central|upper|lower)/i.test(place) ? place.replace(/^./, function (x) { return x.toLowerCase(); }) : up1(place))) + '</button>' +
      '<span class="fsrl-lw">' + (flagged ? (chip && window.FSWarnMap ? FSWarnMap.icon(c.level, 12) + ' ' : '') + esc(W[c.level] || c.level) : '') + '</span></div><div class="fsrl-row">' +
      '<div class="fsrl-m">' + ctry + '</div>' +
      (chip ? '<div class="fsrl-l"><span><b style="font-weight:600">' + esc(up1(chip[1])) + '</b>' + (key ? ': ' + esc(human(key)) : '') + '</span></div>' : Y ? '<div class="fsrl-say">' + esc(Y.head) + '.' + (Y.more ? ' ' + esc(Y.more) : '') + (Y.witness ? ' <a href="' + esc(Y.witness.url) + '" target="_blank" rel="noopener">' + esc(Y.witness.source) + (Y.witness.date ? ', ' + day(Y.witness.date) : '') + '</a>' : '') + '</div>' : '') +
      facts(r, c, timing, Y) +
      '<details class="fsrl-why"><summary>Readings and trade</summary>' + early + gauges(c) + (more ? '<ul>' + more + '</ul>' : '') + oneEach(rs).map(function (x) { return (names.length > 1 ? '<div class="fsrl-m">' + esc(up1(cropName(x.crop))) + '</div>' : '') + links(x, withEnso); }).join('') + '</details></div></li>';
  }
  /* The first (worst) region of each crop in a card. */
  function oneEach(rs) { var seen = {}; return rs.filter(function (r) { return seen[r.crop] ? false : (seen[r.crop] = true); }); }
  function perCrop(rs, what) { return oneEach(rs).map(function (r) { return implication(r, what); }).filter(Boolean); }
  function item(r, chip, vals, impl, withEnso) { return card([r], chip, vals, impl, withEnso); }
  /* Regions of the same place (and, on a data layer, the same reading) become one card, in the order of their worst region. */
  function byPlace(rows, keyOf) {
    var g = {}, out = [];
    rows.forEach(function (r) { var k = r.iso + '|' + (r._c ? r._c.lat + ',' + r._c.lon : r.area) + '|' + (keyOf ? keyOf(r) : ''); if (!g[k]) out.push(g[k] = []); g[k].push(r); });
    return out;
  }
  var tag = function (t) { return '<em>' + esc(t) + ':</em> '; };
  function list(items, left) {
    var li = function (a) { return '<ol class="fsrl-list">' + a.join('') + '</ol>'; };
    return (items.length ? li(X.all ? items : items.slice(0, CAP)) : '') +
      (items.length > CAP ? '<button type="button" class="fsrl-all" data-fsrl-all aria-expanded="' + !!X.all + '">' + (X.all ? 'Show the worst ' + CAP + ' only' : 'Show all ' + items.length + ' places') + '</button>' : '') +
      (left ? '<p class="fsrl-more">' + left + '.</p>' : '');
  }
  function rank(a, b) { return (b.production_share || 0) - (a.production_share || 0); }

  /* ---------- per layer ----------
     2026-12-21 (owner: "fix logic of all"): Vegetation, Rain, Heat, Soil and Fires list exactly the flagged growing regions the
     map draws, in the map's label order (FSSatDots.ranked(key)): one ranking, and the rail count equals the map legend count.
     The chip colour is the box colour. Until the map layer has loaded, the rail says so instead of counting on its own. */
  var ranked = function (key) { return window.FSSatDots && FSSatDots.ranked ? FSSatDots.ranked(key) : null; };
  var pending = function (key, sub) { return { basis: '', sub: sub, lede: 'Reading the ' + esc(layerName(key).toLowerCase()) + ' layer…', body: '', src: '' }; };
  /* 2026-12-21 review: a map feed that failed gives FSSatDots.ranked() an empty list with stat.failed, so the rail says which
     feed is missing instead of "Reading..." forever. */
  var missing = function (key, sub, bad) { return { basis: '', sub: sub, lede: 'The ' + esc(layerName(key).toLowerCase()) + ' layer did not load: ' + esc(bad.join(', ')) + ' feed missing.', body: '', src: '' }; };
  var failed = function (rk) { return rk && rk.stat && rk.stat.failed && rk.stat.failed.length ? rk.stat.failed : null; };
  function mapItems(rk, vals, what, withEnso) {
    var byId = {}; cs().forEach(function (r) { byId[r.id] = r; });
    var F0 = {}; rk.list.forEach(function (f) { F0[f.id] = f; });
    return byPlace(rk.list.map(function (f) { return byId[f.id]; }).filter(Boolean), function (r) { return F0[r.id].word; }).map(function (rs) { var r = rs[0], f = F0[r.id]; return card(rs, [f.col, f.word], vals(r, f), what ? perCrop(rs, what(f)) : '', withEnso); });
  }
  function vegLayer() {
    var D = X.D, sub = 'NOAA VHI, week to ' + day((D.veg || {}).data_date), rk = ranked('ndvi'); if (!rk) return pending('ndvi', sub); if (failed(rk)) return missing('ndvi', sub, failed(rk));
    var st = rk.stat || {}, items = mapItems(rk, function (r) {
      var v = ((D.veg || {}).regions || {})[r.id] || {}, vals = [];
      if (v.vhi != null) vals.push(tag('NOAA VHI') + 'VHI ' + Math.round(v.vhi) + (v.vhi_pct_1991_2020 != null ? ', ' + pctWords(v.vhi_pct_1991_2020) : '') + (v.change_4w != null ? ', ' + (v.change_4w > 0 ? '+' : '') + Math.round(v.change_4w) + ' in 4 weeks' : ''));
      return vals;
    }, function () { return 'stress'; });
    return { basis: 'Observed', sub: sub,
      lede: rk.list.length ? '<b>' + rk.list.length + '</b> of ' + st.read + ' crops in the field have unusually weak plants.' + (st.better ? ' ' + st.better + ' are clearly better than normal.' : '') + (st.off ? ' ' + st.off + ' more are out of season and not judged.' : '')
        : 'No crop in the field is unusually weak this week (' + st.read + ' read).',
      body: list(items),
      src: 'Ranked as the map labels: VHI class (drought first), then the crop-signal level, then share of the national crop. NOAA STAR Vegetation Health on cropland, observed, ' + st.total + ' growing regions. The map colours are VIIRS NDVI, a separate greenness reading.' };
  }
  function heatLayer() {
    var rk = ranked('lst'), st = (rk && rk.stat) || {}, sub = 'NOAA CPC, 30 days' + (st.last ? ' to ' + day(st.last) : ''); if (!rk) return pending('lst', sub); if (failed(rk)) return missing('lst', sub, failed(rk));
    var items = mapItems(rk, function (r, f) { return [tag('NOAA CPC, 30 days') + esc(f.val)]; }, function (f) { return f.kind === 'cold' ? 'frost' : 'heat'; });
    return { basis: 'Observed', sub: sub,
      lede: (st.hot ? '<b>' + st.hot + '</b> of ' + st.read + ' crops in a stage that heat can harm had more hot days than usual.' : 'None of the ' + st.read + ' crops in a stage that heat can harm had more hot days than usual.') + (st.cold ? ' <b>' + st.cold + '</b> had frost.' : ''),
      body: list(items),
      src: 'Days past the published limit of each crop in the last 30, against the usual number for these weeks. NOAA CPC daily temperature from weather stations, 0.5 degree, observed. The map colours are MODIS land surface temperature: the ground, not the air.' };
  }
  function soilLayer() {
    var rk = ranked('soil'), st = (rk && rk.stat) || {}, sub = 'NOAA CPC soil water' + (st.date ? ', ' + day(st.date) : ''); if (!rk) return pending('soil', sub); if (failed(rk)) return missing('soil', sub, failed(rk));
    var items = mapItems(rk, function (r, f) { var w = fired(r, 'fc_dry') || fired(r, 'fc_wet'); return [tag('NOAA CPC, top 1.6 m') + esc(f.val)].concat(w ? [tag('Next 46 days, modelled') + esc(w.value_text)] : []); }, function () { return 'dry soil'; });
    return { basis: 'Modelled', sub: sub,
      lede: (st.flagged ? '<b>' + st.flagged + '</b> of ' + st.read + ' crops in the field stand in unusually dry soil' + (st.driest ? ', <b>' + st.driest + '</b> of them the driest since ' + st.since : '') + '.' : 'No crop in the field stands in unusually dry soil (' + st.read + ' read).') + (st.wet ? ' ' + st.wet + ' stand in very wet soil.' : ''),
      body: list(items),
      src: 'NOAA CPC daily soil moisture, 0.5 degree: a water balance of the top 1.6 m from measured rain and temperature, modelled. Usual is the same time of year since ' + st.since + '. The map picture is NASA SMAP L4, another model.' };
  }
  function rainLayer() {
    var D = X.D, sub = 'CHIRPS 30 days to ' + day((D.rain || {}).data_date), rk = ranked('rain'); if (!rk) return pending('rain', sub); if (failed(rk)) return missing('rain', sub, failed(rk));
    var st = rk.stat || {}, items = mapItems(rk, function (r) {
      var x = ((D.rain || {}).regions || {})[r.id] || {}, d = x.d30 || {}, vals = [];
      if (d.mm != null) vals.push(tag('CHIRPS, 30 days') + Math.round(d.mm) + ' mm vs ' + Math.round(d.normal_mm) + ' normal' + (x.spi_30d != null ? ', SPI ' + (x.spi_30d > 0 ? '+' : '') + x.spi_30d.toFixed(1) : ''));
      if (x.season_pct_of_normal != null) vals.push(tag('Season so far') + x.season_pct_of_normal + '% of normal');
      var fd = fired(r, 'fc_dry'), fw = fired(r, 'fc_wet'); if (fd || fw) vals.push(tag('Next 46 days, modelled') + esc((fd || fw).value_text));
      return vals;
    }, function (f) { return f.kind === 'dry' ? 'dry spell' : 'wet spell'; });
    return { basis: 'Observed', sub: sub,
      lede: (st.dry ? '<b>' + st.dry + '</b> of ' + st.read + ' regions with a crop in the field were dry over the last 30 days.' : 'No region with a crop in the field was dry over the last 30 days (' + st.read + ' read).') +
        (st.wet ? ' ' + st.wet + ' were very or extremely wet; ' + (st.tooWet ? '<b>' + st.tooWet + '</b> of these ' + (st.tooWet === 1 ? 'is' : 'are') + ' too wet for the crop now.' : 'none is too wet for its crop now.') : ''),
      body: list(items),
      src: 'CHIRPS v3 satellite and gauge rain against its 1991-2020 normal, observed; WMO SPI classes, the same as Early warning. Ranked as the map labels: class, then crop-signal level, then share of the national crop. The map is GPM IMERG daily rain rate, a different product.' };
  }
  function seaLayer() {
    var e = X.enso.data || {}, w = e.weekly_nino34 || {}, l = e.latest || {};
    /* The regions whose level counts El Niño in, the same sum as the level itself (26 Dec 2026). */
    var hit = cs().filter(function (r) { return r._c.level_by_nino && ORD[r._c.level] != null; }).sort(function (x, y) { return ORD[x._c.level] - ORD[y._c.level] || (typeof window.fsRankFlagged === 'function' ? window.fsRankFlagged(x._c, y._c) : rank(x, y)); });
    var wk = ((e.weekly_regions || {}).rows || []), lastW = wk[wk.length - 1] || {}, dW = function (t) { var m = /^(\d{2})([A-Z]{3})(\d{4})$/.exec(t || ''); return m ? (+m[1]) + ' ' + m[2].charAt(0) + m[2].slice(1).toLowerCase() : 'n/a'; };
    var sg = function (v, d) { return (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(d); };
    var ser = wk.map(function (q) { return q.nino34; }).filter(function (v) { return typeof v === 'number'; });
    var pts = function () { var hi = Math.max.apply(null, ser.concat([1])), lo = Math.min.apply(null, ser.concat([0])); return { y: function (v) { return (44 - (v - lo) / (hi - lo) * 40).toFixed(1); }, p: ser.map(function (v, i) { return (2 + i * 122 / (ser.length - 1)).toFixed(1) + ',' + (44 - (v - lo) / (hi - lo) * 40).toFixed(1); }).join(' ') }; };
    var line = ser.length > 3 ? (function () { var q = pts(); return '<svg width="100%" viewBox="0 0 128 58" style="max-height:96px" role="img" aria-label="Niño 3.4 over the last ' + ser.length + ' weeks, from ' + sg(ser[0], 1) + ' to ' + sg(ser[ser.length - 1], 1) + ' degrees"><line x1="0" x2="126" y1="' + q.y(0.5) + '" y2="' + q.y(0.5) + '" stroke="#80848b" stroke-dasharray="2 3"/><polyline points="' + q.p + '" fill="none" stroke="#ff8a66" stroke-width="2" stroke-linejoin="round"/><text x="0" y="56" font-size="9" fill="#9aa3ad">' + dW(wk[0].date) + '</text><text x="126" y="56" font-size="9" fill="#9aa3ad" text-anchor="end">' + dW(lastW.date) + '</text></svg>'; })() : '';
    var bars = [['nino4', 'Niño 4', 'west'], ['nino34', 'Niño 3.4', 'centre'], ['nino3', 'Niño 3', 'east'], ['nino12', 'Niño 1+2', 'Peru coast']], mx = Math.max.apply(null, bars.map(function (b) { return Math.abs(lastW[b[0]] || 0); }).concat([2]));
    var head = (w.anom != null ? '<div class="fsrl-sea"><div><b>' + sg(w.anom, 1) + ' °C</b><span>Niño 3.4, week of ' + dW(w.date) + '</span></div>' + line + '</div>' : '') +
      (l.anom != null ? '<p class="fsrl-more" style="font-size:12px;color:var(--t2)">' + esc(String(l.band || '').replace(/Nino/, 'Niño')) + ': the three-month index (ONI) is ' + sg(l.anom, 1) + ' °C for ' + esc(l.season + ' ' + l.year) + '. Dashed line: +0.5, where El Niño starts.</p>' : '') +
      '<div class="fsrl-hd">Across the Pacific, west to east</div>' + bars.map(function (b) { var v = lastW[b[0]]; return typeof v !== 'number' ? '' : '<div class="fsrl-nb"><span>' + b[1] + '</span><span class="fsrl-b"><i style="width:' + (Math.abs(v) / mx * 100).toFixed(0) + '%;--c:' + (v > 0.5 ? '#ff8a66' : v < -0.5 ? '#6aa8f0' : '#8a8f97') + '"></i></span><b>' + sg(v, 1) + '</b></div>'; }).join('');
    var items = byPlace(hit).map(function (rs) { return card(rs, null, [], perCrop(rs, 'stress')); });
    var regs = (((X.D && X.D.enso) || {}).regions || []).filter(function (g) { return g.confidence === 'high' && g.rain; });
    var regHtml = regs.length ? '<div class="fsrl-hd">Where El Niño usually bites (published, high confidence)</div><ul class="fsr-ul">' + regs.map(function (g) { return '<li>' + esc(g.label) + ': ' + esc(g.rain) + ' (' + esc(String(g.damage_season || '').replace(/\u2013/g, '-')) + ')</li>'; }).join('') + '</ul>' : '';
    return { basis: 'Observed', sub: 'NOAA CPC, ONI ' + esc((l.season || '') + ' ' + (l.year || '')),
      lede: (w.nino12_anom > w.anom ? 'The warmest water sits off Peru, so the coast there is hit first. ' : '') + (hit.length ? '<b>' + hit.length + '</b> flagged harvests have El Niño counted into their chance.' : 'No flagged harvest has El Niño counted into its chance.'),
      pre: head, body: '<div class="fsrl-hd">Flagged harvests with El Niño counted in</div>' + list(items) + regHtml + '<p class="fsrl-more"><a href="/?tab=elnino&amp;sub=ensoharvest" data-tabgo="ensoharvest" style="color:var(--accent)">All harvests in El Niño Harvests</a></p>',
      src: 'Niño 3.4 weekly and ONI: NOAA CPC, observed. Chance of a poor harvest: FoodShield rule, which counts El Niño only where past El Niño harvests in that part of the world were clearly worse. Regions: published ENSO literature.' };
  }
  function fireTiming(r) {
    var s = r.stage_now;
    if (s === 'harvest') return 'Harvest now: fits farmers burning crop residue.';
    if (s === 'planting') return 'Planting now: fits fields cleared by fire before sowing.';
    if (s === 'out of season') return 'After harvest: fits stubble burning.';
    if (s === 'year-round') return 'Harvested most of the year: residue burning and land clearing both fit.';
    return 'Crop in the field: fire here is more likely wildfire or burning that got away.';
  }
  function fireLayer() {
    var D = X.D, sub = 'NASA FIRMS, 7 days to ' + day((D.fires || {}).data_date), rk = ranked('fires'); if (!rk) return pending('fires', sub); if (failed(rk)) return missing('fires', sub, failed(rk));
    var fr = (D.fires || {}).regions || {}, judged = rk.list.filter(function (x) { return (fr[x.id] || {}).crop_risk; }), risk = judged.length ? judged.filter(function (x) { return fr[x.id].crop_risk.at_risk; }).length : null;
    var st = rk.stat || {}, items = mapItems(rk, function (r) { var f = (r.satellite || {}).fires || {}; return [tag('NASA FIRMS, 7 days') + esc(f.value_text || ''), tag('Timing') + esc(fireTiming(r))]; }, null, false);
    return { basis: 'Observed', sub: sub,
      lede: (rk.list.length ? '<b>' + rk.list.length + '</b> of ' + st.read + ' growing regions checked have unusual fires.' : 'No growing region has unusual fires (' + st.read + ' checked).') + (rk.list.length && risk != null ? ' In <b>' + risk + '</b> of them the crop can burn: trees, or grain that is dry or being cut.' : ''),
      body: list(items),
      src: 'NASA FIRMS VIIRS hot spots, observed, counted in the 2° box. FIRMS does not say what burned: the timing line reads the crop calendar, an inference.' };
  }
  /* What a mark needs, and how often a poor harvest followed one (ladder_record.signs and sat_soil.record: harvests of 1995-2024, one month before). */
  var NEEDS = { ndvi: 'plants are weaker than in 4 of 5 years for this week, and under VHI 40.', lst: 'there were more days past the crop\'s own heat or frost limit than usual, in a stage that this can harm.',
    rain: 'the last 30 days were about as dry as 1 year in 6, or drier.', soil: 'the soil holds less water than in 9 of 10 years at this time, and at least 5% less than usual.',
    fires: 'there are more fires in 7 days than last year, and than in the busiest week of five earlier years.', flood: 'at least 2% of the cropland the satellite could see is under water, and twice the most of the same weeks in earlier years where those are on file.' };
  var SIGN = { ndvi: 'plants in the weakest fifth', lst: 'three far hotter months than usual', rain: 'a dry month', soil: 'soil this dry' };
  function trigger(key) {
    if (!NEEDS[key]) return '';
    var rec = key === 'soil' ? ((ranked('soil') || {}).stat || {}).record : (((X.crop || {}).ladder_record || {}).signs || {})[key], q = (rec || []).map(function (e) { return { on: e.on || e.dry, usual: e.usual_pct, y: e.years }; }).filter(function (e) { return e.on; });
    var span = function (f) { var v = q.map(f).sort(function (a, b) { return a - b; }); return v[0] === v[v.length - 1] ? v[0] : v[0] + '-' + v[v.length - 1]; };
    var past = q.length ? 'After ' + SIGN[key] + ' a month before harvest, <b>' + span(function (e) { return e.on.poor_pct; }) + ' of 100</b> harvests were poor. Usual is ' + span(function (e) { return e.usual; }) + ' (annual crops, ' + q[0].y[0] + '-' + q[q.length - 1].y[1] + ').' + (key === 'rain' ? ' On its own it is a weak sign.' : key === 'lst' ? ' The day count itself is not tested.' : '')
      : key === 'flood' ? 'After a large flood <b>13 of 100</b> national harvests were poor, and 15 is usual. So a flood mark means local damage, not a poor harvest.'
      : key === 'fires' ? 'In years with record fire counts <b>17 of 100</b> harvests were poor. Usual is 14: too close to call. The marks show where it burns, not how the harvest will be.' : '';
    return '<dl class="fsrl-tr"><dt>Marked when</dt><dd>' + NEEDS[key] + '</dd>' + (past ? '<dt>What followed</dt><dd>' + past + '</dd>' : '') + '</dl>';
  }
  /* River flow against the usual for the month, as on the map (FSSat.gaugePct). */
  var flowPct = function (g) { return g && typeof g.pct_of_usual === 'number' ? g.pct_of_usual - 100 : null; };
  function riverRow(iso, g) {
    var a = flowPct(g), col = window.FSSat && FSSat.gaugeCol ? FSSat.gaugeCol(a) : '#999';
    var sp = window.FSSat && FSSat.spark ? FSSat.spark(g.series || [], 64, 20, col) : '';
    return '<button type="button" class="fsrl-rv" data-fsriver="' + esc(iso) + '" aria-label="' + esc(g.river + ': ' + (a > 0 ? '+' : '') + Math.round(a) + '% against the usual flow for this month. Fly to the river.') + '"><span class="fsrl-rn">' + esc(g.river) +
      '<small>' + esc(Math.round(g.discharge_7d_m3s).toLocaleString('en-GB')) + ' m³/s</small></span>' + sp + '<span class="fsrl-rp" style="color:' + col + '">' + (a > 0 ? '+' : '') + Math.round(a) + '%</span></button>';
  }
  function floodLayer() {
    var g = (X.flood && X.flood.data) || {}, okG = window.FSSat && FSSat.gaugeOk ? FSSat.gaugeOk : function () { return true; }, ks = Object.keys(g).filter(function (k) { return flowPct(g[k]) != null && okG(g[k]); });
    var high = ks.filter(function (k) { return g[k].flood_flag; }).sort(function (a, b) { return flowPct(g[b]) - flowPct(g[a]); });
    var al = (X.D.gdacs || []).filter(function (e) { return e.event_type === 'FL'; }), rk = ranked('flood'), st = (rk && rk.stat) || {}, on = rk && !failed(rk) && st.ready, its = on ? mapItems(rk, function (r, f) { return f.val ? [tag('NASA VIIRS') + esc(f.val)] : []; }, function () { return 'flooding'; }, false) : [];
    var body = (its.length ? list(its) : '') +
      (al.length ? '<div class="fsrl-hd">Flood alerts by the UN and EU (GDACS)</div><ul class="fsr-ul">' + al.map(function (e) { return '<li><a href="' + esc(/^https:/.test(e.url || '') ? e.url : '#') + '" target="_blank" rel="noopener" style="color:var(--accent)">' + esc(e.title) + '</a> <span class="fsr-s">' + esc(e.alert_level) + ', since ' + esc(day(e.from_date)) + '</span></li>'; }).join('') + '</ul>' : '') +
      (high.length ? '<div class="fsrl-hd">Rivers at a flow seen once in five years (modelled)</div>' + high.map(function (k) { return riverRow(k, g[k]); }).join('') : '');
    var W = (X.fhot && X.fhot.data) || {}, wl = W.largest_waters || [];
    if (wl.length) body += '<div class="fsrl-hd">Largest waters above the normal shoreline, marsh included</div><ul class="fsrl-wl">' + wl.slice(0, 6).map(function (w, i) { return '<li><button type="button" data-fswater="' + i + '">' + (w.near ? '<b>' + esc(w.near) + '</b> ' + esc(w.country) + (w.km > 50 ? '<small>' + Math.round(w.km / 10) * 10 + ' km ' + (w.dir ? esc(w.dir) + ' of it' : 'away') + '</small>' : '') : '<b>' + Math.abs(w.lat).toFixed(1) + (w.lat < 0 ? '°S ' : '°N ') + Math.abs(w.lon).toFixed(1) + (w.lon < 0 ? '°W' : '°E') + '</b>') + '</button></li>'; }).join('') + '</ul>';
    var quiet = [al.length ? '' : X.D.fail && X.D.fail.gdacs ? 'The GDACS alert feed is unavailable.' : 'GDACS has no orange or red flood alert.', high.length ? '' : ks.length ? 'None of ' + ks.length + ' modelled river points is in flood.' : 'The river feed is unavailable.'].filter(Boolean).join(' ');
    return { basis: '', sub: on ? 'Satellite pictures, ' + st.span : '',
      lede: !on ? 'The flood check of cropland runs with the next data refresh.' : (st.flagged ? '<b>' + st.flagged + '</b> growing region' + (st.flagged === 1 ? ' has' : 's have') + ' flooded cropland.' : '<b>No growing region has flooded cropland</b> among the ' + st.seen.toLocaleString('en-GB') + ' the satellite could see.') + (st.nc ? ' ' + st.nc + ' of these ' + (st.nc === 1 ? 'has' : 'have') + ' water on the fields, but no earlier years to compare with.' : '') + (st.hid ? ' Cloud hid the land in ' + st.hid.toLocaleString('en-GB') + ' others, so a flood there would be missed.' : '') + (st.unread ? ' ' + st.unread.toLocaleString('en-GB') + ' were not judged, most of them in the snow season.' : ''),
      body: body + (quiet ? '<p class="fsrl-more">' + quiet + '</p>' : ''),
      src: 'Flood water: NASA VIIRS, observed. Cropland: NASA MODIS land map, 2024. Rivers: GloFAS model via Open-Meteo. Alerts: GDACS (UN and EU).' };
  }
  /* All signals: the flagged growing regions (crop_signals levels), worst level first, then the larger share of the
     national crop. The layer picker is the left panel, so this rail no longer lists the layers. */
  function pass(c) { return (!F.lv || c.level === F.lv) && (!F.crop || c.crop === F.crop) && (!F.zone || zoneOf(c.iso) === F.zone); }
  function overview() {
    var all = cs(), W = (window.FSCrop && FSCrop.word) || {};
    var hit = all.filter(function (r) { return ORD[r._c.level] != null; }).sort(function (a, b) { return ORD[a._c.level] - ORD[b._c.level] || (typeof window.fsRankFlagged === 'function' ? window.fsRankFlagged(a._c, b._c) : rank(a, b)); });   /* worst level first, as on Early warning; inside a level the shared ranking */
    var n = { alert: 0, warning: 0, monitor: 0, watch: 0 }, crops = {}, zones = {};
    hit.forEach(function (r) { n[r._c.level]++; crops[r._c.crop] = (crops[r._c.crop] || 0) + 1; var z = zoneOf(r.iso); zones[z] = (zones[z] || 0) + 1; });
    var fh = typeof window.fsFlaggedHarvests === 'function' ? window.fsFlaggedHarvests(X.crop) : null, shown = hit.filter(function (r) { return pass(r._c); });
    var opt = function (o, cur, t) { return '<option value="">' + t + '</option>' + Object.keys(o).sort().map(function (k) { return '<option value="' + esc(k) + '"' + (k === cur ? ' selected' : '') + '>' + esc(up1(k.replace(/_/g, ' '))) + ' (' + o[k] + ')</option>'; }).join(''); };
    /* 2026-12-25 (owner, on the count tiles: "still dont like the design of these overlay buttons"): the levels are a list like the other
       two filters. The counts already stand in the bar above the map. */
    var tools = hit.length ? '<div class="fsrl-f"><select class="fs-select" data-fsrl-f="lv" aria-label="Level"><option value="">All levels (' + hit.length + ')</option>' + Object.keys(n).map(function (k) { return '<option value="' + k + '"' + (k === F.lv ? ' selected' : '') + '>' + esc(W[k] || up1(k)) + ' (' + n[k] + ')</option>'; }).join('') + '</select><select class="fs-select" data-fsrl-f="crop" aria-label="Crop">' + opt(crops, F.crop, 'All crops') + '</select><select class="fs-select" data-fsrl-f="zone" aria-label="Part of the world">' + opt(zones, F.zone, 'Whole world') + '</select></div>' : '';
    var items = byPlace(shown).map(function (rs) { return card(rs, null, [], perCrop(rs, 'stress')); });
    return { title: 'Harvests in trouble now', basis: '', sub: 'As of ' + (fh ? fh.asOf : asOfLine()),
      lede: hit.length ? 'Worst level first, then most world exports at risk.' : 'No growing region is flagged (' + all.length + ' tracked).',
      body: tools + (F.lv || F.crop || F.zone ? '<p class="fsrl-more">' + shown.length + ' of ' + hit.length + ' flagged regions match, here and on the map. <button type="button" class="fsrl-clr" data-fsrl-clear>Clear</button></p>' : '') + list(items) +
        '<p class="fsrl-more"><a href="/?tab=warning" data-tabgo="warning" style="color:var(--accent)">Every crop and the written rules</a></p>',
      src: 'Levels: FoodShield rules over observed NOAA VHI, CHIRPS rain and ERA5; forecasts are shown beside them and never set a level. Ranked by level, then the number of signals agreeing, then share of the national crop area.' };
  }
  var BUILD = { ndvi: vegLayer, lst: heatLayer, soil: soilLayer, rain: rainLayer, sst: seaLayer, fires: fireLayer, flood: floodLayer };

  /* ---------- render ---------- */
  function railEl() {
    var rail = document.getElementById('global-rail'); if (!rail) return null;
    var el = document.getElementById('sat-rail');
    if (!el) { el = document.createElement('section'); el.id = 'sat-rail'; el.setAttribute('aria-label', 'What the satellite says now'); el.hidden = true; var fl = document.getElementById('map-flow-legend'); rail.insertBefore(el, fl ? fl.nextSibling : rail.firstChild); }
    return el;
  }
  function layerName(key) { var o = window.FSSat && FSSat.overlays && FSSat.overlays[key]; return o ? o.name : 'All layers'; }
  /* "21 Dec 2026 (readings to 16 Dec)": the file's as-of date, then the newest region reading, as the map key and Now chip say it. */
  function asOfLine() {
    var c = X.crop || {}, fh = typeof window.fsFlaggedHarvests === 'function' ? window.fsFlaggedHarvests(c) : null, rd = '';
    (c.regions || []).forEach(function (r) { if (r.as_of && r.as_of > rd) rd = r.as_of; });
    var full = function (s) { var d = new Date(String(s || '').slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? '' : d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
    return (fh ? fh.asOf : full(c.as_of_date)) + (rd ? ' (readings to ' + day(rd) + ')' : '');
  }
  function render() {
    var el = railEl(), on = window.FSSat && FSSat.mode === 'satellite', rail = document.getElementById('global-rail');
    if (rail) rail.classList.toggle('fs-sat-rail', !!on);
    if (!el) return;
    el.hidden = !on; if (!on) return;
    if (!X.D) { el.innerHTML = '<div class="fsrl-card"><h2 class="fsrl-h2">What the satellite says now</h2><p class="fsrl-lede">Reading the crop-region files…</p></div>'; return; }
    var key = FSSat.overlay, r;
    try { r = (BUILD[key] || overview)(); } catch (e) { r = { basis: '', sub: '', lede: 'This reading could not be built from the published files (' + esc(e.message) + ').', body: '', src: '' }; }
    el.innerHTML = '<div class="fsrl-card"><h2 class="fsrl-h2">' + (r.title || esc(layerName(key)) + ' now') + '</h2><div class="fsrl-h"><div class="fsrl-sub">' + r.sub + '</div>' +
      (r.basis ? '<span class="fssat-basis is-' + r.basis.toLowerCase() + '">' + r.basis + '</span>' : '') + '</div>' + (r.pre || '') + (key && key !== 'sst' && FSSat.behind > 10 ? '<p class="fsrl-more">The picture is older. These are the newest readings, not those of its date.</p>' : '') +
      '<p class="fsrl-lede">' + r.lede + '</p>' + trigger(key) + r.body + '<details class="fsrl-srcd"><summary>Sources and basis</summary><p class="fsrl-src">' + esc(r.src) + ' Trade lines: Comtrade 2024 exports, USDA PSD imports, FAOSTAT 2024 cereal import dependency; crop signals as of ' + esc(asOfLine()) + '.</p></details></div>';
  }
  function sync() { render(); if (window.FSSat && FSSat.mode === 'satellite') load().then(function () { render(); if (FSSat.renderPanel) FSSat.renderPanel(); }, function () {}); }
  document.addEventListener('fssat:mode', sync);
  document.addEventListener('fssat:layer', function () { X.all = false; sync(); });
  document.addEventListener('fssat:date', function () { if (X.D && window.FSSat && FSSat.mode === 'satellite') render(); });
  /* The map layer's ranked list arrives after the rail's own files: render again so the rail lists exactly what the map draws. */
  document.addEventListener('fssat:dots', function () { if (X.D && window.FSSat && FSSat.mode === 'satellite') render(); });
  /* Filters act on the side panel and on the map marks together. */
  function refilter(focus) { X.all = false; if (window.FSSatDots && FSSatDots.filter) FSSatDots.filter(F.lv || F.crop || F.zone ? pass : null); render(); var e = focus && document.querySelector('#sat-rail ' + focus); if (e) e.focus(); }
  document.addEventListener('change', function (ev) { var k = ev.target.getAttribute && ev.target.getAttribute('data-fsrl-f'); if (k) { F[k] = ev.target.value; refilter('[data-fsrl-f="' + k + '"]'); } });
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('#sat-rail [data-fsrl-clear],#sat-rail [data-fsrl-all]'); if (!b) return;
    if (b.hasAttribute('data-fsrl-all')) { X.all = !X.all; render(); var a = document.querySelector('#sat-rail .fsrl-all'); if (a) a.focus({ preventScroll: true }); return; }
    if (b.hasAttribute('data-fsrl-clear')) { F.lv = F.crop = F.zone = ''; refilter('[data-fsrl-f="lv"]'); }
  });
  /* The row under the pointer or the keyboard is ringed on the map. */
  function ring(ev) { var it = ev.target.closest && ev.target.closest('#sat-rail .fsrl-it'), id = it ? (it.getAttribute('data-ids') || '').split(' ')[0] : ''; if (id !== X.ring) { X.ring = id; if (window.FSSatDots && FSSatDots.point) FSSatDots.point(id); } }
  document.addEventListener('mouseover', ring); document.addEventListener('focusin', ring);
  document.addEventListener('click', function (ev) {
    var wb = ev.target.closest && ev.target.closest('[data-fswater]');
    if (wb) { var w = (((X.fhot || {}).data || {}).largest_waters || [])[wb.getAttribute('data-fswater')], wm = window.Globe && Globe.state && Globe.state.map; if (w && wm) { var wc = document.getElementById('map-canvas'); if (wc && wc.getBoundingClientRect().top < 0) wc.scrollIntoView({ block: 'start' }); wm.flyTo([w.lat, w.lon], 8, { duration: .8 }); } return; }
    var t = ev.target.closest && ev.target.closest('[data-fsriver]'); if (!t) return;
    var g = ((X.flood && X.flood.data) || {})[t.getAttribute('data-fsriver')], m = window.Globe && Globe.state && Globe.state.map;
    if (g && m && isFinite(g.lat)) { var cv = document.getElementById('map-canvas'); if (cv && cv.getBoundingClientRect().top < 0) cv.scrollIntoView({ block: 'start' }); m.flyTo([g.lat, g.lon], 7, { duration: 0.8 }); }
  });

  /* ---------- "What this means" ---------- */
  /* One lede (what the colours mean for crops) and up to three bullets: now in numbers, what to watch next. */
  function means(key) {
    var D = X.D, L = { lede: '', now: '', next: '' };
    var tx = {
      ndvi: ['Brown marks are crops in the field that are weaker than in 4 of 5 years for this week. In the picture, green is live plants and tan is bare or cut fields.',
             'Plant health is a NOAA score from 0 to 100 (VHI) that mixes how green the plants are with how hot the ground is. Under 40 is stress. It cannot tell crops from weeds or bare soil early in the season.'],
      lst: ['A red or orange mark is a crop with more days past its own heat limit than usual. Blue is frost. In the picture, lighter red is hotter ground, not hotter air.',
            'Ground above about 40 °C while a crop flowers can cut the yield.'],
      soil: ['Brown marks are crops in the field with far less soil water than usual for the time of year, blue rings far more. The picture shows how wet the soil is, not whether that is unusual: a desert is always brown.',
             'Dry soil at flowering cuts the yield. Wet soil at harvest keeps machines off the field.'],
      rain: ['Brown: much less rain than usual in the last 30 days. Blue: much more. The picture under the marks shows one day only.',
             'Dry weather delays sowing. Rain at harvest spoils grain.'],
      sst: ['Red sea is warmer than normal, blue is cooler. A warm band along the equator in the Pacific is El Niño.',
            'El Niño often dries out southern Africa, Australia and Southeast Asia, and brings rain to southeast South America.'],
      fires: ['A flame marks a growing region with more fires than last year and than in the busiest week at this time of the last five years. Red specks are hot spots seen from space.',
              'Fires around harvest are mostly farmers burning stubble. Fires in standing crops point to wildfire.'],
      flood: ['A blue mark is a growing region where cropland itself stands in water. Blue in the picture is any flood water of the last three days, also in marshes, rivers and reservoirs.',
              'Water on a standing crop for more than a few days kills it. Rice is the exception. Cut roads can keep a harvest from market.'] };
    var t = tx[key] || ['Each mark is one growing region with a flag. White marks appear when News and conflict is on; they never change a crop level.', 'The list beside the map starts with the harvests the world buys most from.'];
    L.lede = t[0];
    /* 2026-12-21: no 'Now' line here; the rail says it, and the panel and the rail must not repeat each other. */
    L.next = t[1];

    return L;
  }
  window.FSSatRail = { gauges: gauges, zoneOf: zoneOf, means: means, render: render, ready: function () { return !!X.D; } };
  /* A page opened on ?mode=satellite may switch mode before this file runs. */
  function boot() { if (window.FSSat && FSSat.mode === 'satellite') sync(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
