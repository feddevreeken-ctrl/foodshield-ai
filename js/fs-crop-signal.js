/* FoodShield - shared crop-signal API (2026-12-15). Reads data/crop_signals.json (scripts/build_crop_signals.py).
   No framework. window.FSCrop:
     load()            Promise of the data block (cached; a failed load can be retried)
     country(iso)      [{crop, level, regions, reason, next_harvest, trade, links, ...}] or []
     crop(name)        {level_counts, region_count, top, price, regions:[region rows]} or null ("maize", "wheat", "palm_oil" ...)
     region(id)        region row or null
     chip(row)         HTML level chip with an observed / modelled marker
     line(row)         one-line plain-text "struggle" sentence with its as-of date
     card(row)         compact HTML card with links
   meta() / stale()  the file's _meta, and whether to show a stale-data banner
   colour / word     the level palette and labels: the single source for every level colour on the site
   Works on a region row or a country_crops row. Call after load() resolves. */
(function () {
  'use strict';
  var S = { data: null, p: null, err: null, byId: {} };
  /* The one level palette for the site (EW table, satellite popups, cards). Alert-warning-watch is a one-hue ordinal
     ramp checked with the dataviz validator (--ordinal, dark surface #0f0f12: monotone L, step gaps, 35 deg hue spread);
     none and no data are neutral greys and always carry their word. */
  var COLOUR = { alert: '#c44b3c', warning: '#dc7a48', watch: '#ebb27a', none: '#8a887e', no_data: '#6b6b6b' };
  var WORD = { alert: 'Alert', warning: 'Warning', watch: 'Watch', none: 'No flag', no_data: 'No data' };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var fmtDate = function (s) {
    if (!s) return 'n/a';
    s = String(s);
    var d = new Date((s.length === 7 ? s + '-01' : s.slice(0, 10)) + 'T00:00:00Z');
    if (isNaN(d)) return s;
    return d.toLocaleDateString('en-GB', s.length === 7 ? { month: 'short', year: 'numeric', timeZone: 'UTC' } : { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  };

  function load() {
    if (S.data) return Promise.resolve(S.data);
    if (S.p) return S.p;
    S.p = fetch('data/crop_signals.json').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (j) {
      var d = j && j.data;
      if (!d || !Array.isArray(d.regions) || !d.country_crops || typeof d.country_crops !== 'object' || !d.crops || typeof d.crops !== 'object') throw new Error('crop_signals.json malformed');
      d._meta = j._meta || {}; S.data = d; S.byId = {};
      d.regions.forEach(function (r) { S.byId[r.id] = r; });
      return d;
    }).catch(function (e) { S.err = String(e.message || e); S.p = null; throw e; });
    return S.p;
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
    var r = row && row.signals ? row : (row && S.byId[row.driver || (row.regions || [])[0]]);
    if (!r || lvOf(row) === 'no_data') return 'none';
    var fams = (r.score && r.score.families) || [];
    if (fams.length || (r.score && r.score.price)) return 'observed';
    var en = r.signals.enso;
    if (en && en.change_pct != null && en.change_pct <= -5) return en.basis;
    return 'observed';
  }
  function chip(row) {
    if (!row) return '';
    var lv = lvOf(row), b = basisOf(row);
    var mark = b === 'none' ? 'no reading' : b === 'observed' ? 'observed' : b === 'published' ? 'published, not scored' : 'modelled, not scored';
    return '<span class="fscrop-chip is-' + esc(lv) + '" style="display:inline-flex;align-items:center;gap:5px;padding:1px 7px;border-radius:3px;font-size:11.5px;line-height:1.5;background:' + COLOUR[lv] + '22;border:1px solid ' + COLOUR[lv] + ';color:inherit" title="' + esc(WORD[lv] + ' (' + mark + ')') + '">' +
      '<i style="width:7px;height:7px;border-radius:50%;background:' + COLOUR[lv] + ';display:inline-block"></i>' + esc(WORD[lv]) +
      '<span style="opacity:.7;font-size:10.5px">' + (b === 'none' ? '' : b === 'observed' ? 'obs' : b === 'published' ? 'pub' : 'mod') + '</span></span>';
  }
  function line(row) {
    if (!row) return '';
    var who = row.area ? (row.crop_label + ', ' + row.area) : (row.crop_label || row.crop);
    return who + ': ' + (row.reason || 'no reading') + ' (as of ' + fmtDate(row.as_of) + ')';
  }
  function links(row) {
    var L = row.links;
    if (!L) {   // a region row: build from its own fields
      var raw = row.crop === 'maize' ? 'corn' : row.crop;
      L = { country: '?tab=country&country=' + row.iso, ew: '?tab=earlywarning#ew-' + row.id, satellite: row.report_href,
            elnino: '?tab=elnino&sub=ensoharvest&h=' + row.iso + '-' + raw, commodity: '?tab=commodities&commodity=' + row.crop };
    }
    var items = [['country', 'Country'], ['ew', 'Early warning'], ['satellite', 'Satellite'], ['elnino', 'El Niño'], ['commodity', 'Commodity']];
    return items.filter(function (x) { return L[x[0]]; }).map(function (x) { return '<a href="/' + esc(L[x[0]]) + '" style="margin-right:10px">' + x[1] + '</a>'; }).join('');
  }
  function card(row) {
    if (!row) return '';
    var title = row.area ? (row.crop_label + ' - ' + row.area + ', ' + (row.country || row.iso)) : ((row.crop_label || row.crop) + ', ' + (row.iso || ''));
    var meta = [];
    if (row.stage) meta.push('Stage: ' + row.stage);
    if (row.next_harvest) meta.push('Harvest ' + row.next_harvest);
    if (row.share_of_national != null) meta.push(row.share_of_national + '% of crop area');
    if (row.share_covered != null) meta.push(row.share_covered + '% of crop area covered');
    return '<div class="fscrop-card" style="border:1px solid var(--b1,#ddd);border-radius:3px;padding:8px 10px;font-size:12.5px;line-height:1.45">' +
      '<div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><b>' + esc(title) + '</b>' + chip(row) + '</div>' +
      '<div style="margin:4px 0">' + esc(row.reason || '') + '</div>' +
      '<div style="opacity:.75;font-size:11.5px">' + esc(meta.join(' | ')) + (meta.length ? ' | ' : '') + 'as of ' + esc(fmtDate(row.as_of)) + '</div>' +
      '<div style="margin-top:5px;font-size:11.5px">' + links(row) + '</div></div>';
  }
  window.FSCrop = { load: load, country: country, crop: crop, region: region, chip: chip, line: line, card: card, meta: meta, stale: stale,
                    levels: ['alert', 'warning', 'watch', 'none', 'no_data'], colour: COLOUR, word: WORD,
                    error: function () { return S.err; } };
})();
