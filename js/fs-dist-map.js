/* FoodShield - Conflict and shocks layer on the Risk score map. Rebuilt 2026-12-24 (design court: markers merged by pixels
   mixed countries, the popup hid the map, a second legend repeated the filters of "Map layers").
   - one pin per country or sea lane, in the shape of the news pins; never sized by value (owner rule). A pin that would
     cover a more important one becomes a dot until there is room.
   - one docked panel on the right: places ranked by the food trade at stake; a click opens one card with the lead, what is
     at stake, and every report with its source and date.
   - the type filter is "Map layers" on the left, nowhere else (window._mlState.hidden).
   - outlines: ACLED conflict deaths in the last three full months, 100+ and 1,000+ (data/hapi_conflict.json).
   Events come from Globe.showDisturbances(events) in index.html. A loss of exports is never inferred from deaths or a phase. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  /* country/source arrive HTML-escaped from the loader; titles do not. Unescape then escape once so nothing doubles. */
  var unesc = function (s) { return String(s == null ? '' : s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'); };
  var plain = function (s) { return unesc(s).replace(/[\u2013\u2014\u2212]/g, '-'); };
  var safeUrl = function (u) { u = unesc(u).trim(); return /^https?:\/\//i.test(u) ? u : ''; };
  var num = function (n) { return Number(n).toLocaleString('en-GB'); };
  var DAY = 864e5, NEAR_PX = 27, TOP = 6;
  /* ACLED deaths in the window: outline from 100, outline and pin from 1,000. Two colour steps, one line width. */
  var CONFLICT_STEPS = [[1000, '#cfa3ee', '1,000+ deaths'], [100, '#8a6aa6', '100-999 deaths']];
  /* Lighter than the type colours of the Disturbances tab, so a 15 px icon reads on the dark pin. */
  var PIN = { conflict: '#cfa3ee', famine: '#f08a7a', drought: '#e5a35f', flood: '#7fb2ec', cyclone: '#7cc4d6', earthquake: '#b7a6dc', disease: '#e39ab2', chokepoint: '#6fd3c6' };
  var SEV = { critical: 4, high: 3, medium: 2, low: 1 };
  var WHY = {
    conflict: 'Fighting can stop planting and harvest, and hold up storage and shipping of crops already in.',
    famine: 'People here already lack food, so a poor harvest or a price rise is felt at once.',
    drought: 'It costs harvest only where a crop is growing now. The crop stages are below.',
    flood: 'Standing water costs harvest at planting and at harvest, and can close roads to the port.',
    cyclone: 'Wind and water can flatten a standing crop and close ports for days.',
    earthquake: 'The usual food effect is through damaged roads, stores and ports, not the crop.',
    disease: 'An outbreak can keep farm workers at home and close markets and borders.' };
  var S = { group: null, outline: null, conflict: {}, events: [], extras: [], extrasLoaded: false, extrasFailed: [], place: null, open: null, all: {}, places: [], pins: {}, zoomHook: false, retry: 0 };

  function mapObj() { return window.Globe && Globe.state && Globe.state.map; }
  function el() { return document.getElementById('map-dist-legend'); }
  function typeOf(t) { var all = typeof ML_TYPES !== 'undefined' && Array.isArray(ML_TYPES) ? ML_TYPES : []; for (var i = 0; i < all.length; i++) if (all[i].t === t) return all[i]; return { t: t, l: 'Other hazard' }; }
  function icon(t, size) { return typeof distIconSVG === 'function' ? distIconSVG(t, size) : ''; }
  function hidden() { var st = window._mlState; return (st && st.hidden) || new Set(); }
  function ageDays(e) { var t = Date.parse(e.date || ''); return isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / DAY)) : null; }
  function fmtDate(d) { var t = Date.parse(d || ''); return isFinite(t) ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'undated'; }
  function srcName(e) { return plain(String(e.source || '').split('(')[0].split(' · ')[0].trim()) || 'source not named'; }
  function nameOf(iso) { return (typeof _nameFromISO === 'function' && _nameFromISO(iso)) || iso; }
  /* Importance: severity, then live over context, minus age. Orders reports and decides which pin keeps its place. */
  function importance(e) {
    if (e._imp != null) return e._imp;
    var v = (SEV[e.severity] || 1) + (e.live ? 0.5 : 0), a = ageDays(e);
    if (a == null) v -= 1; else if (a > 90) v -= 2; else if (a > 30) v -= 1;
    e._imp = v; return v;
  }

  /* ---------- ACLED ---------- */
  function loadExtras() {
    if (S.extrasLoading) return S.extrasLoading;
    S.extrasLoading = fetch('data/hapi_conflict.json').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).catch(function () { return null; }).then(function (hc) {
      var out = [], hd = hc && (hc.data || hc), hm = (hc && hc._meta) || {};
      if (hd && typeof hd === 'object') Object.keys(hd).forEach(function (iso) {
        var c = hd[iso]; if (!c || typeof c !== 'object' || !(c.fatalities_90d >= 100)) return;
        S.conflict[iso] = { deaths: +c.fatalities_90d, events: +c.events_90d || 0, from: c.window_start, to: c.window_end };
        if (!(c.crop_trigger && c.crop_trigger.counts)) return;   // the one rule: scripts/_conflict_rules.py
        out.push({ id: 'acled_' + iso, type: 'conflict', severity: c.fatalities_90d >= 5000 ? 'high' : 'medium', iso: iso, country: nameOf(iso),
          title: num(c.fatalities_90d) + ' conflict deaths in three months', detail: num(c.events_90d || 0) + ' events of political violence, ' + fmtDate(c.window_start) + ' to ' + fmtDate(c.window_end) + ', country total',
          date: c.window_end || String(hm.generated_at || '').slice(0, 10) || null, source: 'ACLED via HDX HAPI', url: 'https://data.humdata.org/dataset/?q=acled', live: true, extra: true });
      });
      S.extras = out;
      /* A feed that failed is named in the panel and the next open asks again. */
      S.extrasFailed = hc ? [] : ['conflict deaths'];
      S.extrasLoaded = !!hc; if (!hc) S.extrasLoading = null;
      if (S.group) draw();
      if (typeof renderMapLayers === 'function') renderMapLayers();  /* the Map layers count includes ACLED conflict */
      return out;
    });
    return S.extrasLoading;
  }

  /* ---------- places ---------- */
  function visibleEvents() { var hide = hidden(); return S.events.concat(S.extras).filter(function (e) { return !hide.has(e.type); }); }
  var at = function (la, lo) { return isFinite(la) && isFinite(lo) && la !== null && lo !== null && !(Math.abs(la) < 0.5 && Math.abs(lo) < 0.5) ? [+la, +lo] : null; };
  function countryLL(iso) {
    var G = Globe.state || {};
    if (typeof COUNTRY_LL !== 'undefined' && COUNTRY_LL[iso]) return COUNTRY_LL[iso];
    return G.centroids && G.centroids.has && G.centroids.has(iso) ? G.centroids.get(iso) : null;
  }
  /* The largest share of world exports among the crops of a country, from the crop file (USDA season, else FAOSTAT). */
  function stakeOf(iso) {
    var L = window.FSEffect && FSEffect.atStake ? FSEffect.atStake(iso, null, 9) : [], best = null;
    L.forEach(function (x) { var w = ((x.effect || {}).exports || {}).world_pct; if (w >= 1 && (!best || w > best.pct)) best = { pct: w, crop: ({ sunflower: 'sunflower oil', rapeseed: 'rapeseed oil' })[x.crop] || String(x.crop_label || x.crop).toLowerCase() }; });
    return best;
  }
  function lane(id) {
    var P = (typeof LIVE !== 'undefined' && LIVE && LIVE.portwatch) || {}, v = P[id === 'turkish_straits' ? 'bosporus' : id], y = v && v.vs_usual ? v.vs_usual.dry_bulk_pct : null;   // against the same weeks of 2019-2023, as in the route ladder (_hazard_ladder.py)
    return y == null ? null : { pct: y, now: (v.transits_per_day || {}).dry_bulk, was: (v.usual_transits_per_day || {}).dry_bulk, years: v.usual_years, days: v.window_days, to: v.latest_date };
  }
  function places() {
    var by = {}, out = [];
    visibleEvents().forEach(function (e) {
      var cp = e.type === 'chokepoint', state = /^US-/.test(e.iso || ''), iso = state ? 'USA' : e.iso, key = cp ? 'cp:' + String(e.id).replace(/^choke_/, '') : iso || String(e.id);
      var p = by[key]; if (!p) { p = by[key] = { key: key, iso: cp ? null : iso, cp: cp ? key.slice(3) : null, list: [], ll: null }; out.push(p); }
      if (cp || state || !iso) p.ll = p.ll || at(e.lat, e.lng);
      p.list.push(e);
    });
    out.forEach(function (p) {
      p.list.sort(function (a, b) { return importance(b) - importance(a) || String(b.date || '').localeCompare(String(a.date || '')); });
      var top = p.list[0]; p.top = top; p.type = top.type; p.ll = p.ll || (p.iso && countryLL(p.iso)) || at(top.lat, top.lng);
      p.name = p.cp ? plain(top.title).replace(/^Chokepoint:\s*/, '').replace(/\s*\(.*\)$/, '') : p.iso ? nameOf(p.iso) : plain(top.country || top.title);
      p.stake = p.iso ? stakeOf(p.iso) : null; p.lane = p.cp ? lane(p.cp) : null;
      p.rank = importance(top) + (p.stake ? Math.min(3, p.stake.pct / 5) : 0) + (p.lane && p.lane.pct <= -20 ? 2 : 0) - (p.cp && !(p.lane && p.lane.pct <= -20) ? 2 : 0);
    });
    return out;
  }
  /* "IPC acute crisis: Haiti (53% in Phase 3+)" beside the name Haiti: the country is said once. */
  function shortTitle(p, e) {
    var t = plain(e.title || typeOf(e.type).l), n = plain(e.country || p.name), i = t.indexOf(': ' + n);
    if (i > 0) t = t.slice(0, i) + t.slice(i + 2 + n.length).replace(/^,/, ':');
    else if (t.indexOf(n) === 0) t = t.slice(n.length).replace(/^\s*[:|,-]\s*/, '') || t;
    return t.replace(/\s*\|\s*/g, ': ').trim();
  }

  /* ---------- drawing ---------- */
  function conflictStep(d) { for (var i = 0; i < CONFLICT_STEPS.length; i++) if (d >= CONFLICT_STEPS[i][0]) return CONFLICT_STEPS[i]; return null; }
  /* Country outlines from the risk map's own polygons, above the fills. Not interactive: the country keeps its click. */
  function drawOutlines() {
    var m = mapObj(), G = Globe.state || {}; if (!m || !G.countryLayer) return;
    if (S.outline) { m.removeLayer(S.outline); S.outline = null; }
    if (!S.group || hidden().has('conflict') || !Object.keys(S.conflict).length) return;
    if (!m.getPane('fsdConflict')) { var pn = m.createPane('fsdConflict'); pn.style.zIndex = 455; pn.style.pointerEvents = 'none'; }
    var feats = [];
    G.countryLayer.eachLayer(function (ly) {
      var f = ly.feature, cc = f && typeof lookupFeature === 'function' ? lookupFeature(f) : null, c = cc && S.conflict[cc.iso];
      if (c) feats.push({ type: 'Feature', geometry: f.geometry, properties: { deaths: c.deaths } });
    });
    S.outline = L.geoJSON({ type: 'FeatureCollection', features: feats }, { pane: 'fsdConflict', interactive: false,
      style: function (f) { var st = conflictStep(f.properties.deaths); return { color: st ? st[1] : '#8a6aa6', weight: 1.6, opacity: 0.95, fill: false }; } }).addTo(m);
  }
  function draw() {
    var m = mapObj(); if (!m || !S.group) return;
    if (!!S.outline === hidden().has('conflict')) drawOutlines();  /* draws on first paint, removes when Conflict is off */
    S.group.clearLayers(); S.pins = {};
    S.places = places(); if (S.place && !S.places.some(function (p) { return p.key === S.place; })) S.place = null;
    var on = S.places.filter(function (p) { return p.ll; }).sort(function (a, b) { return (b.key === S.place) - (a.key === S.place) || b.rank - a.rank; }), taken = [];
    S.lastPlaced = on.length; S.lastTotal = S.places.length;
    on.forEach(function (p) {
      var q = m.latLngToLayerPoint(p.ll), dot = taken.some(function (t) { return Math.abs(t.x - q.x) < NEAR_PX && Math.abs(t.y - q.y) < NEAR_PX; });
      if (!dot) taken.push(q);
      var html = dot ? '<span class="fsd-dot" style="--pc:' + PIN[p.type] + '"></span>' : '<span class="fsn-pin">' + icon(p.type, 11) + '</span>';
      var mk = L.marker(p.ll, { pane: 'disturbances', keyboard: true, riseOnHover: true, zIndexOffset: dot ? 0 : Math.round(p.rank * 100), alt: p.name + ': ' + shortTitle(p, p.top) + (p.list.length > 1 ? ', ' + p.list.length + ' reports' : ''),
        icon: L.divIcon({ className: 'fsn-pin-wrap fsd-wrap' + (p.key === S.place ? ' is-open' : ''), html: html, iconSize: [16, 16], iconAnchor: [8, 8] }) });
      mk.bindTooltip('<b>' + esc(p.name) + '</b><br>' + esc(p.cp ? laneText(p) : shortTitle(p, p.top)) + (p.stake ? '<br>' + esc(stakeText(p)) : ''), { direction: 'top', offset: [0, dot ? -8 : -32], className: 'fsn-tip', pane: 'fsdTips' });
      mk.on('click', function () { showPlace(p.key); });
      mk.on('keypress', function (e) { if (e.originalEvent && e.originalEvent.key === 'Enter') showPlace(p.key); });
      S.group.addLayer(mk); S.pins[p.key] = mk;
    });
    render(); setTimeout(tell, 0);
  }

  /* ---------- panel ---------- */
  var stakeText = function (p) { return (p.stake.pct >= 10 ? Math.round(p.stake.pct) : p.stake.pct.toFixed(1).replace(/\.0$/, '')) + '% of world ' + p.stake.crop + ' exports'; };
  var laneText = function (p) { return p.lane ? 'Dry-bulk ships ' + (p.lane.pct < 0 ? 'down ' : 'up ') + Math.abs(Math.round(p.lane.pct)) + '% on usual' : 'No ship count to compare'; };
  function row(p, val) {
    return '<li><button type="button" class="fsn-row" data-fsd-place="' + esc(p.key) + '" style="--pc:' + PIN[p.type] + '">' + icon(p.type, 15) + '<span>' + esc(p.name) + '<small>' + esc(p.cp ? laneText(p) : shortTitle(p, p.top)) + '</small></span>' + (val ? '<b>' + val + '</b>' : '') + '</button></li>';
  }
  function section(id, title, sub, list, val) {
    if (!list.length) return '';
    var n = S.all[id] ? list.length : Math.min(TOP, list.length);
    return '<section class="fsd-sec"><h4>' + title + '</h4>' + (sub ? '<p>' + sub + '</p>' : '') + '<ul>' + list.slice(0, n).map(function (p) { return row(p, val(p)); }).join('') + '</ul>' +
      (list.length > TOP ? '<button type="button" class="fsn-back" data-fsd-all="' + id + '">' + (S.all[id] ? 'Show fewer' : 'Show all ' + list.length) + '</button>' : '') + '</section>';
  }
  function listHtml() {
    var P = S.places, sell = P.filter(function (p) { return p.stake; }).sort(function (a, b) { return b.stake.pct - a.stake.pct; });
    var sea = P.filter(function (p) { return p.cp; }).sort(function (a, b) { return (a.lane ? a.lane.pct : 999) - (b.lane ? b.lane.pct : 999); });
    var home = P.filter(function (p) { return !p.cp && !p.stake; }).sort(function (a, b) { return b.rank - a.rank; });
    return '<div class="fsn-panel-h"><b>Conflict and shocks</b><button type="button" class="fsn-x" data-fsd-close aria-label="Close the list">×</button></div>' +
      '<p class="fsd-lede">' + sell.length + ' of the ' + (sell.length + home.length) + ' countries marked sell 1% or more of a crop the world trades.</p>' +
      section('sell', 'Exporters', 'Largest share of world exports first. The share is what stands there, not a loss.', sell, function (p) { return esc((p.stake.pct >= 10 ? Math.round(p.stake.pct) : p.stake.pct.toFixed(1).replace(/\.0$/, '')) + '%') + '<small>' + esc(p.stake.crop) + '</small>'; }) +
      section('sea', 'Sea lanes', '', sea, function (p) { return p.lane ? (p.lane.pct > 0 ? '+' : p.lane.pct < 0 ? '-' : '') + Math.abs(Math.round(p.lane.pct)) + '%' : ''; }) +
      section('home', 'Felt mostly at home', '', home, function () { return ''; }) + foot();
  }
  function foot() {
    return (S.extrasFailed.length ? '<p class="fsn-m">Did not load: ' + esc(S.extrasFailed.join(', ')) + '. It is asked again when this layer opens.</p>' : '') + (P0() ? '' : '<p class="fsn-m">The crop file is still loading, so export shares are missing.</p>') +
      '<p class="fsn-m">Exports: USDA season forecast, else FAOSTAT 2024. Ships: IMF PortWatch, estimated from ship signals. Each report names its own source and date.</p>';
  }
  var P0 = function () { return window.FSCrop && FSCrop.data && FSCrop.data(); };
  function report(p, e) {
    var u = safeUrl(e.url), a = ageDays(e), id = String(e.id).replace(/[^\w-]/g, '');
    return '<li style="--pc:' + PIN[e.type] + '">' + icon(e.type, 14) + '<div><span>' + esc(shortTitle(p, e)) + '</span><small>' + esc(srcName(e)) + ', ' + esc(fmtDate(e.date)) + (a > 90 ? ', over three months old' : '') + '</small><small>' +
      (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">Source</a>' : '') + (e.extra ? '' : '<button type="button" class="fsd-a" data-fsd-open="' + esc(id) + '">Details</button>') + '</small></div></li>';
  }
  function cardHtml(p) {
    var c = p.iso && S.conflict[p.iso], N = window.FSNews || {}, lead, body;
    if (p.cp) {
      lead = laneText(p); body = (p.lane ? p.lane.now.toFixed(1) + ' a day against ' + p.lane.was.toFixed(1) + '. These ships carry grain and fertilizer, and also ore and coal. ' : '') + plain(p.top.detail || '').split(/(?<=\.)\s/)[0];
    } else { lead = shortTitle(p, p.top); body = WHY[p.type] || ''; }
    var stake = p.cp ? (N.passers ? N.passers(p.cp) : '') : p.iso && N.stakes ? N.stakes(p.iso, null, 3) : '';
    if (!p.cp && !stake && P0()) stake = '<p class="fsn-cor">No crop on file here reaches 1% of world exports or is flagged, so the effect is felt mostly at home.</p>';
    var rs = p.cp ? [] : p.list, news = N.headlines ? N.headlines(p.key) : '';
    return '<div class="fsn-panel-h"><button type="button" class="fsn-back" data-fsd-list>All conflict and shocks</button><button type="button" class="fsn-x" data-fsd-close aria-label="Close">×</button></div>' +
      '<div class="fsn-pop-h">' + esc(p.name) + '</div><article class="fsn-card fsn-rec"><div class="fsn-hl">' + esc(lead) + '</div><p class="fsn-cor">' + esc(body) + '</p>' + stake +
      (rs.length ? '<div class="fsn-sk"><h5>' + (rs.length > 1 ? rs.length + ' reports' : 'The report') + '</h5><ul class="fsd-rep">' + rs.slice(0, 5).map(function (e) { return report(p, e); }).join('') + '</ul>' + (rs.length > 5 ? '<p class="fsn-m">' + (rs.length - 5) + ' more on the Disturbances tab.</p>' : '') + '</div>' : '') +
      (c && p.type !== 'conflict' && c.deaths < 1000 ? '<p class="fsn-m">Also ' + num(c.deaths) + ' conflict deaths in three months to ' + esc(fmtDate(c.to)) + '. ACLED via HDX HAPI.</p>' : '') + news +
      (p.cp && p.lane ? '<div class="fsn-m">' + p.lane.days + ' days to ' + esc(fmtDate(p.lane.to)) + '. IMF PortWatch, estimated from ship signals.</div>' : '') +
      '<div class="fsn-links">' + (p.cp ? '<a href="/?tab=disturbances" data-tabgo="disturbances">All shipping lanes</a>' : p.iso ? '<a href="#" data-fsn-country="' + esc(p.iso) + '">Open ' + esc(p.name) + '</a>' : '') + '</div></article>';
  }
  function render() {
    var n = el(); if (!n) return;
    if (!S.group) { n.innerHTML = ''; n.className = ''; return; }
    var m = document.getElementById('map-canvas'), wide = !!(m && m.getBoundingClientRect().width >= 1000), open = S.place || (S.open == null ? wide : S.open), p = S.place && S.places.filter(function (x) { return x.key === S.place; })[0];
    var y = n.classList.contains('is-panel') && !p === !n._card ? n.scrollTop : 0; n._card = !!p;
    n.className = 'open' + (open ? ' is-panel' : '');
    n.innerHTML = !open ? '<button type="button" class="fsd-tab" data-fsd-list>List of ' + S.places.length + ' places</button>' : p ? cardHtml(p) : listHtml();
    n.scrollTop = y;
    /* One docked card at a time: news and the region report give way. */
    if (open) document.dispatchEvent(new CustomEvent('fs:card', { detail: 'shocks' }));
  }
  function focusIn(sel) { var n = el(), x = n && n.querySelector(sel); if (x) x.focus({ preventScroll: true }); }
  function showPlace(key) {
    S.place = key; draw(); var n = el(); if (n) n.scrollTop = 0; focusIn('[data-fsd-list]');
    var m = mapObj(), mk = S.pins[key], cv = document.getElementById('map-canvas'); if (!m || !mk || !cv) return; mk.closeTooltip();
    var q = m.latLngToContainerPoint(mk.getLatLng()), r = n.getBoundingClientRect().left - cv.getBoundingClientRect().left - 50, w = cv.clientWidth, right = r > w * 0.4 ? r : w - 50, dx = q.x > right ? q.x - right : q.x < 270 && right > 330 ? q.x - 270 : 0, dy = q.y < 110 ? q.y - 110 : q.y > cv.clientHeight - 60 ? q.y - cv.clientHeight + 60 : 0;
    if (dx || dy) m.panBy([dx, dy], { animate: !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) });
  }
  function shut() { var was = S.place; S.place = null; S.open = false; draw(); var mk = was && S.pins[was], e = mk && mk.getElement(); if (e) e.focus({ preventScroll: true }); else focusIn('.fsd-tab'); }

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-fsd-place],[data-fsd-list],[data-fsd-close],[data-fsd-all],[data-fsd-open]'); if (!t) return;
    if (t.hasAttribute('data-fsd-place')) showPlace(t.getAttribute('data-fsd-place'));
    else if (t.hasAttribute('data-fsd-list')) { var was = S.place; S.place = null; S.open = true; draw(); focusIn(was ? '[data-fsd-place="' + was + '"]' : '[data-fsd-close]'); }
    else if (t.hasAttribute('data-fsd-close')) shut();
    else if (t.hasAttribute('data-fsd-all')) { var id = t.getAttribute('data-fsd-all'); S.all[id] = !S.all[id]; render(); focusIn('[data-fsd-all="' + id + '"]'); }
    else if (typeof openDisturbanceDetail === 'function') openDisturbanceDetail(t.getAttribute('data-fsd-open'));
  });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && S.group && S.place) shut(); });
  document.addEventListener('fs:card', function (ev) { if (ev.detail !== 'shocks' && S.group && el() && el().classList.contains('is-panel')) { S.place = null; S.open = false; render(); } });

  /* ---------- API used by Globe.showDisturbances / clearDisturbances ---------- */
  function show(events) {
    var m = mapObj(); if (!m || typeof L === 'undefined') return false;
    if (!m.getPane('disturbances')) { m.createPane('disturbances'); m.getPane('disturbances').style.zIndex = 680; }
    if (!m.getPane('fsdTips')) { m.createPane('fsdTips'); m.getPane('fsdTips').style.zIndex = 690; m.getPane('fsdTips').style.pointerEvents = 'none'; }
    /* The full feed, not the type-filtered list, so a type switched off can come back. */
    var full = (typeof disturbanceEvents !== 'undefined' && Array.isArray(disturbanceEvents) && disturbanceEvents.length) ? disturbanceEvents : (events || []);
    S.events = full.filter(function (e) { return typeof distOnLiveLayer === 'function' ? distOnLiveLayer(e) : !!e; }); S.events.forEach(function (e) { e._imp = null; });
    if (!S.group) { S.group = L.layerGroup().addTo(m); S.open = null; S.place = null; }
    if (!S.zoomHook) { S.zoomHook = true; m.on('zoomend', function () { if (S.group) draw(); }); if (window.FSCrop && FSCrop.load) FSCrop.load().then(function () { if (S.group) draw(); }, function () {}); }
    if (!S.extrasLoaded) loadExtras();
    draw();
    /* Country-level events wait for the map's centroids on first load: retry until every place has a pin (max ~6 s). */
    if (S.lastPlaced < S.lastTotal && S.retry < 15) { S.retry++; clearTimeout(S.rt); S.rt = setTimeout(function () { if (S.group) show(events); }, 400); } else S.retry = 0;
    return true;
  }
  function clear() {
    var m = mapObj();
    if (S.group && m) m.removeLayer(S.group);
    if (S.outline && m) m.removeLayer(S.outline);
    S.group = null; S.outline = null; S.pins = {}; S.places = []; render(); tell();
  }
  /* js/fs-news-map.js leaves out the places this layer marks. */
  function tell() { var on = S.group ? Object.keys(S.pins).sort().join() : ''; if (on !== (S.told || '')) { S.told = on; document.dispatchEvent(new CustomEvent('fsdist:change')); } }
  function extraCounts() { var c = {}; S.extras.forEach(function (e) { c[e.type] = (c[e.type] || 0) + 1; }); return c; }
  function outlineKey() {
    if (!S.group) return '';
    var k = Object.keys(S.conflict), dots = '<div class="fsd-okey"><span>Round dot: an event where there is no room for its icon, in the colour above. Zoom in to see the icon.</span></div>'; if (!k.length || hidden().has('conflict')) return dots;
    return dots + '<div class="fsd-okey"><span>Outlined: conflict deaths in three months to ' + esc(fmtDate(S.conflict[k[0]].to)) + '</span>' + CONFLICT_STEPS.map(function (s) { return '<span><i style="--oc:' + s[1] + '"></i>' + esc(s[2]) + '</span>'; }).join('') + '<span>ACLED via HDX HAPI</span></div>';
  }
  window.FSDistMap = { stakeOf: stakeOf, lane: lane, show: show, clear: clear, importance: importance, extraCounts: extraCounts, preload: loadExtras, outlineKey: outlineKey, has: function (key) { return !!(S.group && S.pins[key]); }, showPlace: showPlace, get count() { return S.group ? S.lastPlaced || 0 : 0; } };
})();
