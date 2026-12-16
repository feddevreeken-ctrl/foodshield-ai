/* FoodShield - Commodities tab (2026-12-15 revamp, 2026-12-16 redesign). window.CmdPage.
   Overview: one answer line, then one table grouped Grains / Oils / Softs / Proteins / Fruit, vegetables and roots /
   Fertilizer: 12-month sparkline, price, 1- and 12-month change, supply now, top exporter, El Niño exposure. Commodities
   with none of price, crop monitor or El Niño model collapse into one "also tracked" line per group.
   Commodity page, in this order: verdict sentence; price chart (last 12 months against the range of the same month in
   the earlier years on file); where it is in trouble now (crop monitor); exporters and importers (two tables) with a
   corridor map; El Niño exposure; headlines; one Method and sources fold. Reads only data already published under data/:
     worldbank_pink_sheet.json (LIVE.pink_sheet)   World Bank monthly prices, observed
     fpma_prices.json by_crop                       FAO GIEWS local market prices, observed
     crop_signals.json via FSCrop                   growing-area flags, observed (modelled inputs never set a level)
     trade_matrix.json (loadTradeMatrix)            FAOSTAT detailed trade matrix (food and fertilizer), reported/mirror
     commodity_flows.json (_beefData)               curated corridor atlas, for commodities FAOSTAT's matrix lacks
     market_briefs.json, commodity_news.json        rule-based brief and headline pull
   Nothing is estimated here: a missing input is named, never filled. Text helpers: index.html (_escFeed, fsCountryLink). */
(function () {
  'use strict';
  /* dataKey -> Pink Sheet series keys (first = headline). Barley, sorghum and shrimp are discontinued by the World
     Bank; the refresher flags them and the page says so rather than show an old print as current. */
  var PRICE = { wheat: ['wheat', 'wheat_hrw'], maize: ['maize'], rice: ['rice'], soybeans: ['soybeans'], palmoil: ['palm_oil'],
    sugar: ['sugar'], coffee: ['coffee', 'coffee_robusta'], cocoa: ['cocoa'], 
    beef: ['beef'], poultry: ['chicken'], sheepgoat: ['lamb'], bananas: ['banana'],
    citrus: ['orange'], tea: ['tea'], groundnuts: ['groundnuts', 'groundnut_oil'], feedcake: ['soybean_meal'], barley: ['barley'],
    sorghum: ['sorghum'], shrimp: ['shrimp'], soyoil: ['soybean_oil'], sunoil: ['sunflower_oil'], rapeoil: ['rapeseed_oil'],
    coconutoil: ['coconut_oil'], urea: ['urea'], dap: ['dap'], potash: ['potash'] };
  /* Generic trade categories that would only repeat a specific commodity's price or crop reading (Vegetable Oil = sunflower
     oil, Fertilizer = urea, Cassava & Roots = cassava): kept for their own trade data, listed in the trade-only line. */
  var TRADE_ONLY = { vegoils: 1, fertilizer: 1, roots: 1 };
  /* Category overrides for the overview headings: oilseed meal is animal feed, not a farm input. */
  var GROUP_OF = { feedcake: 'PROTEIN' };
  var LOCAL = { millet: 'millet', sorghum: 'sorghum', cassava: 'cassava', maize: 'maize', rice: 'rice', wheat: 'wheat' };
  /* Commodity key -> crop-monitor crop: the one mapping lives in FSCrop (js/fs-crop-signal.js). */
  var cropFor = function (dk) { return window.FSCrop && FSCrop.cropOf ? FSCrop.cropOf(dk) : null; };
  /* Crops in the El Niño harvest model (data/enso_outlook.json drill rows), by the key its ?h= lookup takes. */
  var ENSO = { wheat: 'wheat', maize: 'corn', rice: 'rice', soybeans: 'soybeans', palmoil: 'palm_oil', cocoa: 'cocoa', coffee: 'coffee',
    groundnuts: 'groundnuts', sugar: 'sugarcane', sorghum: 'sorghum', barley: 'barley', tea: 'tea' };
  var BRIEF = { wheat: 'wheat', maize: 'maize', rice: 'rice', soybeans: 'soybeans', palmoil: 'palm_oil', soyoil: 'soybean_oil', sugar: 'sugar',
    coffee: 'coffee', cocoa: 'cocoa', tea: 'tea', groundnuts: 'groundnuts', rapeoil: 'rapeseed_oil', sunoil: 'sunflower_oil' };
  var NEWS = { palmoil: ['palm_oil', 'vegoils'], soyoil: ['vegoils'], sunoil: ['vegoils'], rapeoil: ['vegoils'], coconutoil: ['vegoils'],
    urea: ['fertilizer'], dap: ['fertilizer'], potash: ['fertilizer'], roots: ['potatoes'] };
  var GROUPS = [['Grains', ['GRAIN']], ['Oils', ['OILSEED']], ['Softs', ['SOFT', 'SWEETENER']], ['Proteins and feed', ['PROTEIN', 'SEAFOOD']],
    ['Fruit, vegetables and roots', ['FRUIT', 'VEG']], ['Fertilizer', ['INPUT']]];
  /* El Niño exposure word: the largest average harvest fall in past El Niño years across the commodity's monitored areas. */
  var ENSO_WORD = function (v) { return v <= -20 ? 'High' : v <= -5 ? 'Medium' : 'Low'; };
  var LINE = '#5b9bd5', BAND = 'rgba(91,155,213,.16)', PRIOR = '#8a887e';   // dataviz palette slot 1 on #0f0f12, validated
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var LV_ORD = { alert: 0, warning: 1, watch: 2 };
  var S = { key: null, sort: 'chg12', dir: -1, q: '', ready: null, fpma: null, briefs: null };

  var esc = function (s) { return typeof _escFeed === 'function' ? _escFeed(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var dash = function (s) { return String(s == null ? '' : s).replace(/[–—−]/g, '-'); };
  var mon = function (ym) { var m = /^(\d{4})-(\d{2})/.exec(ym || ''); return m ? MON[+m[2] - 1] + ' ' + m[1] : 'n/a'; };
  var day = function (d) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? +m[3] + ' ' + MON[+m[2] - 1] + ' ' + m[1] : 'n/a'; };
  var pct = function (v, d) { return v == null || !isFinite(v) ? 'n/a' : (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(d == null ? 1 : d) + '%'; };
  var tonnes = function (t) { return t == null ? 'n/a' : t >= 1e6 ? (t / 1e6).toLocaleString('en-GB', { maximumFractionDigits: 1 }) + ' Mt' : Math.round(t / 1e3).toLocaleString('en-GB') + ' kt'; };
  var cname = function (iso) { return iso === 'EU27' ? 'EU-27' : (typeof byISO === 'function' && byISO(iso) && byISO(iso).name) || iso; };
  var clink = function (iso, label) { return typeof fsCountryLink === 'function' ? fsCountryLink(iso, label) : esc(label || cname(iso)); };
  var meta = function (dk) { return all().find(function (m) { return m.dataKey === dk || m.key === dk; }); };
  var all = function () { return typeof COMMODITY_META !== 'undefined' ? COMMODITY_META : []; };
  var title = function (m) { return m.key === 'Corn' ? 'Maize' : m.key; };
  var lower = function (m) { return title(m).toLowerCase(); };
  function link(m, label) { return '<a href="' + esc(typeof fsCropHref === 'function' ? fsCropHref(m.dataKey) : '#') + '" data-cpgo="' + esc(m.dataKey) + '">' + esc(label || title(m)) + '</a>'; }
  function regLink(rg) {
    if (!rg) return '';
    var href = window.FSSatReport && FSSatReport.href ? FSSatReport.href(rg.id) : '/' + (rg.report_href || '');
    return '<a href="' + esc(href) + '" data-satgo="' + esc(rg.id) + '">' + esc(rg.area) + '</a>';
  }
  var lv = function (l) { return '<span class="cp-lv" style="--c:' + ((window.FSCrop && FSCrop.colour[l]) || '#8a887e') + '"><i></i>' + esc((window.FSCrop && FSCrop.word[l]) || l) + '</span>'; };

  /* Each input's state: loading, ok or failed. A failed input is named on the page, never shown as "none". */
  S.st = { tm: 'loading', cs: 'loading', fpma: 'loading', briefs: 'loading' };
  function ensure() {
    if (S.ready) return S.ready;
    var opt = function (n) { return typeof _fetchDataOptional === 'function' ? _fetchDataOptional(n).catch(function () { return null; }) : Promise.resolve(null); };
    var mark = function (k, ok) { S.st[k] = ok ? 'ok' : 'failed'; };
    S.ready = Promise.all([
      (typeof loadTradeMatrix === 'function' ? loadTradeMatrix() : Promise.resolve(null)).then(function () { mark('tm', !!LIVE.trade_matrix); }, function () { mark('tm', false); }),
      window.FSCrop ? FSCrop.load().then(function (d) { S.cs = d; mark('cs', d && Array.isArray(d.regions)); }, function () { mark('cs', false); }) : mark('cs', false),
      opt('fpma_prices').then(function (e) { S.fpma = e ? (e.data || null) : null; S.fpmaMeta = e ? (e._meta || {}) : null; mark('fpma', !!S.fpma); }),
      LIVE.market_briefs ? mark('briefs', true) : opt('market_briefs').then(function (e) { S.briefs = e ? (e.data || null) : null; mark('briefs', !!S.briefs); }),
    ]).then(function () { if (Object.keys(S.st).some(function (k) { return S.st[k] === 'failed'; })) S.ready = null; });   // retry on the next open
    return S.ready;
  }
  var FAIL = { tm: 'the FAOSTAT trade matrix', cs: 'the crop monitor', fpma: 'the FAO local price file', briefs: 'the market brief' };
  var failed = function (k) { return S.st[k] === 'failed' ? '<p class="cp-quiet">' + esc(FAIL[k]) + ' did not load in this session; reload to retry. This says nothing about the market.</p>' : S.st[k] === 'loading' ? '<p class="cp-quiet">Loading ' + esc(FAIL[k]) + '.</p>' : ''; };
  var briefs = function () { return (LIVE.market_briefs && LIVE.market_briefs.data) || S.briefs || null; };
  var tm = function (dk) { return (LIVE.trade_matrix || {})[dk] || null; };
  var csAsOf = function () { return (S.cs && S.cs.as_of_date) || ''; };

  /* ---------- per-commodity figures ---------- */
  function series(k) {
    var s = ((LIVE.pink_sheet || {}).series || {})[k];
    if (!s || !Array.isArray(s.history) || !s.history.length) return null;
    var H = s.history, last = H[H.length - 1], ym = last.month.split('-');
    var yago = H.find(function (h) { return h.month === (+ym[0] - 1) + '-' + ym[1]; });
    var unit = /kg/.test(s.unit || '') ? '/kg' : '/t';
    return { key: k, label: dash(String(s.label || k).replace(/\*+/g, '').trim()), unit: unit, H: H, month: s.latest_month, value: s.latest_value,
      chg1: s.previous_value ? 100 * (s.latest_value / s.previous_value - 1) : null, chg12: yago ? 100 * (last.value / yago.value - 1) : null, stopped: !!s.discontinued };
  }
  var money = function (s, v) { return '$' + Number(v).toLocaleString('en-GB', { minimumFractionDigits: s.unit === '/kg' ? 2 : 0, maximumFractionDigits: s.unit === '/kg' ? 2 : 0 }) + s.unit; };
  function local(dk) {
    var c = LOCAL[dk], F = S.fpma; if (!c || !F) return null;
    var rows = Object.keys(F).map(function (iso) { var b = (F[iso].by_crop || {})[c]; return b ? { iso: iso, yoy: b.yoy_pct, real: b.real_yoy_pct, month: b.month } : null; }).filter(Boolean);
    if (!rows.length) return null;
    var v = rows.map(function (r) { return r.yoy; }).sort(function (a, b) { return a - b; }), mid = v.length >> 1, ms = rows.map(function (r) { return r.month; }).sort();
    return { crop: c, rows: rows.sort(function (a, b) { return Math.abs(b.yoy) - Math.abs(a.yoy); }), median: v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2,
      from: ms[0], to: ms[ms.length - 1], partial: S.fpmaMeta && S.fpmaMeta.status && S.fpmaMeta.status !== 'ok' };
  }
  function supply(dk) {
    var crop = cropFor(dk);
    if (!crop || !window.FSCrop) return null;
    if (S.st.cs !== 'ok') return { pending: true };
    var c = FSCrop.crop(crop); if (!c) return null;
    if (!c.level_counts) return { pending: true, broken: true };
    var n = c.level_counts, cc = (S.cs && S.cs.country_crops) || {}, rows = [];
    /* FSCrop.crop() lets the file's region count overwrite its region list, so the rows come from the loaded file. */
    var regs = ((S.cs && S.cs.regions) || []).filter(function (x) { return x.crop === crop; });
    Object.keys(cc).forEach(function (iso) { (cc[iso] || []).forEach(function (x) { if (x.crop === crop && LV_ORD[x.level] != null) rows.push(Object.assign({ iso: iso }, x)); }); });
    rows.sort(function (a, b) { return LV_ORD[a.level] - LV_ORD[b.level] || (b.share_covered || 0) - (a.share_covered || 0); });
    var areas = 0; Object.keys(n).forEach(function (k) { areas += n[k] || 0; });
    return { crop: crop, regs: regs, rows: rows, areas: areas, nodata: n.no_data || 0, worst: rows[0] ? rows[0].level : null,
      rank: rows.reduce(function (a, x) { return a + [100, 10, 1][LV_ORD[x.level]]; }, 0) };
  }
  function ensoOf(dk, sp) {
    if (!ENSO[dk]) return null;
    var regs = sp ? sp.regs.filter(function (x) { var e = x.signals && x.signals.enso; return e && e.change_pct != null; }) : [];
    if (!regs.length) return { regs: [], word: sp ? 'None found' : null };
    var lo = Math.min.apply(null, regs.map(function (x) { return x.signals.enso.change_pct; }));
    return { regs: regs, min: lo, word: ENSO_WORD(lo) };
  }
  function row(m) {
    var ks = PRICE[m.dataKey] || [], ss = ks.map(series).filter(Boolean), mx = tm(m.dataKey);
    var live = ss.filter(function (s) { return !s.stopped; }), top = mx && mx.top_exporters && mx.top_exporters[0];
    var lost = LIVE.pink_sheet ? ks.filter(function (k) { return !ss.some(function (s) { return s.key === k; }); }) : [];
    var sp = supply(m.dataKey), sup = sp && sp.pending ? null : sp;
    return { m: m, p: live[0] || null, live: live, stopped: !live.length && ss[0] ? ss[0] : null, ss: ss, lost: lost, loc: local(m.dataKey), sup: sup,
      supWait: sp && sp.pending ? (sp.broken ? 'failed' : S.st.cs) : null, mx: mx, top: top, enso: ensoOf(m.dataKey, sup) };
  }

  /* ---------- overview ---------- */
  function spark(p) {
    var H = p.H.slice(-13); if (H.length < 2) return '';
    var v = H.map(function (h) { return h.value; }), lo = Math.min.apply(null, v), hi = Math.max.apply(null, v), sp = (hi - lo) || 1, W = 84, Ht = 22;
    var pts = v.map(function (x, i) { return (i * W / (v.length - 1)).toFixed(1) + ',' + (2 + (hi - x) / sp * (Ht - 4)).toFixed(1); });
    var e = pts[pts.length - 1].split(',');
    return '<svg class="cp-spark" viewBox="-2 0 ' + (W + 4) + ' ' + Ht + '" width="' + (W + 4) + '" height="' + Ht + '" role="img" aria-label="' + esc(p.label + ', ' + mon(H[0].month) + ' to ' + mon(H[H.length - 1].month) + ': ' + money(p, v[0]) + ' to ' + money(p, v[v.length - 1])) + '"><polyline points="' + pts.join(' ') + '"/><circle cx="' + e[0] + '" cy="' + e[1] + '" r="2"/></svg>';
  }
  var chg = function (v) { return v == null ? '<span class="cp-mute">-</span>' : pct(v); };
  function supCell(r) {
    if (r.supWait) return '<span class="cp-mute">' + (r.supWait === 'failed' ? 'did not load' : 'loading') + '</span>';
    var sp = r.sup; if (!sp) return '<span class="cp-mute">-</span>';
    if (!sp.rows.length) return '<span class="cp-mute">clear</span>';
    return lv(sp.worst) + ' <a class="cp-cnt" href="' + esc(typeof fsCropHref === 'function' ? fsCropHref(r.m.dataKey) : '#') + '" data-cpgo="' + esc(r.m.dataKey) + '">' + sp.rows.length + ' countr' + (sp.rows.length > 1 ? 'ies' : 'y') + '</a>';
  }
  var SORTS = { name: function (r) { return title(r.m); }, chg1: function (r) { return r.p ? r.p.chg1 : null; }, chg12: function (r) { return r.p ? r.p.chg12 : null; },
    sup: function (r) { return r.sup ? r.sup.rank : null; }, top: function (r) { return r.top ? r.top.share_pct : null; }, enso: function (r) { return r.enso && r.enso.min != null ? -r.enso.min : null; } };
  function sorted(rows) {
    var f = SORTS[S.sort] || SORTS.chg12;
    return rows.slice().sort(function (a, b) {
      var x = f(a), y = f(b);
      if (x == null && y == null) return title(a.m).localeCompare(title(b.m));
      if (x == null) return 1; if (y == null) return -1;
      return typeof x === 'string' ? S.dir * x.localeCompare(y) : S.dir * (x - y);
    });
  }
  function overview(root) {
    var rows = all().map(row), wb = rows.filter(function (r) { return r.p; }), asOf = (LIVE.pink_sheet || {}).as_of_month, q = S.q.toLowerCase();
    var up = wb.filter(function (r) { return r.p.chg12 > 0; }).length, down = wb.filter(function (r) { return r.p.chg12 < 0; }).length;
    var flagged = rows.filter(function (r) { return r.sup && r.sup.rows.length; }).sort(function (a, b) { return b.sup.rank - a.sup.rank; });
    var names = flagged.slice(0, 3).map(function (r) { return link(r.m, lower(r.m)); });
    var answer = LIVE.pink_sheet ? 'Prices: <b>' + up + ' up, ' + down + ' down</b> on the year to ' + esc(mon(asOf)) + '. ' : 'The World Bank price file did not load in this session; reload to retry. ';
    answer += S.st.cs === 'ok' ? (names.length ? 'Supply flagged for ' + (names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0]) + (flagged.length > 3 ? ' (' + flagged.length + ' commodities in all)' : '') + ', crop monitor as of ' + esc(day(csAsOf())) + '.' : 'No monitored crop is flagged, as of ' + esc(day(csAsOf())) + '.')
      : S.st.cs === 'failed' ? 'The crop monitor did not load in this session.' : '';
    var match = function (r) { return !q || (title(r.m) + ' ' + r.m.dataKey + ' ' + r.m.key).toLowerCase().indexOf(q) >= 0; };
    var shown = 0;
    var th = function (k, l, cls) { var on = S.sort === k; return '<th scope="col" class="' + (cls || '') + '" aria-sort="' + (on ? (S.dir > 0 ? 'ascending' : 'descending') : 'none') + '"><button type="button" data-cpsort="' + k + '">' + l + (on ? (S.dir > 0 ? ' <span aria-hidden="true">&#8593;</span>' : ' <span aria-hidden="true">&#8595;</span>') : '') + '</button></th>'; };
    var body = GROUPS.map(function (g) {
      var mine = rows.filter(function (r) { return g[1].indexOf(GROUP_OF[r.m.dataKey] || r.m.cat) >= 0 && match(r); });
      var main = sorted(mine.filter(function (r) { return !TRADE_ONLY[r.m.dataKey] && (r.p || r.stopped || r.sup || r.supWait || (r.enso && r.enso.word)); }));
      var rest = mine.filter(function (r) { return main.indexOf(r) < 0; }).sort(function (a, b) { return title(a.m).localeCompare(title(b.m)); });
      shown += mine.length; if (!mine.length) return '';
      return '<tbody><tr class="cp-grp"><th scope="rowgroup" colspan="8">' + esc(g[0]) + '</th></tr>' + main.map(function (r) {
        var p = r.p, price = p ? money(p, p.value) : r.stopped ? '<span class="cp-mute" title="' + esc('World Bank stopped this series after ' + mon(r.stopped.month)) + '">stopped</span>' : '<span class="cp-mute">-</span>';
        return '<tr data-cpopen="' + esc(r.m.dataKey) + '"><th scope="row">' + link(r.m) + (p ? '<small class="cp-mob">' + money(p, p.value) + '</small>' : '') + '</th>'
          + '<td class="cp-sp">' + (p ? spark(p) : '') + '</td><td class="n cp-hm">' + price + '</td><td class="n cp-hm">' + chg(p && p.chg1) + '</td><td class="n">' + chg(p && p.chg12) + '</td>'
          + '<td>' + supCell(r) + '</td><td class="cp-hm">' + (r.top ? clink(r.top.iso) + ' <span class="cp-num">' + Math.round(r.top.share_pct) + '%</span>' : '<span class="cp-mute">-</span>') + '</td>'
          + '<td class="cp-hm">' + (r.enso && r.enso.word ? esc(r.enso.word) : '<span class="cp-mute">-</span>') + '</td></tr>';
      }).join('') + (rest.length ? '<tr class="cp-also"><td colspan="8">Trade data only: ' + rest.map(function (r) { return link(r.m); }).join(', ') + '</td></tr>' : '') + '</tbody>';
    }).join('');
    var down2 = Object.keys(S.st).filter(function (k) { return S.st[k] === 'failed'; }).map(function (k) { return FAIL[k]; });
    root.innerHTML = '<section class="cp" aria-label="Commodities">'
      + '<header class="cp-head"><h2>Commodities</h2><p class="cp-answer">' + answer + '</p></header>'
      + '<div class="cp-tools"><label class="cp-search"><span class="sr-only">Search commodities</span><input type="search" id="cp-q" placeholder="Find a commodity" value="' + esc(S.q) + '" autocomplete="off"></label>'
      + '<span class="cp-count" aria-live="polite">' + shown + ' of ' + rows.length + '</span></div>'
      + '<div class="cp-tblw"><table class="cp-tbl"><thead><tr>' + th('name', 'Commodity') + '<th scope="col" class="cp-sp">Trend</th><th scope="col" class="n cp-hm">Price, ' + esc(mon(asOf)) + '</th>'
      + th('chg1', '1 month', 'n cp-hm') + th('chg12', '12 months', 'n') + th('sup', 'Supply now') + th('top', 'Top exporter', 'cp-hm') + th('enso', 'El Niño', 'cp-hm') + '</tr></thead>'
      + (body || '<tbody><tr><td colspan="8" class="cp-mute">No commodity matches "' + esc(S.q) + '".</td></tr></tbody>') + '</table></div>'
      + '<p class="cp-src">' + (down2.length ? 'Did not load in this session: ' + esc(down2.join(', ')) + '. ' : '') + 'Prices: World Bank Pink Sheet monthly averages, nominal US dollars, observed; no futures feed. Supply now: worst crop-monitor level and countries at Watch or above (satellite vegetation and rain, observed). Top exporter: FAOSTAT detailed trade matrix, 2024. El Niño: largest average harvest fall in past El Niño years across monitored areas, High below -20%, Medium -5 to -20%, Low above -5%; pattern-consistent, not a forecast.</p></section>';
  }

  /* ---------- commodity page ---------- */
  function verdict(r) {
    var out = [], p = r.p, name = title(r.m), sp = r.sup;
    if (p) out.push(esc(name) + ' averaged ' + money(p, p.value) + ' in ' + esc(mon(p.month)) + (p.chg12 != null ? ', ' + pct(p.chg12) + ' on the year' : '') + '.');
    else if (r.stopped) out.push(esc(name) + ' has no current world price: the World Bank stopped the series after ' + esc(mon(r.stopped.month)) + '.');
    if (sp && sp.rows.length) {
      var w = sp.rows.filter(function (x) { return x.level === sp.worst; });
      out.push(esc(FSCrop.word[sp.worst]) + ' in ' + w.slice(0, 2).map(function (x) { return clink(x.iso); }).join(' and ') + (w.length > 2 ? ' and ' + (w.length - 2) + ' more' : '') + (sp.rows.length > w.length ? '; ' + sp.rows.length + ' countries flagged in all' : '') + '.');
    } else if (sp) out.push('None of ' + sp.areas + ' monitored growing areas is flagged.');
    var dep = singles(r)[0];
    if (dep) out.push(clink(dep.to) + ' takes ' + Math.round(dep.share_of_importer_pct) + '% of its ' + esc(lower(r.m)) + ' imports from ' + clink(dep.from) + '.');
    else if (r.top) out.push(clink(r.top.iso) + ' ships ' + Math.round(r.top.share_pct) + '% of world exports.');
    return out.join(' ');
  }
  function singles(r) {
    var mx = r.mx; if (!mx) return [];
    var big = {}; (mx.flows || []).forEach(function (f) { if (!big[f.to] || f.share_of_importer_pct > big[f.to].share_of_importer_pct) big[f.to] = f; });
    return Object.keys(big).map(function (k) { return big[k]; }).filter(function (f) { return f.share_of_importer_pct >= 50 && f.t >= 0.002 * mx.world_t; }).sort(function (a, b) { return b.t - a.t; });
  }
  /* Lead chart: the last 12 months (observed, solid), the same months a year earlier (observed, thin grey) and the band
     between the lowest and highest print for each calendar month in the earlier years on file. Drawn after insertion,
     at the figure's real width, so the type stays readable at 390. */
  function chartModel(p) {
    var H = p.H; if (H.length < 13) return null;
    var cur = H.slice(-12), prior = H.slice(0, -12), by = {};
    H.forEach(function (h) { by[h.month] = h.value; });
    var pts = cur.map(function (h) {
      var mm = h.month.slice(5), y = +h.month.slice(0, 4), v = prior.filter(function (x) { return x.month.slice(5) === mm; }).map(function (x) { return x.value; });
      return { month: h.month, v: h.value, prev: by[(y - 1) + '-' + mm], lo: v.length ? Math.min.apply(null, v) : null, hi: v.length ? Math.max.apply(null, v) : null };
    });
    return { p: p, pts: pts, from: prior[0].month.slice(0, 4), to: prior[prior.length - 1].month.slice(0, 4) };
  }
  function drawChart(fig) {
    var c = fig._m, W = Math.max(300, Math.round(fig.clientWidth)), Ht = W < 520 ? 200 : 240, L = 52, R = W < 520 ? 74 : 104, T = 10, B = 24, n = c.pts.length;
    var vals = []; c.pts.forEach(function (d) { [d.v, d.prev, d.lo, d.hi].forEach(function (x) { if (x != null) vals.push(x); }); });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), pad = (hi - lo) * 0.08 || hi * 0.05; lo -= pad; hi += pad;
    var x = function (i) { return L + i * (W - L - R) / (n - 1); }, y = function (v) { return T + (hi - v) / (hi - lo) * (Ht - T - B); };
    var tk = [0, 0.5, 1].map(function (f) { var v = lo + pad + f * (hi - lo - 2 * pad); return '<line class="gr" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '"/><text class="ax" x="' + (L - 6) + '" y="' + (y(v) + 4).toFixed(1) + '" text-anchor="end">' + esc(money(c.p, v)) + '</text>'; }).join('');
    var xt = c.pts.map(function (d, i) { return (W < 520 && i % 2) ? '' : '<text class="ax" x="' + x(i).toFixed(1) + '" y="' + (Ht - 6) + '" text-anchor="middle">' + MON[+d.month.slice(5) - 1] + '</text>'; }).join('');
    var b = c.pts.map(function (d, i) { return d.hi == null ? null : [x(i), y(d.hi), y(d.lo)]; }).filter(Boolean);
    var band = b.length > 1 ? '<path fill="' + BAND + '" d="M' + b.map(function (q) { return q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join('L') + 'L' + b.slice().reverse().map(function (q) { return q[0].toFixed(1) + ' ' + q[2].toFixed(1); }).join('L') + 'Z"/>' : '';
    var path = function (k) { var pen = 'M'; return c.pts.map(function (d, i) { if (d[k] == null) { pen = 'M'; return ''; } var s = pen + x(i).toFixed(1) + ' ' + y(d[k]).toFixed(1); pen = 'L'; return s; }).join(''); };
    var e = c.pts[n - 1], lab = [{ y: y(e.v), t: money(c.p, e.v), cls: 'tag' }];
    if (e.prev != null) lab.push({ y: y(e.prev), t: 'year earlier', cls: 'tag sub' });
    if (e.hi != null) lab.push({ y: y((e.hi + e.lo) / 2), t: c.from + '-' + c.to.slice(2), cls: 'tag band' });
    lab.sort(function (a, b2) { return a.y - b2.y; }).forEach(function (l, i, a) { if (i && l.y - a[i - 1].y < 14) l.y = a[i - 1].y + 14; });
    fig.querySelector('.cp-svg').innerHTML = '<svg viewBox="0 0 ' + W + ' ' + Ht + '" width="' + W + '" height="' + Ht + '" role="img" aria-label="' + esc(c.p.label + ', monthly average, ' + mon(c.pts[0].month) + ' to ' + mon(e.month) + ', against the ' + c.from + '-' + c.to + ' range for each month') + '">'
      + tk + band + '<path class="ln prior" style="stroke:' + PRIOR + '" d="' + path('prev') + '"/><path class="ln" style="stroke:' + LINE + '" d="' + path('v') + '"/>'
      + '<circle cx="' + x(n - 1).toFixed(1) + '" cy="' + y(e.v).toFixed(1) + '" r="3.5" fill="' + LINE + '"/>'
      + lab.map(function (l) { return '<text class="' + l.cls + '" x="' + (W - R + 8) + '" y="' + (l.y + 4).toFixed(1) + '">' + esc(l.t) + '</text>'; }).join('')
      + xt + '<line class="xh" y1="' + T + '" y2="' + (Ht - B) + '" visibility="hidden"/></svg>';
    var svg = fig.querySelector('svg'), tip = fig.querySelector('.cp-tip'), xh = svg.querySelector('.xh');
    var move = function (ev) {
      var box = svg.getBoundingClientRect(), cx = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - box.left) / box.width * W;
      var i = Math.max(0, Math.min(n - 1, Math.round((cx - L) / ((W - L - R) / (n - 1))))), d = c.pts[i], px = x(i);
      xh.setAttribute('x1', px); xh.setAttribute('x2', px); xh.setAttribute('visibility', 'visible'); tip.hidden = false;
      tip.innerHTML = '<b>' + esc(mon(d.month)) + '</b><span>' + esc(money(c.p, d.v)) + '</span>' + (d.prev != null ? '<span class="cp-mute">Year earlier ' + esc(money(c.p, d.prev)) + '</span>' : '') + (d.hi != null ? '<span class="cp-mute">' + c.from + '-' + c.to + ' range ' + esc(money(c.p, d.lo)) + ' to ' + esc(money(c.p, d.hi)) + '</span>' : '');
      tip.style.left = Math.min(box.width - tip.offsetWidth, Math.max(0, px / W * box.width - tip.offsetWidth / 2)) + 'px';
    };
    svg.addEventListener('mousemove', move); svg.addEventListener('touchmove', move, { passive: true });
    svg.addEventListener('mouseleave', function () { tip.hidden = true; xh.setAttribute('visibility', 'hidden'); });
  }
  function priceSec(r) {
    var p = r.p, out = '<section class="cp-sec cp-price" aria-labelledby="cp-h-price"><h3 id="cp-h-price">Price</h3>';
    if (p) {
      var c = chartModel(p), e = c && c.pts[c.pts.length - 1];
      var pos = e && e.hi != null ? (e.v > e.hi ? 'above' : e.v < e.lo ? 'below' : 'inside') + ' its ' + c.from + '-' + c.to + ' ' + MON[+e.month.slice(5) - 1] + ' range' : null;
      out += '<dl class="cp-kv"><div><dt>' + esc(p.label) + ', ' + esc(mon(p.month)) + '</dt><dd class="cp-big">' + money(p, p.value) + '</dd></div><div><dt>1 month</dt><dd>' + chg(p.chg1) + '</dd></div><div><dt>12 months</dt><dd>' + chg(p.chg12) + '</dd></div>' + (pos ? '<div><dt>Against earlier years</dt><dd>' + esc(pos) + '</dd></div>' : '') + '</dl>'
        + (c ? '<figure class="cp-chart" data-cpchart="1"><div class="cp-svg"></div><div class="cp-tip" hidden></div><figcaption>Monthly average, as of ' + esc(mon(p.month)) + '. Line: last 12 months. Grey: the year before. Band: lowest to highest print for that month, ' + c.from + '-' + c.to + '.</figcaption></figure>' : '');
      if (r.live.length > 1) out += '<p class="cp-also2">Also: ' + r.live.slice(1).map(function (s) { return esc(s.label) + ' ' + money(s, s.value) + ', ' + pct(s.chg12) + ' on the year'; }).join('; ') + '.</p>';
    } else if (!LIVE.pink_sheet) out += '<p class="cp-quiet">The World Bank price file did not load in this session; reload to retry.</p>';
    else out += '<p class="cp-quiet">No world price benchmark' + (r.stopped ? ': the World Bank stopped ' + esc(r.stopped.label) + ' after ' + esc(mon(r.stopped.month)) : ' for ' + esc(lower(r.m))) + '.</p>';
    if (r.loc) out += '<h4>Local market prices, change on the year</h4><table class="cp-mini"><tbody>' + r.loc.rows.slice(0, 6).map(function (x) { return '<tr><td>' + clink(x.iso) + '</td><td class="n">' + pct(x.yoy) + '</td><td class="n cp-mute">' + (x.real != null ? pct(x.real) + ' real' : '') + '</td><td class="cp-mute">' + esc(mon(x.month)) + '</td></tr>'; }).join('') + '</tbody></table><p class="cp-quiet">Median ' + pct(r.loc.median) + ' across ' + r.loc.rows.length + ' countries.' + (r.loc.partial ? ' Some FAO price batches did not load, so countries are missing.' : '') + '</p>';
    else if (LOCAL[r.m.dataKey] && S.st.fpma !== 'ok') out += failed('fpma');
    return out + '</section>';
  }
  /* "Where it is in trouble now": FSCrop country rows for this crop, worst first, with the worst region's season strip. */
  function troubleSec(r) {
    var name = lower(r.m), sp = r.sup, head = '<section class="cp-sec cp-trouble" aria-labelledby="cp-h-tr" id="cp-trouble"><h3 id="cp-h-tr">Where it is in trouble now</h3>';
    if (r.supWait) return head + (r.supWait === 'failed' && S.st.cs === 'ok' ? '<p class="cp-quiet">The crop monitor file has no rows for this crop.</p>' : failed('cs')) + '</section>';
    if (!sp && r.m.cat === 'INPUT') return { line: esc(title(r.m)) + ' is a farm input, so the crop monitor has no harvest reading for it; plant outages and export curbs come through the headlines.' };
    if (!sp) return { line: 'The crop monitor does not cover ' + esc(name) + '; it rates growing areas for ' + (window.FSCrop ? FSCrop.linkedCommodities().map(function (k) { var x = meta(k); return x ? link(x, lower(x)) : ''; }).filter(Boolean).join(', ') : 'the main staples') + '.' };
    if (!sp.rows.length) return { line: sp.areas + ' ' + esc(name) + ' growing areas checked, none flagged (crop monitor, ' + esc(day(csAsOf())) + ').' };
    var tr = function (t) {
      var rg = FSCrop.region(t.driver || (t.regions || [])[0]), why = dash(String(t.reason || '').split(/;\s*/)[0]).replace(/^[^:]*\(\d+(\.\d+)?% of crop area\):\s*/, '');
      return '<tr><th scope="row">' + clink(t.iso) + '<small>' + esc(why) + '</small></th><td>' + lv(t.level) + '</td><td class="cp-hm">' + regLink(rg) + ((t.regions || []).length > 1 ? ' <span class="cp-mute">+' + (t.regions.length - 1) + '</span>' : '') + '</td>'
        + '<td class="cp-hm cp-season">' + (rg && window.FSSatCrops ? FSSatCrops.strip(rg.season_strip) : '') + '</td><td class="cp-num">' + esc((rg && rg.next_harvest) || t.next_harvest || '-') + '</td></tr>';
    };
    var thead = '<thead><tr><th scope="col">Country</th><th scope="col">Level</th><th scope="col" class="cp-hm">Region</th><th scope="col" class="cp-hm">Season, today marked</th><th scope="col">Next harvest</th></tr></thead>';
    var n = sp.rows.length;
    return head + '<p class="cp-sum">' + n + ' countr' + (n > 1 ? 'ies' : 'y') + ' flagged across ' + sp.areas + ' monitored growing areas, worst first' + (sp.nodata ? '; ' + sp.nodata + ' areas have no reading' : '') + '. Crop monitor, ' + esc(day(csAsOf())) + '.</p>'
      + '<table class="cp-mini cp-trt">' + thead + '<tbody>' + sp.rows.slice(0, 8).map(tr).join('') + '</tbody></table>'
      + (n > 8 ? '<details class="cp-fold"><summary>' + (n - 8) + ' more flagged</summary><table class="cp-mini cp-trt">' + thead + '<tbody>' + sp.rows.slice(8).map(tr).join('') + '</tbody></table></details>' : '') + '</section>';
  }
  function tradeSec(r) {
    var mx = r.mx, head = '<section class="cp-sec cp-trade" aria-labelledby="cp-h-flow"><h3 id="cp-h-flow">Who exports, who depends</h3>';
    if (!mx && S.st.tm !== 'ok') return head + failed('tm') + '</section>';
    if (!mx) {
      var com = typeof _beefData === 'function' ? (_beefData() || {})[r.m.dataKey] : null, fl = com && Array.isArray(com.flows) ? com.flows.slice().sort(function (a, b) { return (b.value || 0) - (a.value || 0); }) : [];
      if (!fl.length) return { line: 'No trade flows on file for ' + esc(lower(r.m)) + '.' };
      return head + '<table class="cp-mini"><thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col" class="n">' + esc(com.unit || 'kt') + '</th><th scope="col">Basis</th></tr></thead><tbody>'
        + fl.slice(0, 10).map(function (f) { return '<tr><td>' + clink(f.from) + '</td><td>' + clink(f.to) + '</td><td class="n">' + Number(f.value || 0).toLocaleString('en-GB', { maximumFractionDigits: 1 }) + '</td><td class="cp-mute">' + (f.kind === 'observed' ? 'observed' : 'modelled') + '</td></tr>'; }).join('') + '</tbody></table>'
        + '<p class="cp-quiet">Largest corridors from the curated atlas; FAOSTAT\'s trade matrix does not cover this commodity.</p></section>';
    }
    var maxE = mx.top_exporters[0] ? mx.top_exporters[0].share_pct : 1, big = {};
    (mx.flows || []).forEach(function (f) { if (!big[f.to] || f.share_of_importer_pct > big[f.to].share_of_importer_pct) big[f.to] = f; });
    var ex = mx.top_exporters.slice(0, 8).map(function (e) { return '<tr><td>' + clink(e.iso) + '</td><td class="n">' + tonnes(e.t) + '</td><td class="n cp-share"><span class="cp-shb"><i style="width:' + Math.max(2, 100 * e.share_pct / maxE).toFixed(0) + '%"></i></span>' + Math.round(e.share_pct) + '%</td></tr>'; }).join('');
    var im = mx.top_importers.slice(0, 8).map(function (e) { var f = big[e.iso]; return '<tr><td>' + clink(e.iso) + '</td><td class="n">' + tonnes(e.t) + '</td><td class="n">' + Math.round(e.share_pct) + '%</td><td>' + (f ? clink(f.from) + ' <span class="cp-num cp-mute">' + Math.round(f.share_of_importer_pct) + '%</span>' : '<span class="cp-mute">-</span>') + '</td></tr>'; }).join('');
    var single = singles(r);
    return head + '<div class="cp-tw"><div><h4>Exporters, ' + mx.year + '</h4><table class="cp-mini"><thead><tr><th scope="col">Country</th><th scope="col" class="n">Exports</th><th scope="col" class="n">World share</th></tr></thead><tbody>' + ex + '</tbody></table></div>'
      + '<div><h4>Importers, ' + mx.year + '</h4><table class="cp-mini"><thead><tr><th scope="col">Country</th><th scope="col" class="n">Imports</th><th scope="col" class="n">World share</th><th scope="col">Main supplier, share</th></tr></thead><tbody>' + im + '</tbody></table></div>'
      + '<figure class="cp-map" data-cpmap="1"><div class="cp-mapsvg" aria-hidden="true"></div><figcaption>Largest ' + Math.min(14, (mx.flows || []).length) + ' corridors, ' + mx.year + '; line width by tonnes.</figcaption></figure></div>'
      + (single.length ? '<p class="cp-sum">' + single.length + ' importer' + (single.length > 1 ? 's take' : ' takes') + ' half or more from one supplier: ' + single.slice(0, 6).map(function (f) { return clink(f.to) + ' ' + Math.round(f.share_of_importer_pct) + '% from ' + clink(f.from); }).join(', ') + '.</p>' : '') + '</section>';
  }
  /* Corridor map: great-circle lines on the shared Natural Earth file (window._geoPromise); lines only, no sized marks. */
  function drawMap(fig, mx) {
    if (!window.d3 || typeof COUNTRY_LL === 'undefined') return;
    var geo = window._geoPromise || (window._geoPromise = fetch('data/geo/ne_50m_admin_0_countries.geojson').then(function (r) { if (!r.ok) throw new Error('geo ' + r.status); return r.json(); }));
    geo.then(function (g) {
      var box = fig.querySelector('.cp-mapsvg'); if (!box || !box.isConnected) return;
      var W = Math.max(280, Math.round(box.clientWidth)), H = Math.round(W * 0.5), pr = d3.geoNaturalEarth1().fitExtent([[4, 4], [W - 4, H - 4]], { type: 'Sphere' }), path = d3.geoPath(pr);
      var fl = (mx.flows || []).slice().sort(function (a, b) { return b.t - a.t; }).slice(0, 14).filter(function (f) { return COUNTRY_LL[f.from] && COUNTRY_LL[f.to]; });
      var mxT = fl.length ? fl[0].t : 1, ll = function (i) { var c = COUNTRY_LL[i]; return [c[1], c[0]]; };
      var land = (g.features || []).filter(function (f) { var p = f.properties || {}; return (p.ADMIN || p.name) !== 'Antarctica'; }).map(function (f) { return path(f); }).join('');
      var ex = {}; fl.forEach(function (f) { ex[f.from] = 1; });
      box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '"><path class="land" d="' + land + '"/>'
        + fl.map(function (f) { return '<path class="arc" stroke-width="' + (0.8 + 3.2 * Math.sqrt(f.t / mxT)).toFixed(2) + '" d="' + path({ type: 'LineString', coordinates: [ll(f.from), ll(f.to)] }) + '"/>'; }).join('')
        + Object.keys(ex).slice(0, 4).map(function (i) { var p = pr(ll(i)); return p ? '<text x="' + p[0].toFixed(1) + '" y="' + (p[1] - 6).toFixed(1) + '" text-anchor="middle">' + esc(cname(i)) + '</text>' : ''; }).join('') + '</svg>';
    }).catch(function () { var box = fig.querySelector('.cp-mapsvg'); if (box) box.innerHTML = '<p class="cp-quiet">The world outline did not load, so the corridor map is not drawn; the tables carry the same flows.</p>'; });
  }
  function ensoSec(r) {
    var name = lower(r.m), h = ENSO[r.m.dataKey], go = '<a href="/?tab=elnino&amp;sub=ensoharvest' + (h ? '&amp;h=' + esc(h) : '') + '">Harvests lookup</a>';
    if (!h) return { line: 'The El Niño harvest model does not cover ' + esc(name) + ' (' + go + ').' };
    if (r.supWait) return '<section class="cp-sec"><h3>El Niño exposure</h3>' + failed('cs') + '</section>';
    var en = r.enso; if (!en || !en.regs.length) return { line: 'No monitored ' + esc(name) + ' area carries an El Niño harvest effect; see the ' + go + '.' };
    var by = {}; en.regs.forEach(function (x) { (by[x.iso] = by[x.iso] || []).push(x); });
    var rows = Object.keys(by).map(function (iso) { var a = by[iso], v = a.map(function (x) { return x.signals.enso.change_pct; }); return { iso: iso, a: a, min: Math.min.apply(null, v), max: Math.max.apply(null, v), basis: a.some(function (x) { return x.signals.enso.basis === 'published'; }) ? 'published' : 'modelled' }; }).sort(function (a, b) { return a.min - b.min; });
    return '<section class="cp-sec cp-enso" aria-labelledby="cp-h-enso"><h3 id="cp-h-enso">El Niño exposure: ' + esc(en.word.toLowerCase()) + '</h3><table class="cp-mini"><thead><tr><th scope="col">Country</th><th scope="col" class="cp-hm">Areas</th><th scope="col" class="n">Harvest change</th><th scope="col">Basis</th></tr></thead><tbody>'
      + rows.slice(0, 8).map(function (x) { return '<tr><td>' + clink(x.iso) + '</td><td class="cp-hm">' + x.a.slice(0, 2).map(regLink).join(', ') + (x.a.length > 2 ? ' <span class="cp-mute">+' + (x.a.length - 2) + '</span>' : '') + '</td><td class="n">' + pct(x.min, 0) + (x.max !== x.min ? ' to ' + pct(x.max, 0) : '') + '</td><td class="cp-mute">' + x.basis + '</td></tr>'; }).join('')
      + '</tbody></table><p class="cp-quiet">Average harvest change in past El Niño years. Pattern-consistent, not attributed and not a forecast for this season. Open the ' + go + ' for ' + esc(name) + '.</p></section>';
  }
  function newsSec(r) {
    var env = LIVE.commodity_news, keys = (NEWS[r.m.dataKey] || []).concat([r.m.dataKey]);
    if (!env || !env.data) return { line: 'The headline file did not load in this session.' };
    var it = (env.data.items || []).filter(function (x) { return (x.matched || []).some(function (k) { return keys.indexOf(k) >= 0; }); }).sort(function (a, b) { return String(b.published_at).localeCompare(String(a.published_at)); });
    if (!it.length) return { line: 'No headline in the ' + esc(day(String((env._meta || {}).generated_at || '').slice(0, 10))) + ' pull mentions ' + esc(lower(r.m)) + '.' };
    return '<section class="cp-sec cp-news" aria-labelledby="cp-h-news"><h3 id="cp-h-news">Headlines</h3><ul>' + it.slice(0, 5).map(function (x) { return '<li><a href="' + (/^https?:\/\//i.test(x.url || '') ? esc(x.url) : '#') + '" target="_blank" rel="noopener">' + esc(dash(x.title)) + '</a> <span class="cp-mute">' + esc(x.source) + ', ' + esc(day(String(x.published_at || '').slice(0, 10))) + '</span></li>'; }).join('') + '</ul></section>';
  }
  function methodFold(r, B) {
    var mx = r.mx, li = [];
    li.push('Price: World Bank Pink Sheet (CMO), monthly averages in nominal US dollars, observed' + (r.p ? ', latest ' + esc(mon(r.p.month)) : '') + '. No futures feed: no keyless daily futures source returns data.' + (r.lost.length ? ' Not in the latest workbook: ' + esc(r.lost.join(', ').replace(/_/g, ' ')) + '.' : ''));
    if (r.sup) li.push('Supply: crop monitor (crop_signals.json), ' + r.sup.areas + ' growing areas for ' + esc(r.sup.crop) + ', as of ' + esc(day(csAsOf())) + '. Levels come from satellite vegetation health and rain (observed); forecasts, El Niño and price signals add weight but never set a level alone.');
    if (mx) li.push('Trade: FAOSTAT ' + (mx.matrix === 'fertilizer' ? 'fertilizer ' : '') + 'detailed trade matrix, ' + mx.year + ', ' + esc(mx.basis) + '. ' + Math.round(100 - mx.mirror_share_pct) + '% of tonnes are importer-reported, the rest from exporters\' declarations; supplier shares read from the largest ' + (mx.flows || []).length + ' corridors.' + ((mx.exporters_not_reporting || []).length ? ' ' + mx.exporters_not_reporting.map(cname).join(', ') + ' filed no export data, so ' + (mx.exporters_not_reporting.length > 1 ? 'their shares are' : 'its share is') + ' seen only through importers and understated.' : ''));
    if (r.enso && r.enso.regs.length) li.push('El Niño: per-area average harvest change in past El Niño years, from the El Niño harvest model (fitted = modelled, literature = published). Exposure word from the largest fall: High below -20%, Medium -5 to -20%, Low above -5%.');
    if (r.loc) li.push('Local prices: FAO GIEWS FPMA, ' + esc(r.loc.crop) + ' series in nominal local currency, latest months ' + esc(mon(r.loc.from)) + (r.loc.to !== r.loc.from ? ' to ' + esc(mon(r.loc.to)) : '') + ', observed.');
    if (LIVE.commodity_news) li.push('Headlines: publisher RSS, matched to the commodity by keyword (a modelled match).');
    var brief = B && BRIEF[r.m.dataKey] && B.crops && B.crops[BRIEF[r.m.dataKey]];
    return '<details class="cp-fold"><summary>Method and sources</summary><ul class="cp-meth">' + li.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>'
      + (brief && typeof _mbCrop === 'function' ? '<h4>Market brief</h4>' + _mbCrop(B, brief) : '') + '</details>';
  }
  function detail(root, dk) {
    var m = meta(dk); if (!m) return;
    var r = row(m), B = briefs(), lines = [], blocks = [];
    /* Price and El Niño share the first row; when El Niño is a one-line note the price block takes the full width. */
    var en = ensoSec(r), pr = priceSec(r);
    if (typeof en !== 'string') pr = pr.replace('cp-sec cp-price', 'cp-sec cp-price cp-full');
    [pr, en, troubleSec(r), tradeSec(r), newsSec(r)].forEach(function (s) { if (typeof s === 'string') blocks.push(s); else lines.push(s.line); });
    root.innerHTML = '<article class="cp cp-page" aria-labelledby="cp-title"><nav class="cp-bar"><button type="button" class="cp-back" data-cpback>All commodities</button></nav>'
      + '<header class="cp-head"><h2 id="cp-title">' + esc(title(m)) + '</h2><p class="cp-answer">' + verdict(r) + '</p></header>'
      + '<div class="cp-grid">' + blocks.join('') + (lines.length ? '<section class="cp-sec cp-lines" aria-label="Not covered"><ul>' + lines.map(function (l) { return '<li>' + l + '</li>'; }).join('') + '</ul></section>' : '') + '</div>'
      + methodFold(r, B) + '<p class="cp-src">World Bank monthly averages, observed' + (r.p ? ', to ' + esc(mon(r.p.month)) : '') + '; no futures feed. ' + (r.sup ? 'Crop monitor as of ' + esc(day(csAsOf())) + '. ' : '') + (r.mx ? 'FAOSTAT trade ' + r.mx.year + '.' : '') + '</p></article>';
    var fig = root.querySelector('[data-cpchart]'); if (fig && r.p) { fig._m = chartModel(r.p); drawChart(fig); }
    var mp = root.querySelector('[data-cpmap]'); if (mp && r.mx) drawMap(mp, r.mx);
  }

  /* ---------- wiring ---------- */
  function host() { return document.getElementById('commodities-grid'); }
  function hideLegacy(on) {
    ['commodity-hero', 'commodity-toolbar', 'commodity-detail'].forEach(function (id) { var e = document.getElementById(id); if (e) e.hidden = on; });
    var mb = document.getElementById('mb-root'), g = host();
    if (mb && g && !document.getElementById('cp-mbfold')) {   // the market brief moves under the table, folded
      var d = document.createElement('details'); d.id = 'cp-mbfold'; d.className = 'cp-fold cp-mbfold';
      d.innerHTML = '<summary>Market brief by crop or region</summary>';
      g.parentNode.insertBefore(d, g.nextSibling); d.appendChild(mb);
    }
    var f = document.getElementById('cp-mbfold'); if (f) f.hidden = !!S.key;
  }
  function render() {
    var g = host(); if (!g) return;
    g.classList.add('cp-host'); hideLegacy(true);
    if (!g.dataset.cpwired) { g.dataset.cpwired = '1'; wire(g); }
    if (S.key) detail(g, S.key); else overview(g);
  }
  var rz;
  window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { var g = host(); if (g && S.key && g.querySelector('[data-cpchart]')) render(); }, 200); });
  function wire(g) {
    g.addEventListener('click', function (ev) {
      var t = ev.target;
      var s = t.closest('[data-cpsort]'); if (s) { var k = s.getAttribute('data-cpsort'); S.dir = S.sort === k ? -S.dir : (k === 'name' ? 1 : -1); S.sort = k; return render(); }
      if (t.closest('[data-cpback]')) return close();
      var ew = t.closest('[data-mbew]'); if (ew && typeof _mbEW === 'function') return _mbEW(ew.getAttribute('data-mbew'));
      var mp = t.closest('[data-mbmap]'); if (mp && typeof _mbMap === 'function') return _mbMap(mp.getAttribute('data-mbmap'));
      var go = t.closest('[data-cpgo]');
      if (go && !(ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button)) { ev.preventDefault(); ev.stopPropagation(); return open(go.getAttribute('data-cpgo')); }
      var tr = t.closest('tr[data-cpopen]'); if (tr && !t.closest('a')) return open(tr.getAttribute('data-cpopen'));
    });
    g.addEventListener('input', function (ev) { if (ev.target.id !== 'cp-q') return; S.q = ev.target.value; var pos = ev.target.selectionStart; render(); var i = document.getElementById('cp-q'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } });
  }
  function open(key) {
    var m = meta(key) || all().find(function (x) { return x.key === key; }); if (!m) return;
    S.key = m.dataKey;
    try { updateURL({ commodity: m.dataKey, country: null }); URL_STATE._last.commodity = m.key; } catch (e) {}
    if (typeof showTab === 'function' && !(document.getElementById('tab-commodities') || {}).classList.contains('active')) showTab('commodities');
    ensure().then(function () { render(); var g = host(); if (g) { g.scrollIntoView({ block: 'start' }); g.tabIndex = -1; g.focus({ preventScroll: true }); } });
  }
  function close() {
    S.key = null;
    try { updateURL({ commodity: null }); URL_STATE._last.commodity = null; } catch (e) {}
    render(); var g = host(); if (g) g.scrollIntoView({ block: 'start' });
  }
  function overviewNow() { render(); ensure().then(render); }
  var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'js/cmd-page.css'; document.head.appendChild(css);
  window.CmdPage = { render: overviewNow, open: open, close: close, ensure: ensure, row: function (k) { return row(meta(k)); } };
})();
