/* FoodShield - Commodities tab (2026-12-15 revamp, 2026-12-16 redesign). window.CmdPage.
   Overview (2026-12-22): one answer line, then the price map (every live World Bank series: 12-month change across, place
   in its own 5-year range up), then one ranked table with a category filter: 5-year price line, price, 1- and 12-month change, crop condition, top exporter, El Niño exposure. The whole
   row opens. Commodities with none of price, crop monitor or El Niño model collapse into one "trade data only" line.
   Colour means a crop-monitor level and nothing else; every other mark is neutral.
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
  /* Pulses, sugar and roots hold several crops, so one country can fill several rows: count countries, not rows. */
  var isos = function (a) { return a.map(function (x) { return x.iso; }).filter(function (c, i, l) { return l.indexOf(c) === i; }); };
  var cropsFor = function (dk) { return window.FSCrop && FSCrop.cropsOf ? FSCrop.cropsOf(dk) : []; };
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
  var LINE = '#dedbd0', BAND = 'rgba(222,219,208,.10)', PRIOR = '#8a887e';   // neutral ink: colour is kept for crop-monitor levels
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var LV_ORD = { alert: 0, warning: 1, watch: 2 };
  var S = { key: null, sort: 'chg12', dir: -1, q: '', ready: null, fpma: null, briefs: null };

  var esc = function (s) { return typeof _escFeed === 'function' ? _escFeed(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var dash = function (s) { return String(s == null ? '' : s).replace(/[–—−]/g, '-'); };
  var mon = function (ym) { var m = /^(\d{4})-(\d{2})/.exec(ym || ''); return m ? MON[+m[2] - 1] + ' ' + m[1] : 'n/a'; };
  var day = function (d) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? +m[3] + ' ' + MON[+m[2] - 1] + ' ' + m[1] : 'n/a'; };
  var pct = function (v, d) { return v == null || !isFinite(v) ? 'n/a' : (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(d == null ? 1 : d) + '%'; };
  var tonnes = function (t) { return t == null ? 'n/a' : t >= 1e6 ? (t / 1e6).toLocaleString('en-GB', { maximumFractionDigits: 1 }) + ' million MT' : Math.round(t).toLocaleString('en-GB') + ' MT'; };
  var cname = function (iso) { return iso === 'EU27' ? 'EU-27' : (typeof byISO === 'function' && byISO(iso) && byISO(iso).name) || iso; };
  var clink = function (iso, label) { return typeof fsCountryLink === 'function' ? fsCountryLink(iso, label) : esc(label || cname(iso)); };
  var meta = function (dk) { return all().find(function (m) { return m.dataKey === dk || m.key === dk; }); };
  var all = function () { return typeof COMMODITY_META !== 'undefined' ? COMMODITY_META : []; };
  var title = function (m) { return m.key === 'Corn' ? 'Maize' : m.key; };
  var lower = function (m) { return title(m).toLowerCase(); };
  var href = function (dk) { return typeof fsCropHref === 'function' ? fsCropHref(dk) : '?tab=commodities&commodity=' + encodeURIComponent(dk); };
  function link(m, label, cls) { return '<a' + (cls ? ' class="' + cls + '"' : '') + ' href="' + esc(href(m.dataKey)) + '" data-cpgo="' + esc(m.dataKey) + '">' + esc(label || title(m)) + '</a>'; }
  /* Source jargon in place names ("Zambezia (main rice province)", "second corn province") never shows: same rule as
     ctr-flowmap.js clean, plus the bare main/second ... province pattern. */
  var cleanPlace = function (s) {
    return String(s == null ? '' : s).replace(/\s*\([^)]*(?:MIRCA\d*|crop signals|(?:main|second|third|further)\b[^)]*province)[^)]*\)/gi, '')
      .replace(/\s*[,;:-]?\s*\b(?:main|second|third|further)\s+(?:[\w-]+\s+){0,3}province\b/gi, '').replace(/\s{2,}/g, ' ').replace(/[\s,;:-]+$/, '').trim();
  };
  function regLink(rg) {
    if (!rg) return '';
    var href = window.FSSatReport && FSSatReport.href ? FSSatReport.href(rg.id) : '/' + (rg.report_href || '');
    return '<a href="' + esc(href) + '" data-satgo="' + esc(rg.id) + '">' + esc(cleanPlace(rg.area)) + '</a>';
  }
  var lv = function (l) { return '<span class="cp-lv" style="--c:' + ((window.FSCrop && FSCrop.colour[l]) || '#8a887e') + '">' + (/^(alert|warning|watch)$/.test(l) && window.FSEffect ? FSEffect.icon(l, 13) : '<i></i>') + esc((window.FSCrop && FSCrop.word[l]) || l) + '</span>'; };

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
    ]).then(function () { if (Object.keys(S.st).some(function (k) { return S.st[k] === 'failed'; })) S.ready = null; });   // retry on the next open
    return S.ready;
  }
  var FAIL = { tm: 'the FAOSTAT trade matrix', cs: 'the crop monitor', fpma: 'the FAO local price file', briefs: 'the market brief' };
  var failed = function (k) { return S.st[k] === 'failed' ? '<p class="cp-quiet">' + esc(FAIL[k]) + ' did not load in this session; reload to retry. This says nothing about the market.</p>' : S.st[k] === 'loading' ? '<p class="cp-quiet">Loading ' + esc(FAIL[k]) + '.</p>' : ''; };
  var briefs = function () { return (LIVE.market_briefs && LIVE.market_briefs.data) || S.briefs || null; };
  var tm = function (dk) { return (LIVE.trade_matrix || {})[dk] || null; };
  var csAsOf = function () { return (S.cs && S.cs.as_of_date) || ''; };

  /* ---------- per-commodity figures ---------- */
  /* Where the latest print sits between the lowest (0) and highest (100) month on file. Null under 3 years or on a flat series. */
  function placeIn(H) {
    if (H.length < 36) return null;
    var v = H.map(function (h) { return h.value; }), lo = Math.min.apply(null, v), hi = Math.max.apply(null, v);
    return hi > lo ? 100 * (v[v.length - 1] - lo) / (hi - lo) : null;
  }
  function series(k) {
    var s = ((LIVE.pink_sheet || {}).series || {})[k];
    if (!s || !Array.isArray(s.history) || !s.history.length) return null;
    var H = s.history, last = H[H.length - 1], ym = last.month.split('-');
    var yago = H.find(function (h) { return h.month === (+ym[0] - 1) + '-' + ym[1]; });
    var unit = /kg/.test(s.unit || '') ? '/kg' : '/MT';
    return { key: k, label: dash(String(s.label || k).replace(/\*+/g, '').trim()), unit: unit, H: H, month: s.latest_month, value: s.latest_value,
      chg1: s.previous_value ? 100 * (s.latest_value / s.previous_value - 1) : null, chg12: yago ? 100 * (last.value / yago.value - 1) : null, stopped: !!s.discontinued, place: placeIn(H) };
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
    var crops = cropsFor(dk);
    if (!crops.length || !window.FSCrop) return null;
    if (S.st.cs !== 'ok') return { pending: true };
    var cs = crops.map(FSCrop.crop).filter(Boolean); if (!cs.length) return null;
    if (cs.some(function (c) { return !c.level_counts; })) return { pending: true, broken: true };
    crops = cs.map(function (c) { return c.key; });
    var n = {}, cc = (S.cs && S.cs.country_crops) || {}, rows = [];
    /* FSCrop.crop() lets the file's region count overwrite its region list, so the rows come from the loaded file. */
    var regs = ((S.cs && S.cs.regions) || []).filter(function (x) { return crops.indexOf(x.crop) >= 0; });
    cs.forEach(function (c) { Object.keys(c.level_counts).forEach(function (k) { n[k] = (n[k] || 0) + c.level_counts[k]; }); });
    Object.keys(cc).forEach(function (iso) { (cc[iso] || []).forEach(function (x) { if (crops.indexOf(x.crop) >= 0 && LV_ORD[x.level] != null) rows.push(Object.assign({ iso: iso }, x)); }); });
    rows.sort(function (a, b) { return LV_ORD[a.level] - LV_ORD[b.level] || (b.share_covered || 0) - (a.share_covered || 0); });
    var areas = 0; Object.keys(n).forEach(function (k) { areas += n[k] || 0; });
    return { crop: crops[0], crops: crops, regs: regs, rows: rows, areas: areas, nodata: n.no_data || 0, worst: rows[0] ? rows[0].level : null,
      rank: rows.reduce(function (a, x) { return a + [100, 10, 1][LV_ORD[x.level]]; }, 0) };
  }
  function ensoOf(dk, sp) {
    if (!ENSO[dk]) return null;
    var regs = sp ? sp.regs.filter(function (x) { var e = x.signals && x.signals.enso; return e && e.change_pct != null && x.stage !== 'harvest'; }) : [];   // a harvest coming in now is past what the model can say
    if (!regs.length) return { regs: [], word: sp ? 'None found' : null };
    var lo = Math.min.apply(null, regs.map(function (x) { return x.signals.enso.change_pct; }));
    return { regs: regs, min: lo, at: regs.filter(function (x) { return x.signals.enso.change_pct === lo; })[0].iso, word: ENSO_WORD(lo) };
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
  /* Every month on file on one shared time axis; rows line up, so a turn in one crop can be read against the others. */
  function spark(p) {
    var H = p.H.slice(-60); if (H.length < 2) return '';
    var v = H.map(function (h) { return h.value; }), lo = Math.min.apply(null, v), hi = Math.max.apply(null, v), sp = (hi - lo) || 1, W = 200, Ht = 30;
    var X = function (i) { return (60 - H.length + i) * W / 59; }, Y = function (x) { return 3 + (hi - x) / sp * (Ht - 6); };
    var yrs = H.map(function (h, i) { return /-01$/.test(h.month) ? '<line class="yr" x1="' + X(i).toFixed(1) + '" x2="' + X(i).toFixed(1) + '" y1="0" y2="' + Ht + '"/>' : ''; }).join('');
    return '<svg class="cp-spark" viewBox="-1 0 ' + (W + 6) + ' ' + Ht + '" role="img" aria-label="' + esc(p.label + ', ' + mon(H[0].month) + ' to ' + mon(H[H.length - 1].month) + ': low ' + money(p, lo) + ', high ' + money(p, hi) + ', now ' + money(p, v[v.length - 1])) + '">' + yrs
      + '<polyline points="' + v.map(function (x, i) { return X(i).toFixed(1) + ',' + Y(x).toFixed(1); }).join(' ') + '"/><rect x="' + (X(H.length - 1) - 2).toFixed(1) + '" y="' + (Y(v[v.length - 1]) - 2).toFixed(1) + '" width="4" height="4"/></svg>';
  }
  /* 12-month change as a bar from a shared zero line. */
  function chgBar(v, max) {
    if (v == null) return '<span class="cp-mute">-</span>';
    var w = Math.min(50, 50 * Math.abs(v) / max);
    return '<span class="cp-dv" aria-hidden="true"><i style="left:' + (v < 0 ? 50 - w : 50).toFixed(1) + '%;width:' + w.toFixed(1) + '%"></i></span><span class="cp-dvn">' + pct(v) + '</span>';
  }
  var chg = function (v) { return v == null ? '<span class="cp-mute">-</span>' : pct(v); };
  var NONE = '<span class="cp-mute" title="Not covered by this source"><span aria-hidden="true">-</span><span class="sr-only">Not covered</span></span>';
  function supCell(r) {
    if (r.supWait) return '<span class="cp-mute">' + (r.supWait === 'failed' ? 'Did not load' : 'Loading') + '</span>';
    var sp = r.sup; if (!sp) return NONE;
    if (!sp.rows.length) return '<span class="cp-mute">Clear</span>';
    return lv(sp.worst) + ' <a class="cp-cnt" href="' + esc(typeof fsCropHref === 'function' ? fsCropHref(r.m.dataKey) : '#') + '" data-cpgo="' + esc(r.m.dataKey) + '">' + isos(sp.rows).length + ' countr' + (isos(sp.rows).length > 1 ? 'ies' : 'y') + '</a>';
  }
  var SORTS = { name: function (r) { return title(r.m); }, chg1: function (r) { return r.p ? r.p.chg1 : null; }, chg12: function (r) { return r.p ? r.p.chg12 : null; },
    sup: function (r) { return r.sup ? r.sup.rank : null; }, top: function (r) { return r.top ? r.top.share_pct : null; }, enso: function (r) { return r.enso && r.enso.min != null ? -r.enso.min : null; } };
  function sorted(rows) {
    var f = SORTS[S.sort] || SORTS.chg12;
    return rows.slice().sort(function (a, b) {
      /* No world price (series ended, or none): last when the list is sorted by price change. */
      if (/^chg/.test(S.sort || 'chg12') && !!a.p !== !!b.p) return a.p ? -1 : 1;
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
    var shown = 0, maxChg = Math.max.apply(null, [10].concat(wb.map(function (r) { return Math.abs(r.p.chg12 || 0); })));
    var th = function (k, l, cls) { var on = S.sort === k; return '<th scope="col" class="' + (cls || '') + '" aria-sort="' + (on ? (S.dir > 0 ? 'ascending' : 'descending') : 'none') + '"><button type="button" data-cpsort="' + k + '">' + l + (on ? (S.dir > 0 ? ' <span aria-hidden="true">&#8593;</span>' : ' <span aria-hidden="true">&#8595;</span>') : '') + '</button></th>'; };
    /* One ranked list (2026-12-22): the sort runs over every commodity, the category is a filter and a quiet word in the row. */
    var catOf = function (r) { var c = GROUP_OF[r.m.dataKey] || r.m.cat; return (GROUPS.find(function (g) { return g[1].indexOf(c) >= 0; }) || ['Other'])[0]; };
    var mine = rows.filter(function (r) { return (!S.cat || q || catOf(r) === S.cat) && match(r); });
    var main = sorted(mine.filter(function (r) { return !TRADE_ONLY[r.m.dataKey] && (r.p || r.stopped || r.sup || r.supWait || (r.enso && r.enso.word)); }));
    var rest = mine.filter(function (r) { return main.indexOf(r) < 0; }).sort(function (a, b) { return title(a.m).localeCompare(title(b.m)); });
    shown = mine.length;
    var body = !mine.length ? '' : '<tbody>' + main.map(function (r) {
        var p = r.p, price = p ? money(p, p.value) : r.stopped ? '<span class="cp-mute" title="' + esc('The World Bank ended this series after ' + mon(r.stopped.month)) + '">Series ended ' + esc(mon(r.stopped.month)) + '</span>' : '<span class="cp-mute">No world price</span>';
        return '<tr data-cpopen="' + esc(r.m.dataKey) + '"><th scope="row">' + link(r.m, null, 'cp-rowlink') + '</th>'
          + '<td class="cp-sp">' + (p ? spark(p) : '') + '</td><td class="n cp-hm' + (p ? '' : ' is-wide') + '" data-l="Price">' + price + '</td><td class="n cp-hm" data-l="1 month">' + (p ? chg(p.chg1) : '') + '</td><td class="n cp-dvc" data-l="12 months">' + (p ? chgBar(p.chg12, maxChg) : '') + '</td>'
          + '<td data-l="Crop condition">' + supCell(r) + '</td><td class="cp-hm" data-l="Top exporter">' + (r.top ? clink(r.top.iso) + ' <span class="cp-num">' + Math.round(r.top.share_pct) + '%</span>' : NONE) + '</td>'
          + '<td class="cp-hm" data-l="El Niño">' + (r.enso && r.enso.min != null ? (r.enso.min <= -5 ? pct(r.enso.min, 0) + ' <span class="cp-mute">' + esc(cname(r.enso.at)) + '</span>' : '<span class="cp-mute">Under 5%</span>') : NONE) + '</td></tr>';
      }).join('') + (rest.length ? '<tr class="cp-also"><td colspan="8">Trade data only: ' + rest.map(function (r) { return link(r.m); }).join(', ') + '</td></tr>' : '') + '</tbody>';
    var cats = '<div class="cp-cats" role="group" aria-label="Category">' + [['', 'All']].concat(GROUPS.map(function (g) { return [g[0], g[0]]; })).map(function (g) { return '<button type="button" data-cpcat="' + esc(g[0]) + '" aria-pressed="' + ((S.cat || '') === g[0]) + '">' + esc(g[1]) + '</button>'; }).join('') + '</div>';
    var down2 = Object.keys(S.st).filter(function (k) { return S.st[k] === 'failed'; }).map(function (k) { return FAIL[k]; });
    root.innerHTML = '<section class="cp" aria-label="Commodities">'
      + '<div class="cp-hero"><header class="cp-head"><h2>Commodities</h2><p class="cp-answer">' + answer + '</p>' + (bl.length ? '<ul class="cp-bul cp-lede-bul">' + bl.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : '') + '</header><figure class="cp-map" data-cpworld="1"><div class="cp-mapsvg"></div><figcaption>Growing regions the crop monitor flags today, coloured by level. Click one for its report.</figcaption></figure></div>'
      + atRisk(rows) + '<h3 class="cp-h3">All commodities</h3>'
      + '<div class="cp-tools"><label class="cp-search"><span class="sr-only">Search commodities</span><input type="search" id="cp-q" placeholder="Find a commodity" value="' + esc(S.q) + '" autocomplete="off"></label>' + cats
      + '<span class="cp-count" aria-live="polite">' + shown + ' of ' + rows.length + '</span></div>'
      + '<div class="cp-tblw"><table class="cp-tbl"><thead><tr>' + th('name', 'Commodity') + '<th scope="col" class="cp-sp">5 years, monthly</th><th scope="col" class="n cp-hm">Price, ' + esc(mon(asOf)) + '</th>'
      + th('chg1', '1 month', 'n cp-hm') + th('chg12', '12 months', 'n') + th('sup', 'Crop condition') + th('top', 'Top exporter', 'cp-hm') + th('enso', 'El Niño', 'cp-hm') + '</tr></thead>'
      + (body || '<tbody><tr><td colspan="8" class="cp-mute">No commodity matches "' + esc(S.q) + '".</td></tr></tbody>') + '</table></div>'
      + '<details class="cp-fold"' + (atRisk(rows) ? '' : ' open') + '><summary>Price map: change on the year against the 5-year range</summary>' + priceMap(rows, wb, asOf) + '</details>'
      + (down2.length ? '<p class="cp-src">Did not load in this session: ' + esc(down2.join(', ')) + '.</p>' : '') + '<details class="cp-fold"><summary>Sources and definitions</summary><p class="cp-src">Prices: World Bank Pink Sheet monthly averages, nominal US dollars, observed; no futures feed. Price map: place in range = (latest - lowest) / (highest - lowest) month of the last 5 years. Crop condition: worst crop-monitor level and countries at Watch or above (satellite vegetation and rain, observed). Top exporter: FAOSTAT detailed trade matrix, 2024. El Niño: largest average harvest fall in past El Niño years across monitored areas, High below -20%, Medium -5 to -20%, Low above -5%; pattern-consistent, not a forecast.</p></details></section>';
    var wm = root.querySelector('[data-cpworld]'), fr = S.st.cs === 'ok' && window.FSEffect ? ((FSCrop.data() || {}).regions || []).filter(function (r) { return LV_ORD[r.level] != null && r.level !== 'none'; }) : [];
    /* the map code sits in the commodity-page modules, which the list did not load; a map that cannot draw leaves no gap */
    if (wm && !fr.length) wm.remove();
    else if (wm) mods().then(function () { if (wm.isConnected) CmdChart.grows(wm, null, fr, 'flagged crops', true); }, function () { wm.remove(); });
  }

  /* Supply at risk (2026-12-24): one row per commodity with a flagged crop, largest share of world exports first. The bar is
     export share times the flagged share of the national crop area, summed over countries; colour = level, nothing else. */
  function atRisk(rows) {
    if (S.st.cs !== 'ok' || !window.FSEffect) return '';
    var L = rows.filter(function (r) { return r.sup && r.sup.rows.length && (!TRADE_ONLY[r.m.dataKey] || r.m.dataKey === 'roots'); }).map(function (r) {
      var by = { alert: 0, warning: 0, watch: 0 }, a = r.sup.rows.slice().sort(function (x, y) { return FSEffect.stake(y) - FSEffect.stake(x); });
      a.forEach(function (x) { var b = FSEffect.stakeBy(x); Object.keys(by).forEach(function (l) { by[l] += b[l]; }); });
      return { r: r, by: by, sum: by.alert + by.warning + by.watch, top: a[0], n: isos(a).length };
    }).filter(function (x) { return x.sum >= 0.5; }).sort(function (a, b) { return b.sum - a.sum; });
    /* Roots repeats cassava or potatoes when one of those is its largest flagged crop. */
    L = L.filter(function (x) { return x.r.m.dataKey !== 'roots' || !L.some(function (y) { return y !== x && y.top.iso === x.top.iso && y.top.crop === x.top.crop; }); });
    if (!L.length) return '';
    var max = Math.max.apply(null, L.map(function (x) { return x.sum; }).concat(20));
    var tr = function (x) {
      var t = x.top, h = t.effect.harvest, tm = t.effect.timing || {}, p = x.r.p;
      return '<tr data-cpopen="' + esc(x.r.m.dataKey) + '"><th scope="row">' + link(x.r.m, null, 'cp-rowlink') + '<span class="cp-lvl">' + FSEffect.icon(x.r.sup.worst, 13) + esc(FSCrop.word[x.r.sup.worst]) + '</span></th>'
        + '<td class="cp-risk" data-l="World exports from flagged fields"><b>' + (x.sum < 1 ? 'under 1' : Math.round(x.sum)) + '%</b><span class="cp-rb" aria-hidden="true">' + ['alert', 'warning', 'watch'].map(function (l) { return x.by[l] ? '<i style="width:' + (100 * x.by[l] / max).toFixed(1) + '%;background:' + FSCrop.colour[l] + '"></i>' : ''; }).join('') + '</span></td>'
        + '<td data-l="Where and why">' + clink(t.iso) + (x.n > 1 ? ' <span class="cp-mute">and ' + (x.n - 1) + ' more' + (x.r.sup.worst !== t.level ? '; ' + esc(FSCrop.word[t.level]) + ' there, ' + esc(FSCrop.word[x.r.sup.worst]) + ' in ' + esc(cname(x.r.sup.rows[0].iso)) : '') + '</span>' : '') + '<small>' + esc(FSEffect.cause(t)) + '</small></td>'
        + '<td data-l="Past weak seasons there">' + (h && h.linked && h.fits === 'no' ? '<span class="cp-mute">Late rain: quality risk</span>' : h && h.linked ? '<b class="cp-num">' + Math.round(h.mean_pct) + '%</b><small>' + (h.fits === 'if_weak' ? 'if plants stay weak' : h.below + ' of ' + h.low_n + ' below trend') + '</small>' : '<span class="cp-mute">' + (h ? 'No proven link' : 'Not tested') + '</span>') + '</td>'
        + '<td data-l="Next harvest there">' + (tm.harvest ? esc(tm.harvest) + (tm.months === 0 ? '<small>on now</small>' : tm.months > 0 ? '<small>in ' + tm.months + ' month' + (tm.months > 1 ? 's' : '') + '</small>' : '') : 'All year') + '</td>'
        + '<td class="n" data-l="Price, 12 months">' + (p ? pct(p.chg12) + '<small>' + (p.place == null ? '' : p.place >= 80 ? 'near its 5-year high' : p.place <= 20 ? 'near its 5-year low' : '') + '</small>' : '<span class="cp-mute">none</span>') + '</td></tr>';
    };
    return '<section class="cp-ar" aria-labelledby="cp-ar-h"><h3 id="cp-ar-h">Supply at risk now</h3>' + FSEffect.key() + '<div class="cp-tblw"><table class="cp-tbl cp-art"><thead><tr><th scope="col">Commodity</th><th scope="col">World exports from flagged fields</th><th scope="col">Where and why</th><th scope="col">Past weak seasons there</th><th scope="col">Next harvest there</th><th scope="col" class="n">World price, year to ' + esc(mon((LIVE.pink_sheet || {}).as_of_month)) + '</th></tr></thead><tbody>'
      + L.slice(0, 8).map(tr).join('') + '</tbody></table></div>' + (L.length > 8 ? '<p class="cp-quiet">Also flagged, smaller share: ' + L.slice(8).map(function (x) { return link(x.r.m, lower(x.r.m)); }).join(', ') + '.</p>' : '')
      + '<p class="cp-src">Share = a country\'s part of world exports (FAOSTAT) times the part of its crop area that is flagged. It shows how much supply stands in stressed fields, not a forecast loss. The bar is split by the level of each growing region. Prices moved before these flags and are not their effect. Pulses are left out: trade lists them as one product. "There" is the country named first. Crop readings to ' + esc(day(csAsOf())) + '.</p></section>';
  }

  /* Price map: one square per live World Bank series (observed). Across = change on 12 months, up = place in its own 5-year
     range. Squares are one size; a colour is the crop-monitor level. What cannot be placed is named beside the map. */
  function priceMap(rows, wb, asOf) {
    var L = wb.filter(function (r) { return r.p.chg12 != null && r.p.place != null && !TRADE_ONLY[r.m.dataKey]; });
    if (L.length < 6) return '';
    var g = host(), full = Math.min(1280, (g && g.clientWidth) || 1200), small = full < 720, W = small ? full : Math.round(full * 0.70), Ht = small ? 380 : 390;
    var m = { l: small ? 34 : 44, r: 24, t: 26, b: 40 }, v = L.map(function (r) { return r.p.chg12; });
    var lo = Math.floor((Math.min.apply(null, v.concat(0)) - 3) / 10) * 10, hi = Math.ceil((Math.max.apply(null, v.concat(0)) + 3) / 10) * 10, step = small ? 20 : 10;   // 0 is always on the scale and always a tick
    var X = function (x) { return m.l + (x - lo) / (hi - lo) * (W - m.l - m.r); }, Y = function (y) { return m.t + (100 - y) / 100 * (Ht - m.t - m.b); };
    var o = '', x;
    [0, 50, 100].forEach(function (y) { o += '<line class="gr' + (y === 50 ? ' mid' : '') + '" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + Y(y) + '" y2="' + Y(y) + '"/><text class="ax" x="' + (m.l - 8) + '" y="' + (Y(y) + 4) + '" text-anchor="end">' + (y === 0 ? 'low' : y === 100 ? 'high' : 'mid') + '</text>'; });
    for (x = Math.ceil(lo / step) * step; x <= hi; x += step) o += '<line class="' + (x === 0 ? 'zero' : 'tk') + '" x1="' + X(x) + '" x2="' + X(x) + '" y1="' + (x === 0 ? m.t : Y(0)) + '" y2="' + (Y(0) + 5) + '"/><text class="ax" x="' + X(x) + '" y="' + (Y(0) + 19) + '" text-anchor="middle">' + (x > 0 ? '+' : '') + x + '%</text>';
    o += '<text class="q" x="' + (X(0) + 10) + '" y="' + (m.t - 10) + '">Dearer than a year ago</text><text class="q" x="' + (X(0) - 10) + '" y="' + (m.t - 10) + '" text-anchor="end">Cheaper</text>';
    /* Labels: right, left, above, below; the first free spot wins. A label with no free spot is left to the tooltip and the table. */
    var used = L.map(function (r) { return [X(r.p.chg12) - 6, Y(r.p.place) - 6, X(r.p.chg12) + 6, Y(r.p.place) + 6]; });
    var hit = function (b, own) { return b[0] < m.l || b[2] > W || b[1] < m.t - 4 || b[3] > Y(0) + 14 || (b[0] < X(0) && b[2] > X(0)) || used.some(function (u, i) { return i !== own && b[0] < u[2] && b[2] > u[0] && b[1] < u[3] && b[3] > u[1]; }); };
    var order = L.map(function (r, i) { return i; }).sort(function (a, b) { return Math.abs(L[b].p.chg12) - Math.abs(L[a].p.chg12); }), lab = {}, miss = 0;
    order.forEach(function (i) {
      var r = L[i], px = X(r.p.chg12), py = Y(r.p.place), w = title(r.m).length * (small ? 6.3 : 7.1) + 4;
      var c = [[px + 10, py + 4, 'start'], [px - 10, py + 4, 'end'], [px, py - 11, 'middle'], [px, py + 20, 'middle'], [px + 9, py - 8, 'start'], [px + 9, py + 17, 'start'], [px - 9, py - 8, 'end'], [px - 9, py + 17, 'end']];
      for (var k = 0; k < c.length; k++) {
        var x0 = c[k][2] === 'start' ? c[k][0] : c[k][2] === 'end' ? c[k][0] - w : c[k][0] - w / 2, bx = [x0, c[k][1] - 12, x0 + w, c[k][1] + 3];
        if (!hit(bx, i)) { used.push(bx); lab[i] = c[k]; return; }
      }
      miss++;
    });
    L.forEach(function (r, i) {
      var lvl = r.sup && r.sup.worst, col = lvl && window.FSCrop && FSCrop.colour[lvl], px = X(r.p.chg12), py = Y(r.p.place), t = lab[i];
      var tip = title(r.m) + ': ' + money(r.p, r.p.value) + ', ' + pct(r.p.chg12) + ' on 12 months, ' + Math.round(r.p.place) + '% of the way from its 5-year low to its high' + (lvl ? '. Crop monitor: ' + ((FSCrop.word && FSCrop.word[lvl]) || lvl) + ' in ' + isos(r.sup.rows).length + ' countr' + (isos(r.sup.rows).length > 1 ? 'ies' : 'y') : '');
      o += '<a href="' + esc(href(r.m.dataKey)) + '" data-cpgo="' + esc(r.m.dataKey) + '" aria-label="' + esc(tip) + '"><title>' + esc(tip) + '</title><rect class="hit" x="' + (px - 13) + '" y="' + (py - 13) + '" width="26" height="26"/>'
        + '<rect class="pt' + (col ? ' is-f' : '') + '" x="' + (px - 5) + '" y="' + (py - 5) + '" width="10" height="10"' + (col ? ' style="fill:' + col + '"' : '') + '/>' + (t ? '<text x="' + t[0].toFixed(1) + '" y="' + t[1].toFixed(1) + '" text-anchor="' + t[2] + '">' + esc(title(r.m)) + '</text>' : '') + '</a>';
    });
    var names = function (a) { var n = a.map(function (r) { return link(r.m, lower(r.m)); }); return n.length < 2 ? n.join('') : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1]; };
    var by = function (f) { return L.filter(f).sort(function (a, b) { return b.p.place - a.p.place; }); };
    var top = by(function (r) { return r.p.place >= 80; }), bot = by(function (r) { return r.p.place <= 15; }).reverse(), blind = rows.filter(function (r) { return !r.p && r.sup && r.sup.rows.length && !TRADE_ONLY[r.m.dataKey]; });
    var n = function (k, a, none) { return '<div><dt>' + k + '</dt><dd>' + (a.length ? names(a) : none) + '</dd></div>'; };
    var LVL = ['watch', 'warning', 'alert'].filter(function (l) { return L.some(function (r) { return r.sup && r.sup.worst === l; }); });
    return '<section class="cp-pm" aria-label="Price map"><figure><svg viewBox="0 0 ' + W + ' ' + Ht + '" width="' + W + '" height="' + Ht + '" role="group" aria-label="Change on 12 months against place in the 5-year price range">' + o + '</svg>'
      + '<figcaption><span>Across: change on 12 months. Up: place between the 5-year low and high.</span><span class="cp-pmk"><i></i>no crop flag</span>' + LVL.map(function (l) { return '<span class="cp-pmk"><i style="background:' + FSCrop.colour[l] + '"></i>' + esc(FSCrop.word[l]) + '</span>'; }).join('') + '<span>World Bank monthly averages to ' + esc(mon(asOf)) + ', observed.</span>' + (miss ? '<span>' + miss + ' unnamed for lack of room; see the table.</span>' : '') + '</figcaption></figure>'
      + '<dl class="cp-pmr">' + n('Near a 5-year high', top, 'None') + n('Near a 5-year low', bot, 'None') + (S.st.cs === 'ok' ? n('Flagged, but no world price to place', blind, 'None') : '') + '</dl></section>';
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
    S.w = g.clientWidth;
    if (S.key) detail(g, S.key); else overview(g);
  }
  /* Watches the block, not the window: a hidden tab has width 0, and a rotation on another tab must redraw on return. */
  var rz;
  function resized() {
    var g = host(); if (!g || !g.clientWidth || g.clientWidth === S.w || document.activeElement === document.getElementById('cp-q')) return;
    if (g.querySelector(S.key ? '[data-cpchart]' : '.cp-pm')) render();
  }
  function wire(g) {
    if (window.ResizeObserver) new ResizeObserver(function () { clearTimeout(rz); rz = setTimeout(resized, 200); }).observe(g);
    g.addEventListener('click', function (ev) {
      var t = ev.target;
      var ct = t.closest('[data-cpcat]'); if (ct) { S.cat = ct.getAttribute('data-cpcat'); S.q = ''; return render(); }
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
    row: row, isos: isos };
})();
