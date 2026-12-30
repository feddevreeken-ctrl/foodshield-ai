/* FoodShield - Explore map, "Risk and trade" (26 Dec 2026, owner: "hard improve the risk layer, put the trade flows out here more, match the
   satellite design"). One row of views like the satellite layers: Country scores, Trade at risk, then one view per crop. The side panel and
   the key use the satellite panel's classes, so both halves of the map read the same.
     Trade at risk: data/trade_risk.json (scripts/build_trade_risk.py, every scheduled run): harvests at Warning or Alert that are exported,
       the countries that buy them, and how much of all they use comes from there.
     Crop views: data/trade_matrix.json (FAOSTAT, who sold to whom) with today's crop level of each seller.
   Colour: buyers blue, darker is more dependent; sellers carry their crop level, else cream. Lines are as wide as the volume; marks are one size. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var day = function (s) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? +m[3] + ' ' + MON[m[2] - 1] + ' ' + m[1] : ''; };
  var up1 = function (t) { t = String(t || ''); return t.charAt(0).toUpperCase() + t.slice(1); };
  var nm = function (i) { return (typeof _nameFromISO === 'function' && _nameFromISO(i)) || i; };
  var mt = function (t) { return t >= 1e6 ? (t / 1e6).toFixed(t >= 1e7 ? 0 : 1) + ' Mt' : (t >= 1e4 ? Math.round(t / 1e3) * 1e3 : Math.round(t / 100) * 100).toLocaleString('en-GB') + ' MT'; };
  var LV = { alert: '#e0483a', warning: '#e8703a', monitor: '#eb9540', watch: '#e8c25a' }, CREAM = '#efe6cf', BLUE = ['#35587c', '#4f86bd', '#8cc4ff'];
  var ORD = { alert: 0, warning: 1, monitor: 2, watch: 3 };
  var MAIN = [['score', 'Country scores'], ['risk', 'Trade at risk'], ['wheat', 'Wheat'], ['maize', 'Maize'], ['rice', 'Rice'], ['soybeans', 'Soybeans'], ['palmoil', 'Palm oil'], ['sugar', 'Sugar'], ['cocoa', 'Cocoa']];
  /* Trade matrix name -> crop region names, only where it is the same crop (or its first product). */
  var CROPS = { palmoil: ['palm_oil'], sugar: ['sugarcane', 'sugar_beet'], citrus: ['oranges'], roots: ['cassava'] };
  var SMALL = 15;   /* below this share of the national crop area a flag is named but not drawn as a route */
  var X = { key: 'score', risk: null, tm: null, fail: {}, paint: null, all: false };

  var CSS = '#risk-panel,#risk-key,.fsrk-more,#global-rail:not(.fs-risk-rail) #risk-rail{display:none;}' +
    '#map-canvas.fs-mode-risk #risk-panel{position:absolute;top:60px;left:18px;z-index:880;display:flex;align-items:stretch;max-width:calc(100% - 36px);background:var(--bg2);border:1px solid var(--b2);border-radius:3px;font-family:Geist,sans-serif;}' +
    '#risk-panel .fssat-chips{flex-wrap:nowrap;gap:0;padding:2px;}#risk-panel .fssat-chips button{border:0;background:none;color:var(--t2);border-radius:2px;padding:8px;font-size:12px;white-space:nowrap;}' +
    '#risk-panel .fssat-chips button:hover{color:var(--t1);background:rgba(255,255,255,.04);}#risk-panel .fssat-chips button[aria-checked="true"]{color:var(--t1);background:var(--bg4);box-shadow:inset 0 -2px 0 var(--accent);}' +
    '#risk-panel select{border:0;border-left:1px solid var(--b2);background-color:var(--bg2);color:var(--t2);font:500 12px Geist,sans-serif;padding:0 26px 0 12px;width:116px;border-radius:0;cursor:pointer;}#risk-panel select.is-on{color:var(--t1);box-shadow:inset 0 -2px 0 var(--accent);}' +
    '#risk-panel>details{border-left:1px solid var(--b2);}#risk-panel>details>summary{list-style:none;padding:0 12px;line-height:36px;font-size:12px;font-weight:500;white-space:nowrap;color:var(--t2);cursor:pointer;}#risk-panel>details>summary::-webkit-details-marker{display:none;}#risk-panel>details>summary:hover,#risk-panel>details[open]>summary{color:var(--t1);}' +
    '.fsrk-pop{position:absolute;top:calc(100% + 4px);right:0;width:340px;box-sizing:border-box;padding:12px 16px;background:var(--bg2);border:1px solid var(--b2);border-radius:3px;box-shadow:var(--shadow-md);color:var(--t2);font-size:12px;line-height:1.5;}.fsrk-pop p{margin:0;font-size:14px;line-height:1.45;color:var(--t1);}.fsrk-pop ul{margin:8px 0 0;padding-left:16px;}' +
    '.fsrk-pop #map-layers{position:static;width:auto;max-height:none;margin-top:10px;padding:8px 0 0;background:none;border:0;border-top:1px solid var(--b1);box-shadow:none;}' +
    '#risk-panel :focus-visible,#risk-rail :focus-visible{outline:2px solid var(--accent);outline-offset:1px;}' +
    '#map-canvas.fs-mode-risk>#map-stats,#map-canvas>#map-layers,#map-canvas.fsrk-trade #map-legend{display:none !important;}' +
    '#map-canvas.fsrk-trade.fs-mode-risk #risk-key{position:absolute;left:18px;bottom:32px;z-index:880;display:flex;flex-wrap:wrap;gap:4px 18px;max-width:calc(100% - 110px);padding:8px 12px;background:var(--bg2);border:1px solid var(--b1);border-radius:3px;font:12px/1.5 Geist,sans-serif;color:var(--t2);}' +
    '#risk-key span{display:inline-flex;align-items:center;gap:7px;}#risk-key i{flex:none;width:12px;height:12px;border-radius:2px;background:var(--c);}#risk-key i.is-l{height:3px;width:20px;border-radius:0;}#risk-key i.is-d{height:0;width:20px;border-radius:0;background:none;border-top:2px dashed var(--c);}' +
    '#map-canvas.fsrk-trade.fs-mode-risk .leaflet-overlay-pane{opacity:1;}' +
    '#global-rail.fs-risk-rail>.signal-card,#global-rail.fs-risk-rail>.rail-card,#global-rail.fs-risk-rail>#rail-insights,#global-rail.flow-mode>#risk-rail{display:none !important;}' +
    '#risk-rail{font:12px/1.45 Geist,sans-serif;color:var(--t1);}#risk-rail .fsrl-t{grid-template-columns:14px minmax(0,1fr) auto;}#risk-rail .fsrl-lw b{font-weight:600;color:var(--t1);font-variant-numeric:tabular-nums;}' +
    '.fsrk-b{display:grid;grid-template-columns:minmax(0,96px) minmax(0,1fr) 36px;align-items:center;gap:0 8px;margin-top:6px;font-size:12px;color:var(--t2);}.fsrk-b b{font-weight:500;color:var(--t1);text-align:right;font-variant-numeric:tabular-nums;}.fsrk-b button{background:none;border:0;padding:0;font:inherit;color:var(--t1);text-align:left;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}.fsrk-b button:hover{text-decoration:underline;text-underline-offset:3px;}' +
    '.fsrk-b .fsrl-b{height:6px;}.fsrk-b.is-from{grid-template-columns:auto minmax(0,1fr) 36px;}.fsrk-from{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}.fsrk-s{display:inline-flex;vertical-align:-1px;margin-right:5px;}.fsrk-go{margin-top:8px;background:none;border:0;padding:0;color:var(--accent);font:inherit;cursor:pointer;}.fsrk-go:hover{text-decoration:underline;}' +
    '@media (max-width:900px) and (min-width:601px){#risk-panel{overflow-x:auto;}}' +
    '@media (max-width:600px){#map-canvas.fs-mode-risk #risk-panel{top:98px;left:10px;right:10px;max-width:none;overflow-x:auto;scrollbar-width:none;}#risk-panel .fssat-chips button{padding:10px;}#risk-panel>details{position:static;}#risk-panel>details>summary{line-height:36px;}.fsrk-pop{position:fixed;top:auto;bottom:70px;left:10px;right:10px;width:auto;z-index:1200;}' +
    '#map-canvas.fsrk-trade.fs-mode-risk #risk-key{left:10px;right:76px;bottom:28px;max-width:none;font-size:11px;gap:2px 12px;}}';
  (function () { var st = document.createElement('style'); st.id = 'fs-risk-view-styles'; st.textContent = CSS; document.head.appendChild(st); })();

  var canvas = function () { return document.getElementById('map-canvas'); };
  var on = function () { return !!(window.FSSat && FSSat.mode === 'risk'); };
  var trade = function () { return X.key !== 'score'; };
  var icon = function (lv, n) { return window.FSWarnMap && ORD[lv] != null ? FSWarnMap.icon(lv, n) : ''; };
  var word = function (lv) { return (window.FSCrop && FSCrop.word && FSCrop.word[lv]) || up1(lv); };
  var label = function (k) { var m = X.tm && X.tm[k], n = MAIN.filter(function (x) { return x[0] === k; })[0]; return n ? n[1] : (m && m.label) || k; };
  var low = function (k) { return label(k).toLowerCase(); };
  var link = function (i) { return '<button type="button" data-fsrk-c="' + esc(i) + '">' + esc(nm(i)) + '</button>'; };
  /* Today's worst level of this crop in a country, from the crop table every page uses. */
  function levelOf(iso, k) {
    var want = CROPS[k] || [k], best = null;
    (window.FSCrop && FSCrop.country ? FSCrop.country(iso) || [] : []).forEach(function (x) { if (want.indexOf(x.crop) >= 0 && ORD[x.level] != null && (best == null || ORD[x.level] < ORD[best])) best = x.level; });
    return best;
  }

  var hot = function (iso, k) { var l = levelOf(iso, k); return l === 'alert' || l === 'warning' ? l : null; };

  function load() {
    var grab = function (name) { return typeof _fetchDataOptional === 'function' ? _fetchDataOptional(name).then(function (e) { return e && (e.data || e); }) : Promise.resolve(null); };
    var jobs = [];
    if (!X.risk) jobs.push(grab('trade_risk').then(function (d) { X.risk = d; X.fail.risk = !d; }));
    if (!X.tm && trade() && typeof loadTradeMatrix === 'function') jobs.push(loadTradeMatrix().then(function (d) { X.tm = d; X.fail.tm = !d; if (!d) { try { _tradeMatrixPromise = null; } catch (e) {} } }));
    if (window.FSCrop && FSCrop.load) jobs.push(FSCrop.load().catch(function () {}));
    return Promise.all(jobs);
  }

  /* ---------- map ---------- */
  var routes = function () { return ((X.risk || {}).sellers || []).filter(function (s) { return s.buyers.length; }); };
  var drawnSellers = function () { return routes().filter(function (s) { return s.area_pct == null || s.area_pct >= SMALL; }); };
  var dep = function (b) { return b.use_pct != null ? b.use_pct : b.share_pct; };
  var shade = function (p, a, b) { return p >= b ? BLUE[2] : p >= a ? BLUE[1] : BLUE[0]; };
  function draw() {
    var G = window.Globe; if (!G || !G.state || !G.state.map) return;
    if (G.clearFlows) G.clearFlows();
    var P = null, flows = [], opt = null;
    if (on() && X.key === 'risk' && X.risk) {
      P = {}; var seen = {};
      drawnSellers().forEach(function (s) {
        s.buyers.forEach(function (b) { if (!P[b.iso] || P[b.iso].d < dep(b)) P[b.iso] = { c: shade(dep(b), 25, 50), d: dep(b) }; flows.push({ from: s.iso, to: b.iso, t: b.t, basis: b.basis, share_of_importer_pct: b.share_pct, crop: low(s.key), col: LV[s.level] }); });
      });
      drawnSellers().forEach(function (s) { if (!P[s.iso] || !P[s.iso].s || ORD[s.level] < ORD[P[s.iso].s]) P[s.iso] = { c: LV[s.level], s: s.level }; });
      opt = { label: '', year: (drawnSellers()[0] || {}).year, exporters: drawnSellers().filter(function (s) { return seen[s.iso] ? false : (seen[s.iso] = true); }).map(function (s) { return { iso: s.iso, t: s.sold_t, share_pct: s.world_pct, crop: low(s.key) }; }), importers: [] };
    } else if (on() && trade() && X.tm && X.tm[X.key]) {
      var mx = X.tm[X.key], acc = 0; P = {};
      mx.flows.slice().sort(function (a, b) { return b.t - a.t; }).some(function (f) { flows.push(Object.assign({}, f, { crop: low(X.key), col: LV[hot(f.from, X.key)] || CREAM })); acc += f.t; return flows.length >= 40 || acc >= 0.6 * mx.world_t; });
      X.cover = Math.round(100 * acc / mx.world_t);
      mx.top_importers.slice(0, 20).forEach(function (e) { P[e.iso] = { c: shade(e.share_pct, 2, 5), d: e.share_pct }; });
      mx.top_exporters.slice(0, 10).forEach(function (e) { if (P[e.iso] && P[e.iso].d > e.share_pct) return; var l = hot(e.iso, X.key); P[e.iso] = { c: LV[l] || CREAM, s: l || 'none' }; });
      opt = { label: low(X.key), year: mx.year, exporters: mx.top_exporters.slice(0, 10).filter(function (e) { return hot(e.iso, X.key); }), importers: [] };
    }
    X.paint = P;
    if (G.state.countryLayer) G.state.countryLayer.resetStyle();
    if (opt && G.drawMatrixFlows) { opt.colorOf = function (iso, f) { return f ? f.col : (P[iso] || {}).c || CREAM; }; opt.iconOf = function (iso) { return X.key === 'risk' ? (P[iso] || {}).s : hot(iso, X.key); }; opt.opacity = 0.5; G.drawMatrixFlows(flows, opt); }
  }
  /* Called by the map for each country while a trade view is open. */
  function paint(c) {
    if (!X.paint || !on()) return null;
    var p = c && X.paint[c.iso], sel = p && p.s;
    return { fillColor: p ? p.c : '#23272f', color: '#ffffff', opacity: 0.32, weight: 0.6, fillOpacity: p ? (sel === 'none' ? 0.5 : 0.75) : 0.72 };
  }

  /* ---------- side panel ---------- */
  var bar = function (iso, pct, title) { return '<div class="fsrk-b" title="' + esc(title || '') + '">' + link(iso) + '<span class="fsrl-b"><i style="width:' + Math.max(2, Math.min(100, pct)) + '%;--c:#6fa9e6"></i></span><b>' + pct + '%</b></div>'; };
  var dl = function (rows) { return '<dl class="fsrl-dl">' + rows.filter(Boolean).map(function (r) { return '<dt>' + r[0] + '</dt><dd>' + r[1] + '</dd>'; }).join('') + '</dl>'; };
  function more(rows, cap, words) { return rows.length <= cap ? rows.join('') : (X.all ? rows : rows.slice(0, cap)).join('') + '<button type="button" class="fsrl-all" data-fsrk-all aria-expanded="' + X.all + '">' + (X.all ? 'Show fewer' : 'Show all ' + rows.length + ' ' + words) + '</button>'; }
  var WHY = { ipc_pressure: 'people already in food crisis', conflict_kick: 'conflict', fews_kick: 'a worse hunger forecast', displacement_kick: 'people displaced', global_food_kick: 'world food prices', fx_shock: 'a falling currency', inflation_shock: 'food prices',
    weather_kick: 'drought or heat', flood_kick: 'floods', psd_shortfall: 'a smaller staple harvest', inform_amp: 'a high humanitarian risk', governance_drag: 'weak government services' };
  function scoreView() {
    var all = typeof sovereignRows === 'function' ? sovereignRows() : [], live = typeof LIVE !== 'undefined' ? LIVE : {};
    if (typeof passesFilters === 'function') all = all.filter(passesFilters);
    var rows = all.slice().sort(function (a, b) { return b.fdrs - a.fdrs; }), bad = rows.filter(function (c) { return c.fdrs > 75; }).length;
    var when = typeof exploreScoreDate === 'function' ? exploreScoreDate() : '', lean = (X.risk || {}).lean || {};
    var items = rows.slice(0, 20).map(function (c) {
      var n = (live.nowcast || {})[c.iso], comp = (n && n.components) || {}, why = Object.keys(comp).filter(function (k) { return WHY[k] && +comp[k] >= 1; }).sort(function (a, b) { return comp[b] - comp[a]; }).slice(0, 2).map(function (k) { return WHY[k]; });
      var one = []; Object.keys(lean).forEach(function (k) { lean[k].forEach(function (x) { if (x.iso === c.iso) one.push([x.use_pct, x.use_pct + '% of its ' + low(k) + ' from ' + nm(x.from)]); }); });
      one.sort(function (a, b) { return b[0] - a[0]; });
      var crop = ((window.FSCrop && FSCrop.country ? FSCrop.country(c.iso) : null) || []).filter(function (x) { return x.level === 'alert' || x.level === 'warning'; }).sort(function (a, b) { return ORD[a.level] - ORD[b.level]; });
      return '<li class="fsrl-it"><div class="fsrl-t"><i class="fsrl-sq" style="--c:' + (typeof mapRiskColor === 'function' ? mapRiskColor(c.fdrs) : '#888') + '"></i><button type="button" class="fsrl-go" data-fsrk-c="' + esc(c.iso) + '">' + esc(c.name) + '</button><span class="fsrl-lw">' + esc(typeof riskLabel === 'function' ? riskLabel(c.fdrs) : '') + ' <b>' + c.fdrs + '</b></span></div><div class="fsrl-row">' +
        dl([why.length ? ['Now', esc(up1(why.join(' and ')))] : null, one.length ? ['Buys', esc(one[0][1])] : null, crop.length ? ['Crops', crop.slice(0, 2).map(function (x) { return '<span class="fsrk-s">' + icon(x.level, 12) + '</span>' + esc(up1(String(x.crop_label || x.crop).replace(/_/g, ' '))) + ' at ' + word(x.level); }).join(', ')] : null]) + '</div></li>';
    });
    var s = drawnSellers()[0];
    return { title: 'Food risk by country', sub: (when && /^\d{4}/.test(when) ? day(when) || when : ''), basis: 'Modelled',
      lede: rows.length ? '<b>' + bad + '</b> of ' + rows.length + ' countries are Vulnerable or worse. A high score means a food shock would hit hard; it is not a count of hungry people.' : 'No country matches the filter.',
      body: '<ol class="fsrl-list">' + more(items, 6, 'most at risk') + '</ol>' + (s ? '<button type="button" class="fsrk-go" data-fsrk="risk">See which trade starts at a harvest in trouble</button>' : ''),
      src: 'FoodShield risk score, 0-100: import dependence, climate, conflict, prices, debt and stocks, plus current events. "Buys" is the share of all it uses: FAOSTAT 2024 trade and USDA use this season. Territories are on the map but not counted.' };
  }
  function riskView() {
    if (!X.risk) return { title: 'Trade at risk now', sub: '', lede: X.fail.risk ? 'The trade table did not load. Reload the page to try again.' : 'Reading the trade table…', body: '', src: '' };
    var big = drawnSellers(), small = routes().filter(function (s) { return big.indexOf(s) < 0; }), hard = {}; big.forEach(function (s) { s.buyers.forEach(function (b) { if (b.use_pct >= 50) hard[b.iso] = 1; }); });
    var n = Object.keys(hard).length;
    var card = function (s) {
      var use = s.buyers.some(function (b) { return b.use_pct != null; }), bs = s.buyers.filter(function (b) { return use ? b.use_pct != null : true; }), id = s.flagged[0];
      return '<li class="fsrl-it"><div class="fsrl-t">' + icon(s.level, 14) + '<button type="button" class="fsrl-go" data-satq="' + esc(id) + '" title="Open the harvest on the satellite map">' + esc(up1(low(s.key))) + ', ' + esc(nm(s.iso)) + '</button><span class="fsrl-lw">' + word(s.level) + '</span></div><div class="fsrl-row">' +
        dl([['Sold', '<b>' + mt(s.sold_t) + '</b> in ' + esc(s.season ? s.season + ' (USDA forecast)' : s.year) + (s.world_pct >= 1 ? ', ' + s.world_pct + '% of world trade' : '')], s.area_pct != null ? ['At risk', '<b>' + s.area_pct + '%</b> of its ' + esc(low(s.key)) + ' area'] : null]) +
        '<div class="fsrl-hd">' + (use ? 'Share of all the ' + esc(low(s.key)) + ' they use' : 'Share of the ' + esc(low(s.key)) + ' they import') + '</div>' +
        bs.slice(0, 5).map(function (b) { return bar(b.iso, use ? b.use_pct : b.share_pct, mt(b.t) + ' in ' + b.year + ', ' + b.share_pct + '% of its imports'); }).join('') +
        (bs.length > 5 ? '<details class="fsrl-why"><summary>' + (bs.length - 5) + ' more buyer' + (bs.length > 6 ? 's' : '') + '</summary>' + bs.slice(5).map(function (b) { return bar(b.iso, use ? b.use_pct : b.share_pct, mt(b.t)); }).join('') + '</details>' : '') + '</div></li>';
    };
    return { title: 'Trade at risk now', sub: 'Crop levels of today, newest trade on record', basis: '',
      lede: big.length ? '<b>' + big.length + '</b> exported harvests are at Warning or Alert.' + (n ? ' <b>' + n + '</b> ' + (n === 1 ? 'country gets' : 'countries get') + ' at least half of all they use of that crop there.' : '') : 'No exported harvest is at Warning or Alert today.',
      body: '<ol class="fsrl-list">' + big.map(card).join('') + '</ol>' + (small.length ? '<div class="fsrl-hd">Flagged in a small part only, not drawn</div><ul class="fsr-ul">' + small.map(function (s) { return '<li>' + esc(up1(low(s.key))) + ', ' + esc(nm(s.iso)) + ': ' + (s.area_pct < 1 ? 'under 1' : s.area_pct) + '% of the area</li>'; }).join('') + '</ul>' : '') +
        ((X.risk.at_home || []).length ? '<p class="fsrl-more">' + X.risk.at_home.length + ' more harvests at Warning or Alert are hardly exported: a loss there hits the country itself.</p>' : ''),
      src: 'At risk, not lost: Warning and Alert are a raised chance of a poor harvest. Trade: UN Comtrade and the FAOSTAT Detailed Trade Matrix, each seller\'s newest year. Share of use is calculated: the seller\'s share of imports times imports over use this season (USDA PSD). Left out: buyers under 10% of imports or 5% of use, and buyers whose trade record misses a large seller.' };
  }
  function cropView() {
    var k = X.key, mx = X.tm && X.tm[k], name = low(k);
    if (!mx) return { title: label(k) + ' trade', sub: '', lede: X.fail.tm ? 'The trade matrix did not load. Reload the page to try again.' : 'Reading the trade matrix…', body: '', src: '' };
    var ys = mx.totals_by_year_t || {}, was = ys[mx.year - 5], ch = was ? Math.round(100 * (mx.world_t / was - 1)) : null, se = ((X.risk || {}).season || {})[k], lean = ((X.risk || {}).lean || {})[k] || [];
    var top = mx.top_exporters.slice(0, 6), three = Math.round(top.slice(0, 3).reduce(function (s, e) { return s + e.share_pct; }, 0)), bad = top.filter(function (e) { var l = levelOf(e.iso, k); return l === 'alert' || l === 'warning'; });
    var silent = (mx.exporters_not_reporting || []).filter(function (i) { return mx.top_exporters.slice(0, 12).some(function (e) { return e.iso === i; }); });
    var row = function (e) { var l = levelOf(e.iso, k); return '<div class="fsrk-b">' + '<span style="display:flex;min-width:0;">' + (l ? '<span class="fsrk-s" title="' + esc(up1(name) + ' there: ' + word(l)) + '">' + icon(l, 12) + '</span>' : '') + link(e.iso) + '</span><span class="fsrl-b"><i style="width:' + Math.max(2, Math.min(100, e.share_pct)) + '%;--c:#cfc7b2"></i></span><b>' + Math.round(e.share_pct) + '%</b></div>'; };
    return { title: label(k) + ' trade', sub: 'FAOSTAT, ' + mx.year, basis: 'Observed',
      lede: '<b>' + mt(mx.world_t) + '</b> crossed a border in ' + mx.year + '. Three sellers supply ' + three + '% of it.' + (bad.length ? ' ' + bad.map(function (e) { return esc(nm(e.iso)); }).join(' and ') + (bad.length > 1 ? ' have' : ' has') + ' a harvest at ' + word(levelOf(bad[0].iso, k)) + ' now.' : ''),
      body: dl([ch != null ? ['5 years', (ch > 0 ? '+' : '') + ch + '% since ' + (mx.year - 5)] : null, se ? ['Now', 'USDA expects <b>' + mt(se.kt * 1000) + '</b> in ' + se.year + ' (' + (se.kt >= se.before_kt ? '+' : '') + Math.round(100 * (se.kt / se.before_kt - 1)) + '% on the season before)'] : null]) +
        '<div class="fsrl-hd">Largest sellers, share of world trade</div>' + top.map(row).join('') +
        '<div class="fsrl-hd">Largest buyers, share of world trade</div>' + mx.top_importers.slice(0, 6).map(function (e) { return bar(e.iso, Math.round(e.share_pct)); }).join('') +
        (lean.length ? '<div class="fsrl-hd">Lean on one seller, share of all they use</div>' + more(lean.map(function (x) { return '<div class="fsrk-b is-from" title="' + esc(mt(x.t) + ' in ' + x.year) + '">' + link(x.iso) + '<span class="fsrk-from">from ' + esc(nm(x.from)) + '</span><b>' + x.use_pct + '%</b></div>'; }), 6, 'countries') : '') +
        (silent.length ? '<p class="fsrl-more">' + esc(silent.map(nm).join(', ')) + ' filed no export figures for ' + mx.year + '. Only sales that buyers reported are counted, so the real share is higher.</p>' : '') +
        (typeof fsGoCrop === 'function' ? '<button type="button" class="fsrk-go" data-fsrk-page="' + esc(k) + '">Open the ' + esc(name) + ' page</button>' : ''),
      src: 'FAOSTAT Detailed Trade Matrix ' + mx.year + ', ' + (mx.basis || '') + '. The lines drawn carry ' + (X.cover || 0) + '% of world trade. Dashed: the buyer did not report, so the seller\'s figure is used. Season: USDA world exports, which count some trade differently. Crop marks: today\'s level, FoodShield.' };
  }
  function rail() {
    var r = document.getElementById('global-rail'); if (!r) return;
    r.classList.toggle('fs-risk-rail', on());
    var el = document.getElementById('risk-rail');
    if (!el) { el = document.createElement('section'); el.id = 'risk-rail'; el.setAttribute('aria-label', 'Risk and trade now'); var fl = document.getElementById('map-flow-legend'); r.insertBefore(el, fl ? fl.nextSibling : r.firstChild); }
    if (!on()) return;
    var v = X.key === 'score' ? scoreView() : X.key === 'risk' ? riskView() : cropView();
    el.innerHTML = '<div class="fsrl-card"><h2 class="fsrl-h2">' + esc(v.title) + '</h2><div class="fsrl-h"><div class="fsrl-sub">' + esc(v.sub) + '</div>' + (v.basis ? '<span class="fssat-basis is-' + v.basis.toLowerCase() + '">' + v.basis + '</span>' : '') + '</div><p class="fsrl-lede">' + v.lede + '</p>' + v.body +
      (v.src ? '<details class="fsrl-srcd"><summary>Sources and basis</summary><p class="fsrl-src">' + esc(v.src) + '</p></details>' : '') + '</div>';
  }

  /* ---------- row of views, meaning, key ---------- */
  function meaning() {
    var t = X.key === 'score' ? ['The colour shows how hard a food shock would hit a country.', ['0 is low, 100 is severe.', 'It adds up imports, climate, conflict, prices, debt and food in store, then current events.', 'It does not count hungry people. A country with a low score can still have many.']]
      : X.key === 'risk' ? ['Each line starts at a harvest in trouble and ends at a country that buys it.', ['Orange or red: the seller, by the level of its crop.', 'Blue: the buyer. Lighter blue means it depends more on that seller.', 'A raised chance of a poor harvest is not a loss. Buyers may also find grain elsewhere, at a price.']]
        : ['Each line is ' + low(X.key) + ' sold from one country to another in the last full year.', ['A wider line is more trade.', 'A seller in orange or red has a ' + low(X.key) + ' harvest at that level now.', (window.FSTap || 'Click') + ' a country for its own report.']];
    return '<p>' + t[0] + '</p><ul>' + t[1].map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>';
  }
  function panel() {
    var cv = canvas(); if (!cv) return;
    var el = document.getElementById('risk-panel');
    if (!el) {
      el = document.createElement('div'); el.id = 'risk-panel';
      el.innerHTML = '<div class="fssat-chips" role="radiogroup" aria-label="Risk and trade view"></div><select aria-label="More crops"></select><details><summary>What this means</summary><div class="fsrk-pop"><div></div></div></details>';
      cv.appendChild(el);
      var ml = document.getElementById('map-layers'); if (ml) el.querySelector('.fsrk-pop').appendChild(ml);   /* the conflict switch lives with the explanation */
    }
    var known = MAIN.some(function (x) { return x[0] === X.key; });
    el.querySelector('.fssat-chips').innerHTML = MAIN.map(function (x) { var s = x[0] === X.key; return '<button type="button" role="radio" data-fsrk="' + x[0] + '" aria-checked="' + s + '" tabindex="' + (s || (!known && x[0] === 'score') ? 0 : -1) + '">' + x[1] + '</button>'; }).join('');
    var sel = el.querySelector('select'), ks = Object.keys(X.tm || {}).filter(function (k) { return X.tm[k] && X.tm[k].flows && !MAIN.some(function (x) { return x[0] === k; }); }).sort(function (a, b) { return label(a).localeCompare(label(b)); });
    sel.innerHTML = '<option value="">More crops</option>' + (ks.length ? ks : known ? [] : [X.key]).map(function (k) { return '<option value="' + esc(k) + '">' + esc(label(k)) + '</option>'; }).join('');
    sel.value = known ? '' : X.key; sel.className = known ? '' : 'is-on';
    el.querySelector('.fsrk-pop>div').innerHTML = meaning();
    var key = document.getElementById('risk-key'); if (!key) { key = document.createElement('div'); key.id = 'risk-key'; key.setAttribute('role', 'region'); key.setAttribute('aria-label', 'Trade key'); cv.appendChild(key); }
    var sw = function (c, t, k) { return '<span><i class="' + (k || '') + '" style="--c:' + c + '"></i>' + t + '</span>'; };
    key.innerHTML = X.key === 'risk' ? sw(LV.warning, 'Seller at Warning') + (drawnSellers().some(function (s) { return s.level === 'alert'; }) ? sw(LV.alert, 'Seller at Alert') : '') + sw(BLUE[0], 'Buyer: gets under 25% there') + sw(BLUE[1], '25-49%') + sw(BLUE[2], '50% or more') + sw(LV.warning, 'Wider is more trade', 'is-l')
      : sw(CREAM, 'Seller') + sw(LV.warning, 'Its harvest is at Warning') + sw(LV.alert, 'At Alert') + sw(BLUE[0], 'Buyer: under 2% of world trade') + sw(BLUE[1], '2-4%') + sw(BLUE[2], '5% or more') + sw(CREAM, 'Wider is more trade', 'is-l') + sw(CREAM, 'Reported by the seller only', 'is-d');
    cv.classList.toggle('fsrk-trade', on() && trade());
  }
  function render() { panel(); rail(); if (typeof renderExploreMapState === 'function') renderExploreMapState(); }
  function sync() { if (!on()) { if (X.paint) draw(); rail(); var cv = canvas(); if (cv) cv.classList.remove('fsrk-trade'); return; } render(); load().then(function () { if (on()) { render(); draw(); } }); }
  function show(k) {
    X.key = k || 'score'; X.all = false;
    try { if (typeof _atlasFlowKey !== 'undefined' && _atlasFlowKey && typeof toggleCommodityFlowOverlay === 'function') toggleCommodityFlowOverlay(''); } catch (e) {}
    if (typeof closePanel === 'function') { var sp = document.getElementById('sidepanel'); if (sp && !sp.classList.contains('hidden')) closePanel(); }
    if (window.FSSat && !on()) FSSat.setMode('risk'); else sync();
    if (typeof updateURL === 'function') updateURL({ flow: X.key === 'score' ? null : X.key });
  }
  document.addEventListener('fssat:mode', function () { sync(); if (!on() && typeof updateURL === 'function' && /[?&]flow=/.test(location.search)) updateURL({ flow: null }); });
  document.addEventListener('change', function (e) { if (e.target.closest && e.target.closest('#risk-panel') && e.target.tagName === 'SELECT') show(e.target.value || 'score'); });
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-fsrk],[data-fsrk-c],[data-fsrk-all],[data-fsrk-page]');
    var d = document.querySelector('#risk-panel>details[open]'); if (d && !(e.target.closest && e.target.closest('#risk-panel>details'))) d.open = false;
    if (!t) return;
    if (t.hasAttribute('data-fsrk')) { var k = t.getAttribute('data-fsrk'); show(k); var f = document.querySelector('#risk-panel [data-fsrk="' + k + '"]'); if (f && t.closest('#risk-panel')) f.focus({ preventScroll: true }); }
    else if (t.hasAttribute('data-fsrk-all')) { X.all = !X.all; rail(); }
    else if (t.hasAttribute('data-fsrk-page')) fsGoCrop(t.getAttribute('data-fsrk-page'));
    else { var c = typeof byISO === 'function' ? byISO(t.getAttribute('data-fsrk-c')) : null; if (c && typeof openPanel === 'function') openPanel(c); }
  });
  document.addEventListener('keydown', function (e) {
    var t = e.target; if (!t.closest || !t.closest('#risk-panel') || t.getAttribute('role') !== 'radio' || !/^Arrow(Left|Right|Up|Down)$/.test(e.key)) return;
    var i = MAIN.map(function (x) { return x[0]; }).indexOf(t.getAttribute('data-fsrk')); e.preventDefault();
    var k = MAIN[(i + (/Left|Up/.test(e.key) ? -1 : 1) + MAIN.length) % MAIN.length][0]; show(k); var f = document.querySelector('#risk-panel [data-fsrk="' + k + '"]'); if (f) f.focus();
  });
  function boot() {
    var p = new URLSearchParams(location.search).get('flow'); if (p && /^[a-z_]{3,20}$/.test(p)) X.key = p;
    /* A country report replaces the lines while it is open; they come back when it closes. */
    var sp = document.getElementById('sidepanel');
    if (sp && 'MutationObserver' in window) { var was = sp.classList.contains('hidden'); new MutationObserver(function () { var h = sp.classList.contains('hidden'); if (h && !was && on() && trade()) setTimeout(draw, 60); was = h; }).observe(sp, { attributes: true, attributeFilter: ['class'] }); }
    if (on()) sync();
  }
  window.FSRisk = { show: show, paint: paint, has: function (k) { return !!(X.tm && X.tm[k]); }, get key() { return X.key; }, refresh: function () { if (on()) rail(); },
    stateText: function () { return !on() || !trade() ? '' : X.key === 'risk' ? 'Trade at risk: crop levels of today with trade of the last full year. Sources: UN Comtrade, FAOSTAT, USDA PSD, FoodShield.' : label(X.key) + ' trade by country, ' + ((X.tm && X.tm[X.key] || {}).year || 'last full year') + '. Source: FAOSTAT Detailed Trade Matrix.'; } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
