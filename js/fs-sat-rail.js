/* FoodShield - Satellite mode right rail: "What the satellite says now" (2026-12-15).
   Owner: "the todays read side should go and should be a better one for vegetation etc" and "a button of 'what this means'
   under like vegetation so people can understand it". In Satellite mode the Explore rail's Today's read, Most vulnerable,
   Risk distribution and Least exposed cards fold away and this rail reads the active layer: which covered crop regions
   it flags, the crop, the stage and harvest timing, and what a loss would mean for that country's trade. Risk score and
   Early warning keep the normal rail.
   Reads only published files: early_warning.json rows (stage, season, indicators, satellite classes), sat_vegetation /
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
  var CAP = 6;

  var CSS = '#sat-rail{display:flex;flex-direction:column;gap:10px;font:12px/1.45 Geist,sans-serif;color:var(--t1);}' +
    '#sat-rail[hidden],#global-rail:not(.fs-sat-rail) #sat-rail{display:none;}' +
    '#global-rail.fs-sat-rail>.signal-card,#global-rail.fs-sat-rail>.rail-card,#global-rail.fs-sat-rail>#rail-insights{display:none !important;}' +
    '.fsrl-card{background:var(--bg2);border:1px solid var(--b1);border-radius:3px;padding:12px 12px 10px;}' +
    '.fsrl-h{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;}' +
    '.fsrl-h2,.fsrl-card h2{margin:0;font:400 18px/1.2 "Instrument Serif",serif;color:var(--t1);text-wrap:balance;}' +
    '.fsrl-sub{font:10.5px/1.4 "Geist Mono",monospace;color:var(--t-meta);}' +
    '.fsrl-lede{margin:9px 0 0;font-size:12.5px;line-height:1.5;color:var(--t1);}' +
    '.fsrl-list{list-style:none;margin:6px 0 0;padding:0;counter-reset:fsrl;}' +
    '.fsrl-it{padding:9px 0 8px;border-top:1px solid var(--b1);counter-increment:fsrl;}' +
    '.fsrl-t{display:flex;align-items:baseline;gap:6px;}' +
    '.fsrl-t::before{content:counter(fsrl);font:500 10px/1 "Geist Mono",monospace;color:var(--t-meta);flex:none;width:12px;}' +
    '.fsrl-go{background:none;border:0;padding:0;color:var(--t1);font:500 12.5px/1.35 Geist,sans-serif;text-align:left;cursor:pointer;text-decoration:underline;text-decoration-color:var(--b3);text-underline-offset:3px;}' +
    '.fsrl-go:hover{text-decoration-color:var(--accent);color:var(--accent);}' +
    '.fsrl-row{padding-left:18px;}' +
    '.fsrl-c{margin-top:5px;}.fsrl-m{font-size:11px;color:var(--t2);margin-top:4px;}.fsrl-m a{color:var(--accent);}' +
    '.fsrl-v{font:10.5px/1.5 "Geist Mono",monospace;color:var(--t2);margin-top:4px;}.fsrl-v em{font-style:normal;color:var(--t-meta);}' +
    '.fsrl-i{font-size:11.5px;line-height:1.45;color:var(--t1);margin-top:5px;}' +
    '.fsrl-s{font-size:11.5px;line-height:1.45;color:var(--t1);margin-top:6px;}.fsrl-sl{display:inline-block;margin-right:2px;vertical-align:1px;}' +
    '.fsrl-a{display:flex;flex-wrap:wrap;gap:2px 10px;font-size:11px;margin-top:5px;}.fsrl-a a,.fsrl-a button{color:var(--accent);background:none;border:0;padding:0;font:inherit;cursor:pointer;text-decoration:none;}' +
    '.fsrl-a a:hover,.fsrl-a button:hover{text-decoration:underline;}' +
    '.fsrl-more{font-size:10.5px;color:var(--t-meta);margin:6px 0 0;}' +
    '.fsrl-src{font-size:10.5px;line-height:1.45;color:var(--t-meta);margin:8px 0 0;border-top:1px solid var(--b1);padding-top:7px;}' +
    '.fsrl-src a{color:var(--accent);}' +
    '.fsrl-hd{font:500 10px/1.3 "Geist Mono",monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--t-meta);margin:12px 0 2px;}' +
    '.fsrl-enso{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin-top:8px;align-items:baseline;}' +
    '.fsrl-enso b{font:500 20px/1.1 "Geist Mono",monospace;color:#f08a6a;}.fsrl-enso span{font-size:11px;color:var(--t2);}' +
    '.fsrl-rv{display:grid;grid-template-columns:minmax(0,1fr) 64px 52px;align-items:center;gap:0 8px;width:100%;background:none;border:0;border-top:1px solid var(--b1);padding:6px 0;color:var(--t1);font:inherit;text-align:left;cursor:pointer;}' +
    '.fsrl-rv:hover .fsrl-rn{color:var(--accent);}.fsrl-rv:focus-visible{outline:2px solid var(--accent);outline-offset:1px;}' +
    '.fsrl-rn{font-size:11.5px;line-height:1.3;}.fsrl-rn small{display:block;font:10px/1.35 "Geist Mono",monospace;color:var(--t-meta);}' +
    '.fsrl-rp{font:500 11px/1 "Geist Mono",monospace;text-align:right;}' +
    '.fsrl-ov{display:block;width:100%;text-align:left;background:none;border:0;border-top:1px solid var(--b1);padding:7px 0;color:var(--t1);font:inherit;cursor:pointer;}' +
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
  var ind = function (r, key) { return (r.indicators || []).filter(function (i) { return i.key === key; })[0] || null; };
  var fired = function (r, key) { var i = ind(r, key); return i && i.fired ? i : null; };
  var inSeason = function (r) { return r.stage_now && r.stage_now !== 'out of season'; };
  var cname = function (r) { return r.country || r.iso; };
  function harvest(r) {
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
  /* One ranked item: report button (crop, area), class chip, country and timing, numbers, implication, links. */
  function item(r, chip, vals, impl, withEnso) {
    var ctry = typeof fsCountryLink === 'function' ? fsCountryLink(r.iso, cname(r)) : esc(cname(r));
    var timing = [r.stage_now && r.stage_now !== 'year-round' ? r.stage_now : '', harvest(r)].filter(Boolean).join(', ');
    return '<li class="fsrl-it"><div class="fsrl-t"><button type="button" class="fsrl-go" data-satq="' + esc(r.id) + '" title="Open the region report">' +
      esc(cropName(r.crop).replace(/^./, function (c) { return c.toUpperCase(); }) + ', ' + r.area) + '</button></div><div class="fsrl-row">' +
      (chip ? '<div class="fsrl-c"><span class="fsr-c" style="--c:' + esc(chip[0]) + '"><i></i>' + esc(chip[1]) + '</span></div>' : '') +
      '<div class="fsrl-m">' + ctry + (timing ? ' · ' + esc(timing) : '') + '</div>' + struggle(r) +
      (vals.length ? '<div class="fsrl-v">' + vals.join('<br>') + '</div>' : '') +
      (impl ? '<div class="fsrl-i">' + esc(impl) + '</div>' : '') + links(r, withEnso) + '</div></li>';
  }
  /* What struggles here, in the shared crop-signal words (js/fs-crop-signal.js), when the region is flagged. */
  function struggle(r) {
    var c = window.FSCrop && FSCrop.region(r.id);
    if (!c || !({ alert: 1, warning: 1, watch: 1 })[c.level]) return '';
    return '<div class="fsrl-s"><span class="fsrl-sl">' + FSCrop.chip(c) + '</span> ' + esc(c.reason || '') + '</div>';
  }
  var tag = function (t) { return '<em>' + esc(t) + ':</em> '; };
  function list(items, left) {
    var shown = items.slice(0, CAP), more = items.length - shown.length;
    return (shown.length ? '<ol class="fsrl-list">' + shown.join('') + '</ol>' : '') +
      (more > 0 || left ? '<p class="fsrl-more">' + [more > 0 ? more + ' more flagged, not shown (all in the Early warning table)' : '', left || ''].filter(Boolean).join('. ') + '.</p>' : '');
  }
  function rank(a, b) { return (b.production_share || 0) - (a.production_share || 0); }

  /* ---------- per layer ---------- */
  var VSEV = { exceptional: 0, extreme: 1, severe: 2, moderate: 3, stressed: 4 };
  function vegLayer() {
    var D = X.D, all = rows(), hit = all.filter(function (r) { var v = (r.satellite || {}).vhi; return v && VSEV[v.class] != null; });
    var on = hit.filter(inSeason).sort(function (a, b) { return VSEV[a.satellite.vhi.class] - VSEV[b.satellite.vhi.class] || rank(a, b); });
    var fav = all.filter(function (r) { var v = (r.satellite || {}).vhi; return v && v.class === 'favorable'; }).length;
    var items = on.map(function (r) {
      var v = ((D.veg || {}).regions || {})[r.id] || {}, vals = [];
      if (v.vhi != null) vals.push(tag('NOAA VHI') + 'VHI ' + Math.round(v.vhi) + (v.vhi_pct_1991_2020 != null ? ', percentile ' + Math.round(v.vhi_pct_1991_2020) + ' for the week' : '') + (v.change_4w != null ? ', ' + (v.change_4w > 0 ? '+' : '') + Math.round(v.change_4w) + ' in 4 weeks' : ''));
      return item(r, [r.satellite.vhi.colour, r.satellite.vhi.class_label], vals, implication(r, 'stress'));
    });
    var off = hit.length - on.length;
    return { basis: 'Observed', sub: 'NOAA VHI, week to ' + day(D.veg.data_date),
      lede: hit.length ? '<b>' + hit.length + '</b> of ' + all.length + ' covered crop regions show stressed or drought-hit vegetation; <b>' + on.length + '</b> of them have a crop in the ground now.' + (fav ? ' ' + fav + ' read better than normal.' : '')
        : 'No covered crop region shows vegetation stress this week (' + all.length + ' regions).',
      body: list(items, off ? off + ' stressed region' + (off > 1 ? 's are' : ' is') + ' out of season and left out' : ''),
      src: 'Ranked by NOAA STAR Vegetation Health (VHI) on cropland, observed. The map colours are VIIRS NDVI, a separate greenness reading.' };
  }
  var num = function (s, re) { var m = re.exec(s || ''); return m ? parseFloat(m[1]) : null; };
  function heatLayer() {
    var all = rows(), hit = all.filter(function (r) { return fired(r, 'sat_tci') || fired(r, 'obs_heat') || fired(r, 'fc_heat'); });
    var on = hit.filter(inSeason).sort(function (a, b) { return (num((ind(a, 'sat_tci') || {}).value_text, /TCI (\d+)/) || 99) - (num((ind(b, 'sat_tci') || {}).value_text, /TCI (\d+)/) || 99); });
    var items = on.map(function (r) {
      var t = fired(r, 'sat_tci'), h = fired(r, 'obs_heat'), f = fired(r, 'fc_heat'), vals = [];
      if (t) vals.push(tag('NOAA TCI, satellite') + esc(t.value_text.replace(/ \(.*\)$/, '')) + (t.percentile_text ? ', ' + esc(t.percentile_text) : ''));
      if (h) vals.push(tag('ERA5 reanalysis') + esc(h.value_text));
      if (f) vals.push(tag('Forecast, modelled') + esc(f.value_text));
      var tv = t ? num(t.value_text, /TCI (\d+)/) : null;
      return item(r, [tv != null && tv < 10 ? '#e60000' : tv != null && tv < 20 ? '#ffaa00' : '#fcd37f', t ? 'thermal stress' : 'hot days'], vals, implication(r, 'heat'));
    });
    var off = hit.length - on.length;
    return { basis: 'Observed', sub: 'NOAA TCI, week to ' + day((X.D.veg || {}).data_date),
      lede: on.length ? '<b>' + on.length + '</b> in-season crop regions run hot: NOAA thermal stress (TCI under 40) or a run of hot days.' : 'No in-season crop region shows heat stress this week.',
      body: list(items, off ? off + ' out-of-season region' + (off > 1 ? 's' : '') + ' with a heat flag left out' : ''),
      src: 'TCI: NOAA STAR, satellite, observed. Hot days: ERA5 reanalysis via Open-Meteo. The map colours are MODIS land surface temperature, the ground, not the air.' };
  }
  function soilLayer() {
    var all = rows(), out = [];
    all.filter(inSeason).forEach(function (r) {
      var s = fired(r, 'soil'), w = fired(r, 'fc_wet'), spi = (r.satellite || {}).spi, vals = [], kind = null;
      if (s) { var v = num(s.value_text, /^([\d.]+)/), n = num(s.value_text, /normal ([\d.]+)/); kind = v != null && n != null && v > n ? 'wet' : 'dry'; vals.push(tag('ERA5 reanalysis, 0-100 cm') + esc(s.value_text.replace(/ at 0-100 cm/, '')) + (s.percentile_text ? '; ' + esc(s.percentile_text) : '')); }
      var wetObs = spi && /wet/.test(spi.class || '') && spi.class !== 'moderately_wet';
      if (w && (wetObs || kind === 'wet')) { kind = 'wet'; vals.push(tag('Forecast, modelled') + esc(w.value_text)); if (wetObs) vals.push(tag('CHIRPS, observed') + esc(spi.class_label)); }
      if (!kind) return;
      out.push({ r: r, k: kind === 'dry' ? 0 : 1, html: item(r, kind === 'dry' ? ['#c98a3e', 'dry root zone'] : ['#4f8fc6', 'waterlogging risk'], vals, implication(r, kind === 'dry' ? 'dry soil' : 'wet spell')) });
    });
    out.sort(function (a, b) { return a.k - b.k || rank(a.r, b.r); });
    var dry = out.filter(function (x) { return x.k === 0; }).length;
    return { basis: 'Modelled', sub: 'ERA5 week to ' + day((all.map(function (r) { return ind(r, 'soil'); }).filter(Boolean)[0] || {}).as_of || ''),
      lede: out.length ? '<b>' + dry + '</b> in-season region' + (dry === 1 ? '' : 's') + ' with a dry root zone and <b>' + (out.length - dry) + '</b> at risk of waterlogging (wet soil or rain and a wet forecast).' : 'No in-season crop region has a soil-moisture flag.',
      body: list(out.map(function (x) { return x.html; })),
      src: 'Root-zone soil moisture: ERA5 reanalysis, a model with observations folded in, checked for 13 regions. Forecast: ECMWF EC46, 46 days. The map is SMAP L4, also modelled.' };
  }
  var RSEV = { extremely_dry: 0, extremely_wet: 0, severely_dry: 1, very_wet: 1, moderately_dry: 2, moderately_wet: 3 };
  function rainLayer() {
    var D = X.D, all = rows(), hit = all.filter(function (r) { var s = (r.satellite || {}).spi; return s && RSEV[s.class] != null; });
    var on = hit.filter(inSeason).sort(function (a, b) { return RSEV[a.satellite.spi.class] - RSEV[b.satellite.spi.class] || rank(a, b); });
    var items = on.map(function (r) {
      var x = ((D.rain || {}).regions || {})[r.id] || {}, d = x.d30 || {}, vals = [];
      if (d.mm != null) vals.push(tag('CHIRPS, 30 days') + Math.round(d.mm) + ' mm vs ' + Math.round(d.normal_mm) + ' normal' + (x.spi_30d != null ? ', SPI ' + (x.spi_30d > 0 ? '+' : '') + x.spi_30d.toFixed(1) : ''));
      if (x.season_pct_of_normal != null) vals.push(tag('Season so far') + x.season_pct_of_normal + '% of normal');
      var fd = fired(r, 'fc_dry'), fw = fired(r, 'fc_wet'); if (fd || fw) vals.push(tag('Next 46 days, modelled') + esc((fd || fw).value_text));
      var dry = /dry/.test(r.satellite.spi.class);
      return item(r, [r.satellite.spi.colour, r.satellite.spi.class_label], vals, implication(r, dry ? 'dry spell' : 'wet spell'));
    });
    var nd = on.filter(function (r) { return /dry/.test(r.satellite.spi.class); }).length;
    return { basis: 'Observed', sub: 'CHIRPS 30 days to ' + day(D.rain.data_date),
      lede: on.length ? 'Rain over the last 30 days was off normal in <b>' + on.length + '</b> in-season crop regions: <b>' + nd + '</b> dry, <b>' + (on.length - nd) + '</b> wet.' : 'Rain over the last 30 days was near normal in every in-season crop region.',
      body: list(items, hit.length - on.length ? (hit.length - on.length) + ' out-of-season region' + (hit.length - on.length > 1 ? 's' : '') + ' left out' : ''),
      src: 'CHIRPS v3 satellite and gauge rain against its 1991-2020 normal, observed; WMO SPI classes. The map is GPM IMERG daily rain rate, a different product.' };
  }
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
      lede: 'The equatorial Pacific is running ' + (w.anom != null ? (w.anom > 0 ? '+' : '') + w.anom.toFixed(1) + '\u00a0°C' : 'warm') + ' above normal in the Niño 3.4 box. ' + (hit.length ? '<b>' + hit.length + '</b> covered harvests have a modelled El Niño loss.' : 'No covered harvest has a modelled El Niño loss.'),
      pre: head, body: list(items) + regHtml + '<p class="fsrl-more"><a href="?tab=ensoharvest" style="color:var(--accent)">All harvests in El Niño Harvests</a></p>',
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
    var D = X.D, all = rows(), FS = { much_higher: 0, higher: 1 };
    var hit = all.filter(function (r) { var f = (r.satellite || {}).fires; return f && FS[f.class] != null; }).sort(function (a, b) { return FS[a.satellite.fires.class] - FS[b.satellite.fires.class] || rank(a, b); });
    var items = hit.map(function (r) { var f = r.satellite.fires; return item(r, [f.colour, f.class_label], [tag('NASA FIRMS, 7 days') + esc(f.value_text), tag('Timing') + esc(fireTiming(r))], '', false); });
    return { basis: 'Observed', sub: 'NASA FIRMS, 7 days to ' + day(D.fires.data_date),
      lede: hit.length ? '<b>' + hit.length + '</b> crop regions have more fire detections than the same week last year.' : 'No crop region has more fires than the same week last year.',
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
  function overview() {
    var all = rows(), D = X.D, cnt = function (f) { return all.filter(f).length; };
    var v = cnt(function (r) { var x = (r.satellite || {}).vhi; return x && VSEV[x.class] != null && inSeason(r); });
    var rn = cnt(function (r) { var x = (r.satellite || {}).spi; return x && RSEV[x.class] != null && inSeason(r); });
    var fi = cnt(function (r) { var x = (r.satellite || {}).fires; return x && x.class === 'much_higher'; });
    var ht = cnt(function (r) { return inSeason(r) && fired(r, 'sat_tci'); });
    var w = (X.enso.data || {}).weekly_nino34 || {}, fl = null, nfc = 0;
    if (X.crop && X.crop.country_crops) {
      fl = 0;
      Object.keys(X.crop.country_crops).forEach(function (iso) { var n = X.crop.country_crops[iso].filter(function (x) { return ({ alert: 1, warning: 1, watch: 1 })[x.level]; }).length; fl += n; if (n) nfc++; });
    }
    var b = function (k, n, t) { return '<button type="button" class="fsrl-ov" data-fsrail-layer="' + k + '"><b>' + n + '</b><span>' + t + '</span></button>'; };
    var reg = (X.crop && Array.isArray(X.crop.regions) && X.crop.regions.length) ? X.crop.regions : all;
    var nIso = Object.keys(reg.reduce(function (s, r) { if (r.iso) s[r.iso] = 1; return s; }, {})).length;
    return { basis: 'Observed', sub: 'tracked crop regions: ' + reg.length,
      lede: 'Satellites watch ' + reg.length + ' crop regions in ' + nIso + ' countries. Pick a reading for its ranked list.',
      body: (fl != null ? '<button type="button" class="fsrl-ov" data-fsmode-go="warning"><b>' + fl + '</b><span>crops flagged by the crop-signal rules in ' + nfc + ' countries (open Early warning)</span></button>' : '') +
        b('ndvi', v, 'in-season regions with stressed vegetation (VHI, ' + day(D.veg.data_date) + ')') + b('lst', ht, 'in-season regions under thermal stress (TCI)') +
        b('rain', rn, 'in-season regions with 30-day rain off normal (CHIRPS, ' + day(D.rain.data_date) + ')') + b('fires', fi, 'regions with far more fires than last year (FIRMS)') +
        (w.anom != null ? b('sst', (w.anom > 0 ? '+' : '') + w.anom.toFixed(1) + '\u00a0°C', 'Niño 3.4 this week (NOAA CPC)') : ''),
      src: 'All observed by satellite except where an item says modelled. Classes come from each collector, not from this page.' };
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
      '<p class="fsrl-lede">' + r.lede + '</p>' + r.body + '<p class="fsrl-src">' + esc(r.src) + ' Trade lines: Comtrade 2024 exports, USDA PSD imports, FAOSTAT 2024 cereal import dependency; early-warning rows as of ' + esc(day((X.D.ew || {}).as_of)) + '.</p></div>';
  }
  function sync() { render(); if (window.FSSat && FSSat.mode === 'satellite') load().then(function () { render(); if (FSSat.renderPanel) FSSat.renderPanel(); }, function () {}); }
  document.addEventListener('fssat:mode', sync);
  document.addEventListener('fssat:layer', sync);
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
    var r = X.D ? (BUILD[key] || overview)() : null, strip = function (h) { return String(h || '').replace(/<[^>]+>/g, ''); };
    var tx = {
      ndvi: ['Green is live, leafy plants; tan and brown are bare soil, dry grass or a cut field. Brown in a crop belt during the growing season is the warning; brown after harvest is normal.',
             'Stress at flowering and grain fill costs the most yield. NOAA posts a new week every Wednesday.'],
      lst: ['Warm colours are hot ground, not air. Dry or bare land heats up more than watered crops, so a hot patch in a crop belt often means plants are short of water.',
            'Ground above about 40 °C while a crop flowers can cut yield. Check the 46-day heat odds in the region report.'],
      soil: ['Blue is wet soil and brown is dry, down to 1 m where roots draw water. Dry soil at planting delays sowing; dry at flowering cuts yield; waterlogged soil stalls harvest.',
             'The next 46 days of rain decide whether a dry root zone recovers. This is a model reading, not a measurement.'],
      rain: ['Colours show how hard it rained on the day, in mm per hour. One day says little; crops answer to the rain over weeks, which the list ranks.',
             'Dry spells at planting delay sowing; heavy rain at harvest spoils grain in the field.'],
      sst: ['Red sea is warmer than normal for the month, blue is cooler. A warm band along the equatorial Pacific, inside the box, is El Niño.',
            'El Niño moves rain belts for about a year: southern Africa, Australia and Southeast Asia tend to dry out, southeast South America to get wetter.'],
      fires: ['Each red dot is a hot spot seen from orbit on the date: a wildfire, a field being burned, or a gas flare.',
              'Fires around harvest are mostly farmers burning stubble. Fires in standing crops, or far above last year, point to wildfire.'],
      flood: ['Red is flood water the satellite saw in the last three days; yellow is land that floods most years. River dots run brown (low flow) through grey to blue (high flow).',
              'A river rising into a harvest region is the case to watch: flooded fields cannot be harvested and roads to market close.'] };
    var t = tx[key] || ['Pick one reading at a time. The dots are the covered crop regions in their NOAA vegetation-health colour.', 'The right rail ranks what each reading flags in crop regions.'];
    L.lede = t[0];
    if (r) L.now = 'Now: ' + strip(r.lede).replace(/\s+/g, ' ').trim();
    L.next = 'Watch: ' + t[1];
    if (key === 'flood') L.next += ' The river points are GloFAS model cells, not measured gauges.';
    return L;
  }
  window.FSSatRail = { means: means, render: render, ready: function () { return !!X.D; } };
  /* A page opened on ?mode=satellite may switch mode before this file runs. */
  function boot() { if (window.FSSat && FSSat.mode === 'satellite') sync(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
