/* FoodShield - Early warning tab shell and "Start from today's warnings" scenario preset (2026-12-14).
   #ew-root (the crop-region table) is rendered by its own module; this file fills the as-of line, renders the alerts
   panel into the tab (renderAlertsPanel, moved from Disturbances) and a satellite snapshot strip from NASA GIBS. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var fmtDate = function (s) { var d = new Date(String(s).slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? String(s) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  var EW = { data: null, err: null, p: null };
  function loadEw() {
    if (EW.p) return EW.p;
    EW.p = fetch('data/early_warning.json').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (j) {
      var d = (j && j.data) || j; if (!d || !Array.isArray(d.rows)) throw new Error('no rows'); EW.data = d; return d;
    }).catch(function (e) { EW.err = String(e.message || e); EW.p = null; return null; });
    return EW.p;
  }

  /* ---------- satellite readings by crop region (classes written by the collectors, scripts/_sat_interpret.py) ---------- */
  var FLAG = { vhi: { moderate: 1, severe: 1, extreme: 1, exceptional: 1 }, spi: { moderately_dry: 1, severely_dry: 1, extremely_dry: 1, moderately_wet: 1, very_wet: 1, extremely_wet: 1 }, fires: { much_higher: 1 } };
  var NAME = { vhi: 'Vegetation health (NOAA VHI)', spi: 'Rain, last 30 days (CHIRPS SPI)', fires: 'Fires vs the same week last year (FIRMS)' };
  function readingsHtml(d) {
    if (!d) return '';
    var rows = d.rows.filter(function (r) { return r.satellite; });
    if (!rows.length) return '';
    var cols = ['vhi', 'spi', 'fires'].map(function (k) {
      var have = rows.filter(function (r) { var x = r.satellite[k]; return x && x.class_label && x['class'] !== 'no_reading'; }), counts = {}, colour = {}, dates = {};
      var noRead = rows.length - have.length;
      have.forEach(function (r) { var x = r.satellite[k]; counts[x.class_label] = (counts[x.class_label] || 0) + 1; colour[x.class_label] = x.colour; if (x.data_date) dates[x.data_date] = 1; });
      var flagged = have.filter(function (r) { return FLAG[k][r.satellite[k]['class']]; });
      var asof = Object.keys(dates).sort().pop();
      var tally = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).map(function (l) { return '<span class="ew-satc" style="--c:' + esc(colour[l] || '#888') + '"><i></i>' + esc(l) + ' ' + counts[l] + '</span>'; }).join('') + (noRead ? '<span class="ew-satc is-none"><i></i>no reading ' + noRead + '</span>' : '');
      var list = flagged.slice(0, 6).map(function (r) { return '<li><a href="#ew-' + esc(r.id) + '" data-ew-row="' + esc(r.id) + '">' + esc(r.crop_label + ', ' + r.area) + '</a>: ' + esc(r.satellite[k].meaning || r.satellite[k].class_label) + '</li>'; }).join('');
      return '<div class="ew-sat-col"><div class="ew-sat-ct">' + esc(NAME[k]) + '</div><div class="ew-sat-asof">' + (have.length ? 'as of ' + esc(asof ? fmtDate(asof) : 'n/a') + ', ' + have.length + ' regions' : 'no readings') + '</div>' +
        '<div class="ew-satcs">' + tally + '</div>' + (list ? '<ul class="ew-sat-ul">' + list + (flagged.length > 6 ? '<li>' + (flagged.length - 6) + ' more in the table</li>' : '') + '</ul>' : (have.length ? '<p class="ew-sat-d">No region in a flagged class.</p>' : '<p class="ew-sat-d">No readings.</p>')) + '</div>';
    }).join('');
    return '<div class="ew-sat-h"><b>Satellite readings by crop region</b><span>Observed. Classes from NOAA (VHI) and the WMO SPI guide; fires against last year. Open a row for its chips.</span></div><div class="ew-sat-cols">' + cols + '</div>';
  }
  (function () {
    var st = document.createElement('style'); st.id = 'fs-warning-sat-styles';
    st.textContent = '.ew-sat-read:empty{display:none;}.ew-sat-read{margin-bottom:16px;}.ew-sat-cols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;}' +
      '.ew-sat-col{background:var(--bg2);border:1px solid var(--b1);border-radius:3px;padding:9px 10px;}.ew-sat-ct{font-size:12.5px;font-weight:500;color:var(--t1);}' +
      '.ew-sat-ul{margin:7px 0 0;padding-left:16px;font-size:11.5px;line-height:1.45;color:var(--t2);}.ew-sat-ul li{margin-bottom:4px;}.ew-sat-ul a{color:var(--accent);}' +
      '@media (max-width:900px){.ew-sat-cols{grid-template-columns:1fr;}}';
    document.head.appendChild(st);
  })();
  document.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('[data-ew-row]'); if (!a) return;
    ev.preventDefault(); var row = document.getElementById('ew-' + a.getAttribute('data-ew-row'));
    if (row) { var sum = row.querySelector('[data-ewopen]'); if (sum && !row.classList.contains('is-open')) sum.click(); var r2 = document.getElementById('ew-' + a.getAttribute('data-ew-row')); if (r2) r2.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  });

  /* ---------- satellite snapshot strip ---------- */
  var STRIP = ['ndvi', 'rain', 'soil', 'lst', 'fires'];
  function renderStrip() {
    var el = document.getElementById('ew-sat-strip'); if (!el || !window.FSSat) return;
    var O = FSSat.overlays;
    el.innerHTML = '<div class="ew-sat-read" aria-live="polite"></div>' + '<div class="ew-sat-h"><b>Satellite snapshot</b><span>Newest NASA GIBS image of each layer, whole world. Open one on the map to zoom into a growing area.</span></div>' +
      '<div class="ew-sat-row">' + STRIP.map(function (k) {
        return '<a class="ew-sat-card" data-ew-sat="' + k + '" href="/?tab=global&amp;mode=satellite&amp;layer=' + k + '"><span class="ew-sat-img"><span class="ew-sat-wait">Reading dates…</span></span>' +
          '<span class="ew-sat-t">' + esc(O[k].name) + '<i class="fssat-basis is-' + O[k].basis + '">' + esc(O[k].basisText) + '</i></span><span class="ew-sat-d">' + esc(O[k].long) + '</span>' +
          '<span class="ew-sat-asof"></span><span class="ew-sat-go">Open on map</span></a>';
      }).join('') + '</div><p class="ew-sat-src">Source: NASA GIBS (VIIRS, MODIS, SMAP, GPM IMERG). Imagery is not a forecast; the levels above come from the table\'s rules, not from these pictures.</p>';
    loadEw().then(function (d) { var box = el.querySelector('.ew-sat-read'); if (box) box.innerHTML = readingsHtml(d); });
    STRIP.forEach(function (k) {
      FSSat.loadDates(k, O[k]).then(function (list) {
        var card = el.querySelector('[data-ew-sat="' + k + '"]'); if (!card) return;
        var img = card.querySelector('.ew-sat-img'), asof = card.querySelector('.ew-sat-asof');
        if (!list.length) { img.innerHTML = '<span class="ew-sat-wait">Dates unavailable from GIBS right now</span>'; asof.textContent = 'as of: unknown'; return; }
        var d = FSSat.defaultDate(k, list);
        card.setAttribute('href', '/?tab=global&mode=satellite&layer=' + k + '&date=' + d);
        card.setAttribute('data-date', d);
        img.innerHTML = '<img loading="lazy" alt="' + esc(O[k].long + ', whole world, ' + fmtDate(d)) + '" src="' + esc(FSSat.gibsWmsThumb(k, d)) + '">';
        asof.textContent = 'as of ' + fmtDate(d);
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
    if (typeof renderAlertsPanel === 'function') { try { renderAlertsPanel(); } catch (e) { console.warn('[ew] alerts', e); } }
    renderStrip();
    var asof = document.getElementById('ew-asof');
    loadEw().then(function (d) {
      if (!asof) return;
      asof.textContent = d ? 'Table as of ' + fmtDate(d.as_of || '') + (d.forecast_issued ? ', forecast issued ' + fmtDate(d.forecast_issued) : '') + '.'
                           : 'The crop-region table is not published yet.';
    });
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
      loadEw().then(function (d) {
        if (!d) { note('<b>No early-warning table yet.</b> data/early_warning.json did not load (' + esc(EW.err || 'unknown') + '), so nothing was seeded.'); return; }
        var rows = d.rows.filter(function (r) { return r.level === 'warning' || r.level === 'alert'; });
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
