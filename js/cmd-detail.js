/* FoodShield - Commodities tab, the page of one commodity (window.CmdDetail). Loaded by js/cmd-page.js on first open.
   One question per section, in the order a trader works through them:
     header   is supply at risk: the answer beside the production map with its flagged fields; world exports as one bar, a segment per
              seller with its flagged part and its next harvest; then the price and the stocks, each with its own history;
     Where    every flagged place under its country: level, cause, stage, next harvest; the largest producers and the season of the sellers;
     Stocks   production and stocks-to-use by season (USDA), this season's balance;
     Price    against the same month in earlier years (js/cmd-chart.js), and what pushes it;
     Trade    who sells, with the flagged part of each share, and who buys from flagged countries;
     Rules and shipping, What hurts it, News, Sources and method: js/cmd-risk.js.
   A section without data for this commodity says so in one line. Every figure is read from a file under data/; the only sums made here
   are shares added over countries (tests/test_commodity_page.cjs). */
(function () {
  'use strict';
  var K = window.CmdKit; if (!K) return;
  var esc = K.esc, pct = K.pct, mon = K.mon, day = K.day, clink = K.clink, S = K.S, cleanPlace = K.cleanPlace, list = K.names;
  var LVS = ['alert', 'warning', 'monitor', 'watch'], RANK = K.LV_ORD;
  var word = function (l) { return (window.FSCrop && FSCrop.word[l]) || l; };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var share = function (v) { return v == null ? 'not on file' : v >= 1 ? Math.round(v) + '%' : 'under 1%'; };
  var provNote = function (h) { return '<p class="cp-prov">' + h + '</p>'; };
  var many = function (n, one, more) { return n + ' ' + (n === 1 ? one : more); };

  function singles(r) {
    var mx = r.mx; if (!mx) return [];
    var big = {}; (mx.flows || []).forEach(function (f) { if (!big[f.to] || f.share_of_importer_pct > big[f.to].share_of_importer_pct) big[f.to] = f; });
    return Object.keys(big).map(function (k) { return big[k]; }).filter(function (f) { return f.share_of_importer_pct >= 50 && f.t >= 0.002 * mx.world_t; }).sort(function (a, b) { return b.t - a.t; });
  }
  /* Share of an importer's imports whose partners are known. The shared helper (js/fs-trade.js, also used by the country
     panel) wins, so both pages agree; the PSD ratio is the fallback when it is not loaded. */
  function coverage(iso, dk, t) {
    if (window.FSTrade && FSTrade.row) try {
      var R = FSTrade.row(iso, dk, 'import'), v = R && R.cov;
      if (typeof v === 'number' && isFinite(v)) return v > 1.5 ? v / 100 : v;
    } catch (e) {}
    var pT = typeof psdImportsT === 'function' ? psdImportsT(iso, dk) : null;
    return pT && t ? Math.min(1, t / pT) : null;
  }

  /* ---------- Where it grows: production by country ----------
     Grains and soybeans: USDA PSD production (LIVE.psd), the latest marketing year, stale rows dropped; the EU27 is one PSD
     row, so its members are hatched, never given a share. Everything else: the curated balances in commodity_flows.json
     (each row has its own source; "modeled" rows are drawn lighter and dashed), over that file's world total. */
  var PSDK = { wheat: 'wheat', maize: 'corn', rice: 'rice', soybeans: 'soybeans', barley: 'barley', sorghum: 'sorghum', millet: 'millet' };
  var SRC = function (s) { s = String(s || ''); return /^usdaPSD/.test(s) ? 'USDA PSD' : /^usda/.test(s) ? 'USDA FAS' : /^fao|faostat/i.test(s) ? 'FAOSTAT' : /^wits$/.test(s) ? 'WITS' : s.split(/[;+]/)[0].toUpperCase(); };
  function production(m, skipPsd) {
    var k = skipPsd ? null : PSDK[m.dataKey], P = typeof LIVE !== 'undefined' && LIVE ? LIVE.psd : null;
    if (k) {
      if (!P) return { pending: true };
      var yr = 0; Object.keys(P).forEach(function (i) { var x = P[i] && P[i][k]; if (x && x.production_kt > 0 && x._year_production_kt > yr) yr = x._year_production_kt; });
      var rows = [], tot = 0;
      Object.keys(P).forEach(function (i) { var x = P[i] && P[i][k]; if (x && x.production_kt > 0 && x._year_production_kt === yr && x.quality_flag !== 'stale') { rows.push({ iso: i, kt: x.production_kt }); tot += x.production_kt; } });
      if (rows.length && tot) {
        rows.forEach(function (x) { x.share = 100 * x.kt / tot; });
        return { rows: rows.sort(function (a, b) { return b.kt - a.kt; }), year: yr + '/' + String(yr + 1).slice(2), src: 'USDA PSD estimates', psd: true,
          note: 'Production map: USDA PSD ' + yr + '/' + String(yr + 1).slice(2) + ' country rows (USDA estimates), each as a share of their sum; the EU27 is one PSD row, so its member states are hatched.' };
      }
    }
    var cf = typeof _beefData === 'function' ? (_beefData() || {})[m.dataKey] : null, b = cf && cf.balances, g = cf && cf.global;
    var wt = g && Array.isArray(g.production) ? g.production[g.production.length - 1] : null;
    if (!b || !wt) return null;
    var out = Object.keys(b).map(function (i) { var x = b[i]; return /^[A-Z]{3}$/.test(i) && x && x.prod > 0 ? { iso: i, kt: x.prod, mod: x.flag === 'modeled', src: SRC(x.src), yr: x.year ? String(x.year) : '' } : null; }).filter(Boolean).sort(function (a, c) { return c.kt - a.kt; });
    if (!out.length) return null;
    /* 2026-12-21 review: the country rows (USDA, national sources, several years) can add up to more than the FAOSTAT world
       total (tree nuts 134%), so a share is of the larger of the two and the caption says which. */
    var sum = out.reduce(function (a, x) { return a + x.kt; }, 0), over = sum > wt, den = Math.max(wt, sum);
    out.forEach(function (x) { x.share = 100 * x.kt / den; });
    var srcs = [], yrs = []; out.forEach(function (x) { if (srcs.indexOf(x.src) < 0) srcs.push(x.src); if (x.yr && yrs.indexOf(x.yr) < 0) yrs.push(x.yr); });
    yrs.sort(); var yrTxt = yrs.length ? ' (' + (yrs.length > 1 ? yrs.slice(0, -1).join(', ') + ' or ' + yrs[yrs.length - 1] : yrs[0]) + ')' : '';
    var wy = g.years[g.years.length - 1];
    return { rows: out, year: yrs.length ? yrTxt.slice(2, -1) : String(wy), src: SRC(g.src) + (srcs.some(function (x) { return x !== SRC(g.src); }) ? ' and national sources' : ''), over: over, partial: true, mod: out.some(function (x) { return x.mod; }),
      note: 'Production map: country rows from ' + list(srcs.slice(0, 5)) + yrTxt + (over
        ? '. They add up to more than the ' + SRC(g.src) + ' world total for ' + wy + ' (' + (Math.round(sum) * 1000).toLocaleString('en-GB') + ' MT against ' + (Math.round(wt) * 1000).toLocaleString('en-GB') + ' MT: different years and definitions), so each share is of their sum'
        : '; shares of the ' + SRC(g.src) + ' world total, ' + wy) + '. Countries missing from these rows are blank, not zero; rows the file marks modelled are drawn lighter and dashed.' };
  }

  /* ---------- figures shared by the header and the trade tables ---------- */
  /* The level of a country for this commodity: its worst region over the crops the page holds. */
  function levelOf(r, iso) {
    if (!r.sup) return null;
    var up = r.sup.rows.filter(function (x) { return x.iso === iso; })[0]; if (up) return up.level;   // rows are sorted worst first
    var c = FSCrop.country(iso).filter(function (x) { return r.sup.crops.indexOf(x.crop) >= 0; });
    return !c.length ? null : c.some(function (x) { return x.level === 'none'; }) ? 'none' : 'no_data';
  }
  function harvestOf(r, iso) {
    var c = r.sup ? FSCrop.country(iso).filter(function (x) { return r.sup.crops.indexOf(x.crop) >= 0 && x.next_harvest; }) : [];
    return c.length ? K.harvest(c[0].next_harvest) : '';
  }
  /* Exporters, largest first, each with the part of world exports that stands in flagged fields, by level. */
  function exporters(r) {
    var mx = r.mx, out = ((mx && mx.top_exporters) || []).map(function (e) { return { iso: e.iso, t: e.t, share: e.share_pct }; });
    var flag = r.sup && window.FSEffect ? r.sup.rows : [];
    flag.forEach(function (x) { var e = (x.effect || {}).exports; if (mx && e && e.matrix_t && !out.some(function (y) { return y.iso === x.iso; })) out.push({ iso: x.iso, t: e.matrix_t, share: 100 * e.matrix_t / mx.world_t }); });
    out.forEach(function (o) {
      o.by = { alert: 0, warning: 0, monitor: 0, watch: 0 }; o.level = levelOf(r, o.iso);
      flag.forEach(function (x) { if (x.iso !== o.iso) return; var b = FSEffect.stakeBy(x), w = ((x.effect || {}).exports || {}).world_pct;
        /* The bar is the matrix year; the row may carry USDA's season. The flagged part is taken as a part of the bar. */
        LVS.forEach(function (l) { o.by[l] += w ? b[l] * o.share / w : 0; }); });
      o.flagged = o.by.alert + o.by.warning + o.by.monitor + o.by.watch;
    });
    return out.sort(function (a, b) { return b.share - a.share; });
  }
  /* What each importer buys from countries with a flagged crop. Shares are of the importer's own imports, over the flows on file. */
  function buyers(r) {
    var bad = {}, by = {}; if (!r.mx || !r.sup) return [];
    r.sup.rows.forEach(function (x) { if (x.level !== 'watch') bad[x.iso] = 1; });   /* a Watch alone is no reason to look for another seller */
    (r.mx.flows || []).forEach(function (f) {
      if (!bad[f.from]) return;
      var b = by[f.to] = by[f.to] || { iso: f.to, t: 0, share: 0, from: [] };
      b.t += f.t; b.share += f.share_of_importer_pct; b.from.push({ iso: f.from, share: f.share_of_importer_pct });
    });
    return Object.keys(by).map(function (k) { by[k].from.sort(function (a, b) { return b.share - a.share; }); return by[k]; }).filter(function (b) { return b.share >= 5; }).sort(function (a, b) { return b.t - a.t; });
  }
  /* The part of world exports in flagged fields. The parts are rounded so that they add up to the rounded total. */
  function atRisk(r, X) {
    var by = { alert: 0, warning: 0, monitor: 0, watch: 0 }; X.forEach(function (o) { LVS.forEach(function (l) { by[l] += o.by[l]; }); });
    var LV2 = ['alert', 'warning', 'monitor'], sum = by.alert + by.warning + by.monitor, total = Math.round(sum), big = LV2.slice().sort(function (a, b) { return by[b] - by[a]; })[0], show = {}, rest = total;
    LV2.forEach(function (l) { if (l !== big) { show[l] = Math.round(by[l]); rest -= show[l]; } }); show[big] = rest; show.watch = Math.round(by.watch);
    return { by: by, show: show, sum: sum, total: total };
  }
  var bal = function (r) { var B = K.briefs(), k = K.BRIEF[r.m.dataKey], c = k && B && B.crops && B.crops[k]; return (c && c.balance) || null; };
  var brief = function (r) { var B = K.briefs(), k = K.BRIEF[r.m.dataKey]; return (k && B && B.crops && B.crops[k]) || null; };

  /* Crops without a market brief (millet, barley, sorghum): the sum of the USDA PSD country rows of the latest season. */
  function psdBalance(r) {
    var k = PSDK[r.m.dataKey], P = k && !K.BRIEF[r.m.dataKey] && typeof LIVE !== 'undefined' && LIVE.psd, yr = 0; if (!P) return null;
    var L = Object.keys(P).map(function (i) { return P[i][k]; }).filter(Boolean); L.forEach(function (x) { if (x._year_production_kt > yr) yr = x._year_production_kt; });
    L = L.filter(function (x) { return x._year_production_kt === yr && x.quality_flag !== 'stale'; });
    var sum = function (f) { return L.reduce(function (a, x) { return a + (x[f] || 0); }, 0); }, use = sum('consumption_kt'), st = sum('stocks_kt');
    return use ? { marketing_year: yr + '/' + String(yr + 1).slice(2), production: sum('production_kt'), consumption: use, ending_stocks: st, exports: sum('exports_kt'), only: true, stocks_to_use_pct: 100 * st / use } : null;
  }

  /* ---------- header: is supply at risk ---------- */
  var RAW = { soyoil: 'soybeans', coconutoil: 'coconuts' };   /* the tracked crop an oil is pressed from */
  function offSeason(regs) {
    var k = (regs || []).filter(function (x) { return x.state; }).length, all = (regs || []).length;
    return !k ? '' : k === all ? ' None has a crop growing now.' : ' ' + (all - k) + (all - k === 1 ? ' has' : ' have') + ' a crop growing now.';
  }
  function answer(r, A) {
    var n = K.lower(r.m), sp = r.sup;
    if (r.supWait) return r.supWait === 'failed' ? 'The crop monitor did not load in this session, so this page cannot say whether supply is at risk.' : 'Loading the crop monitor.';
    if (!sp) return r.m.cat === 'INPUT' ? esc(K.title(r.m)) + ' is a farm input, so there is no crop to watch. This page covers its price, sellers and buyers.' : RAW[r.m.dataKey] ? esc(K.title(r.m)) + ' comes from ' + FSCrop.cropLink(RAW[r.m.dataKey], RAW[r.m.dataKey]) + ': that page shows which fields are under stress. This page covers ' + (r.p ? 'its price, sellers and buyers.' : 'who sells it and who buys it.') : 'FoodShield does not track fields for ' + esc(n) + '. This page covers ' + (r.p ? 'its price, sellers and buyers.' : 'who sells it and who buys it.');
    if (!sp.rows.length) return 'No field with ' + esc(n) + ' is flagged today: ' + many(sp.areas, 'growing region', 'growing regions') + ' checked, as of ' + esc(day(K.csAsOf())) + '.' + offSeason(sp.regs);
    var c = K.isos(sp.rows), names = function (L) { return list(L.map(word)).replace(/ and /, ' or '); };
    if (r.m.dataKey === 'pulses') return 'Beans, peas, chickpeas, lentils or cowpeas are flagged in ' + many(c.length, 'country', 'countries') + '. Trade is on file for all pulses together, so the share of exports at risk is not known.';
    /* Fields without a published share are named, never counted as nothing. */
    var gap = function (k) { return sp.rows.filter(function (x) { return FSEffect.unsized(x) === k; }); }, hi = gap('hi'), wt = gap('watch');
    var ships = function (L) { return list(L.map(function (x) { return clink(x.iso) + ' (' + Math.round(x.effect.exports.world_pct) + '% of world exports)'; })); };
    var open = hi.length ? ' ' + ships(hi) + (hi.length > 1 ? ' have' : ' has') + ' flagged fields, but no published figure says how much of the crop grows there.' : wt.length ? ' For the fields on Watch in ' + ships(wt) + ', that share is not published.' : '';
    if (A.sum < 1 && hi.length) return 'How much world trade is at risk is not known.' + open;
    if (A.sum < 1) return 'Little of world trade is at risk: under 1% of world exports grows in fields at Monitor or higher.' + (A.show.watch >= 1 ? ' Another ' + A.show.watch + '% is on Watch, an early reading that on its own has not meant a poor harvest.' : '') + open;
    /* The largest part leads; a level that covers under 1% of exports comes second, with that share. */
    var on = ['alert', 'warning', 'monitor'].filter(function (l) { return A.show[l] >= 1; }).sort(function (a, b) { return A.show[b] - A.show[a]; }), few = ['alert', 'warning', 'monitor'].filter(function (l) { return on.indexOf(l) < 0 && sp.rows.some(function (x) { return x.level === l; }); });
    return 'Fields behind <b>' + A.total + '%</b> of world ' + esc(K.adj(r.m)) + ' exports are under stress' + (on.length > 1 ? ': ' + list(on.map(function (l) { return A.show[l] + '% at ' + word(l); })) : (few.length ? ', almost all at ' : ', all at ') + word(on[0])) + '.'
      + (A.show.watch >= 1 ? ' Another ' + A.show.watch + '% is on Watch.' : '') + (few.length ? ' Under 1% is at ' + names(few) + '.' : '') + open;
  }
  /* The highest level never stands without its place: one small country can hold it. */
  function level(r, A) {
    var sp = r.sup; if (!sp || !sp.worst) return '';
    var main = K.mainLevel(A.by, sp.worst);
    return main === sp.worst ? at(sp, main, '') : at(sp, sp.worst, 'Highest level:') + at(sp, main, 'Mostly');
  }
  function at(sp, l, lead) {
    /* A country stands under every level part of its fields is at, the one with most exports at that level first. */
    var by = function (x) { return FSEffect.stakeBy(x)[l] || 0; }, c = K.isos(sp.rows.filter(function (x) { return x.level === l || by(x) > 0; }).sort(function (a, b) { return by(b) - by(a); }));
    return '<span class="cx-lv">' + (lead ? '<span>' + lead + '</span> ' : '') + K.lv(l) + '<span>in ' + (c.length > 3 ? c.slice(0, 2).map(function (i) { return clink(i); }).join(', ') + ' and ' + (c.length - 2) + ' more' : list(c.map(function (i) { return clink(i); }))) + '</span></span>';
  }
  var unread = function (o) { return o.level == null || o.level === 'no_data'; };
  /* World exports as one bar: a segment per exporter, the flagged part filled from the left in its level colours. */
  function bar(r, X, A) {
    if (!X.length) return '';
    var W = S.w || 1200, min = W < 640 ? 14 : 4.5, fits = function (o) { return o.share >= min && o.share * W / 100 >= Math.max.apply(null, K.cname(o.iso).split(' ').map(function (w) { return w.length; })) * 7.4 + 6; };
    var big = X.filter(fits).slice(0, 9), small = X.filter(function (o) { return big.indexOf(o) < 0; });
    var known = r.sup && r.m.dataKey !== 'pulses';
    /* On a phone no seller may be wide enough for its name: then the largest are named in a line. */
    if (big.length < 2 && X.length > 2) return '<p class="cp-quiet">Largest sellers in ' + r.mx.year + ': ' + X.slice(0, 5).map(function (o) { return (RANK[o.level] != null ? FSEffect.icon(o.level, 12) + '<span class="sr-only">' + esc(word(o.level)) + ' </span>' : '') + clink(o.iso) + ' <b>' + Math.round(o.share) + '%</b>'; }).join(', ') + ' of world exports.</p>';
    var used = big.reduce(function (a, o) { return a + o.share; }, 0), oth = { share: Math.max(0, 100 - used), by: { alert: 0, warning: 0, monitor: 0, watch: 0 }, flagged: 0 };
    small.forEach(function (o) { LVS.forEach(function (l) { oth.by[l] += o.by[l]; }); oth.flagged += o.flagged; });
    /* What nobody reads is hatched: a seller without tracked fields, and in "Others" the sellers the file does not name. */
    oth.dark = Math.max(0, oth.share - small.reduce(function (a, o) { return a + (unread(o) ? 0 : o.share); }, 0)); big.forEach(function (o) { o.dark = unread(o) ? o.share : 0; });
    var hatch = known && (oth.dark >= 0.5 || big.some(function (o) { return o.dark; })), fill = function (o) { return LVS.map(function (l) { return o.by[l] > 0.05 ? '<i style="width:' + (100 * o.by[l] / o.share).toFixed(2) + '%;background:' + FSCrop.colour[l] + '"></i>' : ''; }).join('') + (known && o.dark > 0.05 ? '<i class="is-u" style="width:' + (100 * o.dark / o.share).toFixed(1) + '%"></i>' : ''); };
    var un = function (o) { return known && o.iso ? (r.sup.rows.filter(function (x) { return x.iso === o.iso; }).map(FSEffect.unsized).filter(Boolean).sort()[0] || '') : ''; };
    var note = function (o) { return !known ? '' : o.flagged < 0.5 && un(o) ? (un(o) === 'hi' ? 'flagged' : 'on Watch') + ', part not known' : o.flagged >= 0.5 ? Math.round(100 * o.flagged / o.share) + '% flagged' : o.iso && o.level == null ? 'not tracked' : o.iso && o.level === 'no_data' ? 'no reading' : o.flagged > 0.05 ? 'under ' + Math.ceil(100 * o.flagged / o.share) + '% flagged' : 'no flag'; };
    var seg = function (o, nm) { return '<li style="flex:' + o.share.toFixed(2) + ' 1 0"><span class="cx-n">' + nm + ' <b>' + Math.round(o.share) + '%</b></span><span class="cx-b">' + fill(o) + '</span><small>' + note(o) + (o.iso && o.level != null && harvestOf(r, o.iso) && o.share * W / 100 > 136 ? '<br>harvest ' + esc(harvestOf(r, o.iso).replace(/^All/, 'all')) : '') + '</small></li>'; };
    if (oth.share < 0.5) oth = null;
    var key = known && A.total >= 1 ? LVS.filter(function (l) { return A.by[l] > 0.05; }).map(function (l) { return '<span><i style="background:' + FSCrop.colour[l] + '"></i>' + word(l) + '</span>'; }).join('') + '<span><i class="is-0"></i>Not flagged</span>' + (hatch ? '<span><i class="is-u"></i>Not tracked</span>' : '') : '';
    return '<figure class="cx-exp"><figcaption>Who ships the world\'s ' + esc(K.lower(r.m)) + ' (share of exports, ' + r.mx.year + ')' + (key ? ' and how much grows in flagged fields' : '') + key + '</figcaption><ol>' + big.map(function (o) { return seg(o, clink(o.iso)); }).join('') + (oth ? seg(oth, 'Others') : '') + '</ol></figure>';
  }
  function meaning(r, X, B, A) {
    var L = [], sp = r.sup, F = sp ? sp.rows.slice().sort(function (a, b) { return (A.sum >= 1 ? FSEffect.stake(b) - FSEffect.stake(a) : 0) || FSEffect.stakeAll(b) - FSEffect.stakeAll(a) || RANK[a.level] - RANK[b.level]; }) : [], add = function (k, t) { L.push('<div><dt>' + k + '</dt><dd>' + t + '</dd></div>'); };
    if (F.length) {
      var x = F[0], e = x.effect || {}, h = e.harvest, p = e.record, t = e.timing || {}, c = clink(x.iso);
      if (h && h.linked && h.fits !== 'no') add('Past weak seasons', 'The ' + h.low_n + ' past seasons with the weakest fields in ' + c + ' ended ' + Math.abs(Math.round(h.mean_pct)) + '% ' + (h.mean_pct < 0 ? 'below' : 'above') + ' trend on average, ' + h.below + ' of them below it. ' + (e.season ? cap(K.seasonNote(e)) : 'It is ' + K.seasonNote(e)) + '.');
      else if (p && p.mean_pct != null && p.harmful) add('Past weak seasons', 'No estimate for this season. In the past, after a ' + esc(p.side) + ' ' + esc(p.stage_label || p.stage) + ', national harvests ended ' + Math.abs(p.mean_pct).toFixed(p.mean_pct > -1 ? 1 : 0) + '% below trend on average (' + p.cases + ' seasons in ' + p.countries + ' countries).');
      else add('Loss estimate', h && h.fits === 'no' ? 'None: rain this late in ' + c + ' costs quality, not volume.' : !h ? 'None: weak fields are not tested against harvests in ' + c + '.' : 'None: weak fields have no proven link to harvests in ' + c + '.');
      var on = sp.regs.some(function (g) { return g.perennial && (x.regions || []).indexOf(g.id) >= 0 && strip(g)[new Date().getUTCMonth()] === 'h'; }) || t.months === 0;
      var now = { planting: 'planting is under way', growing: 'the crop is growing now', 'grain fill': 'the grain is filling now', 'off season': 'the fields are between seasons now' }[t.stage];
      if (t.harvest) add('Next harvest', /^all year$/i.test(t.harvest) ? c + ': all year.' : c + ': ' + esc(t.harvest) + (!on && t.months > 0 ? ', in ' + many(t.months, 'month', 'months') : on ? ', which is on now' : '') + (now && !on ? '; ' + now : '') + '.');
      var free = X.filter(function (o) { return o.level === 'none' && o.share >= 1; }).slice(0, 3);
      if (free.length) add('No flag', free.map(function (o) { var hv = harvestOf(r, o.iso); return clink(o.iso) + ', ' + Math.round(o.share) + '% of exports' + (hv ? ', harvest ' + esc(hv.replace(/^All/, 'all')) : ''); }).join('<br>'));
      if (B[0] && r.m.dataKey !== 'pulses') add('Most exposed', clink(B[0].iso) + ' buys most from countries at Monitor or higher: ' + K.tonnes(B[0].t) + ' in ' + r.mx.year + ', ' + Math.round(Math.min(100, B[0].share)) + '% of its imports.');
    } else if (X.length) {
      add('Sellers', clink(X[0].iso) + ' ships ' + Math.round(X[0].share) + '% of world exports' + (X.length > 2 ? '; the three largest ' + Math.round(X[0].share + X[1].share + X[2].share) + '%' : '') + '.');
      var one = singles(r).filter(function (f) { var it = r.mx.top_importers.find(function (q) { return q.iso === f.to; }), cv = coverage(f.to, r.m.dataKey, it ? it.t : null); return cv == null || cv >= 0.5; })[0];
      if (one) add('Buyers', clink(one.to) + ' gets ' + Math.round(one.share_of_importer_pct) + '% of its imports from ' + clink(one.from) + '.');
    }
    return L.length ? '<dl class="cx-mean">' + L.join('') + '</dl>' : '';
  }
  /* Price and stocks: the figure, what it is measured against, and its own history. Columns: solid = past seasons, dashed = USDA projection. */
  function market(r) {
    var p = r.p, b = bal(r) || psdBalance(r), pc = (brief(r) || {}).price, n = esc(K.lower(r.m)), H = (b && b.history) || [];
    var cell = function (h, big, say, fig, src) { return '<section><div><h3>' + h + '</h3>' + (big ? '<b>' + big + '</b>' : '') + '<p>' + say + '</p>' + (src ? '<small>' + src + '</small>' : '') + '</div>' + (fig || '') + '</section>'; }, P, Q;
    if (p) {
      var v = p.H.slice(-60).map(function (h) { return h.value; });
      P = cell('Price', K.money(p, p.value), (p.chg12 == null ? '' : pct(p.chg12) + ' on the year') + (p.chg1 == null ? '' : ', ' + pct(p.chg1) + ' on the month') + (pc && pc.percentile_10y != null ? '. Higher than in ' + pc.percentile_10y + '% of the last ' + (pc.n_months || 120) + ' months' : '') + '.',
        '<figure>' + K.spark(p) + '<figcaption>5 years: low ' + K.money(p, Math.min.apply(null, v)).replace('/MT', '') + ', high ' + K.money(p, Math.max.apply(null, v)).replace('/MT', '') + '</figcaption></figure>', esc(p.label) + ', World Bank, ' + esc(mon(p.month)));
    } else P = cell('Price', '', r.stopped ? 'No current world price: the World Bank series ended in ' + esc(mon(r.stopped.month)) + '.' : !LIVE.pink_sheet ? 'The World Bank file did not load; reload to retry.' : 'No world benchmark price for ' + n + '.');
    if (b) {
      var avg = b.stocks_to_use_5y_avg_pct, d = b.stocks_to_use_pct - avg, mx = Math.max.apply(null, H.map(function (h) { return h.stocks_to_use_pct; }).concat(avg || 0));
      Q = cell('Stocks', b.stocks_to_use_pct.toFixed(1) + '% of a year\'s use', b.only ? 'No earlier seasons on file to compare with.' : Math.abs(d) < 0.05 ? 'At the five-year average.' : Math.abs(d).toFixed(1) + ' points ' + (d < 0 ? 'below' : 'above') + ' the five-year average of ' + avg.toFixed(1) + '%.',
        H.length > 2 ? '<figure><span class="cx-sb" role="img" aria-label="' + esc(H.map(function (h) { return h.my + ' ' + h.stocks_to_use_pct.toFixed(1) + '%'; }).join(', ')) + '">' + H.map(function (h, i) { return '<i' + (i === H.length - 1 ? ' class="is-p"' : '') + ' style="height:' + (100 * h.stocks_to_use_pct / mx).toFixed(1) + '%"></i>'; }).join('') + '<u style="bottom:' + (100 * avg / mx).toFixed(1) + '%"></u></span><figcaption>' + esc(H[0].my) + ' to ' + esc(H[H.length - 1].my) + ', line = average</figcaption></figure>' : '', esc(b.marketing_year) + ', USDA projection');
    } else if (r.m.cat !== 'INPUT') Q = cell('Stocks', '', K.BRIEF[r.m.dataKey] && S.st.briefs !== 'ok' ? 'The stocks file did not load; reload to retry.' : 'No world stocks figure on file for ' + n + '.');
    if (!p && !b && !r.stopped && LIVE.pink_sheet && r.m.cat !== 'INPUT' && (!K.BRIEF[r.m.dataKey] || S.st.briefs === 'ok')) return '<p class="cp-quiet">No world price and no world stocks are on file for ' + n + '.</p>';
    return '<div class="cx-mkt">' + P + (Q || '') + '</div>';
  }

  /* ---------- Where ---------- */
  /* "30-day rain extremely dry (SPI -2.9)" says little; the same reading in millimetres is on the row. */
  function reading(g) {
    /* The clauses that count towards the level, the one the cause line is built on first. A reading the monitor set aside is left out. */
    var wb = /[A-Z][a-z]{2}(?: \d{4})?(?:-[A-Z][a-z]{2})? \d{4}: rain and soil water fell [^;]+; \d+ mm short is usual/.exec(g.reason || '');
    if (wb && !/No unusual water shortage|^Rain was short/.test(g.reason) && String(g.reason).indexOf(wb[0]) < 120) return wb[0].replace(/; 0 mm short is usual$/, '. Usually there is no shortage').replace(/; (\d+ mm) short is usual$/, '. Usually it is $1') + '.';
    var side = (g.driver || {}).side, all = String((window.FSEffect && FSEffect.noChance ? FSEffect.noChance(g.reason) : g.reason) || '').split(/;\s*/), on = all.filter(function (c) { return !ASIDE.test(c) && Object.keys(SIGN).some(function (k) { return SIGN[k].test(c); }); });
    var past = (g.driver || {}).when === 'earlier', at = function (c) { return (SIGN[side] && !SIGN[side].test(c) ? 4 : 0) + (/^root-zone/i.test(c) ? 2 : 0) + (past && !/in the 30 days to|during /.test(c) ? 1 : 0); };
    on = on.map(function (c, i) { return { c: c, k: at(c), i: i }; }).sort(function (a, b) { return a.k - b.k || a.i - b.i; }).map(function (x) { return x.c; });
    var one = /rests on one signal \(([^)]*)\)/.exec(g.reason || '');
    return (on.length ? on.slice(0, 3) : all.slice(0, 1)).map(function (c) { return cap(clause(g, c)); }).map(function (t) { return t.replace(/\.+$/, ''); }).join('. ') + (one ? '. No other signal confirms it.' : '.');
  }
  var ASIDE = /not scored|no longer counts|does not set|level unchanged|counts? only|soil counts|^El Niño/i;
  var SIGN = { hot: /\bdays? (?:of|at) [^;]*\bC\b|heat-limit/i, cold: /\bnights? of\b/i, flood: /^flood water/i, dry: /\bdr(?:y|ier)\b|^only [\d,]+ mm|below normal since/i, wet: /\bwet(?:ter)?\b/i, veg: /^vegetation stressed|^season greenness ended/i };
  function clause(g, c) {
    var t = cleanPlace(K.dash(c)).replace(/^[^:]*\(\d+(\.\d+)?% of crop area\):\s*/, ''), R = (g.signals || {}).rain || {}, m = /^30-day rain (?:\w+ )?(?:dry|wet)[^(]*\(SPI ([+-]?[\d.]+)\)/.exec(t);
    if (m && R.mm_30d != null && R.normal_mm_30d && Math.abs(R.spi_30d - m[1]) < 0.06) return Math.round(R.mm_30d) + ' mm of rain in 30 days, ' + Math.round(R.normal_mm_30d) + ' mm is normal';
    return t.replace(/ \((?:30-day )?SPI [^)]*\)/, '').replace(/\b(\d+) mm (in 30 days(?: to [A-Z][a-z]{2} \d{4})?) against (\d+)(?: mm)? normal/, '$1 mm $2, $3 mm is normal').replace(/^Root-zone soil (dry|wet) \(.*$/i, 'The soil is $1 at root depth').replace('and the plants are still below normal', 'which still counts because the plants are below normal').replace(/\bVHI under (\d+)/, 'satellite greenness index under $1');
  }
  /* An evergreen crop has no planting season: its strip is one long "growing", and the harvest months on file fill in the rest. */
  function strip(g) {
    var s = String(g.season_strip || ''), h = g.harvest_months || [];
    return /^(.)\1{11}$/.test(s) && h.length ? s.split('').map(function (x, i) { return h.indexOf(i + 1) >= 0 ? 'h' : x; }).join('') : s;
  }
  function stageOf(g) {
    var c = window.FSSatCrops && FSSatCrops.stage, k = strip(g)[new Date().getUTCMonth()], w = g.dormant ? 'winter rest' : g.perennial ? (k === 'h' ? 'growing, harvest on' : 'growing') : g.stage || '';
    return (c && c[k] ? '<i class="cx-st" style="background:' + c[k][1] + '"></i>' : '') + esc(cap(w || '-'));
  }
  function places(r, regs) {
    var by = {}, multi = r.sup.crops.length > 1; regs.forEach(function (g) { if (RANK[g.level] != null) (by[g.iso + '|' + g.crop] = by[g.iso + '|' + g.crop] || []).push(g); });
    var C = r.sup.rows.map(function (x) { var L = (by[x.iso + '|' + x.crop] || []).sort(function (a, b) { return RANK[a.level] - RANK[b.level] || (b.id === x.driver) - (a.id === x.driver) || (b.share_of_national || 0) - (a.share_of_national || 0); }); return { x: x, L: L, stake: FSEffect.stake(x) }; });
    C.sort(function (a, b) { return b.stake - a.stake || RANK[a.x.level] - RANK[b.x.level] || (((b.x.effect || {}).output || {}).world_pct || 0) - (((a.x.effect || {}).output || {}).world_pct || 0); });
    /* The five that matter most to trade, and every country at the worst level when those are few. */
    var worst = C.filter(function (c) { return c.x.level === r.sup.worst; }), ph = S.w < 640, main = C.filter(function (c, i) { return i < (ph ? 3 : 5) || (worst.length <= 3 && c.x.level === r.sup.worst); }), rest = C.filter(function (c) { return main.indexOf(c) < 0; });
    var tr = function (g) {
      return '<tr><th scope="row">' + K.regLink(g) + '</th><td data-l="Level">' + K.lv(g.level) + K.chance([g]) + '</td><td class="cx-why" data-l="Reading">' + esc(reading(g)) + '</td><td data-l="Stage now">' + stageOf(g) + '</td><td data-l="Next harvest">' + (g.next_harvest ? esc(K.harvest(g.next_harvest)) : '<span class="cp-mute">' + (g.perennial ? 'Grows all year' : 'Not on file') + '</span>') + '</td><td class="n" data-l="Of national area">' + (g.share_of_national ? (g.share_of_national < 1 ? 'under 1%' : Math.round(g.share_of_national) + '%') : '-') + '</td></tr>';
    };
    var more = function (c, n) { return c.L.length > n ? '<tr class="cx-m"><td colspan="6">' + many(c.L.length - n, 'more flagged place', 'more flagged places') + ' in ' + esc(K.cname(c.x.iso)) + ': ' + c.L.slice(n).map(K.regLink).join(', ') + '</td></tr>' : ''; };
    var body = function (c, n) {
      var x = c.x, e = x.effect || {}, w = (e.exports || {}).world_pct, h = e.harvest, facts = [];
      if (r.m.dataKey !== 'pulses' && w != null) facts.push(share(w) + ' of world exports');
      if (e.flagged_share_pct) facts.push(e.flagged_share_pct + '% of its crop area flagged');
      if (h && h.linked && h.fits !== 'no') facts.push('past weak seasons ended ' + Math.abs(Math.round(h.mean_pct)) + '% ' + (h.mean_pct < 0 ? 'below' : 'above') + ' trend on average, ' + K.seasonNote(e));
      if (ph) return '<details class="cx-cd"><summary><span><b>' + esc(K.cname(x.iso)) + (multi ? ', ' + esc(String(x.crop_label || x.crop).toLowerCase()) : '') + '</b><small>' + esc(facts.slice(0, 2).join('; ')) + '</small></span>' + K.lv(x.level) + '</summary>' + K.chance(c.L) + (FSEffect.cause(x) ? '<p>' + esc(FSEffect.cause(x)) + (facts[2] ? ' ' + esc(cap(facts[2])) + '.' : '') + '</p>' : '') + '<table class="cx-places"><tbody>' + c.L.slice(0, n).map(tr).join('') + more(c, n) + '</tbody></table></details>';
      return '<tbody><tr class="cx-c"><th colspan="6" scope="rowgroup"><span>' + clink(x.iso) + (multi ? ', ' + esc(String(x.crop_label || x.crop).toLowerCase()) : '') + '</span> <small>' + esc(facts.join('; ')) + '</small>' + (FSEffect.cause(x) ? '<em>' + esc(FSEffect.cause(x)) + '</em>' : '') + '</th></tr>' + c.L.slice(0, n).map(tr).join('') + more(c, n) + '</tbody>';
    };
    var tbl = function (a, n) { return ph ? a.map(function (c) { return body(c, n); }).join('') : '<table class="cx-places"><thead><tr><th scope="col">Place</th><th scope="col">Level</th><th scope="col">What the readings say</th><th scope="col">Stage now</th><th scope="col">Next harvest</th><th scope="col" class="n">Of national area</th></tr></thead>' + a.map(function (c) { return body(c, n); }).join('') + '</table>'; };
    return tbl(main, ph ? 2 : 4) + (rest.length ? '<details class="cp-fold"><summary>' + (r.m.dataKey === 'pulses' ? 'The other ' + rest.length + ' flagged crops, by country' : many(rest.length, 'more flagged country', 'more flagged countries') + ', smaller in world trade') + '</summary>' + tbl(rest, 2) + '</details>' : '') + '<div class="cb-lv"><h4>What the levels mean</h4>' + FSEffect.key() + '</div>';
  }
  function where(r, regs, X) {
    var o = { id: 'cp-s-where', nav: 'Where', label: r.sup ? 'Where are the fields, and which are in trouble?' : 'Where does it come from?' }, sp = r.sup, n = K.lower(r.m), nf = regs.filter(function (g) { return RANK[g.level] != null; }).length, nd = regs.filter(function (g) { return g.level === 'no_data'; }).length;
    var cal = CmdRisk.calendar(r, X);
    o.html = (r.supWait ? (r.supWait === 'failed' && S.st.cs === 'ok' ? '<p class="cp-quiet">The crop monitor file has no rows for this crop.</p>' : K.failed('cs')) : sp && sp.rows.length ? places(r, regs) : '')
      + '<div class="cx-where">' + (cal ? '<div>' + cal + '</div>' : '') + '<div class="cx-prod" data-cpprod="1"></div></div>';
    if (sp) o.verdict = (nf ? nf + ' of ' + sp.areas + ' tracked growing regions are flagged, in ' + many(K.isos(sp.rows).length, 'country', 'countries') + '.' : 'None of the ' + sp.areas + ' tracked growing regions is flagged.') + (nd ? ' ' + many(nd, 'region has', 'regions have') + ' no reading.' : '');
    else if (!r.supWait) o.verdict = 'No growing regions are tracked for ' + esc(n) + ', so there is no field reading here.';
    if (sp) o.prov = 'Satellite greenness (NOAA STAR) to ' + esc(day(asOf('vhi'))) + ' and rain (CHIRPS) to ' + esc(day(asOf('rain'))) + ', observed. Harvest record: FAOSTAT yields since 1982. Open a place for its full reading.';
    return o;
  }
  var asOf = function (k) { return ((((S.cs || {})._meta || {}).as_of) || {})[k]; };
  /* Fills the producer list and caption once PSD is in, then draws the map (js/cmd-chart.js grows). */
  function fillMap(root, r, regs, tries) {
    var fig = root.querySelector('[data-cpgrow]'); if (!fig || !fig.isConnected) return;
    var P = production(r.m), name = K.lower(r.m), lost = false, side = root.querySelector('[data-cpprod]');
    if (P && P.pending) {
      if ((tries || 0) < 30) { setTimeout(function () { fillMap(root, r, regs, (tries || 0) + 1); }, 500); return; }
      P = production(r.m, true); lost = !P;   // USDA PSD never arrived (15 s): the commodity_flows rows, else say so
    }
    if (!P && !regs.length) {
      fig.remove(); side.innerHTML = '<p class="cp-quiet">' + (lost ? 'Production by country did not load in this session.' : 'Production by country is not on file for ' + esc(name) + '.') + '</p>'; return;
    }
    if (P) {
      var T = P.rows.slice(0, 8);
      side.innerHTML = '<table class="cp-mini"><caption>Largest producers, ' + esc(P.year) + '</caption><thead><tr><th scope="col">Country</th><th scope="col" class="n">Million MT</th><th scope="col">' + (P.over ? 'Share of those listed' : 'Share of world') + '</th></tr></thead><tbody>'
        + T.map(function (x) { return '<tr><td>' + (x.iso === 'EU27' ? 'EU-27' : clink(x.iso)) + (x.mod ? ' <span class="cp-mute">modelled</span>' : '') + '</td><td class="n">' + (x.kt / 1000).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: x.kt < 1000 ? 2 : 1 }) + '</td><td class="cp-share"><span class="cp-shb"><i style="width:' + Math.max(2, Math.min(100, x.share)).toFixed(0) + '%"></i></span><span class="cp-shn">' + share(x.share) + '</span></td></tr>'; }).join('')
        + '</tbody></table>' + provNote(esc(P.src) + (P.psd ? '; ' + esc(P.year) + ' is a projection.' : '.'));
    } else side.innerHTML = '<p class="cp-quiet">' + (lost ? 'Production by country did not load in this session.' : 'Production by country is not on file for ' + esc(name) + '.') + '</p>';
    fig.querySelector('figcaption').innerHTML = CmdChart.growsKey(P, regs);
    fig._tags = r.sup ? r.sup.rows.slice().sort(function (a, b) { return FSEffect.stake(b) - FSEffect.stake(a) || FSEffect.stakeAll(b) - FSEffect.stakeAll(a); }).slice(0, 5).map(function (x) { return { iso: x.iso, crops: [x.crop], text: K.cname(x.iso) }; }) : [];
    CmdChart.grows(fig, P, regs, name);
  }

  /* ---------- Stocks ---------- */
  function balance(r) {
    var b = bal(r), n = K.lower(r.m), o = { id: 'cp-s-stocks', nav: 'Stocks', label: 'Is there enough in store?' }, M = function (kt) { return (kt / 1000).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 }); };
    if (!b) {
      if (K.BRIEF[r.m.dataKey] && S.st.briefs !== 'ok') return Object.assign(o, { html: K.failed('briefs') });
      b = psdBalance(r); if (!b) return Object.assign(o, { verdict: 'No world balance of production, use and stocks is on file for ' + esc(n) + '.' });
    }
    var gap = b.production - b.consumption, d = b.only ? 0 : b.stocks_to_use_pct - b.stocks_to_use_5y_avg_pct, H = b.history || [], last = H.length > 1 ? H[H.length - 2] : null;
    o.verdict = 'World stocks at the end of ' + esc(b.marketing_year) + ' cover ' + b.stocks_to_use_pct.toFixed(1) + '% of a year\'s use' + (b.only ? '' : Math.abs(d) < 1 ? ', close to the five-year average of ' + b.stocks_to_use_5y_avg_pct.toFixed(1) + '%' : ', ' + (d < 0 ? 'below' : 'above') + ' the five-year average of ' + b.stocks_to_use_5y_avg_pct.toFixed(1) + '%') + '. '
      + (last ? 'A season earlier it was ' + last.stocks_to_use_pct.toFixed(1) + '%.' : Math.abs(gap) < 0.002 * b.consumption ? 'Production and use are in balance.' : 'The world ' + (gap > 0 ? 'grows ' : 'uses ') + M(Math.abs(gap)) + ' million MT more than it ' + (gap > 0 ? 'uses.' : 'grows.'));
    var acct = '<table class="cp-mini cx-acct"><caption>World balance, ' + esc(b.marketing_year) + ', million MT</caption><tbody>' + [['Production', b.production], ['Use', b.consumption], ['Exports', b.exports], ['Stocks at the end', b.ending_stocks]].filter(function (x) { return x[1] > 0; }).map(function (x) { return '<tr><th scope="row">' + x[0] + '</th><td class="n">' + M(x[1]) + '</td></tr>'; }).join('') + '</tbody></table>';
    var cols = function (label, f, fmt, avg) {
      var v = H.map(function (h) { return h[f]; }), mx = Math.max.apply(null, v.concat(avg || 0));
      return '<tr><th scope="row">' + label + '</th>' + H.map(function (h, i) { return '<td' + (i === H.length - 1 ? ' class="is-now"' : '') + '><span class="cx-col"><i style="height:' + (100 * h[f] / mx).toFixed(1) + '%"></i>' + (avg ? '<u style="bottom:' + (100 * avg / mx).toFixed(1) + '%"></u>' : '') + '</span>' + fmt(h[f]) + '</td>'; }).join('') + '</tr>';
    };
    o.html = '<div class="cx-bal">' + (H.length > 2 ? '<div><table class="cx-hist"><thead><tr><td></td>' + H.map(function (h) { return '<th scope="col">' + esc(h.my).replace('/', '/<wbr>') + '</th>'; }).join('') + '</tr></thead><tbody>' + cols('Stocks, % of a year\'s use', 'stocks_to_use_pct', function (v) { return v.toFixed(1) + '%'; }, b.stocks_to_use_5y_avg_pct) + cols('Production, million MT', 'production', M) + '</tbody></table><p class="cx-hk"><span><u></u>five-year average, ' + b.stocks_to_use_5y_avg_pct.toFixed(1) + '%</span><span><i></i>USDA projection</span></p></div>' : '') + acct + '</div>';
    o.prov = b.only ? 'USDA PSD, sum of the country rows on file; a projection. No earlier seasons are on file for ' + esc(n) + '.' : 'USDA PSD, as of ' + esc(day(b.as_of)) + '. ' + esc(b.marketing_year) + ' is a USDA projection.' + (/Converted[^.]*\./.test(b.basis) ? ' ' + esc(/Converted[^.]*\./.exec(b.basis)[0]) : '');
    return o;
  }

  /* ---------- Price ---------- */
  function price(r, A) {
    var p = r.p, o = { id: 'cp-s-price', nav: 'Price', label: 'What does it cost, and what moves it?' }, bc = brief(r);
    if (!p) return Object.assign(o, { verdict: !LIVE.pink_sheet ? 'The World Bank price file did not load in this session; reload to retry.' : (r.stopped ? 'There is no current world price: the World Bank series for ' + esc(r.stopped.label) + ' ended in ' + esc(mon(r.stopped.month)) : 'There is no world benchmark price for ' + esc(K.lower(r.m))) + '.', html: local(r) });
    var c = CmdChart.model(p, { enso: K.ENSO[r.m.dataKey] ? CmdChart.ensoSpans(S.enso) : [], meas: CmdChart.measures(K.lower(r.m), p.month).spans }), e = c && c.pts[c.pts.length - 1];
    var pos = e && e.hi != null ? (e.v > e.hi ? 'above' : e.v < e.lo ? 'below' : 'inside') + ' the ' + c.from + '-' + c.to + ' range for ' + K.MON[+e.month.slice(5) - 1] : '';
    var y = p.chg12;
    o.verdict = K.money(p, p.value) + ' in ' + esc(mon(p.month)) + (y == null ? '' : Math.abs(y) < 0.5 ? ', about the same as a year ago' : ', ' + Math.abs(y).toFixed(1) + '% ' + (y > 0 ? 'dearer' : 'cheaper') + ' than a year ago') + (pos ? ' and ' + pos : '') + '.';
    var mode = S.chartMode === '5y' ? '5y' : '12m';
    var chart = c ? '<div><div class="cp-seg" role="group" aria-label="Chart period"><button type="button" data-cpmode="12m" aria-pressed="' + (mode === '12m') + '">12 months against ' + c.from + '-' + c.to.slice(2) + '</button><button type="button" data-cpmode="5y" aria-pressed="' + (mode === '5y') + '">5 years</button></div>'
      + '<figure class="cp-chart" data-cpchart="1" data-mode="' + mode + '"><div class="cp-svg"></div><div class="cp-tip" hidden></div><figcaption class="cp-legend"></figcaption></figure></div>' : '';
    /* The brief also rates single points as "early warning"; this page has the field reading by area, so that driver is replaced by it. */
    var dr = ((bc && bc.drivers) || []).filter(function (d) { return d.direction !== 'watch' && d.source !== 'FoodShield early warning'; });
    var li = (A.total >= 5 ? [driver({ direction: 'upward', basis: 'observed', evidence: 'Fields behind ' + A.total + '% of world exports are flagged' })] : []).concat(dr.filter(function (d) { return d.basis !== 'modelled'; }).map(driver), dr.filter(function (d) { return d.basis === 'modelled'; }).map(driver));
    var Hh = p.H, at = function (h, k) { return '<tr><th scope="row">' + k + '</th><td>' + esc(mon(h.month)) + '</td><td class="n">' + K.money(p, h.value) + '</td></tr>'; }, ago = Hh.find(function (h) { return h.month === (+p.month.slice(0, 4) - 1) + p.month.slice(4); });
    var up = Hh.slice().sort(function (a, b) { return b.value - a.value; }), cmp = '<table class="cp-mini cx-cmp"><caption>Compared with</caption><tbody>' + (Hh.length > 1 ? at(Hh[Hh.length - 2], 'A month earlier') : '') + (ago ? at(ago, 'A year earlier') : '') + at(up[0], 'Highest since ' + Hh[0].month.slice(0, 4)) + at(up[up.length - 1], 'Lowest since ' + Hh[0].month.slice(0, 4)) + '</tbody></table>';
    o.html = '<div class="cx-price">' + chart + '<div>' + cmp + (li.length ? '<h4>What could push the price</h4><ul class="cx-drv">' + li.join('') + '</ul>' : '<p class="cp-quiet">No driver on file for ' + esc(K.lower(r.m)) + '.</p>')
      + (r.live.length > 1 ? '<p class="cp-quiet">Also: ' + r.live.slice(1).map(function (s) { return esc(s.label) + ' ' + K.money(s, s.value) + ', ' + pct(s.chg12) + ' on the year'; }).join('; ') + '.</p>' : '') + '</div></div>' + local(r);
    o.prov = 'World Bank Pink Sheet monthly averages, nominal US dollars, observed.' + (p.perKg ? ' The bank quotes this price per kg; it is shown per MT here, like every other commodity.' : '') + (li.length ? ' Drivers follow written rules; they are not a price forecast.' : '');
    o._chart = c;
    return o;
  }
  /* One driver from the rule-based brief. Tagged observed or modelled; a modelled figure is rounded to whole numbers and the
     El Niño harvest model is called a scenario, never a forecast. A USDA estimate is the agency's own projection: tagged so. */
  function driver(d) {
    var model = d.basis === 'modelled', obs = d.basis === 'observed';
    var ev = K.dash(d.evidence).replace(/El Niño model/g, 'El Niño scenario');
    if (model) ev = ev.replace(/-\d[\d,]*\.\d+(?=%)/g, function (n) { return String(Math.round(parseFloat(n.replace(/,/g, '')))); }).replace(/(-?)(\d{1,3}(?:,\d{3})+|\d{4,})(\s*kt)/g, function (m, sg, n, u) { return sg + (Math.round(+n.replace(/,/g, '') / 100) * 100).toLocaleString('en-GB') + u; });
    var tag = model ? 'modelled scenario, not a forecast' : obs ? 'observed' : d.basis;
    return '<li' + (model ? ' class="is-modelled"' : '') + '><b>' + (d.direction === 'upward' ? 'Up' : 'Down') + '</b><span>' + esc(ev) + '.<small>' + esc(cap(tag)) + '</small></span></li>';
  }
  function local(r) {
    if (!r.loc) return K.LOCAL[r.m.dataKey] && S.st.fpma !== 'ok' ? K.failed('fpma') : '';
    return '<details class="cp-fold"><summary>Local market prices: median ' + pct(r.loc.median) + ' on the year across ' + r.loc.rows.length + ' countries</summary><table class="cp-mini"><thead><tr><th scope="col">Country</th><th scope="col" class="n">Nominal</th><th scope="col" class="n">Real</th><th scope="col">Month</th></tr></thead><tbody>'
      + r.loc.rows.slice(0, 10).map(function (x) { return '<tr><td>' + clink(x.iso) + '</td><td class="n">' + pct(x.yoy) + '</td><td class="n cp-mute">' + (x.real != null ? pct(x.real) : '-') + '</td><td class="cp-mute">' + esc(mon(x.month)) + '</td></tr>'; }).join('')
      + '</tbody></table><p class="cp-prov">FAO GIEWS FPMA, local currency, largest moves first' + (r.loc.partial ? '; some batches did not load, so countries are missing' : '') + '.</p></details>';
  }

  /* ---------- Trade ---------- */
  function trade(r, X, B) {
    var mx = r.mx, name = K.lower(r.m), o = { id: 'cp-s-trade', nav: 'Trade', label: 'Who sells it, and who depends on it?' };
    if (!mx && S.st.tm !== 'ok') return Object.assign(o, { html: K.failed('tm') });
    if (!mx) {
      var com = typeof _beefData === 'function' ? (_beefData() || {})[r.m.dataKey] : null, fl = com && Array.isArray(com.flows) ? com.flows.slice().sort(function (a, b) { return (b.value || 0) - (a.value || 0); }) : [], kt = !com || /^kt/.test(com.unit || 'kt');
      if (!fl.length) return Object.assign(o, { verdict: 'No trade flows are on file for ' + esc(name) + '.' });
      return Object.assign(o, { verdict: 'The largest flow on file runs from ' + clink(fl[0].from) + ' to ' + clink(fl[0].to) + '.', html: '<table class="cp-mini cx-flows"><thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col" class="n">' + (kt ? 'MT' : esc(com.unit)) + '</th><th scope="col">Basis</th></tr></thead><tbody>'
        + fl.slice(0, 10).map(function (f) { return '<tr><td>' + clink(f.from) + '</td><td>' + clink(f.to) + '</td><td class="n">' + (kt ? Math.round((f.value || 0) * 1000) : Number(f.value || 0)).toLocaleString('en-GB', { maximumFractionDigits: 1 }) + '</td><td class="cp-mute">' + (f.kind === 'observed' ? 'observed' : 'modelled') + '</td></tr>'; }).join('') + '</tbody></table>',
        prov: 'FoodShield corridor atlas, collected by hand; FAOSTAT\'s trade matrix does not cover this commodity.' });
    }
    var maxE = X[0] ? X[0].share : 1, known = r.sup && r.m.dataKey !== 'pulses', rep = 0;
    var thin = function (iso, t) { var cv = coverage(iso, r.m.dataKey, t); if (cv == null || cv >= 0.5) return ''; rep++; return ' <span class="cp-rep" title="' + esc('The trade matrix sees ' + Math.round(cv * 100) + '% of the USDA import estimate') + '">partial</span>'; };
    var ex = X.map(function (o) {
      return '<tr><td>' + clink(o.iso) + '<small class="cp-ph">' + K.tonnes(o.t) + (harvestOf(r, o.iso) ? ', harvest ' + esc(harvestOf(r, o.iso)) : '') + '</small></td><td class="n cp-hm">' + K.tonnes(o.t) + '</td><td class="cp-share"><span class="cp-shb"><i class="cx-sh' + (known && unread(o) ? ' is-u' : '') + '" style="width:' + Math.max(2, 100 * o.share / maxE).toFixed(1) + '%">' + LVS.map(function (l) { return o.by[l] > 0.05 ? '<u style="width:' + (100 * o.by[l] / o.share).toFixed(1) + '%;background:' + FSCrop.colour[l] + '"></u>' : ''; }).join('') + '</i></span><span class="cp-shn">' + share(o.share) + '</span></td>'
        + (r.sup ? '<td>' + (o.level == null ? '<span class="cp-mute">Not tracked</span>' : RANK[o.level] != null ? K.lv(o.level) : '<span class="cp-mute">' + word(o.level) + '</span>') + K.chance(r.sup.regs.filter(function (g) { return g.iso === o.iso; })) + '</td><td class="cp-hm">' + (esc(harvestOf(r, o.iso)) || '<span class="cp-mute">' + (o.level ? 'Not on file' : '-') + '</span>') + '</td>' : '') + '</tr>'; });
    /* Eight rows, the rest behind a button, so a figure in the text can be checked against the rows. */
    var fold = function (L, what) { return '<tbody>' + L.slice(0, 8).join('') + '</tbody>' + (L.length > 8 ? '<tbody data-more hidden>' + L.slice(8).join('') + '</tbody>' : '') + '</table>' + (L.length > 8 ? '<button type="button" class="cx-more" aria-expanded="false" data-cpmore="Show all ' + L.length + ' ' + what + '">Show all ' + L.length + ' ' + what + '</button>' : ''); };
    var H1 = '<div><table class="cp-mini"><caption>Sellers, ' + mx.year + '</caption><thead><tr><th scope="col">Country</th><th scope="col" class="n cp-hm">Exports</th><th scope="col">Share of world exports</th>' + (r.sup ? '<th scope="col">Crop now</th><th scope="col" class="cp-hm">Next harvest</th>' : '') + '</tr></thead>' + fold(ex, 'sellers on file') + '</div>', H2;
    if (B.length) {
      H2 = '<div><table class="cp-mini"><caption>Buyers from countries with a flagged region, ' + mx.year + '</caption><thead><tr><th scope="col">Country</th><th scope="col" class="n cp-hm">Bought there</th><th scope="col" class="n">Of its imports</th><th scope="col">From</th></tr></thead>'
        + fold(B.map(function (b) { var it = mx.top_importers.find(function (e) { return e.iso === b.iso; }); return '<tr><td>' + clink(b.iso) + '<small class="cp-ph">' + K.tonnes(b.t) + '</small></td><td class="n cp-hm">' + K.tonnes(b.t) + '</td><td class="n">' + Math.round(Math.min(100, b.share)) + '%' + (it ? thin(b.iso, it.t) : '') + '</td><td>' + b.from.slice(0, 2).map(function (f) { return clink(f.iso) + ' <span class="cp-num">' + share(f.share) + '</span>'; }).join(', ') + (b.from.length > 2 ? ' <span class="cp-mute">and ' + (b.from.length - 2) + ' more</span>' : '') + '</td></tr>'; }), 'buyers') + '</div>';
    } else {
      var big = {}; (mx.flows || []).forEach(function (f) { if (!big[f.to] || f.share_of_importer_pct > big[f.to].share_of_importer_pct) big[f.to] = f; });
      H2 = '<div><table class="cp-mini"><caption>Buyers, ' + mx.year + '</caption><thead><tr><th scope="col">Country</th><th scope="col" class="n">Imports</th><th scope="col">Main supplier, share</th></tr></thead><tbody>'
        + mx.top_importers.slice(0, 8).map(function (e) { var f = big[e.iso]; return '<tr><td>' + clink(e.iso) + '</td><td class="n">' + K.tonnes(e.t) + '</td><td>' + (f && f.share_of_importer_pct != null ? clink(f.from) + ' <span class="cp-num">' + Math.round(f.share_of_importer_pct) + '%</span>' : f ? 'share not known' : '-') + thin(e.iso, e.t) + '</td></tr>'; }).join('') + '</tbody></table></div>';
    }
    var clear = known ? X.filter(function (o) { return o.level === 'none'; }) : [], free = clear.reduce(function (a, o) { return a + o.share; }, 0), s3 = X.slice(0, 3).reduce(function (a, o) { return a + o.share; }, 0);
    var dep = B.filter(function (b) { var it = mx.top_importers.find(function (e) { return e.iso === b.iso; }), cv = coverage(b.iso, r.m.dataKey, it ? it.t : null); return b.share >= 50 && b.t >= 0.002 * mx.world_t && (cv == null || cv >= 0.5); });
    o.verdict = 'The three largest sellers ship ' + Math.round(s3) + '% of world exports' + '.' + (known && B.length && free >= 1 ? ' Sellers with tracked fields and no flag ship ' + Math.round(free) + '%: ' + list(clear.slice(0, 3).map(function (o) { return clink(o.iso) + ' ' + share(o.share); }).concat(clear.length > 3 ? [(clear.length - 3) + ' more'] : [])) + '.' : '') + (dep.length ? ' ' + many(dep.length, 'buyer that takes at least 0.2% of world trade gets', 'buyers that each take at least 0.2% of world trade get') + ' half or more of their imports from countries with a flagged region.'.replace('their', dep.length === 1 ? 'its' : 'their') : '');
    o.html = '<div class="cx-trade">' + H1 + H2 + '</div>';
    o.prov = 'FAOSTAT detailed trade matrix, ' + mx.year + '; buyer shares cover the ' + (mx.flows || []).length + ' largest flows.' + (known && B.length ? ' Coloured part of a bar: exports times the flagged share of the crop area. Hatched: no tracked fields. A country counts as flagged when one of its regions is, so its other fields may be fine.' : '') + (rep ? ' "Partial": the matrix sees under half of that country\'s imports.' : '');
    return o;
  }

  /* ---------- page ---------- */
  function render(root, dk) {
    var m = K.meta(dk); if (!m) return;
    var r = K.row(m), c = r.sup && r.sup.crops, regs = c ? r.sup.regs : [], X = exporters(r), B = buyers(r), A = atRisk(r, X), nb = K.neighbours(dk);
    var step = function (x, k) { return x ? '<a class="cx-step is-' + k + '" href="' + esc(K.href(x.dataKey)) + '" data-cpgo="' + esc(x.dataKey) + '"><span class="sr-only">' + (k === 'prev' ? 'Previous commodity: ' : 'Next commodity: ') + '</span>' + esc(K.title(x)) + '</a>' : ''; };
    var secs = [where(r, regs, X), balance(r), price(r, A), trade(r, X, B), CmdRisk.rules(r), CmdRisk.hurts(r, X), CmdRisk.news(r)].filter(Boolean);
    root.innerHTML = '<article class="cp cx" aria-labelledby="cp-title"><nav class="cx-top" aria-label="Commodities"><a class="cp-back" href="' + esc(typeof cleanPaths === 'function' && !cleanPaths() ? '?tab=commodities' : '/commodities') + '" data-cpback>All commodities</a><span>' + step(nb.prev, 'prev') + step(nb.next, 'next') + '</span></nav>'
      + '<header class="cx-head"><div class="cx-lead"><div><h2 id="cp-title" tabindex="-1">' + esc(K.title(m)) + '</h2>' + (m.covers ? provNote(esc(m.covers)) : '') + level(r, A) + '<p class="cx-ans">' + answer(r, A) + '</p>' + meaning(r, X, B, A) + '</div><figure class="cp-map" data-cpgrow="1"><div class="cp-mapsvg"></div><figcaption></figcaption></figure></div>' + market(r) + bar(r, X, A) + '</header>'
      + '<nav class="cp-toc" aria-label="On this page"><span class="cp-toc-id"><b>' + esc(K.title(m)) + '</b></span><ul>' + secs.map(function (s) { return '<li><a href="#' + s.id + '" data-cpjump="' + s.id + '">' + esc(s.nav) + '</a></li>'; }).join('') + '</ul></nav>'
      + secs.map(function (s) { return '<section class="cx-sec' + (s.html ? '' : ' is-thin') + '" id="' + s.id + '" aria-labelledby="' + s.id + '-h"><h3 id="' + s.id + '-h">' + esc(s.label) + '</h3>' + (s.verdict ? '<p class="cp-vl">' + s.verdict + '</p>' : '') + (s.html || '') + (s.prov ? provNote(s.prov) : '') + '</section>'; }).join('')
      + CmdRisk.method(r, production(m)) + '</article>';
    var fig = root.querySelector('[data-cpchart]'), pr = secs.filter(function (s) { return s._chart; })[0]; if (fig && pr) { fig._m = pr._chart; CmdChart.draw(fig); }
    fillMap(root, r, regs, 0);
    spy(root);
  }
  /* Mark the section in view in the sticky nav. */
  function spy(root) {
    if (!('IntersectionObserver' in window)) return;
    if (S._io) S._io.disconnect();
    var links = root.querySelectorAll('[data-cpjump]');
    S._io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (!e.isIntersecting) return; links.forEach(function (a) { var on = a.getAttribute('data-cpjump') === e.target.id; a.classList.toggle('is-on', on); if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); }); });
    }, { rootMargin: '-20% 0px -70% 0px' });
    root.querySelectorAll('.cx-sec').forEach(function (s) { S._io.observe(s); });
  }

  window.CmdDetail = { render: render, coverage: coverage, strip: strip, exporters: exporters, buyers: buyers, atRisk: atRisk, reading: reading, production: production };
})();
