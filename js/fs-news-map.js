/* 2026-12-14 — News overlay for the Explore map, plus the shared story helpers (window.FSNews).
   Reads LIVE.commodity_news.data.stories (scripts/_news_importance.py). One marker per country, an icon for the top
   story's event type, a count badge when the country has more than one visible story. Markers are all the same size:
   importance is carried by the tier label and the ring, never by marker area.
   2026-12-22 (owner: the button should also show conflicts that hit crops and logistics trouble): the overlay is now
   "News and conflict". Beside the stories it draws two measured records: countries where the fighting counts for crops
   (ACLED; hapi_conflict.json crop_trigger, written by scripts/_conflict_rules.py) and where we track crops, and straits where dry-bulk
   ships are 25% or more under the usual of 2019-2023 (IMF PortWatch). One pin per place holds its records and its stories. Five groups filter pins and list.
   27 Dec 2026 (owner: "news and conflict overlays can be better"): fighting is drawn where it happens, as hatched provinces with 25 or more
   deaths in three months (data/ref/conflict_provinces.json), and the card counts the growing regions inside them. The cross sits in the
   province with most deaths; a country without a province split keeps it at the country's centre. A strait shows its figure.
   Visibility: the TOP_N highest-ranked stories with a place on the map, the rest in the list. Below 600 px the map shows no pins and
   the overlay opens as a list sheet. Works in every map mode; the mode switch belongs to js/fs-satellite.js. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var safeUrl = function (u) { u = String(u || '').trim(); return /^https?:\/\//i.test(u) ? u : ''; };
  var TIER_RANK = { Major: 0, Notable: 1, Background: 2 };
  /* `icon` names a shape in DIST_ICON_PATHS (index.html), the one icon set of the map and the event list. */
  var TYPES = {
    export_restriction: { label: 'Export restriction', icon: 'restriction' },
    labour_action: { label: 'Strike or walkout', icon: 'strike' },
    conflict_logistics: { label: 'Conflict, port or logistics', icon: 'chokepoint' },
    crop_weather: { label: 'Crop damage or weather', icon: 'weather' },
    food_crisis: { label: 'Famine or hunger crisis', icon: 'famine' },
    disease_pest: { label: 'Disease or pest', icon: 'pest' },
    policy_tariff: { label: 'Policy or tariff', icon: 'report' },
    demand_tender: { label: 'Demand or import tender', icon: 'tender' },
    price_spike: { label: 'Price move', icon: 'price_spike' },
    harvest_revision: { label: 'Harvest estimate revision', icon: 'harvest' },
    other: { label: 'Other', icon: 'claim' }
  };
  var WINDOWS = { '24h': 24, '7d': 168, '30d': 720 };
  var GROUPS = { hunger: 'Hunger', conflict: 'Conflict', logistics: 'Shipping and logistics', export_curbs: 'Export curbs', weather_pests: 'Weather and pests', markets: 'Prices and markets' };
  var GROUP_OF = { food_crisis: 'hunger', conflict_logistics: 'logistics', labour_action: 'logistics', export_restriction: 'export_curbs', crop_weather: 'weather_pests', disease_pest: 'weather_pests' };
  var groupOf = function (s) { return GROUPS[s.group] ? s.group : GROUP_OF[s.event_type] || 'markets'; };
  var TOP_N = 8, TOP_MIN = 10, HOT = 25;   /* stories on the map: rank points; provinces: deaths in three months, the line of scripts/_conflict_rules.py */
  var DROP_MIN = -25, BULK_MIN = 3;   /* the written rule for a strait pin */
  var S = { on: null, win: '7d', off: {}, layer: null, crops: null, panelOpen: false, prov: null, view: 'conflict' };
  try { var saved = localStorage.getItem('fs_news_overlay'); if (saved) S.on = saved === '1'; } catch (e) {}
  try { S.off = JSON.parse(localStorage.getItem('fs_news_off') || '{}') || {}; } catch (e) {}
  /* null = not chosen: on with All signals and Risk score, off on a single data layer, where the pins would cover that layer's own marks. */
  function isOn() { return S.on == null ? !(window.FSSat && FSSat.mode === 'satellite' && FSSat.overlay) : S.on; }

  function env() { return (typeof LIVE !== 'undefined' && LIVE && LIVE.commodity_news) ? (LIVE.commodity_news.data || LIVE.commodity_news) : null; }
  function stories() { var d = env(); return (d && Array.isArray(d.stories)) ? d.stories : []; }
  var _byId = null, _byUrl = null, _src = null;
  function index() {
    var all = stories();
    if (_src === all && _byId) return;
    _src = all; _byId = {}; _byUrl = {};
    all.forEach(function (s) { _byId[s.id] = s; (s.sources || []).forEach(function (m) { if (m && m.url) _byUrl[m.url] = s; }); if (s.url) _byUrl[s.url] = s; });
  }
  function storyFor(item) {
    if (!item) return null; index();
    return (item.story_id && _byId[item.story_id]) || (item.url && _byUrl[item.url]) || null;
  }
  function tierRank(t) { return t in TIER_RANK ? TIER_RANK[t] : 3; }
  function ageH(s) { var t = Date.parse(s.last_seen || s.first_seen || ''); return isFinite(t) ? (Date.now() - t) / 36e5 : Infinity; }
  function nameOf(iso) { try { if (typeof _nameFromISO === 'function') return _nameFromISO(iso) || iso; } catch (e) {} return iso; }
  function commodityLabel(k) { try { if (typeof _newsCommodityLabel === 'function') return _newsCommodityLabel(k); } catch (e) {} return String(k || '').replace(/_/g, ' '); }
  function fmtKt(kt) { try { if (typeof _newsFmtKt === 'function') return _newsFmtKt(kt); } catch (e) {} return kt >= 1000 ? (kt / 1000).toFixed(1) + ' million MT' : (Math.round(kt) * 1000).toLocaleString('en-GB') + ' MT'; }
  function dayMon(iso) { var t = Date.parse(iso || ''); return isFinite(t) ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).replace('Sept', 'Sep') : 'date unknown'; }
  function shape(k) { return typeof distIconSVG === 'function' ? distIconSVG(k, 15) : ''; }
  function icon(type) { return shape((TYPES[type] || TYPES.other).icon); }

  /* Sort helper for any list of feed items: tier, then score, then recency. Items with no story go last. */
  function sortItems(items) {
    return items.slice().sort(function (a, b) {
      var sa = storyFor(a), sb = storyFor(b);
      var ra = sa ? tierRank(sa.tier) : 4, rb = sb ? tierRank(sb.tier) : 4;
      if (ra !== rb) return ra - rb;
      var d = (sb ? sb.score : 0) - (sa ? sa.score : 0); if (d) return d;
      return (Date.parse(b.published_at || '') || 0) - (Date.parse(a.published_at || '') || 0);
    });
  }
  function tierBadge(s, compact) {
    if (!s) return '';
    var conf = s.confirmation && s.confirmation.status === 'agency-confirmed';
    return '<span class="fsn-tier is-' + esc(String(s.tier).toLowerCase()) + '" title="Importance tier from the written rule table: ' + esc(s.score) + ' points">' + esc(s.tier) + '</span>' +
      (compact ? '' : '<span class="fsn-type">' + icon(s.event_type) + esc((TYPES[s.event_type] || TYPES.other).label) + '</span>') +
      (s.n_sources > 1 ? '<span class="fsn-n">' + esc(s.n_sources) + ' outlets</span>' : '') +
      '<span class="fsn-conf ' + (conf ? 'is-confirmed' : 'is-claim') + '">' + (conf ? 'Agency-confirmed' : 'Publisher claim') + '</span>';
  }
  function reasonsHtml(s) {
    return '<ul class="fsn-reasons">' + (s.reasons || []).map(function (r) {
      var p = r.points > 0 ? '+' + r.points : String(r.points);
      var t = String(r.text || '').replace(/: -?\d+(\.\d+)? points$/, '').replace(/\busdaPSD\b/g, 'USDA').replace(/\b[A-Z]{3}\b/g, function (c) { return nameOf(c) || c; });
      return '<li><b>' + esc(p) + '</b> ' + esc(t) + '</li>';
    }).join('') + '<li class="fsn-total"><b>' + esc(s.score) + '</b> points, ' + esc(s.tier) + '</li></ul>';
  }
  /* What an event can reach: the country's crops, their stage now, their part of world exports and the buyers that lean on them. */
  function stakes(iso, crops, n) {
    var h = window.FSEffect && FSEffect.stakeHtml ? FSEffect.stakeHtml(iso, crops, n) : '';
    return h ? '<div class="fsn-sk"><h5>Food the world buys from ' + esc(nameOf(iso)) + '</h5><ul>' + h + '</ul></div>' : '';
  }
  function passers(id) {
    var c = ((typeof LIVE !== 'undefined' && LIVE.chokepoint_flows) || {}).chokepoints || {}, L = ((c[id] || {}).exposed || []).filter(function (e) { return e.share_of_imports_pct >= 10; }).sort(function (a, b) { return b.share_of_imports_pct - a.share_of_imports_pct; });
    if (!c[id]) return '';
    if (!L.length) return '<div class="fsn-sk"><h5>Who depends on it</h5><p class="fsn-cor">' + ((c[id].exposed || []).length ? (function (a) { return a.slice(0, 6).join(', ') + (a.length > 6 ? ' and ' + (a.length - 6) + ' more' : '') + ' bring in food this way; how much is not on file.' + (c[id].no_alternative ? ' There is no other sea route.' : ''); })((c[id].exposed || []).map(function (e) { return esc(nameOf(e.iso)); }).filter(function (x, i, a) { return a.indexOf(x) === i; })) : 'No country list on file.') + '</p></div>';
    return '<div class="fsn-sk"><h5>Who depends on it</h5><ul class="fsn-dep">' + L.slice(0, 5).map(function (e) { return '<li><span>' + esc(nameOf(e.iso)) + '</span><i><u style="width:' + Math.min(100, e.share_of_imports_pct) + '%"></u></i><b>' + (e.share_is_ceiling ? 'max ' : '') + Math.round(e.share_of_imports_pct) + '%</b><small>of ' + esc(commodityLabel(e.commodity)) + ' imports</small></li>'; }).join('') + '</ul>' +
      '<p class="fsn-m">' + (L.length > 5 ? (L.length - 5) + ' more country and crop pairs over 10%. ' : '') + (c[id].no_alternative ? 'There is no other sea route.' : 'Ships can take a longer route.') + '</p></div>';
  }
  function cardHtml(s, open) {
    var href = safeUrl(s.url);
    var conf = s.confirmation || {};
    var recs = (conf.records || []).map(function (r) {
      var link = r.feed === 'early_warning' && r.row_id
        ? '<a href="/?tab=warning&amp;ew=' + encodeURIComponent(r.row_id) + '" data-ew-open="' + esc(r.row_id) + '">' + esc(r.label) + '</a>'
        : (safeUrl(r.url) ? '<a href="' + esc(safeUrl(r.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(r.label) + '</a>'
          : (r.url && r.url.indexOf('?tab=warning') === 0 ? '<a href="/?tab=warning" data-ew-open="">' + esc(r.label) + '</a>' : esc(r.label)));
      return '<li>' + link + (r.date ? ' <span class="fsn-m">' + esc(r.date) + '</span>' : '') + '</li>';
    }).join('');
    var top = (s.exposed || [])[0];
    /* Who is on the other end of the trade this story is about: yearly tonnage from the trade atlas. */
    var vol = function (kt) { return window.FSEffect ? FSEffect.mt(kt * 1000) : fmtKt(kt); };
    var same = top ? (s.exposed || []).filter(function (x) { return x.via === top.via && x.commodity === top.commodity && x.role === top.role; }).slice(0, 3) : [];
    var corridor = top ? '<p class="fsn-cor"><b>Trade it touches.</b> ' + esc(commodityLabel(top.commodity).replace(/^./, function (c) { return c.toUpperCase(); })) + (top.via ? ' from ' + esc(nameOf(top.via)) : '') + ' to ' +
      same.map(function (x) { return esc(nameOf(x.iso)) + ' (' + esc(vol(x.kt)) + ')'; }).join(', ') + ' a year.</p>' : '';
    var pin = s.place_iso || (s.countries || [])[0], sk = pin ? stakes(pin, s.commodities, 2) : '';
    var srcs = (s.sources || []).map(function (m) {
      var u = safeUrl(m.url);
      return '<li>' + (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(m.source) + '</a>' : esc(m.source)) + ' <span class="fsn-m">' + esc(dayMon(m.published_at)) + '</span></li>';
    }).join('');
    var cm = (s.commodities || [])[0];
    var ctry = (s.countries || [])[0];
    var ewRow = (conf.records || []).filter(function (r) { return r.feed === 'early_warning' && r.row_id; })[0];
    var links = '<div class="fsn-links">' +
      '<a href="/?tab=warning' + (ewRow ? '&amp;ew=' + encodeURIComponent(ewRow.row_id) : '') + '" data-ew-open="' + esc(ewRow ? ewRow.row_id : '') + '">Early warning</a>' +
      (cm ? '<a href="?tab=commodities&amp;commodity=' + encodeURIComponent(cm) + '">' + esc(commodityLabel(cm)) + ' brief</a>' : '') +
      (ctry ? '<a href="#" data-fsn-country="' + esc(ctry) + '">' + esc(nameOf(ctry)) + '</a>' : '') + '</div>';
    /* 27 Dec 2026: headline, who says it and whether an agency record agrees; then the trade it touches. How it is ranked is one fold. */
    var sure = conf.status === 'agency-confirmed', type = (TYPES[s.event_type] || TYPES.other).label;
    var body = (recs ? '<div class="fsn-sec"><b>Agency record' + ((conf.records || []).length > 1 ? 's' : '') + '</b><ul>' + recs + '</ul></div>' : '') + (sk || corridor) +
      '<details class="fsn-more"><summary>' + (s.n_sources > 1 ? esc(s.n_sources) + ' outlets, and why it is ranked ' : 'Why it is ranked ') + esc(s.tier) + '</summary>' + (s.n_sources > 1 ? '<ul class="fsn-srcs">' + srcs + '</ul>' : '') + reasonsHtml(s) + '</details>' + links;
    return '<article class="fsn-card">' +
      (href ? '<a class="fsn-hl" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(s.title) + '</a>' : '<span class="fsn-hl">' + esc(s.title) + '</span>') +
      '<div class="fsn-m">' + esc(s.source) + ', ' + esc(dayMon(s.last_seen || s.first_seen)) + '. ' + (sure ? '<span class="fsn-conf is-confirmed">An agency record agrees</span>' : open ? 'Not confirmed by an agency' : esc(type)) + '</div>' +
      (open ? body : '<details class="fsn-more"><summary>What it touches</summary>' + body + '</details>') + '</article>';
  }

  /* ---------- filtering ---------- */
  function visible(minTier) {
    var h = WINDOWS[S.win] || 168;
    return stories().filter(function (s) {
      if (ageH(s) > h) return false;
      if (S.off[groupOf(s)]) return false;
      return tierRank(s.tier) <= minTier;
    });
  }
  /* The stories the map shows: the highest-ranked ones with a place, never the type "other". */
  function onMap() { return visible(2).filter(function (s) { return s.score >= TOP_MIN && s.event_type !== 'other' && placeOf(s); }).sort(function (a, b) { return b.score - a.score; }).slice(0, TOP_N); }
  function mapObj() { return window.Globe && Globe.state && Globe.state.map; }
  function isMobile() { return window.matchMedia && window.matchMedia('(max-width: 600px)').matches; }
  var CHOKE_LL = { suez: [30.5, 32.35], bab_el_mandeb: [12.6, 43.3], hormuz: [26.6, 56.3], turkish_straits: [41.1, 29.05],
    black_sea_ports: [46.5, 30.7], kerch: [45.3, 36.5], cape_of_good_hope: [-35.2, 18.6], magellan: [-53.5, -70.5], taiwan: [24.5, 119.5], malacca: [2.5, 101.3], panama: [9.1, -79.7], gibraltar: [35.95, -5.6], dover: [51.0, 1.4] };
  var CHOKE_NAME = { suez: 'Suez Canal', bab_el_mandeb: 'Bab el-Mandeb', hormuz: 'Strait of Hormuz', turkish_straits: 'Turkish Straits',
    black_sea_ports: 'Black Sea ports', malacca: 'Strait of Malacca', panama: 'Panama Canal', gibraltar: 'Strait of Gibraltar', dover: 'Dover Strait' };
  /* ---------- measured records ---------- */
  var num = function (n) { return Number(n).toLocaleString('en-GB'); };
  function cropsOf(iso) {
    var rs = ((S.crops && S.crops.regions) || []).filter(function (r) { return r.iso === iso; }), names = [];
    rs.forEach(function (r) { var n = String(r.crop_label || r.crop).toLowerCase(); if (names.indexOf(n) < 0) names.push(n); });
    return { n: rs.length, names: names, flagged: rs.filter(function (r) { return /^(alert|warning|monitor|watch)$/.test(r.level); }).length };
  }
  /* Province outlines, loaded once when the overlay is first drawn. Names are the ones of the conflict feed. */
  var nrm = function (s) { return String(s || '').normalize('NFKD').replace(/[^A-Za-z]/g, '').toLowerCase(); };
  function hotAreas(iso) {
    var c = S.hot || (S.hot = {}); if (c[iso]) return c[iso];
    var a = ((LIVE.hapi_conflict || {})[iso] || {}).admin1_fatalities_90d, P = S.prov && S.prov[iso]; if (!a || !P) return [];
    var want = {}; Object.keys(a).forEach(function (k) { want[nrm(k)] = k; });
    return (c[iso] = P.map(function (p) {
      var names = p.n.map(nrm).filter(function (n, i, l) { return want[n] && l.indexOf(n) === i; }).map(function (n) { return want[n]; }), d = names.reduce(function (t, n) { return t + a[n]; }, 0);
      return { name: names.length > 1 ? p.n[p.n.length - 1] : names[0], names: names, d: d, p: p.p };
    }).filter(function (p) { return p.d >= HOT; }).sort(function (x, y) { return y.d - x.d; }));
  }
  function inRing(r, y, x) { var c = false; for (var i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][0] > y) !== (r[j][0] > y) && x < (r[j][1] - r[i][1]) * (y - r[i][0]) / (r[j][0] - r[i][0]) + r[i][1]) c = !c; return c; }
  function middle(p) {   /* centre of the largest part */
    var r = p.p.reduce(function (a, b) { return b.length > a.length ? b : a; }), A = 0, y = 0, x = 0;
    for (var i = 0, j = r.length - 1; i < r.length; j = i++) { var f = r[j][1] * r[i][0] - r[i][1] * r[j][0]; A += f; x += (r[j][1] + r[i][1]) * f; y += (r[j][0] + r[i][0]) * f; }
    return A ? [y / (3 * A), x / (3 * A)] : r[0];
  }
  /* The growing regions whose centre lies in a province with fighting. */
  function fieldsIn(iso) {
    var H = hotAreas(iso), rs = ((S.crops && S.crops.regions) || []).filter(function (r) { return r.iso === iso && H.some(function (h) { return h.p.some(function (g) { return inRing(g, r.lat, r.lon); }); }); });
    return { n: rs.length, bad: rs.filter(function (r) { return /^(alert|warning|monitor)$/.test(r.level); }) };
  }
  function conflicts() {
    var d = (typeof LIVE !== 'undefined' && LIVE && LIVE.hapi_conflict) || {};
    return Object.keys(d).filter(function (k) { return d[k] && d[k].crop_trigger && d[k].crop_trigger.counts && ll(k); }).map(function (k) {
      var H = hotAreas(k); return { kind: 'conflict', key: k, ll: H.length ? middle(H[0]) : ll(k), name: nameOf(k), v: d[k], crops: cropsOf(k) };
    }).filter(function (c) { return c.crops.n; }).sort(function (a, b) { return b.v.fatalities_90d - a.v.fatalities_90d; });
  }
  function straits() {
    var d = (typeof LIVE !== 'undefined' && LIVE && LIVE.portwatch) || {};
    return Object.keys(d).map(function (k) {
      var v = d[k], id = k === 'bosporus' ? 'turkish_straits' : k;
      return v && v.vs_usual && v.vs_usual.dry_bulk_pct <= DROP_MIN && (v.usual_transits_per_day || {}).dry_bulk >= BULK_MIN && CHOKE_LL[id] ? { kind: 'logistics', key: 'cp:' + id, ll: CHOKE_LL[id], name: v.name, v: v } : null;
    }).filter(Boolean).sort(function (a, b) { return a.v.vs_usual.dry_bulk_pct - b.v.vs_usual.dry_bulk_pct; });
  }
  function records() { return conflicts().concat(straits()).filter(function (r) { return !S.off[r.kind]; }); }
  function recIcon(k) { return shape(k === 'conflict' ? 'conflict' : 'chokepoint'); }
  /* One figure with its words, and a plain bar; the bar is hidden from screen readers because the number stands beside it. */
  var big = function (n, t) { return '<p class="fsn-big"><b>' + esc(n) + '</b>' + esc(t) + '</p>'; };
  var bar = function (v, max, lv) { return window.FSEffect ? FSEffect.meter(v, null, max, lv) : '<span></span>'; };
  /* Where: the provinces over the line when ACLED splits the country, else that the total may be far from the fields. */
  function whereHtml(v) {
    var a = v.admin1_fatalities_90d, top = a ? Object.keys(a).filter(function (k) { return a[k] >= 25; }).sort(function (x, y) { return a[y] - a[x]; }) : [];
    return a ? '<li>' + (top.length > 1 ? 'In ' + top.length + ' provinces, most in ' : 'Most in ') + top.slice(0, 3).map(function (k) { return esc(k) + ' (' + num(a[k]) + ')'; }).join(', ') + '.</li>'
      : '<li>' + (v.usual_fatalities_90d != null ? 'Usual here: ' + num(Math.round(v.usual_fatalities_90d)) + ' in three months. ' : '') + 'The total covers the whole country, also far from farmland.</li>';
  }
  function recHtml(r) {
    var v = r.v, c = r.crops, head, body, src;
    if (r.kind === 'conflict') {
      head = big(num(v.fatalities_90d), 'people killed in the fighting, ' + dayMon(v.window_start) + ' to ' + dayMon(v.window_end));
      body = '<p class="fsn-why">It can stop sowing and harvest, and hold up storage and shipping.</p>';
      var F = hotAreas(r.key).length ? fieldsIn(r.key) : null;
      src = F ? (F.n ? '<b>' + F.n + ' of ' + c.n + '</b> growing regions we follow lie in these provinces' + (F.bad.length ? ', <b>' + F.bad.length + '</b> of them with crop stress: ' + F.bad.slice(0, 2).map(function (x) { return esc(String(x.crop_label || x.crop).toLowerCase() + ' in ' + x.area); }).join(', ') + '.' : '. None has crop stress now.') : 'None of the ' + c.n + ' growing regions we follow lies in these provinces.')
        : (c.flagged ? c.flagged + ' of the ' + c.n + ' growing regions we follow here ' + (c.flagged === 1 ? 'is' : 'are') + ' also flagged for crop stress. ' : '');
      src = '<ul class="fsn-pts">' + whereHtml(v) + (src ? '<li>' + src + '</li>' : '') + '</ul><div class="fsn-m">ACLED via HDX HAPI, ' + num(v.events_90d) + ' violent events.' + (hotAreas(r.key).length ? ' Province outlines: geoBoundaries, Natural Earth.' : '') + '</div>';
    } else {
      var a = v.transits_per_day.dry_bulk, b = v.usual_transits_per_day.dry_bulk, d = Math.abs(Math.round(v.vs_usual.dry_bulk_pct));
      head = big(d + '% fewer', 'grain-type ships a day than usual') + '<div class="fsn-ba"><span>Now</span>' + bar(a, Math.max(a, b)) + '<b>' + a.toFixed(1) + ' a day</b><span>Usual</span>' + bar(b, Math.max(a, b), 'q') + '<b>' + b.toFixed(1) + ' a day</b></div>';
      body = '<p class="fsn-why">Cargo can arrive later or cost more.' + (v.ladder ? ' Low since ' + esc(dayMon(v.ladder.since) + ' ' + v.ladder.since.slice(0, 4)) + '.' : '') + '</p>';
      src = '<div class="fsn-m">Dry-bulk ships also carry fertilizer, ore and coal. Usual is 2019-2023. IMF PortWatch estimate, ' + v.window_days + ' days to ' + esc(dayMon(v.latest_date)) + '.</div>';
    }
    return '<article class="fsn-card fsn-rec is-' + r.kind + '">' + head + body + (r.kind === 'conflict' ? stakes(r.key, null, 3) : passers(r.key.replace(/^cp:/, ''))) + src +
      (r.kind === 'conflict' ? '<div class="fsn-links"><a href="#" data-fsn-country="' + esc(r.key) + '">Open ' + esc(r.name) + '</a></div>' : '<div class="fsn-links"><a href="/?tab=disturbances" data-tabgo="disturbances">All shipping lanes</a></div>') + '</article>';
  }
  /* One line per record in the list; a click moves the map there and opens the full card. */
  function recRow(r) {
    var c = r.crops;
    return '<button type="button" class="fsn-row is-' + r.kind + '" data-fsn-rec="' + esc(r.key) + '">' + recIcon(r.kind) + '<span>' + esc(r.name) + '<small>' + esc(c ? c.names.slice(0, 3).join(', ') : r.v.transits_per_day.dry_bulk.toFixed(1) + ' ships a day, usual ' + r.v.usual_transits_per_day.dry_bulk.toFixed(1)) + '</small></span><b>' + (c ? num(r.v.fatalities_90d) : Math.round(r.v.vs_usual.dry_bulk_pct) + '%') + '</b></button>';
  }
  /* Where a story sits: the first country it names, else the chokepoint it names. */
  function placeOf(s) {
    var iso = s.place_iso || (s.countries || [])[0];
    if (iso && ll(iso)) return { key: iso, ll: ll(iso), name: nameOf(iso) };
    if (s.chokepoint && CHOKE_LL[s.chokepoint]) return { key: 'cp:' + s.chokepoint, ll: CHOKE_LL[s.chokepoint], name: CHOKE_NAME[s.chokepoint] };
    return null;
  }
  function ll(iso) { try { if (typeof COUNTRY_LL !== 'undefined' && COUNTRY_LL[iso]) return COUNTRY_LL[iso]; } catch (e) {} return null; }

  var PIN = 16;   /* centred on its place: most marks stand for a whole country, so none points at a spot */
  /* 2026-12-25 (owner: "icons are still unprofessional"): on the map an event is one of three line marks, white on a dark casing: a cross
     for conflict, an open diamond for shipping, an open square for other news. A pictogram at 12 px was a grey smudge in a box and
     competed with the crop marks. The lists and cards keep their pictograms. */
  var SHAPE = { conflict: 'M3.200 3.200 10.800 10.800M10.800 3.200 3.200 10.800', logistics: 'M7 1.800 12.200 7 7 12.200 1.800 7Z', news: 'M2.800 2.800H11.200V11.200H2.800Z' }, KIND = { conflict: 'Conflict', logistics: 'Shipping', news: 'Other news' };
  var kindOf = function (rec, top) { var g = rec ? rec.kind : groupOf(top); return SHAPE[g] ? g : 'news'; };
  function mark(k) { return '<svg viewBox="0 0 14 14" width="14" height="14" fill="none" aria-hidden="true"><path d="' + SHAPE[k] + '" stroke="#0b0d10" stroke-width="4.400" stroke-linejoin="round" stroke-linecap="round"/><path d="' + SHAPE[k] + '" stroke="currentColor" stroke-width="1.800" stroke-linejoin="round" stroke-linecap="round"/></svg>'; }
  /* The kinds of event on the map now, each a switch in the map key. "Other news" stands for every group without a mark of its own. */
  var groupsOf = function (g) { return g === 'news' ? Object.keys(GROUPS).filter(function (x) { return !SHAPE[x]; }) : [g]; }, kindOff = function (g) { return groupsOf(g).every(function (x) { return S.off[x]; }); };
  function key() {
    var k = S.kinds || {}; if (!isOn()) return '';
    return Object.keys(KIND).filter(function (g) { return k[g] || kindOff(g); }).map(function (g) { return '<button type="button" class="fsk-b" data-fsn-kind="' + g + '" aria-pressed="' + !kindOff(g) + '" title="Show or hide on the map">' + mark(g) + '<span>' + KIND[g] + '</span></button>'; }).join('');
  }
  function draw() {
    var m = mapObj(); if (!m || typeof L === 'undefined') return;
    if (!m.getPane('fsNews')) { var p = m.createPane('fsNews'); p.style.zIndex = 655; }
    if (S.layer) { m.removeLayer(S.layer); S.layer = null; }
    S.pins = {}; S.cards = {}; S.kinds = {};
    [].forEach.call(document.querySelectorAll('[data-fsn-key]'), function (el) { el.innerHTML = ''; });
    renderChip();
    if (!isOn() || isMobile()) return;
    var at = {}, put = function (p) { return at[p.key] || (at[p.key] = { ll: p.ll, name: p.name, recs: [], list: [] }); };
    /* On the Risk score map the Conflict and shocks layer already marks the same conflicts and straits. */
    var dist = window.FSDistMap && FSDistMap.count && window.FSSat && FSSat.mode === 'risk', theirs = function (k) { return dist && FSDistMap.has(k); };
    records().forEach(function (r) { if (!dist) put(r).recs.push(r); });
    onMap().forEach(function (s) { var p = placeOf(s); if (p && !theirs(p.key)) put(p).list.push(s); });   /* that layer's card lists the headlines of its places */
    S.layer = L.layerGroup();
    if (!S.prov && !S.provAsk) { S.provAsk = true; fetch('data/ref/conflict_provinces.json').then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (d) { S.prov = d.data; S.hot = {}; refresh(); }).catch(function () {}); }   /* no outlines: the crosses still show */
    if (!m.getPane('fsWar')) { m.createPane('fsWar').style.zIndex = 420; S.svg = L.svg({ pane: 'fsWar', padding: .5 }); }
    S.areas = {};
    if (!dist) records().forEach(function (r) {
      if (r.kind !== 'conflict') return;
      S.areas[r.key] = hotAreas(r.key).map(function (h) {
        return L.polygon(h.p, { pane: 'fsWar', renderer: S.svg, className: 'fsn-war', color: '#e8e4da', weight: 1, opacity: .55, fillColor: '#e8e4da', fillOpacity: 1, bubblingMouseEvents: false })
          .bindTooltip('<div class="fsbx"><div class="fsbx-h">' + mark('conflict') + '<b>' + esc(h.name) + '</b><span>' + esc(r.name) + '</span></div><div class="fsbx-c"><b>' + num(h.d) + '</b> people killed in the fighting, ' + esc(dayMon(r.v.window_start)) + ' to ' + esc(dayMon(r.v.window_end)) + '</div><div class="fsbx-f">ACLED. Click for the full card.</div></div>', { sticky: true, className: 'fssat-tip fsdot-tw' })
          .on('click', function () { showPlace(r.key, true); }).addTo(S.layer);
      });
    });
    Object.keys(at).forEach(function (key) {
      var pl = at[key], list = pl.list.sort(function (a, b) { return tierRank(a.tier) - tierRank(b.tier) || b.score - a.score; });
      var rec = pl.recs[0], top = list[0], n = pl.recs.length + list.length, what = rec ? recTitle(rec) : top.tier + ', ' + (TYPES[top.event_type] || TYPES.other).label;
      var kd = kindOf(rec, top); S.kinds[kd] = 1;
      var mk = L.marker(pl.ll, {
        pane: 'fsNews', keyboard: true, riseOnHover: true,
        icon: L.divIcon({ className: 'fsn-pin-wrap', html: '<span class="fsn-pin is-' + kd + '">' + mark(kd) + (kd === 'logistics' && rec ? '<i class="fsn-fig">' + Math.round(rec.v.vs_usual.dry_bulk_pct) + '%</i>' : '') + (n > 1 ? '<i class="fsn-count">' + n + '</i>' : '') + '</span>', iconSize: [PIN, PIN], iconAnchor: [PIN / 2, PIN / 2], popupAnchor: [0, -PIN / 2] }),
        alt: pl.name + ': ' + what + (list.length ? ', ' + list.length + ' news ' + (list.length === 1 ? 'story' : 'stories') : '')
      });
      /* 2026-12-24: the card docks at the side of the map, like the region report; a popup was cut off under the toolbar near the top. */
      S.cards[key] = function () {
        return '<div class="fsn-pop"><div class="fsn-pop-h">' + esc(pl.name) + (list.length ? ' · ' + list.length + ' ' + (list.length === 1 ? 'story' : 'stories') : '') + '</div>' + pl.recs.map(recHtml).join('') +
          list.slice(0, 3).map(function (s, i) { return cardHtml(s, i === 0); }).join('') +
          (list.length > 3 ? '<p class="fsn-m">' + (list.length - 3) + ' more in the list.</p>' : '') + '</div>';
      };
      mk.on('click', function () { showPlace(key, true); });
      mk.on('keypress', function (e) { if (e.originalEvent && e.originalEvent.key === 'Enter') showPlace(key, true); });   /* Leaflet opens popups by keyboard, not click handlers */
      mk.bindTooltip(hover(key, pl, rec, top, kd, list), { direction: 'top', offset: [0, -PIN / 2 - 2], className: 'fssat-tip fsdot-tw' });
      mk.on('tooltipopen', function (e) { if (S.place === key) mk.closeTooltip(); else if (window.FSSatDots && FSSatDots.beside) FSSatDots.beside.call(mk, e); });   /* its card says it all */
      mk.fsKey = key; S.layer.addLayer(mk); S.pins[key] = mk;
    });
    S.layer.addTo(m); hatch(); spread(); markPin();
  }
  /* The fill of the provinces: thin diagonal lines, so the land and the crop marks stay readable. */
  function hatch() {
    var c = S.svg && S.svg._container; if (!c) return;
    if (!c.querySelector('#fsn-hatch')) c.insertAdjacentHTML('afterbegin', '<defs><pattern id="fsn-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#0b0d10" fill-opacity=".18"/><rect width="1.200" height="6" fill="#e8e4da" fill-opacity=".62"/></pattern></defs>');
  }
  /* 2026-12-22: a pin steps aside, with a short line back to its place, when it would cover a crop mark or another pin. A pin
     stands for a whole country or lane, so a 30 px step loses nothing. */
  function spread() {
    var m = mapObj(); if (!m || !S.layer) return;
    var px = function (ll) { return m.latLngToContainerPoint(ll); };
    var marks = ((window.FSSatDots && FSSatDots.marks) || []).map(function (k) { var q = px([k.lat, k.lon]); return { x: q.x + k.dx, y: q.y + k.dy, w: k.lv === 'alert' ? 20 : 14, lv: k.lv }; });
    var taken = marks.filter(function (k) { return k.lv === 'alert'; }), soft = marks.filter(function (k) { return k.lv !== 'alert'; });
    var hits = function (l, x, y) { return l.some(function (t) { return Math.abs(t.x - x) < t.w && Math.abs(t.y - y) < t.w; }); };
    /* Never on an Alert or another pin; off a Warning too when a short step is enough. */
    var find = function (q, rs, list) {
      var at = null;
      rs.some(function (r) { return (r ? [0, 45, 315, 90, 270, 135, 225, 180] : [0]).some(function (a) {
        var x = Math.round(r * Math.cos(a * Math.PI / 180)), y = Math.round(r * Math.sin(a * Math.PI / 180));
        if (hits(list, q.x + x, q.y + y)) return false; at = [x, y]; return true; }); });
      return at;
    };
    Object.keys(S.pins).forEach(function (k) {
      var mk = S.pins[k], el = mk.getElement(), pin = el && el.querySelector('.fsn-pin'); if (!pin) return;
      var q = px(mk.getLatLng()), at = find(q, [0, 15, 22, 30], taken.concat(soft)) || find(q, [0, 22, 30, 44, 58], taken) || [0, 0], dx = at[0], dy = at[1];
      taken.push({ x: q.x + dx, y: q.y + dy, w: 21 });
      pin.style.transform = dx || dy ? 'translate(' + dx + 'px,' + dy + 'px)' : '';
      var ln = el.querySelector('.fsn-lead'), len = Math.hypot(dx, dy); if (ln) ln.remove();
      if (len > 24) { ln = document.createElement('i'); ln.className = 'fsn-lead'; ln.style.width = len + 'px'; ln.style.transform = 'rotate(' + Math.atan2(dy, dx) + 'rad)'; el.insertBefore(ln, pin); }
    });
    [].forEach.call(document.querySelectorAll('[data-fsn-key]'), function (el) { el.innerHTML = key(); });
    if (window.FSSatDots && FSSatDots.relabel) FSSatDots.relabel();   /* the crop labels step around the pins */
  }
  /* The news of one place, for the card of the Conflict and shocks layer. */
  function headlines(key) {
    var L = onMap().filter(function (s) { var p = placeOf(s); return p && p.key === key; }).sort(function (a, b) { return tierRank(a.tier) - tierRank(b.tier) || b.score - a.score; }).slice(0, 3);
    return L.length ? '<div class="fsn-sk"><h5>In the news</h5><ul class="fsn-srcs">' + L.map(function (s) { var u = safeUrl(s.url); return '<li>' + (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(s.title) + '</a>' : esc(s.title)) + ' <span class="fsn-m">' + esc(s.source) + ', ' + esc(dayMon(s.last_seen || s.first_seen)) + '</span></li>'; }).join('') + '</ul></div>' : '';
  }
  /* The hover box of a mark, built like the one of a growing region: what and where, the figure, what it can reach, the source. */
  function hover(key, pl, rec, top, kd, list) {
    var v = rec && rec.v, E = window.FSEffect, h = '', src;
    if (rec && rec.kind === 'conflict') { h = '<div class="fsbx-c"><b>' + num(v.fatalities_90d) + '</b> people killed in the fighting, ' + esc(dayMon(v.window_start)) + ' to ' + esc(dayMon(v.window_end)) + '</div>'; src = 'ACLED, whole country'; var hv = hotAreas(key), fi = hv.length && fieldsIn(key); if (fi && fi.n) h += '<div class="fsbx-p">' + fi.n + ' growing region' + (fi.n === 1 ? '' : 's') + ' in the hatched provinces' + (fi.bad.length ? ', ' + fi.bad.length + ' with crop stress' : '') + '.</div>'; }
    else if (rec) {
      var a = v.transits_per_day.dry_bulk, b = v.usual_transits_per_day.dry_bulk;
      h = '<div class="fsbx-c"><b>' + Math.round(v.vs_usual.dry_bulk_pct) + '%</b> grain-type ships against the usual of 2019-2023</div><div class="fsbx-n"><div class="fsbx-r"><span>Ships a day</span>' + (E ? E.meter(a, b, 1.1 * Math.max(a, b)) : '<span></span>') + '<span class="fsbx-v"><b>' + a.toFixed(1) + '</b>, usual ' + b.toFixed(1) + '</span></div></div>'; src = 'IMF PortWatch, ' + v.window_days + ' days to ' + dayMon(v.latest_date);
    } else {
      var ok = top.confirmation && top.confirmation.status === 'agency-confirmed';
      h = '<div class="fsbx-c"><b>' + esc(top.title) + '</b></div><div class="fsbx-p">' + (ok ? 'Confirmed by an agency record.' : 'Reported by the publisher, not confirmed.') + '</div>'; src = top.source + ', ' + dayMon(top.last_seen || top.first_seen);
    }
    var L = E && E.atStake && !/^cp:/.test(key) ? E.atStake(key, rec ? null : top.commodities, 2).filter(function (x) { return ((x.effect.exports || {}).world_pct || 0) >= 1; }) : [];
    if (L.length) h += '<div class="fsbx-n"><div class="fsbx-p">Part of world exports that comes from here</div>' + L.map(function (x) { var w = x.effect.exports.world_pct; return '<div class="fsbx-r"><span>' + esc(String(E.pname(x)).replace(/^./, function (c) { return c.toUpperCase(); })) + '</span>' + E.meter(w, null, 100) + '<span class="fsbx-v"><b>' + Math.round(w) + '%</b></span></div>'; }).join('') + '</div>';
    var more = list.length - (rec ? 0 : 1);
    return '<div class="fsbx"><div class="fsbx-h">' + mark(kd) + '<b>' + esc(pl.name) + '</b><span>' + KIND[kd] + '</span></div>' + h + '<div class="fsbx-f">' + esc(src) + '. ' + (more > 0 ? more + (rec ? '' : ' more') + ' news ' + (more === 1 ? 'story' : 'stories') + ' here. ' : '') + 'Click for the full card.</div></div>';
  }
  function recTitle(r) { return r.kind === 'conflict' ? num(r.v.fatalities_90d) + ' conflict deaths in three months' : 'dry-bulk ships ' + Math.round(r.v.vs_usual.dry_bulk_pct) + '% on the usual'; }

  /* ---------- chip + panel / sheet ---------- */
  function renderChip() {
    var slot = document.getElementById('map-overlay-chips'); if (!slot) return;
    var b = slot.querySelector('#fsn-chip');
    if (!b) {
      b = document.createElement('button'); b.type = 'button'; b.id = 'fsn-chip'; b.className = 'fsn-chip';
      slot.appendChild(b);
      var f = document.createElement('button'); f.type = 'button'; f.id = 'fsn-filter'; f.className = 'fsn-chip fsn-chip-sub';
      f.setAttribute('aria-expanded', 'false'); f.setAttribute('aria-controls', 'fsn-panel'); slot.appendChild(f);
    }
    /* A phone has no room for the pins: there the one button opens the list. */
    if (isMobile()) { b.removeAttribute('aria-pressed'); b.setAttribute('aria-expanded', String(!!S.panelOpen)); } else { b.removeAttribute('aria-expanded'); b.setAttribute('aria-pressed', String(isOn())); }
    b.title = 'Conflict in farming countries, straits with far fewer bulk ships, and the news that matters for food supply. Headlines are publisher claims unless an agency record matches.';
    b.innerHTML = (isMobile() ? '' : '<span class="fsn-chk" aria-hidden="true"></span>') + 'News and conflict';   /* 2026-12-27: no count; it matched none of the three lists behind the button */
    var f2 = slot.querySelector('#fsn-filter');
    f2.hidden = !isOn() || isMobile(); f2.textContent = 'List';
    f2.setAttribute('aria-expanded', String(S.panelOpen));
  }
  function panelHtml() {
    var list = stories().filter(function (s) { return ageH(s) <= (WINDOWS[S.win] || 168); }).sort(function (a, b) { return tierRank(a.tier) - tierRank(b.tier) || b.score - a.score; });
    var d = env(), gen = (LIVE.commodity_news && LIVE.commodity_news._meta && LIVE.commodity_news._meta.generated_at) || '';
    var old = document.querySelector('#fsn-panel .fsn-rest:not(.fsn-bg)'), rest = !!old && old.open;   /* a redraw keeps the opened rest of the list */
    /* 27 Dec 2026: one list at a time (conflict, shipping, headlines); the kinds are switched on the map in its key. Stories the map does not show are one fold. */
    var recs = conflicts().concat(straits()), of = function (k) { return recs.filter(function (r) { return r.kind === k; }); };
    var C = of('conflict'), P = of('logistics'), rows = function (l) { return l.map(function (s) { return cardHtml(s, false); }).join(''); };
    var up = list.filter(function (s) { return tierRank(s.tier) <= 2 && s.score >= TOP_MIN && s.event_type !== 'other' && placeOf(s); }), lead = list.filter(function (s) { return up.indexOf(s) >= 0; }), other = list.filter(function (s) { return up.indexOf(s) < 0; });
    var oldBg = document.querySelector('#fsn-panel .fsn-bg'), N = { conflict: C.length, logistics: P.length, news: list.length }, V = N[S.view] ? S.view : 'news';
    var full = function (a) { return a.slice(0, 8).map(recRow).join('') + (a.length > 8 ? '<details class="fsn-more fsn-rest"' + (rest ? ' open' : '') + '><summary>' + (a.length - 8) + ' more</summary>' + a.slice(8).map(recRow).join('') + '</details>' : ''); };
    var body = V === 'conflict' ? '<p class="fsn-m">People killed where we follow crops, ' + esc(dayMon(C[0].v.window_start)) + ' to ' + esc(dayMon(C[0].v.window_end)) + '. ACLED.</p>' + full(C)
      : V === 'logistics' ? '<p class="fsn-m">Grain-type ships against 2019-2023, ' + P[0].v.window_days + ' days to ' + esc(dayMon(P[0].v.latest_date)) + '. IMF PortWatch.</p>' + full(P)
      : '<div class="fsn-ctrl" role="group" aria-label="Time window for news">' + Object.keys(WINDOWS).map(function (k) {
        return '<button type="button" data-fsn-win="' + k + '" aria-pressed="' + (S.win === k) + '">' + (k === '24h' ? '24 h' : k === '7d' ? '7 days' : '30 days') + '</button>';
      }).join('') + '</div>' +
      '<p class="fsn-m">What publishers report, not checked by us.' + (gen ? ' Collected ' + esc(dayMon(gen)) + '.' : '') + '</p>' +
      '<div class="fsn-list">' + (list.length ? rows(lead) || '<p class="fsn-m">No major story in this window.</p>' : '<p class="fsn-m">No story in this window.</p>') + '</div>' +
      (other.length ? '<details class="fsn-more fsn-rest fsn-bg"' + (oldBg && oldBg.open || S.all ? ' open' : '') + '><summary>' + other.length + ' smaller stories, never on the map</summary>' + rows(other.slice(0, S.all ? other.length : 25)) + (other.length > 25 && !S.all ? '<button type="button" class="fsn-row" data-fsn-all>Show all ' + other.length + '</button>' : '') + '</details>' : '') +
      '<details class="fsn-more"><summary>How stories are ranked</summary><ul class="fsn-reasons">' +
      ((d && d.importance_rules) || []).map(function (r) { return '<li>' + esc(r.text) + '</li>'; }).join('') + '</ul></details>';
    return '<div class="fsn-panel-h"><b>News and conflict</b><button type="button" class="fsn-x" data-fsn-close aria-label="Close">×</button></div>' +
      '<div class="fsn-tabs" role="group" aria-label="What the list shows">' + [['conflict', 'Conflict'], ['logistics', 'Shipping'], ['news', 'Headlines']].filter(function (t) { return N[t[0]]; }).map(function (t) {
        return '<button type="button" data-fsn-view="' + t[0] + '" aria-pressed="' + (t[0] === V) + '">' + t[1] + ' <span>' + N[t[0]] + '</span></button>'; }).join('') + '</div>' + body;
  }
  function markPin() { Object.keys(S.areas || {}).forEach(function (k) { S.areas[k].forEach(function (p) { var e = p.getElement(); if (e) e.classList.toggle('is-open', k === S.place); }); }); Object.keys(S.pins).forEach(function (k) { var el = S.pins[k].getElement(); if (el) el.classList.toggle('is-open', k === S.place); }); }
  function showPlace(key, focus) {
    S.place = key; S.panelOpen = false;
    if (key && window.FSSatReport && FSSatReport.close) { var rp = document.getElementById('sat-report'); if (rp && !rp.hidden) FSSatReport.close(); }
    if (key) { document.dispatchEvent(new CustomEvent('fs:card', { detail: 'news' })); var sp = document.getElementById('sidepanel'); if (sp && !sp.classList.contains('hidden') && typeof closePanel === 'function') closePanel(); }   /* one card at a time: it opened behind the country panel */
    renderPanel(); renderChip(); markPin(); if (key && focus) reveal(key);
    var p = document.getElementById('fsn-panel'); if (p && focus) { p.scrollTop = 0; var x = p.querySelector('[data-fsn-close]'); if (x) x.focus({ preventScroll: true }); }
  }
  /* Bring the chosen pin into the part of the map that the layer panel, the toolbar and the card leave free. */
  function reveal(key) {
    var m = mapObj(), mk = S.pins[key], cv = document.getElementById('map-canvas'), p = document.getElementById('fsn-panel'); if (!m || !mk || !cv || !p) return;
    mk.closeTooltip();
    var b = cv.getBoundingClientRect(), side = document.querySelector('.fssat-panel[open] .fssat-body'), q = m.latLngToContainerPoint(mk.getLatLng()), r = p.getBoundingClientRect().left - b.left - 60;
    var sb = side && side.getBoundingClientRect(), l = sb && sb.width ? sb.right - b.left + 40 : 60; if (r - l < 80) l = Math.max(20, r - 80);
    var dx = q.x > r ? q.x - r : q.x < l ? q.x - l : 0, dy = q.y < 130 ? q.y - 130 : q.y > b.height - 60 ? q.y - b.height + 60 : 0;
    if (dx || dy) m.panBy([dx, dy], { animate: !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) });
  }
  function renderPanel() {
    var cv = document.getElementById('map-canvas'); if (!cv) return;
    var p = document.getElementById('fsn-panel');
    var card = !S.panelOpen && S.place && S.cards && S.cards[S.place];
    if (!(S.panelOpen || card) || !isOn()) { if (p) p.hidden = true; return; }
    if (!p) { p = document.createElement('div'); p.id = 'fsn-panel'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'News and conflict'); cv.appendChild(p); }
    p.hidden = false;
    /* A redraw keeps what the reader folded and where the keyboard was. */
    var a = p.contains(document.activeElement) ? document.activeElement : null, sel = '', shut = !!p.querySelector('.fsn-recs') && [].map.call(p.querySelectorAll('.fsn-recs'), function (d) { return d.open ? '' : d.querySelector('summary').firstChild.data; });
    ['data-fsn-view', 'data-fsn-win'].forEach(function (k) { if (a && a.hasAttribute(k)) sel = '[' + k + '="' + a.getAttribute(k) + '"]'; });
    if (a && a.hasAttribute('data-fsn-all')) sel = '.fsn-list a';
    ['data-fsn-close', 'data-fsn-list'].forEach(function (k) { if (a && a.hasAttribute(k)) sel = '[' + k + ']'; });
    if (card) { p.innerHTML = '<div class="fsn-panel-h"><button type="button" class="fsn-back" data-fsn-list>All news and conflict</button><button type="button" class="fsn-x" data-fsn-close aria-label="Close">×</button></div>' + card(); if (sel && (a = p.querySelector(sel))) a.focus({ preventScroll: true }); return; }
    p.innerHTML = panelHtml();
    if (shut) [].forEach.call(p.querySelectorAll('.fsn-recs'), function (d) { if (shut.indexOf(d.querySelector('summary').firstChild.data) >= 0) d.open = false; });
    if (sel && (a = p.querySelector(sel))) a.focus({ preventScroll: true });
  }
  function refresh() { try { localStorage.setItem('fs_news_off', JSON.stringify(S.off)); } catch (e) {} draw(); renderPanel(); }

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('#fsn-chip,#fsn-filter,[data-fsn-win],[data-fsn-view],[data-fsn-rec],[data-fsn-all],[data-fsn-close],[data-fsn-list],[data-fsn-country],[data-fsn-kind]');
    if (!t) return;
    if (t.id === 'fsn-chip' && isMobile()) { S.on = true; S.place = null; S.panelOpen = !S.panelOpen; if (S.panelOpen) document.dispatchEvent(new CustomEvent('fs:card', { detail: 'news' })); refresh(); return; }
    if (t.id === 'fsn-chip') { S.on = !isOn(); try { localStorage.setItem('fs_news_overlay', S.on ? '1' : '0'); } catch (e) {} if (!S.on) { S.panelOpen = false; S.place = null; } refresh(); return; }
    if (t.id === 'fsn-filter') { S.panelOpen = !S.panelOpen; S.place = null; if (S.panelOpen) document.dispatchEvent(new CustomEvent('fs:card', { detail: 'news' })); refresh(); return; }
    if (t.hasAttribute('data-fsn-list')) { S.place = null; S.panelOpen = true; refresh(); var x = document.querySelector('#fsn-panel [data-fsn-close]'); if (x) x.focus({ preventScroll: true }); return; }
    if (t.hasAttribute('data-fsn-close')) { var was = S.place && S.pins[S.place]; S.panelOpen = false; S.place = null; refresh(); var c = (was && was.getElement && S.pins[was.fsKey] && S.pins[was.fsKey].getElement()) || document.getElementById(isMobile() ? 'fsn-chip' : 'fsn-filter'); if (c) c.focus(); return; }
    if (t.hasAttribute('data-fsn-rec')) {
      var key = t.getAttribute('data-fsn-rec'), mk = S.pins && S.pins[key], mo = mapObj();
      if (!mk || !mo) {   /* phone, or marked by another layer: the card opens under its row */
        var open = t.getAttribute('aria-expanded') === 'true', rec = records().filter(function (r) { return r.key === key; })[0];
        if (open) t.nextElementSibling.remove(); else if (rec) t.insertAdjacentHTML('afterend', recHtml(rec));
        t.setAttribute('aria-expanded', String(!open)); return;
      }
      showPlace(key, true); mo.setView(mk.getLatLng(), Math.max(4, mo.getZoom())); return;
    }
    if (t.hasAttribute('data-fsn-all')) { S.all = true; renderPanel(); return; }
    if (t.hasAttribute('data-fsn-win')) { S.win = t.getAttribute('data-fsn-win'); refresh(); return; }
    if (t.hasAttribute('data-fsn-kind')) { var kg = t.getAttribute('data-fsn-kind'), hide = !kindOff(kg); groupsOf(kg).forEach(function (x) { S.off[x] = hide; }); refresh(); var kb = document.querySelector('[data-fsn-kind="' + kg + '"]'); if (kb) kb.focus({ preventScroll: true }); return; }
    if (t.hasAttribute('data-fsn-view')) { S.view = t.getAttribute('data-fsn-view'); renderPanel(); var fp = document.getElementById('fsn-panel'); if (fp) fp.scrollTop = 0; return; }
    if (t.hasAttribute('data-fsn-country')) { ev.preventDefault(); var iso = t.getAttribute('data-fsn-country'); if (typeof selectCountry === 'function') selectCountry(iso); }
  });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && (S.panelOpen || S.place)) { S.panelOpen = false; S.place = null; refresh(); } });

  /* ---------- boot: wait for map, overlay slot and data ---------- */
  var tries = 0, bound = false, lastSrc = null, lastRec = '';
  function boot() {
    var m = mapObj();
    if (m && !bound) { bound = true; document.addEventListener('fssat:mode', function () { S.place = null; refresh(); }); document.addEventListener('fsdist:change', draw); document.addEventListener('fs:card', function (ev) { if (ev.detail !== 'news' && (S.place || S.panelOpen)) { S.place = null; S.panelOpen = false; renderPanel(); renderChip(); markPin(); } }); document.addEventListener('fssat:drawn', spread); document.addEventListener('fssat:layer', refresh); if (window.FSCrop) FSCrop.load().then(function (d) { S.crops = d; refresh(); }, function () {});   /* no crop file: no conflict pins, stories still show */ if (window.matchMedia) { var mq = window.matchMedia('(max-width: 600px)'); (mq.addEventListener ? mq.addEventListener('change', refresh) : mq.addListener(refresh)); } }
    var src = stories(), rec = conflicts().length + '/' + straits().length;
    if (m && document.getElementById('map-overlay-chips') && (src !== lastSrc || rec !== lastRec || !document.getElementById('fsn-chip'))) { lastSrc = src; lastRec = rec; refresh(); }
    if (++tries < 600) setTimeout(boot, tries < 60 ? 500 : 5000);
  }
  window.FSNews = { key: key, stories: stories, storyFor: storyFor, sortItems: sortItems, tierRank: tierRank, tierBadge: tierBadge, cardHtml: cardHtml, types: TYPES, refresh: refresh, stakes: stakes, passers: passers, headlines: headlines };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
