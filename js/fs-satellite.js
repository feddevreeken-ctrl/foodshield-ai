/* FoodShield - map modes on the Explore map: Risk score | Satellite | Early warning (2026-12-14).
   Satellite: EOX Sentinel-2 cloudless, NASA GIBS daily true colour or OpenStreetMap as the ground, one NASA GIBS
   data overlay at a time (layer ids, tile matrix sets and dates checked against the GIBS EPSG:3857 "best"
   GetCapabilities on 2026-12-14; dates are re-read at runtime from GIBS DescribeDomains), legends built from the
   GIBS colour maps. Early warning: the crop regions of data/early_warning.json, coloured by level.
   State is shareable: ?tab=global&mode=satellite&layer=ndvi&date=YYYY-MM-DD. */
(function () {
  'use strict';
  var GIBS = 'https://gibs.earthdata.nasa.gov';
  var GIBS_TILE = GIBS + '/wmts/epsg3857/best/{layer}/default/{time}/{tms}/{z}/{y}/{x}.{ext}';
  var GIBS_CREDIT = 'Imagery: <a href="https://earthdata.nasa.gov/gibs" target="_blank" rel="noopener">NASA GIBS</a>, part of NASA ESDIS';

  /* One data overlay at a time. basis: observed | modelled. */
  var OVERLAYS = {
    ndvi:  { id: 'VIIRS_NOAA20_NDVI_8Day', tms: 'GoogleMapsCompatible_Level8', ext: 'png', cm: 'MODIS_NDVI',
             name: 'Vegetation', long: 'Vegetation greenness (NDVI)', basis: 'observed', basisText: 'Observed by satellite',
             note: 'Rolling 8-day composite ending on the date. Greener means more live vegetation; clouds and snow leave gaps.',
             credit: 'VIIRS NOAA-20 NDVI, rolling 8-day, via NASA GIBS', noReading: 'No reading: snow, cloud or polar night' },
    lst:   { id: 'MODIS_Aqua_Land_Surface_Temp_Day', tms: 'GoogleMapsCompatible_Level7', ext: 'png', cm: 'MODIS_Land_Surface_Temp',
             name: 'Heat', long: 'Land surface temperature, day', basis: 'observed', basisText: 'Observed by satellite', kelvin: true,
             note: 'Temperature of the ground surface at the early-afternoon overpass, not air temperature. Clouds leave gaps.',
             credit: 'MODIS Aqua land surface temperature (day), via NASA GIBS', noReading: 'No reading: cloud, or no daytime pass (polar night)' },
    soil:  { id: 'SMAP_L4_Analyzed_Root_Zone_Soil_Moisture', tms: 'GoogleMapsCompatible_Level6', ext: 'png', cm: 'SMAP_Analyzed_Soil_Moisture',
             name: 'Soil moisture', long: 'Root-zone soil moisture, 0-100 cm', basis: 'modelled', basisText: 'Modelled from satellite data',
             note: 'NASA land model with SMAP satellite readings assimilated (SMAP Level 4), 12:00 UTC. A model value, not a direct reading.',
             credit: 'SMAP L4 analysed root-zone soil moisture, via NASA GIBS', noReading: 'No reading: outside the model land mask (ice, open water)' },
    rain:  { id: 'IMERG_Precipitation_Rate', tms: 'GoogleMapsCompatible_Level6', ext: 'png', cm: 'GPM_Precipitation_Rate',
             name: 'Rain', long: 'Rain rate, daily', basis: 'observed', basisText: 'Satellite estimate',
             note: 'GPM IMERG rain estimate merged from several satellites, shown as a rate in mm per hour. Light rain below 0.1 mm/h is not drawn.',
             credit: 'GPM IMERG precipitation rate, via NASA GIBS', noReading: 'No colour: no rain, or under 0.1 mm/h' },
    fires: { id: 'VIIRS_NOAA20_Thermal_Anomalies_375m_All', wms: true, name: 'Fires', long: 'Active fires and hot spots',
             basis: 'observed', basisText: 'Observed by satellite', swatches: [['#ef2727', 'Fire or thermal anomaly, 375 m pixel']],
             note: 'Hot spots detected on the date, day and night passes. Includes crop-residue burning and gas flares, so a dot is not a wildfire by itself.',
             credit: 'VIIRS NOAA-20 thermal anomalies 375 m (FIRMS), via NASA GIBS', noReading: 'No dot: no fire seen (cloud also hides fires)' },
    flood: { id: 'VIIRS_Combined_Flood_2-Day', tms: 'GoogleMapsCompatible_Level9', ext: 'png', cm: 'MODIS_Flood',
             name: 'Floods', long: 'Flood and surface water, 2-day', basis: 'observed', basisText: 'Observed by satellite',
             note: 'Water seen over the two days ending on the date, against normal water. Cloud and terrain shadow can read as water.',
             credit: 'VIIRS NOAA-20 + NOAA-21 combined flood, 2-day, via NASA GIBS', noReading: 'No colour: no flood water seen, cloud, or too few clear views',
             /* GIBS paints "insufficient data" as grey 175,175,175 in 10° product tiles, which read as broken map tiles;
                those pixels are cleared so they show as the same flat no-reading ground as every other layer. */
             drop: [175, 175, 175], dropLabel: 'Insufficient Data' },
  };
  var OVERLAY_ORDER = ['ndvi', 'lst', 'soil', 'rain', 'fires', 'flood'];
  /* Ground layers. maxNative: deepest real tile level; max: how far the map may zoom on it. */
  var BASES = {
    s2:    { label: 'Sentinel-2 cloudless', short: 'Sentinel-2',
             url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg', maxNative: 14, max: 17,
             attribution: 'EOX', credit: '<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless by EOX</a> - Contains modified Copernicus Sentinel data 2024 (CC BY-NC-SA 4.0)',
             asOf: '2024 cloud-free composite' },
    daily: { label: 'NASA daily true colour', short: 'NASA daily', gibs: 'VIIRS_NOAA20_CorrectedReflectance_TrueColor',
             tms: 'GoogleMapsCompatible_Level9', ext: 'jpeg', maxNative: 9, max: 12, attribution: 'NASA GIBS', credit: GIBS_CREDIT + ' - VIIRS NOAA-20 corrected reflectance' },
    osm:   { label: 'OpenStreetMap streets', short: 'Streets', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxNative: 19, max: 19,
             attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors', credit: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors (ODbL)' },
  };
  var LABELS = { url: 'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
                 attribution: 'Esri', credit: 'Labels: Esri World Boundaries and Places' };
  var LEVELS = { alert: { c: '#c44b3c', t: 'Alert' }, warning: { c: '#d27a3e', t: 'Warning' }, watch: { c: '#c9a957', t: 'Watch' }, none: { c: '#8a887e', t: 'No flag' }, no_data: { c: '#6b6b6b', t: 'No data' } };
  var RISK_MAX = 6;

  /* 2026-12-15: flat ground under data layers, the Sources popover, the no-reading swatch. */
  (function () {
    var st = document.createElement('style'); st.id = 'fs-satellite-styles-2';
    st.textContent = '#map-canvas.fs-sat-flat .leaflet-fsSatBase-pane{visibility:hidden;}' +
      '#map-canvas.fs-sat-flat #map{background:#26282c !important;}' +
      '.fssat-srcbtn{background:none;border:0;padding:0 2px;color:var(--accent);font:inherit;cursor:pointer;}' +
      '.fssat-srcbtn:focus-visible{outline:2px solid var(--accent);}' +
      '#sat-credits{position:absolute;right:18px;bottom:66px;z-index:1001;width:320px;max-width:calc(100% - 36px);box-sizing:border-box;background:var(--bg2);border:1px solid var(--b2);border-radius:3px;padding:9px 12px;font:11px/1.5 Geist,sans-serif;color:var(--t2);box-shadow:var(--shadow-md);}' +
      '#sat-credits[hidden]{display:none;}#sat-credits ul{margin:6px 0 0;padding-left:16px;}#sat-credits li{margin-bottom:4px;}#sat-credits a{color:var(--accent);}' +
      '.fssat-x{background:none;border:1px solid var(--b2);color:var(--t1);width:24px;height:24px;border-radius:3px;cursor:pointer;}' +
      '.fssat-nr{margin-top:6px;}';
    document.head.appendChild(st);
  })();
  var S = { mode: 'risk', base: 's2', overlay: null, date: {}, dates: {}, opacity: 0.85, score: 0, labels: true,
            layers: {}, legends: {}, ew: null, ewLayer: null, ewErr: null, open: null, imgUnder: false };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var iso = function (d) { return d.toISOString().slice(0, 10); };
  var fmtDate = function (s) { var d = new Date(s + 'T00:00:00Z'); return isNaN(d) ? s : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  var map = function () { return window.Globe && Globe.state && Globe.state.map; };

  /* ---------- dates: GIBS DescribeDomains, last 120 days ---------- */
  function domainUrl(o) {
    var to = new Date(), from = new Date(Date.now() - 120 * 864e5);
    var tms = o.tms || 'GoogleMapsCompatible_Level8';
    return GIBS + '/wmts/epsg3857/best/1.0.0/' + o.id + '/default/' + tms + '/all/' + iso(from) + '--' + iso(to) + '.xml';
  }
  function expand(domain) {
    var out = [];
    String(domain || '').split(',').forEach(function (part) {
      var p = part.trim().split('/'); if (p.length < 2) { if (/^\d{4}-\d{2}-\d{2}$/.test(p[0])) out.push(p[0]); return; }
      var step = /^P(\d+)D$/.exec(p[2] || 'P1D'); if (!step) return;
      for (var t = Date.parse(p[0].slice(0, 10) + 'T00:00:00Z'), end = Date.parse(p[1].slice(0, 10) + 'T00:00:00Z'); t <= end && out.length < 400; t += (+step[1]) * 864e5) out.push(iso(new Date(t)));
    });
    return out.sort();
  }
  function loadDates(key, o) {
    if (S.dates[key]) return Promise.resolve(S.dates[key]);
    return fetch(domainUrl(o)).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }).then(function (x) {
      var m = /<Domain>([^<]*)<\/Domain>/.exec(x), list = expand(m && m[1]).slice(-120);
      if (!list.length) throw new Error('no dates');
      S.dates[key] = list; return list;
    }).catch(function (e) { var f = []; f.failed = String(e.message || e); return f; });  /* 2026-12-15: a failed lookup is not cached; the next switch retries */
  }
  /* Daily swath layers (true colour, LST, fires, floods) fill in as the satellites pass, so a file dated today (UTC) is
     partial: the default is the newest complete day. Composites that end yesterday keep their newest date. */
  function defaultDate(key, list) {
    if (!list.length) return null;
    var last = list[list.length - 1];
    return last >= iso(new Date()) && list.length > 1 ? list[list.length - 2] : last;
  }

  /* ---------- legends from GIBS colour maps ---------- */
  function loadLegend(key, o) {
    if (S.legends[key] || !o.cm) return Promise.resolve(S.legends[key]);
    return fetch(GIBS + '/colormaps/v1.3/' + o.cm + '.xml').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }).then(function (x) {
      var doc = new DOMParser().parseFromString(x, 'text/xml'), maps = Array.prototype.slice.call(doc.getElementsByTagName('ColorMap'));
      var cm = maps.filter(function (m) { return m.getAttribute('units'); })[0] || maps.filter(function (m) { return !/no data|classif/i.test(m.getAttribute('title') || ''); })[0];
      if (!cm) throw new Error('no colour map');
      var leg = cm.getElementsByTagName('Legend')[0], type = leg && leg.getAttribute('type');
      var ents = Array.prototype.slice.call(cm.getElementsByTagName('ColorMapEntry')).filter(function (e) { return e.getAttribute('transparent') !== 'true'; });
      var rgb = function (e) { return 'rgb(' + e.getAttribute('rgb') + ')'; };
      if (type === 'classification' || ents.length <= 8) {
        var le = Array.prototype.slice.call((leg || cm).getElementsByTagName('LegendEntry'));
        var shown = ents.map(function (e) { return e.getAttribute('rgb'); });
        S.legends[key] = { swatches: le.filter(function (e) { return shown.indexOf(e.getAttribute('rgb')) >= 0 && e.getAttribute('tooltip') !== o.dropLabel; }).map(function (e) { return [rgb(e), e.getAttribute('tooltip')]; }) };
        return S.legends[key];
      }
      var num = function (e, hi) { var v = /\[?\s*([-+0-9.eINF]+)\s*,\s*([-+0-9.eINF]+)/.exec(e.getAttribute('value') || ''); return v ? parseFloat(v[hi ? 2 : 1]) : NaN; };
      var stops = [], n = 24;
      for (var i = 0; i < n; i++) stops.push(rgb(ents[Math.round(i * (ents.length - 1) / (n - 1))]));
      var lo = num(ents[0]), hi = num(ents[ents.length - 1]), mid = num(ents[Math.floor(ents.length / 2)]);
      if (!isFinite(hi)) hi = num(ents[ents.length - 1], false);
      if (o.kelvin) {
        /* GIBS keeps LST in kelvin; the scale's first bin is a catch-all from 0 K, so start at the second. */
        lo = num(ents[1]); lo -= 273.15; hi -= 273.15; mid -= 273.15;
      }
      var units = o.kelvin ? '°C' : (cm.getAttribute('units') || '');
      var f = function (v) { return !isFinite(v) ? '' : Math.abs(v) >= 10 ? String(Math.round(v)) : Math.abs(v) >= 1 ? v.toFixed(1) : v.toFixed(2); };
      S.legends[key] = { ramp: 'linear-gradient(90deg,' + stops.join(',') + ')', lo: '≤ ' + f(lo), mid: f(mid), hi: '≥ ' + f(hi), units: units,
                         log: o.cm === 'GPM_Precipitation_Rate' };
      return S.legends[key];
    }).catch(function () { S.legends[key] = { failed: true }; return S.legends[key]; });
  }

  /* ---------- layers ---------- */
  function ensurePanes(m) {
    [['fsSatBase', 300], ['fsSatData', 420], ['fsSatLabels', 640], ['fsEw', 645]].forEach(function (p) {
      if (!m.getPane(p[0])) { var el = m.createPane(p[0]); el.style.zIndex = p[1]; if (p[0] !== 'fsEw') el.style.pointerEvents = 'none'; }
    });
  }
  function gibsUrl(o, date) {
    return GIBS_TILE.replace('{layer}', o.id || o.gibs).replace('{time}', date).replace('{tms}', o.tms).replace('{ext}', o.ext);
  }
  function setBase(key) {
    var m = map(); if (!m) return;
    var b = BASES[key] || BASES.s2; S.base = BASES[key] ? key : 's2';
    /* 2026-12-15 (owner: "the switch to sentinel, nasa daily, streets is buggy and sometimes doesnt render"):
       - a token per switch, so a late NASA-daily date lookup cannot add a second base after the reader moved on;
       - make() always removes whatever base is on the map first (two quick clicks used to leave an orphan layer);
       - the old base stays until the new one exists, so the map is never blank while dates load. */
    var tok = S.baseTok = (S.baseTok || 0) + 1;
    var make = function (url) {
      if (tok !== S.baseTok) return;
      if (S.layers.base) { m.removeLayer(S.layers.base); S.layers.base = null; }
      S.layers.base = L.tileLayer(url, { pane: 'fsSatBase', maxNativeZoom: b.maxNative, maxZoom: 19, attribution: b.attribution,
                                         crossOrigin: true, keepBuffer: 1, updateWhenIdle: true }).addTo(m);
      refreshAttr();
    };
    m.setMaxZoom(b.max);
    if (b.gibs) {
      loadDates('daily', { id: b.gibs, tms: b.tms }).then(function (list) {
        if (tok !== S.baseTok || S.base !== 'daily' || S.mode === 'risk') return;
        var d = S.date.daily && list.indexOf(S.date.daily) >= 0 ? S.date.daily : defaultDate('daily', list) || iso(new Date(Date.now() - 864e5));
        S.date.daily = d; make(gibsUrl(b, d)); renderPanel(); syncUrl();
      });
    } else make(b.url);
    setLabels();
  }
  function setLabels() {
    var m = map(); if (!m) return;
    var want = S.mode !== 'risk' && S.labels && S.base !== 'osm';
    if (want && !S.layers.labels) S.layers.labels = L.tileLayer(LABELS.url, { pane: 'fsSatLabels', maxNativeZoom: 17, maxZoom: 19, attribution: LABELS.attribution, keepBuffer: 1, updateWhenIdle: true });
    if (S.layers.labels) { if (want && !m.hasLayer(S.layers.labels)) S.layers.labels.addTo(m); if (!want && m.hasLayer(S.layers.labels)) m.removeLayer(S.layers.labels); }
    refreshAttr();
  }
  function setOverlay(key) {
    var m = map(); if (!m) return;
    if (S.layers.data) { m.removeLayer(S.layers.data); S.layers.data = null; }
    S.overlay = OVERLAYS[key] ? key : null;
    renderPanel(); syncUrl(); refreshAttr(); flatGround();
    if (!S.overlay) return;
    var o = OVERLAYS[key], want = key;
    Promise.all([loadDates(key, o), loadLegend(key, o)]).then(function (r) {
      if (S.overlay !== want || S.mode !== 'satellite') return;
      var list = r[0];
      if (!list.length) { renderPanel(); return; }
      if (!S.date[key] || list.indexOf(S.date[key]) < 0) S.date[key] = defaultDate(key, list);
      drawOverlay(); renderPanel(); syncUrl();
    });
  }
  /* A tile layer that clears one colour (options.drop, RGB) from each tile on a canvas. */
  var DropTile = null;
  function dropTile(url, opts) { DropTile = DropTile || L.TileLayer.extend({ createTile: function (coords, done) {
    var c = document.createElement('canvas'), sz = this.getTileSize(), img = new Image(), drop = this.options.drop;
    c.width = sz.x; c.height = sz.y; img.crossOrigin = 'anonymous';
    img.onload = function () {
      try { var x = c.getContext('2d'); x.drawImage(img, 0, 0, c.width, c.height); var d = x.getImageData(0, 0, c.width, c.height), p = d.data;
        for (var i = 0; i < p.length; i += 4) if (Math.abs(p[i] - drop[0]) < 3 && Math.abs(p[i + 1] - drop[1]) < 3 && Math.abs(p[i + 2] - drop[2]) < 3) p[i + 3] = 0;
        x.putImageData(d, 0, 0); } catch (e) {}
      done(null, c);
    };
    img.onerror = function (e) { done(e, c); };
    img.src = this.getTileUrl(coords);
    return c;
  } }); return new DropTile(url, opts); }
  function drawOverlay() {
    var m = map(), key = S.overlay, o = OVERLAYS[key]; if (!m || !o) return;
    var d = S.date[key]; if (!d) return;
    /* WMTS layers are rebuilt on a date change: Leaflet 1.9 setUrl() redraws at the map's fractional zoom (zoomSnap 0.25)
       and asks GIBS for tiles like .../2.5/2/4.png, which answer HTTP 400. */
    if (S.layers.data && S.layers.data._fsKey === key && o.wms) { S.layers.data.setParams({ TIME: d }); S.layers.data.setOpacity(S.opacity); return; }
    if (S.layers.data) m.removeLayer(S.layers.data);
    var common = { pane: 'fsSatData', opacity: S.opacity, crossOrigin: true, keepBuffer: 1, updateWhenIdle: true, attribution: 'NASA GIBS' };
    S.layers.data = o.wms
      ? L.tileLayer.wms(GIBS + '/wms/epsg3857/best/wms.cgi', Object.assign(common, { layers: o.id, format: 'image/png', transparent: true, version: '1.1.1', uppercase: true, TIME: d, maxZoom: 19 }))
      : (o.drop ? dropTile(gibsUrl(o, d), Object.assign(common, { maxNativeZoom: +o.tms.replace(/\D+/g, ''), maxZoom: 19, drop: o.drop }))
        : L.tileLayer(gibsUrl(o, d), Object.assign(common, { maxNativeZoom: +o.tms.replace(/\D+/g, ''), maxZoom: 19 })));
    S.layers.data._fsKey = key;
    S.layers.data.addTo(m);
    refreshAttr();
  }

  /* ---------- early warning regions ---------- */
  function loadEw() {
    if (S.ew || S.ewErr) return Promise.resolve();
    return fetch('data/early_warning.json').then(function (r) { if (!r.ok) throw new Error('not published'); return r.json(); }).then(function (j) {
      var d = (j && j.data) || j || {};
      if (!Array.isArray(d.rows)) throw new Error('no rows');
      S.ew = d; S.ewMeta = (j && j._meta) || {};
    }).catch(function (e) { S.ewErr = String(e.message || e); });
  }
  function ewRowHtml(r) {
    var lv = LEVELS[r.level] || LEVELS.none, why = (r.why || []).slice(0, 2).map(esc).join('; ');
    return '<div class="fssat-pop"><div class="fssat-pop-lv" style="--lv:' + lv.c + '"><i></i>' + lv.t + '</div>' +
      /* Country and crop link to their Country & Flows and Commodities pages (index.html fsCountryLink / fsCropLink). */
      '<b>' + (typeof fsCropLink === 'function' ? fsCropLink(r.crop, r.crop_label || r.crop) : esc(r.crop_label || r.crop)) + ' · ' + esc(r.area || '') + '</b><div class="fssat-pop-m">' +
      (typeof fsCountryLink === 'function' ? fsCountryLink(r.iso, r.country || r.iso) : esc(r.country || r.iso)) +
      (r.stage_now ? ' · stage now: ' + esc(r.stage_now) : '') + '</div>' + (why ? '<p>' + why + '</p>' : '') +
      '<div class="fssat-pop-m">Rule-based level, as of ' + esc(S.ew.as_of || 'n/a') + '. Box = 2° around the forecast grid point, not the growing-area outline.</div>' +
      '<button type="button" class="fssat-link" data-ew-open="' + esc(r.id) + '">Open in the Early warning table</button></div>';
  }
  function drawEw() {
    var m = map(); if (!m) return;
    if (S.ewLayer) { m.removeLayer(S.ewLayer); S.ewLayer = null; }
    if (S.mode !== 'warning' || !S.ew) return;
    var g = L.layerGroup();
    S.ew.rows.forEach(function (r) {
      var geo = r.geo || {}, bb = geo.bbox, lat = +(geo.lat != null ? geo.lat : r.lat), lon = +(geo.lon != null ? geo.lon : r.lon);
      if (!isFinite(lat) || !isFinite(lon)) return;
      var lv = LEVELS[r.level] || LEVELS.none, flagged = r.level && r.level !== 'none' && r.level !== 'no_data';
      var bounds = Array.isArray(bb) && bb.length === 4 ? [[bb[1], bb[0]], [bb[3], bb[2]]] : [[lat - 1, lon - 1], [lat + 1, lon + 1]];
      var rect = L.rectangle(bounds, { pane: 'fsEw', color: lv.c, weight: flagged ? 2 : 1, opacity: flagged ? 0.95 : 0.6, dashArray: flagged ? null : '3 3',
                                       fillColor: lv.c, fillOpacity: flagged ? 0.28 : 0.06, keyboard: false });
      rect.bindPopup(function () { return ewRowHtml(r); }, { className: 'fssat-popup', maxWidth: 280 });
      rect.bindTooltip(esc((r.crop_label || r.crop) + ', ' + (r.area || '') + ': ' + lv.t), { sticky: true, className: 'fssat-tip' });
      g.addLayer(rect);
      /* A keyboard-reachable mark at the grid point: fixed size, icon + level text, never scaled. */
      var mk = L.marker([lat, lon], { pane: 'fsEw', keyboard: true, title: (r.crop_label || r.crop) + ', ' + (r.area || '') + ': ' + lv.t,
        icon: L.divIcon({ className: 'fssat-ewmark', iconSize: [14, 14], html: '<span style="--lv:' + lv.c + '" class="' + (flagged ? 'is-on' : '') + '"></span>' }) });
      mk.bindPopup(function () { return ewRowHtml(r); }, { className: 'fssat-popup', maxWidth: 280 });
      g.addLayer(mk);
    });
    S.ewLayer = g.addTo(m);
  }
  function openEwRow(id) {
    if (typeof showTab === 'function') showTab('warning');
    var tries = 0, go = function () {
      /* The table's rows are #ew-<row id>; a closed row opens through its summary ([data-ewopen]). */
      var el = document.getElementById('ew-' + id);
      if (el && !el.classList.contains('is-open')) { var sum = el.querySelector('[data-ewopen]'); if (sum) { sum.click(); el = document.getElementById('ew-' + id) || el; } }
      if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('fssat-flash'); if (el.tagName === 'DETAILS') el.open = true; setTimeout(function () { el.classList.remove('fssat-flash'); }, 2000); }
      else if (tries++ < 20) setTimeout(go, 150);
    };
    setTimeout(go, 120);
  }

  /* ---------- mode ---------- */
  function canvas() { return document.getElementById('map-canvas'); }
  /* Credits for exactly the layers on the map now. The map was built without an attribution control and Leaflet's
     control keeps counts across removals, so a fresh one is built after every layer change. */
  var attrT = 0;
  function refreshAttr() {
    clearTimeout(attrT);
    attrT = setTimeout(function () {
      var m = map(); if (!m) return;
      if (S.attr) { try { m.removeControl(S.attr); } catch (e) {} S.attr = null; }
      /* 2026-12-15 (owner): one short line on the map; the full credits and licences sit one click away. */
      S.attr = L.control.attribution({ prefix: '<button type="button" class="fssat-srcbtn" data-fssrc aria-expanded="false" aria-controls="sat-credits">Sources ⓘ</button>', position: 'bottomright' }).addTo(m);
      var cr = document.getElementById('sat-credits'); if (cr && !cr.hidden) cr.innerHTML = creditsHtml();
      flatGround();
    }, 0);
  }
  /* Full credits for the layers on the map now (CC BY-NC-SA for Sentinel-2 cloudless needs the full line). */
  function creditsHtml() {
    var out = [];
    if (S.mode === 'risk' || S.base === 's2' || !BASES[S.base]) out.push(BASES.s2.credit);
    else out.push(BASES[S.base].credit);
    if (S.mode !== 'risk' && S.labels && S.base !== 'osm') out.push(LABELS.credit);
    if (S.mode === 'satellite' && S.overlay) out.push(GIBS_CREDIT + ' - ' + OVERLAYS[S.overlay].credit);
    if (S.mode === 'satellite') out.push('Region readings: NOAA STAR Vegetation Health, CHIRPS (Climate Hazards Center, UCSB), NASA FIRMS. Place search: &copy; OpenStreetMap contributors via Nominatim.');
    return '<div class="fssat-kh"><b>Sources and licences</b><button type="button" class="fssat-x" data-fssrc aria-label="Close sources">×</button></div><ul>' + out.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>';
  }
  /* 2026-12-15 (owner): with a data layer on, a flat ground goes under it so missing pixels read as "no reading"
     instead of showing the true-colour imagery through. Imagery stays for the plain view and the risk fills. */
  function flatGround() {
    var cv = canvas(); if (!cv) return;
    cv.classList.toggle('fs-sat-flat', S.mode === 'satellite' && !!S.overlay && !S.imgUnder);
  }
  function setMode(mode, opts) {
    var m = map(); if (!m) { S.pending = { mode: mode, opts: opts }; return; }
    mode = ({ satellite: 1, warning: 1 })[mode] ? mode : 'risk';
    opts = opts || {};
    S.mode = mode; ensurePanes(m);
    if (!m._fsClip) { m._fsClip = true; m.on('move zoomend resize viewreset', clipLabels); }
    /* Satellite and Early warning: the view stays between 70°S and 84°N, where every ground and GIBS layer has tiles,
       so the map never shows the empty band beyond the Web Mercator tile edge. Risk score keeps its own limits. */
    m.options.maxBoundsViscosity = mode === 'risk' ? 0 : 1;
    m.setMaxBounds(mode === 'risk' ? null : L.latLngBounds([[-70, -720], [84, 720]]));
    var cv = canvas(); if (cv) { cv.classList.remove('fs-mode-risk', 'fs-mode-satellite', 'fs-mode-warning'); cv.classList.add('fs-mode-' + mode); cv.classList.toggle('fs-score-off', S.score === 0); }
    if (!S.zoom) S.zoom = L.control.zoom({ position: 'bottomright', zoomInTitle: 'Zoom in', zoomOutTitle: 'Zoom out' });
    if (mode === 'risk') {
      ['base', 'data', 'labels'].forEach(function (k) { if (S.layers[k] && m.hasLayer(S.layers[k])) m.removeLayer(S.layers[k]); });
      S.layers.base = S.layers.data = null;
      /* 2026-12-14 (owner): the risk score is drawn as colour over the same Sentinel-2 ground as Satellite mode. The fills
         go semi-transparent through the overlay pane (CSS .fs-risk-sat); the dark vector ground and hillshade are hidden. */
      var g = BASES.s2; S.baseTok = (S.baseTok || 0) + 1;  /* a pending NASA-daily switch must not land on the risk map */
      S.layers.base = L.tileLayer(g.url, { pane: 'fsSatBase', maxNativeZoom: g.maxNative, maxZoom: 19, attribution: g.attribution,
                                           crossOrigin: true, keepBuffer: 1, updateWhenIdle: true }).addTo(m);
      if (S.ewLayer) { m.removeLayer(S.ewLayer); S.ewLayer = null; }
      try { m.removeControl(S.zoom); } catch (e) {}
      m.getPane('overlayPane').style.opacity = ''; m.getPane('overlayPane').style.zIndex = '';
      if (m.getZoom() > RISK_MAX) m.setZoom(RISK_MAX);
      m.setMaxZoom(RISK_MAX);
      if (m.closePopup) m.closePopup();
    } else {
      S.zoom.addTo(m);
      if (opts.base && BASES[opts.base]) S.base = opts.base;
      if (opts.date && opts.layer) S.date[opts.layer] = opts.date;
      if (mode === 'warning' && S.base === 'osm') S.base = 's2';
      setBase(S.base);
      /* The score sits over the satellite data layer (pane 420) when it is turned up, so 30% reads over imagery and data. */
      m.getPane('overlayPane').style.opacity = String(S.score); m.getPane('overlayPane').style.zIndex = '425';
      if (mode === 'satellite') {
        if (S.ewLayer) { m.removeLayer(S.ewLayer); S.ewLayer = null; }
        setOverlay(opts.layer !== undefined ? opts.layer : (S.overlay || 'ndvi'));
      } else {
        if (S.layers.data) { m.removeLayer(S.layers.data); S.layers.data = null; }
        loadEw().then(function () { drawEw(); renderPanel(); renderState(); });
      }
    }
    renderToggle(); renderPanel(); syncUrl(); refreshAttr();
    try { document.dispatchEvent(new CustomEvent('fssat:mode', { detail: mode })); } catch (e) {}
    if (typeof renderExploreMapState === 'function') renderExploreMapState();
    setTimeout(function () { m.invalidateSize(); if (mode === 'risk') m.fire('moveend'); }, 60);  /* country names re-place around the cards now shown */
  }
  function syncUrl() {
    if (S.applying || typeof updateURL !== 'function') return;
    var t = (typeof readURLState === 'function') ? readURLState().tab : null;
    if (t && t !== 'global') return;
    var d = S.mode === 'satellite' && S.overlay ? S.date[S.overlay] : null;
    try {
      updateURL({ mode: S.mode === 'risk' ? null : S.mode, layer: S.mode === 'satellite' ? (S.overlay || 'none') : null,
                  date: d || null, base: S.mode !== 'risk' && S.base !== 's2' ? S.base : null });
    } catch (e) {}
  }

  /* ---------- UI ---------- */
  function renderToggle() {
    var cv = canvas(); if (!cv) return;
    /* #map-mode holds the view switch and, beside it, #map-overlay-chips: a slot for mode-independent overlay chips
       (e.g. News) that other modules fill. Only the switch is re-rendered here; the slot is never touched. */
    var wrap = document.getElementById('map-mode');
    if (!wrap) {
      wrap = document.createElement('div'); wrap.id = 'map-mode';
      wrap.innerHTML = '<div class="fsmode-seg" role="radiogroup" aria-label="Map view"></div><div id="map-overlay-chips" role="group" aria-label="Overlays"></div>';
      cv.appendChild(wrap);
    }
    var el = wrap.querySelector('.fsmode-seg');
    var b = function (k, t) { var on = S.mode === k; return '<button type="button" role="radio" data-fsmode="' + k + '" aria-checked="' + on + '" tabindex="' + (on ? 0 : -1) + '">' + t + '</button>'; };
    el.innerHTML = b('risk', 'Risk score') + b('satellite', 'Satellite') + b('warning', 'Early warning');
  }
  /* Units in full beside the ramp, with what they mean. */
  var UNIT_GLOSS = { 'm³/m³': 'water volume per volume of soil', '°C': 'ground surface, not air', 'mm/hr': 'millimetres of rain per hour' };
  function noReadingHtml(key) {
    var o = OVERLAYS[key]; if (!o.noReading) return '';
    return '<div class="fssat-sw fssat-nr"><span><i style="background:' + (S.imgUnder ? 'transparent' : '#26282c') + '"></i>' + esc(o.noReading) + (S.imgUnder ? ' (imagery shows through)' : '') + '</span></div>';
  }
  function legendHtml(key) {
    return legendCore(key) + noReadingHtml(key);
  }
  function legendCore(key) {
    var o = OVERLAYS[key], lg = S.legends[key] || {};
    if (o.swatches || lg.swatches) return '<div class="fssat-sw">' + (o.swatches || lg.swatches).map(function (s) { return '<span><i style="background:' + s[0] + '"></i>' + esc(s[1]) + '</span>'; }).join('') + '</div>';
    if (lg.failed) return '<p class="fssat-note">Legend not available: the GIBS colour map did not load.</p>';
    if (!lg.ramp) return '<p class="fssat-note">Loading legend…</p>';
    var u = lg.units || '', gloss = UNIT_GLOSS[u] || (key === 'ndvi' ? 'NDVI index, no unit: 0 bare, 1 dense green' : '');
    var unitsT = (u ? u + ': ' : '') + gloss + (lg.log ? (gloss ? '; ' : '') + 'steps widen with the value' : '');
    /* 2026-12-15: the units gloss sits on the ramp's title and in the panel's "How to read it", not as its own line. */
    return '<div class="fssat-ramp" style="background:' + lg.ramp + '"' + (unitsT ? ' title="' + esc(unitsT) + '"' : '') + '></div><div class="fssat-ax"><span>' + esc(lg.lo) + '</span><span>' + esc(lg.mid) + '</span><span>' + esc(lg.hi) + (u ? '<em class="fssat-u">' + esc(u) + '</em>' : '') + '</span></div>';
  }
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5); }
  function dateHtml(key) {
    var list = S.dates[key] || [], d = S.date[key];
    if (!list.length) return list.failed ? '<p class="fssat-note">Dates unavailable: GIBS did not answer (' + esc(list.failed) + '). Try again later.</p>' : '<p class="fssat-note">Reading available dates…</p>';
    var i = Math.max(0, list.indexOf(d)), last = list.length - 1, newest = defaultDate(key, list), today = iso(new Date());
    var tag = d === newest ? (list[last] >= today && i === last - 1 ? 'newest complete day' : 'newest') : (i === last && list[last] >= today ? 'today, still filling in' : '');
    var behind = newest && d < newest ? daysBetween(d, newest) : 0;
    return '<div class="fssat-date"><button type="button" data-fsstep="-1" data-fskey="' + key + '" aria-label="Earlier date"' + (i === 0 ? ' disabled' : '') + '>‹</button>' +
      '<input type="range" min="0" max="' + last + '" value="' + i + '" data-fsdate="' + key + '" aria-label="Date" aria-valuetext="' + esc(fmtDate(d)) + '">' +
      '<button type="button" data-fsstep="1" data-fskey="' + key + '" aria-label="Later date"' + (i === last ? ' disabled' : '') + '>›</button></div>' +
      '<div class="fssat-asof" title="' + list.length + ' dates, ' + esc(fmtDate(list[0])) + ' - ' + esc(fmtDate(list[last])) + ', NASA GIBS"><span class="fssat-asof-d">As of <b>' + esc(fmtDate(d)) + '</b>' + (tag ? ' · ' + tag : '') + ' · GIBS</span>' +
      (behind ? '<button type="button" class="fssat-newest" data-fsnewest="' + key + '">' + behind + ' d behind · show ' + esc(fmtDate(newest)) + '</button>' : '') +
      '</div>';
  }
  /* Key: the layer's colour ramp with units and its date stepper, docked bottom-left of the map where the risk legend
     sits in Risk score mode. The control panel above it keeps the choices. */
  function renderKey() {
    var cv = canvas(); if (!cv) return;
    var el = document.getElementById('sat-key');
    if (!el) { el = document.createElement('div'); el.id = 'sat-key'; el.setAttribute('role', 'region'); el.setAttribute('aria-label', 'Satellite layer key and date'); cv.appendChild(el); }
    var html = '';
    if (S.mode === 'satellite' && S.overlay) {
      var o = OVERLAYS[S.overlay];
      html = '<div class="fssat-kh"><b>' + esc(o.name) + '</b><span class="fssat-basis is-' + o.basis + '">' + esc(o.basis === 'modelled' ? 'Modelled' : 'Observed') + '</span></div>' +
        legendHtml(S.overlay) + dateHtml(S.overlay);
    }
    if (S.mode === 'satellite' && !S.overlay && S.base === 'daily') {
      html = '<div class="fssat-kh"><b>NASA daily true colour</b><span class="fssat-basis is-observed">Observed</span></div>' + dateHtml('daily');
    }
    if (S.mode === 'satellite' && window.FSSatReport && FSSatReport.keyHtml) html += FSSatReport.keyHtml();
    el.hidden = !html; el.innerHTML = html;
    layout();
  }
  /* Keep the panel, the key and Leaflet's bottom-right controls (zoom, credits) apart at every size. */
  function layout() {
    var cv = canvas(), m = map(); if (!cv || !m) return;
    var key = document.getElementById('sat-key'), panel = document.getElementById('sat-panel');
    var br = cv.querySelector('.leaflet-bottom.leaflet-right'), attr = cv.querySelector('.leaflet-control-attribution');
    var c = cv.getBoundingClientRect(), phone = window.matchMedia('(max-width:600px)').matches;
    var keyOn = key && !key.hidden && S.mode !== 'risk', k = null;
    if (key) { key.style.top = ''; key.style.bottom = ''; }
    if (panel) panel.style.maxHeight = '';
    /* 2026-12-15 (owner): panel and key are one column. The key sits 8 px under the panel while both fit; when they do
       not, the key docks at the bottom and the panel scrolls above it. */
    if (panel && !phone && !panel.hidden) {
      var top = panel.getBoundingClientRect().top - c.top, ph = panel.getBoundingClientRect().height, avail = c.height - 30;
      var kh = keyOn ? key.getBoundingClientRect().height : 0;
      if (!keyOn) panel.style.maxHeight = Math.max(120, avail - top) + 'px';
      else if (top + ph + 8 + kh <= avail) { key.style.top = Math.round(top + ph + 8) + 'px'; key.style.bottom = 'auto'; }
      else panel.style.maxHeight = Math.max(120, avail - kh - 8 - top) + 'px';
    }
    if (keyOn) k = key.getBoundingClientRect();
    if (key && phone && panel && !panel.hidden) { var sum = panel.querySelector('summary'); key.style.bottom = (8 + (sum ? sum.getBoundingClientRect().height + 2 : 40) + 8) + 'px'; k = keyOn ? key.getBoundingClientRect() : null; }
    if (br) {
      br.style.bottom = phone && keyOn ? Math.round(c.bottom - k.top + 6) + 'px' : (phone && panel && !panel.hidden ? '60px' : '');
    }
    if (attr) attr.style.maxWidth = !phone && k ? Math.max(160, Math.round(c.right - k.right - 40)) + 'px' : '';
    clipLabels();
  }
  /* 2026-12-15 (owner: "bugs ... on the top"): the place-name tiles are clipped out from under the floating controls (view
     switch, panel, key, report, zoom and credits), so no name runs under a control and no fragment peeks out of the gutter
     between a card and the map edge. The holes are built so they never overlap: an even-odd path would show an overlap. */
  function clipLabels() {
    var m = map(), pane = m && m.getPane('fsSatLabels'); if (!pane) return;
    if (S.mode === 'risk') { pane.style.clipPath = ''; return; }
    var mc = m.getContainer().getBoundingClientRect(), phone = window.matchMedia('(max-width:600px)').matches, pad = 6, rects = [];
    ['map-mode', 'sat-panel', 'sat-key', 'sat-report'].forEach(function (id) {
      var el = document.getElementById(id); if (!el || el.hidden) return;
      var r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
      rects.push({ l: r.left - mc.left - pad, t: r.top - mc.top - pad, r: r.right - mc.left + pad, b: r.bottom - mc.top + pad });
    });
    Array.prototype.forEach.call(m.getContainer().querySelectorAll('.leaflet-bottom.leaflet-right .leaflet-control'), function (el) {
      var r = el.getBoundingClientRect(); if (r.width && r.height) rects.push({ l: r.left - mc.left - pad, t: r.top - mc.top - pad, r: r.right - mc.left + pad, b: r.bottom - mc.top + pad });
    });
    if (phone && rects.length) {
      /* Phone: the bar across the top and one band across the bottom (panel, key and report stack there). */
      var bar = rects[0], low = rects.slice(1).reduce(function (a, x) { return Math.min(a, x.t); }, Infinity);
      rects = [{ l: -50, t: -50, r: mc.width + 50, b: bar.b }];
      if (isFinite(low)) rects.push({ l: -50, t: Math.max(low, bar.b), r: mc.width + 50, b: mc.height + 50 });
    } else {
      rects.forEach(function (x) { if (x.l < 30) x.l = -50; if (x.t < 30) x.t = -50; if (x.r > mc.width - 30) x.r = mc.width + 50; if (x.b > mc.height - 30) x.b = mc.height + 50; });
      /* Top-down: a card that overlaps an earlier hole starts where that hole ends. */
      rects.sort(function (a, b) { return a.t - b.t; });
      var done = [];
      rects.forEach(function (x) {
        done.forEach(function (d) { if (x.l < d.r && x.r > d.l && x.t < d.b) x.t = Math.max(x.t, d.b); });
        if (x.b > x.t) done.push(x);
      });
      rects = done;
    }
    var o = m.containerPointToLayerPoint([0, 0]), f = function (v) { return Math.round(v * 10) / 10; };
    var d = 'M' + f(o.x - 1e4) + ' ' + f(o.y - 1e4) + 'H' + f(o.x + 1e4) + 'V' + f(o.y + 1e4) + 'H' + f(o.x - 1e4) + 'Z';
    rects.forEach(function (x) { d += 'M' + f(o.x + x.l) + ' ' + f(o.y + x.t) + 'H' + f(o.x + x.r) + 'V' + f(o.y + x.b) + 'H' + f(o.x + x.l) + 'Z'; });
    pane.style.clipPath = "path(evenodd, '" + d + "')";
  }
  window.addEventListener('resize', function () { clearTimeout(layout._t); layout._t = setTimeout(layout, 120); });
  function renderPanel() {
    var cv = canvas(); if (!cv) return;
    var el = document.getElementById('sat-panel');
    if (!el) { el = document.createElement('div'); el.id = 'sat-panel'; cv.appendChild(el); }
    el.hidden = S.mode === 'risk';
    if (S.mode === 'risk') { el.innerHTML = ''; renderKey(); return; }
    var open = S.open == null ? !window.matchMedia('(max-width:600px)').matches : S.open;
    var baseMenu = '<div class="fssat-bases" role="radiogroup" aria-label="Ground layer">' + Object.keys(BASES).filter(function (k) { return S.mode === 'satellite' || k !== 'osm'; }).map(function (k) {
      return '<button type="button" role="radio" data-fsbase="' + k + '" aria-checked="' + (S.base === k) + '">' + esc(BASES[k].short) + '</button>'; }).join('') + '</div>';
    var b = BASES[S.base], baseNote = S.base === 's2' ? b.asOf + ', 10 m pixels to zoom 14' : S.base === 'daily' ? '' : 'Street map, zoom to 19';
    var body = '', about = [];
    if (S.mode === 'satellite') {
      /* 2026-12-15 (owner: panel too tall, label clipped at 1280x800): the choices stay, the descriptions move into one
         "How to read it" fold at the end of the panel. */
      if (baseNote) about.push('Ground: ' + esc(b.label) + ', ' + esc(baseNote) + '.');
      body += '<div class="fssat-sec"><div class="fssat-h">Ground</div>' + baseMenu +
        (S.base === 'daily' && S.overlay ? dateHtml('daily') : '') +
        (S.base !== 'osm' ? '<label class="fssat-chk"><input type="checkbox" data-fslabels' + (S.labels ? ' checked' : '') + '> Place names and borders</label>' : '') + '</div>';
      body += '<div class="fssat-sec"><div class="fssat-h">Satellite data <span>one at a time</span></div><div class="fssat-chips" role="radiogroup" aria-label="Satellite data layer">' +
        OVERLAY_ORDER.map(function (k) { return '<button type="button" role="radio" data-fslayer="' + k + '" aria-checked="' + (S.overlay === k) + '">' + esc(OVERLAYS[k].name) + '</button>'; }).join('') +
        '<button type="button" role="radio" data-fslayer="" aria-checked="' + (!S.overlay) + '">None</button></div>';
      if (S.overlay) {
        var o = OVERLAYS[S.overlay];
        body += '<div class="fssat-layer"><div class="fssat-lt">' + esc(o.long) + '</div>' +
          '<div class="fssat-lth"><label class="fssat-chk" title="Off: pixels without a reading show as flat grey"><input type="checkbox" data-fsimg' + (S.imgUnder ? ' checked' : '') + '> Imagery under data</label><span class="fssat-basis is-' + o.basis + '">' + esc(o.basis === 'modelled' ? 'Modelled' : 'Observed') + '</span></div>' +
          '<label class="fssat-sl">Opacity <input type="range" min="20" max="100" step="5" value="' + Math.round(S.opacity * 100) + '" data-fsopacity aria-label="Satellite layer opacity"><output>' + Math.round(S.opacity * 100) + '%</output></label></div>';
        about.push(esc(o.basisText) + '. ' + esc(o.note) + ' Colour key and date: bottom left of the map.');
        about.push('Imagery under data off: pixels without a reading show as flat grey, so a gap is not mistaken for ground.');
        about.push('Source: ' + esc(o.credit) + '. Layer <code>' + esc(o.id) + '</code>.');
        var lgd = S.legends[S.overlay] || {}, ug = UNIT_GLOSS[lgd.units] || (S.overlay === 'ndvi' ? 'NDVI index, no unit: 0 bare, 1 dense green' : '');
        if (ug || lgd.log) about.push('Units: ' + esc((lgd.units ? lgd.units + ', ' : '') + ug + (lgd.log ? (ug ? '; ' : '') + 'the colour steps widen with the value' : '')) + '.');
      }
      /* the data section stays open: the risk slider and the fold close it (one section less in the column) */
    } else {
      var ew = S.ew;
      body += '<div class="fssat-sec"><div class="fssat-h">Ground</div>' + baseMenu + '<div class="fssat-note">Imagery dimmed so the regions read first.</div></div>';
      if (!ew) {
        body += '<div class="fssat-sec"><p class="fssat-empty">' + (S.ewErr ? 'The early-warning table is not published yet (data/early_warning.json: ' + esc(S.ewErr) + '). Nothing is drawn rather than a guess.' : 'Loading crop regions…') + '</p></div>';
      } else {
        var n = { alert: 0, warning: 0, watch: 0, none: 0, no_data: 0 }; ew.rows.forEach(function (r) { n[LEVELS[r.level] ? r.level : 'none']++; });
        body += '<div class="fssat-sec"><div class="fssat-h">Crop regions <span>as of ' + esc(ew.as_of ? fmtDate(ew.as_of) : 'n/a') + '</span></div><div class="fssat-lv">' +
          ['alert', 'warning', 'watch', 'none'].concat(n.no_data ? ['no_data'] : []).map(function (k) { return '<span style="--lv:' + LEVELS[k].c + '" class="' + (k === 'none' || k === 'no_data' ? '' : 'is-on') + '"><i></i>' + LEVELS[k].t + '<b>' + n[k] + '</b></span>'; }).join('') + '</div>' +
          '<p class="fssat-note">Levels come from written rules on forecast (modelled) and observed indicators. Each box is 2° around the grid point, not the growing-area outline. Click a box for the row.</p>' +
          (ew.rows.length ? '' : '<p class="fssat-empty">No crop regions in the table today.</p>') +
          '<button type="button" class="fssat-link" data-ew-open="">Open the Early warning table</button></div>';
      }
    }
    body += (S.mode === 'satellite' ? '' : '<div class="fssat-sec">') + '<label class="fssat-sl">Risk score <input type="range" min="0" max="100" step="10" value="' + Math.round(S.score * 100) + '" data-fsscore aria-label="Risk score overlay opacity"><output>' + Math.round(S.score * 100) + '%</output></label>';
    if (S.mode === 'satellite') {
      about.push('Dots: covered crop regions in their NOAA VHI class colour; the 2° box around each shows from zoom 4 or on hover. Click a dot or any country for its report.');
      about.push('Risk score: the modelled FoodShield score by country, drawn over the imagery at the opacity set here.');
      body += '<details class="fssat-more"><summary>How to read it</summary>' + about.map(function (t) { return '<p>' + t + '</p>'; }).join('') + '</details>';
    } else body += '<div class="fssat-note">Modelled FoodShield score by country, over the imagery.</div>';
    body += '</div>';
    el.innerHTML = '<details class="fssat-panel"' + (open ? ' open' : '') + '><summary>' + (S.mode === 'satellite' ? 'Satellite' + (S.overlay ? ' · ' + esc(OVERLAYS[S.overlay].name) : '') : 'Early warning') +
      '</summary><div class="fssat-body">' + body + '</div></details>';
    el.querySelector('details').addEventListener('toggle', function () { S.open = this.open; layout(); });
    Array.prototype.forEach.call(el.querySelectorAll('.fssat-more'), function (d) { d.addEventListener('toggle', layout); });
    renderKey();
  }
  function renderState() {
    var st = document.getElementById('map-state'); if (!st) return false;
    if (S.mode === 'risk') return false;
    var b = BASES[S.base], parts = [b.label + (S.base === 'daily' && S.date.daily ? ' ' + S.date.daily : '')];
    if (S.mode === 'satellite' && S.overlay) parts.push(OVERLAYS[S.overlay].basisText + ': ' + OVERLAYS[S.overlay].long + (S.date[S.overlay] ? ', as of ' + S.date[S.overlay] : '') + '. Source: NASA GIBS');
    if (S.mode === 'warning') parts.push(S.ew ? 'Early warning levels as of ' + (S.ew.as_of || 'n/a') + ', rule-based on modelled forecasts and observed data' : 'Early-warning table not available');
    if (S.score > 0) parts.push('Risk score (modelled) at ' + Math.round(S.score * 100) + '%');
    st.textContent = parts.join(' · ') + '.';
    return true;
  }

  /* ---------- events ---------- */
  document.addEventListener('click', function (ev) {
    var sb = ev.target.closest && ev.target.closest('[data-fssrc]');
    if (sb) {
      ev.preventDefault();
      var cv0 = canvas(), cr = document.getElementById('sat-credits');
      if (!cr && cv0) { cr = document.createElement('div'); cr.id = 'sat-credits'; cr.setAttribute('role', 'dialog'); cr.setAttribute('aria-label', 'Map sources and licences'); cr.hidden = true; cv0.appendChild(cr); }
      if (!cr) return;
      cr.hidden = !cr.hidden; if (!cr.hidden) cr.innerHTML = creditsHtml();
      Array.prototype.forEach.call(document.querySelectorAll('.fssat-srcbtn'), function (b) { b.setAttribute('aria-expanded', String(!cr.hidden)); });
      return;
    }
    var t = ev.target.closest && ev.target.closest('[data-fsmode],[data-fsbase],[data-fslayer],[data-fsstep],[data-fsnewest],[data-ew-open]');
    if (!t) return;
    if (t.hasAttribute('data-ew-open')) { ev.preventDefault(); var id = t.getAttribute('data-ew-open'); if (id) openEwRow(id); else if (typeof showTab === 'function') showTab('warning'); return; }
    if (!document.getElementById('map-canvas') || !document.getElementById('map-canvas').contains(t)) return;
    if (t.hasAttribute('data-fsmode')) setMode(t.getAttribute('data-fsmode'));
    else if (t.hasAttribute('data-fsbase')) { if (S.overlay) S.imgUnder = true; /* 2026-12-15: a picked ground is shown under the data layer (the flat grey hid it, so the switch looked broken) */ setBase(t.getAttribute('data-fsbase')); flatGround(); renderPanel(); syncUrl(); renderState(); }
    else if (t.hasAttribute('data-fslayer')) { setOverlay(t.getAttribute('data-fslayer') || null); renderState(); }
    else if (t.hasAttribute('data-fsstep')) step(t.getAttribute('data-fskey'), +t.getAttribute('data-fsstep'));
    else if (t.hasAttribute('data-fsnewest')) { var nk = t.getAttribute('data-fsnewest'), nd = defaultDate(nk, S.dates[nk] || []); if (nd) pickDate(nk, nd); }
  });
  function step(key, by) {
    var list = S.dates[key] || []; if (!list.length) return;
    var i = Math.min(list.length - 1, Math.max(0, list.indexOf(S.date[key]) + by));
    pickDate(key, list[i]);
  }
  function pickDate(key, d) {
    S.date[key] = d;
    if (key === 'daily') { if (S.base === 'daily') setBase('daily'); } else drawOverlay();
    renderPanel(); syncUrl(); renderState();
    var r = document.querySelector('#sat-key [data-fsdate="' + key + '"], #sat-panel [data-fsdate="' + key + '"]'); if (r) r.focus();
  }
  var dateTimer = 0;
  document.addEventListener('input', function (ev) {
    var t = ev.target; if (!t.closest || !t.closest('#sat-panel, #sat-key')) return;
    if (t.hasAttribute('data-fsdate')) {
      var key = t.getAttribute('data-fsdate'), d = (S.dates[key] || [])[+t.value]; if (!d) return;
      var box = t.closest('#sat-key, .fssat-sec'), lab = box && box.querySelector('.fssat-asof b'); if (lab) lab.textContent = fmtDate(d);
      clearTimeout(dateTimer); dateTimer = setTimeout(function () { pickDate(key, d); }, 250);  /* one tile request burst per settle, not per tick */
    } else if (t.hasAttribute('data-fsopacity')) {
      S.opacity = +t.value / 100; if (S.layers.data) S.layers.data.setOpacity(S.opacity); t.nextElementSibling.textContent = t.value + '%';
    } else if (t.hasAttribute('data-fsscore')) {
      S.score = +t.value / 100; var m = map(); if (m) m.getPane('overlayPane').style.opacity = String(S.score);
      if (canvas()) canvas().classList.toggle('fs-score-off', S.score === 0);
      t.nextElementSibling.textContent = t.value + '%'; renderState();
    }
  });
  document.addEventListener('change', function (ev) {
    var t = ev.target; if (t.hasAttribute && t.hasAttribute('data-fslabels')) { S.labels = t.checked; setLabels(); }
    if (t.hasAttribute && t.hasAttribute('data-fsimg')) { S.imgUnder = t.checked; flatGround(); renderKey(); }
  });
  /* Arrow keys move between the segments of a radio group. */
  document.addEventListener('keydown', function (ev) {
    var t = ev.target; if (!t.closest || !t.closest('#map-mode,#sat-panel') || t.getAttribute('role') !== 'radio') return;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(ev.key) < 0) return;
    var all = Array.prototype.slice.call(t.parentElement.querySelectorAll('[role="radio"]')), i = all.indexOf(t);
    var n = all[(i + (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 1) + all.length) % all.length];
    ev.preventDefault(); n.click();
    var sel = n.getAttribute('data-fsmode') ? '[data-fsmode="' + n.getAttribute('data-fsmode') + '"]' : null;
    setTimeout(function () { var f = sel ? document.querySelector('#map-mode ' + sel) : null; (f || n).focus(); }, 0);
  });
  /* ---------- boot: wait for the Explore map, then read the URL ---------- */
  function boot() {
    var m = map();
    if (!m || !canvas()) return setTimeout(boot, 200);
    ensurePanes(m); renderToggle();
    var cv = canvas(); cv.classList.add('fs-mode-risk');
    var p = new URLSearchParams(location.search), tab = (p.get('tab') || '').toLowerCase();
    var mode = (p.get('mode') || '').toLowerCase();
    if (!mode && (tab === 'satellite' || location.pathname === '/satellite')) mode = 'satellite';
    var layer = p.get('layer'), date = p.get('date');
    if (layer === 'none') layer = '';
    if (layer != null && layer !== '' && !OVERLAYS[layer]) layer = undefined;
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) date = null;
    if (S.pending) { mode = S.pending.mode; }
    if (mode === 'satellite' || mode === 'warning') {
      S.applying = true;
      setMode(mode, { layer: layer, date: date, base: p.get('base') });
      S.applying = false; syncUrl();
    } else { S.applying = true; setMode('risk'); S.applying = false; }
  }
  window.FSSat = { setMode: setMode, layout: layout, renderState: renderState, renderKey: renderKey, sync: syncUrl, defaultDate: defaultDate, get mode() { return S.mode; }, overlays: OVERLAYS, bases: BASES,
                   loadDates: loadDates, gibsWmsThumb: function (key, d) {
                     var o = OVERLAYS[key]; return GIBS + '/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=' + encodeURIComponent(o.id) +
                       '&STYLES=&CRS=EPSG:4326&BBOX=-60,-180,85,180&WIDTH=360&HEIGHT=145&FORMAT=image/png&TRANSPARENT=true&TIME=' + encodeURIComponent(d); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
