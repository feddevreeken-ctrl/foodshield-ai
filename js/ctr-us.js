/* FoodShield - US crop facts on the country page (2026-12-22). For the United States and for each state (US-IA): how much is in
   drought, and area, yield, production and condition per crop. Reads data/us_drought.json (US Drought Monitor), us_crop_production.json
   and us_crop_condition.json (USDA NASS). Every figure carries its own date; nothing here is computed beyond a year-on-year change. */
(function () {
  'use strict';
  var FILES = { d: 'us_drought', c: 'us_crop_condition', p_: 'us_crop_production' }, U = { p: null, d: null, c: null, p_: null, err: {} };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var ok = function (v) { return typeof v === 'number' && isFinite(v); };
  var day = function (s) { var d = new Date(String(s) + 'T00:00:00Z'); return isNaN(d) ? String(s || '') : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  var NAME = { corn: 'Maize', soybeans: 'Soybeans', wheat: 'All wheat', winter_wheat: 'Winter wheat', spring_wheat: 'Spring wheat', durum_wheat: 'Durum wheat', sorghum: 'Sorghum', barley: 'Barley', oats: 'Oats', rye: 'Rye', rice: 'Rice (rough)',
    cotton: 'Cotton', peanuts: 'Peanuts', sunflower: 'Sunflower', canola: 'Canola', sugarbeets: 'Sugar beet', sugarcane: 'Sugarcane', potatoes: 'Potatoes', dry_beans: 'Dry beans', hay: 'Hay' };
  var DKEY = { sunflower: 'sunflowers' }, CLASSES = ['winter_wheat', 'spring_wheat', 'durum_wheat'];
  var STEPS = [['d1', 'Moderate', '#e8c25a'], ['d2', 'Severe', '#e8903a'], ['d3', 'Extreme', '#d0402f'], ['d4', 'Exceptional', '#8a1c1c']];
  var CSS = '.cus{margin-top:22px;border-top:1px solid var(--b1);padding-top:14px;}.cus h4{margin:0 0 4px;font:600 15px/1.35 Geist,sans-serif;color:var(--t1);}.cus-p{margin:0 0 10px;font-size:13.5px;line-height:1.5;color:var(--t2);max-width:72ch;}' +
    '.cus-bar{position:relative;display:flex;height:14px;border-radius:3px;overflow:hidden;background:var(--b1);max-width:560px;}.cus-bar i{display:block;height:100%;}' +
    '.cus-key{display:flex;flex-wrap:wrap;gap:4px 14px;margin:7px 0 18px;font-size:12px;color:var(--t2);}.cus-key i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px;}.cus-key b{font:500 12px "Geist Mono",monospace;color:var(--t1);}' +
    /* inline-size: the table scrolls inside its box and never widens the page grid */
    '.cus-w{overflow-x:auto;contain:inline-size;}.cus table{width:100%;border-collapse:collapse;font-size:12.5px;}.cus th{font-weight:400;font-size:11.5px;color:var(--t-meta);text-align:right;padding:5px 10px;border-bottom:1px solid var(--b2);white-space:nowrap;}.cus td{text-align:right;padding:7px 10px;border-bottom:1px solid var(--b1);font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--t1);}' +
    '.cus th:first-child,.cus td:first-child{text-align:left;padding-left:0;}.cus td small{display:block;font-size:11px;color:var(--t-meta);}.cus .is-up{color:#8fbf9a;}.cus .is-dn{color:#e9915f;}.cus-src{margin:8px 0 0;font-size:11.5px;line-height:1.5;color:var(--t-meta);max-width:90ch;}' +
    '@media (max-width:600px){.cus th,.cus td{padding-left:7px;padding-right:7px;}}';
  function load(done) {
    if (U.p) return;
    U.p = Promise.all(Object.keys(FILES).map(function (k) {
      return fetch('/data/' + FILES[k] + '.json').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (j) { U[k] = (j && j.data) || null; }, function (e) { U.err[k] = String((e && e.message) || e); console.warn('[FoodShield] US feed failed', FILES[k], e); });
    })).then(done);
  }
  var isUS = function (iso) { return iso === 'USA' || /^US-[A-Z]{2}$/.test(iso || ''); };
  function dry(name, w, before) {
    if (!w) return '';
    var segs = STEPS.map(function (s, i) { return { s: s, v: Math.max(0, w[s[0]] - (STEPS[i + 1] ? w[STEPS[i + 1][0]] : 0)) }; });
    var diff = before ? Math.round(w.d1) - Math.round(before.d1) : null;
    return '<h4>' + Math.round(w.d1) + '% of ' + esc(name) + ' is in drought</h4><p class="cus-p">' + (diff == null ? '' : (diff === 0 ? 'The same as' : (diff > 0 ? 'Up from ' : 'Down from ') + Math.round(before.d1) + '%') + ' on ' + esc(day(before.date)) + '. ') +
      'US Drought Monitor, ' + esc(day(w.date)) + '.</p><div class="cus-bar" role="img" aria-label="' + esc(segs.map(function (x) { return x.s[1] + ' drought ' + Math.round(x.v) + '%'; }).join(', ')) + '">' +
      segs.map(function (x) { return '<i style="width:' + x.v.toFixed(1) + '%;background:' + x.s[2] + '"></i>'; }).join('') + '</div><div class="cus-key">' +
      segs.map(function (x) { return '<span><i style="background:' + x.s[2] + '"></i>' + x.s[1] + ' <b>' + (x.v > 0 && x.v < 1 ? '<1' : Math.round(x.v)) + '%</b></span>'; }).join('') + '</div>';
  }
  function table(name, prod, cond, dc) {
    var keys = Object.keys(prod || {}).filter(function (k) { return prod[k] && prod[k].latest && NAME[k]; });
    if (keys.some(function (k) { return CLASSES.indexOf(k) >= 0; })) keys = keys.filter(function (k) { return k !== 'wheat'; });   /* the classes add up to it */
    keys.sort(function (a, b) { return (prod[b].latest.area_1000_ha || 0) - (prod[a].latest.area_1000_ha || 0); });
    if (!keys.length) return '';
    var vol = function (kt) { return !ok(kt) ? 'n/a' : kt >= 1000 ? (kt / 1000).toFixed(1) + ' Mt' : Math.round(kt) + 'k MT'; };
    var rows = keys.map(function (k) {
      var x = prod[k].latest, y = prod[k].previous, c = ((cond || {})[k] || (cond || {})[DKEY[k]] || {}).condition, d = dc && (dc[k] || dc[DKEY[k]]);
      /* a winter wheat rating from August on is the newly sown crop, harvested the year after */
      var wy = c ? +c.week_ending.slice(0, 4) : 0, next = c && k === 'winter_wheat' && +c.week_ending.slice(5, 7) >= 8 ? wy + 1 : c && wy !== x.year ? wy : 0;
      var ch = y && ok(y.production_1000_mt) && y.production_1000_mt > 0 && ok(x.production_1000_mt) && y.year === x.year - 1 ? Math.round(100 * (x.production_1000_mt / y.production_1000_mt - 1)) : null;
      return '<tr><td>' + esc(NAME[k]) + '<small>' + esc(x.year) + (x.forecast ? ' forecast' : '') + '</small></td><td>' + (ok(x.area_1000_ha) ? (x.area_1000_ha >= 1000 ? (x.area_1000_ha / 1000).toFixed(2) + 'M ha' : Math.round(x.area_1000_ha) + 'k ha') : 'n/a') + '</td><td>' + (ok(x.yield_mt_per_ha) ? x.yield_mt_per_ha.toFixed(2) : 'n/a') + '</td><td>' + vol(x.production_1000_mt) + '</td><td class="' + (ch > 0 ? 'is-up' : ch < 0 ? 'is-dn' : '') + '">' + (ch == null ? 'n/a' : (ch > 0 ? '+' : '') + ch + '%') + '</td>' +
        '<td>' + (c && ok(c.good_excellent) ? Math.round(c.good_excellent) + '%<small>' + (next ? next + ' crop, ' : '') + esc(day(c.week_ending).replace(/ \d{4}$/, '')) + '</small>' : '-') + '</td>' + (dc ? '<td>' + (d && d.latest && ok(d.latest.d1) ? Math.round(d.latest.d1) + '%' + (d.year_ago && ok(d.year_ago.d1) ? '<small>' + Math.round(d.year_ago.d1) + '% a year ago</small>' : '') : '-') + '</td>' : '') + '</tr>';
    }).join('');
    return '<h4>Crops in ' + esc(name) + '</h4><div class="cus-w" tabindex="0" role="region" aria-label="Crop figures"><table><thead><tr><th scope="col">Crop</th><th scope="col">Harvested</th><th scope="col">Yield, MT/ha</th><th scope="col">Production</th><th scope="col">vs year before</th><th scope="col">Good or excellent</th>' + (dc ? '<th scope="col">In drought</th>' : '') + '</tr></thead><tbody>' + rows + '</tbody></table></div>';
  }
  function states() {
    var s = Object.keys(U.d.states || {}).map(function (k) { return { n: U.d.states[k].name, w: (U.d.states[k].weeks || [])[0] }; }).filter(function (x) { return x.w && x.w.d2 >= 25; }).sort(function (a, b) { return b.w.d2 - a.w.d2; });
    return s.length ? '<p class="cus-p"><b>Severe drought or worse on a quarter of the state:</b> ' + s.slice(0, 8).map(function (x) { return esc(x.n) + ' ' + Math.round(x.w.d2) + '%'; }).join(', ') + (s.length > 8 ? ' and ' + (s.length - 8) + ' more' : '') + '.</p>' : '';
  }
  /* The block for one country page; '' outside the US. redraw runs once when the three files land. */
  function html(c, redraw) {
    if (!c || !isUS(c.iso)) return '';
    if (!U.d && !U.c && !U.p_ && !Object.keys(U.err).length) { load(redraw); return '<p class="ctr-note">US crop figures are loading.</p>'; }
    var us = c.iso === 'USA', ab = us ? 'US' : c.iso.slice(3), nm = us ? 'the lower 48 states' : c.name;
    var wk = U.d ? (us ? (U.d.us || {}).conus : ((U.d.states || {})[ab] || {}).weeks) || [] : [];
    var old = wk.length > 1 ? wk[wk.length - 1] : null, area = U.p_ && (U.p_.areas || {})[ab], cond = U.c && (U.c.areas || {})[ab];
    var body = dry(nm, wk[0], old) + (us && U.d ? states() : '') + (area ? table(us ? 'the United States' : c.name, area.crops, cond && cond.crops, us && U.d ? U.d.crops : null) : '');
    var bad = Object.keys(U.err).map(function (k) { return { d: 'drought', c: 'crop condition', p_: 'crop production' }[k]; });
    if (!body) return '<p class="ctr-note">No US crop figures for ' + esc(c.name) + (bad.length ? ': the ' + bad.join(' and ') + ' file did not load' : '') + '.</p>';
    return '<section class="cus" aria-label="US crop figures">' + body + '<p class="cus-src">' + (area ? 'Area, yield and production: USDA NASS Crop Production, released ' + esc(day(U.p_.released)) + ' at the latest. Condition: USDA NASS Crop Progress, the last week each crop was rated. ' + (us && U.d ? 'In drought: share of the crop\'s production (hay: area) in moderate drought or worse, USDA and NDMC, ' + esc(day(U.d.crops_as_of)) + '. ' : '') : '') +
      (bad.length ? 'Not loaded: ' + bad.join(', ') + '.' : '') + '</p></section>';
  }
  if (typeof document !== 'undefined') { var st = document.createElement('style'); st.id = 'ctr-us-styles'; st.textContent = CSS; document.head.appendChild(st); }
  window.CtrUS = { html: html, isUS: isUS, _set: function (d, c, p) { U.d = d; U.c = c; U.p_ = p; } };
})();
