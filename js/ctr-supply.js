/* Country & Flows, 2026-12-22: the two pictures the page opens on. window.CtrSupply.
   spread(c, M)  the trade block beside the map: "What Egypt buys, and from whom" for an importer, "What Brazil sells, and to whom" for an
                 exporter (by tonnes on record). One bar per commodity, cut by partner share. A supplier carries the level mark when its crop is
                 flagged and its own mark for an export measure in force; an export row names the flagged regions at home. The share through a
                 chokepoint (modelled) is a line under its bar. Where shares cannot be stated the segments carry MT.
   other(c, M)   the other side of its trade, lower on the page.
   peers(c)      "Against other countries": one row per measure, weakest first, against the typical country, the region and three neighbours.
                 No value is estimated; a measure without a current figure is named as missing.
   Uses CtrFlows (rows, bands, flagFor), CtrFlowMap.chokes, CtrScore (parts of the country record, rank, fraction), COUNTRIES, calibrationAnchors. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[–—]/g, '-').replace(/[&<>"']/g, function (x) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]; }); };
  var fin = function (v) { return typeof v === 'number' && isFinite(v); };
  /* Small flows in tens of MT: "<1,000 MT" in every segment of an island's imports says nothing. */
  var kt = function (t) { return t < 1000 ? (t < 10 ? 'under 10 MT' : Math.round(t / 10) * 10 + ' MT') : window.FSTrade ? FSTrade.kt(t) : (Math.round(t / 1000) * 1000).toLocaleString('en-GB') + ' MT'; };
  var pct = function (v) { return v < 0.01 ? '&lt;1%' : Math.round(v * 100) + '%'; };
  var dt = function (s) { return !s ? '' : typeof _cnDate === 'function' ? _cnDate(s) : String(s); };

  /* ---------- where its food comes from ---------- */
  /* Width of a bar in px on this screen, to know which names fit. */
  function barWidth(wide) {
    var e = typeof document !== 'undefined' && document.getElementById ? document.getElementById('country-body') : null, w = Math.min(1280, e && e.clientWidth || 1280);
    return w < 720 ? w : w < 1000 || wide || document.querySelector && document.querySelector('#ctr-now-snapshot .ch-none') ? w - 144 : (w - 40) / 2 - 144;
  }
  var valOf = function (r, p) { return r.canState || p.kind === 'untraced' ? pct(p.t / r.t) : kt(p.t); };
  var fits = function (r, p, f, W) { return String(p.other ? 'Others' : p.name).length * 6.9 + valOf(r, p).replace('&lt;', '<').length * 7.2 + 24 + (f ? (f.lv ? 18 : 0) + (f.measure ? 18 : 0) : 0) <= p.t / r.t * W; };
  function segment(r, p, M, W) {
    var sh = p.t / r.t, f = CtrFlows.flagFor(M, r, p), ut = p.kind === 'untraced', mir = p.kind === 'mirror', mod = p.kind === 'modelled';
    var cls = 'sp-s' + (p.other ? ' is-o' : '') + (ut ? ' is-ut' : mir || mod ? ' is-d' : '');
    var tip = p.name + ': ' + kt(p.t).replace(/&lt;/g, '<') + (r.canState ? ', ' + Math.round(sh * 100) + '%' : '') + (mir ? ' (reported by the partner)' : mod ? ' (modelled)' : ut ? ' (USDA total less the partner flows on record)' : '') + (f ? '. ' + f.text : '');
    return '<li class="' + cls + '" style="flex-grow:' + Math.max(sh, 0.004).toFixed(4) + '" title="' + esc(tip) + '">'
      + (fits(r, p, f, W) ? '<span class="sp-n">' + (f ? f.mark : '') + esc(p.other ? 'Others' : p.name) + ' <b>' + valOf(r, p) + '</b></span>' : '<span class="fe-sr">' + esc(p.name) + ' ' + valOf(r, p) + '</span>') + '</li>';
  }
  /* The country's own crop behind an export row: its level now, where, and the part of world exports it stands for. */
  function home(c, r) {
    if (r.dir !== 'export' || !window.FSEffect || !FSEffect.all) return null;
    var X = FSEffect.all().filter(function (x) { return x.iso === c.iso && FSCrop.commodityKey(x.crop) === r.key; }); if (!X.length) return null;
    var w = X.map(function (x) { return (x.effect.exports || {}).world_pct || 0; }).sort(function (p, q) { return q - p; })[0];
    var R = [].concat.apply([], X.map(function (x) { return (x.regions || []).map(function (id) { return FSCrop.region(id); }); })).filter(function (g) { return g && LV[g.level]; }).sort(function (p, q) { return LV[q.level] - LV[p.level] || (q.share_of_national || 0) - (p.share_of_national || 0); });
    return { world: r.key === 'pulses' ? 0 : w, tracked: true, lv: R[0] ? R[0].level : '', where: R.slice(0, 2).map(function (g) { return CtrFlowMap.place(g).replace(/\s*\([^)]*\)/g, ''); }), more: Math.max(0, R.length - 2) };
  }
  var LV = { watch: 1, warning: 2, alert: 3 }, capW = function (s) { return s.charAt(0).toUpperCase() + s.slice(1); };
  function row(c, r, M, W) {
    var bs = CtrFlows.bands(r), notes = [], h = home(c, r);
    bs.forEach(function (p) {
      var f = CtrFlows.flagFor(M, r, p);
      if (f) notes.push('<a href="#ctr-s-stress">' + f.mark + '<span>' + esc(p.name) + ': ' + esc(f.lv ? f.text : f.text.charAt(0).toLowerCase() + f.text.slice(1)) + '</span></a>');
    });
    if (h && h.lv) notes.push('<a href="#ctr-s-effect">' + (window.FSWarnMap ? FSWarnMap.icon(h.lv, 13) : '') + '<span>' + capW(h.lv) + ' at home in ' + esc(h.where.join(h.more ? ', ' : ' and ')) + (h.more ? ' and ' + h.more + ' more' : '') + '</span></a>');
    /* A partner whose name does not fit its part of the bar is named under it, in the same order. */
    var rest = bs.filter(function (p) { return p.t / r.t >= 0.01 && !fits(r, p, CtrFlows.flagFor(M, r, p), W); }).map(function (p) { return esc(p.other ? p.kind === 'mirror' ? 'others, reported by the partner' : p.name.charAt(0).toLowerCase() + p.name.slice(1) : p.name) + ' ' + valOf(r, p); });
    var rt = r.dir === 'import' ? route(c, r) : '';
    return '<div class="sp-row"><div class="sp-c"><b>' + esc(r.label) + '</b><span>' + kt(r.t) + ', ' + esc(r.year || 'year unavailable') + '</span>' + (h && h.world >= 1 ? '<span class="sp-wd">' + Math.round(h.world) + '% of world exports</span>' : '') + '</div>'
      + '<ul class="sp-b" aria-label="' + esc(r.label + (r.dir === 'export' ? ' exports by buyer' : ' imports by supplier')) + '">' + bs.map(function (p) { return segment(r, p, M, W); }).join('') + '</ul>' + (notes.length || rt || rest.length ? '<p class="sp-w">' + (rest.length ? '<span class="sp-rest">' + rest.join(', ') + '</span>' : '') + notes.join('') + rt + '</p>' : '') + '</div>';
  }
  function route(c, r) {
    var G = window.CtrFlowMap && CtrFlowMap.routes ? CtrFlowMap.routes(c).filter(function (x) { return x.commodity === r.key; }) : [];
    return G.map(function (g) { return '<span class="sp-rt"><b>' + Math.round(g.share) + '%</b> via ' + esc(g.name) + (g.noalt ? ', no alternative' : '') + '</span>'; }).join('');
  }
  /* 25 Dec 2026: an importer's page leads with what it buys and from whom, an exporter's with what it sells and to whom. By tonnes on record. */
  var tons = function (l) { return (l || []).reduce(function (s, r) { return s + r.t; }, 0); };
  function sells(c) { var pk = CtrFlows.pick(c); return tons(pk.allEx) > tons(pk.allIm); }
  var THE = /^(United |Netherlands|Philippines|Bahamas|Gambia|Maldives|Comoros|Seychelles|Solomon|Marshall|Dominican Rep|Central African|Czech Rep)/;
  /* "The United States' largest export", never "United States's". */
  var say1 = function (c, o) { var t = CtrFlows.answer(c, o).replace(/^([^']*s)'s /, "$1' "); return THE.test(c.name) && t.indexOf(esc(c.name)) === 0 ? 'The ' + t : t; };
  function title(c, dir) { return esc('What ' + (THE.test(c.name) ? 'the ' : '') + c.name + (dir === 'export' ? ' sells, and to whom' : ' buys, and from whom')); }
  var sec = function (t) { return typeof _cnSec === 'function' ? _cnSec(t) : '<h3>' + t + '</h3>'; };
  /* The flagged share of its imports, across all crops. A supplier known only from partner reports is already named in its own row. */
  function supNote(c, M) { var t = CtrReport.supFact(c, M); return /a reported supplier/.test(t) ? '' : '<p class="sp-sup">' + t + '</p>'; }
  function lines(c, M, dir, max, wide) {
    var W = barWidth(wide);
    var pk = CtrFlows.pick(c), imp = dir === 'import', all = imp ? pk.allIm : pk.allEx, L = (imp ? pk.imports : all).slice(0, max), add = [];
    /* Every import that "What could interrupt it" names has a row here too (Egypt's sorghum is not among its four largest). */
    if (imp && window.FSEffect) FSEffect.suppliers(c.iso).forEach(function (s) { var r = all.find(function (x) { return x.key === s.key; }); if (r && L.indexOf(r) < 0 && add.indexOf(r) < 0 && r.t >= 0.01 * L[0].t) add.push(r); });
    if (!L.length) return '<p class="ctr-note">No recorded ' + dir + ' rows for ' + esc(c.name) + '.</p>';
    add = add.slice(0, 3);
    var bs = [].concat.apply([], L.concat(add).map(function (r) { return CtrFlows.bands(r); })), has = function (k) { return bs.some(function (p) { return p.kind === k; }); };
    var ms = L.concat(add).some(function (r) { return CtrFlows.bands(r).some(function (p) { var f = CtrFlows.flagFor(M, r, p); return f && f.measure; }); });
    var meta = (typeof LIVE !== 'undefined' && LIVE.chokepoint_flows && LIVE.chokepoint_flows._meta) || {}, rd = dt(meta.live_refreshed_at || meta.generated), rt = imp && L.concat(add).some(function (r) { return route(c, r); });
    var draw = function (l) { return l.map(function (r) { return row(c, r, M, W); }).join(''); };
    return '<div class="sp">' + draw(L) + '</div>' + (add.length ? '<details class="ctr-more"><summary>' + add.length + ' smaller import' + (add.length === 1 ? '' : 's') + ' with a flagged supplier</summary><div class="ctr-more-body"><div class="sp">' + draw(add) + '</div></div></details>' : '')
      + '<p class="sp-key">FAOSTAT, share by ' + (imp ? 'supplier' : 'buyer') + (has('mirror') || has('modelled') ? '; dashed = ' + [has('mirror') ? 'reported by the partner' : '', has('modelled') ? 'modelled' : ''].filter(Boolean).join(' or ') : '') + (has('untraced') ? '; hatched = USDA total less the partner flows on record' : '')
      + '. ' + (imp ? 'A mark = that crop is flagged there' + (ms ? '; barred circle = export measure in force' : '') + (M && M.ewAsOf ? ', ' + esc(dt(M.ewAsOf)) : '') + (rt ? '. Routes are modelled' + (rd ? ', ' + esc(rd) : '') : '') + '.' : '') + '</p>';
  }
  function spread(c, M) {
    var T = window.FSTrade;
    if (!T || !T.ready(c.iso)) return sec('What it buys and sells') + (typeof _cnWait === 'function' ? _cnWait('trade partners') : '');
    var pk = CtrFlows.pick(c), out = sells(c), say = say1(c, out ? { imports: [], exports: pk.allEx.slice(0, 1) } : { imports: pk.imports, exports: [] });
    return sec(title(c, out ? 'export' : 'import')) + (say ? '<p class="ctr-lead ch-ans">' + say + '</p>' : '') + (!out && M && M.loaded && window.FSEffect && window.CtrReport && CtrReport.supFact ? supNote(c, M) : '') + lines(c, M, out ? 'export' : 'import', 4);
  }
  /* The other side of its trade, lower on the page; '' where it is too small to matter. */
  function other(c, M) {
    var T = window.FSTrade; if (!T || !T.ready(c.iso)) return '';
    var pk = CtrFlows.pick(c), out = sells(c); if (out ? !pk.imports.length : !pk.exports.length) return '';
    var say = say1(c, out ? { imports: pk.imports, exports: [] } : { imports: [], exports: pk.exports });
    return sec(title(c, out ? 'import' : 'export')) + '<p class="ctr-lead ch-ans">' + say + '</p>' + lines(c, M, out ? 'import' : 'export', 3, true);
  }

  /* ---------- against other countries ----------
     2026-12-24: one table, weakest measure first. The bar starts at the typical country (middle) and runs right when this country is more
     exposed, left when it is less; its length is the place in the ranking, so every row reads the same way. Beside it: the typical country,
     the region, and up to three neighbours by name. The risk score itself is not a row: the next section is about it. */
  var anchors = function (c) { return (typeof calibrationAnchors === 'function' ? calibrationAnchors(c) : null) || {}; };
  var prov = function (c, f) { return (c._provenance || {})[f] || {}; };
  var sg = function (v) { return (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(1); };
  var yr = function (s) { var m = /\d{4}/.exec(String(s || '')); return m ? +m[0] : null; };
  var bulk = function (c, k) { return (typeof LIVE !== 'undefined' && LIVE.wdi_bulk && LIVE.wdi_bulk[c.iso] || {})[k] || {}; };
  var THIS = new Date().getUTCFullYear(), OLD = 5, DROP = 10;   /* a figure 5 or more years old is marked; over 10 years it is left out */
  var trend = function (c) { return prov(c, 'prod_trend').sub_provenance || {}; };
  /* get = the value; inv = a low value is the exposed side; show = its words; year = its year; why = what it means for this country. */
  var MEAS = [
    { k: 'Risk score', us: 1, get: function (c) { return fin(c.fdrs_displayed) ? c.fdrs_displayed : c.fdrs; }, show: function (v) { return Math.round(v) + '/100'; }, year: function (c) { return yr(c.fdrs_displayed_at); }, why: function () { return 'FoodShield\'s own score, modelled.'; }, src: 'FoodShield, modelled' },
    { k: 'Food insecure people', us: 1, get: function (c) { return fin(c._usMmgFI) ? c._usMmgFI : null; }, show: function (v) { return v.toFixed(1) + '%'; }, year: function (c) { var f = typeof LIVE !== 'undefined' && LIVE.feeding_america && LIVE.feeding_america[c.iso]; return f && f.year; }, why: function () { return 'The share of people who cannot always afford enough food.'; }, src: 'Feeding America' },
    { k: 'Cereals bought abroad', get: function (c) { var s = CtrScore.importShare(c); return s ? 100 * s.ratio : null; }, show: function (v) { return Math.round(v) + '%'; }, year: function (c) { return yr(CtrScore.importShare(c).year); },
      why: function (v) { return v >= 50 ? 'An export ban or a price jump abroad reaches it quickly.' : v >= 20 ? 'Trouble abroad hits part of its supply.' : 'It grows nearly all it needs, so trouble abroad hits it less.'; }, say: function (v, hi) { return 'it buys ' + Math.round(Math.min(v, 100)) + '% of its cereals abroad, ' + (hi ? 'a larger share than in' : 'a smaller share than in'); }, src: 'FAOSTAT food balances: imports as a share of wheat, maize and rice supply. Over 100% means part is sold on or stored' },
    { k: 'Grain in store', inv: true, pool: function (c) { return !(CtrScore.stocks(c.iso) || {}).eu; }, get: function (c) { var s = CtrScore.stocks(c.iso); return s && s.ratio ? 100 * s.ratio : null; }, show: function (v) { return Math.round(v) + '%'; }, year: function (c) { return CtrScore.stocks(c.iso).year; },
      why: function (v, hi, c) { return (CtrScore.stocks(c.iso).eu ? 'The EU as a whole holds ' : 'Enough for ') + CtrScore.weeks(v / 100) + ' of use' + (hi ? ' if shipments stop.' : '.'); }, say: function (v, hi, c) { return (CtrScore.stocks(c.iso).eu ? 'the EU keeps ' : 'it keeps ') + CtrScore.weeks(v / 100) + ' of grain in store, ' + (hi ? 'less than in' : 'more than in'); }, src: 'USDA PSD: end-of-season stocks as a share of a year\'s use of wheat, maize and rice. EU members show the EU figure and are left out of the ranking' },
    { k: 'Food price rise, not adjusted for inflation', get: function (c) { return prov(c, 'fi').quality_flag === 'sourced' && fin(c.fi) ? c.fi : null; }, show: function (v) { return sg(v) + '%'; }, year: function (c) { return yr(prov(c, 'fi').as_of); }, when: function (c) { return dt(prov(c, 'fi').as_of); },
      why: function (v, hi) { return v >= 5 ? 'Households already pay more, so there is less room for another rise.' : v > 0 ? 'Households have some room to absorb a price rise.' : 'Food got cheaper, so households have room to absorb a rise.'; }, say: function (v, hi) { return 'food prices ' + (v < 0 ? 'fell ' : 'rose ') + Math.abs(v).toFixed(1) + '% in a year, a ' + (hi ? 'worse' : 'better') + ' result than in'; }, src: 'food prices against a year earlier, latest month: Eurostat, IMF, FAOSTAT, World Bank or WFP markets, whichever is newest' },
    { k: 'Yearly growth in food output', inv: true, get: function (c) { return prov(c, 'prod_trend').quality_flag === 'sourced' && fin(trend(c).trend_pct_per_year) ? trend(c).trend_pct_per_year : null; }, show: function (v) { return sg(v) + '%'; }, year: function (c) { return yr(String(trend(c).window).slice(-4)); }, when: function (c) { return trend(c).window; },
      why: function (v, hi) { return v < 0 ? 'Shrinking harvests mean more to buy abroad.' : hi ? 'Its own harvests grow slowly.' : 'Its own harvests keep growing.'; }, say: function (v, hi) { return 'food output ' + (v < 0 ? 'shrinks ' : 'grows ') + Math.abs(v).toFixed(1) + '% a year, ' + (hi ? 'worse than in' : 'better than in'); }, src: 'FAOSTAT food production index, average yearly change' },
    { k: 'Trouble paying for imports', get: function (c) { return fin(c.econ_access) ? c.econ_access : null; }, show: function (v) { return Math.round(v) + '/100'; }, year: function (c) { return yr(prov(c, 'econ_access').as_of); },
      why: function (v, hi) { return hi ? 'Income, debt, reserves or the currency make grain harder to pay for.' : 'Income, debt, reserves and the currency leave room to pay for grain.'; }, say: function (v, hi) { return 'paying for imports is ' + (hi ? 'harder' : 'easier') + ' than in'; }, src: 'FoodShield index from World Bank and UNDP figures, 0 = no trouble; the year is the oldest input' },
    { k: 'Undernourished people', get: function (c) { var v = anchors(c).undernourishment_pct; return fin(v) ? v : null; }, show: function (v) { return v <= 2.5 ? 'under 2.5%' : v.toFixed(1) + '%'; }, year: function (c) { return ((typeof LIVE !== 'undefined' && LIVE.worldbank && LIVE.worldbank[c.iso] || {})['SN.ITK.DEFC.ZS'] || {}).year; },
      why: function (v) { return v <= 5 ? 'Few people live close to hunger.' : 'About 1 in ' + Math.round(100 / v) + ' people already eats too little, so a shortage turns into hunger sooner.'; }, say: function (v, hi) { return (v <= 2.5 ? 'under 2.5' : v.toFixed(1)) + '% of its people are undernourished, ' + (hi ? 'more than in' : 'fewer than in'); }, src: 'FAO, via the World Bank' },
    { k: 'Stunted children', get: function (c) { var r = bulk(c, 'SH.STA.STNT.ZS'); return fin(r.value) && THIS - r.year <= DROP ? r.value : null; }, show: function (v) { return v.toFixed(1) + '%'; }, year: function (c) { return bulk(c, 'SH.STA.STNT.ZS').year; },
      why: function () { return 'Children too short for their age: a sign of poor diets over years.'; }, say: function (v, hi) { return v.toFixed(1) + '% of its young children are stunted, ' + (hi ? 'more than in' : 'fewer than in'); }, src: 'World Bank, children under five; survey years differ, figures over 10 years old left out' }
  ];
  /* Up to three neighbours: the same region, closest in cereal use (FAOSTAT domestic supply). */
  function neighbours(c) {
    var use = function (x) { var s = CtrScore.importShare(x); return s ? s.sup : null; }, u = use(c); if (!u) return [];
    return COUNTRIES.filter(function (x) { return x && x.iso !== c.iso && !/^US-/.test(x.iso) && CtrScore.regionName(x) === CtrScore.regionName(c) && use(x); }).sort(function (a, b) { return Math.abs(Math.log(use(a) / u)) - Math.abs(Math.log(use(b) / u)); }).slice(0, 3);
  }
  function measure(m, c, pool, reg, near) {
    var v = m.get(c); if (!fin(v)) return null;
    var P = pool.filter(function (x) { return x.iso !== c.iso && (!m.pool || m.pool(x)); }), others = P.map(m.get).filter(fin); if (others.length < 19 || new Set(others).size < 10) return null;   /* US states share a few regional inflation values: nothing to compare */
    var r = CtrScore.rank(v, others, m.inv), hi = CtrScore.fraction(r.a), lo = CtrScore.fraction(r.b), all = others.concat(v);
    var R = reg.map(m.get).filter(fin), y = m.year(c);
    return { m: m, v: v, others: others, r: r, side: hi ? 1 : lo ? -1 : 0, say: r.more === 0 && r.less === r.n ? 'The weakest of ' + (r.n + 1) : r.less === 0 && r.more === r.n ? 'The strongest of ' + (r.n + 1) : hi ? 'Weaker than ' + hi : lo ? 'Stronger than ' + lo : 'About typical',
      med: CtrScore.median(all), reg: R.length >= 5 ? CtrScore.median(R) : null, near: near.map(function (x) { var z = m.get(x); return fin(z) ? '<b>' + m.show(z) + '</b><small>' + esc((m.when ? m.when(x) : m.year(x)) || 'year not given') + '</small>' : 'no data'; }), when: m.when ? m.when(c) : y || 'year not given', old: y && THIS - y >= OLD };
  }
  var low = function (s) { return s.charAt(0).toLowerCase() + s.slice(1); };
  function peers(c) {
    var us = /^US-/.test(c.iso || ''), pool = CtrScore.pool(c);
    var rn = CtrScore.regionName(c), reg = us || !rn ? [] : pool.filter(function (x) { return CtrScore.regionName(x) === rn; }), near = us ? [] : neighbours(c), them = us ? 'states' : 'countries', name = esc(c.name);
    var L = MEAS.filter(function (m) { return !!m.us === us; }).map(function (m) { try { return measure(m, c, pool, reg, near); } catch (e) { console.warn('[FoodShield] measure failed', m.k, e); return null; } }).filter(Boolean).sort(function (a, b) { return b.r.pos - a.r.pos; });
    if (!L.length) return '<p class="ctr-note">No measure with enough ' + them + ' to compare.</p>';
    var hasR = L.some(function (x) { return x.reg != null; }), W = L[0], S = L[L.length - 1], lead = '';
    var clause = function (x) { return x.m.say(x.v, x.side > 0, c) + ' ' + (/of \d+$/.test(x.say) ? 'any other country with data' : x.say.replace(/^\w+ than /, '') + ' countries') + '.'; };
    if (!us) lead = '<p class="ctr-lead pr-lead">' + (W.side > 0 ? 'Weakest point: ' + clause(W) : 'No weak point stands out: on none of these measures is it clearly weaker than most countries.') + (S.side < 0 ? ' Strongest point: ' + clause(S) : '') + '</p>';
    var tr = function (x) {
      /* Every compared country is a thin line at its real value, weaker to the right; the outer 3% on each side sit on the edge. */
      var srt = x.others.slice().sort(function (a, b) { return a - b; }), q = function (f) { return srt[Math.round(f * (srt.length - 1))]; }, lo = q(0.03), hi = q(0.97), span = hi - lo || 1;
      var at = function (v) { var f = Math.max(0, Math.min(1, (v - lo) / span)); return (100 * (x.m.inv ? 1 - f : f)).toFixed(1); }, off = x.v > hi || x.v < lo;
      return '<tr class="pr-row"><th scope="row"><b>' + x.m.k + '</b><small>' + esc(x.m.why(x.v, x.r.pos > 50, c)) + '</small></th><td class="pr-v"><b>' + x.m.show(x.v) + '</b><small>' + esc(x.when) + (x.old ? ', old figure' : '') + '</small></td>'
        + '<td class="pr-c"><span class="pr-l">Typical ' + (us ? 'state' : 'country') + ' </span>' + x.m.show(x.med) + '</td>'
        + '<td class="pr-g"><span class="pr-b" aria-hidden="true"><svg viewBox="0 0 100 10" preserveAspectRatio="none"><path d="' + srt.map(function (v) { return 'M' + at(v) + ' 0V10'; }).join('') + '"/></svg><em style="left:' + at(x.med) + '%"></em><i style="left:' + at(x.v) + '%"></i></span><small title="' + esc(x.r.more + ' of the other ' + x.r.n + ' ' + them + ' are more exposed') + '">' + x.say + (off ? ', beyond the edge of the scale' : '') + '</small></td>'
        + '</tr>';
    };
    var link = function (x) { return typeof fsCountryLink === 'function' ? fsCountryLink(x.iso, x.name) : esc(x.name); };
    var ns = L.map(function (x) { return x.r.n + 1; }), n0 = Math.min.apply(null, ns), n1 = Math.max.apply(null, ns);
    var body = [['Weaker than most ' + them, 1], ['About typical', 0], ['Stronger than most ' + them, -1]].map(function (g) {
      var l = L.filter(function (x) { return x.side === g[1]; });
      return l.length ? '<tbody><tr class="pr-gh"><th colspan="4" scope="colgroup">' + g[0] + '</th></tr>' + l.map(tr).join('') + '</tbody>' : '';
    }).join('');
    var no = us ? [] : MEAS.filter(function (m) { return !m.us && !L.some(function (x) { return x.m === m; }); }).map(function (m) { return low(m.k); });
    return lead + '<table class="pr-t"><thead><tr><th scope="col"><span class="fe-sr">Measure</span></th><th scope="col">' + name + '</th><th scope="col">Typical ' + (us ? 'state' : 'country') + '</th><th scope="col" class="pr-ax"><span>stronger</span><span>weaker</span></th></tr></thead>' + body + '</table>'
      + (no.length ? '<p class="sb-note">No current figure for ' + esc(CtrScore.words(no)) + '.</p>' : '')
      + (hasR || near.length ? '<details class="ctr-more"><summary>' + esc([hasR ? rn : ''].concat(near.map(function (x) { return x.name; })).filter(Boolean).reduce(function (t, n, i, a) { return t + (i ? i === a.length - 1 ? ' and ' : ', ' : '') + n; }, '')) + ' on the same measures</summary><div class="ctr-more-body"><div class="ctr-tbl-wrap"><table class="pr-t pr-2"><thead><tr><th scope="col"><span class="fe-sr">Measure</span></th><th scope="col">' + name + '</th>' + (hasR ? '<th scope="col">' + esc(rn) + ', middle</th>' : '') + near.map(function (x) { return '<th scope="col">' + link(x) + '</th>'; }).join('') + '</tr></thead><tbody>'
        + L.map(function (x) { return '<tr><th scope="row">' + x.m.k + '</th><td><b>' + x.m.show(x.v) + '</b><small>' + esc(x.when) + '</small></td>' + (hasR ? '<td>' + (x.reg == null ? 'no data' : '<b>' + x.m.show(x.reg) + '</b><small>latest per country</small>') + '</td>' : '') + x.near.map(function (z) { return '<td>' + z + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div></div></details>' : '')
      + '<details class="ctr-more"><summary>Who it is compared with, and sources</summary><div class="ctr-more-body"><ul class="sc-notes"><li>Compared with every ' + (us ? 'US state' : 'country of 1 million people or more') + ' that has the figure: ' + (n0 === n1 ? n0 : n0 + ' to ' + n1 + ', depending on the measure') + '. Typical = the middle one of them' + (hasR ? '; ' + esc(rn) + ' = the middle one of the region' : '') + '.</li>'
      + (near.length ? '<li>' + esc(CtrScore.words(near.map(function (x) { return x.name; }))) + ': the countries in ' + esc(rn) + ' closest to it in cereal use.</li>' : '')
      + '<li>Each thin line is one ' + (us ? 'state' : 'country') + ' at its real value, the white block is ' + name + ' and the short line below is the typical ' + (us ? 'state' : 'country') + '. The 3% at each end are drawn on the edge. Weaker always means more exposed to a food shock.</li>' + L.map(function (x) { return '<li>' + x.m.k + ': ' + esc(x.m.src) + '.</li>'; }).join('') + '</ul></div></details>';
  }
  window.CtrSupply = { spread: spread, other: other, sells: sells, peers: peers, MEAS: MEAS };
})();
