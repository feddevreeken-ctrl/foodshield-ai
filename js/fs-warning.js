/* FoodShield - Early warning tab shell and "Start from today's warnings" scenario preset (2026-12-14).
   2026-12-21 round 8: the tab leads with the flagged-crop list from data/crop_signals.json (window.FSCrop), counted by
   fsFlaggedHarvests so the number matches the Now strip and the map rail. The satellite readings summary reads the same
   file's growing regions. The 56-row early_warning.json table (#ew-root, renderEarlyWarning in index.html) sits in a fold;
   this file still loads it for the scenario preset. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var fmtDate = function (s) { var d = new Date(String(s).slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? String(s) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var EW = { data: null, err: null, p: null };
  function loadEw() {
    if (EW.p) return EW.p;
    EW.p = fetch('data/early_warning.json').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (j) {
      var d = (j && j.data) || j; if (!d || !Array.isArray(d.rows)) throw new Error('no rows'); EW.data = d; return d;
    }).catch(function (e) { EW.err = String(e.message || e); EW.p = null; return null; });
    return EW.p;
  }
  var CS = { d: null, err: null };
  function loadCs() {
    if (CS.d) return Promise.resolve(CS.d);
    /* FSCrop loads at the end of the body: wait for it (up to 5 s) rather than report a failed load. */
    var ready = function (n) { return window.FSCrop && typeof FSCrop.load === 'function' ? Promise.resolve(true) : n > 20 ? Promise.resolve(false) : new Promise(function (ok) { setTimeout(function () { ok(ready(n + 1)); }, 250); }); };
    return ready(0).then(function (ok) { if (!ok) { CS.err = 'crop-signal module missing'; return null; } return FSCrop.load(); }).then(function (d) { CS.d = d; return d; }, function (e) { CS.err = String((e && e.message) || e); return null; });
  }

  /* ---------- flagged crops (one crop = one crop in one country, a country_crops row) ---------- */
  var ORD = { alert: 0, warning: 1, watch: 2, none: 3, no_data: 4 };
  var LV = ['alert', 'warning', 'watch'];
  var SHOW = 12;
  var regionOfRow = function (row) {
    var rs = [row.driver].concat(row.regions || []).filter(Boolean).map(FSCrop.region).filter(Boolean);
    var drv = rs[0] && rs[0].id === row.driver ? rs[0] : null;
    if (drv) return drv;
    return rs.sort(function (a, b) { return ORD[a.level] - ORD[b.level] || (b.share_of_national || 0) - (a.share_of_national || 0); })[0] || null;
  };
  /* "Lunda Norte (main maize province)" -> "Lunda Norte" */
  var plain = function (s) { return String(s || '').replace(/\s*\((?:main|second|further)\b[^()]*\)/g, '').trim(); };
  /* One clause: the first part of the reason that says what was read. The "one signal" note becomes a tag and the
     harvest month has its own column, so both are dropped here. */
  function clause(reason) {
    var t = String((window.FSEffect && FSEffect.noChance ? FSEffect.noChance(reason) : reason) || '').replace(/^[^:]*\(\d+(\.\d+)?% of crop area\):\s*/, '');
    var parts = t.split(/;\s+/).map(function (x) { return x.trim(); }).filter(function (x) { return x && !/^rests on one signal/i.test(x) && !/ harvest [A-Z][a-z]{2}/.test(x) && !/^\d+ of \d+ regions flagged/.test(x); });
    var c = parts.slice(0, /rests on one signal/i.test(t) ? 1 : 2).filter(function (x) { return !/^El Niño|not scored/.test(x); }).join('; ').replace(/[.\s]+$/, '');
    return c ? cap(c) + '.' : '';
  }
  var cname = function (iso, reg) { var c = typeof byISO === 'function' ? byISO(iso) : null; return (c && c.name) || (reg && reg.country) || iso; };
  function icon(lv) { return window.FSWarnMap && FSWarnMap.icon ? FSWarnMap.icon(lv, 13) : ''; }
  /* 2026-12-22 (owner: improve the tab and what it says): one row per place and level, with its crops together (the same
     place used to come back once per crop), the reading in one sentence, the two gauges of the map rail, and the harvest it
     puts at risk. The three level tiles, the crop and the part-of-the-world menus filter the list. */
  var F = { lv: '', crop: '', zone: '', all: false };
  var zoneOf = function (iso) { return window.FSSatRail && FSSatRail.zoneOf ? FSSatRail.zoneOf(iso) : ''; };
  var cropOf = function (row) { return row.crop_label || String(row.crop || '').replace(/_/g, ' '); };
  function places(rows) {
    var g = {}, out = [];
    rows.forEach(function (row) {
      var reg = regionOfRow(row), k = row.iso + '|' + (reg ? plain(reg.place || reg.area) : row.crop) + '|' + row.level;
      if (!g[k]) out.push(g[k] = { iso: row.iso, level: row.level, reg: reg, rows: [] });
      g[k].rows.push({ row: row, reg: reg });
    });
    return out;
  }
  /* The chance beside each crop of a place; "not tested" where the list is ordered by the usual chance instead. */
  var chanceTag = function (g) { var E = window.FSEffect; if (!g || !E || !E.hasChance || !E.hasChance()) return ''; var c = g.chance; return '<b class="ew-cl-ch">' + (c && c.tested && c.pct != null ? E.chanceText([g]).replace('Poor harvest chance ', '') + ' poor-harvest chance' : 'chance not tested') + '</b>'; };
  function itemHtml(p) {
    var reg = p.reg, cty = typeof fsCountryLink === 'function' ? fsCountryLink(p.iso, cname(p.iso, reg)) : esc(cname(p.iso, reg));
    var crops = p.rows.map(function (x) {
      var g = x.reg, sh = g && g.share_of_national != null ? ' <small>' + Math.round(g.share_of_national) + '% of national area</small>' : '';
      return '<li>' + (FSCrop.cropLink ? FSCrop.cropLink(x.row.crop, cropOf(x.row)) : esc(cropOf(x.row))) + sh + chanceTag(g) + '</li>';
    }).join('');
    var says = []; p.rows.forEach(function (x) { var t = clause((x.reg && x.reg.reason) || x.row.reason); if (t && says.indexOf(t) < 0) says.push(t); });
    var hv = []; p.rows.forEach(function (x) { var t = x.row.next_harvest ? 'Harvest ' + x.row.next_harvest : (x.reg && x.reg.perennial ? 'Year-round crop' : ''); if (t && hv.indexOf(t) < 0) hv.push(t); });
    var one = reg && reg.score && reg.score.one_signal ? '<small title="The level rests on one observed signal family">Based on one signal</small>' : '';
    if (reg && reg.approximate_place) one += '<small title="' + esc(reg.share_source) + '">Approximate place</small>';
    return '<li class="ew-cl-it is-' + esc(p.level) + '">' +
      '<div class="ew-cl-n">' + icon(p.level) + '<span>' + (reg ? '<a class="ew-cl-pl" href="/?tab=map&amp;region=' + encodeURIComponent(reg.id) + '" data-satgo="' + esc(reg.id) + '">' + esc(plain(reg.place || reg.area)) + '</a>' : '') + '<span class="ew-cl-c">' + cty + '</span></span></div>' +
      '<ul class="ew-cl-crops">' + crops + '</ul>' +
      '<div class="ew-cl-r">' + says.map(esc).join(' ') + one + '</div>' +
      '<div class="ew-cl-m">' + (reg && window.FSSatRail && FSSatRail.gauges ? FSSatRail.gauges(reg) : '') + '</div>' +
      '<div class="ew-cl-h">' + (reg && reg.stage && reg.stage !== 'year-round' ? '<b>' + (reg.dormant ? 'Winter rest' : esc(cap(reg.stage))) + '</b>' : '') + hv.map(esc).join('<br>') + '</div></li>';
  }
  /* What drives the flags, counted over the flagged crops by the reading families that fired. */
  var FAMILY = { veg: 'plants under stress', heat: 'heat' };
  function drivers(rows) {
    var n = {};
    rows.forEach(function (r) {
      var g = regionOfRow(r); if (!g) return;
      ((g.score && g.score.families) || []).forEach(function (f) {
        var t = f === 'rain' ? (g.score.direction === 'wet' ? 'too much rain' : 'too little rain') : f === 'soil' ? (g.score.direction === 'wet' ? 'wet soil' : 'dry soil') : FAMILY[f];
        if (t) n[t] = (n[t] || 0) + 1;
      });
    });
    return Object.keys(n).sort(function (a, b) { return n[b] - n[a]; }).map(function (t) { return t + ' (' + n[t] + ')'; });
  }
  /* What moved since about a week ago (data.changes, crop_level_history.json). Silent until there is an older day to compare with. */
  function changesHtml(d) {
    var c = d.changes; if (!c || !c.since || !(c.raised.length + c.lowered.length + c.lost)) return '';
    var li = function (x) { var g = FSCrop.region(x.id); return g ? '<li>' + icon(x.to) + '<a href="/?tab=map&amp;region=' + encodeURIComponent(x.id) + '" data-satgo="' + esc(x.id) + '">' + esc(cropOf(g)) + ', ' + esc(plain(g.place || g.area)) + ', ' + esc(g.country || g.iso) + '</a> ' + esc(FSCrop.word[x.from] || x.from) + ' to ' + esc(FSCrop.word[x.to] || x.to) + '</li>' : ''; };
    var part = function (t, a) { return a.length ? '<div><b>' + t + ' (' + a.length + ')</b><ul>' + a.slice(0, 5).map(li).join('') + '</ul></div>' : ''; };
    return '<h3 class="ew-cl-h3">What changed since ' + esc(fmtDate(c.since)) + '</h3><div class="ew-chg">' + part('Worse', c.raised) + part('Better', c.lowered) + '</div>' + (c.lost ? '<p class="ew-cl-lead">' + c.lost + (c.lost === 1 ? ' flag' : ' flags') + ' went because the reading is missing. That is not an improvement.</p>' : '');
  }
  /* 2026-12-24 court: a level is only useful with its record. Rules replayed over 1983-2024 (level_track_record.json). */
  function trackHtml(T) {
    if (!T) return '';
    var w = T.levels.warning, a = T.levels.alert, cs = Object.keys(T.by_crop).map(function (k) { return Object.assign({ k: k }, T.by_crop[k]); }).sort(function (x, y) { return (y.poor_pct - y.usual_pct) - (x.poor_pct - x.usual_pct); });
    var nm = function (k) { return cap((FSCrop.crop(k) || {}).label || k.replace(/_/g, ' ')); }, no = cs.filter(function (c) { return !c.works; }).map(function (c) { return nm(c.k).toLowerCase(); });
    var row = function (c) { return '<tr><th scope="row">' + esc(nm(c.k)) + '</th><td><span class="ew-tr-b" aria-hidden="true"><i style="width:' + c.poor_pct + '%"></i><u style="left:' + c.usual_pct + '%"></u></span></td><td>' + c.poor_pct + '</td><td>' + c.usual_pct + '</td><td>' + (c.works ? 'Yes' : 'No') + '</td></tr>'; };
    return '<h3 class="ew-cl-h3">How often it was right</h3><ul class="ew-bul ew-tr-l"><li>Rules replayed on rain and plant readings over ' + T.years[0] + '-' + T.years[1] + ': after a Warning <b>' + w.poor_pct + ' of 100</b> national harvests ended more than 5% below trend, after an Alert <b>' + a.poor_pct + ' of 100</b>. Usual is ' + T.usual_pct + '.</li>' +
      '<li>It misses most poor harvests: Warning and Alert came before ' + T.caught_pct + ' of every 100.</li>' + (no.length ? '<li>No proven record for ' + esc(no.join(', ').replace(/, ([^,]*)$/, ' and $1')) + '.</li>' : '') + '</ul>' +
      '<details class="ew-fold"><summary>The record by crop, and what it leaves out</summary><div class="ew-tr-w"><table class="ew-tr"><thead><tr><th scope="col">Crop</th><th scope="col">Poor harvests per 100 seasons at Warning or Alert (line: usual)</th><th scope="col">Flagged</th><th scope="col">Usual</th><th scope="col">Better than chance</th></tr></thead><tbody>' + cs.map(row).join('') + '</tbody></table></div>' +
      '<ul class="ew-bul"><li>' + T.seasons.toLocaleString('en-GB') + ' seasons of ' + T.pairs + ' country crops, against official FAOSTAT yields. Alert is rare: ' + a.seasons + ' seasons.</li><li>Only rain and plant health have a record this long. Soil, hot days, floods and forecasts are not tested, nor are single regions.</li>' +
      '<li>Some stage weights were set on these same harvests. Without them Alert was right in ' + T.untuned.alert.poor_pct + ' of 100, on only ' + T.untuned.alert.seasons + ' seasons.</li></ul></details>';
  }
  /* 2026-12-25: the tested record of the flags (data.chance_record). Replaces trackHtml when the file carries it. */
  function recordHtml(R) {
    var n10 = function (caught) { return Math.round((100 - caught) / 10); }, past = R.past_only, mon = R.by_months || [];
    var nm = function (k) { return cap((FSCrop.crop(k) || {}).label || k.replace(/_/g, ' ')); };
    /* right_pct is compared with the usual chance in the flagged regions, not with that of all regions. */
    var usual = function (o) { return o.flags_usual_pct != null ? ' In those same regions ' + o.flags_usual_pct + ' is usual.' : ''; };
    var none = (R.no_skill_countries || []).map(function (iso) { var c = typeof byISO === 'function' ? byISO(iso) : null; return (c && c.name) || iso; });
    var table = function (head, rows, label) { return '<div class="ew-tr-w"><table class="ew-tr" aria-label="' + label + '"><thead><tr>' + head.map(function (h) { return '<th scope="col">' + h + '</th>'; }).join('') + '</tr></thead><tbody>' + rows + '</tbody></table></div>'; };
    var crops = Object.keys(R.by_crop || {}).sort().map(function (k) { var c = R.by_crop[k]; return '<tr><th scope="row">' + esc(nm(k)) + '</th><td>' + (c.right_pct != null ? c.right_pct + '%' : '-') + '</td><td>' + (c.usual_pct != null ? c.usual_pct + '%' : '-') + '</td><td>' + (c.flags != null ? c.flags.toLocaleString('en-GB') : '-') + '</td><td>' + (c.works ? 'Yes' : 'No') + '</td></tr>'; }).join('');
    return '<h3 class="ew-cl-h3" id="ew-record">How often it was right</h3><ul class="ew-bul ew-tr-l">' +
      '<li>After a Warning or Alert one month before harvest, the harvest was poor <b>' + R.right_pct + ' times in 100</b>.' + usual(R) + '</li>' +
      '<li><b>About ' + n10(R.caught_pct) + ' in 10 poor harvests got no flag.</b></li>' +
      (past ? '<li>Stricter test, ' + past.years[0] + '-' + past.years[1] + ' judged from earlier years only: right ' + past.right_pct + ' times in 100' + (past.flags_usual_pct != null ? ', where ' + past.flags_usual_pct + ' is usual' : '') + ', and about ' + n10(past.caught_pct) + ' in 10 poor harvests got no flag.</li>' : '') +
      (R.every_crop ? '<li>These figures are for the crops and countries where flags proved useful. Over every crop tested, flags were right ' + R.every_crop.right_pct + ' times in 100, where ' + R.every_crop.flags_usual_pct + ' is usual.</li>' : '') +
      '<li>Poor means a yield more than 10% below the region\'s trend. ' + R.regions.toLocaleString('en-GB') + ' regions, ' + R.seasons.toLocaleString('en-GB') + ' seasons, ' + R.years[0] + '-' + R.years[1] + '.</li></ul>' +
      '<details class="ew-fold"><summary>The record by months and by crop</summary>' + (mon.length ? table(['Months before harvest', 'Flags right', 'Usual there', 'Poor harvests flagged'], mon.map(function (m) { return '<tr><th scope="row">' + (m.months ? m.months : 'Harvest under way') + '</th><td>' + m.right_pct + '%</td><td>' + (m.flags_usual_pct != null ? m.flags_usual_pct + '%' : '-') + '</td><td>' + m.caught_pct + '%</td></tr>'; }).join(''), 'Record by months before harvest') : '') +
      (crops ? table(['Crop', 'Flags right', 'Usual', 'Flags', 'Works'], crops, 'Record by crop') + '<p class="ew-cl-lead">Works: the flags did better than the usual chance.' + (none.length ? ' No better than usual in ' + esc(none.join(', ')) + '.' : '') + '</p>' : '') + '</details>' +
      '<p class="ew-tr-src">' + (R.source ? esc(R.source) + '. ' : '') + (R.built ? 'Built ' + esc(fmtDate(R.built)) + '.' : '') + '</p>';
  }
  function renderCropList() {
    var el = document.getElementById('ew-crop-list'); if (!el) return;
    if (!el.innerHTML) el.innerHTML = '<p class="ew-cl-lead">Reading the crop signals…</p>';
    loadCs().then(function (d) {
      if (!d) { el.innerHTML = '<p class="ew-cl-lead">The crop-signal file did not load' + (CS.err ? ' (' + esc(CS.err) + ')' : '') + '. Nothing is shown rather than a guess.</p>'; return; }
      var f = typeof window.fsFlaggedHarvests === 'function' ? window.fsFlaggedHarvests(d) : null;
      var all = [];
      Object.keys(d.country_crops || {}).forEach(function (iso) { (d.country_crops[iso] || []).forEach(function (r) { if (r) all.push(Object.assign({ iso: iso }, r)); }); });
      var shareOf = function (r) { var g = regionOfRow(r); return (g && g.share_of_national) || 0; };
      /* 2026-12-22 (owner: "why is this different"): this list counted crops per country and the map growing regions, so the
         levels never matched. Both now count growing regions, each with its own level. */
      var chance = !!(window.FSEffect && FSEffect.hasChance && FSEffect.hasChance()), CR = d.chance_record;
      var flagged = d.regions.filter(function (r) { return ORD[r.level] <= 2; }).map(function (r) { return Object.assign({}, r, { driver: r.id }); }).sort(function (a, b) { var x = regionOfRow(a), y = regionOfRow(b);
        /* Same order as the answer line and the map rail (fsRankFlagged), so the first row here is the first one there. */
        return (chance ? FSEffect.byRisk(x, y) : 0) || ORD[a.level] - ORD[b.level] || (x && y && typeof window.fsRankFlagged === 'function' ? window.fsRankFlagged(x, y) : 0) || shareOf(b) - shareOf(a); });
      var asOf = (f && f.asOf) || fmtDate(d.as_of_date || ''), dr = drivers(flagged.filter(function (r) { return r.level !== 'watch'; }));
      var atHarvest = flagged.filter(function (r) { if (r.level === 'watch') return false; var g = regionOfRow(r); return g && g.stage === 'harvest'; }).length;
      var nLv = { alert: 0, warning: 0, watch: 0 }; flagged.forEach(function (r) { nLv[r.level]++; });
      var nNo = {}; flagged.forEach(function (r) { var g = regionOfRow(r); if (r.level !== 'watch' && !(g && g.chance && g.chance.tested)) nNo[r.level] = (nNo[r.level] || 0) + 1; });
      var lead = f ? '<b>' + (nLv.alert + nLv.warning) + ' of ' + d.regions.length.toLocaleString('en-GB') + ' growing regions are at Warning or Alert</b>, as of ' + esc(f.asOf) + '. Another ' + nLv.watch + ' are on Watch. ' +
          (dr.length ? 'Main cause' + (dr.length > 1 ? 's' : '') + ': ' + esc(dr.slice(0, 3).join(', ')) + '. ' : '') + (atHarvest ? atHarvest + (atHarvest === 1 ? ' is' : ' are') + ' being harvested now.' : '')
        : 'No crop is flagged in any covered country, as of ' + esc(asOf) + '.';
      var MEAN = d.meaning || {}, TR = d.track_record;
      /* A record is claimed only for crops that have one: none for a chosen crop without it. */
      var picked = F.crop && flagged.filter(function (r) { return cropOf(r) === F.crop; })[0], own = picked && CR && (CR.by_crop || {})[picked.crop];
      var tileRecord = function (lv) {
        if (!CR) return TR ? ' Poor harvest followed in ' + TR.levels[lv].poor_pct + ' of 100 past seasons.' : '';
        var l = (CR.levels || {})[lv];
        if (picked && !(own && own.works)) return ' No tested record for ' + esc(F.crop) + '.';
        return l && l.poor_pct != null ? ' Across crops with a tested record, ' + l.poor_pct + ' of 100 such seasons ended poor.' + (nNo[lv] ? ' ' + nNo[lv] + ' of these ' + nLv[lv] + ' regions have no tested chance.' : '') : '';
      };
      var tiles = f ? '<div class="ew-cl-tiles" role="group" aria-label="Filter by level">' + LV.map(function (lv) {
        return '<button type="button" data-ewf-lv="' + lv + '" aria-pressed="' + (F.lv === lv) + '">' + icon(lv) + '<b>' + nLv[lv] + '</b><span>' + esc(FSCrop.word[lv] || lv) + '<small>' + esc(chance ? FSEffect.meaning(lv) : MEAN[lv] || '') + tileRecord(lv) + '</small></span></button>'; }).join('') + '</div>' : '';
      var opts = function (vals, cur, t) { var u = {}; vals.forEach(function (v) { if (v) u[v] = (u[v] || 0) + 1; }); return '<option value="">' + t + '</option>' + Object.keys(u).sort().map(function (k) { return '<option value="' + esc(k) + '"' + (k === cur ? ' selected' : '') + '>' + esc(cap(k)) + ' (' + u[k] + ')</option>'; }).join(''); };
      var tools = f ? '<div class="ew-cl-tools"><select data-ewf="crop" aria-label="Crop">' + opts(flagged.map(cropOf), F.crop, 'All crops') + '</select><select data-ewf="zone" aria-label="Part of the world">' + opts(flagged.map(function (r) { return zoneOf(r.iso); }), F.zone, 'Whole world') + '</select>' : '';
      var sel = flagged.filter(function (r) { return (!F.lv || r.level === F.lv) && (!F.crop || cropOf(r) === F.crop) && (!F.zone || zoneOf(r.iso) === F.zone); });
      var ps = places(sel);
      /* With a chance on file the list is split: what is being harvested, then what can still change. */
      var groupsIn = chance ? [['Harvest under way', ps.filter(function (p) { return p.reg && FSEffect.underWay(p.reg); })], ['Still growing', ps.filter(function (p) { return !(p.reg && FSEffect.underWay(p.reg)); })]] : [['', ps]];
      var cut = chance ? SHOW / 2 : SHOW, hidden = !F.all && groupsIn.some(function (g) { return g[1].length > cut; });
      var lists = groupsIn.filter(function (g) { return g[1].length; }).map(function (g) { return (g[0] ? '<h4 class="ew-cl-h4">' + g[0] + ' (' + g[1].length + ')</h4>' : '') + '<ol class="ew-cl">' + (F.all ? g[1] : g[1].slice(0, cut)).map(itemHtml).join('') + '</ol>'; }).join('');
      if (tools) tools += '<span>' + (sel.length < flagged.length ? sel.length + ' of ' + flagged.length + ' regions. <button type="button" class="ew-cl-btn" data-ewf-clear>Clear</button>' : '') + '</span><a href="/?tab=map" data-tabgo="map" data-fsmode-go="warning">See them on the map</a></div>';
      var groups = ps.length ? '<div class="ew-cl-hd" aria-hidden="true"><span>Place</span><span>Crops</span><span>What was measured</span><span>Reading against normal</span><span>Crop stage</span></div>' + lists +
        (hidden || (F.all && ps.length > cut) ? '<button type="button" class="ew-cl-btn ew-cl-all" data-ewf-all aria-expanded="' + F.all + '">' + (F.all ? (chance ? 'Show fewer' : 'Show the first ' + SHOW + ' only') : 'Show all ' + ps.length + ' places') + '</button>' : '') : (f ? '<p class="ew-cl-lead">No flagged crop matches this filter.</p>' : '');
      var quiet = all.filter(function (r) { return r.level === 'none'; }), nod = all.filter(function (r) { return r.level === 'no_data'; });
      var byCty = {}; quiet.forEach(function (r) { var n = cname(r.iso); (byCty[n] = byCty[n] || []).push(r.crop_label || String(r.crop).replace(/_/g, ' ')); });
      var quietHtml = quiet.length ? '<details class="ew-fold ew-cl-quiet"><summary>' + quiet.length + ' checked, no flag' + (nod.length ? ' (' + nod.length + ' more without data)' : '') + '</summary><p>' +
        Object.keys(byCty).sort().map(function (n) { return '<b>' + esc(n) + '</b> ' + esc(byCty[n].join(', ')); }).join(' · ') + '</p></details>' : '';
      /* 2026-12-24: first what it can do to world supply (one row per crop and country), then every flagged place. */
      var big = window.FSEffect && !F.lv && !F.crop && !F.zone ? FSEffect.flagged(function (x) { return FSEffect.stake(x) >= 1; }) : [];
      var effects = big.length ? '<h3 class="ew-cl-h3">What it could do to world supply</h3><p class="ew-cl-lead">' + (chance ? 'Ordered by the share of world exports at stake times the chance of a poor harvest. Where no chance is tested, the usual chance over all crops counts.' : 'The flagged crops with the largest share of world exports, largest first. The level describes the crop, not the size of the market.') + '</p>' + FSEffect.list(big, { max: 6, mark: true }) + '<h3 class="ew-cl-h3">Every flagged place</h3>' : '';
      el.innerHTML = '<p class="ew-cl-lead">' + lead + '</p>' + (CR ? '<p class="ew-cl-lead">In tests on past seasons, ' + (CR.past_only ? CR.past_only.right_pct + ' to ' : '') + CR.right_pct + ' of 100 harvests were poor after a Warning or Alert, where about ' + CR.flags_usual_pct + ' is usual. About ' + Math.round((100 - CR.caught_pct) / 10) + ' in 10 poor harvests got no flag. <a href="#ew-record" data-ew-rec>The record</a></p>' : '') + tiles + changesHtml(d) + (CR ? '' : trackHtml(TR)) + effects + tools + groups + (CR ? recordHtml(CR) : '') + quietHtml +
        '<details class="ew-fold"><summary>How a level is set</summary><p class="ew-cl-lead">Crops where satellites and weather records already show a problem, one written rule per level.</p><ul class="ew-bul">' +
        (CR ? '<li>Where the chance of a poor harvest is tested, that chance sets the level: Watch from 28%, Warning from 36%, Alert from 50%. A Warning or Alert must also stand 10 points above the usual chance there. More than 2 months before harvest the level stops at Warning.</li><li>Where it is not tested, the written rules set the level and it stops at Warning.</li>' : '') + '<li>' + (CR ? 'The rules use' : 'Levels come from') + ' observed satellite and reanalysis readings. Forecasts and El Niño can raise a level by at most one step; they never set one. Prices are shown separately and never set a level.</li>' +
        '<li>Each growing region is checked against its own 1991-2020 normal for the week: NOAA vegetation health, CHIRPS 30-day rain, ERA5 root-zone soil and heat days.</li>' +
        '<li>The count here and on the map is growing regions. Country pages give one level per crop. A level counts in full when its regions hold 25% or more of the national crop area together. At 10-25% it drops one step, under 10% two steps, but never below Watch. "One signal" means the level rests on one reading family.</li>' +
        '<li>Off-season regions are read but not scored. Winter crops at rest can reach Watch at most: very wet ground, or a dry start that the Copernicus indicator or the US Drought Monitor confirms.</li></ul>' +
        (d.rules ? '<details class="ew-rules"><summary>The written rules</summary><pre>' + esc(d.rules) + '</pre></details>' : '') + '</details>';
    });
  }

  document.addEventListener('change', function (ev) { var k = ev.target.getAttribute && ev.target.getAttribute('data-ewf'); if (k) { F[k] = ev.target.value; F.all = false; redo('[data-ewf="' + k + '"]'); } });
  document.addEventListener('click', function (ev) {
    var j = ev.target.closest && ev.target.closest('[data-ew-rec]'), h = j && document.getElementById('ew-record');
    if (h) { ev.preventDefault(); h.tabIndex = -1; h.scrollIntoView({ block: 'center' }); h.focus({ preventScroll: true }); return; }
    var b = ev.target.closest && ev.target.closest('#ew-crop-list [data-ewf-lv],#ew-crop-list [data-ewf-clear],#ew-crop-list [data-ewf-all]'); if (!b) return;
    if (b.hasAttribute('data-ewf-all')) { F.all = !F.all; redo('[data-ewf-all]'); return; }
    F.all = false;
    if (b.hasAttribute('data-ewf-clear')) { F.lv = F.crop = F.zone = ''; redo('[data-ewf="crop"]'); return; }
    var lv = b.getAttribute('data-ewf-lv'); F.lv = F.lv === lv ? '' : lv; redo('[data-ewf-lv="' + lv + '"]');
  });
  function redo(focus) { renderCropList(); setTimeout(function () { var e = document.querySelector('#ew-crop-list ' + focus); if (e) e.focus({ preventScroll: true }); }, 0); }

  /* ---------- satellite readings by growing region (crop_signals regions; classes from scripts/_sat_interpret.py) ---------- */
  var FLAG = { vhi: { moderate: 1, severe: 1, extreme: 1, exceptional: 1 }, rain: { moderately_dry: 1, severely_dry: 1, extremely_dry: 1, moderately_wet: 1, very_wet: 1, extremely_wet: 1 } };
  var NAME = { vhi: 'Vegetation health (NOAA VHI)', rain: 'Rain, last 30 days (CHIRPS SPI)' };
  var COL = { exceptional: '#730000', extreme: '#e60000', severe: '#ffaa00', moderate: '#fcd37f', stressed: '#ffff00', normal: '#b5d99c', favorable: '#38a800',
    extremely_dry: '#730000', severely_dry: '#e60000', moderately_dry: '#ffaa00', near_normal: '#e6e6e6', moderately_wet: '#9ecae1', very_wet: '#4292c6', extremely_wet: '#08519c', dry_season: '#8a887e' };
  var SEV = { exceptional: 0, extreme: 1, severe: 2, moderate: 3, extremely_dry: 0, extremely_wet: 0, severely_dry: 1, very_wet: 1, moderately_dry: 2, moderately_wet: 2 };
  function readingsHtml(d) {
    if (!d || !Array.isArray(d.regions) || !d.regions.length) return '';
    var rows = d.regions;
    var cols = ['vhi', 'rain'].map(function (k) {
      var have = rows.filter(function (r) { var x = r.signals && r.signals[k]; return x && x['class'] && x.label && x.label !== 'no reading'; }), counts = {}, dates = {}, cls = {};
      var noRead = rows.length - have.length;
      have.forEach(function (r) { var x = r.signals[k]; counts[x.label] = (counts[x.label] || 0) + 1; cls[x.label] = x['class']; if (x.as_of) dates[x.as_of] = 1; });
      var flagged = have.filter(function (r) { return FLAG[k][r.signals[k]['class']]; }).sort(function (a, b) {
        return SEV[a.signals[k]['class']] - SEV[b.signals[k]['class']] || ORD[a.level] - ORD[b.level] || (b.share_of_national || 0) - (a.share_of_national || 0); });
      var asof = Object.keys(dates).sort().pop();
      var tally = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).map(function (l) { return '<span class="ew-satc" style="--c:' + esc(COL[cls[l]] || '#888') + '"><i></i>' + esc(l) + ' ' + counts[l] + '</span>'; }).join('') + (noRead ? '<span class="ew-satc is-none"><i class="is-hatch"></i>no reading ' + noRead + '</span>' : '');
      var li = function (r) { return '<li><a href="/?tab=map&amp;region=' + encodeURIComponent(r.id) + '" data-satgo="' + esc(r.id) + '">' + esc(cap(r.crop_label || r.crop) + ', ' + plain(r.place || r.area) + ', ' + (r.country || r.iso)) + '</a>: ' + esc(r.signals[k].label) + '</li>'; };
      var list = flagged.slice(0, 5).map(li).join('');
      return '<div class="ew-sat-col"><div class="ew-sat-ct">' + esc(NAME[k]) + '</div><div class="ew-sat-asof">' + (have.length ? 'as of ' + esc(asof ? fmtDate(asof) : 'n/a') + ', ' + have.length + ' growing regions read, ' + flagged.length + ' in a flagged class' : 'no readings') + '</div>' +
        '<div class="ew-satcs">' + tally + '</div>' + (list ? '<ul class="ew-sat-ul">' + list + '</ul>' + (flagged.length > 5 ? '<details class="ew-sat-more"><summary>' + (flagged.length - 5) + ' more</summary><ul class="ew-sat-ul">' + flagged.slice(5).map(li).join('') + '</ul></details>' : '') : '<p class="ew-sat-d">No region in a flagged class.</p>') + '</div>';
    }).join('');
    return '<div class="ew-sat-h"><b>Satellite readings by growing region</b><span>Observed. Classes from NOAA (VHI) and the WMO SPI guide. A reading is not a level: the level also needs the crop stage.</span></div><div class="ew-sat-cols">' + cols + '</div>';
  }
  (function () {
    var st = document.createElement('style'); st.id = 'fs-warning-sat-styles';
    st.textContent = '.ew-sat-read:empty{display:none;}.ew-sat-read{margin-bottom:16px;}.ew-sat-cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;}' +
      '.ew-sat-col{background:var(--bg2);border:1px solid var(--b1);border-radius:3px;padding:9px 10px;}.ew-sat-ct{font-size:12.5px;font-weight:500;color:var(--t1);}' +
      '.ew-sat-ul{margin:7px 0 0;padding-left:16px;font-size:11.5px;line-height:1.45;color:var(--t2);}.ew-sat-ul li{margin-bottom:4px;}.ew-sat-ul a{color:var(--accent);}' +
      '.ew-sat-more summary{cursor:pointer;font-size:11px;color:var(--t3);margin-top:4px;}' +
      '@media (max-width:900px){.ew-sat-cols{grid-template-columns:1fr;}}' +
      '.ew-cl-ch{display:block;font-weight:600;color:var(--t1);font-size:13px;font-variant-numeric:tabular-nums;}.ew-cl-crops li+li{margin-top:4px;}.ew-cl-h4{font-size:14px;font-weight:600;color:var(--t1);margin:16px 0 4px;}.ew-tr-src{font-size:12px;color:var(--t2);margin:0 0 14px;max-width:90ch;overflow-wrap:anywhere;}';
    document.head.appendChild(st);
  })();

  /* ---------- satellite snapshot strip (in a fold: pictures, not readings) ---------- */
  var STRIP = ['ndvi', 'rain', 'soil', 'lst', 'fires'];
  function renderStrip() {
    var el = document.getElementById('ew-sat-strip'); if (!el) return;
    el.innerHTML = '<div class="ew-sat-read" aria-live="polite"></div>' + (window.FSSat ? '<details class="ew-fold ew-sat-fold"><summary>Satellite snapshot: newest NASA GIBS image of 5 layers, whole world</summary><div class="ew-sat-row"></div>' +
      '<p class="ew-sat-src">Source: NASA GIBS (VIIRS, MODIS, SMAP, GPM IMERG). Imagery is not a forecast; levels come from the crop-signal rules, not from these pictures. Open one on the map to zoom into a growing area.</p></details>' : '');
    loadCs().then(function (d) { var box = el.querySelector('.ew-sat-read'); if (box) box.innerHTML = readingsHtml(d); });
    if (!window.FSSat) return;
    var O = FSSat.overlays, fold = el.querySelector('.ew-sat-fold'), row = el.querySelector('.ew-sat-row'), done = false;
    /* Images load only when the fold is opened. */
    fold.addEventListener('toggle', function () {
      if (!fold.open || done) return; done = true;
      row.innerHTML = STRIP.map(function (k) {
        return '<a class="ew-sat-card" data-ew-sat="' + k + '" href="/?tab=global&amp;mode=satellite&amp;layer=' + k + '"><span class="ew-sat-img"><span class="ew-sat-wait">Reading dates…</span></span>' +
          '<span class="ew-sat-t">' + esc(O[k].name) + '<i class="fssat-basis is-' + O[k].basis + '">' + esc(O[k].basisText) + '</i></span><span class="ew-sat-d">' + esc(O[k].long) + '</span>' +
          '<span class="ew-sat-asof"></span><span class="ew-sat-go">Open on map</span></a>';
      }).join('');
      STRIP.forEach(function (k) {
        FSSat.loadDates(k, O[k]).then(function (list) {
          var card = row.querySelector('[data-ew-sat="' + k + '"]'); if (!card) return;
          var img = card.querySelector('.ew-sat-img'), asof = card.querySelector('.ew-sat-asof');
          if (!list.length) { img.innerHTML = '<span class="ew-sat-wait">Dates unavailable from GIBS right now</span>'; asof.textContent = 'as of: unknown'; return; }
          var d = FSSat.defaultDate(k, list);
          card.setAttribute('href', '/?tab=global&mode=satellite&layer=' + k + '&date=' + d);
          card.setAttribute('data-date', d);
          img.innerHTML = '<img loading="lazy" alt="' + esc(O[k].long + ', whole world, ' + fmtDate(d)) + '" src="' + esc(FSSat.gibsWmsThumb(k, d)) + '">';
          asof.textContent = 'as of ' + fmtDate(d);
        });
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
    renderCropList();
    if (typeof renderAlertsPanel === 'function') { try { renderAlertsPanel(); } catch (e) { console.warn('[ew] alerts', e); } }
    renderStrip();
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
    var orig = applyScenarioPreset, seq = 0;
    window.applyScenarioPreset = function (id) {
      var tok = ++seq;   /* a newer choice wins over warnings that are still loading */
      if (id !== 'ew-today') {
        var n = document.getElementById('scn-ew-note'); if (n) n.remove();
        /* Presets keep params they do not name: do not leave drought pointed at the warning-country set. */
        if (typeof scenarioParams !== 'undefined' && scenarioParams && scenarioParams.drought === 'ew-today') {
          scenarioParams.drought = 'global'; if (typeof _syncScenarioParamSelect === 'function') _syncScenarioParamSelect('drought');
        }
        return orig.apply(this, arguments);
      }
      var p = SCENARIO_PRESETS.filter(function (x) { return x.id === 'ew-today'; })[0];
      /* 2026-12-21: one public level. Each row's level is the crop-signal level of the same id (data/crop_signals.json). */
      var csErr = null;
      Promise.all([loadEw(), window.FSCrop ? FSCrop.load().catch(function (e) { csErr = e; console.warn('[FoodShield] crop-signal feed failed to load', e); return null; }) : null]).then(function (x) {
        if (tok !== seq) return;
        var d = x[0];
        if (!d) { note('<b>No early-warning table yet.</b> data/early_warning.json did not load (' + esc(EW.err || 'unknown') + '), so nothing was seeded.'); return; }
        /* Never seed from the raw early-warning level: without the crop-signal file there is no public level. */
        if (!x[1]) { note('<b>Crop-signal level unavailable (feed failed to load).</b> Nothing was seeded' + (csErr ? ' (' + esc(String((csErr && csErr.message) || csErr)) + ')' : '') + '.'); return; }
        var rows = d.rows.map(function (r) { var c = FSCrop.region(r.id); return c ? Object.assign({}, r, { level: c.level }) : null; }).filter(Boolean)
          .filter(function (r) { return r.level === 'warning' || r.level === 'alert'; });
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

/* ---------- level marks and the Risk score card ----------
   2026-12-22 (owner: "the early warning tab might just integrate the all signals"): the Early warning map is now Satellite >
   All signals (js/fs-sat-dots.js marks, js/fs-sat-rail.js side panel). This part keeps the level mark both use and the
   "Crops in trouble now" card on the Risk score map. */
(function () {
  'use strict';
  if (!window.FSCrop) return;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var day = function (s) { var d = new Date(String(s || '').slice(0, 10) + 'T00:00:00Z'); return isNaN(d) ? String(s || 'n/a') : d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
  var ORD = { alert: 0, warning: 1, watch: 2, none: 3, no_data: 4 };
  var FLAG = { alert: 1, warning: 1, watch: 1 };
  var W = { d: null, err: null, mode: null };
  var col = function (lv) { return FSCrop.colour[lv] || FSCrop.colour.no_data; };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var cname = function (iso) { var c = typeof byISO === 'function' ? byISO(iso) : null; return (c && c.name) || (W.d && (W.d.regions.filter(function (r) { return r.iso === iso; })[0] || {}).country) || iso; };
  var map = function () { return window.Globe && Globe.state && Globe.state.map; };

  /* Fixed-size level mark: Alert a triangle with "!", Warning a filled disc, Watch a ring, no flag a small dot. White edge on a
     dark casing, so it stands out on every map layer. Shape carries the level as well as colour, so it reads without colour vision. */
  function icon(lv, px) {
    var c = col(lv), s = px || 14;
    var path = lv === 'alert' ? '<path d="M7 1.6 12.7 12H1.300Z" fill="none" stroke="#0b0d10" stroke-width="2.600" stroke-linejoin="round"/><path d="M7 1.6 12.7 12H1.300Z" fill="' + c + '" stroke="#fff" stroke-width="1.100" stroke-linejoin="round"/><path d="M7 5.200v3.200M7 10.200v.1" stroke="#fff" stroke-width="1.500" stroke-linecap="round"/>'
      : lv === 'warning' ? '<circle cx="7" cy="7" r="6.4" fill="#0b0d10"/><circle cx="7" cy="7" r="5.200" fill="' + c + '" />'
      : lv === 'watch' ? '<circle cx="7" cy="7" r="4.200" fill="#0b0d10"/><circle cx="7" cy="7" r="3.200" fill="' + c + '"/>'
      : '<circle cx="7" cy="7" r="2.6" fill="' + (lv === 'none' ? '#c9c6bb' : 'none') + '" stroke="#0b0d10" stroke-width="1.2"' + (lv === 'none' ? '' : ' stroke-dasharray="1.5 1.5"') + '/>';
    return '<svg class="ewm-ic" viewBox="0 0 14 14" width="' + s + '" height="' + s + '" aria-hidden="true">' + path + '</svg>';
  }

  var CSS =
    '.ewm-list{list-style:none;margin:8px 0 0;padding:0;}' +
    '.ewm-it{padding:9px 0 9px;border-top:1px solid var(--b1);}' +
    '.ewm-t{display:flex;align-items:center;gap:7px;}.ewm-t .ewm-ic{flex:none;}' +
    '.ewm-n{flex:1;min-width:0;font-weight:500;font-size:12.5px;line-height:1.3;}' +
    '.ewm-why{margin:5px 0 0 21px;font-size:12px;line-height:1.45;color:var(--t1);}' +
    '.ewm-n a{color:var(--t1);text-decoration:none;}.ewm-n a:hover{text-decoration:underline;}' +
    '.ewm-l{font-size:12px;color:var(--t2);}.ewm-d{margin:3px 0 0 21px;font-size:12px;line-height:1.45;color:var(--t2);}.ewm-d summary{cursor:pointer;padding:3px 0;}.ewm-d ul{margin:2px 0 0;padding:0 0 0 14px;}' +
    '.ewm-more{font-size:12px;color:var(--t-meta);margin:6px 0 0;}' +
    '#ew-crops .ewm-it:first-of-type{border-top:0;}#ew-crops .ewm-go{margin-top:8px;}' +
    '#global-rail:not(.fs-risk-rail)>#ew-crops{display:none;}' +
    '#ew-crops :focus-visible{outline:2px solid var(--accent);outline-offset:1px;}';
  (function () { var st = document.createElement('style'); st.id = 'fs-warning-map-styles'; st.textContent = CSS; document.head.appendChild(st); })();

  function load() {
    if (W.d) return Promise.resolve(W.d);
    return FSCrop.load().then(function (d) { W.d = d; return d; }, function (e) { W.err = String((e && e.message) || e); return null; });
  }
  /* Country x crop rows, worst first; ties go to the larger covered share of the national crop area. */
  function rows() {
    var out = [];
    Object.keys(W.d.country_crops || {}).forEach(function (iso) { (W.d.country_crops[iso] || []).forEach(function (r) { if (FLAG[r.level]) out.push(Object.assign({ iso: iso }, r)); }); });
    return out.sort(function (a, b) { return ORD[a.level] - ORD[b.level] || (b.share_covered || 0) - (a.share_covered || 0); });
  }
  /* The first cause in sight, the other readings in a fold. */
  function why(r) {
    var p = String(r.reason || '').replace(/\.$/, '').split(/;\s*/), a = p.shift();
    return '<p class="ewm-why">' + esc(cap(a)) + '.</p>' + (p.length ? '<details class="ewm-d"><summary>All readings</summary><ul>' + p.map(function (t) { return '<li>' + esc(cap(t)) + '.</li>'; }).join('') + '</ul></details>' : '');
  }
  /* ---------- risk rail card ---------- */
  function riskCard() {
    var rail = document.getElementById('global-rail'); if (!rail) return;
    var el = document.getElementById('ew-crops');
    if (!el) { el = document.createElement('div'); el.id = 'ew-crops'; el.className = 'rail-card'; var sc = document.getElementById('signal-card'); rail.insertBefore(el, sc ? sc.nextSibling : rail.firstChild); }
    rail.classList.toggle('fs-risk-rail', W.mode === 'risk');
    if (!W.d) { el.innerHTML = ''; el.hidden = true; return; }
    var f = rows(), top = f.slice(0, 3);
    el.hidden = false;
    el.innerHTML = '<div class="rail-card-title">Crops in trouble now</div>' +
      (top.length ? '<ol class="ewm-list">' + top.map(function (r) { return '<li class="ewm-it"><div class="ewm-t">' + icon(r.level) + '<span class="ewm-n">' + esc(cap(r.crop_label || r.crop)) + ', ' + esc(cname(r.iso)) + '</span>' + '<span class="ewm-l">' + esc(cap(r.level)) + '</span></div>' + why(r) + '</li>'; }).join('') + '</ol>'
        : '<p class="ewm-why" style="margin-left:0">No crop is flagged in any covered country, as of ' + esc(day(W.d.as_of_date)) + '.</p>') +
      (f.length > top.length ? '<p class="ewm-more">' + (f.length - top.length) + ' more flagged.</p>' : '') +
      '<button type="button" class="fssat-link ewm-go" data-fsmode-go="warning">See them on the crop map</button>';
  }
  function sync() {
    W.mode = window.FSSat ? FSSat.mode : 'risk';
    riskCard();
    if (!W.d && !W.err) load().then(riskCard);
  }
  document.addEventListener('fssat:mode', sync);
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-fsmode-go]'); if (!t || !window.FSSat) return;
    ev.preventDefault(); FSSat.setMode(t.getAttribute('data-fsmode-go'));
    var cv = document.getElementById('map-canvas'); if (cv && cv.getBoundingClientRect().top < 0) cv.scrollIntoView({ block: 'start' });
  });
  /* 2026-12-24 (owner: "still dont like the design of these buttons"): one level bar for the top strip, the map rail and the legend.
     A single control with three parts: mark, number, word, and under them a line split by the counts. o.attr makes the parts
     filter buttons (o.on = the pressed level); without it they are plain text. */
  function levels(n, o) {
    o = o || {}; var K = ['alert', 'warning', 'watch'], W = (window.FSCrop && FSCrop.word) || {}, C = (window.FSCrop && FSCrop.colour) || {};
    return '<div class="flv' + (o.attr ? ' is-f' : '') + '"' + (o.attr ? ' role="group" aria-label="Show one level"' : '') + '><div class="flv-p">' + K.map(function (k) {
      var tag = o.attr ? 'button' : 'span';
      return '<' + tag + (o.attr ? ' type="button" ' + o.attr + '="' + k + '" aria-pressed="' + (o.on === k) + '"' : '') + ' class="flv-i" style="--c:' + (C[k] || '#8a887e') + '">' + icon(k, 13) + (o.key ? '' : '<b>' + (n[k] || 0) + '</b>') + '<span>' + (W[k] || k) + '</span>' + '</' + tag + '>';
    }).join('') + '</div></div>';
  }
  (function () { var st = document.createElement('style'); st.id = 'fs-level-bar'; st.textContent =
    '.flv{display:inline-block;max-width:100%;}.flv-p{display:flex;gap:16px;}.flv-i{display:inline-flex;align-items:center;gap:5px;padding:0;border:0;background:none;color:var(--t2);font:400 12.5px/1.3 Geist,sans-serif;white-space:nowrap;}.flv-i svg{flex:none;}.flv-i b{font-weight:600;color:var(--t1);font-variant-numeric:tabular-nums;}' +
    '.flv.is-f{display:block;margin:14px 0 12px;}.is-f .flv-p{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;}.is-f .flv-i{display:grid;grid-template-columns:auto 1fr;gap:1px 7px;align-items:center;justify-items:start;min-height:52px;padding:6px 9px;cursor:pointer;border-radius:3px;background:var(--bg2);box-shadow:inset 0 0 0 1px var(--b2);transition:background-color .12s;}.is-f .flv-i b{font-size:19px;line-height:1.1;}.is-f .flv-i span{grid-column:1/-1;}' +
    '.is-f .flv-i:hover{background:var(--bg3,#24242c);color:var(--t1);}.is-f .flv-i[aria-pressed="true"]{color:var(--t1);background:color-mix(in srgb,var(--c) 26%,var(--bg1));box-shadow:inset 0 0 0 1.5px var(--c);}.is-f .flv-i:focus-visible{outline:2px solid var(--accent);outline-offset:1px;}@media(prefers-reduced-motion:reduce){.is-f .flv-i{transition:none;}}';
    document.head.appendChild(st); })();
  window.FSWarnMap = { icon: icon, levels: levels };
  function boot() { if (!window.FSSat || !map()) return setTimeout(boot, 250); sync(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
