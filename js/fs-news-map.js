/* 2026-12-14 — News overlay for the Explore map, plus the shared story helpers (window.FSNews).
   Reads LIVE.commodity_news.data.stories (scripts/_news_importance.py). One marker per country, an icon for the top
   story's event type, a count badge when the country has more than one visible story. Markers are all the same size:
   importance is carried by the tier label and the ring, never by marker area.
   Visibility: Major always, Notable from zoom 4, Background only in the list. Below 600 px the map shows no pins and
   the overlay opens as a list sheet. Works in every map mode; the mode switch belongs to js/fs-satellite.js. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var safeUrl = function (u) { u = String(u || '').trim(); return /^https?:\/\//i.test(u) ? u : ''; };
  var TIER_RANK = { Major: 0, Notable: 1, Background: 2 };
  var TYPES = {
    export_restriction: { label: 'Export restriction', svg: '<circle cx="8" cy="8" r="5.5"/><path d="M4.2 11.8l7.6-7.6"/>' },
    conflict_logistics: { label: 'Conflict, port or logistics', svg: '<path d="M2 10h12l-2 3H4z"/><path d="M8 3v7M8 3l3 4H8"/>' },
    crop_weather: { label: 'Crop damage or weather', svg: '<path d="M4.5 9.5a2.8 2.8 0 0 1 .3-5.6 3.6 3.6 0 0 1 6.9 1.1 2.3 2.3 0 0 1-.2 4.5z"/><path d="M6 11.5l-.8 2M9 11.5l-.8 2"/>' },
    disease_pest: { label: 'Disease or pest', svg: '<ellipse cx="8" cy="9" rx="3" ry="4"/><path d="M8 5V3M5 7L2.5 5.5M11 7l2.5-1.5M5 10H2.5M11 10h2.5"/>' },
    policy_tariff: { label: 'Policy or tariff', svg: '<path d="M4 2h6l2 2v10H4z"/><path d="M6 7h4M6 10h4"/>' },
    demand_tender: { label: 'Demand or import tender', svg: '<path d="M2 3h2l2 8h7l1.5-5H5"/><circle cx="6.5" cy="13.5" r="1"/><circle cx="12" cy="13.5" r="1"/>' },
    price_spike: { label: 'Price move', svg: '<path d="M2 13l4-4 3 2 5-6"/><path d="M10 5h4v4"/>' },
    harvest_revision: { label: 'Harvest estimate revision', svg: '<path d="M8 14V4"/><path d="M8 6c-2-1-3-3-3-3s2 0 3 2M8 6c2-1 3-3 3-3s-2 0-3 2M8 9.5c-2-1-3-3-3-3s2 0 3 2M8 9.5c2-1 3-3 3-3s-2 0-3 2"/>' },
    other: { label: 'Other', svg: '<circle cx="8" cy="8" r="2.5"/>' }
  };
  var WINDOWS = { '24h': 24, '7d': 168, '30d': 720 };
  var S = { on: true, win: '7d', types: {}, layer: null, sheetOpen: false, panelOpen: false };
  try { var saved = localStorage.getItem('fs_news_overlay'); if (saved === '0') S.on = false; } catch (e) {}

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
  function fmtKt(kt) { try { if (typeof _newsFmtKt === 'function') return _newsFmtKt(kt); } catch (e) {} return kt >= 1000 ? (kt / 1000).toFixed(1) + ' Mt' : Math.round(kt) + ' kt'; }
  function dayMon(iso) { var t = Date.parse(iso || ''); return isFinite(t) ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : 'date unknown'; }
  function icon(type) { var t = TYPES[type] || TYPES.other; return '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + t.svg + '</svg>'; }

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
    var corridor = top ? '<p class="fsn-cor">Touches a <b>' + esc(fmtKt(top.kt)) + '</b> ' + esc(commodityLabel(top.commodity)) + ' corridor' +
      (top.via ? ' from ' + esc(nameOf(top.via)) : '') + ' into ' + esc(nameOf(top.iso)) + '. <span class="fsn-m">Tonnage sourced (trade atlas); the country match is our keyword reading of the headline.</span></p>' : '';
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
      corridor +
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
      if (Object.keys(S.types).length && !S.types[s.event_type]) return false;
      return tierRank(s.tier) <= minTier;
    });
  }
  function mapObj() { return window.Globe && Globe.state && Globe.state.map; }
  function isMobile() { return window.matchMedia && window.matchMedia('(max-width: 600px)').matches; }
  var CHOKE_LL = { suez: [30.5, 32.35], bab_el_mandeb: [12.6, 43.3], hormuz: [26.6, 56.3], turkish_straits: [41.1, 29.05],
    black_sea_ports: [46.5, 30.7], malacca: [2.5, 101.3], panama: [9.1, -79.7], gibraltar: [35.95, -5.6], dover: [51.0, 1.4] };
  var CHOKE_NAME = { suez: 'Suez Canal', bab_el_mandeb: 'Bab el-Mandeb', hormuz: 'Strait of Hormuz', turkish_straits: 'Turkish Straits',
    black_sea_ports: 'Black Sea ports', malacca: 'Strait of Malacca', panama: 'Panama Canal', gibraltar: 'Strait of Gibraltar', dover: 'Dover Strait' };
  /* Where a story sits: the first country it names, else the chokepoint it names. */
  function placeOf(s) {
    var iso = s.place_iso || (s.countries || [])[0];
    if (iso && ll(iso)) return { key: iso, ll: ll(iso), name: nameOf(iso) };
    if (s.chokepoint && CHOKE_LL[s.chokepoint]) return { key: 'cp:' + s.chokepoint, ll: CHOKE_LL[s.chokepoint], name: CHOKE_NAME[s.chokepoint] };
    return null;
  }
  function ll(iso) { try { if (typeof COUNTRY_LL !== 'undefined' && COUNTRY_LL[iso]) return COUNTRY_LL[iso]; } catch (e) {} return null; }

  function draw() {
    var m = mapObj(); if (!m || typeof L === 'undefined') return;
    if (!m.getPane('fsNews')) { var p = m.createPane('fsNews'); p.style.zIndex = 655; }
    if (S.layer) { m.removeLayer(S.layer); S.layer = null; }
    renderChip();
    if (!S.on || isMobile()) return;
    var minTier = m.getZoom() >= 4 ? 1 : 0;
    var byIso = {}, place = {};
    visible(minTier).forEach(function (s) {
      var p = placeOf(s); if (!p) return;
      place[p.key] = p; (byIso[p.key] = byIso[p.key] || []).push(s);
    });
    S.layer = L.layerGroup();
    Object.keys(byIso).forEach(function (key) {
      var pl = place[key];
      var list = byIso[key].sort(function (a, b) { return tierRank(a.tier) - tierRank(b.tier) || b.score - a.score; });
      var top = list[0];
      var html = '<span class="fsn-pin is-' + esc(top.tier.toLowerCase()) + '">' + icon(top.event_type) +
        (list.length > 1 ? '<i class="fsn-count">' + list.length + '</i>' : '') + '</span>';
      var mk = L.marker(pl.ll, {
        pane: 'fsNews', keyboard: true, riseOnHover: true,
        icon: L.divIcon({ className: 'fsn-pin-wrap', html: html, iconSize: [26, 26], iconAnchor: [13, 13] }),
        alt: pl.name + ': ' + list.length + ' news ' + (list.length === 1 ? 'story' : 'stories') + ', top: ' + top.tier + ' ' + (TYPES[top.event_type] || TYPES.other).label
      });
      mk.bindPopup(function () {
        return '<div class="fsn-pop"><div class="fsn-pop-h">' + esc(pl.name) + ' · ' + list.length + ' ' + (list.length === 1 ? 'story' : 'stories') + '</div>' +
          list.slice(0, 3).map(function (s, i) { return cardHtml(s, i === 0 && list.length === 1); }).join('') +
          (list.length > 3 ? '<p class="fsn-m">' + (list.length - 3) + ' more in the News list.</p>' : '') + '</div>';
      }, { className: 'fsn-popup', maxWidth: 340, minWidth: 280, autoPanPaddingTopLeft: [290, 150], autoPanPaddingBottomRight: [20, 40] });
      mk.bindTooltip(esc(pl.name) + ': ' + esc(top.tier) + ', ' + esc((TYPES[top.event_type] || TYPES.other).label), { direction: 'top', offset: [0, -12], className: 'fsn-tip' });
      S.layer.addLayer(mk);
    });
    S.layer.addTo(m);
  }

  /* ---------- chip + panel / sheet ---------- */
  function renderChip() {
    var slot = document.getElementById('map-overlay-chips'); if (!slot) return;
    var b = slot.querySelector('#fsn-chip');
    var all = stories(), major = all.filter(function (s) { return s.tier === 'Major' && ageH(s) <= (WINDOWS[S.win] || 168); }).length;
    if (!b) {
      b = document.createElement('button'); b.type = 'button'; b.id = 'fsn-chip'; b.className = 'fsn-chip';
      slot.appendChild(b);
      var f = document.createElement('button'); f.type = 'button'; f.id = 'fsn-filter'; f.className = 'fsn-chip fsn-chip-sub';
      f.setAttribute('aria-expanded', 'false'); f.setAttribute('aria-controls', 'fsn-panel'); slot.appendChild(f);
    }
    b.setAttribute('aria-pressed', String(S.on));
    b.title = 'News stories on the map: Major always, Notable from zoom 4. Headlines are publisher claims unless an agency record matches.';
    b.innerHTML = '<span class="fsn-chk" aria-hidden="true"></span>News' + (all.length ? '<span class="fsn-chip-n">' + major + ' major</span>' : '');
    var f2 = slot.querySelector('#fsn-filter');
    f2.hidden = !S.on; f2.textContent = isMobile() ? 'List' : 'Filter · list';
    f2.setAttribute('aria-expanded', String(S.panelOpen));
  }
  function panelHtml() {
    var list = visible(2).sort(function (a, b) { return tierRank(a.tier) - tierRank(b.tier) || b.score - a.score; });
    var d = env(), gen = (LIVE.commodity_news && LIVE.commodity_news._meta && LIVE.commodity_news._meta.generated_at) || '';
    var counts = {}; stories().forEach(function (s) { if (ageH(s) <= (WINDOWS[S.win] || 168)) counts[s.event_type] = (counts[s.event_type] || 0) + 1; });
    return '<div class="fsn-panel-h"><b>News stories</b><button type="button" class="fsn-x" data-fsn-close aria-label="Close">×</button></div>' +
      '<div class="fsn-ctrl" role="group" aria-label="Time window">' + Object.keys(WINDOWS).map(function (k) {
        return '<button type="button" data-fsn-win="' + k + '" aria-pressed="' + (S.win === k) + '">' + (k === '24h' ? '24 h' : k === '7d' ? '7 days' : '30 days') + '</button>';
      }).join('') + '</div>' +
      '<div class="fsn-types" role="group" aria-label="Event type">' + Object.keys(TYPES).filter(function (k) { return counts[k]; }).map(function (k) {
        var on = !Object.keys(S.types).length || S.types[k];
        return '<button type="button" data-fsn-type="' + k + '" aria-pressed="' + !!on + '">' + icon(k) + esc(TYPES[k].label) + ' <span>' + counts[k] + '</span></button>';
      }).join('') + '</div>' +
      '<p class="fsn-m">' + list.length + ' ' + (list.length === 1 ? 'story' : 'stories') + ' in this window, most important first. Background stories are listed here only.' +
      (gen ? ' Collected ' + esc(dayMon(gen)) + ' from publisher feeds.' : '') + '</p>' +
      '<div class="fsn-list">' + (list.length ? list.slice(0, 40).map(function (s) { return cardHtml(s, false); }).join('') :
        '<p class="fsn-m">No story in this window matches the filters.</p>') + '</div>' +
      '<details class="fsn-more"><summary>How importance is scored</summary><ul class="fsn-reasons">' +
      ((d && d.importance_rules) || []).map(function (r) { return '<li>' + esc(r.text) + '</li>'; }).join('') + '</ul></details>';
  }
  function renderPanel() {
    var cv = document.getElementById('map-canvas'); if (!cv) return;
    var p = document.getElementById('fsn-panel');
    if (!S.panelOpen || !S.on) { if (p) p.hidden = true; return; }
    if (!p) { p = document.createElement('div'); p.id = 'fsn-panel'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'News stories'); cv.appendChild(p); }
    p.hidden = false; p.innerHTML = panelHtml();
  }
  function refresh() { draw(); renderPanel(); }

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('#fsn-chip,#fsn-filter,[data-fsn-win],[data-fsn-type],[data-fsn-close],[data-fsn-country]');
    if (!t) return;
    if (t.id === 'fsn-chip') { S.on = !S.on; try { localStorage.setItem('fs_news_overlay', S.on ? '1' : '0'); } catch (e) {} if (!S.on) S.panelOpen = false; refresh(); return; }
    if (t.id === 'fsn-filter') { S.panelOpen = !S.panelOpen; refresh(); return; }
    if (t.hasAttribute('data-fsn-close')) { S.panelOpen = false; refresh(); var c = document.getElementById('fsn-filter'); if (c) c.focus(); return; }
    if (t.hasAttribute('data-fsn-win')) { S.win = t.getAttribute('data-fsn-win'); refresh(); return; }
    if (t.hasAttribute('data-fsn-type')) {
      var k = t.getAttribute('data-fsn-type');
      if (!Object.keys(S.types).length) { Object.keys(TYPES).forEach(function (x) { S.types[x] = true; }); }
      if (S.types[k]) delete S.types[k]; else S.types[k] = true;
      if (Object.keys(S.types).length === Object.keys(TYPES).length || !Object.keys(S.types).length) S.types = {};
      refresh(); return;
    }
    if (t.hasAttribute('data-fsn-country')) { ev.preventDefault(); var iso = t.getAttribute('data-fsn-country'); if (typeof selectCountry === 'function') selectCountry(iso); }
  });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && S.panelOpen) { S.panelOpen = false; refresh(); } });

  /* ---------- boot: wait for map, overlay slot and data ---------- */
  var tries = 0, bound = false, lastSrc = null;
  function boot() {
    var m = mapObj();
    if (m && !bound) { bound = true; m.on('zoomend', draw); if (window.matchMedia) { var mq = window.matchMedia('(max-width: 600px)'); (mq.addEventListener ? mq.addEventListener('change', refresh) : mq.addListener(refresh)); } }
    var src = stories();
    if (m && document.getElementById('map-overlay-chips') && (src !== lastSrc || !document.getElementById('fsn-chip'))) { lastSrc = src; refresh(); }
    if (++tries < 600) setTimeout(boot, tries < 60 ? 500 : 5000);
  }
  window.FSNews = { stories: stories, storyFor: storyFor, sortItems: sortItems, tierRank: tierRank, tierBadge: tierBadge, cardHtml: cardHtml, types: TYPES, refresh: refresh };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
