/* FoodShield - Satellite mode right rail: "What the satellite says now" (2026-12-15).
   Owner: "the todays read side should go and should be a better one for vegetation etc" and "a button of 'what this means'
   under like vegetation so people can understand it". In Satellite mode the Explore rail's Today's read, Most vulnerable,
   Risk distribution and Least exposed cards fold away and this rail reads the active layer: which covered crop regions
   it flags, the crop, the stage and harvest timing, and what a loss would mean for that country's trade. Risk score and
   Early warning keep the normal rail.
   2026-12-21: the counts and ranked lists for vegetation, heat, rain and fires run over the 641 crop_signals growing regions
   (FSCrop), joined by region id to sat_vegetation / sat_rain / sat_fires. early_warning.json (56 rows) only supplies detail
   (forecast and soil indicators), never a count.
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
  var CROP = { corn: 'maize', soybeans: 'soybeans', palm_oil: 'palm oil', sugarcane: 'sugarcane', groundnuts: 'groundnuts' };
  var cropName = function (c) { return CROP[c] || String(c || '').replace(/_/g, ' '); };
  /* Crop key -> the names countries.json uses in its imports (USDA PSD) and exports (Comtrade) lists. */
  var TRADE = { corn: 'Maize', soybeans: 'Soybeans', wheat: 'Wheat', rice: 'Rice', palm_oil: 'Palm oil', sugarcane: 'Sugar', cocoa: 'Cocoa', coffee: 'Coffee', sorghum: 'Sorghum', barley: 'Barley' };
  var X = { p: null, D: null, enso: null, flood: null, fail: {} };
  var CAP = 10;   /* 2026-12-21 court map spec: a ranked top 10 per layer, in this rail only */

  var CSS = '#sat-rail{display:flex;flex-direction:column;gap:10px;font:12px/1.45 Geist,sans-serif;color:var(--t1);}' +
    '#sat-rail[hidden],#global-rail:not(.fs-sat-rail) #sat-rail{display:none;}' +
    '#global-rail.fs-sat-rail>.signal-card,#global-rail.fs-sat-rail>.rail-card,#global-rail.fs-sat-rail>#rail-insights{display:none !important;}' +
    '.fsrl-card{background:var(--bg2);border:1px solid var(--b1);border-radius:3px;padding:12px 12px 10px;}' +
    '.fsrl-h{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;}' +
    '.fsrl-h2,.fsrl-card h2{margin:0;font:400 18px/1.2 "Instrument Serif",serif;color:var(--t1);text-wrap:balance;}' +
    '.fsrl-sub{font:11px/1.4 Geist,sans-serif;color:var(--t-meta);}' +
    '.fsrl-lede{margin:7px 0 0;font-size:12.5px;line-height:1.45;color:var(--t1);}' +
    '.fsrl-list{list-style:none;margin:6px 0 0;padding:0;counter-reset:fsrl;}' +
    '.fsrl-it{padding:6px 0 4px;border-top:1px solid var(--b1);counter-increment:fsrl;}' +
    '.fsrl-t{display:flex;align-items:baseline;gap:6px;}' +
    '.fsrl-t::before{content:counter(fsrl);font:500 10px/1 "Geist Mono",monospace;color:var(--t-meta);flex:none;width:12px;}' +
    '.fsrl-go{background:none;border:0;padding:0;color:var(--t1);font:500 12.5px/1.35 Geist,sans-serif;text-align:left;cursor:pointer;text-decoration:underline;text-decoration-color:var(--b3);text-underline-offset:3px;}' +
    '.fsrl-go:hover{text-decoration-color:var(--accent);color:var(--accent);}' +
    '.fsrl-row{padding-left:18px;}' +
    '.fsrl-c{margin-top:5px;}.fsrl-m{font-size:11px;color:var(--t2);margin-top:2px;}.fsrl-m a{color:var(--accent);}' +
    '.fsrl-l{display:flex;flex-wrap:wrap;align-items:center;gap:3px 6px;margin-top:3px;font-size:11.5px;line-height:1.35;color:var(--t1);}' +
    '.fsrl-k{color:var(--t1);}.fsrl-tag{font-size:10.5px;color:var(--t-meta);border:1px dotted var(--b3);border-radius:2px;padding:0 4px;}' +
    '.fsrl-why{margin-top:2px;font-size:11px;color:var(--t2);}.fsrl-why summary{cursor:pointer;color:var(--t-meta);font-size:10.5px;line-height:1.3;}' +
    '.fsrl-why ul{margin:4px 0 0;padding-left:14px;line-height:1.45;}.fsrl-why li{margin-top:2px;}.fsrl-why em{font-style:normal;color:var(--t-meta);}' +
    '.fsrl-i{font-size:11.5px;line-height:1.45;color:var(--t1);margin-top:5px;}' +
    '.fsrl-s{font-size:11.5px;line-height:1.45;color:var(--t1);margin-top:6px;}.fsrl-sl{display:inline-block;margin-right:2px;vertical-align:1px;}' +
    '.fsrl-a{display:flex;flex-wrap:wrap;gap:2px 10px;font-size:11px;margin-top:5px;}.fsrl-a a,.fsrl-a button{color:var(--accent);background:none;border:0;padding:0;font:inherit;cursor:pointer;text-decoration:none;}' +
    '.fsrl-a a:hover,.fsrl-a button:hover{text-decoration:underline;}' +
    '.fsrl-more{font-size:10.5px;color:var(--t-meta);margin:6px 0 0;}' +
    '.fsrl-srcd{margin:8px 0 0;border-top:1px solid var(--b1);padding-top:6px;}.fsrl-srcd>summary{cursor:pointer;font-size:12px;color:var(--t2);list-style:none;}.fsrl-srcd>summary::-webkit-details-marker{display:none;}.fsrl-srcd>summary::before{content:"\\25B8";display:inline-block;margin-right:6px;font-size:10px;}.fsrl-srcd[open]>summary::before{content:"\\25BE";}' +
    '.fsrl-src{font-size:11px;line-height:1.45;color:var(--t-meta);margin:6px 0 0;}' +
    '.fsrl-src a{color:var(--accent);}' +
    '.fsrl-hd{font:500 11.5px/1.3 Geist,sans-serif;color:var(--t2);margin:12px 0 2px;}' +
    '.fsrl-it{transition:background-color .6s;}.fsrl-it.fsrl-flash{background:var(--accent-bg,rgba(122,184,255,.12));}' +   /* a map label click lands here */
    '.fsrl-enso{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin-top:8px;align-items:baseline;}' +
    '.fsrl-enso b{font:500 20px/1.1 "Geist Mono",monospace;color:#f08a6a;}.fsrl-enso span{font-size:11px;color:var(--t2);}' +
    '.fsrl-rv{display:grid;grid-template-columns:minmax(0,1fr) 64px 52px;align-items:center;gap:0 8px;width:100%;background:none;border:0;border-top:1px solid var(--b1);padding:6px 0;color:var(--t1);font:inherit;text-align:left;cursor:pointer;}' +
    '.fsrl-rv:hover .fsrl-rn{color:var(--accent);}.fsrl-rv:focus-visible{outline:2px solid var(--accent);outline-offset:1px;}' +
    '.fsrl-rn{font-size:11.5px;line-height:1.3;}.fsrl-rn small{display:block;font:10px/1.35 "Geist Mono",monospace;color:var(--t-meta);}' +
    '.fsrl-rp{font:500 11px/1 "Geist Mono",monospace;text-align:right;}' +
    '.fsrl-ov{display:block;width:100%;box-sizing:border-box;text-decoration:none;text-align:left;background:none;border:0;border-top:1px solid var(--b1);padding:7px 0;color:var(--t1);font:inherit;cursor:pointer;}' +
    '.fsrl-ov b{font:500 12px/1 "Geist Mono",monospace;margin-right:6px;}.fsrl-ov span{color:var(--t2);}.fsrl-ov:hover span{color:var(--accent);}' +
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
    X.p = Promise.all([FSSatReport.data(), getJ('data/enso.json', 'enso'), getJ('data/openmeteo_flood.json', 'flood'),
                       window.FSCrop ? FSCrop.load().catch(function (e) { X.fail.crop = String((e && e.message) || e); }) : null]).then(function (r) {
      X.D = r[0]; X.enso = r[1]; X.flood = r[2]; X.crop = r[3] || null;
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
          fires: f.class ? { class: f.class, class_label: f.class_label, colour: f.colour, value_text: f.count_7d != null ? f.count_7d + ' fire detections in 7 days' + (f.last_year_7d != null ? ', ' + f.last_year_7d + ' the same week last year' : '') : (f.meaning || '') } : null } };   /* the numbers the map label uses (the meaning text can lag them) */
    });
    return X.cs;
  }
  var nIn = function (list) { return list.filter(inSeason).length; };
  var ind = function (r, key) { return (r.indicators || []).filter(function (i) { return i.key === key; })[0] || null; };
  var fired = function (r, key) { var i = ind(r, key); return i && i.fired ? i : null; };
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
  /* One ranked row, short (owner: no paragraph over 35 words, bullets over prose; 2026-12-21):
     line 1: the crop and place (opens the region), then the country and harvest window;
     line 2: this layer's class chip and key number, or (All signals) the level tag and ONE clause of the reason;
     a "one signal" tag where the level rests on one signal. The rest (other readings, the trade sentence, links) sits in a
     closed "Why it matters" fold; the region report has the full detail. */
  var ISO = /(\d{4})-(\d{2})-(\d{2})/g;
  var human = function (t) { return String(t || '').replace(ISO, function (m, y, mo, d) { return (+d) + ' ' + MON[+mo - 1] + ' ' + y; }); };
  var plain = function (h) { return String(h || '').replace(/<em>[^<]*<\/em>\s*/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&'); };
  /* The first clause of the crop-signal reason, without its long bracketed method text. */
  function clause(t) {
    var c = String(t || '').split(/;\s+/)[0].trim();
    if (c.length > 70) c = c.replace(/\s*\((?:[^()]|\([^()]*\))*\)/g, '').trim();
    return human(c);
  }
  function item(r, chip, vals, impl, withEnso) {
    var ctry = typeof fsCountryLink === 'function' ? fsCountryLink(r.iso, cname(r)) : esc(cname(r));
    var timing = [r.stage_now && r.stage_now !== 'year-round' ? r.stage_now : '', harvest(r)].filter(Boolean).join(', ');
    var c = window.FSCrop && FSCrop.region(r.id), flagged = c && ({ alert: 1, warning: 1, watch: 1 })[c.level];
    var one = flagged && c.score && c.score.one_signal ? '<span class="fsrl-tag">one signal</span>' : '';
    var key = vals.length ? plain(vals[0]).split(/,\s+/)[0] : '';
    var l2 = chip ? '<span class="fsr-c" style="--c:' + esc(chip[0]) + '"><i></i>' + esc(chip[1]) + '</span>' + (key ? ' <span class="fsrl-k">' + esc(key) + '</span>' : '')
      : flagged ? FSCrop.chip(c) + ' <span class="fsrl-k">' + esc(clause(c.reason)) + '</span>' + one : '';
    var l3 = chip && flagged ? '<div class="fsrl-l">' + FSCrop.chip(c) + ' ' + one + '</div>' : '';
    var more = vals.map(function (v) { return '<li>' + human(v) + '</li>'; }).join('') +
      (flagged && c.reason ? '<li>' + esc(human(c.reason)) + '</li>' : '') + (impl ? '<li>' + esc(impl) + '</li>' : '');
    return '<li class="fsrl-it"><div class="fsrl-t"><button type="button" class="fsrl-go" data-satq="' + esc(r.id) + '" title="Open the region report">' +
      esc(cropName(r.crop).replace(/^./, function (x) { return x.toUpperCase(); }) + ', ' + r.area) + '</button></div><div class="fsrl-row">' +
      '<div class="fsrl-m">' + ctry + (timing ? ' · ' + esc(timing) : '') + '</div>' +
      (l2 ? '<div class="fsrl-l">' + l2 + '</div>' : '') + l3 +
      '<details class="fsrl-why"><summary>Why it matters</summary>' + (more ? '<ul>' + more + '</ul>' : '') + links(r, withEnso) + '</details></div></li>';
  }
  var tag = function (t) { return '<em>' + esc(t) + ':</em> '; };
  function list(items, left) {
    var shown = items.slice(0, CAP), more = items.length - shown.length;
    return (shown.length ? '<ol class="fsrl-list">' + shown.join('') + '</ol>' : '') +
      (more > 0 || left ? '<p class="fsrl-more">' + [more > 0 ? more + ' more flagged, not shown' : '', left || ''].filter(Boolean).join('. ') + '.</p>' : '');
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
    return rk.list.map(function (f) { var r = byId[f.id]; return r ? item(r, [f.col, f.word], vals(r, f), what ? implication(r, what(f)) : '', withEnso) : ''; }).filter(Boolean);
  }
  var inSea = function (rk) { var byId = {}; cs().forEach(function (r) { byId[r.id] = r; }); return rk.list.filter(function (f) { return byId[f.id] && inSeason(byId[f.id]); }).length; };
  function vegLayer() {
    var D = X.D, sub = 'NOAA VHI, week to ' + day((D.veg || {}).data_date), rk = ranked('ndvi'); if (!rk) return pending('ndvi', sub); if (failed(rk)) return missing('ndvi', sub, failed(rk));
    var st = rk.stat || {}, items = mapItems(rk, function (r) {
      var v = ((D.veg || {}).regions || {})[r.id] || {}, vals = [];
      if (v.vhi != null) vals.push(tag('NOAA VHI') + 'VHI ' + Math.round(v.vhi) + (v.vhi_pct_1991_2020 != null ? ', percentile ' + Math.round(v.vhi_pct_1991_2020) + ' for the week' : '') + (v.change_4w != null ? ', ' + (v.change_4w > 0 ? '+' : '') + Math.round(v.change_4w) + ' in 4 weeks' : ''));
      return vals;
    }, function () { return 'stress'; });
    return { basis: 'Observed', sub: sub,
      lede: rk.list.length ? '<b>' + rk.list.length + '</b> of ' + st.read + ' growing regions read show stressed or drought-hit vegetation (' + inSea(rk) + ' in season).' + (st.better ? ' ' + st.better + ' read better than normal.' : '')
        : 'No growing region shows vegetation stress this week (' + st.read + ' read).',
      body: list(items),
      src: 'Ranked as the map labels: VHI class (drought first), then the crop-signal level, then share of the national crop. NOAA STAR Vegetation Health on cropland, observed, ' + st.total + ' growing regions. The map colours are VIIRS NDVI, a separate greenness reading.' };
  }
  function heatLayer() {
    /* The heat reading's own date (newest obs_heat as_of), not the vegetation week (2026-12-21 review). */
    var hd = rows().map(function (r) { return (ind(r, 'obs_heat') || {}).as_of || ''; }).sort().pop();
    var sub = 'ERA5 hot days, to ' + day(hd), rk = ranked('lst'); if (!rk) return pending('lst', sub); if (failed(rk)) return missing('lst', sub, failed(rk));
    var st = rk.stat || {}, items = mapItems(rk, function (r) { var h = r._c.signals.heat; return h && h.value_text ? [tag('ERA5 reanalysis') + esc(h.value_text)] : []; }, function () { return 'heat'; });
    return { basis: 'Modelled', sub: sub,
      lede: (rk.list.length ? '<b>' + rk.list.length + '</b> of ' + st.read + ' early-warning points with a heat reading had a run of hot days.' : 'None of the ' + st.read + ' early-warning points with a heat reading had a run of hot days.') +
        ' Modelled (ERA5) at points, not per region.',
      body: list(items),
      src: 'Season days at or above 35 C, ERA5 reanalysis via Open-Meteo, read only at the early-warning points and joined to their growing region by id. The map colours are MODIS land surface temperature, the ground, not the air.' };
  }
  function soilLayer() {
    var all = rows(), sub = 'ERA5 week to ' + day((all.map(function (r) { return ind(r, 'soil'); }).filter(Boolean)[0] || {}).as_of || ''), rk = ranked('soil'); if (!rk) return pending('soil', sub); if (failed(rk)) return missing('soil', sub, failed(rk));
    var st = rk.stat || {}, items = mapItems(rk, function (r) {
      var s = r._c.signals.soil, w = fired(r, 'fc_wet'), vals = [];
      if (s && s.value_text) vals.push(tag('ERA5 reanalysis, 0-100 cm') + esc(String(s.value_text).replace(/ at 0-100 cm/, '')));
      if (w) vals.push(tag('Forecast, modelled') + esc(w.value_text));
      return vals;
    }, function (f) { return f.kind === 'wet' ? 'wet spell' : 'dry soil'; });
    return { basis: 'Modelled', sub: sub,
      lede: '<b>' + (st.dry || 0) + '</b> early-warning point' + (st.dry === 1 ? '' : 's') + ' with a dry root zone and <b>' + (st.wet || 0) + '</b> wetter than usual, of ' + st.read + ' read. Modelled (ERA5) at points, not per region.',
      body: list(items),
      src: 'Root-zone soil moisture: ERA5 reanalysis, a model with observations folded in, read only at the early-warning points and joined to their growing region by id. Forecast: ECMWF EC46, 46 days. The map is SMAP L4, also modelled.' };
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
      lede: (rk.list.length ? '<b>' + rk.list.length + '</b> of ' + st.read + ' growing regions read were dry over the last 30 days (SPI -1 or lower; ' + inSea(rk) + ' in season).' : 'No growing region read was dry over the last 30 days (' + st.read + ' read).') +
        (st.wet ? ' ' + st.wet + ' were very or extremely wet: shown on the map, not flagged.' : ''),
      body: list(items),
      src: 'CHIRPS v3 satellite and gauge rain against its 1991-2020 normal, observed; WMO SPI classes, the same as Early warning. Ranked as the map labels: class, then crop-signal level, then share of the national crop. The map is GPM IMERG daily rain rate, a different product.' };
  }
  var num = function (s, re) { var m = re.exec(s || ''); return m ? parseFloat(m[1]) : null; };
  function seaLayer() {
    var e = X.enso.data || {}, w = e.weekly_nino34 || {}, l = e.latest || {}, all = rows();
    var hit = all.filter(function (r) { return fired(r, 'enso'); }).sort(function (a, b) { return (num(fired(a, 'enso').value_text, /^(-?[\d.]+)%/) || 0) - (num(fired(b, 'enso').value_text, /^(-?[\d.]+)%/) || 0); });
    var head = (w.anom != null ? '<div class="fsrl-enso"><b>' + (w.anom > 0 ? '+' : '') + w.anom.toFixed(1) + '\u00a0°C</b><span>Niño 3.4, week of ' + esc(w.date ? w.date.slice(0, 2).replace(/^0/, '') + ' ' + w.date.slice(2, 5).charAt(0) + w.date.slice(3, 5).toLowerCase() : 'n/a') + ' (observed)</span>' : '<div class="fsrl-enso">') +
      (l.anom != null ? '<b>' + (l.anom > 0 ? '+' : '') + l.anom.toFixed(2) + '</b><span>ONI ' + esc(l.season + ' ' + l.year) + ': ' + esc(String(l.band || '').replace(/Nino/, 'Niño')) + '</span>' : '') + '</div>';
    var items = hit.map(function (r) {
      var f = fired(r, 'enso'), lit = ind(r, 'enso_lit');
      return item(r, ['#e8913a', 'El Niño loss, modelled'], [tag('FoodShield El Niño model') + esc(f.value_text)].concat(lit && lit.fired ? [tag('Published') + esc(lit.value_text)] : []), implication(r, 'El Niño loss'));
    });
    var regs = (((X.D && X.D.enso) || {}).regions || []).filter(function (g) { return g.confidence === 'high' && g.rain; });
    var regHtml = regs.length ? '<div class="fsrl-hd">Where El Niño usually bites (published, high confidence)</div><ul class="fsr-ul">' + regs.map(function (g) { return '<li>' + esc(g.label) + ': ' + esc(g.rain) + ' (' + esc(g.damage_season || '') + ')</li>'; }).join('') + '</ul>' : '';
    return { basis: 'Observed', sub: 'NOAA CPC, ONI ' + esc((l.season || '') + ' ' + (l.year || '')),
      lede: 'The equatorial Pacific is running ' + (w.anom != null ? (w.anom > 0 ? '+' : '') + w.anom.toFixed(1) + '\u00a0°C' : 'warm') + ' above normal in the Niño 3.4 box. ' + (hit.length ? '<b>' + hit.length + '</b> of the ' + all.length + ' regions the model covers have a modelled El Niño loss.' : 'No region the model covers has a modelled El Niño loss.'),
      pre: head, body: list(items) + regHtml + '<p class="fsrl-more"><a href="/?tab=elnino&amp;sub=ensoharvest" data-tabgo="ensoharvest" style="color:var(--accent)">All harvests in El Niño Harvests</a></p>',
      src: 'Niño 3.4 weekly and ONI: NOAA CPC, observed. Yield change: FoodShield El Niño model on FAOSTAT 1961-2024, modelled; pattern-consistent, not attributed. Regions: published ENSO literature.' };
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
    var st = rk.stat || {}, items = mapItems(rk, function (r) { var f = (r.satellite || {}).fires || {}; return [tag('NASA FIRMS, 7 days') + esc(f.value_text || ''), tag('Timing') + esc(fireTiming(r))]; }, null, false);
    return { basis: 'Observed', sub: sub,
      lede: rk.list.length ? '<b>' + rk.list.length + '</b> of ' + st.read + ' growing regions with a last-year baseline have more fire detections than the same week last year (' + st.total + ' tracked).' : 'No growing region has more fires than the same week last year (' + st.read + ' have a baseline, ' + st.total + ' tracked).',
      body: list(items),
      src: 'NASA FIRMS VIIRS hot spots, observed, counted in the 2° box. FIRMS does not say what burned: the timing line reads the crop calendar, an inference.' };
  }
  function riverRow(iso, g) {
    var a = g.discharge_anomaly_pct, col = window.FSSat && FSSat.gaugeCol ? FSSat.gaugeCol(a) : '#999';
    var sp = window.FSSat && FSSat.spark ? FSSat.spark(g.series || [], 64, 20, col) : '';
    return '<button type="button" class="fsrl-rv" data-fsriver="' + esc(iso) + '" aria-label="' + esc(g.river + ': ' + (a > 0 ? '+' : '') + Math.round(a) + '% 7-day flow vs 30-day mean. Fly to the river.') + '"><span class="fsrl-rn">' + esc(g.river) +
      '<small>' + esc(Math.round(g.discharge_7d_m3s).toLocaleString('en-GB')) + ' m³/s</small></span>' + sp + '<span class="fsrl-rp" style="color:' + col + '">' + (a > 0 ? '+' : '') + Math.round(a) + '%</span></button>';
  }
  function floodLayer() {
    var g = (X.flood && X.flood.data) || {}, all = Object.keys(g), ok = window.FSSat && FSSat.gaugeOk ? FSSat.gaugeOk : function () { return true; };
    var ks = all.filter(function (k) { return typeof g[k].discharge_anomaly_pct === 'number' && ok(g[k]); }), low = all.filter(function (k) { return !ok(g[k]); }).map(function (k) { return g[k].river || k; }), nLow = low.length;
    var up = ks.filter(function (k) { return g[k].discharge_anomaly_pct > 0; }).sort(function (a, b) { return g[b].discharge_anomaly_pct - g[a].discharge_anomaly_pct; }).slice(0, 4);
    var dn = ks.filter(function (k) { return g[k].discharge_anomaly_pct < 0; }).sort(function (a, b) { return g[a].discharge_anomaly_pct - g[b].discharge_anomaly_pct; }).slice(0, 3);
    var flags = ks.filter(function (k) { return g[k].flood_flag; }).length, dd = (g[ks[0]] || {}).data_date;
    var al = (X.D.gdacs || []).filter(function (e) { return e.event_type === 'FL'; });
    var wet = rows().filter(function (r) { return inSeason(r) && fired(r, 'fc_wet'); }).sort(rank);
    var body = '<div class="fsrl-hd">River watch: rising fastest</div>' + (up.length ? up.map(function (k) { return riverRow(k, g[k]); }).join('') : '<p class="fsrl-more">No gauge is rising.</p>') +
      '<div class="fsrl-hd">Falling fastest</div>' + dn.map(function (k) { return riverRow(k, g[k]); }).join('') +
      '<div class="fsrl-hd">GDACS flood alerts</div>' + (al.length ? '<ul class="fsr-ul">' + al.map(function (e) { return '<li><a href="' + esc(/^https:/.test(e.url || '') ? e.url : '#') + '" target="_blank" rel="noopener" style="color:var(--accent)">' + esc(e.title) + '</a> <span class="fsr-s">' + esc(e.alert_level) + ', ' + esc(day(e.from_date)) + ' to ' + esc(day(e.to_date)) + '</span></li>'; }).join('') + '</ul>'
        : '<p class="fsrl-more">No orange or red flood alert is current' + (X.D.fail && X.D.fail.gdacs ? ' (alert feed unavailable)' : '') + '.</p>') +
      (wet.length ? '<div class="fsrl-hd">Crops facing a wet 46 days (forecast)</div>' + list(wet.map(function (r) { return item(r, ['#4f8fc6', 'heavy rain forecast'], [tag('ECMWF EC46, modelled') + esc(fired(r, 'fc_wet').value_text)], implication(r, 'wet spell'), false); })) : '');
    return { basis: 'Modelled', sub: 'GloFAS river model, ' + day(dd),
      lede: (ks.length ? (flags ? '<b>' + flags + '</b> of ' + ks.length + ' river points carry a high-flow flag.' : 'None of the ' + ks.length + ' river points carries a high-flow flag.') + (up.length ? ' The ' + esc(g[up[0]].river) + ' is up <b>' + Math.round(g[up[0]].discharge_anomaly_pct) + '%</b> on its 30-day mean.' : '')
        : (X.fail.flood ? 'River gauge feed unavailable.' : 'No river gauge reading.')) + (nLow ? ' Not drawn, under 20 m³/s: ' + esc(low.join(', ')) + '.' : ''),
      body: body,
      src: 'River flow: GloFAS model via Open-Meteo, 7-day mean vs the 30-day mean; flag above +75% and at least 20 m³/s. Alerts: GDACS (JRC/UN). Flood water on the map: VIIRS 3-day flood product, observed.' };
  }
  /* All signals: the flagged growing regions (crop_signals levels), worst level first, then the larger share of the
     national crop. The layer picker is the left panel, so this rail no longer lists the layers. */
  function overview() {
    var all = cs(), ORD = { alert: 0, warning: 1, watch: 2 }, W = (window.FSCrop && FSCrop.word) || {};
    var hit = all.filter(function (r) { return ORD[r._c.level] != null; }).sort(function (a, b) { return typeof window.fsRankFlagged === 'function' ? window.fsRankFlagged(a._c, b._c) : ORD[a._c.level] - ORD[b._c.level] || rank(a, b); });   /* the one ranking: answer line, rail and map labels */
    var n = { alert: 0, warning: 0, watch: 0 }; hit.forEach(function (r) { n[r._c.level]++; });
    var fh = typeof window.fsFlaggedHarvests === 'function' ? window.fsFlaggedHarvests(X.crop) : null;
    var split = ['alert', 'warning', 'watch'].filter(function (k) { return n[k]; }).map(function (k) { return n[k] + ' ' + (W[k] || k); }).join(', ');
    var items = hit.map(function (r) { return item(r, null, [], implication(r, 'stress')); });
    return { basis: 'Observed', sub: 'Crop signal levels, ' + ((typeof window.fsFlaggedHarvests === 'function' && fh) ? fh.asOf : asOfLine()),
      lede: hit.length ? '<b>' + hit.length + '</b> of ' + all.length + ' growing regions flagged: ' + esc(split) + '.' + (fh ? ' That is ' + fh.n + ' crops in ' + fh.countries + ' countries.' : '') : 'No growing region is flagged (' + all.length + ' tracked).',
      body: list(items) + '<p class="fsrl-more"><a href="/?tab=warning" data-tabgo="warning" style="color:var(--accent)">All flagged crops in Early warning</a></p>',
      src: 'Levels: FoodShield rules over observed NOAA VHI, CHIRPS rain and ERA5, with modelled forecasts as support. Ranked by level, then the number of signals agreeing, then share of the national crop area.' };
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
    el.innerHTML = '<div class="fsrl-card"><h2 class="fsrl-h2">What the satellite says now</h2><div class="fsrl-h"><div class="fsrl-sub">' + esc(layerName(key)) + ' · ' + r.sub + '</div>' +
      (r.basis ? '<span class="fssat-basis is-' + r.basis.toLowerCase() + '">' + r.basis + '</span>' : '') + '</div>' + (r.pre || '') +
      '<p class="fsrl-lede">' + r.lede + '</p>' + r.body + '<details class="fsrl-srcd"><summary>Sources and basis</summary><p class="fsrl-src">' + esc(r.src) + ' Trade lines: Comtrade 2024 exports, USDA PSD imports, FAOSTAT 2024 cereal import dependency; crop signals as of ' + esc(asOfLine()) + '.</p></details></div>';
  }
  function sync() { render(); if (window.FSSat && FSSat.mode === 'satellite') load().then(function () { render(); if (FSSat.renderPanel) FSSat.renderPanel(); }, function () {}); }
  document.addEventListener('fssat:mode', sync);
  document.addEventListener('fssat:layer', sync);
  /* The map layer's ranked list arrives after the rail's own files: render again so the rail lists exactly what the map draws. */
  document.addEventListener('fssat:dots', function () { if (X.D && window.FSSat && FSSat.mode === 'satellite') render(); });
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-fsrail-layer],[data-fsriver]'); if (!t) return;
    if (t.hasAttribute('data-fsrail-layer')) { if (FSSat.setLayer) FSSat.setLayer(t.getAttribute('data-fsrail-layer')); return; }
    var g = ((X.flood && X.flood.data) || {})[t.getAttribute('data-fsriver')], m = window.Globe && Globe.state && Globe.state.map;
    if (g && m && isFinite(g.lat)) { var cv = document.getElementById('map-canvas'); if (cv && cv.getBoundingClientRect().top < 0) cv.scrollIntoView({ block: 'start' }); m.flyTo([g.lat, g.lon], 7, { duration: 0.8 }); }
  });

  /* ---------- "What this means" ---------- */
  /* One lede (what the colours mean for crops) and up to three bullets: now in numbers, what to watch next. */
  function means(key) {
    var D = X.D, L = { lede: '', now: '', next: '' };
    var tx = {
      ndvi: ['A brown box is a growing region whose vegetation health (NOAA VHI) is below normal for the week; dark brown is drought. Under the boxes, the imagery is greenness: green is live plants, tan is bare soil or a cut field.',
             'Stress at flowering and grain fill costs the most yield. NOAA posts a new week every Wednesday.'],
      lst: ['A brown dashed dot is an early-warning point with a run of hot days (ERA5, modelled). Warm colours are hot ground, not air. Dry or bare land heats up more than watered crops, so a hot patch in a crop belt often means plants are short of water.',
            'Ground above about 40 °C while a crop flowers can cut yield. Check the 46-day heat odds in the region report.'],
      soil: ['A brown dashed dot is an early-warning point with a dry root zone, a blue-teal one a wet root zone (ERA5, modelled). In the imagery blue is wet soil and brown is dry, down to 1 m. Dry soil at planting delays sowing; dry at flowering cuts yield; waterlogged soil stalls harvest.',
             'The next 46 days of rain decide whether a dry root zone recovers. This is a model reading, not a measurement.'],
      rain: ['A brown box is a growing region with clearly less rain than normal over 30 days (SPI -1 or lower); a blue-teal outline is very wet, shown but not flagged; grey hatch is the dry season. The imagery under it is one day of rain, in mm per hour; crops answer to weeks, which the boxes show.',
             'Dry spells at planting delay sowing; heavy rain at harvest spoils grain in the field.'],
      sst: ['Red sea is warmer than normal for the month, blue is cooler. A warm band along the equatorial Pacific, inside the box, is El Niño.',
            'El Niño moves rain belts for about a year: southern Africa, Australia and Southeast Asia tend to dry out, southeast South America to get wetter.'],
      fires: ['A brown box has more fire detections than the same week last year. The red specks in the imagery are hot spots seen from orbit on the date: a wildfire, a field being burned, or a gas flare.',
              'Fires around harvest are mostly farmers burning stubble. Fires in standing crops, or far above last year, point to wildfire.'],
      flood: ['Red is flood water the satellite saw in the last three days; yellow is land that floods most years. River dots run brown (low flow) through grey to blue (high flow).',
              'A river rising into a harvest region is the case to watch: flooded fields cannot be harvested and roads to market close.'] };
    var t = tx[key] || ['Each box is a growing region flagged by the crop-signal rules: amber is Watch, vermilion is Warning. Regions with no flag are not drawn. Zoomed out, a numbered badge counts the boxes it merges; wave icons are GDACS flood alerts. Fires have their own layer.', 'The right rail ranks the flagged regions. Pick one layer to see the reading behind a flag.'];
    L.lede = t[0];
    /* 2026-12-21: no 'Now' line here; the rail says it, and the panel and the rail must not repeat each other. */
    L.next = 'Watch: ' + t[1];
    if (key === 'flood') L.next += ' The river points are GloFAS model cells, not measured gauges.';
    return L;
  }
  window.FSSatRail = { means: means, render: render, ready: function () { return !!X.D; } };
  /* A page opened on ?mode=satellite may switch mode before this file runs. */
  function boot() { if (window.FSSat && FSSat.mode === 'satellite') sync(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
