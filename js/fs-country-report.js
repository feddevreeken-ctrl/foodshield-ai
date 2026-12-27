/* FoodShield: the country report of Map > Satellite (2026-12-26, owner: "when clicking country needs redesign too").
   Order: the worst crop and region with its causes against normal, the other flagged crops as one row each, what it means for the food supply in
   two sentences, then folds. The opening block is the region report's own (FSRegionView.lead), so headline, level and bars cannot differ
   between the two. Order of crops, staple imports and the score line come from js/fs-sat-crops.js. Nothing is scored here.
     window.FSCountryReport = { html(iso, ctx) }   ctx: { cname, ew: {ok, total} | null } -> { top, numbers, method } */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var day = function (s) { var m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(s || ''); return m ? (m[3] ? +m[3] + ' ' : '') + MON[+m[2] - 1] + (m[3] ? '' : ' ' + m[1]) : 'n/a'; };
  var FLAG = { alert: 1, warning: 1, monitor: 1, watch: 1 }, S = function () { return window.FSSatCrops; }, E = function () { return window.FSEffect; };
  var word = function (lv) { return FSCrop.word[lv] || lv; }, where = function (r) { return r.place || r.area; }, name = function (x) { return x.crop_label || x.crop; };
  /* Halves go to the even number, as in the Python that writes the reasons, so 116.5 mm reads 116 in the headline bar and in the fold. */
  var r0 = function (v) { var r = Math.round(v); return Math.abs(v % 1) === 0.5 && r % 2 ? r - 1 : r; };
  var pct = function (v) { return (v >= 10 ? Math.round(v) : Math.round(v * 10) / 10) + '%'; };
  var poss = function (n) { return n + (/s$/.test(n) ? '\u2019' : '\u2019s'); };
  var the = function (iso, n) { return S().the(iso, n); }, one = function (s) { return S().one(s); };
  var sec = function (h, body) { return '<section class="fcr-s"><h4 class="frv-h">' + h + '</h4>' + body + '</section>'; };
  var go = function (r, label) { return '<button type="button" class="fsr-go fsc-in" data-satq="' + esc(r.id) + '">' + esc(label || where(r)) + '</button>'; };
  var stage = function (r) { return cap(S().stageWord(r)) + (r.next_harvest ? r.next_harvest === 'all year' ? ', harvested all year' : (r.stage === 'harvest' ? ', ' : ', harvest ') + r.next_harvest : ''); };
  /* The other regions of a crop, worst first, with their level where they have one. */
  function also(rs) { return rs.map(function (r) { return go(r) + (FLAG[r.level] ? ' (' + esc(word(r.level)) + ')' : ''); }).join(', '); }

  /* 27 Dec 2026 (owner: "improve design of these side panels"): a flagged crop is a name, what is wrong and its harvest. Every reading stays in the
     fold with all crops, and one tap away in the region report. */
  function row(x) {
    var rs = S().regs(x), r = rs[0]; if (!r) return '';
    var fl = FLAG[r.level], T = fl && window.FSEvidence ? FSEvidence.say(Object.assign({}, r, { reason: E().noChance(r.reason) })) : null, more = rs.slice(1).filter(function (y) { return FLAG[y.level]; }).length;
    return '<li><button type="button" class="fcr-row" data-satq="' + esc(r.id) + '"><span class="fcr-h">' + (fl ? E().icon(r.level, 13) : '') + '<b>' + esc(cap(name(x))) + '</b><span>' + esc(where(r)) + (more ? ' and ' + more + ' more' : '') + '</span>' + (fl ? '<em>' + esc(word(r.level)) + '</em>' : '') + '</span>' +
      '<span class="fcr-c">' + (T && T.head ? esc(T.head.replace(/\.?$/, '.')) + ' ' : '') + '<i>' + esc(stage(r)) + '.</i></span></button></li>';
  }
  function rowsHtml(list, n) {
    return '<ul class="fcr-l">' + list.slice(0, n).map(row).join('') + '</ul>' + (list.length > n ? '<details class="fsr-fold"><summary>' + (list.length - n) + ' more</summary><ul class="fcr-l">' + list.slice(n).map(row).join('') + '</ul></details>' : '');
  }

  /* The opening. Flagged: the worst region's own block. Else one sentence and the crops that are growing. */
  function opening(iso, cn, rows) {
    var fl = rows.filter(function (x) { return FLAG[(S().regs(x)[0] || x).level]; }), n = rows.length;
    if (!n) return '<p class="frv-ans">No growing area in ' + esc(the(iso, cn)) + ' is covered.</p><p class="frv-when">So this report cannot say how its crops are doing.</p>';
    if (fl.length) {
      var x = fl[0], rs = S().regs(x), r = rs[0], label = cap(name(x)) + ' in ';
      var after = (r.share_of_national != null ? esc(cap(where(r))) + ' has <b>' + pct(r.share_of_national) + '</b> of the national ' + esc(one(name(x))) + ' area.' : '') + (x.level !== r.level ? ' ' + esc(cap(name(x))) + ' in the whole country is at ' + esc(word(x.level)) + '.' : '');
      var top = FSRegionView.lead(r, { name: esc(label) + go(r), after: after }) || '<div class="frv-top">' + FSRegionView.chip(r.level) + '<span>as of ' + esc(day(r.as_of)) + '</span></div><p class="frv-ans">' + esc(label) + go(r) + '.</p><p class="frv-when">' + esc(S().implication(r).text) + ' ' + after + '</p>';
      return top + (FSCrop.outsideHtml ? FSCrop.outsideHtml(iso) : '') + (rs.length > 1 ? '<p class="frv-w fcr-else">' + esc(cap(name(x))) + ' elsewhere: ' + also(rs.slice(1)) + '.</p>' : '') +
        (n > 1 ? sec(fl.length > 1 ? 'Other flagged crops' : 'Other crops', '<p class="fcr-n">' + (fl.length > 1 ? 'With ' + esc(name(x)) + ', ' + fl.length + ' of the ' + n + ' crops checked are flagged.' : 'None of the ' + (n - 1 > 1 ? n - 1 + ' other crops' : 'others') + ' checked is flagged.') + '</p>' + (fl.length > 1 ? rowsHtml(fl.slice(1), 3) : '')) : '');
    }
    /* A harvest that went badly is told where nothing is flagged now: the level it stood at when the harvest began (region.result). */
    var ended = ['alert', 'warning'].map(function (lv) { var L = rows.filter(function (x) { return x.state === 'season_result' && x.result === lv; }); return L.length ? 'ended at ' + word(lv) + ': ' + L.map(name).join(', ') : ''; }).filter(Boolean);
    var on = rows.filter(function (x) { return !S().offSeason(x); }), as = rows.map(function (x) { return x.as_of || ''; }).sort().pop();
    return '<div class="frv-top">' + FSRegionView.chip('none') + '<span>as of ' + esc(day(as)) + '</span></div><p class="frv-ans">' + (n > 1 ? 'None of the ' + n + ' crops checked is flagged.' : esc(cap(name(rows[0]))) + ', the one crop checked, is not flagged.') + '</p>' +
      (ended.length ? '<p class="frv-when">The last season ' + esc(ended.join('; ')) + '. That is our estimate; official yields come later.</p>' : '') + (FSCrop.outsideHtml ? FSCrop.outsideHtml(iso) : '') +
      (on.length ? sec('In the field now', rowsHtml(on, 3)) : '<p class="frv-when">' + esc(S().restWords(rows)) + '.</p>' + S().strips(rows, 6));
  }

  /* What a smaller harvest would mean, in two sentences. Suppliers, buyers and prices are on the country page. */
  function supply(iso, cn, c, rows) {
    var x = rows.filter(function (y) { return FLAG[(S().regs(y)[0] || y).level]; })[0], L = S().staples(iso, c), C = cap(the(iso, cn));
    var t = L.list.length ? (L.bloc ? 'The EU as a whole' : C) + ' buys ' + L.list.map(function (y) { return (y.pct >= 100 ? 'all' : y.pct + '%') + ' of its ' + y.crop; }).join(', ').replace(/, ([^,]*)$/, ' and $1') + ' abroad' + (L.year ? ' (USDA, ' + L.year + ')' : ' (USDA)') + '.' : L.low ? C + ' buys under 10% of its wheat, rice and maize abroad (USDA).' : '';
    return x || t ? sec('What it means for food supply', '<p class="fcr-n is-l">' + esc([x ? S().shortCrop(iso, x) : '', t].filter(Boolean).join(' ')) + '</p>') : '';
  }

  /* Every reading of every crop in words: the fold behind the rows. */
  function numbers(rows) {
    return '<ul class="fcr-all">' + rows.map(function (x) {
      var rs = S().regs(x), r = rs[0]; if (!r) return '';
      var s = r.signals || {}, v = s.vhi || {}, n = s.rain || {}, p = s.price || {}, L = [stage(r)];
      if (v.basis === 'observed' && v.value != null) L.push('Plant health ' + r0(v.value) + ' of 100' + (v.normal != null ? ', normal ' + r0(v.normal) : '') + (v.trend_4w != null ? ', ' + (r0(v.trend_4w) ? (v.trend_4w > 0 ? 'up ' : 'down ') + Math.abs(r0(v.trend_4w)) : 'no change') + ' in 4 weeks' : '') + (v.basis_scope === 'national' ? ' (national average)' : ''));
      if (n.basis === 'observed' && n.mm_30d != null) L.push('Rain in 30 days ' + r0(n.mm_30d) + ' mm' + (n.normal_mm_30d != null ? ', normal ' + r0(n.normal_mm_30d) : '') + (n.dry_season ? ', dry season' : n.spi_30d != null ? ', ' + n.label + ' (index ' + (n.spi_30d > 0 ? '+' : '') + n.spi_30d.toFixed(1).replace('-0.0', '0.0') + ')' : ''));
      if (n.basis === 'observed' && n.window && n.window !== 'last 30 days' && n.pct_of_normal != null) L.push('Rain ' + n.window + ' ' + r0(n.pct_of_normal) + '% of normal' + (n.mm != null && n.normal_mm != null ? ' (' + r0(n.mm) + ' of ' + r0(n.normal_mm) + ' mm)' : ''));
      if (p.change_pct != null) L.push('Local price ' + (p.change_pct > 0 ? '+' : '') + p.change_pct.toFixed(1) + '% in a year' + (p.real_change_pct != null ? ', ' + (p.real_change_pct > 0 ? '+' : '') + p.real_change_pct.toFixed(1) + '% after inflation' : '') + (p.series ? ' (' + p.series + ', ' + day(p.as_of) + ')' : ' (' + day(p.as_of) + ')'));
      return '<li><p class="fcr-h"><b>' + FSCrop.cropLink(x.crop, cap(name(x))) + '</b><span>' + go(r) + '</span>' + (FLAG[r.level] ? '<em>' + E().icon(r.level, 13) + esc(word(r.level)) + '</em>' : '') + '</p>' + S().strip(r.season_strip) + '<p class="fcr-f">' + L.concat(L.length > 1 ? [] : ['No reading']).map(esc).join('. ') + '.</p>' + (rs.length > 1 ? '<p class="fcr-also">Also ' + also(rs.slice(1)) + '</p>' : '') + '</li>';
    }).join('') + '</ul><p class="frv-meta">Bar = the year from January to December, line = today. ' + (E().calKey ? E().calKey() : '') + '</p>';
  }
  function method(rows, ctx, L) {
    var a = { vhi: '', rain: '', price: '' };
    rows.forEach(function (x) { S().regs(x).forEach(function (r) { Object.keys(a).forEach(function (k) { var y = (r.signals || {})[k]; if (y && y.as_of && y.as_of > a[k]) a[k] = y.as_of; }); }); });
    var P = function (t) { return '<p class="fsc-nm">' + t + '</p>'; };
    return (rows.length ? P('Level: FoodShield rules over the readings and, where it is tested, the chance of a poor harvest. The page shows a crop at the level of its worst region.') +
      P('Plant health is the Vegetation Health Index (VHI) of NOAA STAR over cropland, observed, week to ' + esc(day(a.vhi)) + '. Rain is CHIRPS, observed, to ' + esc(day(a.rain)) + '; its index is the 30-day SPI, where -1 or lower is dry and +1 or higher is wet.' + (a.price ? ' Price is the FAO FPMA staple median, ' + esc(day(a.price)) + '; it never sets a level.' : '')) + S().gaps(rows, ctx) : '') + (L.pts != null ? P('Risk score: ' + L.html) : '');
  }
  function html(iso, ctx) {
    if (!S() || !S().ok() || !window.FSRegionView || !E()) return null;
    var c = typeof byISO === 'function' ? byISO(iso) : null, rows = S().rows(iso), cn = ctx.cname;
    return { top: opening(iso, cn, rows) + supply(iso, cn, c, rows), numbers: rows.length ? numbers(rows) : '', n: rows.length, method: method(rows, ctx, S().score(iso, c)) };
  }
  window.FSCountryReport = { html: html };
  if (typeof document === 'undefined' || !document.head) return;
  var st = document.createElement('style'); st.id = 'fs-country-report-styles';
  st.textContent = '.fcr-s{margin-top:28px;}.fcr-s .frv-h{margin:0 0 6px;}#sat-report .fcr-else{margin-top:14px;}.frv-top .is-none i{background:#8a887e;}#sat-report .fcr-n{margin:0;font-size:14px;line-height:1.45;color:var(--t2);}#sat-report .fcr-n b{font-weight:600;color:var(--t1);}#sat-report .fcr-n.is-l{color:var(--t1);}#sat-report .fcr-n~.fcr-n{margin-top:16px;}' +
    '.fcr-l{list-style:none;margin:4px 0 0;padding:0;}.fcr-l>li{padding:4px 0 10px;border-top:1px solid var(--b1);}.fcr-l>li:first-child{border-top:0;}' +
    '.fcr-row{display:block;width:100%;margin:0;padding:8px 0 0;border:0;background:none;color:var(--t1);font:400 12px/1.4 Geist,sans-serif;text-align:left;cursor:pointer;}.fcr-row>span{display:block;}' +
    '#sat-report .fcr-h{display:flex;align-items:baseline;gap:8px;margin:0;font-size:12px;color:var(--t2);}.fcr-h b{flex:none;font-size:14px;font-weight:600;color:var(--t1);}.fcr-h>span{min-width:0;}.fcr-h em{display:inline-flex;align-items:center;gap:5px;margin-left:auto;font-style:normal;white-space:nowrap;color:var(--t1);}.fcr-row:hover .fcr-h b{text-decoration:underline;text-underline-offset:3px;}' +
    '#sat-report .fcr-c{margin-top:3px;font-size:13px;line-height:1.45;color:var(--t1);}.fcr-c i{font-style:normal;color:var(--t2);}.fcr-h svg{flex:none;align-self:center;}#sat-report .fcr-f{color:var(--t2);}' +
    '#sat-report .fcr-also{margin:4px 0 0;font-size:12px;line-height:1.5;color:var(--t2);}' +
    '.fcr-all{list-style:none;margin:0;padding:0;}.fcr-all li{padding:10px 0;border-top:1px solid var(--b1);}.fcr-all li:first-child{border-top:0;}.fcr-all .fsc-strip{margin-top:6px;}#sat-report .fcr-all .fcr-f{margin:7px 0 0;font-size:12px;line-height:1.45;}.fcr-all a{color:inherit;}';
  document.head.appendChild(st);
})();
