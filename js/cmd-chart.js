/* FoodShield - Commodities tab, charts for the commodity page (window.CmdChart). Loaded by js/cmd-page.js.
   Price: two views of the same World Bank monthly series (observed, solid line).
     "12 months": the last 12 months against the band from the lowest to the highest print for each calendar month in the
     earlier years on file (the 5-year band), plus the year before (thin grey).
     "5 years": every month on file.
   Both views mark El Niño periods (NOAA CPC ONI >= 0.5, observed: shaded columns) and export measures on record for the
   commodity (data/trade_restrictions.json, published notifications: hatched bars in a lane under the plot).
   Corridor map: great-circle lines only, width by tonnes; no marks at the ends. */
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
      var to = /^\d{4}-\d{2}$/.test(e) ? e : on ? last : /^\d{4}-\d{2}$/.test(cf) ? cf : f, why = on ? ', in force' : r.lifted_date ? ', lifted' : e ? ', ended' : ', not reconfirmed';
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

  function draw(fig) {
    var c = fig._m; if (!c) return;
    var five = fig.getAttribute('data-mode') === '5y', P = five ? c.all : c.pts, n = P.length;
    var W = Math.max(300, Math.round(fig.clientWidth)), narrow = W < 520, Hp = narrow ? 210 : 260, L = narrow ? 46 : 56, R = narrow ? 64 : 96, T = 12, B = 22;
    var first = P[0].month, last = P[n - 1].month;
    var inWin = function (s) { return s.to >= first && s.from <= last; };
    var ms = c.meas.filter(inWin).slice(0, 3), lane = ms.length ? 6 + ms.length * 24 : 0, Ht = Hp + lane;
    var vals = []; P.forEach(function (d) { [d.v, d.prev, d.lo, d.hi].forEach(function (x) { if (x != null) vals.push(x); }); });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), pad = (hi - lo) * 0.08 || hi * 0.05; lo -= pad; hi += pad;
    var step = (W - L - R) / (n - 1), x = function (i) { return L + i * step; }, y = function (v) { return T + (hi - v) / (hi - lo) * (Hp - T - B); };
    var idx = function (m) { var i = P.findIndex(function (d) { return d.month >= m; }); return i < 0 ? n - 1 : i; };
    var xs = function (s) { var a = s.from < first ? 0 : idx(s.from), b = s.to > last ? n - 1 : idx(s.to); if (P[b] && P[b].month > s.to) b--; return [x(a) - step / 2, x(Math.max(a, b)) + step / 2]; };
    var clamp = function (v) { return Math.max(L, Math.min(W - R, v)); };
    var en = c.enso.filter(inWin).map(function (s) { var q = xs(s), a = clamp(q[0]), b = clamp(q[1]); return '<rect class="en" x="' + a.toFixed(1) + '" y="' + T + '" width="' + Math.max(2, b - a).toFixed(1) + '" height="' + (Hp - T - B) + '"/><text class="en-t" x="' + (a + 4).toFixed(1) + '" y="' + (T + 11) + '">El Niño' + (s.open ? ', ongoing' : '') + '</text>'; }).join('');
    var tk = [0, 0.5, 1].map(function (f) { var v = lo + pad + f * (hi - lo - 2 * pad); return '<line class="gr" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '"/><text class="ax" x="' + (L - 6) + '" y="' + (y(v) + 4).toFixed(1) + '" text-anchor="end">' + esc(K.money(c.p, v)) + '</text>'; }).join('');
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
      if (e.prev != null) lab.push({ y: y(e.prev), t: 'year before', cls: 'tag sub' });
    }
    lab.push({ y: y(e.v), t: K.money(c.p, e.v), cls: 'tag' });
    lab.sort(function (a, b2) { return a.y - b2.y; }).forEach(function (l, i, a) { if (i && l.y - a[i - 1].y < 14) l.y = a[i - 1].y + 14; });
    var pid = 'cph' + Math.random().toString(36).slice(2, 7);
    var lanes = ms.map(function (s, i) { var q = xs(s), a = clamp(q[0]), bx = clamp(q[1]), yy = Hp + 2 + i * 24;
      return '<text class="ms-t" x="' + (a > W / 2 ? bx : a).toFixed(1) + '" y="' + (yy + 9) + '" text-anchor="' + (a > W / 2 ? 'end' : 'start') + '">' + esc(s.label + (s.why || '')) + '</text><rect class="ms' + (s.on ? '' : ' is-off') + '" x="' + a.toFixed(1) + '" y="' + (yy + 13) + '" width="' + Math.max(4, bx - a).toFixed(1) + '" height="6"/>'; }).join('');
    fig.querySelector('.cp-svg').innerHTML = '<svg viewBox="0 0 ' + W + ' ' + Ht + '" width="' + W + '" height="' + Ht + '" role="img" aria-label="' + esc(c.p.label + ', monthly average, ' + mon(first) + ' to ' + mon(last) + (five ? '' : ', against the ' + c.from + '-' + c.to + ' range for each month')) + '">'
      + '<defs><pattern id="' + pid + '" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="rgba(168,165,152,.14)"/><line x1="0" y1="0" x2="0" y2="5" stroke="#a8a598" stroke-width="2"/></pattern></defs>'
      + en + tk + band + (five ? '' : '<path class="ln prior" d="' + path('prev') + '"/>') + '<path class="ln" d="' + path('v') + '"/>'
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
    if (lg) lg.innerHTML = '<span><i class="k-ln"></i>Price, observed</span>' + (five ? '' : '<span><i class="k-prior"></i>Year before</span><span><i class="k-band"></i>' + c.from + '-' + c.to + ' range for the month</span>')
      + (en ? '<span><i class="k-en"></i>El Niño threshold (ONI +0.5)</span>' : '') + (ms.length ? '<span><i class="k-ms"></i>Export measure, published (hatched)</span>' : '');
  }
  function mode(btn) {
    var fig = btn.closest('.cp-sec') && btn.closest('.cp-sec').querySelector('[data-cpchart]'); if (!fig) return;
    var m = btn.getAttribute('data-cpmode'); K.S.chartMode = m; fig.setAttribute('data-mode', m);
    btn.parentNode.querySelectorAll('[data-cpmode]').forEach(function (b) { b.setAttribute('aria-pressed', String(b === btn)); });
    draw(fig);
  }

  /* Corridor map on the shared Natural Earth file (window._geoPromise). Exporter names labelled once, without overlaps. */
  function map(fig, mx) {
    if (!window.d3 || typeof COUNTRY_LL === 'undefined') return;
    var geo = window._geoPromise || (window._geoPromise = fetch(K.ROOT + 'data/geo/ne_50m_admin_0_countries.geojson').then(function (r) { if (!r.ok) throw new Error('geo ' + r.status); return r.json(); }));
    geo.then(function (g) {
      var box = fig.querySelector('.cp-mapsvg'); if (!box || !box.isConnected) return;
      /* Fit to the land without Antarctica, so the map has no empty band at the bottom. */
      var fc = { type: 'FeatureCollection', features: (g.features || []).filter(function (f) { var p = f.properties || {}; return (p.ADMIN || p.name) !== 'Antarctica'; }) };
      var W = Math.max(280, Math.round(box.clientWidth)), pr = d3.geoNaturalEarth1().fitWidth(W - 8, fc), path = d3.geoPath(pr), bb = path.bounds(fc);
      pr.translate([pr.translate()[0] + 4 - bb[0][0], pr.translate()[1] + 4 - bb[0][1]]); var H = Math.ceil(bb[1][1] - bb[0][1] + 8);
      var fl = (mx.flows || []).slice().sort(function (a, b) { return b.t - a.t; }).slice(0, 14).filter(function (f) { return COUNTRY_LL[f.from] && COUNTRY_LL[f.to]; });
      var mxT = fl.length ? fl[0].t : 1, ll = function (i) { var c = COUNTRY_LL[i]; return [c[1], c[0]]; };
      var land = fc.features.map(function (f) { return path(f); }).join('');
      var ex = [], seen = {}; fl.forEach(function (f) { if (!seen[f.from]) { seen[f.from] = 1; ex.push(f.from); } });
      var placed = [], labels = ex.map(function (i) {
        var p = pr(ll(i)); if (!p) return '';
        var w = K.cname(i).length * 6.5;
        if (placed.some(function (q) { return Math.abs(q[0] - p[0]) < (w + q[2]) / 2 + 4 && Math.abs(q[1] - p[1]) < 15; })) return '';
        placed.push([p[0], p[1], w]);
        return '<text x="' + p[0].toFixed(1) + '" y="' + (p[1] - 6).toFixed(1) + '" text-anchor="middle">' + esc(K.cname(i)) + '</text>';
      }).join('');
      box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="' + esc('Largest ' + fl.length + ' trade corridors, ' + mx.year) + '"><path class="land" d="' + land + '"/>'
        + fl.map(function (f) { return '<path class="arc" stroke-width="' + (0.8 + 2.6 * Math.sqrt(f.t / mxT)).toFixed(2) + '" d="' + path({ type: 'LineString', coordinates: [ll(f.from), ll(f.to)] }) + '"><title>' + esc(K.cname(f.from) + ' to ' + K.cname(f.to) + ', ' + K.tonnes(f.t)) + '</title></path>'; }).join('')
        + labels + '</svg>';
    }).catch(function () { var box = fig.querySelector('.cp-mapsvg'); if (box) box.innerHTML = '<p class="cp-quiet">The world outline did not load, so the corridor map is not drawn; the tables carry the same flows.</p>'; });
  }

  /* Where it grows: countries shaded by share of world production (one green ramp, five steps; solid = sourced row, lighter
     and dashed = a "modeled" row, hatch = EU member inside the EU27 aggregate), the tracked growing regions on top as fixed-size
     boxes coloured by today's level (quiet = grey outline). Same projection and fit as the corridor map, so the two line up. */
  var RAMP = [[1, '#26272b'], [5, '#383833'], [10, '#525049'], [25, '#7d7a70'], [101, '#b9b5a8']];
  var LVC = { alert: '#d0402f', warning: '#e8703a', watch: '#e8c25a' };
  var shade = function (s) { for (var i = 0; i < RAMP.length; i++) if (s < RAMP[i][0]) return RAMP[i][1]; return RAMP[RAMP.length - 1][1]; };
  var share = function (s) { return s >= 1 ? Math.round(s) + '%' : s >= 0.1 ? s.toFixed(1) + '%' : 'under 0.1%'; };
  function growsKey(P, boxes, alert) {
    var lab = ['under 1%', '1-5%', '5-10%', '10-25%', '25% and over'];
    return '<span class="cp-gkey" aria-hidden="true">' + (P ? RAMP.map(function (r, i) { return '<span><i style="background:' + r[1] + '"></i>' + lab[i] + '</span>'; }).join('')
      + (P.psd ? '<span><i class="k-eu"></i>EU27, one total</span>' : '') + (P.mod ? '<span><i class="k-mod"></i>modelled row</span>' : '') : '')
      + (boxes ? '<span><b class="k-box"></b>no flag</span><span><b class="k-box" style="background:' + LVC.watch + ';border-color:' + LVC.watch + '"></b>watch</span><span><b class="k-box" style="background:' + LVC.warning + ';border-color:' + LVC.warning + '"></b>warning</span>'
        + (alert ? '<span><b class="k-box" style="background:' + LVC.alert + ';border-color:' + LVC.alert + '"></b>alert</span>' : '') : '') + '</span>';
  }
  /* `over`: the overview map, many flagged regions and no production; the table below it is the keyboard route. */
  function grows(fig, P, regs, name, over) {
    if (!window.d3) return;
    var geo = window._geoPromise || (window._geoPromise = fetch(K.ROOT + 'data/geo/ne_50m_admin_0_countries.geojson').then(function (r) { if (!r.ok) throw new Error('geo ' + r.status); return r.json(); }));
    geo.then(function (g) {
      var box = fig.querySelector('.cp-mapsvg'); if (!box || !box.isConnected) return;
      var fc = { type: 'FeatureCollection', features: (g.features || []).filter(function (f) { var p = f.properties || {}; return (p.ADMIN || p.name) !== 'Antarctica'; }) };
      var W = Math.max(280, Math.round(box.clientWidth)), pr = d3.geoNaturalEarth1().fitWidth(W - 8, fc), path = d3.geoPath(pr), bb = path.bounds(fc);
      pr.translate([pr.translate()[0] + 4 - bb[0][0], pr.translate()[1] + 4 - bb[0][1]]); var H = Math.ceil(bb[1][1] - bb[0][1] + 8);
      var by = {}, eu = P && P.psd && typeof _EU27_ISO !== 'undefined' ? _EU27_ISO : null, euRow = null;
      (P ? P.rows : []).forEach(function (x) { if (x.iso === 'EU27') euRow = x; else by[x.iso] = x; });
      var land = '', fills = '';
      fc.features.forEach(function (f) {
        var p = f.properties || {}, iso = p.ISO_A3 && p.ISO_A3 !== '-99' ? p.ISO_A3 : p.ADM0_A3, d = path(f), x = by[iso]; if (!d) return;
        if (x) fills += '<path class="pc' + (x.mod ? ' is-mod' : '') + '" fill="' + shade(x.share) + '" d="' + d + '"><title>' + esc(K.cname(iso) + ': ' + share(x.share) + (P.over ? ' of the listed ' : ' of world ') + name + ', ' + K.tonnes(x.kt * 1000) + (x.mod ? ' (modelled row)' : '')) + '</title></path>';
        else if (eu && euRow && eu.has(iso)) fills += '<path class="pc is-eu" d="' + d + '"><title>' + esc(K.cname(iso) + ': inside the EU27 total, ' + share(euRow.share) + ' of world ' + name + '; USDA does not split it by member state') + '</title></path>';
        else land += d;
      });
      var Z = over ? 6 : 8, hit = over ? 14 : 24, bx = (regs || []).slice().sort(function (a, b) { return (LVC[a.level] ? 1 : 0) - (LVC[b.level] ? 1 : 0); }).map(function (rg) {
        var q = rg.lon != null && rg.lat != null ? pr([rg.lon, rg.lat]) : null; if (!q) return '';
        var c = LVC[rg.level], href = window.FSSatReport && FSSatReport.href ? FSSatReport.href(rg.id) : '/?tab=map&region=' + encodeURIComponent(rg.id);
        var t = K.cleanPlace(rg.area) + ', ' + K.cname(rg.iso) + ': ' + ((window.FSCrop && FSCrop.word[rg.level]) || rg.level);
        return '<a href="' + esc(href) + '" data-satgo="' + esc(rg.id) + '"' + (over ? ' tabindex="-1"' : '') + ' aria-label="' + esc(t) + '"><rect class="rb-hit" x="' + (q[0] - hit / 2).toFixed(1) + '" y="' + (q[1] - hit / 2).toFixed(1) + '" width="' + hit + '" height="' + hit + '"/>'
          + '<rect class="rb' + (c ? ' is-f' : '') + '" x="' + (q[0] - Z / 2).toFixed(1) + '" y="' + (q[1] - Z / 2).toFixed(1) + '" width="' + Z + '" height="' + Z + '"' + (c ? ' style="fill:' + c + '"' : '') + '/><title>' + esc(t) + '</title></a>';
      }).join('');
      box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="' + esc(over ? (regs || []).length + ' flagged growing regions in the world, by level' : 'Where ' + name + ' is produced, with ' + (regs || []).length + ' tracked growing regions') + '">'
        + '<defs><pattern id="cpEuHatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="#1c2027"/><line x1="0" y1="0" x2="0" y2="5" stroke="#6b6960" stroke-width="1.6"/></pattern></defs>'
        + '<path class="land" d="' + land + '"/>' + fills + bx + '</svg>';
    }).catch(function () { var box = fig.querySelector('.cp-mapsvg'); if (box) box.innerHTML = '<p class="cp-quiet">The world outline did not load, so the production map is not drawn.</p>'; });
  }

  window.CmdChart = { model: model, draw: draw, mode: mode, map: map, grows: grows, growsKey: growsKey, ensoSpans: ensoSpans, measures: measures, live: live };
})();
