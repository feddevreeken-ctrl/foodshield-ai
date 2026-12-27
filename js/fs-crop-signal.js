/* FoodShield - shared crop-signal API (2026-12-15). Reads data/crop_signals.json (scripts/build_crop_signals.py).
   No framework. window.FSCrop:
     load()            Promise of the data block (cached; a failed load can be retried)
     country(iso)      [{crop, level, regions, reason, next_harvest, trade, links, ...}] or []
     crop(name)        {level_counts, region_count, top, price, regions:[region rows]} or null ("maize", "wheat", "palm_oil" ...)
     region(id)        region row or null
     chip(row)         HTML level chip with an observed / modelled marker
     line(row)         one-line plain-text "struggle" sentence with its as-of date
     card(row)         compact HTML card with links
     links(iso, crop, opts)  every link for a pair: [{kind,label,href,html}] (satellite, country, ew, commodity, elnino)
     linksHtml(iso, crop, opts)  the same as one HTML string;  cropLink(crop, label)  crop name linked to its Commodities page
     commodityKey(crop) / cropOf(commodityKey)  the one crop-name <-> Commodities-key mapping
   meta() / stale()  the file's _meta, and whether to show a stale-data banner
   colour / word     the level palette and labels: the single source for every level colour on the site
   Works on a region row or a country_crops row. Call after load() resolves. */
(function () {
  'use strict';
  var S = { data: null, p: null, err: null, byId: {} };
  /* The one level palette for the site (EW table, satellite popups, cards). Alert-warning-watch is a one-hue ordinal
     ramp checked with the dataviz validator (--ordinal, dark surface #0f0f12: monotone L, step gaps, 35 deg hue spread);
     none and no data are neutral greys and always carry their word. */
  var COLOUR = { alert: '#d0402f', warning: '#e8703a', monitor: '#eb9540', watch: '#e8c25a', none: '#8a887e', no_data: '#6b6b6b' };
  var WORD = { alert: 'Alert', warning: 'Warning', monitor: 'Raised risk', watch: 'Early sign', none: 'No flag', no_data: 'No data' };
  /* 2026-12-26: three states of the file are no level at all: nothing in the field, harvested, or resting for winter. load() keeps the state
     beside the row and reads its level as "no flag", so every view compares real levels only. */
  var STATE = { not_in_season: 'Not in season', season_result: 'Season over', winter_rest: 'Winter rest' };
  function settle(r) { if (STATE[r.level]) { r.state = r.level; r.level = 'none'; } }
  /* "Season over, ended at Alert" / "Not in season" / "No flag" */
  function stateText(r) { return !r ? '' : r.state ? STATE[r.state] + (r.state === 'season_result' && r.result && r.result !== 'none' ? ', ended at ' + WORD[r.result] : '') : WORD[r.level] || WORD.no_data; }
  /* 2026-12-16: CSS reads the same palette (--lv-alert ... in index.html); this keeps the two from drifting. */
  try { Object.keys(COLOUR).forEach(function (k) { document.documentElement.style.setProperty('--lv-' + k, COLOUR[k]); }); } catch (e) {}
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var fmtDate = function (s) {
    if (!s) return 'n/a';
    s = String(s);
    var d = new Date((s.length === 7 ? s + '-01' : s.slice(0, 10)) + 'T00:00:00Z');
    if (isNaN(d)) return s;
    return d.toLocaleDateString('en-GB', s.length === 7 ? { month: 'short', year: 'numeric', timeZone: 'UTC' } : { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  };

  /* Words for the reader (2026-12-24): a beet or potato has no grain to fill, and "0.346 m3/m3 ... (normal 0.488)" says nothing to a
     buyer. Only the text changes here; stages, numbers and levels stay as the pipeline wrote them. */
  var FILL = { sugar_beet: 'root filling', cassava: 'root filling', yams: 'tuber filling', sweet_potatoes: 'root filling', potatoes: 'tuber filling', soybeans: 'pod filling', groundnuts: 'pod filling',
    beans: 'pod filling', peas: 'pod filling', chickpeas: 'pod filling', lentils: 'pod filling', cowpeas: 'pod filling', cotton: 'boll filling', sunflower: 'seed filling', rapeseed: 'seed filling' };
  var ROOTS = { sugar_beet: 1, cassava: 1, yams: 1, sweet_potatoes: 1, potatoes: 1 };
  function plainText(s, crop) {
    s = s.replace(/([Rr]oot-zone soil) (dry|wet) \(([\d.]+) m3\/m3 at 0-100 cm, \d{4}-\d{2}-\d{2} to (\d{4}-\d{2}-\d{2}) \(normal ([\d.]+)\)\)/g, function (m, a, w, v, to, n) {
      var p = Math.round(100 * (v / n - 1)); return isFinite(p) && p && (p < 0) === (w === 'dry') ? a + ' ' + Math.abs(p) + '% ' + (p < 0 ? 'drier' : 'wetter') + ' than normal (week to ' + fmtDate(to) + ')' : m; });
    if (FILL[crop]) s = s.replace(/grain fill(?!ing)/g, FILL[crop]);
    return ROOTS[crop] ? s.replace(/\bflowering\b/g, 'mid-season') : s;
  }
  function plain(o, crop) {
    ['reason', 'cause'].forEach(function (k) { if (typeof o[k] === 'string') o[k] = plainText(o[k], crop); });
    [o.driver, o.effect && o.effect.record].forEach(function (x) { ['stage_label', 'say'].forEach(function (k) { if (x && x[k]) x[k] = plainText(x[k], crop); }); });
    var t = o.effect && o.effect.timing; if (t && t.stage) t.stage = plainText(t.stage, crop);
  }
  function load() {
    if (S.data) return Promise.resolve(S.data);
    if (S.p) return S.p;
    S.p = fetch('data/crop_signals.json').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (j) {
      var d = j && j.data;
      if (!d || !Array.isArray(d.regions) || !d.country_crops || typeof d.country_crops !== 'object' || !d.crops || typeof d.crops !== 'object') throw new Error('crop_signals.json malformed');
      d._meta = j._meta || {}; S.data = d; S.byId = {};
      var nameOf = function (iso) { var c = typeof byISO === 'function' ? byISO(iso) : null; return c && c.name; };   /* one name per country on every page */
      d.regions.forEach(function (r) { settle(r); r.country = nameOf(r.iso) || r.country; S.byId[r.id] = r; });
      Object.keys(d.country_crops).forEach(function (iso) { d.country_crops[iso].forEach(settle); });
      /* wording never costs the reader the data */
      try { d.regions.forEach(function (r) { plain(r, r.crop); }); Object.keys(d.country_crops).forEach(function (iso) { d.country_crops[iso].forEach(function (x) { plain(x, x.crop); }); }); } catch (e) { console.warn('[FoodShield] crop wording failed', e); }
      return d;
    }).catch(function (e) { S.err = String(e.message || e); S.p = null; throw e; });
    return S.p;
  }
  /* What was read but set no level (region.noted, scripts/_crop_notes.py): the first n, plain sentences. */
  function notedHtml(r, n) {
    var L = (r && r.noted || []).slice(0, n || 9); if (!L.length) return '';
    return '<div class="fsc-noted"><b>Also noted</b>' + L.map(function (x) { return '<p>' + esc(x.text) + '</p>'; }).join('') + '</div>';
  }
  /* The European Commission's own verdict on a country's crops (data.outside, JRC ASAP), beside ours. */
  function outsideHtml(iso) {
    var o = S.data && S.data.outside && S.data.outside[iso]; if (!o) return '';
    return '<div class="fsc-noted"><b>EU crop monitor: ' + esc(o.label) + '</b>' + (o.text ? '<p>' + esc(o.text) + '</p>' : '') + '<p>' + (o.gap ? 'That is more serious than our own level (' + esc(WORD[o.our_level] || 'none') + ').' : 'Our highest level in this country is ' + esc(WORD[o.our_level] || 'No flag') + ', now or at the last harvest.') + ' <a href="' + esc(o.url) + '" target="_blank" rel="noopener">JRC ASAP</a>, judged ' + esc(fmtDate(o.date)) + '.</p></div>';
  }
  function country(iso) { return (S.data && S.data.country_crops[String(iso || '').toUpperCase()]) || []; }
  function crop(name) {
    if (!S.data) return null;
    var k = String(name || '').toLowerCase().replace(/ /g, '_'); if (k === 'corn') k = 'maize';
    var c = S.data.crops[k]; if (!c) return null;
    return Object.assign({}, c, { key: k, regions: S.data.regions.filter(function (r) { return r.crop === k; }) });
  }
  function region(id) { return S.byId[id] || null; }
  function meta() { return (S.data && S.data._meta) || null; }
  /* true when the cron kept an old file, dropped an input, or the file is over 2 days old: show a banner */
  function stale() {
    var m = meta(); if (!m) return true;
    if (m.kept_last_good || m.status === 'partial') return true;
    var t = Date.parse(m.generated_at); return isNaN(t) || (Date.now() - t) > 2 * 864e5;
  }
  var lvOf = function (row) { var lv = row && row.level; return COLOUR[lv] ? lv : 'no_data'; };

  /* basis of what drives the row: observed when an observed family scored, else modelled/published when only those speak */
  function basisOf(row) {
    var lead = row && row.driver && row.regions ? region(row.driver) : row;
    if (lead && lead.level_by_nino) return 'observed';   /* a level through El Niño rests on NOAA's measured ocean index and official past yields */
    var r = row && row.signals ? row : (row && S.byId[row.driver || (row.regions || [])[0]]);
    if (!r || lvOf(row) === 'no_data') return 'none';
    var fams = (r.score && r.score.families) || [];
    if (fams.length) return 'observed';
    var en = r.signals.enso;
    if (en && en.change_pct != null && en.change_pct <= -5) return en.basis;
    return 'observed';
  }
  function chip(row) {
    if (!row) return '';
    var lv = lvOf(row), b = basisOf(row);
    var mark = b === 'none' ? 'no reading' : b === 'observed' ? 'observed' : b === 'published' ? 'published, not scored' : 'modelled, not scored';
    return '<span class="fscrop-chip is-' + esc(lv) + '" style="display:inline-flex;align-items:center;gap:5px;padding:1px 7px;border-radius:3px;font-size:12px;line-height:1.5;background:' + COLOUR[lv] + '22;border:1px solid ' + COLOUR[lv] + ';color:inherit" title="' + esc(stateText(row) + ' (' + mark + ')') + '">' +
      '<i style="width:7px;height:7px;border-radius:50%;background:' + COLOUR[lv] + ';display:inline-block"></i>' + esc(row.state ? STATE[row.state] : WORD[lv]) +
      '<span style="opacity:.7;font-size:11px">' + (b === 'none' ? '' : b === 'observed' ? 'obs' : b === 'published' ? 'pub' : 'mod') + '</span></span>';
  }
  function line(row) {
    if (!row) return '';
    var who = row.area ? (row.crop_label + ', ' + row.area) : (row.crop_label || row.crop);
    return who + ': ' + (row.reason || 'no reading') + ' (as of ' + fmtDate(row.as_of) + ')';
  }
  /* ---- crop name -> Commodities page key: the ONE mapping every surface uses (2026-12-16) ----
     Crop-monitor names (crop_signals.json, the Early warning rows, the El Niño model) -> COMMODITY_META dataKey.
     Crops with no commodity page (cotton) map to nothing and stay plain text, never a guessed page. */
  var TO_COMMODITY = { maize: 'maize', corn: 'maize', wheat: 'wheat', rice: 'rice', soybeans: 'soybeans', soybean: 'soybeans', soy: 'soybeans',
    palm_oil: 'palmoil', palmoil: 'palmoil', sugarcane: 'sugar', sugar_cane: 'sugar', sugar: 'sugar', cocoa: 'cocoa', coffee: 'coffee',
    groundnuts: 'groundnuts', groundnut: 'groundnuts', peanuts: 'groundnuts', sorghum: 'sorghum', millet: 'millet', barley: 'barley', tea: 'tea',
    cassava: 'roots', roots: 'roots', yams: 'roots', sweet_potatoes: 'roots', beans: 'pulses', peas: 'pulses', chickpeas: 'pulses',
    lentils: 'pulses', cowpeas: 'pulses', bananas: 'bananas', plantains: 'bananas', sugar_beet: 'sugar', potatoes: 'potatoes', sunflower: 'sunoil', rapeseed: 'rapeoil',
    oranges: 'citrus', lemons_limes: 'lemons_limes', grapefruit: 'grapefruit', apples: 'apples', pears: 'pears', strawberries: 'strawberries', mangoes: 'mangoes',
    pineapples: 'pineapples', coconuts: 'coconuts', cashews: 'cashews', dates: 'dates', chia: 'chia' };
  /* commodity key -> crop-monitor crop (the reverse, for the Commodities page) */
  var FROM_COMMODITY = { maize: 'maize', wheat: 'wheat', rice: 'rice', soybeans: 'soybeans', palmoil: 'palm_oil', sugar: 'sugarcane', cocoa: 'cocoa',
    coffee: 'coffee', groundnuts: 'groundnuts', sorghum: 'sorghum', millet: 'millet', barley: 'barley', tea: 'tea', roots: 'cassava', cassava: 'cassava', potatoes: 'potatoes', sunoil: 'sunflower', rapeoil: 'rapeseed',
    citrus: 'oranges', lemons_limes: 'lemons_limes', grapefruit: 'grapefruit', apples: 'apples', pears: 'pears', strawberries: 'strawberries', mangoes: 'mangoes',
    pineapples: 'pineapples', coconuts: 'coconuts', cashews: 'cashews', dates: 'dates' };
  var cropNorm = function (c) { var k = String(c || '').trim().toLowerCase().replace(/[\s-]+/g, '_'); return k === 'corn' ? 'maize' : k; };
  function commodityKey(crop) {
    var k = TO_COMMODITY[cropNorm(crop)]; if (!k) return null;
    if (typeof COMMODITY_META !== 'undefined' && Array.isArray(COMMODITY_META) && !COMMODITY_META.some(function (m) { return m.dataKey === k; })) return null;
    return k;
  }
  /* pages that hold several monitored crops */
  var MORE = { pulses: ['beans', 'chickpeas', 'lentils', 'peas', 'cowpeas'], bananas: ['bananas', 'plantains'], sugar: ['sugarcane', 'sugar_beet'], roots: ['cassava', 'yams', 'sweet_potatoes'] };
  function cropsOf(commodity) { var k = String(commodity || '').toLowerCase(), one = FROM_COMMODITY[k]; return MORE[k] || (one ? [one] : []); }
  function cropOf(commodity) { return FROM_COMMODITY[String(commodity || '').toLowerCase()] || null; }
  var commodityLabel = function (k) {
    var m = typeof COMMODITY_META !== 'undefined' && COMMODITY_META.filter(function (x) { return x.dataKey === k; })[0];
    return m ? (m.key === 'Corn' ? 'Maize' : m.key) : k;
  };
  var hrefCommodity = function (k) { return typeof fsCropHref === 'function' ? fsCropHref(k) : '?tab=commodities&commodity=' + encodeURIComponent(k); };
  var hrefCountry = function (iso) { return typeof fsCountryHref === 'function' ? fsCountryHref(iso) : '?tab=country&country=' + encodeURIComponent(iso); };
  var hrefSat = function (q) { return window.FSSatReport && FSSatReport.href ? FSSatReport.href(q) : '?tab=global&mode=satellite&sat_q=' + encodeURIComponent(q); };
  /* crop name as a link to its Commodities page; plain escaped text when the crop has no page */
  function cropLink(crop, label) {
    var k = commodityKey(crop), name = label != null && label !== '' ? label : String(crop || '').replace(/_/g, ' ');
    if (!k) return esc(name);
    return '<a class="fs-ent" data-crop="' + esc(k) + '" href="' + esc(hrefCommodity(k)) + '" title="Open ' + esc(commodityLabel(k)) + ' on the Commodities tab">' + esc(name) + '</a>';
  }
  /* Every link for one country x crop pair, as [{kind, label, href, html}], in a fixed order:
       satellite (report of the worst region), country (Country & Flows), ew (that region's Early warning row),
       commodity (the crop's Commodities page), elnino (harvest lookup, only where the model has the pair).
     opts: skip [kinds to leave out], region (region id to point the satellite and Early warning links at),
           sat (a satellite query string to use instead), elnino (href string to use, or false for none),
           cls (a class added to every anchor).
     The country and commodity links carry class fs-ent + data-country / data-crop, which index.html routes in-page. */
  function links(iso, crop, opts) {
    opts = opts || {}; iso = String(iso || '').toUpperCase();
    var ck = cropNorm(crop), row = country(iso).filter(function (x) { return x.crop === ck; })[0] || null, L = (row && row.links) || {};
    /* Only 56 of the 262 growing areas are rows of the Early warning table (region.early_warning_row), and only those have a region
       report on the satellite map. A pair whose areas are not covered gets the country's satellite report instead, never a dead link. */
    var rid = '', ids = opts.region ? [opts.region] : [row && row.driver].concat((row && row.regions) || []).filter(Boolean);   // a named region is never swapped for another
    for (var i = 0; i < ids.length && !rid; i++) { var rg = S.byId[ids[i]]; if (rg && rg.early_warning_row) rid = rg.id; }
    if (!rid && !S.data && opts.region) rid = opts.region;   // before the file loads: trust the caller
    var q = opts.sat || rid || (iso ? 'iso:' + iso : ''), out = [], skip = opts.skip || [];
    var add = function (kind, label, href, attrs, cls) {
      if (skip.indexOf(kind) >= 0 || !href) return;
      var cl = [opts.cls, cls].filter(Boolean).join(' ');
      out.push({ kind: kind, label: label, href: href, html: '<a' + (cl ? ' class="' + esc(cl) + '"' : '') + ' href="' + esc(href) + '"' + (attrs || '') + '>' + esc(label) + '</a>' });
    };
    if (q) add('satellite', 'Satellite report', hrefSat(q), ' data-satgo="' + esc(q) + '"');
    if (iso) add('country', 'Country & Flows', hrefCountry(iso), ' data-country="' + esc(iso) + '"', 'fs-ent');
    if (rid) add('ew', 'Early warning', (location.protocol === 'file:' ? '' : '/') + '?tab=warning&ew=' + encodeURIComponent(rid), ' data-ew-open="' + esc(rid) + '"');
    var ckey = commodityKey(ck);
    if (ckey) add('commodity', 'Commodity page', hrefCommodity(ckey), ' data-crop="' + esc(ckey) + '"', 'fs-ent');
    var en = opts.elnino !== undefined ? opts.elnino : (L.elnino && L.elnino_has_pair ? L.elnino : null);
    if (en) { var hm = /[?&]h=([^&#]+)/.exec(String(en)); add('elnino', 'El Niño harvest', '/' + String(en).replace(/^\//, ''), hm ? ' data-enso-h="' + esc(decodeURIComponent(hm[1])) + '"' : ''); }
    return out;
  }
  function linksHtml(iso, crop, opts) { return links(iso, crop, opts).map(function (x) { return x.html; }).join(''); }
  function card(row) {
    if (!row) return '';
    var title = row.area ? (row.crop_label + ' - ' + row.area + ', ' + (row.country || row.iso)) : ((row.crop_label || row.crop) + ', ' + (row.iso || ''));
    var meta = [];
    if (row.stage) meta.push('Stage: ' + row.stage);
    if (row.next_harvest) meta.push('Harvest ' + row.next_harvest);
    if (row.share_of_national != null) meta.push(row.share_of_national + '% of crop area');
    if (row.share_covered != null) meta.push(row.share_covered + '% of crop area covered');
    return '<div class="fscrop-card" style="border:1px solid var(--b1,#ddd);border-radius:3px;padding:8px 10px;font-size:12px;line-height:1.45">' +
      '<div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><b>' + esc(title) + '</b>' + chip(row) + '</div>' +
      '<div style="margin:4px 0">' + esc(row.reason || '') + '</div>' +
      '<div style="opacity:.75;font-size:12px">' + esc(meta.join(' | ')) + (meta.length ? ' | ' : '') + 'as of ' + esc(fmtDate(row.as_of)) + '</div>' +
      '<div class="fscrop-links" style="margin-top:5px;font-size:12px;display:flex;flex-wrap:wrap;gap:4px 12px">' + linksHtml(row.iso, row.crop, row.id ? { region: row.id } : {}) + '</div></div>';
  }
  window.FSCrop = { load: load, country: country, crop: crop, region: region, chip: chip, line: line, card: card, meta: meta, stale: stale,
                    links: links, linksHtml: linksHtml, cropLink: cropLink, commodityKey: commodityKey, cropOf: cropOf, cropsOf: cropsOf, linkedCommodities: function () { return Object.keys(FROM_COMMODITY).filter(function (k) { return k !== 'cassava'; }); },
                    levels: ['alert', 'warning', 'monitor', 'watch', 'none', 'no_data'], stateText: stateText, notedHtml: notedHtml, outsideHtml: outsideHtml, colour: COLOUR, word: WORD,
                    error: function () { return S.err; }, data: function () { return S.data; } };
})();
