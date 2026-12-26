/* FoodShield - map modes on the Explore map: Satellite | Risk score (2026-12-14). 2026-12-22 (owner): the Early
   warning map is folded into Satellite > All signals; ?mode=warning opens it.
   Satellite: EOX Sentinel-2 cloudless, NASA GIBS daily true colour or OpenStreetMap as the ground, one NASA GIBS
   data overlay at a time (layer ids, tile matrix sets and dates checked against the GIBS EPSG:3857 "best"
   GetCapabilities on 2026-12-14; dates are re-read at runtime from GIBS DescribeDomains), legends built from the
   GIBS colour maps. Heat is the 8-day LST composite with pixels colder than -10 C cleared; Floods is the VIIRS 3-day
   flood product with the grey "insufficient data" and the cyan normal-water pixels cleared (2026-12-15, ids checked in
   the GIBS EPSG:3857 GetCapabilities that day).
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
    lst:   { id: 'MODIS_Aqua_L3_Land_Surface_Temp_8Day_Day', tms: 'GoogleMapsCompatible_Level7', ext: 'png', cm: 'MODIS_Land_Surface_Temp',
             name: 'Heat', pic: 'Ground temperature', long: 'Land surface temperature, day, 8-day composite', basis: 'observed', basisText: 'Observed by satellite', kelvin: true,
             range: [-10, 60], ticks: [-10, 0, 20, 40, 60], clipC: -10,
             pal: [[-10, 49, 84, 165, 1], [5, 94, 168, 214, 1], [17, 171, 217, 196, 1], [27, 254, 224, 139, 1], [37, 246, 142, 72, 1], [47, 214, 47, 39, 1], [60, 128, 0, 38, 1]], south: -58,  /* south: Antarctic ice is not cropland and read as green specks */
             note: 'Temperature of the ground surface in the early-afternoon pass, averaged over the 8 days from the date, not air temperature. Cloud-free days only; ground colder than -10 °C (snow, ice) is not drawn.',
             credit: 'MODIS Aqua land surface temperature (day), 8-day composite, via NASA GIBS', noReading: 'No reading: cloud all 8 days, polar night, or colder than -10 °C (not drawn)' },
    soil:  { id: 'SMAP_L4_Analyzed_Root_Zone_Soil_Moisture', tms: 'GoogleMapsCompatible_Level6', ext: 'png', cm: 'SMAP_Analyzed_Soil_Moisture',
             range: [0, .6], ticks: [0, .2, .4, .6], pal: [[0, 140, 81, 10, 1], [.1, 205, 145, 66, 1], [.2, 236, 212, 150, 1], [.3, 150, 208, 160, 1], [.4, 53, 151, 178, 1], [.6, 20, 72, 150, 1]],
             name: 'Soil moisture', long: 'Root-zone soil moisture, 0-100 cm', basis: 'modelled', basisText: 'Modelled from satellite data',
             note: 'NASA land model with SMAP satellite readings assimilated (SMAP Level 4), 12:00 UTC. A model value, not a direct reading.',
             credit: 'SMAP L4 analysed root-zone soil moisture, via NASA GIBS', noReading: 'No reading: outside the model land mask (ice, open water)' },
    rain:  { id: 'IMERG_Precipitation_Rate', tms: 'GoogleMapsCompatible_Level6', ext: 'png', cm: 'GPM_Precipitation_Rate',
             range: [.1, 50], ticks: [.1, 1, 50], log: true, dim: .55,  /* one day of rain under marks that stand for 30 days */
             name: 'Rain', pic: 'Rain on one day', long: 'Rain rate, daily', basis: 'observed', basisText: 'Satellite estimate',
             note: 'GPM IMERG rain estimate merged from several satellites, shown as a rate in mm per hour. Light rain below 0.1 mm/h is not drawn.',
             credit: 'GPM IMERG precipitation rate, via NASA GIBS', noReading: 'Pale blue to purple is snow. No colour: no rain, or under 0.1 mm/h' },
    fires: { id: 'VIIRS_NOAA20_Thermal_Anomalies_375m_All', wms: true, dim: .5,  /* the hot spots sit under the crop marks (2026-12-22) */
             name: 'Fires', long: 'Active fires and hot spots',
             basis: 'observed', basisText: 'Observed by satellite', swatches: [['#ef2727', 'Fire or thermal anomaly, 375 m pixel']],
             note: 'Hot spots detected on the date, day and night passes. Includes crop-residue burning and gas flares, so a dot is not a wildfire by itself.',
             credit: 'VIIRS NOAA-20 thermal anomalies 375 m (FIRMS), via NASA GIBS', noReading: 'No dot: no fire seen (cloud also hides fires)' },
    flood: { id: 'VIIRS_Combined_Flood_3-Day', tms: 'GoogleMapsCompatible_Level9', ext: 'png', cm: 'MODIS_Flood',
             name: 'Floods', long: 'Flood water, 3-day', basis: 'observed', basisText: 'Observed by satellite',
             note: 'Flood water seen over the three days ending on the date (VIIRS NOAA-20 and NOAA-21). Only flood and recurring-flood pixels are drawn; normal water (sea, lakes, rivers) is not. A dry month shows little. Cloud and terrain shadow can read as water.',
             credit: 'VIIRS NOAA-20 + NOAA-21 combined flood, 3-day, via NASA GIBS', noReading: 'No colour: no flood water seen, cloud, or too few clear views',
             /* The product is cut in 10° tiles. GIBS paints "insufficient data" grey 175 and normal surface water cyan 50,210,245
                tile by tile, so both showed up as blocks with straight edges (over the sea too). Both are cleared; the legend is
                written out here for the two classes that stay. */
             alpha: { '175,175,175': 0, '50,210,245': 0 },
             keyNote: 'Reading river points and flood alerts…',
             swatches: [['rgb(47,140,255)', 'Flood water, last 3 days'], ['rgba(150,180,205,.6)', 'Recurring flood (floods most years)']] },
    /* 2026-12-15 (owner: "show the water temp live on the satellite"): GHRSST MUR L4 daily anomaly vs the 2003-2014 mean.
       L4 is gap-filled from several satellites and buoys, so the ocean has no cloud holes. The Nino 3.4 box is outlined. */
    sst: (function () {
      // Keep the SST-specific integration here; other overlays retain their existing loaders.
      var baseDates = loadDates, baseLegend = loadLegend, baseDraw = drawOverlay, request = 0;
      loadDates = function (key, o) {
        if (key !== 'sst') return baseDates(key, o);
        var helper = window.FSEnsoSST;
        if (!helper) return Promise.resolve([]);
        return Promise.all([baseDates(key, o), helper.resolveDate()]).then(function (r) {
          var date = r[1];
          if (!date) { delete S.dates[key]; r = []; r.failed = S.dateErr[key] = 'no map tiles'; return r; }
          S.dates[key] = r[0].filter(function (day) { return day < date; }).concat(date);
          return S.dates[key];
        });
      };
      loadLegend = function (key, o) {
        if (key !== 'sst' || !window.FSEnsoSST) return baseLegend(key, o);
        return window.FSEnsoSST.loadLegend().then(function (legend) {
          if (!legend.entries) {
            S.legends[key] = Object.assign({}, legend, { units: '°C', ticks: o.ticks.map(function (v) {
              return { p: (v - o.range[0]) / (o.range[1] - o.range[0]) * 100, l: String(v) };
            }) });
            return S.legends[key];
          }
          S.legends[key] = Object.assign({}, legend, { ticks: legend.ticks.map(function (v) {
            return { p: (v + 5) * 10, l: (v > 0 ? '+' : '') + v };
          }) });
          return S.legends[key];
        });
      };
      drawOverlay = function () {
        var token = ++request;
        if (S.overlay !== 'sst') return baseDraw();
        var helper = window.FSEnsoSST, m = map(), wanted = S.date.sst;
        if (!helper || !m || !wanted) return;
        helper.resolveDate(wanted).then(function (date) {
          if (token !== request || S.overlay !== 'sst' || S.mode !== 'satellite' || S.date.sst !== wanted) return;
          if (!date) return;
          S.date.sst = date;
          if (S.layers.data) m.removeLayer(S.layers.data);
          S.layers.data = helper.createLayer(date, { pane: 'fsSatData', opacity: S.opacity, crossOrigin: true,
            keepBuffer: 1, updateWhenIdle: true, updateWhenZooming: false, attribution: 'NASA GIBS', maxNativeZoom: 7, maxZoom: 19 }, S.legends.sst);
          S.layers.data._fsKey = 'sst'; S.layers.data.addTo(m);
          floodEvents(); ninoBox(); refreshAttr(); renderPanel(); syncUrl(); renderState();
          var caption = document.getElementById('map-state');
          if (caption) caption.textContent = caption.textContent.replace('as of ' + date, 'as of ' + fmtDate(date));
        });
      };
      return { id: 'GHRSST_L4_MUR_Sea_Surface_Temperature_Anomalies', tms: 'GoogleMapsCompatible_Level7', ext: 'png', cm: 'GHRSST_Sea_Surface_Temperature_Anomalies',
             name: 'Sea temp', long: 'Sea-surface temperature anomaly, daily', basis: 'observed', basisText: 'Observed by satellite and buoys, gap-filled',
             range: [-3, 3], ticks: [-3, -1.5, 0, 1.5, 3], nino34: true,
             note: 'Sea surface on the date minus the 2003-2014 average for that month. Red is warmer than normal. The box marks Niño 3.4 (5°S-5°N, 170°W-120°W), the area NOAA uses to call El Niño.',
             keyNote: 'Analysed foundation temperature (GHRSST MUR L4): satellites and buoys merged onto a 1 km grid each day, so there are no cloud gaps. Newest available day, checked before loading.',
             credit: 'GHRSST MUR L4 sea-surface temperature anomaly (JPL), via NASA GIBS', noReading: 'No colour: land, sea ice' };
    })(),
  };
  var OVERLAY_ORDER = ['ndvi', 'lst', 'soil', 'rain', 'sst', 'fires', 'flood'];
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
  var RISK_MAX = 6;

  /* 2026-12-15: flat ground under data layers, the Sources popover, the no-reading swatch. */
  (function () {
    var st = document.createElement('style'); st.id = 'fs-satellite-styles-2';
    st.textContent = /* 2026-12-15 (owner: "same with vegetation on top"): a hidden ground left a hard dark band where NDVI has no reading (snow,
       polar night). The ground now stays, in dim greyscale, so land reads as background and only data is in colour. */
      '#map-canvas .leaflet-fsSatBase-pane svg{display:none;z-index:3;}#map-canvas.fs-sat-flat .leaflet-fsSatBase-pane svg{display:block;}#map-canvas.fs-sat-flat .leaflet-fsSatBase-pane{filter:saturate(.55) brightness(.5);}' /* 2026-12-22 (owner: "make the all signals map dark like the early warning tab"): every layer sits on this ground unless full-colour imagery is on */ +
      '#map-canvas.fs-sat-flat #map{background:#26282c !important;}' +
      '.fssat-srcbtn{background:none;border:0;padding:0 2px;color:var(--accent);font:inherit;cursor:pointer;}' +
      '.fssat-srcbtn:focus-visible{outline:2px solid var(--accent);}' +
      '#sat-credits{position:absolute;right:18px;bottom:66px;z-index:1001;width:320px;max-width:calc(100% - 36px);box-sizing:border-box;background:var(--bg2);border:1px solid var(--b2);border-radius:3px;padding:9px 12px;font:11px/1.5 Geist,sans-serif;color:var(--t2);box-shadow:var(--shadow-md);}' +
      '#sat-credits[hidden]{display:none;}#sat-credits ul{margin:6px 0 0;padding-left:16px;}#sat-credits li{margin-bottom:4px;}#sat-credits a{color:var(--accent);}' +
      '.fssat-x{background:none;border:1px solid var(--b2);color:var(--t1);width:24px;height:24px;border-radius:3px;cursor:pointer;}' +
      '.fssat-nr{margin-top:6px;}' +
      '.fssat-nino{color:#f2f2f2;font:600 11px/16px Geist,sans-serif;text-align:center;text-shadow:0 1px 2px #000;}' +
      '.fssat-knl{list-style:none;margin:6px 0 0;padding:0;}.fssat-knl li{margin:2px 0;padding-left:10px;position:relative;}.fssat-knl li:before{content:"-";position:absolute;left:0;opacity:.6;}' +
      /* 2026-12-20 (owner: "the image on map for flood should be a better visual"): water-blue, no more red marks. A spot from the
         daily scan is a fixed blue puddle (up to zoom 7); a GDACS alert is a dark badge with the alert ring and its date. */
      '.fssat-fhot{cursor:pointer;}.fssat-fhot svg{display:block;overflow:visible;filter:drop-shadow(0 0 1.5px #05080c) drop-shadow(0 1px 1px #05080c);}' +
      '.fssat-fhot path{fill:#2f8cff;stroke:#bfe2ff;stroke-width:1.3;}.fssat-fhot.is-seasonal path{fill:#7f9cb6;stroke:#c9d6e2;}' +
      '.fssat-flood{cursor:pointer;}.fssat-flood .fssat-fl-b{display:flex;align-items:center;justify-content:center;width:22px;height:22px;box-sizing:border-box;border-radius:50%;background:rgba(10,16,24,.92);border:2px solid var(--c);color:#bfe2ff;}' +
      '.fssat-flood .fssat-fl-d{position:absolute;left:24px;top:3px;white-space:nowrap;font:600 11px/16px Geist, sans-serif;color:#e8eef5;background:rgba(10,16,24,.85);padding:0 4px;border-radius:2px;}' +
      '.fssat-wkey{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:4px;font-size:11px;color:var(--t2);}.fssat-wkey span{display:flex;align-items:center;gap:5px;}' +
      '.fssat-wkey i{display:inline-block;width:14px;height:10px;border-radius:1px;}.fssat-wkey svg{color:#7cc4ff;}' +
      /* Court 21 Dec 2026: river points are modelled (GloFAS), so a dashed outline; GDACS alerts stay solid. */
      '.fssat-gauge span{display:block;width:12px;height:12px;margin:2px;box-sizing:border-box;border-radius:50%;background:color-mix(in srgb,var(--c) 55%,transparent);border:1.5px dashed var(--c);box-shadow:0 0 0 1px #0b0d10;cursor:pointer;}' +
      '.fssat-gauge span.is-flag{box-shadow:0 0 0 2px #fff,0 0 0 4px #0b0d10;}.fssat-gauge:focus-visible{outline:2px solid var(--accent);border-radius:50%;}' +
      '.fssat-gtipw{padding:8px 10px;}.fssat-gtip{font:11px/1.45 Geist,sans-serif;min-width:180px;}.fssat-gtip b{font-weight:600;}' +
      '.fssat-gtip-a{font:600 16px/1.2 Geist, sans-serif;margin:3px 0 4px;}.fssat-gtip-a span{font:400 11px Geist,sans-serif;color:var(--t2);}' +
      '.fssat-gtip-x{display:flex;justify-content:space-between;font:11px/1.3 Geist, sans-serif;color:var(--t-meta);margin:1px 0 4px;}.fssat-gtip-s{font-size:11px;color:var(--t-meta);margin-top:3px;}' +
      '.fssat-spark{display:block;overflow:visible;}' +
      '.fssat-gkey{margin-top:9px;}.fssat-gkey-h{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;color:var(--t2);}' +
      '.fssat-gkey-r{display:grid;grid-template-columns:repeat(6,1fr);justify-items:center;margin-top:6px;}.fssat-gkey-r i{width:11px;height:11px;border-radius:50%;border:1.5px dashed #0b0d10;box-sizing:border-box;}' +
      '.fssat-gkey-r i.is-flag{background:#2f62d0;box-shadow:0 0 0 2px #fff;}' +
      '.fssat-gkey-l{display:grid;grid-template-columns:repeat(6,1fr);font:11px/1.3 Geist, sans-serif;color:var(--t-meta);margin-top:3px;text-align:center;}' +
      '.fssat-flood span{display:flex;align-items:center;justify-content:center;width:22px;height:22px;box-sizing:border-box;border-radius:50%;background:rgba(14,18,24,.85);border:2px solid var(--c);color:var(--c);font:700 16px/1 Geist,sans-serif;cursor:pointer;}' +
      '.fssat-ax.is-ticks{display:block;position:relative;height:14px;}.fssat-ax.is-ticks span{position:absolute;top:0;transform:translateX(-50%);white-space:nowrap;}' +
      '.fssat-ax.is-ticks span.is-first{transform:none;}.fssat-ax.is-ticks span.is-last{transform:translateX(-100%);}' +
      '.fssat-north{margin:8px 0 0;}a.fssat-link{display:inline-block;text-decoration:none;margin-top:9px;}' +
      '.fssat-mbtn{display:flex;align-items:center;gap:6px;margin-top:8px;background:none;border:1px solid var(--accent-dim);color:var(--accent);font:500 12px/1 Geist,sans-serif;padding:7px 10px;border-radius:3px;cursor:pointer;min-height:30px;}' +
      '.fssat-mbtn::after{content:"";width:6px;height:6px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg) translateY(-2px);transition:transform .2s;}' +
      '.fssat-mbtn[aria-expanded="true"]::after{transform:rotate(-135deg) translateY(-1px);}.fssat-mbtn:hover{background:var(--accent-bg);}' +
      '.fssat-means{margin-top:8px;padding:9px 10px;background:var(--bg1);border:1px solid var(--b1);border-radius:3px;font-size:12px;line-height:1.5;color:var(--t2);}' +
      '.fssat-means[hidden]{display:none;}.fssat-mn-l{margin:0;color:var(--t1);font-size:12px;}.fssat-means ul{margin:6px 0 0;padding-left:15px;}.fssat-means li{margin-top:4px;}.fssat-means li b{color:var(--t1);font-weight:500;}' +
      '.fssat-means .fssat-more{margin-top:8px;}' +
      '.fssat-grd>summary{cursor:pointer;min-height:28px;line-height:28px;color:var(--t1);font-size:12px;}.fssat-grd[open]>summary{margin-bottom:6px;}.fssat-grd>summary:focus-visible{outline:2px solid var(--accent);outline-offset:1px;}' +
      '@media (max-width:600px){#sat-key .fssat-nr,#sat-key .fssat-kn,#sat-key .fssat-north,#sat-key .fssat-ramp,#sat-key .fssat-ax{display:none;}#sat-key .fssat-imgh{margin-top:6px;}#sat-key .fssat-gkey{margin-top:6px;}}';  /* phone: the key stays a strip; the rail below the map says the same */
    document.head.appendChild(st);
  })();
  var S = { mode: 'risk', base: 's2', overlay: null, date: {}, dates: {}, dateErr: {}, opacity: 0.85, score: 0, labels: true,
            layers: {}, legends: {}, userMoved: false, open: null, imgUnder: false };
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
    delete S.dateErr[key];
    return fetch(domainUrl(o)).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }).then(function (x) {
      var m = /<Domain>([^<]*)<\/Domain>/.exec(x), list = expand(m && m[1]).slice(-120);
      if (!list.length) throw new Error('no dates');
      S.dates[key] = list; return list;
    }).catch(function (e) { var f = []; f.failed = S.dateErr[key] = String(e.message || e); return f; });  /* 2026-12-15: a failed lookup is not cached; the next switch retries */
  }
  /* Daily swath layers (true colour, LST, fires, floods) fill in as the satellites pass, so a file dated today (UTC) is
     partial: the default is the newest complete day. Composites that end yesterday keep their newest date. */
  function defaultDate(key, list) {
    if (!list.length) return null;
    /* 2026-12-21: GIBS lists the 3-day flood composite for a day before it holds any pixels (19 and 20 Dec read empty on
       21 Dec, 18 Dec held them). Floods open on the day the daily scan (data/flood_hotspots.json) found water, else two days back. */
    if (key === 'flood') {
      var sd = S.fhot && S.fhot.data && S.fhot.data.date;
      if (sd && list.indexOf(sd) >= 0) return sd;
      var cut = iso(new Date(Date.now() - 2 * 864e5)), ok = list.filter(function (d) { return d <= cut; });
      if (ok.length) return ok[ok.length - 1];
    }
    var last = list[list.length - 1];
    return last >= iso(new Date()) && list.length > 1 ? list[list.length - 2] : last;
  }

  /* 2026-12-22 (owner: "the soil moisture and heat colours are not the best and more representative", "rain before it was better"): rain keeps
     NASA's own colours; heat runs blue (cold) to dark red (hot) and soil brown (dry) to blue (wet). Heat and soil are recoloured on the canvas. pal = [value, r, g, b, alpha] stops in the layer's unit; the value still comes from NASA's colour
     map, and the legend ramp is drawn from the same stops. */
  function palAt(o, v) {
    var P = o.pal, f = o.log ? function (x) { return Math.log(Math.max(x, 1e-6)); } : function (x) { return x; };
    if (v <= P[0][0]) return P[0].slice(1); if (v >= P[P.length - 1][0]) return P[P.length - 1].slice(1);
    for (var i = 1; P[i][0] < v; i++);
    var a = P[i - 1], b = P[i], t = (f(v) - f(a[0])) / (f(b[0]) - f(a[0]));
    return [1, 2, 3, 4].map(function (k) { var x = a[k] + (b[k] - a[k]) * t; return k < 4 ? Math.round(x) : x; });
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
      if (o.range) {
        /* Ramp cut to the range worth reading, ticks at round values (2026-12-15). GIBS keeps LST in kelvin: each entry's
           lower bound is the pixel's temperature; lut maps a tile pixel colour to it so the tiles can be clipped. */
        var off = o.kelvin ? 273.15 : 0, lut = {}, inr = [];
        ents.forEach(function (e) { var k = num(e); if (!isFinite(k)) return; var c = e.getAttribute('rgb').split(',').map(Number); lut[c[0] * 65536 + c[1] * 256 + c[2]] = k - off; if (k - off >= o.range[0] && k - off <= o.range[1]) inr.push(e); });
        if (!inr.length) throw new Error('empty range');
        var f0 = o.log ? Math.log : function (x) { return x; }, f1 = o.log ? Math.exp : f0, a0 = f0(o.range[0]), span = f0(o.range[1]) - a0;
        for (var j = 0; j < n; j++) { if (o.pal) { var q = palAt(o, f1(a0 + span * j / (n - 1))); stops.push('rgba(' + q.slice(0, 3).join(',') + ',' + q[3].toFixed(2) + ')'); } else stops.push(rgb(inr[Math.round(j * (inr.length - 1) / (n - 1))])); }
        S.legends[key] = { ramp: 'linear-gradient(90deg,' + stops.join(',') + ')', units: o.kelvin ? '°C' : (cm.getAttribute('units') || ''), lut: lut,
                           ticks: o.ticks.map(function (t) { return { p: (f0(t) - a0) / span * 100, l: (t >= o.range[1] ? '≥' : '') + t }; }), log: !!o.log };
        return S.legends[key];
      }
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
                         log: false };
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
  /* 2026-12-22: Antarctica and Greenland are white in the imagery, the brightest patches on the dark map. A flat dark fill
     covers both while the dark ground is on (CSS hides it with full-colour imagery). */
  function iceCover(m) {
    if (S.ice || !window._geoPromise) return;
    S.ice = window._geoPromise.then(function (g) {
      var fs = g.features.filter(function (f) { return /^(ATA|GRL)$/.test((f.properties || {}).ADM0_A3 || ''); }), r = L.svg({ pane: 'fsSatBase', padding: .5 });
      [-360, 0, 360].forEach(function (d) {
        L.geoJSON(fs, { pane: 'fsSatBase', renderer: r, interactive: false, style: { stroke: false, fillColor: '#3a4048', fillOpacity: 1, className: 'fssat-ice' }, coordsToLatLng: function (c) { return L.latLng(Math.max(-85, c[1]), c[0] + d); } }).addTo(m);
      });
    }).catch(function () { S.ice = null; });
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
      var opt = { pane: 'fsSatBase', maxNativeZoom: b.maxNative, maxZoom: 19, attribution: b.attribution, crossOrigin: true, keepBuffer: 1, updateWhenIdle: true, updateWhenZooming: false };
      if (b.gibs) {
        /* 2026-12-15 (owner: "nasa daily still bugs on top"): VIIRS true colour is black where no swath saw daylight (polar
           night, swath gaps), drawn as a hard black band with a ragged edge. Those pure-black pixels are cleared and the
           Sentinel-2 2024 composite shows through, so the daily image sits on a full map; the key says where it is filled. */
        var g = BASES.s2;
        S.layers.base = L.layerGroup([
          L.tileLayer(g.url, { pane: 'fsSatBase', maxNativeZoom: g.maxNative, maxZoom: 19, attribution: g.attribution, crossOrigin: true, keepBuffer: 1, updateWhenIdle: true, updateWhenZooming: false }),
          dropTile(url, Object.assign(opt, { zIndex: 2, feather: 48, bounds: L.latLngBounds([[-60, -720], [85, 720]]) /* Antarctic sea ice left a cut rectangle; the composite covers it */, px: function (rr, gg, bb) { var mx = Math.max(rr, gg, bb); return mx <= 8 ? 0 : mx >= 56 ? 1 : (mx - 8) / 48; } /* 2026-12-15: twilight fades into the composite instead of a hard cut */ }))
        ]).addTo(m);
      } else S.layers.base = L.tileLayer(url, opt).addTo(m);
      iceCover(m);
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
  var RESET_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11.5 12 4l8 7.5M6.5 9.5V20h11V9.5"/></svg>';
  function setLabels() {
    var m = map(); if (!m) return;
    var want = S.mode !== 'risk' && S.labels && S.base !== 'osm';
    if (want && !S.layers.labels) S.layers.labels = L.tileLayer(LABELS.url, { pane: 'fsSatLabels', maxNativeZoom: 17, maxZoom: 19, attribution: LABELS.attribution, keepBuffer: 1, updateWhenIdle: true, updateWhenZooming: false });
    if (S.layers.labels) S.layers.labels._retainParent = function () { return false; };   /* 2026-12-25: a name from the old zoom, blown up to half the map, is worse than no name while the new tiles load */
    if (S.layers.labels) { if (want && !m.hasLayer(S.layers.labels)) S.layers.labels.addTo(m); if (!want && m.hasLayer(S.layers.labels)) m.removeLayer(S.layers.labels); }
    refreshAttr();
  }
  function pacific(fly) { map()[fly ? 'flyToBounds' : 'fitBounds']([[-35, -200], [40, -60]], { duration: 0.8, animate: !!fly, paddingTopLeft: [20, 100] }); }
  /* 2026-12-25 (owner): leaving Sea temperature puts the map back where it was before the layer moved it to the Pacific. */
  function backFromPacific() {
    var m = map(), b = S.before; S.before = null;
    if (S.focus || S.applying) return;
    if (b) { S.userMoved = b.moved; m.flyTo(b.c, b.z, { duration: 0.8 }); } else home();
  }
  /* The view the map opens with: the crop belt in Satellite, the whole choropleth in Risk score. */
  function home() {
    var m = map(); S.userMoved = false;
    if (S.mode === 'risk') m.setView(m.options.center, m.options.zoom, { animate: false }); else fitCropBelt();
  }
  function setOverlay(key) {
    var m = map(); if (!m) return;
    if (S.layers.data) { m.removeLayer(S.layers.data); S.layers.data = null; }
    var was = S.overlay; S.overlay = OVERLAYS[key] ? key : null;
    floodEvents(); ninoBox();
    /* Sea temp: bring the Pacific in, with Niño 3.4 clear of the left panel, unless it is already in view. */
    if (S.overlay === 'sst' && !S.applying) { if (was !== 'sst' && !S.focus) S.before = { c: m.getCenter(), z: m.getZoom(), moved: S.userMoved }; pacific(true); }
    else if (was === 'sst' && S.overlay !== 'sst') backFromPacific();
    renderPanel(); syncUrl(); refreshAttr(); flatGround();
    try { document.dispatchEvent(new CustomEvent('fssat:layer', { detail: S.overlay })); } catch (e) {}  /* the right rail (fs-sat-rail.js) follows the layer */
    if (!S.overlay) return;
    var o = OVERLAYS[key], want = key;
    var scan = key === 'flood' && !S.fhot ? fetch('data/flood_hotspots.json').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j && !S.fhot) S.fhot = j; }).catch(function () {}) : null;
    Promise.all([loadDates(key, o), loadLegend(key, o), scan]).then(function (r) {
      if (S.overlay !== want || S.mode !== 'satellite') return;
      var list = r[0];
      if (!list.length) { renderPanel(); return; }
      if (!S.date[key] || list.indexOf(S.date[key]) < 0) S.date[key] = defaultDate(key, list);
      drawOverlay(); renderPanel(); syncUrl();
    });
  }
  /* A tile layer that scales the alpha of tile pixels by colour on a canvas: options.px(r, g, b) returns 0 (clear) to 1 (keep), or [r, g, b, alpha]. */
  var DropTile = null;
  function dropTile(url, opts) { DropTile = DropTile || L.TileLayer.extend({ createTile: function (coords, done) {
    var c = document.createElement('canvas'), sz = this.getTileSize(), img = new Image(), px = this.options.px, fe = this.options.feather | 0;
    c.width = sz.x; c.height = sz.y; img.crossOrigin = 'anonymous';
    img.onload = function () {
      try { var x = c.getContext('2d'); x.drawImage(img, 0, 0, c.width, c.height); var d = x.getImageData(0, 0, c.width, c.height), p = d.data, last = -1, a = 1;
        for (var i = 0; i < p.length; i += 4) {
          var k = p[i] * 65536 + p[i + 1] * 256 + p[i + 2]; if (k !== last) { last = k; a = px(p[i], p[i + 1], p[i + 2]); }
          if (a.length) { p[i] = a[0]; p[i + 1] = a[1]; p[i + 2] = a[2]; p[i + 3] = Math.round(p[i + 3] * a[3]); continue; }   /* a recoloured pixel */
          if (a !== 1) p[i + 3] = Math.round(p[i + 3] * a);
        }
        /* feather: below a cleared run (polar night cut by NASA's sun-angle limit, a straight edge), alpha ramps up over
           this many pixels, so the composite under it blends in instead of meeting it at a hard line. */
        var W = c.width, H = c.height;
        if (fe) for (var cx = 0; cx < W; cx++) { var run = fe, gap = 0; for (var cy = 0; cy < H; cy++) { var q = (cy * W + cx) * 4;
          if (p[q + 3] === 0) { if (++gap >= 24) run = 0; continue; } gap = 0; if (run < fe) /* only after a long cleared run: thin swath gaps must not drip */ { p[q + 3] = Math.round(p[q + 3] * (run + 1) / (fe + 1)); run++; } } }
        x.putImageData(d, 0, 0); } catch (e) {}
      done(null, c);
    };
    img.onerror = function (e) { done(e, c); };
    img.src = this.getTileUrl(coords);
    return c;
  } }); return new DropTile(url, opts); }
  /* 2026-12-15 (owner: "the flood overlay on map should be more visual"): GIBS thins the 375 m flood pixels as it builds the
     world-scale tiles (one 13 Dec tile: 34 flood pixels at zoom 3, 155 in its four zoom-4 children, 640 at zoom 5), so real
     flood water vanished below zoom 6. Below zoom 6 each tile is built from its four children one level deeper, any flood
     pixel in a 2x2 block wins (flood over recurring flood), and the result is grown by 1-2 px so it reads at world scale. That
     is 4 tile requests per drawn tile instead of 1 (about 100 at zoom 3-5 on a 1440 px page); from zoom 6 the native tile is
     drawn as it comes, true size. Only the two flood classes are kept: grey "insufficient data" and cyan normal water go. */
  /* GIBS classes kept: rgb(250,30,36) flood, rgb(255,255,0) recurring flood (matched by range in floodTile). */
  /* 2026-12-20 (owner: "the image on map for flood should be a better visual"): flood water is water-blue with a pale 1 px
     shoreline; recurring flood is a muted grey-blue under it. */
  var FLOOD_RGB = [null, [150, 180, 205], [47, 140, 255]];
  var FloodTile = null;
  function floodTile(url, opts) {
    FloodTile = FloodTile || L.TileLayer.extend({ createTile: function (coords, done) {
      /* 2026-12-15 (owner: "floods barely show"): two levels deeper at zoom 3 and below (zoom 5 holds about 4x the flood pixels of zoom 4) */
      /* 2026-12-20: one level deeper up to zoom 8 as well; GIBS thins its own zoom 6-8 tiles the same way. */
      var c = document.createElement('canvas'), z = coords.z, deep = z < 6, lv = z <= 3 ? 2 : z <= 8 ? 1 : 0, k = 1 << lv, W = 256 * k;
      c.width = 256; c.height = 256;
      var src = document.createElement('canvas'); src.width = W; src.height = W;
      var sx = src.getContext('2d'), left = k * k, ok = 0;
      var tpl = this._url;
      var fin = function () {
        if (--left > 0) return;
        if (!ok) { done(new Error('flood tile'), c); return; }
        try {
          var p = sx.getImageData(0, 0, W, W).data, cls = new Uint8Array(65536), i, x, y;
          for (y = 0; y < 256; y++) for (x = 0; x < 256; x++) {
            var best = 0;
            for (var dy = 0; dy < k; dy++) for (var dx = 0; dx < k; dx++) {
              var q = ((y * k + dy) * W + x * k + dx) * 4; if (!p[q + 3]) continue;
              /* 2026-12-21: by colour range, not exact value: the browser's PNG decode can land a channel one step off
                 (the exact key matched rgb(249,30,36) while GIBS serves 250,30,36, so most flood water never drew). */
              var r0 = p[q], g0 = p[q + 1], b0 = p[q + 2];
              var v = r0 >= 235 && g0 <= 50 && b0 <= 55 ? 2 : r0 >= 235 && g0 >= 235 && b0 <= 40 ? 1 : 0; if (v > best) best = v;
            }
            cls[y * 256 + x] = best;
          }
          /* Flood water grows by 2 px at zoom 3 and below, 1 px at 4-5; recurring flood (context, not this week's water) by
             1 px at zoom 3 and below only, and is drawn at 65% so new flood water stands out. */
          /* 2026-12-20: no more growing. A drawn pixel is a block of the screen with any flood water in it at this zoom, so the
             footprint shrinks and grows with the zoom like the water itself; the scan spots (blue puddles) find it at world scale. */
          var rr = [0, 0, 0], out = cls;
          if (deep) {
            out = new Uint8Array(65536);
            for (y = 0; y < 256; y++) for (x = 0; x < 256; x++) {
              var v0 = cls[y * 256 + x]; if (!v0) continue; var r = rr[v0];
              for (var yy = Math.max(0, y - r); yy <= Math.min(255, y + r); yy++) for (var xx = Math.max(0, x - r); xx <= Math.min(255, x + r); xx++) if (out[yy * 256 + xx] < v0) out[yy * 256 + xx] = v0;
            }
          }
          var cx = c.getContext('2d'), img = cx.createImageData(256, 256), d = img.data;
          for (i = 0; i < 65536; i++) { var cl = out[i]; if (!cl || (cl === 1 && z < 5)) continue; /* recurring flood only from zoom 5: at world scale its specks read as floods */ var rgb = FLOOD_RGB[cl]; d[i * 4] = rgb[0]; d[i * 4 + 1] = rgb[1]; d[i * 4 + 2] = rgb[2]; d[i * 4 + 3] = cl === 2 ? 235 : 150; }
          /* crisp edge: flood pixels on the water's edge turn pale blue (a shoreline), so the blue reads against dark ground and
             against imagery alike; a 1 px dark halo outside keeps it off bright cloud and sand. */
          for (y = 1; y < 255; y++) for (x = 1; x < 255; x++) { i = y * 256 + x;
            var nb = (out[i - 1] === 2) + (out[i + 1] === 2) + (out[i - 256] === 2) + (out[i + 256] === 2);
            if (out[i] === 2 && nb > 0 && nb < 4) {  /* a lone pixel stays full blue */ d[i * 4] = 190; d[i * 4 + 1] = 226; d[i * 4 + 2] = 255; d[i * 4 + 3] = 255; }
            else if (!out[i] && nb) { d[i * 4] = 6; d[i * 4 + 1] = 12; d[i * 4 + 2] = 20; d[i * 4 + 3] = 170; } }
          cx.putImageData(img, 0, 0);
        } catch (e) {}
        done(null, c);
      };
      for (var dy = 0; dy < k; dy++) for (var dx = 0; dx < k; dx++) (function (dx, dy) {
        var im = new Image(); im.crossOrigin = 'anonymous';
        im.onload = function () { ok++; sx.drawImage(im, dx * 256, dy * 256, 256, 256); fin(); };
        im.onerror = fin;
        im.src = tpl.replace('{z}', z + lv).replace('{y}', coords.y * k + dy).replace('{x}', coords.x * k + dx);
      })(dx, dy);
      return c;
    } });
    return new FloodTile(url, opts);
  }
  /* The pixel rule for a layer, or null when its tiles are drawn as they come. */
  function pixelRule(key, o) {
    if (o.alpha) { var m = {}; Object.keys(o.alpha).forEach(function (k) { var c = k.split(',').map(Number); m[c[0] * 65536 + c[1] * 256 + c[2]] = o.alpha[k]; }); return function (r, g, b) { var a = m[r * 65536 + g * 256 + b]; return a == null ? 1 : a; }; }
    var lut = (S.legends[key] || {}).lut;
    if (o.pal && lut) {
      /* The browser's PNG decode can land a channel a step off, so an unknown colour takes the nearest entry (cached). */
      var seen = {}, keys = Object.keys(lut).map(Number);
      return function (r, g, b) {
        var k = r * 65536 + g * 256 + b; if (seen[k]) return seen[k];
        var v = lut[k];
        if (v == null) { var bd = Infinity; keys.forEach(function (q) { var d = Math.pow((q >> 16) - r, 2) + Math.pow((q >> 8 & 255) - g, 2) + Math.pow((q & 255) - b, 2); if (d < bd) { bd = d; v = lut[q]; } }); }
        return (seen[k] = o.clipC != null && v < o.clipC ? [0, 0, 0, 0] : palAt(o, v));
      };
    }
    return null;
  }
  var dataOp = function () { return S.opacity * ((OVERLAYS[S.overlay] || {}).dim || 1); };
  function drawOverlay() {
    var m = map(), key = S.overlay, o = OVERLAYS[key]; if (!m || !o) return;
    var d = S.date[key]; if (!d) return;
    try { document.dispatchEvent(new CustomEvent('fssat:date')); } catch (e) {}   /* the marks follow the date (js/fs-sat-dots.js) */
    /* WMTS layers are rebuilt on a date change: Leaflet 1.9 setUrl() redraws at the map's fractional zoom (zoomSnap 0.25)
       and asks GIBS for tiles like .../2.5/2/4.png, which answer HTTP 400. */
    if (S.layers.data && S.layers.data._fsKey === key && o.wms) { S.layers.data.setParams({ TIME: d }); S.layers.data.setOpacity(dataOp()); return; }
    if (S.layers.data) m.removeLayer(S.layers.data);
    var common = { pane: 'fsSatData', opacity: dataOp(), crossOrigin: true, keepBuffer: 1, updateWhenIdle: true, updateWhenZooming: false, attribution: 'NASA GIBS' };
    if (o.south != null) common.bounds = L.latLngBounds([[o.south, -720], [85, 720]]);
    S.layers.data = key === 'flood' ? floodTile(gibsUrl(o, d), Object.assign(common, { maxNativeZoom: 9, maxZoom: 19 }))
      : o.wms
      ? L.tileLayer.wms(GIBS + '/wms/epsg3857/best/wms.cgi', Object.assign(common, { layers: o.id, format: 'image/png', transparent: true, version: '1.1.1', uppercase: true, TIME: d, maxZoom: 19 }))
      : (pixelRule(key, o) ? dropTile(gibsUrl(o, d), Object.assign(common, { maxNativeZoom: +o.tms.replace(/\D+/g, ''), maxZoom: 19, px: pixelRule(key, o) }))
        : L.tileLayer(gibsUrl(o, d), Object.assign(common, { maxNativeZoom: +o.tms.replace(/\D+/g, ''), maxZoom: 19 })));
    S.layers.data._fsKey = key;
    S.layers.data.addTo(m);
    floodEvents(); ninoBox();
    refreshAttr();
  }
  /* 2026-12-15 (owner: "floods also still look weird on the map"): the VIIRS flood product has no flood pixels left once
     GIBS shrinks it to world scale, so the layer looked empty. Current GDACS flood alerts are drawn as fixed-size marks
     (observed alerts, not modelled); a click zooms to zoom 6, where the flood pixels resolve. */
  function ninoBox() {
    var m = map(); if (!m) return;
    if (S.ninoLayer) { m.removeLayer(S.ninoLayer); S.ninoLayer = null; }
    if (S.mode !== 'satellite' || !S.overlay || !OVERLAYS[S.overlay].nino34) return;
    if (window.FSSatDots && FSSatDots.drawsNino) return;  /* 2026-12-20: js/fs-sat-dots.js draws all four Niño boxes and the Peru coast */
    S.ninoLayer = L.layerGroup([-360, 0, 360].map(function (sh) {
      return L.rectangle([[-5, -170 + sh], [5, -120 + sh]], { pane: 'fsEw', color: '#f2f2f2', weight: 1.5, dashArray: '5 4', fill: false, interactive: false }); /* above the data pane */
    }).concat([L.marker([5, -145], { pane: 'fsEw', interactive: false, icon: L.divIcon({ className: 'fssat-nino', iconSize: [80, 16], iconAnchor: [40, 20], html: 'Niño 3.4' }) })])).addTo(m);
  }
  /* 2026-12-15 (owner: "the flood overlay on map should be more visual and better"): river gauges are fixed-size dots on a
     diverging ramp, brown (flow below the usual for the month, 1997-2020) through grey to blue (above); a 5-year flood flow gets a
     white ring. Hover shows the 30-day series. GloFAS is a river model, so every gauge says "GloFAS model". */
  /* Diverging, grey midpoint; adjacent steps checked with the dataviz validator against the dark map (normal-vision and CVD
     separation pass, contrast >= 3:1). */
  var GAUGE_BINS = [[-50, '#8f5a26', 'Far below normal (under -50%)'], [-15, '#d08a45', 'Below normal'], [15, '#c4c6ca', 'Near normal (within 15%)'],
                    [75, '#62a6ff', 'Above normal'], [Infinity, '#2f62d0', 'High (over +75%)']];
  function gaugeCol(a) { if (typeof a !== 'number' || !isFinite(a)) return '#6b6e74'; for (var i = 0; i < GAUGE_BINS.length; i++) if (a <= GAUGE_BINS[i][0]) return GAUGE_BINS[i][1]; return GAUGE_BINS[4][1]; }
  /* A 30-day sparkline: grey for the first 23 days, the gauge colour for the last 7 (the window the % compares), dashed
     line at the 30-day mean. Inline SVG, no scale: it shows shape, the numbers sit beside it. */
  function spark(s, w, h, col) {
    s = (s || []).filter(function (v) { return typeof v === 'number' && isFinite(v); }); var n = s.length; if (n < 8) return '';
    var lo = Math.min.apply(null, s), hi = Math.max.apply(null, s), r = hi - lo || 1, mean = s.reduce(function (a, b) { return a + b; }, 0) / n;
    var X = function (i) { return (2 + i * (w - 5) / (n - 1)).toFixed(1); }, Y = function (v) { return (h - 2 - (v - lo) / r * (h - 4)).toFixed(1); };
    var p = s.map(function (v, i) { return X(i) + ',' + Y(v); });
    return '<svg class="fssat-spark" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true">' +
      '<line x1="1" x2="' + (w - 1) + '" y1="' + Y(mean) + '" y2="' + Y(mean) + '" stroke="#80848b" stroke-width="1" stroke-dasharray="2 2"/>' +
      '<polyline points="' + p.slice(0, n - 6).join(' ') + '" fill="none" stroke="#9a9da3" stroke-width="1.25" stroke-linejoin="round"/>' +
      '<polyline points="' + p.slice(n - 7).join(' ') + '" fill="none" stroke="' + col + '" stroke-width="2" stroke-linejoin="round"/>' +
      '<circle cx="' + X(n - 1) + '" cy="' + Y(s[n - 1]) + '" r="2.2" fill="' + col + '"/></svg>';
  }
  /* A river point whose 30-day mean is under 20 m³/s is not drawn, and the key names it (2026-12-15: Yangtze at Wuhan read
     12 m³/s on a side channel before the points were re-snapped; 2026-12-20: the Mangoky at Banian is on its main channel
     but reads about 17 m³/s at the end of the dry season). */
  function gaugeOk(g) {
    var m = g && g.discharge_30d_m3s != null ? g.discharge_30d_m3s : null, s = (g && g.series) || [];
    if (m == null && s.length) m = s.reduce(function (a, b) { return a + (+b || 0); }, 0) / s.length;
    return !(g && g.off_channel) && m != null && m >= 20;
  }
  /* % against the median flow of the month in 1997-2020 (pct_of_usual, refresh_openmeteo_flood.py). */
  function gaugePct(g) { return g && typeof g.pct_of_usual === 'number' ? g.pct_of_usual - 100 : null; }
  function gaugeTip(g, iso) {
    var a = gaugePct(g), col = gaugeCol(a), num = function (v) { return Math.round(v).toLocaleString('en-GB'); };
    return '<div class="fssat-gtip"><b>' + esc(g.river || iso) + '</b>' +
      '<div class="fssat-gtip-a" style="color:' + col + '">' + (typeof a === 'number' ? (a > 0 ? '+' : '') + Math.round(a) + '%' : 'n/a') + '<span> against the usual for this month</span></div>' +
      spark(g.series, 180, 40, col) + '<div class="fssat-gtip-x"><span>30 days</span><span>' + esc(g.data_date ? fmtDate(g.data_date) : '') + '</span></div>' +
      '<div>' + num(g.discharge_7d_m3s) + ' m³/s, 7-day mean' + (typeof g.usual_month_m3s === 'number' ? '; usual ' + num(g.usual_month_m3s) : '') + (g.flood_flag ? ' · <b>flood flow, seen once in ' + (g.return_period_years || 5) + ' years</b>' : '') + '</div>' +
      '<div class="fssat-gtip-s">GloFAS model via Open-Meteo, not a gauge reading · click to fly there</div></div>';
  }
  /* A spot of flood water: a fixed-size puddle in the same water-blue and pale shoreline as the pixels themselves. */
  var PUDDLE = '<svg viewBox="0 0 18 13" width="18" height="13" aria-hidden="true"><path d="M3.2 3.4C5 .9 9.4 1.5 11.6 2.3c2.6.9 5.3 2.2 4.9 5-.4 2.9-4.3 4.3-7.6 3.9C5.5 10.8 1.6 9.9 1.5 7.1c-.1-1.4.8-2.6 1.7-3.7z"/></svg>';
  /* The flood wave glyph (same drawing as the Flood type on the Risk score map), w px. */
  function waveSvg(W) { return '<svg viewBox="0 0 24 24" width="' + W + '" height="' + W + '" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M2 9c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2 2-2 4-2"/><path d="M2 15.5c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2 2-2 4-2"/></svg>'; }
  /* 2026-12-22 (owner: "flood tab it doesnt show anything when you click"): a click flies to the water, keeps the mark on it and
     opens what was seen there, with the growing regions that have flood water in their box. */
  function floodPop(sp, date) {
    var m = map(), near = (((S.fhot || {}).data || {}).crop_regions || []).map(function (c) { var r = window.FSCrop && FSCrop.region(c.id); return r && Math.abs(r.lat - sp.lat) <= 3 && Math.abs(r.lon - sp.lon) <= 3 ? r : null; }).filter(Boolean);
    S.floodPopup = L.popup({ className: 'fssat-popup', maxWidth: 270, offset: [0, -6], autoPan: false }).setLatLng([sp.lat, sp.lon]).setContent('<div class="fssat-pop"><b>Flood water seen from space</b><p>' +
      (sp.recurring_px > sp.flood_px ? 'Mostly land that floods in most years, such as a wetland or lake edge.' : 'Water where this product does not expect it.') + ' Bright blue is the water itself.</p>' +
      (near.length ? '<p><b>Growing regions with flood water nearby</b></p>' + near.slice(0, 6).map(function (r) { return '<button type="button" class="fssat-link" data-satq="' + esc(r.id) + '">' + esc((r.crop_label || r.crop) + ', ' + r.place) + '</button>'; }).join(' ')
        : '<p>No growing region we track has flood water within 3 degrees of this spot.</p>') +
      '<div class="fssat-pop-m">VIIRS, 3 days to ' + esc(date ? fmtDate(date) : 'n/a') + ', observed. Reservoirs and cloud shadow can read as water.</div></div>').openOn(m);
  }
  /* Scan spots locate flood water at world and regional scale; from zoom 8 the water itself resolves, so they step aside. */
  function floodSpotZoom() { var m = map(); if (!m || !S.floodLayer || !S.floodSpots) return; var on = m.getZoom() < 8;
    S.floodSpots.forEach(function (mk) { if (on && !S.floodLayer.hasLayer(mk)) S.floodLayer.addLayer(mk); if (!on && S.floodLayer.hasLayer(mk)) S.floodLayer.removeLayer(mk); }); }
  function loadGdacs() {
    if (S.gdacs) return Promise.resolve(S.gdacs);
    if (!S.gdacsPromise) S.gdacsPromise = fetch('data/gdacs.json').then(function (r) { if (!r.ok) throw new Error('GDACS HTTP ' + r.status); return r.json(); })
      .then(function (j) { S.gdacsErr = null; S.gdacs = j; return j; }).finally(function () { S.gdacsPromise = null; });
    return S.gdacsPromise;
  }
  function floodMarkers(j, pane) {
    var m = map(), ev = (j && j.data) || {}, marks = [];
    Object.keys(ev).forEach(function (k) {
      var e = ev[k] || {}, lat = +e.lat, lng = +e.lng;
      /* is_current is a JSON boolean (gdacs.json); the old String(...) === 'True' test never matched, so no alert drew. */
      if (e.event_type !== 'FL' || !(e.is_current === true || e.is_current === 'True') || !isFinite(lat) || !isFinite(lng)) return;
      var lvl = String(e.alert_level || '').toLowerCase(), col = lvl === 'red' ? '#e0483b' : '#e8913a';
      var since = e.from_date ? fmtDate(String(e.from_date).slice(0, 10)).replace(/ \d{4}$/, '') : '';
      var mk = L.marker([lat, lng], { pane: pane || 'markerPane', keyboard: true, zIndexOffset: 600, title: 'GDACS ' + (e.alert_level || '') + ' flood alert: ' + (e.title || ''),
        icon: L.divIcon({ className: 'fssat-flood', iconSize: [22, 22], iconAnchor: [11, 11],
          html: '<span class="fssat-fl-b" style="--c:' + col + '" aria-hidden="true">' + waveSvg(13) + '</span>' + (since ? '<span class="fssat-fl-d" aria-hidden="true">since ' + esc(since) + '</span>' : '') }) });
      mk.bindTooltip('<b>' + esc(e.title || 'Flood') + '</b><br>GDACS ' + esc(e.alert_level || '') + ' alert · ' + esc(e.from_date || '') + ' to ' + esc(e.to_date || '') +
        '<br>Click to zoom to the flood area', { direction: 'top', offset: [0, -10], className: 'fssat-tip' });
      mk.on('click', function () { m.flyTo([lat, lng], Math.max(m.getZoom(), 6), { duration: 0.8 }); });
      marks.push(mk);
    });
    return marks;
  }
  function floodEvents() {
    var m = map(); if (!m) return;
    if (!m._fsFloodZ) { m._fsFloodZ = true; m.on('zoomend', floodSpotZoom); }
    if (S.floodLayer) { m.removeLayer(S.floodLayer); S.floodLayer = null; }
    if (S.floodPopup) { S.floodPopup.remove(); S.floodPopup = null; }
    if (S.mode !== 'satellite' || S.overlay !== 'flood') return;
    var get = function (f) { return fetch('data/' + f).then(function (r) { if (!r.ok) throw new Error(f + ' HTTP ' + r.status); return r.json(); }); };
    Promise.all([loadGdacs().catch(function (e) { S.gdacsErr = String(e.message || e); return { data: {} }; }),
      S.glofas ? S.glofas : get('openmeteo_flood.json').then(function (j) { S.glofas = j; return j; }).catch(function (e) { S.glofasErr = String(e.message || e); return { data: {} }; }),
      S.fhot ? S.fhot : get('flood_hotspots.json').then(function (j) { S.fhot = j; return j; }).catch(function (e) { S.fhotErr = String(e.message || e); return { data: {} }; })])
      .then(function (both) { var j = both[0];
      if (S.overlay !== 'flood' || S.mode !== 'satellite' || S.floodLayer) return;
      var marks = floodMarkers(j), nAlert = marks.length;
      var gz = (S.glofas && S.glofas.data) || {}, nGauge = 0, nHigh = 0, nLow = 0;
      Object.keys(gz).forEach(function (iso) {
        var g = gz[iso] || {}, la = +g.lat, lo = +g.lon;
        if (!isFinite(la) || !isFinite(lo)) return;
        if (!gaugeOk(g)) { nLow++; return; }
        nGauge++; if (g.flood_flag) nHigh++;
        var gm = L.marker([la, lo], { keyboard: true, zIndexOffset: g.flood_flag ? 400 : 100, title: (g.river || iso) + ', GloFAS model',
          icon: L.divIcon({ className: 'fssat-gauge', iconSize: [16, 16], iconAnchor: [8, 8], html: '<span class="' + (g.flood_flag ? 'is-flag' : '') + '" style="--c:' + gaugeCol(gaugePct(g)) + '" aria-hidden="true"></span>' }) });
        gm.bindTooltip(gaugeTip(g, iso), { direction: 'top', offset: [0, -8], className: 'fssat-tip fssat-gtipw' });
        gm.on('click', function () { m.flyTo([la, lo], Math.max(m.getZoom(), 7), { duration: 0.8 }); });
        marks.push(gm);
      });
      /* 2026-12-15 (owner: "floods barely show on map"): flood water hotspots from a daily scan of the zoom-6 VIIRS tiles
         (scripts/build_flood_hotspots.py). Fixed-size blue puddles since 2026-12-20, observed, shown below zoom 6; a click zooms in to where the pixels show. */
      var fh = (both[2] && both[2].data) || {}, nSpot = 0; S.floodSpots = [];
      (fh.spots || []).forEach(function (sp) {
        var la = +sp.lat, lo = +sp.lon; if (!isFinite(la) || !isFinite(lo)) return; nSpot++;
        var seasonal = sp.recurring_px > sp.flood_px;
        var hm = L.marker([la, lo], { keyboard: true, zIndexOffset: 300, title: 'Flood water seen by satellite',
          icon: L.divIcon({ className: 'fssat-fhot' + (seasonal ? ' is-seasonal' : ''), iconSize: [18, 13], iconAnchor: [9, 6], html: PUDDLE }) });
        hm.bindTooltip('<b>Flood water seen</b> (VIIRS, 3 days to ' + esc(fh.date || '') + ')<br>' + sp.flood_px + ' flood pixels in this ' + (360 / 64).toFixed(1) + '° tile (zoom-6 index, not km²)' +
          (seasonal ? '<br>Mostly where it floods most years (wetland, lake edge)' : '') + '<br>Can include reservoirs and wetlands above their usual extent. Click to see the water and the crops near it.', { direction: 'top', offset: [0, -8], className: 'fssat-tip' });
        hm.on('click', function () { m.flyTo([la, lo], Math.max(m.getZoom(), 7), { duration: 0.8 }); floodPop({ lat: la, lon: lo, flood_px: sp.flood_px, recurring_px: sp.recurring_px }, fh.date); });
        S.floodSpots.push(hm); if (m.getZoom() < 8) marks.push(hm);
      });
      S.floodLayer = L.layerGroup(marks).addTo(m);
      var gd = (j && j._meta && (j._meta.generated_at || j._meta.fetched_at)) || '';
      /* 2026-12-16 (owner: "recut this"): four short lines instead of one run-on note. */
      var dmy = function (iso) { var d = new Date(String(iso || '') + 'T00:00:00Z'); return isNaN(d) ? 'n/a' : d.getUTCDate() + ' ' + ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()]; };
      S.floodNote = [
        S.fhotErr ? 'Flood water scan unavailable' : nSpot + ' places with flood water (blue puddles, up to zoom 7), VIIRS 3 days to ' + dmy(fh.date),
        S.gdacsErr ? 'GDACS alert feed unavailable' : nAlert ? nAlert + ' GDACS flood alert' + (nAlert > 1 ? 's' : '') + ' now (ringed badge, start date)' : 'No GDACS flood alert now' + (gd ? ' (' + dmy(gd.slice(0, 10)) + ')' : ''),
        S.glofasErr ? 'River gauge feed unavailable' : 'Rivers: ' + nGauge + ' points, ' + (nHigh ? nHigh + ' running high' : 'none running high') + ' (GloFAS, modelled)' + (nLow ? '; ' + nLow + ' side-channel point' + (nLow > 1 ? 's' : '') + ' hidden' : ''),
        'Blue is drawn at the zoom you see: one coloured dot = any flood water in it'
      ];
      renderKey();
    }).catch(function (e) { S.floodErr = String(e.message || e); renderKey(); });
  }

  /* ---------- link into the Early warning tab ---------- */
  function openEwRow(id) {
    if (typeof showTab === 'function') showTab('warning');
    var tries = 0, go = function () {
      var fold = document.getElementById('ew-table-fold'); if (fold && !fold.open) fold.open = true;   /* the 56-row table sits in a fold */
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
    cv.classList.toggle('fs-sat-flat', S.mode === 'satellite' && !S.imgUnder);
  }
  function setMode(mode, opts) {
    var m = map(); if (!m) { S.pending = { mode: mode, opts: opts }; return; }
    opts = opts || {};
    if (mode === 'warning') { mode = 'satellite'; opts = { layer: '', base: opts.base }; }   /* 2026-12-22: Early warning is All signals */
    if (mode !== 'satellite') mode = 'risk';
    S.mode = mode; ensurePanes(m); floodEvents(); ninoBox();
    if (!m._fsClip) { m._fsClip = true; m.on('move zoomend resize viewreset', clipLabels); }
    /* Satellite: the view stays between 75°S and 70°N (was 84°N: the band above 70°N is polar night and snow
       in winter, blank in every data layer), so the map never shows the empty band beyond the tile edge. Risk score keeps its own limits. */
    m.options.maxBoundsViscosity = mode === 'risk' ? 0 : 1;
    if (mode === 'risk') m.setMaxBounds(null); else limitBounds();
    m.setMinZoom(mode === 'risk' ? 2 : 1.5);  /* the crop belt does not fit the width left of the panel at zoom 2 on a 1280 px page */
    if (mode === 'risk') S.fitDone = false;
    else if (!S.fitDone) { S.fitDone = true; S.fitPending = !(S.applying && new URLSearchParams(location.search).get('sat_q')); }
    var cv = canvas(); if (cv) { cv.classList.remove('fs-mode-risk', 'fs-mode-satellite'); cv.classList.add('fs-mode-' + mode); cv.classList.toggle('fs-score-off', S.score === 0); }
    if (!S.zoom) {   /* plus, minus and reset are one block in one corner, in Satellite and in Risk score; the El Niño map uses the same block */
      S.zoom = L.control.zoom({ position: 'bottomright', zoomInTitle: 'Zoom in', zoomOutTitle: 'Zoom out' });
      var addZoom = S.zoom.onAdd;
      S.zoom.onAdd = function (mm) {
        var d = addZoom.call(this, mm), b = L.DomUtil.create('a', 'fs-map-reset', d);
        b.href = '#'; b.title = 'Back to the full map'; b.setAttribute('role', 'button'); b.setAttribute('aria-label', 'Back to the full map'); b.innerHTML = RESET_ICON;
        L.DomEvent.on(b, 'click', function (e) { L.DomEvent.stop(e); S.before = null; S.focus = null; home(); });
        return d;
      };
      S.zoom.addTo(m);
    }
    if (mode === 'risk') {
      ['base', 'data', 'labels'].forEach(function (k) { if (S.layers[k] && m.hasLayer(S.layers[k])) m.removeLayer(S.layers[k]); });
      S.layers.base = S.layers.data = null;
      /* 2026-12-14 (owner): the risk score is drawn as colour over the same Sentinel-2 ground as Satellite mode. The fills
         go semi-transparent through the overlay pane (CSS .fs-risk-sat); the dark vector ground and hillshade are hidden. */
      var g = BASES.s2; S.baseTok = (S.baseTok || 0) + 1;  /* a pending NASA-daily switch must not land on the risk map */
      S.layers.base = L.tileLayer(g.url, { pane: 'fsSatBase', maxNativeZoom: g.maxNative, maxZoom: 19, attribution: g.attribution,
                                           crossOrigin: true, keepBuffer: 1, updateWhenIdle: true, updateWhenZooming: false }).addTo(m);
      m.getPane('overlayPane').style.opacity = ''; m.getPane('overlayPane').style.zIndex = '';
      if (m.getZoom() > RISK_MAX) m.setZoom(RISK_MAX);
      m.setMaxZoom(RISK_MAX);
      if (S.overlay === 'sst') backFromPacific();   /* the risk score never opens on the sea-temperature view */
      if (m.closePopup) m.closePopup();
    } else {
      if (opts.base && BASES[opts.base]) { S.base = opts.base; S.imgUnder = true; }
      if (opts.date && opts.layer) S.date[opts.layer] = opts.date;
      setBase(S.base);
      /* The score sits over the satellite data layer (pane 420) when it is turned up, so 30% reads over imagery and data. */
      m.getPane('overlayPane').style.opacity = String(S.score); m.getPane('overlayPane').style.zIndex = '425';
      setOverlay(opts.layer !== undefined ? opts.layer : (S.overlay || ''));
    }
    renderToggle(); renderPanel(); syncUrl(); refreshAttr();
    try { document.dispatchEvent(new CustomEvent('fssat:mode', { detail: mode })); } catch (e) {}
    if (typeof renderExploreMapState === 'function') renderExploreMapState();
    setTimeout(function () { m.invalidateSize(); if (S.fitPending && S.mode !== 'risk') { S.fitPending = false; if (!S.focus) { fitCropBelt(); if (S.overlay === 'sst') pacific(); } } if (mode === 'risk') m.fire('moveend'); }, 60);  /* country names re-place around the cards now shown */
  }
  /* 2026-12-15 (owner: the top third was empty dark): the view opens on the crop belt, 45°S to 62°N, with the Americas
     (125°W) at the left edge. Zoom comes from the map's width (2026-12-25: the layer choice is one row now, no longer a panel over the Pacific); the spare height is split 10/90
     above/below the belt, so the top edge sits just under the view switch and the spare ocean falls to the south. */
  function fitCropBelt() {
    var m = map(), cv = canvas(); if (!m || !cv) return;
    var c = cv.getBoundingClientRect(), phone = window.matchMedia('(max-width:600px)').matches, pw = 8;
    var top = phone ? 60 : 96; if (phone) ['map-overlay-chips', 'map-mode', 'sat-q'].forEach(function (id) { var e = document.getElementById(id), q = e && e.getBoundingClientRect(); if (q && q.width) top = Math.max(top, q.bottom - c.top + 8); });   /* on a phone the map starts under its controls */
    var tl = L.point(Math.max(8, pw), top), br = L.point(14, phone ? 90 : 40), mo = new Date().getUTCMonth() + 1,
        n = S.base === 'daily' && (mo >= 11 || mo <= 2) ? 52 : 62;  /* NASA daily is dark north of ~55°N in winter */
    var nw = L.latLng(n, phone ? -105 : -125), se = L.latLng(-45, 153), size = m.getSize(), room = size.subtract(tl).subtract(br);
    /* 2026-12-21: a hidden map (0x0, behind another tab on a phone) gave a NaN zoom and Leaflet threw "Attempted to load an
       infinite number of tiles". Keep the fit pending until the map has room; the next mode sync runs it. */
    if (!(room.x > 0 && room.y > 0)) { S.fitPending = true; return; }
    var zx = Math.log(room.x / (m.project(se, 0).x - m.project(nw, 0).x)) / Math.LN2;
    if (!isFinite(zx)) { S.fitPending = true; return; }
    var z = Math.max(m.getMinZoom(), Math.min(Math.floor(zx * 20) / 20, 4));  /* the exact width fit, to 0.05 */
    var spare = Math.max(0, room.y - (m.project(se, z).y - m.project(nw, z).y));
    var ctr = m.project(nw, z).add(size.divideBy(2)).subtract(L.point(tl.x, tl.y + spare * 0.1));
    var snap = m.options.zoomSnap; m.options.zoomSnap = 0.05;  /* zoomSnap is 0.25: a quarter-step would leave 12% of the width unused */
    S.userMoved = false; m.setView(m.unproject(ctr, z), z, { animate: false }); limitBounds(); m.options.zoomSnap = snap;
  }
  /* 2026-12-21: a region report (js/fs-sat-report.js) flies to its region and holds that view while it is open, so the
     tab-return refit does not undo it; closing it goes back to the crop-belt fit. */
  function focusOn(c, z) {
    var m = map(); if (!m || !c) return;
    S.focus = { c: c, z: z }; S.userMoved = true; S.fitPending = false;
    if (!m._loaded) { m.whenReady(function () { if (S.focus && S.focus.c === c) focusOn(c, z); }); return; }   /* a fly before the map has a view throws in Leaflet */
    if (m.getSize().x > 0 && m.getSize().y > 0) m.flyTo(c, z, { duration: 0.6 }); else m.setView(c, z, { animate: false });
  }
  function unfocus() { var had = !!S.focus; S.focus = null; if (had && S.mode && S.mode !== 'risk') { S.userMoved = false; fitCropBelt(); } }
  /* 75°S to 70°N, widened to hold the view as it is: a view taller than the bounds would be re-centred (and its zoom snapped). */
  function limitBounds() {
    var m = map(), vb = m.getBounds();
    /* 2026-12-15 (owner: "i cant scroll up on the map to the top"): the 70°N lock is gone; the reader can pan to the Web
       Mercator edge. Only the band past the tile edge (85°) and Antarctica below 80°S are kept off. */
    m.setMaxBounds(L.latLngBounds([[-80, -720], [85, 720]])); void vb;
  }
  function syncUrl() {
    if (S.applying || typeof updateURL !== 'function') return;
    var t = (typeof readURLState === 'function') ? readURLState().tab : null;
    if (t && !/^(global|map|satellite)$/.test(t)) return;   /* ?tab=map is the map too (2026-12-21) */
    var d = S.mode === 'satellite' && S.overlay ? S.date[S.overlay] : null;
    try {
      /* Satellite is the default view (2026-12-20), so it needs no mode; Risk score writes mode=risk. */
      updateURL({ mode: S.mode === 'satellite' ? null : S.mode, layer: S.mode === 'satellite' && S.overlay ? S.overlay : null,  /* no layer = All signals, the opening view (2026-12-20) */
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
    /* 2026-12-20 (owner): Satellite first, Risk score second. 2026-12-22 (owner): Early warning is part of All signals. */
    el.innerHTML = b('satellite', 'Satellite') + b('risk', 'Risk score');
  }
  /* Units in full beside the ramp, with what they mean. */
  var UNIT_GLOSS = { 'm³/m³': 'water volume per volume of soil', '°C': 'ground surface, not air', 'mm/hr': 'millimetres of rain per hour' };
  function noReadingHtml(key) {
    var o = OVERLAYS[key]; if (!o.noReading) return '';
    return '<div class="fssat-sw fssat-nr"><span><i style="background:' + ('linear-gradient(135deg,#3a3c40,#2a2c30)') + '"></i>' + esc(o.noReading) + ' (the ground shows through)' + '</span></div>';
  }
  function legendHtml(key) {
    var kn = key === 'flood' && S.floodNote ? S.floodNote : OVERLAYS[key].keyNote;
    var notes = noReadingHtml(key) + (kn ? (Array.isArray(kn) ? '<ul class="fssat-note fssat-north fssat-kn fssat-knl">' + kn.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>' : '<p class="fssat-note fssat-north fssat-kn">' + esc(kn) + '</p>') : '') + northNote(key);
    return '<div class="fssat-col">' + legendCore(key) + (key === 'flood' ? gaugeKey() : '') + '</div>' + (notes ? '<details class="fssat-kn fsk-f" name="fsk"><summary>Notes</summary><div class="fsk-pop">' + notes + '</div></details>' : '');
  }
  /* River points: one row of the five fixed-size dots, low to high flow (2026-12-15). */
  function gaugeKey() {
    return '<div class="fssat-gkey"><div class="fssat-gkey-h">River flow against the usual for the month <span class="fssat-basis is-modelled">Modelled</span></div><div class="fssat-gkey-r">' +
      GAUGE_BINS.map(function (b) { return '<i style="background:color-mix(in srgb,' + b[1] + ' 55%,transparent);border-color:' + b[1] + '" title="' + esc(b[2]) + '"></i>'; }).join('') +
      '<i class="is-flag" title="Flood flow: the highest day of the last week reached a flow seen once in five years"></i></div><div class="fssat-gkey-l"><span style="grid-column:1">lower</span><span style="grid-column:3">normal</span><span style="grid-column:5">higher</span><span style="grid-column:6">flood</span></div></div>';
  }
  /* 2026-12-15 (owner: the top of the map looked broken): in northern winter nothing reads north of about 60°N. Said once, in the key. */
  var MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function northNote(key) {
    var d = S.date[key], mo = d ? +d.slice(5, 7) : 0;
    if (!mo || !(mo >= 11 || mo <= 2)) return '';
    if (key === 'daily') return '<p class="fssat-note fssat-north">Where no satellite pass saw daylight (north of about 65°N in ' + MONTH[mo - 1] + ', and swath gaps) the Sentinel-2 2024 composite fills in.</p>';
    if (key !== 'ndvi' && key !== 'lst') return '';
    return '<p class="fssat-note fssat-north">North of about 60°N is blank in ' + MONTH[mo - 1] + ': polar night and snow leave no reading.</p>';
  }
  function legendCore(key) {
    var o = OVERLAYS[key], lg = S.legends[key] || {};
    if (o.swatches || lg.swatches) return '<div class="fssat-sw">' + (o.swatches || lg.swatches).map(function (s) { return '<span><i style="background:' + s[0] + '"></i>' + esc(s[1]) + '</span>'; }).join('') + '</div>';
    if (lg.failed) return '<p class="fssat-note">Legend not available: the GIBS colour map did not load.</p>';
    if (!lg.ramp) return '<p class="fssat-note">Loading legend…</p>';
    var u = lg.units || '', gloss = UNIT_GLOSS[u] || (key === 'ndvi' ? 'NDVI index, no unit: 0 bare, 1 dense green' : '');
    var unitsT = (u ? u + ': ' : '') + gloss + (lg.log ? (gloss ? '; ' : '') + 'steps widen with the value' : '');
    /* 2026-12-15: the units gloss sits on the ramp's title and in the panel's "How to read it", not as its own line. */
    if (lg.ticks) return '<div class="fssat-ramp" style="background:' + lg.ramp + '"' + (unitsT ? ' title="' + esc(unitsT) + '"' : '') + '></div><div class="fssat-ax is-ticks">' +
      lg.ticks.map(function (t, i) { return '<span class="' + (i === 0 ? 'is-first' : i === lg.ticks.length - 1 ? 'is-last' : '') + '" style="left:' + t.p.toFixed(1) + '%">' + esc(t.l) + (i === lg.ticks.length - 1 && u ? '<em class="fssat-u">' + esc(u) + '</em>' : '') + '</span>'; }).join('') + '</div>';
    return '<div class="fssat-ramp" style="background:' + lg.ramp + '"' + (unitsT ? ' title="' + esc(unitsT) + '"' : '') + '></div><div class="fssat-ax"><span>' + esc(lg.lo) + '</span><span>' + esc(lg.mid) + '</span><span>' + esc(lg.hi) + (u ? '<em class="fssat-u">' + esc(u) + '</em>' : '') + '</span></div>';
  }
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5); }
  function dateHtml(key) {
    var list = S.dates[key] || [], d = S.date[key];
    if (!list.length) return S.dateErr[key] ? '<p class="fssat-note">Dates unavailable: GIBS did not answer (' + esc(S.dateErr[key]) + '). Try again later.</p>' : '<p class="fssat-note">Reading available dates…</p>';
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
    var html = '', marks = '';
    /* 2026-12-21 court map spec: the marks legend leads (boxes, tick, dashed, no mark), then the imagery colours and date. */
    if (S.mode === 'satellite' && window.FSSatDots && FSSatDots.keyLine) { try { marks = FSSatDots.keyLine() || ''; } catch (e) {} }
    var dotsOn = window.FSSatDots && FSSatDots.layer;  /* its legend replaces the region-report key */
    if (S.mode === 'satellite' && !dotsOn && S.overlay !== 'flood' && window.FSSatReport && FSSatReport.keyHtml) html += FSSatReport.keyHtml();   /* Floods: no crop-region key (court 21 Dec 2026) */
    if (marks) html += marks;
    if (S.overlay || S.base === 'daily') html = '<div>' + html + '</div><div class="fssat-k2">';
    if (S.mode === 'satellite' && S.overlay) {
      var o = OVERLAYS[S.overlay];
      html += '<div class="fssat-kh fssat-imgh"><b>Picture: ' + esc((o.pic || o.name).toLowerCase()) + '</b><span class="fssat-basis is-' + o.basis + '">' + esc(o.basis === 'modelled' ? 'Modelled' : 'Observed') + '</span></div>' +
        legendHtml(S.overlay) + '<div class="fssat-when">' + dateHtml(S.overlay) + '</div>';
    }
    if (S.mode === 'satellite' && !S.overlay && S.base === 'daily') {
      html += '<div class="fssat-kh fssat-imgh"><b>NASA daily true colour</b><span class="fssat-basis is-observed">Observed</span></div>' + dateHtml('daily') + northNote('daily');
    }
    if (S.overlay || S.base === 'daily') html += '</div>';
    /* 2026-12-25: the key stands at the bottom left at every width. All signals needs one line; a data layer adds its colours and date. */
    el.className = !S.overlay && S.base !== 'daily' ? 'is-bar' : '';
    el.hidden = !html; el.innerHTML = html;
    layout();
  }
  /* Keep the panel, the key and Leaflet's bottom-right controls (zoom, credits) apart at every size. */
  function layout() { place(); if (window.FSSatDots && FSSatDots.relabel) FSSatDots.relabel(); }   /* the crop labels keep clear of the panel */
  function place() {
    var cv = canvas(), m = map(); if (!cv || !m) return;
    var key = document.getElementById('sat-key'), panel = document.getElementById('sat-panel');
    var br = cv.querySelector('.leaflet-bottom.leaflet-right'), attr = cv.querySelector('.leaflet-control-attribution');
    var c = cv.getBoundingClientRect(), phone = window.matchMedia('(max-width:600px)').matches;
    var keyOn = key && !key.hidden && S.mode !== 'risk', k = null;
    if (key) { key.style.top = ''; key.style.bottom = ''; }
    if (panel) panel.style.maxHeight = '';
    /* Desktop: the layer row is at the top, the key at the bottom; an open "Meaning and options" card scrolls between them. */
    var card = panel && !phone && !panel.hidden ? panel.querySelector('.fssat-body') : null;
    if (card) card.style.maxHeight = Math.max(160, Math.round(c.height - (panel.getBoundingClientRect().bottom - c.top) - (keyOn ? key.getBoundingClientRect().height : 0) - 48)) + 'px';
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
      /* A data layer on: no place or sea names north of 65°N, where the layer is blank in winter and only ocean names are left. */
      /* 2026-12-15: the band that hid every name north of 65°N went with the 70°N lock; the greyscale ground shows the land there. */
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
  document.addEventListener('toggle', function (ev) { if (ev.target.hasAttribute && ev.target.hasAttribute('data-fsground')) { S.ground = ev.target.open; layout(); } }, true);
  window.addEventListener('resize', function () { clearTimeout(layout._t); layout._t = setTimeout(layout, 120); });
  function renderPanel() {
    var cv = canvas(); if (!cv) return;
    var el = document.getElementById('sat-panel');
    if (!el) { el = document.createElement('div'); el.id = 'sat-panel'; cv.appendChild(el); }
    el.hidden = S.mode === 'risk';
    if (S.mode === 'risk') { el.innerHTML = ''; renderKey(); return; }
    var open = !!S.open, phone = window.matchMedia('(max-width:600px)').matches;
    var baseMenu = '<div class="fssat-bases" role="radiogroup" aria-label="Ground layer">' + Object.keys(BASES).map(function (k) {
      return '<button type="button" role="radio" data-fsbase="' + k + '" aria-checked="' + (S.base === k) + '">' + esc(BASES[k].short) + '</button>'; }).join('') + '</div>';
    var b = BASES[S.base], baseNote = S.base === 's2' ? b.asOf + ', 10 m pixels to zoom 14' : S.base === 'daily' ? '' : 'Street map, zoom to 19';
    var body = '', about = [];
    {
      /* 2026-12-21 court map spec: one panel. The layer chips come first (2026-12-21 owner: the old compact wrapping chip grid, as the Ground row), then
         what the layer means, its settings and the ground. 2026-12-25: on a laptop the chips are one row over the map and the rest is a
         card that opens under it; the old open panel covered a quarter of the map. The legend is #sat-key. The
         ranked list lives only in the right rail (js/fs-sat-rail.js). The descriptions sit in the "What this means" fold. */
      if (baseNote) about.push('Ground: ' + esc(b.label) + ', ' + esc(baseNote) + '.');
      var chips = '<div class="fssat-chips" role="radiogroup" aria-label="Satellite data layer">' +
        '<button type="button" role="radio" data-fslayer="" aria-checked="' + (!S.overlay) + '">All signals</button>' +
        OVERLAY_ORDER.map(function (k) { return '<button type="button" role="radio" data-fslayer="' + k + '" aria-checked="' + (S.overlay === k) + '">' + esc(OVERLAYS[k].name) + '</button>'; }).join('') +
        '</div>';
      body += (phone ? '<div class="fssat-sec fssat-laysec">' + chips + '</div>' : '') + '<div class="fssat-sec">@@MEANS@@';
      if (S.overlay) {
        var o = OVERLAYS[S.overlay];
        body += '<div class="fssat-layer"><label class="fssat-sl">Opacity <input type="range" min="20" max="100" step="5" value="' + Math.round(S.opacity * 100) + '" data-fsopacity aria-label="Satellite layer opacity"><output>' + Math.round(S.opacity * 100) + '%</output></label></div>';
        about.push(esc(o.basisText) + '. ' + esc(o.long) + ': ' + esc(o.note));
        about.push('The ground is dimmed so the marks read first. Full-colour imagery turns that off.');
        about.push('Source: ' + esc(o.credit) + '. Layer <code>' + esc(o.id) + '</code>.');
        var lgd = S.legends[S.overlay] || {}, ug = UNIT_GLOSS[lgd.units] || (S.overlay === 'ndvi' ? 'NDVI index, no unit: 0 bare, 1 dense green' : '');
        if (ug || lgd.log) about.push('Units: ' + esc((lgd.units ? lgd.units + ', ' : '') + ug + (lgd.log ? (ug ? '; ' : '') + 'the colour steps widen with the value' : '')) + '.');
      }
      body += '</div><div class="fssat-sec"><details class="fssat-grd" data-fsground' + (S.ground ? ' open' : '') + '><summary>Ground: ' + esc(b.short) + '</summary>' + baseMenu +
        (S.base === 'daily' && S.overlay ? dateHtml('daily') : '') +
        '<label class="fssat-chk"><input type="checkbox" data-fsimg' + (S.imgUnder ? ' checked' : '') + '> Full-colour imagery</label>' +
        (S.base !== 'osm' ? '<label class="fssat-chk"><input type="checkbox" data-fslabels' + (S.labels ? ' checked' : '') + '> Place names and borders</label>' : '') + '</details>';
      /* the data section stays open: the risk slider and the fold close it (one section less in the column) */
    }
    {
      about.push('Marks on Vegetation, Heat and Rain: a crop in the field whose reading is unusual for this time of year. Fires and Floods mark any growing region, in or out of season. A small grey dot is a region that reads as usual or is out of season. Soil is read at the early-warning points only. Click a mark for its region.');
      /* 2026-12-15 (owner: "a button of 'what this means' under like vegetation so people can understand it"): one lede on
         what the colours mean for crops, then now (numbers from the rail's files) and what to watch. The old "How to read
         it" fold is merged in as "Source and method", so nothing is said twice. */
      var mm = window.FSSatRail && FSSatRail.ready() ? FSSatRail.means(S.overlay) : null;
      body = body.split('@@MEANS@@').join((phone ? '<button type="button" class="fssat-mbtn" data-fsmeans aria-expanded="' + !!S.means + '" aria-controls="fssat-means">What this means</button>' : '') +
        '<div id="fssat-means" class="fssat-means"' + (S.means || !phone ? '' : ' hidden') + '>' +
        (mm ? '<p class="fssat-mn-l">' + esc(mm.lede) + '</p><ul>' + [mm.now, mm.next].filter(Boolean).map(function (t) { var i = t.indexOf(': '); return '<li><b>' + esc(t.slice(0, i)) + '</b> ' + esc(t.slice(i + 2)) + '</li>'; }).join('') + '</ul>'
            : '<p class="fssat-mn-l">Reading the crop-region files…</p>') +
        '<details class="fssat-more"><summary>Source and method</summary>' + about.map(function (t) { return '<p>' + t + '</p>'; }).join('') + '</details></div>');
    }
    body += '</div>';
    el.innerHTML = (phone ? '' : chips) + '<details class="fssat-panel"' + (open ? ' open' : '') + '><summary>' + (phone ? 'Satellite · ' + (S.overlay ? esc(OVERLAYS[S.overlay].name) : 'All signals') : 'What this means') +
      '</summary><div class="fssat-body">' + body + '</div></details>';
    el.querySelector('details').addEventListener('toggle', function () { S.open = this.open; layout(); });
    Array.prototype.forEach.call(el.querySelectorAll('.fssat-more'), function (d) { d.addEventListener('toggle', layout); });
    renderKey();
  }
  function renderState() {
    var st = document.getElementById('map-state'); if (!st) return false;
    st.hidden = S.mode === 'satellite' && !S.overlay;   /* the ground alone needs no line: Sources names it */
    if (S.mode === 'risk') return false;
    var b = BASES[S.base], parts = [b.label + (S.base === 'daily' && S.date.daily ? ' ' + fmtDate(S.date.daily) : '')];
    if (S.mode === 'satellite' && S.overlay) parts.push(OVERLAYS[S.overlay].basisText + ': ' + OVERLAYS[S.overlay].long + (S.date[S.overlay] ? ', as of ' + fmtDate(S.date[S.overlay]) : '') + '. Source: NASA GIBS');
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
    var mb = ev.target.closest && ev.target.closest('[data-fsmeans]');
    if (mb) { S.means = !S.means; mb.setAttribute('aria-expanded', String(S.means)); var mp = document.getElementById('fssat-means'); if (mp) mp.hidden = !S.means; layout(); return; }
    var t = ev.target.closest && ev.target.closest('[data-fsmode],[data-fsbase],[data-fslayer],[data-fsstep],[data-fsnewest],[data-ew-open]');
    if (!t) return;
    if (t.hasAttribute('data-ew-open')) { ev.preventDefault(); var id = t.getAttribute('data-ew-open'); if (id) openEwRow(id); else if (typeof showTab === 'function') showTab('warning'); return; }
    if (!document.getElementById('map-canvas') || !document.getElementById('map-canvas').contains(t)) return;
    if (t.hasAttribute('data-fsmode')) setMode(t.getAttribute('data-fsmode'));
    else if (t.hasAttribute('data-fsbase')) { S.imgUnder = true; /* a picked ground is shown at full colour, else the switch looks broken */ setBase(t.getAttribute('data-fsbase')); flatGround(); renderPanel(); syncUrl(); renderState(); }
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
  /* A report or news card needs the map: the layer panel folds to its title until the reader opens it again. */
  document.addEventListener('fs:card', function (ev) {
    var d = document.querySelector('#sat-panel .fssat-panel');
    if (ev.detail !== 'shocks' && d && d.open) { d.open = false; S.open = false; }
  });
  document.addEventListener('input', function (ev) {
    var t = ev.target; if (!t.closest || !t.closest('#sat-panel, #sat-key')) return;
    if (t.hasAttribute('data-fsdate')) {
      var key = t.getAttribute('data-fsdate'), d = (S.dates[key] || [])[+t.value]; if (!d) return;
      var box = t.closest('#sat-key, .fssat-sec'), lab = box && box.querySelector('.fssat-asof b'); if (lab) lab.textContent = fmtDate(d);
      clearTimeout(dateTimer); dateTimer = setTimeout(function () { pickDate(key, d); }, 250);  /* one tile request burst per settle, not per tick */
    } else if (t.hasAttribute('data-fsopacity')) {
      S.opacity = +t.value / 100; if (S.layers.data) S.layers.data.setOpacity(dataOp()); t.nextElementSibling.textContent = t.value + '%';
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
    if (window.matchMedia) { var pq = window.matchMedia('(max-width:600px)'); if (pq.addEventListener) pq.addEventListener('change', function () { renderPanel(); }); }
    m.on('resize', function () { if (S.fitPending && S.mode !== 'risk') { S.fitPending = false; if (!S.focus) fitCropBelt(); } });  /* a fit skipped while hidden (2026-12-21) */
    var cv = canvas(); cv.classList.add('fs-mode-risk');
    m.on('dragstart boxzoomstart', function () { S.userMoved = true; });
    /* Track input, not zoomstart: Leaflet fires zoomstart for programmatic fits too. */
    m.getContainer().addEventListener('wheel', function () { S.userMoved = true; }, { passive: true });
    m.getContainer().addEventListener('touchstart', function (e) { if (e.touches.length > 1) S.userMoved = true; }, { passive: true });
    m.getContainer().addEventListener('keydown', function (e) { if (/^(Arrow.*|[+\-=])$/.test(e.key)) S.userMoved = true; });
    m.getContainer().addEventListener('click', function (e) { if (e.target.closest('.leaflet-control-zoom a:not(.fs-map-reset)')) S.userMoved = true; }, true);
    m.getContainer().addEventListener('dblclick', function () { S.userMoved = true; });
    /* showTab toggles #tab-global.active without dispatching an event. */
    var page = document.getElementById('tab-global'), visible = page && page.classList.contains('active');
    var tabVisible = function () {
      var on = page.classList.contains('active') && cv.getBoundingClientRect().width > 0, returned = on && !visible; visible = on;
      if (returned) requestAnimationFrame(function () {
        m.invalidateSize();
        if (S.mode === 'risk') return;
        /* A region report is open: keep its view (re-apply it if the map was hidden when it flew); otherwise the crop-belt fit. */
        if (S.focus) { if (m.getZoom() < S.focus.z - 1) m.setView(S.focus.c, S.focus.z, { animate: false }); }
        else if (!S.userMoved) fitCropBelt();
      });
    };
    if (page) {
      new MutationObserver(tabVisible).observe(page, { attributes: true, attributeFilter: ['class'] });
      if ('ResizeObserver' in window) new ResizeObserver(tabVisible).observe(cv);
    }
    var p = new URLSearchParams(location.search), tab = (p.get('tab') || '').toLowerCase();
    var mode = (p.get('mode') || '').toLowerCase();
    if (!mode && (tab === 'satellite' || location.pathname === '/satellite')) mode = 'satellite';
    /* 2026-12-20 (owner): the map opens on Satellite. ?mode=risk and the older country links (?country=XXX on the map,
       which open the country report over the risk fills) keep Risk score; ?mode=warning opens All signals. */
    if (!mode) mode = p.get('country') ? 'risk' : 'satellite';
    var layer = p.get('layer'), date = p.get('date');
    if (layer === 'none') layer = '';
    if (layer != null && layer !== '' && !OVERLAYS[layer]) layer = undefined;
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) date = null;
    if (S.pending) { mode = S.pending.mode; }
    if (mode === 'satellite' || mode === 'warning') {   /* setMode turns warning into All signals */
      var go = function () {
        if (S.mode !== 'risk' || S.booted) return; S.booted = true;
        S.applying = true;
        setMode(mode, { layer: layer, date: date, base: p.get('base') });
        S.applying = false; syncUrl();
      };
      /* 2026-12-21: Satellite is the default, so its imagery tiles (EOX, GIBS) would load behind every other tab.
         Apply it only once the map is on screen; a deep link straight to the map applies at once. */
      var path = location.pathname.replace(/\/+$/, '').replace(/^\/index\.html$/, '');
      var offMap = tab ? !/^(global|map|satellite)$/.test(tab) : !!path && !/^\/(map|satellite|global)$/.test(path);
      if (!('IntersectionObserver' in window) || (!offMap && cv.getClientRects().length)) go();
      else { var io = new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) { io.disconnect(); go(); } }); io.observe(cv); }
    } else { S.applying = true; setMode('risk'); S.applying = false; }
  }
  window.FSSat = { openEwRow: openEwRow, focusOn: focusOn, unfocus: unfocus, setMode: setMode, layout: layout, renderState: renderState, renderKey: renderKey, renderPanel: renderPanel, sync: syncUrl, defaultDate: defaultDate,
                   get mode() { return S.mode; }, get overlay() { return S.overlay; }, get behind() { var k = S.overlay, n = k && S.dates[k] && S.dates[k].length ? defaultDate(k, S.dates[k]) : null; return n && S.date[k] && S.date[k] < n ? daysBetween(S.date[k], n) : 0; }, setLayer: function (k) { if (S.mode === 'satellite') { setOverlay(k || null); renderState(); } },
                   loadGdacs: loadGdacs, floodMarkers: floodMarkers, spark: spark, gaugeCol: gaugeCol, gaugeOk: gaugeOk, overlays: OVERLAYS, bases: BASES,
                   loadDates: loadDates, gibsWmsThumb: function (key, d) {
                     var o = OVERLAYS[key]; return GIBS + '/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=' + encodeURIComponent(o.id) +
                       '&STYLES=&CRS=EPSG:4326&BBOX=-60,-180,85,180&WIDTH=360&HEIGHT=145&FORMAT=image/png&TRANSPARENT=true&TIME=' + encodeURIComponent(d); } };
  document.addEventListener('fssat:dots', function () { if (S.mode === 'satellite') renderKey(); });  /* js/fs-sat-dots.js loaded its line */
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
