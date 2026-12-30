/* FoodShield - Commodities tab (2026-12-15 revamp, 2026-12-16 redesign). window.CmdPage.
   Overview (2026-12-25 board): the answer beside a map of flagged fields, then one table of every commodity, largest supply at risk
   first. Pointing at a row (or reaching it by keyboard) shows that crop alone on the map. Colour means a crop-monitor level, nothing else.
   Commodity page (/commodities/<key>): js/cmd-detail.js, cmd-risk.js, cmd-chart.js, loaded on first open; the address decides which shows.
   This file holds the shared helpers (window.CmdKit), the overview and the wiring. Reads only published files under data/:
   pink sheet, fpma_prices, crop_signals (via FSCrop), trade_matrix, commodity_flows, market_briefs, commodity_news, crop_reports, enso,
   trade_restrictions, chokepoints. Nothing is estimated here: a missing input is named, never filled. */
(function () {
  'use strict';
  /* Site root from this script's own URL, so module and asset paths hold under clean paths (/commodities/maize). */
  var ROOT = ((document.currentScript && document.currentScript.src) || '').replace(/js\/cmd-page\.js.*$/, '');
  /* dataKey -> Pink Sheet series keys (first = headline). Barley, sorghum and shrimp are discontinued by the World
     Bank; the refresher flags them and the page says so rather than show an old print as current. */
var PRICE = { wheat: ['wheat', 'wheat_hrw'], maize: ['maize'], rice: ['rice'], soybeans: ['soybeans'], palmoil: ['palm_oil'], sugar: ['sugar'], coffee: ['coffee', 'coffee_robusta'], cocoa: ['cocoa'], beef: ['beef'], poultry: ['chicken'], sheepgoat: ['lamb'], bananas: ['banana'],
    citrus: ['orange'], tea: ['tea'], groundnuts: ['groundnuts', 'groundnut_oil'], feedcake: ['soybean_meal'], barley: ['barley'], sorghum: ['sorghum'], shrimp: ['shrimp'], soyoil: ['soybean_oil'], sunoil: ['sunflower_oil'], rapeoil: ['rapeseed_oil'], coconutoil: ['coconut_oil'], urea: ['urea'], dap: ['dap'], potash: ['potash'] };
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
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var LV_ORD = { alert: 0, warning: 1, monitor: 2, watch: 3 };
  var S = { key: null, shown: null, y: 0, sort: 'risk', dir: -1, q: '', ready: null, fpma: null, briefs: null };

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
  var title = function (m) { return m.key === 'Corn' ? 'Maize' : m.key.replace(/ ([A-Z])(?=[a-z])/g, function (_, c) { return ' ' + c.toLowerCase(); }); };
  var lower = function (m) { return title(m).toLowerCase(); };
  /* "soybeans" the crop, "soybean exports" the trade in it. */
  var adj = function (m) { var n = lower(m); return / & |citrus$/.test(n) ? n : n.replace(/oes$/, 'o').replace(/s$/, ''); };
  /* The next harvest as the file gives it; empty when it has none. An evergreen crop without harvest months is not "all year". */
  var harvest = function (h) { return String(h || '').replace(/^all year$/, 'All year'); };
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
  var lv = function (l) { return '<span class="cp-lv" style="--c:' + ((window.FSCrop && FSCrop.colour[l]) || '#8a887e') + '">' + (/^(alert|warning|monitor|watch)$/.test(l) && window.FSEffect ? FSEffect.icon(l, 13) : '<i></i>') + esc((window.FSCrop && FSCrop.word[l]) || l) + '</span>'; };

  /* The chance range of the flagged regions, small beside a level; empty where none is tested. */
  var chance = function (regs) { var t = window.FSEffect && FSEffect.chanceText ? FSEffect.chanceText(regs) : ''; return t ? '<small class="cp-ch">' + esc(t) + '</small>' : ''; };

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
      opt('crop_reports').then(function (e) { S.reports = (e && e.data && e.data.reports) || []; }),
      opt('trade_restrictions').then(function (e) { S.rulesAsOf = e && e._meta && e._meta.reviewed_at; }),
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
    /* One unit for every commodity: the World Bank quotes softs, meat and tea per kg, so those are shown times 1,000, per MT. */
    var kg = /kg/.test(s.unit || ''), f = kg ? 1000 : 1, H = kg ? s.history.map(function (h) { return { month: h.month, value: h.value * f }; }) : s.history, last = H[H.length - 1], ym = last.month.split('-');
    var yago = H.find(function (h) { return h.month === (+ym[0] - 1) + '-' + ym[1]; });
    return { key: k, label: dash(String(s.label || k).replace(/\*+/g, '').trim()), unit: '/MT', perKg: kg, H: H, month: s.latest_month, value: s.latest_value * f,
      chg1: s.previous_value ? 100 * (s.latest_value / s.previous_value - 1) : null, chg12: yago ? 100 * (last.value / yago.value - 1) : null, stopped: !!s.discontinued, place: placeIn(H) };
  }
  var money = function (s, v) { return '$' + Number(v).toLocaleString('en-GB', { maximumFractionDigits: 0 }) + s.unit; };
  function local(dk) {
    var c = LOCAL[dk], F = S.fpma; if (!c || !F) return null;
    var rows = Object.keys(F).map(function (iso) { var b = (F[iso].by_crop || {})[c]; return b ? { iso: iso, yoy: b.yoy_pct, real: b.real_yoy_pct, month: b.month } : null; }).filter(Boolean);
    if (!rows.length) return null;
    var v = rows.map(function (r) { return r.yoy; }).sort(function (a, b) { return a - b; }), mid = v.length >> 1, ms = rows.map(function (r) { return r.month; }).sort();
    return { crop: c, rows: rows.sort(function (a, b) { return Math.abs(b.yoy) - Math.abs(a.yoy); }), median: v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2,
      from: ms[0], to: ms[ms.length - 1], partial: S.fpmaMeta && S.fpmaMeta.status && S.fpmaMeta.status !== 'ok' };
  }
  /* A country row stands at its worst region's level, so a warning in one province is not lost in a national Early sign.
     The level for the country as a whole stays in `national`. */
  function raised(iso, x, regs) {
    var lvl = regs.filter(function (g) { return (x.regions || []).indexOf(g.id) >= 0 && LV_ORD[g.level] != null; }).reduce(function (a, g) { return LV_ORD[g.level] < LV_ORD[a] ? g.level : a; }, x.level);
    return Object.assign({ iso: iso, national: x.level }, x, { level: lvl });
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
    Object.keys(cc).forEach(function (iso) { (cc[iso] || []).forEach(function (x) { if (crops.indexOf(x.crop) >= 0 && LV_ORD[x.level] != null) rows.push(raised(iso, x, regs)); }); });
    rows.sort(function (a, b) { return LV_ORD[a.level] - LV_ORD[b.level] || (b.share_covered || 0) - (a.share_covered || 0); });
    var areas = 0; Object.keys(n).forEach(function (k) { areas += n[k] || 0; });
    return { crop: crops[0], crops: crops, regs: regs, rows: rows, areas: areas, nodata: n.no_data || 0, worst: rows[0] ? rows[0].level : null,
      rank: rows.reduce(function (a, x) { return a + [100, 10, 1][LV_ORD[x.level]]; }, 0) };
  }
  /* What an El Niño harvest figure is: a modelled average, a published average, one published season or a forecast. The published rows
     carry the season only in their text, so it is read from there. */
  function ensoWhen(e) {
    var t = String(e.text || ''), y = (/\b(?:19|20)\d\d(?:[-\/]\d\d)?\b/.exec(t) || [])[0];
    if (e.basis !== 'published') return 'modelled average';
    if (/per \+1/.test(t)) return 'published, per +1 \u00b0C of ocean warming';
    if (/on average/.test(t)) return 'published average' + (/\d{4}-\d{2}\b/.test(t) ? ', ' + y : '');
    return (/^.{0,50}\b(expected|forecast)\b/.test(t) ? 'forecast' : 'published') + (y ? ', ' + y : '');
  }
  /* El Niño record of the crop. Rows about all cereals together are left out: they are not this crop's figure. The overview names the
     largest fall among countries that grow at least 1% of the world crop. */
  function ensoOf(dk, sp) {
    if (!ENSO[dk]) return null;
    var regs = sp ? sp.regs.filter(function (x) { var e = x.signals && x.signals.enso; return e && e.change_pct != null && e.match !== 'cereals' && x.stage !== 'harvest'; }) : [];   // a harvest coming in now is past what the model can say
    var cc = (S.cs && S.cs.country_crops) || {};
    var big = regs.filter(function (x) { return !/per \+1/.test(x.signals.enso.text || '') && (cc[x.iso] || []).some(function (y) { return y.crop === x.crop && y.effect && y.effect.output && y.effect.output.world_pct >= 1; }); })
      .sort(function (a, b) { return a.signals.enso.change_pct - b.signals.enso.change_pct; })[0];
    return { regs: regs, min: big ? big.signals.enso.change_pct : null, at: big ? big.iso : null, when: big ? ensoWhen(big.signals.enso) : '' };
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
  var SORTS = { name: function (r) { return title(r.m); }, chg12: function (r) { return r.p ? r.p.chg12 : null; }, risk: function (r) { return r.risk ? r.risk.at : null; },
    stu: function (r) { return r.bal ? r.bal.d : null; } };
  function sorted(rows) {
    var f = SORTS[S.sort] || SORTS.risk;
    return rows.slice().sort(function (a, b) {
      /* No world price (series ended, or none): last when the list is sorted by price change. */
      if (S.sort === 'chg12' && !!a.p !== !!b.p) return a.p ? -1 : 1;
      var x = f(a), y = f(b);
      if (x == null && y == null) return title(a.m).localeCompare(title(b.m));
      if (x == null) return 1; if (y == null) return -1;
      return typeof x === 'string' ? S.dir * x.localeCompare(y) : S.dir * (x - y);
    });
  }
  var names3 = function (a) { return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0] || ''; };
  var catOf = function (r) { var c = GROUP_OF[r.m.dataKey] || r.m.cat; return (GROUPS.find(function (g) { return g[1].indexOf(c) >= 0; }) || ['Other'])[0]; };
  /* The commodities the list shows, in its order. */
  function listed(rows, q) {
    var mine = rows.filter(function (r) { return (!S.cat || q || catOf(r) === S.cat) && (!q || (title(r.m) + ' ' + r.m.dataKey + ' ' + r.m.key + ' ' + (((typeof COMMODITY_SYNONYMS !== 'undefined' && COMMODITY_SYNONYMS[r.m.key]) || []).join(' '))).toLowerCase().indexOf(q) >= 0); });
    var main = sorted(mine.filter(function (r) { return !TRADE_ONLY[r.m.dataKey] && (r.p || r.stopped || r.sup || r.supWait || (r.enso && r.enso.regs.length)); }));
    return { main: main, rest: mine.filter(function (r) { return main.indexOf(r) < 0; }).sort(function (a, b) { return title(a.m).localeCompare(title(b.m)); }), n: mine.length };
  }
  /* Previous and Next stay inside the trade: grains, then oils, softs and so on, by name within each. */
  function neighbours(dk) {
    var at = function (m) { var i = GROUPS.findIndex(function (g) { return g[0] === catOf({ m: m }); }); return i < 0 ? 99 : i; };
    var seq = all().slice().sort(function (a, b) { return at(a) - at(b) || title(a).localeCompare(title(b)); }), i = seq.findIndex(function (m) { return m.dataKey === dk; });
    return { prev: seq[i - 1] || null, next: seq[i + 1] || null };
  }
  var GO = '<svg class="cp-go" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var count = function (rows) { return listed(rows, S.q.toLowerCase()).n + ' of ' + rows.length; };
  /* World stocks against the five-year average, in points of a year's use (USDA, from the market brief). */
  function stocks(dk) {
    var B = briefs(), c = B && B.crops && B.crops[BRIEF[dk]], b = c && c.balance;
    return b && b.stocks_to_use_pct != null && b.stocks_to_use_5y_avg_pct != null ? { v: b.stocks_to_use_pct, d: b.stocks_to_use_pct - b.stocks_to_use_5y_avg_pct, my: b.marketing_year } : null;
  }
  /* Every commodity row with its place in the risk order and its stocks. */
  function board() {
    var rows = all().map(row), R = risk(rows);
    R.forEach(function (x, i) { x.r.risk = Object.assign(x, { at: R.length - i }); });
    rows.forEach(function (r) { r.bal = stocks(r.m.dataKey); });
    return { rows: rows, R: R };
  }
  var under = function (v) { return v < 1 ? 'under 1%' : Math.round(v) + '%'; };
  /* How much: the share at Warning or Alert and the share at Early sign, each beside its mark, over one neutral bar. */
  function riskCell(r, max) {
    if (r.supWait) return '<span class="cp-mute">' + (r.supWait === 'failed' ? 'Did not load' : 'Loading') + '</span>';
    if (!r.sup) return '<span class="cp-mute">Fields not tracked</span>';
    if (!r.sup.rows.length) return '<span class="cp-mute">No flag</span>';
    var x = r.risk, w = r.sup.worst; if (!x) return '<span class="cp-mute">See its own crops</span>';
    if (r.m.dataKey === 'pulses') return '<span class="cb-n">' + FSEffect.icon(w, 13) + '<span class="cp-mute">Share not on file</span></span>';
    var un = r.sup.rows.map(FSEffect.unsized);
    if ((x.sum < 1 && un.indexOf('hi') >= 0) || (w === 'watch' && x.watch < 1 && un.indexOf('watch') >= 0)) return '<span class="cb-n">' + FSEffect.icon(w, 13) + '<span class="sr-only">' + esc(FSCrop.word[w]) + ' </span><span class="cp-mute">Share not known</span></span>';
    var n = function (l, v, big) { return '<span class="cb-n' + (big ? ' is-big' : '') + '">' + FSEffect.icon(l, 13) + '<span class="sr-only">' + esc(FSCrop.word[l]) + ' </span>' + under(v) + '</span>'; }, bar = function (v, c) { return v >= 0.05 ? '<i' + c + ' style="width:' + (100 * v / max).toFixed(1) + '%"></i>' : ''; };
    return '<span class="cb-ns">' + (w !== 'watch' ? n(x.sum >= 0.05 && x.main !== 'watch' ? x.main : w, x.sum, true) : '') + (x.watch >= 0.5 || w === 'watch' ? n('watch', x.watch, w === 'watch') : '') + '</span>'
      + '<span class="cb-bar" aria-hidden="true">' + bar(x.sum, '') + bar(x.watch, ' class="is-w"') + '</span>';
  }
  /* Where: the country with most of the exports at stake, and the place at the highest level when that is another one. */
  function whereCell(r) {
    var x = r.risk;
    if (!x) return r.top ? '<span class="cp-mute">Largest seller: ' + clink(r.top.iso) + ' ' + Math.round(100 * r.top.t / r.mx.world_t) + '%</span>' : '';
    var t = x.top, w = r.sup.rows[0], two = r.sup.worst !== t.level && w.iso !== t.iso, left = x.n - (two ? 2 : 1), at = function (y) { return '<span class="cb-at">' + FSEffect.icon(y.level, 13) + '<span class="sr-only">' + esc(FSCrop.word[y.level]) + ' in </span>' + clink(y.iso) + '</span>'; }, c = FSEffect.chanceText(r.sup.regs), why = FSEffect.cause(t);
    return at(t) + (two ? at(w) : '') + (left > 0 ? '<span class="cp-mute">' + left + ' more countr' + (left > 1 ? 'ies' : 'y') + '</span>' : '') + (why ? '<small>' + (two ? esc(cname(t.iso)) + ': ' : '') + esc(why) + '</small>' : '') + (c ? '<small class="cb-ch">' + esc(c) + '</small>' : '');
  }
  function harvestCell(r) {
    var tm = r.risk && r.risk.top.effect && r.risk.top.effect.timing; if (!r.risk) return '';
    return tm && tm.harvest ? esc(harvest(tm.harvest)) + (tm.months === 0 && !/^all year$/i.test(tm.harvest) ? '<small><i class="cp-phone">harvest, </i>on now</small>' : tm.months > 0 ? '<small><i class="cp-phone">harvest, </i>in ' + tm.months + ' month' + (tm.months > 1 ? 's' : '') + '</small>' : '<small class="cp-phone">harvest</small>') : '<span class="cp-mute">' + ((FSCrop.region(r.risk.top.driver) || {}).perennial ? 'Grows all year' : 'Not on file') + '</span>';
  }
  function table(rows) {
    var q = S.q.toLowerCase(), L = listed(rows, q), asOf = (LIVE.pink_sheet || {}).as_of_month, my = (rows.find(function (r) { return r.bal; }) || { bal: {} }).bal.my;
    var max = Math.max(10, 10 * Math.ceil(Math.max.apply(null, [1].concat(rows.map(function (r) { return r.risk ? r.risk.sum + r.risk.watch : 0; }))) / 10));
    var th = function (k, l, sub, cls) { var on = S.sort === k; return '<th scope="col" class="' + (cls || '') + '" aria-sort="' + (on ? (S.dir > 0 ? 'ascending' : 'descending') : 'none') + '"><button type="button" data-cpsort="' + k + '">' + l + '<svg class="cp-arr' + (on ? ' is-on' : '') + (on && S.dir > 0 ? ' is-up' : '') + '" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M5 1v7M2 5.5 5 8.5 8 5.5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg></button>' + (sub ? '<small>' + sub + '</small>' : '') + '</th>'; };
    var tr = function (r) {
      var p = r.p, b = r.bal;
      return '<tr data-cpopen="' + esc(r.m.dataKey) + '"' + (r.risk ? ' data-cbcrops="' + esc(r.sup.crops.join(' ')) + '"' : '') + '><th scope="row">' + link(r.m, null, 'cp-rowlink') + '</th>'
        + '<td class="cb-risk" data-l="World exports from flagged fields">' + riskCell(r, max) + '</td><td class="cb-where" data-l="Where and why">' + whereCell(r) + '</td>'
        + '<td class="cp-sp">' + (p ? spark(p) : '') + '</td><td class="n" data-l="World price">' + (p ? money(p, p.value).replace('/MT', '') + '<small>' + pct(p.chg12) + '<i class="cp-phone"> in a year</i></small>' : '<span class="cp-mute">' + (r.stopped ? '<i class="cp-phone">Price: </i>Ended ' + esc(mon(r.stopped.month)) : 'None') + '</span>') + '</td>'
        + '<td class="n" data-l="World stocks">' + (b ? b.v.toFixed(1) + '%<i class="cp-phone"> stocks</i><small>' + (Math.abs(b.d) < 0.05 ? 'at average' : Math.abs(b.d).toFixed(1) + (b.d < 0 ? ' below' : ' above') + '<i class="cp-phone"> average</i>') + '</small>' : '<span class="cp-mute cp-no">-<span class="sr-only">Not on file</span></span>') + '</td>'
        + '<td class="cb-hv" data-l="Next harvest">' + harvestCell(r) + '</td><td class="cp-goc" aria-hidden="true">' + GO + '</td></tr>';
    };
    var hot = S.sort === 'risk' ? L.main.filter(function (r) { return r.risk; }) : L.main, cold = L.main.filter(function (r) { return hot.indexOf(r) < 0; });
    var body = hot.map(tr).join('') + (cold.length ? (hot.length ? '<tr class="cb-sep"><th colspan="8" scope="rowgroup">No field flagged, or fields not tracked</th></tr>' : '') + cold.map(tr).join('') : '')
      + (L.rest.length ? '<tr class="cp-also"><td colspan="8">Trade data only: ' + L.rest.map(function (r) { return link(r.m); }).join(', ') + '</td></tr>' : '');
    return '<div class="cp-tblw"><table class="cp-tbl cb"><thead><tr>' + th('name', 'Commodity') + th('risk', 'World exports from flagged fields', 'outlined: Early sign only') + '<th scope="col">Where and why</th><th scope="col" class="cp-sp">Price, 5 years</th>'
      + th('chg12', '$ per MT', '1-year change', 'n') + th('stu', 'Stocks, % of use', 'against average', 'n') + '<th scope="col">Next harvest</th><td class="cp-goc"></td></tr></thead><tbody>'
      + (body || '<tr><td colspan="8" class="cp-mute">No commodity matches "' + esc(S.q) + '".</td></tr>') + '</tbody></table></div>';
  }
  /* A keystroke, a sort or a category redraws the list alone: the map and the table above it stay as they are. */
  function relist() {
    var g = host(), t = g && g.querySelector('[data-cplist]'); if (!t) return;
    var rows = board().rows; t.innerHTML = table(rows); g.querySelector('.cp-count').textContent = count(rows); lit(null);
    g.querySelectorAll('[data-cpcat]').forEach(function (b) { b.setAttribute('aria-pressed', String((S.cat || '') === b.getAttribute('data-cpcat'))); });
    g.querySelectorAll('[data-cppick]').forEach(function (p) { p.value = p.getAttribute('data-cppick') === 'cat' ? S.cat || '' : S.sort + ':' + S.dir; });
  }
  /* The map follows the table: one commodity's fields alone, or all of them with the largest risks named. */
  function lit(crops, name) {
    var g = host(), f = g && g.querySelector('[data-cpworld]'); if (!f || !f._cb || !window.CmdChart || f._lit === (name || '')) return;
    f._lit = name || '';
    var regs = f._cb.regs.filter(function (r) { return !crops || crops.indexOf(r.crop) >= 0; }), x = name && f._cb.R.find(function (y) { return y.r.m.dataKey === name; });
    var n = function (l) { return regs.filter(function (r) { return r.level === l; }).length; };
    var tags = x ? x.r.sup.rows.slice().sort(function (a, b) { return LV_ORD[a.level] - LV_ORD[b.level] || FSEffect.stakeAll(b) - FSEffect.stakeAll(a); }).slice(0, 1).concat(x.list.slice(0, 4)).filter(function (y, i, l) { return l.findIndex(function (z) { return z.iso === y.iso; }) === i; }).slice(0, 4).map(function (y) { return { iso: y.iso, crops: crops, text: cname(y.iso) }; })
      : f._cb.R.filter(function (y) { return y.sum >= 0.5; }).slice(0, 3).map(function (y) { return { iso: y.top.iso, crops: [y.top.crop], text: cname(y.top.iso) + ', ' + lower(y.r.m) }; })
        .concat(f._cb.R.filter(function (y) { return y.r.sup.worst === 'alert'; }).slice(0, 1).map(function (y) { return { iso: y.r.sup.rows[0].iso, crops: [y.r.sup.rows[0].crop], text: cname(y.r.sup.rows[0].iso) + ', ' + lower(y.r.m) }; }));
    CmdChart.focus(f, crops, tags);
    f.querySelector('figcaption').innerHTML = '<b>' + (x ? esc(title(x.r.m)) : 'All flagged fields') + '</b>' + ['alert', 'warning', 'monitor', 'watch'].map(function (l) { return n(l) ? '<span>' + FSEffect.icon(l, 13) + esc(FSCrop.word[l]) + ' ' + n(l) + '</span>' : ''; }).join('') + '<span class="cp-mute">growing regions, ' + esc(day(csAsOf())) + '</span><a href="#cb-lv" data-cpjump="cb-lv">What the levels mean</a>';
  }
  function overview(root) {
    var B = board(), rows = B.rows, R = B.R, wb = rows.filter(function (r) { return r.p; }), asOf = (LIVE.pink_sheet || {}).as_of_month;
    var up = wb.filter(function (r) { return r.p.chg12 > 0; }).length, down = wb.filter(function (r) { return r.p.chg12 < 0; }).length;
    var flagged = rows.filter(function (r) { return r.sup && r.sup.rows.length && !TRADE_ONLY[r.m.dataKey]; }), answer = '', bl = [];
    var move = up && down ? wb.filter(function (r) { return r.p.chg12 != null; }).sort(function (a, b) { return b.p.chg12 - a.p.chg12; }) : [];
    if (S.st.cs === 'ok') {
      var top = R.filter(function (x) { return x.sum >= 0.5; }).slice(0, 2);
      answer = !flagged.length ? 'No tracked crop is flagged today.' : top.length ? 'Fields under stress stand behind ' + names3(top.map(function (x) { return '<b>' + under(x.sum) + '</b> of world ' + link(x.r.m, adj(x.r.m)); })) + ' exports.' : 'The flagged fields feed little of world trade today.';
      var al = flagged.filter(function (r) { return r.sup.worst === 'alert'; });
      if (al.length) bl.push(['Alert', names3(al.map(function (r, i) { var w = isos(r.sup.rows.filter(function (x) { return x.level === 'alert'; })); return link(r.m, i ? lower(r.m) : title(r.m)) + ' in ' + names3(w.slice(0, 2).map(function (i) { return esc(cname(i)); })) + (w.length > 2 ? ' and ' + (w.length - 2) + ' more' : ''); }))]);
    } else answer = S.st.cs === 'failed' ? 'The crop monitor did not load in this session, so no crop risk is shown; reload to retry.' : 'Loading the crop monitor.';
    bl.push(['Prices', LIVE.pink_sheet ? up + ' up and ' + down + ' down on the year to ' + esc(mon(asOf)) + (move[0] ? '. Largest moves: ' + link(move[0].m, lower(move[0].m)) + ' ' + pct(move[0].p.chg12, 0) + ', ' + link(move[move.length - 1].m, lower(move[move.length - 1].m)) + ' ' + pct(move[move.length - 1].p.chg12, 0) : '') : 'The World Bank file did not load in this session; reload to retry']);
    var low = rows.filter(function (r) { return r.bal && r.bal.d < 0; }).sort(function (a, b) { return a.bal.d - b.bal.d; }), nb = rows.filter(function (r) { return r.bal; }).length;
    if (nb) bl.push(['Stocks', 'Below the five-year average for ' + low.length + ' of ' + nb + (low[0] ? '. Furthest below: ' + names3(low.slice(0, 2).map(function (r) { return link(r.m, lower(r.m)); })) : '')]);
    var cats = '<div class="cp-cats" role="group" aria-label="Category">' + [['', 'All']].concat(GROUPS.map(function (g) { return [g[0], g[0]]; })).map(function (g) { return '<button type="button" data-cpcat="' + esc(g[0]) + '" aria-pressed="' + ((S.cat || '') === g[0]) + '">' + esc(g[1]) + '</button>'; }).join('') + '</div>';
    /* Phone: two native pickers in place of the wrapped categories and the column heads. */
    var opt = function (v, l, on) { return '<option value="' + esc(v) + '"' + (on ? ' selected' : '') + '>' + esc(l) + '</option>'; };
    var picks = '<div class="cp-picks"><select data-cppick="cat" aria-label="Category">' + opt('', 'All commodities', !S.cat) + GROUPS.map(function (g) { return opt(g[0], g[0], S.cat === g[0]); }).join('') + '</select><select data-cppick="sort" aria-label="Sort by">'
      + [['risk:-1', 'Exports at risk'], ['chg12:-1', 'Largest price rise'], ['chg12:1', 'Largest price fall'], ['stu:1', 'Stock shortfall'], ['name:1', 'Name, A to Z']].map(function (o) { return opt(o[0], o[1], o[0] === S.sort + ':' + S.dir); }).join('') + '</select></div>';
    var down2 = Object.keys(S.st).filter(function (k) { return S.st[k] === 'failed'; }).map(function (k) { return FAIL[k]; }), key = S.st.cs === 'ok' && window.FSEffect ? FSEffect.key() : '';
    root.innerHTML = '<section class="cp" aria-label="Commodities">'
      + '<div class="cb-hero"><header><h2>Commodities</h2><p class="cp-answer">' + answer + '</p><dl class="cb-facts">' + bl.map(function (x) { return '<div><dt>' + (x[0] === 'Alert' ? FSEffect.icon('alert', 13) : '') + x[0] + '</dt><dd>' + x[1] + '.</dd></div>'; }).join('') + '</dl></header><figure class="cp-map" data-cpworld="1"><div class="cp-mapsvg"></div><figcaption></figcaption></figure></div>'
      + '<div class="cp-tools"><label class="cp-search"><span class="sr-only">Search commodities</span><input type="search" id="cp-q" placeholder="Find a commodity" value="' + esc(S.q) + '" autocomplete="off"></label>' + cats + picks + '<span class="cp-count" role="status">' + count(rows) + '</span><p class="cp-phone cp-how">Percentages: world exports that come from flagged fields. Solid bar: Raised risk or higher. Outlined bar: Early sign.</p></div>'
      + '<div class="cp-list" data-cplist>' + table(rows) + '</div>'
      + '<p class="cp-src">Exports from flagged fields: a country\'s share of world exports (FAOSTAT trade matrix 2024; where it has none, USDA forecast or FoodShield\'s trade file) times the part of its crop area that is flagged. It shows what is exposed, not what will be lost. % of use = stocks at the end of the season as a part of one year\'s use. Solid bar: Raised risk or higher. Outlined bar: Early sign. Next harvest: in the country named first. Crop readings to ' + esc(day(csAsOf())) + ', observed. Prices: World Bank monthly averages to ' + esc(mon(asOf)) + ', observed. Stocks: USDA projection for the current season.</p>'
      + (key ? '<section class="cb-lv" id="cb-lv" aria-labelledby="cb-lv-h"><h3 id="cb-lv-h">What the levels mean</h3>' + key + '</section>' : '')
      + '<details class="cp-fold"><summary>Price map: change on the year against the 5-year range</summary>' + priceMap(rows, wb, asOf) + '</details>'
      + (down2.length ? '<p class="cp-src">Did not load in this session: ' + esc(down2.join(', ')) + '.</p>' : '') + '<details class="cp-fold"><summary>Sources and definitions</summary><ul class="cp-meth"><li>Prices: World Bank Pink Sheet monthly averages, nominal US dollars, observed; no futures feed. They moved before these flags and are not their effect. Price map: place in range = (latest - lowest) / (highest - lowest) month of the last 5 years.</li><li>Exports from flagged fields: counted as if exports came evenly from all of a country\'s fields. Pulses have no share: trade lists them as one product.</li><li>Level of a country: its worst growing region (satellite vegetation and rain, observed).</li><li>World stocks: stocks at the end of the season as a part of one year\'s use, USDA PSD; "below" and "above" are percentage points against the five-year average.</li><li>Largest seller: FAOSTAT detailed trade matrix, 2024.</li></ul></details></section>';
    var wm = root.querySelector('[data-cpworld]'), fr = S.st.cs === 'ok' && window.FSEffect ? ((FSCrop.data() || {}).regions || []).filter(function (r) { return LV_ORD[r.level] != null; }) : [];
    /* the map code sits in the commodity-page modules, which the list did not load; a map that cannot draw leaves no gap */
    if (wm && !fr.length) wm.remove();
    else if (wm) mods().then(function () { if (!wm.isConnected) return; wm._cb = { regs: fr, R: R }; wm._done = function () { wm._lit = null; lit(null); }; CmdChart.grows(wm, null, fr, 'flagged crops', true); }, function () { wm.remove(); });
  }

  /* Supply at risk: export share times the flagged share of the national crop area, summed over countries, split by level. */
  /* The level most of the exports at risk stand at. The worst level is named beside it, with its place: one small country can hold it. */
  function mainLevel(by, worst) {
    var k = Object.keys(by).sort(function (a, b) { return by[b] - by[a]; })[0];
    return by[k] > 0 ? k : worst;
  }
  /* What the record of past weak seasons says about this one. It never becomes this season's estimate. */
  var seasonNote = function (e) { return !e.season ? 'too early to rank this season' : e.season.weak ? 'this season\'s fields are as weak so far' : 'this season\'s fields are less weak so far'; };
  function risk(rows) {
    if (S.st.cs !== 'ok' || !window.FSEffect) return [];
    var L = rows.filter(function (r) { return r.sup && r.sup.rows.length && (!TRADE_ONLY[r.m.dataKey] || r.m.dataKey === 'roots'); }).map(function (r) {
      var by = { alert: 0, warning: 0, monitor: 0, watch: 0 }, a = r.sup.rows.slice().sort(function (x, y) { return FSEffect.stake(y) - FSEffect.stake(x) || FSEffect.stakeAll(y) - FSEffect.stakeAll(x) || LV_ORD[x.level] - LV_ORD[y.level]; });
      a.forEach(function (x) { var b = stake(r.mx, x); Object.keys(by).forEach(function (l) { by[l] += b[l]; }); });
      return { r: r, by: by, sum: by.alert + by.warning + by.monitor, watch: by.watch, top: a[0], list: a, n: isos(a).length, main: mainLevel(by.alert + by.warning + by.monitor > 0 ? { alert: by.alert, warning: by.warning, monitor: by.monitor } : by, r.sup.worst) };
    }).sort(function (a, b) { return (window.FSEffect && FSEffect.hasChance && FSEffect.hasChance() ? FSEffect.byRiskRow(a.top, b.top) : 0) || b.sum - a.sum || b.watch - a.watch; });
    /* Roots repeats cassava or potatoes when one of those is its largest flagged crop. */
    return L.filter(function (x) { return x.r.m.dataKey !== 'roots' || !L.some(function (y) { return y !== x && y.top.iso === x.top.iso && y.top.crop === x.top.crop; }); });
  }
  /* One basis for "share of world exports", here and on the commodity page (2026-12-26): the trade matrix the exporter bar uses.
     A commodity without a matrix keeps the row's own figure (USDA season forecast or the curated balances). */
  function matrixShare(mx, x) {
    if (!(x.effect || {}).exports) return 0;   // a row with no exports of its own (plantains) never borrows the commodity's share
    var top = (mx.top_exporters || []).find(function (e) { return e.iso === x.iso; });
    return 100 * (top ? top.t : ((x.effect || {}).exports || {}).matrix_t || 0) / mx.world_t;
  }
  function stake(mx, x) {   // the flagged part of a country's exports by level, on that basis
    var b = FSEffect.stakeBy(x), w = ((x.effect || {}).exports || {}).world_pct;
    if (!mx) return b;
    var k = w ? matrixShare(mx, x) / w : 0, o = {}; Object.keys(b).forEach(function (l) { o[l] = b[l] * k; }); return o;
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
    var LVL = ['watch', 'monitor', 'warning', 'alert'].filter(function (l) { return L.some(function (r) { return r.sup && r.sup.worst === l; }); });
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
    if (window.CmdDetail) { CmdDetail.render(root, dk); return true; }
    root.innerHTML = '<p class="cp-quiet">Loading the ' + esc(lower(meta(dk) || { key: dk })) + ' page.</p>';
    mods().then(function () { if (S.key === dk) render(); }, function () { root.innerHTML = '<p class="cp-quiet">The commodity page script did not load; reload to retry.</p>'; });
    return false;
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
  /* The commodity the address names, or null for the overview. */
  function addressed() {
    if (typeof readURLState !== 'function') return S.key;
    var s = readURLState(), q = s.tab === 'commodities' && !s.country && s.commodity ? s.commodity.replace(/[\s_-]+/g, '') : '';
    var m = q && all().find(function (x) { return x.dataKey.replace(/[\s_-]+/g, '') === q || x.key.toLowerCase().replace(/[\s_-]+/g, '') === q; });
    return m ? m.dataKey : null;
  }
  /* The tab scrolls inside its own block, not the window. */
  var scroller = function () { var g = host(); return (g && g.closest('.content-page')) || document.scrollingElement; };
  function render() {
    var g = host(); if (!g) return;
    g.classList.add('cp-host'); hideLegacy(true);
    if (!g.dataset.cpwired) { g.dataset.cpwired = '1'; wire(g); }
    var was = S.shown, now = S.key || '', box = scroller();
    if (was === '' && now) S.y = box.scrollTop;   // where the reader left the list
    S.w = g.clientWidth;
    /* A redraw of the same page when more data arrives keeps the focus on the heading or the row. */
    var a = document.activeElement, on = was !== now ? was : !a || !g.contains(a) ? null : a.id === 'cp-title' ? now : a.classList.contains('cp-rowlink') ? a.getAttribute('data-cpgo') : null;
    if (S.key) { if (!detail(g, S.key)) return; } else overview(g);
    S.shown = now;
    if (was === now && !on) return;
    if (was !== now) box.scrollTop = now ? 0 : was ? S.y : 0;
    if (was == null && !S.asked) return;   // a page opened from its address: focus stays where the browser put it
    var f = now ? document.getElementById('cp-title') : Array.prototype.find.call(g.querySelectorAll('.cp-list a.cp-rowlink'), function (a) { return a.getAttribute('data-cpgo') === on; });
    if (f) f.focus({ preventScroll: true });
  }
  function sync() {
    var t = document.getElementById('tab-commodities'); if (t && !t.classList.contains('active')) return;   // the reader has moved on
    S.key = addressed(); render();
  }
  /* Early signs the block, not the window: a hidden tab has width 0, and a rotation on another tab must redraw on return. */
  var rz;
  function resized() {
    var g = host(); if (!g || !g.clientWidth || g.clientWidth === S.w || document.activeElement === document.getElementById('cp-q')) return;
    if (g.querySelector(S.key ? '[data-cpchart]' : '.cp-pm')) render();
  }
  function wire(g) {
    if (window.ResizeObserver) new ResizeObserver(function () { clearTimeout(rz); rz = setTimeout(resized, 200); }).observe(g);
    g.addEventListener('click', function (ev) {
      var t = ev.target;
      var ct = t.closest('[data-cpcat]'); if (ct) { S.cat = ct.getAttribute('data-cpcat'); S.q = ''; var qi = document.getElementById('cp-q'); if (qi) qi.value = ''; return relist(); }
      var s = t.closest('[data-cpsort]'); if (s) { var k = s.getAttribute('data-cpsort'); S.dir = S.sort === k ? -S.dir : (k === 'name' ? 1 : -1); S.sort = k; relist(); var sb = g.querySelector('[data-cpsort="' + k + '"]'); if (sb) sb.focus({ preventScroll: true }); return; }
      if (t.closest('[data-cpback]') && !(ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button)) { ev.preventDefault(); return close(); }
      var md = t.closest('[data-cpmode]'); if (md && window.CmdChart) return CmdChart.mode(md);
      var pv = t.closest('[data-cppart]'); if (pv && window.CmdChart) return CmdChart.part(pv);
      var mo = t.closest('[data-cpmore]'); if (mo) { var tb = mo.parentNode.querySelector('tbody[data-more]'), op = tb.hidden; tb.hidden = !op; mo.setAttribute('aria-expanded', String(op)); mo.textContent = op ? 'Show fewer' : mo.getAttribute('data-cpmore'); return; }
      var ew = t.closest('[data-mbew]'); if (ew && typeof _mbEW === 'function') return _mbEW(ew.getAttribute('data-mbew'));
      var mp = t.closest('[data-mbmap]'); if (mp && typeof _mbMap === 'function') return _mbMap(mp.getAttribute('data-mbmap'));
      var go = t.closest('[data-cpgo]');
      if (go && !(ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button)) { ev.preventDefault(); ev.stopPropagation(); return open(go.getAttribute('data-cpgo')); }
      var tr = t.closest('tr[data-cpopen]'); if (tr && !t.closest('a, button')) return open(tr.getAttribute('data-cpopen'));
    });
    var point = function (ev) { var tr = ev.target.closest('tr[data-cpopen]'), c = tr && tr.getAttribute('data-cbcrops'); if (tr) lit(c ? c.split(' ') : null, c ? tr.getAttribute('data-cpopen') : ''); };
    g.addEventListener('mouseover', point); g.addEventListener('focusin', point);
    g.addEventListener('mouseout', function (ev) { var l = ev.target.closest('.cp-list'); if (l && !(ev.relatedTarget && l.contains(ev.relatedTarget))) lit(null); });
    g.addEventListener('focusout', function (ev) { var l = ev.target.closest('.cp-list'); if (l && !(ev.relatedTarget && l.contains(ev.relatedTarget))) lit(null); });
    g.addEventListener('change', function (ev) {
      var k = ev.target.getAttribute('data-cppick'), v = ev.target.value; if (!k) return;
      if (k === 'cat') { S.cat = v; S.q = ''; var qi = document.getElementById('cp-q'); if (qi) qi.value = ''; } else { S.sort = v.split(':')[0]; S.dir = +v.split(':')[1]; }
      relist();
    });
    g.addEventListener('input', function (ev) { if (ev.target.id !== 'cp-q') return; S.q = ev.target.value; relist(); });
  }
  function open(key) {
    var m = meta(key); if (!m) return;
    var t = document.getElementById('tab-commodities');
    try { updateURL({ tab: 'commodities', commodity: m.dataKey, country: null }); URL_STATE._last.tab = 'commodities'; URL_STATE._last.commodity = m.dataKey; } catch (e) {}
    S.key = m.dataKey; S.asked = true;
    if (typeof showTab === 'function' && t && !t.classList.contains('active')) return showTab('commodities');   // showTab draws the page from the address
    render(); ensure().then(render);
  }
  function close() {
    S.key = null;
    try { updateURL({ commodity: null }); URL_STATE._last.commodity = null; } catch (e) {}
    render(); ensure().then(render);
  }
  function overviewNow() { sync(); ensure().then(sync); }
  /* The Commodities button in the menu leads to the list, also from a commodity page. */
  document.addEventListener('click', function (e) { var b = e.target && e.target.closest && e.target.closest('.subnav-btn[data-tab="commodities"]'); if (b && S.key) close(); });
  var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = ROOT + 'js/cmd-page.css'; document.head.appendChild(css);
  window.CmdPage = { render: overviewNow, open: open, close: close, ensure: ensure, row: function (k) { return row(meta(k)); } };
  /* Shared with the commodity-page modules. */
  window.CmdKit = { stake: stake, matrixShare: matrixShare, risk: risk, mainLevel: mainLevel, seasonNote: seasonNote, S: S, ROOT: ROOT, PRICE: PRICE, LOCAL: LOCAL, ENSO: ENSO, BRIEF: BRIEF, NEWS: NEWS, GROUPS: GROUPS, GROUP_OF: GROUP_OF, MON: MON, LV_ORD: LV_ORD, FAIL: FAIL,
    esc: esc, dash: dash, mon: mon, day: day, pct: pct, tonnes: tonnes, cname: cname, clink: clink, meta: meta, all: all,
    title: title, lower: lower, link: link, href: href, regLink: regLink, cleanPlace: cleanPlace, lv: lv, chance: chance, failed: failed, briefs: briefs, tm: tm, csAsOf: csAsOf, money: money, spark: spark,
    row: row, isos: isos, neighbours: neighbours, adj: adj, harvest: harvest, ensoWhen: ensoWhen, names: names3 };
})();
