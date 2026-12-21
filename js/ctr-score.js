/* Country & Flows: "How the risk score is built", the country data list and the extra header facts (r10, 21 Dec 2026).
   The score is never recomputed here. The parts come from FoodShieldScore.decomposition(c.c, c._sce), the same call
   js/fdrs.js makes for the displayed score; the total shown is c.fdrs_displayed (data/countries.json), else c.fdrs.
   Where the rounded parts do not add up exactly, a rounding note says so. Every input names its source and year.
   Globals from index.html: LIVE, COUNTRIES, FoodShieldScore, _cnDate, riskLabel, calibrationAnchors. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[–—]/g, '-').replace(/[&<>"']/g, function (x) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]; }); };
  var NAMES = ['Import dependence', 'Supplier concentration', 'Production trend', 'Food inflation', 'Climate', 'Conflict and logistics', 'Supply-chain exposure', 'Economic access', 'Grain buffer'];
  var fin = function (v) { return typeof v === 'number' && isFinite(v); };
  var dt = function (s) { return !s ? '' : /^MY/.test(String(s)) ? 'market year ' + String(s).slice(2) : (typeof _cnDate === 'function' ? _cnDate(s) : String(s)); };
  var short = function (s) { return String(s || '').split(/\s[(—-]\s?|\s\(/)[0].trim(); };
  var prov = function (c, f) { return (c._provenance || {})[f] || {}; };
  var live = function (k, iso) { return typeof LIVE !== 'undefined' && LIVE[k] ? LIVE[k][iso] || null : null; };
  var f1 = function (v) { return (Math.round(v * 10) / 10).toFixed(1); };
  var sg = function (v, d) { return (v > 0 ? '+' : v < 0 ? '-' : '') + (d ? Math.abs(v).toFixed(d) : Math.abs(v)); };
  var pctTxt = function (v) { return Math.round(v) + '%'; };

  /* Stocks-to-use across wheat, rice and maize, the basis grain_buffer is built on (USDA PSD). Null if any part is missing. */
  function stocks(iso) {
    var p = live('psd', iso); if (!p) return null;
    var s = 0, u = 0, y = null, n = 0;
    ['wheat', 'rice', 'corn'].forEach(function (k) { var r = p[k]; if (r && fin(r.stocks_kt) && r.consumption_kt > 0) { s += r.stocks_kt; u += r.consumption_kt; y = y || r.year; n++; } });
    return n && u > 0 ? { ratio: s / u, year: y, n: n } : null;
  }
  function importShare(c) {
    var sp = prov(c, 'import_dep').sub_provenance || {};
    return sp.imports_kt > 0 && sp.domestic_supply_kt > 0 ? { ratio: sp.imports_kt / sp.domestic_supply_kt, im: sp.imports_kt, sup: sp.domestic_supply_kt, year: prov(c, 'import_dep').as_of } : null;
  }
  var mt = function (kt) { return kt >= 1000 ? (kt / 1000).toFixed(1) + ' Mt' : Math.round(kt) + ' kt'; };

  /* Each component: what was measured, where from, and whether its sub-score blends in an earlier curated value. */
  function inputs(c) {
    var iso = c.iso, P = function (f) { return prov(c, f); }, out = [];
    var is = importShare(c);
    out[0] = { v: is ? pctTxt(is.ratio * 100) + ' of cereal supply imported (' + mt(is.im) + ' of ' + mt(is.sup) + ')' : '', src: (short(P('import_dep').source) || 'FoodShield dataset') + (P('import_dep').as_of ? ' ' + P('import_dep').as_of : ''), blend: !!is };
    var sc = P('supplier_conc').sub_provenance || {};
    out[1] = { v: fin(sc.hhi) ? 'HHI ' + sc.hhi.toFixed(2) + ' over its top ' + (sc.partners_observed || 5) + (sc.supplier_basis ? ' ' + sc.supplier_basis : '') + ' suppliers' : '', src: (short(P('supplier_conc').source) || 'FoodShield dataset') + (P('supplier_conc').as_of ? ' ' + P('supplier_conc').as_of : ''), blend: fin(sc.hhi) };
    var pt = P('prod_trend').sub_provenance || {};
    out[2] = { v: fin(pt.trend_pct_per_year) ? 'Food output ' + sg(pt.trend_pct_per_year, 1) + '% a year, ' + (pt.window || '') : '', src: 'FAOSTAT production index' + (P('prod_trend').as_of ? ' ' + P('prod_trend').as_of : ''), blend: fin(pt.trend_pct_per_year) };
    out[3] = { v: fin(c.fi) ? 'Food prices ' + sg(c.fi, 1) + '% on a year' : '', src: short(P('fi').source) + (P('fi').as_of ? ', ' + dt(P('fi').as_of) : '') };
    var nd = live('ndgain', iso), as = live('asap', iso), ck = live('cckp', iso), cs = [];
    if (nd) cs.push('ND-GAIN ' + (nd.year || '')); if (live('aqueduct', iso)) cs.push('WRI Aqueduct'); if (as) cs.push('JRC ASAP ' + dt(as.assessment_date)); if (ck) cs.push('World Bank CCKP ' + (ck.recent_window || ''));
    out[4] = { v: fin(c.crop_condition) ? 'Crop condition now ' + Math.round(c.crop_condition) + '/100 added on top' : '', src: cs.map(function (s) { return s.trim(); }).join(', ') + (fin(c.crop_condition) ? '; crop signals ' + dt(P('crop_condition').as_of) : ''), blend: !!(nd || as || ck) };
    var inf = live('inform', iso), wg = live('wgi', iso), lp = live('lpi', iso), cv = [], cr = [];
    if (inf && fin(inf.inform_risk)) { cv.push('INFORM risk ' + inf.inform_risk); cr.push('INFORM ' + (inf.year || '')); }
    if (wg && wg.rule_of_law && fin(wg.rule_of_law.value)) { cv.push('rule of law ' + wg.rule_of_law.value); cr.push('WGI ' + (wg.rule_of_law.year || wg.year || '')); }
    if (lp && lp.overall && fin(lp.overall.value)) { cv.push('LPI ' + lp.overall.value); cr.push('LPI ' + (lp.overall.year || '')); }
    out[5] = { v: cv.join(', '), src: cr.map(function (s) { return s.trim(); }).join(', '), blend: cv.length >= 2 };
    var pw = (live('psd', iso) || {}).wheat;
    out[6] = { v: 'Trade dependence on wheat, rice and maize', src: 'USDA PSD' + (pw && pw.year ? ' ' + pw.year : '') + ', computed live' };
    out[7] = { v: 'Currency, reserves, debt service, income', src: short(P('econ_access').source).replace(/\s*\+.*$/, '') + (P('econ_access').as_of ? ', oldest input ' + P('econ_access').as_of : '') };
    var st = stocks(iso);
    out[8] = { v: st ? 'Stocks ' + pctTxt(st.ratio * 100) + ' of a year\'s use' : '', src: 'USDA PSD' + (P('grain_buffer').as_of ? ' ' + dt(P('grain_buffer').as_of) : '') };
    return out;
  }
  /* The parts, in display order, and the totals as stored. */
  function parts(c) {
    var d = FoodShieldScore.decomposition(c.c, c._sce);
    var shown = fin(c.fdrs_displayed) ? c.fdrs_displayed : c.fdrs;
    /* 2026-12-21 review: base and nowcast from the same publication as the shown score (fdrs_displayed_base,
       fdrs_nowcast_delta); the page's live recomputation only where those are missing. */
    var raw = fin(c._fdrsRaw) ? c._fdrsRaw : d.score;
    var base = fin(c.fdrs_displayed_base) ? c.fdrs_displayed_base : fin(c._fdrsStructural) ? c._fdrsStructural : raw;
    var now = fin(c.fdrs_nowcast_delta) ? c.fdrs_nowcast_delta : fin(c._fdrsAdj) ? c._fdrsAdj : shown - base;
    var rows = d.components.map(function (v, i) { return { i: i, name: NAMES[i], v: v, w: d.weights[i], pts: d.contributions[i] }; })
      .filter(function (r) { return r.v !== null; }).sort(function (a, b) { return b.pts - a.pts; });
    var sum = rows.reduce(function (s, r) { return s + r.pts; }, 0) + d.amp;
    return { d: d, rows: rows, missing: d.components.map(function (v, i) { return v === null ? NAMES[i] : null; }).filter(Boolean), amp: d.amp, sum: sum, raw: raw, base: base, now: now, shown: shown,
      us: /^US-/.test(c.iso || '') };
  }
  function median(a) { a = a.slice().sort(function (x, y) { return x - y; }); var n = a.length; return n ? (n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2) : null; }
  /* World and region medians of the same displayed score (fdrs_displayed, else the live fdrs); the region only when it holds
     5 or more countries. US states are left out. */
  var shownOf = function (x) { return fin(x.fdrs_displayed) ? x.fdrs_displayed : x.fdrs; };
  function peers(c) {
    var all = (typeof COUNTRIES !== 'undefined' ? COUNTRIES : []).filter(function (x) { return x && !/^US-/.test(x.iso) && fin(shownOf(x)); });
    if (all.length < 20) return null;
    var reg = all.filter(function (x) { return x.region && x.region === c.region; });
    return { world: median(all.map(shownOf)), n: all.length, region: reg.length >= 5 ? median(reg.map(shownOf)) : null, rn: reg.length, rname: c.region };
  }
  var NOW = { conflict_kick: 'conflict', psd_shortfall: 'USDA supply shortfall', fx_shock: 'currency', ipc_pressure: 'IPC phase', fews_kick: 'FEWS NET phase', caseload_kick: 'people in need', displacement_kick: 'displacement', global_food_kick: 'world food prices', inflation_shock: 'food inflation', weather_kick: 'weather', flood_kick: 'floods', governance_drag: 'governance', inform_amp: 'INFORM' };
  function nowDrivers(iso) {
    var n = live('nowcast', iso), cm = n && n.components; if (!cm) return '';
    return Object.keys(cm).filter(function (k) { return fin(cm[k]) && Math.abs(cm[k]) >= 0.5 && NOW[k]; }).sort(function (a, b) { return Math.abs(cm[b]) - Math.abs(cm[a]); }).slice(0, 3)
      .map(function (k) { return NOW[k] + ' ' + sg(Math.round(cm[k] * 10) / 10); }).join(', ');
  }

  function bar(c, P, pe) {
    var x = 0, segs = '', labs = '';
    P.rows.forEach(function (r, k) {
      var w = Math.max(0, r.pts);
      segs += '<span class="sc-seg' + (k % 2 ? ' is-alt' : '') + '" style="left:' + x.toFixed(2) + '%;width:' + w.toFixed(2) + '%" title="' + esc(r.name + ': ' + f1(r.pts) + ' points') + '"></span>';
      if (w >= 7) labs += '<span class="sc-lab" style="left:' + x.toFixed(2) + '%;width:' + w.toFixed(2) + '%">' + esc(r.name.split(' ')[0]) + ' ' + f1(r.pts) + '</span>';
      x += w;
    });
    if (P.amp > 0.05) { segs += '<span class="sc-seg is-amp" style="left:' + x.toFixed(2) + '%;width:' + P.amp.toFixed(2) + '%" title="Amplifier: ' + f1(P.amp) + ' points"></span>'; x += P.amp; }
    var b = P.base;
    if (P.now > 0) segs += '<span class="sc-seg is-now" style="left:' + b + '%;width:' + P.now + '%" title="Nowcast, modelled: +' + P.now + ' points"></span>';
    if (P.now < 0) segs += '<span class="sc-seg is-cut" style="left:' + (b + P.now) + '%;width:' + (-P.now) + '%" title="Nowcast, modelled: ' + P.now + ' points"></span>';
    var tick = function (v, t, cls) { return v == null ? '' : '<span class="sc-tick ' + cls + '" style="left:' + v + '%">' + (t ? '<b>' + esc(t) + '</b>' : '') + '</span>'; };
    return '<figure class="sc-bar" aria-label="' + esc(c.name + ' risk score ' + P.shown + ' of 100, built from ' + P.rows.length + ' weighted parts') + '"><div class="sc-labs">' + labs + '</div>'
      + '<div class="sc-track">' + segs + '<span class="sc-end" style="left:' + P.shown + '%"></span></div>'
      + '<div class="sc-axis"><span style="left:0">0</span><span style="left:50%">50</span><span style="left:100%">100</span>' + tick(P.shown, 'Score ' + P.shown, 'is-score')
      + (pe ? tick(pe.world, '', 'is-peer') + (pe.region != null ? tick(pe.region, '', 'is-peer') : '') : '') + '</div></figure>';
  }
  function section(c) {
    if (!window.FoodShieldScore || !Array.isArray(c.c)) return '<p class="ctr-note">The score parts are not loaded.</p>';
    var P = parts(c), I = inputs(c), pe = peers(c), top = P.rows[0];
    var W = P.d.weights, eq = NAMES.map(function (n, i) { return W[i].toFixed(2) + ' × ' + n.toLowerCase(); }).join(' + ');
    var lede = esc(c.name) + ' scores ' + P.shown + ' out of 100' + (top ? '; ' + top.name.toLowerCase() + ' adds the most, ' + f1(top.pts) + ' points' : '') + '.'
      + (pe ? ' The world median is ' + pe.world + (pe.region != null ? ', ' + esc(pe.rname) + ' ' + pe.region : '') + '.' : '');
    var nd = nowDrivers(c.iso), when = c.fdrs_displayed_at ? dt(c.fdrs_displayed_at) : '';
    var trs = P.rows.map(function (r) {
      var x = I[r.i] || {};
      return '<tr><th scope="row">' + esc(r.name) + '</th><td class="sc-in">' + esc(x.v || 'Sub-score only') + '</td><td class="n">' + Math.round(r.v) + (x.blend ? '<sup>*</sup>' : '') + '</td><td class="n">' + r.w.toFixed(2) + '</td><td class="n"><b>' + f1(r.pts) + '</b></td><td class="sc-src">' + esc(x.src || '') + '</td></tr>';
    }).join('')
      + '<tr class="is-amp"><th scope="row">Amplifier</th><td class="sc-in">Import dependence × economic access</td><td class="n"></td><td class="n"></td><td class="n"><b>' + f1(P.amp) + '</b></td><td class="sc-src">FoodShield, max 6</td></tr>'
      + (P.us && P.base !== P.raw ? '<tr><th scope="row">US state blend</th><td class="sc-in">0.7 × food insecurity score + 0.3 × ' + P.raw + '</td><td></td><td></td><td class="n"><b>' + P.base + '</b></td><td class="sc-src">Feeding America</td></tr>' : '')
      + '<tr class="is-now"><th scope="row">Nowcast, modelled</th><td class="sc-in">' + esc(nd || 'No live signal moved it') + '</td><td></td><td></td><td class="n"><b>' + sg(P.now) + '</b></td><td class="sc-src">FoodShield nowcast' + (when ? ', ' + esc(when) : '') + '</td></tr>'
      + '<tr class="is-tot"><th scope="row">Risk score</th><td class="sc-in">' + esc(typeof riskLabel === 'function' ? riskLabel(P.shown) : '') + '</td><td></td><td></td><td class="n"><b>' + P.shown + '</b></td><td class="sc-src">' + (when ? 'Published ' + esc(when) : '') + '</td></tr>';
    var round = Math.abs(P.sum - P.raw) >= 0.05 ? 'The parts add to ' + f1(P.sum) + '; the score rounds this to ' + P.raw + '.' : '';
    var bn = P.base + P.now;
    if (bn !== P.shown) round += (round ? ' ' : '') + 'Base ' + P.base + ' and nowcast ' + sg(P.now) + ' add to ' + bn + '; the score shown is ' + P.shown
      + (bn > 100 || bn < 0 ? ', held to 0-100.' : ', as published' + (when ? ' ' + esc(when) : '') + '.');
    var notes = ['Sub-scores run 0-100, higher is more exposed. Each part = weight × sub-score' + (P.d.observedWeight < 0.999 ? ', rescaled over the ' + Math.round(P.d.observedWeight * 100) + '% of weight that has data (missing: ' + esc(P.missing.join(', ')) + ')' : '') + '.',
      '* Blended: import dependence, supplier concentration and production trend keep 40% of an earlier curated value; climate and conflict keep 40% of theirs.',
      'Amplifier = 6 × import dependence / 100 × economic access / 100, at most 6 points.',
      'The nowcast is modelled from live signals, bounded to -10 and +35. It is not a forecast.'];
    return '<p class="ctr-lead sc-ans">' + lede + '</p>' + bar(c, P, pe)
      + '<p class="sc-key"><span><i class="k-part"></i>Weighted parts</span><span><i class="k-amp"></i>Amplifier</span><span><i class="k-now"></i>Nowcast, modelled</span>' + (pe ? '<span><i class="k-peer"></i>Medians: world ' + pe.world + (pe.region != null ? ', ' + esc(pe.rname) + ' ' + pe.region : '') + '</span>' : '') + (round ? '<span>' + round + '</span>' : '') + '</p>'
      + '<p class="sc-eq"><span>Risk score = round(</span>' + esc(eq) + ' + amplifier) + nowcast</p>'
      + '<div class="ctr-tbl-wrap"><table class="sc-t"><thead><tr><th>Part</th><th>This country</th><th class="n">Sub-score</th><th class="n">Weight</th><th class="n">Points</th><th>Source</th></tr></thead><tbody>' + trs + '</tbody></table></div>'
      + '<details class="ctr-more"><summary>Notes on the arithmetic</summary><div class="ctr-more-body"><ul class="sc-notes">' + notes.map(function (n) { return '<li>' + n + '</li>'; }).join('') + '</ul></div></details>';
  }

  /* Country data the page did not show yet: compact rows, each with its source and date. */
  function facts(c) {
    var P = function (f) { return prov(c, f); }, li = [];
    var add = function (k, v, s) { if (v) li.push('<div class="sd-r"><dt>' + k + '</dt><dd>' + v + (s ? '<span class="sd-s">' + esc(s) + '</span>' : '') + '</dd></div>'); };
    var cal = [['wheat', c.w], ['maize', c.m], ['rice', c.r]].filter(function (x) { return fin(x[1]) && x[1] > 0; }).sort(function (a, b) { return b[1] - a[1]; });
    add('Calories from', cal.map(function (x) { return esc(x[0]) + ' ' + Math.round(x[1]) + '%'; }).join(', '), 'FAOSTAT Food Balance Sheets ' + (P('w').as_of || ''));
    var is = importShare(c);
    add('Cereal imports', is ? pctTxt(is.ratio * 100) + ' of supply (' + mt(is.im) + ')' : '', 'FAOSTAT ' + (is ? is.year : ''));
    add('Net food trade', fin(c.net) ? (c.net >= 0 ? 'Exporter, +' : 'Importer, -') + '$' + (Math.abs(c.net) >= 1000 ? (Math.abs(c.net) / 1000).toFixed(1) + ' bn' : Math.round(Math.abs(c.net)) + ' M') : '', 'FAOSTAT ' + (P('net').as_of || ''));
    var pt = P('prod_trend').sub_provenance || {};
    add('Food production', fin(pt.trend_pct_per_year) ? sg(pt.trend_pct_per_year, 1) + '% a year, ' + esc(pt.window || '') : '', 'FAOSTAT production index ' + (P('prod_trend').as_of || ''));
    var st = stocks(c.iso);
    add('Grain stocks', st ? pctTxt(st.ratio * 100) + ' of a year\'s use (wheat, rice, maize)' : '', st ? 'USDA PSD ' + st.year : '');
    add('Economic access', fin(c.econ_access) ? Math.round(c.econ_access) + '/100 fragility (currency, reserves, debt, income)' : '', 'WDI, UNDP; oldest input ' + (P('econ_access').as_of || ''));
    add('Food inflation', fin(c.fi) ? sg(c.fi, 1) + '% on a year' : '', short(P('fi').source) + ', ' + dt(P('fi').as_of));
    add('Crop condition', fin(c.crop_condition) ? Math.round(c.crop_condition) + '/100 stress at tracked growing regions' : '', 'FoodShield crop signals, ' + dt(P('crop_condition').as_of));
    var a = typeof calibrationAnchors === 'function' ? calibrationAnchors(c) || {} : {};
    add('Child stunting', fin(a.stunting_pct) ? a.stunting_pct + '% (wasting ' + (fin(a.wasting_pct) ? a.wasting_pct + '%' : 'n/a') + ')' : '', 'World Bank, via the WFP country feed');
    return li.length ? '<dl class="sd-list">' + li.join('') + '</dl>' : '<p class="ctr-note">No further country data on record.</p>';
  }

  /* Extra header facts (r10): drivers, import dependence, main supplier, grain stocks. Cells as factRow builds them. */
  function headCells(c, cell) {
    var out = [], when = function (s) { return s ? ' <span class="cv-when">' + esc(s) + '</span>' : ''; };
    var is = importShare(c);
    out.push(cell('Cereal imports', is ? pctTxt(is.ratio * 100) + ' of supply' + when('FAOSTAT ' + is.year) : '<span class="cv-none">No FAOSTAT balance</span>'));
    var pk = window.CtrFlows ? CtrFlows.pick(c) : null, r = pk && pk.imports.filter(function (x) { return x.canState && x.partners[0]; })[0];
    out.push(cell('Main supplier', r ? esc(r.partners[0].name) + ', ' + Math.round(r.partners[0].t / r.t * 100) + '% of ' + esc(r.label.toLowerCase()) + when('FAOSTAT ' + r.year) : '<span class="cv-none">' + (window.FSTrade && FSTrade.ready(c.iso) ? 'No traced main supplier' : 'Loading trade') + '</span>', 'ctr-fact-sup'));
    var st = stocks(c.iso);
    out.push(cell('Grain stocks', st ? pctTxt(st.ratio * 100) + ' of a year\'s use' + when('USDA PSD ' + st.year) : '<span class="cv-none">No USDA balance</span>'));
    var fp = prov(c, 'fi');
    out.push(cell('Food inflation', fin(c.fi) && fp.quality_flag !== 'outlier' ? sg(c.fi, 1) + '% on a year' + when(short(fp.source).split(' ')[0] + ', ' + dt(fp.as_of)) : '<span class="cv-none">No sourced reading</span>'));
    return out;
  }
  /* "Largest parts: import dependence 15.6, supplier concentration 8.0 points", under the score in the header. */
  function drivers(c) {
    try { var P = parts(c); return P.rows.slice(0, 2).map(function (r) { return r.name.toLowerCase() + ' ' + f1(r.pts); }).join(', '); } catch (e) { return ''; }
  }
  window.CtrScore = { section: section, facts: facts, parts: parts, inputs: inputs, peers: peers, headCells: headCells, drivers: drivers, stocks: stocks };
})();
