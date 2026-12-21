/* Country & Flows report, snapshot layout of 2026-12-21 (revised r7c: observed-first lede, short rows, one combined flow picture).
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
  /* Links are absolute ("/?tab=..."): from /countryflows/egypt a relative "?tab=" resolves to the country page, so a middle-click opened the wrong tab.
     On file: previews the relative form stays. */
  function abs(h) { h = String(h == null ? '' : h); return h.charAt(0) === '?' && typeof location !== 'undefined' && location.protocol !== 'file:' ? '/' + h : h; }
  var clean = function (s) { return window.CtrFlowMap && CtrFlowMap.clean ? CtrFlowMap.clean(s) : String(s == null ? '' : s); };
  var cap = function (s) { s = String(s == null ? '' : s); return s.charAt(0).toUpperCase() + s.slice(1); };
  var lowerFirst = function (s) { return /^El Ni/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1); };
  /* First clause of a reason, without bracketed jargon or the start date: "Rain 32% below normal since Oct 2026; ..." gives "Rain 32% below normal". */
  var firstClause = function (s) { return String(s || '').split(/;\s*/)[0].replace(/\s*\([^)]*\)/g, '').replace(/\s+since\s+[A-Z][a-z]{2}\s+\d{4}.*$/, '').replace(/[.\s]+$/, ''); };
  var shortCom = function (l) { return String(l || '').toLowerCase().replace(/\s*\([^)]*\)/g, '').trim(); };
  function satHref(iso) { return abs('?tab=global&mode=satellite&sat_q=' + encodeURIComponent('iso:' + iso)); }
  /* Per-region links (2026-12-21). A region id opens that growing area's satellite report on the map: ?tab=map&region=<id>
     (the same form FSSatReport.href gives). A plain click is routed by the data-satgo handler in js/fs-sat-report.js, so the page does not reload.
     The Early warning tab has no country or region filter in its URL, so its link is ?tab=warning with data-ew-open=<row id>, which scrolls to and opens that row. */
  function regionHref(id) { return abs(window.FSSatReport && FSSatReport.href ? FSSatReport.href(id) : '?tab=map&region=' + encodeURIComponent(id)); }
  function regionLink(id, html, cls) {
    return id ? '<a' + (cls ? ' class="' + cls + '"' : '') + ' href="' + esc(regionHref(id)) + '" data-satgo="' + esc(id) + '" title="Open the satellite report for this growing area on the map">' + html + '</a>' : html;
  }
  function ewLink(id, cls) {
    return id ? '<a' + (cls ? ' class="' + cls + '"' : '') + ' href="' + esc(abs('?tab=warning')) + '" data-ew-open="' + esc(id) + '">Early warning</a>' : '';
  }
  /* A row's own region id, or '' when it only has a country-level report. */
  function rowRegion(r) { return r && r.satQ && String(r.satQ).indexOf('iso:') !== 0 ? r.satQ : (r && r.ewId) || ''; }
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
    return { src: 'calendar', rows: sortRows(fallbackRows(c, M)) };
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
    var area = regs.length ? clean(regs[0].area) + (regs.length > 1 ? ' +' + (regs.length - 1) + ' more' : '') : '';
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
      return { crop: r.crop, label: r.crop_label || r.crop, level: 'unmonitored', reason: 'Crop signal unavailable', kinds: kinds, area: clean(r.area), stage: r.stage_now || '',
        next: nextHarvest(hv), trade: tradeFor(c.iso, r.crop), sat: r.id ? regionHref(r.id) : satHref(c.iso), satQ: r.id || ('iso:' + c.iso), enso: drillHas(c.iso, r.crop) ? ensoHref(c.iso, r.crop) : null, ewId: r.id };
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
  /* Imports and exports: one combined picture of the top staples, the rest in a fold that is built when it is opened. */
  var tradeC = null;
  function flows(c, M) {
    var T = window.FSTrade;
    if (!T || !T.ready(c.iso)) return _cnWait('trade partners');
    tradeC = c;
    var n = window.CtrFlowMap ? CtrFlowMap.tradedKeys(c).length : 0;
    return (window.CtrFlowMap ? CtrFlowMap.diagram(c, M) : '')
      + (n ? '<details class="ctr-more" id="ctr-all-trade" ontoggle="window.CtrReport&amp;&amp;CtrReport.fillTrade(this)"><summary>All ' + n + ' traded commodit' + (n === 1 ? 'y' : 'ies') + '</summary><div class="ctr-more-body"></div></details>' : '');
  }
  function fillTrade(el) {
    var b = el && el.open && el.querySelector ? el.querySelector('.ctr-more-body') : null;
    if (!b || b.getAttribute('data-done') || !tradeC || !window.CtrFlowMap) return;
    b.setAttribute('data-done', '1');
    try { b.innerHTML = CtrFlowMap.allTable(tradeC); } catch (e) { console.warn('[FoodShield] trade table failed', e); b.innerHTML = '<p class="ctr-note">The table failed to draw.</p>'; }
  }
  function snapshot(c, M) { return window.CtrFlowMap ? CtrFlowMap.snapshot(c, M) : _cnWait('country outline'); }

  /* ── 4. Prices: local FPMA and WFP first, world prices folded ── */
  function prices(c, M) {
    if (!M.loaded) return _cnWait('market prices');
    var nm = esc(c.name), fp = (LIVE.fpma_prices || {})[c.iso] || null, F = M.F;
    var wp = F.wp && F.wp.data ? (F.wp.data[c.iso] || null) : null;
    var sg = function (v) { return (v > 0 ? '+' : '') + Number(v).toFixed(1) + '%'; };
    var lead, bl = [], num = function (v) { return typeof v === 'number' && isFinite(v); };
    if (fp && fp.staple_price_yoy_pct != null) {
      lead = 'Staple prices in ' + nm + '\'s markets are <b class="cn-num">' + sg(fp.staple_price_yoy_pct) + '</b> on a year in local currency' + (fp.staple_price_real_yoy_pct != null ? ', <b class="cn-num">' + sg(fp.staple_price_real_yoy_pct) + '</b> after inflation' : '') + ' (' + esc(_cnDate(fp.latest_month)) + ').';
    } else if (wp && num(wp.food_inflation_pct)) lead = 'WFP-monitored food prices in ' + nm + ' are <b class="cn-num">' + sg(wp.food_inflation_pct) + '</b> on a year (' + esc(_cnDate(wp.month)) + ').';
    else if (wp) lead = '';
    else lead = 'Neither FAO GIEWS FPMA nor WFP publishes local market prices for ' + nm + '. World prices for what it trades are below.';
    if (wp && num(wp.food_inflation_pct) && fp && fp.staple_price_yoy_pct != null) bl.push('WFP-monitored food prices <span class="cn-num">' + sg(wp.food_inflation_pct) + '</span> on a year (' + esc(_cnDate(wp.month)) + ').');
    /* Signed-log dot plot: fixed-size marks, uncapped values, one shared symmetric scale. */
    var chart = '';
    var cm = wp && wp.commodity_median_pct ? Object.keys(wp.commodity_median_pct).map(function (k) { return { k: k, v: wp.commodity_median_pct[k] }; }).filter(function (x) { return typeof x.v === 'number' && isFinite(x.v); }) : [];
    if (cm.length === 1) chart = '<p class="ctr-note">' + esc(cm[0].k) + ': ' + sg(cm[0].v) + ' on a year (WFP, as of ' + esc(_cnDate(wp.month)) + ').</p>';
    if (cm.length >= 2) {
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

  /* ── 5. What to watch (revised 2026-12-21): one lede, one short list, then headlines. Each fact appears once. ──
     The lede is the highest-ranked item, observed before modelled:
     1 an export measure on a staple the country imports, 2 its own crop region at Warning or Alert, 3 a supplier weather flag at Warning or Alert
     with a stated share, 4 an El Niño scenario hit at a supplier with a large stated share, 5 a shock; then the rest.
     Rows are short: the first clause of the reason, a "one signal" tag where the level rests on one signal, the full reason folded. */
  var sgn = function (v) { return (v > 0 ? '+' : '') + v; };
  var cty = function (iso, name) { return typeof fsCountryLink === 'function' && iso ? fsCountryLink(iso, name) : esc(name); };
  var safeUrl = function (u) { return typeof _safeUrl === 'function' ? _safeUrl(u) : (/^https?:\/\//.test(String(u || '')) ? u : ''); };
  var ago = function (s) { var t = Date.parse(s || ''); if (!isFinite(t)) return 'date unknown'; var h = (Date.now() - t) / 36e5; return h < 1 ? 'just now' : h < 24 ? Math.round(h) + 'h ago' : Math.round(h / 24) === 1 ? 'yesterday' : Math.round(h / 24) + ' days ago'; };
  var DISTURBANCES = '<a class="ctr-link" href="' + esc(abs('?tab=disturbances')) + '" onclick="if(typeof showTab===\'function\'){showTab(\'disturbances\');return false;}">Disturbances</a>';
  var plain = function (h) { return String(h || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().toLowerCase(); };
  var isStated = function (c, key) { var T = window.FSTrade; try { return !!(T && T.ready(c.iso) && T.chokeOk(c, key).ok); } catch (e) { return false; } };
  /* FoodShield's own early-warning alerts reach the disturbance feed too; At home already shows the same regions at their current level. */
  var ownAlert = function (d) { return /early warning|crop signal/i.test(String(d.source || '')) || /#ew-/.test(String(d.url || '')) || /^ew-/.test(String(d.id || '')); };
  function watchItems(c, M) {
    var nm = esc(c.name), items = [];
    var stated = function (key) { return isStated(c, key); };
    (M.flagged || []).forEach(function (f) {
      f.items.forEach(function (i) {
        var m = i.flags.filter(function (g) { return g.type === 'measure'; })[0]; if (!m) return;
        var com = esc(shortCom(i.dep.label)), st = stated(i.dep.key), src = safeUrl(m.url);
        items.push({ kind: 'measure', rank: 1, impact: i.share, type: 'Export measure',
          what: cty(f.iso, f.name) + ': ' + esc(m.measure || 'export measure') + ' on ' + com,
          why: st ? Math.round(i.share * 100) + '% of ' + nm + '\'s ' + com + ' imports' : 'a reported supplier of ' + nm + '\'s ' + com,
          date: m.asOf ? esc(_cnDate(m.asOf)) : 'in force',
          links: DISTURBANCES + (src ? '<a class="ctr-link" href="' + esc(src) + '" target="_blank" rel="noopener noreferrer">Source</a>' : ''),
          lede: cty(f.iso, f.name) + ' restricts ' + com + ' exports' + (m.measure ? ' (' + esc(m.measure) + ')' : '') + '; ' + (st ? 'it supplies ' + Math.round(i.share * 100) + '% of ' + nm + '\'s ' + com + ' imports.' : 'it is a reported supplier of ' + nm + '\'s ' + com + '.') });
      });
    });
    (M.eoSup || []).forEach(function (x) {
      var com = esc(shortCom(x.dep.label)), st = stated(x.dep.key), ch = Math.round(x.row.change_pct_observed), big = st && x.origin.share >= 0.2, who = cty(x.origin.iso, x.origin.name);
      items.push({ kind: 'enso', rank: big ? 4 : 6, impact: x.origin.share * Math.abs(ch), type: 'El Niño, modelled',
        what: who + ' ' + com + ' ' + sgn(ch) + '% at ONI +2.5',
        why: st ? Math.round(x.origin.share * 100) + '% of ' + nm + '\'s ' + com + ' imports' : 'a reported supplier, share not stated',
        date: 'harvest ' + esc(x.row.harvest || 'date unknown'),
        links: '<a class="ctr-link" href="' + esc(ensoHref(x.origin.iso, x.row.crop)) + '">El Niño harvest</a>',
        lede: 'El Niño scenario (modelled, not a forecast): ' + who + '\'s ' + com + ' harvest ' + sgn(ch) + '% at ONI +2.5; ' + (st ? who + ' supplies ' + Math.round(x.origin.share * 100) + '% of ' + nm + '\'s ' + com + ' imports.' : who + ' is a reported supplier of ' + nm + '\'s ' + com + ' imports.') });
    });
    (M.eoShown || []).forEach(function (r, k) {
      var cov = M.ex && M.ex.coverage > 0 && k === 0 ? '; modelled crops are ' + (M.ex.coverage * 100).toFixed(1) + '% of its staple use' : '', ch = Math.round(r.change_pct_observed), cr = esc(String(r.crop).replace(/_/g, ' '));
      items.push({ kind: 'enso', own: true, rank: 6, impact: Math.abs(r.change_pct_observed) / 100, type: 'El Niño, modelled',
        what: cr + ' ' + sgn(ch) + '% at ONI +2.5', why: 'own crop' + cov,
        date: 'harvest ' + esc(r.harvest || 'date unknown'), links: '<a class="ctr-link" href="' + esc(ensoHref(c.iso, r.crop)) + '">El Niño harvest</a>',
        lede: 'El Niño scenario (modelled, not a forecast): ' + nm + '\'s own ' + cr + ' harvest ' + sgn(ch) + '% at ONI +2.5.' });
    });
    var regs = window.CtrFlowMap ? CtrFlowMap.regionRows(c) : [];
    regs.filter(function (r) { return RANK[r.level] >= 1; }).forEach(function (r) {
      var id = rowRegion({ satQ: r.id, ewId: r.id }), area = clean(r.area), nh = nextHarvest(r.harvest_months), lvl = cap(lvlWord(r.level)), strong = RANK[r.level] >= 2;
      var crop = cap(clean(r.crop_label || r.crop)), short = firstClause(r.reason), full = clean(r.reason);
      var one = !!((r.score && r.score.one_signal) || /rests on one signal/i.test(r.reason || ''));
      var harv = nh ? (nh.inMonths === 0 ? 'harvest now (' + monthsLabel(r.harvest_months) + ')' : 'harvest ' + nh.label) : '';
      items.push({ kind: 'harvest', own: true, rank: strong ? 2 : 4.5, impact: RANK[r.level] * 100 - (nh && nh.inMonths != null ? nh.inMonths : 12) + (one ? 0 : 20), type: 'Harvest',
        what: (id ? regionLink(id, esc(crop)) : esc(crop)) + (area ? ', ' + esc(area) : '') + ': ' + esc(lvl),
        why: esc(short), tag: one, full: esc(full), date: nh ? esc(nh.label) : 'no calendar', links: ewLink(id, 'ctr-link'),
        lede: esc(lvl) + ': ' + (id ? regionLink(id, esc(lowerFirst(crop))) : esc(lowerFirst(crop))) + (area ? ' in ' + esc(area) : '') + (short ? ', ' + esc(lowerFirst(short)) : '') + (harv ? '; ' + esc(harv) + '.' : '.') });
    });
    (M.dist || []).filter(function (d) { return !ownAlert(d); }).forEach(function (d, k) {
      var u = safeUrl(d.url);
      items.push({ kind: 'shock', rank: 5, impact: 1 - k / 100, type: 'Shock',
        what: u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(d.title) + '</a>' : esc(d.title),
        why: esc(d.kind) + ', ' + esc(d.source), date: esc(_cnDate(d.date)), links: DISTURBANCES,
        lede: (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(d.title) + '</a>' : esc(d.title)) + ' (' + esc(d.source) + ', ' + esc(_cnDate(d.date)) + ').' });
    });
    return items.sort(function (a, b) { return a.rank - b.rank || b.impact - a.impact; });
  }
  function watchRow(x) {
    return '<li class="cw-row"><span class="cw-t">' + x.type + '</span><span class="cw-b"><b>' + x.what + '</b> <span class="cw-w">' + x.why + '</span>' + (x.tag ? ' <span class="cn-tag">one signal</span>' : '')
      + (x.links ? ' <span class="cw-l">' + x.links + '</span>' : '') + (x.full && x.full !== x.why ? '<details class="cw-full"><summary>Full reason</summary><p>' + x.full + '</p></details>' : '') + '</span><span class="cw-d">' + x.date + '</span></li>';
  }
  function newsBlock(c, M) {
    var nm = esc(c.name), st = M.news;
    if (st == null) return '<p class="ctr-note">The news feed did not load. That is a delivery failure on our side, not an absence of news.</p>';
    if (!st.length) return '<p class="ctr-note">No story in the current pull names ' + nm + ' or reaches it through a mapped corridor (publisher RSS' + (M.newsGen ? ', pulled ' + esc(_cnDate(M.newsGen)) : '') + ').</p>';
    var major = st.filter(function (s) { return s.tier === 'Major' || s.tier === 'Notable'; });
    var li = function (s) {
      var u = safeUrl(s.url), cm = (s.commodities || [])[0];
      return '<li class="cw-nw">' + (u ? '<a class="cn-hl" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(s.title) + '</a>' : '<span class="cn-hl">' + esc(s.title) + '</span>')
        + '<span class="cw-m">' + esc(s.source || 'publisher') + ' · ' + esc(ago(s.last_seen || s.first_seen)) + '</span>' + (cm ? '<span class="cn-tag">' + esc(String(cm).replace(/_/g, ' ')) + '</span>' : '') + '</li>';
    };
    var ul = function (l) { return '<ul class="cw-news">' + l.slice(0, 3).map(li).join('') + '</ul>'; };
    return major.length ? '<div class="cn-sub">Headlines rated Major or Notable</div>' + ul(major)
      : '<details class="ctr-more"><summary>Recent headlines (' + st.length + ')</summary><div class="ctr-more-body">' + ul(st) + '</div></details>';
  }
  function stresses(c, M) {
    if (!M.loaded) return _cnWait('crop and supplier stresses');
    injectFactsCss();
    var items = watchItems(c, M), seen = {};
    // Reuse linked supplier weather rows, excluding measures already in watchItems and chokepoints in flows.
    if (window.FSCtryPanel) (M.flagged || []).forEach(function (f) {
      var weather = Object.assign({}, f, { items: f.items.map(function (i) { return Object.assign({}, i, { flags: i.flags.filter(function (g) { return g.type === 'weather'; }) }); }).filter(function (i) { return i.flags.length; }) });
      if (!weather.items.length) return;
      var wm = Object.assign({}, M, { flagged: [weather] });
      var result = FSCtryPanel.riskItems(c, wm);
      /* Rank 3 only for a Warning or Alert at a supplier whose share of the import is stated; anything weaker sits below the shocks. */
      var strong = weather.items.some(function (i) { return isStated(c, i.dep.key) && i.flags.some(function (g) { return RANK[g.level] >= 2; }); });
      if (result && result.li[0]) items.push({ kind: 'weather', rank: strong ? 3 : 5.5, impact: 0, type: 'Supplier weather', what: result.li[0], why: '', date: 'as of ' + esc(_cnDate(M.ewAsOf)), links: '', lede: result.li[0] });
    });
    items.sort(function (a, b) { return a.rank - b.rank || b.impact - a.impact; });
    items = items.filter(function (x) { var key = x.kind + ':' + x.what; if (seen[key]) return false; seen[key] = true; return true; });
    var hi = headlineInfo(c, M), hp = plain(hi.text);
    var top = items.find(function (x) { var lp = plain(x.lede); return lp !== hp && lp.indexOf(hp) < 0; });
    var lead = top ? '<p class="ctr-lead">' + top.lede + (top.links ? ' <span class="cw-l">' + top.links + '</span>' : '') + '</p>' : '<p class="ctr-lead">No crop or supplier stress in the loaded feeds.</p>';
    var rest = items.filter(function (x) { return x !== top; }), shown = rest.slice(0, 6), html = '';
    [['At home', function (x) { return x.kind === 'harvest' || (x.kind === 'enso' && x.own); }],
     ['Through suppliers', function (x) { return x.kind === 'measure' || x.kind === 'weather' || (x.kind === 'enso' && !x.own); }],
     ['Coming up', function (x) { return x.kind === 'shock'; }]].forEach(function (g) {
       var rows = shown.filter(g[1]); if (rows.length) html += '<h3 class="cn-sub">' + g[0] + '</h3><ul class="cw-list">' + rows.map(watchRow).join('') + '</ul>';
     });
    var cropAsOf = (window.CtrFlowMap ? CtrFlowMap.regionRows(c) : []).map(function (r) { return r.as_of; }).filter(Boolean).sort().pop();
    return lead + html + (rest.length > 6 ? '<p class="ctr-note">' + (rest.length - 6) + ' further items are not shown. ' + DISTURBANCES + ' <a href="' + esc(abs('?tab=warning')) + '">Early warning</a></p>' : '')
      + _cnProv('observed', 'Observed: FoodShield crop signals (NOAA vegetation, CHIRPS rain, ERA5 weather)' + (cropAsOf ? ', level as of ' + esc(_cnDate(cropAsOf)) : '') + '; supplier early-warning rules as of ' + esc(_cnDate(M.ewAsOf)) + '; export measures and GDACS / ReliefWeb events dated above. Modelled: FoodShield El Niño harvest scenarios at ONI +2.5, as of ' + esc(_cnDate(M.eo && M.eo.as_of || M.F.ee && M.F.ee.meta && M.F.ee.meta.generated_at)) + '. Scenarios are not forecasts.')
      + newsBlock(c, M);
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
  /* The headline and which case fired: 'choke', 'supplier', 'exporter' or 'drivers'. The quick facts use it to avoid repeating the headline. */
  function headlineInfo(c, M) {
    var ds = drivers(c), T = window.FSTrade;
    if (!M.loaded || !T || !T.ready(c.iso) || typeof LIVE === 'undefined' || !LIVE.chokepoint_flows) return { kind: 'drivers', text: fallbackHeadline(ds) };
    var cp = window.CtrFlowMap ? CtrFlowMap.chokes(c).find(function (x) { return x.staple && x.canState && x.share >= 50; }) : null;
    if (cp) return { kind: 'choke', text: Math.round(cp.share) + '% of its ' + cp.commodity + ' imports pass the ' + cp.name + (cp.noalt ? ', with no practical alternative route.' : '.') };
    var staples = window.CtrFlowMap ? CtrFlowMap.staples : ['wheat', 'maize', 'rice', 'sorghum', 'millet', 'barley', 'soybeans'];
    var row = T.rows(c, 'import').find(function (r) { return staples.indexOf(r.key) >= 0 && r.canState && r.partners[0] && r.partners[0].share >= 0.5; });
    if (row) return { kind: 'supplier', text: T.pct(row.partners[0].share) + ' of its ' + row.label.toLowerCase() + ' comes from ' + row.partners[0].name + (row.partners[0].kind === 'modelled' ? ' (modelled).' : '.') };
    if (c.net > 0 && ds[0]) return { kind: 'exporter', text: 'Net food exporter. The score comes mostly from ' + ds[0].label.toLowerCase() + '.' };
    return { kind: 'drivers', text: fallbackHeadline(ds) };
  }
  function headline(c, M) { return headlineInfo(c, M).text; }
  /* Up to three facts under the headline, as plain strings. Shares appear only where FSTrade says canState. */
  function facts(c, M, kind) {
    var out = [], T = window.FSTrade;
    if (!T || !T.ready(c.iso)) return out;
    var staples = window.CtrFlowMap ? CtrFlowMap.staples : ['wheat', 'maize', 'rice', 'sorghum', 'millet', 'barley', 'soybeans'];
    if (kind !== 'supplier') {
      var sr = T.rows(c, 'import').filter(function (r) { return staples.indexOf(r.key) >= 0; });
      var top = sr.find(function (r) { return r.canState && r.partners[0]; });
      if (top) out.push('Largest supplier: ' + esc(top.partners[0].name) + ' ' + T.pct(top.partners[0].share) + ' of ' + esc(top.label.toLowerCase()) + (top.partners[0].kind === 'modelled' ? ' (modelled)' : ''));
      else if (sr.length) out.push('Largest staple import: ' + esc(sr[0].label.toLowerCase()) + ' ' + T.kt(sr[0].t) + ', ' + (sr[0].cov == null ? 'suppliers not traced' : 'suppliers known for ' + T.pct(sr[0].cov)));
    }
    if (kind !== 'choke' && window.CtrFlowMap) {
      var cp = CtrFlowMap.chokes(c).find(function (x) { return x.canState; });
      if (cp) out.push('Chokepoint: the ' + esc(cp.name) + ' carries ' + Math.round(cp.share) + '% of ' + esc(cp.commodity) + ' imports');
    }
    if (M.loaded) {
      var n = (M.flagged || []).length;
      var txt = n ? n + ' supplier origin' + (n === 1 ? ' carries' : 's carry') + ' an early-warning flag' : 'No supplier origin flagged';
      /* The worst weather flag among them opens its growing area's satellite report on the map. */
      var wf = null;
      (M.flagged || []).forEach(function (f) { f.items.forEach(function (i) { i.flags.forEach(function (g) { if (g.type === 'weather' && g.id && (!wf || RANK[g.level] > RANK[wf.level])) wf = g; }); }); });
      out.push(wf ? regionLink(wf.id, txt) : txt);
    }
    return out.slice(0, 3);
  }
  var FACTS_CSS = '#tab-country .cv-facts{list-style:none;margin:6px 0 0;padding:0;font:12px/1.5 Geist,sans-serif;color:var(--t3)}'
    + '#tab-country .cv-facts:empty{display:none}#tab-country .cv-facts li{margin:0;padding:0}'
    + '#tab-country .cv-facts li::before{content:"-";margin-right:6px;color:var(--t4)}'
    + '#tab-country .cw-list,#tab-country .cw-news{list-style:none;margin:0 0 12px;padding:0}'
    + '#tab-country .cw-row{display:grid;grid-template-columns:112px minmax(0,1fr) auto;gap:4px 14px;padding:7px 0;border-top:1px solid var(--t4);font-size:13px;line-height:1.5;color:var(--t2)}'
    + '#tab-country .cw-t{font-size:11px;color:var(--t3);padding-top:1px}#tab-country .cw-b b{color:var(--t1);font-weight:500}'
    + '#tab-country .cw-w{color:var(--t3)}#tab-country .cw-l a{margin-left:8px;font-size:12px}#tab-country .cw-d{font-size:12px;color:var(--t3);white-space:nowrap}'
    + '#tab-country .cw-nw{padding:6px 0;border-top:1px solid var(--t4);display:flex;flex-wrap:wrap;gap:2px 12px;align-items:baseline}'
    + '#tab-country .cw-m{font-size:12px;color:var(--t3)}#tab-country .cw-empty{margin:0 0 6px;font-size:12px}'
    + '#tab-country .cw-full{display:inline-block;vertical-align:top;margin:0 0 0 10px}#tab-country .cw-full summary{cursor:pointer;font-size:12px;color:var(--t3)}#tab-country .cw-full p{margin:4px 0 0;font-size:12.5px;color:var(--t3)}'
    + '#tab-country .cw-b .cn-tag{margin-left:4px}'
    + '#tab-country .cf-snapgrid{display:flex;flex-wrap:wrap;gap:14px 40px;align-items:flex-start}#tab-country .cf-snapgrid .cf-snapshot{flex:1 1 380px;min-width:0}'
    + '#tab-country .cf-noflag{flex:0 1 260px;font-size:12.5px;color:var(--t3)}#tab-country .cf-noflag b{display:block;font-weight:500;color:var(--t2);margin-bottom:4px}'
    + '#tab-country .cf-noflag ul{list-style:none;margin:0;padding:0}#tab-country .cf-noflag li{padding:2px 0}'
    + '#tab-country .cf-all{width:100%;border-collapse:collapse;font-size:12.5px}#tab-country .cf-all th{text-align:left;font-weight:500;color:var(--t3);padding:4px 10px 4px 0;border-bottom:1px solid var(--b1)}'
    + '#tab-country .cf-all td{padding:4px 10px 4px 0;border-bottom:1px solid var(--t4);color:var(--t2)}'
    /* The report rail holds nothing, so the main column takes the width. */
    + '#tab-country .ctr-grid:has(#ctr-rail-live:empty){grid-template-columns:minmax(0,1fr)}#tab-country .ctr-rail:has(#ctr-rail-live:empty){display:none}'
    + '@media(max-width:640px){#tab-country .cw-row{grid-template-columns:1fr}}';
  var factsCss = false;
  function injectFactsCss() {
    if (factsCss || typeof document === 'undefined' || !document.head) return;
    factsCss = true;
    var st = document.createElement('style'); st.id = 'ctr-facts-css'; st.textContent = FACTS_CSS; document.head.appendChild(st);
  }
  function verdict(c, d1, d2) {
    var band = typeof riskLabel === 'function' ? riskLabel(c.fdrs) : '', col = riskColor(c.fdrs);
    var lede = '<div class="cv-lede"><span class="cn-num" style="color:' + col + '">FDRS ' + c.fdrs + '/100</span><div><b class="cv-band">' + esc(band) + '</b><p id="ctr-headline">' + esc(fallbackHeadline([d1, d2].filter(Boolean))) + '</p><ul class="cv-facts" id="ctr-facts"></ul></div></div>';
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
      if (!/^(SCRIPT|STYLE)$/.test(node.parentNode.nodeName)) node.nodeValue = node.nodeValue.replace(/[\u2013\u2014]/g, '-').replace(/\s*\([^)]*MIRCA\d*[^)]*\)/g, '');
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
    var info = null;
    if (h) { try { info = headlineInfo(c, M); h.textContent = info.text; } catch (e) { console.warn('[FoodShield] country headline failed', e); } }
    var fl = document.getElementById('ctr-facts');
    if (fl) { try { injectFactsCss(); fl.innerHTML = facts(c, M, info && info.kind).map(function (x) { return '<li>' + x + '</li>'; }).join(''); } catch (e) { fl.innerHTML = ''; console.warn('[FoodShield] country facts failed', e); } }
    [['ctr-now-snapshot', snapshot, 'Country snapshot'], ['ctr-now-stress', stresses, 'What is under stress'], ['ctr-now-prices', prices, 'Local prices'], ['ctr-now-flows', flows, 'Imports and exports']]
      .forEach(function (s) { var el = document.getElementById(s[0]); if (el) el.innerHTML = safe(s[1], s[2], c, M); });
    plainText();
  }
  window.CtrReport = { fillTrade: fillTrade, abs: abs, clean: clean, fill: fill, verdict: verdict, headline: headline, headlineInfo: headlineInfo, watchItems: watchItems, regionHref: regionHref, facts: facts, stresses: stresses, cropRows: cropRows, nextHarvest: nextHarvest };
})();
