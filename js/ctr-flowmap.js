/* Country snapshot and trade bands. FSTrade owns coverage; FSCrop owns levels.
   2026-12-21 (r9): the snapshot is a fixed-frame country map with short labels for flagged growing regions (the crop rows beside it come from
   js/ctr-report.js); the flow diagram is one picture on a shared spine, top 4 imports left and top 2 exports right, the rest a lazy table (allTable). */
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
  /* "Food prices 17.5% lower than a year ago, after inflation (easing)": says which way it is going, not just a signed number (r8). */
  function priceNote(m) {
    if (!m || !Number.isFinite(m.real_change_pct)) return '';
    var v = m.real_change_pct, what = v === 0 ? 'unchanged on a year ago, after inflation' : esc(Math.abs(v)) + '% ' + (v > 0 ? 'higher' : 'lower') + ' than a year ago, after inflation (' + (v > 0 ? 'rising' : 'easing') + ')';
    return '<p class="ctr-note">Food prices ' + what + ' (' + esc(m.source) + ', as of ' + esc(dt(m.as_of)) + ').</p>';
  }
  var isMod = function (p) { return /modelled|mirror/.test(p.kind); };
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
    var W = narrow ? 330 : 680, H = narrow ? 270 : 420, LH = 14, nLines = narrow ? 3 : 2, blockH = nLines * LH + 2, labelW = narrow ? 112 : 172, gapW = narrow ? 18 : 44;
    var located = rows.filter(function (r) { return cropBox(r, M) || (Number.isFinite(r.lon) && Number.isFinite(r.lat)); });
    var nFlag = located.filter(flagged).length, maxLab = Math.max(1, Math.floor((H - 8) / (blockH + 6)));
    var right = nFlag ? W - labelW - gapW : W - 16;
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
    visual += '</g><path d="' + (path(feature) || '') + '" fill="#30363a" stroke="#697078"/>';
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
      visual += '<a href="' + esc(CtrReport.regionHref(r.id)) + '" data-satgo="' + esc(r.id) + '"><title>' + esc(nm + ', ' + area + ': ' + (WORDS[r.level] || r.level).toLowerCase() + ', as of ' + dt(r.as_of)) + '</title>' + mark + ' pointer-events="all" fill="' + (fl ? col : 'none') + '" fill-opacity="' + (fl ? '.4' : '0') + '" stroke="' + col + '" stroke-opacity="' + (fl ? '1' : '.7') + '" stroke-width="1.5"/></a>';
      if (fl && xy && Number.isFinite(xy[0]) && Number.isFinite(xy[1])) labels.push({ r: r, xy: xy, col: col, nm: nm, area: shortPlace(r) });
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
      var cy = l.y + LH / 2 + 1, lines = narrow ? [trunc(l.nm, 18), trunc(l.area, 18)] : [trunc(l.nm + ', ' + l.area, 26)];
      visual += '<a href="' + esc(CtrReport.regionHref(l.r.id)) + '" data-satgo="' + esc(l.r.id) + '"><polyline points="' + l.xy[0] + ',' + l.xy[1] + ' ' + (xl - 6) + ',' + cy + '" fill="none" stroke="' + l.col + '" stroke-opacity=".8" stroke-width="1" vector-effect="non-scaling-stroke"/>'
        + '<circle cx="' + l.xy[0] + '" cy="' + l.xy[1] + '" r="2" fill="' + l.col + '"/>';
      lines.forEach(function (s, k) { visual += '<text x="' + xl + '" y="' + (l.y + 11 + k * LH) + '" fill="#eee">' + esc(s) + '</text>'; });
      visual += '<text x="' + xl + '" y="' + (l.y + 11 + lines.length * LH) + '" fill="' + l.col + '">' + esc(WORDS[l.r.level] || l.r.level) + '</text></a>';
    });
    visual += '</svg>';
    var cap1 = 'Filled box = flagged growing region, grey outline = tracked, no flag. ' + rows.length + ' growing region' + (rows.length === 1 ? '' : 's') + ', as of ' + dt(date) + '.' + note + (hidden ? ' ' + hidden + ' more flagged in the list.' : '');
    return '<figure class="cf-figure cf-mapfig">' + visual + '<figcaption>' + esc(cap1) + '</figcaption></figure>';
  }
  function market(iso) { return cropData && cropData.market ? cropData.market[iso] || null : null; }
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
  /* The picture (r9): up to three named partners (the first always, the next only at 2% or more), then ONE "Other" band that merges every
     remaining partner whatever its evidence basis, then the untraced remainder. Other and untraced bands under 2% of the flow are left out
     of the picture (the caption says so); bands() still conserves the full total. Other is dashed when most of it is mirror or modelled. */
  function compact(r) {
    var named = [], other = null, untraced = null;
    bands(r).forEach(function (p) {
      if (p.kind === 'untraced') { untraced = p; return; }
      if (!p.other && named.length < 3 && (!named.length || p.t >= r.t * 0.02)) { named.push(p); return; }
      if (!other) other = { name: 'Other', kind: 'reported', t: 0, mod: 0, other: true };
      other.t += p.t; if (isMod(p)) other.mod += p.t;
    });
    if (other) { other.mixed = other.mod > 0; if (other.mod > other.t / 2) other.kind = 'mirror'; }
    var small = function (p) { return p && p.t >= r.t * 0.02 ? [p] : []; };
    return named.concat(small(other)).concat(small(untraced));
  }
  function flagFor(M, r, p) {
    var f = (M.flagged || []).find(function (x) { return x.iso === p.iso; });
    var item = f && f.items.find(function (x) { return x.dep.key === r.key; });
    var g = item && item.flags.find(function (x) { return x.type === 'measure'; }) || item && item.flags.find(function (x) { return x.type === 'weather'; });
    return g ? { text: g.type === 'measure' ? (g.measure || 'Export measure').replace(/^./, function (x) { return x.toUpperCase(); }) : (g.level || 'watch').replace(/^./, function (x) { return x.toUpperCase(); }) + ': ' + (g.reason || g.area || 'weather'), colour: colours[g.level] || colours.warning } : null;
  }
  function pick(c) {
    var T = window.FSTrade, allIm = T.rows(c, 'import'), allEx = T.rows(c, 'export');
    var total = allIm.reduce(function (s, r) { return s + r.t; }, 0), exTotal = allEx.reduce(function (s, r) { return s + r.t; }, 0);
    return { imports: allIm.slice(0, 4), exports: (!exTotal || exTotal < total * .05) ? [] : allEx.slice(0, 2) };
  }
  /* Where the drawn figures come from, for the page's source list in "How this is built". */
  function flowSource(c) {
    var T = window.FSTrade; if (!T || !T.ready(c.iso)) return '';
    var pk = pick(c), all = pk.imports.concat(pk.exports), years = [], psdYears = [], sources = [];
    all.forEach(function (r) { if (r.year && years.indexOf(r.year) < 0) years.push(r.year); if (r.benchYear && psdYears.indexOf(r.benchYear) < 0) psdYears.push(r.benchYear); r.partners.forEach(function (p) { if (p.kind === 'modelled' && sources.indexOf(p.note || p.src) < 0) sources.push(p.note || p.src); }); });
    return 'FAOSTAT reported trade ' + (years.sort().join(', ') || '(year unavailable)') + '; totals checked against USDA PSD' + (psdYears.length ? ' ' + psdYears.sort().join(', ') : '') + ' where available. Mirror = the partner\'s own report of the flow.' + (sources.length ? ' Modelled partners from ' + sources.join('; ') + '.' : '');
  }
  /* One picture on a shared spine (r9): imports stack down the left of the spine, exports down the right, each side from the top, so a
     country with few exports leaves no empty band across the page. Commodity names sit flush against the spine on their side.
     Only the top 4 imports and top 2 exports by volume are drawn (exports only when they pass the 5% gate). */
  function diagram(c, M) {
    var T = window.FSTrade, pk = pick(c), imports = pk.imports, exports = pk.exports;
    var all = imports.concat(exports), max = Math.max.apply(null, all.map(function (r) { return r.t; }).concat([1]));
    var RH = 16, BAR = 44, BX = 450, BW = 22, LX = 300, RX = 600, phoneRows = [];
    var modelled = function (p) { return isMod(p) || (p.other && p.kind !== 'reported'); };
    var sum = function (a) { return a.reduce(function (s, v) { return s + v; }, 0); };
    var lab = function (r, p) { return p.name + ' ' + T.kt(p.t) + (r.canState ? ', ' + T.pct(p.t / r.t) : '') + (!p.other && isMod(p) ? ' (' + p.kind + ')' : ''); };
    var anyMixed = false;
    function side(list, isEx) {
      var y = 34, svg = '';
      list.forEach(function (r) {
        var parts = compact(r), ws = parts.map(function (p) { return Math.max(1.5, p.t / max * BAR); });
        parts.forEach(function (p) { if (p.mixed) anyMixed = true; });
        var hb = Math.max(4, sum(ws)), rowsH = Math.max(parts.length * RH, hb + 6), top = y + 8, barTop = top + (rowsH - hb) / 2;
        var nx = isEx ? BX + 1 : BX - BW - 1;
        svg += '<text x="' + (isEx ? BX + 6 : BX - 6) + '" y="' + (y + 2) + '" text-anchor="' + (isEx ? 'start' : 'end') + '" fill="#eee" font-weight="600">' + esc(r.label) + '</text>'
          + '<rect x="' + nx + '" y="' + barTop + '" width="' + BW + '" height="' + hb + '" fill="#d5b9ae"/>';
        var used = 0, rowTop = top + (rowsH - parts.length * RH) / 2;
        parts.forEach(function (p, i) {
          var w = ws[i], ly = rowTop + i * RH + RH / 2, cy = barTop + used + w / 2; used += w;
          var flag = !isEx && flagFor(M, r, p), L = lab(r, p);
          var d = isEx ? 'M' + (nx + BW) + ',' + cy + 'C' + (nx + BW + 55) + ',' + cy + ' ' + (RX - 55) + ',' + ly + ' ' + (RX - 8) + ',' + ly
            : 'M' + (LX + 8) + ',' + ly + 'C' + (LX + 63) + ',' + ly + ' ' + (nx - 55) + ',' + cy + ' ' + nx + ',' + cy;
          var fill = p.kind === 'untraced' ? 'url(#cf-untraced)' : '#bb8f80';
          svg += '<g data-tonnes="' + p.t + '" data-staple="' + esc(r.key) + '" data-direction="' + r.dir + '">';
          if (flag) svg += '<a href="#ctr-s-stress"><path d="' + d + '" fill="none" stroke="' + flag.colour + '" stroke-width="' + (w + 3) + '"/></a>';
          svg += '<path d="' + d + '" fill="none" stroke="' + fill + '" stroke-width="' + w + '"' + (modelled(p) ? ' opacity=".5" stroke-dasharray="5 3"' : '') + '><title>' + esc(L) + '</title></path>';
          var txt = '<text x="' + (isEx ? RX : LX) + '" y="' + (ly + 4) + '" text-anchor="' + (isEx ? 'start' : 'end') + '" fill="' + (p.kind === 'untraced' || p.other ? '#a9a9a9' : '#eee') + '">' + esc(L) + (flag ? '<tspan fill="' + flag.colour + '"> - ' + esc(trunc(flag.text.replace(/\s*\(.*$/, ''), 26)) + '</tspan>' : '') + '</text>';
          svg += (flag ? '<a href="#ctr-s-stress">' + txt + '</a>' : txt) + '</g>';
        });
        y = top + rowsH + 22;
      });
      return { svg: svg, h: y };
    }
    var L = side(imports, false), R = side(exports, true), H = Math.ceil(Math.max(L.h, R.h) - 10);
    /* Phones get one block per commodity: a bar and one wrapped line of partners per side, not a list (r8: the report was 4,300 px). */
    var keys = []; all.forEach(function (r) { if (keys.indexOf(r.key) < 0) keys.push(r.key); });
    keys.forEach(function (key) {
      var rws = [imports.find(function (r) { return r.key === key; }), exports.find(function (r) { return r.key === key; })];
      var label = (rws[0] || rws[1]).label, one = !(rws[0] && rws[1]), ph = '<div class="cf-mobile-row"><b>' + esc(label) + '</b>';
      [0, 1].forEach(function (sd) {
        var r = rws[sd]; if (!r) return;
        var parts = compact(r), pl = [];
        ph += (one ? ' <span class="cf-dir">' + (sd ? 'exports from ' : 'imports to ') + esc(c.name) + ': ' + T.kt(r.t) + '</span>' : '<p>' + (sd ? 'Exports from ' : 'Imports to ') + esc(c.name) + ': ' + T.kt(r.t) + '</p>') + '<div class="cf-bar">';
        parts.forEach(function (p) { ph += '<span class="' + (p.kind === 'untraced' ? 'cf-hatch' : 'cf-seg') + '" style="width:' + (p.t / r.t * 100) + '%;background-color:#bb8f80;opacity:' + (modelled(p) ? '.45' : '1') + '"></span>'; });
        ph += '</div>';
        parts.forEach(function (p) {
          var flag = !sd && flagFor(M, r, p);
          pl.push(esc((p.other || p.kind === 'untraced') && r.canState ? p.name + ' ' + T.pct(p.t / r.t) : lab(r, p)) + (flag ? ' <a href="#ctr-s-stress" style="color:' + flag.colour + '">' + esc(flag.text) + '</a>' : ''));
        });
        ph += '<p class="cf-parts">' + pl.join(' &middot; ') + '</p>';
      });
      phoneRows.push(ph + '</div>');
    });
    var phone = phoneRows.slice(0, 2).join('') + (phoneRows.length > 2 ? '<details class="ctr-more"><summary>' + (phoneRows.length - 2) + ' more of the drawn flows</summary><div class="ctr-more-body">' + phoneRows.slice(2).join('') + '</div></details>' : '');
    var two = exports.length > 0, vbW = two ? 900 : 480;
    var caption = 'Band width = volume. Solid = reported (observed), dashed = mirror or modelled, hatch = not traced. Bands under 2% left out.';
    return '<figure class="cf-figure cf-flowfig"><svg class="cf-flow" viewBox="0 0 ' + vbW + ' ' + H + '" style="max-width:' + Math.round(vbW * 1.05) + 'px" role="img" aria-label="' + esc(c.name) + ' imports and exports">'
      + '<defs><pattern id="cf-untraced" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="#303136"/><path d="M0,6L6,0" stroke="#aaa"/></pattern></defs>'
      + '<g font-size="12"><line x1="' + BX + '" x2="' + BX + '" y1="20" y2="' + H + '" stroke="#3a3d42"/>'
      + '<text x="' + LX + '" y="12" text-anchor="end" fill="#a9a9a9">Imports, by origin</text>' + (two ? '<text x="' + RX + '" y="12" fill="#a9a9a9">Exports, by destination</text>' : '')
      + L.svg + R.svg + '</g></svg><div class="cf-mobile">' + phone + '</div><figcaption>' + esc(caption) + (anyMixed ? ' Other includes mirror flows.' : '') + '</figcaption></figure>';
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
  window.CtrFlowMap = { priceNote: priceNote, snapshot: snapshot, market: market, flowSource: flowSource, shortPlace: shortPlace, place: place, colours: colours, words: WORDS, regionRows: regionRows, cropBox: cropBox, bands: bands, compact: compact, diagram: diagram, allTable: allTable, tradedKeys: tradedKeys, chokes: chokes, staples: STAPLES, clean: clean, cap: cap };
})();
