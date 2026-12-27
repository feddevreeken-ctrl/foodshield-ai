/* FoodShield - Commodities tab, the lower parts of a commodity page (window.CmdRisk): export rules and shipping, season and weather
   risk, news, sources and method. Loaded by js/cmd-page.js. Reads LIVE.restrictions (trade_restrictions.json, each row cited),
   LIVE.chokepoints with its IMF PortWatch transit counts, LIVE.chokepoint_flows (importer shares), crop_signals.json (season strips,
   stress rules, El Niño record per region) and commodity_news.json. Nothing is estimated here. */
(function () {
  'use strict';
  var K = window.CmdKit; if (!K) return;
  var esc = K.esc, pct = K.pct, mon = K.mon, day = K.day, clink = K.clink, list = K.names;
  var cap = function (t) { return String(t || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  /* Commodity -> words used in chokepoints.json transits and the chokepoint_flows commodity key. */
  var ROUTE = { wheat: [['wheat'], 'wheat'], maize: [['maize'], 'maize'], rice: [['rice'], 'rice'], soybeans: [['soybean'], 'soybeans'], barley: [['barley'], null],
    palmoil: [['palm oil', 'vegetable oil'], null], sunoil: [['sunflower oil', 'vegetable oil'], null], soyoil: [['vegetable oil'], null], rapeoil: [['vegetable oil'], null], vegoils: [['vegetable oil', 'sunflower oil'], null] };
  var ym = function (s) { var m = /^(\d{4})-(\d{2})/.exec(s || ''); return m ? mon(m[0]) : esc(s || 'n/a'); };
  var scnHref = function (id) { try { return '?tab=scenario#scn=' + btoa(JSON.stringify({ s: { chokeclose: 0.5 }, cp: id })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); } catch (e) { return '?tab=scenario'; } };
  var srcLink = function (r) { return /^https?:\/\//i.test(r.source_url || '') ? '<a href="' + esc(r.source_url) + '" target="_blank" rel="noopener">' + esc(String(r.source_name || 'source').split(',')[0]) + '</a>' : esc(r.source_name || ''); };

  function restrictions(r) {
    var M = window.CmdChart ? CmdChart.measures(K.lower(r.m), r.p ? r.p.month : '') : { all: [], live: function () { return false; } };
    return { on: M.all.filter(M.live), off: M.all.filter(function (x) { return !M.live(x); }) };
  }
  function routes(r) {
    var R = ROUTE[r.m.dataKey], C = (typeof LIVE !== 'undefined' && Array.isArray(LIVE.chokepoints)) ? LIVE.chokepoints : [];
    if (!R || !C.length) return [];
    var F = (typeof LIVE !== 'undefined' && LIVE.chokepoint_flows && (LIVE.chokepoint_flows.chokepoints || (LIVE.chokepoint_flows.data || {}).chokepoints)) || {};
    return C.map(function (c) {
      var tr = ((c.transits || {}).commodities || []).map(function (x) { return String(x).toLowerCase(); });
      if (!R[0].some(function (w) { return tr.indexOf(w) >= 0; })) return null;
      var ex = R[1] ? ((F[c.id] || {}).exposed || []).filter(function (e) { return e.commodity === R[1] && e.share_of_imports_pct != null; }).sort(function (a, b) { return b.share_of_imports_pct - a.share_of_imports_pct; }) : [];
      return { c: c, ex: ex };
    }).filter(Boolean).sort(function (a, b) { return (b.c.no_alternative - a.c.no_alternative) || (b.ex.length - a.ex.length); });
  }

  /* ---------- Export rules and shipping ---------- */
  /* A section only when a measure is in force or announced, or a lane this commodity's importers rely on carries fewer ships than
     usual. Else one line under "Who ships it", with the past measures. Returns { sec } or { line }. */
  function rules(r) {
    if (typeof LIVE === 'undefined' || !Array.isArray(LIVE.restrictions)) return { line: '<p class="cp-quiet">The export-measure file did not load in this session; reload to retry.</p>' };
    var rs = restrictions(r), name = K.lower(r.m), later = function (x) { return !!(window.FSRules && FSRules.startsLater && FSRules.startsLater(x, Date.now())) && !x.lifted_date && String(x.status || '').toLowerCase() !== 'historical'; };
    var soon = rs.off.filter(later), off = rs.off.filter(function (x) { return soon.indexOf(x) < 0; });
    var gone = off.filter(function (x) { return x.lifted_date || x.ends_date || String(x.status || '').toLowerCase() === 'historical'; }), stale = off.filter(function (x) { return gone.indexOf(x) < 0; });
    var row = function (x, state) { return '<tr><td>' + clink(x.iso) + '</td><td>' + esc(cap(x.measure)) + '</td><td>' + state + '</td><td class="cp-num">' + ym(x.effective_date || x.announced_date) + '</td><td class="cp-hm">' + srcLink(x) + '</td></tr>'; };
    var tbl = function (rows, c) { return '<table class="cp-mini cx-rules"><caption>' + c + '</caption><thead><tr><th scope="col">Country</th><th scope="col">Measure</th><th scope="col">Status</th><th scope="col">Since</th><th scope="col" class="cp-hm">Source</th></tr></thead><tbody>' + rows + '</tbody></table>'; };
    var ended = function (x) { return x.lifted_date ? 'Lifted ' + esc(day(x.lifted_date)) : x.ends_date ? 'Ended ' + esc(day(x.ends_date)) : String(x.status || '').toLowerCase() === 'historical' ? 'No longer in force' : 'Not reconfirmed<small>last checked ' + esc(x.confirmed_date ? day(x.confirmed_date) : 'on an unknown date') + '</small>'; };
    var old = gone.concat(stale), past = old.length ? '<details class="cp-fold"><summary>' + old.length + ' past or unconfirmed export measure' + (old.length > 1 ? 's' : '') + '</summary>' + tbl(old.map(function (x) { return row(x, ended(x)); }).join(''), 'Past export measures') + '</details>' : '';
    /* Lanes: the transit count is every ship, not only this commodity; only lanes with this commodity's importer shares count. */
    /* 2026-12-27: grain, sugar and beans go in dry-bulk ships, so those are counted here, as on the map; all ships only where dry bulk has too few to compare. */
    var laneOf = function (v) { v = v || {}; var u = (v.usual_transits_per_day || {}).dry_bulk, y = (v.vs_usual || {}).dry_bulk_pct, dry = u >= 3 && typeof y === 'number'; return { dry: dry, pct: dry ? y : (v.vs_usual || {}).total_pct, now: (v.transits_per_day || {})[dry ? 'dry_bulk' : 'total'] }; };
    var bad = function (x) { var p = laneOf(x.c.live).pct; return typeof p === 'number' && p <= -10; };
    var rt = routes(r).filter(function (x) { return x.ex.length; }), hit = rt.filter(bad).sort(function (p, q) { return laneOf(p.c.live).pct - laneOf(q.c.live).pct; });
    var on = rs.on.concat(soon), nm = function (x) { return String(x.c.name).replace(/\s*\(.*\)$/, ''); };
    if (!on.length && !hit.length) return { line: (on.length ? '' : '<p class="cp-quiet">No export ban, quota or tax on ' + esc(name) + ' is confirmed as in force now' + (stale.length ? '. ' + stale.slice(0, 2).map(function (x) { return esc(K.cname(x.iso)) + ' had an ' + esc(String(x.measure || 'export measure').replace(/\s*\(.*\)$/, '')) + ' when we last could check, ' + (x.confirmed_date ? esc(day(x.confirmed_date)) : 'date unknown'); }).join('; ') : '') + (K.S.rulesAsOf ? ' (' + esc(day(K.S.rulesAsOf)) + ')' : '') + '.</p>') + past };
    var lane = function (x) { var o = laneOf(x.c.live); return nm(x) + ' ' + (o.dry ? 'dry-bulk ships' : 'ships') + ' -' + Math.round(Math.abs(o.pct)) + '%'; };
    var short = function (x) { return String(x.measure || 'measure').replace(/\s*\(.*\)$/, '').replace(/^[A-Z](?=[a-z])/, function (c) { return c.toLowerCase(); }); }, first = on[0];
    var label = !on.length ? esc(lane(hit[0])) : (rs.on.length ? rs.on.length + ' export measure' + (rs.on.length > 1 ? 's' : '') : 'Announced') + ': ' + esc(K.cname(first.iso)) + ' ' + esc(short(first)) + (!rs.on.length && first.effective_date ? ' from ' + esc(day(first.effective_date)) : '') + ((rs.on.length || soon.length) > 1 ? ' and ' + ((rs.on.length || soon.length) - 1) + ' more' : '') + (rs.on.length && soon.length ? ', ' + soon.length + ' announced' : '');
    var now = rs.on.map(function (x) { return row(x, 'In force' + (x.ends_date ? ' until ' + esc(day(x.ends_date)) : '') + (x.confirmed_date ? '<small>checked ' + esc(day(x.confirmed_date)) + '</small>' : '')); }).join('')
      + soon.map(function (x) { return row(x, 'Starts ' + esc(day(x.effective_date))); }).join('');
    var html = now ? tbl(now, 'Export measures') : '';
    if (rt.length) html += '<table class="cp-mini cx-lanes"><caption>Sea lanes for ' + esc(name) + '</caption><thead><tr><th scope="col">Lane</th><th scope="col">Dry-bulk ships a day</th><th scope="col">Against usual, 2019-2023</th><th scope="col" class="cp-hm">Another way</th><th scope="col">Importers that rely on it most, share of their imports</th></tr></thead><tbody>'
      + rt.map(function (x) {
        var o = laneOf(x.c.live), y = o.pct, tr = o.now;
        return '<tr><td data-l="Lane"><a href="' + esc(scnHref(x.c.id)) + '" title="Run a closure test in Scenarios">' + esc(nm(x)) + '</a></td><td class="cp-num" data-l="Dry-bulk ships a day">' + (tr != null ? (tr < 10 ? tr.toFixed(1) : Math.round(tr)) : '<span class="cp-mute">Not counted</span>') + (tr != null && !o.dry ? '<small>all ships</small>' : '') + '</td><td class="cp-num" data-l="Against usual, 2019-2023">' + (y != null ? (bad(x) ? '<b>' + pct(y, 0) + '</b>' : pct(y, 0)) : '-') + '</td><td class="cp-hm">' + (x.c.no_alternative ? 'None' : 'Detour possible') + '</td><td data-l="Importers that rely on it most">'
          + x.ex.slice(0, 3).map(function (e) { return clink(e.iso) + ' <span class="cp-num">' + (e.share_is_ceiling ? 'at most ' : '') + Math.round(e.share_of_imports_pct) + '%</span>'; }).join(', ') + (x.ex.length > 3 ? ' <span class="cp-mute">and ' + (x.ex.length - 3) + ' more</span>' : '') + '</td></tr>'; }).join('') + '</tbody></table>';
    var win = rt.map(function (x) { return (x.c.live || {}).latest_date; }).filter(Boolean).sort().pop();
    return { sec: { id: 'cp-s-rules', nav: 'Rules', label: label, html: html + past,
      prov: (now ? 'Measures: government notices and wire reports, each row linked.' : 'No export ban, quota or tax on ' + esc(name) + ' is confirmed as in force now.') + (win ? ' Ship counts: IMF PortWatch, 28-day average to ' + esc(day(win)) + ', observed. Dry-bulk ships also carry ore, coal and fertilizer. Importer shares: FAOSTAT trade over routes set by geography.' : '') } };
  }

  /* ---------- What hurts it, and when ---------- */
  /* One season line per country, for the largest exporters: the strip of its largest tracked region, so the months stay one real calendar. */
  function calendar(r, X) {
    if (!r.sup || !window.FSSatCrops || !FSSatCrops.strip) return '';
    var rows = [], done = {}, multi = r.sup.crops.length > 1;
    var isos = X.filter(function (o) { return o.level != null; }).map(function (o) { return o.iso; }).concat(r.sup.rows.map(function (x) { return x.iso; }));
    isos.forEach(function (iso) {
      if (done[iso] || rows.length >= 8) return; done[iso] = 1;
      var g = r.sup.regs.filter(function (y) { return y.iso === iso && /[ph]/.test(CmdDetail.strip(y)); }).sort(function (a, b) { return (b.share_of_national || 0) - (a.share_of_national || 0); })[0];
      if (g) rows.push(g);
    });
    if (!rows.length) return '<p class="cp-quiet">No harvest months are on file for the tracked regions.</p>';
    if (rows.every(function (g) { return /^h+$/.test(CmdDetail.strip(g)); })) return '<p class="cp-quiet">Harvested all year in ' + list(rows.map(function (g) { return clink(g.iso); })) + ', so there is no single season to miss.</p>';
    var C = FSSatCrops.stage, now = new Date().getUTCMonth(), cells = function (g) {
      var s = CmdDetail.strip(g);
      return '<span class="cx-yr" role="img" aria-label="' + esc(K.MON.map(function (m, i) { return m + ' ' + (C[s[i]] || C.o)[0]; }).join(', ')) + '">' + K.MON.map(function (m, i) { return '<i class="is-' + s[i] + (i === now ? ' is-now' : '') + '" style="background:' + (C[s[i]] || C.o)[1] + '" title="' + m + ': ' + esc((C[s[i]] || C.o)[0]) + '">' + m.charAt(0) + '<s>' + m.slice(1) + '</s></i>'; }).join('') + '</span>';
    };
    return '<table class="cx-cal"><caption>Season in the main selling countries</caption><tbody>'
      + rows.map(function (g) { return '<tr><th scope="row">' + clink(g.iso) + '<small>' + (multi ? esc(cap(g.crop_label || g.crop)) + ', ' : '') + K.regLink(g) + '</small></th><td>' + cells(g) + '</td></tr>'; }).join('') + '</tbody></table><p class="cx-calk">' + FSEffect.calKey() + '<span class="cx-now-k"><i></i>this month</span><span>Largest tracked region of each country.</span></p>';
  }
  function enso(r) {
    var en = r.enso, h = K.ENSO[r.m.dataKey], go = '<a href="/?tab=elnino&amp;sub=ensoharvest' + (h ? '&amp;h=' + esc(h) : '') + '">El Niño harvest record</a>';
    if (!h) return '';
    if (r.supWait) return K.failed('cs');
    if (!en || !en.regs.length) return '<p class="cp-quiet">No tracked region has an El Niño harvest figure for ' + esc(K.lower(r.m)) + '. See the ' + go + '.</p>';
    var by = {}; en.regs.forEach(function (x) { var e = x.signals.enso, k = x.iso + x.crop + K.ensoWhen(e); (by[k] = by[k] || { iso: x.iso, crop: x.crop_label || x.crop, pub: e.basis === 'published', when: K.ensoWhen(e), v: [] }).v.push(e.change_pct); });
    var rows = Object.keys(by).map(function (k) { var b = by[k]; b.min = Math.min.apply(null, b.v); b.max = Math.max.apply(null, b.v); return b; }).sort(function (a, b) { return a.min - b.min; });
    var multi = r.sup.crops.length > 1, big = Math.max.apply(null, rows.map(function (x) { return Math.max(Math.abs(x.min), Math.abs(x.max)); })) || 1;
    var falls = rows.filter(function (x) { return x.min <= -5; }).slice(0, 7), show = falls.length ? falls : rows.slice(0, 4);
    return '<table class="cp-mini cp-en"><caption>Harvests in past El Niño years</caption><thead><tr><th scope="col">Country</th><th scope="col">Change</th><th scope="col">What the figure is</th></tr></thead><tbody>'
      + show.map(function (x) { return '<tr><td>' + clink(x.iso) + (multi ? ' <span class="cp-mute">' + esc(x.crop) + '</span>' : '') + '</td><td><span class="cp-enb is-' + (x.pub ? 'published' : 'modelled') + '"><i style="width:' + Math.max(3, 100 * Math.abs(x.min) / big).toFixed(0) + '%"></i></span><span class="cp-num">' + pct(x.min, 0) + (Math.round(x.max) !== Math.round(x.min) ? ' to ' + pct(x.max, 0) : '') + '</span></td><td>' + esc(cap(x.when)) + '</td></tr>'; }).join('')
      + '</tbody></table><p class="cp-quiet">' + (falls.length ? '' : 'No tracked country shows a fall of 5% or more. ') + (show.length === 1 && show[0].pub ? 'One published season. Not a forecast.' : 'Past years, not a forecast of this season unless the row says so.') + ' All countries: ' + go + '.</p>';
  }
  /* The foot fold "Season and weather risk": the calendar of the main sellers, what weather costs at each stage, El Niño years. */
  function season(r, X) {
    if (!r.sup) return r.supWait ? K.failed('cs') : '';
    var D = (FSCrop.data() || {}).stress || {}, has = r.sup.crops.filter(function (c) { return D[c]; });
    /* Several crops under one name (sugar, pulses): the one with most tracked regions first, the others one click away. */
    var n = function (c) { return r.sup.regs.filter(function (g) { return g.crop === c; }).length; }, nm = function (c) { return cap(c.replace(/_/g, ' ')); };
    has.sort(function (a, b) { return n(b) - n(a); });
    var stg = { planting: 'planting', early: 'early growth', middle: 'flowering', filling: 'grain fill', harvest: 'harvest', q4: '10 to 12 months before harvest', q3: '7 to 9 months before harvest', q2: '4 to 6 months before harvest', q1: '1 to 3 months before harvest' }, sd = { dry: 'dry weather', wet: 'wet weather', hot: 'heat', cold: 'cold', flood: 'flood water' }, w = [];
    Object.keys(stg).forEach(function (k) { Object.keys(sd).forEach(function (s) { var c = ((D[has[0]] || {})[k] || {})[s], t = c && c.tested; if (c && c.w > 1 && t && t.harmful) w.push({ k: k, s: s, v: t.mean_pct }); }); });
    w.sort(function (a, b) { return a.v - b.v; });
    var lead = w[0] ? '<p class="cx-line">' + cap(sd[w[0].s]) + (/^\d/.test(stg[w[0].k]) ? ' ' : ' during ') + stg[w[0].k] + ' costs most: national harvests ended ' + Math.abs(Math.round(w[0].v)) + '% below trend after such seasons.</p>' : '';
    /* A grid without one tested loss says nothing that a sentence does not. */
    var tested = function (c) { return Object.keys(D[c] || {}).some(function (k) { return Object.keys(D[c][k] || {}).some(function (s) { var t = (D[c][k][s] || {}).tested; return t && t.harmful; }); }); };
    var st = has.filter(tested).map(function (c, i) { var t = FSEffect.stress(c); return !t ? '' : i ? '<details class="cp-fold"><summary>' + esc(nm(c)) + '</summary>' + t + '</details>' : (has.length > 1 ? '<h4>' + esc(nm(c)) + '</h4>' : '') + t; }).join('');
    if (has.length && !st) st = '<p class="cp-quiet">Dry and wet weather matter at every stage; no tested loss figure.</p>';
    return calendar(r, X) + lead + st + enso(r);
  }

  /* Headlines on this commodity, three at most; a report already printed above (`shown`) is not repeated. */
  function news(r, shown) {
    var env = LIVE.commodity_news, keys = (K.NEWS[r.m.dataKey] || []).concat([r.m.dataKey]);
    if (!env || !env.data) return null;
    var reps = window.CmdDetail && CmdDetail.reported ? CmdDetail.reported(r).map(function (p) { return { url: p.url, title: p.title, source: p.source, published_at: p.date }; }) : [];
    var seen = {}; seen[shown] = 1;
    var it = reps.concat((env.data.items || []).filter(function (x) { return (x.matched || []).some(function (k) { return keys.indexOf(k) >= 0; }); }).sort(function (a, b) { return String(b.published_at).localeCompare(String(a.published_at)); }))
      .filter(function (x) { return !seen[x.url] && (seen[x.url] = 1); });
    if (!it.length) return null;
    var pull = day(String((env._meta || {}).generated_at || '').slice(0, 10));
    return { id: 'cp-s-news', nav: 'News', label: 'News: ' + it.length + (it.length > 1 ? ' headlines' : ' headline'),
      html: '<ul class="cp-news">' + it.slice(0, 3).map(function (x) { return '<li><a href="' + (/^https?:\/\//i.test(x.url || '') ? esc(x.url) : '#') + '" target="_blank" rel="noopener">' + esc(K.dash(x.title)) + '</a> <span class="cp-mute">' + esc(x.source) + ', ' + esc(day(String(x.published_at || '').slice(0, 10))) + '</span></li>'; }).join('') + '</ul>',
      prov: 'Collected ' + pull + ', matched by keyword, not checked by FoodShield.' };
  }

  /* ---------- Sources and method ---------- */
  function method(r, P) {
    var mx = r.mx, li = [];
    if (r.sup) li.push('Field levels: satellite greenness and rain, observed, ' + r.sup.areas + ' regions, ' + esc(day(K.csAsOf())) + '.');
    li.push('Price: World Bank Pink Sheet, monthly averages in nominal US dollars, observed. No futures feed.' + (r.p && r.p.perKg ? ' Quoted per kg, shown per MT.' : '') + (r.lost.length ? ' Not in the latest workbook: ' + esc(r.lost.join(', ').replace(/_/g, ' ')) + '.' : ''));
    if (r.p && K.ENSO[r.m.dataKey]) li.push('El Niño months on the price chart: ONI +0.5 or higher (NOAA CPC). Earlier events show December to February only.');
    if (mx) li.push('Share of world exports: FAOSTAT ' + (mx.matrix === 'fertilizer' ? 'fertilizer ' : '') + 'trade matrix, ' + mx.year + ', ' + esc(mx.basis) + '. ' + Math.round(100 - mx.mirror_share_pct) + '% of the volume is importer-reported. Buyer shares cover the ' + (mx.flows || []).length + ' largest flows.'
      + ((mx.exporters_not_reporting || []).length ? ' ' + many(mx.exporters_not_reporting.length) + ' filed no data (incl. ' + list(mx.exporters_not_reporting.slice(0, 2).map(K.cname)) + '); their shares are low.' : ''));
    else if (r.sup) li.push('Share of world exports: no trade matrix for this crop, so USDA forecasts or the FoodShield trade file.');
    if (r.enso && r.enso.regs.length) li.push('El Niño record: published studies where they exist, else a model fitted to past harvests.');
    if (r.loc) li.push('Local prices: FAO GIEWS FPMA, ' + esc(r.loc.crop) + ', local currency, ' + esc(mon(r.loc.from)) + (r.loc.to !== r.loc.from ? ' to ' + esc(mon(r.loc.to)) : '') + ', observed.');
    return '<ul class="cp-meth">' + li.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>';
  }
  var many = function (n) { return n + (n === 1 ? ' exporter' : ' exporters'); };

  window.CmdRisk = { calendar: calendar, rules: rules, season: season, news: news, method: method };
})();
