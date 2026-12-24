/* FoodShield - Commodities tab, the commodity page (window.CmdDetail). Loaded by js/cmd-page.js on first open.
   Reads like an analyst's brief, in this order:
     header      name, price now with 1- and 12-month change, one verdict sentence
                 (what moved, what is happening alongside it, who is exposed);
     Price       lead chart (js/cmd-chart.js), drivers from the rule-based market brief, local prices folded;
     Supply now  producing areas ranked by crop-monitor level, season strip, next harvest, linked to the region views;
     Trade       exporters, importers (main supplier; "reported only" when the matrix covers under half of USDA's
                 import estimate), corridor map, lines only;
     Risks, What to watch, Headlines (js/cmd-risk.js); one Method fold.
   Each block opens with one verdict line and closes with one provenance line. A section nobody covers keeps its slot
   with a one-line state, so every commodity page has the same rhythm. */
(function () {
  'use strict';
  var K = window.CmdKit; if (!K) return;
  var esc = K.esc, pct = K.pct, mon = K.mon, day = K.day, clink = K.clink, S = K.S, cleanPlace = K.cleanPlace;
  /* A source footnote over 35 words goes into a closed fold. */
  var provNote = function (h) {
    var n = String(h).replace(/<[^>]*>/g, ' ').split(/\s+/).filter(Boolean).length;
    return n > 35 ? '<details class="cp-fold cp-provfold"><summary>Sources and method</summary><p class="cp-prov">' + h + '</p></details>' : '<p class="cp-prov">' + h + '</p>';
  };
  /* Plain words beside the index: "VHI under 40" reads "vegetation stressed (VHI under 40)". */
  var plainReason = function (t) {
    return String(t).replace(/\bVHI under (\d+)/g, function (m, n, off, str) { return /stressed \($/i.test(str.slice(Math.max(0, off - 12), off)) ? m : 'vegetation stressed (VHI under ' + n + ')'; });
  };
  var sec = function (o, extraCls) {
    return '<section class="cp-sec' + (extraCls ? ' ' + extraCls : '') + '" id="' + o.id + '" aria-labelledby="' + o.id + '-h"><div class="cp-sl"><h3 id="' + o.id + '-h">' + esc(o.label) + '</h3>'
      + (o.verdict ? '<p class="cp-vl">' + (o.plainVerdict ? esc(o.verdict) : o.verdict) + '</p>' : '') + (o.prov ? provNote(o.prov) : '') + '</div><div class="cp-sr">' + (o.html || '') + '</div></section>';
  };
  var list = function (a) { return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0] || ''; };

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
  /* Countries at the worst level, the biggest exporters first. */
  function worst(r) {
    var sp = r.sup, xs = {}; ((r.mx && r.mx.top_exporters) || []).forEach(function (e) { xs[e.iso] = e.share_pct; });
    return sp.rows.filter(function (x) { return x.level === sp.worst; }).sort(function (a, b) { return (xs[b.iso] || 0) - (xs[a.iso] || 0); }).filter(function (x, i, l) { return l.findIndex(function (y) { return y.iso === x.iso; }) === i; });
  }
  function regionsOf(r) { var c = r.sup && r.sup.crops; return c ? ((S.cs && S.cs.regions) || []).filter(function (x) { return c.indexOf(x.crop) >= 0; }) : []; }

  /* ---------- Where it grows: production by country ----------
     Grains and soybeans: USDA PSD production (LIVE.psd), the latest marketing year, stale rows dropped; the EU27 is one PSD
     row, so its members are hatched, never given a share. Everything else: the curated balances in commodity_flows.json
     (each row has its own source; "modeled" rows are drawn lighter and dashed), over that file's world total. */
  var PSDK = { wheat: 'wheat', maize: 'corn', rice: 'rice', soybeans: 'soybeans', barley: 'barley', sorghum: 'sorghum', millet: 'millet' };
  var GROWS = /^(wheat|maize|rice|soybeans|barley|sorghum|millet|palmoil|sugar|coffee|cocoa|tea|groundnuts|potatoes|cassava|bananas|citrus|apples|grapes|nuts|pulses|spices|vegetables|oilseeds|roots|sesame|coconutoil|soyoil|sunoil|rapeoil|oliveoil|vegoils)$/;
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
    return { rows: out, year: over && yrs.length ? yrTxt.slice(2, -1) : String(wy), src: SRC(g.src) + ' and national sources', over: over, partial: true, mod: out.some(function (x) { return x.mod; }),
      note: 'Production map: country rows from ' + list(srcs.slice(0, 5)) + yrTxt + (over
        ? '. They add up to more than the ' + SRC(g.src) + ' world total for ' + wy + ' (' + Math.round(sum).toLocaleString('en-GB') + ' kt against ' + Math.round(wt).toLocaleString('en-GB') + ' kt: different years and definitions), so each share is of their sum'
        : '; shares of the ' + SRC(g.src) + ' world total, ' + wy) + '. Countries missing from these rows are blank, not zero; rows the file marks modelled are drawn lighter and dashed.' };
  }
  var prodNote = function (r) { var P = production(r.m); return P && P.note ? ' ' + P.note : P && P.pending ? ' Production map: USDA PSD country rows (USDA estimates); the EU27 is one PSD row, so its member states are hatched.' : ''; };
  var verb = function (m) { return GROWS.test(m.dataKey) ? 'grows' : 'is produced'; };
  function growsFig() {
    return '<figure class="cp-map" data-cpgrow="1"><div class="cp-mapsvg"></div><figcaption></figcaption></figure>';
  }
  /* Fills the answer line and caption once PSD is in, then draws the map (js/cmd-chart.js grows). */
  function growsFill(root, r, regs, tries) {
    var fig = root.querySelector('[data-cpgrow]'); if (!fig || !fig.isConnected) return;
    var P = production(r.m), name = K.lower(r.m), lost = false;
    if (P && P.pending) {
      if ((tries || 0) < 30) { setTimeout(function () { growsFill(root, r, regs, (tries || 0) + 1); }, 500); return; }
      /* 2026-12-21 review: USDA PSD never arrived (15 s): fall back to the commodity_flows rows, else say so; never a blank map. */
      P = production(r.m, true); lost = !P;
    }
    if (!P && !regs.length && !lost) { fig.remove(); var w = root.querySelector('.cp-maps'); if (w) w.classList.add('is-one'); return; }
    var flagged = regs.filter(function (g) { return LV_SET[g.level]; }).length, ans = [];
    if (P) {
      var t3 = P.rows.slice(0, 3), s3 = t3.reduce(function (a, x) { return a + x.share; }, 0);
      ans.push(list(t3.map(function (x) { return x.iso === 'EU27' ? 'the EU27' : clink(x.iso); })) + (GROWS.test(r.m.dataKey) ? ' grow ' : ' produce ') + Math.round(s3) + '% of ' + (P.over ? 'the ' + esc(name) + ' on file' : 'world ' + esc(name)));
    }
    if (regs.length) ans.push(flagged + ' of the ' + regs.length + ' tracked ' + esc(name) + ' growing regions ' + (flagged === 1 ? 'is' : 'are') + ' flagged');
    var a = root.querySelector('[data-cpgrowa]'); if (a) a.innerHTML = ans.length ? ans.join('; ') + '.' : '';
    var cap = 'Where ' + esc(name) + ' ' + verb(r.m) + ': ' + (P ? (P.over ? 'share of the listed countries\' combined production (more than the world total on file), ' : 'share of world production, ') + esc(P.year) + ', ' + esc(P.src) : lost ? 'production by country did not load' : 'no production by country on file') + (regs.length ? '; boxes = tracked growing regions, coloured by today\'s level.' : '.')
      + (regs.length || lost ? '' : ' <span class="cp-mute">No growing regions are tracked for ' + esc(name) + ', so the map shows production only.</span>')

    fig.querySelector('figcaption').innerHTML = '<span class="cp-mapcap">' + cap + '</span>' + CmdChart.growsKey(P, regs.length > 0, regs.some(function (g) { return g.level === 'alert'; }));
    CmdChart.grows(fig, P, regs, name);
  }
  var LV_SET = { watch: 1, warning: 1, alert: 1 };

  /* ---------- header ---------- */
  function verdict(r, rs) {
    var p = r.p, name = K.title(r.m), sp = r.sup, why = [], out;
    if (p) out = esc(name) + ' is ' + (p.chg12 == null ? 'at ' + K.money(p, p.value) : (p.chg12 >= 0 ? 'up ' : 'down ') + pct(Math.abs(p.chg12)).replace('+', '') + ' on the year at ' + K.money(p, p.value)) + ' (' + esc(mon(p.month)) + ')';
    else out = esc(name) + (r.stopped ? ' has no current world price (series ended ' + esc(mon(r.stopped.month)) + ')' : ' has no world price benchmark');
    if (sp && sp.rows.length) { var w = worst(r); var wl = w.slice(0, 3).map(function (x) { return clink(x.iso); }); why.push(esc(FSCrop.word[sp.worst]).toLowerCase() + ' in ' + (w.length > 3 ? wl.join(', ') + ' and ' + (w.length - 3) + ' more' : list(wl))); }
    if (rs.on.length) why.push(list(rs.on.map(function (x) { return clink(x.iso); })) + ' export ' + (rs.on.length > 1 ? 'measures' : esc(String(rs.on[0].measure).replace(/^export\s+/, ''))) + ' in force');
    if (r.enso && r.enso.word && r.enso.regs.length && r.enso.word !== 'Low') why.push('El Niño years: ' + clink(r.enso.at) + ' harvest ' + pct(r.enso.min, 0) + ' on average (modelled or published)');
    /* Answer first: one short lede (price), then 2-4 bullets, so the header never runs past 35 words in one sentence. */
    out += '.';
    var cap = function (h) { return h.replace(/^([a-z])/, function (c) { return c.toUpperCase(); }); };
    var bul = why.map(cap);
    /* only a dependency whose coverage passes is stated as fact (2026-12-21) */
    var cmin = (window.FSTrade && FSTrade.COV_MIN) || 0.5;
    var dep = singles(r).filter(function (f) { var it = ((r.mx && r.mx.top_importers) || []).find(function (e) { return e.iso === f.to; }), cv = coverage(f.to, r.m.dataKey, it ? it.t : null); return cv == null || cv >= cmin; })[0];
    if (dep) bul.push('Largest importer relying on one supplier: ' + clink(dep.to) + ', ' + Math.round(dep.share_of_importer_pct) + '% of its imports from ' + clink(dep.from));
    else if (r.top) bul.push(clink(r.top.iso) + ' ships ' + Math.round(r.top.share_pct) + '% of world exports');
    /* The price row above already says the price and its change: the sentence shows only where there is no price row. */
    return (p ? '' : '<p class="cp-answer">' + out + '</p>') + (bul.length ? '<ul class="cp-bul cp-dh-bul">' + bul.slice(0, 4).map(function (b) { return '<li>' + b + '</li>'; }).join('') + '</ul>' : '');
  }
  function header(r, rs) {
    var m = r.m, p = r.p;
    var kv = p ? '<dl class="cp-dh-kv"><div><dt>' + esc(p.label) + ', ' + esc(mon(p.month)) + '</dt><dd class="cp-big">' + K.money(p, p.value) + '</dd></div><div><dt>1 month</dt><dd>' + K.chg(p.chg1) + '</dd></div><div><dt>12 months</dt><dd>' + K.chg(p.chg12) + '</dd></div></dl>' : '';
    return '<header class="cp-dh"><div class="cp-dh-main"><h2 id="cp-title">' + esc(K.title(m)) + (r.sup && r.sup.worst ? ' <span class="cp-dh-lv">' + K.lv(r.sup.worst) + '</span>' : '') + '</h2>' + kv + '</div><div class="cp-dh-why">' + verdict(r, rs) + '</div></header>';
  }

  /* ---------- Price ---------- */
  function price(r, rs) {
    var p = r.p, o = { id: 'cp-s-price', label: 'Price' }, B = K.briefs(), bc = B && K.BRIEF[r.m.dataKey] && B.crops && B.crops[K.BRIEF[r.m.dataKey]];
    if (!p) return Object.assign(o, { verdict: !LIVE.pink_sheet ? 'The World Bank price file did not load in this session; reload to retry.' : 'No world price benchmark' + (r.stopped ? ': the World Bank series for ' + esc(r.stopped.label) + ' ended ' + esc(mon(r.stopped.month)) : ' for ' + esc(K.lower(r.m))) + '.', html: local(r) });
    var c = CmdChart.model(p, { enso: K.ENSO[r.m.dataKey] ? CmdChart.ensoSpans(S.enso) : [], meas: CmdChart.measures(K.lower(r.m), p.month).spans }), e = c && c.pts[c.pts.length - 1];
    var pos = e && e.hi != null ? (e.v > e.hi ? 'above' : e.v < e.lo ? 'below' : 'inside') + ' its ' + c.from + '-' + c.to + ' ' + K.MON[+e.month.slice(5) - 1] + ' range' : null;
    var pc = bc && bc.price && bc.price.percentile_10y;
    var v = K.money(p, p.value) + ' in ' + esc(mon(p.month)) + (pos ? ', ' + esc(pos) : '') + (pc != null ? '; ' + pc + 'th percentile of the last 10 years' : '') + '.';
    var mode = S.chartMode === '5y' ? '5y' : '12m';
    var html = c ? '<div class="cp-seg" role="group" aria-label="Chart period"><button type="button" data-cpmode="12m" aria-pressed="' + (mode === '12m') + '">12 months against ' + c.from + '-' + c.to.slice(2) + '</button><button type="button" data-cpmode="5y" aria-pressed="' + (mode === '5y') + '">5 years</button></div>'
      + '<figure class="cp-chart" data-cpchart="1" data-mode="' + mode + '"><div class="cp-svg"></div><div class="cp-tip" hidden></div><figcaption class="cp-legend"></figcaption></figure>' : '';
    var dr = ((bc && bc.drivers) || []).filter(function (d) { return d.direction !== 'watch'; }).slice(0, 3);
    var drObs = dr.filter(function (d) { return d.basis !== 'modelled'; }), drScn = dr.filter(function (d) { return d.basis === 'modelled'; });
    if (drObs.length) html += '<h4>Drivers on file</h4><ul class="cp-bul">' + drObs.map(driver).join('') + '</ul>';
    if (drScn.length) html += '<div class="cp-scn"><h4>Scenario, not a forecast</h4><ul class="cp-bul">' + drScn.map(driver).join('') + '</ul></div>';
    if (r.live.length > 1) html += '<p class="cp-quiet">Also: ' + r.live.slice(1).map(function (s) { return esc(s.label) + ' ' + K.money(s, s.value) + ', ' + pct(s.chg12) + ' on the year'; }).join('; ') + '.</p>';
    html += local(r);
    o.prov = 'World Bank Pink Sheet monthly averages, nominal US dollars, observed; no futures feed.' + (dr.length ? ' Drivers: written rules in the market brief (USDA PSD, World Bank, the El Niño scenario), each tagged; not a forecast.' : '');
    o._chart = c;
    return Object.assign(o, { verdict: v, html: html });
  }
  /* One driver from the rule-based brief. Tagged observed or modelled; a modelled figure is rounded to whole numbers and the
     El Niño harvest model is called a scenario, never a forecast. A USDA estimate is the agency's own projection: tagged so. */
  function driver(d) {
    var model = d.basis === 'modelled', obs = d.basis === 'observed';
    var ev = K.dash(d.evidence).replace(/El Niño model/g, 'El Niño scenario');
    if (model) ev = ev.replace(/-\d[\d,]*\.\d+(?=%)/g, function (n) { return String(Math.round(parseFloat(n.replace(/,/g, '')))); }).replace(/(-?)(\d{1,3}(?:,\d{3})+|\d{4,})(\s*kt)/g, function (m, sg, n, u) { return sg + (Math.round(+n.replace(/,/g, '') / 100) * 100).toLocaleString('en-GB') + u; });
    var dir = d.direction === 'upward' ? 'Pushes price up' : d.direction === 'downward' ? 'Pushes price down' : d.direction;
    var tag = model ? 'modelled scenario' : obs ? 'observed' : 'modelled, USDA';
    return '<li class="cp-drv' + (model ? ' is-modelled' : '') + '"><span class="cp-tag' + (model || !obs ? ' is-modelled' : '') + '">' + tag + '</span> ' + esc(ev) + ' <span class="cp-mute cp-nw">(' + esc(dir.toLowerCase()) + ')</span></li>';
  }
  function local(r) {
    if (!r.loc) return K.LOCAL[r.m.dataKey] && S.st.fpma !== 'ok' ? K.failed('fpma') : '';
    return '<details class="cp-fold"><summary>Local market prices: median ' + pct(r.loc.median) + ' on the year across ' + r.loc.rows.length + ' countries</summary><table class="cp-mini"><thead><tr><th scope="col">Country</th><th scope="col" class="n">Nominal</th><th scope="col" class="n">Real</th><th scope="col">Month</th></tr></thead><tbody>'
      + r.loc.rows.slice(0, 10).map(function (x) { return '<tr><td>' + clink(x.iso) + '</td><td class="n">' + pct(x.yoy) + '</td><td class="n cp-mute">' + (x.real != null ? pct(x.real) : '-') + '</td><td class="cp-mute">' + esc(mon(x.month)) + '</td></tr>'; }).join('')
      + '</tbody></table><p class="cp-prov">FAO GIEWS FPMA, local currency, largest moves first' + (r.loc.partial ? '; some batches did not load, so countries are missing' : '') + '.</p></details>';
  }

  /* ---------- Supply now ---------- */
  function supply(r, regs) {
    var o = { id: 'cp-s-supply', label: 'Supply now' }, sp = r.sup, name = K.lower(r.m);
    if (r.supWait) return Object.assign(o, { html: r.supWait === 'failed' && S.st.cs === 'ok' ? '<p class="cp-quiet">The crop monitor file has no rows for this crop.</p>' : K.failed('cs') });
    if (!sp) return Object.assign(o, { verdict: r.m.cat === 'INPUT' ? esc(K.title(r.m)) + ' is a farm input: the crop monitor has no harvest reading; plant outages and export curbs come through Risks and Headlines.'
      : 'The crop monitor does not cover ' + esc(name) + '. It rates growing areas for ' + (window.FSCrop ? FSCrop.linkedCommodities().map(function (k) { var x = K.meta(k); return x ? K.link(x, K.lower(x)) : ''; }).filter(Boolean).join(', ') : 'the main staples') + '.' });
    /* Worst level first; within a level, the countries that matter most to world trade (FAOSTAT export share). */
    var xs = {}; ((r.mx && r.mx.top_exporters) || []).forEach(function (e) { xs[e.iso] = e.share_pct; });
    var LV = K.LV_ORD, fl = regs.filter(function (g) { return LV[g.level] != null; }).sort(function (a, b) { return LV[a.level] - LV[b.level] || (xs[b.iso] || 0) - (xs[a.iso] || 0) || (b.share_of_national || 0) - (a.share_of_national || 0); });
    var calm = regs.filter(function (g) { return g.level === 'none'; }).sort(function (a, b) { return (b.share_of_national || 0) - (a.share_of_national || 0); });
    var nd = regs.filter(function (g) { return g.level === 'no_data'; }).length;
    var n = K.isos(sp.rows).length;
    var v = n ? n + ' countr' + (n > 1 ? 'ies' : 'y') + ' flagged across ' + sp.areas + ' monitored growing areas; worst ' + esc(FSCrop.word[sp.worst]).toLowerCase() + ' in ' + list(worst(r).slice(0, 3).map(function (x) { return clink(x.iso); })) + '.'
      : sp.areas + ' ' + esc(name) + ' growing areas checked, none flagged.';
    var tr = function (g) {
      var why = cleanPlace(plainReason(K.dash(String(g.reason || '').split(/;\s*/)[0])).replace(/^[^:]*\(\d+(\.\d+)?% of crop area\):\s*/, ''));
      return '<tr><th scope="row">' + K.regLink(g) + '<small>' + clink(g.iso) + (xs[g.iso] >= 1 ? ' <span class="cp-num">' + Math.round(xs[g.iso]) + '% of world exports</span>' : '') + (g.share_of_national ? ' <span class="cp-num cp-mute">' + Math.round(g.share_of_national) + '% of national area</span>' : '') + '</small></th>'
        + '<td>' + K.lv(g.level) + (why ? '<small>' + esc(why) + '</small>' : '') + '</td><td class="cp-hm cp-season">' + (/^(.)\1{11}$/.test(g.season_strip || '') ? '<span class="cp-mute">year-round</span>' : window.FSSatCrops ? FSSatCrops.strip(g.season_strip) : '') + '</td><td class="cp-num">' + esc(g.next_harvest || '-') + '</td></tr>';
    };
    var head = '<thead><tr><th scope="col">Growing area</th><th scope="col">Condition</th><th scope="col" class="cp-hm">Season, today marked</th><th scope="col">Next harvest</th></tr></thead>';
    var html = fl.length ? '<table class="cp-mini cp-trt">' + head + '<tbody>' + fl.slice(0, 8).map(tr).join('') + '</tbody></table>'
      + (fl.length > 8 ? '<details class="cp-fold"><summary>' + (fl.length - 8) + ' more flagged areas</summary><table class="cp-mini cp-trt">' + head + '<tbody>' + fl.slice(8).map(tr).join('') + '</tbody></table></details>' : '') : '';
    if (calm.length) html += '<p class="cp-quiet">' + calm.length + ' other area' + (calm.length > 1 ? 's' : '') + ' checked, no flag' + (nd ? '; ' + nd + ' without a reading' : '') + '. Largest: ' + calm.slice(0, 5).map(function (g) { return K.regLink(g) + ' (' + esc(K.cname(g.iso)) + ')'; }).join(', ') + '.</p>';
    if (fl.length && window.FSSatCrops && FSSatCrops.stage) html += '<p class="cp-key cp-hm" aria-hidden="true">' + ['p', 'g', 'f', 'h'].map(function (k) { var s = FSSatCrops.stage[k]; return s ? '<span><i style="background:' + s[1] + '"></i>' + esc(s[0]) + '</span>' : ''; }).join('') + '<span><i class="k-now"></i>today</span></p>';
    return Object.assign(o, { verdict: v, html: html, prov: 'Crop monitor as of ' + esc(day(K.csAsOf())) + ': satellite vegetation health (NOAA STAR) and rain (CHIRPS), observed; open an area for its full reading.' });
  }

  /* ---------- What the warnings could do (2026-12-24): the shared effect row, then who else could supply ---------- */
  function atStake(r) {
    var o = { id: 'cp-s-effect', label: 'What it could do' }, sp = r.sup; if (!sp || !window.FSEffect) return null;
    var rows = FSEffect.flagged(function (x) { return sp.crops.indexOf(x.crop) >= 0; }), name = K.lower(r.m);
    if (!rows.length) return Object.assign(o, { verdict: 'No ' + esc(name) + ' crop is flagged, as of ' + esc(day(K.csAsOf())) + '.' });
    var sh = Math.round(rows.reduce(function (a, x) { return a + FSEffect.stake(x); }, 0)), bad = {}; rows.forEach(function (x) { bad[x.iso] = 1; });
    var alt = ((r.mx && r.mx.top_exporters) || []).filter(function (e) { return !bad[e.iso]; }).slice(0, 4).map(function (e) {
      var x = FSCrop.country(e.iso).filter(function (y) { return sp.crops.indexOf(y.crop) >= 0; })[0];
      return '<li>' + clink(e.iso) + ' <span class="cp-num">' + Math.round(e.share_pct) + '%</span> of world exports, ' + (x ? (x.level === 'no_data' ? 'no reading' : 'no flag') + (x.next_harvest ? ', harvest ' + esc(x.next_harvest) : '') : 'not monitored') + '</li>';
    });
    return Object.assign(o, { verdict: (sh >= 1 ? 'Fields behind about ' + sh + '% of world exports are flagged' : r.m.dataKey === 'pulses' ? 'Trade is on file for all pulses together, so no share per crop' : 'The flagged countries export little') + ', in ' + K.isos(rows).length + ' countr' + (K.isos(rows).length > 1 ? 'ies' : 'y') + '.',
      html: FSEffect.key() + FSEffect.list(rows, { max: 4, hideCrop: sp.crops.length < 2, first: 'Country and place' }) + (alt.length ? '<h4>Exporters without a flag</h4><ul class="cp-bul">' + alt.join('') + '</ul>' : '') });
  }

  function hurts(r) {
    var h = r.sup && window.FSEffect ? r.sup.crops.map(function (c) { var t = FSEffect.stress(c); return t && r.sup.crops.length > 1 ? '<h4>' + esc(K.cap ? K.cap(c.replace(/_/g, ' ')) : c.replace(/_/g, ' ').replace(/^./, function (z) { return z.toUpperCase(); })) + '</h4>' + t : t; }).join('') : ''; if (!h) return null;
    return { id: 'cp-s-hurts', label: 'What hurts it', verdict: 'Which weather costs ' + esc(K.lower(r.m)) + ' its harvest, and at which stage.', html: h };
  }

  /* ---------- Trade ---------- */
  function trade(r) {
    var mx = r.mx, o = { id: 'cp-s-trade', label: 'Trade' }, name = K.lower(r.m);
    if (!mx && S.st.tm !== 'ok') return Object.assign(o, { html: K.failed('tm') });
    if (!mx) {
      var com = typeof _beefData === 'function' ? (_beefData() || {})[r.m.dataKey] : null, fl = com && Array.isArray(com.flows) ? com.flows.slice().sort(function (a, b) { return (b.value || 0) - (a.value || 0); }) : [];
      if (!fl.length) return Object.assign(o, { verdict: 'No trade flows on file for ' + esc(name) + '.' });
      return Object.assign(o, { verdict: 'Largest corridor: ' + clink(fl[0].from) + ' to ' + clink(fl[0].to) + '.', html: '<table class="cp-mini"><thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col" class="n">' + esc(com.unit || 'kt') + '</th><th scope="col">Basis</th></tr></thead><tbody>'
        + fl.slice(0, 10).map(function (f) { return '<tr><td>' + clink(f.from) + '</td><td>' + clink(f.to) + '</td><td class="n">' + Number(f.value || 0).toLocaleString('en-GB', { maximumFractionDigits: 1 }) + '</td><td class="cp-mute">' + (f.kind === 'observed' ? 'observed' : 'modelled') + '</td></tr>'; }).join('') + '</tbody></table>'
        + '<p class="cp-vl cp-maps-a" data-cpgrowa="1"></p><div class="cp-maps is-one">' + growsFig() + '</div>',
        prov: 'Curated corridor atlas; FAOSTAT\'s trade matrix does not cover this commodity.' + prodNote(r) });
    }
    var maxE = mx.top_exporters[0] ? mx.top_exporters[0].share_pct : 1, big = {}, rep = 0;
    (mx.flows || []).forEach(function (f) { if (!big[f.to] || f.share_of_importer_pct > big[f.to].share_of_importer_pct) big[f.to] = f; });
    var top3 = mx.top_exporters.slice(0, 3).reduce(function (a, e) { return a + e.share_pct; }, 0);
    var ex = mx.top_exporters.slice(0, 6).map(function (e) { return '<tr><td>' + clink(e.iso) + '</td><td class="n">' + K.tonnes(e.t) + '</td><td class="n cp-share"><span class="cp-shb"><i style="width:' + Math.max(2, 100 * e.share_pct / maxE).toFixed(0) + '%"></i></span><span class="cp-shn">' + Math.round(e.share_pct) + '%</span></td></tr>'; }).join('');
    var im = mx.top_importers.slice(0, 6).map(function (e) {
      var f = big[e.iso], cv = coverage(e.iso, r.m.dataKey, e.t), part = cv != null && cv < 0.5; if (part) rep++;
      return '<tr><td>' + clink(e.iso) + '</td><td class="n">' + K.tonnes(e.t) + '</td><td>' + (f ? clink(f.from) + ' <span class="cp-num' + (part ? ' cp-mute' : '') + '">' + Math.round(f.share_of_importer_pct) + '%</span>' : '<span class="cp-mute">-</span>')
        + (part ? ' <span class="cp-rep" title="' + esc('The trade matrix sees ' + Math.round(cv * 100) + '% of the USDA PSD import estimate') + '">reported only</span>' : '') + '</td></tr>';
    }).join('');
    var single = singles(r);
    var html = '<div class="cp-tw"><div><h4>Exporters, ' + mx.year + '</h4><table class="cp-mini"><thead><tr><th scope="col">Country</th><th scope="col" class="n">Exports</th><th scope="col" class="n">World share</th></tr></thead><tbody>' + ex + '</tbody></table></div>'
      + '<div><h4>Importers, ' + mx.year + '</h4><table class="cp-mini"><thead><tr><th scope="col">Country</th><th scope="col" class="n">Imports</th><th scope="col">Main supplier, share</th></tr></thead><tbody>' + im + '</tbody></table></div></div>'
      + (single.length ? '<h4>Importers taking half or more from one supplier</h4><ul class="cp-bul cp-dep">' + single.slice(0, 4).map(function (f) {
        var it = mx.top_importers.find(function (e) { return e.iso === f.to; }), cv = it ? coverage(f.to, r.m.dataKey, it.t) : null, part = cv != null && cv < 0.5; if (part) rep++;
        return '<li>' + clink(f.to) + ' <span class="cp-num">' + Math.round(f.share_of_importer_pct) + '%</span> from ' + clink(f.from) + (part ? ' <span class="cp-rep" title="' + esc('The trade matrix sees ' + Math.round(cv * 100) + '% of the USDA PSD import estimate') + '">reported only</span>' : '') + '</li>'; }).join('') + '</ul>' + (single.length > 4 ? '<p class="cp-quiet">' + (single.length - 4) + ' more importers in the same position.</p>' : '') : '')
      + '<p class="cp-vl cp-maps-a" data-cpgrowa="1"></p><div class="cp-maps"><figure class="cp-map" data-cpmap="1"><div class="cp-mapsvg"></div><figcaption>Largest ' + Math.min(14, (mx.flows || []).length) + ' corridors, ' + mx.year + '; line width by tonnes.</figcaption></figure>' + growsFig() + '</div>';
    var e0 = mx.top_exporters[0];
    return Object.assign(o, { verdict: (e0 ? clink(e0.iso) + ' ships ' + Math.round(e0.share_pct) + '% of world exports; the top three ' + Math.round(top3) + '%.' : '') + (single.length ? ' ' + single.length + ' importer' + (single.length > 1 ? 's take' : ' takes') + ' half or more from one supplier.' : ''), html: html,
      prov: 'FAOSTAT detailed trade matrix, ' + mx.year + ', tonnes.' + (rep ? ' "Reported only": the matrix covers under half of that country\'s USDA PSD imports, so its supplier share is partial.' : '') + prodNote(r) });
  }

  /* ---------- page ---------- */
  function nav(m, secs, p) {
    return '<nav class="cp-toc" aria-label="On this page"><span class="cp-toc-id"><b>' + esc(K.title(m)) + '</b></span><ul>'
      + secs.map(function (s) { return '<li><a href="#' + s.id + '" data-cpjump="' + s.id + '">' + esc(s.label) + '</a></li>'; }).join('') + '</ul></nav>';
  }
  function render(root, dk) {
    var m = K.meta(dk); if (!m) return;
    var r = K.row(m), rs = CmdRisk.restrictions(r), regs = regionsOf(r);
    var secs = [price(r, rs), supply(r, regs), hurts(r), trade(r), CmdRisk.risks(r), CmdRisk.watch(r, regs), CmdRisk.news(r)].filter(Boolean);
    var ef = atStake(r), nx = nav(m, ef ? [ef].concat(secs) : secs, r.p);
    var back = '<a class="cp-back" href="' + esc('/commodities') + '" data-cpback>All commodities</a>';
    root.innerHTML = '<article class="cp cp-page" aria-labelledby="cp-title"><div class="cp-bar">' + back + '</div>' + header(r, rs) + nx
      + (ef ? '<section class="cp-eff" id="' + ef.id + '" aria-labelledby="' + ef.id + '-h"><h3 id="' + ef.id + '-h">' + esc(ef.label) + '</h3><p class="cp-vl">' + ef.verdict + '</p>' + (ef.html || '') + '</section>' : '')
      + '<div class="cp-body">' + secs.map(function (s, i) { return sec(s, i === 0 ? 'cp-lead' : ''); }).join('') + '</div>'
      + CmdRisk.method(r) + '</article>';
    var fig = root.querySelector('[data-cpchart]'); if (fig && secs[0]._chart) { fig._m = secs[0]._chart; CmdChart.draw(fig); }
    var mp = root.querySelector('[data-cpmap]'); if (mp && r.mx) CmdChart.map(mp, r.mx);
    growsFill(root, r, regs, 0);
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
    root.querySelectorAll('.cp-body > .cp-sec').forEach(function (s) { S._io.observe(s); });
  }

  window.CmdDetail = { render: render, coverage: coverage, singles: singles };
})();
