/* Country report geography and origin strips. FSTrade owns every coverage decision. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (x) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]; }); };
  var STAPLES = ['wheat', 'maize', 'rice', 'sorghum', 'millet', 'barley', 'soybeans'];
  function chokes(c) {
    var L = typeof LIVE !== 'undefined' ? LIVE : {}, data = L.chokepoint_flows || {}, out = [];
    Object.keys(data.chokepoints || {}).forEach(function (k) {
      var cp = data.chokepoints[k], place = (L.chokepoints || []).find(function (p) { return p.id === k; });
      (cp.exposed || []).forEach(function (e) {
        if (e.iso !== c.iso || !(e.share_of_imports_pct >= 10)) return;
        var r = window.FSTrade && FSTrade.ready(c.iso) ? FSTrade.row(c, e.commodity, 'import') : null;
        out.push({ id: k, name: place ? place.name.replace(/\s*\(.*\)/, '') : k.replace(/_/g, ' '),
          coord: place && Number.isFinite(place.lng) && Number.isFinite(place.lat) ? [place.lng, place.lat] : null,
          commodity: e.commodity, share: e.share_of_imports_pct, canState: !!(r && r.canState),
          staple: STAPLES.indexOf(e.commodity) >= 0, noalt: cp.no_alternative });
      });
    });
    return out.sort(function (a, b) { return b.share - a.share; });
  }
  function strip(c) {
    var T = window.FSTrade;
    return '<div class="cf-strips" aria-label="Origins of the five largest food imports">' + T.rows(c, 'import').slice(0, 5).map(function (r) {
      var cov = r.cov == null ? 0 : Math.max(0, Math.min(1, r.cov)), segments = '', labels = [];
      if (!r.canState) {
        segments = '<span class="cf-hatch" style="width:100%" title="not traced"></span>';
        /* Name the reported partners by tonnes (no share), as the table below does. */
        var rep = r.partners.filter(function (p) { return p.kind !== 'modelled'; }).slice(0, 3);
        labels.push((r.cov == null ? 'Shares not stated, coverage unknown' : 'Shares not stated, partners known for ' + T.pct(cov) + ' only') + (r.partners.some(function (p) { return p.kind !== 'modelled'; }) ? '. Reported' : '')
          + (rep.length ? ': ' + rep.map(function (p) { return esc(p.name) + ' <span class="cn-num">' + T.kt(p.t) + '</span>'; }).join(', ') : ''));
      } else {
        // Only observed partners occupy the known portion. Modelled tonnes remain not traced.
        var parts = r.partners.filter(function (p) { return p.kind !== 'modelled'; }).slice(0, 3), used = 0;
        parts.forEach(function (p, i) {
          var share = Math.min(Math.max(0, cov - used), p.share); used += share;
          if (!share) return;
          segments += '<span class="cf-seg cf-t' + i + '" style="width:' + (share * 100) + '%" title="' + esc(p.name + ' ' + T.pct(share)) + '"></span>';
          labels.push(esc(p.name) + ' <span class="cn-num">' + T.pct(share) + '</span>');
        });
        var other = Math.max(0, cov - used);
        if (other > 0) {
          segments += '<span class="cf-seg cf-t3" style="width:' + (other * 100) + '%" title="other known"></span>';
          labels.push('other known <span class="cn-num">' + T.pct(other) + '</span>');
        }
        if (cov < 1) segments += '<span class="cf-hatch" style="width:' + ((1 - cov) * 100) + '%" title="not traced"></span>';
      }
      return '<div class="cf-strip-row"><div class="cf-strip-name">' + fsCropLink(r.key, r.label) + ' <span class="cn-num">' + T.kt(r.t) + '</span></div>'
        + '<div><div class="cf-bar" role="img" aria-label="' + esc(r.label + ': ' + (r.cov == null ? 'coverage unknown' : T.pct(cov) + ' known, ' + T.pct(1 - cov) + ' not traced')) + '">' + segments + '</div>'
        + '<div class="cf-partners">' + labels.join('; ') + '</div></div></div>';
    }).join('') + '</div>';
  }
  function map(c, A) {
    if (!window.d3 || typeof window.fsCoord !== 'function') return '<p class="ctr-note">Corridor coordinates are unavailable. Import origins are listed below.</p>';
    var dest = fsCoord(c.iso);
    if (!dest) return '<p class="ctr-note">No map coordinate is available for ' + esc(c.name) + '. Import origins are listed below.</p>';
    // fsCoord follows the globe's [latitude, longitude] convention; d3 uses the reverse.
    dest = [dest[1], dest[0]];
    var partners = A.partners.slice(0, 8).map(function (p) { var ll = fsCoord(p.iso); return ll ? { p: p, ll: [ll[1], ll[0]] } : null; }).filter(Boolean);
    var cp = chokes(c).filter(function (x) { return x.coord; }), grouped = [];
    cp.forEach(function (x) {
      var g = grouped.find(function (y) { return y.id === x.id; });
      if (!g) { g = { id: x.id, coord: x.coord, name: x.name, labels: [] }; grouped.push(g); }
      if (x.canState) g.labels.push(Math.round(x.share) + '% ' + x.commodity);
    });
    var routes = partners.map(function (x) {
      var interp = d3.geoInterpolate(x.ll, dest);
      return { type: 'LineString', coordinates: d3.range(65).map(function (i) { return interp(i / 64); }) };
    });
    var coords = [dest].concat(partners.map(function (x) { return x.ll; }), grouped.map(function (x) { return x.coord; }));
    var extent = { type: 'GeometryCollection', geometries: [{ type: 'MultiPoint', coordinates: coords }].concat(routes) };
    /* Pacific importers (Tuvalu, Samoa, Fiji): centre the projection on the importer so routes across the date line do not
       wrap off the left edge (2026-12-21). Elsewhere keep Greenwich at the centre, as on the main map. */
    var W = 900, H = 440, projection = d3.geoNaturalEarth1().rotate([Math.abs(dest[0]) > 120 ? -dest[0] : 0, 0]);
    if (coords.length === 1) extent = { type: 'MultiPoint', coordinates: [[dest[0] - 12, Math.max(-85, dest[1] - 10)], [dest[0] + 12, Math.min(85, dest[1] + 10)]] };
    projection.fitExtent([[125, 45], [W - 125, H - 55]], extent).clipExtent([[0, 0], [W, H]]);
    var path = d3.geoPath(projection), land = typeof window.fsLand === 'function' ? fsLand() : [];
    var svg = '<svg class="cf-map" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc('Food import corridors to ' + c.name) + '"><title>' + esc(c.name) + ' food import corridors</title>'
      + '<path d="' + path(d3.geoGraticule10()) + '" fill="none" stroke="#2a2b30" stroke-width="0.5"/>';
    (land || []).forEach(function (f) { svg += '<path d="' + (path(f) || '') + '" fill="#1b1c20" stroke="#2a2b30" stroke-width="0.6"/>'; });
    var max = Math.max.apply(null, partners.map(function (x) { return x.p.t; }).concat([1]));
    partners.forEach(function (x, i) {
      svg += '<path d="' + path(routes[i]) + '" fill="none" stroke="#d58b7e" stroke-width="' + (1 + 3 * Math.sqrt(x.p.t / max)).toFixed(2) + '"' + (x.p.kind === 'modelled' ? ' stroke-dasharray="4 3"' : '') + '><title>' + esc(x.p.name + ': ' + FSTrade.kt(x.p.t) + ', ' + x.p.kind) + '</title></path>';
    });
    // Label positions are collision-spaced in two gutters; fine leaders retain the geographic anchor.
    var marks = partners.map(function (x) { return { ll: x.ll, text: x.p.name + ' ' + (A.canState ? FSTrade.pct(x.p.share) : FSTrade.kt(x.p.t)), type: 'origin' }; })
      .concat(grouped.map(function (x) { return { ll: x.coord, text: x.name + (x.labels.length ? ' ' + x.labels.join(', ') : ''), type: 'choke' }; }), [{ ll: dest, text: c.name, type: 'country' }]);
    marks.forEach(function (m) { m.xy = projection(m.ll); m.side = m.xy[0] < W / 2 ? 0 : 1; });
    [0, 1].forEach(function (side) {
      var list = marks.filter(function (m) { return m.side === side; }).sort(function (a, b) { return a.xy[1] - b.xy[1]; });
      list.forEach(function (m, i) { m.y = Math.max(20 + i * 22, Math.min(H - 20 - (list.length - 1 - i) * 22, m.xy[1])); if (i) m.y = Math.max(m.y, list[i - 1].y + 22); });
    });
    marks.forEach(function (m) {
      var x = m.xy[0], y = m.xy[1], tx = m.side ? W - 12 : 12, anchor = m.side ? 'end' : 'start';
      svg += '<path d="M' + x + ',' + y + 'L' + (m.side ? W - 100 : 100) + ',' + m.y + '" stroke="#777" stroke-width="0.6" fill="none"/>';
      if (m.type === 'choke') svg += '<path d="M' + x + ',' + (y - 5) + 'l5,5 -5,5 -5,-5Z" fill="#c9a957"><title>Modelled route exposure</title></path>';
      else svg += '<circle cx="' + x + '" cy="' + y + '" r="' + (m.type === 'country' ? 5 : 2) + '" fill="' + (m.type === 'country' ? 'none' : '#d58b7e') + '" stroke="#eee" stroke-width="1.3"/>';
      svg += '<text x="' + tx + '" y="' + (m.y - 5) + '" text-anchor="' + anchor + '" fill="#eee" font-size="13" font-family="Geist, sans-serif" stroke="#0b0b0d" stroke-width="3" paint-order="stroke">' + esc(m.text) + '</text>';
    });
    return '<figure class="cf-figure">' + svg + '</svg><figcaption>solid = reported trade, dashed = modelled, line width = tonnes</figcaption></figure>';
  }
  window.CtrFlowMap = { map: map, strip: strip, chokes: chokes, staples: STAPLES };
})();
