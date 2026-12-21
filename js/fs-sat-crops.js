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
    '.fsc-t.is-np{grid-template-columns:minmax(0,1fr) 62px 46px 54px;}.fsc-t>div{display:contents;}.fsc-t>div>*{padding:6px 0;border-top:1px solid var(--b1);}' +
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
'.fsc-imp{display:grid;grid-template-columns:76px minmax(0,1fr);gap:0 10px;margin:6px 0 0;font-size:13px;line-height:1.5;}.fsc-imp dt{font-size:11.5px;color:var(--t-meta);padding:7px 0 6px;border-top:1px solid var(--b1);}.fsc-imp dd{margin:0;color:var(--t1);padding:6px 0;border-top:1px solid var(--b1);min-width:0;}.fsc-imp dt:first-of-type,.fsc-imp dd:first-of-type{border-top:0;}.fsc-imp b{font-weight:600;}.fsc-imp a{color:inherit;}' +
    '.fsc-q{color:var(--t-meta);font-size:11.5px;}.fsc-in.fsr-go{display:inline;padding:0;background:none;border:0;font:inherit;color:inherit;cursor:pointer;text-decoration:underline;text-decoration-color:var(--b2);text-underline-offset:2px;}.fsc-in.fsr-go:hover{text-decoration-color:currentColor;}' +
    '.fsc-sea{display:grid;grid-template-columns:minmax(64px,auto) minmax(90px,1fr) auto;gap:5px 10px;align-items:center;margin:8px 0 0;font-size:12px;}.fsc-sea-c a{color:var(--t1);}.fsc-sea-h{font-size:11.5px;color:var(--t2);text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;}' +
    '.fsc-key i{display:inline-block;width:8px;height:8px;margin:0 3px 0 6px;vertical-align:-1px;}.fsc-key i:first-child{margin-left:0;}' +
    '.fsr-fold{border-top:1px solid var(--b1);padding:7px 0 2px;}.fsr-fold>summary{cursor:pointer;font-size:12px;font-weight:500;color:var(--t2);padding:2px 0 6px;}' +
    '.fsr-fold>summary:hover,.fsr-fold[open]>summary{color:var(--t1);}';
  (function () { var st = document.createElement('style'); st.id = 'fs-sat-crops-styles'; st.textContent = CSS; document.head.appendChild(st); })();

  /* The satellite report's own styles (js/fs-sat-report.js), kept here so that file stays under 500 lines. */
  var RCSS = '#sat-search{position:relative;width:260px;}' +
    '#map-canvas:not(.fs-sat-search-on) #sat-search{display:none;}' +
    '#sat-search input{width:100%;box-sizing:border-box;background:var(--bg2);border:1px solid var(--b2);color:var(--t1);font:500 12px/1 Geist,sans-serif;padding:9px 10px;border-radius:3px;min-height:34px;}' +
    '#sat-search input:focus-visible{outline:2px solid var(--accent);outline-offset:1px;}' +
    '#sat-sugg{position:absolute;top:calc(100% + 4px);left:0;right:0;z-index:990;background:var(--bg2);border:1px solid var(--b2);border-radius:3px;max-height:320px;overflow:auto;box-shadow:var(--shadow-md);}' +
    '#sat-sugg button{display:block;width:100%;text-align:left;background:none;border:0;border-bottom:1px solid var(--b1);color:var(--t1);padding:8px 10px;cursor:pointer;font:12px/1.35 Geist,sans-serif;}' +
    '#sat-sugg button:hover,#sat-sugg button:focus-visible{background:var(--bg3);outline:none;}' +
    '#sat-sugg button span{display:block;font-size:10.5px;color:var(--t-meta);}' +
    '.fsr-wait{padding:6px 10px;}' +
    '#sat-report{position:absolute;top:62px;right:18px;z-index:930;width:340px;max-height:calc(100% - 180px);overflow:auto;background:var(--bg2);border:1px solid var(--b2);border-radius:3px;font:12px/1.45 Geist,sans-serif;color:var(--t1);box-shadow:var(--shadow-md);}' +
    '#sat-report[hidden]{display:none;}#sat-report.is-region{width:400px;}' +
    '.fsr-head{position:sticky;top:0;background:var(--bg2);display:flex;justify-content:space-between;gap:8px;padding:10px 12px;border-bottom:1px solid var(--b1);z-index:1;}' +
    '.fsr-head h3{margin:0;font-size:14px;font-weight:600;}.fsr-sub{font-size:11px;color:var(--t-meta);}' +
    '.fsr-x{background:none;border:1px solid var(--b2);color:var(--t1);width:30px;height:30px;border-radius:3px;cursor:pointer;font-size:16px;flex:none;}' +
    '.fsr-body{padding:4px 12px 12px;}.fsr-sec{border-top:1px solid var(--b1);padding:8px 0;}.fsr-sec:first-child{border-top:0;}' +
    '.fsr-sec h4{margin:0 0 6px;font:500 10px/1.3 "Geist Mono",monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--t-meta);}' +
    '.fsr-rd{margin-bottom:9px;}.fsr-rh{display:flex;justify-content:space-between;align-items:center;gap:8px;}' +
    '.fsr-rv{font:11px/1.45 "Geist Mono",monospace;color:var(--t2);margin-top:2px;}.fsr-m{margin-top:3px;color:var(--t1);}' +
    '.fsr-s{font-size:10.5px;color:var(--t-meta);}.fsr-s a,.fsr-n a,.fsr-foot a{color:var(--accent);}' +
    '.fsr-c,.ew-satc{display:inline-flex;align-items:center;gap:5px;font:500 10.5px/1 Geist,sans-serif;color:var(--t1);border:1px solid var(--b2);border-radius:2px;padding:3px 6px;white-space:nowrap;}' +
    '.fsr-c i,.ew-satc i{width:9px;height:9px;background:var(--c);border:1px solid rgba(0,0,0,.35);flex:none;}' +
    '.fsr-c.is-none{color:var(--t-meta);}' +
    '.ew-satcs{display:flex;flex-wrap:wrap;gap:4px;margin-top:5px;}' +
    'a.ew-satc{text-decoration:none;cursor:pointer;}a.ew-satc:hover{border-color:var(--accent);}.ew-satc small{color:var(--t3);font-size:10px;}' +
    '.ew-drv span.ew-satcs{display:flex;}.ew-drv span.ew-satc{display:inline-flex;font-size:10.5px;}' +
    '.fsr-lv{display:inline-block;font:600 9.5px/1 "Geist Mono",monospace;letter-spacing:.06em;text-transform:uppercase;padding:3px 5px;border-radius:2px;background:color-mix(in srgb,var(--c) 30%,transparent);border:1px solid var(--c);}' +
    '.fsr-ew{margin-bottom:8px;}.fsr-n{margin-bottom:6px;}.fsr-ul{margin:0;padding-left:16px;}.fsr-ul li{margin-bottom:4px;}' +
    '.fsr-go{background:none;border:0;padding:0;color:var(--accent);cursor:pointer;font:inherit;text-align:left;}' +
    '.fsr-l{margin-top:6px;background:none;border:1px solid var(--accent-dim);color:var(--accent);font:500 11px Geist,sans-serif;padding:6px 9px;border-radius:3px;cursor:pointer;}' +
    '.fsr-note{border-left:3px solid var(--accent);padding:6px 9px;background:var(--bg1);margin:8px 0;}' +
    '.fsr-e{color:var(--t-meta);margin:0;}.fsr-t{margin:0 0 3px;}.fsr-foot{font-size:10.5px;color:var(--t-meta);margin:8px 0 0;}' +
    '.fsr-key{margin-top:7px;border-top:1px solid var(--b1);padding-top:6px;}.fsr-key .fssat-kh span{text-transform:none;letter-spacing:0;color:var(--t-meta);}' +
    '.fsr-ksw{display:flex;flex-wrap:wrap;gap:2px 9px;margin-top:5px;font-size:10.5px;line-height:1.35;color:var(--t2);}.fsr-ksw i{display:inline-block;width:8px;height:8px;border-radius:50%;border:1.5px solid #0b0d10;box-shadow:0 0 0 1px rgba(255,255,255,.25);margin-right:6px;vertical-align:0;}' +
    '#sat-report{overflow-x:hidden;overscroll-behavior:contain;}.fsr-body{overflow-wrap:anywhere;}' +
    '.fsr-lede{margin:8px 0 4px;font-size:12.5px;line-height:1.5;}.fsr-lb{margin:0 0 4px;color:var(--t2);}' +
    '.fsr-rv{font:10.5px/1.45 "Geist Mono",monospace;color:var(--t2);margin-top:4px;}.fsr-rv a{color:var(--accent);}.fsr-row{padding:6px 0;border-top:1px dashed var(--b1);}.fsr-sec h4+.fsr-row,.fsr-row.is-all{border-top:0;}' +
    '.fsr-rt{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 8px;}.fsr-rt b{font-weight:500;}' +
    '.fsr-chips{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:4px;}' +
    '.fsr-src{font-size:10.5px;line-height:1.45;color:var(--t-meta);margin-top:6px;}' +
    '.fsr-odds{position:relative;display:flex;height:8px;margin-top:6px;border-radius:1px;overflow:visible;background:var(--bg1);}' +
    '.fsr-odds span{height:100%;}.fsr-odds .is-d{background:#c98a3e;}.fsr-odds .is-m{background:#4a4f57;}.fsr-odds .is-w{background:#4f8fc6;}' +
    '.fsr-odds i{position:absolute;top:-2px;bottom:-2px;width:1px;background:var(--t1);opacity:.7;}' +
    '.fsr-oddsl{display:flex;justify-content:space-between;gap:6px;font:10px/1.4 "Geist Mono",monospace;color:var(--t2);margin-top:2px;}' +
    '.fsr-sm{font-size:11px;margin-top:3px;}.fsr-ew .fsr-rt{align-items:center;}.fsr-ew{padding-bottom:6px;border-bottom:1px dashed var(--b1);}.fsr-ew:last-of-type{border-bottom:0;}' +
    '#sat-report :focus-visible{outline:2px solid var(--accent);outline-offset:1px;}' +
    '@media (max-width:600px){#sat-search{width:100%;flex:1 1 100%;}.fsr-key .fssat-note{display:none;}.fsr-ksw{font-size:9.5px;}' +
    '#sat-report,#sat-report.is-region{top:auto;bottom:0;left:0;right:0;width:auto;max-height:calc(100% - 110px);z-index:1001;border-radius:6px 6px 0 0;}}';
  (function () { var st = document.createElement('style'); st.id = 'fs-sat-report-styles'; st.textContent = RCSS; document.head.appendChild(st); })();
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
      ? '<span class="fsc-n" title="' + esc('Local price ' + sgn(p.change_pct, 1) + '% on the year' + (p.real_change_pct != null ? ' (' + sgn(p.real_change_pct, 1) + '% after inflation)' : '') + (p.series ? '; ' + p.series : '') + ', ' + day(p.as_of)) + '">' + sgn(p.change_pct) + '%</span>'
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
    /* No local price for any crop: the column drops out rather than print n/a on every row. */
    var noP = !rows.some(function (row) { return regs(row).some(function (r) { return ((r.signals || {}).price || {}).change_pct != null; }); });
    var head = '<div class="fsc-th"><span>Crop, region</span><span>Season</span><span class="fsc-n">VHI</span><span class="fsc-n">Rain</span>' + (noP ? '' : '<span class="fsc-n">Price</span>') + '</div>';
    var body = rows.map(function (row) {
      var rs = regs(row), m = FSCrop.region(row.driver) || rs[0]; if (!m) return '';
      var also = rs.filter(function (r) { return r !== m; });
      return '<div><div class="fsc-c"><b>' + FSCrop.cropLink(row.crop, cap(row.crop_label || row.crop)) + '</b> ' + lvHtml(row.level) +
        '<button type="button" class="fsr-go" data-satq="' + esc(m.id) + '" title="Open the region view">' + esc(m.place || m.area) + (m.share_of_national != null ? ', ' + esc(m.share_of_national) + '% of area' : '') + '</button>' +
        (also.length ? '<div class="fsc-also">also ' + also.map(function (r) { return '<button type="button" class="fsr-go" data-satq="' + esc(r.id) + '">' + esc(r.place || r.area) + '</button>' + (FLAG[r.level] ? ' (' + esc(FSCrop.word[r.level].toLowerCase()) + ')' : ''); }).join(', ') + '</div>' : '') + '</div>' +
        '<div class="fsc-st">' + strip(m.season_strip) + '<div class="fsc-stl">' + esc(stageWord(m)) + '</div></div>' + (noP ? cells(m).replace(/<span class="fsc-n is-na">n\/a<\/span>$/, '') : cells(m)) + '</div>';
    }).join('');
    return (rows.length ? '<div class="fsc-t' + (noP ? ' is-np' : '') + '" role="table" aria-label="Crops and their readings">' + head + body + '</div>' : '') + offLine(off);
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
    return '<p class="fsc-foot">Observed. VHI: NOAA STAR cropland, 0-100, under 40 is stress, week to ' + esc(day(a.vhi)) + ', change over 4 weeks below. Rain: CHIRPS % of normal season to date (last 30 days early in the season), 30-day SPI below, to ' + esc(day(a.rain)) + '. Price: FAO FPMA staple median, change on the year' + (a.price ? ', ' + esc(day(a.price)) : '') + ', shown apart, never part of the level. Bold = the reading that set the level. Season: ' +
      ['p', 'g', 'f', 'h'].map(function (c) { return '<i style="display:inline-block;width:8px;height:8px;background:' + STAGE[c][1] + ';margin:0 3px 0 0;vertical-align:-1px"></i>' + STAGE[c][0]; }).join(', ') + ', bar = today.</p>';
  }
  /* The briefing. ctx: {cname, ew: {ok, total} or null}. Null when the crop file is absent. The lede is FSSatCrops.now()
     (the same three lines as Country & Flows and the Risk-score panel); method and coverage notes go in one closed fold. */
  function brief(iso, ctx) {
    if (!ok()) return null;
    var rows = sorted(iso), N = now(iso, null, {});
    if (!rows.length) return { verdict: N.html, crops: '', method: '' };
    return { verdict: N.html, crops: N.off ? '' : table(iso, rows), method: provenance(rows) + gaps(rows, ctx) };
  }
  /* ---------- One crop read, three surfaces (2026-12-16, round 5) ----------
     Owner: "the data it gives here should be linked to the country&flow input but also to the scoring and to the report
     when you click a country in the risk score tab". FSSatCrops.now() builds the same three lines for the satellite
     country report, the Country & Flows crop section and the Risk-score side panel (Crops now and the "Crop condition
     now" bar): what the crops say, what it means for the food supply, how it moves the score. Every number in a line
     is read from FSCrop (data/crop_signals.json), the trade matrix (data/tm/<ISO>.json), USDA PSD shares
     (commodityTradeDependency) or the score itself (FoodShieldScore over c.c); nothing is estimated here. */
  var fx = function (n) { return typeof window[n] === 'function' ? window[n] : null; };
  var cty = function (iso) { var c = fx('byISO') ? byISO(iso) : null; return (c && c.name) || (fx('_nameFromISO') && _nameFromISO(iso)) || iso; };
  var ctyA = function (iso, label) { return fx('fsCountryLink') ? fsCountryLink(iso, label) : esc(label); };
  var low = function (s) { return String(s || '').replace(/^(?!El )[A-Z](?=[a-z])/, function (c) { return c.toLowerCase(); }); };
  var pcs = function (v) { return (v >= 10 ? Math.round(v) : Math.round(v * 10) / 10) + '%'; };

  /* The reading of one region in one word, from its level and the observed families that set it (2026-12-21: no longer
     "VHI under 40", which called an unscored reading a stress): stress (vegetation or heat scored), dry or wet (rain or
     soil scored, by direction), ok (readings present, no flag), na (no reading). */
  function reading(r) {
    var s = r.signals || {}, v = s.vhi || {}, rn = s.rain || {}, fam = (r.score || {}).families || [];
    var has = function (k) { return fam.indexOf(k) >= 0; };
    if (FLAG[r.level]) {
      if (has('veg') || has('heat')) return 'stress';
      if (has('rain')) return /_wet$/.test(String(rn.class || '')) || rn.pct_of_normal > 100 ? 'wet' : 'dry';
      if (has('soil')) return (s.soil || {}).direction === 'wet' ? 'wet' : 'dry';
      return 'stress';
    }
    return (v.basis === 'observed' && v.value != null) || rn.basis === 'observed' ? 'ok' : 'na';
  }
  function vegWords(r) {
    var v = (r.signals || {}).vhi || {};
    if (!(v.basis === 'observed' && v.value != null && v.basis_scope !== 'national')) return 'no regional vegetation reading';
    if (v.normal == null) return 'vegetation index ' + v.value;
    var d = v.value - v.normal;
    return 'vegetation ' + (d >= 3 ? 'above' : d <= -3 ? 'below' : 'at') + ' normal (' + v.value + ' vs ' + v.normal + ')';
  }
  function rainWords(r) {
    var rn = (r.signals || {}).rain || {};
    if (rn.basis !== 'observed') return 'no rain reading';
    if (rn.dry_season) return 'dry season (' + Math.round(rn.mm_30d) + ' mm in 30 days)';
    if (rn.pct_of_normal == null) return 'rain ' + (rn.label || 'read');
    var p = Math.round(rn.pct_of_normal);
    return 'rain ' + (p < 90 ? 'below normal' : p > 110 ? 'above normal' : 'on par') + ' (' + p + '% of normal)';
  }
  /* The reading in plain words, for cards: "rain 60% of normal over 30 days (137 vs 226 mm), moderately dry; vegetation at normal (41 vs 44)". */
  function plainWords(r) {
    var rn = (r.signals || {}).rain || {}, out = [];
    if (rn.basis === 'observed' && !rn.dry_season && rn.pct_of_normal != null) out.push('rain ' + Math.round(rn.pct_of_normal) + '% of normal over ' + (rn.window === 'last 30 days' ? '30 days' : rn.window || '30 days') +
      (rn.mm != null && rn.normal_mm != null ? ' (' + Math.round(rn.mm) + ' vs ' + Math.round(rn.normal_mm) + ' mm)' : '') + (rn.label && !/normal/.test(rn.label) ? ', ' + rn.label : ''));
    else if (rn.basis === 'observed') out.push(rainWords(r));
    var v = vegWords(r); if (!/^no /.test(v)) out.push(v);
    return out.join('; ');
  }
  /* The written rules: growth stage x reading -> one sentence. Placeholders: {crop} {veg} {rain} {next}. */
  var RULES = {
    planting: { dry: 'Dry at planting; sowing may run late.', wet: 'Planting delays from rain.',
      stress: 'Weak start to the season.', ok: 'Planting on track; no supply signal yet.' },
    growing: { dry: 'Yield risk: the crop is short of rain mid-season.', wet: 'Heavy rain mid-season; {veg}.',
      stress: 'Yield risk: vegetation stressed mid-season.', ok: 'Healthy {crop}: {veg} and {rain}, no supply risk from this region now.',
      okNoVeg: 'No stress signal: {rain}, within the usual range for the season; no supply risk from this region now.' },
    'grain fill': { dry: 'Yield loss risk: dry at grain fill, the stage that sets yield.', wet: 'Quality risk from heavy rain at grain fill.',
      stress: 'Yield loss risk: stress at grain fill, the stage that sets yield.', ok: 'Grain filling under normal conditions; harvest on track.' },
    harvest: { dry: 'Harvest under way; the yield is already set.', wet: 'Harvest delay and quality risk from rain; the yield is already set.',
      stress: 'Harvest under way with the crop under stress.', ok: 'Harvest under way with no stress signal.' },
    'off season': { any: 'Off season; next harvest {next}.' }
  };
  /* {cls, text, plain}. 2026-12-21: a flagged region (Watch or worse) reads the data's reason, which names what set the
     level, so the sentence can never say less than the level does. Unflagged regions read RULES, unless the reason names
     a notable reading (then the reason, so "on track" never sits beside a low reading). */
  var why = function (r) { return cap(String(r.reason || '').replace(/;[^;]*\bharvest\b[^;]*$/, '').replace(/\.?$/, '.')); };
  function implication(r) {
    var cls = reading(r), st = RULES[r.stage] ? r.stage : null, t;
    if (st === 'off season') t = RULES[st].any;
    else if (FLAG[r.level] && r.reason) t = why(r);
    else if (cls === 'na' || !st) t = 'No reading for this region; condition unknown.';
    else if (r.reason && !/^No stress signal/.test(r.reason)) t = why(r);
    else t = (cls === 'ok' && RULES[st].okNoVeg && /^no /.test(vegWords(r)) ? RULES[st].okNoVeg : RULES[st][cls]);
    t = t.replace('{crop}', r.crop_label || r.crop).replace('{veg}', vegWords(r)).replace('{rain}', rainWords(r)).replace('{next}', r.next_harvest || 'not on the calendar');
    return { cls: cls, text: t, plain: plainWords(r) };
  }
  var TSRC = { fao: 'FAOSTAT', faostatTCL: 'FAOSTAT', icco: 'ICCO', wits: 'WITS', gapki: 'GAPKI', mpob: 'MPOB', wtex: 'WTEx' };
  /* How much a region matters: its share of the national crop area and the country's place in world trade. */
  function weight(r) {
    var row = (FSCrop.country(r.iso) || []).filter(function (x) { return x.crop === r.crop; })[0] || {}, t = row.trade, crop = r.crop_label || r.crop, cn = r.country || cty(r.iso), out = [];
    if (r.share_of_national != null) out.push(pcs(r.share_of_national) + ' of ' + cn + '\'s ' + crop + ' area');
    if (t && t.exports_share >= 1) out.push(cn + ' ships ' + pcs(t.exports_share) + ' of world ' + crop + ' exports');
    else if (t && t.imports_dependency >= 10) out.push(cn + ' imports ' + Math.round(t.imports_dependency) + '% of its ' + crop + ' use');
    else if (t) out.push('little traded, so a domestic supply question');
    return { text: out.join('; '), src: t ? (TSRC[t.source] || 'USDA') + (t.year ? ' ' + t.year : '') : '' };
  }

  /* Line 1: what the crops say now. */
  function cropsLine(iso, rows) {
    var cn = cty(iso), n = rows.length;
    if (!n) return { html: 'No growing area of ' + esc(cn) + ' is covered, so crop condition is unchecked.', off: false };
    var fl = rows.filter(function (r) { return FLAG[r.level]; });
    var link = function (r) { return r ? '<button type="button" class="fsr-go fsc-in" data-satq="' + esc(r.id) + '">' + esc(r.place || r.area) + '</button>' : ''; };
    if (fl.length) {
      var top = fl[0], tr = FSCrop.region(top.driver) || regs(top)[0] || {}, im = implication(tr);
      return { off: false, html: lvHtml(top.level) + ' <b>' + FSCrop.cropLink(top.crop, cap(top.crop_label || top.crop)) + '</b> in ' + link(tr) + (tr.share_of_national != null ? ' (' + pcs(tr.share_of_national) + ' of area)' : '') + ': ' + esc(low(im.text)) +
        ' <span class="fsc-q">' + (fl.length > 1 ? fl.length + ' of ' + n + ' crops flagged.' : (n > 1 ? 'Other ' + (n - 1) + ' crop' + (n > 2 ? 's' : '') + ' not flagged.' : '')) + '</span>' };
    }
    if (rows.every(offSeason)) {
      var h = span(rows.map(function (r) { return r.next_harvest; }));
      return { off: true, html: (n > 1 ? 'All ' + n + ' crops' : cap(rows[0].crop_label || rows[0].crop)) + ' off season: no crop in the field to read' + (h ? '; next harvests ' + esc(h) : '') + '.' };
    }
    var lead = rows.filter(function (r) { var m = FSCrop.region(r.driver); return m && SENS[m.stage]; }).sort(function (a, b) { return (b.share_covered || 0) - (a.share_covered || 0); })[0] || rows.filter(function (r) { return !offSeason(r); })[0] || rows[0];
    var lr = FSCrop.region(lead.driver) || regs(lead)[0] || {};
    return { off: false, html: n + ' crop' + (n > 1 ? 's' : '') + ' checked, none flagged. <b>' + FSCrop.cropLink(lead.crop, cap(lead.crop_label || lead.crop)) + '</b>, ' + link(lr) + ': ' + esc(low(implication(lr).text)) };
  }
  /* Line 2: the food supply. Staples imported (USDA PSD share of use, 10% or more) and from whom (FAOSTAT matrix), then
     what a flagged crop does to it. */
  function supplyLine(iso, c, rows) {
    var cn = cty(iso), tm = fx('countryTrade') ? countryTrade(iso) : null, yr = '', dep = [];
    if (c && fx('commodityTradeDependency')) [['wheat', 'Wheat'], ['rice', 'Rice'], ['maize', 'Maize']].forEach(function (p) {
      var v = null, b = ''; try { v = commodityTradeDependency(c, p[1]); b = fx('commodityTradeBasis') ? commodityTradeBasis(c, p[1]) : ''; } catch (e) { v = null; }
      if (v == null || v < 10 || !/^psd/.test(b || '')) return;
      /* 2026-12-20: suppliers only with their coverage (js/fs-trade.js). Under 50% traced, no share is stated. */
      var R = window.FSTrade && tm ? FSTrade.row(c, p[0], 'import') : null, par = '';
      if (R && R.year) yr = R.year;
      if (R && R.canState) {
        var ps = R.partners.filter(function (q) { return q.share >= 0.05; }).slice(0, 2);
        if (ps.length) par = ' (' + ps.map(function (q) { return ctyA(q.iso, q.name) + ' ' + FSTrade.pct(q.share) + (q.kind === 'modelled' ? ' modelled' : ''); }).join(', ') + (R.cov < 0.9 ? '; partners known for ' + FSTrade.pct(R.cov) : '') + ')';
      } else if (R && R.partners.length) par = ' (main suppliers unknown: ' + (R.cov == null ? 'only exporters reported' : 'reported trade covers ' + FSTrade.pct(R.cov)) + ')';
      dep.push(Math.round(v) + '% of its ' + p[0] + par);
    });
    var out = [];
    if (dep.length) out.push(esc(cn) + ' imports ' + dep.join(', ') + '.');
    else if (c && typeof c.net === 'number' && isFinite(c.net)) out.push(esc(cn) + ' is a net food ' + (c.net < 0 ? 'importer' : 'exporter') + ' ($' + (Math.abs(c.net) >= 1000 ? (Math.abs(c.net) / 1000).toFixed(1) + 'B' : Math.round(Math.abs(c.net)) + 'M') + ') and imports under 10% of its wheat, rice and maize.');
    var fl = rows.filter(function (r) { return FLAG[r.level]; }), hit = null;
    fl.some(function (r) { var t = r.trade || {}, k = r.crop_label || r.crop;
      if (t.exports_share >= 5) hit = 'It ships ' + pcs(t.exports_share) + ' of world ' + k + ' exports: a short crop here tightens world supply.';
      else if (t.imports_dependency >= 10) hit = 'A short ' + k + ' crop adds to an import need already at ' + Math.round(t.imports_dependency) + '% of use.';
      else hit = cap(k) + ' is little traded: a short crop stays in local markets and prices.';
      return true; });
    out.push(hit ? esc(hit) : rows.length ? 'No flagged crop adds to that import need now.' : '');
    return { html: out.filter(Boolean).join(' '), year: yr };
  }
  /* Line 3: the score. The crop-condition term fills Climate's headroom (js/fdrs.js: climate + crop x (100 - climate) / 100),
     so its effect is the score with Climate as computed minus the score with Climate before the crop term. */
  function scoreLine(iso, c) {
    var cn = cty(iso);
    if (!c) return { html: '', pts: null };
    var cc = c.crop_condition, F = window.FoodShieldScore;
    if (!(typeof cc === 'number' && isFinite(cc))) return { html: 'No crop-condition term: no food-crop region read in ' + esc(cn) + ', so crops leave its score' + (c.fdrs != null ? ' of ' + esc(c.fdrs) : '') + ' unchanged.', pts: null };
    /* 2026-12-20: the term is built from the same crop_signals.json regions as the lines above (scripts/_crop_condition.py),
       so the count note that flagged the early-warning rows as a different set is gone. */
    var cv = Array.isArray(c.c) ? c.c.slice() : null, after = cv ? cv[4] : null, src = '';
    if (!F || !cv || typeof after !== 'number' || !isFinite(after) || cc >= 100) return { html: 'Crop condition ' + Math.round(cc) + '/100 feeds the Climate part of the score.' + src, pts: null };
    var before = Math.max(0, (after - cc) / (1 - cc / 100)), cv0 = cv.slice(); cv0[4] = before;
    var d1 = F.decomposition(cv, c._sce), d0 = F.decomposition(cv0, c._sce), pts = (d1.base + d1.amp) - (d0.base + d0.amp);
    var w = d1.weights[4] / (d1.observedWeight > 0 && d1.observedWeight < 1 ? d1.observedWeight : 1);
    var html = pts < 0.05 ? 'Crop condition ' + Math.round(cc) + '/100: crops add nothing to the score' + (c.fdrs != null ? ' of ' + esc(c.fdrs) : '') + '.'
      : 'Crop condition ' + Math.round(cc) + '/100 lifts Climate from ' + Math.round(before) + ' to ' + Math.round(after) + '; Climate weighs ' + Math.round(w * 100) + '%, so crops add ' + pts.toFixed(1) + (c.fdrs != null ? ' of the ' + esc(c.fdrs) + ' points' : ' points') + '.';
    return { html: html + src, pts: pts };
  }
  /* Season strips, one per crop: the "show, don't list" of an off-season country. */
  function strips(rows, max) {
    var list = rows.slice(0, max || rows.length).map(function (row) { var m = FSCrop.region(row.driver) || regs(row)[0]; return m && m.season_strip ? [row, m] : null; }).filter(Boolean);
    if (!list.length) return '';
    return '<div class="fsc-sea">' + list.map(function (x) { return '<span class="fsc-sea-c">' + FSCrop.cropLink(x[0].crop, cap(x[0].crop_label || x[0].crop)) + '</span>' + strip(x[1].season_strip) +
      '<span class="fsc-sea-h">' + esc(x[1].stage === 'harvest' ? 'harvest now' : x[0].next_harvest ? 'harvest ' + x[0].next_harvest : x[1].stage || '') + '</span>'; }).join('') + '</div>' +
      '<p class="fsc-foot fsc-key">' + ['p', 'g', 'f', 'h'].map(function (k) { return '<i style="background:' + STAGE[k][1] + '"></i>' + STAGE[k][0]; }).join(' ') + ', bar = today</p>';
  }
  /* now(iso, c, opts): {html, crops, supply, score, off}. opts.strips: always draw strips (max rows); otherwise only when
     every crop is off season. c defaults to byISO(iso). */
  function now(iso, c, opts) {
    opts = opts || {}; c = c || (fx('byISO') ? byISO(iso) : null);
    if (!ok()) return null;
    var rows = sorted(iso), L1 = cropsLine(iso, rows), L2 = supplyLine(iso, c, rows), L3 = scoreLine(iso, c);
    var asof = rows.map(function (r) { return r.as_of || ''; }).sort().pop();
    /* opts.noScore: the map panel shows the score line under its Crop condition bar already. */
    var li = [['Crops', L1.html], ['Food supply', L2.html], ['Risk score', opts.noScore ? '' : L3.html]].filter(function (x) { return x[1]; });
    var src = [asof ? 'crop readings observed, as of ' + day(asof) : '', L2.year ? 'trade FAOSTAT ' + L2.year + ' and USDA PSD' : 'trade shares USDA PSD', L3.html ? 'score modelled' : ''].filter(Boolean).join('; ');
    var html = '<dl class="fsc-imp">' + li.map(function (x) { return '<dt>' + x[0] + '</dt><dd>' + x[1] + '</dd>'; }).join('') + '</dl>' +
      ((opts.strips || L1.off) && rows.length ? strips(rows, opts.strips || 6) : '') + (opts.noSrc ? '' : '<p class="fsc-foot">' + esc(cap(src)) + '.</p>');
    return { html: html, crops: L1.html, supply: L2.html, score: L3.html, off: L1.off, rows: rows, src: src };
  }
  window.FSSatCrops = { ok: ok, brief: brief, strip: strip, stage: STAGE, now: now, implication: implication, weight: weight, plain: function (r) { return implication(r).plain; }, rules: RULES, lv: function (lv) { return ok() ? lvHtml(lv) : ''; } };
})();
