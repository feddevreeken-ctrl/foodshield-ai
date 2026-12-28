/* FoodShield - the landing (2026-12-28, second version). One screen: what the site is, today's answer, and one real harvest at a time
   on the map with the countries that buy from it.
   Stories are chosen by rule, never by hand: a harvest that sells 10,000 MT or more a year, with a tenth or more of its area at Raised risk
   or higher, whose buyers are on record, and at least three of its largest buyers get a fifth or more of their imports of that crop there.
   The largest share of world exports standing on flagged area comes first, one story per crop. The flagged share is always said: one
   region in trouble is not the whole country.
   Data: data/crop_signals.json (levels, chance, exports.top[].need_pct), data/geo/world.geojson, and the El Nino reading the tour uses.
   A line whose data is missing is left out; there is no fallback number. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var $ = function (id) { return document.getElementById(id); };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var and = function (a) { return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0] || ''; };
  var day = function (s) { return new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  var crop = function (r) { return String(r.crop_label || r.crop).replace(/_/g, ' ').toLowerCase(); };
  var art = function (n) { return (/^(Netherlands|United|Philippines|Bahamas|Maldives|Gambia|Dominican|Democratic|Czech|Central)/.test(n) ? 'the ' : '') + n; };
  var own = function (n) { return art(n) + (/s$/.test(n) ? '\'' : '\'s'); };   /* the Netherlands' */
  var RANK = { alert: 3, warning: 2, monitor: 1 }, S = { d: null, geo: null, st: [], on: 0, cam: null, raf: 0, grow: 1, img: {} };
  var open = function () { var m = $('instructions-modal'); return m && !m.classList.contains('instr-modal-hidden'); };
  var calm = function () { return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; };

  /* ---------- what to say ---------- */
  function worst(a, b) { return RANK[b.level] - RANK[a.level] || ((b.chance || {}).pct || 0) - ((a.chance || {}).pct || 0); }
  function stories(d) {
    var out = [];
    Object.keys(d.country_crops || {}).forEach(function (iso) {
      (d.country_crops[iso] || []).forEach(function (c) {
        var e = c.effect && c.effect.exports; if (!e || !(e.t >= 10000) || e.buyers_partial) return;
        var R = d.regions.filter(function (r) { return r.iso === iso && r.crop === c.crop && RANK[r.level] && isFinite(r.lat) && isFinite(r.lon); }).sort(worst);
        var B = (e.top || []).filter(function (b) { return b.need_pct >= 20; });
        var area = R.reduce(function (t, r) { return t + (+r.share_of_national || 0); }, 0);
        if (area >= 10 && B.length >= 3) out.push({ r: R[0], e: e, B: B, area: Math.min(100, Math.round(area)), risk: (e.world_pct || 0) * area });
      });
    });
    var had = {}; return out.sort(function (a, b) { return b.risk - a.risk; }).filter(function (x) { return !had[x.r.crop] && (had[x.r.crop] = 1); }).slice(0, 3);
  }
  function now(d) {
    var by = {}, al = d.regions.filter(function (r) { return r.level === 'alert'; }), wa = d.regions.filter(function (r) { return r.level === 'warning'; }).length;
    al.forEach(function (r) { (by[r.country] = by[r.country] || {})[crop(r)] = 1; });
    var K = Object.keys(by), where = K.slice(0, 4).map(function (c) { return and(Object.keys(by[c])) + ' in parts of ' + art(c); }), more = K.length - 4;
    /* "likely" only when every Alert carries a tested chance of 50% or more */
    var likely = al.every(function (r) { return r.chance && r.chance.tested && r.chance.pct >= 50; });
    return al.length ? (likely ? 'A poor harvest is likely for ' : 'At Alert, the highest level: ') + (more > 0 ? where.join(', ') + ' and ' + more + ' more countries' : and(where)) + '.'
      : wa ? 'No growing region is at Alert. ' + wa + (wa === 1 ? ' is' : ' are') + ' at Warning.' : 'No growing region is at Alert or Warning.';
  }
  function text() {
    var d = S.d; if (!d) return;
    $('instr-for').textContent = 'FoodShield checks ' + d.regions.length.toLocaleString('en-GB') + ' growing regions in ' + Object.keys(d.country_crops).length + ' countries with satellite and weather data, then follows the trade.';
    var n = typeof _landingNino === 'function' ? _landingNino() : null;
    $('instr-now').innerHTML = esc(now(d)) + (n && n.on ? ' ' + n.name + ' is ' + n.size + '.' : '') + ' <small>' + day(d.as_of_date) + '</small>';
  }
  function list() {
    var el = $('instr-stories'), d = S.d;
    el.innerHTML = S.st.map(function (s, i) {
      var b = s.B[0];
      return '<button type="button" data-i="' + i + '" aria-pressed="' + (i === S.on) + '"><b>' + FSWarnMap.icon(s.r.level, 14) + esc(cap(crop(s.r)) + ' from ' + art(s.r.country)) + '</b><span>' +
        s.area + '% of the area flagged, ' + Math.round(b.need_pct) + '% of ' + esc(own(b.name)) + ' imports</span></button>';
    }).join('');
    var k = function (lv) { return d.regions.filter(function (r) { return r.level === lv; }).length; };
    var s = S.st[S.on], y = s && s.B.map(function (b) { return b.need_year; }).filter(Boolean).sort();
    $('instr-map-cap').innerHTML = '<span class="instr-key">' + ['alert', 'warning', 'monitor'].map(function (lv) { return '<span>' + FSWarnMap.icon(lv, 13) + k(lv) + ' ' + esc(FSCrop.word[lv]) + '</span>'; }).join('') + '</span>' +
      (s ? '<span>Flagged: Raised risk or higher. On the map: how much of its imported ' + esc(crop(s.r)) + ' each country gets from ' + esc(art(s.r.country)) + '. UN Comtrade and FAOSTAT' + (y.length ? ', ' + esc(y[0]) + (y[y.length - 1] !== y[0] ? '-' + esc(y[y.length - 1]) : '') : '') + '.</span>' +
        '<span class="instr-sr" aria-live="polite">' + s.B.map(function (b) { return esc(b.name) + ' ' + Math.round(b.need_pct) + '%'; }).join(', ') + '</span>' : '');
  }

  /* ---------- the map: one fixed projection, a camera that moves to the story ---------- */
  var P = null;
  function project() {
    if (P || !window.d3) return P; var pr = d3.geoNaturalEarth1().rotate([-11, 0]).fitWidth(1000, { type: 'Sphere' }), path = d3.geoPath(pr);
    return (P = { xy: pr, path: path, shape: {}, home: {} });
  }
  function shapes(g) {
    project(); (g.features || []).forEach(function (f) {
      if (f.id === 'ATA' || !f.geometry) return;
      P.shape[f.id] = new Path2D(P.path(f));
      /* the label sits on the largest piece of the country */
      var G = f.geometry, best = G.type !== 'MultiPolygon' ? G : G.coordinates.map(function (c) { return { type: 'Polygon', coordinates: c }; }).sort(function (a, b) { return P.path.area(b) - P.path.area(a); })[0];
      P.home[f.id] = P.path.centroid(best);
    });
    S.geo = true;
  }
  function size() {
    var box = $('instr-map-box'), c = box.querySelector('canvas'), q = Math.min(2, window.devicePixelRatio || 1), W = box.clientWidth, H = box.clientHeight;
    if (c.width !== Math.round(W * q) || c.height !== Math.round(H * q)) { c.width = Math.round(W * q); c.height = Math.round(H * q); }
    return { W: W, H: H, q: q, c: c, small: W < 600 };
  }
  function target(z) {
    var s = S.st[S.on], all = z.H / 330, L, R, T, B;
    if (!s) { L = 60; R = 940; T = 20; B = 400; }
    else {
      var p = s.B.map(function (b) { return P.home[b.iso]; }).filter(Boolean).concat([P.xy([s.r.lon, s.r.lat])]), xs = p.map(function (q) { return q[0]; }), ys = p.map(function (q) { return q[1]; });
      L = Math.min.apply(0, xs); R = Math.max.apply(0, xs); T = Math.min.apply(0, ys); B = Math.max.apply(0, ys);
    }
    var px = z.small ? 52 : 120, py = z.small ? 40 : 90, k = Math.min((z.W - 2 * px) / Math.max(1, R - L), (z.H - 2 * py) / Math.max(1, B - T));
    k = Math.max(z.small ? .5 : .8, Math.min(k, all * 3.4));
    return { k: k, x: z.W / 2 - k * (L + R) / 2, y: z.H / 2 - k * (T + B) / 2 };
  }
  function icon(lv) {
    if (S.img[lv]) return S.img[lv]; var im = new Image(), v = FSWarnMap.icon(lv, 40);
    if (v.indexOf('xmlns=') < 0) v = v.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
    im.onload = function () { frame(); }; im.src = 'data:image/svg+xml,' + encodeURIComponent(v); return (S.img[lv] = im);
  }
  function arc(a, b) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - Math.abs(b[0] - a[0]) * .16 - Math.abs(b[1] - a[1]) * .04]; }
  function frame() {
    if (!S.geo || !S.cam || !open()) return;
    var z = size(), g = z.c.getContext('2d'), m = S.cam, s = S.st[S.on], at = function (p) { return [p[0] * m.k + m.x, p[1] * m.k + m.y]; };
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, z.c.width, z.c.height);
    g.setTransform(z.q * m.k, 0, 0, z.q * m.k, z.q * m.x, z.q * m.y); g.lineWidth = .8 / m.k; g.strokeStyle = '#0b0b0d';
    var buy = {}; if (s) s.B.forEach(function (b) { buy[b.iso] = 1; });
    Object.keys(P.shape).forEach(function (id) { g.fillStyle = buy[id] ? '#4d647d' : s && id === s.r.iso ? '#454550' : '#22232b'; g.fill(P.shape[id]); g.stroke(P.shape[id]); });
    g.setTransform(z.q, 0, 0, z.q, 0, 0);
    if (S.d) ['monitor', 'warning', 'alert'].forEach(function (lv) {
      var im = icon(lv), n = (lv === 'alert' ? 15 : lv === 'warning' ? 10 : 8) - (z.small ? 2 : 0); if (!im.complete) return;
      S.d.regions.forEach(function (r) { if (r.level !== lv || !isFinite(r.lat) || !isFinite(r.lon) || s && r === s.r) return; var p = at(P.xy([r.lon, r.lat])); g.drawImage(im, p[0] - n / 2, p[1] - n / 2, n, n); });
    });
    if (!s) return;
    var a = at(P.xy([s.r.lon, s.r.lat]));
    g.strokeStyle = '#ebe9e2'; g.fillStyle = '#ebe9e2'; g.lineWidth = 1.5; g.lineCap = 'round';
    s.B.forEach(function (b) {
      if (!P.home[b.iso]) return; var c = at(P.home[b.iso]), q = arc(a, c), t = S.grow;   /* the first part of the curve, up to t */
      var q1 = [a[0] + (q[0] - a[0]) * t, a[1] + (q[1] - a[1]) * t], q2 = [q[0] + (c[0] - q[0]) * t, q[1] + (c[1] - q[1]) * t], e = [q1[0] + (q2[0] - q1[0]) * t, q1[1] + (q2[1] - q1[1]) * t];
      g.beginPath(); g.moveTo(a[0], a[1]); g.quadraticCurveTo(q1[0], q1[1], e[0], e[1]); g.stroke();
      if (t > .98) { g.beginPath(); g.arc(c[0], c[1], 3, 0, 7); g.fill(); }
    });
    var im = icon(s.r.level); if (im.complete) g.drawImage(im, a[0] - 10, a[1] - 10, 20, 20);
  }
  /* Names: the harvest, then each buyer on the side that covers the least. A name that has no free place is left out. */
  function labels() {
    var el = $('instr-map-labs'), s = S.st[S.on], had = el.contains(document.activeElement) && document.activeElement.textContent; el.innerHTML = ''; if (!S.geo || !S.cam) return;
    var z = size(), m = S.cam, at = function (p) { return [p[0] * m.k + m.x, p[1] * m.k + m.y]; }, taken = [];
    var hit = function (a, b) { return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]; };
    var pts = []; if (s) { var a0 = at(P.xy([s.r.lon, s.r.lat])); pts.push(a0); s.B.forEach(function (b) { var c = P.home[b.iso] && at(P.home[b.iso]); if (!c) return; var q = arc(a0, c); for (var t = .1; t <= 1.001; t += .09) pts.push([(1 - t) * (1 - t) * a0[0] + 2 * t * (1 - t) * q[0] + t * t * c[0], (1 - t) * (1 - t) * a0[1] + 2 * t * (1 - t) * q[1] + t * t * c[1]]); }); }
    var marks = S.d.regions.filter(function (r) { return RANK[r.level] && isFinite(r.lat); }).map(function (r) { return at(P.xy([r.lon, r.lat])); });
    function put(html, p, gap, cls, click, max) {
      var e = document.createElement(click ? 'button' : 'div'); e.className = 'instr-lab ' + cls; e.innerHTML = html; if (click) { e.type = 'button'; e.onclick = click; e.title = 'Open the report on this region'; } el.appendChild(e);
      var w = e.offsetWidth, h = e.offsetHeight, best = null;
      [[p[0] + gap, p[1] - h / 2], [p[0] - gap - w, p[1] - h / 2], [p[0] - w / 2, p[1] - gap - h], [p[0] - w / 2, p[1] + gap], [p[0] + gap, p[1] - h], [p[0] + gap, p[1]], [p[0] - gap - w, p[1] - h], [p[0] - gap - w, p[1]]].forEach(function (q) {
        var b = [q[0], q[1], q[0] + w, q[1] + h]; if (b[0] < 4 || b[1] < 4 || b[2] > z.W - 4 || b[3] > z.H - 4 || taken.some(function (t) { return hit(b, t); })) return;
        var c = pts.filter(function (v) { return hit(b, [v[0] - 3, v[1] - 3, v[0] + 3, v[1] + 3]); }).length * 4 + marks.filter(function (v) { return hit(b, [v[0] - 5, v[1] - 5, v[0] + 5, v[1] + 5]); }).length;
        if (c <= max && (!best || c < best.c)) best = { c: c, b: b };
      });
      if (!best) { e.remove(); return; } e.style.left = best.b[0].toFixed(1) + 'px'; e.style.top = best.b[1].toFixed(1) + 'px'; taken.push(best.b);
    }

    var go = function (r) { return function () { window._landGo('', r.id); }; };
    if (s) {
      put('<b>' + esc(cap(crop(s.r)) + ', ' + s.r.country) + '</b>' + s.area + '% of the area flagged', at(P.xy([s.r.lon, s.r.lat])), 14, 'is-from', go(s.r), 99);
      s.B.forEach(function (b) { if (P.home[b.iso]) put(esc(b.name) + ' <b>' + Math.round(b.need_pct) + '%</b>', at(P.home[b.iso]), 9, 'is-to', null, 99); });
    }
    if (!z.small || !s) { var seen = {}; S.d.regions.filter(function (r) { return r.level === 'alert' && isFinite(r.lat) && !(s && s.B.some(function (b) { return b.iso === r.iso; })); }).sort(worst).forEach(function (r) { var k = r.iso + r.crop; if (seen[k]) return; seen[k] = 1; put(esc(cap(crop(r)) + ', ' + r.country), at(P.xy([r.lon, r.lat])), 11, 'is-al', go(r), 2); }); }
    if (had) ([].filter.call(el.children, function (e) { return e.tagName === 'BUTTON' && e.textContent === had; })[0] || $('instr-stories').children[S.on]).focus({ preventScroll: true });   /* a redraw must not drop the keyboard */
  }
  function show(move) {
    if (!S.geo || !open()) return;
    if (!S.d) { S.cam = target(size()); frame(); return; }   /* the outline at once, the harvests when they arrive */
    var z = size(), to = target(z), from = S.cam, t0 = 0; cancelAnimationFrame(S.raf);
    if (!move || calm() || !from) { S.cam = to; S.grow = 1; frame(); labels(); return; }
    $('instr-map-labs').innerHTML = '';
    var step = function (t) {
      t0 = t0 || t; var u = Math.min(1, (t - t0) / 650), e = 1 - Math.pow(1 - u, 4), v = Math.min(1, Math.max(0, (t - t0 - 250) / 650)), k = from.k * Math.pow(to.k / from.k, e), f = to.k === from.k ? e : (k - from.k) / (to.k - from.k);
      S.cam = { k: k, x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f }; S.grow = 1 - Math.pow(1 - v, 3); frame();
      if (v < 1) S.raf = requestAnimationFrame(step); else { S.cam = to; S.grow = 1; frame(); labels(); }
    };
    S.raf = requestAnimationFrame(step);
  }

  /* Leave the landing for a page, or for one region's report on the map. */
  window._landGo = function (tab, region) {
    closeInstructions(true);
    if (region && window.FSSatReport && FSSatReport.go) FSSatReport.go(region); else showTab(tab || 'warning');
  };
  window._fillLanding = function (tries) {
    var t = tries || 0; if (!$('instr-stories') || !open()) return;
    var again = function () { if (t < 60) setTimeout(function () { window._fillLanding(t + 1); }, 250); };
    if (!window.FSCrop || !window.FSWarnMap || !window.d3 || typeof closeInstructions !== 'function') return again();
    if (S.d) { text(); return show(); }
    FSCrop.load().then(function (d) {
      if (!d || !d.regions) throw new Error('no crop levels');
      S.d = d; S.st = stories(d); text(); list(); show(true);
      var k = 0, wait = setInterval(function () { text(); if (++k > 40 || typeof _landingNino === 'function' && _landingNino()) clearInterval(wait); }, 500);   /* the El Nino file arrives later */
    }).catch(function () { $('instr-now').textContent = 'Today\'s crop levels did not load. Reload the page to try again.'; });
    if (!S.geo) fetch('data/geo/world.geojson').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (g) { shapes(g); show(); })
      .catch(function () { $('instr-map-labs').innerHTML = '<p class="instr-off">The map did not load. Reload the page to try again.</p>'; });
  };
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('#instr-stories button'); if (!b || +b.dataset.i === S.on) return;
    S.on = +b.dataset.i; list(); $('instr-stories').children[S.on].focus({ preventScroll: true }); show(true);
  });
  window.addEventListener('resize', function () { if (open()) show(); });
  window.FSLanding = { stories: stories, now: now };   // for tests/test_landing.cjs
  if (open()) window._fillLanding();
})();
