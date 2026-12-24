/* Country & Flows, 2026-12-22: the two pictures the page opens on. window.CtrSupply.
   spread(c, M)  "Where its food comes from": one bar per staple import, cut by supplier share. A supplier is filled with a level colour
                 only when its crop is flagged or it has an export measure in force; everything else is neutral. The route column shows the
                 share that passes a chokepoint (modelled, so dashed). Shares follow js/ctr-flows.js: where they cannot be stated the
                 segments carry tonnes.
   peers(c)      "Against other countries": one line per measure, every country with a value as a tick, this country marked. All lines read the
                 same way: further right is more exposed. No value is estimated; a country without one is not drawn, and the count says so.
   Uses CtrFlows (rows, bands, flagFor), CtrFlowMap.chokes, CtrScore (parts of the country record), COUNTRIES, calibrationAnchors. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[–—]/g, '-').replace(/[&<>"']/g, function (x) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]; }); };
  var fin = function (v) { return typeof v === 'number' && isFinite(v); };
  var kt = function (t) { return window.FSTrade ? FSTrade.kt(t) : (Math.round(t / 1000) * 1000).toLocaleString('en-GB') + ' MT'; };
  var pct = function (v) { return v < 0.01 ? '&lt;1%' : Math.round(v * 100) + '%'; };
  var dt = function (s) { return !s ? '' : typeof _cnDate === 'function' ? _cnDate(s) : String(s); };

  /* ---------- where its food comes from ---------- */
  function segment(r, p, M) {
    var sh = p.t / r.t, f = CtrFlows.flagFor(M, r, p), ut = p.kind === 'untraced', mir = p.kind === 'mirror', mod = p.kind === 'modelled';
    var val = r.canState || ut ? pct(sh) : kt(p.t), cls = 'sp-s' + (f ? ' is-f' + (/^#d0402f$/i.test(f.colour) ? ' is-al' : '') : '') + (p.other ? ' is-o' : '') + (ut ? ' is-ut' : mir || mod ? ' is-d' : '');
    var tip = p.name + ': ' + kt(p.t).replace(/&lt;/g, '<') + (r.canState ? ', ' + Math.round(sh * 100) + '%' : '') + (mir ? ' (reported by the partner)' : mod ? ' (modelled)' : ut ? ' (USDA total less the partner flows on record)' : '') + (f ? '. ' + f.text : '');
    /* Narrow segments keep the name in the tooltip and in the tonnes table below; a cut-off name helps nobody. */
    return '<li class="' + cls + '" style="flex-grow:' + Math.max(sh, 0.004).toFixed(4) + (f ? ';--f:' + f.colour : '') + '" title="' + esc(tip) + '">'
      + '<span class="sp-n">' + esc(p.other ? 'Others' : p.name) + '</span><span class="sp-v">' + val + '</span></li>';
  }
  function route(c, r) {
    var G = [];   // one entry per distinct share, largest first; chokepoints with the same share are one route
    (window.CtrFlowMap && CtrFlowMap.chokes ? CtrFlowMap.chokes(c) : []).filter(function (x) { return x.canState && x.commodity === r.key; }).sort(function (a, b) { return b.share - a.share; }).forEach(function (x) {
      var g = G.find(function (y) { return Math.round(y.share) === Math.round(x.share); });
      if (!g) G.push({ share: x.share, names: [x.name], noalt: x.noalt });
      else { g.names.push(x.name); g.noalt = g.noalt && x.noalt; }
    });
    if (!G.length) return '<span class="sp-r0">none on file</span>';
    return '<span class="sp-rb" aria-hidden="true"><i style="width:' + Math.min(100, G[0].share).toFixed(1) + '%"></i></span>'
      + G.map(function (g) { return '<span class="sp-rt"><b>' + Math.round(g.share) + '%</b> via ' + g.names.map(esc).join(' and ') + (g.noalt ? ', no alternative' : '') + '</span>'; }).join('');
  }
  function row(c, r, M, withRoute) {
    var bs = CtrFlows.bands(r), notes = [];
    bs.forEach(function (p) {
      var f = CtrFlows.flagFor(M, r, p);
      if (f) notes.push('<a href="#ctr-s-stress" style="--f:' + f.colour + '"><i></i>' + esc(p.name) + ': ' + esc(f.text.charAt(0).toLowerCase() + f.text.slice(1)) + '</a>');
    });
    return '<div class="sp-row"><div class="sp-c"><b>' + esc(r.label) + '</b><span>' + kt(r.t) + ', ' + esc(r.year || 'year unavailable') + '</span></div>'
      + '<div class="sp-m"><ul class="sp-b" aria-label="' + esc(r.label + ' imports by supplier') + '">' + bs.map(function (p) { return segment(r, p, M); }).join('') + '</ul>' + (notes.length ? '<p class="sp-w">' + notes.join('') + '</p>' : '') + '</div>'
      + (withRoute ? '<div class="sp-r">' + route(c, r) + '</div>' : '') + '</div>';
  }
  function spread(c, M) {
    var T = window.FSTrade;
    if (!T || !T.ready(c.iso)) return typeof _cnWait === 'function' ? _cnWait('trade partners') : '';
    var pk = CtrFlows.pick(c), L = pk.imports;
    if (!L.length) return '<p class="ctr-note">No recorded import rows for ' + esc(c.name) + '.</p>';
    var all = [].concat.apply([], L.map(function (r) { return CtrFlows.bands(r); })), has = function (k) { return all.some(function (p) { return p.kind === k; }); };
    var meta = (typeof LIVE !== 'undefined' && LIVE.chokepoint_flows && LIVE.chokepoint_flows._meta) || {}, rd = dt(meta.live_refreshed_at || meta.generated);
    var rt = window.CtrFlowMap && CtrFlowMap.chokes ? CtrFlowMap.chokes(c).some(function (x) { return x.canState && L.some(function (r) { return r.key === x.commodity; }); }) : false;
    return '<div class="sp' + (rt ? '' : ' no-r') + '"><div class="sp-row sp-hd" aria-hidden="true"><div>Largest imports</div><div>Share by supplier</div>' + (rt ? '<div>Share through a chokepoint</div>' : '') + '</div>' + L.map(function (r) { return row(c, r, M, rt); }).join('') + '</div>'
      + '<p class="sp-key">Suppliers: FAOSTAT, reported trade' + (has('mirror') ? '; dashed = reported by the partner' : '') + (has('modelled') ? '; dashed = modelled' : '') + (has('untraced') ? '; hatched = USDA total less the partner flows on record' : '')
      + '. Colour = crop flag or export measure at that supplier' + (M && M.ewAsOf ? ', ' + esc(dt(M.ewAsOf)) : '') + (rt ? '. Chokepoint shares are modelled routes' + (rd ? ', ' + esc(rd) : '') : '') + '.</p>';
  }

  /* ---------- against other countries ---------- */
  var anchors = function (c) { return (typeof calibrationAnchors === 'function' ? calibrationAnchors(c) : null) || {}; };
  var prov = function (c, f) { return (c._provenance || {})[f] || {}; };
  var srcName = function (s) { return String(s || '').split(/\s[(—-]\s?|\s\(/)[0].trim(); };
  var sg = function (v) { return (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(1); };
  /* get = the value; inv = a low value is the exposed side; show = its words; src = source and year of this country's own value. */
  var MEAS = [
    { k: 'Risk score', get: function (c) { return fin(c.fdrs_displayed) ? c.fdrs_displayed : c.fdrs; }, show: function (v) { return v + '/100'; }, src: function (c) { return 'FoodShield, modelled' + (c.fdrs_displayed_at ? ', ' + dt(c.fdrs_displayed_at) : ''); } },
    { k: 'Food insecure people', get: function (c) { return fin(c._usMmgFI) ? c._usMmgFI : null; }, show: function (v) { return v + '%'; }, src: function (c) { var f = typeof LIVE !== 'undefined' && LIVE.feeding_america && LIVE.feeding_america[c.iso]; return 'Feeding America' + (f && f.year ? ' ' + f.year : ''); } },
    { k: 'Cereal supply imported', get: function (c) { var s = CtrScore.importShare(c); return s ? 100 * s.ratio : null; }, show: function (v) { return Math.round(v) + '%'; }, src: function (c) { return 'FAOSTAT ' + (CtrScore.importShare(c).year || ''); } },
    { k: 'Grain stocks', inv: true, get: function (c) { var s = CtrScore.stocks(c.iso); return s ? 100 * s.ratio : null; }, show: function (v) { return Math.round(v) + '% of a year\'s use'; }, src: function (c) { return 'USDA PSD ' + (CtrScore.stocks(c.iso).year || ''); } },
    { k: 'Food inflation', get: function (c) { return prov(c, 'fi').quality_flag !== 'outlier' && fin(c.fi) ? c.fi : null; }, show: function (v) { return sg(v) + '% on a year'; }, src: function (c) { return srcName(prov(c, 'fi').source) + (prov(c, 'fi').as_of ? ', ' + dt(prov(c, 'fi').as_of) : ''); } },
    { k: 'Food output trend', inv: true, get: function (c) { var s = prov(c, 'prod_trend').sub_provenance || {}; return fin(s.trend_pct_per_year) ? s.trend_pct_per_year : null; }, show: function (v) { return sg(v) + '% a year'; }, src: function (c) { return 'FAOSTAT ' + ((prov(c, 'prod_trend').sub_provenance || {}).window || ''); } },
    { k: 'Economic fragility', get: function (c) { return fin(c.econ_access) ? c.econ_access : null; }, show: function (v) { return Math.round(v) + '/100'; }, src: function (c) { return 'WDI, UNDP' + (prov(c, 'econ_access').as_of ? '; oldest input ' + prov(c, 'econ_access').as_of : ''); } },
    { k: 'Undernourished', get: function (c) { var v = anchors(c).undernourishment_pct; return fin(v) ? v : null; }, show: function (v) { return v <= 2.5 ? '&lt;2.5%' : v + '%'; }, src: function () { return 'FAO'; } },
    { k: 'Child stunting', get: function (c) { var v = anchors(c).stunting_pct; return fin(v) ? v : null; }, show: function (v) { return v + '%'; }, src: function () { return 'World Bank, via the WFP country feed'; } }
  ];
  var quant = function (a, q) { var i = (a.length - 1) * q, lo = Math.floor(i); return a[lo] + (a[Math.min(a.length - 1, lo + 1)] - a[lo]) * (i - lo); };
  function measure(m, c, pool) {
    var v = m.get(c); if (!fin(v)) return '';
    var all = pool.map(m.get).filter(fin).sort(function (a, b) { return a - b; }); if (all.length < 20 || new Set(all).size < 10) return '';   /* US states share a few regional inflation values: nothing to compare */
    /* The scale runs from the 2nd to the 98th percentile, so one extreme country does not flatten the rest; anything beyond sits on the edge. */
    var lo = quant(all, 0.02), hi = quant(all, 0.98); if (!(hi > lo)) return '';
    var X = function (x) { var p = 100 * Math.max(0, Math.min(1, (x - lo) / (hi - lo))); return m.inv ? 100 - p : p; };
    var worse = all.filter(function (x) { return m.inv ? x < v : x > v; }).length, med = quant(all, 0.5), d = '';
    all.forEach(function (x) { d += 'M' + (X(x) * 5).toFixed(1) + ' 5v14'; });
    return '<div class="pr-row"><dt>' + m.k + '</dt><dd class="pr-v">' + m.show(v) + '</dd><dd class="pr-g"><svg viewBox="0 0 500 24" preserveAspectRatio="none" aria-hidden="true"><path class="pr-t" d="' + d + '"/><path class="pr-md" d="M' + (X(med) * 5).toFixed(1) + ' 1v22"/></svg><i style="left:' + X(v).toFixed(2) + '%"></i></dd>'
      + '<dd class="pr-w">' + (worse === 0 ? 'the most exposed of ' + all.length : worse + ' of ' + all.length + ' more exposed') + '</dd><dd class="pr-s">' + esc(m.src(c)) + '</dd></div>';
  }
  function peers(c) {
    var us = /^US-/.test(c.iso || ''), pool = (typeof COUNTRIES !== 'undefined' ? COUNTRIES : []).filter(function (x) { return x && /^US-/.test(x.iso || '') === us; });
    var rows = MEAS.map(function (m) { try { return measure(m, c, pool); } catch (e) { console.warn('[FoodShield] measure failed', m.k, e); return ''; } }).join('');
    if (!rows) return '<p class="ctr-note">No measure with enough countries to compare.</p>';
    var cal = [['wheat', c.w], ['maize', c.m], ['rice', c.r]].filter(function (x) { return fin(x[1]) && x[1] > 0; }).sort(function (a, b) { return b[1] - a[1]; }), more = [];
    if (cal.length && !us) more.push('Calories: ' + cal.map(function (x) { return x[0] + ' ' + Math.round(x[1]) + '%'; }).join(', ') + ' (FAOSTAT ' + esc(prov(c, 'w').as_of || '') + ').');
    if (fin(c.net) && !us) more.push('Net food trade: ' + (c.net >= 0 ? 'exporter, +' : 'importer, -') + '$' + (Math.abs(c.net) >= 1000 ? (Math.abs(c.net) / 1000).toFixed(1) + ' bn' : Math.round(Math.abs(c.net)) + ' M') + ' (FAOSTAT ' + esc(prov(c, 'net').as_of || '') + ').');
    return '<div class="pr-ax" aria-hidden="true"><span>less exposed</span><span>more exposed</span></div><dl class="pr">' + rows + '</dl>'
      + '<p class="sp-key">Each tick is one ' + (us ? 'state' : 'country') + '; the tall thin line is the median, the white bar ' + esc(c.name) + '. The outer 2% on each side sit on the edge.' + (more.length ? ' ' + more.join(' ') : '') + '</p>';
  }
  window.CtrSupply = { spread: spread, peers: peers, MEAS: MEAS };
})();
