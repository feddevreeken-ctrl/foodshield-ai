/* FoodShield - crop briefing for the satellite country report (2026-12-16 rewrite).
   Owner: "it reads as badge soup" (2026-12-16). js/fs-sat-report.js calls FSSatCrops.brief() for an analyst's
   briefing: one verdict sentence, then one aligned row per crop (region, season strip, VHI, rain, local price), then the
   trade consequence. Provenance is one footer line per block; "not monitored" is one line with its reason, never rows.
   Every level, reason and number comes from window.FSCrop (data/crop_signals.json); nothing is scored here.
   FSSatCrops.strip() is the season strip, shared with the region view (js/fs-region-view.js). */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var day = function (s) {
    s = String(s || ''); if (!s) return 'n/a';
    var d = new Date((s.length === 7 ? s + '-01' : s.slice(0, 10)) + 'T00:00:00Z'); if (isNaN(d)) return s;
    return (s.length === 7 ? '' : d.getUTCDate() + ' ') + MON[d.getUTCMonth()] + (s.length === 7 ? ' ' + d.getUTCFullYear() : '');
  };
  var ORD = { alert: 0, warning: 1, watch: 2, none: 3, no_data: 4 }, FLAG = { alert: 1, warning: 1, watch: 1 };
  var SENS = { planting: 1, growing: 1, 'grain fill': 1 };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var sgn = function (v, dp) { return (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(dp || 0); };
  var ok = function () { return !!(window.FSCrop && FSCrop.region && !(FSCrop.error && FSCrop.error())); };
  /* Season stages, an ordinal one-hue ramp checked with the dataviz validator (--ordinal, dark surface #1a1a21). */
  var STAGE = { p: ['planting', '#4f5a3a'], g: ['growing', '#7d8a45'], f: ['grain fill', '#b3a64a'], h: ['harvest', '#e2c35c'], o: ['off season', 'transparent'] };

  var CSS = '.fsc-v{margin:8px 0 2px;font-size:13px;line-height:1.5;color:var(--t1);}.fsc-v b{font-weight:600;}' +
    '.fsc-lv{display:inline-flex;align-items:center;gap:5px;font-weight:600;white-space:nowrap;}.fsc-lv i{width:8px;height:8px;border-radius:50%;background:var(--c);display:inline-block;}' +
    '.fsc-meta{font-size:11px;color:var(--t-meta);margin:2px 0 0;line-height:1.45;}' +
    '.fsc-t{display:grid;grid-template-columns:minmax(0,1fr) 62px 46px 50px 38px;column-gap:8px;align-items:baseline;font-size:12px;}' +
    '.fsc-t>div{display:contents;}.fsc-t>div>*{padding:6px 0;border-top:1px solid var(--b1);}' +
    '.fsc-t .fsc-th>*{font:500 9.5px/1.3 "Geist Mono",monospace;letter-spacing:.06em;text-transform:uppercase;color:var(--t-meta);border-top:0;padding:0 0 3px;}' +
    '.fsc-n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--t1);}.fsc-n small{display:block;font-size:10px;color:var(--t-meta);}' +
    '.fsc-n.is-hit{font-weight:700;}.fsc-n.is-nat{color:var(--t-meta);font-size:10.5px;}.fsc-off{font-size:11.5px;line-height:1.5;color:var(--t2);padding:6px 0 0;border-top:1px solid var(--b1);margin:0;}.fsc-n.is-na{color:var(--t-meta);font-size:10.5px;}' +
    '.fsc-c{min-width:0;line-height:1.35;}.fsc-c a,.fsc-c .fsr-go{color:var(--t1);text-decoration:none;}.fsc-c a:hover,.fsc-c .fsr-go:hover{text-decoration:underline;}' +
    '.fsc-c .fsr-go{color:var(--t2);font-size:11px;display:block;text-align:left;}.fsc-c b{font-weight:600;}.fsc-also{font-size:10.5px;color:var(--t-meta);margin-top:2px;}.fsc-also .fsr-go{display:inline;color:var(--t-meta);font-size:10.5px;}' +
    '.fsc-st{align-self:center;}.fsc-strip{position:relative;display:flex;height:10px;gap:1px;}.fsc-strip span{flex:1;background:var(--s);box-shadow:inset 0 0 0 1px var(--b1);}' +
    '.fsc-strip span.is-o{box-shadow:inset 0 -1px 0 var(--b2);}.fsc-strip u{position:absolute;top:-3px;bottom:-3px;width:2px;margin-left:-1px;background:var(--t1);text-decoration:none;}' +
    '.fsc-stl{font-size:10px;color:var(--t-meta);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}' +
    '.fsc-foot{font-size:10.5px;line-height:1.45;color:var(--t-meta);margin:6px 0 0;}.fsc-nm{font-size:10.5px;line-height:1.45;color:var(--t2);margin:3px 0 0;}' +
    '.fsc-mean{margin:0;padding-left:16px;font-size:12px;line-height:1.5;}.fsc-mean li{margin-bottom:3px;}' +
    '.fsr-fold{border-top:1px solid var(--b1);padding:7px 0 2px;}.fsr-fold>summary{cursor:pointer;font-size:12px;font-weight:500;color:var(--t2);padding:2px 0 6px;}' +
    '.fsr-fold>summary:hover,.fsr-fold[open]>summary{color:var(--t1);}';
  (function () { var st = document.createElement('style'); st.id = 'fs-sat-crops-styles'; st.textContent = CSS; document.head.appendChild(st); })();

  /* The season strip: twelve months Jan-Dec from the region's season_strip (build_crop_signals.py, the same stage rule
     as the level), today marked by a bar. opts.labels adds the month initials under it. */
  function strip(code, opts) {
    code = String(code || ''); if (code.length !== 12) return '';
    var now = new Date(), pos = (now.getUTCMonth() + (now.getUTCDate() - 0.5) / 31) / 12 * 100;
    var title = MON.map(function (m, i) { return m + ' ' + STAGE[code[i]][0]; }).join(', ');
    return '<div class="fsc-strip" role="img" aria-label="' + esc('Season: ' + title + '. Today marked.') + '" title="' + esc(title) + '">' +
      code.split('').map(function (c) { return '<span class="is-' + c + '" style="--s:' + (STAGE[c] || STAGE.o)[1] + '"></span>'; }).join('') +
      '<u style="left:' + pos.toFixed(1) + '%"></u></div>' +
      (opts && opts.labels ? '<div class="fsc-mon" aria-hidden="true">' + MON.map(function (m) { return '<span>' + m[0] + '</span>'; }).join('') + '</div>' : '');
  }
  function stageWord(r) { return r.stage === 'harvest' ? 'harvest' : r.stage === 'off season' ? 'off season' : r.stage || 'stage n/a'; }
  function lvHtml(lv) { return FLAG[lv] ? '<span class="fsc-lv" style="--c:' + FSCrop.colour[lv] + '"><i></i>' + esc(FSCrop.word[lv]) + '</span>' : ''; }

  var regs = function (row) { return (row.regions || []).map(FSCrop.region).filter(Boolean).sort(function (a, b) { return ORD[a.level] - ORD[b.level] || (b.share_of_national || 0) - (a.share_of_national || 0); }); };
  function sorted(iso) { return FSCrop.country(iso).slice().sort(function (a, b) { return ORD[a.level] - ORD[b.level] || (b.share_covered || 0) - (a.share_covered || 0); }); }
  var fam = function (r, k) { return ((r.score || {}).families || []).indexOf(k) >= 0; };

  /* Signal cells: value on top, change or SPI underneath; "n/a" when not monitored (the footer says why). */
  function cells(r) {
    var s = r.signals || {}, v = s.vhi, rn = s.rain, p = s.price, out = [];
    var nat = v && v.basis_scope === 'national';
    out.push(v && v.basis === 'observed' && v.value != null && nat
      ? '<span class="fsc-n is-nat" title="' + esc('National cropland VHI ' + v.value + ' (province series pending), week to ' + day(v.as_of)) + '">nat.<small>' + v.value + '</small></span>'
      : v && v.basis === 'observed' && v.value != null
      ? '<span class="fsc-n' + (fam(r, 'veg') ? ' is-hit' : '') + '" title="' + esc('VHI ' + v.value + ', ' + (v.label || '') + (v.pct != null ? ', percentile ' + Math.round(v.pct) + ' for the week' : '') + (v.scope === 'country' ? '; country cropland average' : '') + ', week to ' + day(v.as_of)) + '">' + v.value + (v.trend_4w != null ? '<small>' + sgn(v.trend_4w) + ' 4w</small>' : '') + '</span>'
      : '<span class="fsc-n is-na">n/a</span>');
    if (rn && rn.basis === 'observed' && rn.dry_season) out.push('<span class="fsc-n" title="' + esc(rn.mm_30d + ' mm in 30 days against a ' + rn.normal_mm_30d + ' mm normal: dry season, not scored') + '">dry<small>' + Math.round(rn.mm_30d) + ' mm</small></span>');
    else if (rn && rn.basis === 'observed' && (rn.pct_of_normal != null || rn.spi_30d != null)) out.push('<span class="fsc-n' + (fam(r, 'rain') ? ' is-hit' : '') + '" title="' + esc((rn.pct_of_normal != null ? rn.pct_of_normal + '% of normal ' + rn.window : '') + (rn.spi_30d != null ? '; 30-day SPI ' + sgn(rn.spi_30d, 1) + (Math.abs(rn.spi_30d) < 1 ? ', within the usual range for this time of year' : ' (' + (rn.label || '') + ')') : '') + ', to ' + day(rn.as_of)) + '">' +
      (rn.pct_of_normal != null ? Math.round(rn.pct_of_normal) + '%' : 'SPI') + (rn.spi_30d != null ? '<small>' + (rn.pct_of_normal != null ? 'SPI ' : '') + sgn(rn.spi_30d, 1) + '</small>' : '') + '</span>');
    else out.push('<span class="fsc-n is-na">n/a</span>');
    out.push(p && p.change_pct != null
      ? '<span class="fsc-n' + ((r.score || {}).price ? ' is-hit' : '') + '" title="' + esc('Local price ' + sgn(p.change_pct, 1) + '% on the year' + (p.real_change_pct != null ? ' (' + sgn(p.real_change_pct, 1) + '% after inflation)' : '') + (p.series ? '; ' + p.series : '') + ', ' + day(p.as_of)) + '">' + sgn(p.change_pct) + '%</span>'
      : '<span class="fsc-n is-na">n/a</span>');
    return out.join('');
  }

  /* Verdict: the number that matters, where, and since when. */
  function verdict(iso, cname, rows, ctx) {
    var fl = rows.filter(function (r) { return FLAG[r.level]; }), asof = rows.map(function (r) { return r.as_of || ''; }).sort().pop();
    var n = rows.length, cnt = n + ' crop' + (n > 1 ? 's' : '') + ' checked in ' + esc(cname);
    var html;
    if (fl.length) {
      var top = fl[0], tr = FSCrop.region(top.driver) || regs(top)[0] || {};
      html = '<p class="fsc-v">' + lvHtml(top.level) + ' <b>' + esc(cap(top.crop_label || top.crop)) + (tr.area ? ', ' + esc(tr.place || tr.area) : '') + '</b>: ' + esc(String(tr.reason || top.reason || '').replace(/\.$/, '')) + '.</p>' +
        '<p class="fsc-meta">' + cnt + ', ' + fl.length + ' flagged' + (fl.length > 1 ? ': ' + fl.map(function (r) { return esc(r.crop_label || r.crop) + ' ' + esc(FSCrop.word[r.level].toLowerCase()); }).join(', ') : '') + '. As of ' + esc(day(asof)) + '.';
    } else if (ctx.note) {
      html = '<p class="fsc-v"><b>' + cnt + ', none flagged.</b> ' + esc(cap(ctx.note.crop_label || ctx.note.crop)) + ', ' + esc(ctx.note.place || ctx.note.area) + ': ' + esc(String(ctx.note.reason || '').replace(/^./, function (c) { return c.toLowerCase(); })) + '</p>' +
        '<p class="fsc-meta">As of ' + esc(day(asof)) + '.';
    } else {
      var lead = rows.filter(function (r) { var m = FSCrop.region(r.driver); return m && SENS[m.stage]; }).sort(function (a, b) { return (b.share_covered || 0) - (a.share_covered || 0); })[0] || rows[0];
      var lr = FSCrop.region(lead.driver) || regs(lead)[0] || {};
      html = '<p class="fsc-v"><b>' + cnt + ', none flagged.</b> ' + esc(cap(lead.crop_label || lead.crop)) + ' ' + esc(stageWord(lr)) + (lr.area ? ' in ' + esc(lr.place || lr.area) : '') + (lead.next_harvest ? ', harvest ' + esc(lead.next_harvest) : '') + '.</p>' +
        '<p class="fsc-meta">As of ' + esc(day(asof)) + '.';
    }
    if (ctx.fdrs) html += ' Country risk score ' + esc(ctx.fdrs.v) + '/100' + (ctx.fdrs.band ? ' (' + esc(ctx.fdrs.band) + ')' : '') + ', modelled, ' + esc(day(ctx.fdrs.at)) + '.';
    return html + '</p>';
  }

  /* Notable (the rule in scripts/build_crop_signals.py): rain under 70% or over 150% of normal outside the dry season,
     and 10+ mm from normal, or the region's own VHI moving 10+ points in 4 weeks or stressed 4+ weeks. A national-fallback VHI never counts. */
  function isNotable(r) {
    var s = r.signals || {}, rn = s.rain || {}, v = s.vhi || {};
    var rain = rn.basis === 'observed' && !rn.dry_season && rn.pct_of_normal != null && (rn.pct_of_normal < 70 || rn.pct_of_normal > 150) && (rn.mm == null || rn.normal_mm == null || Math.abs(rn.mm - rn.normal_mm) >= 10);
    var veg = v.basis === 'observed' && v.basis_scope !== 'national' && ((v.weeks_stressed || 0) >= 4 || Math.abs(v.trend_4w || 0) >= 10);
    return rain || veg;
  }
  function notableRegion(rows) {
    var all = []; rows.forEach(function (row) { all = all.concat(regs(row)); });
    return all.filter(function (r) { return SENS[r.stage] && isNotable(r); }).sort(function (a, b) { return (b.share_of_national || 0) - (a.share_of_national || 0); })[0] || null;
  }
  var offSeason = function (row) { return !FLAG[row.level] && regs(row).every(function (r) { return r.stage === 'off season'; }); };
  /* "Aug-Oct 2027" + "Sep-Nov 2027" -> "Aug-Nov 2027": earliest start to latest end of the next harvests */
  function span(list) {
    var a = null, b = null, key = function (m, y) { return y * 12 + MON.indexOf(m); };
    list.forEach(function (t) { var m = /^([A-Z][a-z]{2})(?:-([A-Z][a-z]{2}))? (\d{4})$/.exec(t || ''); if (!m) return; var y = +m[3], e = m[2] || m[1], s0 = key(m[1], MON.indexOf(m[1]) > MON.indexOf(e) ? y - 1 : y), e0 = key(e, y); if (a == null || s0 < a) a = s0; if (b == null || e0 > b) b = e0; });
    return a == null ? '' : MON[a % 12] + (a % 12 !== b % 12 ? '-' + MON[b % 12] : '') + ' ' + Math.floor(b / 12);
  }
  function offLine(rows) {
    if (!rows.length) return '';
    var stressed = [];
    rows.forEach(function (row) { regs(row).forEach(function (r) { var v = (r.signals || {}).vhi || {}; if (v.basis_scope !== 'national' && (v.weeks_stressed || 0) >= 4 && stressed.indexOf(row.crop_label) < 0) stressed.push(row.crop_label + ' (' + r.area + ', vegetation stressed ' + v.weeks_stressed + ' weeks)'); }); });
    var h = span(rows.map(function (r) { return r.next_harvest; }));
    return '<p class="fsc-off">Off season: ' + rows.map(function (r) { return FSCrop.cropLink(r.crop, r.crop_label || r.crop); }).join(', ') + (h ? ' (next harvests ' + esc(h) + ')' : '') + '.' +
      (stressed.length ? ' Context, not scored off season: ' + esc(stressed.join('; ')) + '.' : '') + '</p>';
  }
  /* Each crop: one aligned row for its lead region; its other regions as quiet links underneath. Crops wholly off
     season and unflagged collapse into one line. */
  function table(iso, rows) {
    var off = rows.filter(offSeason); rows = rows.filter(function (r) { return !offSeason(r); });
    var head = '<div class="fsc-th"><span>Crop, region</span><span>Season</span><span class="fsc-n">VHI</span><span class="fsc-n">Rain</span><span class="fsc-n">Price</span></div>';
    var body = rows.map(function (row) {
      var rs = regs(row), m = FSCrop.region(row.driver) || rs[0]; if (!m) return '';
      var also = rs.filter(function (r) { return r !== m; });
      return '<div><div class="fsc-c"><b>' + FSCrop.cropLink(row.crop, cap(row.crop_label || row.crop)) + '</b> ' + lvHtml(row.level) +
        '<button type="button" class="fsr-go" data-satq="' + esc(m.id) + '" title="Open the region view">' + esc(m.place || m.area) + (m.share_of_national != null ? ', ' + esc(m.share_of_national) + '% of area' : '') + '</button>' +
        (also.length ? '<div class="fsc-also">also ' + also.map(function (r) { return '<button type="button" class="fsr-go" data-satq="' + esc(r.id) + '">' + esc(r.place || r.area) + '</button>' + (FLAG[r.level] ? ' (' + esc(FSCrop.word[r.level].toLowerCase()) + ')' : ''); }).join(', ') + '</div>' : '') + '</div>' +
        '<div class="fsc-st">' + strip(m.season_strip) + '<div class="fsc-stl">' + esc(stageWord(m)) + '</div></div>' + cells(m) + '</div>';
    }).join('');
    return (rows.length ? '<div class="fsc-t" role="table" aria-label="Crops and their readings">' + head + body + '</div>' : '') + offLine(off);
  }
  /* What is not monitored, and why: one line per block. */
  function gaps(rows, ctx) {
    var rs = [], out = [];
    rows.forEach(function (row) { rs = rs.concat(regs(row)); });
    var n = rs.length, sig = function (r, k) { return (r.signals || {})[k] || {}; };
    var noSoil = rs.filter(function (r) { return sig(r, 'soil').basis === 'no_data'; }), ewMiss = noSoil.filter(function (r) { return r.early_warning_row; }).length;
    if (noSoil.length) out.push('Soil and heat: not monitored at ' + (noSoil.length === n ? 'any of the ' + n : noSoil.length + ' of ' + n) + ' regions. ERA5 is read only at the ' + (ctx.ew ? ctx.ew.total : 56) + ' early-warning points' +
      (ewMiss ? '; ' + ewMiss + ' of these ' + (ewMiss > 1 ? 'are early-warning points' : 'is an early-warning point') + ' still waiting for 1991-2020 history (' + (ctx.ew ? ctx.ew.ok + ' of ' + ctx.ew.total + ' points loaded, one more each 6-hour run' : 'one point per run') + ')' : '') + '.');
    var cty = rs.filter(function (r) { return sig(r, 'vhi').basis_scope === 'national'; }).length;
    if (cty) out.push('VHI "nat.": national cropland average, province series pending (' + cty + ' of ' + n + ' regions); not the region\'s own reading and not used in the verdict.');
    var dry = rs.filter(function (r) { return sig(r, 'rain').dry_season; }).length, noRain = rs.filter(function (r) { return sig(r, 'rain').basis === 'no_data'; }).length;
    if (dry) out.push('Rain: ' + dry + ' region' + (dry > 1 ? 's are' : ' is') + ' in the dry season (normal under 15 mm a month), shown as mm and not scored.');
    if (noRain) out.push('Rain: no CHIRPS reading at ' + noRain + ' region' + (noRain > 1 ? 's' : '') + '.');
    var noPrice = rs.filter(function (r) { return !(sig(r, 'price').change_pct != null); }).length;
    if (noPrice === n) out.push('Price: no FAO FPMA staple series for this country.');
    return out.map(function (t) { return '<p class="fsc-nm">' + esc(t) + '</p>'; }).join('');
  }
  function provenance(rows) {
    var a = { vhi: '', rain: '', price: '' };
    rows.forEach(function (row) { regs(row).forEach(function (r) { ['vhi', 'rain', 'price'].forEach(function (k) { var x = (r.signals || {})[k]; if (x && x.as_of && x.as_of > a[k]) a[k] = x.as_of; }); }); });
    return '<p class="fsc-foot">Observed. VHI: NOAA STAR cropland, 0-100, under 40 is stress, week to ' + esc(day(a.vhi)) + ', change over 4 weeks below. Rain: CHIRPS % of normal season to date (last 30 days early in the season), 30-day SPI below, to ' + esc(day(a.rain)) + '. Price: FAO FPMA staple median, change on the year' + (a.price ? ', ' + esc(day(a.price)) : '') + '. Bold = the reading that set the level. Season: ' +
      ['p', 'g', 'f', 'h'].map(function (c) { return '<i style="display:inline-block;width:8px;height:8px;background:' + STAGE[c][1] + ';margin:0 3px 0 0;vertical-align:-1px"></i>' + STAGE[c][0]; }).join(', ') + ', bar = today.</p>';
  }
  /* What it means: one trade consequence per crop that matters, from USDA PSD shares. */
  function means(iso, cname, rows) {
    var fl = rows.filter(function (r) { return FLAG[r.level]; }), out = [], yr = '';
    rows.forEach(function (r) {
      var t = r.trade || {}, c = r.crop_label || r.crop, C = esc(cap(c)), ex = t.exports_share || 0, im = t.imports_dependency || 0, f = !!FLAG[r.level];
      if (t.year) yr = t.year;
      if (ex >= 5) out.push([f ? 0 : 2, '<b>' + C + '</b>: ' + esc(cname) + ' ships ' + Math.round(ex) + '% of world ' + esc(c) + ' exports. ' + (f ? 'A smaller crop cuts export supply and lifts the world price.' : 'No flag: export supply on track.')]);
      else if (im >= 10) out.push([f ? 0 : 3, '<b>' + C + '</b>: ' + esc(cname) + ' imports ' + Math.round(im) + '% of its ' + esc(c) + ' use. ' + (f ? 'A smaller crop raises that import bill.' : 'No domestic shortfall adds to it now.')]);
      else if (f) out.push([1, '<b>' + C + '</b>: little traded (' + Math.round(ex) + '% of world exports). The loss stays in the domestic market and local prices.']);
    });
    out.sort(function (a, b) { return a[0] - b[0]; });
    if (!out.length) return '<p class="fsc-v" style="font-size:12px">No crop flagged and none a large share of world trade: no trade consequence now.</p>';
    return (fl.length ? '' : '<p class="fsc-meta" style="margin:0 0 4px">Nothing flagged. Standing exposure:</p>') + '<ul class="fsc-mean">' + out.slice(0, 4).map(function (x) { return '<li>' + x[1] + '</li>'; }).join('') + '</ul>' +
      '<p class="fsc-foot">Trade shares: USDA PSD' + (yr ? ' ' + esc(yr) : '') + ', published.</p>';
  }
  /* The briefing. ctx: {cname, fdrs: {v, band, at} or null, ew: {ok, total} or null}. Null when the crop file is absent. */
  function brief(iso, ctx) {
    if (!ok()) return null;
    var rows = sorted(iso), cname = ctx.cname || iso;
    if (!rows.length) return { verdict: '<p class="fsc-v"><b>' + esc(cname) + '</b>: no crop region covered, so no crop level.</p>', crops: '', means: '' };
    ctx.note = rows.some(function (r) { return FLAG[r.level]; }) ? null : notableRegion(rows);
    return { verdict: verdict(iso, cname, rows, ctx), crops: table(iso, rows) + provenance(rows) + gaps(rows, ctx), means: means(iso, cname, rows) };
  }
  window.FSSatCrops = { ok: ok, brief: brief, strip: strip, stage: STAGE, lv: function (lv) { return ok() ? lvHtml(lv) : ''; } };
})();
