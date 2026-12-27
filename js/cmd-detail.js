/* FoodShield - Commodities tab, the page of one commodity (window.CmdDetail). Loaded by js/cmd-page.js on first open.
   Order (court of 2026-12-27): one answer beside the map, then what is happening, what it means and how we know; where it comes from (the
   export bar and the flagged countries, closed); who buys there; price and stocks; export rules; news; two folds at the foot. Rules, news, season and method come from js/cmd-risk.js. A section with nothing to say is left out.
   Every figure is read from a file under data/; the only sums made here are shares added over countries (tests/test_commodity_page.cjs). */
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
    /* Brazil's maize regions are the second crop (safrinha), about three quarters of its maize. */
    var second = c.length && iso === 'BRA' && c[0].crop === 'maize' && FSCrop.data && ((FSCrop.data() || {}).regions || []).every(function (g) { return g.iso !== 'BRA' || g.crop !== 'maize' || /safrinha/i.test(g.area || ''); });
    return c.length ? K.harvest(c[0].next_harvest) + (second ? ' (second crop)' : '') : '';
  }
  /* Every tracked region of the crop there is at winter rest, harvested or between seasons: there is no field to read, which is not "no flag". */
  function resting(r, iso) {
    var g = r.sup ? r.sup.regs.filter(function (x) { return x.iso === iso; }) : [], n = function (s) { return g.filter(function (x) { return x.state === s; }).length; };
    return !g.length || !g.every(function (x) { return x.state; }) ? '' : n('winter_rest') * 2 >= g.length ? 'winter rest' : n('season_result') * 2 >= g.length ? 'harvested' : 'not in season';
  }
  /* Warm-climate crops do not grow in these countries: what they sell they bought first. */
  var WARM = { cocoa: 1, coffee: 1, palmoil: 1, palm_oil: 1, coconutoil: 1, bananas: 1, cashews: 1 }, COOL = { BEL: 1, NLD: 1, DEU: 1, GBR: 1, POL: 1, AUT: 1, CHE: 1, CZE: 1, DNK: 1, SWE: 1, IRL: 1, CAN: 1, RUS: 1, LTU: 1, EST: 1 };
  var resells = function (r, iso) { return !!(WARM[r.m.dataKey] && COOL[iso]); };
  /* Exporters, largest first, each with the part of world exports that stands in flagged fields, by level. */
  function exporters(r) {
    var mx = r.mx, out = ((mx && mx.top_exporters) || []).map(function (e) { return { iso: e.iso, t: e.t, share: 100 * e.t / mx.world_t }; });
    var flag = r.sup && window.FSEffect ? r.sup.rows : [];
    flag.forEach(function (x) { var e = (x.effect || {}).exports; if (mx && e && e.matrix_t && !out.some(function (y) { return y.iso === x.iso; })) out.push({ iso: x.iso, t: e.matrix_t, share: 100 * e.matrix_t / mx.world_t }); });
    out.forEach(function (o) {
      o.by = { alert: 0, warning: 0, monitor: 0, watch: 0 }; o.level = levelOf(r, o.iso); o.rest = o.level === 'none' ? resting(r, o.iso) : '';
      flag.forEach(function (x) { if (x.iso !== o.iso) return; var b = K.stake(mx, x); LVS.forEach(function (l) { o.by[l] += b[l]; }); });
      o.flagged = o.by.alert + o.by.warning + o.by.monitor + o.by.watch;
    });
    return out.sort(function (a, b) { return b.share - a.share; });
  }
  /* What each importer buys from countries with a flagged crop. Shares are of the importer's own imports, over the flows on file. */
  function buyers(r) {
    var bad = {}, by = {}, frac = {}; if (!r.mx || !r.sup) return [];
    /* The part of a seller's exports that stands on stressed fields, as in the export bar; not known where no figure says how much grows there. */
    exporters(r).forEach(function (o) { frac[o.iso] = o.share > 0 ? Math.min(1, (o.by.alert + o.by.warning + o.by.monitor) / o.share) : 0; });
    r.sup.rows.forEach(function (x) { if (window.FSEffect && FSEffect.unsized(x) === 'hi') frac[x.iso] = null; });
    r.sup.rows.forEach(function (x) { if (x.level !== 'watch') bad[x.iso] = 1; });   /* an Early sign alone is no reason to look for another seller */
    (r.mx.flows || []).forEach(function (f) {
      if (!bad[f.from]) return;
      var b = by[f.to] = by[f.to] || { iso: f.to, t: 0, share: 0, hit: 0, from: [] };
      if (frac[f.from] == null) b.open = 1; else b.hit += f.share_of_importer_pct * frac[f.from];
      b.t += f.t; b.share += f.share_of_importer_pct; b.from.push({ iso: f.from, share: f.share_of_importer_pct });
    });
    return Object.keys(by).map(function (k) { by[k].from.sort(function (a, b) { return b.share - a.share; }); return by[k]; }).filter(function (b) { return b.share >= 5 && (b.hit >= 1 || b.open); }).sort(function (a, b) { return b.t * b.hit / b.share - a.t * a.hit / a.share || b.t - a.t; });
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

  /* ---------- head: is supply at risk ---------- */
  var RAW = { soyoil: 'soybeans', coconutoil: 'coconuts' };   /* the tracked crop an oil is pressed from */
  function offSeason(regs) {
    var k = (regs || []).filter(function (x) { return x.state; }).length, all = (regs || []).length;
    return !k ? '' : k === all ? ' None has a crop growing now.' : ' ' + (all - k) + (all - k === 1 ? ' has' : ' have') + ' a crop growing now.';
  }
  function answer(r, A) {
    var n = K.lower(r.m), sp = r.sup;
    if (r.supWait) return r.supWait === 'failed' ? 'The crop monitor did not load in this session, so this page cannot say whether supply is at risk.' : 'Loading the crop monitor.';
    if (!sp) return r.m.cat === 'INPUT' ? esc(K.title(r.m)) + ' is a farm input, so there is no crop to watch.' : RAW[r.m.dataKey] ? esc(K.title(r.m)) + ' comes from ' + FSCrop.cropLink(RAW[r.m.dataKey], RAW[r.m.dataKey]) + ': see that page for field readings.' : 'No field readings for ' + esc(n) + '.';
    if (!sp.rows.length) return 'No ' + esc(n) + ' field is flagged. ' + many(sp.areas, 'growing region', 'growing regions') + ' checked, ' + esc(day(K.csAsOf())) + '.' + offSeason(sp.regs);
    if (r.m.dataKey === 'pulses') return 'Beans, peas, chickpeas, lentils or cowpeas are flagged in ' + many(K.isos(sp.rows).length, 'country', 'countries') + '. Trade is on file for all pulses together, so the share of exports at risk is not known.';
    var top = ranked(r)[0], x = top.x, adj = esc(K.adj(r.m)), firm = x.level !== 'watch', h = hit(regsOf(r, x)) || harvestOf(r, x.iso).replace(/^All/, 'all');
    if (A.sum < 1 && !(firm && top.share >= 5)) return 'Little ' + esc(n) + ' is at risk from what fields show now.';
    /* A level stands on regions, not on a whole country: "part of" unless nearly all of its tracked crop is at that level. */
    var here = regsOf(r, x).filter(function (g) { return g.level === x.level; }).reduce(function (t, g) { return t + (g.share_of_national || 0); }, 0);
    return (here >= 90 ? 'The ' : 'Part of the ') + adj + ' crop in ' + clink(x.iso) + ' is at <b>' + esc(word(x.level)) + '</b>' + (h && !/all year/i.test(h) ? ' for the ' + esc(h) + ' harvest' : '') + '.' + (top.share >= 1 ? ' The country sells <b>' + share(top.share) + '</b> of world ' + adj + ' exports.' : '');
  }

  /* ---------- the reported news behind a level ---------- */
  /* A news report counts here when a flagged region of this crop names it as its witness (data/crop_reports.json). */
  function reported(r) {
    var sp = r.sup; if (!sp) return [];
    return (S.reports || []).filter(function (rep) {
      return (rep.crops || []).some(function (c) { return sp.crops.indexOf(c) >= 0; }) && sp.regs.some(function (g) { return g.iso === rep.iso && RANK[g.level] != null && (g.witness || {}).url === rep.url; });
    }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  }
  /* The sentence of a report up to its figure: what fell, by how much, when. The headline where it has no such sentence. */
  function claim(rep) {
    var m = /^.*?\b(?:fell|down|dropped|plunged|declined)\b[^.,;]*?\d+(?:\.\d+)?%(?: in [A-Z][a-z]+(?: \d{4})?)?/.exec(rep.text || '');
    return K.dash(m ? m[0] : rep.title || '').replace(/C[oô]te d['’]Ivoire/g, 'Ivory Coast');   /* the name this page uses */
  }
  var repLink = function (w) { return '<a href="' + esc(/^https?:\/\//i.test(w.url || '') ? w.url : '#') + '" target="_blank" rel="noopener">' + esc(w.source) + ', ' + esc(day(w.date)) + '</a>'; };
  /* The months the flagged fields' dry or wet spell reaches, earliest to latest over the regions. */
  function hit(regs) {
    var a = null, b = null, num = function (m, y) { return y * 12 + K.MON.indexOf(m); };
    (regs || []).forEach(function (g) {
      var m = RANK[g.level] != null && /^([A-Z][a-z]{2})(?: (\d{4}))?(?:-([A-Z][a-z]{2}))? (\d{4})$/.exec(g.months_of_effect || ''); if (!m) return;
      var to = num(m[3] || m[1], +m[4]), from = num(m[1], +(m[2] || m[4])); if (from > to) from -= 12;
      if (a == null || from < a) a = from; if (b == null || to > b) b = to;
    });
    if (a == null) return '';
    var M = function (v) { return K.MON[v % 12]; }, Y = function (v) { return Math.floor(v / 12); };
    return a === b ? M(a) + ' ' + Y(a) : M(a) + (Y(a) === Y(b) ? '' : ' ' + Y(a)) + '-' + M(b) + ' ' + Y(b);
  }
  var SIDES = { dry: 'too dry', wet: 'too wet', flood: 'flooded', hot: 'heat', cold: 'cold', plants: 'weak plants', veg: 'weak plants', report: 'reported trouble' };
  function causeShort(regs) {
    var seen = []; (regs || []).forEach(function (g) { var w = RANK[g.level] != null && SIDES[(g.driver || {}).side]; if (w && w !== SIDES.report && seen.indexOf(w) < 0) seen.push(w); });
    var any = function (f) { return (regs || []).some(function (g) { return RANK[g.level] != null && f(g); }); };
    return seen.slice(0, 2).join(' and ') || (any(function (g) { return (g.driver || {}).side === 'report'; }) ? SIDES.report : any(function (g) { return /vegetation below the stress line/i.test(g.reason || ''); }) ? SIDES.veg : '');
  }
  var regsOf = function (r, x) { return r.sup.regs.filter(function (g) { return (x.regions || []).indexOf(g.id) >= 0 && RANK[g.level] != null; }); };
  /* The harvest a country's flag bears on: the months the spell reaches, else the next harvest. */
  function harvestHit(r, x) {
    var h = hit(regsOf(r, x)), n = harvestOf(r, x.iso);
    return h ? 'hits ' + h + ' harvest' : n ? 'next harvest ' + n.replace(/^All/, 'all') : '';
  }
  /* The crop is being picked while the spell hits a later one: both are said. */
  function picking(r, x) {
    var g = regsOf(r, x)[0], now = new Date().getUTCMonth() + 1;
    return g && g.next_harvest && hit(regsOf(r, x)) && (g.harvest_months || []).indexOf(now) >= 0 ? ' The ' + K.harvest(g.next_harvest) + ' crop is being picked now.' : '';
  }

  /* Countries in the order they matter: an Alert first, then those that ship 1% or more, by the part of trade their fields put at risk. */
  function ranked(r) {
    return r.sup.rows.map(function (x) {
      var b = K.stake(r.mx, x), w = r.mx ? K.matrixShare(r.mx, x) : (((x.effect || {}).exports || {}).world_pct);
      return { x: x, share: w, stake: b.alert + b.warning + b.monitor, all: b.alert + b.warning + b.monitor + b.watch };
    }).sort(function (a, b) { return (b.x.level === 'alert') - (a.x.level === 'alert') || (b.share >= 1) - (a.share >= 1) || b.stake - a.stake || RANK[a.x.level] - RANK[b.x.level] || b.all - a.all || (b.share || 0) - (a.share || 0); });
  }

  /* Three lines under the answer: what is happening, what it means, how we know. Price and stocks have their own section and are not repeated. */
  function points(r, X, B, A) {
    var L = [], sp = r.sup, add = function (k, t) { if (t) L.push('<div><dt>' + k + '</dt><dd>' + t + '</dd></div>'); };
    if (sp && sp.rows.length) {
      var all = ranked(r), low = A.sum < 1 && all[0].share < 5, top = low ? all.slice().sort(function (a, b) { return RANK[a.x.level] - RANK[b.x.level] || b.share - a.share; })[0] : all[0], x = top.x, rep = reported(r).filter(function (q) { return q.iso === x.iso; })[0], regs = regsOf(r, x), c = causeShort(regs), adj = esc(K.adj(r.m)), sized = r.m.dataKey !== 'pulses' && r.mx;
      var lead = regs.slice().sort(function (a, b) { return RANK[a.level] - RANK[b.level] || (b.share_of_national || 0) - (a.share_of_national || 0); })[0];
var Y = lead && window.FSEvidence ? FSEvidence.say(lead) : null, at = lead ? esc(cleanPlace(lead.place || lead.area || '')) : '';
      add('What is happening', (rep ? esc(claim(rep)) + ' (' + repLink(rep) + ').' + esc(picking(r, x)) + ' ' : '') + (Y ? (rep ? '' : esc(Y.head) + ' in ' + at + ', ' + esc(K.cname(x.iso)) + '. ') + esc(Y.why.slice(0, rep ? 1 : 2).join('. ')) + (Y.why.length ? '.' : '') + (Y.more ? ' ' + esc(Y.more) : '') : esc(cap(c)) + (c ? '.' : '')));
      if (sized) {
        var gap = sp.rows.filter(function (y) { return FSEffect.unsized(y) === 'hi'; }), rest = X.reduce(function (t, o) { return t + (o.rest ? o.share : 0); }, 0);
        add('What it means', (A.sum >= 1 ? '<b>' + A.total + '%</b> of world ' + adj + ' exports stands on stressed fields. That much is exposed; it is not the expected loss.' : 'Under 1% of world ' + adj + ' exports stands on stressed fields.')
          + (A.show.watch >= 1 && A.show.watch > A.sum ? ' Another ' + A.show.watch + '% shows only an Early sign: one odd reading, and often nothing follows.' : '')
          + (rest >= 10 ? ' ' + Math.round(rest) + '% comes from countries where the crop is in winter rest or already harvested, so there is no growth to read there now.' : '')
          + (gap.length ? ' How much of the crop is flagged in ' + list(gap.map(function (y) { return clink(y.iso); })) + ' is not known.' : ''));
      }
      var ch = FSEffect.chanceText(regs), n = regs.filter(FSEffect.tested).length, e = x.effect || {}, past = e.harvest;
      add('How sure', (ch ? esc(ch) + ' in ' + esc(K.cname(x.iso)) + ' (' + n + ' of ' + many(regs.length, 'flagged region', 'flagged regions') + ' tested).' : (rep ? 'One news report and our own readings point the same way. ' : 'Satellite and weather readings. ') + (x.crop === 'cocoa' ? 'Our dry-spell rule flagged only 11 of 150 past cocoa harvests, and 3 of those were poor: too few to say how often this ends badly.' : 'We have no past record that shows how often this ends in a poor ' + adj + ' harvest.'))
        + (past && past.linked && past.fits !== 'no' && top.share >= 1 ? ' The ' + past.low_n + ' weakest seasons there ended ' + Math.abs(Math.round(past.mean_pct)) + '% ' + (past.mean_pct < 0 ? 'below' : 'above') + ' trend.' : ''));
    } else if (!sp && X.length) {
      var one = singles(r).filter(function (f) { var it = r.mx.top_importers.find(function (q) { return q.iso === f.to; }), cv = coverage(f.to, r.m.dataKey, it ? it.t : null); return cv == null || cv >= 0.5; })[0];
      if (one) add('Most tied', clink(one.to) + ' gets ' + Math.round(one.share_of_importer_pct) + '% of its imports from ' + clink(one.from) + ' (' + r.mx.year + ').');
    }
    return L.length ? '<dl class="cx-say">' + L.join('') + '</dl>' : '';
  }

  /* ---------- who ships it ---------- */
  var unread = function (o) { return o.level == null || o.level === 'no_data'; };
  /* World exports as one bar: a segment per exporter, the flagged part filled from the left in its level colours. */
  /* The bar is the last year with every country's trade in it. Where USDA's forecast for this season is clearly different for the largest seller, that is said below it. */
  function newer(r, big) {
    var dumb = (r.mx.exporters_not_reporting || []), q = big.filter(function (y) { return dumb.indexOf(y.iso) >= 0; })[0], o = q || big[0], x = o && r.sup && FSCrop.country(o.iso).filter(function (y) { return r.sup.crops.indexOf(y.crop) >= 0 && ((y.effect || {}).exports || {}).season; })[0], e = x && x.effect.exports;
    if (q) return '<p class="cp-quiet"><b>' + esc(K.cname(q.iso)) + ' filed no export figures for ' + r.mx.year + '.</b> Its ' + Math.round(q.share) + '% is only what its buyers reported, so the real share is likely higher.' + (e && e.world_pct != null && e.world_pct > q.share ? ' For ' + esc(e.season) + ' USDA expects ' + Math.round(e.world_pct) + '% of world exports from it.' : '') + '</p>';
    return e && e.world_pct != null && Math.abs(e.world_pct - o.share) >= 2 ? '<p class="cp-quiet">' + r.mx.year + ' is the last year with every country in it. For ' + esc(e.season) + ' USDA expects ' + Math.round(e.world_pct) + '% from ' + esc(K.cname(o.iso)) + '.</p>' : '';
  }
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
    var note = function (o) { return !known ? '' : o.flagged < 0.5 && un(o) ? (un(o) === 'hi' ? 'flagged' : 'at Early sign') + ', part not known' : o.flagged >= 0.5 ? Math.round(100 * o.flagged / o.share) + '% flagged' : o.iso && o.level == null ? (resells(r, o.iso) ? 'resells, not grown there' : 'not tracked') : o.iso && o.level === 'no_data' ? 'no reading' : o.flagged > 0.05 ? 'under ' + Math.ceil(100 * o.flagged / o.share) + '% flagged' : o.rest ? o.rest : 'no flag'; };
    var seg = function (o, nm) { return '<li style="flex:' + o.share.toFixed(2) + ' 1 0"><span class="cx-n">' + nm + ' <b>' + Math.round(o.share) + '%</b></span><span class="cx-b">' + fill(o) + '</span><small>' + note(o) + (o.iso && o.level != null && harvestOf(r, o.iso) && o.share * W / 100 > 136 ? '<br>harvest ' + esc(harvestOf(r, o.iso).replace(/^All/, 'all')) : '') + '</small></li>'; };
    if (oth.share < 0.5) oth = null;
    var key = known && A.total + A.show.watch >= 1 ? LVS.filter(function (l) { return A.by[l] > 0.05; }).map(function (l) { return '<span><i style="background:' + FSCrop.colour[l] + '"></i>' + word(l) + '</span>'; }).join('') + '<span><i class="is-0"></i>Not flagged</span>' + (hatch ? '<span><i class="is-u"></i>Not tracked</span>' : '') : '';
    return '<figure class="cx-exp"><figcaption>Share of world exports, ' + r.mx.year + key + '</figcaption><ol>' + big.map(function (o) { return seg(o, clink(o.iso)); }).join('') + (oth ? seg(oth, 'Others') : '') + '</ol>' + newer(r, big) + '</figure>';
  }
  /* The first rows, the rest behind a button, so a figure in the text can be checked against the rows. */
  function rows5(L, what) {
    return '<tbody>' + L.slice(0, 5).join('') + '</tbody>' + (L.length > 5 ? '<tbody data-more hidden>' + L.slice(5).join('') + '</tbody>' : '') + '</table>' + (L.length > 5 ? '<button type="button" class="cx-more" aria-expanded="false" data-cpmore="Show all ' + L.length + ' ' + what + '">Show all ' + L.length + ' ' + what + '</button>' : '');
  }
  function trade(r, X, B, A, noRule) {
    var mx = r.mx, name = K.lower(r.m), o = { id: 'cp-s-trade', nav: 'Trade' };
    if (!mx && S.st.tm !== 'ok') return Object.assign(o, { label: 'Who ships it', html: K.failed('tm') });
    if (!mx) {
      var com = typeof _beefData === 'function' ? (_beefData() || {})[r.m.dataKey] : null, fl = com && Array.isArray(com.flows) ? com.flows.slice().sort(function (a, b) { return (b.value || 0) - (a.value || 0); }) : [], kt = !com || /^kt/.test(com.unit || 'kt');
      if (!fl.length) return noRule ? Object.assign(o, { label: 'Export rules', html: noRule }) : null;
      return Object.assign(o, { label: 'Largest flow on file: ' + esc(K.cname(fl[0].from)) + ' to ' + esc(K.cname(fl[0].to)), html: '<table class="cp-mini cx-flows"><thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col" class="n">' + (kt ? 'MT' : esc(com.unit)) + '</th><th scope="col">Basis</th></tr></thead>'
        + rows5(fl.slice(0, 10).map(function (f) { return '<tr><td>' + clink(f.from) + '</td><td>' + clink(f.to) + '</td><td class="n">' + (kt ? Math.round((f.value || 0) * 1000) : Number(f.value || 0)).toLocaleString('en-GB', { maximumFractionDigits: 1 }) + '</td><td class="cp-mute">' + (f.kind === 'observed' ? 'observed' : 'modelled') + '</td></tr>'; }), 'flows') + noRule,
        prov: 'FoodShield trade file, collected by hand; FAOSTAT\'s trade matrix does not cover this commodity.' });
    }
    var maxE = X[0] ? X[0].share : 1, known = r.sup && r.m.dataKey !== 'pulses', rep = 0, hv = r.sup && X.some(function (o) { return harvestOf(r, o.iso); });
    var thin = function (iso, t) { var cv = coverage(iso, r.m.dataKey, t); if (cv == null || cv >= 0.5) return ''; rep++; return ' <span class="cp-rep" title="' + esc('The trade matrix sees ' + Math.round(cv * 100) + '% of the USDA import estimate') + '">partial</span>'; };
    var ex = X.map(function (o) {
      return '<tr><td>' + clink(o.iso) + '<small class="cp-ph">' + K.tonnes(o.t) + (harvestOf(r, o.iso) ? ', harvest ' + esc(harvestOf(r, o.iso)) : '') + '</small></td><td class="n cp-hm">' + K.tonnes(o.t) + '</td><td class="cp-share"><span class="cp-shb"><i class="cx-sh' + (known && unread(o) ? ' is-u' : '') + '" style="width:' + Math.max(2, 100 * o.share / maxE).toFixed(1) + '%">' + LVS.map(function (l) { return o.by[l] > 0.05 ? '<u style="width:' + (100 * o.by[l] / o.share).toFixed(1) + '%;background:' + FSCrop.colour[l] + '"></u>' : ''; }).join('') + '</i></span><span class="cp-shn">' + share(o.share) + '</span></td>'
        + (r.sup ? '<td>' + (o.level == null ? '<span class="cp-mute">' + (resells(r, o.iso) ? 'Resells, not grown there' : 'Not tracked') + '</span>' : o.rest ? '<span class="cp-mute">' + cap(o.rest) + '</span>' : RANK[o.level] != null ? K.lv(o.level) : '<span class="cp-mute">' + word(o.level) + '</span>') + '</td>' : '') + (hv ? '<td class="cp-hm">' + (esc(harvestOf(r, o.iso)) || '<span class="cp-mute">-</span>') + '</td>' : '') + '</tr>'; });
    var buy, cap1;
    if (B.length) {
      cap1 = 'Who depends on the stressed fields';
      buy = '<table class="cp-mini cx-buy"><thead><tr><th scope="col">Buyer</th><th scope="col" class="n">Of its imports, on stressed fields</th><th scope="col">Bought from flagged countries, ' + mx.year + '</th><th scope="col" class="n cp-hm">MT, ' + mx.year + '</th></tr></thead>'
        + rows5(B.map(function (b) { var it = mx.top_importers.find(function (e) { return e.iso === b.iso; }); return '<tr><td>' + clink(b.iso) + '<small class="cp-ph">' + K.tonnes(b.t) + '</small></td><td class="n"><b>' + (b.hit >= 1 ? 'about ' + Math.round(Math.min(100, b.hit)) + '%' : 'not known') + '</b></td><td>' + b.from.slice(0, 2).map(function (f) { return clink(f.iso) + ' <span class="cp-num">' + share(f.share) + '</span>'; }).join(', ') + (b.from.length > 2 ? ' <span class="cp-mute">and ' + (b.from.length - 2) + ' more</span>' : '') + (it ? thin(b.iso, it.t) : '') + '</td><td class="n cp-hm">' + K.tonnes(b.t) + '</td></tr>'; }), 'buyers');
    } else {
      cap1 = 'Who buys it';
      var big = {}; (mx.flows || []).forEach(function (f) { if (!big[f.to] || f.share_of_importer_pct > big[f.to].share_of_importer_pct) big[f.to] = f; });
      buy = '<table class="cp-mini cx-buy"><thead><tr><th scope="col">Country</th><th scope="col" class="n">Imports</th><th scope="col">Main supplier, share</th></tr></thead>'
        + rows5(mx.top_importers.map(function (e) { var f = big[e.iso]; return '<tr><td>' + clink(e.iso) + '</td><td class="n">' + K.tonnes(e.t) + '</td><td>' + (f && f.share_of_importer_pct != null ? clink(f.from) + ' <span class="cp-num">' + Math.round(f.share_of_importer_pct) + '%</span>' : f ? 'share not known' : '-') + thin(e.iso, e.t) + '</td></tr>'; }), 'buyers');
    }
    var s3 = X.slice(0, 3).reduce(function (a, o) { return a + o.share; }, 0);
    o.buy = { id: 'cp-s-buy', label: cap1, html: buy, prov: 'FAOSTAT trade matrix ' + mx.year + '.' + (B.length ? ' On stressed fields: what a buyer takes from a flagged country, times the part of that country\'s crop area at ' + word('monitor') + ' or higher. It assumes exports come evenly from all fields.' : '') + (rep ? ' "Partial": the matrix sees under half of that country\'s imports.' : '') };
    o.label = X.length ? 'Where it comes from: ' + esc(K.cname(X[0].iso)) + ' ' + ((mx.exporters_not_reporting || []).indexOf(X[0].iso) >= 0 ? 'at least ' : '') + share(X[0].share) + (X.length > 2 ? ', top three ' + Math.round(s3) + '%' : '') : 'Who ships it';
    o.html = bar(r, X, A) + noRule; o.all = '<details class="cp-fold"><summary>All ' + X.length + ' sellers</summary><table class="cp-mini cx-sell"><thead><tr><th scope="col">Country</th><th scope="col" class="n cp-hm">Exports</th><th scope="col">Share of world exports</th>' + (r.sup ? '<th scope="col">Crop now</th>' : '') + (hv ? '<th scope="col" class="cp-hm">Next harvest</th>' : '') + '</tr></thead><tbody>' + ex.join('') + '</tbody></table></details>';
    o.prov = 'FAOSTAT trade matrix ' + mx.year + '.' + (known && A.total + A.show.watch >= 1 ? ' Colour: the part of that country\'s crop area that is flagged. Early warning uses each buyer\'s newest filing, often a year later, so a share can differ there.' : '');
    return o;
  }

  /* ---------- fields ---------- */
  /* "30-day rain extremely dry (SPI -2.9)" says little; the same reading in millimetres is on the row. */
  var BOILER = /\s*(?:From space the plants do not look weaker than usual|Not a warning:[^.]*|One reading only,[^.]*|The harvest of [^.]*? is the one that can suffer)\./g;
  var WATER = /([A-Z][a-z]{2}(?: \d{4})?(?:-[A-Z][a-z]{2})? \d{4}): rain and soil water fell (\d+) mm short of the (\d+) mm [^;.]*?needs?; (none|\d+ mm short) is usual\.?(\s*(?:Only \d+ of \d+ years?|No year)[^.]*\.)?/;
  function reading(g) {
    var raw = String(g.reason || '');
    if (/Our own readings show no trouble/.test(raw)) return 'Named in the news report. Our own readings are normal there.';
    /* The outside report that raised the level is printed once for the country; the row holds our own reading. */
    var own = raw.split('Our own reading agrees: '), txt = (own[1] || raw).replace(BOILER, '').replace(/Rain in the last 30 days was normal or better, but the months before it already set this harvest\./, 'Recent rain came too late.').trim();
    /* Water balance first: what fell short, what is usual, how rare. A shortfall of 0 says nothing. */
    var wb = WATER.exec(txt), fell = function (sep) { return wb[1] + ': ' + wb[2] + ' mm short of the ' + wb[3] + ' mm the crop needs' + sep + ' usually ' + wb[4] + '.' + (wb[5] || '').replace(/^\s*/, ' ').replace(/\s+$/, ''); };
    if (wb && +wb[2] > 0 && !/No unusual water shortage|^Rain was short/.test(txt) && txt.indexOf(wb[0]) < 120) return fell(';');
    if (wb) txt = txt.replace(wb[0], +wb[2] > 0 ? fell(',') : '').replace(+wb[2] > 0 ? '' : /No unusual water shortage\./, '').trim();
    if (!txt) return 'No unusual water shortage.';
    /* The clauses that count towards the level, the one the cause line is built on first. A reading the monitor set aside is left out. */
    var side = (g.driver || {}).side, all = String((window.FSEffect && FSEffect.noChance ? FSEffect.noChance(txt) : txt) || '').split(/;\s*/), on = all.filter(function (c) { return !ASIDE.test(c) && Object.keys(SIGN).some(function (k) { return SIGN[k].test(c); }); });
    var past = (g.driver || {}).when === 'earlier', at = function (c) { return (SIGN[side] && !SIGN[side].test(c) ? 4 : 0) + (/^root-zone/i.test(c) ? 2 : 0) + (past && !/in the 30 days to|during /.test(c) ? 1 : 0); };
    on = on.map(function (c, i) { return { c: c, k: at(c), i: i }; }).sort(function (a, b) { return a.k - b.k || a.i - b.i; }).map(function (x) { return x.c; });
    var one = /rests on one signal \(([^)]*)\)/.exec(raw);
    return (on.length ? on.slice(0, 3) : all.slice(0, 1)).map(function (c) { return cap(clause(g, c)); }).map(function (t) { return t.replace(/\.+$/, ''); }).join('. ') + (one ? '. No other signal confirms it.' : '.');
  }
  var ASIDE = /not scored|no longer counts|does not set|never sets|level unchanged|counts? only|soil counts|^El Niño/i;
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
  /* One row per country, closed: level, share of exports, share of crop area flagged, cause, the harvest it hits. */
  function countryRow(r, c) {
    var x = c.x, L = regsOf(r, x).sort(function (a, b) { return RANK[a.level] - RANK[b.level] || (b.id === x.driver) - (a.id === x.driver) || (b.share_of_national || 0) - (a.share_of_national || 0); });
    var f = (x.effect || {}).flagged_share_pct, multi = r.sup.crops.length > 1, known = r.m.dataKey !== 'pulses';
    var cell = function (k, t) { return '<span class="cx-c-' + k + '">' + t + '</span>'; };
    var head = cell('lv', K.lv(x.level)) + '<b class="cx-c-n">' + esc(K.cname(x.iso)) + (multi ? ', ' + esc(String(x.crop_label || x.crop).toLowerCase()) : '') + '</b>'
      + cell('ex', known && c.share ? share(c.share) + ' of exports' : '') + cell('fl', f ? f + '% of its crop at Early sign or higher' : '') + cell('why', esc(causeShort(L))) + cell('hv', esc(harvestHit(r, x)));
    /* A sentence every region repeats is said once, above the table. */
    var parts = L.map(function (g) { return reading(g).split(/(?<=\.)\s+(?=[A-Z])/); }), common = parts.length > 1 ? parts[0].filter(function (s) { return parts.every(function (p) { return p.indexOf(s) >= 0; }); }) : [];
    var rows = L.slice(0, 8).map(function (g, i) {
      var rest = parts[i].filter(function (s) { return common.indexOf(s) < 0; }).join(' ');
      return '<tr><th scope="row">' + K.regLink(g) + '</th><td data-l="Level">' + K.lv(g.level) + K.chance([g]) + '</td><td class="cx-why" data-l="Reading">' + (rest ? esc(rest) : '<span class="cp-mute">As above</span>') + '</td><td class="n" data-l="Of national area">' + (g.share_of_national ? (g.share_of_national < 1 ? 'under 1%' : Math.round(g.share_of_national) + '%') : '-') + '</td></tr>';
    }).join('');
    var seen = {}, wit = L.map(function (g) { return g.witness; }).filter(function (w) { return w && !seen[w.url] && (seen[w.url] = 1); }).map(function (w) {
      var rep = (S.reports || []).filter(function (p) { return p.url === w.url && p.iso === x.iso; })[0];
      return '<p>' + repLink(w) + (rep ? ': ' + esc(claim(rep)) + '.' : ' also names trouble here.') + '</p>';
    }).join('');
    var why = FSEffect.cause(x), h = (x.effect || {}).harvest, past = h && h.linked && h.fits !== 'no' ? '<p>Past weak seasons ended ' + Math.abs(Math.round(h.mean_pct)) + '% ' + (h.mean_pct < 0 ? 'below' : 'above') + ' trend (' + h.below + ' of ' + h.low_n + ' below). ' + esc(cap(K.seasonNote(x.effect))) + '.</p>' : '';
    return '<details class="cx-cd"><summary>' + head + '</summary><div class="cx-cd-b">' + (why ? '<p>' + esc(why) + (common.length ? ' ' + esc(common.join(' ')) : '') + '</p>' : common.length ? '<p>' + esc(common.join(' ')) + '</p>' : '') + wit + past
      + '<table class="cx-places"><thead><tr><th scope="col">Place</th><th scope="col">Level</th><th scope="col">Reading</th><th scope="col" class="n">Of national area</th></tr></thead><tbody>' + rows + '</tbody></table>'
      + (L.length > 8 ? '<p>' + many(L.length - 8, 'more flagged place', 'more flagged places') + ': ' + L.slice(8).map(K.regLink).join(', ') + '</p>' : '') + '</div></details>';
  }
  var asOf = function (k) { return ((((S.cs || {})._meta || {}).as_of) || {})[k]; };
  function fields(r) {
    var o = { id: 'cp-s-where', nav: 'Fields' }, sp = r.sup;
    if (r.supWait) return Object.assign(o, { label: 'Fields', html: r.supWait === 'failed' && S.st.cs === 'ok' ? '<p class="cp-quiet">The crop monitor file has no rows for this crop.</p>' : K.failed('cs') });
    if (!sp || !sp.rows.length) return null;   // the lede already says that nothing is flagged
    var nf = sp.regs.filter(function (g) { return RANK[g.level] != null; }).length, nd = sp.regs.filter(function (g) { return g.level === 'no_data'; }).length;
    var C = ranked(r).map(function (c) { return countryRow(r, c); });
    o.label = nf + ' of ' + sp.areas + ' growing regions flagged, in ' + many(K.isos(sp.rows).length, 'country', 'countries');
    o.html = C.slice(0, 5).join('') + (C.length > 5 ? '<details class="cp-fold"><summary>' + (C.length - 5) + ' more ' + (r.m.dataKey === 'pulses' ? 'flagged crops' : C.length === 6 ? 'country' : 'countries') + '</summary>' + C.slice(5).join('') + '</details>' : '');
    o.prov = 'NOAA STAR to ' + esc(day(asOf('vhi'))) + ', CHIRPS rain to ' + esc(day(asOf('rain'))) + ', observed.' + (nd ? ' ' + many(nd, 'region has', 'regions have') + ' no reading.' : '');
    return o;
  }

  /* ---------- price, and what is in store ---------- */
  var M1 = function (kt) { return (kt / 1000).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 }); };
  /* Stocks by season (USDA): the sentence, and the table behind a fold. */
  function balance(r) {
    var b = bal(r) || psdBalance(r), n = K.lower(r.m);
    if (!b) return K.BRIEF[r.m.dataKey] && S.st.briefs !== 'ok' && r.m.cat !== 'INPUT' ? { line: K.failed('briefs') } : null;
    var avg = b.stocks_to_use_5y_avg_pct, d = b.only ? 0 : b.stocks_to_use_pct - avg, H = b.history || [];
    var head = 'Stocks: ' + b.stocks_to_use_pct.toFixed(1) + '% of a year\'s use';
    var line = 'World stocks at the end of ' + esc(b.marketing_year) + ' cover ' + b.stocks_to_use_pct.toFixed(1) + '% of a year\'s use' + (b.only ? '' : Math.abs(d) < 1 ? ', near the five-year average of ' + avg.toFixed(1) + '%' : ', ' + (d < 0 ? 'below' : 'above') + ' the five-year average of ' + avg.toFixed(1) + '%') + '.';
    var acct = '<table class="cp-mini cx-acct"><caption>World balance, ' + esc(b.marketing_year) + ', million MT</caption><tbody>' + [['Production', b.production], ['Use', b.consumption], ['Exports', b.exports], ['Stocks at the end', b.ending_stocks]].filter(function (x) { return x[1] > 0; }).map(function (x) { return '<tr><th scope="row">' + x[0] + '</th><td class="n">' + M1(x[1]) + '</td></tr>'; }).join('') + '</tbody></table>';
    var cols = function (label, f, fmt, a) {
      var v = H.map(function (h) { return h[f]; }), mx = Math.max.apply(null, v.concat(a || 0));
      return '<tr><th scope="row">' + label + '</th>' + H.map(function (h, i) { return '<td' + (i === H.length - 1 ? ' class="is-now"' : '') + '><span class="cx-col"><i style="height:' + (100 * h[f] / mx).toFixed(1) + '%"></i>' + (a ? '<u style="bottom:' + (100 * a / mx).toFixed(1) + '%"></u>' : '') + '</span>' + fmt(h[f]) + '</td>'; }).join('') + '</tr>';
    };
    var tbl = '<div class="cx-bal">' + (H.length > 2 ? '<div><table class="cx-hist"><thead><tr><td></td>' + H.map(function (h) { return '<th scope="col">' + esc(h.my).replace('/', '/<wbr>') + '</th>'; }).join('') + '</tr></thead><tbody>' + cols('Stocks, % of a year\'s use', 'stocks_to_use_pct', function (v) { return v.toFixed(1) + '%'; }, avg) + cols('Production, million MT', 'production', M1) + '</tbody></table><p class="cx-hk"><span><u></u>five-year average, ' + avg.toFixed(1) + '%</span><span><i></i>USDA projection</span></p></div>' : '') + acct + '</div>';
    var src = b.only ? 'USDA PSD, sum of the country rows on file; a projection. No earlier seasons are on file for ' + esc(n) + '.' : 'USDA PSD, ' + esc(day(b.as_of)) + '; ' + esc(b.marketing_year) + ' projected.' + (/Converted[^.]*\./.test(b.basis) ? ' ' + esc(/Converted[^.]*\./.exec(b.basis)[0]) : '');
    return { head: head, line: '<p class="cx-line">' + line + '</p>', fold: '<details class="cp-fold"><summary>World balance and past seasons</summary>' + tbl + '<p class="cp-prov">' + src + '</p></details>' };
  }
  /* Cocoa has no USDA balance; the ICCO production and grindings in commodity_flows.json are dated and sourced. */
  function cocoaBalance(r) {
    var cf = r.m.dataKey === 'cocoa' && typeof _beefData === 'function' ? (_beefData() || {}).cocoa : null, g = cf && cf.global;
    if (!g || !g.src || !Array.isArray(g.years) || !Array.isArray(g.production) || !Array.isArray(g.consumption)) return '';
    var i = g.years.length - 1, y = g.years[i], gap = g.production[i] - g.consumption[i], f = function (kt) { return (kt / 1000).toFixed(2); };
    return '<p class="cx-line">' + esc(String(g.src).toUpperCase()) + ', ' + y + '/' + String(y + 1).slice(2) + ' cocoa year: ' + f(g.production[i]) + ' million MT grown, ' + f(g.consumption[i]) + ' million MT ground, a ' + f(Math.abs(gap)) + ' million MT ' + (gap >= 0 ? 'surplus' : 'shortfall') + '.</p>';
  }
  function price(r) {
    var p = r.p, o = { id: 'cp-s-price', nav: 'Price' }, bc = brief(r), B = balance(r), loc = local(r);
    var tail = (B ? B.line + (B.fold || '') : '') + cocoaBalance(r);
    if (!p) o.nav = B && B.head ? 'Stocks' : r.loc ? 'Local prices' : 'Balance';
    if (!p) {
      if (!B && !loc && !tail) return null;
      o.label = B && B.head ? B.head : r.loc ? 'Local prices: median ' + pct(r.loc.median) + ' in a year' : B ? 'Stocks' : 'World balance';
      return Object.assign(o, { html: tail + loc });
    }
    var c = CmdChart.model(p, { enso: K.ENSO[r.m.dataKey] ? CmdChart.ensoSpans(S.enso) : [], meas: CmdChart.measures(K.lower(r.m), p.month).spans }), e = c && c.pts[c.pts.length - 1], y = p.chg12;
    o.label = 'Price: ' + K.money(p, p.value) + (y == null ? '' : Math.abs(y) < 0.5 ? ', flat in a year' : ', ' + (y > 0 ? 'up ' : 'down ') + Math.abs(y).toFixed(1) + '% in a year');
    var up = p.H.slice().sort(function (a, b) { return b.value - a.value; }), hi = up[0], lo = up[up.length - 1];
    var pos = e && e.hi != null ? (e.v > e.hi ? 'Above' : e.v < e.lo ? 'Below' : 'Inside') + ' the ' + c.from + '-' + c.to + ' range for ' + K.MON[+e.month.slice(5) - 1] + '. ' : '';
    var mode = S.chartMode === '5y' ? '5y' : '12m';
    var chart = c ? '<div class="cx-price"><div class="cp-seg" role="group" aria-label="Chart period"><button type="button" data-cpmode="12m" aria-pressed="' + (mode === '12m') + '">12 months against ' + c.from + '-' + c.to.slice(2) + '</button><button type="button" data-cpmode="5y" aria-pressed="' + (mode === '5y') + '">5 years</button></div>'
      + '<figure class="cp-chart" data-cpchart="1" data-mode="' + mode + '"><div class="cp-svg"></div><div class="cp-tip" hidden></div><figcaption class="cp-legend"></figcaption></figure></div>' : '';
    /* The brief also rates single points as "early warning"; this page has the field reading by area, so that driver is left out. */
    var dr = ((bc && bc.drivers) || []).filter(function (d) { return d.direction !== 'watch' && d.source !== 'FoodShield early warning'; });
    var li = dr.filter(function (d) { return d.basis !== 'modelled'; }).map(driver).concat(dr.filter(function (d) { return d.basis === 'modelled'; }).map(driver));
    o.html = '<p class="cx-line">' + pos + 'High ' + K.money(p, hi.value).replace('/MT', '') + ' (' + esc(mon(hi.month)) + '), low ' + K.money(p, lo.value).replace('/MT', '') + ' (' + esc(mon(lo.month)) + ').'
      + (r.live.length > 1 ? ' ' + r.live.slice(1).map(function (s) { return esc(s.label) + ' ' + K.money(s, s.value) + ', ' + pct(s.chg12) + ' in a year'; }).join('; ') + '.' : '') + '</p>' + chart + tail
      + (li.length ? '<details class="cp-fold"><summary>What could move it</summary><ul class="cx-drv">' + li.join('') + '</ul></details>' : '') + loc;
    o.prov = (p.label ? esc(p.label) + '. ' : '') + 'World Bank Pink Sheet, ' + esc(mon(p.month)) + ', monthly averages, observed.';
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
    return '<details class="cp-fold"><summary>Local market prices: median ' + pct(r.loc.median) + ' in a year across ' + r.loc.rows.length + ' countries</summary><table class="cp-mini"><thead><tr><th scope="col">Country</th><th scope="col" class="n">Nominal</th><th scope="col" class="n">Real</th><th scope="col">Month</th></tr></thead><tbody>'
      + r.loc.rows.slice(0, 10).map(function (x) { return '<tr><td>' + clink(x.iso) + '</td><td class="n">' + pct(x.yoy) + '</td><td class="n cp-mute">' + (x.real != null ? pct(x.real) : '-') + '</td><td class="cp-mute">' + esc(mon(x.month)) + '</td></tr>'; }).join('')
      + '</tbody></table><p class="cp-prov">FAO GIEWS FPMA, local currency, largest moves first' + (r.loc.partial ? '; some batches did not load, so countries are missing' : '') + '.</p></details>';
  }

  /* ---------- the largest producers (foot of the page) and the map in the head ---------- */
  function fillMap(root, r, regs, tries) {
    var fig = root.querySelector('[data-cpgrow]'); if (!fig || !fig.isConnected) return;
    var P = production(r.m), name = K.lower(r.m), side = root.querySelector('[data-cpprod]');
    if (P && P.pending) {
      if ((tries || 0) < 30) { setTimeout(function () { fillMap(root, r, regs, (tries || 0) + 1); }, 500); return; }
      P = production(r.m, true);   // USDA PSD never arrived (15 s): the commodity_flows rows, else nothing
    }
    if (!P && !regs.length) { fig.parentNode.classList.add('is-one'); fig.remove(); return; }
    if (P && side) {
      var T = P.rows.slice(0, 8);
      side.innerHTML = '<table class="cp-mini"><caption>Largest producers, ' + esc(P.year) + '</caption><thead><tr><th scope="col">Country</th><th scope="col" class="n">Million MT</th><th scope="col">' + (P.over ? 'Share of those listed' : 'Share of world') + '</th></tr></thead><tbody>'
        + T.map(function (x) { return '<tr><td>' + (x.iso === 'EU27' ? 'EU-27' : clink(x.iso)) + (x.mod ? ' <span class="cp-mute">modelled</span>' : '') + '</td><td class="n">' + (x.kt / 1000).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: x.kt < 1000 ? 2 : 1 }) + '</td><td class="cp-share"><span class="cp-shb"><i style="width:' + Math.max(2, Math.min(100, x.share)).toFixed(0) + '%"></i></span><span class="cp-shn">' + share(x.share) + '</span></td></tr>'; }).join('')
        + '</tbody></table>' + provNote(esc(P.src) + (P.psd ? '; ' + esc(P.year) + ' is a projection.' : '.') + ' ' + esc(P.note));
    }
    fig.querySelector('figcaption').innerHTML = CmdChart.growsKey(P, regs);
    fig._tags = r.sup ? ranked(r).slice(0, 5).map(function (c) { return { iso: c.x.iso, crops: [c.x.crop], text: K.cname(c.x.iso) }; }) : [];
    CmdChart.grows(fig, P, regs, name);
  }

  /* ---------- page ---------- */
  function render(root, dk) {
    var m = K.meta(dk); if (!m) return;
    var r = K.row(m), c = r.sup && r.sup.crops, regs = c ? r.sup.regs : [], X = exporters(r), B = buyers(r), A = atRisk(r, X), nb = K.neighbours(dk);
    var step = function (x, k) { return x ? '<a class="cx-step is-' + k + '" href="' + esc(K.href(x.dataKey)) + '" data-cpgo="' + esc(x.dataKey) + '"><span class="sr-only">' + (k === 'prev' ? 'Previous commodity: ' : 'Next commodity: ') + '</span>' + esc(K.title(x)) + '</a>' : ''; };
    var rules = CmdRisk.rules(r), rp = reported(r)[0], T = trade(r, X, B, A, rules.line || ''), F = fields(r);
    /* One section per question: the flagged countries stand under the export bar that shows them. */
    if (T && F && T.all) { T.html += '<h4 class="cx-h4">' + F.label + '</h4>' + F.html + T.all; T.prov += ' Fields: ' + F.prov; F = null; } else if (T && T.all) T.html += T.all;
    var secs = [T, F, T && T.buy, price(r), rules.sec, CmdRisk.news(r, rp ? rp.url : '')].filter(Boolean);
    var fold = function (t, html) { return html ? '<details class="cp-fold cx-foot"><summary>' + t + '</summary>' + html + '</details>' : ''; };
    root.innerHTML = '<article class="cp cx" aria-labelledby="cp-title"><nav class="cx-top" aria-label="Commodities"><a class="cp-back" href="' + esc(typeof cleanPaths === 'function' && !cleanPaths() ? '?tab=commodities' : '/commodities') + '" data-cpback>All commodities</a><span>' + step(nb.prev, 'prev') + step(nb.next, 'next') + '</span></nav>'
      + '<header class="cx-head"><div class="cx-lead"><div><h2 id="cp-title" tabindex="-1">' + esc(K.title(m)) + '</h2>' + (m.covers && m.covers.replace(/\.$/, '').toLowerCase() !== K.title(m).toLowerCase() ? provNote(esc(m.covers)) : '') + '<p class="cx-ans">' + answer(r, A) + '</p>' + points(r, X, B, A) + '</div><figure class="cp-map" data-cpgrow="1"><div class="cp-mapsvg"></div><figcaption></figcaption></figure></div></header>'
      + secs.map(function (s) { return '<section class="cx-sec" id="' + s.id + '" aria-labelledby="' + s.id + '-h"><h3 id="' + s.id + '-h">' + s.label + '</h3>' + (s.html || '') + (s.prov ? provNote(s.prov) : '') + '</section>'; }).join('')
      + '<div class="cx-folds">' + fold('Season and weather risk', CmdRisk.season(r, X)) + fold('Sources and method', (r.sup ? '<div class="cb-lv"><h4>What the levels mean</h4>' + FSEffect.key() + '</div>' : '') + '<div class="cx-prod" data-cpprod="1"></div>' + CmdRisk.method(r, production(m))) + '</div></article>';
    var fig = root.querySelector('[data-cpchart]'), pr = secs.filter(function (s) { return s._chart; })[0]; if (fig && pr) { fig._m = pr._chart; CmdChart.draw(fig); }
    fillMap(root, r, regs, 0);
  }
  window.CmdDetail = { render: render, coverage: coverage, strip: strip, exporters: exporters, buyers: buyers, atRisk: atRisk, reading: reading, production: production, reported: reported, claim: claim, hit: hit };
})();
