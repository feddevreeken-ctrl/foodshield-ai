/* FoodShield - crop-led blocks for the satellite country and region reports (2026-12-15).
   Owner: "in satellite the country reports need to be improved ... throughout the crop data needs to be better".
   js/fs-sat-report.js calls these to lead with the verdict (level + reason), then each crop in the country (stage,
   harvest, each signal with its as-of date and basis, El Nino labelled modelled or published, local price), then what it
   means for trade. Every level, reason and number comes from window.FSCrop (data/crop_signals.json); nothing is scored
   here, so the report says the same as the Early warning map and the rails. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var day = function (s) {
    s = String(s || ''); if (!s) return 'n/a';
    var d = new Date((s.length === 7 ? s + '-01' : s.slice(0, 10)) + 'T00:00:00Z'); if (isNaN(d)) return s;
    return (s.length === 7 ? '' : d.getUTCDate() + ' ') + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
  };
  var ORD = { alert: 0, warning: 1, watch: 2, none: 3, no_data: 4 }, FLAG = { alert: 1, warning: 1, watch: 1 };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var sgn = function (v, dp) { return (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(v).toFixed(dp || 0); };
  var ok = function () { return !!(window.FSCrop && FSCrop.region && !(FSCrop.error && FSCrop.error())); };

  var CSS = '.fsc-v{display:flex;align-items:center;gap:8px;margin-top:8px;}.fsc-v b{font-size:13px;}' +
    '.fsc-why{margin:5px 0 2px;font-size:12.5px;line-height:1.5;color:var(--t1);}' +
    '.fsc-fdrs{font-size:11px;color:var(--t-meta);margin:4px 0 0;}' +
    '.fsc-crop{padding:8px 0;border-top:1px dashed var(--b1);}.fsc-crop:first-of-type{border-top:0;padding-top:2px;}' +
    '.fsc-ch{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;}.fsc-ch b{font-weight:600;font-size:12.5px;}' +
    '.fsc-sub{font-size:11px;color:var(--t2);margin-top:3px;}' +
    '.fsc-sig{list-style:none;margin:6px 0 0;padding:0;display:grid;gap:3px;}' +
    '.fsc-sig li{display:grid;grid-template-columns:62px minmax(0,1fr);gap:6px;font-size:11.5px;line-height:1.4;color:var(--t1);}' +
    '.fsc-sig em{font-style:normal;color:var(--t-meta);font-size:10.5px;padding-top:1px;}' +
    '.fsc-sig small{display:block;font-size:10.5px;color:var(--t-meta);}.fsc-sig small a{color:var(--accent);}' +
    '.fsc-sig .fssat-basis{margin-left:5px;vertical-align:1px;}' +
    '.fsr-fold{border-top:1px solid var(--b1);padding:7px 0 2px;}.fsr-fold>summary{cursor:pointer;font:500 10px/1.3 "Geist Mono",monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--t-meta);padding:2px 0 6px;}' +
    '.fsr-fold>summary:hover{color:var(--t1);}.fsr-fold[open]>summary{color:var(--t2);}' +
    '.fsc-more>summary{cursor:pointer;font-size:11px;color:var(--accent);margin-top:5px;}';
  (function () { var st = document.createElement('style'); st.id = 'fs-sat-crops-styles'; st.textContent = CSS; document.head.appendChild(st); })();

  function basis(b) {
    var t = b === 'modelled' ? 'Modelled' : b === 'published' ? 'Published' : 'Observed';
    return '<span class="fssat-basis is-' + (b === 'observed' ? 'observed' : 'modelled') + '">' + t + '</span>';
  }
  var src = function (x, txt) { return '<small>' + (x.url && /^https?:/.test(x.url) ? '<a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(txt) + '</a>' : esc(txt)) + ', as of ' + esc(day(x.as_of)) + basis(x.basis) + '</small>'; };
  /* One line per signal of a region: what it read, then source, date and basis. */
  function signals(r) {
    var s = r.signals || {}, out = [], li = function (k, txt, x, from) { out.push('<li><em>' + k + '</em><span>' + txt + src(x, from) + '</span></li>'); };
    var v = s.vhi;
    if (v && v.basis !== 'no_data' && v.value != null) li('Vegetation', 'VHI ' + Math.round(v.value) + ', ' + esc(v.label) + (v.trend_4w != null ? ', ' + sgn(v.trend_4w) + ' in 4 weeks' : '') + (v.weeks_stressed ? '; stressed ' + v.weeks_stressed + ' week' + (v.weeks_stressed > 1 ? 's' : '') + ' running' : ''), v, 'NOAA STAR VHI');
    var rn = s.rain;
    if (rn && rn.basis !== 'no_data' && (rn.pct_of_normal != null || rn.spi_30d != null)) li('Rain', (rn.pct_of_normal != null ? rn.pct_of_normal + '% of normal ' + esc(rn.window || '') : '') + (rn.spi_30d != null ? (rn.pct_of_normal != null ? '; ' : '') + 'last 30 days ' + esc(rn.label || '') + ' (SPI ' + sgn(rn.spi_30d, 1) + ')' : ''), rn, 'CHIRPS');
    var so = s.soil;
    if (so && so.basis !== 'no_data' && so.value_text) li('Soil', esc(so.value_text) + (so.fired ? ' (flagged)' : ''), so, 'ERA5 root zone');
    var h = s.heat;
    if (h && h.basis !== 'no_data' && h.value_text) li('Heat', esc(h.value_text) + (h.fired ? ' (flagged)' : ''), h, 'ERA5');
    var f = s.forecast;
    if (f && f.basis) { var fx = ['dry', 'wet', 'heat'].filter(function (k) { return f[k] && f[k].fired; }); if (fx.length) li('Next 46 d', fx.map(function (k) { return esc(f[k].value_text); }).join('; '), f, 'ECMWF EC46'); }
    var e = s.enso;
    if (e && e.change_pct != null) li('El Niño', sgn(e.change_pct, 1) + '% yield' + (e.range_90 ? ' (90% range ' + sgn(e.range_90[0], 1) + ' to ' + sgn(e.range_90[1], 1) + ')' : '') + (e.harvest ? ', harvest ' + esc(e.harvest) : '') + (e.basis === 'published' ? '. Published average, not a forecast' : '. Model fit, pattern-consistent, not attributed'), e, e.basis === 'published' ? 'Published study' : 'FoodShield El Niño model');
    var p = s.price;
    if (p && p.change_pct != null) li('Price', 'Local price ' + sgn(p.change_pct, 1) + '% on the year' + (p.real_change_pct != null ? ' (' + sgn(p.real_change_pct, 1) + '% after inflation)' : '') + (p.series ? '; ' + esc(p.series) : ''), p, 'FAO FPMA');
    return out.length ? '<ul class="fsc-sig">' + out.join('') + '</ul>' : '<p class="fsr-e">No signal reading for this region.</p>';
  }
  var regs = function (row) { return (row.regions || []).map(FSCrop.region).filter(Boolean).sort(function (a, b) { return ORD[a.level] - ORD[b.level]; }); };
  function regionTail(r) {
    return ' · ' + esc(r.stage || 'stage n/a') + (r.share_of_national != null ? ' · ' + esc(r.share_of_national) + '% of national area' : '');
  }
  function sorted(iso) { return FSCrop.country(iso).slice().sort(function (a, b) { return ORD[a.level] - ORD[b.level] || (b.share_covered || 0) - (a.share_covered || 0); }); }

  /* Verdict: the focus region's level and reason, else the worst crop's; then the FDRS line as context. */
  function verdict(iso, focus, cname, fdrsLine) {
    if (!ok()) return null;
    var fr = focus && FSCrop.region(focus), rows = sorted(iso), top = fr || rows[0];
    if (!top) return '<p class="fsr-lede"><b>' + esc(cname) + '</b>: no covered crop region, so no crop level.</p>' + fdrsLine;
    var flagged = rows.filter(function (r) { return FLAG[r.level]; });
    var title = fr ? cap(fr.crop_label) + ', ' + fr.area : (FLAG[top.level] ? cap(top.crop_label) + ', the crop in most trouble here' : 'No crop flagged in ' + cname);
    var tail = fr ? '' : (flagged.length > 1 ? '<p class="fsr-s">' + flagged.length + ' crops flagged here; each is below.</p>' : '');
    return '<div class="fsc-v">' + FSCrop.chip(top) + '<b>' + esc(title) + '</b></div><p class="fsc-why">' + esc(top.reason || '') + '</p>' + tail + fdrsLine;
  }
  /* Each crop: level, harvest, the worst (or focus) region's signals; other regions folded. */
  function crops(iso, focus) {
    if (!ok()) return null;
    /* The verdict already gives the reason of its crop (the focus region's crop, else the worst): not said twice. */
    var rows = sorted(iso), fr = focus && FSCrop.region(focus), said = fr ? fr.crop : (rows[0] && rows[0].crop);
    if (!rows.length) return '<p class="fsr-e">No covered crop region in this country.</p>';
    return rows.map(function (row) {
      var rs = regs(row), main = rs.filter(function (r) { return r.id === focus; })[0] || rs[0], rest = rs.filter(function (r) { return r !== main; });
      var sub = [row.next_harvest ? 'Harvest ' + esc(row.next_harvest) : '', row.share_covered != null ? 'covered regions hold ' + esc(Math.round(row.share_covered)) + '% of its area' : ''].filter(Boolean).join(' · ');
      return '<div class="fsc-crop"><div class="fsc-ch">' + FSCrop.chip(row) + '<b>' + esc(cap(row.crop_label || row.crop)) + '</b></div>' +
        (sub ? '<div class="fsc-sub">' + sub + '</div>' : '') + (FLAG[row.level] && row.crop !== said ? '<p class="fsc-why">' + esc(row.reason || '') + '</p>' : '') +
        (main ? '<div class="fsc-sub"><button type="button" class="fsr-go" data-satq="' + esc(main.id) + '">' + esc(main.area) + '</button>' + regionTail(main) + '</div>' + signals(main) : '') +
        (rest.length ? '<details class="fsc-more"><summary>' + rest.length + ' more region' + (rest.length > 1 ? 's' : '') + '</summary>' + rest.map(function (r) { return '<div class="fsc-sub" style="margin-top:8px">' + FSCrop.chip(r) + ' <button type="button" class="fsr-go" data-satq="' + esc(r.id) + '">' + esc(r.area) + '</button>' + regionTail(r) + '</div>' + signals(r); }).join('') + '</details>' : '') + '</div>';
    }).join('');
  }
  /* What it means: per crop, from the published trade fields (USDA PSD). Conditional, never a forecast. */
  function means(iso, cname) {
    if (!ok()) return null;
    var rows = sorted(iso), fl = rows.filter(function (r) { return FLAG[r.level]; }), use = fl.length ? fl : rows.slice(0, 3);
    if (!use.length) return '';
    var li = use.map(function (r) {
      var t = r.trade || {}, c = r.crop_label || r.crop, ex = t.exports_share || 0, im = t.imports_dependency || 0, yr = t.year ? ' (USDA PSD ' + esc(t.year) + ')' : '';
      var who = ex >= 5 ? 'less ' + c + ' to export: ' + esc(cname) + ' ships ' + Math.round(ex) + '% of world ' + c + ' exports, so importers and the world price feel it'
        : im >= 10 ? esc(cname) + ' already imports ' + Math.round(im) + '% of its ' + c + ' use, so a smaller crop raises its import bill'
        : 'mainly a domestic-supply loss; little ' + c + ' is traded' + (ex >= 1 ? ' (' + Math.round(ex) + '% of world exports)' : '');
      return '<li><b>' + esc(cap(c)) + '</b>: ' + (FLAG[r.level] ? 'if this lasts to harvest, ' : 'if a problem came, ') + who + yr + '.</li>';
    });
    return '<ul class="fsr-ul">' + li.join('') + '</ul>';
  }
  function sources() {
    if (!ok()) return '';
    return '<li>Crop levels and reasons: FoodShield crop-signal rules over NOAA STAR VHI, CHIRPS, ERA5, ECMWF EC46, FAO FPMA, the FoodShield El Niño model and published El Niño studies. Observed readings set a level; modelled and published ones only add weight.</li>';
  }
  window.FSSatCrops = { ok: ok, verdict: verdict, crops: crops, means: means, sources: sources };
})();
