/* FoodShield - El Niño Ocean map: live sea-surface temperature anomaly (2026-12-15).
   Owner: "on the main sentinel satellite map sea temp use this same logic and design for the el nino tab, but better".
   Same product and pattern as the Sea temp layer in js/fs-satellite.js (OVERLAYS.sst, ninoBox): GHRSST MUR L4 daily
   anomaly from NASA GIBS over the Sentinel-2 cloudless ground, canvas colours decoded from the GIBS colour map, blue-white-red over -5 to +5 °C.
   Added here: a day scrubber over the last 90 GIBS days with play, the same day in 2023 (the last El Niño; GIBS keeps
   MUR anomalies only from 23 Jul 2019, so 1997 and 2015 cannot be drawn from it), and a small ONI plume (observed
   solid, CPC forecast dashed). The Niño 3.4 number is CPC's weekly value from data/enso.json, never read from tile colours.
   index.html calls FSEnsoSST.sync(map, on, opts); everything else lives here. */
(function () {
  'use strict';
  var GIBS = 'https://gibs.earthdata.nasa.gov';
  var LAYER = 'GHRSST_L4_MUR_Sea_Surface_Temperature_Anomalies', TMS = 'GoogleMapsCompatible_Level7', CM = 'GHRSST_Sea_Surface_Temperature_Anomalies';
  var RANGE = [-3, 3], TICKS = [-3, -1.5, 0, 1.5, 3], FIRST = '2019-07-23', DAYS = 90;
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var st = { map: null, on: false, dates: null, datesFailed: false, legend: null, date: null, layer: null, pending: null,
             cmp: false, timer: null, bar: null, opts: {} };

  function iso(d) { return d.toISOString().slice(0, 10); }
  function dtext(s) { if (!s) return ''; var d = new Date(s + 'T00:00:00Z'); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function sgn(v, d) { return (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(d == null ? 1 : d); }
  /* 2026-12-16: CPC's season letters in month words ("SON" is Sep-Nov) for the open view. */
  function seasonWords(s) { var N = ['DJF','JFM','FMA','MAM','AMJ','MJJ','JJA','JAS','ASO','SON','OND','NDJ'], M = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'], i = N.indexOf(String(s || '').slice(0, 3)); return i < 0 ? s : M[(i + 11) % 12] + '-' + M[(i + 1) % 12]; }
  function tileUrl(date) { return GIBS + '/wmts/epsg3857/best/' + LAYER + '/default/' + date + '/' + TMS + '/{z}/{y}/{x}.png'; }

  // Probe an ocean tile before attaching a layer. Cache successful dates for this page session.
  var probes = {}, legendPromise, CanvasTile;
  function resolveDate(date) {
    /* 2026-12-21: GIBS fills the newest 1-2 days tile by tile (a probe tile loads while neighbours 404), so start 4 days
       back, where the whole day is in. */
    if (!date) date = iso(new Date(Date.now() - 4 * 864e5));
    function probe(day, back) {
      if (!probes[day]) probes[day] = new Promise(function (resolve) {
        var img = new Image(), timer;
        function finish(ok) { clearTimeout(timer); img.onload = img.onerror = null; if (!ok) delete probes[day]; resolve(ok); }
        img.onload = function () { finish(true); };
        img.onerror = function () { finish(false); };
        timer = setTimeout(function () { finish(false); }, 8000);
        img.src = tileUrl(day).replace('{z}', '3').replace('{y}', '4').replace('{x}', '0');
      });
      return probes[day].then(function (ok) {
        if (ok) return day;
        return back < 7 ? probe(iso(new Date(Date.parse(day + 'T00:00:00Z') - 864e5)), back + 1) : null;
      });
    }
    return probe(date, 0);
  }
  function diverging(value) {
    /* 2026-12-21: neutral water is the dark page tone, not white, so on the dark site only real anomalies carry
       colour (a white midpoint lit the whole ocean). Ends: blue #4a8fd8 at -5 C, red #e0483c at +5 C; below 0.5 C reads as neutral,
       full colour at 5 C as in the key below, so the structure above 4 C shows. */
    var mid = [32, 36, 44], end = value < 0 ? [74, 143, 216] : [224, 72, 60], t = Math.max(0, Math.min(1, (Math.abs(value) - 0.5) / 4.5));
    return end.map(function (c, i) { return Math.round(mid[i] + (c - mid[i]) * t); });
  }
  function createLayer(date, options, legend) {
    if (!legend || !legend.entries) return L.tileLayer(tileUrl(date), options);
    CanvasTile = CanvasTile || L.TileLayer.extend({
      createTile: function (coords, done) {
        var canvas = document.createElement('canvas'), size = this.getTileSize(), img = new Image();
        var palette = this.options.palette, cache = palette.cache;
        canvas.width = size.x; canvas.height = size.y;
        img.crossOrigin = 'anonymous';
        img.onload = function () {
          var ctx = canvas.getContext('2d');
          try {
            ctx.drawImage(img, 0, 0, size.x, size.y);
            var pixels = ctx.getImageData(0, 0, size.x, size.y), data = pixels.data;
            for (var i = 0; i < data.length; i += 4) {
              if (!data[i + 3]) continue;
              var key = data[i] * 65536 + data[i + 1] * 256 + data[i + 2], colour = cache[key];
              if (!colour) {
                var best = Infinity, entry;
                palette.entries.forEach(function (e) {
                  var distance = Math.pow(data[i] - e.rgb[0], 2) + Math.pow(data[i + 1] - e.rgb[1], 2) + Math.pow(data[i + 2] - e.rgb[2], 2);
                  if (distance < best) { best = distance; entry = e; }
                });
                colour = cache[key] = diverging(entry.value);
              }
              data[i] = colour[0]; data[i + 1] = colour[1]; data[i + 2] = colour[2];
            }
            ctx.putImageData(pixels, 0, 0);
            canvas.dataset.ok = '1';
            done(null, canvas);
          } catch (e) { done(e, canvas); }
        };
        img.onerror = function () { done(new Error('SST tile unavailable'), canvas); };
        var src = this.getTileUrl(coords);
        canvas.dataset.src = src;   /* the gate and tests find the recoloured GIBS tile by this; data-ok flips once it is drawn */
        img.src = src;
        return canvas;
      }
    });
    return new CanvasTile(tileUrl(date), Object.assign({}, options, { palette: legend }));
  }

  /* ---------- dates: GIBS DescribeDomains (same call as fs-satellite.js) ---------- */
  function expand(domain) {
    var out = [];
    String(domain || '').split(',').forEach(function (part) {
      var p = part.trim().split('/'); if (p.length < 2) { if (/^\d{4}-\d{2}-\d{2}$/.test(p[0])) out.push(p[0]); return; }
      var step = /^P(\d+)D$/.exec(p[2] || 'P1D'); if (!step) return;
      for (var t = Date.parse(p[0].slice(0, 10) + 'T00:00:00Z'), end = Date.parse(p[1].slice(0, 10) + 'T00:00:00Z'); t <= end && out.length < 1200; t += (+step[1]) * 864e5) out.push(iso(new Date(t)));
    });
    return out.sort();
  }
  function loadDates() {
    if (st.dates) return Promise.resolve(st.dates);
    /* From 2023-11-01: the recent window and the 2023 comparison day come from one lookup. */
    var url = GIBS + '/wmts/epsg3857/best/1.0.0/' + LAYER + '/default/' + TMS + '/all/2023-11-01--' + iso(new Date()) + '.xml';
    return fetch(url).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }).then(function (x) {
      var m = /<Domain>([^<]*)<\/Domain>/.exec(x), all = expand(m && m[1]);
      if (!all.length) throw new Error('no dates');
      st.all = all;
      return resolveDate().then(function (date) {
        if (!date) throw new Error('no available tiles');
        st.dates = all.filter(function (day) { return day < date; }).concat(date).slice(-DAYS);
        return st.dates;
      });
    }).catch(function () { st.datesFailed = true; return []; });  /* not cached: the next sync retries */
  }

  /* ---------- legend from the GIBS colour map, cut to -3..+3 (as fs-satellite.js) ---------- */
  function loadLegend() {
    if (legendPromise) return legendPromise;
    legendPromise = fetch(GIBS + '/colormaps/v1.3/' + CM + '.xml').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }).then(function (x) {
      var doc = new DOMParser().parseFromString(x, 'text/xml'), maps = Array.prototype.slice.call(doc.getElementsByTagName('ColorMap'));
      var cm = maps.filter(function (m) { return m.getAttribute('units'); })[0] || maps[0]; if (!cm) throw new Error('no colour map');
      var ents = Array.prototype.slice.call(cm.getElementsByTagName('ColorMapEntry')).filter(function (e) { return e.getAttribute('transparent') !== 'true'; });
      var lo = function (e) { var v = /\[?\s*([-+0-9.eINF]+)\s*,/.exec(e.getAttribute('value') || ''); return v ? parseFloat(v[1]) : NaN; };
      var inr = ents.filter(function (e) { var k = lo(e); return isFinite(k) && k >= RANGE[0] && k <= RANGE[1]; });
      if (!inr.length) throw new Error('empty range');
      var stops = []; for (var j = 0; j < 24; j++) stops.push('rgb(' + inr[Math.round(j * (inr.length - 1) / 23)].getAttribute('rgb') + ')');
      var entries = ents.map(function (e) {
        var bounds = (e.getAttribute('value') || '').replace(/[\[\]()]/g, '').split(',').map(Number);
        var value = isFinite(bounds[0]) ? bounds[0] : bounds[1];
        return { rgb: e.getAttribute('rgb').split(',').map(Number), value: value };
      }).filter(function (e) { return isFinite(e.value) && e.rgb.length === 3 && e.rgb.every(isFinite); });
      if (!entries.length) throw new Error('empty palette');
      var cache = {};
      entries.forEach(function (e) { cache[e.rgb[0] * 65536 + e.rgb[1] * 256 + e.rgb[2]] = diverging(e.value); });
      st.legend = { ramp: 'linear-gradient(90deg,#4a8fd8,#20242c 45%,#20242c 55%,#e0483c)', entries: entries, cache: cache,
        range: [-5, 5], ticks: [-4, -2, 0, 2, 4], units: '°C' };
      return st.legend;
    }).catch(function () {
      // Preserve the original rainbow key when the XML cannot be read.
      st.legend = { ramp: 'linear-gradient(90deg,#0000ff,#00ffff,#00ff00,#ffff00,#ff0000)', failed: true };
      return st.legend;
    });
    return legendPromise;
  }

  /* ---------- the tile layer: the new day is added, the old one removed once the new tiles have loaded ---------- */
  /* 2026-12-22: blank sea looked like "no anomaly" while the tiles came in, so the map says it is loading. Held back
     0.3 s so that play and quick pans do not flicker. */
  function loading(on) {
    clearTimeout(st.loadTimer);
    if (!on) { if (st.loadNote) st.loadNote.remove(); st.loadNote = null; return; }
    if (st.loadNote) return;
    st.loadTimer = setTimeout(function () {
      if (!st.on || !st.map || st.loadNote) return;
      var n = st.loadNote = document.createElement('div'); n.className = 'fsmur-loading'; n.setAttribute('role', 'status'); n.textContent = 'Loading sea temperature';
      st.map.getContainer().appendChild(n);
    }, 300);
  }
  function ensurePane(m) {
    if (!m.getPane('ensoMur')) { var p = m.createPane('ensoMur'); p.style.zIndex = 381; p.style.pointerEvents = 'none'; }
  }
  function show(date) {
    var m = st.map, token = st.request = (st.request || 0) + 1;
    if (!m || !date || typeof L === 'undefined') return;
    resolveDate(date).then(function (available) {
      if (token !== st.request || !st.on || st.map !== m) return;
      if (!available) { loading(false); if (st.opts.onFail) st.opts.onFail(); return; }
      st.date = available; ensurePane(m);
      if (st.layer && m.hasLayer(st.layer)) m.removeLayer(st.layer);
      st.layer = createLayer(available, { pane: 'ensoMur', maxNativeZoom: 7, maxZoom: 19, crossOrigin: true, keepBuffer: 1, updateWhenIdle: true, className: 'fs-mur-tiles' }, st.legend);
      var lay = st.layer;
      lay.on('loading', function () { if (lay === st.layer) loading(true); }).on('load', function () { if (lay === st.layer) loading(false); });
      lay.addTo(m); renderBar();
      if (st.opts.onChange) try { st.opts.onChange(); } catch (e) {}
    });
  }
  function hide() {
    st.request = (st.request || 0) + 1;
    stop(); loading(false);
    if (st.map && st.layer && st.map.hasLayer(st.layer)) st.map.removeLayer(st.layer);
    st.layer = null;
    if (st.bar) st.bar.hidden = true;
  }

  /* ---------- play: every third day, so the warm tongue can be watched growing ---------- */
  function stop() { if (st.timer) { clearInterval(st.timer); st.timer = null; } var b = st.bar && st.bar.querySelector('.fsmur-play'); if (b) { b.textContent = '▶'; b.setAttribute('aria-label', 'Play the last 90 days'); } }
  function play() {
    if (st.timer) return stop();
    var d = st.dates || []; if (!d.length) return;
    st.cmp = false;
    var i = Math.max(0, d.indexOf(st.date)); if (i >= d.length - 1) i = 0;
    var b = st.bar.querySelector('.fsmur-play'); if (b) { b.textContent = '❚❚'; b.setAttribute('aria-label', 'Pause'); }
    st.timer = setInterval(function () { i = Math.min(d.length - 1, i + 3); show(d[i]); if (i >= d.length - 1) stop(); }, 700);
  }
  function sameDay2023() {
    var last = (st.dates || [])[st.dates.length - 1]; if (!last || !st.all) return null;
    var want = '2023' + last.slice(4);
    var have = st.all.filter(function (d) { return d <= want; }).pop();
    return have && have >= FIRST ? have : null;
  }

  /* ---------- the bar under the map ---------- */
  function plume() {
    var tr = (st.opts.trajectory || []).slice(-9), ol = (st.opts.outlook || []).filter(function (o) { return o.oni_equiv && typeof o.oni_equiv.median === 'number'; }).slice(0, 6);
    if (tr.length < 2) return '';
    var n = tr.length + ol.length, W = 300, H = 112, l = 26, r = 8, t = 10, b = 20;
    var vals = tr.map(function (p) { return p.anom; }).concat(ol.map(function (o) { return o.oni_equiv.hi; }), ol.map(function (o) { return o.oni_equiv.lo; }), [0]);
    var y0 = Math.floor(Math.min.apply(null, vals)), y1 = Math.ceil(Math.max.apply(null, vals));
    var x = function (i) { return l + i * (W - l - r) / (n - 1); }, y = function (v) { return t + (y1 - v) / (y1 - y0) * (H - t - b); };
    var obs = tr.map(function (p, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.anom).toFixed(1); }).join('');
    var k = tr.length - 1, fc = 'M' + x(k).toFixed(1) + ' ' + y(tr[k].anom).toFixed(1) + ol.map(function (o, j) { return 'L' + x(k + 1 + j).toFixed(1) + ' ' + y(o.oni_equiv.median).toFixed(1); }).join('');
    var band = ol.length ? 'M' + x(k).toFixed(1) + ' ' + y(tr[k].anom).toFixed(1) + ol.map(function (o, j) { return 'L' + x(k + 1 + j).toFixed(1) + ' ' + y(o.oni_equiv.hi).toFixed(1); }).join('') +
      ol.slice().reverse().map(function (o, j) { return 'L' + x(k + ol.length - j).toFixed(1) + ' ' + y(o.oni_equiv.lo).toFixed(1); }).join('') + 'Z' : '';
    var grid = ''; for (var v = y0; v <= y1; v++) grid += '<line x1="' + l + '" x2="' + (W - r) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" stroke="var(--grid,#2a3138)" stroke-width="' + (v === 0 ? 1 : .5) + '"/><text x="' + (l - 4) + '" y="' + (y(v) + 3).toFixed(1) + '" text-anchor="end">' + (v > 0 ? '+' : '') + v + '</text>';
    var lab = function (i, s) { return '<text x="' + x(i).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="' + (i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle') + '">' + s + '</text>'; };
    var last = ol.length ? ol[ol.length - 1] : null;
    /* 2026-12-16 rebuild (owner: no index names in the open view): plain labels; ONI and RONI are named in the aria label and the plume plate. */
    return '<figure class="fsmur-plume"><figcaption>Central Pacific, three-month average, °C: observed <b>solid</b> to ' + esc(seasonWords(tr[k].season) + ' ' + tr[k].year) + ' (' + sgn(tr[k].anom, 2) + '), NOAA forecast <b>dashed</b>' +
      (last ? ' to ' + esc(seasonWords(last.season) + ' ' + String(last.label || '').replace(/^\D*/, '')) + ' (' + sgn(last.oni_equiv.median, 1) + ')' : '') + '</figcaption>' +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="ONI observed through ' + esc(tr[k].season + ' ' + tr[k].year) + ' and CPC forecast, converted from RONI">' + grid +
      (band ? '<path d="' + band + '" fill="#8fb1cf" fill-opacity=".16"/>' : '') +
      '<path d="' + obs + '" fill="none" stroke="var(--warm,#e8913a)" stroke-width="2"/>' +
      (ol.length ? '<path d="' + fc + '" fill="none" stroke="#8fb1cf" stroke-width="2" stroke-dasharray="5 4"/>' : '') +
      '<circle cx="' + x(k).toFixed(1) + '" cy="' + y(tr[k].anom).toFixed(1) + '" r="3" fill="var(--warm,#e8913a)"/>' +
      lab(0, seasonWords(tr[0].season)) + lab(k, seasonWords(tr[k].season)) + (last ? lab(n - 1, seasonWords(last.season)) : '') + '</svg>' +
      '<p class="fsmur-note">Forecast issued ' + esc(/^\d{4}-\d{2}-\d{2}$/.test((ol[0] || {}).issued || '') ? dtext(ol[0].issued) : ((ol[0] || {}).issued || '')) + ', put on the same scale as the observed line; the band holds 9 in 10 outcomes. <a href="#enso-analog-anchor" class="fsmur-more">Full plume and past events</a></p></figure>';
  }
  function renderBar() {
    if (!st.bar) return;
    st.bar.hidden = !st.on;
    if (!st.on) return;
    var d = st.dates || [], i = d.indexOf(st.date), wk = st.opts.weekly || {}, leg = st.legend || {};
    var wkd = /^(\d{2})([A-Z]{3})(\d{4})$/.exec(wk.date || ''), wkText = wkd ? (+wkd[1]) + ' ' + wkd[2].charAt(0) + wkd[2].slice(1).toLowerCase() : '';
    var c23 = sameDay2023();
    var head = '<div class="fsmur-head"><span class="fsmur-stamp"><b>Sea surface, daily</b> · ' + (st.date ? 'as of ' + esc(dtext(st.date)) + (st.cmp ? ' <em class="fsmur-then">2023-24 El Niño</em>' : '') : st.datesFailed ? 'NASA GIBS did not answer; the map shows NOAA OISST instead' : 'loading dates from NASA GIBS') + '</span>' +
      /* 2026-12-16 (owner: "take away double stuff"): the four CPC boxes sit once, in the readout row under this bar. */
      '</div>';
    var range = leg.range || RANGE, ticks = leg.ticks || TICKS;
    var ramp = leg.ramp ? '<div class="fsmur-key"><span class="fsmur-ramp" style="background:' + leg.ramp + '"></span><span class="fsmur-ticks">' + ticks.map(function (t) {
      return '<i style="left:' + ((t - range[0]) / (range[1] - range[0]) * 100) + '%">' + (t === RANGE[0] ? '≤ ' + t : t === RANGE[1] ? '≥ +' + t : (t > 0 ? '+' : '') + t) + '</i>'; }).join('') + '</span><span class="fsmur-unit">°C against 2003-2014</span></div>' : '';
    var scrub = d.length ? '<div class="fsmur-scrub"><button type="button" class="fsmur-play" aria-label="Play the last 90 days">▶</button>' +
      '<input type="range" class="fsmur-range" min="0" max="' + (d.length - 1) + '" step="1" value="' + (st.cmp ? d.length - 1 : Math.max(0, i)) + '" aria-label="Day shown, last ' + d.length + ' days">' +
      '<span class="fsmur-ends"><i>' + esc(dtext(d[0])) + '</i><i>' + esc(dtext(d[d.length - 1])) + '</i></span>' +
      (c23 ? '<button type="button" class="fsmur-cmp' + (st.cmp ? ' is-on' : '') + '" aria-pressed="' + st.cmp + '">Same day, 2023</button>' : '') + '</div>' : '';
    st.bar.innerHTML = '<div class="fsmur-main">' + head + ramp + scrub +
      '<details class="fsmur-fold"><summary>About this layer</summary><ul>' +
      '<li>GHRSST MUR L4 (NASA JPL): satellites and buoys merged onto a 1 km grid each day, so there are no cloud gaps; via NASA GIBS, one day behind. Land and sea ice have no colour.</li>' +
      '<li>Anomaly against 2003-2014. CPC’s Niño 3.4 uses 1991-2020 and the ONI centred 30-year bases, so the map’s colours and the index numbers differ.</li>' +
      '<li>GIBS keeps this product from 23 Jul 2019, so the 1997-98 and 2015-16 peaks cannot be drawn from it; the Past El Niños stop shows them from NOAA OISST.</li>' +
      '<li>The box is Niño 3.4 (5°S-5°N, 170°W-120°W), the area NOAA uses to call El Niño.</li></ul></details></div>' + plume();
    var rg = st.bar.querySelector('.fsmur-range');
    if (rg) rg.addEventListener('input', function () { stop(); st.cmp = false; show(d[+rg.value]); });
    var pb = st.bar.querySelector('.fsmur-play'); if (pb) pb.addEventListener('click', play);
    var cb = st.bar.querySelector('.fsmur-cmp'); if (cb) cb.addEventListener('click', function () { stop(); st.cmp = !st.cmp; show(st.cmp ? sameDay2023() : d[d.length - 1]); });
    var mr = st.bar.querySelector('.fsmur-more'); if (mr) mr.addEventListener('click', function (e) { var tg = document.querySelector('.enso-oni-plate'); if (tg) { e.preventDefault(); tg.scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
  }
  function ensureBar(host) {
    if (st.bar && document.body.contains(st.bar)) return;
    var after = host && (host.closest('.enso-map-body') || host); if (!after || !after.parentNode) return;
    st.bar = document.createElement('div'); st.bar.className = 'fsmur-bar'; st.bar.id = 'enso-mur-bar'; st.bar.hidden = true;
    after.parentNode.insertBefore(st.bar, after.nextSibling);
    if (!document.getElementById('fsmur-css')) {
      var css = document.createElement('style'); css.id = 'fsmur-css';
      css.textContent = '.fsmur-bar{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:28px;padding:14px 24px 16px;border-top:1px solid var(--rule,#2a3138);font-size:13px;color:var(--t2,#b9b6ad)}' +
        '.fsmur-bar[hidden]{display:none}.fsmur-head{display:flex;flex-wrap:wrap;gap:6px 22px;align-items:baseline}.fsmur-stamp b,.fsmur-read b{color:var(--t1,#ebe9e2);font-weight:600}' +
        '.fsmur-read b{font-size:18px;font-variant-numeric:tabular-nums}.fsmur-read span{color:var(--t3,#8b8f94);font-size:12px;margin-left:4px}.fsmur-then{font-style:normal;color:var(--warm,#e8913a);margin-left:6px}' +
        '.fsmur-key{position:relative;margin:12px 0 18px;max-width:420px}.fsmur-ramp{display:block;height:8px;border-radius:2px}.fsmur-ticks{position:relative;display:block;height:14px}' +
        '.fsmur-ticks i{position:absolute;top:3px;transform:translateX(-50%);font-style:normal;font-size:11px;color:var(--t3,#8b8f94);font-variant-numeric:tabular-nums;white-space:nowrap}' +
        '.fsmur-unit{display:block;margin-top:4px;font-size:11px;color:var(--t3,#8b8f94)}' +
        '.fsmur-scrub{display:grid;grid-template-columns:auto minmax(0,1fr) auto;grid-template-rows:auto auto;gap:2px 12px;align-items:center}' +
        '.fsmur-play,.fsmur-cmp{background:none;border:1px solid var(--rule,#3a424b);color:var(--t1,#ebe9e2);font:inherit;font-size:12px;padding:5px 10px;cursor:pointer;min-height:30px}' +
        '.fsmur-play{min-width:36px}.fsmur-cmp.is-on{border-color:var(--warm,#e8913a);color:var(--warm,#e8913a)}.fsmur-play:focus-visible,.fsmur-cmp:focus-visible,.fsmur-range:focus-visible{outline:2px solid var(--warm,#e8913a);outline-offset:2px}' +
        '.fsmur-range{width:100%;accent-color:var(--warm,#e8913a)}.fsmur-ends{grid-column:2;display:flex;justify-content:space-between;font-size:11px;color:var(--t3,#8b8f94)}.fsmur-ends i{font-style:normal}' +
        '.fsmur-cmp{grid-column:3;grid-row:1}.fsmur-fold{margin-top:10px;font-size:12px}.fsmur-fold summary{cursor:pointer;color:var(--t2,#b9b6ad)}.fsmur-fold ul{margin:6px 0 0;padding-left:16px;max-width:72ch}' +
        '.fsmur-plume{margin:0}.fsmur-plume figcaption{font-size:12px;line-height:1.45;margin-bottom:4px}.fsmur-plume svg text{font-size:10px;fill:var(--t3,#8b8f94)}' +
        '.fsmur-note{font-size:11px;color:var(--t3,#8b8f94);margin:2px 0 0;line-height:1.4}.fsmur-note a{color:var(--t2,#b9b6ad)}' +
        '.fsmur-loading{position:absolute;left:50%;top:12px;transform:translateX(-50%);z-index:850;padding:4px 10px;background:rgba(11,16,23,.92);border:1px solid var(--rule,#3a424b);color:var(--t1,#ebe9e2);font-size:12px;pointer-events:none}@media (max-width:760px){.fsmur-loading{left:12px;top:auto;bottom:12px;transform:none}}' +
        '@media (max-width:760px){.fsmur-bar{grid-template-columns:1fr;gap:16px;padding:12px 14px}}';
      document.head.appendChild(css);
    }
  }

  /* ---------- entry point ---------- */
  window.FSEnsoSST = {
    resolveDate: resolveDate, createLayer: createLayer, loadLegend: loadLegend,
    /* map: the El Niño Leaflet map; on: Ocean lens, sea layer, Now view; opts: {host, weekly, trajectory, outlook, onChange}. */
    sync: function (map, on, opts) {
      st.opts = opts || {};
      if (map !== st.map) { if (st.layer && st.map && st.map.hasLayer(st.layer)) st.map.removeLayer(st.layer); st.layer = null; st.map = map; }
      st.on = !!(on && map);
      ensureBar(st.opts.host);
      if (!st.on) { hide(); return; }
      if (st.bar) st.bar.hidden = false;
      if (!st.layer) loading(true);
      Promise.all([loadDates(), loadLegend()]).then(function (r) {
        if (!st.on || st.map !== map) return;
        var d = r[0];
        if (!d.length) { loading(false); renderBar(); if (st.opts.onFail) st.opts.onFail(); return; }
        var want = st.date && (d.indexOf(st.date) >= 0 || st.cmp) ? st.date : d[d.length - 1];
        if (!st.layer || !map.hasLayer(st.layer) || want !== st.date) show(want); else renderBar();
      });
    },
    active: function () { return !!(st.on && st.layer && st.date); },
    caption: function () { return st.date ? { date: (st.cmp ? 'the same day in 2023, ' : 'daily, ') + dtext(st.date) + ', against 2003-2014', source: 'GHRSST MUR L4 via NASA GIBS' } : null; }
  };
})();
