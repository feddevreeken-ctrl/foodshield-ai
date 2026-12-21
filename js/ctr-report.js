/* Country & Flows report, revamp of 2026-12-15.
   The page answers for one country, in this order (2026-12-20): verdict, imports and suppliers, exposure, crops now, prices, what to watch,
   with a sticky rail of quick facts and a "struggles here" list.
   Crop rows come from FSCrop (js/fs-crop-signal.js over data/crop_signals.json) when it is loaded.
   Until then they come from the early-warning rows and USDA crop calendars already in data/.
   Every block states its source and as-of date. Observed and modelled are labelled. Nothing is a forecast.
   Relies on globals from index.html: LIVE, _CTR_NOW, _cn* helpers, fsCropLink, fsCountryLink, _ctrKt, riskColor. */
(function () {
  'use strict';
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var RANK = { alert: 3, warning: 2, watch: 1, none: 0, unmonitored: -1 };
  var esc = function (s) { s = String(s == null ? '' : s).replace(/[\u2013\u2014]/g, '-'); return (typeof _escFeed === 'function') ? _escFeed(s) : String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var lvlWord = function (l) { return l === 'unmonitored' ? 'Not monitored' : (typeof _cnLevel === 'function' ? _cnLevel(l) : l); };
  var KIND = { sat_vhi: 'vegetation', sat_vci: 'vegetation', sat_tci: 'heat', obs_heat: 'heat', fc_heat: 'heat',
    sat_rain: 'rain', obs_rain: 'rain', fc_dry: 'dry spell', fc_wet: 'excess rain', soil: 'soil moisture', sat_fires: 'fires',
    fc_frost: 'frost', market_world: 'prices', market_local: 'prices', policy: 'export measure', enso: 'El Niño', enso_lit: 'El Niño' };

  function monthsLabel(ms) {
    if (!Array.isArray(ms) || !ms.length) return '';
    return ms.length === 1 ? MON[ms[0] - 1] : MON[ms[0] - 1] + '-' + MON[ms[ms.length - 1] - 1];
  }
  /* Next harvest from calendar months (1-12): "now" when the current month is a harvest month. */
  function nextHarvest(ms) {
    if (!Array.isArray(ms) || !ms.length) return null;
    var d = new Date(), m0 = d.getUTCMonth() + 1, y0 = d.getUTCFullYear();
    if (ms.indexOf(m0) >= 0) return { label: 'Harvest now (' + monthsLabel(ms) + ')', inMonths: 0 };
    var best = 12;
    ms.forEach(function (m) { var k = (m - m0 + 12) % 12; if (k < best) best = k; });
    var yr = y0 + ((m0 - 1 + best) >= 12 ? 1 : 0);
    return { label: monthsLabel(ms) + ' ' + yr, inMonths: best };
  }
  function drillHas(iso, crop) {
    var eo = (typeof LIVE !== 'undefined' && LIVE.enso_outlook) || null;
    return !!(eo && Array.isArray(eo.drill) && eo.drill.some(function (d) { return d.iso === iso && d.crop === crop; }));
  }
  function ensoHref(iso, crop) { return '?tab=elnino&sub=ensoharvest&h=' + encodeURIComponent(iso + '-' + crop); }
  function satHref(iso) { return '?tab=global&mode=satellite&sat_q=' + encodeURIComponent('iso:' + iso); }
  function tradeFor(iso, crop) {
    var tm = (typeof countryTrade === 'function') ? countryTrade(iso) : null;
    if (!tm) return '';
    var k = _cnKey(crop), out = [];
    [['imp', 'imports'], ['exp', 'exports']].forEach(function (p) {
      Object.keys(tm[p[0]] || {}).forEach(function (key) {
        var v = tm[p[0]][key];
        if (_cnKey(key) === k && v && v.t > 0) out.push(p[1] + ' ' + _ctrKt(v.t / 1000) + (v.year ? ' (' + v.year + ')' : ''));
      });
    });
    return out.join(', ');
  }

  /* ── Crop rows: FSCrop when present, else early-warning rows plus calendar crops ── */
  function cropRows(c, M) {
    if (window.FSCrop && typeof FSCrop.country === 'function') {
      try {
        var list = FSCrop.country(c.iso) || [];
        if (Array.isArray(list)) {
          var rows = list.map(function (x) { return normFs(c, x); });
          /* Calendar crops FSCrop does not cover still get a "not monitored" row with their harvest timing. */
          var have = {}; rows.forEach(function (r) { have[_cnKey(r.crop)] = 1; });
          fallbackRows(c, M).forEach(function (r) { if (r.level === 'unmonitored' && !have[_cnKey(r.crop)]) rows.push(r); });
          return { src: 'fscrop', rows: sortRows(rows) };
        }
      } catch (e) { console.warn('[FoodShield] FSCrop.country failed', e); }
    }
    return { src: 'ew', rows: sortRows(fallbackRows(c, M)) };
  }
  function sortRows(rows) {
    return rows.sort(function (a, b) { return (RANK[b.level] || 0) - (RANK[a.level] || 0) || ((a.next && a.next.inMonths != null ? a.next.inMonths : 99) - (b.next && b.next.inMonths != null ? b.next.inMonths : 99)); });
  }
  function fsTrade(t) {
    if (!t || typeof t !== 'object') return '';
    var p = [];
    if (t.exports_kt > 0) p.push('exports ' + _ctrKt(t.exports_kt));
    if (t.imports_kt > 0) p.push('imports ' + _ctrKt(t.imports_kt));
    return p.length ? p.join(', ') + ' (USDA PSD ' + (t.year || '') + ')' : '';
  }
  function normFs(c, x) {
    var links = x.links || {}, crop = String(x.crop || '');
    var regs = (x.regions || []).map(function (id) { return FSCrop.region(id); }).filter(Boolean);
    var area = regs.length ? regs[0].area + (regs.length > 1 ? ' +' + (regs.length - 1) + ' more' : '') : '';
    var stage = regs.length ? (regs[0].stage || regs[0].stage_now || '') : '';
    var nh = nextHarvest(x.harvest_months);
    var lvl = String(x.level || 'none').toLowerCase(); if (lvl === 'no_data') lvl = 'unmonitored';
    var rawCrop = crop === 'maize' ? 'corn' : crop;
    var satQ = ''; try { var lsp = links.satellite ? new URLSearchParams(String(links.satellite).split('?')[1] || '') : null; satQ = lsp ? lsp.get('region') || lsp.get('sat_q') || '' : ''; } catch (e) { satQ = ''; }
    return { raw: x, fs: true, crop: crop, label: x.crop_label || crop.replace(/_/g, ' '), level: lvl,
      reason: String(x.reason || '').replace(/;\s*[^;]*\bharvest\b[^;]*\d{4}\.?\s*$/, '.').replace(/\.\.$/, '.'),
      area: area, stage: stage, asOf: x.as_of, basis: (x.basis_mix || []).join(', '),
      next: x.next_harvest ? { label: nh && nh.inMonths === 0 ? 'Harvest now (' + x.next_harvest + ')' : x.next_harvest, inMonths: nh ? nh.inMonths : null } : nh,
      trade: fsTrade(x.trade) || tradeFor(c.iso, rawCrop),
      sat: links.satellite || null, satQ: satQ || ('iso:' + c.iso),
      enso: (links.elnino && (links.elnino_has_pair || drillHas(c.iso, rawCrop))) ? links.elnino : (drillHas(c.iso, rawCrop) ? ensoHref(c.iso, rawCrop) : null) };
  }
  function fallbackRows(c, M) {
    var F = M.F || {}, sv = F.sv && F.sv.data, cal = F.cal && F.cal.data ? (F.cal.data[c.iso] || {}) : {};
    var rows = (M.ewMine || []).map(function (r) {
      var fired = (r.indicators || []).filter(function (i) { return (r.drivers || []).indexOf(i.key) >= 0; });
      var kinds = fired.map(function (i) { return KIND[i.key] || i.label; }).filter(function (k, j, a) { return a.indexOf(k) === j; });
      var reason = '';
      if (kinds.length) reason = kinds.join(', ').replace(/^./, function (s) { return s.toUpperCase(); }) + ': ' + String((r.why || [])[0] || fired.map(function (i) { return i.label + ' ' + i.value_text; }).join('; '));
      else {
        var vr = sv && sv.regions && sv.regions[r.id];
        reason = vr && typeof vr.vhi === 'number' ? 'No rule fired. Vegetation index ' + Number(vr.vhi).toFixed(0) + ', ' + _cnOrd(vr.vhi_pct) + ' percentile for the week (NOAA, ' + _cnDate(vr.as_of) + ').' : 'No rule fired at this growing area.';
      }
      var hv = (r.calendar && r.calendar.harvest) || (cal[r.crop] && cal[r.crop].harvest);
      return { crop: r.crop, label: r.crop_label || r.crop, level: r.level || 'none', reason: reason, kinds: kinds, area: r.area, stage: r.stage_now || '',
        next: nextHarvest(hv), trade: tradeFor(c.iso, r.crop), sat: satHref(c.iso), satQ: 'iso:' + c.iso, enso: drillHas(c.iso, r.crop) ? ensoHref(c.iso, r.crop) : null, ewId: r.id };
    });
    /* Calendar crops with no monitored growing area still get a row: the harvest timing is known, the condition is not. */
    var seen = {}; rows.forEach(function (r) { seen[_cnKey(r.crop)] = 1; });
    Object.keys(cal).forEach(function (k) {
      if (seen[_cnKey(k)] || !cal[k] || !Array.isArray(cal[k].harvest)) return;
      rows.push({ crop: k, label: k === 'corn' ? 'maize' : k.replace(/_/g, ' '), level: 'unmonitored', reason: 'No growing area of this crop is monitored, so no stress reading.', kinds: [],
        area: '', stage: '', next: nextHarvest(cal[k].harvest), trade: tradeFor(c.iso, k), sat: null, enso: drillHas(c.iso, k) ? ensoHref(c.iso, k) : null });
    });
    return rows;
  }
  /* One level mark per row: a dot and the word. No basis tag per row; the block's footer carries the provenance. */
  function chip(r) {
    if (r.level === 'unmonitored') return '<span class="cc-lv is-quiet">Not monitored</span>';
    if (!(RANK[r.level] >= 1)) return '<span class="cc-lv is-quiet">No flag</span>';
    var col = (window.FSCrop && FSCrop.colour && FSCrop.colour[r.level]) || '';
    return '<span class="cc-lv is-' + esc(r.level) + '"><i' + (col ? ' style="background:' + col + '"' : '') + '></i>' + esc(lvlWord(r.level)) + '</span>';
  }
  function cropCard(c, r, calm) {
    /* Every link for the pair comes from FSCrop.links; this row's own satellite query and El Niño test override the defaults. */
    var links = [];
    if (window.FSCrop && FSCrop.links) {
      var opt = { skip: ['country'], elnino: r.enso || false, cls: 'ctr-link' };
      if (r.ewId) opt.region = r.ewId;
      links = FSCrop.links(c.iso, r.crop === 'corn' ? 'maize' : r.crop, opt).map(function (x) { return x.html; });
    }
    if (!links.length) {
      if (r.sat) links.push('<a class="ctr-link" href="' + esc(r.sat) + '" data-satgo="' + esc(r.satQ || ('iso:' + c.iso)) + '">Satellite report</a>');
      if (r.enso) links.push('<a class="ctr-link" href="' + esc(r.enso) + '">El Niño harvest</a>');
    }
    return '<tr class="cc-row is-' + esc(r.level) + '">'
      + '<td class="cc-a">' + fsCropLink(r.crop === 'corn' ? 'maize' : r.crop, String(r.label).replace(/^./, function (x) { return x.toUpperCase(); })) + '<small>' + esc([r.area, r.stage].filter(Boolean).join(', ') || 'no growing area tracked') + '</small></td>'
      + (calm ? '' : '<td class="cc-l">' + chip(r) + '</td>'
      + '<td class="cc-b">' + (RANK[r.level] >= 1 ? esc(r.reason || '') : '<span class="cc-q">' + esc(r.reason || '') + '</span>') + '</td>')
      + '<td class="cc-c">' + esc(r.next ? r.next.label : 'no calendar') + (r.trade ? '<small>' + esc(r.trade) + '</small>' : '') + '</td>'
      + '<td class="cc-d">' + links.join('') + '</td></tr>';
  }
  /* calm = no row is flagged: the level and reason columns would repeat "No flag" on every line, so they drop out. */
  function cropTable(c, rows) {
    var calm = !rows.some(function (r) { return RANK[r.level] >= 1; });
    return '<div class="cc-wrap"><table class="cc-list' + (calm ? ' is-calm' : '') + '"><thead><tr><th>Crop and area</th>' + (calm ? '' : '<th>Level</th><th>Why</th>') + '<th>Next harvest</th><th>Reports</th></tr></thead><tbody>'
      + rows.map(function (r) { return cropCard(c, r, calm); }).join('') + '</tbody></table></div>';
  }

  /* ── 2. Crops now ── */
  function crops(c, M) {
    var nm = esc(c.name);
    if (!M.loaded) return _cnWait('crop signals');
    var CR = cropRows(c, M), rows = CR.rows, mon = rows.filter(function (r) { return r.level !== 'unmonitored'; });
    var un = rows.filter(function (r) { return r.level === 'unmonitored'; });
    var flagged = mon.filter(function (r) { return RANK[r.level] >= 1; });
    var asOf = (rows[0] && rows[0].asOf) || M.ewAsOf;
    /* Flagged crops lead in the table, with each finding written once. */
    var lead;
    if (!rows.length) lead = 'No growing area of ' + nm + ' is monitored and no crop calendar covers it, so there is no crop reading.';
    else if (flagged.length) {
      lead = '';
    } else if (mon.length) lead = mon.length + ' crop' + (mon.length === 1 ? '' : 's') + ' checked, none flagged' + (asOf ? ' (as of ' + esc(_cnDate(asOf)) + ')' : '') + '.';
    else lead = 'No growing area of ' + nm + ' is monitored, so crop condition is unchecked. Harvest months come from crop calendars.';
    var bl = [];
    if (M.cc != null) bl.push('National crop condition <b class="cn-num">' + Math.round(M.cc) + '</b> of 100 (higher is more stress); it feeds the Climate part of the score.');
    var sv = M.F.sv && M.F.sv.data, sc = sv && sv.countries && sv.countries[c.iso];
    if (sc) bl.push('Cropland vegetation health <span class="cn-num">' + Number(sc.vhi).toFixed(1) + '</span>, ' + _cnOrd(sc.vhi_pct) + ' percentile for the week to ' + esc(_cnDate(sc.week_end || sc.as_of)) + ' (' + esc(sc.class_label || sc.class) + ').');
    var soon = rows.filter(function (r) { return r.next && r.next.inMonths != null && r.next.inMonths <= 4; });
    bl.push(soon.length ? soon.length + ' crops have a harvest in the next 4 months; timing is listed with each crop below.' : 'No harvest of a calendar crop falls in the next 4 months.');
    /* Flagged rows always show; unflagged monitored rows fill up to 6; the rest and the unmonitored crops collapse to one line each. */
    var shown = flagged.concat(mon.filter(function (r) { return !(RANK[r.level] >= 1); })).slice(0, Math.max(6, flagged.length));
    var restMon = mon.filter(function (r) { return shown.indexOf(r) < 0; });
    var link = function (r) { return fsCropLink(r.crop === 'corn' ? 'maize' : r.crop, r.label); };
    var tail = [];
    if (restMon.length) tail.push(restMon.length + ' more checked, no flag: ' + restMon.map(link).join(', ') + '.');
    if (un.length) tail.push(un.length + ' not monitored: ' + un.map(function (r) { return link(r) + (r.next ? ' <span class="cc-q">(' + esc(r.next.inMonths === 0 ? 'harvest now' : 'harvest ' + r.next.label) + ')</span>' : ''); }).join(', ') + '.');
    var srcTxt = !mon.length ? 'Harvest months: USDA IPAD crop calendars, as of ' + esc(_cnDate(M.F.cal && M.F.cal.meta && M.F.cal.meta.generated_at)) + '. No growing area is monitored, so there is no observed reading.' : CR.src === 'fscrop'
      ? 'FoodShield crop signals' + (asOf ? ', as of ' + esc(_cnDate(asOf)) : '') + '. Levels are written rules over satellite and gauge readings; forecast inputs are modelled. Harvest months: USDA IPAD crop calendars.'
      : 'Early-warning rules' + (M.ewAsOf ? ' as of ' + esc(_cnDate(M.ewAsOf)) : '') + ' over NOAA STAR vegetation health, CHIRPS rain and NASA FIRMS, plus a 46-day ECMWF forecast (modelled). Harvest months: USDA IPAD crop calendars.' + (M.ewKept ? ' The table was kept from an earlier run because its inputs failed at the last refresh.' : '');
    return (lead ? '<p class="ctr-lead">' + lead + '</p>' : '') + (bl.length ? '<ul class="cn-bul">' + bl.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : '')
      + (shown.length ? cropTable(c, shown) : '')
      + (tail.length ? '<p class="cc-tail">' + tail.join(' ') + ' <button type="button" class="ctr-link" onclick="showTab(\'warning\')">All growing areas in Early warning</button></p>' : '<p class="cc-tail"><button type="button" class="ctr-link" onclick="showTab(\'warning\')">All growing areas in Early warning</button></p>')
      + _cnProv('observed', srcTxt);
  }

  /* ── 2. Imports and suppliers (2026-12-20): js/fs-trade.js, coverage first. One lede with the total and how much of it
     has known partners, one bullet per staple, the full imports table, the cereal supplier bars, exports folded. ── */
  function flows(c, M) {
    var T = window.FSTrade;
    if (!T || !T.ready(c.iso)) return _cnWait('trade partners');
    var nm = esc(c.name), A = T.all(c, 'import');
    if (!A) return '<p class="ctr-lead">' + ((typeof LIVE !== 'undefined' && LIVE.tmNull && LIVE.tmNull[c.iso])
      ? 'The trade file for ' + nm + ' did not load, so its imports are not shown.'
      : 'No food imports of ' + nm + ' are on record in FAOSTAT or USDA PSD.') + '</p>' + _cnProv('observed', 'FAOSTAT Detailed Trade Matrix and USDA PSD; no country trade date available.');
    var im = T.table(c, 'import', { max: 12, n: 3, moreText: ' smaller imports in the whole-world atlas.' });
    var ex = T.table(c, 'export', { max: 8, n: 3, moreText: ' smaller exports not listed.' });
    var table = '<div class="ctr-tbl-wrap cr-trade">' + im.html + '</div>';
    var thin = A.cov != null && A.cov < 0.05;
    var lead = thin ? nm + "'s food import partners are not traced in FAOSTAT or the curated atlas (" + T.pct(A.cov) + ' known).'
      : nm + ' imports <b class="cn-num">' + T.kt(A.t) + '</b> of food a year; partners are known for ' + T.pct(A.cov || 0) + '.';
    var visual = window.CtrFlowMap ? CtrFlowMap.map(c, A) + CtrFlowMap.strip(c) : '';
    var L = typeof LIVE !== 'undefined' ? LIVE : {}, cpMeta = (L.chokepoint_flows || {})._meta || {};
    return '<p class="ctr-lead">' + lead + '</p>' + visual
      + (thin ? '<details class="ctr-more"><summary>Recorded import rows</summary>' + table + '</details>' : table)
      + (ex.html ? '<details class="ctr-more"><summary>Who ' + nm + ' sells to</summary><div class="ctr-more-body"><div class="ctr-tbl-wrap cr-trade">' + ex.html + '</div></div></details>' : '')
      + _cnProv('observed', esc(T.srcLine(im.rows.concat(ex.rows))) + ' As of ' + esc(A.year || 'trade date unavailable')
        + '. Map: up to 8 origins; strip: 5 largest imports. Hatched = not traced, including modelled tonnes. Chokepoint exposure is modelled from geography'
        + (cpMeta.live_refreshed_at || cpMeta.generated ? ', as of ' + esc(_cnDate(cpMeta.live_refreshed_at || cpMeta.generated)) : '')
        + '. <a href="?tab=country&amp;sub=trade" onclick="ctrOpenWorldAtlas();return false">Whole-world atlas</a>');
  }

  /* ── 3. Exposure: flagged suppliers, export measures, chokepoints; shares only where partners are known ── */
  function exposure(c, M) {
    if (!M.loaded) return _cnWait('supplier flags');
    var R = window.FSCtryPanel && FSCtryPanel.riskItems ? FSCtryPanel.riskItems(c, M) : null;
    if (!R) return _cnWait('supplier flags');
    var nm = esc(c.name);
    /* The first exposure is the lede; the rest are bullets under it. */
    var lead = R.li.length ? R.li[0] : 'No flagged supplier, export measure in force or chokepoint carrying 10% or more of a staple import of ' + nm + '.';
    var nIso = M.ewRows ? new Set(M.ewRows.map(function (r) { return r.iso; })).size : 0;
    return '<p class="ctr-lead cr-risk">' + lead + '</p>' + (R.li.length > 1 ? '<ul class="cn-bul cr-risk">' + R.li.slice(1).map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : '')
      + _cnProv('observed', 'Export measures on record (each row sourced) and early-warning rules' + (M.ewAsOf ? ' as of ' + esc(_cnDate(M.ewAsOf)) : '') + ', ' + (M.ewRows || []).length + ' growing areas in ' + nIso + ' countries; an origin with no row is unchecked, not clear. Chokepoint shares are routes by geography (modelled).' + (R.held.length ? ' Shares withheld for ' + R.held.join(', ') + ': coverage is short.' : ''));
  }

  /* ── 4. Prices: local FPMA and WFP first, world prices folded ── */
  function prices(c, M) {
    if (!M.loaded) return _cnWait('market prices');
    var nm = esc(c.name), fp = (LIVE.fpma_prices || {})[c.iso] || null, F = M.F;
    var wp = F.wp && F.wp.data ? (F.wp.data[c.iso] || null) : null;
    var sg = function (v) { return (v > 0 ? '+' : '') + Number(v).toFixed(1) + '%'; };
    var lead, bl = [];
    if (fp && fp.staple_price_yoy_pct != null) {
      lead = 'Staple prices in ' + nm + '\'s markets are <b class="cn-num">' + sg(fp.staple_price_yoy_pct) + '</b> on a year in local currency' + (fp.staple_price_real_yoy_pct != null ? ', <b class="cn-num">' + sg(fp.staple_price_real_yoy_pct) + '</b> after inflation' : '') + ' (' + esc(_cnDate(fp.latest_month)) + ').';
    } else if (wp) lead = 'WFP-monitored food prices in ' + nm + ' are <b class="cn-num">' + sg(wp.food_inflation_pct) + '</b> on a year (' + esc(_cnDate(wp.month)) + ').';
    else lead = 'Neither FAO GIEWS FPMA nor WFP publishes local market prices for ' + nm + '. World prices for what it trades are below.';
    if (wp && fp && fp.staple_price_yoy_pct != null) bl.push('WFP-monitored food prices <span class="cn-num">' + sg(wp.food_inflation_pct) + '</span> on a year (' + esc(_cnDate(wp.month)) + ').');
    /* Signed-log dot plot: fixed-size marks, uncapped values, one shared symmetric scale. */
    var chart = '';
    var cm = wp && wp.commodity_median_pct ? Object.keys(wp.commodity_median_pct).map(function (k) { return { k: k, v: wp.commodity_median_pct[k] }; }).filter(function (x) { return typeof x.v === 'number' && isFinite(x.v); }) : [];
    if (cm.length) {
      cm.sort(function (a, b) { return Math.abs(b.v) - Math.abs(a.v); });
      var shown = cm.slice(0, 10).sort(function (a, b) { return b.v - a.v; });
      var log = function (v) { return Math.sign(v) * Math.log10(1 + Math.abs(v)); };
      var mx = Math.max(10, Math.max.apply(null, shown.map(function (x) { return Math.abs(x.v); })));
      /* The axis spans the data and 0 only, so an all-rise list uses the full width (2026-12-21). */
      var lo = Math.min(0, Math.min.apply(null, shown.map(function (x) { return x.v; }))), hi = Math.max(0, Math.max.apply(null, shown.map(function (x) { return x.v; })));
      if (hi - lo < 10) hi = lo + 10;
      var pos = function (v) { return 5 + 90 * (log(v) - log(lo)) / (log(hi) - log(lo)); }, zero = pos(0);
      /* One row of ticks: keep 0, then drop any tick closer than 8% of the width to one already kept. */
      var ticks = [0];
      [10, -10, 50, -50, 100, 300, -90].forEach(function (v) { if (v >= lo && v <= hi && ticks.every(function (t) { return Math.abs(pos(t) - pos(v)) >= 8; })) ticks.push(v); });
      ticks.sort(function (a, b) { return a - b; });
      chart = '<div class="cn-sub">Year-on-year change by item, WFP, ' + esc(_cnDate(wp.month)) + '</div>'
        + '<div class="pz-row pz-axis"><span></span><span class="pz-bar">' + ticks.map(function (v, i) { return '<span style="left:' + pos(v) + '%">' + (v > 0 ? '+' : '') + v + '%</span>'; }).join('') + '</span><span></span></div>'
        + '<div class="pz-list" role="table" aria-label="' + esc(c.name + ' food price change on a symmetric log scale') + '">'
        + shown.map(function (x) {
          var end = pos(x.v), up = x.v > 0;
          return '<div class="pz-row" role="row"><span class="pz-l" role="cell">' + esc(x.k) + '</span>'
            + '<span class="pz-bar ' + (up ? 'is-up' : 'is-down') + '" role="cell" aria-label="' + sg(x.v) + '"><i class="pz-zero" style="left:' + zero + '%"></i>'
            + '<i class="pz-stem" style="left:' + Math.min(zero, end) + '%;width:' + Math.abs(end - zero) + '%"></i>'
            + '<i class="pz-dot" style="left:' + end + '%"></i></span><span class="pz-v cn-num" role="cell">' + sg(x.v) + '</span></div>';
        }).join('') + '</div>' + (cm.length > 10 ? '<p class="ctr-note">The 10 largest moves of ' + cm.length + ' items.</p>' : '');
    }
    var worldRaw = ctrNowMarkets(c, M), worldSrc = provText(worldRaw);
    var world = withoutProv(worldRaw).replace(_cnSec('Markets'), '');
    /* 2026-12-20: a copy of the crops lede sat here and referenced crops-only names, so Prices drew "could not be drawn". */
    return (lead ? '<p class="ctr-lead">' + lead + '</p>' : '') + (bl.length ? '<ul class="cn-bul">' + bl.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : '') + chart
      + '<details class="ctr-more"><summary>World prices and stocks for ' + nm + '\'s main imports and exports</summary><div class="ctr-more-body">' + world + '</div></details>'
      + ((fp || wp) ? _cnProv('observed', [fp ? 'FAO GIEWS FPMA, median of ' + fp.n_series + ' series in ' + fp.n_markets + ' markets, ' + esc(_cnDate(fp.latest_month)) + ' vs a year earlier (' + _cnSrc('source', fp.source_url) + ')' : '', wp ? 'WFP VAM via HDX, median of ' + wp.n_series + ' series in ' + wp.n_markets + ' markets, ' + esc(_cnDate(wp.month)) + ', derived by FoodShield (' + _cnSrc('source', wp.source_url) + ')' : ''].filter(Boolean).join('; ') + '. Nominal local currency unless marked after inflation. ' + worldSrc) : _cnProv('observed', 'FAO GIEWS FPMA and WFP: no local price series. ' + worldSrc));
  }

  /* ── 5. What to watch: harvests, El Niño, shocks, then the El Niño and news detail ── */
  function watch(c, M) {
    if (!M.loaded) return _cnWait('harvests, El Niño and shocks');
    var nm = esc(c.name), bl = [];
    var ex = M.ex;
    if (ex && ex.coverage > 0) bl.push('<b>El Niño:</b> crops with a modelled signal make up ' + (ex.coverage * 100).toFixed(1) + '% of ' + nm + '\'s staple use' + (M.eoShown.length ? ': ' + M.eoShown.map(function (r) { return '<a class="ctr-link" href="' + esc(ensoHref(c.iso, r.crop)) + '">' + esc(String(r.crop).replace(/_/g, ' ')) + ' ' + (r.change_pct_observed > 0 ? '+' : '') + r.change_pct_observed + '%</a>'; }).join(', ') : '') + ' at ONI +2.5 (modelled scenario).');
    else if (M.eoSup.length) bl.push('<b>El Niño, through suppliers:</b> ' + M.eoSup.slice(0, 2).map(function (s) { return esc(s.origin.name) + ' ' + esc(s.dep.label.toLowerCase()) + ' ' + (s.row.change_pct_observed > 0 ? '+' : '') + s.row.change_pct_observed + '% (modelled)'; }).join('; ') + '.');
    else bl.push('<b>El Niño:</b> no modelled signal in ' + nm + '\'s own crops or in what its main suppliers sell it.');
    var ms = (M.flagged || []).filter(function (f) { return f.items.some(function (i) { return i.flags.some(function (g) { return g.type === 'measure'; }); }); });
    if (ms.length) bl.push('<b>Export measures in force</b> at ' + ms.map(function (f) { return fsCountryLink(f.iso, f.name); }).join(', ') + ' on crops ' + nm + ' imports.');
    var d = (M.dist || []).slice(0, 2);
    if (d.length) bl.push('<b>Shocks on record:</b> ' + d.map(function (x) { return esc(x.title) + ' (' + esc(x.source) + ', ' + esc(_cnDate(x.date)) + ')'; }).join('; ') + '.');
    var enso = ctrNowEnso(c, M), news = ctrNowNews(c, M);
    var sub = function (html, title) { return withoutProv(html).replace(_cnSec(title), '<div class="cn-sub">' + title + '</div>'); };
    return '<ul class="cn-bul cn-watch">' + bl.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>'
      + '<div class="cn-duo"><section class="cn-col">' + sub(enso, 'El Niño exposure') + '</section><section class="cn-col">' + sub(news, 'News and disturbances') + '</section></div>' + _cnProv('modelled', 'As of ' + esc(_cnDate((M.F.ee && M.F.ee.meta && M.F.ee.meta.generated_at) || M.newsGen || M.ewAsOf)) + '. ' + provText(enso) + ' ' + provText(news));
  }

  /* ── Rail: quick facts, struggles here, section index ── */
  function rail(c, M) {
    var a = (typeof calibrationAnchors === 'function') ? calibrationAnchors(c) : {};
    var fp = (LIVE.fpma_prices || {})[c.iso] || null;
    var row = function (k, v, m, col) { return '<div class="cr-f"><dt>' + k + '</dt><dd' + (col ? ' style="color:' + col + '"' : '') + '>' + v + '</dd>' + (m ? '<small>' + m + '</small>' : '') + '</div>'; };
    var comp = c._completeness || { real: 9, total: 9 };
    var f = [];
    f.push(row('Exposure score', c.fdrs + ' <span class="cr-w">' + esc((typeof riskLabel === 'function') ? riskLabel(c.fdrs) : '') + '</span>', comp.real + '/' + comp.total + ' components, modelled', riskColor(c.fdrs)));
    var u = a && a.undernourishment_pct;
    f.push(row('Undernourished', u == null ? 'n/a' : (u <= 2.5 ? '&lt;2.5' : u) + '%', 'FAO, share of population'));
    if (fp && fp.staple_price_yoy_pct != null) f.push(row('Staple prices', (fp.staple_price_yoy_pct > 0 ? '+' : '') + fp.staple_price_yoy_pct + '%', 'on a year, FPMA ' + esc(_cnDate(fp.latest_month))));
    f.push(row('Net food trade', (c.net >= 0 ? '+' : '-') + '$' + (Math.abs(c.net) >= 1000 ? (Math.abs(c.net) / 1000).toFixed(1) + 'B' : Math.round(Math.abs(c.net)) + 'M'), (c.net >= 0 ? 'net exporter' : 'net importer') + ' by value, all food'));
    var tr = window.FSTrade && FSTrade.ready(c.iso) ? FSTrade.rows(c, 'import')[0] : null;
    if (tr) f.push(row('Largest import', esc(tr.label), FSTrade.kt(tr.t) + (tr.canState && tr.partners[0] ? ', ' + FSTrade.pct(tr.partners[0].share) + ' from ' + esc(tr.partners[0].name) : ', main suppliers unknown')));
    if (M.ex) f.push(row('El Niño exposure', (M.ex.coverage * 100).toFixed(1) + '%', 'of staple use, modelled'));
    var st = '';
    if (!M.loaded) st = '<p class="cn-wait">Loading crop signals...</p>';
    else {
      var rows = cropRows(c, M).rows, bad = rows.filter(function (r) { return RANK[r.level] >= 1; });
      if (bad.length) st = '<p class="ctr-note"><a href="#ctr-s-crops">' + bad.length + ' crops flagged</a></p>';
      else {
        var mon = rows.filter(function (r) { return r.level !== 'unmonitored'; }).length;
        st = '<p class="ctr-note">' + (mon ? 'No crop flag now. ' + mon + ' monitored row' + (mon === 1 ? '' : 's') + ' checked' + (M.ewAsOf ? ', as of ' + esc(_cnDate(M.ewAsOf)) : '') + '.' : 'No growing area of ' + esc(c.name) + ' is monitored, so crop stress is unchecked.') + '</p>';
      }
    }
    var toc = [['ctr-s-verdict', 'Verdict'], ['ctr-s-flows', 'Where its food comes from'], ['ctr-s-exposure', 'What breaks first'], ['ctr-s-crops', 'Crops and harvests'], ['ctr-s-prices', 'Prices'], ['ctr-s-watch', 'What to watch'], ['ctr-s-method', 'How the score is built']]
      .map(function (t) { return '<button type="button" class="ctr-toc-a" onclick="var e=document.getElementById(\'' + t[0] + '\');if(e)e.scrollIntoView({behavior:\'smooth\',block:\'start\'})">' + t[1] + '</button>'; }).join('');
    return '<div class="ctr-rail-sec"><div class="ctr-rail-h">' + esc(c.name) + ' at a glance</div><dl class="cr-facts">' + f.join('') + '</dl></div>'
      + '<div class="ctr-rail-sec"><div class="ctr-rail-h">Flagged crops</div>' + st + '</div>'
      + '<nav class="ctr-rail-sec ctr-toc" aria-label="Sections of this report"><div class="ctr-rail-h">In this report</div>' + toc + '</nav>' + _cnProv('modelled', 'FoodShield FDRS, FAO, FAOSTAT / USDA PSD and FPMA; as of the source dates in this report.');
  }

  /* ── 1. Verdict: the score, its two largest drivers, and the hunger figure beside it (not inside it) ── */
  function drivers(c) {
    var labels = ['Staple import dependence', 'Supplier concentration', 'Production trend', 'Food inflation', 'Climate volatility', 'Conflict / logistics', 'Supply-chain exposure', 'Economic access', 'Grain reserve buffer'];
    var d = FoodShieldScore.decomposition(c.c, c._sce);
    return d.components.map(function (v, i) { return { v: v, label: labels[i], contrib: d.contributions[i] }; })
      .filter(function (x) { return x.v != null; }).sort(function (a, b) { return b.contrib - a.contrib; });
  }
  function fallbackHeadline(ds) {
    return ds.length ? 'Exposure comes mostly from ' + ds.slice(0, 2).map(function (d) { return d.label.toLowerCase(); }).join(' and ') + '.' : 'No sourced components are available to identify a binding constraint.';
  }
  function headline(c, M) {
    var ds = drivers(c), T = window.FSTrade;
    if (!M.loaded || !T || !T.ready(c.iso) || typeof LIVE === 'undefined' || !LIVE.chokepoint_flows) return fallbackHeadline(ds);
    var cp = window.CtrFlowMap ? CtrFlowMap.chokes(c).find(function (x) { return x.staple && x.canState && x.share >= 50; }) : null;
    if (cp) return Math.round(cp.share) + '% of its ' + cp.commodity + ' imports pass the ' + cp.name + (cp.noalt ? ', with no practical alternative route.' : '.');
    var staples = window.CtrFlowMap ? CtrFlowMap.staples : ['wheat', 'maize', 'rice', 'sorghum', 'millet', 'barley', 'soybeans'];
    var row = T.rows(c, 'import').find(function (r) { return staples.indexOf(r.key) >= 0 && r.canState && r.partners[0] && r.partners[0].share >= 0.5; });
    if (row) return T.pct(row.partners[0].share) + ' of its ' + row.label.toLowerCase() + ' comes from ' + row.partners[0].name + (row.partners[0].kind === 'modelled' ? ' (modelled).' : '.');
    if (c.net > 0 && ds[0]) return 'Net food exporter. The score comes mostly from ' + ds[0].label.toLowerCase() + '.';
    return fallbackHeadline(ds);
  }
  function verdict(c, d1, d2) {
    var band = typeof riskLabel === 'function' ? riskLabel(c.fdrs) : '', col = riskColor(c.fdrs);
    var lede = '<div class="cv-lede"><span class="cv-n" style="color:' + col + '">' + c.fdrs + '</span><div><b class="cv-band">' + esc(band) + '</b><p id="ctr-headline">' + esc(fallbackHeadline([d1, d2].filter(Boolean))) + '</p></div></div>';
    var a = typeof calibrationAnchors === 'function' ? calibrationAnchors(c) : {}, u = a && a.undernourishment_pct, bl = [];
    if (u != null) bl.push('Undernourished: ' + (u <= 2.5 ? '&lt;2.5' : u) + '% (FAO), measured apart from this score.');
    var comp = c._completeness;
    if (comp && comp.real < comp.total) bl.push(comp.real + ' of ' + comp.total + ' components sourced. Missing: ' + esc((comp.missing || []).join(', ')) + '.');
    return lede + '<ul class="cn-bul cv-bul">' + bl.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>'
      + _cnProv('modelled', 'FoodShield FDRS, as of ' + esc((function (t) { return t ? _cnDate(t) : 'the source dates in How this score is built'; })(typeof sourceManifestSummary === 'function' && (sourceManifestSummary() || {}).loaded_at)) + '. Trade constraints use FAOSTAT / USDA PSD; chokepoint routes are modelled from geography.');
  }
  function provText(html) {
    var box = document.createElement('div'); box.innerHTML = html;
    return Array.from(box.querySelectorAll('.prov-body')).map(function (el) { return el.innerHTML; }).join(' ');
  }
  function plainText() {
    var root = document.getElementById('country-body');
    if (!root || !document.createTreeWalker) return;
    var walk = document.createTreeWalker(root, 4), node;
    while ((node = walk.nextNode())) {
      if (!/^(SCRIPT|STYLE)$/.test(node.parentNode.nodeName)) node.nodeValue = node.nodeValue.replace(/[\u2013\u2014]/g, '-');
    }
  }
  function withoutProv(html) {
    var box = document.createElement('div'); box.innerHTML = html;
    box.querySelectorAll('.prov-line').forEach(function (el) { el.remove(); });
    return box.innerHTML;
  }

  function safe(fn, name, c, M) {
    try { return fn(c, M); } catch (e) { console.warn('[FoodShield] country block failed:', name, e); return '<p class="ctr-note">The ' + esc(name) + ' block failed to draw. Other sections are unaffected.</p>'; }
  }
  /* Fill every live slot. Called on first render and again once the feeds land. */
  function fill(c) {
    var M = ctrNowModel(c);
    var h = document.getElementById('ctr-headline');
    if (h) { try { h.textContent = headline(c, M); } catch (e) { console.warn('[FoodShield] country headline failed', e); } }
    [['ctr-now-crops', crops, 'Crops and harvests'], ['ctr-now-flows', flows, 'Where its food comes from'], ['ctr-now-exposure', exposure, 'What breaks first'], ['ctr-now-prices', prices, 'Prices'], ['ctr-now-watch', watch, 'What to watch'], ['ctr-rail-live', rail, 'Rail']]
      .forEach(function (s) { var el = document.getElementById(s[0]); if (el) el.innerHTML = safe(s[1], s[2], c, M); });
    plainText();
  }
  window.CtrReport = { fill: fill, verdict: verdict, headline: headline, cropRows: cropRows, nextHarvest: nextHarvest };
})();
