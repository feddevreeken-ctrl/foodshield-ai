/* FoodShield - Commodities tab, the last sections of a commodity page (window.CmdRisk): export rules and shipping, what hurts the crop
   and when, news, sources and method. Loaded by js/cmd-page.js. Reads LIVE.restrictions (trade_restrictions.json, each row cited),
   LIVE.chokepoints with its IMF PortWatch transit counts, LIVE.chokepoint_flows (importer shares), crop_signals.json (season strips,
   stress rules, El Niño record per region) and commodity_news.json. Every section returns { id, nav, label, verdict, html, prov };
   nothing is estimated here. */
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
  function rules(r) {
    var rs = restrictions(r), rt = routes(r), name = K.lower(r.m), o = { id: 'cp-s-rules', nav: 'Rules and shipping', label: 'Can it be exported and shipped?' }, html = '';
    if (typeof LIVE === 'undefined' || !Array.isArray(LIVE.restrictions)) return Object.assign(o, { verdict: 'The export-measure file did not load in this session; reload to retry.' });
    var gone = rs.off.filter(function (x) { return x.lifted_date || x.ends_date || String(x.status || '').toLowerCase() === 'historical'; }), stale = rs.off.filter(function (x) { return gone.indexOf(x) < 0; });
    var row = function (x, state) { return '<tr><td>' + clink(x.iso) + '</td><td>' + esc(cap(x.measure)) + '</td><td>' + state + '</td><td class="cp-num">' + ym(x.effective_date || x.announced_date) + '</td><td class="cp-hm">' + srcLink(x) + '</td></tr>'; };
    var tbl = function (rows, c) { return '<table class="cp-mini cx-rules"><caption>' + c + '</caption><thead><tr><th scope="col">Country</th><th scope="col">Measure</th><th scope="col">Status</th><th scope="col">Since</th><th scope="col" class="cp-hm">Source</th></tr></thead><tbody>' + rows + '</tbody></table>'; };
    var now = rs.on.map(function (x) { return row(x, 'In force' + (x.ends_date ? ' until ' + esc(day(x.ends_date)) : '') + (x.confirmed_date ? '<small>checked ' + esc(day(x.confirmed_date)) + '</small>' : '')); }).join('') + stale.map(function (x) { return row(x, 'Not reconfirmed<small>last checked ' + esc(x.confirmed_date ? day(x.confirmed_date) : 'on an unknown date') + '</small>'); }).join('');
    if (now) html += tbl(now, 'Export measures');
    /* Lanes: the transit count is every ship, not only this commodity; the importer shares are this commodity's. */
    var bad = function (x) { var v = x.c.live || {}; return v.status === 'collapsed' || v.status === 'disrupted'; }, hit = rt.filter(bad);
    var nm = function (x) { return String(x.c.name).replace(/\s*\(.*\)$/, ''); };
    if (rt.length) html += '<table class="cp-mini cx-lanes"><caption>Sea lanes for ' + esc(name) + '</caption><thead><tr><th scope="col">Lane</th><th scope="col">Ships a day, all cargo</th><th scope="col">Against usual, 2019-2023</th><th scope="col" class="cp-hm">Another way</th><th scope="col">Importers that rely on it most, share of their imports</th></tr></thead><tbody>'
      + rt.map(function (x) {
        var v = x.c.live || {}, y = (v.vs_usual || {}).total_pct, tr = (v.transits_per_day || {}).total;
        return '<tr><td data-l="Lane"><a href="' + esc(scnHref(x.c.id)) + '" title="Run a closure test in Scenarios">' + esc(nm(x)) + '</a></td><td class="cp-num" data-l="Ships a day, all cargo">' + (tr != null ? (tr < 10 ? tr.toFixed(1) : Math.round(tr)) : '<span class="cp-mute">Not counted</span>') + '</td><td class="cp-num" data-l="Against usual, 2019-2023">' + (y != null ? (bad(x) ? '<b>' + pct(y, 0) + '</b>' : pct(y, 0)) : '-') + '</td><td class="cp-hm">' + (x.c.no_alternative ? 'None' : 'Detour possible') + '</td><td data-l="Importers that rely on it most">'
          + (x.ex.length ? x.ex.slice(0, 3).map(function (e) { return clink(e.iso) + ' <span class="cp-num">' + Math.round(e.share_of_imports_pct) + '%</span>'; }).join(', ') + (x.ex.length > 3 ? ' <span class="cp-mute">and ' + (x.ex.length - 3) + ' more</span>' : '') : '<span class="cp-mute">Not on file</span>') + '</td></tr>'; }).join('') + '</tbody></table>';
    if (gone.length) html += '<details class="cp-fold"><summary>' + gone.length + ' past export measure' + (gone.length > 1 ? 's' : '') + ' on record</summary>' + tbl(gone.map(function (x) { return row(x, x.lifted_date ? 'Lifted ' + esc(day(x.lifted_date)) : x.ends_date ? 'Ended ' + esc(day(x.ends_date)) : 'No longer in force'); }).join(''), 'Past export measures') + '</details>';
    o.verdict = (rs.on.length ? (rs.on.length > 1 ? rs.on.length + ' export measures are' : 'One export measure is') + ' in force: ' + list(rs.on.map(function (x) { return esc(String(x.measure).replace(/\s*\(.*\)$/, '')) + ' in ' + clink(x.iso); })) : 'No export ban, quota or tax on ' + esc(name) + ' is on record as in force today') + '. '
      + (!rt.length ? 'No sea lane in the route file is tied to ' + esc(name) + '.' : hit.length ? 'Fewer ships than usual pass ' + list(hit.slice().sort(function (p, q) { return p.c.live.vs_usual.total_pct - q.c.live.vs_usual.total_pct; }).slice(0, 3).map(function (x) { return esc(nm(x)) + ' (-' + Math.round(Math.abs(x.c.live.vs_usual.total_pct)) + '%)'; })) + '.' : 'Ship traffic on its sea lanes is normal.');
    var win = rt.map(function (x) { return (x.c.live || {}).latest_date; }).filter(Boolean).sort().pop(), all = rt.filter(function (x) { return x.ex.length; }).length;
    o.html = html;
    o.prov = 'Export measures: government notices and wire reports, each row linked.' + (win ? ' Ship counts: IMF PortWatch, 28-day average to ' + esc(day(win)) + ', observed.' : '') + (all ? ' Importer shares: FAOSTAT trade over routes set by geography.' : '');
    return o;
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
      + '</tbody></table><p class="cp-quiet">' + (falls.length ? '' : 'No tracked country shows a fall of 5% or more. ') + 'These patterns fit past El Niño years; they do not forecast this season unless the row says so. All countries: ' + go + '.</p>';
  }
  function hurts(r, X) {
    var o = { id: 'cp-s-hurts', nav: 'What hurts it', label: 'What hurts ' + K.lower(r.m) + ', and when?' };
    if (!r.sup) return r.supWait ? Object.assign(o, { html: K.failed('cs') }) : null;
    var D = (FSCrop.data() || {}).stress || {}, has = r.sup.crops.filter(function (c) { return D[c]; });
    /* Several crops under one name (sugar, pulses): the one with most tracked regions first, the others one click away. */
    var n = function (c) { return r.sup.regs.filter(function (g) { return g.crop === c; }).length; }, nm = function (c) { return cap(c.replace(/_/g, ' ')); };
    has.sort(function (a, b) { return n(b) - n(a); });
    var st = has.map(function (c, i) { var t = FSEffect.stress(c); return !t ? '' : i ? '<details class="cp-fold"><summary>' + esc(nm(c)) + '</summary>' + t + '</details>' : (has.length > 1 ? '<h4>' + esc(nm(c)) + '</h4>' : '') + t; }).join('');
    var en = enso(r); if (!st && !en) return null;
    var S1 = D[has[0]] || {}, stg = { planting: 'planting', early: 'early growth', middle: 'flowering', filling: 'grain fill', harvest: 'harvest', q4: '10 to 12 months before harvest', q3: '7 to 9 months before harvest', q2: '4 to 6 months before harvest', q1: '1 to 3 months before harvest' }, sd = { dry: 'dry weather', wet: 'wet weather', hot: 'heat', cold: 'cold', flood: 'flood water' }, w = [];
    Object.keys(stg).forEach(function (k) { Object.keys(sd).forEach(function (s) { var c = (S1[k] || {})[s], t = c && c.tested; if (c && c.w > 1 && t && t.harmful) w.push({ k: k, s: s, v: t.mean_pct }); }); });
    w.sort(function (a, b) { return a.v - b.v; });
    if (w[0]) o.verdict = cap(sd[w[0].s]) + (/^\d/.test(stg[w[0].k]) ? ' ' : ' during ') + stg[w[0].k] + ' costs ' + (has.length > 1 ? esc(nm(has[0]).toLowerCase()) : 'the crop') + ' most: national harvests ended ' + Math.abs(Math.round(w[0].v)) + '% below trend on average after such seasons, in our record of past harvests.';
    o.html = '<div class="cx-hurts"><div>' + st + '</div><div>' + en + '</div></div>';
    return o;
  }

  function news(r) {
    var env = LIVE.commodity_news, keys = (K.NEWS[r.m.dataKey] || []).concat([r.m.dataKey]);
    var base = { id: 'cp-s-news', nav: 'News', label: 'What is being reported?' };
    if (!env || !env.data) return Object.assign(base, { verdict: 'The headline file did not load in this session.', html: '' });
    var it = (env.data.items || []).filter(function (x) { return (x.matched || []).some(function (k) { return keys.indexOf(k) >= 0; }); }).sort(function (a, b) { return String(b.published_at).localeCompare(String(a.published_at)); });
    var pull = day(String((env._meta || {}).generated_at || '').slice(0, 10));
    if (!it.length) return Object.assign(base, { verdict: 'No headline collected on ' + pull + ' mentions ' + K.lower(r.m) + '.', html: '' });
    return Object.assign(base, {
      html: '<ul class="cp-news">' + it.slice(0, 6).map(function (x) { return '<li><a href="' + (/^https?:\/\//i.test(x.url || '') ? esc(x.url) : '#') + '" target="_blank" rel="noopener">' + esc(K.dash(x.title)) + '</a> <span class="cp-mute">' + esc(x.source) + ', ' + esc(day(String(x.published_at || '').slice(0, 10))) + '</span></li>'; }).join('') + '</ul>',
      prov: 'Publisher feeds, collected ' + pull + ' and matched by keyword; ' + it.length + ' in all. FoodShield did not check these reports.' });
  }

  /* ---------- Sources and method ---------- */
  function method(r, P) {
    var mx = r.mx, li = [], brief = (function () { var B = K.briefs(), k = K.BRIEF[r.m.dataKey]; return B && k && B.crops && B.crops[k] ? _mbHtml(B, B.crops[k]) : ''; })();
    if (r.sup) li.push('Level of a place: satellite greenness and rain, observed, read against the stage the crop is in. El Niño counts where past harvests prove its harm; forecasts and prices never set a level. A country stands at the level of its worst tracked region. ' + r.sup.areas + ' regions, as of ' + esc(day(K.csAsOf())) + '.');
    if (r.sup && mx) li.push('Exports in flagged fields: a country\'s share of world exports times the flagged share of its crop area. It shows what is exposed, not what will be lost.');
    if (P && P.note) li.push(esc(P.note));
    li.push('Price: World Bank Pink Sheet, monthly averages in nominal US dollars, observed. There is no futures feed.' + (r.lost.length ? ' Not in the latest workbook: ' + esc(r.lost.join(', ').replace(/_/g, ' ')) + '.' : ''));
    if (r.p) li.push('El Niño periods on the price chart: months at or above the El Niño threshold (ONI +0.5, NOAA CPC). Earlier events show their December to February peak only.');
    if (mx) li.push('Trade: FAOSTAT ' + (mx.matrix === 'fertilizer' ? 'fertilizer ' : '') + 'detailed trade matrix, ' + mx.year + ', ' + esc(mx.basis) + '. ' + Math.round(100 - mx.mirror_share_pct) + '% of the volume is importer-reported, the rest comes from exporters.' + ((mx.exporters_not_reporting || []).length ? ' ' + list(mx.exporters_not_reporting.map(K.cname)) + ' filed no export data, so ' + (mx.exporters_not_reporting.length > 1 ? 'their shares are' : 'its share is') + ' understated.' : ''));
    if (r.enso && r.enso.regs.length) li.push('El Niño record: published studies and reports where they exist, otherwise a model fitted to past harvests. Figures for all cereals together are left out.');
    if (r.loc) li.push('Local prices: FAO GIEWS FPMA, ' + esc(r.loc.crop) + ' series in nominal local currency, latest months ' + esc(mon(r.loc.from)) + (r.loc.to !== r.loc.from ? ' to ' + esc(mon(r.loc.to)) : '') + ', observed.');
    return '<details class="cp-fold cp-method"><summary>Sources and method</summary><ul class="cp-meth">' + li.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' + brief + '</details>';
  }
  var _mbHtml = function (B, c) { return typeof _mbCrop === 'function' ? '<h4>Market brief, rule-based</h4>' + _mbCrop(B, c) : ''; };

  window.CmdRisk = { calendar: calendar, rules: rules, hurts: hurts, news: news, method: method };
})();
