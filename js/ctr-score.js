/* Country & Flows: "How the risk score is built" (24 Dec 2026: read against a typical country; the arithmetic is in a fold).
   The score is never recomputed here. The parts come from FoodShieldScore.decomposition(c.c, c._sce), the same call
   js/fdrs.js makes for the displayed score; the total shown is c.fdrs_displayed (data/countries.json), else c.fdrs.
   Each part stands next to the median points of the same part over all countries: above it pushes the score up, below it holds it down.
   Globals from index.html: LIVE, COUNTRIES, FoodShieldScore, _cnDate, riskLabel, commodityTradeDependency, commodityTradeBasis, _nameFromISO. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[–—]/g, '-').replace(/[&<>"']/g, function (x) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]; }); };
  /* PLAIN = the name a reader sees; NAMES = the name in the formula, the header and the method page. */
  var PLAIN = ['Cereals bought abroad', 'Reliance on a few suppliers', 'Weak growth in food output', 'Rising food prices', 'Climate and crop stress', 'Conflict and transport trouble', 'Staples bought abroad, crop by crop', 'Trouble paying for imports', 'Low grain stocks'];
  var low = function (t) { return t.charAt(0).toLowerCase() + t.slice(1); };
  var NAMES = ['Import dependence', 'Supplier concentration', 'Production trend', 'Food inflation', 'Climate', 'Conflict and logistics', 'Supply-chain exposure', 'Economic access', 'Grain buffer'];
  var fin = function (v) { return typeof v === 'number' && isFinite(v); };
  var dt = function (s) { return !s ? '' : /^MY/.test(String(s)) ? 'market year ' + String(s).slice(2) : (typeof _cnDate === 'function' ? _cnDate(s) : String(s)); };
  var short = function (s) { return String(s || '').split(/\s[(—-]\s?|\s\(/)[0].trim(); };
  var prov = function (c, f) { return (c._provenance || {})[f] || {}; };
  var live = function (k, iso) { return typeof LIVE !== 'undefined' && LIVE[k] ? LIVE[k][iso] || null : null; };
  var f1 = function (v) { return (Math.round(v * 10) / 10).toFixed(1); };
  var sg = function (v) { return (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v); };

  /* Stocks-to-use across wheat, rice and maize, the basis grain_buffer is built on (USDA PSD), with the score's own rules: rows before
     PSD_MIN_YEAR are left out (Poland's own rows end in 1998) and an EU member without a current row reads the EU-27 figure. */
  function stocks(iso) {
    var sum = function (p) {
      var s = 0, u = 0, y = null;
      ['wheat', 'rice', 'corn'].forEach(function (k) { var r = p && p[k]; if (r && r.year >= FoodShieldScore.PSD_MIN_YEAR && fin(r.stocks_kt) && r.consumption_kt > 0) { s += r.stocks_kt; u += r.consumption_kt; y = y ? Math.min(y, r.year) : r.year; } });
      return u > 0 ? { ratio: s / u, year: y } : null;
    };
    var own = sum(live('psd', iso)); if (own) return own;
    var eu = FoodShieldScore.EU27.indexOf(iso) >= 0 ? sum(live('psd', 'EU27')) : null;
    return eu ? { ratio: eu.ratio, year: eu.year, eu: true } : null;
  }
  function importShare(c) {
    var sp = prov(c, 'import_dep').sub_provenance || {};
    return sp.imports_kt > 0 && sp.domestic_supply_kt > 0 ? { ratio: sp.imports_kt / sp.domestic_supply_kt, im: sp.imports_kt, sup: sp.domestic_supply_kt, year: prov(c, 'import_dep').as_of } : null;
  }
  /* The newest answer to the same question: USDA's current season, when it has wheat, rice and maize for that country. EU members have no row of
     their own and keep the food balance above. The score itself stays on importShare, the figure it is built from. */
  function buys(c) {
    var p = live('psd', c.iso), R = ['wheat', 'rice', 'corn'].map(function (k) { return p && p[k]; }), s = importShare(c), of = function (r, tail) {
      return { ratio: r, text: r > 1 ? 'imports more wheat, maize and rice than it uses, and sells part on' + tail : 'buys ' + (r <= 0.2 ? 'only ' : '') + Math.round(100 * r) + '% of its wheat, maize and rice abroad' + tail }; };
    var ok = FoodShieldScore.EU27.indexOf(c.iso) < 0 && R.every(function (r) { return r && r.quality_flag !== 'stale' && r.year === R[0].year && fin(r.imports_kt) && r.consumption_kt > 0; });
    if (ok) return of(R.reduce(function (t, r) { return t + r.imports_kt; }, 0) / R.reduce(function (t, r) { return t + r.consumption_kt; }, 0), ' in ' + season(R[0].year) + ' (USDA forecast)');
    return s ? of(s.ratio, /^\d{4}/.test(String(s.year)) ? ' (' + String(s.year).slice(0, 4) + ')' : '') : null;
  }
  var season = function (y) { return y + '/' + String(+y + 1).slice(2); };
  var mt = function (kt) { return kt >= 1000 ? (kt / 1000).toFixed(1) + ' million MT' : (Math.round(kt) * 1000).toLocaleString('en-GB') + ' MT'; };

  var weeks = function (ratio) { var w = Math.round(ratio * 52); return w >= 52 ? 'more than a year' : w < 1 ? 'less than a week' : 'about ' + w + ' week' + (w === 1 ? '' : 's'); };
  var nameOf = function (n) { return /^[A-Z]{3}$/.test(n || '') && typeof _nameFromISO === 'function' ? _nameFromISO(n) : n; };
  var words = function (a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; };
  /* Each part in plain words with its real input. est = the share of the part that is FoodShield's earlier hand-set estimate, from the same
     rules as scripts/build_countries_dataset.py (parts 0-3) and js/fdrs.js (parts 4-5): 0.4 where a feed is blended in, 1 where there is none. */
  /* The bars above count tonnes, this source counts money: where the two shares differ, both are named. */
  function byWeight(c, sup, crop, val) {
    var r = null; try { r = window.FSTrade && FSTrade.ready(c.iso) ? FSTrade.row(c, crop, 'import') : null; } catch (e) { return ''; }
    var p = r && r.canState && (r.partners || []).filter(function (x) { return x.iso === sup || x.name === nameOf(sup); })[0];
    return p && Math.abs(100 * p.share - val) >= 3 ? ' (' + Math.round(100 * p.share) + '% by weight' + (r.year ? ' in ' + r.year : '') + ')' : '';
  }
  function inputs(c) {
    var iso = c.iso, P = function (f) { return prov(c, f); }, out = [], old = 'No current source: FoodShield\'s own earlier estimate.';
    var add = function (t, src, est) { out.push({ t: t || old, src: t ? src : '', est: est }); };
    var fed = function (f) { return P(f).quality_flag === 'sourced'; };
    var is = importShare(c);
    add(is && fed('import_dep') ? Math.round(is.ratio * 100) + '% of its cereal supply comes from abroad: ' + mt(is.im) + ' of ' + mt(is.sup) + '.' : '', 'FAOSTAT ' + (is && is.year || ''), is && fed('import_dep') ? 0.4 : 1);
    var top = Array.isArray(c.supPct) && c.supPct[0] > 0 && Array.isArray(c.suppliers) ? c.suppliers[0] : '', basis = String(P('supPct')._supplier_basis || '').replace('corn', 'maize').replace(/_/g, ' ');
    var sup = top ? nameOf(top) + ' sells it ' + Math.round(c.supPct[0]) + '% of its ' + (basis ? basis + ' imports' : 'main import') + ' by value' + byWeight(c, c.suppliers[0], basis, c.supPct[0]) + '.' : '';
    add(sup ? sup + (fed('supplier_conc') ? '' : ' The points still come from FoodShield\'s earlier estimate.') : '', (function (n, y) { return n.indexOf(y) < 0 ? n + ' ' + y : n; })(short(P('supPct').source), String(P('supPct').as_of || '')), fed('supplier_conc') ? 0.4 : 1);
    var pt = P('prod_trend').sub_provenance || {}, tr = pt.trend_pct_per_year;
    add(fin(tr) && fed('prod_trend') ? 'It ' + (Math.abs(tr) < 0.05 ? 'produced about the same amount of food each year' : (tr > 0 ? 'grew ' : 'shrank ') + Math.abs(tr).toFixed(1) + '% a year') + ', ' + (pt.window || '') + '.' : '', 'FAOSTAT', fed('prod_trend') ? 0.4 : 1);
    var fi = fin(c.fi) && fed('fi');
    add(fi ? 'Food costs ' + (Math.abs(c.fi) < 0.05 ? 'the same as' : Math.abs(c.fi).toFixed(1) + '% ' + (c.fi > 0 ? 'more than' : 'less than')) + ' a year ago (' + dt(P('fi').as_of) + ').' : '', short(P('fi').source), fi ? 0 : 1);
    var nd = live('ndgain', iso), aq = live('aqueduct', iso), as = live('asap', iso), ck = live('cckp', iso), n = 0, cs = [];
    if (nd && fin(nd.food_vulnerability)) { n++; cs.push('ND-GAIN ' + (nd.year || '')); }
    if (aq && (aq.water_stress || aq.drought_risk)) n++; if (aq && aq.flood_risk) n++; if (aq) cs.push('WRI Aqueduct');
    if (as && as.stress_score != null) { n++; cs.push('JRC ASAP'); } if (ck && ck.warming_c != null) { n++; cs.push('World Bank'); }
    var blend = !!(nd && fin(nd.food_vulnerability) && n >= 2), crop = fin(c.crop_condition) ? Math.round(c.crop_condition) : null;
    add((blend ? 'Water shortage, floods, warming and how exposed its farming is.' : 'FoodShield\'s own earlier estimate of climate risk.') + (crop == null ? '' : crop > 0 ? ' Crops under stress now (' + crop + ' out of 100, ' + dt(P('crop_condition').as_of) + ') add to it.' : ' No crop stress adds to it now.'), (blend ? cs : []).concat(crop != null ? ['FoodShield crop signals'] : []).join(', '), blend ? 0.4 : 1);
    var inf = live('inform', iso), wg = live('wgi', iso), lp = live('lpi', iso), cv = [], cr = [];
    if (inf && fin(inf.inform_risk)) { cv.push('crisis risk ' + inf.inform_risk + ' out of 10'); cr.push('INFORM ' + (inf.year || '')); }
    if (wg && wg.rule_of_law && fin(wg.rule_of_law.value)) { cv.push('rule of law ' + (wg.rule_of_law.value < 0 ? 'below' : 'above') + ' the world average'); cr.push('World Bank ' + (wg.rule_of_law.year || '')); }
    if (lp && lp.overall && fin(lp.overall.value)) { cv.push('logistics ' + lp.overall.value + ' out of 5'); cr.push('LPI ' + (lp.overall.year || '')); }
    var t5 = words(cv); add(cv.length >= 2 ? t5.charAt(0).toUpperCase() + t5.slice(1) + '.' : '', cr.join(', '), cv.length >= 2 ? 0.4 : 1);
    var dep = [], bl = false, guess = false;
    /* est 1 here means no USDA balance: read from the list of crops the country buys and sells. */
    if (typeof commodityTradeDependency === 'function' && typeof commodityTradeBasis === 'function') [['Wheat', 'wheat'], ['Maize', 'maize'], ['Rice', 'rice']].forEach(function (x) {
      var v = commodityTradeDependency(c, x[0]), b = commodityTradeBasis(c, x[0]) || ''; if (!fin(v)) return;
      if (/^psd/.test(b)) { dep.push(v + '% of its ' + x[1]); bl = bl || b === 'psd-eu27'; } else guess = true;
    });
    add(dep.length ? 'A second import measure that looks at each crop apart: imports cover ' + words(dep) + (bl ? ', read from the EU as a whole' : '') + '.' : guess ? 'Estimated from the list of crops it buys and sells.' : '', dep.length ? 'USDA, latest season' : 'FoodShield', dep.length ? 0 : 1);
    var e = P('econ_access').sub_provenance || {}, bk = typeof LIVE !== 'undefined' && LIVE.wdi_bulk && LIVE.wdi_bulk[iso] || {}, hd = live('hdi', iso), ev = [], ey = [];
    var rs = bk['FI.RES.TOTL.MO'], ds = bk['DT.TDS.DECT.EX.ZS'], inc = hd && hd.gnipc;
    if (e.debt === 'sourced' && ds && fin(ds.value)) { ev.push('debt payments take ' + Math.round(ds.value) + '% of export income'); ey.push(ds.year); }
    if (e.reserves === 'sourced' && rs && fin(rs.value)) { ev.push('reserves cover ' + (rs.value < 1.5 ? rs.value.toFixed(1) : Math.round(rs.value)) + ' months of imports'); ey.push(rs.year); }
    if (e.fx === 'sourced') ev.push('the currency lost over 5% in a year');
    if (e.income === 'sourced' && inc && fin(inc.value) && ev.length < 3) { ev.push('income is $' + (Math.round(inc.value / 100) * 100).toLocaleString('en-GB') + ' a head'); ey.push(inc.year); }
    var t7 = words(ev); add(t7 ? t7.charAt(0).toUpperCase() + t7.slice(1) + '.' : 'Built from income, debt, reserves and the currency.', 'World Bank, UNDP' + (ey.length ? ' ' + Math.min.apply(null, ey) + (Math.min.apply(null, ey) !== Math.max.apply(null, ey) ? '-' + Math.max.apply(null, ey) : '') : ''), 0);
    var st = stocks(iso);
    add(st && !st.ratio ? 'USDA records no stocks, and the score counts that as empty stores.' : st ? (st.eu ? 'EU stores hold ' : 'Its stores hold ') + weeks(st.ratio) + ' of use, ' + Math.round(st.ratio * 100) + '% of a year.' : 'Built from USDA stocks.', 'USDA' + (st ? ' ' + st.year : ''), 0);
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
      us: /^US-/.test(c.iso || ''), blend: /^US-/.test(c.iso || '') && base !== raw };
  }
  function median(a) { a = a.slice().sort(function (x, y) { return x - y; }); var n = a.length; return n ? (n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2) : null; }
  /* "worse than 3 in 4": the largest plain fraction the count supports, so it never says more than the data. */
  var FR = [[0.9, '9 in 10'], [0.8, '4 in 5'], [0.75, '3 in 4'], [2 / 3, '2 in 3'], [0.6, '3 in 5']];
  function fraction(share) { var f = FR.filter(function (x) { return share >= x[0]; })[0]; return f ? f[1] : ''; }
  /* v against the other values: a = share of them less exposed, b = share more exposed, pos = 0-100 with ties split. */
  function rank(v, others, inv) {
    var n = others.length, a = others.filter(function (x) { return inv ? x > v : x < v; }).length, b = others.filter(function (x) { return inv ? x < v : x > v; }).length;
    return { n: n, a: a / n, b: b / n, less: a, more: b, pos: 100 * (a + (n - a - b) / 2) / n };
  }
  /* World and region medians of the same displayed score (fdrs_displayed, else the live fdrs), and the median points of every part;
     the region only when it holds 5 or more countries. A US state is compared with the other states. */
  var isUS = function (x) { return /^US-/.test(x.iso || ''); };
  var shownOf = function (x) { return fin(x.fdrs_displayed) ? x.fdrs_displayed : x.fdrs; };
  /* Who a country is compared with: every country of 1 million people or more (small islands import nearly everything and would set the
     "typical" country otherwise). Four small ones have no population in the World Bank file. A US state is compared with the other states. */
  var SMALL = { FSM: 1, NIU: 1, PLW: 1, BES: 1 }, regionName = function (x) { return typeof regionOf === 'function' ? regionOf(x) : x.region; };
  function pool(c) {
    var us = isUS(c), W = typeof LIVE !== 'undefined' && LIVE.wdi_bulk || {};
    return (typeof COUNTRIES !== 'undefined' ? COUNTRIES : []).filter(function (x) {
      if (!x || isUS(x) !== us) return false; if (us) return true;
      var p = ((W[x.iso] || {})['SP.POP.TOTL'] || {}).value; return fin(p) ? p >= 1e6 : !SMALL[x.iso];
    });
  }
  function peers(c) {
    var us = isUS(c), all = pool(c).filter(function (x) { return fin(shownOf(x)); });
    if (all.length < 20) return null;
    var reg = us ? [] : all.filter(function (x) { return regionName(x) && regionName(x) === regionName(c); }), D = all.filter(function (x) { return Array.isArray(x.c); }).map(function (x) { return FoodShieldScore.decomposition(x.c, x._sce); });
    var med = function (f) { return median(D.map(f).filter(fin)); };
    return { world: Math.round(median(all.map(shownOf))), n: all.length, region: reg.length >= 5 ? Math.round(median(reg.map(shownOf))) : null, rname: regionName(c), rank: rank(shownOf(c), all.filter(function (x) { return x.iso !== c.iso; }).map(shownOf)),
      parts: NAMES.map(function (n, k) { return med(function (d) { return d.contributions[k]; }); }), amp: med(function (d) { return d.amp; }),
      people: us ? median(all.map(function (x) { return x._usMmgFI; }).filter(fin)) : null };
  }
  var NOW = { conflict_kick: 'conflict', psd_shortfall: 'USDA supply shortfall', fx_shock: 'currency', ipc_pressure: 'IPC phase', fews_kick: 'FEWS NET phase', caseload_kick: 'people in need', displacement_kick: 'displacement', global_food_kick: 'world food prices', inflation_shock: 'food inflation', weather_kick: 'weather', flood_kick: 'floods', governance_drag: 'governance', inform_amp: 'INFORM' };
  /* The live signals with at least half a point, largest first, by name. Their caps overlap, so no points are given per signal. */
  function nowDrivers(iso, up) {
    var n = live('nowcast', iso), cm = n && n.components; if (!cm) return '';
    return words(Object.keys(cm).filter(function (k) { return fin(cm[k]) && (up ? cm[k] >= 0.5 : cm[k] <= -0.5) && NOW[k]; }).sort(function (a, b) { return Math.abs(cm[b]) - Math.abs(cm[a]); }).slice(0, 3).map(function (k) { return NOW[k]; }));
  }

  /* "higher than 3 in 4 countries": the same words in the header and in the section. */
  function standing(c, pe) {
    pe = pe || peers(c); if (!pe) return '';
    var hi = fraction(pe.rank.a), lo = fraction(pe.rank.b), them = isUS(c) ? 'states' : 'countries';
    return hi ? 'higher than ' + hi + ' ' + them : lo ? 'lower than ' + lo + ' ' + them : 'close to a typical ' + (isUS(c) ? 'state' : 'country');
  }
  function section(c) {
    if (!window.FoodShieldScore || !Array.isArray(c.c)) return '<p class="ctr-note">The score parts are not loaded.</p>';
    var P = parts(c), I = inputs(c), pe = peers(c), when = c.fdrs_displayed_at ? dt(c.fdrs_displayed_at) : '', k0 = P.blend ? 0.3 : 1, name = esc(c.name);
    var them = P.us ? 'states' : 'countries', typ = P.us ? 'typical state' : 'typical country';
    var max = P.blend ? 70 : Math.max(25, 5 * Math.ceil(Math.abs(P.now) / 5));   /* one points axis for every bar */
    var row = function (r) {
      var over = r.typ == null ? 0 : r.pts - r.typ;
      return '<li class="sb-r' + (r.cls || '') + '"><div class="sb-n"><b>' + esc(r.name) + '</b><p>' + esc(r.t) + (r.src ? ' <span>' + esc(r.src.replace(/\s+/g, ' ').trim()) + '</span>' : '') + '</p></div>'
        + '<div class="sb-b" aria-hidden="true"><span style="width:' + Math.min(100, 100 * r.max / max).toFixed(2) + '%"></span><i style="width:' + (100 * Math.abs(r.pts) / max).toFixed(2) + '%"></i>' + (r.est >= 0.05 ? '<em style="left:' + (100 * (r.pts - r.est) / max).toFixed(2) + '%;width:' + (100 * r.est / max).toFixed(2) + '%"></em>' : '') + (r.typ == null ? '' : '<u style="left:' + (100 * r.typ / max).toFixed(2) + '%"></u>') + '</div>'
        + '<div class="sb-p"><b>' + (r.sign ? sg(r.pts) : f1(r.pts)) + '</b> <span>of ' + Math.round(r.max) + '</span></div><div class="sb-t">' + (r.typ == null ? '' : '<span class="sb-tl">' + typ + ' </span>' + f1(r.typ)) + '</div></li>';
    };
    /* how much of a part is the earlier hand-set estimate */
    var H = Array.isArray(c.c_heritage) ? c.c_heritage : null, crop = fin(c.crop_condition) ? c.crop_condition : 0;
    var estPts = function (r) { var e = I[r.i].est; return e === 1 ? r.pts : e && H && fin(H[r.i]) ? 0.4 * H[r.i] * (r.i === 4 ? 1 - crop / 100 : 1) * r.w / P.d.observedWeight : 0; };
    /* The measured import share can be ordinary while the part is not: then the hand-set value makes the difference, and the row says so. */
    var why0 = '', is0 = importShare(c), r0 = P.rows.filter(function (r) { return r.i === 0; })[0];
    if (pe && r0 && I[0].est === 0.4 && is0 && H && fin(H[0]) && r0.pts - pe.parts[0] >= 1) {
      var oth = pool(c).filter(function (x) { return x.iso !== c.iso; }).map(importShare).filter(Boolean).map(function (s) { return s.ratio; }), rk = oth.length > 19 ? rank(is0.ratio, oth) : null;
      if (rk && !fraction(rk.a)) why0 = ' That is about typical. The extra points come from FoodShield\'s earlier estimate, ' + H[0] + ' out of 100, which counts for 40%.';
    }
    var L = [];
    if (P.blend) {
      var fa = live('feeding_america', c.iso), fp = P.base - 0.3 * P.raw, own = P.sum * 0.3;
      L.push({ name: 'People who are food insecure', t: (fin(c._usMmgFI) ? c._usMmgFI : fa && fa.food_insecurity_pct) + '% of its people. This sets 70% of a state\'s score.', src: 'Feeding America ' + (fa && fa.year || ''), pts: fp, max: 70, typ: pe && fin(pe.people) ? 0.7 * Math.max(0, Math.min(100, Math.round((pe.people - 5) / 15 * 75 + 10))) : null });
      L.push({ name: 'Imports, prices, climate and the other parts', t: 'FoodShield\'s own estimates for the state. They set 30% of the score and are listed in the fold below.', src: '', pts: own, max: 30, typ: null });
    } else {
      P.rows.forEach(function (r) { L.push({ i: r.i, name: PLAIN[r.i], t: I[r.i].t + (r.i === 0 ? why0 : '') + (r.i === 0 && why0 ? '' : I[r.i].est === 0.4 && I[r.i].src && estPts(r) >= r.pts / 2 ? ' Most of these points come from FoodShield\'s earlier estimate.' : ''), src: I[r.i].src, pts: r.pts, est: estPts(r), max: 100 * r.w / P.d.observedWeight, typ: pe ? pe.parts[r.i] : null }); });
      if (P.amp >= 0.05) L.push({ i: 9, name: 'Both at once: large imports, little money', t: 'Extra points when a country must import a lot and struggles to pay.', src: '', pts: P.amp, max: 6, typ: pe ? pe.amp : null });
    }
    var diff = function (r) { return r.typ == null ? 0 : r.pts - r.typ; };
    var G = P.blend || !pe ? [['', L]] : [['More points than a ' + typ, L.filter(function (r) { return diff(r) >= 0.5; })], ['About the same points', L.filter(function (r) { return Math.abs(diff(r)) < 0.5; })], ['Fewer points than a ' + typ, L.filter(function (r) { return diff(r) <= -0.5; })]];
    if (pe && !P.blend) { G[0][1].sort(function (a, b) { return diff(b) - diff(a); }); G[2][1].sort(function (a, b) { return diff(a) - diff(b); }); }
    /* the lead names the parts that differ most from a typical country, never a cause the row itself does not show */
    var pick = function (l) { return l.filter(function (r) { return Math.abs(diff(r)) >= 1; }).slice(0, 2).map(function (r) { return low(r.name) + ' (' + (diff(r) > 0 ? '+' : '-') + f1(Math.abs(diff(r))) + ')'; }); };
    var est = P.rows.reduce(function (s, r) { return s + estPts(r); }, 0), estLine = !P.blend && est >= 1 ? ' About ' + Math.round(est) + ' of its points are FoodShield\'s own estimates; the rest come from published data.' : '';
    var up = P.blend || !pe ? [] : pick(G[0][1]), dn = P.blend || !pe ? [] : pick(G[2][1]);
    var bars = pe && !P.blend ? L.filter(function (r) { return Math.abs(diff(r)) >= 1; }).sort(function (a, b) { return diff(b) - diff(a); }) : [];
    if (bars.length) up = dn = [];   /* the picture under the lead names them */
    var lede = name + ' scores ' + P.shown + ' out of 100' + (pe ? ', ' + standing(c, pe).replace(/^(higher|lower) than/, 'a $1 risk than') : '') + '.'
      + (up.length ? ' More points than a ' + typ + ' for ' + words(up) + '.' : '') + (dn.length ? ' ' + (up.length ? 'Fewer' : 'Fewer points than a ' + typ) + ' for ' + words(dn) + '.' : '') + estLine;
    var bench = pe ? '<p class="sb-key"><span>Risk score of a ' + typ + ': ' + pe.world + (pe.region != null ? '. ' + esc(pe.rname) + ': ' + pe.region : '') + '</span><span><i class="k-b"></i>points from published data</span>' + (est >= 1 && !P.blend ? '<span><i class="k-e"></i>our own estimates</span>' : '') + '<span><i class="k-m"></i>the most this part can add</span><span><i class="k-t"></i>a ' + typ + '</span></p>' : '';
    var head = pe ? '<div class="sb-r sb-hd" aria-hidden="true"><span></span><span class="sb-ax">' + [0, 1, 2, 3, 4, 5, 6, 7].map(function (k) { return k * (P.blend ? 20 : max > 30 ? 10 : 5); }).filter(function (v) { return v <= max; }).map(function (v) { return '<span style="left:' + (100 * v / max).toFixed(2) + '%">' + v + '</span>'; }).join('') + '</span><span class="sb-p">Points</span><span class="sb-t">Typical</span></div>' : '';
    var draw = function (gs) { return gs.filter(function (g) { return g[1].length; }).map(function (g) { return (g[0] ? '<h4 class="sb-h">' + g[0] + '</h4>' : '') + '<ul class="sb">' + g[1].map(row).join('') + '</ul>'; }).join(''); };
    /* 25 Dec 2026: only the parts that set this country apart stand open (four at most); the others are one line with their sum, so the parts still add up. */
    var top = G, rest = [], n4 = Math.min(4, G[0][1].length);
    if (pe && !P.blend) {
      var dnN = n4 > 2 ? 0 : 4 - n4; top = [[G[0][0], G[0][1].slice(0, n4)], [G[2][0], G[2][1].slice(0, dnN)]];
      rest = [[G[0][0], G[0][1].slice(n4)], G[1], [G[2][0], G[2][1].slice(dnN)]];
    }
    var rl = [].concat.apply([], rest.map(function (g) { return g[1]; })), rs = rl.reduce(function (s, r) { return s + r.pts; }, 0);
    var list = head + draw(top) + (rl.length ? '<details class="ctr-more sb-more"><summary>The other ' + (rl.length > 1 ? rl.length + ' parts' : 'part') + '<b>' + f1(rs) + '</b></summary>' + draw(rest) + '</details>' : '');
    /* the live part: a row only when it moved the score */
    var nd = P.now ? nowDrivers(c.iso, P.now > 0) : '';
    var now = P.now ? '<h4 class="sb-h">Events now, modelled</h4><ul class="sb">' + row({ name: P.now > 0 ? 'Current events add' : 'Current events take off', t: (nd ? 'Mostly ' + nd + '. ' : '') + 'Read from live signals. This is not a forecast.', src: 'FoodShield' + (when ? ', ' + when : ''), pts: P.now, max: P.now > 0 ? 35 : 10, typ: null, sign: true, cls: ' is-now' }) + '</ul>' : '';
    var tail = P.now || !live('nowcast', c.iso) ? '' : '<p class="sb-note">The live signals for conflict, floods, the currency, food prices and hunger add nothing to the score now' + (when ? ' (' + esc(when) + ')' : '') + '.</p>';
    var tot = '<div class="sb-tot"><b>Risk score</b><span>' + esc(typeof riskLabel === 'function' ? riskLabel(P.shown) : '') + (when ? ', ' + esc(when) : '') + '</span><b class="sb-sum">' + P.shown + '</b></div>';
    var miss = P.missing.length && !P.blend ? '<p class="sb-note">No data for ' + esc(words(P.missing.map(function (m) { return PLAIN[NAMES.indexOf(m)].toLowerCase(); }))) + '. The other parts count for more to fill the gap, so this score is less certain.</p>' : '';
    var cap100 = P.blend ? '' : '<p class="sb-note">The parts can add to more than 100 when events are severe; the score then stays at 100.</p>';

    var trs = P.rows.map(function (r) {
      var e = I[r.i].est;
      return '<tr><th scope="row">' + esc(NAMES[r.i]) + '</th><td class="n">' + f1(r.v).replace(/\.0$/, '') + '</td><td class="n">' + r.w.toFixed(2) + '</td><td class="n">' + f1(r.pts) + '</td><td>' + (e === 1 ? 'All' : e ? '40%' : 'None') + '</td></tr>';
    }).join('') + '<tr><th scope="row">Import dependence × economic access</th><td class="n"></td><td class="n"></td><td class="n">' + f1(P.amp) + '</td><td>None</td></tr>';
    var bn = P.base + P.now, N = ['Points = part score (0-100, higher is riskier) × weight. The parts add to ' + f1(P.sum) + ', rounded to ' + P.raw + '.'];
    if (P.d.observedWeight < 0.999) N.push('Missing: ' + esc(P.missing.join(', ').toLowerCase()) + '. The points are divided by the ' + Math.round(P.d.observedWeight * 100) + '% of weight that has data.');
    if (P.blend) N.push('A state\'s score = 0.7 × its food insecurity score + 0.3 × ' + P.raw + ' = ' + P.base + '.');
    N.push('Extra points for large imports and little money = 6 × import dependence / 100 × economic access / 100.');
    N.push('Events now: ' + (P.now ? sg(P.now) : '0') + ' points, held between -10 and +35.' + (bn !== P.shown ? ' ' + P.base + ' and ' + sg(P.now) + ' make ' + bn + '; the published score is ' + P.shown + (bn > 100 || bn < 0 ? ', held to 0-100.' : '.') : ''));
    var hm = H && I[0].est === 0.4 && fin(H[0]) ? importShare(c) : null, m0 = hm ? Math.round(Math.min(1, hm.ratio) * 100) : 0;
    if (!P.us) N.push('FoodShield estimate: a value FoodShield set by hand before a data source was connected (dated May 2026). Where a source now exists the part is 60% source, 40% that estimate.' + (hm ? ' Import dependence here: 0.6 × ' + m0 + ' + 0.4 × ' + H[0] + ' = ' + P.d.components[0] + '.' : ''));
    if (pe) N.push('Typical = the median of ' + pe.n + ' ' + them + (P.us ? '' : ' with 1 million people or more') + ', part by part, so the typical parts do not add up to the typical score.');
    var body = bench + list + now + tot + tail + cap100;
    /* 26 Dec 2026: one picture answers "why higher or lower than others"; every part with its source is one press away. */
    if (bars.length) {
      var ds = bars.map(diff), lo = Math.min(0, Math.min.apply(null, ds)), hi = Math.max(0, Math.max.apply(null, ds)), at = function (v) { return 100 * (v - lo) / (hi - lo); };
      body = '<p class="sb-note">Points ' + (hi > 0 ? 'above' : '') + (hi > 0 && lo < 0 ? ' or ' : '') + (lo < 0 ? 'below' : '') + ' a ' + typ + ', for the parts that differ by a point or more.</p><div class="sv" role="table" aria-label="Points against a ' + typ + '">' + bars.map(function (r) {
        var d = diff(r);
        return '<div class="sv-r" role="row"><span role="rowheader">' + esc(r.name) + '</span><span class="sv-b" aria-hidden="true"><i class="' + (d < 0 ? 'is-l' : '') + '" style="left:' + at(Math.min(0, d)).toFixed(1) + '%;width:' + (at(Math.abs(d)) - at(0)).toFixed(1) + '%"></i><u style="left:' + at(0).toFixed(1) + '%"></u></span><b role="cell">' + (d > 0 ? '+' : '-') + f1(Math.abs(d)) + '</b></div>';
      }).join('') + '</div><details class="ctr-more"><summary>All parts of the score, with their sources</summary><div class="ctr-more-body">' + body + '</div></details>';
    }
    return '<p class="ctr-lead sb-lead">' + lede + '</p>' + body + miss
      + '<details class="ctr-more"><summary>The arithmetic: weights and formula</summary><div class="ctr-more-body"><div class="ctr-tbl-wrap"><table class="sc-t"><thead><tr><th scope="col">Part, as named in the method</th><th scope="col" class="n">Part score</th><th scope="col" class="n">Weight</th><th scope="col" class="n">Points</th><th scope="col">FoodShield estimate</th></tr></thead><tbody>' + trs + '</tbody></table></div><ul class="sc-notes">' + N.map(function (n) { return '<li>' + n + '</li>'; }).join('') + '</ul></div></details>';
  }

  /* "Largest parts: import dependence 15.6, supplier concentration 8.0 points", under the score in the header. */
  function drivers(c) {
    try { var P = parts(c); return P.rows.slice(0, 2).map(function (r) { return r.name.toLowerCase() + ' ' + f1(r.pts); }).join(', '); } catch (e) { return ''; }
  }
  /* 25 Dec 2026: the compare view (index.html renderCompareTab) in the same plain grammar: columns that line up, scores in white (red, orange and
     yellow belong to the crop levels), no boxes. The radar goes: the table under it holds the same nine values, and those can be read. */
  if (typeof document !== 'undefined' && document.head) { var st = document.createElement('style'); st.textContent =
    '#compare-body .card,#subview-compare .cmp-drawer{background:none!important;border:0!important;border-top:1px solid var(--b2)!important;border-radius:0!important;padding:16px 0!important;box-shadow:none!important;}' +
    '#compare-body .card-marker,#compare-body .card-title>span{display:none!important;}' +
    '#compare-body .card-title{font-size:18px!important;font-weight:600!important;margin-bottom:8px!important;}' +
    '#compare-body .cmp-cards{gap:32px!important;margin-bottom:24px!important;}#compare-body .cmp-cards .card{text-align:left!important;}' +
    '#compare-body .cmp-cards .card>div,#compare-body .cmp-cards .card span{font-family:Geist,sans-serif!important;font-size:13px!important;color:var(--t2)!important;}' +
    '#compare-body .cmp-cards .card>div:first-child{font-size:16px!important;font-weight:600!important;color:var(--t1)!important;margin-bottom:4px!important;}' +
    '#compare-body .cmp-cards .card>div:nth-child(2){font-size:30px!important;font-weight:600!important;line-height:1.2!important;color:var(--t1)!important;}' +
    '#compare-body .fs-table{table-layout:fixed;width:100%;}#compare-body .fs-table th:first-child{width:36%!important;}#compare-body .fs-table :is(th,td){text-align:left!important;}' +
    '#compare-body .fs-table thead :is(tr,th){background:none!important;}#compare-body .fs-table :is(th,td):first-child{padding-left:0!important;}' +
    '#compare-body .fs-table td,#compare-body .fs-table td span{font-family:Geist,sans-serif!important;font-size:13px!important;font-variant-numeric:tabular-nums;letter-spacing:0!important;}' +
    '#compare-body .fs-table td:not(:first-child),#compare-body .fs-table td:not(:first-child) span{color:var(--t1)!important;font-weight:400!important;}' +
    '#compare-body .fs-table td[colspan]{background:none!important;color:var(--t1)!important;font-weight:600!important;text-transform:none!important;padding:16px 0 4px!important;}' +
    '#subview-compare .cmp-drawer-label,#subview-compare .cmp-drawer-hint{font-size:12px!important;font-style:normal!important;letter-spacing:0!important;text-transform:none!important;}' +
    '@media (max-width:600px){#compare-body .fs-table:not(:has(th:nth-child(4))){min-width:0!important;}}' +   /* two countries fit a phone without scrolling */
    '#subview-compare :is(.cmp-pin-score,.cmp-add-result-score){color:var(--t2)!important;font-family:Geist,sans-serif!important;}';
    document.head.appendChild(st); }
  window.CtrScore = { section: section, standing: standing, importShare: importShare, buys: buys, season: season, parts: parts, inputs: inputs, peers: peers, drivers: drivers, stocks: stocks, pool: pool, regionName: regionName, rank: rank, fraction: fraction, weeks: weeks, median: median, words: words };
})();
