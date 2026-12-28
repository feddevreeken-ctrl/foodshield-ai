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
  var ORD = { alert: 0, warning: 1, monitor: 2, watch: 3, none: 4, no_data: 5 };
  var LV = ['alert', 'warning', 'monitor', 'watch'];
  /* One line per level, in the head of its part of the table; the full meaning (crop_signals meaning) shows when a level is chosen. */
  var SHORT = { alert: 'A poor harvest is likely. Two separate signs say so.', warning: 'About half of such seasons ended poor, or a serious loss was reported.', monitor: 'About 1 in 3 ended poor. Usual is 1 in 5.', watch: 'One odd reading. Often nothing follows.' };
  /* "Lunda Norte (main maize province)" -> "Lunda Norte" */
  var plain = function (s) { return String(s || '').replace(/\s*\((?:main|second|further)\b[^()]*\)/g, '').trim(); };
  /* What was read, without the "one signal" note and the harvest month (both have their own place). */
  function clause(reason) { return window.FSEffect ? FSEffect.clauses(reason).map(cap) : []; }
  var cname = function (iso, reg) { var c = typeof byISO === 'function' ? byISO(iso) : null; return (c && c.name) || (reg && reg.country) || iso; };
  var clink = function (iso, l) { return typeof fsCountryLink === 'function' ? fsCountryLink(iso, l || cname(iso)) : esc(l || cname(iso)); };
  function icon(lv) { return window.FSWarnMap && FSWarnMap.icon ? FSWarnMap.icon(lv, 14) : ''; }
  /* 2026-12-25 (owner: "way better"): one table row per growing region, so level, chance, exports, timing and buyers each read
     down a column. A row opens for the readings, past harvests and trade. The worst level comes first; inside a level
     the order is the site's own rule (FSEffect.byRisk). Early sign is context, so it is a tab of its own. */
  var F = { lv: '', crop: '', zone: '', all: {}, open: {} };
  var zoneOf = function (iso) { return window.FSSatRail && FSSatRail.zoneOf ? FSSatRail.zoneOf(iso) : ''; };
  var cropOf = function (row) { return row.crop_label || String(row.crop || '').replace(/_/g, ' '); };
  var isTested = function (g) { return !!(g.chance && g.chance.tested && g.chance.pct != null); };
  var effectOf = function (g) { return ((((CS.d || {}).country_crops || {})[g.iso] || []).filter(function (y) { return y.crop === g.crop; })[0]) || null; };
  var WHY_NOT = { no_record: 'no yield record to test on', no_skill_crop: 'our flags did not work for this crop', no_skill_country: 'our flags did not work in this country', year_round: 'grows all year',
    too_early: 'too early in the season', no_reading: 'no crop reading', off_season: 'nothing in the field', season_disputed: 'harvest date disputed' };
  function chanceCell(g) {
    var c = g.chance || {}, E = window.FSEffect;
    if (!isTested(g)) return '<span class="ew-no">Not tested</span><small>' + (WHY_NOT[c.why] || 'no chance is given here') + '</small>';
    var w = function (v) { return Math.max(0, Math.min(100, v)); };
    return '<b class="ew-pct">' + E.chanceText([g]).replace('Poor harvest chance ', '') + '</b><span class="ew-bar1" aria-hidden="true"><i style="width:' + w(c.pct) + '%"></i>' + (c.usual_pct != null ? '<u style="left:' + w(c.usual_pct) + '%"></u>' : '') + '</span>' +
      '<small>' + (c.usual_pct != null ? 'usual ' + c.usual_pct + '%' : '') + (c.here === false ? ', tested in other countries' : '') + '</small>';
  }
  /* The part of world exports that grows in this region. Silent under 0.1%, when the country sells almost none, and for pulses, which are traded as one product. */
  function stakeLine(g, x) {
    var s = window.FSEffect && FSEffect.regionStake ? FSEffect.regionStake(g) : 0, w = x && x.effect && x.effect.exports;
    return w && w.world_pct != null && w.t >= 10000 && s >= 0.1 ? '<small>about ' + s.toFixed(1) + '% of world exports here</small>' : '';
  }
  /* What was measured: the first cause in words, then its reading against normal. A generic crop sentence (driver.say) can name
     another cause than the first reading, so it is only the fallback. */
  /* The cause in words, without the reading. */
  var whyHead = function (g) { var E = window.FSEvidence && FSEvidence.top(g); return E ? E.head.split(/, and /)[0] : ''; };
  function whyCell(g, bare) {
    var E = window.FSEvidence && FSEvidence.top(g); if (!E) return bare ? '' : esc((g.driver && g.driver.say) || clause(g.reason).slice(0, 1).join(''));
    var b = E.rows.filter(function (r) { return r.a != null && r.b != null && r.max; })[0], r = b || E.rows[1] || E.rows[0];
    return (bare ? '' : '<b>' + esc(whyHead(g)) + '</b>') + (b ? FSEffect.meter(b.a, b.b, b.max, b.mod ? 'mod' : g.level) : '') +
      (r && r.k !== E.head ? '<small>' + esc(r.k) + (r.v ? ': ' + esc(r.v) : '') + (r.u ? ', normal ' + esc(r.u) : '') + '</small>' : '');
  }
  /* Twelve months from the as-of month, the same axis for every row: field work, then the next harvest. Months after that harvest
     stay empty, so next year's season is not read as this one. */
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function months() { var m = +String((CS.d || {}).as_of_date || '').slice(5, 7) || 1, o = []; for (var i = 0; i < 12; i++) o.push((m - 1 + i) % 12); return o; }
  function harvestLine(g) {
    var s = String(g.season_strip || ''), hm = g.harvest_months || []; if (s.length !== 12) return '';
    var past = false, seen = false;
    return '<span class="ew-hl" aria-hidden="true">' + months().map(function (m) {
      var h = g.perennial ? hm.length < 12 && hm.indexOf(m + 1) >= 0 : s[m] === 'h', grow = g.perennial || /[pgfd]/.test(s[m]);
      if (!g.perennial) { if (seen && !h) past = true; if (h) seen = true; if (past) h = grow = false; }
      return '<i class="' + (h ? 'h' : grow ? 'g' : '') + '" data-m="' + MON[m].charAt(0) + '"></i>';
    }).join('') + '</span>';
  }
  var atRisk = function (g) { return g.perennial && g.months_of_effect && /alert|warning|monitor/.test(g.level) ? 'at risk: ' + esc(g.months_of_effect) : ''; };
  function whenCell(g, bare) {
    var h = g.next_harvest && g.next_harvest !== 'all year' ? g.next_harvest : '', n = g.harvest_in_months;
    if (g.perennial) return '<b>All year</b>' + (atRisk(g) && !bare ? '<small>' + atRisk(g) + (h ? '; main harvest ' + esc(h) : '') + '</small>' : h ? '<small>main harvest ' + esc(h) + '</small>' : '');
    if (window.FSEffect && FSEffect.underWay(g)) return '<b>Under way</b><small>' + esc(h) + '</small>';
    return '<b>' + (n > 0 ? 'In ' + n + ' month' + (n === 1 ? '' : 's') : esc(h)) + '</b><small>' + (n > 0 ? esc(h) : '') + (g.dormant ? ', winter rest' : g.stage ? ', ' + esc(g.stage) + ' now' : '') + '</small>';
  }
  /* Who feels a smaller harvest: the buyers that lean on this country most, or the country itself when it sells next to nothing. */
  function feelCell(g, x) {
    var e = x && x.effect; if (!e) return '<span class="ew-no">No trade figure</span>';
    var w = e.exports, im = e.imports, mt = FSEffect.mt;
    if (w && w.world_pct >= 1 && w.t >= 10000) {
      var b = (w.top || []).filter(function (y) { return y.share_pct >= 3 && y.need_pct >= 5; }).sort(function (p, q) { return q.need_pct - p.need_pct; }).slice(0, 2);
      if (b.length) return b.map(function (y) { return '<span class="ew-by">' + clink(y.iso, y.name) + ' <i>' + Math.round(Math.min(y.need_pct, 100)) + '%</i></span>'; }).join('') + '<small>of ' + (b.length > 1 ? 'their' : 'its') + ' imports came from ' + esc(cname(g.iso, g)) + (b[0].need_year ? ' in ' + esc(b[1] && b[1].need_year && b[1].need_year !== b[0].need_year ? Math.min(b[0].need_year, b[1].need_year) + '-' + Math.max(b[0].need_year, b[1].need_year) : b[0].need_year) : '') + '</small>';
    }
    return 'Mainly ' + esc(cname(g.iso, g)) + '<small>' + (im && im.t >= 1000 && (!w || im.t > w.t) ? 'it already buys ' + (im.kind === 'at_least' ? 'at least ' : '') + mt(im.t) + ' abroad ' + FSEffect.period(im) : w ? (w.t < 10000 ? 'it sells almost none abroad' : 'it sells ' + mt(w.t) + ' abroad ' + FSEffect.period(w)) : '') + '</small>';
  }
  function detailHtml(g, x) {
    var E = window.FSEffect, P = (E && E.parts) || {}, e = x && x.effect, lead = E ? E.chanceLead(g) : '', col = function (t, h) { return h ? '<section><h4>' + t + '</h4>' + h + '</section>' : ''; };
    var note = (g.score && g.score.one_signal ? '<li>The level rests on one kind of signal.</li>' : '') + (g.approximate_place ? '<li>Approximate place: ' + esc(g.share_source) + '</li>' : '');
    if (g.driver && g.driver.say) note = '<li>' + esc(g.driver.say) + '</li>' + note;
    var ev = window.FSEvidence && FSEvidence.top(g), ck = FSCrop.commodityKey ? FSCrop.commodityKey(g.crop) : null;
    return '<div class="ew-dt">' + col('What was measured', ev ? FSEvidence.rowsHtml(ev.rows, g.level) + (note ? '<ul>' + note + '</ul>' : '') : '<ul>' + clause(g.reason).map(function (t) { return '<li>' + esc(t) + '.</li>'; }).join('') + note + '</ul>') +
      col('Chance of a poor harvest', lead + (E && isTested(g) && g.chance.like ? '<p>' + g.chance.like.poor + ' of the ' + g.chance.like.n + ' most similar past seasons, from all countries, ended in a poor harvest.</p>' : '')) +
      (e && P.record ? col('Weak seasons and the harvest of ' + esc(cname(g.iso, g)), P.record(e, g.level)) + col('Who buys it', P.trade(x) + P.also(x.iso, x.crop)) : '') +
      '<p class="ew-dl"><a href="/?tab=map&amp;region=' + encodeURIComponent(g.id) + '" data-satgo="' + esc(g.id) + '">Region report on the map</a>' + clink(g.iso, cname(g.iso, g) + ' page') + (ck && FSCrop.cropLink ? FSCrop.cropLink(g.crop, cap(cropOf(g)) + ' page') : '') + '</p></div>';
  }
  /* One region. `in_` is set inside a crop and country that stands above it: it holds what that line already says. */
  function rowHtml(g, in_) {
    var x = effectOf(g), on = !!F.open[g.id], id = 'ewd-' + g.id, sh = g.share_of_national, name = cap(cropOf(g)) + ', ' + cname(g.iso, g), S = in_ || {};
    var place = esc(plain(g.place || g.area)), part = sh != null ? (sh < 1 ? 'under 1' : Math.round(sh)) + '% of national area' : '';
    return '<tr class="ew-r' + (in_ ? ' is-in' : '') + (on ? ' is-open' : '') + '" data-ewr="' + esc(g.id) + '"><th scope="row" class="c-who"><div>' + icon(g.level) + '<span><span class="ew-sr">' + esc(FSCrop.word[g.level]) + ': </span>' +
      (in_ ? '<span class="ew-sr">' + esc(name) + ', </span><b>' + place + '</b>' + (part ? '<small>' + part + '</small>' : '') : '<b>' + esc(name) + '</b><small>' + place + (part ? ', ' + part : '') + '</small>') + '</span></div></th>' +
      '<td class="c-ch">' + (S.untested ? '<span class="ew-sr">Not tested</span>' : chanceCell(g)) + '</td><td class="c-why">' + whyCell(g, S.head) + '</td><td class="c-hv" data-l="Harvest">' + (S.when ? S.risk || !atRisk(g) ? '' : '<small>' + atRisk(g) + '</small>' : harvestLine(g) + whenCell(g)) + '</td>' +
      '<td class="c-feel" data-l="Who depends on it">' + (in_ ? '' : feelCell(g, x)) + stakeLine(g, x) + '</td>' +
      '<td class="c-tg"><button type="button" data-ewo="' + esc(g.id) + '" aria-expanded="' + on + '" aria-controls="' + esc(id) + '" aria-label="Details of ' + esc(name + ', ' + plain(g.place || g.area)) + '"><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.500 4.500 6 8l3.500-3.500" fill="none" stroke="currentColor" stroke-width="1.500" stroke-linecap="round" stroke-linejoin="round"/></svg></button></td></tr>' +
      '<tr class="ew-d" id="' + esc(id) + '"' + (on ? '' : ' hidden') + '><td colspan="6">' + (on ? detailHtml(g, x) : '') + '</td></tr>';
  }
  /* 2026-12-28 (owner: "improve the early warning page"): regions of one crop in one country stand together, at the place of the
     region that is worst off. What they share is said once, on the line above them. */
  function families(L) { var by = {}, o = []; L.forEach(function (r) { var k = r.iso + r.crop; if (!by[k]) o.push(by[k] = []); by[k].push(r); }); return o; }
  function familyHtml(R) {
    if (R.length < 2) return rowHtml(R[0]);
    var g = R[0], same = function (f) { var v = f(g); return !!v && R.every(function (r) { return f(r) === v; }); };
    var S = { head: same(whyHead), when: same(function (r) { return harvestLine(r) + whenCell(r, true); }), risk: same(function (r) { return atRisk(r) || '-'; }), untested: same(function (r) { return isTested(r) ? '' : chanceCell(r); }) };
    return '<tr class="ew-g"><th scope="row" class="c-who"' + (S.untested ? '' : ' colspan="2"') + '><b>' + esc(cap(cropOf(g)) + ', ' + cname(g.iso, g)) + '</b><small>' + R.length + ' regions</small></th>' + (S.untested ? '<td class="c-ch">' + chanceCell(g) + '</td>' : '') +
      '<td class="c-why">' + (S.head ? '<b>' + esc(whyHead(g)) + '</b>' : '') + '</td><td class="c-hv" data-l="Harvest">' + (S.when ? harvestLine(g) + whenCell(g, !S.risk) : '') + '</td><td class="c-feel" data-l="Who depends on it" colspan="2">' + feelCell(g, effectOf(g)) + '</td></tr>' +
      R.map(function (r) { return rowHtml(r, S); }).join('');
  }
  /* "sorghum and millet in Sudan, sorghum in South Sudan" */
  var and = function (a) { return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a.join(''); };
  function byCountry(rows) {
    var g = {}, o = []; rows.forEach(function (r) { var c = cname(r.iso, r); if (!g[c]) { g[c] = []; o.push(c); } if (g[c].indexOf(cropOf(r)) < 0) g[c].push(cropOf(r)); });
    return and(o.map(function (c) { return esc(and(g[c]) + ' in ' + c); }));
  }
  /* The answer: where the chance is even or worse, then the largest exports at stake and whether their chance is known. */
  function answerHtml(d, flagged, n, chance) {
    var al = flagged.filter(function (r) { return r.level === 'alert'; }), wa = flagged.filter(function (r) { return r.level === 'warning'; }), seen = {}, one = al.length === 1;
    var big = chance && FSEffect.regionStake ? flagged.filter(function (r) { var k = r.iso + r.crop, first = seen[k] == null; seen[k] = (seen[k] || 0) + FSEffect.regionStake(r); return first; }).filter(function (r) { return seen[r.iso + r.crop] >= 1; }).sort(function (a, b) { return seen[b.iso + b.crop] - seen[a.iso + a.crop]; }).slice(0, 3) : [];
    var likely = flagged.filter(function (r) { return r.level === 'monitor' && isTested(r); }).sort(function (a, b) { return b.chance.pct - a.chance.pct; });
    var lead = al.length ? 'A poor harvest is likely for ' + byCountry(al) + '.' : wa.length ? 'No growing region is at Alert. ' + wa.length + (wa.length === 1 ? ' is' : ' are') + ' at Warning: ' + byCountry(wa.slice(0, 6)) + (wa.length > 6 ? ' and more' : '') + '.'
      : 'No growing region is at Warning or Alert now. ' + (n.monitor ? n.monitor + (n.monitor === 1 ? ' is' : ' are') + ' at Raised risk: under stress, not yet confirmed.' : '');
    var next = {}, near = likely.filter(function (r) { var k = r.iso + r.crop; if (next[k] || al.concat(wa).some(function (y) { return y.iso === r.iso && y.crop === r.crop; })) return false; return (next[k] = 1); });
    var inF = d.regions.filter(function (r) { return !r.state; }).length;
    var li = function (h) { return h ? '<li>' + h + '</li>' : ''; };
    return { lead: lead, facts: '<ul class="ew-ans2 ew-ansl">' +
      li(!al.length && !wa.length && inF < d.regions.length ? 'Of ' + d.regions.length.toLocaleString('en-GB') + ' regions, ' + inF.toLocaleString('en-GB') + ' have a crop growing now. The rest are harvested, between seasons or resting for winter.' : '') +
      (big.length ? li('<b>Largest world exports on stressed fields:</b> ' + big.map(function (r) { return esc(cropOf(r) + ' in ' + cname(r.iso, r)) + ' ' + Math.round(seen[r.iso + r.crop]) + '%'; }).join(', ') + '. Exposed, not lost.') : li(warnHtml(flagged, n, chance && al.length))) +
      li(near.length ? '<b>Next in line:</b> ' + byCountry(near.slice(0, 3)) + '. The highest chance of a poor harvest there is ' + near[0].chance.pct + '%; ' + near[0].chance.usual_pct + '% is usual.' : '') + li(trustLine()) + '</ul>' };
  }
  /* No region with 1% of world exports is flagged: say how many stand at Warning and which of them the world buys most from. */
  function warnHtml(flagged, n, on) {
    var W = on ? flagged.filter(function (r) { return r.level === 'warning'; }) : [], top = W.filter(function (r) { var x = effectOf(r), w = x && x.effect && x.effect.exports; return w && w.t >= 10000 && FSEffect.regionStake(r) >= 0.1; }).sort(function (a, b) { return FSEffect.regionStake(b) - FSEffect.regionStake(a); }).slice(0, 2);
    if (!W.length) return '';
    return W.length + ' more ' + (W.length === 1 ? 'region is' : 'regions are') + ' at Warning.' + (top.length ? ' The largest shares of world exports among them: ' + top.map(function (r) { return esc(cropOf(r) + ' in ' + plain(r.place || r.area) + ', ' + cname(r.iso, r)) + ' <b>' + FSEffect.regionStake(r).toFixed(1) + '%</b>'; }).join('; ') + '.' : '');
  }
  /* The miss first, because that is what can hurt a reader; then how often a flag was right. */
  function trustLine() {
    var R = (CS.d || {}).chance_record; if (!R) return '';
    return '<span class="ew-tl1"><b>No flag is no guarantee.</b> On tested crops, Warnings and Alerts came a month before only ' + R.caught_pct + ' of 100 poor harvests. Of those given, ' + R.right_pct + ' in 100 were right. <a href="#ew-trust" data-ew-trust>How far to trust this</a></span>';
  }
  /* What the flags miss, from the tested record (chance_record.by_loss: one month before harvest, by how far the yield fell). */
  function missText(R) {
    var L = (R.by_loss || []).filter(function (x) { return x.from_pct === 20 && x.to_pct === 100; })[0];
    return L ? 'Of harvests more than 20% below normal, ' + L.flag_pct + ' in 100 had a Warning or Alert a month before' + (L.monitor_pct ? ' and ' + L.monitor_pct + ' a Raised risk' : '') + '. The other ' + (100 - L.flag_pct - (L.monitor_pct || 0)) + ' came with an Early sign or nothing.' : 'About ' + Math.round((100 - R.caught_pct) / 10) + ' in 10 poor harvests came without a Warning or Alert.';
  }
  /* The record of the flags, on the same scale as the chance column. */
  function rightHtml(R) {
    var l = function (t, y, v, u) { return '<div class="ew-rt"><dt>' + t + '<small>' + y[0] + '-' + y[1] + '</small></dt><dd><span class="ew-bar1" aria-hidden="true"><i style="width:' + v + '%"></i><u style="left:' + u + '%"></u></span><b>' + v + ' of 100</b><small>usual ' + u + '</small></dd></div>'; };
    var P = R.past_only;
    return '<aside class="ew-right" aria-labelledby="ew-rh"><h2 id="ew-rh">Warnings and Alerts that ended in a poor harvest</h2><dl>' + l('All past seasons', R.years, R.right_pct, R.flags_usual_pct) + (P ? l('Stricter: judged from earlier years', P.years, P.right_pct, P.flags_usual_pct) : '') + '</dl>' +
      '<p>' + missText(R) + ' ' + '<a href="#ew-record" data-ew-rec>The record</a></p></aside>';
  }
  /* What drives the flags, counted over the flagged crops by the reading families that fired. */
  var FAMILY = { veg: 'plants under stress', heat: 'heat' };
  function drivers(rows) {
    var n = {};
    rows.forEach(function (r) {
      var g = r;
      ((g.score && g.score.families) || []).forEach(function (f) {
        var t = f === 'rain' ? (g.score.direction === 'wet' ? 'too much rain' : 'too little rain') : f === 'soil' ? (g.score.direction === 'wet' ? 'wet soil' : 'dry soil') : FAMILY[f];
        if (t) n[t] = (n[t] || 0) + 1;
      });
    });
    return Object.keys(n).sort(function (a, b) { return n[b] - n[a]; }).map(function (t) { return t + ' (' + n[t] + ')'; });
  }
  /* What moved since about a week ago (data.changes, crop_level_history.json). Silent until there is an older day to compare with. */
  function changesHtml(d) {
    var c = d.changes;
    if (!c || !c.since || !(c.raised.length + c.lowered.length + c.lost)) return '';
    var li = function (x) { var g = FSCrop.region(x.id); return g ? '<li>' + icon(x.to) + '<a href="/?tab=map&amp;region=' + encodeURIComponent(x.id) + '" data-satgo="' + esc(x.id) + '">' + esc(cropOf(g)) + ', ' + esc(plain(g.place || g.area)) + ', ' + esc(g.country || g.iso) + '</a> ' + esc(FSCrop.word[x.from] || x.from) + ' to ' + esc(FSCrop.word[x.to] || x.to) + '</li>' : ''; };
    var part = function (t, a) { return a.length ? '<div><b>' + t + ' (' + a.length + ')</b><ul>' + a.slice(0, 5).map(li).join('') + '</ul></div>' : ''; };
    return '<details class="ew-fold ew-chf"><summary>Since ' + esc(fmtDate(c.since)) + ': ' + c.raised.length + ' worse, ' + c.lowered.length + ' better</summary><div class="ew-chg">' + part('Worse', c.raised) + part('Better', c.lowered) + '</div>' + (c.lost ? '<p class="ew-cl-lead">' + c.lost + (c.lost === 1 ? ' flag' : ' flags') + ' went because the reading is missing. That is not an improvement.</p>' : '') + '</details>';
  }
  /* 2026-12-25: the tested record of the flags (data.chance_record). And data.ladder_record for the crops and places without a tested chance. */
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
      '<li><b>' + missText(R) + '</b>' + (R.missed_green_pct != null ? ' In ' + R.missed_green_pct + ' of 100 harvests missed without any level, the plants had looked normal or greener from space.' : '') + '</li>' +
      (past ? '<li>Stricter test, ' + past.years[0] + '-' + past.years[1] + ' with the rule and its crops chosen on earlier years only: right ' + past.right_pct + ' times in 100' + (past.flags_usual_pct != null ? ', where ' + past.flags_usual_pct + ' is usual' : '') + ', and about ' + n10(past.caught_pct) + ' in 10 poor harvests came without a Warning or Alert.</li>' : '') +
      '<li>These figures are only for the crops and countries where such flags proved useful.</li>' +
      '<li>Poor means a yield more than 10% below the region\'s trend. ' + R.regions.toLocaleString('en-GB') + ' regions, ' + R.seasons.toLocaleString('en-GB') + ' seasons, ' + R.years[0] + '-' + R.years[1] + '.</li></ul>' +
      '<details class="ew-fold"><summary>The record by months and by crop</summary>' + (mon.length ? table(['Months before harvest', 'Flags right', 'Usual there', 'Poor harvests flagged'], mon.map(function (m) { return '<tr><th scope="row">' + (m.months ? m.months : 'Harvest under way') + '</th><td>' + m.right_pct + '%</td><td>' + (m.flags_usual_pct != null ? m.flags_usual_pct + '%' : '-') + '</td><td>' + m.caught_pct + '%</td></tr>'; }).join(''), 'Record by months before harvest') : '') +
      (crops ? table(['Crop', 'Flags right', 'Usual', 'Flags', 'Works'], crops, 'Record by crop') + '<p class="ew-cl-lead">Works: the flags beat the usual chance in at least 97 of 100 redrawn histories. A higher percentage alone can still be luck. A dash means fewer than 10 flags, too few for a percentage.' + (none.length ? ' No better than usual in ' + esc(none.join(', ')) + '.' : '') + '</p>' : '') + '</details>' +
      '<p class="ew-tr-src">' + (R.source ? esc(R.source) + '. ' : '') + (R.built ? 'Built ' + esc(fmtDate(R.built)) + '.' : '') + '</p>';
  }
  /* How far to trust a flag: right, false alarm, missed, and the regions nobody could test. The full record is one fold away. */
  function trustHtml(R, L, hi) {
    var un = hi.filter(function (r) { return !isTested(r) && !r.perennial; }).length, yr = hi.filter(function (r) { return r.perennial; }).length, P = R.past_only, four = (R.by_months || []).filter(function (m) { return m.months === 4; })[0];
    var B = L && L.b && L.b.eras && L.b.eras['2013-2024'], b = B && B.all && B.all.steps, wm = b && b.warning, mo = b && b.monitor;
    return '<section class="ew-trust" aria-labelledby="ew-trust"><h2 class="ew-cl-h3" id="ew-trust" tabindex="-1">How far to trust this</h2><div class="ew-top">' + rightHtml(R) + '<ul class="ew-bul ew-tr-l">' +
      '<li><b>' + (100 - R.right_pct) + ' of 100 Warnings and Alerts were false alarms.</b> No poor harvest followed. These figures count only the crops and countries where the flags proved useful.</li>' +
      (four ? '<li><b>Early flags miss more.</b> Four months before harvest, ' + four.right_pct + ' of 100 were right and they came before ' + four.caught_pct + ' of 100 poor harvests.</li>' : '') +
      (R.from_monitor ? '<li><b>Raised risk catches more and is right less often.</b> With it, flags came before ' + R.from_monitor.caught_pct + ' of 100 poor harvests, and ' + R.from_monitor.right_pct + ' of 100 flags were right (' + R.from_monitor.usual_pct + ' is usual).</li>' : '') +
      (un ? '<li><b>' + un + ' of the ' + hi.length + ' flagged regions grow seasonal crops without a tested chance.</b> ' + hi.filter(isTested).length + ' have one. For the ' + un + ', weather and plant readings alone set the level.' + (wm && mo ? ' There, ' + wm.poor_pct + ' of 100 Warnings were right and ' + mo.poor_pct + ' of 100 Raised risks, in 2013-2024.' + (B.all.caught_pct != null ? ' Those Warnings came before only ' + B.all.caught_pct + ' of 100 poor harvests.' : '') : '') + '</li>' : '') +
      (yr ? '<li><b>' + yr + ' grow all year,</b> such as cocoa, coffee and oil palm. We tested their dry-spell rule on 150 past cocoa harvests: 3 of the 11 it flagged were poor, about the usual 1 in 4. That is too few to prove anything, so read these as a reason to look, not as a forecast.</li>' : '') + '</ul></div>' +
      '<details class="ew-fold" id="ew-record-fold"><summary>The full record, by month and by crop</summary>' + recordHtml(R) + '</details></section>';
  }
  /* Harvests that began or ended since: the level each region stood at then (region.result). An estimate, so it never counts as a flag. */
  function resultsHtml(d) {
    var R = d.regions.filter(function (r) { return r.state === 'season_result' && (r.result === 'alert' || r.result === 'warning'); }); if (!R.length) return '';
    var part = function (lv) { var L = R.filter(function (r) { return r.result === lv; }); return L.length ? '<li>' + icon(lv) + ' <b>' + FSCrop.word[lv] + ':</b> ' + byCountry(L) + '.</li>' : ''; };
    return '<section class="ew-res"><h2 class="ew-cl-h3">Harvests that probably ended poor</h2><p class="ew-ft">Our level when the harvest began. Official yields come later.</p><ul class="ew-bul">' + part('alert') + '</ul>' + (R.some(function (r) { return r.result === 'warning'; }) ? '<details class="ew-fold"><summary>And ' + R.filter(function (r) { return r.result === 'warning'; }).length + ' at Warning</summary><ul class="ew-bul">' + part('warning') + '</ul></details>' : '') + '</section>';
  }
  /* Where the European Commission's crop monitor (JRC ASAP) lists a hotspot and our own levels are lower. It sets no level here. */
  function outsideHtml(d) {
    var O = d.outside || {}, K = Object.keys(O), G = K.filter(function (k) { return O[k].gap; }).sort(function (a, b) { return O[b].code - O[a].code || cname(a).localeCompare(cname(b)); }); if (!K.length) return '';
    var li = function (k) { var o = O[k]; return '<li><b>' + esc(cname(k)) + '</b>, ' + esc(o.label) + '; ours: ' + esc(!o.our_level ? 'not judged' : o.our_level !== 'none' ? FSCrop.word[o.our_level] : 'no flag') + '.' + (o.text ? ' ' + esc(o.text) : '') + '</li>'; };
    return '<section class="ew-res"><h2 class="ew-cl-h3">Where the EU is more worried than we are</h2><p class="ew-ft">' + G.length + ' of the ' + K.length + ' countries the European Commission lists with a crop problem. Its view moves our level only where our own readings are bad too.</p><ul class="ew-bul">' + G.map(li).join('') + '</ul><p class="ew-ft"><a style="color:inherit" href="' + esc(O[K[0]].url) + '" target="_blank" rel="noopener">JRC ASAP</a>, ' + esc(fmtDate(O[K[0]].date)) + '.</p></section>';
  }
  /* ---------- the map beside the answer: the regions of the list below, framed on them, so a part of the world zooms in ---------- */
  var MARK = { alert: 13, warning: 9, monitor: 9, watch: 6 };
  var mapCap = function (sel, part) { return sel.length ? sel.length + (sel.length === 1 ? ' region' : ' regions') + (part ? ' at Warning or Alert.' : ' in the list below.') + ' Click a mark for its report. Marks that would overlap are set side by side.' : 'No region matches this filter.'; };
  function markText(g) { return cap(cropOf(g)) + ', ' + plain(g.place || g.area) + ', ' + cname(g.iso, g) + ': ' + FSCrop.word[g.level] + '.' + (isTested(g) ? ' ' + g.chance.pct + '% chance of a poor harvest, usual ' + g.chance.usual_pct + '%.' : ' ' + whyHead(g) + '.'); }
  function mapDraw(el, sel) {
    var box = el.querySelector && el.querySelector('.ew-mapb'); if (!box || !window.d3 || !window.ResizeObserver) return;
    var cap_ = box.nextElementSibling, rest = cap_.textContent, w0 = 0;
    box.addEventListener('mouseover', function (ev) { var a = ev.target.closest('a'); cap_.textContent = a ? a.getAttribute('aria-label') : rest; });
    box.addEventListener('mouseleave', function () { cap_.textContent = rest; });
    var geo = window._geoPromise || (window._geoPromise = fetch('data/geo/ne_50m_admin_0_countries.geojson').then(function (r) { if (!r.ok) throw new Error('geo ' + r.status); return r.json(); }));
    geo.then(function (g) {
      new ResizeObserver(function () { var w = Math.round(box.clientWidth); if (w && w !== w0) { w0 = w; box.innerHTML = mapSvg(g.features || [], sel, w); } }).observe(box);
    }).catch(function () { window._geoPromise = null; box.innerHTML = '<p class="ew-ft">The country outlines did not load, so there is no map. The list below is complete.</p>'; });
  }
  function mapSvg(feats, sel, W) {
    var small = W < 520, H = small ? 220 : Math.round(Math.min(400, Math.max(300, W * 0.42))), P = sel.filter(function (r) { return r.lon != null && r.lat != null; });
    var span = function (k, pad, min) { var e = d3.extent(P, function (r) { return r[k]; }), m = (e[0] + e[1]) / 2, h = Math.max((e[1] - e[0]) / 2 + pad, min / 2); return [m - h, m + h]; };
    var lo = P.length ? span('lon', 9, 40) : [-170, 170], la = P.length ? span('lat', 7, 26) : [-50, 65], c = (lo[0] + lo[1]) / 2, pts = [];
    for (var i = 0; i <= 8; i++) { var x = lo[0] + (lo[1] - lo[0]) * i / 8; pts.push([x, Math.max(-58, la[0])], [x, Math.min(74, la[1])]); }
    var pr = d3.geoNaturalEarth1().rotate([-c, 0]).fitExtent([[0, 0], [W, H]], { type: 'MultiPoint', coordinates: pts }).clipExtent([[0, 0], [W, H]]), path = d3.geoPath(pr), has = {}, land = '', on = '';
    P.forEach(function (r) { has[r.iso] = 1; });
    feats.forEach(function (f) { var p = f.properties || {}, d = (p.ADMIN || p.name) === 'Antarctica' ? '' : path(f); if (!d) return; if (has[p.ISO_A3 && p.ISO_A3 !== '-99' ? p.ISO_A3 : p.ADM0_A3]) on += d; else land += d; });
    /* The worst level is drawn last, on top. Marks that would cover each other move apart, a few pixels at most. */
    var M = P.map(function (r) { var q = pr([r.lon, r.lat]); return { r: r, x: q[0], y: q[1], s: MARK[r.level] - (small ? 1 : 0) }; });
    M.forEach(function (m) { m.x0 = m.x; m.y0 = m.y; });
    d3.forceSimulation(M).stop().force('x', d3.forceX(function (m) { return m.x0; }).strength(0.35)).force('y', d3.forceY(function (m) { return m.y0; }).strength(0.35)).force('c', d3.forceCollide(function (m) { return m.s / 2 + 0.5; }).strength(0.9)).tick(80);
    M.sort(function (a, b) { return ORD[b.r.level] - ORD[a.r.level]; });
    var svg = function (m) { return FSWarnMap.icon(m.r.level, m.s).replace('<svg ', '<svg x="' + (m.x - m.s / 2).toFixed(1) + '" y="' + (m.y - m.s / 2).toFixed(1) + '" '); };
    var marks = window.FSWarnMap ? M.map(function (m) { return '<a href="/?tab=map&amp;region=' + encodeURIComponent(m.r.id) + '" data-satgo="' + esc(m.r.id) + '" tabindex="-1" aria-label="' + esc(markText(m.r)) + '"><circle class="hit" cx="' + m.x.toFixed(1) + '" cy="' + m.y.toFixed(1) + '" r="9"/>' + svg(m) + '</a>'; }).join('') : '';
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="Map of ' + P.length + ' growing regions, by level. The list below names each one."><path class="land" d="' + land + '"/><path class="land is-on" d="' + on + '"/>' + marks + mapNames(M, sel, W, H, small) + '</svg>';
  }
  /* Names on the map: every Alert, then the first Warnings (or the first of the chosen level), each in the nearest free spot. */
  function mapNames(M, sel, W, H, small) {
    var used = [], named = {}, o = '', most = small ? 3 : 9, n = 0, top = sel.filter(function (r) { return F.lv || F.zone || F.crop || r.level === 'alert' || r.level === 'warning'; });
    var fam = LV.reduce(function (a, lv) { return a.concat(families(top.filter(function (r) { return r.level === lv; }))); }, []), hit = function (b, u) { return b[0] < u[2] + 5 && b[2] > u[0] - 5 && b[1] < u[3] + 2 && b[3] > u[1] - 2; };
    fam.forEach(function (R) {
      if (named[R[0].iso + R[0].crop] || (n >= most && R[0].level !== 'alert')) return;   /* one name per crop and country, at its worst level */
      var A = M.filter(function (m) { return R.indexOf(m.r) >= 0; }), name = cap(cropOf(R[0])) + ', ' + cname(R[0].iso, R[0]), pct = isTested(R[0]) ? FSEffect.chanceText(R).replace('Poor harvest chance ', '') : ''; if (!A.length) return;
      var w = (name.length + (pct ? pct.length + 1.5 : 0)) * 6.5 + 4, best = null;
      A.forEach(function (a) { [11, 22, 36, 52, 70, 92].forEach(function (d) { for (var k = 0; k < 16; k++) {
        var an = k * Math.PI / 8, ex = a.x + d * Math.cos(an), ey = a.y + d * Math.sin(an), right = Math.cos(an) > -0.01, b = [right ? ex : ex - w, ey - 8, right ? ex + w : ex, ey + 8];
        if (b[0] < 4 || b[2] > W - 4 || b[1] < 4 || b[3] > H - 4 || used.some(function (u) { return hit(b, u); })) continue;
        var cost = d / 12 + 4 * M.filter(function (m) { return m.x > b[0] - 5 && m.x < b[2] + 5 && m.y > b[1] - 4 && m.y < b[3] + 4; }).length;
        if (!best || cost < best.c) best = { c: cost, b: b, a: a, ex: ex, ey: ey, right: right, d: d };
      } }); });
      if (!best || (best.c > 9 && R[0].level !== 'alert')) return;
      n++; used.push(best.b); named[R[0].iso + R[0].crop] = 1;
      o += (best.d > 11 ? '<path class="ln" d="M' + best.a.x.toFixed(1) + ' ' + best.a.y.toFixed(1) + 'L' + best.ex.toFixed(1) + ' ' + best.ey.toFixed(1) + '"/>' : '') + '<text x="' + (best.ex + (best.right ? 2 : -2)).toFixed(1) + '" y="' + (best.ey + 4).toFixed(1) + '" text-anchor="' + (best.right ? 'start' : 'end') + '"' + (R[0].level === 'alert' ? ' class="is-al"' : '') + '>' + esc(name) + (pct ? ' <tspan>' + pct + '</tspan>' : '') + '</text>';
    });
    return '<g class="nm" aria-hidden="true">' + o + '</g>';
  }
  function renderCropList() {
    var el = document.getElementById('ew-crop-list'); if (!el) return;
    if (!el.innerHTML) el.innerHTML = '<p class="ew-cl-lead">Reading the crop signals…</p>';
    loadCs().then(function (d) {
      if (!d) { el.innerHTML = '<p class="ew-cl-lead">The crop-signal file did not load' + (CS.err ? ' (' + esc(CS.err) + ')' : '') + '. Nothing is shown rather than a guess.</p>'; return; }
      var all = [];
      Object.keys(d.country_crops || {}).forEach(function (iso) { (d.country_crops[iso] || []).forEach(function (r) { if (r) all.push(Object.assign({ iso: iso }, r)); }); });
      /* This list and the map both count growing regions, each with its own level. */
      var chance = !!(window.FSEffect && FSEffect.hasChance && FSEffect.hasChance()), CR = d.chance_record, LR = d.ladder_record, MEAN = d.meaning || {};
      var flagged = d.regions.filter(function (r) { return ORD[r.level] <= 3; }).sort(function (a, b) {
        return (chance ? FSEffect.byRisk(a, b) : 0) || ORD[a.level] - ORD[b.level] || (typeof window.fsRankFlagged === 'function' ? window.fsRankFlagged(a, b) : 0) || (b.share_of_national || 0) - (a.share_of_national || 0); });
      readFilter(flagged);
      var asOf = esc(fmtDate(d.as_of_date || '')), n = { alert: 0, warning: 0, monitor: 0, watch: 0 }, nNo = {};
      flagged.forEach(function (r) { n[r.level]++; if (!isTested(r)) nNo[r.level] = (nNo[r.level] || 0) + 1; });
      /* A record is claimed only for crops that have one: none for a chosen crop without it. */
      var picked = F.crop && flagged.filter(function (r) { return cropOf(r) === F.crop; })[0], own = picked && CR && (CR.by_crop || {})[picked.crop];
      var levelRecord = function (lv) {
        if (!CR) return '';
        var l = (CR.levels || {})[lv];
        if (picked && !(own && own.works)) return ' No tested record for ' + esc(F.crop) + '.';
        return l && l.poor_pct != null ? ' Across crops with a tested record, ' + l.poor_pct + ' of 100 such seasons ended poor.' + (nNo[lv] ? ' ' + nNo[lv] + ' of these ' + n[lv] + ' regions have no tested chance.' : '') : '';
      };
      var phone = !!(window.matchMedia && window.matchMedia('(max-width:600px)').matches);   /* a shorter list, and the level texts in a fold */
      var mean = function (lv) { return esc(chance ? FSEffect.meaning(lv) : MEAN[lv] || ''); }, W = FSCrop.word;
      var tab = function (lv, t, c) { return '<button type="button" data-ewf-lv="' + lv + '" aria-pressed="' + (F.lv === lv) + '">' + (lv ? icon(lv) : '') + '<span>' + t + '</span><b>' + c + '</b></button>'; };
      var nf = { alert: 0, warning: 0, monitor: 0, watch: 0 }; flagged.forEach(function (r) { if ((!F.crop || cropOf(r) === F.crop) && (!F.zone || zoneOf(r.iso) === F.zone)) nf[r.level]++; });   /* the tabs count what the crop and part of the world leave */
      var inLv = function (r) { return F.lv ? r.level === F.lv : r.level !== 'watch'; }, pool = flagged.filter(inLv);
      var sel = pool.filter(function (r) { return (!F.crop || cropOf(r) === F.crop) && (!F.zone || zoneOf(r.iso) === F.zone); });
      var opts = function (vals, cur, t) { var u = {}; vals.forEach(function (v) { if (v) u[v] = (u[v] || 0) + 1; }); if (cur && !u[cur]) u[cur] = 0; return '<option value="">' + t + '</option>' + Object.keys(u).sort().map(function (k) { return '<option value="' + esc(k) + '"' + (k === cur ? ' selected' : '') + '>' + esc(cap(k)) + ' (' + u[k] + ')</option>'; }).join(''); };
      var bar = '<div class="ew-tb"><div class="ew-tabs" role="group" aria-label="Filter by level">' + tab('', 'Raised risk and higher', nf.alert + nf.warning + nf.monitor) + LV.map(function (lv) { return tab(lv, W[lv], nf[lv]); }).join('') + '</div>' +
        '<div class="ew-cl-tools"><select data-ewf="crop" aria-label="Crop">' + opts(pool.map(cropOf), F.crop, 'All crops') + '</select><select data-ewf="zone" aria-label="Part of the world">' + opts(pool.map(function (r) { return zoneOf(r.iso); }), F.zone, 'Whole world') + '</select>' +
        (F.crop || F.zone ? '<button type="button" class="ew-cl-btn" data-ewf-clear>Clear</button>' : '') + '<a href="/?tab=map" data-tabgo="map" data-fsmode-go="warning">On the map</a></div></div>' +
        (F.lv ? '<p class="ew-mean">' + mean(F.lv) + levelRecord(F.lv) + '</p>' : '');
      /* Worst level first; inside a level the largest exports at risk first, as on the map. */
      var groups = LV.map(function (lv) { return [lv, W[lv], sel.filter(function (r) { return r.level === lv; })]; });
      var body = groups.filter(function (g) { return g[2].length; }).map(function (g) {
        var L = g[2], N = families(L), cut = g[0] === 'alert' ? N.length : phone ? 3 : 5, more = N.length > cut + 1;   /* an Alert is never behind the button */
        return '<tbody><tr class="ew-gr"><th colspan="6" scope="rowgroup">' + icon(g[0]) + g[1] + ' <span>' + L.length + (L.length === 1 ? ' region' : ' regions') + (F.lv ? '' : '. ' + SHORT[g[0]]) + '</span></th></tr>' + (F.all[g[0]] || !more ? N : N.slice(0, cut)).map(familyHtml).join('') +
          (more ? '<tr class="ew-mr"><td colspan="6"><button type="button" class="ew-cl-btn" data-ewf-all="' + g[0] + '" aria-expanded="' + !!F.all[g[0]] + '">' + (F.all[g[0]] ? 'Show fewer' : 'Show all ' + L.length + ' regions') + '</button></td></tr>' : '') + '</tbody>'; }).join('');
      var table = sel.length ? '<table class="ew-t is-ew"><caption class="ew-sr">Growing regions by crop, with the chance of a poor harvest</caption><thead><tr><th scope="col">Crop and region</th><th scope="col">Chance of a poor harvest<small><i class="ew-k ew-ku"></i>usual here</small></th><th scope="col">What was measured<small><i class="ew-k"></i>normal</small></th><th scope="col">Harvest<span class="ew-hl is-ax" aria-hidden="true">' + months().map(function (m) { return '<i>' + MON[m].charAt(0) + '</i>'; }).join('') + '</span></th><th scope="col">Who depends on it</th><th scope="col"><span class="ew-sr">Details</span></th></tr></thead>' + body + '</table>'
        : '<p class="ew-cl-lead">No flagged region matches this filter. <button type="button" class="ew-cl-btn" data-ewf-clear>Clear the filter</button></p>';
      var dr = drivers(flagged.filter(function (r) { return r.level !== 'watch'; }));
      var foot = '<p class="ew-ft"><span class="ew-hl is-key" aria-hidden="true"><i class="g"></i></span> in the field <span class="ew-hl is-key" aria-hidden="true"><i class="h"></i></span> harvest. <span class="ew-ph">The blue line in a chance bar is the usual chance; the white line in a reading is normal. </span>' + d.regions.length.toLocaleString('en-GB') + ' growing regions checked, as of ' + asOf + '.</p><details class="ew-fold"><summary>How the list is ordered</summary><p class="ew-cl-lead">' + (chance ? 'The highest level comes first. Each level runs from the largest world exports at risk down, weighed by the chance of a poor harvest (the usual ' + ((CR && CR.usual_pct) || '') + '% where it is not tested). '  + '' : '') + 'World exports that grow here: the country\'s share of world exports times this region\'s share of the national crop area (USDA season forecast, else FAOSTAT 2024). ' + (dr.length ? 'Causes over all regions at Raised risk or higher: ' + esc(dr.slice(0, 3).join(', ')) + '.' : '') + '</p></details>';
      var quiet = all.filter(function (r) { return r.level === 'none'; }), nod = all.filter(function (r) { return r.level === 'no_data'; });
      var byCty = {}; quiet.forEach(function (r) { var c = cname(r.iso); (byCty[c] = byCty[c] || []).push(cropOf(r)); });
      var quietHtml = quiet.length ? '<details class="ew-fold ew-cl-quiet"><summary>' + quiet.length + ' national crops checked, no flag' + (nod.length ? ' (' + nod.length + ' more without data)' : '') + '</summary><p>' +
        Object.keys(byCty).sort().map(function (c) { return '<b>' + esc(c) + '</b> ' + esc(byCty[c].join(', ')); }).join(' · ') + '</p></details>' : '';
      var t = document.getElementById('ew-asof'); if (t) t.textContent = 'As of ' + fmtDate(d.as_of_date || '');
      var A = answerHtml(d, flagged, n, chance), pair = resultsHtml(d) + outsideHtml(d), hot = sel.filter(function (r) { return r.level === 'alert' || r.level === 'warning'; }), part = phone && !F.lv && hot.length > 0 && hot.length < sel.length, onMap = part ? hot : sel;   /* a phone map has room for the two highest levels */
      el.innerHTML = '<div class="ew-hero"><p class="ew-ans">' + A.lead + '</p><figure class="ew-map"><div class="ew-mapb"></div><figcaption>' + mapCap(onMap, part) + '</figcaption></figure><div class="ew-facts">' + A.facts + changesHtml(d) + '</div></div>' + bar + table + foot + (pair ? '<div class="ew-two">' + pair + '</div>' : '') + (CR ? trustHtml(CR, LR, flagged.filter(function (r) { return r.level !== 'watch'; })) : '') + quietHtml +
        '<details class="ew-fold"><summary>How a level is set</summary><p class="ew-cl-lead">Crops where satellites and weather records already show a problem, one written rule per level.</p><ul class="ew-bul">' + (CR ? '<li>Alert needs a tested harvest record. Everywhere else Warning is the highest level, and Raised risk for crops where flags have not proved themselves.</li>' : '') +
        (CR ? '<li>Where the chance of a poor harvest is tested, that chance sets the level. Early sign: 20% or more, and 1.1 times the usual chance there. Raised risk: 23% and 1.2 times. Warning: 45%, or 35% with a second cause (rain short in the deciding months, more hot days than usual, or an El Niño that counts there); once given it stays while the chance is at least 1.3 times usual. Alert: 50% and 1.8 times, with two separate signs: weak plants, and beside them the reading of four weeks earlier or an El Niño.</li><li>El Niño counts where past harvests of that same crop prove it: summer crops in Africa south of 15°S and in northern Brazil, but not a crop there that it did not hurt. Alone it gives a Raised risk, with stressed plants a Warning. 5 or 6 months before a harvest, when plants cannot tell yet, it gives a Warning by itself if the past record there is bad enough.</li><li>Where no chance is tested, plain readings of plants, water, heat and frost set the level, each against the limits of that crop. It stops at Warning, and at Early sign for crops where such readings have not proved themselves, unless a killing frost passed or an El Niño counts.</li><li><b>What differs per crop and region:</b> the calendar, the months that decide the harvest, the heat and frost limits, the usual chance of a poor harvest, whether plain readings may give a Raised risk, and the El Niño record.</li><li>Tree crops, sugarcane, cassava and bananas: a shortage of rain is set against the harvest it reaches months later, and stops at Raised risk by itself. A reported fall of 20% or more can lift it to Warning.</li><li>A level goes up at once and comes down one step at a time, after two better readings. A Warning or Alert stands while the harvest is brought in. After that the season is closed and keeps its last level as a result.</li>' : '') + '<li>' + (CR ? 'The rules use' : 'Levels come from') + ' observed satellite and reanalysis readings. Forecasts, conflict, floods and prices are shown beside a level and never set one. Two exceptions, neither tested on past harvests: flood water that stays for weeks can give bananas, plantains and cassava a Warning, and a dated report of a fall of 20% or more, or the EU crop monitor, can move a level one step where our own reading is bad too.</li>' +
        '<li>Each growing region is checked against its own 1991-2020 normal for the week: NOAA vegetation health, CHIRPS 30-day rain, NOAA CPC hot days and frost, and ERA5 root-zone soil.</li>' +
        '<li>The count here and on the map is growing regions. Country pages give one level per crop. A level counts in full when its regions hold 25% or more of the national crop area together. At 10-25% it drops one step, under 10% two steps, but never below Early sign. "One signal" means the level rests on one reading family.</li>' +
        '<li>Nothing is scored between harvest and planting. Winter crops at rest can reach Early sign at most.</li></ul>' +
        (d.rules ? '<details class="ew-rules"><summary>The written rules</summary><pre>' + esc(d.rules) + '</pre></details>' : '') + '</details>';
      mapDraw(el, onMap);
    });
  }

  document.addEventListener('change', function (ev) { var k = ev.target.getAttribute && ev.target.getAttribute('data-ewf'); if (k) { F[k] = ev.target.value; F.all = {}; redo('[data-ewf="' + k + '"]'); } });
  document.addEventListener('click', function (ev) {
    var j = ev.target.closest && ev.target.closest('[data-ew-rec]'), h = j && document.getElementById('ew-record');
    if (ev.target.closest && ev.target.closest('[data-ew-trust]')) h = document.getElementById('ew-trust');
    if (h) { var fold = h.closest('details'); if (fold) fold.open = true; ev.preventDefault(); h.tabIndex = -1; h.scrollIntoView({ block: 'center' }); h.focus({ preventScroll: true }); return; }
    var b = ev.target.closest && ev.target.closest('#ew-crop-list [data-ewf-lv],#ew-crop-list [data-ewf-clear],#ew-crop-list [data-ewf-all]');
    if (!b) { openRow(ev); return; }
    if (b.hasAttribute('data-ewf-all')) { var k = b.getAttribute('data-ewf-all'); F.all[k] = !F.all[k]; redo('[data-ewf-all="' + k + '"]'); return; }
    F.all = {};
    if (b.hasAttribute('data-ewf-clear')) { F.crop = F.zone = ''; redo('[data-ewf="crop"]'); return; }
    var lv = b.getAttribute('data-ewf-lv'); F.lv = lv; redo('[data-ewf-lv="' + lv + '"]');
  });
  /* A click anywhere in a row opens it; links keep their own job. The details are written the first time a row opens. */
  function openRow(ev) {
    var r = ev.target.closest && ev.target.closest('#ew-crop-list tr.ew-r'); if (!r || ev.target.closest('a') || String(window.getSelection && getSelection())) return;
    var id = r.getAttribute('data-ewr'), g = FSCrop.region(id), dt = r.nextElementSibling, on = F.open[id] = !F.open[id]; if (!g || !dt) return;
    if (on && !dt.firstChild.firstChild) dt.firstChild.innerHTML = detailHtml(g, effectOf(g));
    dt.hidden = !on; r.classList.toggle('is-open', on); r.querySelector('[data-ewo]').setAttribute('aria-expanded', on);
  }
  /* The filter stands in the address (?level=warning&crop=maize&area=africa), so a chosen list can be shared. */
  var slug = function (t) { return String(t || '').toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, ''); };
  var LVURL = { alert: 'alert', warning: 'warning', monitor: 'raised-risk', watch: 'early-sign' };
  function readFilter(rows) {
    var p = new URLSearchParams(location.search);
    if (!p.get('level') && !p.get('crop') && !p.get('area')) { if (F.lv || F.crop || F.zone) writeFilter(); return; }   /* back on the tab: the chosen filter returns to the address */
    var of = function (k, get) { var w = p.get(k), v = ''; if (w) rows.some(function (r) { var x = get(r); return slug(x) === w && (v = x); }); return v; };
    F.lv = Object.keys(LVURL).filter(function (k) { return LVURL[k] === p.get('level'); })[0] || '';
    F.crop = of('crop', cropOf); F.zone = of('area', function (r) { return zoneOf(r.iso); });
  }
  function writeFilter() { if (typeof updateURL === 'function') updateURL({ level: LVURL[F.lv] || null, crop: slug(F.crop) || null, area: slug(F.zone) || null }); }
  function redo(focus) { writeFilter(); renderCropList(); setTimeout(function () { var e = document.querySelector('#ew-crop-list ' + focus); if (e) e.focus({ preventScroll: true }); }, 0); }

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
    return '<div class="ew-sat-h"><span>Observed. Classes from NOAA (VHI) and the WMO SPI guide. A reading is not a level: the level also needs the crop stage.</span></div><div class="ew-sat-cols">' + cols + '</div>';
  }
  (function () {
    var st = document.createElement('style'); st.id = 'fs-warning-sat-styles';
    st.textContent = '.ew-sat-read:empty{display:none;}.ew-sat-read{margin-bottom:16px;}.ew-sat-cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;}' +
      '.ew-sat-cols{gap:16px 48px;}.ew-sat-ct{font-size:14px;font-weight:600;color:var(--t1);}#tab-warning .ew-sat-asof{font:12px/1.5 Geist,sans-serif;color:var(--t2);}#tab-warning .ew-satcs{display:flex;flex-wrap:wrap;gap:4px 16px;margin:8px 0;}#tab-warning .ew-satc{border:0;padding:0;background:none;font-size:12px;color:var(--t2);}' +
      '.ew-sat-ul{margin:7px 0 0;padding-left:16px;font-size:13px;line-height:1.45;color:var(--t2);}.ew-sat-ul li{margin-bottom:4px;}.ew-sat-ul a{color:var(--accent);}' +
      '.ew-sat-more summary{cursor:pointer;font-size:12px;color:var(--t2);margin-top:4px;}' +
      '@media (max-width:900px){.ew-sat-cols{grid-template-columns:1fr;}}' +
      '.ew-cl-h4{font-size:14px;font-weight:600;color:var(--t1);margin:16px 0 4px;}.ew-tr-src{font-size:12px;color:var(--t2);margin:0 0 14px;max-width:90ch;overflow-wrap:anywhere;}';
    document.head.appendChild(st);
  })();

  /* ---------- satellite snapshot strip (in a fold: pictures, not readings) ---------- */
  var STRIP = ['ndvi', 'rain', 'soil', 'lst', 'fires'];
  function renderStrip() {
    var el = document.getElementById('ew-sat-strip'); if (!el) return;
    el.innerHTML = '<details class="ew-fold"><summary>Satellite readings, all growing regions</summary><div class="ew-sat-read"></div></details>' + (window.FSSat ? '<details class="ew-fold ew-sat-fold"><summary>Satellite snapshot: newest NASA GIBS image of 5 layers, whole world</summary><div class="ew-sat-row"></div>' +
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
  var SHOCK = { watch: 0, monitor: 0, warning: 0.10, alert: 0.20 };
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
        if (!rows.length) { note('<b>No Warning or Alert rows as of ' + esc(fmtDate(d.as_of || '')) + '.</b> Raised risk and Early sign rows carry a 0% shock under this assumption, so there is nothing to seed.'); return; }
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
          'Production shock sizes are an <b>illustrative assumption</b>, not a forecast: Early sign 0, Warning -10%, Alert -20%. ' +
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
  var ORD = { alert: 0, warning: 1, monitor: 2, watch: 3, none: 4, no_data: 5 };
  var FLAG = { alert: 1, warning: 1, monitor: 1, watch: 1 };
  var W = { d: null, err: null, mode: null };
  var col = function (lv) { return FSCrop.colour[lv] || FSCrop.colour.no_data; };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var cname = function (iso) { var c = typeof byISO === 'function' ? byISO(iso) : null; return (c && c.name) || (W.d && (W.d.regions.filter(function (r) { return r.iso === iso; })[0] || {}).country) || iso; };
  var map = function () { return window.Globe && Globe.state && Globe.state.map; };

  /* Fixed-size level mark: Alert a triangle with "!", Warning a filled disc, Raised risk a ring, Early sign a small disc, no flag a small dot. White edge on a
     dark casing, so it stands out on every map layer. Shape carries the level as well as colour, so it reads without colour vision. */
  function icon(lv, px) {
    var c = col(lv), s = px || 14;
    var path = lv === 'alert' ? '<path d="M7 1.6 12.7 12H1.300Z" fill="none" stroke="#0b0d10" stroke-width="2.600" stroke-linejoin="round"/><path d="M7 1.6 12.7 12H1.300Z" fill="' + c + '" stroke="#fff" stroke-width="1.100" stroke-linejoin="round"/><path d="M7 5.200v3.200M7 10.200v.1" stroke="#fff" stroke-width="1.500" stroke-linecap="round"/>'
      : lv === 'warning' ? '<circle cx="7" cy="7" r="6.4" fill="#0b0d10"/><circle cx="7" cy="7" r="5.200" fill="' + c + '" />'
      : lv === 'monitor' ? '<circle cx="7" cy="7" r="5.800" fill="#0b0d10"/><circle cx="7" cy="7" r="3.700" fill="none" stroke="' + c + '" stroke-width="2.200"/>'
      : lv === 'watch' ? '<circle cx="7" cy="7" r="4.200" fill="#0b0d10"/><circle cx="7" cy="7" r="3.200" fill="' + c + '"/>'
      : '<circle cx="7" cy="7" r="2.6" fill="' + (lv === 'none' ? '#c9c6bb' : 'none') + '" stroke="#0b0d10" stroke-width="1.2"' + (lv === 'none' ? '' : ' stroke-dasharray="1.5 1.5"') + '/>';
    return '<svg class="ewm-ic" viewBox="0 0 14 14" width="' + s + '" height="' + s + '" aria-hidden="true">' + path + '</svg>';
  }

  var CSS =
    '.ewm-list{list-style:none;margin:8px 0 0;padding:0;}' +
    '.ewm-it{padding:9px 0 9px;border-top:1px solid var(--b1);}' +
    '.ewm-t{display:flex;align-items:center;gap:7px;}.ewm-t .ewm-ic{flex:none;}' +
    '.ewm-n{flex:1;min-width:0;font-weight:500;font-size:12px;line-height:1.3;}' +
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
     A single control with four parts: mark, number, word. o.attr makes the parts
     filter buttons (o.on = the pressed level); without it they are plain text. */
  function levels(n, o) {
    o = o || {}; var K = ['alert', 'warning', 'monitor', 'watch'], W = (window.FSCrop && FSCrop.word) || {}, C = (window.FSCrop && FSCrop.colour) || {};
    return '<div class="flv' + (o.attr ? ' is-f' : '') + '"' + (o.attr ? ' role="group" aria-label="Show one level"' : '') + '><div class="flv-p">' + K.map(function (k) {
      var tag = o.attr ? 'button' : 'span';
      return '<' + tag + (o.attr ? ' type="button" ' + o.attr + '="' + k + '" aria-pressed="' + (o.on === k) + '"' : '') + ' class="flv-i" style="--c:' + (C[k] || '#8a887e') + '">' + icon(k, 13) + (o.key ? '' : '<b>' + (n[k] || 0) + '</b>') + '<span>' + (W[k] || k) + '</span>' + '</' + tag + '>';
    }).join('') + '</div></div>';
  }
  (function () { var st = document.createElement('style'); st.id = 'fs-level-bar'; st.textContent =
    '.flv{display:inline-block;max-width:100%;}.flv-p{display:flex;gap:16px;}.flv-i{display:inline-flex;align-items:center;gap:5px;padding:0;border:0;background:none;color:var(--t2);font:400 12px/1.3 Geist,sans-serif;white-space:nowrap;}.flv-i svg{flex:none;}.flv-i b{font-weight:600;color:var(--t1);font-variant-numeric:tabular-nums;}' +
    /* 2026-12-25: as a filter it is one row of text tabs on a rule, the same as on the Early warning page. No boxes. */
    '.flv.is-f{display:block;margin:12px 0;border-bottom:1px solid var(--b2);}.is-f .flv-p{display:grid;grid-template-columns:repeat(4,auto);justify-content:space-between;gap:0 12px;}.is-f .flv-i{display:grid;grid-template-columns:auto 1fr;gap:0 6px;text-align:left;padding:4px 0;margin-bottom:-1px;border-bottom:2px solid transparent;font-size:12px;cursor:pointer;}.is-f .flv-i b{font-size:16px;line-height:1.4;}.is-f .flv-i span{grid-column:1/-1;}' +
    '.is-f .flv-i:hover{color:var(--t1);}.is-f .flv-i[aria-pressed="true"]{color:var(--t1);font-weight:500;border-bottom-color:var(--t1);}.is-f .flv-i:focus-visible{outline:2px solid var(--accent);outline-offset:2px;}';
    document.head.appendChild(st); })();
  window.FSWarnMap = { icon: icon, levels: levels };
  function boot() { if (!window.FSSat || !map()) return setTimeout(boot, 250); sync(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
