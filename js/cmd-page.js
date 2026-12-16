/* FoodShield - Commodities tab (2026-12-15 revamp). window.CmdPage.
   Overview: one sortable table of every commodity in COMMODITY_META (price change, supply flags, exporters).
   Commodity page, in this order: price now and trend; supply now (FSCrop); who exports and who depends;
   El Niño exposure; news. Reads only data already published under data/:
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
    sugar: ['sugar'], coffee: ['coffee', 'coffee_robusta'], cocoa: ['cocoa'], vegoils: ['sunflower_oil', 'rapeseed_oil', 'soybean_oil'],
    fertilizer: ['urea', 'dap', 'potash'], beef: ['beef'], poultry: ['chicken'], sheepgoat: ['lamb'], bananas: ['banana'],
    citrus: ['orange'], tea: ['tea'], groundnuts: ['groundnuts', 'groundnut_oil'], feedcake: ['soybean_meal'], barley: ['barley'],
    sorghum: ['sorghum'], shrimp: ['shrimp'], soyoil: ['soybean_oil'], sunoil: ['sunflower_oil'], rapeoil: ['rapeseed_oil'],
    coconutoil: ['coconut_oil'], urea: ['urea'], dap: ['dap'], potash: ['potash'] };
  var LOCAL = { millet: 'millet', sorghum: 'sorghum', cassava: 'cassava', roots: 'cassava', maize: 'maize', rice: 'rice', wheat: 'wheat' };
  /* Commodity key -> crop-monitor crop: the one mapping lives in FSCrop (js/fs-crop-signal.js). */
  var cropFor = function (dk) { return window.FSCrop && FSCrop.cropOf ? FSCrop.cropOf(dk) : null; };
  /* Crops in the El Niño harvest model (data/enso_outlook.json drill rows), by the key its ?h= lookup takes. */
  var ENSO = { wheat: 'wheat', maize: 'corn', rice: 'rice', soybeans: 'soybeans', palmoil: 'palm_oil', cocoa: 'cocoa', coffee: 'coffee',
    groundnuts: 'groundnuts', sugar: 'sugarcane', sorghum: 'sorghum', barley: 'barley', tea: 'tea' };
  var BRIEF = { wheat: 'wheat', maize: 'maize', rice: 'rice', soybeans: 'soybeans', palmoil: 'palm_oil', soyoil: 'soybean_oil', sugar: 'sugar',
    coffee: 'coffee', cocoa: 'cocoa', tea: 'tea', groundnuts: 'groundnuts', rapeoil: 'rapeseed_oil', sunoil: 'sunflower_oil' };
  var NEWS = { palmoil: 'palm_oil' };
  var GROUPS = [['all', 'All'], ['cereal', 'Cereals', ['GRAIN']], ['oil', 'Oils and oilseeds', ['OILSEED']], ['soft', 'Softs and sugar', ['SOFT', 'SWEETENER']],
    ['protein', 'Meat, dairy, fish', ['PROTEIN', 'SEAFOOD']], ['fv', 'Fruit and veg', ['FRUIT', 'VEG']], ['input', 'Fertilizer and feed', ['INPUT']]];
  var LINE = ['#5b9bd5', '#d08a2e', '#b06fc4'];   // validated: dataviz validate_palette.js, dark, surface #0f0f12
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var S = { key: null, sort: 'chg12', dir: -1, grp: 'all', q: '', ready: null, fpma: null, briefs: null };

  var esc = function (s) { return typeof _escFeed === 'function' ? _escFeed(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var mon = function (ym) { var m = /^(\d{4})-(\d{2})/.exec(ym || ''); return m ? MON[+m[2] - 1] + ' ' + m[1] : 'n/a'; };
  var pct = function (v, d) { return v == null || !isFinite(v) ? 'n/a' : (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(d == null ? 1 : d) + '%'; };
  var tonnes = function (t) { return t == null ? 'n/a' : t >= 1e6 ? (t / 1e6).toLocaleString('en-GB', { maximumFractionDigits: 1 }) + ' Mt' : Math.round(t / 1e3).toLocaleString('en-GB') + ' kt'; };
  var cname = function (iso) { return iso === 'EU27' ? 'EU-27' : (typeof byISO === 'function' && byISO(iso) && byISO(iso).name) || iso; };
  var clink = function (iso, label) { return typeof fsCountryLink === 'function' ? fsCountryLink(iso, label) : esc(label || cname(iso)); };
  var meta = function (dk) { return (window.COMMODITY_META || (typeof COMMODITY_META !== 'undefined' ? COMMODITY_META : [])).find(function (m) { return m.dataKey === dk || m.key === dk; }); };
  var all = function () { return typeof COMMODITY_META !== 'undefined' ? COMMODITY_META : []; };
  var title = function (m) { return m.key === 'Corn' ? 'Maize' : m.key; };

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
  var FAIL = { tm: 'the FAOSTAT trade matrix', cs: 'the crop monitor (crop_signals.json)', fpma: 'the FAO local price file', briefs: 'the market brief' };
  var failed = function (k) { return S.st[k] === 'failed' ? '<p class="cp-none">' + esc(FAIL[k]) + ' did not load in this session. This says nothing about the market; reload to retry.</p>' : S.st[k] === 'loading' ? '<p class="cp-note">Loading ' + esc(FAIL[k]) + '.</p>' : ''; };
  var briefs = function () { return (LIVE.market_briefs && LIVE.market_briefs.data) || S.briefs || null; };
  var tm = function (dk) { return (LIVE.trade_matrix || {})[dk] || null; };

  /* ---------- per-commodity figures ---------- */
  function series(k) {
    var s = ((LIVE.pink_sheet || {}).series || {})[k];
    if (!s || !Array.isArray(s.history) || !s.history.length) return null;
    var H = s.history, last = H[H.length - 1], ym = last.month.split('-');
    var yago = H.find(function (h) { return h.month === (+ym[0] - 1) + '-' + ym[1]; });
    var below = H.filter(function (h) { return h.value < last.value; }).length;
    var unit = /kg/.test(s.unit || '') ? '/kg' : '/t';
    return { key: k, label: String(s.label || k).replace(/\*+/g, '').trim(), unit: unit, H: H, month: s.latest_month, value: s.latest_value,
      chg1: s.previous_value ? 100 * (s.latest_value / s.previous_value - 1) : null, chg12: yago ? 100 * (last.value / yago.value - 1) : null,
      pctl: H.length > 1 ? Math.round(100 * below / (H.length - 1)) : null, stopped: !!s.discontinued };
  }
  var money = function (s, v) { return '$' + Number(v).toLocaleString('en-GB', { minimumFractionDigits: s.unit === '/kg' ? 2 : 0, maximumFractionDigits: s.unit === '/kg' ? 2 : 0 }) + s.unit; };
  function local(dk) {
    var c = LOCAL[dk], F = S.fpma; if (!c || !F) return null;
    var rows = Object.keys(F).map(function (iso) { var b = (F[iso].by_crop || {})[c]; return b ? { iso: iso, yoy: b.yoy_pct, real: b.real_yoy_pct, n: b.n_series, month: b.month } : null; }).filter(Boolean);
    if (!rows.length) return null;
    var v = rows.map(function (r) { return r.yoy; }).sort(function (a, b) { return a - b; }), mid = v.length >> 1;
    var ms = rows.map(function (r) { return r.month; }).sort();
    return { crop: c, rows: rows.sort(function (a, b) { return Math.abs(b.yoy) - Math.abs(a.yoy); }), median: v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2,
      from: ms[0], to: ms[ms.length - 1], partial: S.fpmaMeta && S.fpmaMeta.status && S.fpmaMeta.status !== 'ok' };
  }
  function supply(dk) {
    if (!cropFor(dk) || !window.FSCrop) return null;
    if (S.st.cs !== 'ok') return { pending: true };
    var c = FSCrop.crop(cropFor(dk)); if (!c) return null;
    if (!c.level_counts) return { pending: true, broken: true };
    var n = c.level_counts;
    /* FSCrop.crop() lets the file's region count overwrite its region list, so the rows come from the loaded file. */
    var regs = ((S.cs && S.cs.regions) || []).filter(function (x) { return x.crop === cropFor(dk); });
    return { c: c, regs: regs, alert: n.alert || 0, warning: n.warning || 0, watch: n.watch || 0, none: n.none || 0, nodata: n.no_data || 0,
      rank: 100 * (n.alert || 0) + 10 * (n.warning || 0) + (n.watch || 0) };
  }
  function row(m) {
    var ks = PRICE[m.dataKey] || [], ss = ks.map(series).filter(Boolean), mx = tm(m.dataKey);
    var live = ss.filter(function (s) { return !s.stopped; }), top = mx && mx.top_exporters && mx.top_exporters[0];
    var lost = LIVE.pink_sheet ? ks.filter(function (k) { return !ss.some(function (s) { return s.key === k; }); }) : [];
    var sp = supply(m.dataKey);
    return { m: m, p: live[0] || null, stopped: !live.length && ss[0] ? ss[0] : null, ss: ss, lost: lost, loc: local(m.dataKey), sup: sp && sp.pending ? null : sp,
      supWait: sp && sp.pending ? (sp.broken ? 'failed' : S.st.cs) : null, mx: mx, top: top };
  }

  /* ---------- overview ---------- */
  function supCell(sp, r) {
    if (r && r.supWait) return '<span class="cp-mute">' + (r.supWait === 'failed' ? 'monitor did not load' : 'loading') + '</span>';
    if (!sp) return '<span class="cp-mute">not monitored</span>';
    var out = [['alert', 'Alert'], ['warning', 'Warning'], ['watch', 'Watch']].filter(function (l) { return sp[l[0]]; })
      .map(function (l) { return '<span class="cp-lv" style="--c:' + FSCrop.colour[l[0]] + '"><i></i>' + sp[l[0]] + ' ' + l[1] + '</span>'; });
    return out.length ? out.join('') : '<span class="cp-mute">none flagged of ' + sp.none + (sp.nodata ? ', ' + sp.nodata + ' no data' : '') + '</span>';
  }
  var chgCell = function (v) { return v == null ? '<span class="cp-mute">n/a</span>' : '<span class="cp-chg ' + (v > 0 ? 'up' : v < 0 ? 'dn' : '') + '">' + pct(v) + '</span>'; };
  var SORTS = { name: function (r) { return title(r.m); }, chg1: function (r) { return r.p ? r.p.chg1 : null; }, chg12: function (r) { return r.p ? r.p.chg12 : null; },
    sup: function (r) { return r.sup ? r.sup.rank : null; }, top: function (r) { return r.top ? r.top.share_pct : null; }, vol: function (r) { return r.mx ? r.mx.world_t : null; } };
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
    var rows = all().map(row), wb = rows.filter(function (r) { return r.p; });
    var asOf = (LIVE.pink_sheet || {}).as_of_month;
    var up = wb.filter(function (r) { return r.p.chg12 != null; }).sort(function (a, b) { return b.p.chg12 - a.p.chg12; });
    var flagged = rows.filter(function (r) { return r.sup && r.sup.rank; }).sort(function (a, b) { return b.sup.rank - a.sup.rank; });
    var g = GROUPS.find(function (x) { return x[0] === S.grp; }), q = S.q.toLowerCase();
    var shown = sorted(rows.filter(function (r) {
      if (g && g[2] && g[2].indexOf(r.m.cat) < 0) return false;
      return !q || (title(r.m) + ' ' + r.m.dataKey + ' ' + r.m.key).toLowerCase().indexOf(q) >= 0;
    }));
    var th = function (k, l, cls) { var on = S.sort === k; return '<th scope="col" class="' + (cls || '') + '" aria-sort="' + (on ? (S.dir > 0 ? 'ascending' : 'descending') : 'none') + '"><button type="button" data-cpsort="' + k + '">' + l + (on ? (S.dir > 0 ? ' <span aria-hidden="true">&#8593;</span>' : ' <span aria-hidden="true">&#8595;</span>') : '') + '</button></th>'; };
    var body = shown.map(function (r) {
      var p = r.p, price = p ? '<b>' + money(p, p.value) + '</b><small>' + esc(mon(p.month)) + '</small>'
        : r.stopped ? '<span class="cp-mute">series stopped ' + esc(mon(r.stopped.month)) + '</span>'
        : r.loc ? '<span class="cp-mute">local ' + pct(r.loc.median) + ' y/y</span>' : !LIVE.pink_sheet ? '<span class="cp-mute">price file did not load</span>' : '<span class="cp-mute">no benchmark</span>';
      return '<tr data-cpopen="' + esc(r.m.dataKey) + '" tabindex="0"><th scope="row"><a href="' + esc(typeof fsCropHref === 'function' ? fsCropHref(r.m.dataKey) : '#') + '" data-cpgo="' + esc(r.m.dataKey) + '">' + esc(title(r.m)) + '</a><small>' + esc(groupOf(r.m)) + '</small>' + (p ? '<small class="cp-mob">' + money(p, p.value) + ', ' + esc(mon(p.month)) + '</small>' : '') + '</th>'
        + '<td class="n">' + price + '</td><td class="n">' + chgCell(p && p.chg1) + '</td><td class="n">' + chgCell(p && p.chg12) + '</td>'
        + '<td>' + supCell(r.sup, r) + '</td>'
        + '<td class="cp-hs">' + (r.top ? esc(cname(r.top.iso)) + ' <span class="cp-mute">' + Math.round(r.top.share_pct) + '%</span>' : '<span class="cp-mute">' + (r.mx ? 'n/a' : S.st.tm === 'ok' ? 'atlas only' : S.st.tm === 'failed' ? 'matrix did not load' : 'loading') + '</span>') + '</td>'
        + '<td class="n cp-hs">' + (r.mx ? tonnes(r.mx.world_t) + '<small>' + r.mx.year + '</small>' : '<span class="cp-mute">n/a</span>') + '</td></tr>';
    }).join('');
    var bul = [];
    if (up.length) bul.push('Biggest 12-month rise: ' + link(up[0].m) + ' ' + pct(up[0].p.chg12) + '; biggest fall: ' + link(up[up.length - 1].m) + ' ' + pct(up[up.length - 1].p.chg12) + '.');
    if (flagged.length) bul.push('Most growing areas flagged now: ' + flagged.slice(0, 3).map(function (r) { return link(r.m) + ' (' + (r.sup.alert + r.sup.warning + r.sup.watch) + ')'; }).join(', ') + '.');
    var down = Object.keys(S.st).filter(function (k) { return S.st[k] === 'failed'; }).map(function (k) { return FAIL[k]; });
    if (!LIVE.pink_sheet) down.unshift('the World Bank price file');
    if (down.length) bul.unshift('Did not load in this session: ' + esc(down.join(', ')) + '. Those columns say so; reload to retry.');
    bul.push('Monthly averages only: no futures feed. ' + wb.length + ' of ' + rows.length + ' commodities have a current World Bank price; the rest say why not.');
    root.innerHTML = '<section class="cp" aria-label="Commodities">'
      + '<header class="cp-head"><h2>Commodities</h2><p class="cp-lede">' + rows.length + ' commodities: what they cost now, where harvests are in trouble and who ships them. Prices are World Bank monthly averages' + (asOf ? ' to ' + esc(mon(asOf)) : '') + '.</p>'
      + '<ul class="cp-bul">' + bul.map(function (b) { return '<li>' + b + '</li>'; }).join('') + '</ul></header>'
      + '<div class="cp-tools"><label class="cp-search"><span class="sr-only">Search commodities</span><input type="search" id="cp-q" placeholder="Search: cocoa, urea, cassava" value="' + esc(S.q) + '" autocomplete="off"></label>'
      + '<div class="cp-grps" role="group" aria-label="Filter by group">' + GROUPS.map(function (x) { return '<button type="button" data-cpgrp="' + x[0] + '" aria-pressed="' + (S.grp === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div>'
      + '<span class="cp-count" aria-live="polite">' + shown.length + ' shown</span></div>'
      + '<div class="cp-tblw"><table class="cp-tbl"><thead><tr>' + th('name', 'Commodity') + '<th class="n" scope="col">Price</th>' + th('chg1', '1 month', 'n') + th('chg12', '12 months', 'n') + th('sup', 'Supply flags') + th('top', 'Top exporter', 'cp-hs') + th('vol', 'World exports', 'n cp-hs') + '</tr></thead><tbody>'
      + (body || '<tr><td colspan="7" class="cp-mute">No commodity matches "' + esc(S.q) + '".</td></tr>') + '</tbody></table></div>'
      + '<p class="cp-src">Price: World Bank Pink Sheet, nominal US dollars, observed. Supply flags: growing areas at Watch, Warning or Alert in the crop monitor (satellite vegetation and rain, observed; modelled inputs never set a level). Exports: FAOSTAT detailed trade matrix, importer-reported where available. Click a row for the full page.</p></section>';
  }
  function groupOf(m) { var g = GROUPS.find(function (x) { return x[2] && x[2].indexOf(m.cat) >= 0; }); return g ? g[1] : ''; }
  function link(m) { return '<a href="' + esc(typeof fsCropHref === 'function' ? fsCropHref(m.dataKey) : '#') + '" data-cpgo="' + esc(m.dataKey) + '">' + esc(title(m)) + '</a>'; }

  /* ---------- commodity page ---------- */
  function chart(ss) {
    /* One month axis for every series; a month a series lacks is a gap, never a neighbour's value. */
    var months = [].concat.apply([], ss.map(function (s) { return s.H.map(function (h) { return h.month; }); })).filter(function (v, i, a) { return a.indexOf(v) === i; }).sort();
    ss.forEach(function (s) { var by = {}; s.H.forEach(function (h) { by[h.month] = h.value; }); s.at = months.map(function (mo) { return by[mo] == null ? null : by[mo]; }); });
    var W = 680, H = 210, L = 8, R = 92, T = 12, B = 24, n = months.length;
    if (n < 2) return '';
    var vals = [].concat.apply([], ss.map(function (s) { return s.H.map(function (h) { return h.value; }); }));
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), sp = (hi - lo) || 1;
    var x = function (i) { return L + i * (W - L - R) / (n - 1); }, y = function (v) { return T + (hi - v) / sp * (H - T - B); };
    var ticks = months.map(function (mo, i) { return /-01$/.test(mo) ? '<text class="ax" x="' + x(i).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle">' + mo.slice(0, 4) + '</text>' : ''; }).join('');
    var lbl = ss.map(function (s, k) { var v = s.H[s.H.length - 1].value; return { k: k, y: y(v), t: (ss.length > 1 ? s.label.replace(/^Coffee, |^Wheat, /, '') + ' ' : '') + money(s, v) }; }).sort(function (a, b) { return a.y - b.y; });
    lbl.forEach(function (l, i) { if (i && l.y - lbl[i - 1].y < 13) l.y = lbl[i - 1].y + 13; });
    var lines = ss.map(function (s, k) { var pen = 'M', last = 0; return '<path class="ln" style="stroke:' + LINE[k] + '" d="' + s.at.map(function (v, i) { if (v == null) { pen = 'M'; return ''; } var c = pen + x(i).toFixed(1) + ' ' + y(v).toFixed(1); pen = 'L'; last = i; return c; }).join('') + '"/>'
      + '<circle cx="' + x(last).toFixed(1) + '" cy="' + y(s.at[last]).toFixed(1) + '" r="4" style="fill:' + LINE[k] + '"/>'; }).join('');
    var tags = lbl.map(function (l) { return '<text class="tag" x="' + (W - R + 8) + '" y="' + (l.y + 4).toFixed(1) + '"><tspan style="fill:' + LINE[l.k] + '">&#9632;</tspan> ' + esc(l.t) + '</text>'; }).join('');
    return '<figure class="cp-chart" data-cpchart="' + esc(JSON.stringify({ W: W, L: L, R: R, n: n, months: months })) + '"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Monthly price, ' + esc(mon(months[0])) + ' to ' + esc(mon(months[n - 1])) + '">'
      + '<line class="gr" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(hi).toFixed(1) + '" y2="' + y(hi).toFixed(1) + '"/><line class="gr" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(lo).toFixed(1) + '" y2="' + y(lo).toFixed(1) + '"/>'
      + '<text class="ax" x="' + L + '" y="' + (y(hi) - 3).toFixed(1) + '">' + esc(money(ss[0], hi)) + '</text><text class="ax" x="' + L + '" y="' + (y(lo) - 3).toFixed(1) + '">' + esc(money(ss[0], lo)) + '</text>'
      + ticks + lines + tags + '<line class="xh" y1="' + T + '" y2="' + (H - B) + '" visibility="hidden"/></svg><div class="cp-tip" hidden></div></figure>';
  }
  function priceSec(r, B) {
    var name = title(r.m), out = '<section class="cp-sec" aria-labelledby="cp-h-price"><h3 id="cp-h-price">Price now</h3>';
    var live = r.ss.filter(function (s) { return !s.stopped; });
    if (live.length) {
      var p = live[0];
      out += '<div class="cp-now"><b>' + money(p, p.value) + '</b><span>' + esc(p.label) + ', ' + esc(mon(p.month)) + ' average</span></div>'
        + '<dl class="cp-kv"><div><dt>1 month</dt><dd>' + chgCell(p.chg1) + '</dd></div><div><dt>12 months</dt><dd>' + chgCell(p.chg12) + '</dd></div>'
        + (p.pctl != null ? '<div><dt>Against ' + (p.H.length - 1) + ' earlier months</dt><dd>higher than ' + p.pctl + '%</dd></div>' : '') + '</dl>'
        + chart(live) + '<p class="cp-note">World Bank Pink Sheet, monthly average, nominal US dollars, observed.' + (r.lost.length ? ' Not in the latest workbook: ' + esc(r.lost.join(', ').replace(/_/g, ' ')) + '.' : '') + ' ' + esc(futures(B)) + '</p>';
    } else if (r.stopped) out += '<p class="cp-none">No current world price. The World Bank stopped publishing ' + esc(r.stopped.label) + ' after ' + esc(mon(r.stopped.month)) + ', so no old print is shown as today\'s.</p>';
    else if (!LIVE.pink_sheet) out += '<p class="cp-none">The World Bank price file did not load in this session; reload to retry.</p>';
    else if (r.lost.length) out += '<p class="cp-none">The latest World Bank workbook has no ' + esc(r.lost.join(', ').replace(/_/g, ' ')) + ' series (renamed or dropped upstream), so no price is shown.</p>';
    else out += '<p class="cp-none">No world benchmark: the World Bank Pink Sheet has no series for ' + esc(name.toLowerCase()) + '. ' + esc(futures(B)) + '</p>';
    if (r.loc) out += '<h4>Local market prices</h4><p class="cp-note">Median ' + pct(r.loc.median) + ' on the year, n = ' + r.loc.rows.length + ' countries, latest months ' + esc(mon(r.loc.from)) + (r.loc.to !== r.loc.from ? ' to ' + esc(mon(r.loc.to)) : '') + ' (' + esc(r.loc.crop) + ' series, nominal local currency; FAO GIEWS FPMA, observed).' + (r.loc.partial ? ' Partial run: some FAO price batches did not load, so countries are missing.' : '') + ' Largest moves:</p><ul class="cp-list">'
      + r.loc.rows.slice(0, 5).map(function (x) { return '<li>' + clink(x.iso) + ' <span class="cp-chg ' + (x.yoy > 0 ? 'up' : 'dn') + '">' + pct(x.yoy) + '</span>' + (x.real != null ? ' <span class="cp-mute">after inflation ' + pct(x.real) + '</span>' : '') + ' <span class="cp-mute">' + esc(mon(x.month)) + '</span></li>'; }).join('') + '</ul>';
    else if (LOCAL[r.m.dataKey] && S.st.fpma !== 'ok') out += failed('fpma');
    else if (LOCAL[r.m.dataKey] && S.fpma) out += '<p class="cp-note">Local market medians for ' + esc(name.toLowerCase()) + ' are not in this build of the FAO price file.</p>';
    return out + '</section>';
  }
  function futures(B) { var f = B && B.futures; return 'No futures feed' + (f && f.why ? ': ' + f.why.replace(/[–—]/g, '-') : '.'); }
  function supplySec(r) {
    var name = title(r.m), sp = r.sup, out = '<section class="cp-sec" aria-labelledby="cp-h-sup"><h3 id="cp-h-sup">Supply now</h3>';
    if (r.supWait) return out + (r.supWait === 'failed' && S.st.cs === 'ok' ? '<p class="cp-none">The crop monitor file has no level counts for this crop; nothing is shown rather than a zero.</p>' : failed('cs')) + '</section>';
    if (!sp && r.m.cat === 'INPUT') return out + '<p class="cp-none">' + esc(name) + ' is a farm input, not a harvest, so the crop monitor has no reading for it. Plant outages and export curbs show up under News.</p></section>';
    if (!sp) return out + '<p class="cp-none">' + esc(name) + ' is not in the crop monitor, which rates growing areas for ' + FSCrop.linkedCommodities().map(function (k) { var x = meta(k); return x ? link(x) : ''; }).filter(Boolean).join(', ') + ' (and cotton). No harvest reading is borrowed from another crop.</p></section>';
    var tot = sp.alert + sp.warning + sp.watch + sp.none + sp.nodata;
    out += '<div class="cp-levels">' + [['alert', 'Alert'], ['warning', 'Warning'], ['watch', 'Watch'], ['none', 'No flag'], ['no_data', 'No data']].map(function (l) {
      var v = (sp.c.level_counts || {})[l[0]] || 0; return '<span style="--c:' + FSCrop.colour[l[0]] + '"><i></i><b>' + v + '</b> ' + l[1] + '</span>'; }).join('') + '<span class="cp-mute">of ' + tot + ' growing areas</span></div>';
    var asof = sp.regs.reduce(function (a, x) { return x.as_of && x.as_of > a ? x.as_of : a; }, '');
    return out + '<p class="cp-note">Levels come from satellite vegetation health and rain (observed); forecasts, El Niño and price signals add weight but never set a level alone. Latest reading ' + esc(asof || 'n/a') + '.</p></section>';
  }
  /* "Where it is in trouble now": the FSCrop country rows for this crop, worst first. Each row links back to the country
     (Country & Flows), the satellite report of its worst region, that region's Early warning row and, where the El Niño
     model has the pair, the harvest lookup; the crop's own page link is skipped (this is that page). */
  var LV_ORD = { alert: 0, warning: 1, watch: 2 };
  function troubleSec(r) {
    var dk = r.m.dataKey, crop = cropFor(dk), name = title(r.m), out = '<section class="cp-sec cp-wide" aria-labelledby="cp-h-tr"><h3 id="cp-h-tr">Where it is in trouble now</h3>';
    if (!crop || !window.FSCrop) return '';
    if (r.supWait) return out + (r.supWait === 'failed' && S.st.cs === 'ok' ? '<p class="cp-none">The crop monitor file has no rows for this crop; nothing is shown rather than a zero.</p>' : failed('cs')) + '</section>';
    var cc = (S.cs && S.cs.country_crops) || {}, rows = [];
    Object.keys(cc).forEach(function (iso) { (cc[iso] || []).forEach(function (x) { if (x.crop === crop && LV_ORD[x.level] != null) rows.push(Object.assign({ iso: iso }, x)); }); });
    rows.sort(function (a, b) { return LV_ORD[a.level] - LV_ORD[b.level] || (b.share_covered || 0) - (a.share_covered || 0); });
    if (!rows.length) return out + '<p class="cp-none">No monitored ' + esc(name.toLowerCase()) + ' area is at Watch or above.</p></section>';
    var li = function (t) {
      var reg = FSCrop.region(t.driver || (t.regions || [])[0]);
      return '<li id="cp-tr-' + esc(t.iso) + '">' + FSCrop.chip(t) + ' <b>' + clink(t.iso) + '</b>' + (reg ? '<span class="cp-mute"> ' + esc(reg.area) + (t.regions.length > 1 ? ' +' + (t.regions.length - 1) + ' more' : '') + '</span>' : '')
        + '<p>' + esc(String(t.reason || '').replace(/[–—]/g, '-')) + ' <span class="cp-mute">(as of ' + esc(t.as_of || 'n/a') + ')</span></p><span class="cp-acts">' + FSCrop.linksHtml(t.iso, crop, { skip: ['commodity', 'country'] }) + '</span></li>';
    };
    var n = rows.length;
    out += '<p class="cp-note">' + n + ' countr' + (n > 1 ? 'ies' : 'y') + ' flagged, worst first.</p><ul class="cp-sup">' + rows.slice(0, 6).map(li).join('') + '</ul>';
    if (n > 6) out += '<details class="cp-fold"><summary>' + (n - 6) + ' more countr' + (n - 6 > 1 ? 'ies' : 'y') + ' flagged</summary><ul class="cp-sup">' + rows.slice(6).map(li).join('') + '</ul></details>';
    return out + '</section>';
  }
  function bars(list, max) {
    return '<ol class="cp-bars">' + list.map(function (e) { return '<li><span class="nm">' + clink(e.iso) + '</span><span class="tr"><i style="width:' + Math.max(1, 100 * e.share_pct / max).toFixed(1) + '%"></i></span><span class="v">' + Math.round(e.share_pct) + '%</span><span class="t">' + tonnes(e.t) + '</span></li>'; }).join('') + '</ol>';
  }
  function flowsSec(r) {
    var mx = r.mx, out = '<section class="cp-sec cp-wide" aria-labelledby="cp-h-flow"><h3 id="cp-h-flow">Who exports, who depends</h3>';
    if (!mx && S.st.tm !== 'ok') return out + failed('tm') + '</section>';
    if (!mx) {
      var com = typeof _beefData === 'function' ? (_beefData() || {})[r.m.dataKey] : null, fl = com && Array.isArray(com.flows) ? com.flows.slice().sort(function (a, b) { return (b.value || 0) - (a.value || 0); }) : [];
      if (!fl.length) return out + '<p class="cp-none">No trade flows on file for this commodity.</p></section>';
      return out + '<p class="cp-note">FAOSTAT\'s trade matrix does not cover this commodity. Largest corridors from the curated atlas (' + esc(com.unit || 'kt') + '), each marked observed or modelled:</p><ul class="cp-list">'
        + fl.slice(0, 8).map(function (f) { return '<li>' + clink(f.from) + ' to ' + clink(f.to) + ' <b>' + Number(f.value || 0).toLocaleString('en-GB', { maximumFractionDigits: 1 }) + '</b> <span class="cp-tag' + (f.kind === 'observed' ? '' : ' mod') + '">' + (f.kind === 'observed' ? 'observed' : 'modelled') + '</span></li>'; }).join('') + '</ul></section>';
    }
    var maxE = mx.top_exporters[0] ? mx.top_exporters[0].share_pct : 1, top3 = mx.top_exporters.slice(0, 3).reduce(function (a, e) { return a + e.share_pct; }, 0);
    var big = {}; (mx.flows || []).forEach(function (f) { if (!big[f.to] || f.share_of_importer_pct > big[f.to].share_of_importer_pct) big[f.to] = f; });
    var imp = mx.top_importers.slice(0, 8).map(function (e) { var f = big[e.iso]; return '<tr><td>' + clink(e.iso) + '</td><td class="n">' + tonnes(e.t) + '</td><td class="n">' + Math.round(e.share_pct) + '%</td><td>' + (f ? clink(f.from) + ' <span class="cp-mute">' + Math.round(f.share_of_importer_pct) + '%</span>' : '<span class="cp-mute">n/a</span>') + '</td></tr>'; }).join('');
    var single = Object.keys(big).map(function (k) { return big[k]; }).filter(function (f) { return f.share_of_importer_pct >= 50 && f.t >= 0.002 * mx.world_t; }).sort(function (a, b) { return b.t - a.t; });
    var silent = (mx.exporters_not_reporting || []).filter(function (i) { return mx.top_exporters.slice(0, 8).some(function (e) { return e.iso === i; }); });
    return out + '<div class="cp-two"><div><h4>Exporters, share of world exports ' + mx.year + '</h4>' + bars(mx.top_exporters.slice(0, 8), maxE)
      + '<p class="cp-note">Top three ship ' + Math.round(top3) + '% of ' + tonnes(mx.world_t) + '.' + (silent.length ? ' ' + silent.map(cname).join(', ') + ' filed no export data, so ' + (silent.length > 1 ? 'their' : 'its') + ' share is seen only through importers and is understated.' : '') + '</p></div>'
      + '<div><h4>Largest importers and their main supplier</h4><table class="cp-mini"><thead><tr><th>Importer</th><th class="n">Imports</th><th class="n">World</th><th>Largest supplier</th></tr></thead><tbody>' + imp + '</tbody></table>'
      + (single.length ? '<p class="cp-note"><b>' + single.length + ' importers</b> take half or more of their ' + esc(title(r.m).toLowerCase()) + ' from one supplier: ' + single.slice(0, 6).map(function (f) { return clink(f.to) + ' (' + Math.round(f.share_of_importer_pct) + '% from ' + esc(cname(f.from)) + ')'; }).join(', ') + '.</p>' : '') + '</div></div>'
      + '<p class="cp-note">FAOSTAT ' + (mx.matrix === 'fertilizer' ? 'fertilizer ' : '') + 'detailed trade matrix, ' + mx.year + ', ' + esc(mx.basis) + '. ' + Math.round(100 - mx.mirror_share_pct) + '% of tonnes are importer-reported, the rest from exporters\' declarations. Supplier shares read from the largest ' + (mx.flows || []).length + ' corridors.</p></section>';
  }
  function ensoSec(r) {
    var name = title(r.m), h = ENSO[r.m.dataKey], out = '<section class="cp-sec cp-wide cp-enso" aria-labelledby="cp-h-enso"><h3 id="cp-h-enso">El Niño exposure</h3>';
    if (!h) return out + '<p class="cp-none">' + esc(name) + ' is not in the El Niño harvest model. <a href="/?tab=elnino&amp;sub=ensoharvest">See which harvests it covers</a>.</p></section>';
    var regs = r.sup ? r.sup.regs.filter(function (x) { var e = x.signals && x.signals.enso; return e && e.change_pct != null; }).sort(function (a, b) { return a.signals.enso.change_pct - b.signals.enso.change_pct; }) : [];
    out += regs.length ? '<ul class="cp-list">' + regs.slice(0, 4).map(function (x) { var e = x.signals.enso; return '<li>' + esc(x.area) + ', ' + clink(x.iso) + ' <b class="cp-chg ' + (e.change_pct < 0 ? 'dn-bad' : '') + '">' + pct(e.change_pct, 0) + '</b> <span class="cp-tag mod">' + esc(e.basis === 'published' ? 'published effect' : 'modelled') + '</span></li>'; }).join('') + '</ul><p class="cp-note">Average harvest change in past El Niño years, per growing area. Pattern-consistent, not attributed; not a forecast for this season.</p>'
      : r.supWait ? failed('cs') : '<p class="cp-note">No growing area in the crop monitor carries an El Niño effect for ' + esc(name.toLowerCase()) + '.</p>';
    return out + '<p><a class="cp-go" href="/?tab=elnino&amp;sub=ensoharvest&amp;h=' + esc(h) + '">Open the Harvests lookup for ' + esc(name.toLowerCase()) + '</a></p></section>';
  }
  function newsSec(r) {
    var m = r.m;
    if (typeof COMMODITY_NEWS_KEY !== 'undefined' && COMMODITY_NEWS_KEY[m.key] && typeof renderCommodityNewsPanel === 'function') return '<section class="cp-sec cp-wide cp-newsw" aria-labelledby="cp-h-news"><h3 id="cp-h-news">News</h3>' + renderCommodityNewsPanel(m.key) + '</section>';
    var env = LIVE.commodity_news, k = NEWS[m.dataKey] || m.dataKey, out = '<section class="cp-sec cp-wide" aria-labelledby="cp-h-news"><h3 id="cp-h-news">News</h3>';
    if (!env || !env.data) return out + '<p class="cp-none">The headline file did not load in this session; this says nothing about whether there is news.</p></section>';
    var it = (env.data.items || []).filter(function (x) { return (x.matched || []).indexOf(k) >= 0; }).sort(function (a, b) { return String(b.published_at).localeCompare(String(a.published_at)); });
    return out + (it.length ? '<ul class="cp-news">' + it.slice(0, 8).map(function (x) { return '<li><a href="' + (/^https?:\/\//i.test(x.url || '') ? esc(x.url) : '#') + '" target="_blank" rel="noopener">' + esc(String(x.title || '').replace(/[–—]/g, '-')) + '</a><span class="cp-mute">' + esc(x.source) + ', ' + esc(String(x.published_at || '').slice(0, 10)) + '</span></li>'; }).join('') + '</ul>'
      : '<p class="cp-none">No headline in the current pull matched ' + esc(title(m).toLowerCase()) + '.</p>')
      + '<p class="cp-note">Publisher RSS, matched by headline keyword; the commodity match is modelled. Pull of ' + esc(String((env._meta || {}).generated_at || '').slice(0, 10)) + '.</p></section>';
  }
  function bullets(r) {
    var b = [], p = r.p, name = title(r.m);
    if (p) b.push(esc(p.label) + ' averaged ' + money(p, p.value) + ' in ' + esc(mon(p.month)) + (p.chg12 != null ? ', ' + pct(p.chg12) + ' on the year' : '') + '.');
    else if (r.loc) b.push('No world price; local ' + esc(r.loc.crop) + ' prices are ' + pct(r.loc.median) + ' on the year (median of ' + r.loc.rows.length + ' countries).');
    if (r.sup) b.push(r.sup.alert + r.sup.warning ? (r.sup.alert + r.sup.warning) + ' growing areas at Warning or Alert, ' + r.sup.watch + ' on Watch.' : r.sup.watch ? r.sup.watch + ' growing areas on Watch, none at Warning or Alert.' : 'No monitored growing area is flagged.');
    if (r.top) b.push(esc(cname(r.top.iso)) + ' ships ' + Math.round(r.top.share_pct) + '% of world ' + esc(name.toLowerCase()) + ' exports (FAOSTAT ' + r.mx.year + ').');
    return b.length ? '<ul class="cp-bul">' + b.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : '';
  }
  function detail(root, dk) {
    var m = meta(dk); if (!m) return;
    var r = row(m), B = briefs(), bk = BRIEF[m.dataKey], brief = B && bk && B.crops && B.crops[bk];
    root.innerHTML = '<article class="cp cp-page" aria-labelledby="cp-title"><nav class="cp-bar"><button type="button" class="cp-back" data-cpback>All commodities</button></nav>'
      + '<header class="cp-head"><h2 id="cp-title">' + esc(title(m)) + '</h2><p class="cp-lede">' + esc(groupOf(m)) + '. What the figures below say, read by fixed rules (not a forecast):</p>' + bullets(r) + '</header>'
      + '<div class="cp-grid">' + priceSec(r, B) + supplySec(r) + troubleSec(r) + flowsSec(r) + ensoSec(r) + newsSec(r) + '</div>'
      + (brief && typeof _mbCrop === 'function' ? '<details class="cp-fold"><summary>Market brief: rule-based drivers, world stocks-to-use, export restrictions</summary>' + _mbCrop(B, brief) + '</details>' : '')
      + '</article>';
    wireChart(root, r.ss.filter(function (s) { return !s.stopped; }));
  }
  function wireChart(root, ss) {
    var fig = root.querySelector('[data-cpchart]'); if (!fig || !ss.length) return;
    var g = JSON.parse(fig.getAttribute('data-cpchart')), svg = fig.querySelector('svg'), tip = fig.querySelector('.cp-tip'), xh = svg.querySelector('.xh');
    var move = function (ev) {
      var box = svg.getBoundingClientRect(), cx = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - box.left) / box.width * g.W;
      var i = Math.max(0, Math.min(g.n - 1, Math.round((cx - g.L) / ((g.W - g.L - g.R) / (g.n - 1))))), px = g.L + i * (g.W - g.L - g.R) / (g.n - 1);
      xh.setAttribute('x1', px); xh.setAttribute('x2', px); xh.setAttribute('visibility', 'visible'); tip.hidden = false;
      tip.innerHTML = '<b>' + esc(mon(g.months[i])) + '</b>' + ss.map(function (s, k) { var v = s.at && s.at[i]; return '<span><i style="background:' + LINE[k] + '"></i>' + esc(s.label) + ' ' + (v == null ? 'n/a' : esc(money(s, v))) + '</span>'; }).join('');
      tip.style.left = Math.min(box.width - tip.offsetWidth, Math.max(0, px / g.W * box.width - tip.offsetWidth / 2)) + 'px';
    };
    svg.addEventListener('mousemove', move); svg.addEventListener('touchmove', move, { passive: true });
    svg.addEventListener('mouseleave', function () { tip.hidden = true; xh.setAttribute('visibility', 'hidden'); });
  }

  /* ---------- wiring ---------- */
  function host() { return document.getElementById('commodities-grid'); }
  function hideLegacy(on) {
    ['commodity-hero', 'commodity-toolbar', 'commodity-detail'].forEach(function (id) { var e = document.getElementById(id); if (e) e.hidden = on; });
    var mb = document.getElementById('mb-root'), g = host();
    if (mb && g && !document.getElementById('cp-mbfold')) {   // the market brief moves under the table, folded
      var d = document.createElement('details'); d.id = 'cp-mbfold'; d.className = 'cp-fold cp-mbfold';
      d.innerHTML = '<summary>Market brief by crop or region: rule-based drivers, stocks-to-use, flagged exporters</summary>';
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
  function wire(g) {
    g.addEventListener('click', function (ev) {
      var t = ev.target;
      var s = t.closest('[data-cpsort]'); if (s) { var k = s.getAttribute('data-cpsort'); S.dir = S.sort === k ? -S.dir : (k === 'name' ? 1 : -1); S.sort = k; return render(); }
      var gr = t.closest('[data-cpgrp]'); if (gr) { S.grp = gr.getAttribute('data-cpgrp'); return render(); }
      if (t.closest('[data-cpback]')) return close();
      var ew = t.closest('[data-mbew]'); if (ew && typeof _mbEW === 'function') return _mbEW(ew.getAttribute('data-mbew'));
      var mp = t.closest('[data-mbmap]'); if (mp && typeof _mbMap === 'function') return _mbMap(mp.getAttribute('data-mbmap'));
      var go = t.closest('[data-cpgo]');
      if (go && !(ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button)) { ev.preventDefault(); ev.stopPropagation(); return open(go.getAttribute('data-cpgo')); }
      var tr = t.closest('tr[data-cpopen]'); if (tr && !t.closest('a')) return open(tr.getAttribute('data-cpopen'));
    });
    g.addEventListener('keydown', function (ev) { var tr = ev.target.closest && ev.target.closest('tr[data-cpopen]'); if (tr && ev.target === tr && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); open(tr.getAttribute('data-cpopen')); } });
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
