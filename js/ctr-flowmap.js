/* Country snapshot and trade bands. FSTrade owns coverage; FSCrop owns levels.
   2026-12-21 (r9): the snapshot is a fixed-frame country map with short labels for flagged growing regions (the crop rows beside it come from
   js/ctr-report.js); the flow block is js/ctr-flows.js (r10). */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[–—]/g, '-').replace(/[&<>"']/g, function (x) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]; }); };
  var STAPLES = ['wheat', 'maize', 'rice', 'sorghum', 'millet', 'barley', 'soybeans'];
  var colours = { alert: '#d0402f', warning: '#e8703a', watch: '#e8c25a', none: '#8a887e' };
  var WORDS = { alert: 'Alert', warning: 'Warning', watch: 'Watch', none: 'No flag' };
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
        if (e.iso !== c.iso || !(e.share_of_imports_pct >= 10)) return;
        var r = window.FSTrade && FSTrade.ready(c.iso) ? FSTrade.row(c, e.commodity, 'import') : null;
        out.push({ id: k, name: place && place.name ? place.name.replace(/\s*\(.*\)/, '') : k.replace(/_/g, ' '),
          coord: place && Number.isFinite(place.lng) && Number.isFinite(place.lat) ? [place.lng, place.lat] : null,
          commodity: e.commodity, share: e.share_of_imports_pct, canState: !!(r && r.canState),
          staple: STAPLES.indexOf(e.commodity) >= 0, noalt: cp.no_alternative });
      });
    });
    return out.sort(function (a, b) { return b.share - a.share; });
  }

  function regionRows(c) {
    var seen = {}, out = [];
    if (!window.FSCrop) return out;
    FSCrop.country(c.iso).forEach(function (x) { (x.regions || []).forEach(function (id) {
      var r = FSCrop.region(id); if (r && !seen[id]) { seen[id] = true; out.push(r); }
    }); });
    return out;
  }
  function cropBox(r, M) {
    var ew = (M.ewRows || []).find(function (x) { return x.id === r.id; });
    var b = r.bbox || (r.geo && r.geo.bbox) || (ew && ew.geo && ew.geo.bbox);
    var f = r.box || (((((M.F || {}).sf || {}).data || {}).regions || {})[r.id] || {}).box;
    if (!b && f) b = [f.w, f.s, f.e, f.n];
    return Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) && b[0] < b[2] && b[1] < b[3] ? b : null;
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
  var flagged = function (r) { return r.level === 'alert' || r.level === 'warning' || r.level === 'watch'; };
  var LV = { none: 0, no_data: 0, watch: 1, warning: 2, alert: 3 };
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
  /* The country map (r9, 21 Dec 2026): a fixed frame (680 x 420 on desktop, 360 x 280 on a phone) that the country is fitted into, so it never
     overflows. Boxes are filled by level, unflagged boxes are grey outlines. Flagged boxes get a short label in one column to the right of the
     country, inside the frame, with a leader line. The crop rows sit beside the map (js/ctr-report.js), so the labels stay short. */
  /* The box around the crop regions as four corner points, or null when they already span most of the country. */
  function zoomTo(rows, fit, M) {
    var w = 180, s = 90, e = -180, n = -90, g = d3.geoBounds(fit);
    rows.forEach(function (r) { var b = cropBox(r, M) || [r.lon - 1, r.lat - 1, r.lon + 1, r.lat + 1]; w = Math.min(w, b[0]); s = Math.min(s, b[1]); e = Math.max(e, b[2]); n = Math.max(n, b[3]); });
    if (!rows.length || g[0][0] > g[1][0]) return null;
    var up = Math.max(0.6, (5 - (n - s)) / 2), side = Math.max(0.6, (7 - (e - w)) / 2);   // never closer than 7 by 5 degrees: a region is 2 degrees wide
    w -= side; e += side; s -= up; n += up;
    var size = function (dx, dy) { return Math.max(dx * Math.cos((s + n) / 2 * Math.PI / 180) / 1.9, dy); };   // degrees that must fit the frame, which is 1.9 times as wide as high
    return size(g[1][0] - g[0][0], g[1][1] - g[0][1]) >= 1.5 * size(e - w, n - s) ? { type: 'MultiPoint', coordinates: [[w, s], [w, n], [e, n], [e, s]] } : null;
  }
  /* The whole country, small, with the frame of the zoomed map on it. */
  function locator(land, view, H) {
    var p = d3.geoMercator().rotate([-d3.geoCentroid(land)[0], 0]).fitExtent([[14, H - 104], [124, H - 14]], land), k = view.coordinates.map(function (x) { var q = p(x); return [Math.max(8, Math.min(130, q[0])), Math.max(H - 110, Math.min(H - 8, q[1]))]; });
    return '<g class="cf-loc" aria-hidden="true"><rect x="6" y="' + (H - 112) + '" width="126" height="106" fill="#0b0b0d" stroke="#3a3f44"/><path d="' + (d3.geoPath(p)(land) || '') + '" fill="#30363a"/><rect x="' + k[0][0].toFixed(1) + '" y="' + k[1][1].toFixed(1) + '" width="' + (k[2][0] - k[0][0]).toFixed(1) + '" height="' + (k[0][1] - k[1][1]).toFixed(1) + '" fill="none" stroke="#eceae3" stroke-width="1.5"/></g>';
  }
  function snapshot(c, M) {
    loadSnapshot(c);
    var rows = regionRows(c), date = cropAsOf(rows);
    if (!rows.length && (!M.loaded || !window.FSCrop || (FSCrop.meta && !FSCrop.meta()))) return '<p class="ctr-note">Crop region feed unavailable.</p>';
    var land = geo || (typeof window.fsLand === 'function' ? fsLand() : []);
    var feature = land.find(function (f) { var p = f.properties || {}; return [p.ISO_A3, p.ISO_A3_EH, p.ADM0_A3, p.iso_a3].indexOf(c.iso) >= 0 || p.ADMIN === c.name || p.name === c.name; });
    if (!feature || !window.d3) return '<p class="ctr-note">Country outline unavailable.</p>';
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
    /* Drawn at the width it is shown at, so a label keeps its 11 px on a small laptop. */
    var W = narrow ? 330 : Math.max(720, Math.min(1100, Math.round(((document.querySelector && document.querySelector('#ctry-panel, #tab-country') || {}).clientWidth || 1148) - 48))), H = narrow ? 270 : Math.round(W * 0.36), LH = 14, nLines = narrow ? 3 : 2, blockH = nLines * LH + 2, labelW = narrow ? 112 : 290, gapW = narrow ? 18 : 60;
    var located = rows.filter(function (r) { return cropBox(r, M) || (Number.isFinite(r.lon) && Number.isFinite(r.lat)); });
    var nFlag = located.filter(flagged).length, maxLab = Math.max(1, Math.floor((H - 8) / (blockH + 6)));
    var right = nFlag ? W - labelW - gapW : W - 16;
    /* 2026-12-24: crops in one corner (the Nile delta, Algeria's north) fill the frame instead of a wide empty country; a small outline of the
       whole country shows where the frame is. Fitted to the flagged regions, or to all of them when none is flagged. */
    var focus = zoomTo(located.filter(function (r) { return !nFlag || flagged(r); }), fit, M);
    if (focus) { fit = focus; centre = d3.geoCentroid(focus); }
    var projection = d3.geoMercator().rotate([-centre[0], 0]).fitExtent([[16, 16], [right, H - 16]], fit);
    var path = d3.geoPath(projection), pb = path.bounds(fit);
    var xl = nFlag ? Math.min(Math.ceil(pb[1][0]) + gapW, W - labelW) : W;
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
    var labels = [];
    /* Boxes overlap: draw the lowest level first and the higher level, then the larger share of the national crop, on top. */
    rows.slice().sort(function (a, b) { return (LV[a.level] || 0) - (LV[b.level] || 0) || (a.share_of_national || 0) - (b.share_of_national || 0); }).forEach(function (r) {
      var b = cropBox(r, M), col = colours[r.level] || colours.none, fl = flagged(r), mark = '';
      var xy = Number.isFinite(r.lon) && Number.isFinite(r.lat) ? projection([r.lon, r.lat]) : b ? projection([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]) : null;
      if (b) {
        var box = { type: 'Polygon', coordinates: [[[b[0], b[1]], [b[0], b[3]], [b[2], b[3]], [b[2], b[1]], [b[0], b[1]]]] };
        mark = '<path class="cf-region-box" d="' + (path(box) || '') + '"';
      } else if (xy) mark = '<circle class="cf-region-dot" cx="' + xy[0] + '" cy="' + xy[1] + '" r="3"';
      if (!mark) return;
      var area = place(r), nm = cap(clean(r.crop_label || r.crop));
      visual += '<a href="' + esc(CtrReport.regionHref(r.id)) + '" data-satgo="' + esc(r.id) + '"><title>' + esc(nm + ', ' + area + ': ' + (WORDS[r.level] || r.level).toLowerCase() + ', as of ' + dt(r.as_of)) + '</title>' + mark + ' pointer-events="all" fill="' + (fl ? col : 'none') + '" fill-opacity="' + (fl ? focus ? '.16' : '.28' : '0') + '" stroke="' + col + '" stroke-opacity="' + (fl ? '.75' : '.4') + '" stroke-width="1"/></a>';
      if (fl && xy && Number.isFinite(xy[0]) && Number.isFinite(xy[1])) labels.push({ r: r, xy: xy, col: col, nm: nm, area: shortPlace(r) });
    });
    /* One place with several flagged crops is one label: "Sugar beet and barley, Beheira". */
    var at = {};
    labels = labels.sort(function (a, b) { return (LV[b.r.level] || 0) - (LV[a.r.level] || 0) || (b.r.share_of_national || 0) - (a.r.share_of_national || 0); }).filter(function (l) {
      var k = l.area + '|' + Math.round(l.xy[0] / 14) + '|' + Math.round(l.xy[1] / 14), o = at[k];
      if (!o) { at[k] = l; l.also = []; return true; }
      o.also.push(l); return false;
    });
    labels.forEach(function (l) {
      var L = [l].concat(l.also), same = L.every(function (x) { return x.r.level === l.r.level; }), w = function (x) { return WORDS[x.r.level] || x.r.level; };
      l.lv = same ? w(l) : narrow ? 'Highest: ' + w(l) : L.map(function (x, i) { return (i ? CtrFlowMap.lower(x.nm) : x.nm) + ' ' + w(x); }).join(', ');
      l.nm = L.map(function (x, i) { return i ? CtrFlowMap.lower(x.nm) : x.nm; }).join(', ').replace(/, ([^,]*)$/, ' and $1');
    });
    /* Too many flagged regions for the frame: keep the highest levels, the rest are in the crop list beside the map. */
    var hidden = 0;
    if (labels.length > maxLab) {
      labels.sort(function (a, b) { return (LV[b.r.level] || 0) - (LV[a.r.level] || 0) || (b.r.share_of_national || 0) - (a.r.share_of_national || 0); });
      hidden = labels.length - maxLab; labels = labels.slice(0, maxLab);
    }
    /* Stack the labels in one column, in the order of their regions from the top, with a minimum gap between blocks. */
    labels.sort(function (a, b) { return a.xy[1] - b.xy[1]; });
    labels.forEach(function (l) { l.y = l.xy[1] - blockH / 2; });
    labels.forEach(function (l, i) { if (i) l.y = Math.max(l.y, labels[i - 1].y + blockH + 6); });
    if (labels.length) {
      var over = labels[labels.length - 1].y + blockH - (H - 4);
      if (over > 0) labels[labels.length - 1].y -= over;
      for (var i = labels.length - 2; i >= 0; i--) labels[i].y = Math.min(labels[i].y, labels[i + 1].y - blockH - 6);
      labels.forEach(function (l) { l.y = Math.max(4, l.y); });
    }
    labels.forEach(function (l) {
      var cy = l.y + LH / 2 + 1, lines = narrow ? [l.also.length ? trunc(cap(clean(l.r.crop_label || l.r.crop)), 14) + ' +' + l.also.length : trunc(l.nm, 18), trunc(l.area, 18)] : [trunc(l.nm + ', ' + l.area, 44)];
      visual += '<a href="' + esc(CtrReport.regionHref(l.r.id)) + '" data-satgo="' + esc(l.r.id) + '"><polyline points="' + l.xy[0] + ',' + l.xy[1] + ' ' + (xl - 6) + ',' + cy + '" fill="none" stroke="' + l.col + '" stroke-opacity=".8" stroke-width="1" vector-effect="non-scaling-stroke"/>'
        + '<circle cx="' + l.xy[0] + '" cy="' + l.xy[1] + '" r="' + (narrow ? 3 : 5) + '" fill="' + l.col + '" stroke="#0b0b0d" stroke-width="1.5"/>';
      lines.forEach(function (s, k) { visual += '<text x="' + xl + '" y="' + (l.y + 11 + k * LH) + '" fill="#eee">' + esc(s) + '</text>'; });
      visual += '<text x="' + xl + '" y="' + (l.y + 11 + lines.length * LH) + '" fill="#b5b2a9">' + esc(l.lv) + '</text></a>';
    });
    if (focus && !narrow) visual += locator(feature, focus, H);
    visual += '</svg>';
    var cap1 = 'Coloured box = flagged growing region, as the satellite reads it; grey outline = tracked, no flag' + (focus ? '; zoomed in on the ' + (nFlag ? 'flagged' : 'tracked') + ' regions' : '') + '. ' + rows.length + ' growing region' + (rows.length === 1 ? '' : 's') + ', as of ' + dt(date) + '.' + note + (hidden ? ' ' + hidden + ' more flagged in the list.' : '');
    return '<figure class="cf-figure cf-mapfig">' + visual + '<figcaption>' + esc(cap1) + '</figcaption></figure>';
  }
  function market(iso) { return cropData && cropData.market ? cropData.market[iso] || null : null; }
  /* The trade flow block (diagram, bands, flowSource, tradedKeys, allTable) lives in js/ctr-flows.js, which attaches to this object. */
  /* A press inside several overlapping boxes opens the one whose centre is nearest: before the click, the anchor under the pointer is pointed at that region. */
  document.addEventListener('pointerdown', function (ev) {
    var box = ev.target && ev.target.closest ? ev.target.closest('svg.cf-snapshot path.cf-region-box') : null, a = box && box.parentNode;
    var svg = box && box.ownerSVGElement, ctm = svg && svg.getScreenCTM(); if (!ctm || !a || !a.getAttribute) return;
    var pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY; pt = pt.matrixTransform(ctm.inverse());
    var best = null, bd = Infinity;
    Array.prototype.forEach.call(svg.querySelectorAll('path.cf-region-box'), function (p) {
      var bb = p.getBBox(); if (pt.x < bb.x || pt.x > bb.x + bb.width || pt.y < bb.y || pt.y > bb.y + bb.height) return;
      var d = Math.pow(pt.x - (bb.x + bb.width / 2), 2) + Math.pow(pt.y - (bb.y + bb.height / 2), 2);
      if (d < bd) { bd = d; best = p.parentNode; }
    });
    var own = function (n) { return n.__sg || (n.__sg = [n.getAttribute('data-satgo'), n.getAttribute('href')]); };   /* the anchor's own region, kept before any rewrite */
    own(a); if (!best) return;
    a.setAttribute('data-satgo', own(best)[0]); a.setAttribute('href', own(best)[1]);
  }, true);
  window.CtrFlowMap = { priceNote: priceNote, snapshot: snapshot, market: market, shortPlace: shortPlace, place: place, colours: colours, words: WORDS, regionRows: regionRows, cropBox: cropBox, chokes: chokes, staples: STAPLES, clean: clean, cap: cap, lower: function (s) { return s.charAt(0).toLowerCase() + s.slice(1); } };
})();
