/* FoodShield - Commodities tab, charts for the commodity page (window.CmdChart). Loaded by js/cmd-page.js.
   Price: two views of the same World Bank monthly series (observed, solid line).
     "12 months": the last 12 months against the band from the lowest to the highest print for each calendar month in the
     earlier years on file (the 5-year band).
     "5 years": every month on file.
   Both views mark El Niño periods (NOAA CPC ONI >= 0.5, observed: a bracket on the time axis) and export measures on record for the
   commodity (data/trade_restrictions.json, published notifications: hatched bars in a lane under the plot). */
(function () {
  'use strict';
  var K = window.CmdKit; if (!K) return;
  var esc = K.esc, mon = K.mon, MON = K.MON;
  var SEAS = ['DJF', 'JFM', 'FMA', 'MAM', 'AMJ', 'MJJ', 'JJA', 'JAS', 'ASO', 'SON', 'OND', 'NDJ'];
  var ym = function (y, m) { return y + '-' + (m < 10 ? '0' : '') + m; };
  var addM = function (s, k) { var y = +s.slice(0, 4), m = +s.slice(5, 7) - 1 + k; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return ym(y, m + 1); };

  /* El Niño periods from data/enso.json. The monthly ONI is on file only for the last 14 seasons (trajectory); earlier
     years carry only the DJF peak, so a past event is marked for Dec-Feb alone. Season -> its centre month. */
  function ensoSpans(E) {
    if (!E) return [];
    var out = [];
    (E.history || []).forEach(function (h) { if (h.season === 'DJF' && h.anom >= 0.5) out.push({ from: ym(h.year - 1, 12), to: ym(h.year, 2), peak: h.anom }); });
    var run = null;
    (E.trajectory || []).forEach(function (t) {
      var i = SEAS.indexOf(t.season); if (i < 0) return;
      var c = ym(t.year, i + 1);
      if (t.anom >= 0.5) { if (!run) run = { from: c, to: c, peak: t.anom }; else { run.to = c; run.peak = Math.max(run.peak, t.anom); } }
      else if (run) { out.push(run); run = null; }
    });
    if (run) { run.open = true; out.push(run); }
    out.sort(function (a, b) { return a.from < b.from ? -1 : 1; });
    return out.reduce(function (a, s) { var l = a[a.length - 1]; if (l && s.from <= addM(l.to, 1)) { if (s.to > l.to) l.to = s.to; l.open = s.open; l.peak = Math.max(l.peak, s.peak); } else a.push(s); return a; }, []);
  }
  /* Export measures on record for this commodity with a start date; an open measure runs to the latest price month. */
  /* In force = FSRules.restrictionInForce (js/fs-rules.js): cited, not lifted or ended, and an open-ended measure
     reconfirmed within 90 days. Nothing here decides that on its own. */
  var live = function (r) { return !!(window.FSRules && FSRules.restrictionInForce(r, Date.now())); };
  function measures(name, last) {
    var n = String(name || '').toLowerCase(), L = (typeof LIVE !== 'undefined' && Array.isArray(LIVE.restrictions)) ? LIVE.restrictions : [];
    var mine = L.filter(function (r) { var c = String(r.commodity || '').toLowerCase(); return r.source_url && (c === n || c.indexOf(n + ' ') === 0 || (n === 'maize' && c === 'corn')); });
    return { all: mine, live: live, spans: mine.map(function (r) {
      var f = String(r.effective_date || r.announced_date || '').slice(0, 7); if (!/^\d{4}-\d{2}$/.test(f)) return null;
      var e = String(r.lifted_date || r.ends_date || '').slice(0, 7), on = live(r), cf = String(r.confirmed_date || '').slice(0, 7);
      /* A measure no longer in force is drawn only up to its end, lift or last confirmation; the lane says which. */
      var to = /^\d{4}-\d{2}$/.test(e) ? e : on ? last : /^\d{4}-\d{2}$/.test(cf) ? cf : f, why = on ? ', in force' : window.FSRules && FSRules.startsLater && FSRules.startsLater(r, Date.now()) ? ', starts later' : r.lifted_date ? ', lifted' : e ? ', ended' : ', not reconfirmed';
      if (to < f) to = f;
      return { from: f, to: to, open: on && !e, on: on, label: (r.country || K.cname(r.iso)) + ' ' + String(r.measure || 'measure').replace(/\s*\(.*\)$/, ''), why: why, r: r };
    }).filter(Boolean) };
  }

  function model(p, extra) {
    var H = p.H; if (H.length < 13) return null;
    var cur = H.slice(-12), prior = H.slice(0, -12), by = {};
    H.forEach(function (h) { by[h.month] = h.value; });
    var pts = cur.map(function (h) {
      var mm = h.month.slice(5), y = +h.month.slice(0, 4), v = prior.filter(function (x) { return x.month.slice(5) === mm; }).map(function (x) { return x.value; });
      return { month: h.month, v: h.value, prev: by[(y - 1) + '-' + mm], lo: v.length ? Math.min.apply(null, v) : null, hi: v.length ? Math.max.apply(null, v) : null };
    });
    return { p: p, pts: pts, all: H.map(function (h) { return { month: h.month, v: h.value }; }), from: prior[0].month.slice(0, 4), to: prior[prior.length - 1].month.slice(0, 4),
      enso: (extra && extra.enso) || [], meas: (extra && extra.meas) || [] };
  }

  /* Round prices for the gridlines: the smallest step of 1, 2, 2.5 or 5 that gives at most five lines. */
  function ticks(lo, hi) {
    var p = Math.pow(10, Math.floor(Math.log10(hi - lo)) - 1), st = [1, 2, 2.5, 5, 10, 20, 25, 50].map(function (k) { return k * p; }).filter(function (s) { return Math.floor(hi / s) - Math.ceil(lo / s) < 5; })[0], out = [];
    for (var v = Math.ceil(lo / st) * st; v <= hi; v += st) out.push(v);
    return out;
  }
  function draw(fig) {
    var c = fig._m; if (!c) return;
    var five = fig.getAttribute('data-mode') === '5y', P = five ? c.all : c.pts, n = P.length;
    var W = Math.max(300, Math.round(fig.clientWidth)), narrow = W < 520, Hp = narrow ? 210 : 260, L = narrow ? 46 : 56, R = narrow ? 64 : 96, T = 12, B = c.enso.length ? 40 : 22;
    var first = P[0].month, last = P[n - 1].month;
    var inWin = function (s) { return s.to >= first && s.from <= last; };
    var ms = c.meas.filter(inWin).slice(0, 3), lane = ms.length ? 6 + ms.length * 24 : 0, Ht = Hp + lane;
    var vals = []; P.forEach(function (d) { [d.v, d.lo, d.hi].forEach(function (x) { if (x != null) vals.push(x); }); });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), pad = (hi - lo) * 0.08 || hi * 0.05; lo -= pad; hi += pad;
    var step = (W - L - R) / (n - 1), x = function (i) { return L + i * step; }, y = function (v) { return T + (hi - v) / (hi - lo) * (Hp - T - B); };
    var idx = function (m) { var i = P.findIndex(function (d) { return d.month >= m; }); return i < 0 ? n - 1 : i; };
    var xs = function (s) { var a = s.from < first ? 0 : idx(s.from), b = s.to > last ? n - 1 : idx(s.to); if (P[b] && P[b].month > s.to) b--; return [x(a) - step / 2, x(Math.max(a, b)) + step / 2]; };
    var clamp = function (v) { return Math.max(L, Math.min(W - R, v)); };
    var en = c.enso.filter(inWin).map(function (s) { var q = xs(s), a = clamp(q[0]), b = clamp(q[1]); if (b - a < 2) return ''; var t = 'El Niño' + (s.open && b - a > 110 ? ', ongoing' : ''), yy = Hp - B + 5, wide = b - a > t.length * 6.6 + 14, mid = (a + b) / 2, h = t.length * 3.3 + 5;
      return '<path class="en" d="M' + a.toFixed(1) + ' ' + yy + 'v6' + (wide ? 'H' + (mid - h).toFixed(1) + 'M' + (mid + h).toFixed(1) + ' ' + (yy + 6) : '') + 'H' + b.toFixed(1) + 'v-6"/>' + (wide ? '<text class="en-t" text-anchor="middle" x="' + mid.toFixed(1) + '" y="' + (yy + 10) + '">' + t + '</text>' : ''); }).join('');
    var tk = ticks(lo, hi).map(function (v) { return '<line class="gr" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '"/><text class="ax" x="' + (L - 6) + '" y="' + (y(v) + 4).toFixed(1) + '" text-anchor="end">' + esc(K.money(c.p, v).replace('/MT', '')) + '</text>'; }).join('');
    var xt = P.map(function (d, i) {
      var m = +d.month.slice(5);
      if (five ? m !== 1 : (narrow && i % 2)) return '';
      return '<text class="ax" x="' + x(i).toFixed(1) + '" y="' + (Hp - 6) + '" text-anchor="middle">' + (five ? d.month.slice(0, 4) : MON[m - 1]) + '</text>';
    }).join('');
    var path = function (k) { var pen = 'M'; return P.map(function (d, i) { if (d[k] == null) { pen = 'M'; return ''; } var s = pen + x(i).toFixed(1) + ' ' + y(d[k]).toFixed(1); pen = 'L'; return s; }).join(''); };
    var band = '', lab = [], e = P[n - 1];
    if (!five) {
      var b = P.map(function (d, i) { return d.hi == null ? null : [x(i), y(d.hi), y(d.lo)]; }).filter(Boolean);
      if (b.length > 1) band = '<path class="band" d="M' + b.map(function (q) { return q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join('L') + 'L' + b.slice().reverse().map(function (q) { return q[0].toFixed(1) + ' ' + q[2].toFixed(1); }).join('L') + 'Z"/>'
        + '<text class="tag band" x="' + (b[0][0] + 6).toFixed(1) + '" y="' + (b[0][1] + 14).toFixed(1) + '">' + c.from + '-' + c.to.slice(2) + ' range</text>';
    }
    lab.push({ y: y(e.v), t: K.money(c.p, e.v).replace('/MT', ''), cls: 'tag' });
    lab.sort(function (a, b2) { return a.y - b2.y; }).forEach(function (l, i, a) { if (i && l.y - a[i - 1].y < 14) l.y = a[i - 1].y + 14; });
    var pid = 'cph' + Math.random().toString(36).slice(2, 7);
    var lanes = ms.map(function (s, i) { var q = xs(s), a = clamp(q[0]), bx = clamp(q[1]), yy = Hp + 2 + i * 24;
      /* a name too long for the room left of its end starts at the edge instead of running off it */
      var txt = s.label + (s.why || ''), end = a > W / 2 && bx > txt.length * 6.3, at = end ? bx : Math.max(0, Math.min(a, W - txt.length * 6.3));
      return '<text class="ms-t" x="' + at.toFixed(1) + '" y="' + (yy + 9) + '" text-anchor="' + (end ? 'end' : 'start') + '">' + esc(txt) + '</text><rect class="ms' + (s.on ? '' : ' is-off') + '" x="' + a.toFixed(1) + '" y="' + (yy + 13) + '" width="' + Math.max(4, bx - a).toFixed(1) + '" height="6"/>'; }).join('');
    fig.querySelector('.cp-svg').innerHTML = '<svg viewBox="0 0 ' + W + ' ' + Ht + '" width="' + W + '" height="' + Ht + '" role="img" aria-label="' + esc(c.p.label + ', monthly average, ' + mon(first) + ' to ' + mon(last) + (five ? '' : ', against the ' + c.from + '-' + c.to + ' range for each month')) + '">'
      + '<defs><pattern id="' + pid + '" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="rgba(168,165,152,.14)"/><line x1="0" y1="0" x2="0" y2="5" stroke="#a8a598" stroke-width="2"/></pattern></defs>'
      + en + tk + band + '<path class="ln" d="' + path('v') + '"/>'
      + '<circle cx="' + x(n - 1).toFixed(1) + '" cy="' + y(e.v).toFixed(1) + '" r="3.5" class="dot"/>'
      + lab.map(function (l) { return '<text class="' + l.cls + '" x="' + (W - R + 8) + '" y="' + (l.y + 4).toFixed(1) + '">' + esc(l.t) + '</text>'; }).join('')
      + xt + lanes.replace(/class="ms( is-off)?"/g, 'class="ms" fill="url(#' + pid + ')"') + '<line class="xh" y1="' + T + '" y2="' + (Hp - B) + '" visibility="hidden"/></svg>';
    var svg = fig.querySelector('svg'), tip = fig.querySelector('.cp-tip'), xh = svg.querySelector('.xh');
    var move = function (ev) {
      var box = svg.getBoundingClientRect(), cx = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - box.left) / box.width * W;
      var i = Math.max(0, Math.min(n - 1, Math.round((cx - L) / step))), d = P[i], px = x(i);
      var evs = c.enso.filter(function (s) { return d.month >= s.from && d.month <= s.to; }).map(function () { return 'El Niño'; })
        .concat(c.meas.filter(function (s) { return d.month >= s.from && d.month <= s.to; }).map(function (s) { return s.label; }));
      xh.setAttribute('x1', px); xh.setAttribute('x2', px); xh.setAttribute('visibility', 'visible'); tip.hidden = false;
      tip.innerHTML = '<b>' + esc(mon(d.month)) + '</b><span>' + esc(K.money(c.p, d.v)) + '</span>' + (d.prev != null ? '<span class="cp-mute">Year before ' + esc(K.money(c.p, d.prev)) + '</span>' : '')
        + (d.hi != null ? '<span class="cp-mute">' + c.from + '-' + c.to + ' range ' + esc(K.money(c.p, d.lo)) + ' to ' + esc(K.money(c.p, d.hi)) + '</span>' : '') + evs.map(function (t) { return '<span class="cp-mute">' + esc(t) + '</span>'; }).join('');
      tip.style.left = Math.min(box.width - tip.offsetWidth, Math.max(0, px / W * box.width - tip.offsetWidth / 2)) + 'px';
    };
    svg.addEventListener('mousemove', move); svg.addEventListener('touchmove', move, { passive: true });
    svg.addEventListener('mouseleave', function () { tip.hidden = true; xh.setAttribute('visibility', 'hidden'); });
    var lg = fig.querySelector('.cp-legend');
    if (lg) lg.innerHTML = '<span><i class="k-ln"></i>Price, $ per MT, observed</span>' + (five ? '' : '<span><i class="k-band"></i>' + c.from + '-' + c.to + ', lowest to highest for the month</span>')
      + (en ? '<span><i class="k-en"></i>El Niño months</span>' : '') + (ms.length ? '<span><i class="k-ms"></i>Export measure</span>' : '');
  }
  function mode(btn) {
    var fig = btn.closest('.cx-sec') && btn.closest('.cx-sec').querySelector('[data-cpchart]'); if (!fig) return;
    var m = btn.getAttribute('data-cpmode'); K.S.chartMode = m; fig.setAttribute('data-mode', m);
    btn.parentNode.querySelectorAll('[data-cpmode]').forEach(function (b) { b.setAttribute('aria-pressed', String(b === btn)); });
    draw(fig);
  }

  /* Where it grows: countries shaded by share of world production (one green ramp, five steps; solid = sourced row, lighter
     and dashed = a "modeled" row, hatch = EU member inside the EU27 aggregate), the tracked growing regions on top as fixed-size
     marks in the shape and colour of today's level (no flag = a small grey dot).  */
  var RAMP = [[1, '#24262b'], [5, '#30333a'], [10, '#3f434b'], [25, '#535861'], [101, '#6b717c']];
  var RANK = ['no_data', 'none', 'watch', 'monitor', 'warning', 'alert'];   // the worst is drawn last, on top
  var LVC = { alert: '#d0402f', warning: '#e8703a', monitor: '#eb9540', watch: '#e8c25a' };
  var shade = function (s) { for (var i = 0; i < RAMP.length; i++) if (s < RAMP[i][0]) return RAMP[i][1]; return RAMP[RAMP.length - 1][1]; };
  var share = function (s) { return s >= 1 ? Math.round(s) + '%' : s >= 0.1 ? s.toFixed(1) + '%' : 'under 0.1%'; };
  /* One line under the map: today's marks with their number of growing regions, then the shading. */
  function growsKey(P, regs) {
    var n = function (l) { return regs.filter(function (r) { return r.level === l; }).length; }, rest = regs.filter(function (r) { return r.level === 'none' && r.state; }).length;
    return '<span class="cp-gkey">' + ['alert', 'warning', 'monitor', 'watch', 'none'].map(function (l) { return n(l) ? '<span>' + FSEffect.icon(l, 12) + ' ' + (l === 'none' ? 'No flag' : esc(FSCrop.word[l])) + ' ' + (l === 'none' ? n(l) - rest : n(l)) + '</span>' : ''; }).join('') + (rest ? '<span>Resting or harvested ' + rest + '</span>' : '')
      + (P ? '<span class="cp-ramp">Share of production, under 1% ' + RAMP.map(function (r) { return '<i style="background:' + r[1] + '"></i>'; }).join('') + ' 25% and over</span>' + (P.psd ? '<span><i class="k-eu"></i>EU27, one total</span>' : '') + (P.mod ? '<span><i class="k-mod"></i>modelled row</span>' : '') : '') + '</span>';
  }
  /* Three parts of the world. A crop whose tracked or flagged regions sit for 85% or more in one part opens on that part; on a phone every crop
     opens on the part where the flagged countries grow most, because fields cannot be read on a 390 px world. The buttons give the rest. */
  var PARTS = [{ n: 'Americas', a: -170, b: -30 }, { n: 'Africa, Europe', a: -30, b: 60 }, { n: 'Asia, Oceania', a: 60, b: 180 }];
  var inPart = function (p, r) { return r.lon != null && r.lon >= p.a && r.lon < p.b; };
  function startPart(regs, narrow, by) {
    if (!regs.length) return -1;
    var n = PARTS.map(function (p) { return regs.filter(function (r) { return inPart(p, r); }).length; }), top = n.indexOf(Math.max.apply(null, n));
    if (n[top] >= 0.85 * regs.length) return top;
    var bad = regs.filter(function (r) { return LVC[r.level]; }), one = PARTS.findIndex(function (p) { return bad.length > 2 && bad.filter(function (r) { return inPart(p, r); }).length >= 0.85 * bad.length; });
    if (one >= 0) return one;
    if (!narrow) return -1;
    var f = PARTS.map(function (p) { var seen = {}; return regs.filter(function (r) { return inPart(p, r) && LVC[r.level]; }).reduce(function (a, r) { var x = seen[r.iso] ? null : (by || {})[r.iso]; seen[r.iso] = 1; return a + 0.001 + (x ? x.share : 0); }, 0); }), m = Math.max.apply(null, f);
    return m ? f.indexOf(m) : top;
  }
  function part(btn) { var fig = btn.closest('[data-cpgrow]'), a = fig && fig._g; if (!a) return; fig._part = +btn.getAttribute('data-cppart'); fig._keep = true; grows.apply(null, a); }
  /* The projection of one part, framed on its regions and its larger producers, and the small world map that shows where that is. */
  function frame(p, regs, by, fc, W) {
    var pts = regs.filter(function (r) { return inPart(p, r); }).map(function (r) { return [r.lon, r.lat]; });
    fc.features.forEach(function (f) { var q = f.properties || {}, x = by[q.ISO_A3 && q.ISO_A3 !== '-99' ? q.ISO_A3 : q.ADM0_A3]; if (x && x.share >= 5) { var c = d3.geoCentroid(f); if (c[0] >= p.a && c[0] < p.b) pts.push(c); } });
    if (!pts.length) return null;
    var lo = d3.extent(pts, function (q) { return q[0]; }), la = d3.extent(pts, function (q) { return q[1]; }), grow = function (e, pad, min) { var m = (e[0] + e[1]) / 2, h = Math.max((e[1] - e[0]) / 2 + pad, min / 2); return [m - h, m + h]; };
    lo = grow(lo, 7, 44); la = grow(la, 6, 28); la = [Math.max(-57, la[0]), Math.min(74, la[1])];
    var cen = (lo[0] + lo[1]) / 2, mk = [], i; for (i = 0; i <= 8; i++) mk.push([lo[0] + (lo[1] - lo[0]) * i / 8, la[0]], [lo[0] + (lo[1] - lo[0]) * i / 8, la[1]]);
    var geom = { type: 'MultiPoint', coordinates: mk }, pr = d3.geoNaturalEarth1().rotate([-cen, 0]).fitWidth(W, geom), bb = d3.geoPath(pr).bounds(geom), max = W < 520 ? W * 0.8 : Math.min(W * 0.62, 350), H = Math.round(Math.min(max, bb[1][1] - bb[0][1]));
    if (bb[1][1] - bb[0][1] > max) pr.fitExtent([[0, 0], [W, H]], geom); else pr.translate([pr.translate()[0], pr.translate()[1] - bb[0][1]]);
    pr.clipExtent([[0, 0], [W, H]]);
    var lw = W < 520 ? 84 : 116, lp = d3.geoNaturalEarth1().fitWidth(lw, fc), lh = Math.round(lw * 0.5), a = lp([lo[0], la[1]]), b = lp([lo[1], la[0]]);
    return { pr: pr, H: H, loc: function (px) {
      /* the corner with the fewest marks under it */
      var c = [[0, H - lh - 8], [W - lw - 8, H - lh - 8], [0, 0], [W - lw - 8, 0]].map(function (o) { return { o: o, n: px.filter(function (q) { return q[0] > o[0] - 8 && q[0] < o[0] + lw + 16 && q[1] > o[1] - 8 && q[1] < o[1] + lh + 16; }).length }; }).sort(function (x, y) { return x.n - y.n; })[0].o;
      return '<g class="loc" transform="translate(' + c[0] + ' ' + c[1] + ')"><rect class="lb" width="' + (lw + 8) + '" height="' + (lh + 8) + '"/><g transform="translate(4 4)"><path d="' + d3.geoPath(lp)(fc) + '"/><rect class="lv" x="' + a[0].toFixed(1) + '" y="' + a[1].toFixed(1) + '" width="' + (b[0] - a[0]).toFixed(1) + '" height="' + (b[1] - a[1]).toFixed(1) + '"/></g></g>'; } };
  }
  /* `over`: the overview map, many flagged regions and no production; the table below it is the keyboard route. */
  function grows(fig, P, regs, name, over) {
    if (!window.d3) return;
    fig._g = [fig, P, regs, name, over]; regs = regs || [];
    var geo = window._geoPromise || (window._geoPromise = fetch(K.ROOT + 'data/geo/ne_50m_admin_0_countries.geojson').then(function (r) { if (!r.ok) throw new Error('geo ' + r.status); return r.json(); }));
    geo.then(function (g) {
      var box = fig.querySelector('.cp-mapsvg'); if (!box || !box.isConnected) return;
      var fc = { type: 'FeatureCollection', features: (g.features || []).filter(function (f) { var p = f.properties || {}; return (p.ADMIN || p.name) !== 'Antarctica'; }) };
      var W = Math.max(280, Math.round(box.clientWidth)), pr = d3.geoNaturalEarth1().fitWidth(W - 8, fc), path = d3.geoPath(pr), bb = path.bounds(fc);
      /* no farmland north of 72 N or south of 56 S: the map ends there */
      pr.translate([pr.translate()[0] + 4 - bb[0][0], 0]); pr.translate([pr.translate()[0], -pr([0, 72])[1]]); var H = Math.ceil(pr([0, -56])[1]);

      var by = {}, eu = P && P.psd && typeof _EU27_ISO !== 'undefined' ? _EU27_ISO : null, euRow = null;
      (P ? P.rows : []).forEach(function (x) { if (x.iso === 'EU27') euRow = x; else by[x.iso] = x; });
      if (!over && fig._part == null) fig._part = startPart(regs, W < 520, by);
      var fr = !over && fig._part >= 0 ? frame(PARTS[fig._part], regs, by, fc, W) : null; if (fr) { pr = fr.pr; path = d3.geoPath(pr); H = fr.H; }
      var land = '', fills = '', px = [];
      fc.features.forEach(function (f) {
        var p = f.properties || {}, iso = p.ISO_A3 && p.ISO_A3 !== '-99' ? p.ISO_A3 : p.ADM0_A3, d = path(f), x = by[iso]; if (!d) return;
        if (x) fills += '<path class="pc' + (x.mod ? ' is-mod' : '') + '" fill="' + shade(x.share) + '" d="' + d + '"><title>' + esc(K.cname(iso) + ': ' + share(x.share) + (P.over ? ' of the listed ' : ' of world ') + name + ', ' + K.tonnes(x.kt * 1000) + (x.mod ? ' (modelled row)' : '')) + '</title></path>';
        else if (eu && euRow && eu.has(iso)) fills += '<path class="pc is-eu" d="' + d + '"><title>' + esc(K.cname(iso) + ': inside the EU27 total, ' + share(euRow.share) + ' of world ' + name + '; USDA does not split it by member state') + '</title></path>';
        else if (over) fills += '<path class="ct" data-iso="' + esc(iso) + '" d="' + d + '"/>'; else land += d;
      });
      var Z = over ? (W < 520 ? 7 : 10) : 13, hit = over ? 14 : 24, marks = [], bx = (regs || []).slice().sort(function (a, b) { return RANK.indexOf(a.level) - RANK.indexOf(b.level); }).map(function (rg) {
        var q = rg.lon != null && rg.lat != null ? pr([rg.lon, rg.lat]) : null; if (!q || (fr && (q[0] < 0 || q[0] > W || q[1] < 0 || q[1] > H))) return ''; px.push(q); marks.push({ x: q[0], y: q[1], iso: rg.iso, crop: rg.crop, lv: RANK.indexOf(rg.level), on: !!LVC[rg.level] });
        var href = window.FSSatReport && FSSatReport.href ? FSSatReport.href(rg.id) : '/?tab=map&region=' + encodeURIComponent(rg.id);
        var t = K.cleanPlace(rg.area) + ', ' + K.cname(rg.iso) + ': ' + ((window.FSCrop && FSCrop.word[rg.level]) || rg.level), z = LVC[rg.level] ? Z : 8;
        return '<a href="' + esc(href) + '" data-satgo="' + esc(rg.id) + '" data-crop="' + esc(rg.crop) + '"' + (over ? ' tabindex="-1"' : '') + ' aria-label="' + esc(t) + '"><rect class="rb-hit" x="' + (q[0] - hit / 2).toFixed(1) + '" y="' + (q[1] - hit / 2).toFixed(1) + '" width="' + hit + '" height="' + hit + '"/>'
          + '<g transform="translate(' + (q[0] - z / 2).toFixed(1) + ' ' + (q[1] - z / 2).toFixed(1) + ')">' + FSEffect.icon(rg.level, z) + '</g><title>' + esc(t) + '</title></a>';
      }).join('');
      var seg = over || !regs.length ? '' : '<div class="cp-seg cx-parts" role="group" aria-label="Part of the world">' + [[-1, 'World', regs.length]].concat(PARTS.map(function (p, i) { return [i, p.n, regs.filter(function (r) { return inPart(p, r); }).length]; })).filter(function (x) { return x[2]; }).map(function (x) { return '<button type="button" data-cppart="' + x[0] + '" aria-pressed="' + (x[0] === fig._part) + '">' + x[1] + ' <span class="cp-num">' + x[2] + '</span></button>'; }).join('') + '</div>';
      box.innerHTML = seg + '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="' + esc(over ? (regs || []).length + ' flagged growing regions in the world, by level' : 'Where ' + name + ' is produced, with ' + (regs || []).length + ' tracked growing regions' + (fr ? '; shown: ' + PARTS[fig._part].n : '')) + '">'
        + '<defs><pattern id="cpEuHatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="#1c2027"/><line x1="0" y1="0" x2="0" y2="5" stroke="#6b6960" stroke-width="1.6"/></pattern></defs>'
        + '<path class="land" d="' + land + '"/>' + fills + bx + '<g class="tags" aria-hidden="true"></g>' + (fr ? fr.loc(px) : '') + '</svg>';
      fig._px = { m: marks, W: W, H: H, fr: !!fr }; if (fig._tags) focus(fig, null, fig._tags); if (fig._done) fig._done();
      if (fig._keep) { fig._keep = false; var on = box.querySelector('[data-cppart][aria-pressed="true"]'); if (on) on.focus({ preventScroll: true }); }   // the buttons were redrawn with the map
    }).catch(function () { var box = fig.querySelector('.cp-mapsvg'); if (box) box.innerHTML = '<p class="cp-quiet">The world outline did not load, so the production map is not drawn.</p>'; });
  }

  /* Shows the fields of `crops` alone (null: all) and names places: tags = [{ iso, crops, text }]. A name goes to the free spot nearest its
     fields, with a thin line back to them; a name without a free spot is left out. */
  /* Do two lines [x1, y1, x2, y2] cross? */
  function cross(p, q) {
    var s = function (a, x, y) { return (a[2] - a[0]) * (y - a[1]) - (a[3] - a[1]) * (x - a[0]); };
    return s(p, q[0], q[1]) * s(p, q[2], q[3]) < 0 && s(q, p[0], p[1]) * s(q, p[2], p[3]) < 0;
  }
  function focus(fig, crops, tags) {
    var g = fig._px, box = fig.querySelector('.tags'); if (!g || !box) return;
    var mine = function (m, c) { return !c || c.indexOf(m.crop) >= 0; }, seen = {}, used = [], lines = [], o = '', live = g.m.filter(function (m) { return m.on && mine(m, crops); });
    live.forEach(function (m) { seen[m.iso] = 1; });
    fig.querySelectorAll('a[data-crop]').forEach(function (a) { a.classList.toggle('is-off', !mine({ crop: a.getAttribute('data-crop') }, crops)); });
    fig.querySelectorAll('.ct').forEach(function (p) { p.classList.toggle('is-on', !!crops && !!seen[p.getAttribute('data-iso')]); });
    (tags || []).forEach(function (t) {
      var P = live.filter(function (m) { return m.iso === t.iso && mine(m, t.crops); }); if (!P.length) return;
      var hi = Math.max.apply(null, P.map(function (m) { return m.lv; })); P = P.filter(function (m) { return m.lv === hi; });   // the line ends at one of its worst fields
      var cx = P.reduce(function (a, m) { return a + m.x; }, 0) / P.length, cy = P.reduce(function (a, m) { return a + m.y; }, 0) / P.length, d2 = function (m) { return (m.x - cx) * (m.x - cx) + (m.y - cy) * (m.y - cy); }, a = P.slice().sort(function (p, q) { return d2(p) - d2(q); })[0], w = t.text.length * 6.7 + 6, best = null, far = Math.max(32, g.W * 0.13);   // on a phone a longer line ends on another continent
      [18, 32, 48, 66, 88, 112].forEach(function (d) { if (d > far) return; for (var k = 0; k < 16; k++) {
        var an = k * Math.PI / 8, ex = a.x + d * Math.cos(an), ey = a.y + d * Math.sin(an), right = Math.cos(an) > -0.01, b = [right ? ex : ex - w, ey - 9, right ? ex + w : ex, ey + 8];
        if (b[0] < 2 || b[2] > g.W - 2 || b[1] < 2 || b[3] > g.H - 2 || (g.fr && b[3] > g.H - 70 && (b[0] < 130 || b[2] > g.W - 130))) continue;
        if (used.some(function (u) { return b[0] < u[2] + 4 && b[2] > u[0] - 4 && b[1] < u[3] + 2 && b[3] > u[1] - 2; })) continue;
        if (lines.some(function (l) { return cross(l, [a.x, a.y, ex, ey]) || cross(l, [b[0], b[1], b[2], b[3]]) || cross(l, [b[0], b[3], b[2], b[1]]); })) continue;   // no line runs through another line or name
        var cost = d / 14 + 5 * g.m.filter(function (m) { return (m.on || g.fr) && mine(m, crops) && m.x > b[0] - 6 && m.x < b[2] + 6 && m.y > b[1] - 5 && m.y < b[3] + 5; }).length;
        if (!best || cost < best.c) best = { c: cost, b: b, ex: ex, ey: ey, right: right };
      } });
      if (!best) return;
      used.push(best.b); lines.push([a.x, a.y, best.ex, best.ey]);
      o += '<path d="M' + a.x.toFixed(1) + ' ' + a.y.toFixed(1) + 'L' + best.ex.toFixed(1) + ' ' + best.ey.toFixed(1) + '"/><text x="' + (best.ex + (best.right ? 3 : -3)).toFixed(1) + '" y="' + (best.ey + 4).toFixed(1) + '" text-anchor="' + (best.right ? 'start' : 'end') + '">' + esc(t.text) + '</text>';
    });
    box.innerHTML = o;
  }

  window.CmdChart = { focus: focus, model: model, draw: draw, mode: mode, grows: grows, part: part, startPart: startPart, growsKey: growsKey, ensoSpans: ensoSpans, measures: measures, live: live };
})();
