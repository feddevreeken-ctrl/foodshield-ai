/* FoodShield - Early warning tab shell and "Start from today's warnings" scenario preset (2026-12-14).
   2026-12-21 round 8: the tab leads with the flagged-crop list from data/crop_signals.json (window.FSCrop), counted by
   fsFlaggedHarvests so the number matches the Now strip and the map rail. The satellite readings summary reads the same
   file's growing regions. The 56-row early_warning.json table (#ew-root, renderEarlyWarning in index.html) sits in a fold;
   this file still loads it for the scenario preset. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var fmtDate = function (s) { var d = new Date(String(s).slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? String(s) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var EW = { data: null, err: null, p: null };
  function loadEw() {
    if (EW.p) return EW.p;
    EW.p = fetch('data/early_warning.json').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (j) {
      var d = (j && j.data) || j; if (!d || !Array.isArray(d.rows)) throw new Error('no rows'); EW.data = d; return d;
    }).catch(function (e) { EW.err = String(e.message || e); EW.p = null; return null; });
    return EW.p;
  }
  var CS = { d: null, err: null };
  function loadCs() {
    if (CS.d) return Promise.resolve(CS.d);
    /* FSCrop loads at the end of the body: wait for it (up to 5 s) rather than report a failed load. */
    var ready = function (n) { return window.FSCrop && typeof FSCrop.load === 'function' ? Promise.resolve(true) : n > 20 ? Promise.resolve(false) : new Promise(function (ok) { setTimeout(function () { ok(ready(n + 1)); }, 250); }); };
    return ready(0).then(function (ok) { if (!ok) { CS.err = 'crop-signal module missing'; return null; } return FSCrop.load(); }).then(function (d) { CS.d = d; return d; }, function (e) { CS.err = String((e && e.message) || e); return null; });
  }

  /* ---------- flagged crops (one crop = one crop in one country, a country_crops row) ---------- */
  var ORD = { alert: 0, warning: 1, watch: 2, none: 3, no_data: 4 };
  var LV = ['alert', 'warning', 'watch'];
  var SHOW = 12;
  var regionOfRow = function (row) {
    var rs = [row.driver].concat(row.regions || []).filter(Boolean).map(FSCrop.region).filter(Boolean);
    var drv = rs[0] && rs[0].id === row.driver ? rs[0] : null;
    if (drv) return drv;
    return rs.sort(function (a, b) { return ORD[a.level] - ORD[b.level] || (b.share_of_national || 0) - (a.share_of_national || 0); })[0] || null;
  };
  /* "Lunda Norte (main MIRCA2000 province)" -> "Lunda Norte" */
  var plain = function (s) { return String(s || '').replace(/\s*\([^()]*MIRCA2000[^()]*\)/g, '').trim(); };
  /* One clause: the first part of the reason that says what was read. The "one signal" note becomes a tag and the
     harvest month has its own column, so both are dropped here. */
  function clause(reason) {
    var t = String(reason || '').replace(/^[^:]*\(\d+(\.\d+)?% of crop area\):\s*/, '');
    var parts = t.split(/;\s+/).map(function (x) { return x.trim(); }).filter(function (x) { return x && !/^rests on one signal/i.test(x) && !/ harvest [A-Z][a-z]{2}/.test(x) && !/^\d+ of \d+ regions flagged/.test(x); });
    var c = (parts[0] || '').replace(/[.\s]+$/, '');
    return c ? cap(c) + '.' : '';
  }
  var cname = function (iso, reg) { var c = typeof byISO === 'function' ? byISO(iso) : null; return (c && c.name) || (reg && reg.country) || iso; };
  function icon(lv) { return window.FSWarnMap && FSWarnMap.icon ? FSWarnMap.icon(lv, 13) : ''; }
  function itemHtml(row) {
    var reg = regionOfRow(row), crop = row.crop_label || String(row.crop || '').replace(/_/g, ' ');
    var cty = typeof fsCountryLink === 'function' ? fsCountryLink(row.iso, cname(row.iso, reg)) : esc(cname(row.iso, reg));
    var one = reg && reg.score && reg.score.one_signal ? '<span class="ew-cl-one" title="The level rests on one observed signal family">(one signal)</span>' : '';
    var share = reg && reg.share_of_national != null ? Math.round(reg.share_of_national) + '% of national ' + esc(crop) + ' area' : '';
    var place = reg ? '<span class="ew-cl-pl">' + esc(plain(reg.place || reg.area)) + '</span>' + (share ? '<span class="ew-cl-sh">' + share + '</span>' : '') : '';
    var hv = row.next_harvest ? 'Harvest ' + esc(row.next_harvest) : (reg && reg.perennial ? 'Year-round' : '');
    var links = (reg ? '<a href="/?tab=map&amp;region=' + encodeURIComponent(reg.id) + '" data-satgo="' + esc(reg.id) + '">Region report</a>' : '') +
      (typeof fsCountryLink === 'function' ? fsCountryLink(row.iso, 'Country report') : '');
    return '<li class="ew-cl-it is-' + esc(row.level) + '">' +
      '<div class="ew-cl-n">' + icon(row.level) + '<span>' + cty + ' · ' + (FSCrop.cropLink ? FSCrop.cropLink(row.crop, crop) : esc(crop)) + '</span></div>' +
      '<div class="ew-cl-p">' + place + '</div>' +
      '<div class="ew-cl-r">' + esc(clause((reg && reg.reason) || row.reason)) + (one ? ' ' + one : '') + '</div>' +
      '<div class="ew-cl-h">' + hv + '</div>' +
      '<div class="ew-cl-a">' + links + '</div></li>';
  }
  function renderCropList() {
    var el = document.getElementById('ew-crop-list'); if (!el) return;
    if (!el.innerHTML) el.innerHTML = '<p class="ew-cl-lead">Reading the crop signals…</p>';
    loadCs().then(function (d) {
      if (!d) { el.innerHTML = '<p class="ew-cl-lead">The crop-signal file did not load' + (CS.err ? ' (' + esc(CS.err) + ')' : '') + '. Nothing is shown rather than a guess.</p>'; return; }
      var f = typeof window.fsFlaggedHarvests === 'function' ? window.fsFlaggedHarvests(d) : null;
      var all = [];
      Object.keys(d.country_crops || {}).forEach(function (iso) { (d.country_crops[iso] || []).forEach(function (r) { if (r) all.push(Object.assign({ iso: iso }, r)); }); });
      var shareOf = function (r) { var g = regionOfRow(r); return (g && g.share_of_national) || 0; };
      var flagged = all.filter(function (r) { return ORD[r.level] <= 2; }).sort(function (a, b) { return ORD[a.level] - ORD[b.level] || shareOf(b) - shareOf(a); });
      var asOf = (f && f.asOf) || fmtDate(d.as_of_date || '');
      var lead = f ? '<b>' + f.n + ' crop' + (f.n === 1 ? '' : 's') + ' flagged in ' + f.countries + ' countr' + (f.countries === 1 ? 'y' : 'ies') + '</b> (' + f.regions + ' growing region' + (f.regions === 1 ? '' : 's') + '), as of ' + esc(f.asOf) + '.'
        : 'No crop is flagged in any covered country, as of ' + esc(asOf) + '.';
      var groups = LV.map(function (lv) {
        var rs = flagged.filter(function (r) { return r.level === lv; });
        if (!rs.length) return '';
        var nCty = {}; rs.forEach(function (r) { nCty[r.iso] = 1; }); nCty = Object.keys(nCty).length;
        var head = '<h3 class="ew-cl-g">' + icon(lv) + esc(FSCrop.word[lv] || lv) + ': <span>' + rs.length + ' crop' + (rs.length === 1 ? '' : 's') + ' in ' + nCty + ' countr' + (nCty === 1 ? 'y' : 'ies') + '</span></h3>';
        var more = rs.length > SHOW ? '<details class="ew-cl-more"><summary>' + (rs.length - SHOW) + ' more at ' + esc(FSCrop.word[lv] || lv) + '</summary><ol class="ew-cl">' + rs.slice(SHOW).map(itemHtml).join('') + '</ol></details>' : '';
        return '<div class="ew-cl-grp">' + head + '<ol class="ew-cl">' + rs.slice(0, SHOW).map(itemHtml).join('') + '</ol>' + more + '</div>';
      }).join('');
      var quiet = all.filter(function (r) { return r.level === 'none'; }), nod = all.filter(function (r) { return r.level === 'no_data'; });
      var byCty = {}; quiet.forEach(function (r) { var n = cname(r.iso); (byCty[n] = byCty[n] || []).push(r.crop_label || String(r.crop).replace(/_/g, ' ')); });
      var quietHtml = quiet.length ? '<details class="ew-fold ew-cl-quiet"><summary>' + quiet.length + ' checked, no flag' + (nod.length ? ' (' + nod.length + ' more without data)' : '') + '</summary><p>' +
        Object.keys(byCty).sort().map(function (n) { return '<b>' + esc(n) + '</b> ' + esc(byCty[n].join(', ')); }).join(' · ') + '</p></details>' : '';
      var oneLegend = flagged.some(function (r) { var g = regionOfRow(r); return g && g.score && g.score.one_signal; }) ? '<p class="ew-cl-legend">(one signal) = the level rests on a single satellite index.</p>' : '';
      el.innerHTML = '<p class="ew-cl-lead">' + lead + '</p>' + groups + oneLegend + quietHtml +
        '<details class="ew-fold"><summary>How a level is set</summary><p class="ew-cl-lead">Crops where satellites and weather records already show a problem, one written rule per level.</p><ul class="ew-bul">' +
        '<li>Levels come from observed satellite and reanalysis readings. Forecasts and El Niño can raise a level by at most one step; they never set one. Prices are shown separately and never set a level.</li>' +
        '<li>Each growing region is checked against its own 1991-2020 normal for the week: NOAA vegetation health, CHIRPS 30-day rain, ERA5 root-zone soil and heat days.</li>' +
        '<li>A country\'s crop takes the level of its worst region, one step lower when that region holds under 25% of the national crop area. "One signal" means the level rests on one reading family.</li>' +
        '<li>Off-season regions are read but not scored. Region report opens the readings on the map; Country report opens Country &amp; Flows.</li></ul>' +
        (d.rules ? '<details class="ew-rules"><summary>The written rules</summary><pre>' + esc(d.rules) + '</pre></details>' : '') + '</details>';
    });
  }

  /* ---------- satellite readings by growing region (crop_signals regions; classes from scripts/_sat_interpret.py) ---------- */
  var FLAG = { vhi: { moderate: 1, severe: 1, extreme: 1, exceptional: 1 }, rain: { moderately_dry: 1, severely_dry: 1, extremely_dry: 1, moderately_wet: 1, very_wet: 1, extremely_wet: 1 } };
  var NAME = { vhi: 'Vegetation health (NOAA VHI)', rain: 'Rain, last 30 days (CHIRPS SPI)' };
  var COL = { exceptional: '#730000', extreme: '#e60000', severe: '#ffaa00', moderate: '#fcd37f', stressed: '#ffff00', normal: '#b5d99c', favorable: '#38a800',
    extremely_dry: '#730000', severely_dry: '#e60000', moderately_dry: '#ffaa00', near_normal: '#e6e6e6', moderately_wet: '#9ecae1', very_wet: '#4292c6', extremely_wet: '#08519c', dry_season: '#8a887e' };
  var SEV = { exceptional: 0, extreme: 1, severe: 2, moderate: 3, extremely_dry: 0, extremely_wet: 0, severely_dry: 1, very_wet: 1, moderately_dry: 2, moderately_wet: 2 };
  function readingsHtml(d) {
    if (!d || !Array.isArray(d.regions) || !d.regions.length) return '';
    var rows = d.regions;
    var cols = ['vhi', 'rain'].map(function (k) {
      var have = rows.filter(function (r) { var x = r.signals && r.signals[k]; return x && x['class'] && x.label && x.label !== 'no reading'; }), counts = {}, dates = {}, cls = {};
      var noRead = rows.length - have.length;
      have.forEach(function (r) { var x = r.signals[k]; counts[x.label] = (counts[x.label] || 0) + 1; cls[x.label] = x['class']; if (x.as_of) dates[x.as_of] = 1; });
      var flagged = have.filter(function (r) { return FLAG[k][r.signals[k]['class']]; }).sort(function (a, b) {
        return SEV[a.signals[k]['class']] - SEV[b.signals[k]['class']] || ORD[a.level] - ORD[b.level] || (b.share_of_national || 0) - (a.share_of_national || 0); });
      var asof = Object.keys(dates).sort().pop();
      var tally = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).map(function (l) { return '<span class="ew-satc" style="--c:' + esc(COL[cls[l]] || '#888') + '"><i></i>' + esc(l) + ' ' + counts[l] + '</span>'; }).join('') + (noRead ? '<span class="ew-satc is-none"><i class="is-hatch"></i>no reading ' + noRead + '</span>' : '');
      var li = function (r) { return '<li><a href="/?tab=map&amp;region=' + encodeURIComponent(r.id) + '" data-satgo="' + esc(r.id) + '">' + esc(cap(r.crop_label || r.crop) + ', ' + plain(r.place || r.area) + ', ' + (r.country || r.iso)) + '</a>: ' + esc(r.signals[k].label) + '</li>'; };
      var list = flagged.slice(0, 5).map(li).join('');
      return '<div class="ew-sat-col"><div class="ew-sat-ct">' + esc(NAME[k]) + '</div><div class="ew-sat-asof">' + (have.length ? 'as of ' + esc(asof ? fmtDate(asof) : 'n/a') + ', ' + have.length + ' growing regions read, ' + flagged.length + ' in a flagged class' : 'no readings') + '</div>' +
        '<div class="ew-satcs">' + tally + '</div>' + (list ? '<ul class="ew-sat-ul">' + list + '</ul>' + (flagged.length > 5 ? '<details class="ew-sat-more"><summary>' + (flagged.length - 5) + ' more</summary><ul class="ew-sat-ul">' + flagged.slice(5).map(li).join('') + '</ul></details>' : '') : '<p class="ew-sat-d">No region in a flagged class.</p>') + '</div>';
    }).join('');
    return '<div class="ew-sat-h"><b>Satellite readings by growing region</b><span>Observed. Classes from NOAA (VHI) and the WMO SPI guide. A reading is not a level: the level also needs the crop stage.</span></div><div class="ew-sat-cols">' + cols + '</div>';
  }
  (function () {
    var st = document.createElement('style'); st.id = 'fs-warning-sat-styles';
    st.textContent = '.ew-sat-read:empty{display:none;}.ew-sat-read{margin-bottom:16px;}.ew-sat-cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;}' +
      '.ew-sat-col{background:var(--bg2);border:1px solid var(--b1);border-radius:3px;padding:9px 10px;}.ew-sat-ct{font-size:12.5px;font-weight:500;color:var(--t1);}' +
      '.ew-sat-ul{margin:7px 0 0;padding-left:16px;font-size:11.5px;line-height:1.45;color:var(--t2);}.ew-sat-ul li{margin-bottom:4px;}.ew-sat-ul a{color:var(--accent);}' +
      '.ew-sat-more summary{cursor:pointer;font-size:11px;color:var(--t3);margin-top:4px;}' +
      '@media (max-width:900px){.ew-sat-cols{grid-template-columns:1fr;}}';
    document.head.appendChild(st);
  })();

  /* ---------- satellite snapshot strip (in a fold: pictures, not readings) ---------- */
  var STRIP = ['ndvi', 'rain', 'soil', 'lst', 'fires'];
  function renderStrip() {
    var el = document.getElementById('ew-sat-strip'); if (!el) return;
    el.innerHTML = '<div class="ew-sat-read" aria-live="polite"></div>' + (window.FSSat ? '<details class="ew-fold ew-sat-fold"><summary>Satellite snapshot: newest NASA GIBS image of 5 layers, whole world</summary><div class="ew-sat-row"></div>' +
      '<p class="ew-sat-src">Source: NASA GIBS (VIIRS, MODIS, SMAP, GPM IMERG). Imagery is not a forecast; levels come from the crop-signal rules, not from these pictures. Open one on the map to zoom into a growing area.</p></details>' : '');
    loadCs().then(function (d) { var box = el.querySelector('.ew-sat-read'); if (box) box.innerHTML = readingsHtml(d); });
    if (!window.FSSat) return;
    var O = FSSat.overlays, fold = el.querySelector('.ew-sat-fold'), row = el.querySelector('.ew-sat-row'), done = false;
    /* Images load only when the fold is opened. */
    fold.addEventListener('toggle', function () {
      if (!fold.open || done) return; done = true;
      row.innerHTML = STRIP.map(function (k) {
        return '<a class="ew-sat-card" data-ew-sat="' + k + '" href="/?tab=global&amp;mode=satellite&amp;layer=' + k + '"><span class="ew-sat-img"><span class="ew-sat-wait">Reading dates…</span></span>' +
          '<span class="ew-sat-t">' + esc(O[k].name) + '<i class="fssat-basis is-' + O[k].basis + '">' + esc(O[k].basisText) + '</i></span><span class="ew-sat-d">' + esc(O[k].long) + '</span>' +
          '<span class="ew-sat-asof"></span><span class="ew-sat-go">Open on map</span></a>';
      }).join('');
      STRIP.forEach(function (k) {
        FSSat.loadDates(k, O[k]).then(function (list) {
          var card = row.querySelector('[data-ew-sat="' + k + '"]'); if (!card) return;
          var img = card.querySelector('.ew-sat-img'), asof = card.querySelector('.ew-sat-asof');
          if (!list.length) { img.innerHTML = '<span class="ew-sat-wait">Dates unavailable from GIBS right now</span>'; asof.textContent = 'as of: unknown'; return; }
          var d = FSSat.defaultDate(k, list);
          card.setAttribute('href', '/?tab=global&mode=satellite&layer=' + k + '&date=' + d);
          card.setAttribute('data-date', d);
          img.innerHTML = '<img loading="lazy" alt="' + esc(O[k].long + ', whole world, ' + fmtDate(d)) + '" src="' + esc(FSSat.gibsWmsThumb(k, d)) + '">';
          asof.textContent = 'as of ' + fmtDate(d);
        });
      });
    });
  }
  document.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('[data-ew-sat]'); if (!a || ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
    ev.preventDefault();
    var k = a.getAttribute('data-ew-sat'), d = a.getAttribute('data-date');
    if (typeof showTab === 'function') showTab('global');
    if (window.FSSat) FSSat.setMode('satellite', { layer: k, date: d || null });
  });

  window.renderWarningTab = function () {
    renderCropList();
    if (typeof renderAlertsPanel === 'function') { try { renderAlertsPanel(); } catch (e) { console.warn('[ew] alerts', e); } }
    renderStrip();
  };

  /* ---------- Scenario preset: start from today's warnings ---------- */
  /* The engine's production input is "Domestic drought" (a % shortfall in a country's own production). The preset registers
     a named country set (_SCN_ISO_SCOPES in index.html) holding only the countries with a Warning or Alert row, each at its
     own level, and points the drought "Where" selector at it. Countries outside the set are unaffected. The shock sizes are
     an illustrative assumption, shown on the page and editable with the slider. */
  var SHOCK = { watch: 0, warning: 0.10, alert: 0.20 };
  if (typeof SCENARIO_PRESETS !== 'undefined' && Array.isArray(SCENARIO_PRESETS) && !SCENARIO_PRESETS.some(function (p) { return p.id === 'ew-today'; })) {
    SCENARIO_PRESETS.unshift({ id: 'ew-today', label: "Start from today's warnings", eyebrow: 'Early warning · illustrative',
      meta: 'Warning -10% · Alert -20% production, an assumption you can edit', shocks: { drought: 0 }, params: {} });
  }
  function note(html) {
    var r = document.getElementById('scn-results'), n = document.getElementById('scn-ew-note');
    if (!n) { n = document.createElement('div'); n.id = 'scn-ew-note'; n.className = 'scn-ew-note'; n.setAttribute('role', 'status'); }
    n.innerHTML = html;
    /* First thing in the results drawer, so the assumption is read before the numbers. */
    if (r && r.style.display !== 'none') r.insertBefore(n, r.firstChild);
    else { var b = document.getElementById('scenario-body'); if (b) b.insertBefore(n, b.firstChild); }
  }
  if (typeof applyScenarioPreset === 'function') {
    var orig = applyScenarioPreset;
    window.applyScenarioPreset = function (id) {
      if (id !== 'ew-today') {
        var n = document.getElementById('scn-ew-note'); if (n) n.remove();
        /* Presets keep params they do not name: do not leave drought pointed at the warning-country set. */
        if (typeof scenarioParams !== 'undefined' && scenarioParams && scenarioParams.drought === 'ew-today') {
          scenarioParams.drought = 'global'; if (typeof _syncScenarioParamSelect === 'function') _syncScenarioParamSelect('drought');
        }
        return orig.apply(this, arguments);
      }
      var p = SCENARIO_PRESETS.filter(function (x) { return x.id === 'ew-today'; })[0];
      /* 2026-12-21: one public level. Each row's level is the crop-signal level of the same id (data/crop_signals.json). */
      var csErr = null;
      Promise.all([loadEw(), window.FSCrop ? FSCrop.load().catch(function (e) { csErr = e; console.warn('[FoodShield] crop-signal feed failed to load', e); return null; }) : null]).then(function (x) {
        var d = x[0];
        if (!d) { note('<b>No early-warning table yet.</b> data/early_warning.json did not load (' + esc(EW.err || 'unknown') + '), so nothing was seeded.'); return; }
        /* Never seed from the raw early-warning level: without the crop-signal file there is no public level. */
        if (!x[1]) { note('<b>Crop-signal level unavailable (feed failed to load).</b> Nothing was seeded' + (csErr ? ' (' + esc(String((csErr && csErr.message) || csErr)) + ')' : '') + '.'); return; }
        var rows = d.rows.map(function (r) { var c = FSCrop.region(r.id); return c ? Object.assign({}, r, { level: c.level }) : null; }).filter(Boolean)
          .filter(function (r) { return r.level === 'warning' || r.level === 'alert'; });
        if (!rows.length) { note('<b>No Warning or Alert rows as of ' + esc(fmtDate(d.as_of || '')) + '.</b> Watch rows carry a 0% shock under this assumption, so there is nothing to seed.'); return; }
        if (typeof _SCN_ISO_SCOPES === 'undefined') { note('<b>Preset unavailable.</b> The stress test cannot target named countries in this build, so nothing was run (a global shock would overstate it).'); return; }
        /* A country with several rows takes its highest level. */
        var lvl = {}; rows.forEach(function (r) { var v = SHOCK[r.level] || 0; if (r.iso && v > (lvl[r.iso] || 0)) lvl[r.iso] = v; });
        var isos = Object.keys(lvl);
        var size = Math.max.apply(null, isos.map(function (k) { return lvl[k]; }));
        var w = {}; isos.forEach(function (k) { w[k] = lvl[k] / size; });
        var KEY = 'ew-today';
        _SCN_ISO_SCOPES[KEY] = { label: "Today's Warning/Alert countries (" + isos.join(', ') + ')', w: w };
        /* The selects were rendered before this set existed: add the option so they show it. */
        ['scn-param-drought', 'scn-param-drought-brief'].forEach(function (sid) {
          var el = document.getElementById(sid); if (!el) return;
          var o = el.querySelector('option[value="' + KEY + '"]');
          if (!o) { o = document.createElement('option'); o.value = KEY; el.insertBefore(o, el.options[1] || null); }
          o.textContent = _SCN_ISO_SCOPES[KEY].label;
        });
        p.shocks = { drought: size }; p.params = { drought: KEY };
        orig.call(this, 'ew-today');
        var list = rows.map(function (r) { return '<li><b>' + esc(r.level === 'alert' ? 'Alert' : 'Warning') + '</b> ' + esc(r.crop_label || r.crop) + ', ' + esc(r.area || '') + ' (' + esc(r.country || r.iso) + ')</li>'; }).join('');
        var per = isos.map(function (k) { return esc(typeof _scnCountryName === 'function' ? _scnCountryName(k) : k) + ' -' + Math.round(lvl[k] * 100) + '%'; }).join(', ');
        note('<b>Seeded from ' + rows.length + ' early-warning row' + (rows.length > 1 ? 's' : '') + ', as of ' + esc(fmtDate(d.as_of || '')) + '.</b> ' +
          'Production shock sizes are an <b>illustrative assumption</b>, not a forecast: Watch 0, Warning -10%, Alert -20%. ' +
          'Runs as the "Domestic drought" shock on these countries only, each at its highest level: ' + per + '. All other countries are unaffected (trade spillovers out of scope). ' +
          'The slider sets the largest shock (' + Math.round(size * 100) + '%); the others keep their ratio to it.<ul>' + list + '</ul>');
      });
    };
  }
})();

/* ---------- Map > Early warning mode (2026-12-15 redesign) ----------
   Owner: "the early warning system can be improved ... say theres struggles here from vegetation". Answers where harvests
   are in trouble now, why, and what it means. One source: window.FSCrop (data/crop_signals.json), so levels and reasons
   read the same here, in the satellite rail and report, and on the Risk rail.
   - Map: one fixed-size mark per crop region, shape and colour by level (never size-scaled). Click: the region's card.
   - Right rail: country x crop rows ranked by level, filter by crop and world region, links to the satellite report,
     Country & Flows and the El Nino harvest. The left panel keeps only the level key, so nothing is said twice.
   - Risk mode: one "Crops in trouble now" card in the rail. */
(function () {
  'use strict';
  if (!window.FSCrop) return;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var day = function (s) { var d = new Date(String(s || '').slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? String(s || 'n/a') : d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
  var ORD = { alert: 0, warning: 1, watch: 2, none: 3, no_data: 4 };
  var FLAG = { alert: 1, warning: 1, watch: 1 };
  var W = { d: null, err: null, crop: '', zone: '', layer: null, mode: null };
  var col = function (lv) { return FSCrop.colour[lv] || FSCrop.colour.no_data; };
  var word = function (lv) { return FSCrop.word[lv] || lv; };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var cname = function (iso) { var c = typeof byISO === 'function' ? byISO(iso) : null; return (c && c.name) || (W.d && (W.d.regions.filter(function (r) { return r.iso === iso; })[0] || {}).country) || iso; };
  var zoneOf = function (iso) { var c = typeof byISO === 'function' ? byISO(iso) : null; return (c && (typeof regionOf === 'function' ? regionOf(c) : c.region)) || 'Other'; };
  var map = function () { return window.Globe && Globe.state && Globe.state.map; };

  /* Fixed-size level mark: Alert a filled triangle, Warning a filled diamond, Watch a hollow diamond, no flag a small dot.
     Shape carries the level as well as colour, so it reads without colour vision. */
  function icon(lv, px) {
    var c = col(lv), s = px || 14;
    var path = lv === 'alert' ? '<path d="M7 1.2 13 12.4H1Z" fill="' + c + '" stroke="#0b0d10" stroke-width="1.3" stroke-linejoin="round"/>'
      : lv === 'warning' ? '<path d="M7 1 13 7 7 13 1 7Z" fill="' + c + '" stroke="#0b0d10" stroke-width="1.3"/>'
      : lv === 'watch' ? '<path d="M7 2.2 11.8 7 7 11.8 2.2 7Z" fill="#0b0d10" stroke="' + c + '" stroke-width="2"/>'
      : '<circle cx="7" cy="7" r="2.6" fill="' + (lv === 'none' ? '#c9c6bb' : 'none') + '" stroke="#0b0d10" stroke-width="1.2"' + (lv === 'none' ? '' : ' stroke-dasharray="1.5 1.5"') + '/>';
    return '<svg class="ewm-ic" viewBox="0 0 14 14" width="' + s + '" height="' + s + '" aria-hidden="true">' + path + '</svg>';
  }

  var CSS = '#ew-rail{display:flex;flex-direction:column;gap:10px;font:12px/1.45 Geist,sans-serif;color:var(--t1);}' +
    '#ew-rail[hidden],#global-rail:not(.fs-ew-rail) #ew-rail{display:none;}' +
    '#global-rail.fs-ew-rail>.signal-card,#global-rail.fs-ew-rail>.rail-card,#global-rail.fs-ew-rail>#rail-insights{display:none !important;}' +
    '.ewm-card{background:var(--bg2);border:1px solid var(--b1);border-radius:3px;padding:12px 12px 10px;}' +
    '.ewm-card h2{margin:0;font:400 18px/1.2 "Instrument Serif",serif;color:var(--t1);text-wrap:balance;}' +
    '.ewm-sub{font:10.5px/1.4 "Geist Mono",monospace;color:var(--t-meta);margin-top:4px;}' +
    '.ewm-lede{margin:9px 0 0;font-size:12.5px;line-height:1.5;color:var(--t1);}' +
    '.ewm-f{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:10px;}' +
    '.ewm-f label{display:flex;flex-direction:column;gap:3px;font:500 10px/1.3 "Geist Mono",monospace;letter-spacing:.06em;text-transform:uppercase;color:var(--t-meta);min-width:0;}' +
    '.ewm-f select{background:var(--bg1);border:1px solid var(--b2);color:var(--t1);font:12px Geist,sans-serif;padding:6px 6px;border-radius:3px;min-height:32px;min-width:0;text-transform:none;letter-spacing:0;}' +
    '.ewm-list{list-style:none;margin:8px 0 0;padding:0;}' +
    '.ewm-it{padding:9px 0 9px;border-top:1px solid var(--b1);}' +
    '.ewm-t{display:flex;align-items:center;gap:7px;}.ewm-t .ewm-ic{flex:none;}' +
    '.ewm-n{flex:1;min-width:0;font-weight:500;font-size:12.5px;line-height:1.3;}.ewm-n a{color:var(--t1);}' +
    '.ewm-why{margin:5px 0 0 21px;font-size:12px;line-height:1.45;color:var(--t1);}' +
    '.ewm-m{margin:4px 0 0 21px;font-size:11px;line-height:1.45;color:var(--t2);}' +
    '.ewm-a{display:flex;flex-wrap:wrap;gap:2px 12px;margin:5px 0 0 21px;font-size:11px;}' +
    '.ewm-lw{flex:none;font-size:11.5px;font-weight:600;margin-left:auto;}.ewm-q{color:var(--t-meta);}.ewm-why b{font-weight:600;}.ewm-n a{text-decoration:none;}.ewm-n a:hover{text-decoration:underline;}.ewm-at{color:var(--t-meta);}' +
    '.ewm-a a,.ewm-a button{color:var(--t2);background:none;border:0;padding:0;font:inherit;cursor:pointer;text-decoration:underline;text-decoration-color:var(--b2);text-underline-offset:2px;}' +
    '.ewm-a a:hover,.ewm-a button:hover{color:var(--t1);text-decoration-color:currentColor;}' +
    '.ewm-more{font-size:10.5px;color:var(--t-meta);margin:6px 0 0;}' +
    '.ewm-src{font-size:10.5px;line-height:1.45;color:var(--t-meta);margin:8px 0 0;border-top:1px solid var(--b1);padding-top:7px;}' +
    '.ewm-key{display:grid;grid-template-columns:1fr 1fr;gap:5px 12px;font-size:12px;color:var(--t2);}' +
    '.ewm-key span{display:flex;align-items:center;gap:7px;}' +
    '.ewm-mk{display:flex;align-items:center;justify-content:center;}.ewm-mk svg{display:block;filter:drop-shadow(0 1px 1px rgba(0,0,0,.6));}' +
    '.ewm-mk:focus-visible{outline:2px solid var(--accent);outline-offset:1px;}' +
    '.ewm-pop .fscrop-chip{margin-left:auto;}.ewm-pop .ewm-why,.ewm-pop .ewm-m,.ewm-pop .ewm-a{margin-left:0;}' +
    '#ew-crops .ewm-it:first-of-type{border-top:0;}#ew-crops .ewm-go{margin-top:8px;}' +
    '#global-rail:not(.fs-risk-rail)>#ew-crops{display:none;}' +
    '#ew-rail :focus-visible,#ew-crops :focus-visible{outline:2px solid var(--accent);outline-offset:1px;}';
  (function () { var st = document.createElement('style'); st.id = 'fs-warning-map-styles'; st.textContent = CSS; document.head.appendChild(st); })();

  function load() {
    if (W.d) return Promise.resolve(W.d);
    return FSCrop.load().then(function (d) { W.d = d; return d; }, function (e) { W.err = String((e && e.message) || e); return null; });
  }
  /* Country x crop rows, worst first; ties go to the larger covered share of the national crop area. */
  function rows(all) {
    var out = [];
    Object.keys(W.d.country_crops || {}).forEach(function (iso) { (W.d.country_crops[iso] || []).forEach(function (r) { out.push(Object.assign({ iso: iso }, r)); }); });
    out = out.filter(function (r) { return all || FLAG[r.level]; });
    return out.sort(function (a, b) { return ORD[a.level] - ORD[b.level] || worstRegion(a).o - worstRegion(b).o || (b.share_covered || 0) - (a.share_covered || 0); });
  }
  function worstRegion(r) {
    var rs = (r.regions || []).map(FSCrop.region).filter(Boolean).sort(function (a, b) { return ORD[a.level] - ORD[b.level]; });
    return { r: rs[0] || null, o: rs[0] ? ORD[rs[0].level] : 9 };
  }
  function pass(iso, crop) { return (!W.crop || W.crop === crop) && (!W.zone || W.zone === zoneOf(iso)); }
  /* What it means, from the published trade fields (USDA PSD): a conditional, never a forecast. */
  function tradeLine(t, crop) {
    if (!t) return '';
    var bits = [];
    if (t.exports_share >= 1) bits.push(Math.round(t.exports_share) + '% of world ' + crop + ' exports');
    if (t.imports_dependency >= 5) bits.push('imports ' + Math.round(t.imports_dependency) + '% of its ' + crop + ' use');
    if (!bits.length) bits.push('little ' + crop + ' trade, a domestic-supply question');
    return esc(bits.join(', ')) + ' (USDA PSD ' + esc(t.year || '') + ')';
  }
  function satQ(r) { return r ? r.id : ''; }
  /* Links come from FSCrop.links (satellite report of the region, Country & Flows, its Early warning row, the crop's
     Commodities page, El Niño harvest where the model has the pair): one shared function, one set of labels. */
  function linksHtml(row, reg) {
    var q = satQ(reg), opt = reg ? { region: reg.id } : {};
    return '<div class="ewm-a">' + (window.FSCrop && FSCrop.linksHtml ? FSCrop.linksHtml(row.iso, row.crop || (reg && reg.crop), opt) : (typeof fsCountryLink === 'function' ? fsCountryLink(row.iso, 'Country & Flows') : '')) + '</div>';
  }
  /* Round 5 card: what the reading means at this stage (FSSatCrops.implication, written stage x reading rules), the reading
     in plain words, how much it matters (area share, place in world trade), then quiet links. No per-row source tag. */
  var lvWord = function (lv) { return FLAG[lv] ? '<span class="ewm-lw" style="color:' + col(lv) + '">' + esc(word(lv)) + '</span>' : ''; };
  var cropL = function (c, label) { return FSCrop.cropLink ? FSCrop.cropLink(c, label) : esc(label); };
  var ctyL = function (iso) { return typeof fsCountryLink === 'function' ? fsCountryLink(iso, cname(iso)) : esc(cname(iso)); };
  function readHtml(reg) {
    var C = window.FSSatCrops && FSSatCrops.implication ? FSSatCrops : null;
    if (!C || !reg) return '<p class="ewm-why">' + esc(reg ? reg.reason || '' : '') + '</p>';
    var im = C.implication(reg), wt = C.weight(reg);
    return '<p class="ewm-why"><b>' + esc(im.text) + '</b></p>' + (im.plain ? '<p class="ewm-m">' + esc(cap(im.plain)) + '.</p>' : '') +
      (wt.text ? '<p class="ewm-m">' + esc(cap(wt.text)) + (wt.src ? ' <span class="ewm-q">(' + esc(wt.src) + ')</span>' : '') + '.</p>' : '');
  }
  function itemHtml(row) {
    var wr = worstRegion(row).r;
    if (window.FSSatCrops && FSSatCrops.implication && wr) {
      var crop = row.crop_label || row.crop;
      return '<li class="ewm-it" id="ewm-' + esc(row.iso + '-' + row.crop) + '"><div class="ewm-t">' + icon(row.level) + '<span class="ewm-n">' + cropL(row.crop, cap(crop)) + ', ' + ctyL(row.iso) + '</span>' + lvWord(row.level) + '</div>' +
        '<p class="ewm-m ewm-at">' + esc(wr.place || wr.area) + ' · ' + esc(wr.stage || 'stage n/a') + (row.next_harvest ? ' · harvest ' + esc(row.next_harvest) : '') + '</p>' + readHtml(wr) + linksHtml(row, wr) + '</li>';
    }
    return itemHtmlOld(row);
  }
  function itemHtmlOld(row) {
    var crop = row.crop_label || row.crop, wr = worstRegion(row).r;
    var meta = [cap(tradeLine(row.trade, crop))].filter(Boolean);
    /* The region mark on the map can sit a level above the country row (small share of the crop area): say so. */
    if (wr && wr.level !== row.level) meta.push(esc(wr.area) + ' is at ' + word(wr.level) + ' on the map; it holds ' + (row.share_covered != null ? Math.round(row.share_covered) + '% of the national ' + esc(crop) + ' area' : 'an unknown share of the area'));
    return '<li class="ewm-it" id="ewm-' + esc(row.iso + '-' + row.crop) + '"><div class="ewm-t">' + icon(row.level) + '<span class="ewm-n">' + esc(cap(crop)) + ', ' + esc(cname(row.iso)) + '</span>' + FSCrop.chip(row) + '</div>' +
      '<p class="ewm-why">' + esc(row.reason || '') + '</p>' +
      '<div class="ewm-m">' + meta.join('<br>') + '</div>' + linksHtml(row, wr) + '</li>';
  }
  function filterHtml(list) {
    var crops = {}, zones = {};
    list.forEach(function (r) { crops[r.crop] = (crops[r.crop] || 0) + 1; var z = zoneOf(r.iso); zones[z] = (zones[z] || 0) + 1; });
    var opt = function (o, cur, all) { return '<option value="">' + all + '</option>' + Object.keys(o).sort().map(function (k) { return '<option value="' + esc(k) + '"' + (k === cur ? ' selected' : '') + '>' + esc(cap(k.replace(/_/g, ' '))) + ' (' + o[k] + ')</option>'; }).join(''); };
    return '<div class="ewm-f"><label>Crop<select data-ewm-f="crop">' + opt(crops, W.crop, 'All crops') + '</select></label><label>Region<select data-ewm-f="zone">' + opt(zones, W.zone, 'All regions') + '</select></label></div>';
  }
  function railEl() {
    var rail = document.getElementById('global-rail'); if (!rail) return null;
    var el = document.getElementById('ew-rail');
    if (!el) { el = document.createElement('section'); el.id = 'ew-rail'; el.setAttribute('aria-label', 'Where harvests are in trouble now'); el.hidden = true; var fl = document.getElementById('map-flow-legend'); rail.insertBefore(el, fl ? fl.nextSibling : rail.firstChild); }
    return el;
  }
  function renderRail() {
    var el = railEl(), on = W.mode === 'warning'; if (!el) return;
    el.hidden = !on; if (!on) return;
    var head = '<h2>Where harvests are in trouble now</h2>';
    if (!W.d) { el.innerHTML = '<div class="ewm-card">' + head + '<p class="ewm-lede">' + (W.err ? 'The crop-signal file did not load (data/crop_signals.json: ' + esc(W.err) + '). Nothing is shown rather than a guess.' : 'Reading the crop signals…') + '</p></div>'; return; }
    var flagged = rows(false), shown = flagged.filter(function (r) { return pass(r.iso, r.crop); });
    var n = function (lv) { return flagged.filter(function (r) { return r.level === lv; }).length; };
    var nc = Object.keys(flagged.reduce(function (s, r) { s[r.iso] = 1; return s; }, {})).length;
    var lvs = ['alert', 'warning', 'watch'].filter(function (lv) { return n(lv); });
    var lede = flagged.length ? '<b>' + flagged.length + '</b> crop' + (flagged.length > 1 ? 's' : '') + ' in <b>' + nc + '</b> countr' + (nc > 1 ? 'ies are' : 'y is') + ' flagged' +
        (lvs.length === 1 ? ', all at ' + word(lvs[0]) : ': ' + lvs.map(function (lv) { return n(lv) + ' at ' + word(lv); }).join(', ')) + '. Worst first.'
      : 'No crop is flagged in any covered country.';
    el.innerHTML = '<div class="ewm-card">' + head + '<div class="ewm-sub">Country x crop · as of ' + esc(day(W.d.as_of_date)) + '</div><p class="ewm-lede">' + lede + '</p>' +
      (flagged.length ? filterHtml(flagged) : '') +
      (shown.length ? '<ol class="ewm-list">' + shown.map(itemHtml).join('') + '</ol>' : (flagged.length ? '<p class="ewm-more">No flagged crop matches this filter.</p>' : '')) +
      '<p class="ewm-src">Levels: FoodShield rules on observed satellite and reanalysis readings (NOAA VHI, CHIRPS, ERA5). Forecasts and El Niño can raise a level one step, never set one. Prices are shown apart. A country level is the worst region, stepped down when that region holds under 25% of the crop area. Trade: USDA PSD. Map marks are regions; this list is countries.</p></div>';
  }
  /* ---------- map marks ---------- */
  function popHtml(r) {
    var cr = (FSCrop.country(r.iso) || []).filter(function (x) { return x.crop === r.crop; })[0] || { iso: r.iso, links: {} };
    if (window.FSSatCrops && FSSatCrops.implication) return '<div class="fssat-pop ewm-pop"><div class="ewm-t">' + icon(r.level) + '<b class="ewm-n">' + cropL(r.crop, cap(r.crop_label || r.crop)) + ', ' + esc(r.area) + '</b>' + lvWord(r.level) + '</div>' +
      readHtml(r) + '<p class="ewm-m ewm-at">' + ctyL(r.iso) + ' · ' + esc(r.stage || 'stage n/a') + (r.next_harvest ? ' · harvest ' + esc(r.next_harvest) : '') + ' · observed, as of ' + esc(day(r.as_of)) + '</p>' +
      linksHtml(Object.assign({ iso: r.iso }, cr), r) + '</div>';
    return '<div class="fssat-pop ewm-pop"><div class="ewm-t">' + icon(r.level) + '<b class="ewm-n">' + esc(cap(r.crop_label || r.crop)) + ', ' + esc(r.area) + '</b>' + FSCrop.chip(r) + '</div>' +
      '<p class="ewm-why">' + esc(r.reason || '') + '</p><div class="ewm-m">' + esc(cname(r.iso)) + ' · ' + esc(r.stage || 'stage n/a') + (r.share_of_national != null ? ' · ' + esc(r.share_of_national) + '% of national area' : '') + ' · as of ' + esc(day(r.as_of)) + '</div>' +
      linksHtml(Object.assign({ iso: r.iso }, cr), r) + '</div>';
  }
  function draw() {
    var m = map(); if (!m) return;
    if (W.layer) { m.removeLayer(W.layer); W.layer = null; }
    if (W.mode !== 'warning' || !W.d) return;
    if (!m.getPane('fsEw')) { m.createPane('fsEw').style.zIndex = 645; }
    var g = L.layerGroup();
    W.d.regions.slice().sort(function (a, b) { return ORD[b.level] - ORD[a.level]; }).forEach(function (r) {
      if (!isFinite(r.lat) || !isFinite(r.lon) || !pass(r.iso, r.crop)) return;
      var lv = r.level || 'no_data', big = FLAG[lv], t = cap(r.crop_label || r.crop) + ', ' + r.area + ': ' + word(lv);
      var mk = L.marker([r.lat, r.lon], { pane: 'fsEw', keyboard: true, title: t, alt: t, riseOnHover: true, zIndexOffset: big ? 1000 - ORD[lv] * 100 : 0,
        icon: L.divIcon({ className: 'ewm-mk', iconSize: big ? [16, 16] : [10, 10], html: icon(lv, big ? 16 : 10) }) });
      mk.bindPopup(function () { return popHtml(r); }, { className: 'fssat-popup', maxWidth: 300 });
      g.addLayer(mk);
    });
    W.layer = g.addTo(m);
  }
  /* ---------- risk rail card ---------- */
  function riskCard() {
    var rail = document.getElementById('global-rail'); if (!rail) return;
    var el = document.getElementById('ew-crops');
    if (!el) { el = document.createElement('div'); el.id = 'ew-crops'; el.className = 'rail-card'; var sc = document.getElementById('signal-card'); rail.insertBefore(el, sc ? sc.nextSibling : rail.firstChild); }
    rail.classList.toggle('fs-risk-rail', W.mode === 'risk');
    if (!W.d) { el.innerHTML = ''; el.hidden = true; return; }
    var f = rows(false), top = f.slice(0, 3);
    el.hidden = false;
    el.innerHTML = '<div class="rail-card-title">Crops in trouble now</div>' +
      (top.length ? '<ol class="ewm-list">' + top.map(function (r) { return '<li class="ewm-it"><div class="ewm-t">' + icon(r.level) + '<span class="ewm-n">' + esc(cap(r.crop_label || r.crop)) + ', ' + esc(cname(r.iso)) + '</span>' + FSCrop.chip(r) + '</div><p class="ewm-why">' + esc(r.reason || '') + '</p></li>'; }).join('') + '</ol>'
        : '<p class="ewm-why" style="margin-left:0">No crop is flagged in any covered country, as of ' + esc(day(W.d.as_of_date)) + '.</p>') +
      (f.length > top.length ? '<p class="ewm-more">' + (f.length - top.length) + ' more flagged.</p>' : '') +
      '<button type="button" class="fssat-link ewm-go" data-fsmode-go="warning">Open the Early warning map</button>';
  }
  function sync() {
    W.mode = window.FSSat ? FSSat.mode : 'risk';
    var rail = document.getElementById('global-rail'); if (rail) rail.classList.toggle('fs-ew-rail', W.mode === 'warning');
    renderRail(); riskCard(); draw();
    if (!W.d && !W.err) load().then(function () { renderRail(); riskCard(); draw(); if (W.mode === 'warning' && window.FSSat && FSSat.renderPanel) FSSat.renderPanel(); });
  }
  document.addEventListener('fssat:mode', sync);
  document.addEventListener('change', function (ev) {
    var t = ev.target; if (!t.hasAttribute || !t.hasAttribute('data-ewm-f')) return;
    W[t.getAttribute('data-ewm-f')] = t.value; renderRail(); draw();
    var s = document.querySelector('[data-ewm-f="' + t.getAttribute('data-ewm-f') + '"]'); if (s) s.focus();
  });
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-fsmode-go]'); if (!t || !window.FSSat) return;
    ev.preventDefault(); FSSat.setMode(t.getAttribute('data-fsmode-go'));
    var cv = document.getElementById('map-canvas'); if (cv && cv.getBoundingClientRect().top < 0) cv.scrollIntoView({ block: 'start' });
  });
  window.FSWarnMap = {
    /* Left panel in Early warning mode: the level key only (the counts and the list are in the rail). */
    panelHtml: function () {
      var lv = ['alert', 'warning', 'watch', 'none'];
      return '<div class="fssat-sec"><div class="fssat-h">Crop region level <span>' + (W.d ? 'as of ' + esc(day(W.d.as_of_date)) : '') + '</span></div><div class="ewm-key">' +
        lv.map(function (k) { return '<span>' + icon(k) + esc(word(k)) + '</span>'; }).join('') + '</div>' +
        '<p class="fssat-note">One mark per crop region, same size at every level. Observed readings set the level; forecasts and El Niño can raise it one step, never set it. Prices are not part of the level. Click a mark for its reason.</p>' +
        (W.d && W.d.rules ? '<details class="fssat-more"><summary>The rules</summary><p style="white-space:pre-wrap">' + esc(W.d.rules) + '</p></details>' : '') + '</div>';
    },
    icon: icon, sync: sync
  };
  function boot() { if (!window.FSSat || !map()) return setTimeout(boot, 250); sync(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
