/* FoodShield - Conflict and shocks layer on the Explore map (2026-12-14; renamed and narrowed 2026-12-20, owner: "fix live
   disturbances or maybe even take it away as we already have it elsewhere or add more about conflicts"). Since 2026-12-20
   the layer carries conflict (ACLED via HDX HAPI: an outline on every country with 100+ conflict deaths in the last three
   full months, an icon marker on those with 1,000+) and sourced shocks (hunger alerts, drought, flood, cyclone, earthquake,
   disease, chokepoints). Crop early warning and fires left it: they have their own views (Early warning, Satellite > Fires).
   Older notes:
   Called by Globe.showDisturbances(events) in index.html with the feed the Disturbances tab lists (GDACS, ReliefWeb,
   IPC/CH, FEWS NET, Open-Meteo, USGS, FX/CPI, chokepoints, trade restrictions, standing events, news claims). Adds three
   map-only readings from published files: crop early-warning alerts (data/early_warning.json), ACLED conflict intensity
   (data/hapi_conflict.json) and satellite fire counts near crop regions (data/sat_fires.json).
   Drawing rules:
   - one fixed-size icon marker per place; never sized by value (owner rule). A count badge says how many events it holds.
   - markers closer than 44 px on screen merge into one; the most important event leads (severity, live feed, news tier,
     early-warning level, age). Re-clustered on every zoom.
   - age fades a marker: up to 7 days full, 30 days 85%, 90 days 60%, older or undated 45%.
   - solid ring = live feed reading; dashed ring = curated context, restriction or headline.
   - hover: a short card; click: a card listing the events with source, as-of date and source link.
   - the legend (top-right of the map) lists types with counts and doubles as the type filter (window._mlState.hidden). */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  /* country/source arrive HTML-escaped from the loader; titles do not. Unescape then escape once so nothing doubles. */
  var unesc = function (s) { return String(s == null ? '' : s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'); };
  var txt = function (s) { return esc(unesc(s)); };
  var safeUrl = function (u) { u = String(u || '').trim(); return /^https?:\/\//i.test(u) ? u : ''; };
  var DAY = 864e5, CLUSTER_PX = 44;
  var EXTRA_TYPES = [];
  /* ACLED deaths in the window: outline from 100, outline + marker from 1,000. Two colour steps, one line width. */
  var CONFLICT_STEPS = [[1000, '#c99ae6', '1,000+ deaths'], [100, '#8a6aa6', '100-999 deaths']];
  var EXTRA_ICONS = {
    crop_ew: '<path d="M12 21V9"/><path d="M12 12c-3-1-4.5-4-4.5-4s3 0 4.5 2.5M12 12c3-1 4.5-4 4.5-4s-3 0-4.5 2.5"/><path d="M12 3.2v2.6M12 7.4v.1"/>',
    fire: '<path d="M12 3c1 3.5 5 5.2 5 10a5 5 0 0 1-10 0c0-2.6 1.4-3.6 2-5.4.9 1.1 1.4 2 2.6 2.3C11.7 7.6 12.4 5.4 12 3z"/><path d="M12 14.5c.6 1 1.6 1.4 1.6 2.6a1.6 1.6 0 0 1-3.2 0c0-.9.6-1.4 1.6-2.6z"/>',
  };
  var SEV = { critical: 4, high: 3, medium: 2, low: 1 };
  var S = { group: null, outline: null, conflict: {}, events: [], extras: [], extrasLoaded: false, extrasFailed: [], legendOpen: null, zoomHook: false, retry: 0 };

  function mapObj() { return window.Globe && Globe.state && Globe.state.map; }
  function types() {
    var base = (typeof ML_TYPES !== 'undefined' && Array.isArray(ML_TYPES)) ? ML_TYPES : [];
    return base.concat(EXTRA_TYPES.filter(function (x) { return !base.some(function (b) { return b.t === x.t; }); }));
  }
  function typeOf(t) { var all = types(); for (var i = 0; i < all.length; i++) if (all[i].t === t) return all[i]; return { t: t, c: '#7a7a86', l: 'Other hazard' }; }
  function icon(t, size) {
    if (EXTRA_ICONS[t]) return '<svg viewBox="0 0 24 24"' + (size ? ' width="' + size + '" height="' + size + '"' : '') + ' fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + EXTRA_ICONS[t] + '</svg>';
    return typeof distIconSVG === 'function' ? distIconSVG(t, size) : '';
  }
  function hidden() { var st = window._mlState; return (st && st.hidden) || new Set(); }
  function ageDays(e) { var t = Date.parse(e.date || ''); return isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / DAY)) : null; }
  function fmtDate(d) { var t = Date.parse(d || ''); return isFinite(t) ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'undated'; }
  function ageText(e) { var a = ageDays(e); return a == null ? 'undated' : a === 0 ? 'today' : a === 1 ? '1 day ago' : a + ' days ago'; }
  function fade(e) { var a = ageDays(e); return a == null ? 0.45 : a <= 7 ? 1 : a <= 30 ? 0.85 : a <= 90 ? 0.6 : 0.45; }
  function srcName(e) { return unesc(String(e.source || '').split('(')[0].split(' · ')[0].trim()) || 'source not named'; }

  /* Importance: severity first, then live over context, news tier (data/commodity_news.json stories), early-warning level,
     minus age. Only used to order events and pick the icon that leads a merged marker. */
  function storyTier(e) {
    if (!window.FSNews || typeof FSNews.storyFor !== 'function' || !e.url) return null;
    try { var s = FSNews.storyFor({ url: unesc(e.url) }); return s ? s.tier : null; } catch (x) { return null; }
  }
  function importance(e) {
    if (e._imp != null) return e._imp;
    var v = SEV[e.severity] || 1;
    if (e.live) v += 0.5;
    if (e.type === 'claim') { var tier = storyTier(e); v += tier === 'Major' ? 1.5 : tier === 'Notable' ? 0.5 : -0.5; e._tier = tier; }
    if (e.ewLevel === 'alert') v += 1; else if (e.ewLevel === 'warning') v += 0.5;
    var a = ageDays(e); if (a == null) v -= 1; else if (a > 90) v -= 2; else if (a > 30) v -= 1;
    e._imp = v; return v;
  }

  /* ---------- map-only readings ---------- */
  function getJson(path) { return fetch(path).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).catch(function () { return null; }); }
  function loadExtras() {
    if (S.extrasLoading) return S.extrasLoading;
    S.extrasLoading = Promise.all([null, getJson('data/hapi_conflict.json'), null]).then(function (r) {
      var out = [];
      var ew = r[0] && (r[0].data || r[0]);
      if (ew && Array.isArray(ew.rows)) ew.rows.forEach(function (row) {
        if (row.level !== 'alert' && row.level !== 'warning') return;
        var g = row.geo || {}, lat = +(g.lat != null ? g.lat : row.lat), lng = +(g.lon != null ? g.lon : row.lon);
        if (!isFinite(lat) || !isFinite(lng)) return;
        out.push({ id: 'ewmap_' + row.id, type: 'crop_ew', severity: row.level === 'alert' ? 'high' : 'medium', ewLevel: row.level,
          title: (row.level === 'alert' ? 'Alert' : 'Warning') + ': ' + (row.crop_label || row.crop) + ', ' + (row.area || row.country || row.iso),
          detail: (row.why || []).slice(0, 2).join('; '), country: row.country || row.iso, iso: row.iso, lat: lat, lng: lng,
          date: ew.as_of || null, source: 'FoodShield early-warning rules', live: true, ewRow: row.id, extra: true });
      });
      var hc = r[1], hd = hc && (hc.data || hc), hm = (hc && hc._meta) || {};
      if (hd && typeof hd === 'object') Object.keys(hd).forEach(function (iso) {
        var c = hd[iso]; if (!c || typeof c !== 'object' || !(c.fatalities_90d >= 100)) return;
        S.conflict[iso] = { deaths: +c.fatalities_90d, events: +c.events_90d || 0, from: c.window_start, to: c.window_end };
        if (!(c.fatalities_90d >= 1000)) return;
        out.push({ id: 'acled_' + iso, type: 'conflict', severity: c.fatalities_90d >= 5000 ? 'high' : 'medium', iso: iso,
          country: (typeof _nameFromISO === 'function' && _nameFromISO(iso)) || iso,
          title: 'Conflict: ' + Number(c.events_90d || 0).toLocaleString('en-GB') + ' events, ' + Number(c.fatalities_90d || 0).toLocaleString('en-GB') + ' deaths in 90 days',
          detail: 'Political violence and attacks on civilians, ' + (c.window_start || 'n/a') + ' to ' + (c.window_end || 'n/a') + '.',
          date: c.window_end || String(hm.generated_at || '').slice(0, 10) || null, source: 'ACLED via HDX HAPI', url: 'https://data.humdata.org/dataset/?q=acled', live: true, extra: true });
      });
      var sf = r[2], sd = sf && (sf.data || sf);
      if (sd && sd.regions) Object.keys(sd.regions).forEach(function (k) {
        var g = sd.regions[k]; if (!g || !(g.count_7d >= 50) || !isFinite(+g.lat) || !isFinite(+g.lon)) return;
        out.push({ id: 'fire_' + k, type: 'fire', severity: g.count_7d >= 500 ? 'medium' : 'low', iso: g.iso,
          country: (typeof _nameFromISO === 'function' && _nameFromISO(g.iso)) || g.iso, lat: +g.lat, lng: +g.lon,
          title: Number(g.count_7d).toLocaleString('en-GB') + ' fire detections in 7 days near ' + (g.area || g.crop),
          detail: 'Satellite hot spots in a box around the crop region (' + (g.satellite || 'VIIRS') + '). Includes crop-residue burning, so a count is not crop loss by itself.',
          date: g.as_of || (g.window && g.window.to) || null, source: 'NASA FIRMS', url: safeUrl(g.source_url) || 'https://firms.modaps.eosdis.nasa.gov/', live: true, extra: true });
      });
      S.extras = out;
      /* A feed that failed (null) is named in the legend and the next open asks again; extrasLoaded stays false then. */
      S.extrasFailed = r[1] ? [] : ['conflict'];
      S.conflictAsOf = String(hm.generated_at || '').slice(0, 10);
      S.extrasLoaded = !S.extrasFailed.length;
      if (!S.extrasLoaded) S.extrasLoading = null;
      if (S.group && S.events) draw();
      if (typeof renderMapLayers === 'function') renderMapLayers();  /* the Map layers count includes ACLED conflict */
      return out;
    });
    return S.extrasLoading;
  }

  /* ---------- placement ---------- */
  function place(ev) {
    var G = Globe.state || {}, lat = ev.lat, lng = ev.lng;
    if ((!lat && !lng) && ev.iso) {
      if (G.centroids && G.centroids.has && G.centroids.has(ev.iso)) { var c = G.centroids.get(ev.iso); lat = c[0]; lng = c[1]; }
      else if (typeof COUNTRY_LL !== 'undefined' && COUNTRY_LL[ev.iso]) { lat = COUNTRY_LL[ev.iso][0]; lng = COUNTRY_LL[ev.iso][1]; }
    }
    if ((!lat && !lng) || (Math.abs(lat) < 0.5 && Math.abs(lng) < 0.5)) return null;
    return [lat, lng];
  }
  /* A conflict reading from ACLED is dropped where a live feed already carries conflict for that country. */
  function visibleEvents() {
    var hide = hidden(), base = S.events.filter(function (e) { return !hide.has(e.type); });
    var extras = S.extras.filter(function (x) {
      if (hide.has(x.type)) return false;
      if (x.type === 'conflict') return !S.events.some(function (e) { return e.type === 'conflict' && e.iso === x.iso && e.live; });
      return true;
    });
    return base.concat(extras);
  }

  /* ---------- drawing ---------- */
  function cardRows(list, max) {
    return list.slice(0, max).map(function (e) {
      var ty = typeOf(e.type), u = safeUrl(unesc(e.url));
      return '<div class="fsd-row" style="--dc:' + ty.c + ';opacity:' + Math.max(0.7, fade(e)) + '">' +
        '<span class="fsd-ri">' + icon(e.type, 14) + '</span><span class="fsd-rt"><b>' + txt(e.title || e.country) + '</b>' +
        '<small>' + esc(ty.l) + ' · ' + esc(srcName(e)) + ' · as of ' + esc(fmtDate(e.date)) + ' (' + esc(ageText(e)) + ')' + (e.live ? '' : ' · context') + '</small>' +
        '<span class="fsd-acts">' +
          (e.ewRow ? '<button type="button" class="fsd-a" data-fsd-ew="' + esc(e.ewRow) + '">Early warning row</button>'
                   : (e.extra ? '' : '<button type="button" class="fsd-a" data-fsd-open="' + esc(String(e.id).replace(/[^\w-]/g, '')) + '">Details</button>')) +
          (!e.extra && e.iso && e.type !== 'chokepoint' && typeof showDisturbanceImpact === 'function' ? '<button type="button" class="fsd-a" data-fsd-impact="' + esc(String(e.id).replace(/[^\w-]/g, '')) + '">Who depends on it</button>' : '') +
          (u ? '<a class="fsd-a" href="' + esc(u) + '" target="_blank" rel="noopener">Source</a>' : '') +
        '</span></span></div>';
    }).join('');
  }
  function clusterUnits(m, list) {
    var items = list.map(function (e) { var ll = place(e); return ll ? { e: e, ll: ll, p: m.latLngToLayerPoint(ll) } : null; }).filter(Boolean);
    items.sort(function (a, b) { return importance(b.e) - importance(a.e) || String(b.e.date || '').localeCompare(String(a.e.date || '')); });
    var units = [];
    items.forEach(function (it) {
      for (var i = 0; i < units.length; i++) { var u = units[i]; if (Math.abs(u.p.x - it.p.x) < CLUSTER_PX && Math.abs(u.p.y - it.p.y) < CLUSTER_PX) { u.list.push(it.e); return; } }
      units.push({ ll: it.ll, p: it.p, list: [it.e] });
    });
    return { units: units, placed: items.length };
  }
  /* Country outlines for ACLED conflict, drawn from the risk map's own polygons, under the markers and above the fills.
     Solid line: observed events. Not interactive: the country underneath keeps its click and hover. */
  function conflictStep(d) { for (var i = 0; i < CONFLICT_STEPS.length; i++) if (d >= CONFLICT_STEPS[i][0]) return CONFLICT_STEPS[i]; return null; }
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
      style: function (f) { var st = conflictStep(f.properties.deaths); return { color: st ? st[1] : '#8a6aa6', weight: 1.8, opacity: 0.95, fill: false }; } }).addTo(m);
  }
  function draw() {
    var m = mapObj(); if (!m || !S.group) return;
    if (!!S.outline === hidden().has('conflict')) drawOutlines();  /* draws on first paint, removes when the Conflict chip is off */
    S.group.clearLayers();
    var list = visibleEvents(), res = clusterUnits(m, list);
    S.lastPlaced = res.placed; S.lastTotal = list.length; setTimeout(tell, 0);
    res.units.forEach(function (u) {
      var top = u.list[0], n = u.list.length, ty = typeOf(top.type);
      var ctx = !top.live || top.type === 'claim' || top.type === 'restriction';
      var sev = top.severity || 'medium';
      var newest = u.list.reduce(function (b, e) { var a = ageDays(e); return a != null && (b == null || a < b) ? a : b; }, null);
      var op = newest == null ? 0.45 : newest <= 7 ? 1 : newest <= 30 ? 0.85 : newest <= 90 ? 0.6 : 0.45;
      var label = n > 1 ? n + ' events near ' + unesc(top.country || '') + ', led by ' + unesc(top.title || '') : unesc(top.title || top.country || '');
      var html = '<div class="fsd-mk' + (ctx ? ' is-ctx' : '') + (sev === 'critical' || sev === 'high' ? ' is-hi' : '') + '" style="--dc:' + ty.c + ';opacity:' + op + '">' +
        icon(top.type, 14) + (n > 1 ? '<span class="fsd-n">' + (n > 99 ? '99+' : n) + '</span>' : '') + '</div>';
      var mk = L.marker(u.ll, { pane: 'disturbances', keyboard: true, riseOnHover: true, title: '', alt: label,
        zIndexOffset: Math.round(importance(top) * 100),
        icon: L.divIcon({ className: 'fsd-wrap', html: html, iconSize: [26, 26], iconAnchor: [13, 13] }) });
      var a0 = top.date ? ', as of ' + fmtDate(top.date) : ', undated';
      mk.bindTooltip('<div class="fsd-tip-h" style="--dc:' + ty.c + '">' + icon(top.type, 12) + esc(ty.l) + (n > 1 ? ' · +' + (n - 1) + ' more' : '') + '</div>' +
        '<b>' + txt(top.title || top.country) + '</b><small>' + esc(srcName(top)) + esc(a0) + '</small><small class="fsd-tip-k">Click for sources</small>',
        { direction: 'top', offset: [0, -14], className: 'fsd-tip', opacity: 1, pane: 'fsdTips' });
      mk.on('click', function () {
        var head = n > 1 ? '<div class="fsd-pop-h">' + n + ' events here' + (top.country ? ', ' + txt(top.country) : '') + '<span>most important first</span></div>' : '';
        var more = n > 8 ? '<div class="fsd-more">+' + (n - 8) + ' more here. <button type="button" class="fsd-a" data-fsd-zoom="' + u.ll[0] + ',' + u.ll[1] + '">Zoom in to split</button></div>'
                         : (n > 1 && m.getZoom() < m.getMaxZoom() ? '<div class="fsd-more"><button type="button" class="fsd-a" data-fsd-zoom="' + u.ll[0] + ',' + u.ll[1] + '">Zoom in to split</button></div>' : '');
        L.popup({ className: 'fsd-popup', maxWidth: 360, minWidth: 260, autoPanPadding: [40, 40] }).setLatLng(u.ll)
          .setContent('<div class="fsd-pop">' + head + cardRows(u.list, 8) + more + '</div>').openOn(m);
      });
      S.group.addLayer(mk);
    });
    renderLegend(list);
  }

  /* ---------- legend + type filter ---------- */
  function renderLegend(list) {
    var el = document.getElementById('map-dist-legend'); if (!el) return;
    if (!S.group) { el.innerHTML = ''; el.classList.remove('open'); return; }
    var all = S.events.concat(S.extras), hide = hidden(), counts = {};
    all.forEach(function (e) { counts[e.type] = (counts[e.type] || 0) + 1; });
    var latest = all.reduce(function (b, e) { return e.live && e.date && e.date > b ? e.date : b; }, '');
    /* Open by default only where the map is wide enough that the card does not cover the data (map >= 1100 px). */
    var cv = document.getElementById('map-canvas'), open = S.legendOpen == null ? !!(cv && cv.getBoundingClientRect().width >= 1100) : S.legendOpen;
    var chips = types().filter(function (x) { return counts[x.t]; }).sort(function (a, b) { return counts[b.t] - counts[a.t]; }).map(function (x) {
      var on = !hide.has(x.t);
      return '<button type="button" class="fsd-chip" data-fsd-type="' + x.t + '" aria-pressed="' + on + '" style="--dc:' + x.c + '">' + icon(x.t, 12) + '<span>' + esc(x.l) + '</span><b>' + counts[x.t] + '</b></button>';
    }).join('');
    var nOut = Object.keys(S.conflict).length, ckey = nOut && !hide.has('conflict') ? '<ul class="fsd-key fsd-ckey">' + CONFLICT_STEPS.map(function (st) {
      return '<li><i class="fsd-k-out" style="--oc:' + st[1] + '"></i>' + esc(st[2]) + '</li>'; }).join('') + '</ul>' +
      '<p class="fsd-src">Outlines: ' + nOut + ' countries, conflict deaths in 3 months to ' + esc(fmtDate((S.conflict[Object.keys(S.conflict)[0]] || {}).to)) + '. ACLED via HDX HAPI, observed.</p>' : '';
    el.innerHTML = '<details class="fsd-leg"' + (open ? ' open' : '') + '><summary>Conflict and shocks <span>' + list.length + ' marks · newest ' + (latest ? esc(fmtDate(latest)) : 'undated') + '</span></summary>' +
      '<div class="fsd-chips" role="group" aria-label="Filter conflict and shocks by type">' + chips + '</div>' + ckey +
      '<ul class="fsd-key"><li><i class="fsd-k-live"></i>live feed</li><li><i class="fsd-k-ctx"></i>context or headline</li><li><i class="fsd-k-n">3</i>merged</li></ul>' +
      '<div class="fsd-age" aria-label="Age fades a marker"><span style="opacity:1">7 d</span><span style="opacity:.85">30 d</span><span style="opacity:.6">90 d</span><span style="opacity:.45">older</span></div>' +
      (S.extrasFailed.length ? '<p class="fsd-src">Some layers unavailable (' + esc(S.extrasFailed.join(', ')) + '); they load again the next time this map opens.</p>' : '') +
      '<p class="fsd-src">Click a marker for each source, its date and a link.</p></details>';
    el.classList.add('open');
    el.querySelector('details').addEventListener('toggle', function () { S.legendOpen = this.open; });
  }

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-fsd-type],[data-fsd-open],[data-fsd-impact],[data-fsd-ew],[data-fsd-zoom]'); if (!t) return;
    var m = mapObj();
    if (t.hasAttribute('data-fsd-type')) {
      var ty = t.getAttribute('data-fsd-type'), st = window._mlState; if (!st) return;
      if (st.hidden.has(ty)) st.hidden.delete(ty); else st.hidden.add(ty);
      draw(); if (typeof renderMapLayers === 'function') renderMapLayers();
      var again = document.querySelector('#map-dist-legend [data-fsd-type="' + ty + '"]'); if (again) again.focus();
    } else if (t.hasAttribute('data-fsd-open')) { if (m) m.closePopup(); if (typeof openDisturbanceDetail === 'function') openDisturbanceDetail(t.getAttribute('data-fsd-open')); }
    else if (t.hasAttribute('data-fsd-impact')) {
      var id = t.getAttribute('data-fsd-impact'), e = S.events.filter(function (x) { return String(x.id).replace(/[^\w-]/g, '') === id; })[0];
      if (m) m.closePopup(); if (e && typeof showDisturbanceImpact === 'function') showDisturbanceImpact(e);
    } else if (t.hasAttribute('data-fsd-ew')) {
      if (m) m.closePopup();
      if (typeof showTab === 'function') showTab('warning');
      var rid = t.getAttribute('data-fsd-ew'), tries = 0, go = function () { var el = document.getElementById('ew-' + rid); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); else if (tries++ < 20) setTimeout(go, 150); }; setTimeout(go, 150);
    } else if (t.hasAttribute('data-fsd-zoom') && m) {
      var p = t.getAttribute('data-fsd-zoom').split(','); m.closePopup(); m.setView([+p[0], +p[1]], Math.min(m.getMaxZoom(), m.getZoom() + 2));
    }
  });

  /* ---------- API used by Globe.showDisturbances / clearDisturbances ---------- */
  function show(events) {
    var m = mapObj(); if (!m || typeof L === 'undefined') return false;
    if (!m.getPane('disturbances')) { m.createPane('disturbances'); m.getPane('disturbances').style.zIndex = 680; }
    /* Hover cards above the markers (pane 680), below popups (700). */
    if (!m.getPane('fsdTips')) { m.createPane('fsdTips'); m.getPane('fsdTips').style.zIndex = 690; m.getPane('fsdTips').style.pointerEvents = 'none'; }
    /* The full feed, not the type-filtered list: the legend chips filter here, so a type switched off can come back. */
    var full = (typeof disturbanceEvents !== 'undefined' && Array.isArray(disturbanceEvents) && disturbanceEvents.length) ? disturbanceEvents : (events || []);
    S.events = full.filter(function (e) { return typeof distOnLiveLayer === 'function' ? distOnLiveLayer(e) : !!e; }); S.events.forEach(function (e) { e._imp = null; });
    if (!S.group) S.group = L.layerGroup().addTo(m);
    if (!S.zoomHook) { S.zoomHook = true; m.on('zoomend', function () { if (S.group) draw(); }); }
    if (!S.extrasLoaded) loadExtras();
    draw();
    /* Country-level events wait for the map's centroids on first load: retry until every event is placed (max ~6 s). */
    if (S.lastPlaced < S.lastTotal && S.retry < 15) { S.retry++; clearTimeout(S.rt); S.rt = setTimeout(function () { if (S.group) draw(); }, 400); } else S.retry = 0;
    return true;
  }
  function clear() {
    var m = mapObj();
    if (S.group && m) { m.removeLayer(S.group); }
    if (S.outline && m) m.removeLayer(S.outline);
    S.group = null; S.outline = null; renderLegend([]); tell();
  }
  /* js/fs-news-map.js leaves conflict pins out while this layer shows them. */
  function tell() { var on = !!(S.group && S.lastPlaced); if (on !== !!S.told) { S.told = on; document.dispatchEvent(new CustomEvent('fsdist:change')); } }
  function extraCounts() { var c = {}; S.extras.forEach(function (e) { c[e.type] = (c[e.type] || 0) + 1; }); return c; }
  window.FSDistMap = { show: show, clear: clear, importance: importance, extraCounts: extraCounts, preload: loadExtras, get count() { return S.group ? S.lastPlaced || 0 : 0; } };
})();
