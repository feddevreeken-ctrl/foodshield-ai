/* Country snapshot and trade bands. FSTrade owns coverage; FSCrop owns levels.
   2026-12-21 (r7c): snapshot fits the country's own polygon and lists flagged regions in a column to its right with leader lines;
   the flow diagram is one combined picture of the top 4 imports and top 2 exports, the rest is a lazy table (allTable). */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[–—]/g, '-').replace(/[&<>"']/g, function (x) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]; }); };
  var STAPLES = ['wheat', 'maize', 'rice', 'sorghum', 'millet', 'barley', 'soybeans'];
  var colours = { alert: '#c44b3c', warning: '#dc7a48', watch: '#ebb27a', none: '#8a887e' };
  var WORDS = { alert: 'Alert', warning: 'Warning', watch: 'Watch', none: 'No flag' };
  /* Source jargon in place names ("Zambezia (main MIRCA2000 rice province)") is dropped everywhere in the report. */
  function clean(s) {
    return String(s == null ? '' : s).replace(/\s*\([^)]*(?:MIRCA\d*|crop signals)[^)]*\)/gi, '').replace(/\s{2,}/g, ' ').trim();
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
  var isMod = function (p) { return /modelled|mirror/.test(p.kind); };
  var flagged = function (r) { return r.level === 'alert' || r.level === 'warning' || r.level === 'watch'; };
  function snapshot(c, M) {
    loadSnapshot(c);
    var rows = regionRows(c), counts = { alert: 0, warning: 0, watch: 0 }, dates = [];
    rows.forEach(function (r) { if (counts[r.level] != null) counts[r.level]++; if (r.as_of) dates.push(r.as_of); });
    var date = dates.sort().pop() || (cropData && cropData.as_of_date) || (window.FSCrop && FSCrop.meta && (FSCrop.meta() || {}).generated_at);
    var lead = rows.length ? rows.length + ' crop regions: ' + counts.alert + ' alert, ' + counts.warning + ' warning, ' + counts.watch + ' watch. Satellite and reanalysis readings, level as of ' + dt(date) + '.' :
      (!M.loaded || !window.FSCrop || (FSCrop.meta && !FSCrop.meta()) ? 'Crop region feed unavailable.' : 'No crop region tracked here.');
    var land = geo || (typeof window.fsLand === 'function' ? fsLand() : []);
    var feature = land.find(function (f) { var p = f.properties || {}; return [p.ISO_A3, p.ISO_A3_EH, p.ADM0_A3, p.iso_a3].indexOf(c.iso) >= 0 || p.ADMIN === c.name || p.name === c.name; });
    var visual = '<p class="ctr-note">Country outline unavailable.</p>', side = '';
    if (feature && window.d3) {
      var narrow = typeof window.innerWidth === 'number' && window.innerWidth <= 719;
      var fit = feature, centre = d3.geoCentroid(feature), note = '';
      // Fit the largest polygon for the US: Alaska must not shrink the contiguous states.
      if (c.iso === 'USA' && feature.geometry.type === 'MultiPolygon') {
        var polys = feature.geometry.coordinates.map(function (p) { return { type: 'Polygon', coordinates: p }; });
        fit = polys.sort(function (a, b) { return d3.geoArea(b) - d3.geoArea(a); })[0]; centre = d3.geoCentroid(fit);
        note = ' Main landmass shown; outlying regions remain linked below.';
      }
      /* Layout: the country on the left, one label block per flagged region in a column to its right. The view box is cut to the
         country's own outline plus that column, so nothing else of the continent takes space. */
      /* A country with distant islands (the Netherlands and its Caribbean parts) is fitted to its main landmass: polygons under 3% of its area are left out of the fit. */
      if (feature.geometry.type === 'MultiPolygon' && c.iso !== 'USA') {
        var ps = feature.geometry.coordinates.map(function (p) { return { type: 'Polygon', coordinates: p }; }), ar = ps.map(function (p) { return d3.geoArea(p); });
        var tot = ar.reduce(function (a, b) { return a + b; }, 0), keep = ps.filter(function (p, i) { return ar[i] >= tot * 0.03; });
        if (keep.length && keep.length < ps.length) { fit = { type: 'MultiPolygon', coordinates: keep.map(function (p) { return p.coordinates; }) }; centre = d3.geoCentroid(fit); note = ' Main landmass shown.'; }
      }
      var LH = 13, blockH = (narrow ? 3 : 2) * LH + 4, labelW = narrow ? 150 : 210, gapW = narrow ? 30 : 64;
      var nFlag = rows.filter(function (r) { return flagged(r) && (cropBox(r, M) || (Number.isFinite(r.lon) && Number.isFinite(r.lat))); }).length;
      var minH = nFlag * (blockH + 6) + 12;
      var projection = d3.geoMercator().rotate([-centre[0], 0]).fitExtent([[16, 16], [narrow ? 250 : 520, (narrow ? 400 : 380) + 16]], fit);
      var path = d3.geoPath(projection), pb = path.bounds(fit);
      var t = projection.translate(); projection.translate([t[0], t[1] - (pb[0][1] - 16)]); pb = path.bounds(fit);
      var Hv = Math.max(Math.ceil(pb[1][1]) + 16, minH, 160), vx = Math.floor(pb[0][0]) - 16, xl = Math.ceil(pb[1][0]) + gapW, Wv = xl + labelW - vx;
      projection.clipExtent([[vx - 2, -2], [vx + Wv + 2, Hv + 2]]);
      path = d3.geoPath(projection);
      visual = '<svg class="cf-snapshot" viewBox="' + vx + ' 0 ' + Wv + ' ' + Hv + '" style="height:auto;max-width:' + Math.round(Wv * (narrow ? 1 : rows.length ? 1.15 : 0.7)) + 'px;overflow:visible" role="img" aria-label="' + esc(c.name + ' crop regions') + '"><title>' + esc(c.name) + ' crop regions</title>';
      /* Neighbouring land fades out toward the edges of the view box (a blurred mask), so it never ends in a hard cut; the country itself stays crisp. */
      visual += '<defs><filter id="cf-fadeblur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14"/></filter><mask id="cf-fade" maskUnits="userSpaceOnUse" x="' + vx + '" y="0" width="' + Wv + '" height="' + Hv + '"><rect x="' + (vx + 16) + '" y="16" width="' + (Wv - 32) + '" height="' + (Hv - 32) + '" fill="#fff" filter="url(#cf-fadeblur)"/></mask></defs><g mask="url(#cf-fade)">';
      land.forEach(function (f) {
        if (f === feature) return;
        var b0 = path.bounds(f); if (!(b0[1][0] > vx && b0[0][0] < vx + Wv && b0[1][1] > 0 && b0[0][1] < Hv)) return;
        visual += '<path d="' + (path(f) || '') + '" fill="#171b1e" stroke="#697078" stroke-opacity=".25"/>';
      });
      visual += '</g><path d="' + (path(feature) || '') + '" fill="#30363a" stroke="#697078"/>';
      var labels = [];
      rows.forEach(function (r) {
        var b = cropBox(r, M), col = colours[r.level] || colours.none, fl = flagged(r), mark = '';
        var xy = Number.isFinite(r.lon) && Number.isFinite(r.lat) ? projection([r.lon, r.lat]) : b ? projection([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]) : null;
        if (b) {
          var box = { type: 'Polygon', coordinates: [[[b[0], b[1]], [b[0], b[3]], [b[2], b[3]], [b[2], b[1]], [b[0], b[1]]]] };
          mark = '<path class="cf-region-box" d="' + (path(box) || '') + '"';
        } else if (xy) mark = '<circle class="cf-region-dot" cx="' + xy[0] + '" cy="' + xy[1] + '" r="3"';
        if (!mark) return;
        var area = clean(r.area), nm = cap(clean(r.crop_label || r.crop));
        visual += '<a href="' + esc(CtrReport.regionHref(r.id)) + '" data-satgo="' + esc(r.id) + '"><title>' + esc(nm + ', ' + area + ': ' + (WORDS[r.level] || r.level).toLowerCase() + ', as of ' + r.as_of) + '</title>' + mark + ' pointer-events="all" fill="' + (fl ? col : 'none') + '" fill-opacity=".35" stroke="' + col + '" stroke-width="1.5"/></a>';
        if (fl && xy && Number.isFinite(xy[0]) && Number.isFinite(xy[1])) labels.push({ r: r, xy: xy, col: col, nm: nm, area: area });
      });
      /* Stack the labels in one column, in the order of their regions from the top, with a minimum gap between blocks. */
      labels.sort(function (a, b) { return a.xy[1] - b.xy[1]; });
      labels.forEach(function (l) { l.y = l.xy[1] - blockH / 2; });
      labels.forEach(function (l, i) { if (i) l.y = Math.max(l.y, labels[i - 1].y + blockH + 6); });
      if (labels.length) {
        var over = labels[labels.length - 1].y + blockH - (Hv - 6);
        if (over > 0) labels[labels.length - 1].y -= over;
        for (var i = labels.length - 2; i >= 0; i--) labels[i].y = Math.min(labels[i].y, labels[i + 1].y - blockH - 6);
        labels.forEach(function (l) { l.y = Math.max(4, l.y); });
      }
      labels.forEach(function (l) {
        var cy = l.y + blockH / 2 - 2, lines = narrow ? [trunc(l.nm, 24), trunc(l.area, 24)] : [trunc(l.nm + ', ' + l.area, 36)];
        visual += '<a href="' + esc(CtrReport.regionHref(l.r.id)) + '" data-satgo="' + esc(l.r.id) + '"><polyline points="' + l.xy[0] + ',' + l.xy[1] + ' ' + (xl - 6) + ',' + cy + '" fill="none" stroke="' + l.col + '" stroke-opacity=".8" stroke-width="1" vector-effect="non-scaling-stroke"/>'
          + '<circle cx="' + l.xy[0] + '" cy="' + l.xy[1] + '" r="2" fill="' + l.col + '"/>';
        lines.forEach(function (s, k) { visual += '<text x="' + xl + '" y="' + (l.y + 11 + k * LH) + '" fill="#eee">' + esc(s) + '</text>'; });
        visual += '<text x="' + xl + '" y="' + (l.y + 11 + lines.length * LH) + '" fill="' + l.col + '">' + esc(WORDS[l.r.level] || l.r.level) + '</text></a>';
      });
      visual += '</svg>';
      var rest = rows.filter(function (r) { return !flagged(r); });
      if (rest.length) side = '<div class="cf-noflag"><b>Tracked, no flag</b><ul>' + rest.map(function (r) {
        return '<li><a href="' + esc(CtrReport.regionHref(r.id)) + '" data-satgo="' + esc(r.id) + '">' + esc(cap(clean(r.crop_label || r.crop)) + ', ' + clean(r.area)) + '</a></li>'; }).join('') + '</ul></div>';
    }
    var market = cropData && cropData.market && cropData.market[c.iso];
    return '<p class="ctr-lead">' + esc(lead) + '</p><figure class="cf-figure"><div class="cf-snapgrid">' + visual + side + '</div><figcaption>Boxes are the growing areas FoodShield reads: filled and labelled when flagged, grey outline when not. Satellite and weather data (NOAA, CHIRPS, ERA5), as of ' + esc(dt(date)) + '. Outline: Natural Earth 1:50m.' + esc(note) + '</figcaption></figure>'
      + (market && Number.isFinite(market.real_change_pct) ? '<p class="ctr-note">Food prices ' + (market.real_change_pct > 0 ? '+' : '') + esc(market.real_change_pct) + '% on a year after inflation (' + esc(market.source) + ', as of ' + esc(dt(market.as_of)) + ').</p>' : '');
  }
  // All listed tonnes plus the unknown remainder equal the row total. Unknown coverage never creates a share label.
  function bands(r) {
    var left = r.t, out = [], ps = r.partners.slice().sort(function (a,b) { return b.t-a.t; });
    ps.forEach(function (p, i) {
      var t = Math.min(left, Math.max(0, p.t)); left -= t; if (!t) return;
      if (i < 5) out.push(Object.assign({}, p, { t: t }));
      else {
        var key = p.kind === 'modelled' || p.kind === 'mirror' ? p.kind : 'reported';
        var other = out.find(function (x) { return x.other && x.kind === key; });
        if (!other) { other = { name: 'Other', kind: key, t: 0, other: true }; out.push(other); } other.t += t;
      }
    });
    if (left > 0) out.push({ name: 'not traced', kind: 'untraced', t: left });
    return out;
  }
  /* The picture keeps up to three partners of 2% or more, then one Other band per evidence kind, then the untraced remainder. Tonnes still sum to the row total. */
  function compact(r) {
    var named = [], others = {}, order = [], untraced = null;
    bands(r).forEach(function (p) {
      if (p.kind === 'untraced') { untraced = p; return; }
      if (!p.other && named.length < 3 && (!named.length || p.t >= r.t * 0.02)) { named.push(p); return; }
      var k = p.kind === 'modelled' || p.kind === 'mirror' ? p.kind : 'reported';
      if (!others[k]) { others[k] = { name: 'Other', kind: k, t: 0, other: true }; order.push(k); }
      others[k].t += p.t;
    });
    return named.concat(order.map(function (k) { return others[k]; })).concat(untraced ? [untraced] : []);
  }
  function flagFor(M, r, p) {
    var f = (M.flagged || []).find(function (x) { return x.iso === p.iso; });
    var item = f && f.items.find(function (x) { return x.dep.key === r.key; });
    var g = item && item.flags.find(function (x) { return x.type === 'measure'; }) || item && item.flags.find(function (x) { return x.type === 'weather'; });
    return g ? { text: g.type === 'measure' ? (g.measure || 'Export measure').replace(/^./, function (x) { return x.toUpperCase(); }) : (g.level || 'watch').replace(/^./, function (x) { return x.toUpperCase(); }) + ': ' + (g.reason || g.area || 'weather'), colour: colours[g.level] || colours.warning } : null;
  }
  /* One combined picture: origins on the left, the country's staples in the middle, destinations on the right.
     Only the top 4 imports and top 2 exports by volume are drawn (exports only when they pass the 5% gate). */
  function diagram(c, M) {
    var T = window.FSTrade, allIm = T.rows(c, 'import'), allEx = T.rows(c, 'export');
    var total = allIm.reduce(function (s, r) { return s + r.t; }, 0), exTotal = allEx.reduce(function (s, r) { return s + r.t; }, 0);
    var imports = allIm.slice(0, 4), exports = (!exTotal || exTotal < total * .05) ? [] : allEx.slice(0, 2);
    var all = imports.concat(exports), max = Math.max.apply(null, all.map(function (r) { return r.t; }).concat([1]));
    var keys = []; all.forEach(function (r) { if (keys.indexOf(r.key) < 0) keys.push(r.key); });
    var RH = 15.5, BAR = 44, LX = 335, BX = 450, BW = 24, RX = 630, y = 30, svg = '', phone = '';
    var modelled = isMod;
    var sum = function (a) { return a.reduce(function (s, v) { return s + v; }, 0); };
    keys.forEach(function (key) {
      var im = imports.find(function (r) { return r.key === key; }), ex = exports.find(function (r) { return r.key === key; });
      var sides = [im ? compact(im) : [], ex ? compact(ex) : []], rws = [im, ex];
      var ws = sides.map(function (ps) { return ps.map(function (p) { return Math.max(1.5, p.t / max * BAR); }); });
      var hb = Math.max(4, sum(ws[0]), sum(ws[1])), rowsH = Math.max(Math.max(sides[0].length, sides[1].length) * RH, hb + 6);
      var top = y + 13, barTop = top + (rowsH - hb) / 2, label = (im || ex).label;
      svg += '<text x="' + (BX + BW / 2) + '" y="' + (y + 10) + '" text-anchor="middle" fill="#eee" font-weight="600">' + esc(label) + '</text><rect x="' + BX + '" y="' + barTop + '" width="' + BW + '" height="' + hb + '" fill="#d5b9ae"/>';
      phone += '<div class="cf-mobile-row"><b>' + esc(label) + '</b>';
      [0, 1].forEach(function (side) {
        var r = rws[side], parts = sides[side]; if (!r) return;
        phone += '<p>' + (side ? 'Exports from ' : 'Imports to ') + esc(c.name) + ': ' + T.kt(r.t) + '</p><div class="cf-bar">';
        parts.forEach(function (p) { phone += '<span class="' + (p.kind === 'untraced' ? 'cf-hatch' : 'cf-seg') + '" style="width:' + (p.t / r.t * 100) + '%;background-color:#bb8f80;opacity:' + (modelled(p) ? '.45' : '1') + '"></span>'; });
        phone += '</div><ul>';
        var used = 0, rowTop = top + (rowsH - parts.length * RH) / 2;
        parts.forEach(function (p, i) {
          var w = ws[side][i], ly = rowTop + i * RH + RH / 2, cy = barTop + used + w / 2; used += w;
          var lab = p.name + ' ' + T.kt(p.t) + (r.canState ? ', ' + T.pct(p.t / r.t) : '') + (modelled(p) ? ' (' + p.kind + ')' : '');
          var flag = !side && flagFor(M, r, p), mid = (BX - LX - 8) / 2;
          var d = side ? 'M' + (BX + BW) + ',' + cy + 'C' + (BX + BW + 60) + ',' + cy + ' ' + (RX - 70) + ',' + ly + ' ' + (RX - 8) + ',' + ly
            : 'M' + (LX + 8) + ',' + ly + 'C' + (LX + 8 + mid) + ',' + ly + ' ' + (BX - mid) + ',' + cy + ' ' + BX + ',' + cy;
          var fill = p.kind === 'untraced' ? 'url(#cf-untraced)' : '#bb8f80';
          svg += '<g data-tonnes="' + p.t + '" data-staple="' + esc(key) + '" data-direction="' + r.dir + '">';
          if (flag) svg += '<a href="#ctr-s-stress"><path d="' + d + '" fill="none" stroke="' + flag.colour + '" stroke-width="' + (w + 3) + '"/></a>';
          svg += '<path d="' + d + '" fill="none" stroke="' + fill + '" stroke-width="' + w + '"' + (modelled(p) ? ' opacity=".45" stroke-dasharray="5 3"' : '') + '><title>' + esc(lab) + '</title></path>';
          var txt = '<text x="' + (side ? RX : LX) + '" y="' + (ly + 4) + '" text-anchor="' + (side ? 'start' : 'end') + '" fill="#eee">' + esc(lab) + (flag ? '<tspan fill="' + flag.colour + '"> - ' + esc(trunc(flag.text, 26)) + '</tspan>' : '') + '</text>';
          svg += flag ? '<a href="#ctr-s-stress">' + txt + '</a>' : txt;
          svg += '</g>';
          phone += '<li>' + esc(lab) + (flag ? ' <a href="#ctr-s-stress" style="color:' + flag.colour + '">' + esc(flag.text) + '</a>' : '') + '</li>';
        });
        phone += '</ul>';
      });
      phone += '</div>'; y = top + rowsH + 9;
    });
    var years = [], psdYears = [], sources = [];
    all.forEach(function (r) { if (r.year && years.indexOf(r.year) < 0) years.push(r.year); if (r.benchYear && psdYears.indexOf(r.benchYear) < 0) psdYears.push(r.benchYear); r.partners.forEach(function (p) { if (p.kind === 'modelled' && sources.indexOf(p.note || p.src) < 0) sources.push(p.note || p.src); }); });
    var source = 'FAOSTAT reported trade ' + (years.sort().join(', ') || '(year unavailable)') + '; totals checked against USDA PSD' + (psdYears.length ? ' ' + psdYears.sort().join(', ') : '') + ' where available.' + (sources.length ? ' Modelled partners from ' + sources.join('; ') + '.' : '');
    var cpMeta = (typeof LIVE !== 'undefined' && LIVE.chokepoint_flows || {})._meta || {};
    var cp = chokes(c).filter(function (x) { return x.canState; }).slice(0, 1).map(function (x) { return Math.round(x.share) + '% of ' + x.commodity + ' imports pass the ' + x.name + ' (modelled routes, as of ' + dt(cpMeta.live_refreshed_at || cpMeta.generated) + ').'; }).join('');
    var plural = function (n, w) { return n === 1 ? 'The largest ' + w : 'The ' + n + ' largest ' + w + 's'; };
    var shown = plural(imports.length, 'import') + (exports.length ? ' and ' + plural(exports.length, 'export').toLowerCase() : '') + ' ' + (imports.length + exports.length === 1 ? 'is' : 'are') + ' drawn.';
    return '<figure class="cf-figure"><svg class="cf-flow" viewBox="0 0 900 ' + Math.ceil(y) + '" style="max-width:960px;margin:0 auto" role="img" aria-label="' + esc(c.name) + ' imports and exports"><defs><pattern id="cf-untraced" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="#303136"/><path d="M0,6L6,0" stroke="#aaa"/></pattern></defs><g font-size="11.5"><text x="' + LX + '" y="12" text-anchor="end" fill="#aaa">Supplier origins</text>' + (exports.length ? '<text x="' + RX + '" y="12" fill="#aaa">Export destinations</text>' : '') + svg + '</g></svg><div class="cf-mobile">' + phone + '</div><figcaption>' + shown + ' Band width = kt. Solid = reported; lighter or dashed = modelled or mirror; hatch = not traced. ' + esc(source) + '</figcaption></figure>' + (cp ? '<p class="ctr-note">' + esc(cp) + '</p>' : '');
  }
  /* Every commodity the country trades, as a compact table (built when the fold is opened). */
  function tradedKeys(c) {
    var T = window.FSTrade, k = [];
    ['import', 'export'].forEach(function (d) { T.rows(c, d).forEach(function (r) { if (k.indexOf(r.key) < 0) k.push(r.key); }); });
    return k;
  }
  function allTable(c) {
    var T = window.FSTrade, rows = T.rows(c, 'import').concat(T.rows(c, 'export')).sort(function (a, b) { return b.t - a.t; });
    if (!rows.length) return '<p class="ctr-note">No recorded trade rows.</p>';
    var years = [];
    rows.forEach(function (r) { if (r.year && years.indexOf(r.year) < 0) years.push(r.year); });
    return '<div class="ctr-tbl-wrap"><table class="cf-all"><thead><tr><th>Commodity</th><th>Flow</th><th>Volume</th><th>Largest partner</th><th>Partners traced</th></tr></thead><tbody>'
      + rows.map(function (r) {
        var p = r.partners[0], q = p && (isMod(p) ? ' (' + p.kind + ')' : '');
        return '<tr><td>' + esc(r.label) + '</td><td>' + (r.dir === 'export' ? 'Export' : 'Import') + '</td><td>' + T.kt(r.t) + '</td><td>' + (p ? esc(p.name) + ' ' + (r.canState ? T.pct(p.share) : T.kt(p.t)) + esc(q) : 'not recorded') + '</td><td>' + (r.cov == null ? 'not checked' : T.pct(r.cov)) + '</td></tr>';
      }).join('') + '</tbody></table></div><p class="ctr-note">FAOSTAT reported trade ' + esc(years.sort().join(', ') || '(year unavailable)') + '; totals checked against USDA PSD where available. A share is shown only where the traced partners cover half of the flow or more; otherwise the partner shows tonnes.</p>';
  }
  window.CtrFlowMap = { snapshot: snapshot, regionRows: regionRows, cropBox: cropBox, bands: bands, compact: compact, diagram: diagram, allTable: allTable, tradedKeys: tradedKeys, chokes: chokes, staples: STAPLES, clean: clean, cap: cap };
})();
