/* FoodShield - Shock stress test and 2030 outlook: the parts both views share (2026-12-28).
   A score before and after is one row: a solid dot today, a dashed line, a ring for the modelled score, on one 0-100 scale.
   window.FSStress: page() opening block of the stress test, pick(id) runs a preset and shows it in the page, show() draws the last run,
   outlook(rows) the 2030 list,
   full(d) the full result in the side panel and balance()/compare() its supply figures. The engine stays in index.html (_simulateScenario, runScenarios, applyTrendProjection). */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var LINE = 76, STEPS = [[20, '#c3daf0', '20 and more'], [10, '#7fa2c4', '10-19'], [5, '#4d6a86', '5-9'], [1, '#2f4152', '1-4'], [-1e9, '#26262f', 'no rise']];
  var TOP = { id: 'featured', label: 'Top wheat suppliers stop exporting', meta: 'wheat +80%, each country loses its own top supplier, at 1.8 times full strength' };
  var cur = 'featured';
  var signed = function (v) { return (v > 0 ? '+' : '') + v; };
  var list = function (a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; };
  var plain = function (s) { return String(s || '').replace(/ · /g, ', '); };

  function track(a, b) {
    var lo = Math.min(a, b), hi = Math.max(a, b);
    return '<span class="st-t" aria-hidden="true"><i class="st-v"></i><i class="st-d" style="left:' + lo + '%;width:' + (hi - lo) + '%"></i><i class="st-a" style="left:' + a + '%"></i><i class="st-b" style="left:' + b + '%"></i></span>';
  }
  var HEAD = function (a, b) { return '<span>Country</span><span class="st-ax"><i style="left:0">0</i><i style="left:' + LINE + '%">' + LINE + '<em> Vulnerable</em></i><i style="left:100%">100</i></span><span class="n">' + a + '</span><span class="n">' + b + '</span><span class="n">Change</span>'; };

  var color = function (v) { return STEPS.find(function (s) { return v >= s[0]; })[1]; };
  var KEY = '<div class="st-key"><span>Points added to the score</span>' + STEPS.slice().reverse().map(function (s) { return '<span><i style="background:' + s[1] + '"></i>' + s[2] + '</span>'; }).join('') + '</div>';
  var preset = function () { return cur === 'featured' ? TOP : (typeof SCENARIO_PRESETS !== 'undefined' ? SCENARIO_PRESETS : []).find(function (x) { return x.id === cur; }); };
  var link = function (r) { return typeof fsCountryLink === 'function' ? fsCountryLink(r.iso, r.name) : esc(r.name); };
  var nations = function (rows) { return rows.filter(function (r) { return r.iso && r.iso.indexOf('US-') !== 0; }).sort(function (a, b) { return b.delta - a.delta; }); };
  var asOf = function () { var d = typeof fdrsDataDate === 'function' && fdrsDataDate(); return d ? ', data of ' + esc(typeof _cnDate === 'function' ? _cnDate(d) : d) : ''; };
  function bars(R, pick) {   // pick: a row chooses the country of the supply figures below
    return '<div class="st-rows"><div class="st-r st-h">' + HEAD('Today', 'After') + '</div>' + R.map(function (r) {
      var c = track(r.fdrs, r.newScore) + '<span class="n">' + r.fdrs + '</span><span class="n"><b>' + r.newScore + '</b></span><span class="n">' + signed(r.delta) + '</span>';
      return pick ? '<button type="button" class="st-r" data-stbal="' + esc(r.iso) + '" title="Supply figures for ' + esc(r.name) + '"><span class="st-n">' + esc(r.name) + '</span>' + c + '</button>' : '<div class="st-r"><span class="st-n">' + link(r) + '</span>' + c + '</div>';
    }).join('') + '</div>';
  }

  /* ---------- stress test ---------- */
  function page() {
    var P = [TOP].concat(typeof SCENARIO_PRESETS !== 'undefined' ? SCENARIO_PRESETS : []);
    return '<div class="st-main"><div class="st-pick" role="group" aria-label="Ready-made shocks">' + P.map(function (p) {
      return '<button type="button" data-stpick="' + esc(p.id) + '" aria-pressed="false"><b>' + esc(p.label) + '</b><span>' + esc(plain(p.meta)) + '</span></button>';
    }).join('') + '<a href="#scn-shocks-anchor" data-stbuild>Build your own below</a></div><div class="st-out" id="st-out" aria-live="polite"></div></div>';
  }
  function last() {
    if (cur === 'featured' && window.__featuredPreviewCache) return { rows: window.__featuredPreviewCache.all || [], sel: null };
    if (typeof _lastStressResults !== 'undefined' && _lastStressResults) return { rows: _lastStressResults, sel: _lastStressSelected || [] };
    return null;
  }
  function shocks(sel) {
    if (!sel) return TOP.meta;
    if (cur === 'ew-today' && _SCN_ISO_SCOPES[cur]) return 'Assumed production loss: Warning -10%, Alert -20%, in ' + list(Object.keys(_SCN_ISO_SCOPES[cur].w).map(_scnCountryName)) + '.';
    return sel.map(function (s) {
      var where = s.id === 'chokeclose' ? ((typeof CHOKEPOINTS !== 'undefined' ? CHOKEPOINTS : []).find(function (c) { return c.id === _scnChokepoint; }) || {}).name : null;
      if (s._param) { var v = String((_lastStressParams || {})[s.id]), o = _scnParamOptionList(s).find(function (q) { return String(q.value) === v; }); where = o && v !== String(s._param.defaultValue) ? o.label : null; }
      return s.label + ' ' + formatSev((_lastStressSeverity || {})[s.id], s.sevUnit) + (where ? (where.indexOf('(') < 0 ? ' (' + where + ')' : ', ' + where) : '');
    }).join(', ');
  }
  var AREA = { 'Sub-Saharan Africa': 'Africa', 'Southeast Asia': 'Asia', 'South Asia': 'Asia' };   // COUNTRIES mixes both spellings
  function say(R) {
    var over = R.filter(function (r) { return r.fdrs < LINE && r.newScore >= LINE; }), by = {}, top = R[0];
    if (!top || top.delta <= 0) return 'No score rises under this shock.';
    over.forEach(function (r) { var g = AREA[r.region] || r.region || 'Other'; by[g] = (by[g] || 0) + 1; });
    var where = Object.keys(by).sort(function (a, b) { return by[b] - by[a]; }).slice(0, 3).map(function (g) { return by[g] + ' in ' + g; }), left = over.length - where.reduce(function (a, w) { return a + parseInt(w, 10); }, 0); if (left) where.push(left + ' elsewhere');
    var rise = ' ' + esc(top.name) + ' rises most, from ' + top.fdrs + ' to ' + top.newScore + '.';
    if (!over.length) return 'No country crosses ' + LINE + ', the Vulnerable line.' + rise;
    return (over.length === 1 ? 'One more country reaches ' : over.length + ' more countries reach ') + LINE + ', the Vulnerable line' + (over.length > 1 ? ': ' + list(where) : '') + '.' + rise;
  }
  function show(own) {
    var box = document.getElementById('st-out'); if (!box) return;
    if (own) cur = 'own';
    document.querySelectorAll('[data-stpick]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-stpick') === cur)); });
    var L = last(); if (!L) { box.innerHTML = '<p class="st-s">Scores are still loading.</p>'; return; }
    var R = nations(L.rows), p = preset();
    var up = R.filter(function (r) { return r.delta > 0; }), holes = R.filter(function (r) { return r._dataHoles > 0; }).length, F = window.__featuredPreviewCache || {};
    box.innerHTML = '<h2>' + esc(p ? p.label : 'Your combination') + '</h2><p class="st-s">' + esc(shocks(L.sel)) + '</p><p class="st-say">' + say(R) + '</p>'
      + '<div class="st-map"></div>' + KEY + (up.length ? bars(up.slice(0, 8)) : '')
      + '<div class="st-act"><button type="button" class="st-go" data-stfull>Open the full result</button><button type="button" data-stbuild>Change the shocks</button></div>'
      + '<p class="st-s">Solid dot: score today. Ring: modelled score after the shock. Source: FoodShield country score' + asOf() + '.' + (R.length < 150 ? ' Only ' + R.length + (R.length === 1 ? ' country was' : ' countries were') + ' tested.' : '')
      + (holes ? ' ' + holes + (holes === 1 ? ' country lacks' : ' countries lack') + ' data for at least one of these shocks.' : '')
      + (cur === 'featured' ? (F.wheat2022 != null ? ' For scale: US wheat rose ' + F.wheat2022 + '% from February to May 2022 (World Bank Pink Sheet).' : '') + (F.dep50 ? ' ' + F.dep50 + ' countries import at least half the wheat they use (USDA PSD).' : '') + ' Loosely based on the 1973 US soybean embargo, the 2010 Russian ban and the 2022 Black Sea blockade; not fitted to them.' : '') + '</p>';
    map(box.querySelector('.st-map'), R, L.sel);
  }
  function map(box, R, sel) {
    if (!window.d3 || !window.FSGapMap) { box.remove(); return; }
    FSGapMap.geo().then(function (g) {
      if (!box.isConnected || !box.clientWidth) return;   // the hidden tab is drawn when it opens
      var W = Math.round(box.clientWidth), by = {}, pr = d3.geoNaturalEarth1().rotate([-11, 0]), o = '';
      R.forEach(function (r) { by[r.iso] = r; });
      pr.fitWidth(Math.min(W, 760), { type: 'Sphere' }); pr.translate([W / 2, pr.translate()[1]]); var t = pr.translate(); pr.translate([t[0], t[1] - pr([11, 78])[1]]); var H = Math.round(pr([11, -56])[1]), path = d3.geoPath(pr);
      g.features.forEach(function (f) {
        var iso = FSGapMap.isoOf(f), r = by[iso === 'KOS' ? 'XKX' : iso], d = iso === 'ATA' ? null : path(f); if (!d) return;
        o += '<path d="' + d + '" fill="' + (r ? color(r.delta) : '#17171d') + '"><title>' + esc(r ? r.name + ': ' + r.fdrs + ' to ' + r.newScore + ' (' + signed(r.delta) + ')' : (f.properties.ADMIN || '') + ': no score') + '</title></path>';
      });
      var pts = R.filter(function (r) { return r.delta > 0; }).slice(0, W < 520 ? 3 : 8).map(function (r) { var q = FSGapMap.home(r.iso); return q && { r: r, p: pr(q) }; }).filter(Boolean), used = pts.map(function (q) { return [q.p[0] - 5, q.p[1] - 5, q.p[0] + 5, q.p[1] + 5]; }), place = FSGapMap.placer(W, H, used, 110);
      var shut = (sel || []).some(function (s) { return s.id === 'chokeclose'; }) && (typeof CHOKEPOINTS !== 'undefined' ? CHOKEPOINTS : []).find(function (c) { return c.id === _scnChokepoint; });
      if (shut) { var x = pr([+shut.lng, +shut.lat]), S = (used.push([x[0] - 7, x[1] - 7, x[0] + 7, x[1] + 7]), place(x, shut.name.length * 6.6 + 50, 16)); o += '<path class="st-shut" d="M' + (x[0] - 5) + ' ' + (x[1] - 5) + 'l10 10m0-10l-10 10"/>' + (S ? FSGapMap.lead(x, S) + '<text x="' + S.x.toFixed(1) + '" y="' + (S.y + 4).toFixed(1) + '">' + esc(shut.name) + ' closed</text>' : ''); }
      pts.forEach(function (q) {
        var tx = q.r.name + ' ' + signed(q.r.delta), L = place(q.p, tx.length * 6.6 + 4, 16);
        o += '<circle cx="' + q.p[0].toFixed(1) + '" cy="' + q.p[1].toFixed(1) + '" r="3" class="gm-end"/>' + (L ? FSGapMap.lead(q.p, L) + '<text x="' + L.x.toFixed(1) + '" y="' + (L.y + 4).toFixed(1) + '">' + esc(q.r.name) + ' <tspan>' + signed(q.r.delta) + '</tspan></text>' : '');
      });
      box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="Map of the points this shock adds to each country score. The rows below give the largest.">' + o + '</svg>';
    }).catch(function () { window._geoPromise = null; box.innerHTML = '<p class="st-s">The world outline did not load, so the map is not drawn.</p>'; });
  }
  function pick(id) {
    cur = id; window._scnInline = true; setTimeout(function () { window._scnInline = false; }, 10000);   // a preset that finds nothing to run must not hide a later run
    document.querySelectorAll('.scn-armed-note').forEach(function (n) { n.remove(); });
    if (id === 'featured') runFeaturedScenario(); else applyScenarioPreset(id);
  }
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-stpick],[data-stfull],[data-stbuild],[data-stbal]'); if (!t) return;
    if (t.hasAttribute('data-stbal')) { scnBpSelectCountry(t.getAttribute('data-stbal')); document.getElementById('scn-bpsw-wrap').scrollIntoView({ block: 'start' }); return; }
    if (t.hasAttribute('data-stpick')) return pick(t.getAttribute('data-stpick'));
    ev.preventDefault();
    if (t.hasAttribute('data-stbuild')) { document.getElementById('scn-shocks-anchor').scrollIntoView({ block: 'start' }); return; }
    /* The panel is rebuilt with the tab, so an earlier run is drawn again before it opens. */
    var ready = function () { return document.getElementById('scn-results').style.display !== 'none'; };
    if (!ready()) { window._scnInline = true; if (cur === 'featured') runFeaturedScenario(); else if (cur === 'own') runScenarios(); else applyScenarioPreset(cur); window._scnInline = false; }
    if (ready()) openScenarioDrawer();
  });

  /* ---------- the full result, in the side panel ---------- */
  var mt = function (kt) { return kt >= 1000 ? (kt / 1000).toFixed(1) + ' million MT' : (Math.round(kt) * 1000).toLocaleString('en-GB') + ' MT'; };
  var usd = function (bn) { return bn >= 1 ? '$' + bn.toFixed(1) + ' billion' : '$' + Math.round(bn * 1000) + ' million'; };
  var pct = function (v) { return Math.min(100, Math.round(v * 100)) + '%'; };
  /* What gives first, from the rule in _scnBreakPoint. */
  function gives(b) {
    var pay = b.reservesMonths != null ? 'its foreign reserves cover ' + b.reservesMonths.toFixed(1) + ' months of imports' : 'judged by its economic access score', stock = b.stocks ? b.coverMonths.toFixed(1) + ' months of stock' : 'no stock on USDA\'s list';
    return { 'physical supply': ['Supply', 'It has ' + stock + ' and is short of money to switch sellers: ' + pay + '.'], 'import cost': ['The import bill', 'It has ' + stock + ', but paying more is hard: ' + pay + '.'],
      absorbed: ['Nothing at first', 'It can pay the higher bill: ' + pay + '.'], 'domestic production': ['Its own harvest', 'Only ' + pct(b.dependence) + ' of what it uses is imported.'] }[b.binding] || ['Not known', 'Stock or reserve figures are missing.'];
  }
  var when = function (m) { return m ? (typeof _cnDate === 'function' ? _cnDate(m) : m) : ''; };
  function balance(b, x) {   // b: _scnBreakPoint(), x: { resp, note, assumed }
    var g = gives(b), up = Math.round(b.shock * 100) + '%', row = function (k, v, s) { return '<dt>' + k + '</dt><dd>' + v + (s ? '<small>' + s + '</small>' : '') + '</dd>'; };
    return '<div class="sf-bal"><dl class="sf-dl">' + row('Imports', '<b>' + mt(b.imports) + '</b>', pct(b.dependence) + ' of the ' + mt(b.consumption) + ' it uses in a year')
      + (b.bill != null ? row('Import bill a year', '<b>' + usd(b.bill) + ' to ' + usd(b.billAfter) + '</b>', 'if ' + esc(b.commodity) + ' costs ' + up + ' more' + (x.assumed ? ' (assumed)' : '') + ', from $' + Math.round(b.price) + ' per MT') : '')
      + row('Stocks', '<b>' + (b.stocks ? b.coverMonths.toFixed(1) + ' months' : 'none listed') + '</b>', b.stocks ? mt(b.stocks) + ' at the end of the season' : 'by USDA')
      + row('Gives first', '<b>' + g[0] + '</b>', esc(g[1])) + '</dl><div>'
      + (x.resp ? '<p class="sf-p"><b>What it could do.</b> ' + x.resp + '</p>' : '') + (x.note || '')
      + '<p class="st-s">Source: USDA PSD, season ' + esc(b.year || 'not stated') + (b.priceMonth ? '; price from the World Bank Pink Sheet, ' + esc(when(b.priceMonth)) : '') + '. The bill assumes buyers take 0.2% less for each 1% the price rises.</p></div></div>';
  }
  function compare(L, key) {   // L: [{ iso, name, b }], b null when USDA has no balance
    return '<div class="sf-scroll"><table class="sf-t"><thead><tr><th>Country</th><th>' + esc(key) + ' imports</th><th>Share of use</th><th>Import bill</th><th>Stocks</th><th>Gives first</th><th></th></tr></thead><tbody>' + L.map(function (x) {
      var b = x.b, rm = '<td><button type="button" class="sf-x" aria-label="Remove ' + esc(x.name) + '" onclick="scnCmpRemoveCountry(\'' + esc(x.iso) + '\')">Remove</button></td>';
      return '<tr><th scope="row">' + esc(x.name) + '</th>' + (b ? '<td>' + mt(b.imports) + '</td><td>' + pct(b.dependence) + '</td><td>' + (b.bill != null ? usd(b.bill) + ' to ' + usd(b.billAfter) : 'no price') + '</td><td>' + (b.stocks ? b.coverMonths.toFixed(1) + ' months' : 'none listed') + '</td><td>' + gives(b)[0] + '</td>' : '<td colspan="5">USDA has no supply balance for it.</td>') + rm + '</tr>';
    }).join('') + '</tbody></table></div>';
  }
  function full(d) {
    var R = nations(d.rows), up = R.filter(function (r) { return r.delta > 0; }), p = preset(), B = d.bands, range = ['to 25', '26-50', '51-75', '76-88', '89 and up'], n = function (i, k) { return R.filter(function (r) { return riskLabel(r[k]) === B[i]; }).length; };
    var moved = R.filter(function (r) { return riskLabel(r.fdrs) !== riskLabel(r.newScore); }).length, avg = R.reduce(function (a, r) { return a + r.delta; }, 0) / (R.length || 1);
    var col = function (h, lede, rows) { return '<section><h3>' + h + '</h3>' + (lede ? '<p>' + lede + '</p>' : '') + (rows.length ? '<table class="sf-t"><tbody>' + rows.map(function (r) { return '<tr><th scope="row">' + r[0] + (r[2] ? '<small>' + r[2] + '</small>' : '') + '</th><td>' + r[1] + '</td></tr>'; }).join('') + '</tbody></table>' : '') + '</section>'; };
    return '<h2>' + esc(p ? p.label : 'Your combination') + '</h2><p class="st-s">' + esc(p && cur !== 'ew-today' ? p.meta.charAt(0).toUpperCase() + p.meta.slice(1) + '.' : shocks(d.sel)) + '</p><p class="st-say">' + say(R) + '</p>'
      + '<div class="st-act sf-no"><button type="button" class="st-go" onclick="scnPaintOnMap()">Show on the world map</button><button type="button" id="scn-copy-brief-btn" onclick="copyScenarioBrief()">Copy as text</button><button type="button" id="scn-share-btn" title="A link that repeats this run" onclick="scnCopyPermalink()">Copy link</button><button type="button" onclick="scnPrintBrief()">Print</button></div>' + d.params
      + '<div class="sf-two"><div><div class="st-map"></div>' + KEY + '<table class="sf-t sf-b"><thead><tr><th>Countries by score</th><th>Today</th><th>After</th></tr></thead><tbody>' + B.map(function (b, i) { return '<tr><th scope="row">' + b + ' <span>' + range[i] + '</span></th><td>' + n(i, 'fdrs') + '</td><td><b>' + n(i, 'newScore') + '</b></td></tr>'; }).join('') + '</tbody></table>'
      + '<p class="st-s">' + moved + ' of ' + R.length + ' countries and territories change group. The average score rises by ' + avg.toFixed(1) + ' points.</p></div><div>' + (up.length ? bars(up.slice(0, 12), !!d.balance) : '') + '<p class="st-s sf-no">Solid dot: today. Ring: modelled score after the shock.' + (d.balance ? ' Choose a row for its supply figures.' : '') + '</p></div></div>'
      + d.balance
      + '<div class="sf-three">' + col(d.buffersTrue ? 'Who barely moves' : 'Who moves least', d.buffers.length ? (d.buffersTrue ? 'Countries at 51 or more today whose score rises by 2 points at most.' : 'Every country at 51 or more today rises by over 2 points. These rise least.') : 'No country at 51 or more has full data for these shocks.', d.buffers.map(function (x) { return [link(x.c), x.c.fdrs + ' to ' + x.c.newScore, esc(x.why)]; }))
      + col('Who could sell more', esc(d.sellersNote), d.sellers.map(function (x) { return [x.c ? link(x.c) : esc(x.name), x.share != null ? x.share + '%' : signed(x.c.delta)]; }))
      + col('When it is felt', 'Our estimate, not fitted to past shocks.', d.when.map(function (w) { return [esc(w.phase), esc(w.when)]; })) + '</div>'
      + (d.traders.length ? '<section class="sf-tr"><h3>Traders present in the hardest-hit countries</h3><table class="sf-t"><tbody>' + d.traders.map(function (t) { return '<tr><th scope="row">' + esc(t.company) + '</th><td>' + esc(t.what) + '</td><td>' + t.badge + '</td></tr>'; }).join('') + '</tbody></table><p class="st-s">From company disclosures. No shipment volumes are known.</p></section>' : '')
      + '<p class="st-s">Source: FoodShield country score' + asOf() + '. A what-if, not a forecast. <button type="button" class="sf-x sf-no" onclick="scrollToMethodBadge()">How it is worked out</button></p>'
      + '<details class="fo-how"><summary>Formulas of these shocks</summary>' + d.sel.map(function (s) { return '<p><b>' + esc(s.label) + ' ' + esc(formatSev((_lastStressSeverity || {})[s.id], s.sevUnit)) + '</b><br>' + esc(s.formula) + '</p>'; }).join('') + '</details>';
  }
  function drawFull() { var b = document.querySelector('#scn-brief .st-map'); if (b && !b.firstChild && typeof _lastStressResults !== 'undefined' && _lastStressResults) map(b, nations(_lastStressResults), _lastStressSelected); }

  /* ---------- 2030 outlook ---------- */
  function outlook(rows) {
    return rows.map(function (c) {
      var a = Math.round(_fcToday(c)), d = f2030Delta(c);
      return '<button type="button" class="st-r" data-fcrow="' + esc(c.iso) + '" aria-pressed="' + (window._fcIso === c.iso) + '" onclick="renderForecastCountry(\'' + esc(c.iso) + '\')"><span class="st-n">' + esc(c.name) + '</span>' + track(a, c.f2030) + '<span class="n">' + a + '</span><span class="n"><b>' + c.f2030 + '</b></span><span class="n">' + signed(d) + '</span></button>';
    }).join('');
  }

  var st = document.createElement('style'); st.id = 'fs-stress-css';
  st.textContent = '#tab-scenario .viewswitch{margin-bottom:-4px;flex:none}.st-head{margin:0}.st-head h1,.st-head .page-title{margin:0 0 4px;font-size:30px;font-weight:600;line-height:1.25;letter-spacing:-.01em;color:var(--t1)}.st-lede{margin:0;font-size:14px;line-height:1.45;color:var(--t2);max-width:130ch}'
    + '.st-main{display:grid;grid-template-columns:288px minmax(0,1fr);gap:32px;margin-top:16px;align-items:start;color:var(--t1)}.st-pick{display:flex;flex-direction:column}.st-pick button{display:block;text-align:left;background:none;border:0;border-bottom:1px solid var(--b1);padding:9px 12px;color:var(--t1);cursor:pointer;font:inherit}.st-pick button:first-child{border-top:1px solid var(--b1)}.st-pick b{display:block;font-size:14px;font-weight:500;line-height:1.35}.st-pick span{display:block;font-size:12px;line-height:1.4;color:var(--t2)}.st-pick button:hover{background:var(--bg2)}.st-pick button[aria-pressed=true]{background:var(--bg3)}.st-pick a{font-size:13px;color:var(--accent);padding:10px 12px;text-underline-offset:3px}'
    + '.st-out{min-width:0}.st-out h2,.st-h2{margin:0;font-size:18px;font-weight:600;line-height:1.3;color:var(--t1)}.st-s{margin:2px 0 0;font-size:12px;line-height:1.5;color:var(--t2);max-width:100ch}.st-say{margin:10px 0 0;font-size:18px;font-weight:500;line-height:1.4;max-width:60ch;text-wrap:pretty}'
    + '.st-map{margin-top:12px;background:#0d0d12;border-radius:6px;overflow:hidden;min-height:180px}.st-map svg{display:block;max-width:100%;height:auto}.st-map path{stroke:#0d0d12;stroke-width:.5}.st-map text{font:400 12px Geist,sans-serif;fill:var(--t1);paint-order:stroke;stroke:#0d0d12;stroke-width:3.5px;stroke-linejoin:round;font-variant-numeric:tabular-nums}.st-map tspan{font-weight:600}.st-map .gm-end{fill:var(--t1);stroke:#0d0d12}.st-map .gm-lead{stroke:var(--t2);stroke-width:.7}'
    + '.st-key{display:flex;flex-wrap:wrap;gap:4px 14px;margin:8px 0 0;font-size:12px;color:var(--t2)}.st-key span{display:inline-flex;align-items:center;gap:6px}.st-key i{width:14px;height:10px}'
    + '.st-rows{margin-top:12px;font-variant-numeric:tabular-nums}.st-r{display:grid;grid-template-columns:minmax(110px,180px) minmax(0,1fr) 44px 44px 56px;gap:0 14px;align-items:center;width:100%;padding:7px 0;border:0;border-bottom:1px solid var(--b1);background:none;color:var(--t1);font:inherit;font-size:13px;line-height:1.35;text-align:left}.st-r .n{text-align:right}.st-r b{font-weight:600}.st-h{font-size:12px;color:var(--t2);border-bottom-color:var(--b2)}button.st-r{cursor:pointer}button.st-r:hover{background:var(--bg2)}button.st-r[aria-pressed=true]{background:var(--bg3)}'
    + '.st-t{position:relative;display:block;height:14px;margin:0 6px}.st-t i{position:absolute;top:50%}.st-t::before{content:"";position:absolute;inset:50% 0 auto;border-top:1px solid var(--b1)}.st-v{left:76%;top:-7px!important;height:28px;border-left:1px solid var(--b3)}.st-d{border-top:2px dashed var(--t2);margin-top:-1px}.st-a,.st-b{width:9px;height:9px;margin:-4.5px 0 0 -4.5px;border-radius:50%;box-sizing:border-box}.st-a{background:var(--t1)}.st-b{background:var(--bg1);border:2px solid var(--accent)}.st-ax{position:relative;display:block;height:16px;margin:0 6px}.st-ax i{position:absolute;transform:translateX(-50%);white-space:nowrap;font-style:normal}.st-ax i:first-child{transform:none}.st-ax i:last-child{transform:translateX(-100%)}'
    + '.st-act{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0 8px}.st-act button,.st-seg button{background:none;color:var(--t1);border:1px solid var(--b3);border-radius:3px;padding:7px 14px;font:inherit;font-size:13px;cursor:pointer}.st-act button:hover{border-color:var(--t2)}.st-act .st-go{background:var(--accent);border-color:var(--accent);color:var(--bg0);font-weight:500}.st-act .st-go:hover{filter:brightness(1.08)}'
    + '.st-pick :focus-visible,.st-pick button:focus-visible,.st-act button:focus-visible,.st-r:focus-visible,.st-seg button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}'
    + '.st-seg{display:inline-flex}.st-seg button{border-radius:0;color:var(--t2);padding:6px 12px}.st-seg button+button{border-left:0}.st-seg button:first-child{border-radius:3px 0 0 3px}.st-seg button:last-child{border-radius:0 3px 3px 0}.st-seg button[aria-pressed=true]{background:var(--b2);color:var(--t1);font-weight:500}'
    /* build your own: one compact line per shock, its settings only once it is ticked */
    + '#tab-scenario .st-build{display:flex;flex-wrap:wrap;gap:12px 24px;justify-content:space-between;align-items:flex-end;margin:40px 0 0}#tab-scenario .st-build>div:first-child{flex:1 1 420px}#tab-scenario .st-groups{columns:2;column-gap:40px;margin-top:16px}#tab-scenario .st-group{break-inside:avoid;margin:0 0 20px}#tab-scenario .st-group h3{margin:0;padding-bottom:6px;font-size:14px;font-weight:600;color:var(--t1)}#tab-scenario .st-group h3 span{font-size:12px;font-weight:400;color:var(--t2);margin-left:8px}'
    + '#tab-scenario .st-run{align-items:center;margin-top:16px;font-size:13px;color:var(--t2)}#tab-scenario .st-group .scn-card{display:grid;grid-template-columns:18px minmax(0,1fr);gap:0 12px;border:0!important;border-top:1px solid var(--b1)!important;padding:9px 0!important;min-height:0;transform:none!important}#tab-scenario .st-group .scn-card>*{grid-column:2;margin:0;min-width:0}#tab-scenario .st-group .scn-card>.scn-card-check{position:static;grid-column:1;grid-row:1/span 2;width:16px;height:16px;margin-top:2px}#tab-scenario .st-group .scn-card-head{display:flex;flex-direction:row;flex-wrap:nowrap;gap:10px;align-items:baseline;padding:0;margin:0}#tab-scenario .st-group .scn-card-title{font-size:14px;font-weight:500;padding:0;margin:0;flex:none}#tab-scenario .st-group .scn-card-desc{font-size:12px;line-height:1.45;color:var(--t2);}'
    + '#tab-scenario .st-group .scn-card:not(.active)>:is(.scn-choke-toggle,.scn-severity){display:none!important}#tab-scenario .st-group .scn-card.active>:is(.scn-choke-toggle,.scn-severity){margin-top:8px}'
    + '#tab-scenario .scn-active-bar{margin:12px 0 0;padding:10px 0;top:-26px}'
    /* 2030 outlook */
    + '.fo-top{display:flex;flex-wrap:wrap;gap:12px 24px;justify-content:space-between;align-items:flex-end}.fo-top label{font-size:13px;color:var(--t2);margin-right:10px}.fo-top select{min-width:240px;height:34px;background:var(--bg1);color:var(--t1);border:1px solid var(--b3);border-radius:3px;padding:0 8px;font:inherit;font-size:14px}.fo-say{margin:16px 0 0;font-size:18px;font-weight:500;line-height:1.4;color:var(--t1);max-width:62ch;text-wrap:pretty}'
    + '.fo-two{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:40px;margin-top:20px;align-items:start}.fo-two .st-r{grid-template-columns:minmax(96px,132px) minmax(0,1fr) 40px 40px 52px}.fo-two .st-r{padding-left:8px;padding-right:8px}.fo-two button.st-r{padding-top:8px;padding-bottom:8px}.fo-d{margin-top:16px;font-size:14px;line-height:1.5;color:var(--t1)}.fo-d h3{margin:0;font-size:18px;font-weight:600}.fo-d h4{margin:20px 0 4px;font-size:14px;font-weight:600}.fo-d p{margin:6px 0 0;max-width:68ch}.fo-d dl{display:grid;grid-template-columns:minmax(0,1fr) auto;margin:12px 0 0;font-size:13px;font-variant-numeric:tabular-nums}.fo-d dt,.fo-d dd{margin:0;padding:7px 0;border-bottom:1px solid var(--b1)}.fo-d dt{color:var(--t2);padding-right:16px}.fo-d dd{text-align:right}.fo-d dd small{display:block;font-size:12px;color:var(--t2)}.fo-d ul{margin:4px 0 0;padding-left:18px;font-size:13px}.fo-d li{margin-bottom:4px}.fo-d .fc-ask{margin:12px 16px 0 0}.fo-link{font-size:13px;color:var(--t2)}.fo-how{margin-top:20px;font-size:13px;color:var(--t2);line-height:1.55}.fo-how summary{cursor:pointer;padding:6px 0}.fo-how summary:hover{color:var(--t1)}.fo-how p{margin:6px 0 0;max-width:90ch}'
    /* the full result */
    + '.st-map .st-shut{stroke:var(--t1);stroke-width:2;fill:none}.scn-brief{color:var(--t1)}.scn-brief h2{margin:0;font-size:24px;font-weight:600;line-height:1.3;letter-spacing:-.01em}.scn-brief h3{margin:0 0 4px;font-size:16px;font-weight:600;line-height:1.35}.sf-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:32px;align-items:start;margin-top:12px}.sf-two .st-map{margin:0}.sf-two .st-rows{margin:0}.sf-two .st-r{grid-template-columns:minmax(84px,124px) minmax(0,1fr) 36px 36px 48px;gap:0 10px}.sf-two .st-ax em{display:none}'
    + '.sf-t{width:100%;border-collapse:collapse;font-size:13px;line-height:1.4;font-variant-numeric:tabular-nums}.sf-t th,.sf-t td{text-align:left;vertical-align:top;font-weight:400;padding:7px 12px 7px 0;border-bottom:1px solid var(--b1);color:var(--t1)}.sf-t thead th{font-size:12px;color:var(--t2);border-bottom-color:var(--b2)}.sf-t small,.sf-dl small{display:block;font-size:12px;line-height:1.45;color:var(--t2)}.sf-t b{font-weight:600}.sf-b{margin-top:16px}.sf-b td,.sf-b thead th+th,.sf-three td{text-align:right;padding-right:0;width:64px;white-space:nowrap}.sf-b th span{color:var(--t2)}.sf-scroll{overflow-x:auto}.sf-scroll .sf-t{min-width:640px}'
    + '.scn-bpsw-wrap{margin-top:32px;scroll-margin-top:12px}.sf-pick{display:flex;flex-wrap:wrap;gap:4px 16px;align-items:center;margin:4px 0 12px}.sf-pick>button{background:none;border:0;border-bottom:2px solid transparent;padding:6px 0;color:var(--t2);font:inherit;font-size:13px;cursor:pointer}.sf-pick>button:hover{color:var(--t1)}.sf-pick>button[aria-pressed=true]{color:var(--t1);border-bottom-color:var(--accent);font-weight:500}.sf-add{position:relative}.sf-add input{width:150px;height:30px;box-sizing:border-box;background:var(--bg1);color:var(--t1);border:1px solid var(--b3);border-radius:3px;padding:0 8px;font:inherit;font-size:13px}.sf-add input::placeholder{color:var(--t2)}.sf-dd{position:absolute;z-index:5;top:34px;left:0;min-width:200px;max-height:220px;overflow:auto;background:var(--bg2);border:1px solid var(--b3);border-radius:3px}.sf-dd[hidden]{display:none}.sf-dd button{display:block;width:100%;text-align:left;background:none;border:0;padding:7px 10px;color:var(--t1);font:inherit;font-size:13px;cursor:pointer}.sf-dd button:hover,.sf-dd button:focus{background:var(--bg3)}'
    + '.sf-bal{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:0 32px;align-items:start}.sf-t details{white-space:nowrap}.sf-t details ul{white-space:normal;margin:4px 0 0;padding-left:16px;min-width:260px}.sf-t summary{cursor:pointer;color:var(--accent);font-size:12px}.sf-dl{display:grid;grid-template-columns:112px minmax(0,1fr);margin:0;font-size:14px;line-height:1.45;font-variant-numeric:tabular-nums}.sf-dl dt,.sf-dl dd{margin:0;padding:8px 0;border-bottom:1px solid var(--b1)}.sf-dl dt{color:var(--t2);font-size:13px}.sf-dl b,.sf-p b{font-weight:600}.sf-p{margin:12px 0 0;font-size:14px;line-height:1.5;max-width:80ch}.sf-p a{color:var(--accent);text-underline-offset:2px}.sf-three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:32px;margin:36px 0 24px}.sf-three p{margin:0 0 8px;font-size:13px;line-height:1.45;color:var(--t2)}.sf-tr{margin:0 0 20px}.sf-x{background:none;border:0;padding:0;color:var(--accent);font:inherit;font-size:12px;cursor:pointer;text-decoration:underline;text-underline-offset:2px}'
    + '.scn-drawer .scn-drawer-modify{font-size:13px;border-color:var(--b3);border-radius:3px;color:var(--t1)}.scn-drawer .scn-drawer-close{background:none;border-color:var(--b3);border-radius:3px}.scn-drawer .scn-ew-note{background:none;border:0;border-bottom:1px solid var(--b2);border-radius:0;padding:0 0 12px;margin:0 0 20px;font-size:13px;max-width:90ch;color:var(--t2)}.sf-set{display:flex;flex-wrap:wrap;gap:8px 24px;margin:0 0 16px;font-size:13px;color:var(--t2)}.sf-set label{display:flex;align-items:center;gap:8px}.sf-set select{height:32px;max-width:100%;background:var(--bg1);color:var(--t1);border:1px solid var(--b3);border-radius:3px;padding:0 8px;font:inherit;font-size:13px}.scn-drawer :focus-visible{outline:2px solid var(--accent);outline-offset:2px}.is-copying :is(.sf-no,details,.st-map,.st-key,.st-rows){display:none!important}'
    + '@media(max-width:900px){.sf-two,.sf-three,.sf-bal{grid-template-columns:minmax(0,1fr);gap:24px}}@media(max-width:640px){.sf-dl{grid-template-columns:96px minmax(0,1fr)}.sf-two .st-r{grid-template-columns:92px minmax(0,1fr) 26px 28px 34px;gap:0 8px}.scn-brief h2{font-size:18px}}'
    + '.st-ax em{font-style:normal}@media(max-width:1000px){.st-main,.fo-two{grid-template-columns:minmax(0,1fr)}.st-pick{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 16px}#tab-scenario .st-groups{columns:1}}'
    + '@media(max-width:640px){.st-pick{grid-template-columns:minmax(0,1fr)}.st-r,.fo-two .st-r{grid-template-columns:92px minmax(0,1fr) 26px 28px 34px;gap:0 8px}.st-h .n:nth-child(4),.st-h .n:nth-child(3){font-size:11px}.st-h .n{font-size:11px}.st-ax i:not(:nth-child(2)),.st-ax em{display:none}.fo-top select{width:100%}.fo-top>div{flex:1 1 100%}.st-map{min-height:0}.st-seg button{padding:7px 9px}}';
  document.head.appendChild(st);
  /* Repeats the last run on the scores that have just loaded; false when nothing was run or the run is the reader's own. */
  function rerun() { if (cur === 'own' || typeof _lastStressResults === 'undefined' || !_lastStressResults) return false; pick(cur); return true; }
  window.FSStress = { rerun: rerun, page: page, show: show, pick: pick, outlook: outlook, head: HEAD, track: track, full: full, drawFull: drawFull, balance: balance, compare: compare, color: color, key: KEY };
})();
