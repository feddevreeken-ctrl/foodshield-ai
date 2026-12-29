/* FoodShield - the map of the Supply gap view (2026-12-28). One harvest, its fields with their level marks, and a dashed line to each buyer
   that would have to look elsewhere. Line width follows the missing volume of the scenario; other sellers of the same product are shaded.
   window.FSGapMap.draw(box, m, x): m = FSGap.model(...), x = the crop row. Redraws are cheap: the land is kept per box, harvest and width. */
(function () {
  'use strict';
  var RANK = { none: 0, no_data: 0, watch: 1, monitor: 2, warning: 3, alert: 4 };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var cname = function (i) { return typeof _nameFromISO === 'function' ? _nameFromISO(i) : i; };
  var isoOf = function (f) { var p = f.properties || {}; return p.ISO_A3 && p.ISO_A3 !== '-99' ? p.ISO_A3 : p.ADM0_A3; };
  function geo() {
    return window._geoPromise || (window._geoPromise = fetch('data/geo/ne_50m_admin_0_countries.geojson').then(function (r) { if (!r.ok) throw new Error('geo ' + r.status); return r.json(); }));
  }
  var home = function (iso) { var q = typeof COUNTRY_LL !== 'undefined' && COUNTRY_LL[iso]; return q ? [q[1], q[0]] : null; };

  /* The fields of this crop in the selling country; the lines start at the middle of the worst ones. */
  function fields(m, x) {
    var L = (x.regions || []).map(function (id) { return window.FSCrop && FSCrop.region ? FSCrop.region(id) : null; }).filter(function (r) { return r && r.lon != null && r.lat != null; });
    var hi = L.reduce(function (a, r) { return Math.max(a, RANK[r.level] || 0); }, 0), W = L.filter(function (r) { return (RANK[r.level] || 0) === hi; });
    var from = W.length ? [W.reduce(function (a, r) { return a + r.lon; }, 0) / W.length, W.reduce(function (a, r) { return a + r.lat; }, 0) / W.length] : home(m.iso);
    return { list: L, from: from };
  }
  /* The middle longitude of the shortest stretch of globe that holds every point. */
  function middle(P) {
    var L = P.map(function (p) { return p[0]; }).sort(function (a, b) { return a - b; }), g = -1, at = 0;
    L.forEach(function (v, i) { var d = (i ? v - L[i - 1] : v + 360 - L[L.length - 1]); if (d > g) { g = d; at = i; } });
    var c = L[at] + (360 - g) / 2; return c > 180 ? c - 360 : c;
  }
  var hits = function (a, b) { return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]; };

  /* A name takes the free spot nearest its country, so the most important name asks first. used: boxes [x0, y0, x1, y1] already taken. */
  function placer(W, H, used, far) {
    return function (p, w, h, off) {   // off: the point its line comes from; the name starts on the other side
      var base = off ? Math.atan2(p[1] - off[1], p[0] - off[0]) : 0;
      for (var d = 12; d <= far; d += 12) for (var k = 0; k < 16; k++) {
        var a = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * Math.PI / 8, cx = p[0] + Math.cos(a) * (d + w / 2), cy = p[1] + Math.sin(a) * (d + h / 2), b = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
        if (b[0] < 4 || b[1] < 4 || b[2] > W - 4 || b[3] > H - 4 || used.some(function (u) { return hits(u, b); })) continue;
        used.push([b[0] - 3, b[1] - 1, b[2] + 3, b[3] + 1]); return { x: b[0], y: cy, b: b, d: d };
      }
      return null;
    };
  }
  function lead(p, L, extra) {
    return L.d <= 24 ? '' : '<line class="gm-lead"' + (extra || '') + ' x1="' + p[0].toFixed(1) + '" y1="' + p[1].toFixed(1) + '" x2="' + Math.max(L.b[0], Math.min(L.b[2], p[0])).toFixed(1) + '" y2="' + (p[1] < L.b[1] ? L.b[1] : p[1] > L.b[3] ? L.b[3] : L.y).toFixed(1) + '"/>';
  }

  function paint(box, g, m, x) {
    var W = Math.max(280, Math.round(box.clientWidth)), small = W < 520, H = Math.round(small ? W * 0.66 : Math.max(330, Math.min(390, W * 0.52)));
    var F = fields(m, x), to = m.importers.map(function (b) { return { b: b, ll: home(b.iso) }; }).filter(function (t) { return t.ll && t.b.missing > 0; });
    if (!F.from) { box.innerHTML = ''; box.hidden = true; return; }
    box.hidden = false;
    var buys = m.importers.map(function (b) { return b.iso; }), big = small ? [] : m.suppliers.slice().sort(function (a, b) { return b.t - a.t; }).slice(0, 3).filter(function (q) { return buys.indexOf(q.iso) < 0 && home(q.iso); });   // the three largest other sellers are always in the frame
    var pts = [F.from].concat(to.map(function (t) { return t.ll; }), big.map(function (q) { return home(q.iso); })), key = [m.iso, m.crop, W].join('|'), K = box._k;
    if (!K || K.key !== key) {
      if (pts.length < 2) pts.push([F.from[0] + 20, F.from[1] + 10], [F.from[0] - 20, F.from[1] - 10]);   // nothing missing yet: one point has no extent to fit
      var mid = middle(pts), pr = d3.geoNaturalEarth1().rotate([-mid, 0]), pad = small ? 34 : 64;
      pr.fitExtent([[pad, pad * 0.7], [W - pad, H - pad * 0.7]], { type: 'MultiPoint', coordinates: pts });
      var world = d3.geoNaturalEarth1().fitWidth(W, { type: 'Sphere' }).scale(), s = Math.max(world, Math.min(pr.scale(), world * 5));   // never smaller than the whole world, never closer than a fifth of it
      if (s !== pr.scale()) { var c = d3.geoPath(pr).bounds({ type: 'MultiPoint', coordinates: pts }), was = pr.invert([(c[0][0] + c[1][0]) / 2, (c[0][1] + c[1][1]) / 2]); pr.scale(s); var now = pr(was), t0 = pr.translate(); pr.translate([t0[0] + W / 2 - now[0], t0[1] + H / 2 - now[1]]); }
      var top = pr([mid, 78])[1], bot = pr([mid, -56])[1], tr = pr.translate();   // no empty sea above Greenland or below Chile
      if (bot - top > H) pr.translate([tr[0], tr[1] + (top > 0 ? -top : bot < H ? H - bot : 0)]);
      pr.clipExtent([[-2, -2], [W + 2, H + 2]]);
      var path = d3.geoPath(pr), sell = {}, land = '', others = '', me = ''; m.suppliers.forEach(function (q) { sell[q.iso] = q; });
      (g.features || []).forEach(function (f) {
        var iso = isoOf(f), d = iso === 'ATA' ? null : path(f); if (!d) return;
        if (iso === m.iso) me += d; else if (sell[iso]) others += '<path class="gm-sell" d="' + d + '"><title>' + esc(cname(iso) + ': also sells it, ' + (window.FSEffect ? FSEffect.mt(sell[iso].t) : '') + ' a year') + '</title></path>'; else land += d;
      });
      K = box._k = { key: key, pr: pr, path: path, base: '<path class="gm-land" d="' + land + '"/>' + others + '<path class="gm-me" d="' + me + '"/>' };
    }
    var max = to.reduce(function (a, t) { return Math.max(a, t.b.missing); }, 0), from = K.pr(F.from), used = [], arcs = '', ends = '', names = '', marks = '';
    F.list.slice().sort(function (a, b) { return (RANK[a.level] || 0) - (RANK[b.level] || 0); }).forEach(function (r) {
      var q = K.pr([r.lon, r.lat]), z = RANK[r.level] ? 13 : 8; if (!q) return;
      used.push([q[0] - 8, q[1] - 8, q[0] + 8, q[1] + 8]);
      marks += '<g transform="translate(' + (q[0] - z / 2).toFixed(1) + ' ' + (q[1] - z / 2).toFixed(1) + ')">' + (window.FSEffect ? FSEffect.icon(r.level, z) : '') + '<title>' + esc((r.place || r.area || '') + ': ' + ((window.FSCrop && FSCrop.word[r.level]) || r.level)) + '</title></g>';
    });
    to.forEach(function (t) { t.p = K.pr(t.ll); used.push([t.p[0] - 4, t.p[1] - 4, t.p[0] + 4, t.p[1] + 4]); });
    var place = placer(W, H, used, small ? 90 : 150);   // on a phone only the first five are named
    var own = cname(m.iso), me = place(from, own.length * 7.6 + 4, 18);
    if (me) names += '<text class="gm-own" x="' + me.x.toFixed(1) + '" y="' + (me.y + 4.5).toFixed(1) + '">' + esc(own) + '</text>';
    to.forEach(function (t, i) {
      var d = K.path({ type: 'LineString', coordinates: window.fsFlowPath ? fsFlowPath([F.from[1], F.from[0]], [t.ll[1], t.ll[0]], 32).map(function (q) { return [q[1], q[0]]; }) : [F.from, t.ll] }), w = 1.2 + 4.3 * t.b.missing / max, id = ' data-iso="' + esc(t.b.iso) + '"', say = cname(t.b.iso), vol = window.FSEffect ? FSEffect.mt(t.b.missing) : '';
      if (d) arcs = '<path class="gm-arc"' + id + ' d="' + d + '" stroke-width="' + w.toFixed(1) + '" stroke-dasharray="' + (3 + w).toFixed(1) + ' ' + (2 + w * 0.7).toFixed(1) + '"><title>' + esc(say + ': ' + vol + ' missing in this scenario') + '</title></path>' + arcs;
      ends += '<circle class="gm-end"' + id + ' cx="' + t.p[0].toFixed(1) + '" cy="' + t.p[1].toFixed(1) + '" r="3"/>';
      if (small && i > 4) return;
      var L = place(t.p, (say.length + vol.length + 1) * 6.5 + 4, 16, from); if (!L) return;
      names += lead(t.p, L, id);
      names += '<text class="gm-name"' + id + ' x="' + L.x.toFixed(1) + '" y="' + (L.y + 4).toFixed(1) + '">' + esc(say) + ' <tspan>' + esc(vol) + '</tspan></text>';
    });
    big.forEach(function (q) { var L = place(K.pr(home(q.iso)), cname(q.iso).length * 6.5 + 4, 16); if (L && L.d <= 60) names += '<text class="gm-other" x="' + L.x.toFixed(1) + '" y="' + (L.y + 4).toFixed(1) + '">' + esc(cname(q.iso)) + '</text>'; });
    box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="' + esc('Map: ' + own + ' and the buyers that would run short in this scenario. The table beside it gives the same volumes.') + '">' + K.base + arcs + ends + marks + names + '</svg>';
  }

  function draw(box, m, x) {
    box._now = [m, x];
    if (!window.d3) return;
    geo().then(function (g) { if (box.isConnected && box._now[0] === m) paint(box, g, m, x); })
      .catch(function () { window._geoPromise = null; box.innerHTML = '<p class="gap-s">The world outline did not load, so the map is not drawn. The tables below are complete.</p>'; });
    if (!box._ro && window.ResizeObserver) {
      var w = box.clientWidth; box._ro = new ResizeObserver(function () { if (Math.abs(box.clientWidth - w) > 8) { w = box.clientWidth; if (w) draw(box, box._now[0], box._now[1]); } }); box._ro.observe(box);
    }
  }
  /* Pointing at a buyer in the table picks out its line, and the other way round. */
  function focus(root, iso) {
    root.querySelectorAll('[data-iso]').forEach(function (n) { n.classList.toggle('is-hot', !!iso && n.getAttribute('data-iso') === iso); });
    root.classList.toggle('has-hot', !!iso);
  }
  window.FSGapMap = { draw: draw, focus: focus, geo: geo, isoOf: isoOf, home: home, placer: placer, lead: lead };
})();
