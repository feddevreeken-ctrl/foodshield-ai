/* Country & Flows report (25 Dec 2026). The first screen answers for one country: the verdict, the risk score among all countries, then the map of
   its growing regions beside what it buys (or, for an exporter, sells) and from (to) whom (js/ctr-supply.js). Below: what the flags could do
   to the harvest, the other side of its trade, What could interrupt it (observed first), Against other countries (js/ctr-supply.js), the score, price folds, and every source line in "How this is built".
   Crop rows come from FSCrop (js/fs-crop-signal.js over data/crop_signals.json) when it is loaded.
   Until then they come from the early-warning rows and USDA crop calendars already in data/.
   Every block states its source and as-of date. Observed and modelled are labelled. Nothing is a forecast.
   Relies on globals from index.html: LIVE, _CTR_NOW, _cn* helpers, fsCropLink, fsCountryLink, _ctrKt, riskColor. */
(function () {
  'use strict';
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var RANK = { alert: 4, warning: 3, monitor: 2, watch: 1, none: 0, unmonitored: -1 };
  var esc = function (s) { s = String(s == null ? '' : s).replace(/[\u2013\u2014]/g, '-'); return (typeof _escFeed === 'function') ? _escFeed(s) : String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var lvlWord = function (l) { return l === 'unmonitored' ? 'Not monitored' : ((window.FSCrop && FSCrop.word && FSCrop.word[l]) || (typeof _cnLevel === 'function' ? _cnLevel(l) : l)); };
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
  /* Absolute, so the link never inherits country= from /countryflows/egypt; data-enso-h makes a plain click switch in page (index.html). */
  function ensoHref(iso, crop) { return abs('?tab=elnino&sub=ensoharvest&h=' + encodeURIComponent(iso + '-' + crop)); }
  function ensoLink(iso, crop) { return '<a class="ctr-link" href="' + esc(ensoHref(iso, crop)) + '" data-enso-h="' + esc(iso + '-' + crop) + '">El Niño harvest</a>'; }
  /* Links are absolute ("/?tab=..."): from /countryflows/egypt a relative "?tab=" resolves to the country page, so a middle-click opened the wrong tab.
     On file: previews the relative form stays. */
  function abs(h) { h = String(h == null ? '' : h); return h.charAt(0) === '?' && typeof location !== 'undefined' && location.protocol !== 'file:' ? '/' + h : h; }
  var clean = function (s) { return window.CtrFlowMap && CtrFlowMap.clean ? CtrFlowMap.clean(s) : String(s == null ? '' : s); };
  var placeOf = function (r) { return window.CtrFlowMap && CtrFlowMap.place ? CtrFlowMap.place(r) : clean(r && r.area); };
  var cap = function (s) { s = String(s == null ? '' : s); return s.charAt(0).toUpperCase() + s.slice(1); };
  /* Possessive: a name ending in s takes a bare apostrophe ("United States'", "Netherlands'"). */
  var the = function (name) { return /^(United |Netherlands|Philippines|Bahamas|Gambia|Maldives|Comoros|Seychelles|Solomon|Marshall|Dominican Rep|Central African|Czech Rep)/.test(String(name || '')) ? 'the ' : ''; };
  var poss = function (name) { return /s$/i.test(String(name || '').trim()) ? '\'' : '\'s'; };
  var lowerFirst = function (s) { return /^El Ni/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1); };
  /* First clause of a reason, without bracketed jargon or the start date: "Rain 32% below normal since Oct 2026; ..." gives "Rain 32% below normal". */
  var noParen = function (t) { t = String(t || ''); for (var i = 0; i < 4 && /\([^()]*\)/.test(t); i++) t = t.replace(/\s*\([^()]*\)/g, ''); return t.replace(/[()]/g, ''); };
  var firstClause = function (s) { return noParen(String(s || '').split(/;\s*/)[0]).replace(/\s+since\s+[A-Z][a-z]{2}\s+\d{4}.*$/, '').replace(/[.\s]+$/, ''); };
  var shortCom = function (l) { return String(l || '').toLowerCase().replace(/\s*\([^)]*\)/g, '').trim(); };
  function satHref(iso) { return abs('?tab=global&mode=satellite&sat_q=' + encodeURIComponent('iso:' + iso)); }
  /* Per-region links (2026-12-21). A region id opens that growing area's satellite report on the map: ?tab=map&region=<id>
     (the same form FSSatReport.href gives). A plain click is routed by the data-satgo handler in js/fs-sat-report.js, so the page does not reload.
     The Early warning tab has no country or region filter in its URL, so its link is ?tab=warning with data-ew-open=<row id>, which scrolls to and opens that row. */
  function regionHref(id) { return abs(window.FSSatReport && FSSatReport.href ? FSSatReport.href(id) : '?tab=map&region=' + encodeURIComponent(id)); }
  function regionLink(id, html, cls) {
    return id ? '<a' + (cls ? ' class="' + cls + '"' : '') + ' href="' + esc(regionHref(id)) + '" data-satgo="' + esc(id) + '" title="Open the satellite report for this growing area on the map">' + html + '</a>' : html;
  }
  /* Only regions that are a row of the Early warning table (region.early_warning_row, 56 of the growing regions) have a row to open; any other
     region links to its own region report instead of a row that does not exist. */
  function ewLink(id, cls) {
    if (!id) return '';
    var rg = window.FSCrop && FSCrop.region ? FSCrop.region(id) : null, c = cls ? ' class="' + cls + '"' : '';
    if (rg && rg.early_warning_row) return '<a' + c + ' href="' + esc(abs('?tab=warning&ew=' + encodeURIComponent(id))) + '" data-ew-open="' + esc(id) + '">Early warning</a>';
    return '<a' + c + ' href="' + esc(regionHref(id)) + '" data-satgo="' + esc(id) + '" title="Open the satellite report for this growing area on the map">Region report</a>';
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
    return p.length ? p.join(', ') + ' (' + (t.group ? t.group + ', ' : '') + (/^usda/.test(t.source) ? 'USDA' : t.source === 'wits' ? 'WITS' : 'FAOSTAT') + ' ' + (t.year || '') + ')' : '';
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
      reason: String(noCh(x.reason) || '').replace(/;\s*[^;]*\bharvest\b[^;]*\d{4}\.?\s*$/, '.').replace(/\.\.$/, '.'),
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
    var oth = window.CtrSupply && CtrSupply.other ? CtrSupply.other(c, M) : '', head = /^<div class="ctr-sec"><span class="ctr-sec-h">(.*?)<\/span><\/div>/.exec(oth);
    return (head ? '<details class="ctr-more"><summary>' + head[1] + '</summary><div class="ctr-more-body">' + oth.slice(head[0].length) + '</div></details>' : oth) + (window.CtrFlowMap ? '<details class="ctr-more"><summary>Suppliers and buyers in MT</summary><div class="ctr-more-body">' + CtrFlowMap.diagram(c, M) + '</div></details>' : '')
      + (n ? '<details class="ctr-more" id="ctr-all-trade" ontoggle="window.CtrReport&amp;&amp;CtrReport.fillTrade(this)"><summary>All ' + n + ' traded commodit' + (n === 1 ? 'y' : 'ies') + '</summary><div class="ctr-more-body"></div></details>' : '');
  }
  function fillTrade(el) {
    var b = el && el.open && el.querySelector ? el.querySelector('.ctr-more-body') : null;
    if (!b || b.getAttribute('data-done') || !tradeC || !window.CtrFlowMap) return;
    b.setAttribute('data-done', '1');
    try { b.innerHTML = CtrFlowMap.allTable(tradeC); } catch (e) { console.warn('[FoodShield] trade table failed', e); b.innerHTML = '<p class="ctr-note">The table failed to draw.</p>'; }
  }
  /* ── Crops at home (r9): the country map on the left, one row per flagged crop on the right, the quiet crops in a fold. ──
     A crop is one country_crops row of crop_signals. Its row names its worst growing region, and the level shown is that region's level
     when it is higher than the crop's own, so the row, the map label and the headline agree. One link per row: "Region report". */
  var noCh = function (s) { return window.FSEffect && FSEffect.noChance ? FSEffect.noChance(s) : s; };
  var stripPlace = function (t) { return String(noCh(t) || '').replace(/^[A-Z][^:;]{0,60}:\s+/, ''); };
  function homeCrops(c) {
    var state = /^US-/.test(c.iso || ''), crops = window.FSCrop && typeof FSCrop.country === 'function' ? (FSCrop.country(state ? 'USA' : c.iso) || []) : [];
    /* 2026-12-22: a US state shows its own growing regions, one row each (region.admin1 = the state's name). */
    if (state) crops = crops.reduce(function (out, x) {
      return out.concat((x.regions || []).map(function (id) { return FSCrop.region(id); }).filter(function (r) { return r && r.admin1 === c.name; }).map(function (r) { return Object.assign({}, r, { regions: [r.id] }); }));
    }, []);
    return crops.map(function (x) {
      var regs = (x.regions || []).map(function (id) { return FSCrop.region(id); }).filter(Boolean)
        .sort(function (a, b) { return (RANK[b.level] || 0) - (RANK[a.level] || 0) || (b.share_of_national || 0) - (a.share_of_national || 0); });
      var w = regs[0] || null, cl = String(x.level || 'none').toLowerCase(), useR = w && (RANK[w.level] || 0) >= (RANK[cl] || 0);
      var src = useR ? w : x, lvl = String((useR ? w.level : cl) || 'none').toLowerCase();
      var more = regs.filter(function (r) { return (RANK[r.level] || 0) >= 1; }).length - 1;
      var hm = src.harvest_months || x.harvest_months || (w && w.harvest_months), nh = nextHarvest(hm);
      return { key: x.crop, crop: cap(clean(x.crop_label || x.crop || (w && (w.crop_label || w.crop)) || '')), level: lvl, id: w ? w.id : '',
        place: w ? placeOf(w) + (more > 0 && (RANK[lvl] || 0) >= 1 ? ' +' + more + ' more' : '') : '',
        chance: window.FSEffect && FSEffect.chanceText ? FSEffect.chanceText(regs) : '', why: firstClause(stripPlace(src.reason || x.reason)), one: !!((src.score && src.score.one_signal) || /rests on one signal/i.test(src.reason || '')),
        harvest: nh ? (nh.inMonths === 0 ? 'harvest now (' + monthsLabel(hm) + ')' : 'harvest ' + nh.label) : '', share: w ? w.share_of_national || 0 : 0 };
    }).sort(function (a, b) { return (RANK[b.level] || 0) - (RANK[a.level] || 0) || b.share - a.share; });
  }
  /* Phones (r9: the page must stay under 3,200 px at 390): fewer open rows, the rest in folds. */
  var isNarrow = function () { return typeof window.innerWidth === 'number' && window.innerWidth <= 719; };
  var listWords = function (a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; };
  /* The part of world exports of a crop that comes from this country, in %; 0 where it is not on file. */
  function exportShare(iso, crop) {
    var x = window.FSEffect && FSEffect.all ? FSEffect.all().find(function (y) { return y.iso === iso && y.crop === crop; }) : null;
    return x && x.effect.exports && !/^(beans|peas|chickpeas|lentils|cowpeas)$/.test(crop) ? x.effect.exports.world_pct || 0 : 0;   // pulses: one figure for all of them, so none for a single one
  }
  function cropsAnswer(c, M, rows) {
    var date = esc(_cnDate((window.FSCrop && FSCrop.data && FSCrop.data() || {}).as_of_date || (window.FSCrop && FSCrop.meta && (FSCrop.meta() || {}).generated_at)));
    if (!rows.length) return !M.loaded || !window.FSCrop ? 'Crop signals are loading.' : 'No crop in ' + esc(c.name) + ' is tracked by FoodShield\'s crop signals, so there is no growing region to map.';
    var fl = rows.filter(function (r) { return (RANK[r.level] || 0) >= 1; });
    if (!fl.length) return 'None of the ' + rows.length + ' tracked crops is flagged (' + date + ').';
    /* Within a level the crop the world buys most of here comes first, with its share of world exports. */
    var said = 0, parts = ['alert', 'warning', 'monitor', 'watch'].map(function (l) {
      var n = fl.filter(function (r) { return r.level === l; }).map(function (r) { return { n: r.crop.toLowerCase(), s: exportShare(c.iso, r.key) }; }).sort(function (a, b) { return b.s - a.s; });
      var big = n.filter(function (x) { return x.s >= 5; }).length, keep = n.length > 3 ? Math.min(3, big) : n.length;
      var w = n.slice(0, keep).map(function (x) { return esc(x.n) + (x.s >= 5 ? ' (' + Math.round(x.s) + '%' + (said++ ? '' : ' of world exports') + ')' : ''); });
      if (keep < n.length) w.push(keep ? n.length - keep + ' more' : n.length + ' crops');
      return !n.length ? '' : listWords(w) + ' at ' + cap(lvlWord(l));
    }).filter(Boolean);
    return fl.length + ' of ' + rows.length + ' tracked crop' + (rows.length === 1 ? '' : 's') + ' flagged: ' + parts.join(', ') + ' (' + date + ').' + (window.FSCrop && FSCrop.country && FSCrop.country(c.iso).some(function (x) { var r = fl.find(function (y) { return y.key === x.crop; }); return r && r.level !== x.level; }) ? ' A crop counts at the level of its worst region.' : '');
  }
  function homeRow(r) {
    var link = r.id ? '<a class="ctr-link" href="' + esc(regionHref(r.id)) + '" data-satgo="' + esc(r.id) + '" title="Open the satellite report for this growing region on the map">Region report</a>' : '';
    return '<li class="ch-row"><div class="ch-h">' + lvIcon(r.level) + '<b>' + esc(r.crop) + (r.place ? ', ' + esc(r.place) : '') + '</b><span class="ch-lv is-' + esc(r.level) + '">' + (window.FSWarnMap ? '' : '<i></i>') + esc(cap(lvlWord(r.level))) + '</span></div>'
      + (r.chance ? '<p class="ch-why"><b>' + esc(r.chance) + '</b></p>' : '') + (r.why ? '<p class="ch-why">' + esc(r.why) + (r.one ? ' <span class="cn-tag">one signal</span>' : '') + '</p>' : '')
      + '<p class="ch-m">' + (r.harvest ? '<span>' + esc(cap(r.harvest)) + '</span>' : '') + link + '</p></li>';
  }
  /* USDA rows for sugar and palm oil, fetched once when a country page is first drawn. */
  function loadMore() {
    if (typeof LIVE === 'undefined' || LIVE.psd_more !== undefined || typeof _fetchDataOptional !== 'function') return;
    LIVE.psd_more = null;
    _fetchDataOptional('usda_psd_more').then(function (e) { LIVE.psd_more = e && e.data || null; var s = document.getElementById('country-sel'), x = s && typeof byISO === 'function' ? byISO(s.value) : null; if (LIVE.psd_more && x) fill(x); });
  }
  /* Beet is not shipped, sugar is: where our trade file has no row for the crop, the country's sugar balance says what a loss means. */
  function sugar(c, M, x) {
    if (x.crop !== 'sugar_beet' || (x.effect || {}).exports || typeof LIVE === 'undefined') return '';
    var b = ((LIVE.psd_more || {})[c.iso] || {}).sugar, w = (((M.F && M.F.mb && M.F.mb.data || {}).crops || {}).sugar || {}).balance, mt = function (k) { return FSEffect.mt(k * 1000); };
    if (!b || !(b.consumption_kt > 0)) return '';
    return '<p class="fe-why">' + (b.imports_kt > b.exports_kt ? 'A smaller beet crop means more sugar to buy abroad.' : 'It sells more sugar abroad than it buys.') + '</p>'
      + '<p class="fe-s">It makes ' + mt(b.production_kt) + ' of sugar a year, uses ' + mt(b.consumption_kt) + ' and imports ' + mt(b.imports_kt) + ' (USDA, ' + esc(b.year) + '/' + String(b.year + 1).slice(2) + ').</p>'
      + (w && num(w.stocks_to_use_pct) ? '<p class="fe-s">World sugar stocks cover ' + w.stocks_to_use_pct + '% of a year\'s use' + (num(w.stocks_to_use_5y_avg_pct) ? '; the five-year average is ' + w.stocks_to_use_5y_avg_pct + '%' : '') + ' (USDA' + (w.as_of ? ', ' + esc(_cnDate(w.as_of)) : '') + ').</p>' : '');
  }
  function snapshot(c, M) {
    var rows = homeCrops(c), fl = rows.filter(function (r) { return (RANK[r.level] || 0) >= 1; }), quiet = rows.filter(function (r) { return !((RANK[r.level] || 0) >= 1); });
    /* No tracked crop: the answer line alone; an empty country outline says nothing. */
    if (!rows.length) return '<p class="ctr-lead ch-ans' + (M.loaded && window.FSCrop ? ' ch-none' : '') + '">' + cropsAnswer(c, M, rows) + '</p>';
    var ef = effectRows(c), map = /^US-/.test(c.iso) ? '' : window.CtrFlowMap ? CtrFlowMap.snapshot(c, M, ef.length ? { bare: true } : null) : _cnWait('country outline');
    var capN = isNarrow() ? 3 : 99, extra = fl.slice(capN);
    var side = (fl.length ? '<ul class="ch-list">' + fl.slice(0, capN).map(homeRow).join('') + '</ul>' : '')
      + (extra.length ? '<details class="ctr-more ch-quiet"><summary>' + extra.length + ' more flagged</summary><ul class="ch-list">' + extra.map(homeRow).join('') + '</ul></details>' : '')
      + (quiet.length ? '<details class="ctr-more ch-quiet"' + (fl.length ? '' : ' open') + '><summary>' + quiet.length + ' tracked, no flag</summary><ul class="ch-q">' + quiet.map(function (r) {
        var nm = esc(r.crop) + (r.place ? ', ' + esc(r.place) : '');
        return '<li>' + (r.id ? '<a href="' + esc(regionHref(r.id)) + '" data-satgo="' + esc(r.id) + '">' + nm + '</a>' : nm) + (r.harvest ? '<span>' + esc(cap(r.harvest)) + '</span>' : '') + '</li>';
      }).join('') + '</ul></details>' : '');
    if (ef.length) return homeTable(c, M, rows, ef, quiet, map);
    if (!fl.length && !/^US-/.test(c.iso)) return '<p class="ctr-lead ch-ans">' + cropsAnswer(c, M, rows) + '</p><details class="ctr-more"><summary>The growing regions we follow here</summary><div class="ctr-more-body"><div class="ch-grid"><div class="ch-map">' + map + '</div><div class="ch-side">' + side.replace(/^<details[^>]*><summary>.*?<\/summary>|<\/details>$/g, '') + '</div></div></div></details>';
    return '<p class="ctr-lead ch-ans">' + cropsAnswer(c, M, rows) + '</p><div class="ch-grid">' + (map ? '<div class="ch-map">' + map + '</div>' : '') + (side ? '<div class="ch-side">' + side + '</div>' : '') + '</div>';
  }
  /* Each flagged crop with what it can do to the harvest, when, and who buys it: the row every tab shares (js/fs-effect.js). */
  function effectRows(c) {
    return window.FSEffect && !/^US-/.test(c.iso) ? FSEffect.flagged(function (x) { return x.iso === c.iso; }).sort(function (a, b) { return (RANK[b.level] || 0) - (RANK[a.level] || 0); }) : [];   /* the worst level first; within a level flagged() has ordered them */
  }
  /* 27 Dec 2026 (owner: "relatively cluttered"): one row per flagged crop, what is wrong, which harvest and how much of the crop land, beside a
     small map. The cause, the past harvests and the buyers of each crop are one fold. */
  /* The region that stands for a crop: the same one as in the satellite reports (js/fs-sat-crops.js). */
  function leadOf(x) { return (window.FSSatCrops && FSSatCrops.regs ? FSSatCrops.regs(x)[0] : null) || FSCrop.region(x.driver); }
  function homeTable(c, M, rows, ef, quiet, map) {
    var n = isNarrow() ? 3 : 6, row = function (x) {
      var r = leadOf(x), e = x.effect || {}, h = e.harvest, s = r && window.FSEvidence ? FSEvidence.say(r) : null, k = (x.regions || []).filter(function (id) { var g = FSCrop.region(id); return g && RANK[g.level]; }).length;
      var ch = FSEffect.chanceText ? FSEffect.chanceText((x.regions || []).map(function (id) { return FSCrop.region(id); }).filter(Boolean)) : '';
      var past = ch || (h && h.linked && h.fits !== 'no' && h.mean_pct <= -2 ? 'After past weak seasons the national harvest was ' + Math.round(-h.mean_pct) + '% smaller.' : '');
      var when = (r && r.months_of_effect) || (e.timing || {}).harvest || x.next_harvest || '';
      return '<li class="hr-r"><div class="hr-n">' + lvIcon(x.level) + '<span><b>' + esc(cap(clean(x.crop_label || x.crop))) + '</b>, ' + (r ? regionLink(r.id, esc(placeOf(r))) : '') + (k > 1 ? ' and ' + (k - 1) + ' more' : '') + '<small>' + esc(cap(lvlWord(x.level))) + (k > 1 ? ' at worst' : '') + '</small></span></div>'
        + '<div class="hr-w">' + esc(s && s.head ? s.head.replace(/\.?$/, '.') : '') + (s && s.more ? ' ' + esc(s.more) : '') + (past ? '<small>' + esc(past.replace(/\.?$/, '.')) + '</small>' : '') + '</div>'
        + '<div class="hr-h" data-l="Harvest at risk">' + esc(when || (r && r.next_harvest) || 'No date known') + '</div><div class="hr-a" data-l="Crop land at Early sign or higher">' + (e.flagged_share_pct ? '<b>' + e.flagged_share_pct + '%</b>' + FSEffect.meter(e.flagged_share_pct, null, 100, x.level) : 'Not known') + '</div></li>';
    };
    var date = esc(_cnDate((window.FSCrop && FSCrop.data && FSCrop.data() || {}).as_of_date || ef.map(function (x) { return x.as_of; }).filter(Boolean).sort().pop()));   /* the day the levels were set, as on the map */
    return '<p class="ctr-lead ch-ans">' + ef.length + ' of the ' + Math.max(rows.length, ef.length) + ' crops we follow here ' + (ef.length === 1 ? 'is' : 'are') + ' flagged (' + date + ').</p>'
      + '<div class="hr-g' + (map ? '' : ' is-1') + '"><div><div class="hr-r hr-hd" aria-hidden="true"><span>Crop and place</span><span>What is wrong</span><span>Harvest at risk</span><span>Crop land at Early sign or higher</span></div><ol class="hr">' + ef.slice(0, n).map(row).join('') + '</ol>'
      + (ef.length > n ? '<details class="ctr-more"><summary>' + (ef.length - n) + ' more flagged</summary><ol class="hr">' + ef.slice(n).map(row).join('') + '</ol></details>' : '') + '</div>' + (map ? '<div class="ch-map">' + map + '</div>' : '') + '</div>'
      + '<details class="ctr-more"><summary>Causes, past harvests and buyers of these crops</summary><div class="ctr-more-body">' + FSEffect.list(ef, { brief: true, hideCountry: true, trade: function (x) { return sugar(c, M, x); } }) + FSEffect.key() + '</div></details>'
      + (quiet.length ? '<p class="ctr-note hr-q">No flag: ' + quiet.map(function (r) { return (r.id ? regionLink(r.id, esc(r.crop.toLowerCase())) : esc(r.crop.toLowerCase())); }).join(', ') + '.</p>' : '');
  }
  /* US pages add their USDA figures here. */
  function effects(c, M) {
    return window.CtrUS ? CtrUS.html(c, function () { var s = document.getElementById('country-sel'); if (!s || s.value === c.iso) fill(c); }) : '';
  }

  /* ── Prices (r9): the one-line answer sits in the header's fact row (priceFact); this block is folds only: the WFP change by item when
     there is one, and world prices for what the country trades. Sources go to "How this is built" (priceSource). ── */
  var num = function (v) { return typeof v === 'number' && isFinite(v); };
  function priceWords(v, basis) {
    var r = Math.round(Math.abs(v) * 10) / 10;
    return v === 0 ? 'unchanged on a year ago' + (basis ? ', ' + basis : '') : r + '% ' + (v > 0 ? 'higher' : 'lower') + ' than a year ago' + (basis ? ', ' + basis : '');
  }
  /* 30 Dec 2026: the header lists up to four changes on a year ago as rows (figure, what it measures, month). One wording per measure. */
  var priceRow = function (v, what, d) { var r = Math.round(Math.abs(v) * 10) / 10; return '<li><b>' + (r ? (v > 0 ? '+' : '-') + r + '%' : '0%') + '</b><span>' + esc(what) + (d ? ' <span class="cv-when">' + esc(_cnDate(d)) + '</span>' : '') + '</span></li>'; };
  /* World prices beside the local figure: the one is not the other, and how much reaches a shop is not on file (said in "How this is built"). */
  function worldPrice() {
    var F = (typeof LIVE !== 'undefined' && LIVE.ffpi) || {}, L = F.latest, s = F.series || [], y = L && String(L.month || L.date || '').slice(0, 7), o = y && s.filter(function (q) { return String(q.month || q.date || '').slice(0, 7) === (+y.slice(0, 4) - 1) + y.slice(4); })[0];
    if (!o || !num(o.fpi) || !num(L.fpi)) return '';
    var ch = 100 * (L.fpi / o.fpi - 1);
    return priceRow(ch, 'World market food prices, FAO', y);
  }
  function priceFact(c, M) { var t = localPrice(c, M); return /cv-none/.test(t) ? t : '<ul class="cv-pr">' + t + worldPrice() + '</ul>'; }
  function localPrice(c, M) {
    var fp = (LIVE.fpma_prices || {})[c.iso] || null, wp = M.F && M.F.wp && M.F.wp.data ? (M.F.wp.data[c.iso] || null) : null;
    var mk = window.CtrFlowMap && CtrFlowMap.market ? CtrFlowMap.market(c.iso) : null;
    /* One measure leads everywhere: the yearly food price change that the score and the comparison use. The other one is named once, here. */
    var fi = (c._provenance || {}).fi || {}, real = fp && num(fp.staple_price_real_yoy_pct) ? [fp.staple_price_real_yoy_pct, fp.latest_month] : mk && num(mk.real_change_pct) ? [mk.real_change_pct, mk.as_of] : null;
    if (fi.quality_flag === 'sourced' && num(c.fi)) return priceRow(c.fi, 'Food in shops, not adjusted for inflation', fi.as_of) + (real ? (fp && num(fp.staple_price_yoy_pct) ? priceRow(fp.staple_price_yoy_pct, 'Grain and other staples in local markets', fp.latest_month) + priceRow(real[0], 'The same staples after inflation', real[1]) : priceRow(real[0], 'Grain and other staples in local markets, after inflation', real[1])) : '');
    if (fp && num(fp.staple_price_real_yoy_pct)) return priceRow(fp.staple_price_real_yoy_pct, 'Grain and other staples in local markets, after inflation', fp.latest_month);
    if (mk && num(mk.real_change_pct)) return priceRow(mk.real_change_pct, 'Local market prices after inflation', mk.as_of);
    if (fp && num(fp.staple_price_yoy_pct)) return priceRow(fp.staple_price_yoy_pct, 'Grain and other staples in local markets, in local currency', fp.latest_month);
    if (wp && num(wp.food_inflation_pct)) return priceRow(wp.food_inflation_pct, 'Local market prices in local currency, WFP', wp.month);
    return '<span class="cv-none">No local price series</span>';
  }
  function priceSource(c, M) {
    var fp = (LIVE.fpma_prices || {})[c.iso] || null, wp = M.F && M.F.wp && M.F.wp.data ? (M.F.wp.data[c.iso] || null) : null;
    var worldSrc = ''; try { worldSrc = provText(ctrNowMarkets(c, M)); } catch (e) { worldSrc = ''; }
    return [fp ? 'FAO GIEWS FPMA, median of ' + fp.n_series + ' series in ' + fp.n_markets + ' markets, ' + esc(_cnDate(fp.latest_month)) + ' vs a year earlier (' + _cnSrc('source', fp.source_url) + ')' : '',
      wp ? 'WFP VAM via HDX, median of ' + wp.n_series + ' series in ' + wp.n_markets + ' markets, ' + esc(_cnDate(wp.month)) + ', derived by FoodShield (' + _cnSrc('source', wp.source_url) + ')' : '',
      !fp && !wp ? 'FAO GIEWS FPMA and WFP: no local price series' : ''].filter(Boolean).join('; ') + '. How much of the world price reaches shops here is not known. ' + worldSrc;
  }
  function prices(c, M) {
    if (!M.loaded) return _cnWait('market prices');
    var nm = esc(c.name), F = M.F, wp = F.wp && F.wp.data ? (F.wp.data[c.iso] || null) : null;
    var sg = function (v) { return (v > 0 ? '+' : '') + Number(v).toFixed(1) + '%'; };
    /* Signed-log dot plot: fixed-size marks, uncapped values, one shared symmetric scale. */
    var chart = '';
    var cm = wp && wp.commodity_median_pct ? Object.keys(wp.commodity_median_pct).map(function (k) { return { k: k, v: wp.commodity_median_pct[k] }; }).filter(function (x) { return typeof x.v === 'number' && isFinite(x.v); }) : [];
    if (cm.length === 1) chart = '<p class="ctr-note">' + esc(cm[0].k) + ': ' + sg(cm[0].v) + ' on a year (WFP, as of ' + esc(_cnDate(wp.month)) + ').</p>';
    if (cm.length >= 2) {
      cm.sort(function (a, b) { return Math.abs(b.v) - Math.abs(a.v); });
      var shown = cm.slice(0, 10).sort(function (a, b) { return b.v - a.v; });
      var log = function (v) { return Math.sign(v) * Math.log10(1 + Math.abs(v)); };
      /* The axis spans the data and 0 only, so an all-rise list uses the full width (2026-12-21). */
      var lo = Math.min(0, Math.min.apply(null, shown.map(function (x) { return x.v; }))), hi = Math.max(0, Math.max.apply(null, shown.map(function (x) { return x.v; })));
      if (hi - lo < 10) hi = lo + 10;
      var pos = function (v) { return 5 + 90 * (log(v) - log(lo)) / (log(hi) - log(lo)); }, zero = pos(0);
      /* One row of ticks: keep 0, then drop any tick closer than 8% of the width to one already kept. */
      var ticks = [0];
      [10, -10, 50, -50, 100, 300, -90].forEach(function (v) { if (v >= lo && v <= hi && ticks.every(function (t) { return Math.abs(pos(t) - pos(v)) >= 8; })) ticks.push(v); });
      ticks.sort(function (a, b) { return a - b; });
      chart = '<div class="pz-row pz-axis"><span></span><span class="pz-bar">' + ticks.map(function (v) { return '<span style="left:' + pos(v) + '%">' + (v > 0 ? '+' : '') + v + '%</span>'; }).join('') + '</span><span></span></div>'
        + '<div class="pz-list" role="table" aria-label="' + esc(c.name + ' food price change on a symmetric log scale') + '">'
        + shown.map(function (x) {
          var end = pos(x.v), up = x.v > 0;
          return '<div class="pz-row" role="row"><span class="pz-l" role="cell">' + esc(x.k) + '</span>'
            + '<span class="pz-bar ' + (up ? 'is-up' : 'is-down') + '" role="cell" aria-label="' + sg(x.v) + '"><i class="pz-zero" style="left:' + zero + '%"></i>'
            + '<i class="pz-stem" style="left:' + Math.min(zero, end) + '%;width:' + Math.abs(end - zero) + '%"></i>'
            + '<i class="pz-dot" style="left:' + end + '%"></i></span><span class="pz-v cn-num" role="cell">' + sg(x.v) + '</span></div>';
        }).join('') + '</div>' + (cm.length > 10 ? '<p class="ctr-note">The 10 largest moves of ' + cm.length + ' items.</p>' : '');
    }
    var world = withoutProv(ctrNowMarkets(c, M)).replace(_cnSec('Markets'), '');
    var nmP = the(c.name) + nm + poss(c.name);
    return (chart ? '<details class="ctr-more"><summary>Food price change by item (WFP, ' + esc(_cnDate(wp.month)) + ')</summary><div class="ctr-more-body">' + chart + '</div></details>' : '')
      + '<details class="ctr-more"><summary>World prices for ' + nmP + ' main trade</summary><div class="ctr-more-body">' + world + '</div></details>';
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
  /* One basis for every supplier share on the page: FSTrade's partner share, the one the flow diagram and import bars use.
     Null where the share cannot be stated (coverage gate) or the supplier is not among the traced partners. (r8: El Nino said 90%, the bars 81%.) */
  var supShare = function (c, key, iso) {
    var T = window.FSTrade;
    try {
      var r = T && T.ready(c.iso) && T.chokeOk(c, key).ok ? T.row(c, key, 'import') : null, p = r && r.partners.filter(function (x) { return x.iso === iso; })[0];
      return p ? p.share : null;
    } catch (e) { return null; }
  };
  var isStated = function (c, key) { var T = window.FSTrade; try { return !!(T && T.ready(c.iso) && T.chokeOk(c, key).ok); } catch (e) { return false; } };
  /* FoodShield's own early-warning alerts reach the disturbance feed too; At home already shows the same regions at their current level. */
  var ownAlert = function (d) { return /early warning|crop[ -]signal/i.test(String(d.source || '')) || /#ew-/.test(String(d.url || '')) || /^ew-/.test(String(d.id || '')); };
  function watchItems(c, M) {
    var nm = esc(c.name), nmP = the(c.name) + nm + poss(c.name), items = [];
    var stated = function (key) { return isStated(c, key); };
    (M.flagged || []).forEach(function (f) {
      f.items.forEach(function (i) {
        var m = i.flags.filter(function (g) { return g.type === 'measure'; })[0]; if (!m) return;
        var com = esc(shortCom(i.dep.label)), sh = supShare(c, i.dep.key, f.iso), st = sh != null, src = safeUrl(m.url);
        items.push({ kind: 'measure', pct: st ? 100 * sh : null, rank: 1, impact: sh || 0, type: 'Export measure',
          what: cty(f.iso, f.name) + ': ' + esc(m.measure || 'export measure') + ' on ' + com,
          why: st ? Math.round(sh * 100) + '% of ' + nmP + ' ' + com + ' imports' : 'a reported supplier of ' + nmP + ' ' + com,
          date: m.asOf ? esc(_cnDate(m.asOf)) : 'in force',
          links: DISTURBANCES + (src ? '<a class="ctr-link" href="' + esc(src) + '" target="_blank" rel="noopener noreferrer">Source</a>' : ''),
          lede: cty(f.iso, f.name) + ' restricts ' + com + ' exports' + (m.measure ? ' (' + esc(m.measure) + ')' : '') + '; ' + (st ? 'it supplies ' + Math.round(sh * 100) + '% of ' + nmP + ' ' + com + ' imports.' : 'it is a reported supplier of ' + nmP + ' ' + com + '.') });
      });
    });
    (M.eoSup || []).forEach(function (x) {
      var com = esc(shortCom(x.dep.label)), sh = supShare(c, x.dep.key, x.origin.iso), st = sh != null, ch = Math.round(x.row.change_pct_observed), big = st && sh >= 0.2, who = cty(x.origin.iso, x.origin.name);
      if (ch >= 0) return;   // a larger harvest interrupts nothing
      items.push({ kind: 'enso', pct: ch, rank: big ? 4 : 6, impact: (sh || 0) * Math.abs(ch), type: 'El Niño, modelled',
        what: who + ' ' + com + ': the El Niño model points to a smaller harvest',
        why: st ? Math.round(sh * 100) + '% of ' + nmP + ' ' + com + ' imports' : 'a reported supplier, share not stated',
        date: 'harvest ' + esc(x.row.harvest || 'date unknown'),
        links: ensoLink(x.origin.iso, x.row.crop),
        lede: 'El Niño scenario (modelled, not a forecast): ' + who + poss(x.origin.name) + ' ' + com + ' harvest could be smaller. The model did not pass its test on past winters, so no size is given; ' + (st ? 'it supplies ' + Math.round(sh * 100) + '% of ' + nmP + ' ' + com + ' imports.' : who + ' is a reported supplier of ' + nmP + ' ' + com + ' imports.') });
    });
    (M.eoShown || []).forEach(function (r, k) {
      var cov = M.ex && M.ex.coverage > 0 && k === 0 ? '; modelled crops are ' + (M.ex.coverage * 100).toFixed(1) + '% of its staple use' : '', ch = Math.round(r.change_pct_observed), cr = esc(String(r.crop).replace(/_/g, ' '));
      items.push({ kind: 'enso', pct: ch < 0 ? ch : null, own: true, rank: 6, impact: Math.abs(r.change_pct_observed) / 100, type: 'El Niño, modelled',
        what: cr + ' ' + sgn(ch) + '% in an El Niño this strong', why: 'own crop' + cov + (noLink(c.iso, r.crop) ? '; its own harvest record shows no proven link to weak seasons' : ''),
        date: 'harvest ' + esc(r.harvest || 'date unknown'), links: ensoLink(c.iso, r.crop),
        lede: 'El Niño scenario (modelled, not a forecast): ' + nmP + ' own ' + cr + ' harvest could be ' + Math.abs(ch) + '% ' + (ch < 0 ? 'smaller' : 'larger') + ' in an El Niño this strong.' });
    });
    var regs = window.CtrFlowMap ? CtrFlowMap.regionRows(c) : [];
    regs.filter(function (r) { return RANK[r.level] >= 1; }).forEach(function (r) {
      var id = rowRegion({ satQ: r.id, ewId: r.id }), area = clean(r.area), nh = nextHarvest(r.harvest_months), lvl = cap(lvlWord(r.level)), strong = RANK[r.level] >= 2;
      var crop = cap(clean(r.crop_label || r.crop)), short = firstClause(noCh(r.reason)), full = clean(noCh(r.reason));
      var one = !!((r.score && r.score.one_signal) || /rests on one signal/i.test(r.reason || ''));
      var harv = nh ? (nh.inMonths === 0 ? 'harvest now (' + monthsLabel(r.harvest_months) + ')' : 'harvest ' + nh.label) : '';
      items.push({ kind: 'harvest', own: true, rid: id, rank: strong ? 2 : 4.5, impact: RANK[r.level] * 100 - (nh && nh.inMonths != null ? nh.inMonths : 12) + (one ? 0 : 20), type: 'Harvest',
        what: (id ? regionLink(id, esc(crop)) : esc(crop)) + (area ? ', ' + esc(area) : '') + ': ' + esc(lvl),
        why: esc(short), tag: one, full: esc(full), date: nh ? esc(nh.label) : 'no calendar', links: ewLink(id, 'ctr-link'),
        lede: esc(lvl) + ': ' + (id ? regionLink(id, esc(lowerFirst(crop))) : esc(lowerFirst(crop))) + (area ? ' in ' + esc(area) : '') + (short ? ', ' + esc(lowerFirst(short)) : '') + (harv ? '; ' + esc(harv) + '.' : '.') });
    });
    /* Supplier weather: one row per supplier and crop, in the same row style as the rest (r8). */
    (M.flagged || []).forEach(function (f) {
      f.items.forEach(function (i) {
        var ws = i.flags.filter(function (g) { return g.type === 'weather'; }).sort(function (a, b) { return RANK[b.level] - RANK[a.level]; }), g = ws[0]; if (!g) return;
        var com = shortCom(i.dep.label), sh = supShare(c, i.dep.key, f.iso), who = cty(f.iso, f.name), lvl = cap(lvlWord(g.level)), strong = sh != null && RANK[g.level] >= 2;
        var ewr = (M.ewRows || []).filter(function (r) { return r.id === g.id; })[0], rgn = window.FSCrop && FSCrop.region ? FSCrop.region(g.id) : null, sy = rgn && window.FSEvidence ? FSEvidence.say(rgn) : null, reason = (sy && sy.head) || firstClause(ewr && ewr.why && ewr.why[0]) || 'weather flag' + (g.area ? ' in ' + clean(g.area) : '');
        var share = sh != null ? 'supplies ' + Math.round(sh * 100) + '% of ' + nmP + ' ' + esc(com) + ' imports.' : 'a reported supplier of ' + nmP + ' ' + esc(com) + '.';
        items.push({ kind: 'weather', pct: sh != null ? 100 * sh : null, pair: i.dep.key + '|' + f.iso, rank: strong ? 3 : 5.5, impact: sh || 0, type: 'Supplier weather',
          what: who + ': ' + (g.id ? regionLink(g.id, esc(com)) : esc(com)) + ' at ' + esc(lvl), why: '(' + esc(lowerFirst(reason)) + '); ' + share,
          date: 'as of ' + esc(_cnDate(M.ewAsOf)), links: ewLink(g.id, 'ctr-link'),
          lede: who + ': ' + (g.id ? regionLink(g.id, esc(com)) : esc(com)) + ' at ' + esc(lvl) + ' (' + esc(lowerFirst(reason)) + '); ' + share });
      });
    });
    (M.dist || []).filter(function (d) { return !ownAlert(d); }).forEach(function (d, k) {
      /* GDACS names one country and counts the rest; here the reader's own country comes first. */
      var u = safeUrl(d.url); d = Object.assign({}, d, { title: String(d.title || '').replace(/^(.+?) in .+? \+(\d+) more( countries)?$/, function (m, w, n) { return w + ' in ' + c.name + ' and ' + n + ' other countries'; }) });
      items.push({ kind: 'shock', src: String(d.source || ''), rank: 5, impact: 1 - k / 100, type: 'Shock',
        what: u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(d.title) + '</a>' : esc(d.title),
        why: esc(d.kind) + ', ' + esc(d.source), date: esc(_cnDate(d.date)), links: DISTURBANCES,
        lede: (u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(d.title) + '</a>' : esc(d.title)) + ' (' + esc(d.source) + ', ' + esc(_cnDate(d.date)) + ').' });
    });
    return items.sort(function (a, b) { return a.rank - b.rank || b.impact - a.impact; });
  }
  /* ── Through suppliers and routes (r9): what can hit the country from outside, observed first. ──
     Groups in a fixed order: Supplier (crop flags at suppliers, observed) > Export measure (published) > Route (chokepoints, modelled) >
     Scenario (El Niño, modelled, not a forecast) > Forecast (FoodShield's own modelled weather alerts) > News (third-party reports). One row each: a label, one sentence with its reason, the date right.
     The country's own crops are not repeated here: they are the rows of Crops at home. */
  var cutWords = function (t, n) { t = String(t || '').replace(/\s+/g, ' ').trim(); if (t.length <= n) return t; var k = t.lastIndexOf(' ', n); return t.slice(0, k > n * 0.6 ? k : n).replace(/[\s,;:.-]+$/, '').replace(/\s+(?:and|or|of|the|to|for|in|on|at|a|an|with)$/i, '') + '…'; };
  var MODEL_TAG = function (t) { return ' <span class="cn-tag is-model">' + t + '</span>'; };
  function routeItems(c, skip) {
    if (!window.CtrFlowMap || typeof LIVE === 'undefined' || !LIVE.chokepoint_flows) return [];
    var meta = LIVE.chokepoint_flows._meta || {}, d = meta.live_refreshed_at || meta.generated;
    var groups = CtrFlowMap.routes(c).filter(function (x) { return (skip || []).indexOf(x.commodity) < 0; });
    return groups.map(function (x) {
      return { kind: 'route', pct: x.share, sent: Math.round(x.share) + '% of its ' + esc(x.commodity) + ' imports pass ' + esc(x.name) + (x.noalt ? ', with no practical alternative route.' : '.') + MODEL_TAG('modelled route'),
        date: d ? esc(_cnDate(d)) : '' };
    });
  }
  /* Rows with a number show it as a bar (25 Dec 2026): a share of imports solid, a modelled harvest change dashed. */
  function rowPic(x) {
    var E = window.FSEffect; if (!E || !E.meter || x.pct == null || !(Math.abs(x.pct) >= 1)) return '';
    return '<span class="cw-p"><b>' + (x.pct < 0 ? '-' : '') + Math.round(Math.abs(x.pct)) + '%</b>' + E.meter(Math.abs(x.pct), null, x.pct < 0 ? 50 : 100, x.pct < 0 ? 'mod' : '') + '<small>' + (x.pct < 0 ? 'harvest change' : 'of imports') + '</small></span>';
  }
  function rowHtml(label, x) {
    return '<li class="cw-row"><span class="cw-t">' + label + '</span><span class="cw-b">' + x.sent + (x.links ? ' <span class="cw-l">' + x.links + '</span>' : '') + '</span><span class="cw-d">' + (x.date || '') + '</span>' + rowPic(x) + '</li>';
  }
  function noLink(iso, crop) {
    var k = crop === 'corn' ? 'maize' : crop, x = ((window.FSCrop && FSCrop.country && FSCrop.country(iso)) || []).filter(function (y) { return y.crop === k; })[0], h = x && x.effect && x.effect.harvest;
    return !!h && h.linked === false;
  }
  function newsBlock(c, M) {
    var st = M.news;
    if (st && c.name === 'Sudan') st = st.filter(function (s) { var t = String(s.title || ''); return !/South Sudan/i.test(t) || /Sudan/i.test(t.replace(/South Sudan/ig, '')); });   /* the neighbour's name holds this one's */
    if (st == null) return '<p class="ctr-note">The news feed did not load. That is a delivery failure on our side, not an absence of news.</p>';
    if (!st.length) return '';
    var major = st.filter(function (s) { return s.tier === 'Major' || s.tier === 'Notable'; });
    var li = function (s) {
      var u = safeUrl(s.url), cm = (s.commodities || [])[0], t = esc(cutWords(s.title, 90));
      return '<li class="cw-nw">' + (u ? '<a class="cn-hl" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer nofollow">' + t + '</a>' : '<span class="cn-hl">' + t + '</span>')
        + '<span class="cw-m">' + esc(s.source || 'publisher') + ' · ' + esc(ago(s.last_seen || s.first_seen)) + (cm ? ' · ' + esc(String(cm).replace(/_/g, ' ')) : '') + '</span></li>';
    };
    var ul = function (l) { return '<ul class="cw-news">' + l.slice(0, 3).map(li).join('') + '</ul>'; };
    return '<details class="ctr-more"><summary>' + (major.length ? 'Headlines rated Major or Notable (' + major.length + ')' : 'Recent headlines (' + st.length + ')') + '</summary><div class="ctr-more-body">' + ul(major.length ? major : st) + '</div></details>';
  }
  function newsSource(c, M) {
    var st = M.news;
    return st && !st.length ? 'News: no story in the current pull names ' + esc(c.name) + ' or reaches it through a mapped corridor (publisher RSS' + (M.newsGen ? ', pulled ' + esc(_cnDate(M.newsGen)) : '') + ').' : 'News: publisher RSS' + (M.newsGen ? ', pulled ' + esc(_cnDate(M.newsGen)) : '') + '; events from GDACS and ReliefWeb, dated in each row.';
  }
  /* FoodShield's own weather-forecast alerts (ECMWF EC46 via Open-Meteo) reach the disturbance feed: they are modelled forecasts, not news. */
  var isForecast = function (x) { return /EC46|ECMWF|Open-Meteo/i.test(x.src || x.why || ''); };
  /* "65% of the palm oil and 89% of the sugar" for the three largest flagged flows, each import named once. */
  function supWords(sup, n) {
    var seen = {}, L = [];
    sup.forEach(function (s) { if (seen[s.key]) seen[s.key].need += s.need; else L.push(seen[s.key] = { label: s.label, need: s.need }); });
    return listWords(L.slice(0, n || 3).map(function (s) { return Math.round(s.need) + '% of the ' + esc(String(s.label).toLowerCase()); }));
  }
  /* 26 Dec 2026: the picture of this block. One row per flagged supplier: how much of the import it is, and its crop year from this month on, so
     the reader sees when a poor harvest there would arrive. Readings and past harvests stay in the fold (FSEffect.list). */
  function season(c, ms) {
    /* The most serious level first, then the largest share. A total that only partners reported can be too low: its shares are of the known part. */
    var low = {}; CtrFlows.pick(c).allIm.forEach(function (r) { if (r.low) low[r.key] = 1; });
    var by = function (a, b) { return RANK[b.x.level] - RANK[a.x.level] || b.need - a.need; };
    var now = new Date().getUTCMonth(), L = (ms.big.length ? ms.big : ms.small).slice().sort(by), n = isNarrow() ? 3 : 5, all = ms.big.concat(ms.small), order = [];
    for (var i = 0; i < 12; i++) order.push((now + i) % 12);
    var STG = { p: ['f', 'planting'], g: ['f', 'growing'], f: ['f', 'filling'], h: ['h', 'harvest'], o: ['o', 'not growing'], d: ['o', 'winter rest'], y: ['h', 'harvest'] };
    var rows = L.slice(0, n).map(function (s) {
      var x = s.x, e = x.effect || {}, t = (e.timing || {}).harvest, hm = x.harvest_months || [], rg = FSCrop.region(x.driver), sy = rg && window.FSEvidence ? FSEvidence.say(rg) : null, st = String(rg && rg.season_strip || ''), year = !t || /all year/i.test(t);
      var cells = st.length !== 12 ? '' : order.map(function (m) { var k = STG[year || rg.perennial && hm.indexOf(m + 1) >= 0 ? 'h' : st[m]] || STG.o; return '<i class="is-' + k[0] + '" title="' + MON[m] + ': ' + k[1] + '"></i>'; }).join('');
      var when = year ? 'harvested all year' : /^\S+ - |now/i.test(t) ? t : 'harvest ' + t;
      return '<li class="ts-r"><div class="ts-n">' + lvIcon(x.level) + '<b>' + esc(s.label) + '</b> from ' + cty(x.iso, _nameFromISO(x.iso)) + '<small>' + esc(cap(lvlWord(x.level))) + (sy && sy.head ? '. ' + esc(sy.head) : '') + '</small></div>'
        + '<div class="ts-s">' + FSEffect.meter(s.need, null, 100) + '<span><b>' + Math.round(s.need) + '%</b> of its ' + (low[s.key] ? 'known ' : '') + 'imports</span></div>'
        + '<div class="ts-t"><div class="ts-c" role="img" aria-label="' + esc(cap(when)) + '">' + cells + '</div><small>' + esc(cap(when)) + '</small></div></li>';
    }).join('');
    var tradeYr = CtrFlows.pick(c).allIm.filter(function (r) { return L.some(function (s) { return s.key === r.key; }); }).map(function (r) { return String(r.year); }).filter(function (y, i, a) { return a.indexOf(y) === i; }).sort().join(' and ');
    return '<p class="ctr-lead ch-ans">' + cap(supWords(L)) + ' it imported came from countries where that crop is now flagged' + (L.some(function (s) { return low[s.key]; }) ? ', counted over the imports we can trace' : '') + '.</p>'
      + '<div class="ts"><div class="ts-r ts-h" aria-hidden="true"><span></span><span>Share of its imports, ' + tradeYr + '</span><span class="ts-c">' + order.map(function (m, i) { return '<span>' + (i ? MON[m].charAt(0) : '<b>' + MON[m].charAt(0) + '</b>') + '</span>'; }).join('') + '</span></div><ol>' + rows + '</ol></div>'
      + '<p class="sp-key"><i class="ts-k is-h"></i>harvest<i class="ts-k is-f"></i>growing<i class="ts-k is-o"></i>not growing, or winter rest. The strip starts in ' + MON[now] + '.</p>'
      + '<details class="ctr-more"><summary>Causes and past harvests there' + (all.length > n ? ' (' + all.length + ' supplier crops)' : '') + '</summary><div class="ctr-more-body">'
      + FSEffect.list(all.map(function (s) { return s.x; }), { brief: true, max: 4, src: !FSEffect.flagged(function (x) { return x.iso === c.iso; }).length, note: function (x) { var s = all.find(function (y) { return y.x === x; }); return s ? '<p class="fe-ar"><span><b>' + Math.round(s.need) + '%</b> of its ' + esc(String(s.label).toLowerCase()) + ' imports, ' + FSEffect.mt(s.t) + '</span></p>' : ''; } }) + '</div></details>';
  }
  function stresses(c, M) {
    if (!M.loaded) return _cnWait('crop and supplier stresses');
    var items = watchItems(c, M), seen = {};
    items = items.filter(function (x) { var key = x.kind + ':' + x.what; if (seen[key]) return false; seen[key] = true; return true; });
    items.forEach(function (x) {
      if (x.kind === 'enso') x.sent = String(x.lede).replace(/^El Niño scenario \(modelled, not a forecast\):\s*/, '').replace(/^./, function (m) { return m.toUpperCase(); }) + MODEL_TAG('scenario, not a forecast');
      else if (x.kind === 'shock' && isForecast(x)) x.sent = x.what.replace(/>([^<]*)<\/a>$/, function (m, t) { return '>' + esc(cutWords(t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"'), 90)) + '</a>'; }) + MODEL_TAG('modelled forecast');
      else if (x.kind === 'shock') x.sent = x.what.replace(/>([^<]*)<\/a>$/, function (m, t) { return '>' + esc(cutWords(t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"'), 90)) + '</a>'; }) + ' <span class="cw-w">' + String(x.why).split(/ via |;/)[0] + '</span>';
      else x.sent = x.lede.replace(/\(([^()<>]*)\(([^()<>]*)\)\)/, function (m, p1, p2) { return '(' + p1.trim() + ', ' + p2.trim() + ')'; });
      /* One link per measure row: the published source where there is one. */
      if (x.kind === 'measure' && /target="_blank"/.test(x.links || '')) x.links = x.links.replace(DISTURBANCES, '');
      if (x.kind === 'shock') x.links = '';
      if (x.kind === 'weather') x.date = x.date.replace(/^as of /, '');
      if (x.kind === 'enso') x.date = x.date.replace(/^harvest /, 'Harvest ');
    });
    var of = function (k) { return items.filter(function (x) { return x.kind === k; }); };
    var shocks = of('shock'), fc = shocks.filter(isForecast), news = shocks.filter(function (x) { return !isForecast(x); });
    var nw = 1, groups = [['Supplier', of('weather'), nw + 1], ['Export measure', of('measure'), nw + 1], ['Route', routeItems(c, window.CtrSupply && window.CtrFlows && window.FSTrade && FSTrade.ready(c.iso) ? CtrFlows.pick(c).imports.map(function (r) { return r.key; }) : []), nw], ['Scenario', of('enso'), nw], ['Forecast', fc, nw], ['News', news, nw]];
    var html = '', more = 0, ms = window.FSEffect ? mainSup(c) : { big: [], small: [] }, sup = ms.big.concat(ms.small);
    var said = {}; sup.forEach(function (s) { said[s.key + '|' + s.x.iso] = 1; });
    groups[0][1] = groups[0][1].filter(function (x) { return !said[x.pair]; });   // the effect rows above say the same with more detail
    groups.forEach(function (g) {
      more += Math.max(0, g[1].length - g[2]);
      g[1].slice(0, g[2]).forEach(function (x) { html += rowHtml(g[0], x); });
      if (g[0] === 'Supplier' && !g[1].length && !sup.length) html += '<li class="cw-row is-empty"><span class="cw-t">Supplier</span><span class="cw-b">None of its main suppliers has a crop flagged.</span><span class="cw-d">' + (M.ewAsOf ? esc(_cnDate(M.ewAsOf)) : '') + '</span></li>';
    });
    var known = groups[0][1].length, lead = sup.length ? season(c, ms) : known ? '<p class="ctr-lead ch-ans">' + known + ' reported supplier' + (known === 1 ? ' has' : 's have') + ' that crop flagged.</p>' : '';
    return lead + (html ? '<ul class="cw-list">' + html + '</ul>' : '')
      + (more ? '<p class="ctr-note">' + more + ' further item' + (more === 1 ? ' is' : 's are') + ' not shown: ' + DISTURBANCES + ' <a href="' + esc(abs('?tab=warning')) + '">Early warning</a></p>' : '')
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
  /* The headline and which case fired: 'crop', 'giews', 'choke', 'supplier', 'exporter' or 'drivers'. The quick facts use it to avoid repeating the headline.
     Priority (r8): the country's own crop at Warning or Alert, with the FAO GIEWS external-assistance listing joined when both hold; then the listing alone;
     then a supplier or chokepoint constraint. The chokepoint stays a quick fact. `rid` is the region the headline names, so the lede does not repeat it. */
  /* An exporter's page must not open on a small crop alone: the flagged crop the world buys most of here (20% or more of world exports) is named too. */
  function stakeNote(c, used) {
    if (!window.FSEffect || !FSEffect.flagged) return '';
    var x = FSEffect.flagged(function (y) { return y.iso === c.iso && used.indexOf(y.crop) < 0 && exportShare(c.iso, y.crop) >= 20; }).sort(function (a, b) { return exportShare(c.iso, b.crop) - exportShare(c.iso, a.crop); })[0];
    if (!x) return '';
    var n = cap(clean(x.crop_label || x.crop));
    return ' ' + n + ', ' + Math.round(exportShare(c.iso, x.crop)) + '% of world exports, ' + (/[^su]s$/.test(n) ? 'are' : 'is') + ' at ' + cap(lvlWord(x.level)) + '.';
  }
  function headlineInfo(c, M) {
    var ds = drivers(c), T = window.FSTrade;
    if (!M.loaded) return { kind: 'drivers', text: fallbackHeadline(ds) };
    var giews = typeof LIVE !== 'undefined' && LIVE.giews_crea ? LIVE.giews_crea[c.iso] : null;
    giews = giews && giews.category ? giews : null;
    var listed = giews ? 'FAO lists ' + c.name + ' as needing external food assistance' : '';
    var regs = window.CtrFlowMap ? CtrFlowMap.regionRows(c).filter(function (r) { return RANK[r.level] >= 2; })
      .sort(function (a, b) { return RANK[b.level] - RANK[a.level] || exportShare(c.iso, b.crop) - exportShare(c.iso, a.crop) || (window.FSSatCrops && FSSatCrops.worse ? FSSatCrops.worse(a, b) : 0) || (b.share_of_national || 0) - (a.share_of_national || 0); }) : [];
    if (regs.length) {
      /* Up to two flagged crops, one per crop name; "Rice in Zambezia and maize in Manica and Sofala are at Warning". */
      var seenCrop = {}, top2 = regs.filter(function (r) { var k = _cnKey(r.crop); if (seenCrop[k]) return false; seenCrop[k] = 1; return true; }).slice(0, 2);
      var st = exportShare(c.iso, top2[0].crop), bought = window.CtrScore && CtrScore.buys ? CtrScore.buys(c) : null;
      if (st >= 5 && exportShare(c.iso, (top2[1] || {}).crop) < 5) top2.length = 1;   // one crop the world buys here outweighs a second it does not
      var is = function (n) { return /[^su]s$/.test(n) ? ' are' : ' is'; };
      var verb = function (r) { return is(clean(r.crop_label || r.crop)); };
      var named = function (r) { var ar = placeOf(r); return lowerFirst(cap(clean(r.crop_label || r.crop))) + (ar ? ' in ' + ar : ''); };
      var lv = function (r) { return cap(lvlWord(r.level)); };
      var ar0 = placeOf(top2[0]), one = lowerFirst(cap(clean(top2[0].crop_label || top2[0].crop)));
      var what = top2.length === 1 ? cap(one) + is(one) + ' at ' + lv(top2[0]) + (ar0 ? ' in ' + ar0 : '') : top2[0].level === top2[1].level ? cap(named(top2[0])) + ' and ' + named(top2[1]) + ' are at ' + lv(top2[0])
        : cap(named(top2[0])) + verb(top2[0]) + ' at ' + lv(top2[0]) + (top2[1] ? ' and ' + named(top2[1]) + verb(top2[1]) + ' at ' + lv(top2[1]) : '');
      return { kind: 'crop', rid: top2[0].id, rids: top2.map(function (r) { return r.id; }), text: what + (giews ? '; ' + listed + '.' : '.')
        + (st >= 5 ? ' ' + Math.round(st) + '% of world ' + FSEffect.pname(FSEffect.all().find(function (y) { return y.iso === c.iso && y.crop === top2[0].crop; })) + ' exports come from ' + (/^United /.test(c.name) ? 'the ' : '') + c.name + '.'
          : !giews && bought && bought.ratio >= 0.5 && /^(wheat|barley|corn|maize|rice|sorghum|millet)$/.test(top2[0].crop) ? ' It already ' + bought.text + ', so a smaller harvest adds to that.' : '') + (st >= 5 ? '' : stakeNote(c, top2.map(function (r) { return r.crop; }))) };
    }
    if (giews) return { kind: 'giews', text: listed + ': ' + String(giews.category).replace(/^./, function (x) { return x.toLowerCase(); }) + '.' };
    if (!T || !T.ready(c.iso) || typeof LIVE === 'undefined' || !LIVE.chokepoint_flows) return { kind: 'drivers', text: fallbackHeadline(ds) };
    /* A supplier's share of imports says little where imports are a small part of what a country eats (the United States and Canadian wheat). */
    var own = window.CtrScore && CtrScore.buys ? CtrScore.buys(c) : null;
    if (own && own.ratio <= 0.2) return { kind: 'imports', text: 'It ' + own.text + '.' + stakeNote(c, []) };
    var cp = window.CtrFlowMap ? CtrFlowMap.routes(c).find(function (x) { return x.staple && x.share >= 50; }) : null;
    if (cp) return { kind: 'choke', text: Math.round(cp.share) + '% of its ' + cp.commodity + ' imports pass ' + cp.name + (cp.noalt ? ', with no practical alternative route.' : '.') };
    var staples = window.CtrFlowMap ? CtrFlowMap.staples : ['wheat', 'maize', 'rice', 'sorghum', 'millet', 'barley', 'soybeans'];
    var row = T.rows(c, 'import').find(function (r) { return staples.indexOf(r.key) >= 0 && r.canState && r.partners[0] && r.partners[0].share >= 0.5; });
    if (row) return { kind: 'supplier', text: T.pct(row.partners[0].share) + ' of the ' + row.label.toLowerCase() + ' it imports comes from ' + (/^(United |Netherlands|Philippines)/.test(row.partners[0].name) ? 'the ' : '') + row.partners[0].name + (row.partners[0].kind === 'modelled' ? ' (modelled).' : '.') };
    /* A US state's score is 70% its food insecurity rate (Feeding America), so the parts below it are not the reason. */
    if (/^US-/.test(c.iso || '') && typeof c._usMmgFI === 'number') return { kind: 'state', text: c._usMmgFI + '% of its people are food insecure, which sets most of its risk score.' };
    if (own && own.ratio >= 0.5) return { kind: 'imports', text: 'It ' + own.text + '.' };
    if (c.net > 0 && ds[0]) return { kind: 'exporter', text: 'Net food exporter. The score comes mostly from ' + ds[0].label.toLowerCase() + '.' + stakeNote(c, []) };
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
      var cp = CtrFlowMap.routes(c)[0];
      if (cp) out.push('Chokepoint: ' + esc(cp.name) + (cp.names.length > 1 ? ' carry ' : ' carries ') + Math.round(cp.share) + '% of ' + esc(cp.commodity) + ' imports');
    }
    if (M.loaded) {
      var n = (M.flagged || []).length;
      var txt = n ? n + ' supplier origin' + (n === 1 ? ' carries' : 's carry') + ' an early-warning flag' : 'None of its main suppliers has a crop flagged';
      /* The worst weather flag among them opens its growing area's satellite report on the map. */
      var wf = null;
      (M.flagged || []).forEach(function (f) { f.items.forEach(function (i) { i.flags.forEach(function (g) { if (g.type === 'weather' && g.id && (!wf || RANK[g.level] > RANK[wf.level])) wf = g; }); }); });
      out.push(wf ? regionLink(wf.id, txt) : txt);
    }
    return out.slice(0, 3);
  }
  /* The old quick-facts list (#ctr-facts) is no longer on the page (r9: its facts moved to the fact row, the flow diagram and the Route rows);
     facts() stays for the side panel and the tests, and fill() writes it only where the element exists. */
  var MONF = { January: 'Jan', February: 'Feb', March: 'Mar', April: 'Apr', May: 'May', June: 'Jun', July: 'Jul', August: 'Aug', September: 'Sep', October: 'Oct', November: 'Nov', December: 'Dec' };
  var shortPeriod = function (p) { return String(p || '').replace(/ \((?:Current|(?:\d\w\w )?Projection)\)$/i, '').replace(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/g, function (m) { return MONF[m]; }); };
  /* ── Header (r9): the verdict sentence under the country name, then a row of four facts. ── */
  function verdict(c, d1, d2) {
    return '<p class="cv-verdict" id="ctr-headline">' + esc(fallbackHeadline([d1, d2].filter(Boolean))) + '</p>';
  }
  var lvIcon = function (l) { return window.FSWarnMap ? FSWarnMap.icon(l, 15) : ''; };
  /* One sentence for the trade block: how much of an import comes from a country with that crop flagged. */
  /* Flagged suppliers of an import that matters. Egypt buys 1,447 MT of sorghum a year against 13 million MT of wheat: all of it from a flagged
     country, and no news. An import under 1% of the largest one goes last and never leads. */
  function mainSup(c) {
    var sup = FSEffect.suppliers(c.iso), all = window.CtrFlows ? CtrFlows.pick(c).allIm : [], min = all.length ? 0.01 * all[0].t : 0;
    var big = function (s) { return s.t / (s.need / 100) >= min; };
    /* one crop's suppliers stay together, the largest import first */
    var sum = function (k) { return sup.reduce(function (t, s) { return t + (s.key === k ? s.t : 0); }, 0); };
    sup.sort(function (a, b) { return sum(b.key) - sum(a.key) || b.t - a.t; });
    return { big: sup.filter(big), small: sup.filter(function (s) { return !big(s); }) };
  }
  function supFact(c, M) {
    var sup = mainSup(c).big.sort(function (a, b) { return RANK[b.x.level] - RANK[a.x.level]; });   /* the most serious level is named */
    if (sup.length) {
      var k = sup[0], same = sup.filter(function (s) { return s.key === k.key && s.x.level === k.x.level; }), n = Math.round(same.reduce(function (t, s) { return t + s.need; }, 0)), nm = esc(String(k.label).toLowerCase()), one = same.length === 1;
      return '<a href="#ctr-s-stress">' + lvIcon(k.x.level) + (n >= 99 ? 'All its imported ' : n + '% of its ' + (CtrFlows.pick(c).allIm.some(function (r) { return r.low && r.key === k.key; }) ? 'known ' : '') + 'imported ') + nm + ' comes from ' + (one ? 'a country' : 'countries') + ' with that crop at ' + esc(cap(lvlWord(k.x.level))) + '</a>';
    }
    /* Shares cannot be stated (partner reports only): name the flagged supplier without one. */
    var f = (M && M.flagged || []).map(function (x) { return { n: x.name, i: x.items.filter(function (i) { return i.flags.some(function (g) { return g.type === 'weather'; }); }) }; }).filter(function (x) { return x.i.length; })[0];
    if (f) return '<a href="#ctr-s-stress">' + lvIcon(f.i.reduce(function (a, i) { return a.concat(i.flags); }, []).map(function (g) { return g.level; }).sort(function (a, b) { return (RANK[b] || 0) - (RANK[a] || 0); })[0]) + esc(f.n) + ', a reported supplier of ' + esc(listWords(f.i.slice(0, 2).map(function (i) { return shortCom(i.dep.label).toLowerCase(); }))) + ', has a flagged region</a>';
    return 'No main supplier has the crop it sells here flagged.';
  }
  /* Hunger and conflict, as [name, html] rows: the country page and the map's side panel say the same. */
  function people(c) {
    var a = typeof calibrationAnchors === 'function' ? calibrationAnchors(c) : {};
    /* A count whose months are over stays, called the last full count; the analysis that runs now stands before it, with the part of the people it covers. */
    var L0 = typeof LIVE !== 'undefined' && LIVE ? LIVE : {}, IP = (L0.ipc || {})[c.iso] || {}, pn = IP.partial_analysis, mil = function (n) { return n >= 1e6 ? (n / 1e6).toFixed(1) + ' million' : Math.round(n).toLocaleString('en-GB'); }, whn = function (t) { return ' <span class="cv-when">' + esc(t) + '</span>'; };
    var full = a && typeof a.ipc_phase3plus_pct === 'number' ? Math.round(a.ipc_phase3plus_pct * 10) / 10 + '% of people ' + esc(a.ipc_part_text || (IP.analysis_coverage_ratio >= 0.9 ? '' : 'analysed')) + ' are in crisis or worse' : '';
    if (IP.period_ended) full = full.replace(' are in', ' were in');
    var ipc = !full ? '' : ['Hunger', (pn && pn.phase3plus_count ? mil(pn.phase3plus_count) + ' people are expected in crisis or worse' + (pn.phase5_count ? ', <b>' + mil(pn.phase5_count) + ' of them in famine conditions</b>' : '') + '. That covers only ' + Math.round(100 * pn.analysis_coverage_ratio) + '% of the population.' + whn('IPC, ' + shortPeriod(pn.period)) + '<br>Last count of the whole country: ' : '') + full.replace(/  +/g, ' ') + whn('IPC Phase 3+' + (a.ipc_period ? ', ' + shortPeriod(a.ipc_period) : ''))];
    var war = (L0.hapi_conflict || {})[c.iso], cf = war && war.fatalities_90d >= 25 ? ['Conflict', Math.round(war.fatalities_90d).toLocaleString('en-GB') + ' people killed in fighting' + (war.usual_fatalities_90d != null ? ', usually ' + Math.round(war.usual_fatalities_90d).toLocaleString('en-GB') : '') + whn('ACLED, ' + (typeof _cnDate === 'function' ? _cnDate(war.window_start) + ' to ' + _cnDate(war.window_end) : war.window_start + ' to ' + war.window_end))] : '';
    return [ipc, cf].filter(Boolean);
  }
  function factRow(c) {
    /* the band word follows the score shown beside it (fdrs_displayed), never the live recomputation (2026-12-21 review) */
    var band = typeof riskLabel === 'function' ? riskLabel(typeof c.fdrs_displayed === 'number' ? c.fdrs_displayed : c.fdrs) : '';
    var G = typeof LIVE !== 'undefined' && LIVE.giews_crea ? LIVE.giews_crea : null, g = G ? G[c.iso] : null;
    var anyP = G ? (Object.keys(G).map(function (k) { return G[k] && G[k].list_period; }).filter(Boolean)[0] || '') : '';
    var gu = g && g.brief_url ? safeUrl(g.brief_url) : '';
    var giews = !G ? '<span class="cv-none">List not loaded</span>'
      : g && g.category ? (gu ? '<a href="' + esc(gu) + '" target="_blank" rel="noopener noreferrer" title="' + esc(g.category + ((g.main_reasons || []).length ? ': ' + g.main_reasons.join(', ') : '')) + '">Needs external food assistance</a>' : 'Needs external food assistance') + ', ' + esc(shortPeriod(g.list_period || anyP))
      : 'Not on the FAO list of countries that need it' + (anyP ? ', ' + esc(shortPeriod(anyP)) : '');
    var state = /^US-/.test(c.iso || '');   /* a US state has no FAO list or price series */
    var cell = function (k, v, id) { return state ? '' : '<div class="cv-f is-2"><dt>' + k + '</dt><dd' + (id ? ' id="' + id + '"' : '') + '>' + v + '</dd></div>'; };
    var S = window.CtrScore, shown = typeof c.fdrs_displayed === 'number' ? c.fdrs_displayed : c.fdrs, drv = S ? S.drivers(c) : '';
    var ppl = people(c).map(function (r) { return cell(r[0], r[1]); }).join('');
    /* 25 Dec 2026: "how bad" is a place among all countries, not a number alone. Crops at home and suppliers moved to the two blocks below. */
    var score = '<div class="cv-score"><span class="cv-k">Risk score</span><span><a class="cv-mod" href="#ctr-s-score" title="' + esc('Risk score, modelled by FoodShield: how it is built' + (drv ? '. Largest parts: ' + drv + ' points' : '')) + '">' + esc(shown) + '/100 ' + esc(band) + '</a>' + (S && S.standing && S.standing(c) ? ', ' + esc(S.standing(c)) : '') + '</span></div>';
    return '<dl class="cv-row">' + ppl + cell('Food aid', giews) + cell('Food prices<small>against a year ago</small>', '<span class="cv-none">Loading</span>', 'ctr-fact-price') + '</dl>' + score;
  }
  /* How many countries stand at each score, 0-100; the tall line is this country, the thin one the middle country. */
  function rug(c, shown) {
    var S = window.CtrScore, P = S && S.pool ? S.pool(c).map(function (x) { return { iso: x.iso, v: typeof x.fdrs_displayed === 'number' ? x.fdrs_displayed : x.fdrs }; }).filter(function (x) { return num(x.v) && x.iso !== c.iso; }) : [];
    if (P.length < 20 || !num(shown)) return '';
    var med = Math.round(S.median(P.map(function (x) { return x.v; }).concat(shown))), us = /^US-/.test(c.iso || ''), nearMed = Math.abs(med - shown) < 3, them = us ? 'states' : 'countries', H = {};
    P.forEach(function (x) { var v = Math.round(x.v); H[v] = (H[v] || 0) + 1; });
    var top = Math.max.apply(null, Object.keys(H).map(function (v) { return H[v]; }));
    return '<div class="cv-rug" role="img" aria-label="' + esc(c.name + ' at ' + shown + ' on a scale of 0 to 100, among ' + P.length + ' other ' + them + '; the middle one is at ' + med) + '">' + Object.keys(H).map(function (v) { return '<i style="left:' + v + '%;height:' + (36 * H[v] / top).toFixed(1) + 'px"></i>'; }).join('')
      + (nearMed ? '' : '<u style="left:' + med + '%"></u>') + '<b style="left:' + shown + '%"></b></div><div class="cv-rl" aria-hidden="true"><span>0</span><span>' + them + ' at each score; middle one ' + med + '</span><span>100</span></div>';
  }
  /* ── "How this is built": every observed / modelled source line of the page, in one list. ── */
  function sources(c, M) {
    var li = [], add = function (k, t) { if (t) li.push('<li><b>' + k + '</b> ' + t + '</li>'); };
    var t = typeof sourceManifestSummary === 'function' && (sourceManifestSummary() || {}).loaded_at, comp = c._completeness;
    add('Risk score (modelled):', 'FoodShield FDRS, as of ' + esc(t ? _cnDate(t) : 'the source dates below') + '. Trade constraints use FAOSTAT / USDA PSD; chokepoint routes are modelled from geography.'
      + (comp && comp.real < comp.total ? ' ' + comp.real + ' of ' + comp.total + ' components sourced; missing: ' + esc((comp.missing || []).join(', ')) + '.' : ''));
    if (!M.loaded) return '<ul class="cv-src">' + li.join('') + '</ul>';
    var cropAsOf = (window.CtrFlowMap ? CtrFlowMap.regionRows(c) : []).map(function (r) { return r.as_of; }).filter(Boolean).sort().pop();
    add('Crops at home:', 'Observed: FoodShield crop signals (NOAA vegetation, CHIRPS rain, ERA5 weather)' + (cropAsOf ? ', levels of ' + esc(_cnDate((window.FSCrop && FSCrop.data && FSCrop.data() || {}).as_of_date || cropAsOf)) + ', latest satellite week to ' + esc(_cnDate(cropAsOf)) : '') + '. Each mark on the map is the centre of a growing region about 2 degrees wide; outline Natural Earth 1:50m.');
    add('Suppliers and routes:', 'Observed: supplier early-warning rules as of ' + esc(_cnDate(M.ewAsOf)) + '; export measures and GDACS / ReliefWeb events dated in each row. Modelled: chokepoint routes from geography; FoodShield El Niño harvest scenarios at ONI +2.5, as of '
      + esc(_cnDate(M.eo && M.eo.as_of || M.F && M.F.ee && M.F.ee.meta && M.F.ee.meta.generated_at)) + '. Scenarios are not forecasts.');
    add('Imports and exports (observed):', window.CtrFlowMap && CtrFlowMap.flowSource ? esc(CtrFlowMap.flowSource(c)) : '');
    add('Prices (observed):', priceSource(c, M));
    add('', newsSource(c, M));
    return '<ul class="cv-src">' + li.join('') + '</ul>';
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
      if (!/^(SCRIPT|STYLE)$/.test(node.parentNode.nodeName)) node.nodeValue = node.nodeValue.replace(/[\u2013\u2014]/g, '-').replace(/\s*\((?:[^)]*MIRCA\d*[^)]*|(?:main|second|further)\b[^)]*province)\)/g, '');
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
    loadMore();
    var M = ctrNowModel(c);
    var h = document.getElementById('ctr-headline');
    var info = null;
    if (h) { try { info = headlineInfo(c, M); h.textContent = info.text; } catch (e) { console.warn('[FoodShield] country headline failed', e); } }
    var fl = document.getElementById('ctr-facts');
    if (fl) { try { fl.innerHTML = facts(c, M, info && info.kind).map(function (x) { return '<li>' + x + '</li>'; }).join(''); } catch (e) { fl.innerHTML = ''; console.warn('[FoodShield] country facts failed', e); } }
    var fp = document.getElementById('ctr-fact-price');
    if (fp && M.loaded) { try { fp.innerHTML = priceFact(c, M); } catch (e) { fp.textContent = 'Unavailable'; console.warn('[FoodShield] price fact failed', e); } }
    var S = window.CtrScore;
    [['ctr-now-snapshot', snapshot, 'Crops at home'], ['ctr-now-supply', function (x, m) { return window.CtrSupply ? CtrSupply.spread(x, m) : ''; }, 'Where its food comes from'], ['ctr-now-effect', effects, 'What the flags could do to the harvest'], ['ctr-now-stress', stresses, 'Through suppliers and routes'], ['ctr-now-flows', flows, 'Imports and exports'],
      ['ctr-now-score', function (x) { return S ? rug(x, typeof x.fdrs_displayed === 'number' ? x.fdrs_displayed : x.fdrs) + S.section(x) : ''; }, 'Risk score'], ['ctr-now-data', function (x) { return window.CtrSupply ? CtrSupply.peers(x) : ''; }, 'Against other countries'],
      ['ctr-now-prices', prices, 'Prices'], ['ctr-now-sources', sources, 'Sources']]
      .forEach(function (s) { var el = document.getElementById(s[0]); if (el) el.innerHTML = safe(s[1], s[2], c, M); });
    plainText();
  }
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('#tab-country a[href^="#ctr-s-"]') : null, d = a && document.getElementById(a.getAttribute('href').slice(1)); if (!d) return;
    var f = d.matches('details') ? d : d.querySelector(':scope > details'); if (f) f.open = true;
  });
  window.CtrReport = { supFact: supFact, fillTrade: fillTrade, abs: abs, clean: clean, fill: fill, verdict: verdict, factRow: factRow, people: people, priceFact: priceFact, sources: sources, homeCrops: homeCrops, headline: headline, headlineInfo: headlineInfo, watchItems: watchItems, regionHref: regionHref, facts: facts, stresses: stresses, cropRows: cropRows, nextHarvest: nextHarvest, leadOf: leadOf };
})();
