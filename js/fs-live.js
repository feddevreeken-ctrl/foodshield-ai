/* 2026-12-26 - Watch > Prices and sources > Prices (?tab=livedata). Three questions, biggest mover first:
   1. which world prices moved (World Bank Pink Sheet, monthly averages; FAO Food Price Index),
   2. where staple food costs more in local shops (FAO GIEWS FPMA, retail series only),
   3. which straits that food passes through have fewer dry-bulk ships (IMF PortWatch).
   Every change names its period. A price whose newest month is behind the rest of the sheet is dimmed and says its month. */
(function () {
  'use strict';
  var GOODS = [['wheat', 'Wheat', 'wheat'], ['maize', 'Maize', 'corn'], ['rice', 'Rice', 'rice'], ['soybeans', 'Soybeans', 'soybeans'],
    ['sugar', 'Sugar', 'sugar', 1], ['palm_oil', 'Palm oil', 'palm_oil', 1], ['coffee', 'Coffee', 'coffee', 1], ['cocoa', 'Cocoa'], ['urea', 'Urea fertilizer']];
  var PARTS = [['fpi', 'All food'], ['cereals', 'Cereals'], ['oils', 'Vegetable oils'], ['dairy', 'Dairy'], ['meat', 'Meat'], ['sugar', 'Sugar']];
  var S = { by: 'yoy' };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var pct = function (v, d) { if (v == null || !isFinite(v)) return 'n/a'; var t = Math.abs(v).toFixed(d == null ? 1 : d); return (+t === 0 ? '' : v > 0 ? '+' : '-') + t + '%'; };
  var mon = function (m) { return typeof _monthLabel === 'function' ? _monthLabel(m) : m; };
  var day = function (d) { return typeof _distHumanDate === 'function' ? _distHumanDate(d) : d; };
  var country = function (iso) { return iso === 'EU27' ? 'European Union' : (typeof _nameFromISO === 'function' && _nameFromISO(iso)) || iso; };
  var shift = function (m, n) { var k = +m.slice(0, 4) * 12 + +m.slice(5, 7) - 1 + n; return Math.floor(k / 12) + '-' + String(k % 12 + 1).padStart(2, '0'); };

  /* The changes of one monthly series: on the month, on the year, and against the mean of the last 60 months.
     A comparison month that is not in the series gives null, never the nearest month. */
  function changes(history, field) {
    var h = (history || []).filter(function (x) { return x && x.month && isFinite(x[field]) && x[field] != null; }), n = h[h.length - 1];
    if (!n) return null;
    var at = function (m) { var x = h.filter(function (y) { return y.month === m; })[0]; return x && +x[field] ? (n[field] / x[field] - 1) * 100 : null; };
    var w = h.slice(-60), mean = w.reduce(function (s, x) { return s + +x[field]; }, 0) / w.length;
    return { month: n.month, value: +n[field], mom: at(shift(n.month, -1)), yoy: at(shift(n.month, -12)), avg: w.length === 60 ? (n[field] / mean - 1) * 100 : null,
      from: h[0].month, avgFrom: w[0].month, points: h.map(function (x) { return +x[field]; }) };
  }
  /* The three largest importers of a crop. A country whose figure is from an older marketing year is left out. */
  function importers(psd, key) {
    var L = Object.keys(psd || {}).map(function (iso) { var b = (psd[iso] || {})[key]; return b && b.imports_kt > 0 ? { iso: iso, kt: b.imports_kt, year: +(b._year_imports_kt || b.year) } : null; }).filter(Boolean);
    var y = Math.max.apply(null, L.map(function (r) { return r.year; }));
    return L.filter(function (r) { return r.year === y; }).sort(function (a, b) { return b.kt - a.kt; }).slice(0, 3);
  }
  function byMove(rows, k) { return rows.slice().sort(function (a, b) { return (b[k] == null ? -1 : Math.abs(b[k])) - (a[k] == null ? -1 : Math.abs(a[k])); }); }
  /* The staple price of a country after general inflation. Left out: wholesale-only countries (a mill price is not a shop price)
     and a real figure that would need general prices to have fallen more than 10% in a year (a rebased price index, not a price move). */
  function staples(fpma) {
    var out = [], odd = [];
    Object.keys(fpma || {}).forEach(function (iso) {
      var v = fpma[iso], r = v && v.staple_price_real_yoy_pct, n = v && v.staple_price_yoy_pct;
      if (!v || v.price_type !== 'retail' || r == null || n == null) return;
      if ((1 + n / 100) / (1 + r / 100) - 1 < -0.1) { odd.push(iso); return; }
      out.push({ iso: iso, real: r, nominal: n, month: v.latest_month, n: v.n_series });
    });
    return { rows: out.sort(function (a, b) { return b.real - a.real; }), odd: odd };
  }
  /* Straits on a recorded food route with enough ships to compare: at least 3 dry-bulk ships a day is usual. Usual = the same weeks of 2019-2023. */
  function straits(pw, flows) {
    return Object.keys(pw || {}).filter(function (k) { return (flows || {})[k === 'bosporus' ? 'turkish_straits' : k]; }).map(function (k) {
      var v = pw[k], a = (v.transits_per_day || {}).dry_bulk, b = (v.usual_transits_per_day || {}).dry_bulk, c = (v.vs_usual || {}).dry_bulk_pct;
      return a != null && b >= 3 && c != null ? { name: v.name, now: a, was: b, change: c, window: v.window, base: v.usual_years } : null;
    }).filter(Boolean).sort(function (a, b) { return Math.abs(b.change) - Math.abs(a.change); });
  }

  /* A change bar: left of the line is a fall, right a rise. All bars of one list share one scale. */
  function scale(vals) { var v = vals.filter(function (x) { return x != null && isFinite(x); }); return { lo: Math.min.apply(null, [0].concat(v)), hi: Math.max.apply(null, [0].concat(v)) }; }
  function bar(v, sc) {
    var span = sc.hi - sc.lo || 1, z = -sc.lo / span * 100, w = v == null ? 0 : Math.abs(v) / span * 100;
    return '<span class="lv-b" aria-hidden="true"><i class="' + (v < 0 ? 'is-dn' : 'is-up') + '" style="left:' + (v < 0 ? z - w : z).toFixed(1) + '%;width:' + w.toFixed(1) + '%"></i><u style="left:' + z.toFixed(1) + '%"></u></span>';
  }
  function line(p) {
    if (p.length < 2) return '';
    var mn = Math.min.apply(null, p), sp = Math.max.apply(null, p) - mn || 1;
    return '<svg class="lv-l" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><path d="M' + p.map(function (y, i) { return (i / (p.length - 1) * 100).toFixed(1) + ' ' + (26 - (y - mn) / sp * 24).toFixed(1); }).join('L') + '"/></svg>';
  }
  var KEYS = [['mom', 'month'], ['yoy', 'year'], ['avg', '5-year average']];
  function priceRow(r, k, sc, newest, noAvg) {
    var old = r.month !== newest;
    return '<tr class="' + (old ? 'is-old' : '') + '"><th scope="row">' + esc(r.name) + (old ? '<em>Last price ' + esc(mon(r.month)) + '</em>' : '') + (r.sub ? '<small>' + r.sub + '</small>' : '') + '</th>' +
      '<td class="n lv-v">' + r.price + '</td><td class="lv-bar">' + (old ? '' : bar(r[k], sc)) + '</td>' +
      KEYS.filter(function (x) { return !(noAvg && x[0] === 'avg'); }).map(function (x) { return '<td class="n lv-c' + (x[0] === k ? ' is-k' : '') + '">' + pct(r[x[0]]) + '<span>vs ' + (x[0] === 'avg' ? '5-year average' : mon(shift(r.month, x[0] === 'mom' ? -1 : -12))) + '</span></td>'; }).join('') +
      '<td class="lv-ln">' + line(r.points) + '</td></tr>';
  }
  function priceTable(cap, unit, rows, k, newest, noAvg) {
    var live = rows.filter(function (r) { return r.month === newest; }), sc = scale(live.map(function (r) { return r[k]; })), r0 = live[0] || rows[0];
    var head = { mom: 'vs ' + mon(shift(newest, -1)), yoy: 'vs ' + mon(shift(newest, -12)), avg: 'vs 5-year average' };
    return '<table class="lv-t' + (noAvg ? ' is-fao' : '') + '"><caption class="ew-sr">' + cap + '</caption><thead><tr><th scope="col">' + mon(newest) + '</th><th scope="col" class="n">' + unit + '</th><td></td>' +
      KEYS.filter(function (x) { return !(noAvg && x[0] === 'avg'); }).map(function (x) { return '<th scope="col" class="n' + (x[0] === k ? ' is-k' : '') + '">' + head[x[0]] + '</th>'; }).join('') + '<th scope="col" class="lv-ln">Since ' + mon(r0.from) + '</th></tr></thead><tbody>' +
      rows.map(function (r) { return priceRow(r, k, sc, newest, noAvg); }).join('') + '</tbody></table>';
  }
  function good(key, name, crop, more) {
    var g = ((LIVE.pink_sheet || {}).series || {})[key], c = g && changes(g.history, 'value'); if (!c) return null;
    var kg = /\/kg/i.test(g.unit || ''), L = crop ? importers(more ? LIVE.psd_more : LIVE.psd, crop) : [];
    c.key = key; c.name = name || String(g.label || key).trim(); c.imp = L;
    c.usd = c.value * (kg ? 1000 : 1);   /* one price unit on the site: US$ a MT */
    c.price = c.usd.toLocaleString('en-GB', { maximumFractionDigits: c.usd < 1000 ? 1 : 0 });
    if (L.length) c.sub = 'Largest importers: ' + L.map(function (r) { return esc(country(r.iso)); }).join(', ');
    return c;
  }
  function world() {
    var all = (LIVE.pink_sheet || {}).series || {}, main = GOODS.map(function (g) { return good(g[0], g[1], g[2], g[3]); }).filter(Boolean), have = GOODS.map(function (g) { return g[0]; });
    var rest = Object.keys(all).filter(function (k) { return have.indexOf(k) < 0; }).map(function (k) { return good(k); }).filter(Boolean);
    var newest = main.map(function (r) { return r.month; }).sort().pop();
    return { main: main, rest: rest, newest: newest };
  }
  function worldHtml(W) {
    var k = S.by, order = function (rows) { var f = rows.filter(function (r) { return r.month === W.newest; }), o = rows.filter(function (r) { return r.month !== W.newest; }); return byMove(f, k).concat(o); };
    return priceTable('World prices, largest change first', 'US$ a MT', order(W.main), k, W.newest) +
      (W.rest.length ? '<details class="ew-fold" data-lv-rest' + (S.rest ? ' open' : '') + '><summary>' + W.rest.length + ' more products</summary>' + priceTable('More world prices, largest change first', 'US$ a MT', order(W.rest), k, W.newest) + '</details>' : '');
  }
  function lede(W, F) {
    var f = F && changes(F.series, 'fpi'), t = W.main.filter(function (r) { return r.month === W.newest && r.yoy != null; }), top = byMove(t, 'yoy')[0];
    var dir = function (v) { return Math.abs(v) < 0.05 ? 'did not change' : (v > 0 ? 'rose ' : 'fell ') + Math.abs(v).toFixed(1) + '%'; };
    var a = f && f.mom != null ? 'World food prices ' + dir(f.mom) + ' in ' + mon(f.month) + (f.yoy != null ? ' and are ' + Math.abs(f.yoy).toFixed(1) + '% ' + (f.yoy < 0 ? 'below' : 'above') + ' ' + mon(shift(f.month, -12)) : '') + '.' : 'The FAO Food Price Index is not loaded.';
    var b = top ? esc(top.name) + ' moved most: <b>' + pct(top.yoy) + '</b> on the year, to US$' + top.price + ' a MT.' + (top.imp.length > 1 ? ' ' + top.imp.slice(0, -1).map(function (r) { return esc(country(r.iso)); }).join(', ') + ' and ' + esc(country(top.imp[top.imp.length - 1].iso)) + ' import the most ' + esc(top.name.toLowerCase()) + '.' : '') : 'The World Bank prices are not loaded.';
    return '<div class="ds-top"><p class="ew-ans">' + a + '</p><p class="ew-ans2">' + b + '</p></div>';
  }
  function staplesHtml() {
    var L = staples(LIVE.fpma_prices), up = L.rows; if (!up.length) return '<section class="lv-s"><h2 class="ew-cl-h3">Staple food in local shops</h2><p class="ew-ft">The FAO local price file is not loaded.</p></section>';
    var sc = scale(up.map(function (r) { return r.real; })), newest = up.map(function (r) { return r.month; }).sort().pop();
    var row = function (r) {
      var old = r.month < shift(newest, -2);
      return '<li class="' + (old ? 'is-old' : '') + '"><span class="lv-w">' + esc(country(r.iso)) + '</span>' + bar(r.real, sc) + '<b>' + pct(r.real, 0) + '</b><small>' + pct(r.nominal, 0) + ' before inflation, ' + esc(mon(r.month)) + '</small></li>';
    };
    var rose = up.filter(function (r) { return r.real >= 0.5; }).length, odd = L.odd.map(country).join(', ');
    return '<section class="lv-s"><h2 class="ew-cl-h3">Staple food in local shops</h2><p class="lv-p">Change on the year after general inflation. Up in ' + rose + ' of ' + up.length + ' countries.</p><ol class="lv-m">' + up.slice(0, 6).map(row).join('') + '</ol>' +
      (up.length > 6 ? '<details class="ew-fold"><summary>' + (up.length - 6) + ' more countries</summary><ol class="lv-m">' + up.slice(6).map(row).join('') + '</ol></details>' : '') +
      '<p class="ew-ft">FAO GIEWS FPMA. Median of the retail series for cereals, flour, bread and cassava, newest month against the same month a year earlier.' + (odd ? ' Left out because the inflation figure behind it cannot be right: ' + esc(odd) + '.' : '') + '</p></section>';
  }
  function straitsHtml() {
    var cf = LIVE.chokepoint_flows || {}, L = straits(LIVE.portwatch, cf.chokepoints || (cf.data || {}).chokepoints); if (!L.length) return '<section class="lv-s"><h2 class="ew-cl-h3">Dry-bulk ships on food routes</h2><p class="ew-ft">The ship counts are not loaded.</p></section>';
    var sc = scale(L.map(function (r) { return r.change; })), w = String(L[0].window).split('..'), y = L[0].base || [];
    return '<section class="lv-s"><h2 class="ew-cl-h3">Dry-bulk ships on food routes</h2><p class="lv-p">Ships a day, ' + esc(day(w[0])) + ' to ' + esc(day(w[1])) + ', against the same days in ' + (y.length ? esc(y[0]) + '-' + esc(y[y.length - 1]) : 'earlier years') + '.</p><ol class="lv-m">' +
      L.map(function (r) { return '<li><span class="lv-w">' + esc(r.name) + '</span>' + bar(r.change, sc) + '<b>' + pct(r.change, 0) + '</b><small>' + r.now.toFixed(1) + ' a day, usual ' + r.was.toFixed(1) + '</small></li>'; }).join('') + '</ol>' +
      '<p class="ew-ft">IMF PortWatch, estimated from ship signals. These ships carry grain and fertilizer, and also ore and coal.</p></section>';
  }
  function faoHtml(F) {
    var rows = PARTS.map(function (p) { var c = F && changes(F.series, p[0]); if (!c) return null; c.name = p[1]; c.price = c.value.toFixed(1); return c; }).filter(Boolean); if (!rows.length) return '';
    var m = rows[0].month;
    return '<section class="lv-s"><h2 class="ew-cl-h3">FAO Food Price Index</h2>' + '<p class="lv-u">' + mon(m) + ', 2014-2016 = 100</p>' + priceTable('FAO Food Price Index and its parts', '2014-2016 = 100', rows.slice(0, 1).concat(byMove(rows.slice(1), 'yoy')), 'yoy', m, true) +
      '<p class="ew-ft">FAO, monthly, not corrected for inflation. Bars show the change from ' + mon(shift(m, -12)) + '.</p></section>';
  }
  function render() {
    var el = document.getElementById('live-data-body'); if (!el || typeof LIVE === 'undefined') return;
    var P = LIVE.pink_sheet || {}, F = LIVE.ffpi, W = world(), up = P.dataset_updated_on && !isNaN(Date.parse(P.dataset_updated_on + ' UTC')) ? day(new Date(P.dataset_updated_on + ' UTC').toISOString()) : '';
    var yr = (W.main.filter(function (r) { return r.imp.length; })[0] || { imp: [] }).imp[0], avgFrom = (W.main[0] || {}).avgFrom;
    el.innerHTML = lede(W, F) + (W.main.length ? '<div class="lv-k" role="group" aria-label="Compare world prices with">Compare with ' +
        [['yoy', 'a year ago'], ['mom', 'a month ago'], ['avg', 'the 5-year average']].map(function (b) { return '<button type="button" data-lv="' + b[0] + '" aria-pressed="' + (S.by === b[0]) + '">' + b[1] + '</button>'; }).join('') + '</div><p class="lv-u">' + mon(W.newest) + ', US$ a MT</p><div id="lv-world">' + worldHtml(W) + '</div>' +
        '<p class="ew-ft">World Bank Pink Sheet, average price of the month in US$, not corrected for inflation' + (up ? '; sheet updated ' + esc(up) : '') + '.' + (avgFrom ? ' The 5-year average covers ' + mon(avgFrom) + ' to ' + mon(W.newest) + '.' : '') + (yr ? ' Importers: USDA PSD, marketing year ' + yr.year + '/' + String(yr.year + 1).slice(2) + '.' : '') + ' Each small line has its own scale.</p>' : '') +
      '<div class="lv-2">' + staplesHtml() + straitsHtml() + '</div>' + faoHtml(F) +
      '<p class="lv-go">Crops under stress are in <a href="/?tab=warning" data-lv-go="warning">Early warning</a>; export bans and other events are in <a href="/?tab=disturbances" data-lv-go="disturbances">Disturbances</a>.</p>';
    el.onclick = function (e) {
      var b = e.target.closest('[data-lv]'), a = e.target.closest('[data-lv-go]');
      if (b) { S.by = b.dataset.lv; el.querySelectorAll('[data-lv]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); }); document.getElementById('lv-world').innerHTML = worldHtml(world()); }
      if (a && !e.metaKey && !e.ctrlKey && typeof showTab === 'function') { e.preventDefault(); showTab(a.dataset.lvGo, document.querySelector('.subnav-btn[data-tab="' + a.dataset.lvGo + '"]')); }
    };
    if (!S.bound) { S.bound = true; el.addEventListener('toggle', function (e) { if (e.target.hasAttribute('data-lv-rest')) S.rest = e.target.open; }, true); }
    /* Sugar, palm oil and coffee importers sit in a second USDA file that is only read here and in the country report. */
    if (!LIVE.psd_more && !S.asked && typeof _fetchDataOptional === 'function') {
      S.asked = true;
      _fetchDataOptional('usda_psd_more').then(function (x) { LIVE.psd_more = (x && x.data) || null; if (LIVE.psd_more && document.getElementById('lv-world')) render(); });
    }
  }
  window.FSLive = { render: render, changes: changes, importers: importers, staples: staples, straits: straits, byMove: byMove, pct: pct, shift: shift, bar: bar, scale: scale };
})();
