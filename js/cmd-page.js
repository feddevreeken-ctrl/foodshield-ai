/* FoodShield - Commodities tab (2026-12-15 revamp, 2026-12-16 redesign). window.CmdPage.
   Overview: one answer line, then one table grouped Grains / Oils / Softs / Proteins / Fruit, vegetables and roots /
   Fertilizer: 12-month sparkline, price, 1- and 12-month change, supply now, top exporter, El Niño exposure. Commodities
   with none of price, crop monitor or El Niño model collapse into one "also tracked" line per group.
   A "biggest movers" strip (top 3 risers and fallers on 12 months, observed) sits above the table; the whole row opens.
   Commodity page (js/cmd-detail.js, js/cmd-risk.js, js/cmd-chart.js, loaded on first open): header with verdict, price,
   supply now, trade, risks, what to watch, headlines, one Method fold. This file holds the shared helpers (window.CmdKit),
   the overview and the wiring. Reads only data already published under data/:
     worldbank_pink_sheet.json (LIVE.pink_sheet)   World Bank monthly prices, observed
     fpma_prices.json by_crop                       FAO GIEWS local market prices, observed
     crop_signals.json via FSCrop                   growing-area flags, observed (modelled inputs never set a level)
     trade_matrix.json (loadTradeMatrix)            FAOSTAT detailed trade matrix (food and fertilizer), reported/mirror
     commodity_flows.json (_beefData)               curated corridor atlas, for commodities FAOSTAT's matrix lacks
     market_briefs.json, commodity_news.json        rule-based brief and headline pull
     enso.json, trade_restrictions.json, chokepoints  El Niño periods, export measures, routes (commodity page)
   Nothing is estimated here: a missing input is named, never filled. Text helpers: index.html (_escFeed, fsCountryLink). */
(function () {
  'use strict';
  /* Site root from this script's own URL, so module and asset paths hold under clean paths (/commodities/maize). */
  var ROOT = ((document.currentScript && document.currentScript.src) || '').replace(/js\/cmd-page\.js.*$/, '');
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
  var href = function (dk) { return typeof fsCropHref === 'function' ? fsCropHref(dk) : '?tab=commodities&commodity=' + encodeURIComponent(dk); };
  function link(m, label, cls) { return '<a' + (cls ? ' class="' + cls + '"' : '') + ' href="' + esc(href(m.dataKey)) + '" data-cpgo="' + esc(m.dataKey) + '">' + esc(label || title(m)) + '</a>'; }
  /* Source jargon in place names ("Zambezia (main MIRCA2000 rice province)", "second corn province") never shows: same rule as
     ctr-flowmap.js clean, plus the bare main/second ... province pattern. */
  var cleanPlace = function (s) {
    return String(s == null ? '' : s).replace(/\s*\([^)]*(?:MIRCA\d*|crop signals|(?:main|second|third)\b[^)]*province)[^)]*\)/gi, '')
      .replace(/\s*[,;:-]?\s*\b(?:main|second|third)\s+(?:[\w-]+\s+){0,3}province\b/gi, '').replace(/\s{2,}/g, ' ').replace(/[\s,;:-]+$/, '').trim();
  };
  function regLink(rg) {
    if (!rg) return '';
    var href = window.FSSatReport && FSSatReport.href ? FSSatReport.href(rg.id) : '/' + (rg.report_href || '');
    return '<a href="' + esc(href) + '" data-satgo="' + esc(rg.id) + '">' + esc(cleanPlace(rg.area)) + '</a>';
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
      S.enso ? null : opt('enso').then(function (e) { S.enso = e ? (e.data || null) : null; }),
      S.credits ? null : fetch(ROOT + 'assets/crops/CREDITS.json').then(function (r) { return r.ok ? r.json() : {}; }).then(function (j) { S.credits = j || {}; }, function () { S.credits = {}; }),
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
    if (!regs.length) return { regs: [], word: sp ? 'No effect found' : null };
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
    if (r.supWait) return '<span class="cp-mute">' + (r.supWait === 'failed' ? 'Did not load' : 'Loading') + '</span>';
    var sp = r.sup; if (!sp) return '<span class="cp-mute">Not covered</span>';
    if (!sp.rows.length) return '<span class="cp-mute">Clear</span>';
    return lv(sp.worst) + ' <a class="cp-cnt" href="' + esc(typeof fsCropHref === 'function' ? fsCropHref(r.m.dataKey) : '#') + '" data-cpgo="' + esc(r.m.dataKey) + '">' + sp.rows.length + ' countr' + (sp.rows.length > 1 ? 'ies' : 'y') + '</a>';
  }
  var SORTS = { name: function (r) { return title(r.m); }, chg1: function (r) { return r.p ? r.p.chg1 : null; }, chg12: function (r) { return r.p ? r.p.chg12 : null; },
    sup: function (r) { return r.sup ? r.sup.rank : null; }, top: function (r) { return r.top ? r.top.share_pct : null; }, enso: function (r) { return r.enso && r.enso.min != null ? -r.enso.min : null; } };
  function sorted(rows) {
    var f = SORTS[S.sort] || SORTS.chg12;
    return rows.slice().sort(function (a, b) {
      /* No world price (series ended, or none): always last in its group. */
      if (!!a.p !== !!b.p) return a.p ? -1 : 1;
      var x = f(a), y = f(b);
      if (x == null && y == null) return title(a.m).localeCompare(title(b.m));
      if (x == null) return 1; if (y == null) return -1;
      return typeof x === 'string' ? S.dir * x.localeCompare(y) : S.dir * (x - y);
    });
  }
  function overview(root) {
    var rows = all().map(row), wb = rows.filter(function (r) { return r.p; }), asOf = (LIVE.pink_sheet || {}).as_of_month, q = S.q.toLowerCase();
    var up = wb.filter(function (r) { return r.p.chg12 > 0; }).length, down = wb.filter(function (r) { return r.p.chg12 < 0; }).length;
    var flagged = rows.filter(function (r) { return r.sup && r.sup.rows.length; });
    var wt = function (r) { return (r.mx && r.mx.world_t) || 0; };
    var answer = LIVE.pink_sheet ? 'Prices: <b>' + up + ' up, ' + down + ' down</b> on the year to ' + esc(mon(asOf)) + '.' : 'The World Bank price file did not load in this session; reload to retry.';
    var bl = [];
    if (S.st.cs === 'ok') {
      if (!flagged.length) bl.push('No monitored crop is flagged, as of ' + esc(day(csAsOf())) + '.');
      else {
        /* Name the worst level present, the three largest by world export tonnes (FAOSTAT); the rest sit in the table. */
        var topLv = flagged.reduce(function (a, r) { return Math.min(a, LV_ORD[r.sup.worst]); }, 9), word = (window.FSCrop && FSCrop.word[Object.keys(LV_ORD).filter(function (k) { return LV_ORD[k] === topLv; })[0]]) || 'Warning';
        var atTop = flagged.filter(function (r) { return LV_ORD[r.sup.worst] === topLv; }).sort(function (a, b) { return wt(b) - wt(a) || title(a.m).localeCompare(title(b.m)); });
        var names = atTop.slice(0, 3).map(function (r) { return link(r.m, lower(r.m)); }), more = atTop.length - names.length;
        bl.push('<b>' + flagged.length + ' commodit' + (flagged.length === 1 ? 'y' : 'ies') + ' flagged</b> by the crop monitor, as of ' + esc(day(csAsOf())) + '.');
        bl.push(atTop.length + ' at ' + esc(word) + ', the worst level present: ' + (more > 0 ? names.join(', ') + ' and ' + more + ' more' : names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0]) + '.');
      }
    } else if (S.st.cs === 'failed') bl.push('The crop monitor did not load in this session.');
    var match = function (r) { return !q || (title(r.m) + ' ' + r.m.dataKey + ' ' + r.m.key).toLowerCase().indexOf(q) >= 0; };
    var shown = 0;
    var th = function (k, l, cls) { var on = S.sort === k; return '<th scope="col" class="' + (cls || '') + '" aria-sort="' + (on ? (S.dir > 0 ? 'ascending' : 'descending') : 'none') + '"><button type="button" data-cpsort="' + k + '">' + l + (on ? (S.dir > 0 ? ' <span aria-hidden="true">&#8593;</span>' : ' <span aria-hidden="true">&#8595;</span>') : '') + '</button></th>'; };
    var body = GROUPS.map(function (g) {
      var mine = rows.filter(function (r) { return g[1].indexOf(GROUP_OF[r.m.dataKey] || r.m.cat) >= 0 && match(r); });
      var main = sorted(mine.filter(function (r) { return !TRADE_ONLY[r.m.dataKey] && (r.p || r.stopped || r.sup || r.supWait || (r.enso && r.enso.word)); }));
      var rest = mine.filter(function (r) { return main.indexOf(r) < 0; }).sort(function (a, b) { return title(a.m).localeCompare(title(b.m)); });
      shown += mine.length; if (!mine.length) return '';
      return '<tbody><tr class="cp-grp"><th scope="rowgroup" colspan="9">' + esc(g[0]) + '</th></tr>' + main.map(function (r) {
        var p = r.p, price = p ? money(p, p.value) : r.stopped ? '<span class="cp-mute" title="' + esc('The World Bank ended this series after ' + mon(r.stopped.month)) + '">Series ended ' + esc(mon(r.stopped.month)) + '</span>' : '<span class="cp-mute">Not covered</span>';
        var nc = '<span class="cp-mute">Not covered</span>';
        return '<tr data-cpopen="' + esc(r.m.dataKey) + '"><th scope="row">' + link(r.m, null, 'cp-rowlink') + '</th>'
          + '<td class="cp-sp">' + (p ? spark(p) : '') + '</td><td class="n cp-hm' + (p ? '' : ' is-wide') + '" data-l="Price">' + price + '</td><td class="n cp-hm" data-l="1 month">' + (p ? chg(p.chg1) : '') + '</td><td class="n" data-l="12 months">' + (p ? chg(p.chg12) : '') + '</td>'
          + '<td data-l="Supply now">' + supCell(r) + '</td><td class="cp-hm" data-l="Top exporter">' + (r.top ? clink(r.top.iso) + ' <span class="cp-num">' + Math.round(r.top.share_pct) + '%</span>' : nc) + '</td>'
          + '<td class="cp-hm" data-l="El Niño">' + (r.enso && r.enso.word ? esc(r.enso.word) : nc) + '</td><td class="cp-go" aria-hidden="true"></td></tr>';
      }).join('') + (rest.length ? '<tr class="cp-also"><td colspan="9">Trade data only: ' + rest.map(function (r) { return link(r.m); }).join(', ') + '</td></tr>' : '') + '</tbody>';
    }).join('');
    var down2 = Object.keys(S.st).filter(function (k) { return S.st[k] === 'failed'; }).map(function (k) { return FAIL[k]; });
    root.innerHTML = '<section class="cp" aria-label="Commodities">'
      + '<header class="cp-head"><h2>Commodities</h2><p class="cp-answer">' + answer + '</p>' + (bl.length ? '<ul class="cp-bul cp-lede-bul">' + bl.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : '') + '</header>'
      + movers(wb, asOf)
      + '<div class="cp-tools"><label class="cp-search"><span class="sr-only">Search commodities</span><input type="search" id="cp-q" placeholder="Find a commodity" value="' + esc(S.q) + '" autocomplete="off"></label>'
      + '<span class="cp-count" aria-live="polite">' + shown + ' of ' + rows.length + '</span></div>'
      + '<div class="cp-tblw"><table class="cp-tbl"><thead><tr>' + th('name', 'Commodity') + '<th scope="col" class="cp-sp">Trend</th><th scope="col" class="n cp-hm">Price, ' + esc(mon(asOf)) + '</th>'
      + th('chg1', '1 month', 'n cp-hm') + th('chg12', '12 months', 'n') + th('sup', 'Supply now') + th('top', 'Top exporter', 'cp-hm') + th('enso', 'El Niño', 'cp-hm') + '<th class="cp-go" aria-hidden="true"></th></tr></thead>'
      + (body || '<tbody><tr><td colspan="9" class="cp-mute">No commodity matches "' + esc(S.q) + '".</td></tr></tbody>') + '</table></div>'
      + (down2.length ? '<p class="cp-src">Did not load in this session: ' + esc(down2.join(', ')) + '.</p>' : '') + '<details class="cp-fold"><summary>Sources and definitions</summary><p class="cp-src">Prices: World Bank Pink Sheet monthly averages, nominal US dollars, observed; no futures feed. Supply now: worst crop-monitor level and countries at Watch or above (satellite vegetation and rain, observed). Top exporter: FAOSTAT detailed trade matrix, 2024. El Niño: largest average harvest fall in past El Niño years across monitored areas, High below -20%, Medium -5 to -20%, Low above -5%; pattern-consistent, not a forecast.</p></details></section>';
  }

  /* Biggest movers: the three largest rises and falls on 12 months among live World Bank series (observed). */
  function movers(wb, asOf) {
    var c = wb.filter(function (r) { return r.p.chg12 != null && !TRADE_ONLY[r.m.dataKey]; }).sort(function (a, b) { return b.p.chg12 - a.p.chg12; });
    if (c.length < 4) return '';
    var up = c.filter(function (r) { return r.p.chg12 > 0; }).slice(0, 3), dn = c.filter(function (r) { return r.p.chg12 < 0; }).reverse().slice(0, 3);
    var li = function (r) { return '<li><a href="' + esc(href(r.m.dataKey)) + '" data-cpgo="' + esc(r.m.dataKey) + '"><span class="cp-mv-n">' + esc(title(r.m)) + '</span><span class="cp-mv-c">' + pct(r.p.chg12) + '</span><span class="cp-mv-p">' + money(r.p, r.p.value) + '</span></a></li>'; };
    var col = function (h, a, cls) { return a.length ? '<div class="cp-mv-col ' + cls + '"><h3>' + h + '</h3><ol>' + a.map(li).join('') + '</ol></div>' : ''; };
    return '<section class="cp-movers" aria-label="Biggest movers on 12 months">' + col('Biggest rises, 12 months', up, 'is-up') + col('Biggest falls, 12 months', dn, 'is-dn')
      + '<p class="cp-mv-src">World Bank monthly averages to ' + esc(mon(asOf)) + ', observed.</p></section>';
  }

  /* ---------- commodity page: modules loaded on first open ---------- */
  var MODS = ['js/cmd-chart.js', 'js/cmd-risk.js', 'js/cmd-detail.js'];
  function mods() {
    if (window.CmdDetail && window.CmdChart && window.CmdRisk) return Promise.resolve();
    if (S.mods) return S.mods;
    var v = (document.querySelector('script[src*="cmd-page.js"]') || {}).src || '', q = v.indexOf('?') > 0 ? v.slice(v.indexOf('?')) : '';
    S.mods = MODS.reduce(function (p, src) {
      return p.then(function () { return new Promise(function (ok, no) { var t = document.createElement('script'); t.src = ROOT + src + q; t.onload = ok; t.onerror = function () { no(new Error(src)); }; document.head.appendChild(t); }); });
    }, Promise.resolve()).catch(function (e) { S.mods = null; throw e; });
    return S.mods;
  }
  function detail(root, dk) {
    if (window.CmdDetail) return CmdDetail.render(root, dk);
    root.innerHTML = '<p class="cp-quiet">Loading the ' + esc(lower(meta(dk) || { key: dk })) + ' page.</p>';
    mods().then(function () { if (S.key === dk) render(); }, function () { root.innerHTML = '<p class="cp-quiet">The commodity page script did not load; reload to retry.</p>'; });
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
      if (t.closest('[data-cpback]') && !(ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button)) { ev.preventDefault(); return close(); }
      var md = t.closest('[data-cpmode]'); if (md && window.CmdChart) return CmdChart.mode(md);
      var jump = t.closest('[data-cpjump]'); if (jump) { var sec = document.getElementById(jump.getAttribute('data-cpjump')); if (sec) { ev.preventDefault(); sec.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); } return; }
      var ew = t.closest('[data-mbew]'); if (ew && typeof _mbEW === 'function') return _mbEW(ew.getAttribute('data-mbew'));
      var mp = t.closest('[data-mbmap]'); if (mp && typeof _mbMap === 'function') return _mbMap(mp.getAttribute('data-mbmap'));
      var go = t.closest('[data-cpgo]');
      if (go && !(ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button)) { ev.preventDefault(); ev.stopPropagation(); return open(go.getAttribute('data-cpgo')); }
      var tr = t.closest('tr[data-cpopen]'); if (tr && !t.closest('a, button')) return open(tr.getAttribute('data-cpopen'));
    });
    g.addEventListener('input', function (ev) { if (ev.target.id !== 'cp-q') return; S.q = ev.target.value; var pos = ev.target.selectionStart; render(); var i = document.getElementById('cp-q'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } });
  }
  function open(key) {
    var m = meta(key) || all().find(function (x) { return x.key === key; }); if (!m) return;
    S.key = m.dataKey;
    try { updateURL({ commodity: m.dataKey, country: null }); URL_STATE._last.commodity = m.key; } catch (e) {}
    if (typeof showTab === 'function' && !(document.getElementById('tab-commodities') || {}).classList.contains('active')) showTab('commodities');
    Promise.all([ensure(), mods().catch(function () {})]).then(function () { render(); var g = host(); if (g) { g.scrollIntoView({ block: 'start' }); g.tabIndex = -1; g.focus({ preventScroll: true }); } });
  }
  function close() {
    S.key = null;
    try { updateURL({ commodity: null }); URL_STATE._last.commodity = null; } catch (e) {}
    render(); var g = host(); if (g) g.scrollIntoView({ block: 'start' });
  }
  function overviewNow() { render(); ensure().then(render); }
  var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = ROOT + 'js/cmd-page.css'; document.head.appendChild(css);
  window.CmdPage = { render: overviewNow, open: open, close: close, ensure: ensure, row: function (k) { return row(meta(k)); } };
  /* Shared with the commodity-page modules. */
  window.CmdKit = { S: S, ROOT: ROOT, PRICE: PRICE, LOCAL: LOCAL, ENSO: ENSO, BRIEF: BRIEF, NEWS: NEWS, GROUPS: GROUPS, GROUP_OF: GROUP_OF, MON: MON, LV_ORD: LV_ORD, FAIL: FAIL,
    LINE: LINE, BAND: BAND, PRIOR: PRIOR, esc: esc, dash: dash, mon: mon, day: day, pct: pct, tonnes: tonnes, cname: cname, clink: clink, meta: meta, all: all,
    title: title, lower: lower, link: link, href: href, regLink: regLink, cleanPlace: cleanPlace, lv: lv, failed: failed, briefs: briefs, tm: tm, csAsOf: csAsOf, money: money, chg: chg,
    row: row, cropFor: cropFor };
})();
