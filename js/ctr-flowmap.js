/* Country snapshot and trade bands. FSTrade owns coverage; FSCrop owns levels.
   2026-12-21 (r9): the snapshot is a fixed-frame country map with short labels for flagged growing regions (the crop rows beside it come from
   js/ctr-report.js); the flow block is js/ctr-flows.js (r10). */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[–—]/g, '-').replace(/[&<>"']/g, function (x) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]; }); };
  var STAPLES = ['wheat', 'maize', 'rice', 'sorghum', 'millet', 'barley', 'soybeans'];
  var colours = { alert: '#d0402f', warning: '#e8703a', monitor: '#eb9540', watch: '#e8c25a', none: '#8a887e' };
  var WORDS = { alert: 'Alert', warning: 'Warning', monitor: 'Raised risk', watch: 'Early sign', none: 'No flag' };
  /* Source jargon in place names ("Zambezia (main rice province)") is dropped everywhere in the report. */
  function clean(s) {
    return String(s == null ? '' : s).replace(/\s*\([^)]*(?:MIRCA\d*|crop signals|(?:main|second|further)\b[^)]*province)[^)]*\)/gi, '').replace(/\s{2,}/g, ' ').trim();
  }
  var dt = function (s) { return !s ? 'date unavailable' : (typeof _cnDate === 'function' ? _cnDate(s) : String(s)); };
  function cap(s) { s = String(s == null ? '' : s); return s.charAt(0).toUpperCase() + s.slice(1); }
  function trunc(s, n) { s = String(s); return s.length > n ? s.slice(0, n - 1).replace(/\s+$/, '') + '…' : s; }
  function chokes(c) {
    var L = typeof LIVE !== 'undefined' ? LIVE : {}, data = L.chokepoint_flows || {}, out = [];
    Object.keys(data.chokepoints || {}).forEach(function (k) {
      var cp = data.chokepoints[k], place = (L.chokepoints || []).find(function (p) { return p.id === k; });
      (cp.exposed || []).forEach(function (e) {
        /* A cited share for a whole country (Chatham House: 74% of Japan's wheat through Panama) does not follow from the suppliers drawn
           beside it (41% from the United States), so only shares computed from the same trade records are used. */
        if (e.iso !== c.iso || !(e.share_of_imports_pct >= 10) || e.basis === 'food_role_cited') return;
        var r = window.FSTrade && FSTrade.ready(c.iso) ? FSTrade.row(c, e.commodity, 'import') : null;
        out.push({ id: k, name: place && place.name ? place.name.replace(/\s*\(.*\)/, '') : k.replace(/_/g, ' '),
          coord: place && Number.isFinite(place.lng) && Number.isFinite(place.lat) ? [place.lng, place.lat] : null,
          commodity: e.commodity, share: e.share_of_imports_pct, canState: !!(r && r.canState),
          staple: STAPLES.indexOf(e.commodity) >= 0, noalt: cp.no_alternative, year: e.share_year || null,
          loaders: (/\(([A-Z]{3}(?:, [A-Z]{3})*)\)/.exec(e.share_source || '') || ['', ''])[1].split(', ').filter(Boolean) });
      });
    });
    return out.sort(function (a, b) { return b.share - a.share; });
  }

  /* Chokepoints on one route (Black Sea ports, then the Turkish Straits) carry the same share of the same commodity: one route, one name. */
  function routes(c) {
    var G = [];
    CtrFlowMap.chokes(c).filter(function (x) { return x.canState; }).forEach(function (x) {
      var g = G.find(function (y) { return y.commodity === x.commodity && Math.round(y.share) === Math.round(x.share); });
      if (g) { g.names.push(x.name); g.noalt = g.noalt && x.noalt; } else G.push({ commodity: x.commodity, share: x.share, staple: x.staple, names: [x.name], noalt: x.noalt, year: x.year, loaders: x.loaders || [] });
    });
    G.forEach(function (g) { g.name = 'the ' + g.names.sort().reverse().join(' and '); });
    return G;
  }

  function regionRows(c) {
    var seen = {}, out = [];
    if (!window.FSCrop) return out;
    FSCrop.country(c.iso).forEach(function (x) { (x.regions || []).forEach(function (id) {
      var r = FSCrop.region(id); if (r && !seen[id]) { seen[id] = true; out.push(r); }
    }); });
    return out;
  }
  var geo = null, pending = null, cropData = null, active = null, failedAt = 0;
  /* One failed fetch must not kill the map until reload: the pending flag and the shared geometry promise are cleared,
     and a retry waits 30 s so a dead network does not loop through fill(). */
  function loadSnapshot(c) {
    active = c;
    if (pending || typeof fetch !== 'function' || (failedAt && Date.now() - failedAt < 30000)) return;
    var land = typeof window.fsLand === 'function' ? fsLand() : [];
    var gp = land.length ? Promise.resolve({ features: land }) : (window._geoPromise || (window._geoPromise = fetch('data/geo/ne_50m_admin_0_countries.geojson').then(function (r) { if (!r.ok) throw Error('geometry HTTP ' + r.status); return r.json(); })));
    var cp = window.FSCrop && FSCrop.load ? FSCrop.load() : Promise.resolve(null);
    var bad = false;
    pending = Promise.all([
      gp.catch(function (e) { bad = true; window._geoPromise = null; console.warn('[FoodShield] country outline failed to load', e); return null; }),
      cp.catch(function (e) { console.warn('[FoodShield] crop signals failed to load for the snapshot', e); return null; })
    ]).then(function (x) {
      geo = x[0] && x[0].features; cropData = x[1];
      if (bad || !geo) { failedAt = Date.now(); pending = null; }
      if (active && window.CtrReport) CtrReport.fill(active);
    });
  }
  /* "Food prices 17.5% lower than a year ago, after inflation (easing)": says which way it is going, not just a signed number (r8). */
  function priceNote(m) {
    if (!m || !Number.isFinite(m.real_change_pct)) return '';
    var v = m.real_change_pct, what = v === 0 ? 'unchanged on a year ago, after inflation' : esc(Math.abs(v)) + '% ' + (v > 0 ? 'higher' : 'lower') + ' than a year ago, after inflation (' + (v > 0 ? 'rising' : 'easing') + ')';
    return '<p class="ctr-note">Food prices ' + what + ' (' + esc(m.source) + ', as of ' + esc(dt(m.as_of)) + ').</p>';
  }
  var flagged = function (r) { return r.level === 'alert' || r.level === 'warning' || r.level === 'monitor' || r.level === 'watch'; };
  var LV = { none: 0, no_data: 0, watch: 1, monitor: 2, warning: 3, alert: 4 };
  /* A region's place without a repeat of its crop ("Para cassava" for cassava reads "Para"). */
  function place(r) {
    var a = clean(r && r.area), k = String(r && (r.crop_label || r.crop) || '').toLowerCase();
    return k && a.toLowerCase().slice(-k.length - 1) === ' ' + k ? a.slice(0, -k.length - 1) : a;
  }
  /* Short place for a map label: "Manica and Sofala" reads "Manica-Sofala"; bracketed detail is dropped. */
  function shortPlace(r) { return place(r).replace(/\s*\([^)]*\)/g, '').replace(/\s+and\s+/g, '-'); }
  function cropAsOf(rows) {
    var d = rows.map(function (r) { return r.as_of; }).filter(Boolean).sort().pop();
    return d || (cropData && cropData.as_of_date) || (window.FSCrop && FSCrop.meta && (FSCrop.meta() || {}).generated_at) || '';
  }
  /* The country map: a fixed frame the country is fitted into. 2026-12-24: every growing region is one fixed-size mark, the same as on the world
     map (FSWarnMap.icon: triangle Alert, orange disc Warning, yellow dot Early sign, small grey dot no flag); no boxes. Flagged regions are named in one
     column to the right, joined by lines that never cross. */
  /* A frame around the regions as four corner points, or null when they already span most of the country. */
  function zoomTo(rows, fit, shape) {
    var w = 180, s = 90, e = -180, n = -90, g = d3.geoBounds(fit);
    rows.forEach(function (r) { w = Math.min(w, r.lon - 1); s = Math.min(s, r.lat - 1); e = Math.max(e, r.lon + 1); n = Math.max(n, r.lat + 1); });
    if (!rows.length || g[0][0] > g[1][0]) return null;
    var up = Math.max(0.6, (5 - (n - s)) / 2), side = Math.max(0.6, (7 - (e - w)) / 2);   // never closer than 7 by 5 degrees: a region is 2 degrees wide
    w -= side; e += side; s -= up; n += up;
    var size = function (dx, dy) { return Math.max(dx * Math.cos((s + n) / 2 * Math.PI / 180) / shape, dy); };   // degrees that must fit the frame, which is `shape` times as wide as high
    return size(g[1][0] - g[0][0], g[1][1] - g[0][1]) >= 1.5 * size(e - w, n - s) ? { type: 'MultiPoint', coordinates: [[w, s], [w, n], [e, n], [e, s]] } : null;
  }
  /* Do the lines from a and b to their labels cross? A label is at (x, y). */
  function cross(a, b, x) {
    var o = function (p, q, r) { return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); }, A = [x, a.y], B = [x, b.y];
    return o(a.xy, A, b.xy) * o(a.xy, A, B) < 0 && o(b.xy, B, a.xy) * o(b.xy, B, A) < 0;
  }
  /* Places the labels in one column at x, stepped by `step`, centred on their regions inside 0..H. Labels swap places until no two lines cross.
     One heading per level where the levels can stand in blocks without a crossing; otherwise the order is free and each label carries its own mark.
     Returns { labels, heads: [{ lv, y }] }; every label gets y, the height of its line's end. */
  function leaders(L, x, H, step, heads) {
    var put = function (seq) {
      var h = seq.length * step, mid = L.reduce(function (t, l) { return t + l.xy[1]; }, 0) / (L.length || 1), y = Math.max(4, Math.min(H - 4 - h, mid - h / 2)) + step / 2;
      seq.forEach(function (o, i) { o.y = y + i * step; }); return seq;
    };
    var untangle = function (G) {   // every swap shortens the lines, so this ends
      for (var go = true, k = 0; go && k < 500; k++) { go = false; for (var i = 0; i < G.length; i++) for (var j = i + 1; j < G.length; j++) if (cross(G[i], G[j], x)) { var t = G[i].y; G[i].y = G[j].y; G[j].y = t; go = true; } }
    };
    var tangled = function () { return L.some(function (a, i) { return L.some(function (b, j) { return j > i && cross(a, b, x); }); }); };
    var up = function (a, b) { return a.xy[1] - b.xy[1]; }, lv = ['alert', 'warning', 'monitor', 'watch'].filter(function (k) { return L.some(function (l) { return l.r.level === k; }); });
    var orders = !heads ? [] : lv.length !== 3 ? [lv, lv.slice().reverse()] : [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]].map(function (o) { return o.map(function (i) { return lv[i]; }); });
    for (var q = 0; q < orders.length; q++) {
      var hs = [], seq = [], by = orders[q].map(function (k) { var g = L.filter(function (l) { return l.r.level === k; }).sort(up), hd = { lv: k }; hs.push(hd); seq.push(hd); seq = seq.concat(g); return g; });
      put(seq); by.forEach(untangle);
      if (!tangled()) return { labels: L, heads: hs };
    }
    put(L.slice().sort(up)); untangle(L);
    return { labels: L, heads: [] };
  }
  /* A line that runs through another flagged mark reads as that mark's line: the column moves up or down, as little as possible, to the place
     with the fewest such hits. */
  function clear(L, marks, x, H, step) {
    if (L.length < 2) return;
    var ys = L.map(function (l) { return l.y; }), lo = 4 + step / 2 - Math.min.apply(null, ys), hi = H - 4 - step / 2 - Math.max.apply(null, ys), best = null;
    var hits = function (d) {
      var n = 0;
      L.forEach(function (l) { marks.forEach(function (m) {
        if (m.r === l.r || !flagged(m.r) || m.xy[0] <= l.xy[0] + 2) return;
        var t = (m.xy[0] - l.xy[0]) / (x - l.xy[0]); if (t < 1 && Math.abs(l.xy[1] + t * (l.y + d - l.xy[1]) - m.xy[1]) < 11) n++;
      }); });
      L.forEach(function (a, i) { L.forEach(function (b, j) { if (j > i && cross({ xy: a.xy, y: a.y + d }, { xy: b.xy, y: b.y + d }, x)) n += 3; }); });
      return n;
    };
    for (var d = Math.ceil(lo); d <= hi; d += 3) { var v = hits(d) + Math.abs(d) / 1000; if (!best || v < best.v) best = { v: v, d: d }; }
    if (best && best.v < hits(0)) L.forEach(function (l) { l.y += best.d; });
  }
  /* The whole country, small, with the frame of the zoomed map on it. */
  function locator(land, view, H) {
    var p = d3.geoMercator().rotate([-d3.geoCentroid(land)[0], 0]).fitExtent([[14, H - 104], [124, H - 14]], land), k = view.coordinates.map(function (x) { var q = p(x); return [Math.max(8, Math.min(130, q[0])), Math.max(H - 110, Math.min(H - 8, q[1]))]; });
    return '<g class="cf-loc" aria-hidden="true"><rect x="6" y="' + (H - 112) + '" width="126" height="106" fill="#0b0b0d" stroke="#3a3f44"/><path d="' + (d3.geoPath(p)(land) || '') + '" fill="#30363a"/><rect x="' + k[0][0].toFixed(1) + '" y="' + k[1][1].toFixed(1) + '" width="' + (k[2][0] - k[0][0]).toFixed(1) + '" height="' + (k[0][1] - k[1][1]).toFixed(1) + '" fill="none" stroke="#eceae3" stroke-width="1.5"/></g>';
  }
  function snapshot(c, M, o) {
    var bare = !!(o && o.bare);   /* beside the table of flagged crops the map needs no names: the table has them */
    loadSnapshot(c);
    var rows = regionRows(c), date = cropAsOf(rows);
    if (!rows.length && (!M.loaded || !window.FSCrop || (FSCrop.meta && !FSCrop.meta()))) return '<p class="ctr-note">Crop region feed unavailable.</p>';
    var land = geo || (typeof window.fsLand === 'function' ? fsLand() : []);
    var feature = land.find(function (f) { var p = f.properties || {}; return [p.ISO_A3, p.ISO_A3_EH, p.ADM0_A3, p.iso_a3].indexOf(c.iso) >= 0 || p.ADMIN === c.name || p.name === c.name; });
    if (!feature || !window.d3) return '<p class="ctr-note">' + (!geo && pending ? 'The map is loading.' : 'Country outline unavailable.') + '</p>';
    var narrow = typeof window.innerWidth === 'number' && window.innerWidth <= 719;
    var fit = feature, centre = d3.geoCentroid(feature), note = '';
    // Fit the largest polygon for the US: Alaska must not shrink the contiguous states.
    if (c.iso === 'USA' && feature.geometry.type === 'MultiPolygon') {
      var polys = feature.geometry.coordinates.map(function (p) { return { type: 'Polygon', coordinates: p }; });
      fit = polys.sort(function (a, b) { return d3.geoArea(b) - d3.geoArea(a); })[0]; centre = d3.geoCentroid(fit);
      note = ' Main landmass shown.';
    }
    /* A country with distant islands (the Netherlands and its Caribbean parts) is fitted to its main landmass: polygons under 3% of its area are left out of the fit. */
    if (feature.geometry.type === 'MultiPolygon' && c.iso !== 'USA') {
      var ps = feature.geometry.coordinates.map(function (p) { return { type: 'Polygon', coordinates: p }; }), ar = ps.map(function (p) { return d3.geoArea(p); });
      var tot = ar.reduce(function (a, b) { return a + b; }, 0), keep = ps.filter(function (p, i) { return ar[i] >= tot * 0.03; });
      if (keep.length && keep.length < ps.length) { fit = { type: 'MultiPolygon', coordinates: keep.map(function (p) { return p.coordinates; }) }; centre = d3.geoCentroid(fit); note = ' Main landmass shown.'; }
    }
    /* Drawn at the width it is shown at, so a label keeps its size on a small laptop. From 1100 px the map stands beside the trade block
       and takes half the page (25 Dec 2026): the frame then has the shape of a country, not of a banner full of empty land. */
    var full = Math.max(300, Math.min(1280, ((document.getElementById && document.getElementById('country-body') || {}).clientWidth || 1232))), half = !narrow && full >= 1000;
    var W = narrow ? Math.min(460, full) : bare ? Math.round(full * 0.34) : half ? Math.round((full - 40) / 2) : full, H = narrow ? 250 : bare ? 280 : 344, step = narrow ? 40 : 35, gapW = narrow ? 14 : 30, chars = narrow ? 22 : 43;
    var located = rows.filter(function (r) { return Number.isFinite(r.lon) && Number.isFinite(r.lat); }), nFlag = located.filter(flagged).length;
    /* Flagged regions more than 16 degrees apart (Texas and Florida): the frame then takes every tracked region, or it would cut the country in two. */
    var aim = located.filter(function (r) { return !nFlag || flagged(r); }), lons = aim.map(function (r) { return r.lon; }), wide = nFlag && Math.max.apply(null, lons) - Math.min.apply(null, lons) > 16; if (wide) aim = located;
    var focus = zoomTo(aim, fit, (W - (nFlag && !bare ? (narrow ? 160 : 270) : 28)) / (H - 28));
    if (focus) { fit = focus; centre = d3.geoCentroid(focus); }
    var worst = function (a, b) { return (LV[b.r.level] || 0) - (LV[a.r.level] || 0) || (b.r.share_of_national || 0) - (a.r.share_of_national || 0); };
    /* One label per place and level: "Sugar beet and barley, Beheira". Places too close to tell apart share one. */
    var at = {}, labels = located.filter(flagged).map(function (r) { return { r: r, nm: cap(clean(r.crop_label || r.crop)), area: shortPlace(r), also: 0 }; }).sort(worst).filter(function (l) {
      var k = l.r.level + '|' + l.area.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), o = at[k]; if (!o) { at[k] = l; l.rs = [l.r]; return true; }
      o.rs.push(l.r);
      if (o.nm.toLowerCase().split(/, | and /).indexOf(l.nm.toLowerCase()) < 0) { o.nm += ', ' + CtrFlowMap.lower(l.nm); o.also++; } return false;
    });
    /* Too many for the frame: the highest levels keep their name, the rest are in the list under the map. */
    if (bare) labels = [];
    var maxLab = Math.floor((H - 8) / step), hidden = Math.max(0, labels.length - maxLab); labels = labels.slice(0, maxLab);
    labels.forEach(function (l) { l.nm = l.nm.replace(/, ([^,]*)$/, ' and $1'); l.t = [trunc((narrow && l.also ? cap(l.nm.split(/, | and /)[0]) + ' +' + l.also : l.nm) + ', ' + l.area, chars), trunc(outlook(l.rs, narrow), chars)]; });
    var labelW = labels.length ? (narrow ? 6 : 6.3) * Math.max.apply(null, labels.map(function (l) { return Math.max(l.t[0].length, (l.t[1] || '').length); })) + 24 : 0, side = labels.length ? gapW + labelW : 0;
    /* The regions and their names are centred together: the map first gets the room that is left, then the pair moves to the middle. */
    var projection = d3.geoMercator().rotate([-centre[0], 0]).fitExtent([[14, 14], [W - 14 - side, H - 14]], fit), path = d3.geoPath(projection), pb = path.bounds(fit);
    var tr = projection.translate(), dx = (W - (pb[1][0] - pb[0][0]) - side) / 2 - pb[0][0]; projection.translate([tr[0] + dx, tr[1]]);
    var xl = pb[1][0] + dx + gapW;
    projection.clipExtent([[-2, -2], [W + 2, H + 2]]);
    path = d3.geoPath(projection);
    var visual = '<svg class="cf-snapshot" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="' + esc(c.name + ' growing regions by level') + '"><title>' + esc(c.name) + ' growing regions</title>';
    /* Neighbouring land fades out toward the edges of the frame (a blurred mask), so it never ends in a hard cut; the country itself stays crisp. */
    visual += '<defs><filter id="cf-fadeblur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14"/></filter><mask id="cf-fade" maskUnits="userSpaceOnUse" x="0" y="0" width="' + W + '" height="' + H + '"><rect x="16" y="16" width="' + (W - 32) + '" height="' + (H - 32) + '" fill="#fff" filter="url(#cf-fadeblur)"/></mask></defs><g mask="url(#cf-fade)">';
    land.forEach(function (f) {
      if (f === feature) return;
      var b0 = path.bounds(f); if (!(b0[1][0] > 0 && b0[0][0] < W && b0[1][1] > 0 && b0[0][1] < H)) return;
      visual += '<path d="' + (path(f) || '') + '" fill="#171b1e" stroke="#697078" stroke-opacity=".25"/>';
    });
    visual += (focus ? '' : '</g>') + '<path d="' + (path(feature) || '') + '" fill="#30363a" stroke="#697078"/>' + (focus ? '</g>' : '');
    var link = function (r, body) { return '<a href="' + esc(CtrReport.regionHref(r.id)) + '" data-satgo="' + esc(r.id) + '"><title>' + esc(cap(clean(r.crop_label || r.crop)) + ', ' + place(r) + ': ' + (WORDS[r.level] || r.level).toLowerCase() + ', as of ' + dt(r.as_of)) + '</title>' + body + '</a>'; };
    var mark = function (lv, x, y, k) {
      var px = ({ alert: 19, warning: 17, monitor: 17, watch: 18 }[lv] || 13) * (k || (narrow ? 0.85 : 1));
      return window.FSWarnMap ? FSWarnMap.icon(lv, px).replace('<svg ', '<svg x="' + (x - px / 2).toFixed(1) + '" y="' + (y - px / 2).toFixed(1) + '" ') : '<circle cx="' + x + '" cy="' + y + '" r="4" fill="' + (colours[lv] || colours.none) + '"/>';
    };
    labels.forEach(function (l) { l.xy = projection([l.r.lon, l.r.lat]); });
    leaders(labels, xl, H, step, false); clear(labels, located.map(function (r) { return { xy: projection([r.lon, r.lat]), r: r }; }), xl, H, step);
    labels.forEach(function (l) { visual += '<path class="cf-lead" d="M' + l.xy[0].toFixed(1) + ' ' + l.xy[1].toFixed(1) + 'L' + xl.toFixed(1) + ' ' + l.y.toFixed(1) + '"/>'; });
    /* The lowest level first, so an Alert is never under another mark. */
    located.slice().sort(function (a, b) { return (LV[a.level] || 0) - (LV[b.level] || 0) || (a.share_of_national || 0) - (b.share_of_national || 0); }).forEach(function (r) {
      var xy = projection([r.lon, r.lat]); if (xy && xy[0] >= 0 && xy[0] <= W && xy[1] >= 0 && xy[1] <= H) visual += link(r, mark(r.level, xy[0], xy[1]));
    });
    /* Two lines per place: what and where, then what it means for the harvest. */
    labels.forEach(function (l) {
      visual += link(l.r, mark(l.r.level, xl + 10, l.y, 0.8) + l.t.map(function (t, k) { return '<text x="' + (xl + 22).toFixed(1) + '" y="' + (l.y + 4 + k * 15).toFixed(1) + '"' + (k ? ' class="is-p"' : '') + '>' + esc(t) + '</text>'; }).join(''));
    });
    if (focus && !narrow) visual += locator(feature, focus, H);
    visual += '</svg>';
    var key = ['alert', 'warning', 'monitor', 'watch', 'none'].filter(function (k) { return located.some(function (r) { return r.level === k; }); }).map(function (k) { return '<span>' + (window.FSWarnMap ? FSWarnMap.icon(k, 13) : '') + (k === 'none' ? 'Tracked, no flag' : WORDS[k]) + '</span>'; }).join('');
    return '<figure class="cf-figure cf-mapfig">' + visual + '<figcaption>' + key + '<span>' + esc(rows.length + ' growing region' + (rows.length === 1 ? '' : 's') + ', ' + dt(date) + '.' + (focus ? ' Zoomed in on the ' + (nFlag && !wide ? 'flagged' : 'tracked') + ' regions.' : note) + (hidden ? ' ' + hidden + ' more flagged places are marked without a name.' : '')) + '</span></figcaption></figure>';
  }
  /* The second line of a label: the tested chance of a poor harvest beside its usual value, else the part of the national crop area and the harvest time. */
  function outlook(rs, brief) {
    var r = rs[0], c = r.chance, pw = function (p) { return p <= 0 ? 'under 5%' : p >= 100 ? 'over 95%' : p + '%'; };
    if (rs.length === 1 && c && c.tested && c.pct != null) return brief ? cap(pw(c.pct)) + ' poor harvest risk' : cap(pw(c.pct)) + ' chance of poor harvest' + (c.usual_pct == null ? '' : c.usual_basis === 'crop' ? ', crop usual ' + pw(c.usual_pct) : ', usual ' + pw(c.usual_pct));
    var sh = rs.map(function (x) { return x.share_of_national; }).filter(function (v) { return v >= 1; }).map(Math.round), a = !sh.length ? '' : rs.length === 1 ? sh[0] + '% of crop area' : sh.length === rs.length ? sh.map(function (v) { return v + '%'; }).join(', ').replace(/, ([^,]*)$/, ' and $1') + ' of crop area' : '';
    var h = rs.length > 1 || brief && a ? '' : !r.next_harvest ? 'harvested all year' : r.stage === 'harvest' || r.harvest_in_months === 0 ? 'harvest now' : 'harvest ' + r.next_harvest;
    return cap([a, h].filter(Boolean).join(', '));
  }
  function market(iso) { return cropData && cropData.market ? cropData.market[iso] || null : null; }
  /* The trade flow block (diagram, bands, flowSource, tradedKeys, allTable) lives in js/ctr-flows.js, which attaches to this object. */
  window.CtrFlowMap = { priceNote: priceNote, snapshot: snapshot, market: market, shortPlace: shortPlace, place: place, colours: colours, words: WORDS, regionRows: regionRows, leaders: leaders, chokes: chokes, routes: routes, staples: STAPLES, clean: clean, cap: cap, lower: function (s) { return s.charAt(0).toLowerCase() + s.slice(1); } };
})();
