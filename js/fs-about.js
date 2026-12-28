/* FoodShield - pictures on the About page and the topic list of Methodology (2026-12-28).
   story():    every growing region on one world map, with one flagged region followed to its three largest buyers; under it the
               satellite reading (data/crop_history.json), the chance (crop_signals.json) and the trade record (same file).
               The region is chosen by rule, never by hand: chance tested here, own province reading, buyers on record; the one with
               the most at stake comes first (FSEffect.byRisk). No such region: the map stays and says so.
   backtest(): data.chance_record as two charts: what followed each level, and which level stood before each size of loss.
   topics():   Methodology as a list beside one open topic; on a phone the topics stay folds. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var $ = function (id) { return document.getElementById(id); };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var day = function (s) { var d = new Date(String(s).slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? 'n/a' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  var mon = function (s) { return new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }); };
  var icon = function (k, n) { return window.FSWarnMap && FSWarnMap.icon ? FSWarnMap.icon(k, n) : ''; };
  var word = function (k) { return ((window.FSCrop && FSCrop.word) || {})[k] || k; };
  var col = function (k) { return ((window.FSCrop && FSCrop.colour) || {})[k] || '#8a887e'; };
  var go = function (href, tab, label) { return '<a href="' + esc((location.protocol === 'file:' ? '' : '/') + href) + '"' + (tab ? ' onclick="event.preventDefault();showTab(\'' + tab + '\')"' : '') + '>' + label + '</a>'; };
  var RANK = { alert: 3, warning: 2, monitor: 1 };
  var land = null;
  function geo() {
    return land || (land = fetch('data/geo/world.geojson').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (g) { return { type: 'FeatureCollection', features: g.features.filter(function (f) { return f.id !== 'ATA'; }) }; })
      .catch(function (e) { land = null; throw e; }));
  }
  function exportsOf(d, r) { var x = (d.country_crops[r.iso] || []).filter(function (y) { return y.crop === r.crop; })[0]; return (x && x.effect && x.effect.exports) || null; }
  function pick(d) {
    return d.regions.filter(function (r) {
      var c = r.chance, v = r.signals && r.signals.vhi, e = exportsOf(d, r);
      return RANK[r.level] && c && c.tested && c.here !== false && c.pct != null && v && v.scope === 'province' && e && e.t >= 10000 && !e.buyers_partial && (e.top || []).length;
    }).sort(window.FSEffect && FSEffect.byRisk ? FSEffect.byRisk : function (a, b) { return b.chance.pct - a.chance.pct; })[0] || null;
  }
  var placeOf = function (r) { return String(r.place || r.area || r.country).replace(/\s*\([^)]*\)/g, ''); };
  var cropOf = function (r) { return String(r.crop_label || r.crop).toLowerCase(); };
  var one = function (r) { return cropOf(r).replace(/(bean|nut|pea|lentil|banana)s$/, '$1'); };   /* "soybean exports" */
  var buyers = function (e) { return e.top.slice(0, 3).filter(function (b) { return b.share_pct >= 1; }); };

  /* ---------- the world map ---------- */
  function mapSvg(box, fc, d, r) {
    var W = Math.max(300, Math.round(box.clientWidth)), small = W < 620, pr = d3.geoNaturalEarth1().rotate([-11, 0]).fitWidth(W, { type: 'Sphere' }), path = d3.geoPath(pr);
    pr.translate([pr.translate()[0], pr.translate()[1] - pr([11, 67])[1]]);
    var H = Math.round(pr([11, -47])[1]);
    if (small && r) {   /* a phone shows the part of the world the lines cross */
      var P = buyers(exportsOf(d, r)).map(function (b) { return fc.features.filter(function (y) { return y.id === b.iso; })[0]; }).filter(Boolean).map(function (f) { return d3.geoCentroid(f); }).concat([[r.lon, r.lat]]);
      var lon = P.map(function (p) { return p[0]; }), w0 = Math.min.apply(null, lon), w1 = Math.max.apply(null, lon);
      H = Math.round(W * 0.7); pr.rotate([-(w0 + w1) / 2, 0]).fitExtent([[56, 40], [W - 44, H - 40]], { type: 'MultiPoint', coordinates: P });
      if (pr.scale() > W / 2) pr.scale(W / 2).translate([W / 2, H / 2]).center([0, 0]);
    }
    var dots = { none: '', watch: '' }, marks = '', n = small ? 7 : 11;
    d.regions.forEach(function (x) {
      if (x.lat == null || x.lon == null || x === r) return;
      var p = pr([x.lon, x.lat]), k = RANK[x.level] ? x.level : x.level === 'watch' ? 'watch' : 'none'; if (p[1] < 0 || p[1] > H || p[0] < 0 || p[0] > W) return;
      if (k in dots) { dots[k] += 'M' + p[0].toFixed(1) + ' ' + p[1].toFixed(1) + 'h0'; return; }
      marks += '<g data-k="' + RANK[k] + '" transform="translate(' + (p[0] - n / 2).toFixed(1) + ' ' + (p[1] - n / 2).toFixed(1) + ')"><title>' + esc(cap(cropOf(x)) + ', ' + placeOf(x) + ', ' + x.country + ': ' + word(k)) + '</title>' + icon(k, n) + '</g>';
    });
    var lines = '', labels = [];
    if (r) {
      var a = pr([r.lon, r.lat]), e = exportsOf(d, r);
      buyers(e).forEach(function (b) {
        var f = fc.features.filter(function (y) { return y.id === b.iso; })[0]; if (!f) return;
        /* the largest piece of the country, so France is not drawn off Africa */
        var g = f.geometry, best = g.type !== 'MultiPolygon' ? g : g.coordinates.map(function (c) { return { type: 'Polygon', coordinates: c }; }).sort(function (x, y) { return path.area(y) - path.area(x); })[0];
        var c = path.centroid(best), mx = (a[0] + c[0]) / 2, my = (a[1] + c[1]) / 2 - Math.abs(c[0] - a[0]) * 0.13;
        lines += '<path class="fa-arc" d="M' + a[0].toFixed(1) + ' ' + a[1].toFixed(1) + 'Q' + mx.toFixed(1) + ' ' + my.toFixed(1) + ' ' + c[0].toFixed(1) + ' ' + c[1].toFixed(1) + '"/><circle class="fa-end" cx="' + c[0].toFixed(1) + '" cy="' + c[1].toFixed(1) + '" r="3"/>';
        labels.push({ x: c[0], y: c[1] - 10, t: b.name + ' ' + Math.round(b.share_pct) + '%', end: 'middle' });
      });
      var right = a[0] < W * 0.24;
      labels.push({ x: a[0] + (right ? 14 : -14), y: a[1] + 1, t: cap(cropOf(r)) + ',', t2: placeOf(r), end: right ? 'start' : 'end', main: 1 });
      labels.sort(function (p, q) { return p.y - q.y; }).forEach(function (l, i) {
        for (var j = 0; j < i; j++) { var o = labels[j]; if (Math.abs(o.x - l.x) < 90 && l.y - o.y < 17) l.y = o.y + 34; }
      });
      marks += '<g transform="translate(' + (a[0] - 9) + ' ' + (a[1] - 9) + ')">' + icon(r.level, 18) + '</g>';
    }
    var line2 = small ? 14 : 17;
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="' + esc('World map of ' + d.regions.length + ' growing regions by level.' + (r ? ' ' + cap(cropOf(r)) + ' in ' + placeOf(r) + ', ' + r.country + ', at ' + word(r.level) + ', with lines to ' + buyers(exportsOf(d, r)).map(function (b) { return b.name; }).join(', ') + '.' : '')) + '">' +
      '<path class="fa-land" d="' + path(fc) + '"/><path class="fa-dot" d="' + dots.none + '"/><path class="fa-dot is-w" style="stroke:' + col('watch') + '" d="' + dots.watch + '"/>' + lines + marks +
      labels.map(function (l) { return '<text class="fa-lab' + (l.main ? ' is-m' : '') + '" text-anchor="' + l.end + '" x="' + l.x.toFixed(1) + '" y="' + l.y.toFixed(1) + '">' + esc(l.t) + (l.t2 ? '<tspan x="' + l.x.toFixed(1) + '" dy="' + line2 + '">' + esc(l.t2) + '</tspan>' : '') + '</text>'; }).join('') + '</svg>';
  }

  /* ---------- the reading: this season against 1991-2020 ---------- */
  function readingSvg(box, pts) {
    var W = Math.max(260, Math.round(box.clientWidth)), H = 148, R = 74, B = 20, xs = [];
    pts.forEach(function (p) { [p[1], p[3], p[4]].forEach(function (v) { if (v != null) xs.push(v); }); });
    var lo = Math.max(0, Math.floor((Math.min.apply(null, xs) - 1) / 10) * 10), hi = Math.min(100, Math.ceil((Math.max.apply(null, xs) + 1) / 10) * 10), n = pts.length;
    var X = function (i) { return 22 + i / (n - 1) * (W - R - 22); }, Y = function (v) { return 6 + (hi - v) / (hi - lo) * (H - B - 6); };
    var line = function (k) { var s = '', on = false; pts.forEach(function (p, i) { if (p[k] == null) { on = false; return; } s += (on ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(p[k]).toFixed(1); on = true; }); return s; };
    var full = pts.map(function (p, i) { return [i, p[3], p[4]]; }).filter(function (p) { return p[1] != null && p[2] != null; });
    var band = full.length > 1 ? '<path class="fa-band" d="M' + full.map(function (p) { return X(p[0]).toFixed(1) + ' ' + Y(p[2]).toFixed(1); }).join('L') + 'L' + full.slice().reverse().map(function (p) { return X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1); }).join('L') + 'Z"/>' : '';
    var li = n - 1; while (li > 0 && pts[li][1] == null) li--;
    var last = pts[li], ya = Y(last[1]), yb = last[2] == null ? null : Y(last[2]);
    if (yb != null && Math.abs(ya - yb) < 17) { var m = (ya + yb) / 2, s = ya >= yb ? 1 : -1; ya = m + s * 8.5; yb = m - s * 8.5; }
    var ticks = '', prev = ''; pts.forEach(function (p, i) { var t = mon(p[0]); if (t !== prev && i && X(i) < W - R - 18) ticks += '<text x="' + X(i).toFixed(1) + '" y="' + (H - 4) + '">' + t + '</text>'; prev = t; });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="' + esc('Plant health by week, ' + day(pts[0][0]) + ' to ' + day(last[0]) + '. Now ' + Math.round(last[1]) + (last[2] != null ? ', normal ' + Math.round(last[2]) : '') + '.') + '"><g class="fa-ax"><path d="M22 ' + Y(lo) + 'H' + (W - R) + '"/><text x="0" y="' + (Y(hi) + 8) + '">' + hi + '</text><text x="0" y="' + (Y(lo) + 1) + '">' + lo + '</text>' + ticks + '</g>' + band +
      '<path class="fa-nl" d="' + line(2) + '"/><path class="fa-l" d="' + line(1) + '"/><circle class="fa-now" cx="' + X(li).toFixed(1) + '" cy="' + Y(last[1]).toFixed(1) + '" r="4"/>' +
      '<text class="fa-v" x="' + (X(li) + 11).toFixed(1) + '" y="' + (ya + 4).toFixed(1) + '">now ' + Math.round(last[1]) + '</text>' + (yb == null ? '' : '<text class="fa-v is-n" x="' + (X(li) + 11).toFixed(1) + '" y="' + (yb + 4).toFixed(1) + '">usual ' + Math.round(last[2]) + '</text>') +
      '<path class="fa-x" d="M0 6V' + (H - B) + '"/></svg><output class="fa-read" aria-hidden="true"></output>';
  }
  function hover(box, pts) {
    var svg = box.querySelector('svg'), x = svg.querySelector('.fa-x'), o = box.querySelector('.fa-read'), W = svg.viewBox.baseVal.width;
    svg.onpointermove = function (ev) {
      var q = svg.getBoundingClientRect(), i = Math.max(0, Math.min(pts.length - 1, Math.round(((ev.clientX - q.left) / q.width * W - 22) / (W - 96) * (pts.length - 1)))), p = pts[i];
      x.setAttribute('transform', 'translate(' + (22 + i / (pts.length - 1) * (W - 96)) + ' 0)'); x.style.opacity = 1;
      o.textContent = 'Week to ' + day(p[0]) + ': ' + (p[1] == null ? 'no reading' : Math.round(p[1])) + (p[2] != null ? ', usual ' + Math.round(p[2]) : '');
    };
    svg.onpointerleave = function () { x.style.opacity = 0; o.textContent = ''; };
  }

  function draw(box, fn) {   /* draws now and again when the width changes; a hidden page has no width yet */
    var w = 0, run = function () { var c = Math.round(box.clientWidth); if (c && c !== w) { w = c; fn(); } };
    run(); if (window.ResizeObserver) new ResizeObserver(run).observe(box);
  }

  function story(d) {
    var el = $('ab-story'); if (!el || el.dataset.done) return; el.dataset.done = '1';
    var r = pick(d), e = r && exportsOf(d, r), n = {};
    d.regions.forEach(function (x) { n[x.level] = (n[x.level] || 0) + 1; });
    var html = '<h3 class="ab-h" id="ab-story-h">' + (r ? 'One flagged region, followed to its buyers' : 'Every growing region, by level') + '</h3>' +
      '<p class="ab-lede">Each mark is one crop in one growing region.' + (r ? ' The lines run from ' + esc(cropOf(r)) + ' in ' + esc(placeOf(r)) + ' to the largest buyers of ' + esc(r.country) + '\'s ' + esc(cropOf(r)) + ', with the share each one takes.' : ' No region with a tested chance and buyers on record is flagged today, so none is followed here.') + '</p>' +
      '<div class="fa-map"></div><div class="fa-key">' + (window.FSWarnMap && FSWarnMap.levels ? FSWarnMap.levels(n) : '') + '<span class="fa-kn"><i></i>No flag</span><span class="fa-part">Counts are for the whole world. The map shows part of it.</span><span class="fa-src">FoodShield crop levels, ' + esc(day(d.as_of_date)) + '</span></div>';
    if (r) {
      var c = r.chance, v = r.signals.vhi, B = buyers(e), why = String(r.step_reason || '').replace(/^(About |Under |Over )?\d+% chance of a poor harvest, usual (here|for this crop) is (under |over )?\d+%\.\s*/, '');
      var pct = window.FSEffect && FSEffect.pctWord ? FSEffect.pctWord : function (x) { return x + '%'; };
      html += '<div class="fa-3"><div><h4>Satellites read the plants</h4><p>Plant health here is <b>' + Math.round(v.value) + ' of 100</b>.' + (v.normal != null ? ' Usual for this week is ' + Math.round(v.normal) + '.' : '') + '</p><div class="fa-ch"><p class="ab-nodata">Loading the weekly readings…</p></div>' +
        '<p class="fa-s">Average of the province\'s cropland. Dashed: the 1991-2020 median; band: the middle 60% of those years. ' + esc(v.source) + ', week to ' + esc(day(v.as_of)) + '.</p></div>' +
        '<div><h4>Past seasons turn it into a chance</h4><p><b>' + esc(cap(pct(c.pct))) + '</b> chance of a poor harvest.' + (c.usual_pct != null ? ' Usual ' + (c.usual_basis === 'crop' ? 'for this crop' : 'here') + ' is ' + esc(pct(c.usual_pct)) + '.' : '') + '</p>' +
        '<div class="fa-m" aria-hidden="true"><span style="background:' + col(r.level) + ';width:' + Math.min(100, c.pct) + '%"></span>' + (c.usual_pct != null ? '<u style="left:' + c.usual_pct + '%"></u><em style="left:' + c.usual_pct + '%">usual ' + c.usual_pct + '%</em>' : '') + '<small>0%</small><small>100%</small></div>' +
        '<p class="fa-lv">' + icon(r.level, 16) + '<b>' + esc(word(r.level)) + '</b></p><p class="fa-w">' + esc(why) + '</p>' +
        '<p class="fa-s">Harvest ' + esc(r.next_harvest || 'date not on file') + '. Poor: a yield more than 10% below the region\'s trend. Chance as of ' + esc(day(c.as_of || r.as_of)) + '.</p></div>' +
        '<div><h4>Trade records show who buys</h4><p>' + esc(r.country) + (e.world_pct >= 1 ? ' sells <b>' + Math.round(e.world_pct) + '%</b> of world ' + esc(one(r)) + ' exports.' : ' sells ' + esc(FSEffect.mt(e.t)) + ' of ' + esc(cropOf(r)) + ' abroad.') + (r.share_of_national != null ? ' This region holds ' + (r.share_of_national < 10 ? r.share_of_national : Math.round(r.share_of_national)) + '% of its ' + esc(one(r)) + ' area.' : '') + '</p>' +
        '<ul class="fa-b">' + B.map(function (b) { return '<li><span>' + (typeof fsCountryLink === 'function' ? fsCountryLink(b.iso, b.name) : esc(b.name)) + '</span><b>' + Math.round(b.share_pct) + '%</b><i aria-hidden="true"><s style="width:' + Math.min(100, b.share_pct) + '%"></s></i>' + (b.need_pct ? '<small>' + Math.round(Math.min(100, b.need_pct)) + '% of all the ' + esc(cropOf(r)) + ' it imports</small>' : '') + '</li>'; }).join('') + '</ul>' +
        '<p class="fa-s">Bars: share of ' + esc(r.country) + '\'s exports in ' + esc(e.year) + ', ' + esc(e.buyers_source) + '.' + (e.season ? ' World share: ' + esc(e.source) + ', season ' + esc(e.season) + (e.kind ? ' (' + esc(e.kind) + ')' : '') + '.' : '') + ' This is exposure, not lost supply.' + '</p></div></div>' +
        '<p class="fa-go">' + go('?tab=map&region=' + encodeURIComponent(r.id), '', 'Open this region on the map') + go('?tab=warning', 'warning', 'All flagged regions') + '</p>';
    }
    el.innerHTML = html;
    var box = el.querySelector('.fa-map');
    geo().then(function (fc) { draw(box, function () { box.innerHTML = mapSvg(box, fc, d, r); }); }).catch(function () { box.innerHTML = '<p class="ab-nodata">The map outline did not load.</p>'; });
    if (!r) return;
    var ch = el.querySelector('.fa-ch'), none = function () { ch.innerHTML = '<p class="ab-nodata">The weekly readings did not load.</p>'; };
    if (!window.FSRegionView) return none();
    FSRegionView.load().then(function (h) {
      var k = (h.regions || {})[r.id], s = k && (h.vhi || {})[k.vhi], pts = (s && s.points) || [];
      if (pts.filter(function (p) { return p[1] != null; }).length < 2) return none();
      draw(ch, function () { ch.innerHTML = readingSvg(ch, pts); hover(ch, pts); });
    }).catch(none);
  }

  /* ---------- the backtest ---------- */
  function backtest(R) {
    var L = R.levels || {}, K = ['alert', 'warning', 'monitor', 'watch', 'none'];
    var left = K.filter(function (k) { return L[k]; }).map(function (k) {
      return '<li><span>' + (k === 'none' ? '' : icon(k, 13)) + esc(word(k)) + '</span><i class="ab-bar" aria-hidden="true"><i style="width:' + L[k].poor_pct + '%"></i><u style="left:' + R.usual_pct + '%"></u></i><b>' + L[k].poor_pct + '%</b></li>';
    }).join('');
    var T = (R.by_loss || []).filter(function (x) { return !(x.from_pct === 20 && x.to_pct === 100); });
    var right = T.map(function (x) {
      var no = 100 - x.flag_pct - (x.monitor_pct || 0) - x.watch_pct, S = [['warning', x.flag_pct, 'Warning or Alert'], ['monitor', x.monitor_pct || 0, word('monitor')], ['watch', x.watch_pct, word('watch')], ['none', no, word('none')]];
      return '<li><span>' + (x.to_pct === 100 ? 'More than ' + x.from_pct + '%' : x.from_pct + '-' + x.to_pct + '%') + ' below<small>' + Number(x.poor).toLocaleString('en-GB') + ' harvests</small></span><i class="fa-st" role="img" aria-label="' + esc(S.map(function (s) { return s[2] + ' ' + s[1] + '%'; }).join(', ')) + '">' + S.map(function (s) { return s[1] > 0 ? '<i class="is-' + s[0] + '" style="flex:' + s[1] + ' 1 0">' + (s[1] >= 9 ? s[1] + '%' : '') + '</i>' : ''; }).join('') + '</i></li>';
    }).join('');
    return '<div class="fa-2"><figure><figcaption>After each level, how often the harvest was poor</figcaption><ul class="fa-h">' + left + '</ul><p class="fa-s">White line: ' + R.usual_pct + '% of all seasons ended poor.</p></figure>' +
      (T.length ? '<figure><figcaption>Before each loss, what the site would have shown</figcaption><ul class="fa-h is-s">' + right + '</ul><p class="fa-s fa-sk"><span class="is-warning"></span>Warning or Alert <span class="is-monitor"></span>' + esc(word('monitor')) + ' <span class="is-watch"></span>' + esc(word('watch')) + ' <span class="is-none"></span>' + esc(word('none')) + '</p></figure>' : '') + '</div>';
  }

  /* ---------- Methodology: a list of topics beside the open one ---------- */
  function topics(el) {
    var L = Array.prototype.filter.call(el.querySelectorAll('.meth-acc[id]'), function (x) { return x.parentNode === el.querySelector('.mth-main'); }), nav = el.querySelector('.mth-nav');
    if (!nav || !L.length) return;
    var wide = window.matchMedia('(min-width: 901px)'), all = false;
    nav.innerHTML = L.map(function (x) { return '<button type="button" data-t="' + x.id + '" aria-controls="' + x.id + '">' + x.querySelector('.meth-acc-title').innerHTML + '</button>'; }).join('') + '<button type="button" class="mth-all" aria-pressed="false">Show all on one page</button>';
    var mark = function (id) { nav.querySelectorAll('[data-t]').forEach(function (b) { b.toggleAttribute('aria-current', !all && b.dataset.t === id); if (!all && b.dataset.t === id) b.setAttribute('aria-current', 'true'); }); };
    var only = function (x) { L.forEach(function (y) { if (y !== x) y.open = false; }); x.open = true; mark(x.id); };
    L.forEach(function (x) {
      /* any opener counts, also a link from another page that sets .open */
      x.addEventListener('toggle', function (ev) { if (ev.target === x && x.open && wide.matches && !all) only(x); });
      x.querySelector('summary').addEventListener('click', function (ev) { if (wide.matches) ev.preventDefault(); });
    });
    nav.addEventListener('click', function (ev) {
      var b = ev.target.closest('button'); if (!b) return;
      if (b.dataset.t) {
        var x = $(b.dataset.t);
        if (all) x.scrollIntoView({ block: 'start' });
        else { only(x); if (el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' }); }
        return;
      }
      all = !all; b.setAttribute('aria-pressed', all); b.textContent = all ? 'Show one topic' : 'Show all on one page';
      if (all) { L.forEach(function (y) { y.open = true; }); mark(''); } else only(L[0]);
    });
    if (topics.off) topics.off();   // the page is drawn again on every visit
    var pick = function () { if (wide.matches && !all) only(L.filter(function (y) { return y.open; })[0] || L[0]); };
    var tab = function () { L.forEach(function (x) { x.querySelector('summary').tabIndex = wide.matches ? -1 : 0; }); }; tab();
    wide.addEventListener('change', pick); wide.addEventListener('change', tab);
    topics.off = function () { wide.removeEventListener('change', pick); wide.removeEventListener('change', tab); };
    only(L.filter(function (y) { return y.open; })[0] || L[0]);
  }

  window.FSAbout = { story: story, backtest: backtest, topics: topics };
})();
