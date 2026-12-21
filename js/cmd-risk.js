/* FoodShield - Commodities tab, commodity page: Risks, What to watch, Headlines and the Method fold (window.CmdRisk).
   Loaded by js/cmd-page.js. Reads LIVE.restrictions (trade_restrictions.json, each row cited), LIVE.chokepoints and
   LIVE.chokepoint_flows (route exposure), crop_signals.json regions (El Niño effect per area, next harvest) and
   commodity_news.json. Every section returns { id, label, verdict, html }; nothing is estimated here. */
(function () {
  'use strict';
  var K = window.CmdKit; if (!K) return;
  var esc = K.esc, pct = K.pct, mon = K.mon, day = K.day, clink = K.clink;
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

  function risks(r) {
    var rs = restrictions(r), rt = routes(r), en = r.enso, name = K.lower(r.m), h = K.ENSO[r.m.dataKey];
    var go = '<a href="/?tab=elnino&amp;sub=ensoharvest' + (h ? '&amp;h=' + esc(h) : '') + '">Harvests lookup</a>';
    var bits = [], html = '';
    bits.push(rs.on.length ? rs.on.length + ' export measure' + (rs.on.length > 1 ? 's' : '') + ' in force (' + rs.on.map(function (x) { return esc(x.country || K.cname(x.iso)); }).join(', ') + ')' : 'no export measure in force');
    if (rt.length) bits.push(rt.length + ' chokepoint' + (rt.length > 1 ? 's' : '') + ' on its sea routes' + (rt.some(function (x) { return x.c.no_alternative; }) ? ', ' + rt.filter(function (x) { return x.c.no_alternative; }).length + ' with no alternative' : ''));
    if (en && en.word && en.regs.length) bits.push('El Niño exposure ' + esc(en.word.toLowerCase()));
    /* Export measures */
    html += '<h4>Export measures in force</h4>';
    if (rs.on.length) html += '<table class="cp-mini"><thead><tr><th scope="col">Country</th><th scope="col">Measure</th><th scope="col">Since</th><th scope="col">Until</th><th scope="col" class="cp-hm">Source</th></tr></thead><tbody>'
      + rs.on.map(function (x) { return '<tr><td>' + clink(x.iso) + '</td><td>' + esc(x.measure) + '</td><td class="cp-num">' + ym(x.effective_date || x.announced_date) + '</td><td class="cp-num">' + (x.ends_date ? esc(day(x.ends_date)) : 'no end date') + '</td><td class="cp-hm">' + srcLink(x) + (x.confirmed_date ? ' <span class="cp-mute">checked ' + esc(day(x.confirmed_date)) + '</span>' : '') + '</td></tr>'; }).join('') + '</tbody></table>';
    else html += '<p class="cp-quiet">None in force on record for ' + esc(name) + '.</p>';
    var gone = rs.off.filter(function (x) { return x.lifted_date || x.ends_date || String(x.status || '').toLowerCase() === 'historical'; }), stale = rs.off.filter(function (x) { return gone.indexOf(x) < 0; });
    var cite = function (x) { return /^https?:\/\//i.test(x.source_url || '') ? ', <a href="' + esc(x.source_url) + '" target="_blank" rel="noopener">source</a>' : ''; };
    if (stale.length) html += '<p class="cp-quiet">Lapsed or not reconfirmed: ' + stale.map(function (x) { return clink(x.iso, x.country) + ' ' + esc(x.measure) + ' (last confirmed ' + esc(x.confirmed_date ? day(x.confirmed_date) : 'date unavailable') + cite(x) + ')'; }).join('; ') + '. Not counted as in force.</p>';
    if (gone.length) html += '<p class="cp-quiet">Lifted or expired, on record: ' + gone.map(function (x) { return clink(x.iso, x.country) + ' ' + esc(x.measure) + ' (' + ym(x.effective_date || x.announced_date) + cite(x) + ')'; }).join('; ') + '.</p>';
    /* Chokepoints */
    html += '<h4>Chokepoints</h4>';
    var rtS = rt.filter(function (x) { return x.ex.length; }), rtN = rt.filter(function (x) { return !x.ex.length; });
    var cpA = function (x) { return '<a href="' + esc(scnHref(x.c.id)) + '" title="Run a closure test in Scenarios">' + esc(String(x.c.name).replace(/\s*\(.*\)$/, '')) + '</a>'; };
    if (rtS.length) html += '<table class="cp-mini"><thead><tr><th scope="col">Route</th><th scope="col" class="cp-hm">Alternative</th><th scope="col">Most exposed importers, share of imports</th></tr></thead><tbody>'
      + rtS.slice(0, 6).map(function (x) { return '<tr><td>' + cpA(x) + '</td><td class="cp-hm">' + (x.c.no_alternative ? 'none' : '<span class="cp-mute">reroute possible</span>') + '</td><td>'
        + (x.ex.length ? x.ex.slice(0, 3).map(function (e) { return clink(e.iso) + ' <span class="cp-num cp-mute">' + Math.round(e.share_of_imports_pct) + '%</span>'; }).join(', ') + (x.ex.length > 3 ? ' <span class="cp-mute">+' + (x.ex.length - 3) + '</span>' : '') : '') + '</td></tr>'; }).join('') + '</tbody></table>';
    if (rtN.length) html += '<p class="cp-quiet">' + (rtS.length ? 'Also on its routes' : 'On its routes') + ', no importer shares on file: ' + rtN.map(function (x) { return cpA(x) + (x.c.no_alternative ? ' (no alternative)' : ''); }).join(', ') + '.</p>';
    if (!rt.length) html += '<p class="cp-quiet">No chokepoint in the route file names ' + esc(name) + '.</p>';
    /* El Niño exposure: one bar per country; dashed outline = modelled, hatch = published. */
    html += '<h4>El Niño exposure' + (en && en.word && en.regs.length ? ': ' + esc(en.word.toLowerCase()) : '') + '</h4>';
    if (!h) html += '<p class="cp-quiet">The El Niño harvest model does not cover ' + esc(name) + ' (' + go + ').</p>';
    else if (r.supWait) html += K.failed('cs');
    else if (!en || !en.regs.length) html += '<p class="cp-quiet">No monitored ' + esc(name) + ' area carries an El Niño harvest effect; see the ' + go + '.</p>';
    else {
      var by = {}; en.regs.forEach(function (x) { (by[x.iso] = by[x.iso] || []).push(x); });
      var rows = Object.keys(by).map(function (iso) { var a = by[iso], v = a.map(function (x) { return x.signals.enso.change_pct; }); return { iso: iso, a: a, min: Math.min.apply(null, v), max: Math.max.apply(null, v), basis: a.some(function (x) { return x.signals.enso.basis === 'published'; }) ? 'published' : 'modelled' }; }).sort(function (a, b) { return a.min - b.min; });
      var big = Math.max.apply(null, rows.map(function (x) { return Math.abs(x.min); })) || 1;
      html += '<table class="cp-mini cp-en"><thead><tr><th scope="col">Country</th><th scope="col" class="cp-hm">Areas</th><th scope="col">Harvest change in past El Niño years</th></tr></thead><tbody>'
        + rows.slice(0, 6).map(function (x) { return '<tr><td>' + clink(x.iso) + '</td><td class="cp-hm">' + x.a.slice(0, 2).map(K.regLink).join(', ') + (x.a.length > 2 ? ' <span class="cp-mute">+' + (x.a.length - 2) + '</span>' : '') + '</td><td><span class="cp-enb is-' + x.basis + '" title="' + x.basis + '"><i style="width:' + Math.max(3, 100 * Math.abs(x.min) / big).toFixed(0) + '%"></i></span><span class="cp-num">' + pct(x.min, 0) + (x.max !== x.min ? ' to ' + pct(x.max, 0) : '') + '</span> <span class="cp-mute">' + x.basis + '</span></td></tr>'; }).join('')
        + '</tbody></table>' + (rows.length > 6 ? '<p class="cp-quiet">' + (rows.length - 6) + ' more countries in the ' + go + '.</p>' : '<p class="cp-quiet">Open the ' + go + ' for ' + esc(name) + '.</p>');
    }
    return { id: 'cp-s-risk', label: 'Risks', verdict: bits.join('; ').replace(/^./, function (c) { return c.toUpperCase(); }) + '.', html: html,
      prov: 'Export measures: trade_restrictions.json, each row cited (official or wire report). Routes: Chatham House and IMF PortWatch, importer shares from FAOSTAT. El Niño: average harvest change in past El Niño years, hatched = published, dashed = modelled; not a forecast.' };
  }

  /* Dated items: next harvests of the flagged and largest areas, measure end dates, and rule-based "watch" drivers. */
  var MI = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  /* "Dec-Jan 2027" starts in Dec 2026: the year belongs to the last month of the window. */
  function sortKey(s) {
    var ms = String(s || '').match(/[A-Z][a-z]{2}/g) || [], y = +((/(\d{4})/.exec(s || '') || [])[1] || 9999), a = MI[ms[0]], b = MI[ms[ms.length - 1]];
    if (!a) return '9999-99';
    return (a > b ? y - 1 : y) + '-' + ('0' + a).slice(-2);
  }
  /* Order: alert, then warning, then watch, then the rest; inside a level, the country's share of world trade in this commodity
     (FAOSTAT exports, else imports); the date only breaks ties. Share by country, 0 when the matrix does not list it. */
  function tradeShare(r) {
    var mx = r.mx || {}, out = {}, w = mx.world_t || 0;
    (mx.top_importers || []).forEach(function (e) { if (w && e.t) out[e.iso] = 100 * e.t / w; });
    (mx.top_exporters || []).forEach(function (e) { out[e.iso] = Math.max(out[e.iso] || 0, e.share_pct || 0); });
    return out;
  }
  function watch(r, regs) {
    var items = [], seen = {}, sh = tradeShare(r), lvl = function (l) { return K.LV_ORD[l] != null ? K.LV_ORD[l] : 3; };
    (regs || []).filter(function (g) { return g.next_harvest && /\d{4}/.test(g.next_harvest); }).forEach(function (g) {
      var k = g.iso + g.next_harvest; if (seen[k] && (lvl(seen[k].lv) < lvl(g.level) || (lvl(seen[k].lv) === lvl(g.level) && seen[k].nat >= (g.share_of_national || 0)))) return;
      var fl = K.LV_ORD[g.level] != null;
      var it = { flagged: fl, when: g.next_harvest, key: sortKey(g.next_harvest), lv: g.level, rank: lvl(g.level), share: sh[g.iso] || 0, nat: g.share_of_national || 0, html: clink(g.iso) + ', ' + K.regLink(g) + (fl ? ' <span class="cp-wlv">now ' + K.lv(g.level) + '</span>' : ''), short: K.cname(g.iso) + ' ' + K.lower(r.m) + ' harvest' };
      if (seen[k]) items.splice(items.indexOf(seen[k]), 1);
      seen[k] = it; items.push(it);
    });
    restrictions(r).on.forEach(function (x) { if (x.ends_date) items.push({ when: day(x.ends_date), key: String(x.ends_date).slice(0, 7), rank: 3, share: sh[x.iso] || 0, nat: 0, html: clink(x.iso) + ' ' + esc(x.measure) + ' due to end', short: K.cname(x.iso) + ' ' + x.measure + ' ends' }); });
    var byKey = function (a, b2) { return a.key < b2.key ? -1 : a.key > b2.key ? 1 : 0; };
    items.sort(function (a, b2) { return a.rank - b2.rank || b2.share - a.share || b2.nat - a.nat || byKey(a, b2); });
    /* Harvest dates of the flagged areas are already in Supply now (Next harvest column): one pointer line here, not a second list. */
    var dupes = items.filter(function (i) { return i.flagged; });
    items = items.filter(function (i) { return !i.flagged; });
    items = items.slice(0, 6);
    var nx = items.slice().sort(byKey)[0];   // earliest date among the items listed, for the verdict only
    var B = K.briefs(), c = B && K.BRIEF[r.m.dataKey] && B.crops && B.crops[K.BRIEF[r.m.dataKey]];
    /* "Top 3 producers ..." is a fact the Trade section already carries (on another basis), not something to watch. */
    var notes = ((c && c.drivers) || []).filter(function (d) { return d.direction === 'watch' && !/^\s*Top \d/i.test(d.evidence || ''); }).map(function (d) { return esc(K.dash(d.evidence)) + (d.source ? ' <span class="cp-mute">(' + esc(d.source) + ')</span>' : ''); });
    var es = (regs || []).map(function (g) { return g.outlook && g.outlook.enso_state; }).filter(Boolean)[0];
    if (es && K.ENSO[r.m.dataKey]) notes.unshift('El Niño: ' + esc(K.dash(es)) + '.');
    var pointer = dupes.length ? '<p class="cp-quiet">Harvest dates for the flagged growing areas are in <a href="#cp-s-supply" data-cpjump="cp-s-supply">Supply now</a>.</p>' : '';
    var html = pointer + (items.length ? '<ol class="cp-watch">' + items.map(function (i) { return '<li><span class="cp-when">' + esc(i.when) + '</span><span>' + (i.short && / harvest$/.test(i.short) ? '<span class="cp-mute">Harvest </span>' : '') + i.html + '</span></li>'; }).join('') + '</ol>' : '')
      + (notes.length ? '<ul class="cp-bul">' + notes.map(function (n) { return '<li>' + n + '</li>'; }).join('') + '</ul>' : '');
    return { id: 'cp-s-watch', label: 'What to watch', verdict: nx ? items.length + ' dated item' + (items.length > 1 ? 's' : '') + ' beyond the flagged areas; earliest: ' + esc(nx.short) + ', ' + esc(nx.when) + '.' : dupes.length ? 'Only the flagged areas\' harvests are dated; they are in Supply now.' : 'Nothing dated on file.', html: html,
      prov: 'Harvest windows: crop calendars in crop_signals.json (USDA FAS, FAO GIEWS). Order: crop-monitor level, then the country\'s share of world trade in this commodity (FAOSTAT). Watch notes: the rule-based market brief.' };
  }

  function news(r) {
    var env = LIVE.commodity_news, keys = (K.NEWS[r.m.dataKey] || []).concat([r.m.dataKey]);
    var base = { id: 'cp-s-news', label: 'Headlines' };
    if (!env || !env.data) return Object.assign(base, { verdict: 'The headline file did not load in this session.', html: '' });
    var it = (env.data.items || []).filter(function (x) { return (x.matched || []).some(function (k) { return keys.indexOf(k) >= 0; }); }).sort(function (a, b) { return String(b.published_at).localeCompare(String(a.published_at)); });
    var pull = day(String((env._meta || {}).generated_at || '').slice(0, 10));
    if (!it.length) return Object.assign(base, { verdict: 'No headline in the ' + pull + ' pull mentions ' + K.lower(r.m) + '.', html: '' });
    return Object.assign(base, { verdict: it.length + ' headline' + (it.length > 1 ? 's' : '') + ' in the ' + pull + ' pull; latest ' + day(String(it[0].published_at || '').slice(0, 10)) + '.',
      html: '<ul class="cp-news">' + it.slice(0, 6).map(function (x) { return '<li><a href="' + (/^https?:\/\//i.test(x.url || '') ? esc(x.url) : '#') + '" target="_blank" rel="noopener">' + esc(K.dash(x.title)) + '</a> <span class="cp-mute">' + esc(x.source) + ', ' + esc(day(String(x.published_at || '').slice(0, 10))) + '</span></li>'; }).join('') + '</ul>',
      prov: 'Publisher RSS, matched to the commodity by keyword.' });
  }

  function method(r, extra) {
    var mx = r.mx, li = [], cs = K.csAsOf();
    li.push('Price: World Bank Pink Sheet (CMO), monthly averages in nominal US dollars, observed' + (r.p ? ', latest ' + esc(mon(r.p.month)) : '') + '. No futures feed: no keyless daily futures source returns data.' + (r.lost.length ? ' Not in the latest workbook: ' + esc(r.lost.join(', ').replace(/_/g, ' ')) + '.' : ''));
    li.push('El Niño periods on the chart: months at or above the El Niño threshold (ONI +0.5, NOAA CPC). Monthly seasons are on file for the last 14 only; earlier events show their Dec-Feb peak season alone.');
    if (r.sup) li.push('Supply: crop monitor (crop_signals.json), ' + r.sup.areas + ' growing areas for ' + esc(r.sup.crop) + ', as of ' + esc(day(cs)) + '. Levels come from satellite vegetation health and rain (observed); forecasts, El Niño and price signals add weight but never set a level alone.');
    if (mx) li.push('Trade: FAOSTAT ' + (mx.matrix === 'fertilizer' ? 'fertilizer ' : '') + 'detailed trade matrix, ' + mx.year + ', ' + esc(mx.basis) + '. ' + Math.round(100 - mx.mirror_share_pct) + '% of tonnes are importer-reported, the rest from exporters\' declarations.' + ((mx.exporters_not_reporting || []).length ? ' ' + mx.exporters_not_reporting.map(K.cname).join(', ') + ' filed no export data, so ' + (mx.exporters_not_reporting.length > 1 ? 'their shares are' : 'its share is') + ' seen only through importers and understated.' : '')
      + ' "Reported only": the matrix covers under half of the importer\'s USDA PSD import estimate, so its supplier shares are partial.');
    if (r.enso && r.enso.regs.length) li.push('El Niño exposure: per-area average harvest change in past El Niño years, from the El Niño harvest model (fitted = modelled, literature = published). Word from the largest fall: High below -20%, Medium -5 to -20%, Low above -5%.');
    if (r.loc) li.push('Local prices: FAO GIEWS FPMA, ' + esc(r.loc.crop) + ' series in nominal local currency, latest months ' + esc(mon(r.loc.from)) + (r.loc.to !== r.loc.from ? ' to ' + esc(mon(r.loc.to)) : '') + ', observed.');
    if (extra && extra.photo) li.push('Photo: ' + extra.photo + '.');
    var B = K.briefs(), brief = B && K.BRIEF[r.m.dataKey] && B.crops && B.crops[K.BRIEF[r.m.dataKey]];
    return '<details class="cp-fold cp-method"><summary>Method and sources</summary><ul class="cp-meth">' + li.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>'
      + (brief && typeof _mbCrop === 'function' ? '<h4>Market brief</h4>' + _mbCrop(B, brief) : '') + '</details>';
  }

  window.CmdRisk = { risks: risks, watch: watch, news: news, method: method, restrictions: restrictions };
})();
