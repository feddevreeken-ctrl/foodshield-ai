/* 2026-12-14 — News overlay for the Explore map, plus the shared story helpers (window.FSNews).
   Reads LIVE.commodity_news.data.stories (scripts/_news_importance.py). One marker per country, an icon for the top
   story's event type, a count badge when the country has more than one visible story. Markers are all the same size:
   importance is carried by the tier label and the ring, never by marker area.
   2026-12-22 (owner: the button should also show conflicts that hit crops and logistics trouble): the overlay is now
   "News and conflict". Beside the stories it draws two measured records: countries with 1,000+ conflict deaths in the last
   three months where we track crops (ACLED, the rule of js/fs-dist-map.js), and straits where dry-bulk ships are down 25% or
   more on a year ago (IMF PortWatch). One pin per place holds its records and its stories. Five groups filter pins and list.
   Visibility: Major and Notable stories on the map, Background only in the list. Below 600 px the map shows no pins and
   the overlay opens as a list sheet. Works in every map mode; the mode switch belongs to js/fs-satellite.js. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var safeUrl = function (u) { u = String(u || '').trim(); return /^https?:\/\//i.test(u) ? u : ''; };
  var TIER_RANK = { Major: 0, Notable: 1, Background: 2 };
  /* Icons: Lucide (https://lucide.dev), ISC License, Copyright (c) Lucide Contributors; parts from Feather, MIT License, Copyright (c) Cole Bemis. */
  var TYPES = {
    export_restriction: { label: 'Export restriction', svg: '<path d="M4.929 4.929 19.07 19.071"/><circle cx="12" cy="12" r="10"/>' },
    labour_action: { label: 'Strike or walkout', svg: '<path d="M11 6a13 13 0 0 0 8.4-2.8A1 1 0 0 1 21 4v12a1 1 0 0 1-1.6.8A13 13 0 0 0 11 14H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"/><path d="M6 14a12 12 0 0 0 2.4 7.2 2 2 0 0 0 3.2-2.4A8 8 0 0 1 10 14"/><path d="M8 6v8"/>' },
    conflict_logistics: { label: 'Conflict, port or logistics', svg: '<path d="M12 10.189V14"/><path d="M12 2v3"/><path d="M19 13V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6"/><path d="M19.38 20A11.6 11.6 0 0 0 21 14l-8.188-3.639a2 2 0 0 0-1.624 0L3 14a11.6 11.6 0 0 0 2.81 7.76"/><path d="M2 21c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1s1.2 1 2.5 1c2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/>' },
    crop_weather: { label: 'Crop damage or weather', svg: '<path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M16 14v6"/><path d="M8 14v6"/><path d="M12 16v6"/>' },
    disease_pest: { label: 'Disease or pest', svg: '<path d="M12 20v-9"/><path d="M14 7a4 4 0 0 1 4 4v3a6 6 0 0 1-12 0v-3a4 4 0 0 1 4-4z"/><path d="M14.12 3.88 16 2"/><path d="M21 21a4 4 0 0 0-3.81-4"/><path d="M21 5a4 4 0 0 1-3.55 3.97"/><path d="M22 13h-4"/><path d="M3 21a4 4 0 0 1 3.81-4"/><path d="M3 5a4 4 0 0 0 3.55 3.97"/><path d="M6 13H2"/><path d="m8 2 1.88 1.88"/><path d="M9 7.13V6a3 3 0 1 1 6 0v1.13"/>' },
    policy_tariff: { label: 'Policy or tariff', svg: '<path d="m14 13-8.381 8.38a1 1 0 0 1-3.001-3l8.384-8.381"/><path d="m16 16 6-6"/><path d="m21.5 10.5-8-8"/><path d="m8 8 6-6"/><path d="m8.5 7.5 8 8"/>' },
    demand_tender: { label: 'Demand or import tender', svg: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>' },
    price_spike: { label: 'Price move', svg: '<path d="M16 7h6v6"/><path d="m22 7-8.5 8.5-5-5L2 17"/>' },
    harvest_revision: { label: 'Harvest estimate revision', svg: '<path d="M2 22 16 8"/><path d="M3.47 12.53 5 11l1.53 1.53a3.5 3.5 0 0 1 0 4.94L5 19l-1.53-1.53a3.5 3.5 0 0 1 0-4.94Z"/><path d="M7.47 8.53 9 7l1.53 1.53a3.5 3.5 0 0 1 0 4.94L9 15l-1.53-1.53a3.5 3.5 0 0 1 0-4.94Z"/><path d="M11.47 4.53 13 3l1.53 1.53a3.5 3.5 0 0 1 0 4.94L13 11l-1.53-1.53a3.5 3.5 0 0 1 0-4.94Z"/><path d="M20 2h2v2a4 4 0 0 1-4 4h-2V6a4 4 0 0 1 4-4Z"/><path d="M11.47 17.47 13 19l-1.53 1.53a3.5 3.5 0 0 1-4.94 0L5 19l1.53-1.53a3.5 3.5 0 0 1 4.94 0Z"/><path d="M15.47 13.47 17 15l-1.53 1.53a3.5 3.5 0 0 1-4.94 0L9 15l1.53-1.53a3.5 3.5 0 0 1 4.94 0Z"/><path d="M19.47 9.47 21 11l-1.53 1.53a3.5 3.5 0 0 1-4.94 0L13 11l1.53-1.53a3.5 3.5 0 0 1 4.94 0Z"/>' },
    other: { label: 'Other', svg: '<circle cx="12" cy="12" r="4"/>' }
  };
  var WINDOWS = { '24h': 24, '7d': 168, '30d': 720 };
  var GROUPS = { conflict: 'Conflict', logistics: 'Shipping and logistics', export_curbs: 'Export curbs', weather_pests: 'Weather and pests', markets: 'Prices and markets' };
  var GROUP_OF = { conflict_logistics: 'logistics', labour_action: 'logistics', export_restriction: 'export_curbs', crop_weather: 'weather_pests', disease_pest: 'weather_pests' };
  var groupOf = function (s) { return GROUPS[s.group] ? s.group : GROUP_OF[s.event_type] || 'markets'; };
  var DEATHS_MIN = 1000, DROP_MIN = -25, BULK_MIN = 3;   /* the two written rules for a record pin */
  var S = { on: null, win: '7d', off: {}, layer: null, crops: null, panelOpen: false };
  try { var saved = localStorage.getItem('fs_news_overlay'); if (saved) S.on = saved === '1'; } catch (e) {}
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
  function dayMon(iso) { var t = Date.parse(iso || ''); return isFinite(t) ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : 'date unknown'; }
  function icon(type) { var t = TYPES[type] || TYPES.other; return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + t.svg + '</svg>'; }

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
      return '<li><b>' + esc(p) + '</b> ' + esc(r.text) + '</li>';
    }).join('') + '<li class="fsn-total"><b>' + esc(s.score) + '</b> points, ' + esc(s.tier) + '</li></ul>';
  }
  /* What an event can reach: the country's crops, their stage now, their part of world exports and the buyers that lean on them. */
  function stakes(iso, crops, n) {
    var h = window.FSEffect && FSEffect.stakeHtml ? FSEffect.stakeHtml(iso, crops, n) : '';
    return h ? '<div class="fsn-sk"><h5>What is at stake in ' + esc(nameOf(iso)) + '</h5><ul>' + h + '</ul></div>' : '';
  }
  function passers(id) {
    var c = ((typeof LIVE !== 'undefined' && LIVE.chokepoint_flows) || {}).chokepoints || {}, L = ((c[id] || {}).exposed || []).filter(function (e) { return e.share_of_imports_pct >= 10; }).sort(function (a, b) { return b.share_of_imports_pct - a.share_of_imports_pct; });
    if (!c[id]) return '';
    if (!L.length) return '<div class="fsn-sk"><h5>Who depends on it</h5><p class="fsn-cor">' + ((c[id].exposed || []).length ? (function (a) { return a.slice(0, 6).join(', ') + (a.length > 6 ? ' and ' + (a.length - 6) + ' more' : '') + ' bring in food this way. The share is not on file.' + (c[id].no_alternative ? ' There is no other sea route, so their grain can arrive late or cost more.' : ''); })((c[id].exposed || []).map(function (e) { return esc(nameOf(e.iso)); }).filter(function (x, i, a) { return a.indexOf(x) === i; })) : 'No country list on file.') + '</p></div>';
    return '<div class="fsn-sk"><h5>Who depends on it</h5><ul class="fsn-dep">' + L.slice(0, 5).map(function (e) { return '<li><span>' + esc(nameOf(e.iso)) + '</span><i><u style="width:' + Math.min(100, e.share_of_imports_pct) + '%"></u></i><b>' + Math.round(e.share_of_imports_pct) + '%</b><small>of ' + esc(commodityLabel(e.commodity)) + ' imports</small></li>'; }).join('') + '</ul>' +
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
    return '<article class="fsn-card">' +
      '<div class="fsn-badges">' + tierBadge(s) + '</div>' +
      (href ? '<a class="fsn-hl" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(s.title) + '</a>' : '<span class="fsn-hl">' + esc(s.title) + '</span>') +
      '<div class="fsn-m">' + esc(s.source) + ' · first seen ' + esc(dayMon(s.first_seen)) + (s.last_seen && s.last_seen !== s.first_seen ? ', last ' + esc(dayMon(s.last_seen)) : '') +
      (cm ? ' · ' + esc((s.commodities || []).map(commodityLabel).join(', ')) : '') + '</div>' +
      corridor + sk +
      '<details class="fsn-more"' + (open ? ' open' : '') + '><summary>Why it ranks here</summary>' + reasonsHtml(s) + '</details>' +
      (recs ? '<div class="fsn-sec"><b>Agency record' + ((conf.records || []).length > 1 ? 's' : '') + '</b><ul>' + recs + '</ul></div>'
            : '<p class="fsn-m">No agency record matches: this is what the publisher reports, not a confirmed event.</p>') +
      (s.n_sources > 1 ? '<details class="fsn-more"><summary>' + esc(s.n_sources) + ' outlets</summary><ul class="fsn-srcs">' + srcs + '</ul></details>' : '') +
      links + '</article>';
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
    return { n: rs.length, names: names, flagged: rs.filter(function (r) { return /^(alert|warning|watch)$/.test(r.level); }).length };
  }
  function conflicts() {
    var d = (typeof LIVE !== 'undefined' && LIVE && LIVE.hapi_conflict) || {};
    return Object.keys(d).filter(function (k) { return d[k] && d[k].fatalities_90d >= DEATHS_MIN && ll(k); }).map(function (k) {
      return { kind: 'conflict', key: k, ll: ll(k), name: nameOf(k), v: d[k], crops: cropsOf(k) };
    }).filter(function (c) { return c.crops.n; }).sort(function (a, b) { return b.v.fatalities_90d - a.v.fatalities_90d; });
  }
  function straits() {
    var d = (typeof LIVE !== 'undefined' && LIVE && LIVE.portwatch) || {};
    return Object.keys(d).map(function (k) {
      var v = d[k], id = k === 'bosporus' ? 'turkish_straits' : k;
      return v && v.yoy && v.yoy.dry_bulk_pct <= DROP_MIN && (v.baseline_transits_per_day || {}).dry_bulk >= BULK_MIN && CHOKE_LL[id] ? { kind: 'logistics', key: 'cp:' + id, ll: CHOKE_LL[id], name: v.name, v: v } : null;
    }).filter(Boolean).sort(function (a, b) { return a.v.yoy.dry_bulk_pct - b.v.yoy.dry_bulk_pct; });
  }
  function records() { return conflicts().concat(straits()).filter(function (r) { return !S.off[r.kind]; }); }
  var REC_ICON = { conflict: '<polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"/><line x1="13" x2="19" y1="19" y2="13"/><line x1="16" x2="20" y1="16" y2="20"/><line x1="19" x2="21" y1="21" y2="19"/><polyline points="14.5 6.5 18 3 21 3 21 6 17.5 9.5"/><line x1="5" x2="9" y1="14" y2="18"/><line x1="7" x2="4" y1="17" y2="20"/><line x1="3" x2="5" y1="19" y2="21"/>', logistics: '<path d="M12 10.189V14"/><path d="M12 2v3"/><path d="M19 13V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6"/><path d="M19.38 20A11.6 11.6 0 0 0 21 14l-8.188-3.639a2 2 0 0 0-1.624 0L3 14a11.6 11.6 0 0 0 2.81 7.76"/><path d="M2 21c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1s1.2 1 2.5 1c2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/>' };
  function recIcon(k) { return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">' + REC_ICON[k] + '</svg>'; }
  function recHtml(r) {
    var v = r.v, c = r.crops, head, body, src;
    if (r.kind === 'conflict') {
      head = num(v.fatalities_90d) + ' conflict deaths in three months';
      body = 'Fighting can stop planting and harvest, and hold up storage and shipping of crops already in. We track ' + c.n + ' growing ' + (c.n === 1 ? 'region' : 'regions') + ' here; ' + (c.flagged || 'none') + (c.flagged === 1 ? ' is' : ' are') + ' also flagged for crop stress.';
      src = num(v.events_90d) + ' events, ' + dayMon(v.window_start) + ' to ' + dayMon(v.window_end) + '. ACLED via HDX HAPI, country total.';
    } else {
      var a = v.transits_per_day.dry_bulk, b = v.baseline_transits_per_day.dry_bulk;
      head = 'Dry-bulk ships down ' + Math.abs(Math.round(v.yoy.dry_bulk_pct)) + '% on a year ago';
      body = a.toFixed(1) + ' a day against ' + b.toFixed(1) + '. These ships carry grain and fertilizer, and also ore and coal.';
      src = v.window_days + ' days to ' + dayMon(v.latest_date) + '. IMF PortWatch, estimated from ship signals.';
    }
    return '<article class="fsn-card fsn-rec is-' + r.kind + '"><div class="fsn-rec-h">' + recIcon(r.kind) + '<b>' + (r.kind === 'conflict' ? 'Conflict' : 'Shipping') + ', measured</b></div><div class="fsn-hl">' + esc(head) + '</div><p class="fsn-cor">' + esc(body.charAt(0).toUpperCase() + body.slice(1)) + '</p>' + (r.kind === 'conflict' ? stakes(r.key, null, 3) : passers(r.key.replace(/^cp:/, ''))) + '<div class="fsn-m">' + esc(src) + '</div>' +
      (r.kind === 'conflict' ? '<div class="fsn-links"><a href="#" data-fsn-country="' + esc(r.key) + '">Open ' + esc(r.name) + '</a></div>' : '<div class="fsn-links"><a href="/?tab=chokepoints">All shipping lanes</a></div>') + '</article>';
  }
  /* One line per record in the list; a click moves the map there and opens the full card. */
  function recRow(r) {
    var c = r.crops;
    return '<button type="button" class="fsn-row is-' + r.kind + '" data-fsn-rec="' + esc(r.key) + '">' + recIcon(r.kind) + '<span>' + esc(r.name) + '<small>' + esc(c ? c.names.slice(0, 3).join(', ') : r.v.transits_per_day.dry_bulk.toFixed(1) + ' bulk ships a day, was ' + r.v.baseline_transits_per_day.dry_bulk.toFixed(1)) + '</small></span><b>' + (c ? num(r.v.fatalities_90d) + ' deaths' : Math.round(r.v.yoy.dry_bulk_pct) + '%') + '</b></button>';
  }
  /* Where a story sits: the first country it names, else the chokepoint it names. */
  function placeOf(s) {
    var iso = s.place_iso || (s.countries || [])[0];
    if (iso && ll(iso)) return { key: iso, ll: ll(iso), name: nameOf(iso) };
    if (s.chokepoint && CHOKE_LL[s.chokepoint]) return { key: 'cp:' + s.chokepoint, ll: CHOKE_LL[s.chokepoint], name: CHOKE_NAME[s.chokepoint] };
    return null;
  }
  function ll(iso) { try { if (typeof COUNTRY_LL !== 'undefined' && COUNTRY_LL[iso]) return COUNTRY_LL[iso]; } catch (e) {} return null; }

  var PIN_UP = 19;   /* px from the place up to the centre of its pin; the pin's point touches the place */
  function draw() {
    var m = mapObj(); if (!m || typeof L === 'undefined') return;
    if (!m.getPane('fsNews')) { var p = m.createPane('fsNews'); p.style.zIndex = 655; }
    if (S.layer) { m.removeLayer(S.layer); S.layer = null; }
    S.pins = {}; S.cards = {};
    renderChip();
    if (!isOn() || isMobile()) return;
    var at = {}, put = function (p) { return at[p.key] || (at[p.key] = { ll: p.ll, name: p.name, recs: [], list: [] }); };
    /* On the Risk score map the Conflict and shocks layer already marks the same conflicts and straits. */
    var dist = window.FSDistMap && FSDistMap.count && window.FSSat && FSSat.mode === 'risk', theirs = function (k) { return dist && FSDistMap.has(k); };
    records().forEach(function (r) { if (!dist) put(r).recs.push(r); });
    visible(1).forEach(function (s) { var p = placeOf(s); if (p && !theirs(p.key)) put(p).list.push(s); });   /* that layer's card lists the headlines of its places */
    S.layer = L.layerGroup();
    Object.keys(at).forEach(function (key) {
      var pl = at[key], list = pl.list.sort(function (a, b) { return tierRank(a.tier) - tierRank(b.tier) || b.score - a.score; });
      var rec = pl.recs[0], top = list[0], n = pl.recs.length + list.length, what = rec ? recTitle(rec) : top.tier + ', ' + (TYPES[top.event_type] || TYPES.other).label;
      var mk = L.marker(pl.ll, {
        pane: 'fsNews', keyboard: true, riseOnHover: true,
        icon: L.divIcon({ className: 'fsn-pin-wrap', html: '<span class="fsn-pin is-' + esc(rec ? rec.kind : top.tier.toLowerCase()) + '">' + (rec ? recIcon(rec.kind) : icon(top.event_type)) + (n > 1 ? '<i class="fsn-count">' + n + '</i>' : '') + '</span>', iconSize: [26, 26], iconAnchor: [13, PIN_UP + 13], popupAnchor: [0, -PIN_UP - 12] }),
        alt: pl.name + ': ' + what + (list.length ? ', ' + list.length + ' news ' + (list.length === 1 ? 'story' : 'stories') : '')
      });
      /* 2026-12-24: the card docks at the side of the map, like the region report; a popup was cut off under the toolbar near the top. */
      S.cards[key] = function () {
        return '<div class="fsn-pop"><div class="fsn-pop-h">' + esc(pl.name) + (list.length ? ' · ' + list.length + ' ' + (list.length === 1 ? 'story' : 'stories') : '') + '</div>' + pl.recs.map(recHtml).join('') +
          list.slice(0, 3).map(function (s, i) { return cardHtml(s, i === 0 && n === 1); }).join('') +
          (list.length > 3 ? '<p class="fsn-m">' + (list.length - 3) + ' more in the list.</p>' : '') + '</div>';
      };
      mk.on('click', function () { showPlace(key, true); });
      mk.on('keypress', function (e) { if (e.originalEvent && e.originalEvent.key === 'Enter') showPlace(key, true); });   /* Leaflet opens popups by keyboard, not click handlers */
      mk.bindTooltip('<b>' + esc(pl.name) + '</b><br>' + esc(what) + hint(key, rec, top), { direction: 'top', offset: [0, -PIN_UP - 12], className: 'fsn-tip' });
      mk.on('tooltipopen', function () { if (S.place === key) mk.closeTooltip(); });   /* its card says it all */
      mk.fsKey = key; S.layer.addLayer(mk); S.pins[key] = mk;
    });
    S.layer.addTo(m); spread(); markPin();
  }
  /* 2026-12-22: a pin steps aside, with a short line back to its place, when it would cover a crop mark or another pin. A pin
     stands for a whole country or lane, so a 30 px step loses nothing. */
  function spread() {
    var m = mapObj(); if (!m || !S.layer) return;
    var px = function (ll) { return m.latLngToContainerPoint(ll); };
    var taken = ((window.FSSatDots && FSSatDots.marks) || []).map(function (ll) { var q = px([ll[0], ll[1]]); return { x: q.x, y: q.y, w: ll[2] ? ll[2] / 2 + 15 : 28, h: 26 }; });   /* ll[2]: the width of a count pill */
    var free = function (x, y) { return !taken.some(function (t) { return Math.abs(t.x - x) < t.w && Math.abs(t.y - y) < t.h; }); };
    Object.keys(S.pins).forEach(function (k) {
      var mk = S.pins[k], el = mk.getElement(), pin = el && el.querySelector('.fsn-pin'); if (!pin) return;
      var q = px(mk.getLatLng()).subtract([0, PIN_UP]), dx = 0, dy = 0;
      if (!free(q.x, q.y)) [30, 44, 58].some(function (r) {
        return [0, 45, 315, 90, 270, 135, 225, 180].some(function (a) {
          var x = Math.round(r * Math.cos(a * Math.PI / 180)), y = Math.round(r * Math.sin(a * Math.PI / 180));
          if (!free(q.x + x, q.y + y)) return false; dx = x; dy = y; return true;
        });
      });
      taken.push({ x: q.x + dx, y: q.y + dy, w: 25, h: 25 });
      pin.classList.toggle('is-moved', !!(dx || dy));
      pin.style.transform = dx || dy ? 'translate(' + dx + 'px,' + dy + 'px)' : '';
      var ln = el.querySelector('.fsn-lead'); if (ln) ln.remove();
      if (dx || dy) { ln = document.createElement('i'); ln.className = 'fsn-lead'; ln.style.width = Math.hypot(dx, dy - PIN_UP) + 'px'; ln.style.transform = 'rotate(' + Math.atan2(dy - PIN_UP, dx) + 'rad)'; el.insertBefore(ln, pin); }
    });
  }
  /* The news of one place, for the card of the Conflict and shocks layer. */
  function headlines(key) {
    var L = visible(1).filter(function (s) { var p = placeOf(s); return p && p.key === key; }).sort(function (a, b) { return tierRank(a.tier) - tierRank(b.tier) || b.score - a.score; }).slice(0, 3);
    return L.length ? '<div class="fsn-sk"><h5>In the news</h5><ul class="fsn-srcs">' + L.map(function (s) { var u = safeUrl(s.url); return '<li>' + (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(s.title) + '</a>' : esc(s.title)) + ' <span class="fsn-m">' + esc(s.source) + ', ' + esc(dayMon(s.last_seen || s.first_seen)) + '</span></li>'; }).join('') + '</ul></div>' : '';
  }
  /* One line of consequence for the hover card. */
  function hint(key, rec, top) {
    if (!window.FSEffect || !FSEffect.atStake || /^cp:/.test(key)) return '';
    var x = FSEffect.atStake(key, rec ? null : top.commodities, 1)[0], w = x && (x.effect.exports || {}).world_pct; if (!x || !(w >= 1)) return '';
    return '<br><span>' + Math.round(w) + '% of world ' + esc(String(x.crop_label || x.crop).toLowerCase()) + ' exports come from here</span>';
  }
  function recTitle(r) { return r.kind === 'conflict' ? num(r.v.fatalities_90d) + ' conflict deaths in three months' : 'dry-bulk ships ' + Math.round(r.v.yoy.dry_bulk_pct) + '% on a year ago'; }

  /* ---------- chip + panel / sheet ---------- */
  function renderChip() {
    var slot = document.getElementById('map-overlay-chips'); if (!slot) return;
    var b = slot.querySelector('#fsn-chip');
    var n = records().length + visible(1).filter(placeOf).length;
    if (!b) {
      b = document.createElement('button'); b.type = 'button'; b.id = 'fsn-chip'; b.className = 'fsn-chip';
      slot.appendChild(b);
      var f = document.createElement('button'); f.type = 'button'; f.id = 'fsn-filter'; f.className = 'fsn-chip fsn-chip-sub';
      f.setAttribute('aria-expanded', 'false'); f.setAttribute('aria-controls', 'fsn-panel'); slot.appendChild(f);
    }
    b.setAttribute('aria-pressed', String(isOn()));
    b.title = 'Conflict in farming countries, straits with far fewer bulk ships, and the news that matters for food supply. Headlines are publisher claims unless an agency record matches.';
    b.innerHTML = '<span class="fsn-chk" aria-hidden="true"></span>News and conflict' + (n ? '<span class="fsn-chip-n">' + n + '</span>' : '');
    var f2 = slot.querySelector('#fsn-filter');
    f2.hidden = !isOn(); f2.textContent = isMobile() ? 'List' : 'Filter · list';
    f2.setAttribute('aria-expanded', String(S.panelOpen));
  }
  function panelHtml() {
    var list = visible(2).sort(function (a, b) { return tierRank(a.tier) - tierRank(b.tier) || b.score - a.score; });
    var d = env(), gen = (LIVE.commodity_news && LIVE.commodity_news._meta && LIVE.commodity_news._meta.generated_at) || '';
    var counts = {}, add = function (g) { counts[g] = (counts[g] || 0) + 1; };
    stories().forEach(function (s) { if (ageH(s) <= (WINDOWS[S.win] || 168)) add(groupOf(s)); });
    conflicts().concat(straits()).forEach(function (r) { add(r.kind); });
    var recs = records(), sec = function (k, t) { var a = recs.filter(function (r) { return r.kind === k; }); return a.length ? '<details class="fsn-more fsn-recs" open><summary>' + t + ' <span>' + a.length + '</span></summary>' + (k === 'conflict' ? '<p class="fsn-m">Countries with 1,000 or more conflict deaths, ' + esc(dayMon(a[0].v.window_start)) + ' to ' + esc(dayMon(a[0].v.window_end)) + ' (ACLED), and the crops we track there.</p>' : '<p class="fsn-m">Down 25% or more on a year ago, 28 days to ' + esc(dayMon(a[0].v.latest_date)) + ' (IMF PortWatch).</p>') + a.map(recRow).join('') + '</details>' : ''; };
    return '<div class="fsn-panel-h"><b>News and conflict</b><button type="button" class="fsn-x" data-fsn-close aria-label="Close">×</button></div>' +
      '<div class="fsn-types" role="group" aria-label="Show on the map and in this list">' + Object.keys(GROUPS).filter(function (k) { return counts[k]; }).map(function (k) {
        return '<button type="button" data-fsn-type="' + k + '" aria-pressed="' + !S.off[k] + '">' + esc(GROUPS[k]) + ' <span>' + counts[k] + '</span></button>';
      }).join('') + '</div>' + sec('conflict', 'Conflict where crops grow') + sec('logistics', 'Straits with far fewer bulk ships') +
      '<div class="fsn-ctrl" role="group" aria-label="Time window for news" style="margin-top:10px">' + Object.keys(WINDOWS).map(function (k) {
        return '<button type="button" data-fsn-win="' + k + '" aria-pressed="' + (S.win === k) + '">' + (k === '24h' ? '24 h' : k === '7d' ? '7 days' : '30 days') + '</button>';
      }).join('') + '</div>' +
      '<p class="fsn-m">' + list.length + ' ' + (list.length === 1 ? 'story' : 'stories') + ' in this window, most important first. Background stories are listed here only.' +
      (gen ? ' Collected ' + esc(dayMon(gen)) + ' from publisher feeds.' : '') + '</p>' +
      '<div class="fsn-list">' + (list.length ? list.slice(0, S.all ? list.length : 40).map(function (s) { return cardHtml(s, false); }).join('') :
        '<p class="fsn-m">No story in this window matches the filters.</p>') + '</div>' +
      (list.length > 40 && !S.all ? '<button type="button" class="fsn-row" data-fsn-all>Show all ' + list.length + ' stories</button>' : '') +
      '<details class="fsn-more"><summary>How importance is scored</summary><ul class="fsn-reasons">' +
      ((d && d.importance_rules) || []).map(function (r) { return '<li>' + esc(r.text) + '</li>'; }).join('') + '</ul></details>';
  }
  function markPin() { Object.keys(S.pins).forEach(function (k) { var el = S.pins[k].getElement(); if (el) el.classList.toggle('is-open', k === S.place); }); }
  function showPlace(key, focus) {
    S.place = key; S.panelOpen = false;
    if (key && window.FSSatReport && FSSatReport.close) { var rp = document.getElementById('sat-report'); if (rp && !rp.hidden) FSSatReport.close(); }
    if (key) document.dispatchEvent(new CustomEvent('fs:card', { detail: 'news' }));
    renderPanel(); renderChip(); markPin(); if (key && focus) reveal(key);
    var p = document.getElementById('fsn-panel'); if (p && focus) { p.scrollTop = 0; var x = p.querySelector('[data-fsn-close]'); if (x) x.focus({ preventScroll: true }); }
  }
  /* Bring the chosen pin into the part of the map that the layer panel, the toolbar and the card leave free. */
  function reveal(key) {
    var m = mapObj(), mk = S.pins[key], cv = document.getElementById('map-canvas'), p = document.getElementById('fsn-panel'); if (!m || !mk || !cv || !p) return;
    mk.closeTooltip();
    var b = cv.getBoundingClientRect(), side = document.querySelector('.fssat-panel'), q = m.latLngToContainerPoint(mk.getLatLng()), r = p.getBoundingClientRect().left - b.left - 60;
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
    ['data-fsn-type', 'data-fsn-win'].forEach(function (k) { if (a && a.hasAttribute(k)) sel = '[' + k + '="' + a.getAttribute(k) + '"]'; });
    if (a && a.hasAttribute('data-fsn-all')) sel = '.fsn-list a';
    ['data-fsn-close', 'data-fsn-list'].forEach(function (k) { if (a && a.hasAttribute(k)) sel = '[' + k + ']'; });
    if (card) { p.innerHTML = '<div class="fsn-panel-h"><button type="button" class="fsn-back" data-fsn-list>All news and conflict</button><button type="button" class="fsn-x" data-fsn-close aria-label="Close">×</button></div>' + card(); if (sel && (a = p.querySelector(sel))) a.focus({ preventScroll: true }); return; }
    p.innerHTML = panelHtml();
    if (shut) [].forEach.call(p.querySelectorAll('.fsn-recs'), function (d) { if (shut.indexOf(d.querySelector('summary').firstChild.data) >= 0) d.open = false; });
    if (sel && (a = p.querySelector(sel))) a.focus({ preventScroll: true });
  }
  function refresh() { draw(); renderPanel(); }

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('#fsn-chip,#fsn-filter,[data-fsn-win],[data-fsn-type],[data-fsn-rec],[data-fsn-all],[data-fsn-close],[data-fsn-list],[data-fsn-country]');
    if (!t) return;
    if (t.id === 'fsn-chip') { S.on = !isOn(); try { localStorage.setItem('fs_news_overlay', S.on ? '1' : '0'); } catch (e) {} if (!S.on) { S.panelOpen = false; S.place = null; } refresh(); return; }
    if (t.id === 'fsn-filter') { S.panelOpen = !S.panelOpen; S.place = null; if (S.panelOpen) document.dispatchEvent(new CustomEvent('fs:card', { detail: 'news' })); refresh(); return; }
    if (t.hasAttribute('data-fsn-list')) { S.place = null; S.panelOpen = true; refresh(); var x = document.querySelector('#fsn-panel [data-fsn-close]'); if (x) x.focus({ preventScroll: true }); return; }
    if (t.hasAttribute('data-fsn-close')) { var was = S.place && S.pins[S.place]; S.panelOpen = false; S.place = null; refresh(); var c = (was && was.getElement && S.pins[was.fsKey] && S.pins[was.fsKey].getElement()) || document.getElementById('fsn-filter'); if (c) c.focus(); return; }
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
    if (t.hasAttribute('data-fsn-type')) {
      var k = t.getAttribute('data-fsn-type');
      S.off[k] = !S.off[k];
      refresh(); return;
    }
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
  window.FSNews = { stories: stories, storyFor: storyFor, sortItems: sortItems, tierRank: tierRank, tierBadge: tierBadge, cardHtml: cardHtml, types: TYPES, refresh: refresh, stakes: stakes, passers: passers, headlines: headlines };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
