/* Map country panel as a short briefing (2026-12-16). Same order as the Country & Flows report:
   Verdict, Crops now, Supply, Prices, then links out. The older panel (score math, trade atlas,
   reference cards) stays in the DOM below a "More detail" fold, so nothing that reads its ids breaks.
   Data: the feeds the Country & Flows tab loads (ctrNowLoad / ctrNowModel), FSCrop, LIVE.fpma_prices.
   No new data files. Marks: solid = observed, dashed = modelled, hatched = published.
   Called from openPanel() in index.html: FSCtryPanel.render(c). */
(function () {
  'use strict';
  var RANK = { alert: 3, warning: 2, watch: 1, none: 0, unmonitored: -1 };
  var LABELS = ['Staple import dependence', 'Supplier concentration', 'Production trend', 'Food inflation', 'Climate volatility',
    'Conflict / logistics', 'Supply-chain exposure', 'Economic access', 'Grain reserve buffer'];
  var esc = function (s) { return (typeof _escFeed === 'function') ? _escFeed(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; }); };
  var dt = function (s) { return s ? ((typeof _cnDate === 'function') ? _cnDate(s) : String(s)) : ''; };
  var fn = function (name) { return typeof window[name] === 'function' ? window[name] : null; };
  var sg = function (v) { return (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(Number(v)).toFixed(1) + '%'; };
  var pc = function (v) { return (v > 0 && v < 0.005 ? '<1' : Math.round(v * 100)) + '%'; };
  /* Provenance once per block: a quiet footer line. The swatch carries the house mark (solid observed, dashed modelled, hatched published). */
  var foot = function (kind, text) { return '<p class="spb-src"><i class="spb-mk is-' + kind + '" aria-hidden="true"></i>' + kind + ', ' + text + '</p>'; };
  var head = function (t) { return '<h3 class="spb-h">' + t + '</h3>'; };
  var cropA = function (key, label) { return fn('fsCropLink') ? fsCropLink(key === 'corn' ? 'maize' : key, label) : esc(label); };
  var ctyA = function (iso, name) { return fn('fsCountryLink') ? fsCountryLink(iso, name) : esc(name); };
  var lvCol = function (l) { return (window.FSCrop && FSCrop.colour && FSCrop.colour[l]) || '#8a887e'; };
  var lvWord = function (l) { return (window.FSCrop && FSCrop.word && FSCrop.word[l]) || l; };

  /* ── 1. Verdict: one sentence (score, band, two largest drivers), then the live adjustment ── */
  function drivers(c) {
    if (!window.FoodShieldScore || typeof FoodShieldScore.decomposition !== 'function' || !Array.isArray(c.c)) return [];
    var sce = (typeof c._sce === 'number') ? c._sce : (fn('supplyChainExposure') ? supplyChainExposure(c) : 0);
    try {
      var d = FoodShieldScore.decomposition(c.c, sce);
      return d.components.map(function (v, i) { return { v: v, w: d.weights[i], contrib: d.contributions[i], label: LABELS[i] }; })
        .filter(function (x) { return x.v !== null && x.v !== undefined && isFinite(x.contrib); })
        .sort(function (a, b) { return b.contrib - a.contrib; }).slice(0, 2);
    } catch (e) { return []; }
  }
  function verdict(c) {
    var col = fn('riskColor') ? riskColor(c.fdrs) : 'inherit', band = fn('riskLabel') ? riskLabel(c.fdrs) : '';
    var asOf = fn('exploreScoreDate') ? exploreScoreDate() : '';
    var dv = drivers(c);
    var s = '<b style="color:' + col + '">' + esc(band) + '</b>' + (dv.length ? ', driven by ' + dv.map(function (d) { return esc(d.label.toLowerCase()) + ' (' + Math.round(d.v) + ')'; }).join(' and ') : '') + '.';
    var bl = [];
    var adj = Number(c._fdrsAdj) || 0;
    var comp = c._completeness;
    if (comp && comp.real < comp.total) bl.push(comp.real + ' of ' + comp.total + ' components sourced; the rest are left out, not scored as zero.');
    return '<section class="spb-sec spb-verdict"><h2 class="spb-name">' + esc(c.name) + (c.region ? ' <small>' + esc(c.region) + '</small>' : '') + '</h2><div class="spb-v"><span class="spb-n" style="color:' + col + '">' + esc(c.fdrs) + '</span><p>' + s + '</p></div>'
      + (bl.length ? '<ul class="spb-ul">' + bl.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : '')
      + foot('modelled', 'FoodShield exposure score, 0-100' + (asOf ? ', as of ' + esc(dt(asOf)) : '')) + '</section>';
  }

  /* ── 2. Crops now: up to 4 rows worst first; the rest collapse into one line ── */
  /* Crops now: the shared read (js/fs-sat-crops.js FSSatCrops.now), word for word the satellite report and the Country &
     Flows crop section: what the crops say, what it means for the food supply, how it moves this score. */
  function crops(c, M, rows) {
    var N = window.FSSatCrops && FSSatCrops.now && FSSatCrops.ok() ? FSSatCrops.now(c.iso, c, { strips: 4 }) : null;
    if (N) {
      var un = rows.filter(function (r) { return r.level === 'unmonitored'; });
      return '<section class="spb-sec spb-cnow">' + head('Crops now') + N.html
        + (un.length ? '<p class="spb-note">Not monitored: ' + un.slice(0, 5).map(function (r) { return cropA(r.crop, r.label); }).join(', ') + (un.length > 5 ? ' and ' + (un.length - 5) + ' more' : '') + ' (harvest months only).</p>' : '') + '</section>';
    }
    if (!M.loaded) return '<section class="spb-sec">' + head('Crops now') + '<p class="spb-wait">Loading crop signals...</p></section>';
    var mon = rows.filter(function (r) { return r.level !== 'unmonitored'; }), un = rows.filter(function (r) { return r.level === 'unmonitored'; });
    var bad = mon.filter(function (r) { return RANK[r.level] >= 1; });
    var asOf = (rows.find(function (r) { return r.asOf; }) || {}).asOf || M.ewAsOf;
    var lede;
    if (!rows.length) lede = 'Not monitored: no growing area of ' + esc(c.name) + ' is tracked and no crop calendar covers it.';
    else if (bad.length) lede = '<b>' + esc(bad[0].label.replace(/^./, function (x) { return x.toUpperCase(); })) + '</b>' + (bad[0].area ? ' in ' + esc(bad[0].area) : '') + ': ' + esc(lvWord(bad[0].level)) + '. ' + bad.length + ' of ' + mon.length + ' crops flagged.';
    else if (mon.length) lede = mon.length + ' crop' + (mon.length === 1 ? '' : 's') + ' checked, none flagged.';
    else lede = 'Not monitored: no growing area of ' + esc(c.name) + ' is tracked, so crop condition is unchecked.';
    var shown = mon.slice(0, 4), calm = !bad.length;
    var cap = function (t) { return String(t).replace(/^./, function (x) { return x.toUpperCase(); }); };
    /* With nothing flagged the level column would say "no flag" on every row, so it drops out. */
    var tbl = shown.length ? '<table class="spb-t spb-crops"><thead><tr><th>Crop</th>' + (calm ? '' : '<th>Level</th>') + '<th>Next harvest</th></tr></thead><tbody>' + shown.map(function (r) {
      var flagged = RANK[r.level] >= 1;
      return '<tr' + (flagged && r.reason ? ' class="has-why"' : '') + '><td>' + cropA(r.crop, cap(r.label)) + '</td>'
        + (calm ? '' : '<td>' + (flagged ? '<span class="spb-lv"><i style="background:' + lvCol(r.level) + '"></i>' + esc(lvWord(r.level)) + '</span>' : '<span class="spb-quiet">no flag</span>') + '</td>')
        + '<td>' + esc(r.next ? r.next.label : 'no calendar') + '</td></tr>'
        + (flagged && r.reason ? '<tr class="spb-whyrow"><td colspan="' + (calm ? 2 : 3) + '">' + esc(r.reason) + '</td></tr>' : '');
    }).join('') + '</tbody></table>' : '';
    var rest = mon.length - shown.length, tail = [];
    if (rest > 0) tail.push(rest + ' more checked' + (calm ? ', none flagged' : ''));
    if (un.length) tail.push(un.length + ' not monitored (' + un.slice(0, 4).map(function (r) { return cropA(r.crop, r.label); }).join(', ') + (un.length > 4 ? ', ...' : '') + ')');
    return '<section class="spb-sec">' + head('Crops now') + '<p class="spb-lead">' + lede + '</p>' + tbl
      + (tail.length ? '<p class="spb-note">' + tail.join('; ') + '.</p>' : '')
      + (mon.length ? foot('observed', 'satellite and gauge readings scored by written rules' + (asOf ? ', as of ' + esc(dt(asOf)) : '')) : foot('published', 'harvest months from USDA crop calendars')) + '</section>';
  }

  /* ── 4. Imports and exports: top partners and shares, net trade, staple dependence ── */
  var MORE = 'Reference cards, key metrics, background and actions';
  var cropLab = function (k) { var L = (typeof _CURATED_LABEL !== 'undefined') ? _CURATED_LABEL : {}; var key = String(k).toLowerCase().replace(/[^a-z]/g, ''); return L[key] || String(k).replace(/_/g, ' ').replace(/^./, function (x) { return x.toUpperCase(); }); };
  var NOTFOOD = { fertilizer: 1, dap: 1, urea: 1, potash: 1 };
  var kt = function (t) { return fn('_ctrKt') ? _ctrKt(t / 1000) : Math.round(t / 1000) + ' kt'; };
  function tradeList(c, M, side) {
    var tm = fn('countryTrade') ? countryTrade(c.iso) : null;
    var src = tm && tm[side] ? tm[side] : null;
    if (!src) return { html: '', year: null };
    var items = Object.keys(src).map(function (k) { return { k: k, v: src[k] }; })
      .filter(function (x) { return x.v && x.v.t > 0 && !NOTFOOD[x.k]; }).sort(function (a, b) { return b.v.t - a.v.t; }).slice(0, 5);
    if (!items.length) return { html: '<p class="spb-note">None on record.</p>', year: null };
    /* Partner flags come from the supplier-risk model (export measures in force, weather Warning or Alert at the origin). */
    var flagFor = function (k, iso) {
      if (side !== 'imp' || !M.deps) return '';
      var key = fn('_cnKey') ? _cnKey(k) : k, out = '';
      M.deps.forEach(function (d) { if (d.key !== key && (fn('_cnKey') ? _cnKey(d.key) : d.key) !== key) return;
        d.origins.forEach(function (o) { if (o.iso !== iso || !o.flags.length || out) return;
          var ms = o.flags.some(function (f) { return f.type === 'measure'; });
          var wx = o.flags.filter(function (f) { return f.type === 'weather'; }).sort(function (a, b) { return (RANK[b.level] || 0) - (RANK[a.level] || 0); })[0];
          out = ms ? '<span class="spb-flag" title="Export measure in force at this origin">measure</span>'
            : wx ? '<span class="spb-flag" style="color:' + lvCol(wx.level) + '" title="' + esc('Weather ' + wx.level + ' in ' + (wx.area || 'a growing area') + ', as of ' + dt(wx.asOf)) + '">' + esc(wx.level) + '</span>' : ''; }); });
      return out;
    };
    var rows = items.map(function (x) {
      var ps = (x.v.partners || []).filter(function (q) { return q.t > 0 && q.share_pct >= 1; }).slice(0, 2).map(function (q) {
        return '<span class="spb-o">' + ctyA(q.iso, fn('_nameFromISO') ? (_nameFromISO(q.iso) || q.iso) : q.iso) + ' <span class="spb-pc">' + Math.round(q.share_pct) + '%</span>' + flagFor(x.k, q.iso) + '</span>'; }).join('');
      return '<tr><td>' + cropA(x.k, cropLab(x.k)) + '</td><td class="num">' + kt(x.v.t) + '</td><td>' + (ps || '<span class="spb-quiet">n/a</span>') + '</td></tr>';
    }).join('');
    return { html: '<table class="spb-t spb-tr"><thead><tr><th>' + (side === 'imp' ? 'Imports' : 'Exports') + '</th><th class="num">Tonnes</th><th>' + (side === 'imp' ? 'From' : 'To') + '</th></tr></thead><tbody>' + rows + '</tbody></table>', year: items[0].v.year };
  }
  /* One line, only when the curated atlas's top source or the top staple supplier has no shipments in the FAOSTAT matrix.
     Names and shares come from commoditySuppliers() (the atlas headline) and stapleSuppliers() (the block below). */
  function matrixGap(c, tm, yr) {
    var inMx = {};
    Object.keys((tm && tm.imp) || {}).forEach(function (k) { ((tm.imp[k] || {}).partners || []).forEach(function (q) { if (q.t > 0) inMx[q.iso] = 1; }); });
    var isoOf = function (p) { return p.iso || (fn('fsCountryIso') ? fsCountryIso(p.name) : null); };
    var miss = {};
    var at = fn('commoditySuppliers') ? (commoditySuppliers(c, null) || []).filter(function (p) { return p && p.name && p.pct > 0; })[0] : null;
    if (at) { var ai = isoOf(at); if (ai && !inMx[ai]) miss[ai] = { name: at.name, atlas: Math.round(at.pct) }; }
    var ss = fn('stapleSuppliers') ? stapleSuppliers(c.iso) : null, sr = ss && ss.rows && ss.rows[0];
    if (sr && sr.iso && !inMx[sr.iso]) { miss[sr.iso] = miss[sr.iso] || { name: sr.name }; miss[sr.iso].staple = sr.share; }
    var isos = Object.keys(miss); if (!isos.length) return '';
    return isos.map(function (i) {
      var m = miss[i], both = m.atlas != null && m.staple != null;
      var where = both ? 'the curated atlas above and the staple suppliers below include them' : m.atlas != null ? 'the curated atlas above includes them' : 'the staple suppliers below include them';
      var figs = [m.atlas != null ? m.atlas + '%' : null, m.staple != null ? m.staple + '%' : null].filter(Boolean).join(' / ');
      return '<p class="spb-note spb-gapline">FAOSTAT\'s ' + (yr ? esc(yr) + ' ' : '') + 'matrix has no shipments from ' + esc(m.name) + ' for ' + esc(c.name) + '; ' + where + ' (' + esc(m.name) + ' ' + figs + ').</p>';
    }).join('');
  }
  function trade(c, M) {
    var tm = fn('countryTrade') ? countryTrade(c.iso) : undefined;
    var h = head('Imports and exports');
    var bl = [];
    if (typeof c.net === 'number' && isFinite(c.net)) {
      var a = Math.abs(c.net), amt = '$' + (a >= 1000 ? (a / 1000).toFixed(1) + 'B' : Math.round(a) + 'M');
      bl.push('Net food trade <b class="spb-num">' + (c.net < 0 ? '-' : '+') + amt + '</b>: ' + (c.net < 0 ? 'net importer' : 'net exporter') + '.');
    }
    if (fn('commodityTradeDependency')) {
      var dep = [['Wheat', 'wheat'], ['Rice', 'rice'], ['Maize', 'maize']].map(function (p) {
        var v = null; try { v = commodityTradeDependency(c, p[0]); } catch (e) { v = null; }
        var basis = fn('commodityTradeBasis') ? commodityTradeBasis(c, p[0]) : '';
        return (v != null && /^psd/.test(basis || '')) ? p[1] + ' <b class="spb-num">' + v + '%</b>' : null;
      }).filter(Boolean);
      if (dep.length) bl.push('Share of use imported (USDA PSD): ' + dep.join(', ') + '.');
    }
    if (tm === undefined) return '<section class="spb-sec">' + h + (bl.length ? '<ul class="spb-ul">' + bl.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : '') + '<p class="spb-wait">Loading trade partners...</p></section>';
    var im = tradeList(c, M, 'imp'), ex = tradeList(c, M, 'exp');
    var yr = im.year || ex.year;
    var gapLine = safe(matrixGap, [c, tm, yr]);
    return '<section class="spb-sec">' + h + (bl.length ? '<ul class="spb-ul spb-tight">' + bl.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : '')
      + '<div class="spb-duo">' + (im.html || '<p class="spb-note">No import partners on record.</p>') + gapLine + (ex.html || '<p class="spb-note">No export partners on record.</p>') + '</div>'
      + foot('observed', 'FAOSTAT Detailed Trade Matrix' + (yr ? ' ' + esc(yr) : '') + ', tonnes; partner flags as of ' + esc(dt(M.ewAsOf) || 'the last early-warning run')) + '</section>';
  }

  /* ── Risks: flagged suppliers, export measures, chokepoints ── */
  var CP = { turkish_straits: ['Turkish Straits', 'black-sea'], black_sea_ports: ['Black Sea ports', 'black-sea'], suez: ['Suez Canal', 'red-sea'], bab_el_mandeb: ['Bab el-Mandeb', 'red-sea'],
    hormuz: ['Strait of Hormuz', ''], malacca: ['Strait of Malacca', ''], panama: ['Panama Canal', ''], gibraltar: ['Strait of Gibraltar', ''], dover: ['Strait of Dover', ''] };
  function risks(c, M) {
    if (!M.loaded) return '<section class="spb-sec">' + head('Risks') + '<p class="spb-wait">Loading supplier flags...</p></section>';
    var li = [];
    (M.flagged || []).slice(0, 3).forEach(function (f) {
      var what = f.items.map(function (i) { return esc(i.dep.label.toLowerCase()) + ' ' + pc(i.share); }).join(', ');
      var why = [];
      f.items.forEach(function (i) { i.flags.forEach(function (g) { var w = g.type === 'measure' ? 'export measure in force' : 'weather ' + g.level + (g.area ? ' in ' + g.area : ''); if (why.indexOf(w) < 0) why.push(w); }); });
      li.push('<b>Supplier</b> ' + ctyA(f.iso, f.name) + ' (' + what + '): ' + esc(why.join('; ')) + '.');
    });
    var hits = fn('restrictionsAffecting') ? (restrictionsAffecting(c.iso) || []) : [];
    var live = hits.filter(function (h) { return fn('_cnLive') ? _cnLive(h.r) : true; });
    live.slice(0, 3).forEach(function (h) {
      var r = h.r, u = fn('_safeUrl') ? _safeUrl(r.source_url) : '';
      li.push('<b>Export measure</b> ' + ctyA(r.iso, r.country || r.iso) + ', ' + esc(r.measure || 'export measure') + ' on ' + esc(String(r.commodity || '').toLowerCase()) + ': ' + h.share_pct + '% of ' + esc(c.name) + '\'s imports of it' + (u ? ' (<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">source</a>)' : '') + '.');
    });
    var cpd = (typeof LIVE !== 'undefined' && LIVE.chokepoint_flows && LIVE.chokepoint_flows.chokepoints) || {};
    var cps = [];
    Object.keys(cpd).forEach(function (k) { (cpd[k].exposed || []).forEach(function (e) { if (e.iso === c.iso && e.share_of_imports_pct >= 10) cps.push({ k: k, e: e, noalt: cpd[k].no_alternative }); }); });
    cps.sort(function (a, b) { return b.e.share_of_imports_pct - a.e.share_of_imports_pct; });
    cps.slice(0, 3).forEach(function (x) {
      var nm = CP[x.k] ? CP[x.k][0] : x.k.replace(/_/g, ' '), scn = CP[x.k] && CP[x.k][1];
      li.push('<b>Chokepoint</b> <a class="spb-l" href="?tab=scenario' + (scn ? '&amp;scenario=' + scn : '') + '">' + esc(nm) + '</a>: about ' + Math.round(x.e.share_of_imports_pct) + '% of ' + esc(x.e.commodity) + ' imports pass it' + (x.noalt ? ', no practical alternative route' : '') + '.');
    });
    var lead = li.length ? '' : '<p class="spb-lead">No flagged supplier, export measure in force or chokepoint carrying 10% or more of a staple import.</p>';
    return '<section class="spb-sec">' + head('Risks') + lead + (li.length ? '<ul class="spb-ul spb-risk">' + li.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : '')
      + foot('observed', 'supplier flags and export measures on record' + (M.ewAsOf ? ' as of ' + esc(dt(M.ewAsOf)) : '') + '; chokepoint shares are FAOSTAT routes by geography (modelled)') + '</section>';
  }

  /* ── 6. Shocks and news: disturbances on record and stories naming the country ── */
  function shocks(c, M) {
    if (!M.loaded) return '';
    var li = [];
    (M.dist || []).slice(0, 2).forEach(function (x) {
      var u = fn('_safeUrl') ? _safeUrl(x.url) : '';
      li.push((u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(x.title) + '</a>' : esc(x.title)) + ' <span class="spb-quiet">' + esc(x.source) + ', ' + esc(dt(x.date)) + '</span>');
    });
    (M.news || []).slice(0, 2).forEach(function (x) {
      var u = fn('_safeUrl') ? _safeUrl(x.url) : '';
      li.push((u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(x.title) + '</a>' : esc(x.title)) + ' <span class="spb-quiet">' + esc(x.source || 'news') + ', ' + esc(dt(x.last_seen || x.first_seen)) + '</span>');
    });
    return '<section class="spb-sec">' + head('Shocks and news') + (li.length ? '<ul class="spb-ul spb-news">' + li.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>'
      : '<p class="spb-lead">No disaster alert, ReliefWeb report or news story names ' + esc(c.name) + ' right now.</p>')
      + foot('observed', 'GDACS, ReliefWeb, FoodShield alerts and the news feed') + '</section>';
  }

  /* ── 4. Prices: local FPMA year-on-year, else WFP ── */
  function prices(c, M) {
    var fp = (typeof LIVE !== 'undefined' && LIVE.fpma_prices || {})[c.iso] || null;
    var wp = M.F && M.F.wp && M.F.wp.data ? (M.F.wp.data[c.iso] || null) : null;
    var h = head('Prices');
    if (fp && fp.staple_price_yoy_pct != null) {
      h += '<p class="spb-lead">Staple prices <b class="spb-num">' + sg(fp.staple_price_yoy_pct) + '</b> on a year in ' + esc(dt(fp.latest_month))
        + (fp.staple_price_real_yoy_pct != null ? ', <b class="spb-num">' + sg(fp.staple_price_real_yoy_pct) + '</b> after inflation' : '') + '.</p>'
        + foot('observed', 'FAO GIEWS FPMA, ' + esc(fp.n_markets) + ' markets, as of ' + esc(dt(fp.latest_month)));
    } else if (wp && wp.food_inflation_pct != null) {
      h += '<p class="spb-lead">Food prices <b class="spb-num">' + sg(wp.food_inflation_pct) + '</b> on a year in ' + esc(dt(wp.month)) + '.</p>'
        + foot('observed', 'WFP market monitoring, ' + esc(wp.n_markets) + ' markets, as of ' + esc(dt(wp.month)));
    } else if (!M.loaded) h += '<p class="spb-wait">Loading market prices...</p>';
    else h += '<p class="spb-lead">No local market price series for ' + esc(c.name) + ' (FAO GIEWS FPMA and WFP do not cover it).</p>';
    return '<section class="spb-sec">' + h + '</section>';
  }

  /* ── 5. Links out ── */
  function links(c, M, rows) {
    var iso = c.iso, out = [];
    var href = fn('fsCountryHref') ? fsCountryHref(iso) : '?tab=country&country=' + encodeURIComponent(iso);
    out.push('<a class="spb-l is-main fs-ent" data-country="' + esc(iso) + '" href="' + esc(href) + '">Full country report</a>');
    var lead = rows.filter(function (r) { return r.level !== 'unmonitored'; })[0];
    var satQ = (lead && lead.satQ) || ('iso:' + iso);
    out.push('<a class="spb-l" href="?tab=global&amp;mode=satellite&amp;sat_q=' + esc(encodeURIComponent(satQ)) + '" data-satgo="' + esc(satQ) + '">Satellite report</a>');
    var ewId = null;
    rows.some(function (r) {
      var e = r.ewId || (r.raw && r.raw.links && r.raw.links.ew ? String(r.raw.links.ew).split('#ew-')[1] : null);
      if (e && r.level !== 'unmonitored') { ewId = e; return true; } return false;
    });
    if (ewId) out.push('<a class="spb-l" href="?tab=earlywarning#ew-' + esc(ewId) + '" data-spb-ew="' + esc(ewId) + '">Early warning row</a>');
    var en = rows.filter(function (r) { return r.enso; })[0];
    if (en) out.push('<a class="spb-l" href="' + esc(en.enso) + '">El Niño harvest, ' + esc(en.label) + '</a>');
    var topKey = lead ? (lead.crop === 'corn' ? 'maize' : lead.crop) : (M.deps && M.deps[0] ? M.deps[0].key : null);
    var ck = topKey && fn('fsCropKey') ? fsCropKey(topKey) : null;
    if (ck) {
      var lab = (lead && lead.label) || (M.deps[0] && M.deps[0].label) || ck;
      out.push('<a class="spb-l fs-ent" data-crop="' + esc(ck) + '" href="' + esc(fn('fsCropHref') ? fsCropHref(ck) : '?tab=commodities&commodity=' + ck) + '">' + esc(String(lab).replace(/^./, function (x) { return x.toUpperCase(); })) + ' on Commodities</a>');
    }
    return '<nav class="spb-links" aria-label="Open more on ' + esc(c.name) + '">' + out.join('') + '</nav>';
  }

  function cropRowsFor(c, M) {
    if (!M.loaded || !window.CtrReport || typeof CtrReport.cropRows !== 'function') return [];
    try { return CtrReport.cropRows(c, M).rows || []; } catch (e) { console.warn('[FoodShield] panel crop rows failed', e); return []; }
  }
  function safe(f, args) { try { return f.apply(null, args); } catch (e) { console.warn('[FoodShield] panel block failed', e); return ''; } }

  /* Staple suppliers (original panel block, with bars) and the World Bank crisis projection, drawn by index.html's own helpers. */
  function staple(c) {
    if (!fn('stapleSuppliersHTML')) return '';
    return '<section class="spb-sec spb-staple">' + head('Staple suppliers') + stapleSuppliersHTML(c) + '</section>';
  }
  /* A placeholder (file not loaded yet) is kept: index.html's loader fills every [data-wfso-iso] in place. */
  function wfso(c) {
    var h = fn('wfsoCardHTML') ? wfsoCardHTML(c.iso) : '';
    return h ? '<section class="spb-wfso">' + h + '</section>' : '';
  }
  /* The same card also sits in the fold's reference list; hide that copy so it shows once. */
  function hideFoldWfso() {
    var box = document.getElementById('sp-suppliers'); if (!box) return;
    Array.prototype.forEach.call(box.children, function (n) {
      var t = n.querySelector && n.querySelector('.sp-section-title');
      if (n.classList && n.classList.contains('sp-section') && t && /^World Bank\s*\u00b7\s*WFSO/i.test(t.textContent.trim())) n.style.display = 'none';
    });
  }
  var _obs = null;
  function watchFold() {
    var box = document.getElementById('sp-suppliers');
    if (!box || _obs || typeof MutationObserver === 'undefined') return;
    _obs = new MutationObserver(hideFoldWfso); _obs.observe(box, { childList: true });
  }

  /* Stable slots: the original score bars (#sp-comps) and the trade atlas (#trade-atlas-cta, #tfa-side-panel) are moved
     in once and filled by their own code in index.html, so route drawing and flow cards work as before. */
  function slots(sp) {
    var el = document.getElementById('sp-brief');
    if (!el) {
      el = document.createElement('div'); el.id = 'sp-brief'; el.className = 'spb';
      /* The original panel's order, cleaner: score block, trade atlas, drivers, then the briefing sections. */
      el.innerHTML = '<div id="spb-top"></div><div id="spb-score"></div>'
        + '<section class="spb-sec spb-atlas"><h3 class="spb-h">Trade flows</h3><p class="spb-note spb-atlas-n">Pick imports or exports and a crop to draw the routes on the map; click a route for its card.</p><div id="spb-tfa"></div></section>'
        + '<section class="spb-sec spb-drv"><h3 class="spb-h">What drives the score</h3><div id="spb-comps"></div></section>'
        + '<div id="spb-mid"></div><div id="spb-risk"></div><div id="spb-wfso"></div><div id="spb-end"></div>';
      var hd = sp.querySelector('.sp-header');
      if (hd && hd.nextSibling) sp.insertBefore(el, hd.nextSibling); else sp.appendChild(el);
      var mv = function (id, to) { var n = document.getElementById(id), t = document.getElementById(to); if (n && t) t.appendChild(n); };
      mv('sp-comps', 'spb-comps'); mv('trade-atlas-cta', 'spb-tfa'); mv('tfa-side-panel', 'spb-tfa');
      var det = sp.querySelector('.sp-score-detail'), sc = document.getElementById('spb-score');
      if (det && sc) sc.appendChild(det);
    }
    return el;
  }
  /* The "Crop condition now" bar (index.html cropConditionRowHTML) lists early-warning rows of its own; its note becomes the
     shared score line, so the bar and Crops now say the same thing. */
  function patchCC(c) {
    var box = document.getElementById('sp-comp-list'); if (!box || !window.FSSatCrops || !FSSatCrops.now || !FSSatCrops.ok()) return;
    var row = Array.prototype.filter.call(box.querySelectorAll('.comp-row'), function (r) { var l = r.querySelector('.comp-label'); return l && /^Crop condition now/.test(l.textContent.trim()); })[0];
    if (!row) return;
    var N = FSSatCrops.now(c.iso, c, { noSrc: true }); if (!N || !N.score) return;
    var n = row.nextElementSibling;
    while (n && !n.classList.contains('comp-row') && !n.classList.contains('spb-ccl')) { var x = n.nextElementSibling; n.remove(); n = x; }
    if (n && n.classList.contains('spb-ccl')) n.remove();
    row.insertAdjacentHTML('afterend', '<p class="spb-ccl">' + N.score + ' Crops now, below, has the readings.</p>');
  }
  function draw(c) {
    var sp = document.getElementById('sidepanel'); if (!sp) return;
    slots(sp);
    var M = fn('ctrNowModel') ? ctrNowModel(c) : { loaded: false, F: {} };
    var rows = cropRowsFor(c, M);
    var open = sp.classList.contains('spb-open');
    document.getElementById('spb-top').innerHTML = safe(verdict, [c]);
    /* The peer block is created by openPanel beside the score strip; keep it in the score slot. */
    var pe = document.getElementById('sp-score-peers'), sc = document.getElementById('spb-score');
    if (pe && sc && pe.parentNode !== sc) sc.appendChild(pe);
    safe(patchCC, [c]);
    document.getElementById('spb-mid').innerHTML = safe(crops, [c, M, rows]) + safe(trade, [c, M]) + safe(staple, [c]);
    document.getElementById('spb-risk').innerHTML = safe(risks, [c, M]);
    document.getElementById('spb-wfso').innerHTML = safe(wfso, [c]);
    hideFoldWfso(); watchFold();
    document.getElementById('spb-end').innerHTML = safe(prices, [c, M]) + safe(shocks, [c, M]) + safe(links, [c, M, rows])
      + '<button type="button" class="spb-more" aria-expanded="' + open + '">' + (open ? 'Hide detail' : MORE) + '</button>';
  }

  function render(c) {
    if (!c || !c.iso) return;
    var sp = document.getElementById('sidepanel'); if (!sp) return;
    sp.classList.add('spb-on'); sp.classList.remove('spb-open'); sp.scrollTop = 0;
    draw(c);
    var iso = c.iso, waits = [];
    if (fn('ctrNowLoad')) waits.push(ctrNowLoad());
    if (window.FSCrop && typeof FSCrop.load === 'function') waits.push(FSCrop.load().catch(function () { return null; }));
    if (fn('loadCountryTrade')) waits.push(loadCountryTrade(iso));
    Promise.all(waits).catch(function () { return null; }).then(function () {
      if (window._currentPanelISO === iso && !sp.classList.contains('hidden')) draw(c);
    });
  }

  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target : null; if (!t) return;
    var mb = t.closest('#sp-brief .spb-more');
    if (mb) { var sp = document.getElementById('sidepanel'), on = sp.classList.toggle('spb-open'); mb.setAttribute('aria-expanded', on); mb.textContent = on ? 'Hide detail' : MORE; return; }
    var ew = t.closest('#sp-brief [data-spb-ew]');
    if (ew && typeof _mbEW === 'function' && !(e.metaKey || e.ctrlKey || e.shiftKey || e.button)) { e.preventDefault(); _mbEW(ew.getAttribute('data-spb-ew')); }
  });

  var css = [
    '#sidepanel.spb-on:not(.spb-open)>:not(.sp-header):not(#sp-brief){display:none!important}',
    '#sidepanel.spb-on .sp-open-report{display:none}',
    '#sidepanel.spb-on .sp-eyebrow{visibility:hidden}',
    '.spb-name{margin:0 0 10px;font-size:20px;font-weight:600;color:var(--t1);line-height:1.2;padding-right:36px}',
    '.spb-name small{display:block;font-size:12px;font-weight:400;color:var(--t3);margin-top:2px}',
    '.spb{padding:2px 18px 18px;font-size:13px;line-height:1.5;color:var(--t2);min-width:0;overflow-wrap:break-word}',
    '.spb-sec{padding:18px 0 14px;border-bottom:1px solid var(--b1)}',
    '.spb-h{margin:0 0 8px;font-size:15px;font-weight:600;color:var(--t1);letter-spacing:-0.005em}',
    '.spb-ccl{margin:2px 0 10px;font-size:11.5px;line-height:1.45;color:var(--t2)}.spb-ccl .fsc-q{font-size:11px}',
    '.spb-cnow .fsc-imp{margin-top:2px}',
    /* Less boxed chrome (round 5): the anchors card, the atlas rule and the peer chips lose their boxes; numbers align. */
    '#sidepanel #sp-anchors{background:none!important;border:0!important;border-radius:0!important;padding:0 0 10px!important;margin:0 0 6px!important}',
    '#sidepanel #trade-atlas-cta{border-left:0!important;padding-left:0!important;background:none!important}',
    '#sidepanel .sp-peer-chips a{background:none!important;border:0!important;padding:0 10px 0 0!important;border-radius:0!important}',
    '#sidepanel .sp-peer-chips a span:first-child{text-decoration:underline;text-decoration-color:var(--b2);text-underline-offset:2px}',
    '#sidepanel #sp-comp-list .comp-val,#sidepanel #sp-comp-list .comp-weight{text-align:right;font-variant-numeric:tabular-nums}',
    '.spb-v{display:flex;align-items:baseline;gap:12px}',
    '.spb-n{font-family:"Geist Mono",monospace;font-size:32px;font-weight:600;line-height:1;font-variant-numeric:tabular-nums}',
    '.spb-v p{margin:0;color:var(--t1);font-size:14px;line-height:1.45}',
    '.spb-ul{margin:8px 0 0;padding-left:16px}.spb-ul li{margin:2px 0}',
    '.spb-num,.spb-pc,.spb-t .num{font-family:"Geist Mono",monospace;font-variant-numeric:tabular-nums}',
    '.spb-lead{margin:0 0 8px;color:var(--t1)}',
    '.spb-t{width:100%;border-collapse:collapse;font-size:12.5px;table-layout:auto}',
    '.spb-t th{text-align:left;font-weight:500;color:var(--t3);font-size:11.5px;padding:0 8px 4px 0;border-bottom:1px solid var(--b2)}',
    '.spb-t td{padding:6px 8px 6px 0;border-bottom:1px solid var(--b1);vertical-align:top}',
    '.spb-t th:last-child,.spb-t td:last-child{padding-right:0}',
    '.spb-t .num{text-align:right;white-space:nowrap}',
    '.spb-crops td:first-child a,.spb-crops td:first-child{text-transform:none}',
    '.spb-crops tr.has-why td{border-bottom:0;padding-bottom:1px}',
    '.spb-whyrow td{color:var(--t3);font-size:12px;padding-top:0}',
    '.spb-why{display:block;color:var(--t3);font-size:12px;margin-top:1px}',
    '.spb-lv{display:inline-flex;align-items:center;gap:5px;color:var(--t1)}.spb-lv i{width:7px;height:7px;border-radius:50%}',
    '.spb-quiet{color:var(--t3)}',
    '.spb-o{display:block}.spb-pc{color:var(--t3);margin-left:2px}',
    '.spb-flag{margin-left:6px;font-size:11.5px;color:#c9a957}',
    '.spb-note,.spb-wait{margin:6px 0 0;font-size:12px;color:var(--t3)}',
    '.spb-src{margin:8px 0 0;font-size:11.5px;color:var(--t-meta,#8a887e);display:flex;align-items:baseline;gap:6px}',
    '.spb-mk{flex:none;display:inline-block;width:12px;height:0;border-top:2px solid currentColor;transform:translateY(-3px)}',
    '.spb-mk.is-modelled{border-top-style:dashed}',
    '.spb-mk.is-published{height:7px;border:1px solid currentColor;background:repeating-linear-gradient(45deg,currentColor 0 1px,transparent 1px 3px);transform:none}',
    '.spb a.fs-ent,.spb-o a{color:inherit;text-decoration:none;border-bottom:1px solid var(--b2)}',
    '.spb a.fs-ent:hover,.spb-o a:hover{border-bottom-color:currentColor}',
    '.spb-links{display:flex;flex-wrap:wrap;gap:6px 16px;padding:14px 0 2px;font-size:13px}',
    '.spb-l{color:var(--accent);text-decoration:none;border-bottom:1px solid transparent}',
    '.spb-l:hover,.spb-l:focus-visible{border-bottom-color:currentColor}',
    '.spb a.spb-l.fs-ent{color:var(--accent);border-bottom-color:transparent}.spb a.spb-l.fs-ent:hover{border-bottom-color:currentColor}',
    '.spb-l.is-main{font-weight:600}',
    '.spb-more{display:block;margin-top:14px;padding:4px 0;background:none;border:0;color:var(--t3);font:inherit;font-size:12px;cursor:pointer;text-decoration:underline;text-underline-offset:3px}',
    '.spb-more:hover{color:var(--t1)}',
    '.spb-tight{margin:0 0 8px}',
    '.spb-gapline{margin:6px 0 0}',
    '#sidepanel .spb-drv .comp-val{width:38px;white-space:nowrap}#sidepanel .spb-drv .comp-weight{width:46px;white-space:nowrap}#sidepanel .spb-drv .comp-track{width:72px}',
    '.spb-duo{display:grid;grid-template-columns:1fr;gap:12px}',
    '.spb-tr td:first-child{min-width:84px}',
    '.spb-risk li,.spb-news li{margin:4px 0}.spb-risk b{color:var(--t1);font-weight:600;margin-right:2px}',
    '.spb-news a,.spb-risk a:not(.spb-l):not(.fs-ent){color:var(--t1);text-decoration:underline;text-decoration-color:var(--b2);text-underline-offset:2px}',
    '.spb-drv #sp-comps{margin:0;padding:0;border:0}.spb-drv #sp-comps>.sp-section-title{display:none}',
    '.spb-drv .provenance-badge,.spb-drv .comp-label span[style*="Geist Mono"]{font-size:9px!important;background:none!important;padding:0!important;margin-left:5px!important;letter-spacing:0!important;color:var(--t3)!important;text-transform:lowercase}',
    '.spb-atlas #trade-atlas-cta,.spb-atlas #tfa-side-panel{margin:6px 0 0}',
    '.spb-atlas .spb-atlas-n{margin:0 0 4px}',
    '.spb-wfso{border-bottom:1px solid var(--b1)}.spb-wfso:empty{display:none}.spb-wfso .sp-section{margin:0;padding:12px 0}',
    '#sp-suppliers>.sp-sup-note,#sp-suppliers>.supplier-row,#sp-suppliers>.sp-sup-warn,#sp-suppliers>.sp-sup-src,#sp-suppliers>[data-wfso-iso]{display:none}',
    '#spb-score .sp-score-detail{padding:0 0 8px;border:0}#spb-score{border-bottom:1px solid var(--b1);padding-bottom:10px}'
  ].join('\n');
  var st = document.createElement('style'); st.id = 'spb-css'; st.textContent = css; document.head.appendChild(st);

  window.FSCtryPanel = { render: render };
})();
