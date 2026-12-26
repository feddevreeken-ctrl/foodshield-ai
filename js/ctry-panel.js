/* Map country panel as a short briefing (2026-12-16). Same order as the Country & Flows report:
   Verdict, Crops now, Supply, Prices, then links out. The older panel (score math, trade atlas,
   reference cards) stays in the DOM below a "More detail" fold, so nothing that reads its ids breaks.
   Data: the feeds the Country & Flows tab loads (ctrNowLoad / ctrNowModel), FSCrop, LIVE.fpma_prices.
   No new data files. Marks: solid = observed, dashed = modelled, hatched = published.
   Called from openPanel() in index.html: FSCtryPanel.render(c). */
(function () {
  'use strict';
  var RANK = { alert: 4, warning: 3, monitor: 2, watch: 1, none: 0, unmonitored: -1 };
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
    var N = window.FSSatCrops && FSSatCrops.now && FSSatCrops.ok() ? FSSatCrops.now(c.iso, c, { strips: 4, noScore: true }) : null;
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

  /* ── 4. Imports and exports (2026-12-20): js/fs-trade.js rows, coverage first. Every USDA PSD staple keeps its row;
     a partner share is printed only where known partners cover half the trade or more. ── */
  var MORE = 'Reference cards, key metrics, background and actions';
  var kt = function (t) { return fn('_ctrKt') ? _ctrKt(t / 1000) : (Math.round(t / 1000) * 1000).toLocaleString('en-GB') + ' MT'; };
  var money = function (v) { var a = Math.abs(v); return '$' + (a >= 1000 ? (a / 1000).toFixed(1) + 'B' : Math.round(a) + 'M'); };
  /* A member state has no figure of its own at USDA: the figure is the EU's, and the sentence says so. */
  var bloc = function (c) { return typeof FoodShieldScore !== 'undefined' && FoodShieldScore.EU27.indexOf(c.iso) >= 0; };
  function depList(c) {
    if (!fn('commodityTradeDependency')) return [];
    return [['Wheat', 'wheat'], ['Rice', 'rice'], ['Maize', 'maize']].map(function (p) {
      var v = null; try { v = commodityTradeDependency(c, p[0]); } catch (e) { v = null; }
      var basis = fn('commodityTradeBasis') ? commodityTradeBasis(c, p[0]) : '';
      return (v != null && /^psd/.test(basis || '')) ? { k: p[1], v: v } : null;
    }).filter(Boolean);
  }
  /* Net trade is a dollar balance over all food; import dependence is tonnes of one staple. One line says why both hold. */
  function netLine(c, ex) {
    if (typeof c.net !== 'number' || !isFinite(c.net)) return '';
    var dep = depList(c).filter(function (d) { return d.v >= 30; }).sort(function (a, b) { return b.v - a.v; })[0];
    var sells = (ex || []).slice(0, 2).map(function (r) { return r.label.toLowerCase(); });
    var s = 'Net food trade <b class="spb-num">' + (c.net < 0 ? '-' : '+') + money(c.net) + '</b>, ';
    if (c.net >= 0 && dep) return s + 'a net exporter by value: ' + (sells.length ? sells.join(' and ') + ' sales' : 'exports') + ' outweigh the import bill, ' + (bloc(c) ? 'while the EU as a whole imports ' + dep.v + '% of its ' + dep.k + '.' : 'yet ' + dep.v + '% of the ' + dep.k + ' it uses is imported.');
    if (c.net < 0 && dep) return s + 'a net importer by value; ' + (bloc(c) ? 'the EU as a whole imports ' + dep.v + '% of its ' + dep.k + '.' : dep.v + '% of the ' + dep.k + ' it uses is imported.');
    return s + (c.net < 0 ? 'a net importer' : 'a net exporter') + ' by value.';
  }
  function trade(c) {
    var h = head('Imports and exports');
    if (!window.FSTrade || !FSTrade.ready(c.iso)) return '<section class="spb-sec">' + h + '<p class="spb-wait">Loading trade partners...</p></section>';
    var im = FSTrade.table(c, 'import', { max: 6 }), ex = FSTrade.table(c, 'export', { max: 4 });
    var bl = [netLine(c, ex.rows)];
    var dep = depList(c).filter(function (d) { return d.v > 0; });
    if (dep.length && !(c.net >= 0 && dep.some(function (d) { return d.v >= 30; }))) bl.push('Share of use imported (USDA PSD): ' + dep.map(function (d) { return d.k + ' <b class="spb-num">' + d.v + '%</b>'; }).join(', ') + '.');
    bl = bl.filter(Boolean);
    return '<section class="spb-sec">' + h + (bl.length ? '<ul class="spb-ul spb-tight">' + bl.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : '')
      + '<div class="spb-duo">' + (im.html || '<p class="spb-note">No food imports on record.</p>') + (ex.html || '<p class="spb-note">No food exports on record.</p>') + '</div>'
      + foot('observed', esc(FSTrade.srcLine(im.rows.concat(ex.rows))) + ' Hover a row for its coverage.') + '</section>';
  }

  /* ── Risks: flagged suppliers, export measures, chokepoints ── */
  var CP = { turkish_straits: ['Turkish Straits', 'black-sea'], black_sea_ports: ['Black Sea ports', 'black-sea'], suez: ['Suez Canal', 'red-sea'], bab_el_mandeb: ['Bab el-Mandeb', 'red-sea'],
    hormuz: ['Strait of Hormuz', ''], malacca: ['Strait of Malacca', ''], panama: ['Panama Canal', ''], gibraltar: ['Strait of Gibraltar', ''], dover: ['Strait of Dover', ''] };
  /* Shares in Risks follow the coverage rule too (js/fs-trade.js): a supplier's or a chokepoint's share of an import is
     stated only where known partners cover half of that import or more. */
  function known(c, key) { var r = window.FSTrade && FSTrade.ready(c.iso) ? FSTrade.row(c, key, 'import') : null; return r && r.canState ? r : null; }
  /* A supplier's share of one import, from FSTrade (the basis the flow diagram and the import bars use), or null where it cannot be stated.
     The flagged-supplier model (rankedDependencies) uses another basis and gave 90% where the bars said 81% (r8). */
  function supShare(c, key, iso) {
    var r = known(c, key), p = r && r.partners.filter(function (x) { return x.iso === iso; })[0];
    return p ? p.share : null;
  }
  /* Absolute, so a middle-click from /countryflows/<slug> opens the right tab (a bare "?tab=" resolves to the country page). Stays relative on file:. */
  function abs(h) { return h.charAt(0) === '?' && typeof location !== 'undefined' && location.protocol !== 'file:' ? '/' + h : h; }
  function regionHref(id) { return abs(window.FSSatReport && FSSatReport.href ? FSSatReport.href(id) : '?tab=map&region=' + encodeURIComponent(id)); }
  function risks(c, M, riskOnly) {
    if (riskOnly && !M.loaded) return null;
    if (!M.loaded) return '<section class="spb-sec">' + head('Risks') + '<p class="spb-wait">Loading supplier flags...</p></section>';
    var li = [], held = {};
    (M.flagged || []).slice(0, 3).forEach(function (f) {
      var what = f.items.map(function (i) { var sh = supShare(c, i.dep.key, f.iso); return esc(i.dep.label.toLowerCase()) + (sh != null ? ', ' + pc(sh) + ' of imports' : ''); }).join(', ');
      var why = [];
      /* A weather flag names one growing area: its text opens that area's satellite report on the map (?tab=map&region=<id>),
         and a small Early warning link opens its row. The Early warning URL has no country filter, so the row id is the only deep link. */
      f.items.forEach(function (i) { i.flags.forEach(function (g) {
        var w = g.type === 'measure' ? 'export measure in force' : 'weather ' + g.level + (g.area ? ' in ' + g.area : '');
        if (g.type === 'weather' && g.id) w = '<a href="' + esc(regionHref(g.id)) + '" data-satgo="' + esc(g.id) + '" title="Open the satellite report for this growing area on the map">' + esc(w) + '</a> <a href="' + esc(abs('?tab=warning')) + '" data-ew-open="' + esc(g.id) + '">Early warning</a>';
        else w = esc(w);
        if (why.indexOf(w) < 0) why.push(w); }); });
      li.push(ctyA(f.iso, f.name) + ' (' + what + '): ' + why.join('; ') + '.');
    });
    var hits = fn('restrictionsAffecting') ? (restrictionsAffecting(c.iso) || []) : [];
    var live = hits.filter(function (h) { return fn('_cnLive') ? _cnLive(h.r) : true; });
    live.slice(0, 3).forEach(function (h) {
      var r = h.r, u = fn('_safeUrl') ? _safeUrl(r.source_url) : '', com = String(r.commodity || '').toLowerCase();
      li.push('<b>Export measure</b> ' + ctyA(r.iso, r.country || r.iso) + ', ' + esc(r.measure || 'export measure') + ' on ' + esc(com) + (supShare(c, com, r.iso) != null ? ': ' + Math.round(supShare(c, com, r.iso) * 100) + '% of ' + esc(c.name) + '\'s imports of it' : ': a reported supplier') + (u ? ' (<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">source</a>)' : '') + '.');
    });
    var cpd = (typeof LIVE !== 'undefined' && LIVE.chokepoint_flows && LIVE.chokepoint_flows.chokepoints) || {};
    var cps = [];
    Object.keys(cpd).forEach(function (k) { (cpd[k].exposed || []).forEach(function (e) { if (e.iso === c.iso && e.share_of_imports_pct >= 10) cps.push({ k: k, e: e, noalt: cpd[k].no_alternative }); }); });
    cps.sort(function (a, b) { return b.e.share_of_imports_pct - a.e.share_of_imports_pct; });
    /* One line per commodity and share: the Turkish Straits and the Black Sea ports carry the same wheat. */
    var grp = [];
    cps.forEach(function (x) { var g = grp.filter(function (y) { return y.e.commodity === x.e.commodity && Math.round(y.e.share_of_imports_pct) === Math.round(x.e.share_of_imports_pct); })[0];
      if (g) g.ks.push(x.k); else grp.push({ k: x.k, ks: [x.k], e: x.e, noalt: x.noalt }); });
    var cpA = function (k) { var nm = CP[k] ? CP[k][0] : k.replace(/_/g, ' '), scn = CP[k] && CP[k][1]; return '<a class="spb-l" href="?tab=scenario' + (scn ? '&amp;scenario=' + scn : '') + '">' + esc(nm) + '</a>'; };
    grp.slice(0, 3).forEach(function (x) {
      var R = known(c, x.e.commodity);
      if (!R) { var r0 = window.FSTrade ? FSTrade.row(c, x.e.commodity, 'import') : null; held[x.e.commodity] = r0; return; }
      li.push('<b>Chokepoint' + (x.ks.length > 1 ? 's' : '') + '</b> ' + x.ks.map(cpA).join(' and ') + ': about ' + Math.round(x.e.share_of_imports_pct) + '% of ' + esc(x.e.commodity) + ' imports pass ' + (x.ks.length > 1 ? 'them' : 'it') + (x.noalt ? ', no practical alternative route' : '') + (R.cov < 0.9 ? ' (partners known for ' + FSTrade.pct(R.cov) + ')' : '') + '.');
    });
    var heldTxt = Object.keys(held).map(function (k) { var r = held[k]; return esc(k) + (r && r.cov != null ? ' (partners known for ' + FSTrade.pct(r.cov) + ')' : ''); });
    if (riskOnly) return { li: li, held: heldTxt };
    var lead = li.length ? '' : '<p class="spb-lead">No flagged supplier, export measure in force or chokepoint carrying 10% or more of a staple import.</p>';
    return '<section class="spb-sec">' + head('Risks') + lead + (li.length ? '<ul class="spb-ul spb-risk">' + li.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : '')
      + (heldTxt.length ? '<p class="spb-note">No chokepoint share stated for ' + heldTxt.join(', ') + ': too little of the trade is traced.</p>' : '')
      + foot('observed', 'supplier flags and export measures on record' + (M.ewAsOf ? ' as of ' + esc(dt(M.ewAsOf)) : '') + '; chokepoint shares are routes by geography (modelled)') + '</section>';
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
    out.push('<a class="spb-l" href="' + esc(abs('?tab=global&mode=satellite&sat_q=' + encodeURIComponent(satQ))) + '" data-satgo="' + esc(satQ) + '">Satellite report</a>');
    var ewId = null;
    rows.some(function (r) {
      var e = r.ewId || (r.raw && r.raw.links && r.raw.links.ew ? String(r.raw.links.ew).split('#ew-')[1] : null);
      if (e && r.level !== 'unmonitored') { ewId = e; return true; } return false;
    });
    if (ewId) out.push('<a class="spb-l" href="' + esc(abs('?tab=earlywarning#ew-' + ewId)) + '" data-spb-ew="' + esc(ewId) + '">Early warning row</a>');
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

  /* Staple suppliers: grains and soybeans by partner (js/fs-trade.js FSTrade.staples). Bars only when partners are known for half the
     tonnes or more; a modelled partner's bar is dashed. Otherwise the reported partners are listed in tonnes, no share. */
  function staple(c) {
    var h = head('Staple suppliers');
    if (!window.FSTrade || !FSTrade.ready(c.iso)) return '<section class="spb-sec">' + h + '<p class="spb-wait">Loading reported trade...</p></section>';
    var S = FSTrade.staples(c);
    if (!S) return '<section class="spb-sec">' + h + '<p class="spb-lead">' + ((window.LIVE && LIVE.tmNull && LIVE.tmNull[c.iso]) ? 'The trade file did not load, so staple suppliers are not shown.' : 'No staple grain or soybean imports on record.') + '</p></section>';
    var what = S.rows.map(function (r) { return r.label.toLowerCase(); }).slice(0, 4).join(', ');
    var lead, body;
    if (S.canState) {
      lead = '<p class="spb-lead">' + kt(S.t) + ' of staples a year (' + esc(what) + '); known partners cover <b class="spb-num">' + FSTrade.pct(S.cov) + '</b>.</p>';
      body = '<div class="spb-bars">' + S.partners.slice(0, 5).map(function (p) {
        return '<div class="spb-bar' + (p.kind === 'modelled' ? ' is-mod' : '') + '"><span>' + ctyA(p.iso, p.name) + (p.kind === 'modelled' ? ' <small>modelled</small>' : '') + '</span><i><b style="width:' + Math.max(1, Math.round(p.share * 100)) + '%"></b></i><span class="spb-num">' + FSTrade.pct(p.share) + '</span></div>';
      }).join('') + '</div>';
    } else {
      lead = '<p class="spb-lead"><b>Main suppliers unknown</b>: reported trade covers ' + (S.cov == null ? 'an unchecked share' : FSTrade.pct(S.cov)) + ' of ' + kt(S.t) + ' of staple imports (' + esc(what) + ').</p>';
      body = '<p class="spb-note">Reported only: ' + S.partners.slice(0, 4).map(function (p) { return ctyA(p.iso, p.name) + ' ' + kt(p.t); }).join(', ') + '.</p>';
    }
    return '<section class="spb-sec spb-staple">' + h + lead + body
      + foot('observed', 'FAOSTAT trade matrix' + (S.year ? ' ' + esc(S.year) : '') + ' and the curated atlas, against USDA PSD imports') + '</section>';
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
        + '<section class="spb-sec spb-atlas"><h3 class="spb-h">Trade flows</h3><p class="spb-note spb-atlas-n">Imports or exports, then a commodity; routes draw on the map. Click a route for its card.</p><div id="spb-tfa"></div></section>'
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
  /* Score-driver tags in plain words, explained once under the list (owner, 2026-12-20: HERITAGE / SOURCED / PARTIAL / MODELED read as code). */
  var TAG = { SOURCED: 'live source', PARTIAL: 'partly sourced', HERITAGE: 'older estimate', LEGACY: 'older estimate', MODELED: 'modelled', DERIVED: 'derived', 'MANUAL SNAPSHOT': 'hand snapshot', OUTLIER: 'outlier held' };
  function plainTags() {
    var box = document.getElementById('sp-comp-list'); if (!box) return;
    var seen = {}, brief = document.getElementById('sp-brief');
    if (brief) Array.prototype.forEach.call(brief.querySelectorAll('.spb-wfso .provenance-badge'), function (b) { var k = (b.getAttribute('data-tag') || b.textContent || '').trim().toUpperCase(); if (TAG[k]) { b.setAttribute('data-tag', k); b.textContent = TAG[k]; } });
    Array.prototype.forEach.call(box.querySelectorAll('.provenance-badge'), function (b) {
      var k = (b.getAttribute('data-tag') || b.textContent || '').trim().toUpperCase(); if (!TAG[k]) return;
      b.setAttribute('data-tag', k); b.textContent = TAG[k]; seen[TAG[k]] = 1;
    });
    var key = document.getElementById('spb-tagkey'), words = { 'live source': 'refreshed from a named public feed', 'partly sourced': 'some inputs from live feeds, the rest computed', 'older estimate': 'hand-compiled in May 2026, not refreshed by a feed', modelled: 'computed by FoodShield from other inputs', derived: 'computed from a named source', 'hand snapshot': 'copied by hand from a source', 'outlier held': 'newest reading held back until confirmed' };
    var txt = Object.keys(seen).map(function (w) { return '<b>' + w + '</b>: ' + words[w]; }).join('; ');
    if (!txt) { if (key) key.remove(); return; }
    if (!key) { key = document.createElement('p'); key.id = 'spb-tagkey'; key.className = 'spb-note'; box.parentNode.appendChild(key); }
    key.innerHTML = 'Tags: ' + txt + '. Untagged rows come from the live feeds.';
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
    safe(patchCC, [c]); safe(plainTags, []);
    /* The atlas chips and summary read the trade file; repaint them once it is in. */
    if (window.FSTrade && FSTrade.ready(c.iso)) { if (fn('tfaRefreshChips')) safe(tfaRefreshChips, []); if (fn('tfaUpdateHeadline')) safe(tfaUpdateHeadline, []); }
    document.getElementById('spb-mid').innerHTML = safe(crops, [c, M, rows]) + safe(trade, [c]) + safe(staple, [c]);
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
    /* The brief carries the name; of the old header only the close button stays, always in reach. */
    '#sidepanel.spb-on .sp-header{position:sticky;top:0;z-index:6;flex:none;height:0;padding:0;border:0;overflow:visible}',
    '#sidepanel.spb-on .sp-header::before,#sidepanel.spb-on .sp-header>:not(.sp-close){display:none!important}',
    '#sidepanel.spb-on .sp-close{background:var(--bg1)}#sidepanel.spb-on #sp-brief{padding-top:18px}',
    '.spb-name{margin:0 0 10px;font-size:18px;font-weight:600;color:var(--t1);line-height:1.2;padding-right:36px}',
    '.spb-name small{display:block;font-size:12px;font-weight:400;color:var(--t3);margin-top:2px}',
    '.spb{padding:2px 18px 18px;font-size:13px;line-height:1.5;color:var(--t2);min-width:0;overflow-wrap:break-word}',
    '.spb-sec{padding:18px 0 14px;border-bottom:1px solid var(--b1)}',
    '.spb-h{margin:0 0 8px;font-size:16px;font-weight:600;color:var(--t1);letter-spacing:-0.005em}',
    '.spb-ccl{margin:2px 0 10px;font-size:12px;line-height:1.45;color:var(--t2)}.spb-ccl .fsc-q{font-size:11px}',
    '.spb-cnow .fsc-imp{margin-top:2px}',
    /* Less boxed chrome (round 5): the anchors card, the atlas rule and the peer chips lose their boxes; numbers align. */
    '#sidepanel #sp-anchors{background:none!important;border:0!important;border-radius:0!important;padding:0 0 10px!important;margin:0 0 6px!important}',
    '#sidepanel #trade-atlas-cta{border-left:0!important;padding-left:0!important;background:none!important}',
    '#sidepanel .sp-peer-chips a{background:none!important;border:0!important;padding:0 10px 0 0!important;border-radius:0!important}',
    '#sidepanel .sp-peer-chips a span:first-child{text-decoration:underline;text-decoration-color:var(--b2);text-underline-offset:2px}',
    '#sidepanel #sp-comp-list .comp-val,#sidepanel #sp-comp-list .comp-weight{text-align:right;font-variant-numeric:tabular-nums}',
    '.spb-v{display:flex;align-items:baseline;gap:12px}',
    '.spb-n{font-family:Geist, sans-serif;font-size:30px;font-weight:600;line-height:1;font-variant-numeric:tabular-nums}',
    '.spb-v p{margin:0;color:var(--t1);font-size:14px;line-height:1.45}',
    '.spb-ul{margin:8px 0 0;padding-left:16px}.spb-ul li{margin:2px 0}',
    '.spb-num,.spb-pc,.spb-t .num{font-family:Geist, sans-serif;font-variant-numeric:tabular-nums}',
    '.spb-lead{margin:0 0 8px;color:var(--t1)}',
    '.spb-t{width:100%;border-collapse:collapse;font-size:12px;table-layout:auto}',
    '.spb-t th{text-align:left;font-weight:500;color:var(--t3);font-size:12px;padding:0 8px 4px 0;border-bottom:1px solid var(--b2)}',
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
    '.spb-flag{margin-left:6px;font-size:12px;color:#c9a957}',
    '.spb-note,.spb-wait{margin:6px 0 0;font-size:12px;color:var(--t3)}',
    '.spb-src{margin:8px 0 0;font-size:12px;color:var(--t-meta,#8a887e);display:flex;align-items:baseline;gap:6px}',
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
    '.spb-drv .provenance-badge,.spb-drv .comp-label span[style*="Geist Mono"]{font-size:11px!important;background:none!important;padding:0!important;margin-left:5px!important;letter-spacing:0!important;color:var(--t3)!important;text-transform:lowercase}',
    '.spb-atlas #trade-atlas-cta,.spb-atlas #tfa-side-panel{margin:6px 0 0}',
    '.spb-atlas .spb-atlas-n{margin:0 0 4px}',
    /* The atlas card repeated the country name and stamped a basis pill; the summary line under the chips now says basis and coverage. */
    '#sidepanel .spb-atlas .tfa-headline{display:none}',
    '.spb-bars{display:grid;gap:5px;margin:6px 0 0}.spb-bar{display:grid;grid-template-columns:minmax(0,9em) 1fr 3em;gap:8px;align-items:center;font-size:12px}',
    '.spb-bar small{color:var(--t3);font-size:11px}.spb-bar i{display:block;height:6px;background:var(--b1)}.spb-bar i b{display:block;height:100%;background:var(--t2)}',
    '.spb-bar.is-mod i b{background:none;border:1px dashed var(--t2);box-sizing:border-box}.spb-bar .spb-num{text-align:right}',
    '#spb-tagkey{margin:8px 0 0;line-height:1.45}#spb-tagkey b{font-weight:500;color:var(--t2)}',
    '#sidepanel .spb-drv .provenance-badge,#sidepanel .spb-wfso .provenance-badge{text-transform:none!important;border:0!important;background:none!important;font-family:inherit!important;font-size:11px!important;letter-spacing:0!important;padding:0!important;color:var(--t3)!important;font-style:italic}',
    '.spb-wfso{border-bottom:1px solid var(--b1)}.spb-wfso:empty{display:none}.spb-wfso .sp-section{margin:0;padding:12px 0}',
    '#sp-suppliers>.sp-sup-note,#sp-suppliers>.supplier-row,#sp-suppliers>.sp-sup-warn,#sp-suppliers>.sp-sup-src,#sp-suppliers>[data-wfso-iso]{display:none}',
    '#spb-score .sp-score-detail{padding:0 0 8px;border:0}#spb-score{border-bottom:1px solid var(--b1);padding-bottom:10px}'
  ].join('\n');
  var st = document.createElement('style'); st.id = 'spb-css'; st.textContent = css; document.head.appendChild(st);

  /* riskItems(c, M): the Risks lines for the Country & Flows Exposure block, same rule as the panel. */
  window.FSCtryPanel = { render: render, riskItems: function (c, M) { return risks(c, M, true); }, supShare: supShare };
})();
