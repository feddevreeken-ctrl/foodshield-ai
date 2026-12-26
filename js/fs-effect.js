/* FoodShield - the one effect row (2026-12-24). What a flagged crop could do to the harvest, to buyers and to shipping.
   Used by Early warning, Commodities (overview and commodity page), Country & Flows, El Niño > Harvests and Analyse, so
   every tab says the same thing in the same form. Data: `effect`, `cause`, `level` of a country_crops row in
   data/crop_signals.json (scripts/_crop_effect.py). Nothing is computed here except sort order and labels.
   window.FSEffect:
     all()                 every country x crop row with its iso
     flagged(filter)       flagged rows, largest share of world exports under stress first
     list(rows, opts)      HTML: header line plus one row each; opts {max, title, id, hideCrop, hideCountry, more, brief}
     key()                 the three-line level key: mark, word, meaning
     suppliers(iso)        flagged crops this country buys, from the exporters' main-buyer lists
     mt(t)                 volume text in MT
   Chance of a poor harvest (2026-12-25, region.chance and data.chance_record; absent fields leave every view as before):
     chanceLead(region)    the region report's answer: the chance, or why there is none
     likeHtml(region)      "Seasons like this one"
     chanceText(regions)   "Poor harvest chance 35-45%" over the flagged, tested ones; '' when none
     regionStake(region)   the part of world exports that grows in a region at Monitor or higher, in %
     parts                 record, trade and also: the blocks of one row, for the Early warning details
     byRisk(a, b)          flagged regions: share of world exports at stake x chance, then the soonest harvest */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var RANK = { alert: 4, warning: 3, monitor: 2, watch: 1 };
  var STAGE = { p: 'Planting', g: 'Growing', f: 'Grain fill', h: 'Harvest', o: 'Off season', d: 'Winter rest', y: 'Year-round' };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var day = function (s) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? +m[3] + ' ' + MON[+m[2] - 1] + ' ' + m[1] : 'n/a'; };
  var data = function () { return (window.FSCrop && FSCrop.data && FSCrop.data()) || null; };
  var cname = function (iso) { var c = typeof byISO === 'function' ? byISO(iso) : null; return (c && c.name) || iso; };
  var clink = function (iso, l) { return typeof fsCountryLink === 'function' ? fsCountryLink(iso, l || cname(iso)) : esc(l || cname(iso)); };
  var icon = function (lv, n) { return window.FSWarnMap && FSWarnMap.icon ? FSWarnMap.icon(lv, n || 14) : '<i class="fe-dot is-' + esc(lv) + '"></i>'; };
  var word = function (lv) { return (window.FSCrop && FSCrop.word[lv]) || lv; };
  function mt(t) { return t == null ? 'n/a' : t >= 999500 ? (t / 1e6).toFixed(1) + ' million MT' : Math.round(t / (t >= 1e4 ? 1e3 : 100)) * (t >= 1e4 ? 1e3 : 100) >= 1000 ? (Math.round(t / (t >= 1e4 ? 1e3 : 100)) * (t >= 1e4 ? 1e3 : 100)).toLocaleString('en-GB') + ' MT' : Math.round(t) + ' MT'; }
  function all() {
    var d = data(), out = []; if (!d) return out;
    Object.keys(d.country_crops).forEach(function (iso) { d.country_crops[iso].forEach(function (x) { if (x.effect) out.push(Object.assign({ iso: iso }, x)); }); });
    return out;
  }
  /* Trade is on file per product: all pulses together, oil for the oilseeds that ship as oil. */
  var PULSE = { beans: 1, peas: 1, chickpeas: 1, lentils: 1, cowpeas: 1 }, SOLD_AS = { sunflower: 'sunflower oil', rapeseed: 'rapeseed oil' };
  /* At stake = the part of world exports that grows at Monitor or higher. A Watch is an early reading and puts nothing at stake. */
  var stake = function (x) { return PULSE[x.crop] || !x.effect || !x.effect.at_stake ? 0 : x.effect.at_stake.world_pct || 0; };
  var stakeAll = function (x) { return PULSE[x.crop] ? 0 : (x.effect && x.effect.stake) || 0; };
  var bySupply = function (a, b) { return stake(b) - stake(a) || stakeAll(b) - stakeAll(a) || RANK[b.level] - RANK[a.level] || ((b.effect.output || {}).world_pct || 0) - ((a.effect.output || {}).world_pct || 0); };
  function flagged(f) { return all().filter(function (x) { return RANK[x.level] && (!f || f(x)); }).sort(function (a, b) { return (hasChance() ? byRiskRow(a, b) : 0) || bySupply(a, b); }); }

  /* ---------- chance of a poor harvest ---------- */
  var tested = function (r) { var c = r && r.chance; return c && c.tested && c.pct != null ? c : null; };
  var hasChance = function () { var d = data(); return !!d && !!(d.chance_record || (d.regions || []).some(function (r) { return r.chance; })); };
  var usual = function () { var R = (data() || {}).chance_record; return (R && R.usual_pct) || 0; };
  var pctWord = function (p) { return p <= 0 ? 'under 5%' : p >= 100 ? 'over 95%' : p + '%'; };
  var WHY = {
    no_record: 'No past yield record to test this crop against, so no chance is given.',
    no_skill_crop: 'Past flags on this crop did no better than the usual chance, so no chance is given.',
    no_skill_country: 'Past flags in this country did no better than the usual chance, so no chance is given.',
    year_round: 'No tested record for tree crops and other year-round crops, so no chance is given.',
    too_early: 'It is too early in the season to give a chance.',
    no_reading: 'There is no crop reading to work from, so no chance is given.',
    off_season: 'No crop is growing now, so no chance is given.',
    season_disputed: 'Sources disagree on when this crop is harvested, so no chance is given.'
  };
  /* A region's reason opens with the chance when it is tested: taken off wherever the block already says it, or shows only the cause. */
  var noChance = function (s) { return String(s == null ? '' : s).replace(/(About |Under |Over )?\d+% chance of a poor harvest, usual (?:here|for this crop) is (under |over )?\d+%\.\s*/g, ''); };
  function chanceLead(r) {
    var c = r && r.chance; if (!c) return '';
    if (!tested(r)) return '<p class="fe-chw">' + (WHY[c.why] || 'No chance of a poor harvest is given for this crop here.') + '</p>';
    var src = ((data() || {}).chance_record || {}).source;
    return '<div class="fe-ch"><p class="fe-chn">' + (c.pct <= 0 ? 'Under 5%' : c.pct >= 100 ? 'Over 95%' : 'About ' + c.pct + '%') + ' chance of a poor harvest.' + (c.usual_pct != null ? (c.usual_basis === 'crop' ? ' Usual for this crop is ' : ' Usual here is ') + pctWord(c.usual_pct) + '.' : '') + '</p>' +
      (c.without_nino_pct != null && c.without_nino_pct !== c.pct ? '<p>The plants alone say ' + pctWord(c.without_nino_pct) + '; the El Niño adds the rest.</p>' : '') + '<p>Poor means a yield more than 10% below this region\'s trend.</p>' + (c.here === false ? '<p>Tested on this crop in other countries, not in this one.</p>' : '') +
      '<p class="fe-chs">From past seasons' + (c.as_of ? ', as of ' + esc(day(c.as_of)) : '') + '.' + (src ? ' ' + esc(src) + '.' : '') + '</p></div>';
  }
  function likeHtml(r) {
    var c = tested(r), L = c && c.like; if (!L || !L.n) return '';
    var rows = (L.top || []).slice(0, 5).map(function (t) {
      var v = Math.round(t.yield_pct), ctry = t.iso ? cname(t.iso) : '';
      return '<tr><td>' + esc(t.year) + '</td><th scope="row">' + esc(t.place) + (ctry && ctry !== t.place ? ', ' + esc(ctry) : '') + '</th><td>' + (v > 0 ? '+' : '') + v + '%</td></tr>';
    }).join('');
    return '<p class="fe-lkn">' + L.poor + ' of the ' + L.n + ' most similar past seasons, from all countries, ended in a poor harvest.' + (c.parts && c.parts.like_weight ? ' They count for a third of the chance' + (c.without_nino_pct != null ? ' before El Niño is added.' : '.') : '') + '</p>' +
      (rows ? '<table class="fe-lk"><caption>The nearest ' + Math.min(5, L.top.length) + ', yield against trend</caption><thead class="fe-sr"><tr><th scope="col">Year</th><th scope="col">Place</th><th scope="col">Yield against trend</th></tr></thead><tbody>' + rows + '</tbody></table>' : '') +
      '<p class="fe-s">Same crop, similar plant health, any region on record. A similar season does not have to end the same way.</p>';
  }
  function chanceText(regs) {
    var v = (regs || []).filter(function (r) { return r && RANK[r.level] && tested(r); }).map(function (r) { return r.chance.pct; });
    if (!v.length) return '';
    var lo = Math.min.apply(null, v), hi = Math.max.apply(null, v);
    return 'Poor harvest chance ' + (lo === hi ? pctWord(hi) : lo + '-' + pctWord(hi));
  }
  /* Full months until harvest; 0 = under way. A year-round crop is always under way. */
  var harvestIn = function (r) { var c = tested(r); return c && c.months != null ? c.months : r.stage === 'harvest' || r.perennial ? 0 : r.harvest_in_months != null ? r.harvest_in_months : 99; };
  var chanceOf = function (r) { return tested(r) ? r.chance.pct : usual(); };
  /* The part of world exports that grows in this region, when it is at Monitor or higher. */
  function regionStake(r) {
    if (PULSE[r.crop] || !(RANK[r.level] >= 2)) return 0;
    var x = (((data() || {}).country_crops || {})[r.iso] || []).filter(function (y) { return y.crop === r.crop; })[0], w = x && x.effect && x.effect.exports;
    return ((w && w.world_pct) || 0) * (r.share_of_national || 0) / 100;
  }
  /* A Watch is context: it comes after every other level. */
  /* Under 0.1% of world exports the page shows no figure, so there the level and the chance decide. */
  function byRisk(a, b) {
    var s = function (r) { var v = regionStake(r); return v >= 0.1 ? v * chanceOf(r) : 0; };
    return (a.level === 'watch') - (b.level === 'watch') || s(b) - s(a) || RANK[b.level] - RANK[a.level] || chanceOf(b) - chanceOf(a) || harvestIn(a) - harvestIn(b);
  }
  function rowRisk(x) {
    var R = regionsOf(x), hi = R.filter(function (r) { return RANK[r.level] >= 2; }), sum = 0, w = 0;
    hi.forEach(function (r) { var s = r.share_of_national || 1; sum += s * chanceOf(r); w += s; });
    return { score: stake(x) * (w ? sum / w : usual()), months: R.length ? Math.min.apply(null, R.map(harvestIn)) : 99 };
  }
  function byRiskRow(a, b) { var p = rowRisk(a), q = rowRisk(b); return (a.level === 'watch') - (b.level === 'watch') || q.score - p.score || p.months - q.months; }
  var meaning = function (l) { return (((data() || {}).meaning) || {})[l] || ''; };
  /* In a flagged row: the range, or "not tested" where the list is ordered by chance. */
  function rowChance(x, mark) { var t = chanceText(regionsOf(x)); return t || (mark && hasChance() ? 'Poor harvest chance not tested' : ''); }

  /* Past weak seasons on one shared scale: line = worst to best, mark = average. Observed history, so solid. */
  var LO = -60, HI = 30, X = function (v) { return 100 * (Math.max(LO, Math.min(HI, v)) - LO) / (HI - LO); };
  /* The same crop hit the same way at the same stage, in all countries with figures (used where the country has too few of its own). */
  function pooled(p) {
    var m = Math.round(p.mean_pct);
    return '<div class="fe-big">' + (m > 0 ? '+' : '') + m + '%<small>average harvest after a ' + esc(p.side) + ' ' + esc(p.stage_label || '') + '</small></div><p class="fe-s">' + p.cases + ' seasons in ' + p.countries + ' countries' +
      (p.loss5_pct != null ? '; ' + p.loss5_pct + '% of them lost 5% or more' + (p.loss5_other_pct != null ? ', against ' + p.loss5_other_pct + '% of other seasons' : '') : '') + '.</p>';
  }
  var pc = function (v) { v = Math.round(v); return (v > 0 ? '+' : '') + v + '%'; };
  function record(e, lv) {
    var h = e.harvest, not = function (t) { return lv === 'watch' ? '<p class="fe-s">Not this season\'s estimate: ' + t + '</p>' : ''; };
    if (!h) return e.record && e.record.mean_pct != null ? pooled(e.record) + not('what followed such weather in the past.') : '<p class="fe-none">Not tested: too few official harvest figures.</p>';
    if (!h.linked) return '<p class="fe-none">No proven link between weak seasons and the national harvest, so no loss is estimated.</p>';
    if (h.fits === 'no') return '<p class="fe-none">Rain this late mostly costs quality. The harvest record here measures weak plants, not late rain, so no loss is estimated.</p>';
    var m = Math.round(h.mean_pct), now = e.season;
    return '<div class="fe-big">' + (m > 0 ? '+' : '') + m + '%<small>' + (h.fits === 'if_weak' ? 'if the plants stay weak: the average of past weak seasons' : 'average harvest in past weak seasons') + '</small></div>' +
      '<div class="fe-rng" role="img" aria-label="' + esc('Harvest against trend in the ' + h.low_n + ' weakest seasons: from ' + Math.round(h.min_pct) + '% to ' + Math.round(h.max_pct) + '%, average ' + m + '%') + '"><i class="z" style="left:' + X(0) + '%"></i><i class="l" style="left:' + X(h.min_pct) + '%;width:' + (X(h.max_pct) - X(h.min_pct)) + '%"></i><i class="d" style="left:' + X(h.mean_pct) + '%"></i></div>' +
      '<p class="fe-s">Worst ' + pc(h.min_pct) + ', best ' + pc(h.max_pct) + '; the upright line is a normal harvest.</p><p class="fe-s">' + h.below + ' of ' + h.low_n + ' ended below trend. ' + (!now ? 'Too early to rank this season.' : now.weak ? '<b>This season is as weak so far.</b>' : 'Nationally this season is not that weak so far.') + '</p>' + not('what happened when plants stayed weak.');
  }
  /* Twelve calendar months: what the crop is doing, today, and the harvest window. */
  function strip(x) {
    var r = window.FSCrop && FSCrop.region(x.driver), s = r && r.season_strip, t = x.effect.timing || {}, now = new Date().getUTCMonth(), hm = x.harvest_months || [];
    if (s && r.perennial && hm.length && hm.length < 12) s = s.split('').map(function (c, i) { return hm.indexOf(i + 1) >= 0 ? 'h' : c; }).join('');   /* cane and other standing crops: show the harvest months they do have */
    var cells = s && s.length === 12 ? '<div class="fe-cal" role="img" aria-label="' + esc(s.split('').map(function (c, i) { return MON[i] + ' ' + (STAGE[c] || c); }).join(', ')) + '">' +
      s.split('').map(function (c, i) { return '<i class="is-' + esc(c) + (i === now ? ' now' : '') + '" title="' + MON[i] + ': ' + esc(STAGE[c] || c) + '"><b>' + MON[i].charAt(0) + '</b></i>'; }).join('') + '</div>' : '';
    var n = t.months, w = t.harvest ? n === 0 ? 'Harvest is on now (' + esc(t.harvest) + ')' : n > 0 ? 'Harvest ' + esc(t.harvest) + ', in ' + n + ' month' + (n === 1 ? '' : 's') : 'Harvest ' + esc(t.harvest) : 'Harvested all year';
    return cells + '<p class="fe-s">' + (t.stage && t.stage !== 'year-round' && t.stage !== 'harvest' ? '<b>' + esc(cap(t.stage)) + ' now.</b> ' : '') + w + '.</p>';
  }
  /* The period of a trade total: a season is not a calendar year, and the season under way is a forecast. */
  function period(p) { return p.season ? 'in season ' + esc(p.season) + ' (USDA ' + esc(p.kind) + ')' : 'in ' + esc(p.total_year || p.year); }
  var list2 = function (a) { return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a.join(''); };
  /* Who sold it. Shares only where the country's purchases are fully on record; else tonnes, and the seller that is not on record by name. */
  function sellers(im) {
    var L = (im.top || []).filter(function (y) { return im.shares_ok ? y.share_pct >= 10 : y.t >= 0.05 * im.sellers_t; }).slice(0, 3), miss = im.missing_names || [];
    if (!L.length) return '';
    var who = list2(L.map(function (y) { return clink(y.iso, y.name) + ' ' + (im.shares_ok ? Math.round(y.share_pct) + '%' : mt(y.t)); }));
    return (im.shares_ok ? 'Main suppliers in ' + esc(im.year) + (im.basis === 'mirror' ? ', as exporters declared' : '') + ': ' + who : 'Suppliers on record in ' + esc(im.year) + ': ' + who + (miss.length ? '. Sales from ' + esc(list2(miss)) + ' are not on record' : '. The record covers under half of the imports')) + ' (' + esc(im.sellers_source) + ').';
  }
  /* What the country buys abroad: USDA's season where there is one, else what was declared, else at least what exporters declared. */
  function buys(x, prod) {
    var im = x.effect.imports, b = im.before, h = !x.effect.product && im.harvest_t;
    if (im.season) return 'USDA ' + (im.kind === 'forecast' ? 'expects it to buy' : 'puts its purchases at') + ' <b>' + mt(im.t) + '</b> of ' + prod + ' abroad in season ' + esc(im.season) + (b ? ', after ' + mt(b.t) + ' the season before' : '') + '.' + (h ? ' That counts on a harvest of ' + mt(h) + (x.crop === 'rice' ? ' (milled rice)' : '') + '; a smaller one can mean buying more.' : ' A smaller harvest can mean buying more.');
    return 'it bought ' + (im.kind === 'at_least' ? 'at least ' : '') + '<b>' + mt(im.t) + '</b> of ' + prod + ' abroad in ' + esc(im.total_year) + (im.kind === 'at_least' ? ', counted from what exporters declared' : '') + '. A smaller harvest can mean buying more.';
  }
  function trade(x) {
    var e = x.effect, p = e.exports, o = '';
    /* Under 10,000 MT a year the buyer shares are shares of a few truckloads, so they are not shown. */
    if (p && p.t < 10000) o = '<p class="fe-none">It sells almost none abroad (' + mt(p.t) + ' ' + period(p) + '), so a loss is felt at home.</p>';
    else if (p) {
      var big = p.world_pct >= 1;
      o = (big ? '<div class="fe-big">' + Math.round(p.world_pct) + '%<small>' : '<p class="fe-none">' + (p.world_pct == null ? 'Share not on file ' : 'Under 1% ')) + 'of world ' + esc(String(e.product || (PULSE[x.crop] ? 'pulse' : SOLD_AS[x.crop]) || x.crop_label || x.crop).replace(/(bean|nut|pea|lentil|banana)s$/, '$1')) + ' exports, ' + mt(p.t) + ' ' + period(p) + (PULSE[x.crop] ? ', all pulses together' : '') + (big ? '</small></div>' : '.</p>');
      var b = p.top.filter(function (y) { return y.share_pct >= 3; }).slice(0, 3), part = p.buyers_partial;
      if (b.length) o += '<ul class="fe-buy">' + b.map(function (y) { return '<li>' + clink(y.iso, y.name) + ' <span>' + (part ? 'bought ' + mt(y.t) : 'buys ' + Math.round(y.share_pct) + '%') + (y.need_pct ? ', ' + Math.round(Math.min(y.need_pct, 100)) + '% of its imports' : '') + '</span></li>'; }).join('') + '</ul><p class="fe-s">' + (part ? 'Buyers that filed their imports in ' + esc(p.year) + '; the full list is not on record' : 'Buyers in ' + esc(p.year)) + ', ' + esc(p.buyers_source) + '.</p>';
    } else o = '<p class="fe-none">' + esc((e.say || {}).trade || 'No trade on file.') + '</p>';
    return o + (e.say && e.say.shipping ? '<p class="fe-ship">' + esc(e.say.shipping) + '</p>' : '');
  }
  /* The clauses of a reason that set the level: a spell the plants recovered from, greener plants, the harvest date and "one signal" notes are left out. */
  /* The step's own sentence and the readings, one clause each. The water balance of a year-round crop stays one clause up to the harvest it reaches.
     "Less rain than usual" and its like fall away when a clause with the numbers says the same. */
  var STEPNOTE = /^(Not yet confirmed by a second reading|One reading only, so it stops at Watch|One reading so far|Two separate signs agree.*|El Niño is counted in.*|The harvest is being brought in|That is the last reading (?:at|before) harvest|The reading before said so too|Better at this reading.*|Such readings have no proven record.*)$/i, VAGUE = { 'less rain than usual, and less than the crop uses': /\bmm of rain in the last|^rain \d+% below/i, 'too much water': /^too wet|^(very|unusually) wet/i, "more days than usual above this crop's heat limit": /^\d+ days of \d+ °C/i };
  function split(reason) {
    var whole = [], t = noChance(reason).replace(/^[^:;]*\(\d+(\.\d+)?% of crop area\):\s*/, '').replace(/Our own reading agrees: /, '').replace(/[^.;]+ reported on \d+ [A-Z][a-z]{2} \d{4}: "[^"]*"/, function (m) { whole.push(m); return '\u0001.'; }).replace(/[A-Z][a-z]{2}(?: \d{4})?(?:-[A-Z][a-z]{2})? \d{4}: rain and soil water fell .*?(?:is the one that can suffer|$)/, function (m) { whole.push(m); return '\u0001'; })
      .replace(/ (?=(?:better at this reading|Better at this reading); )/, ' ').replace(/(Better at this reading); /i, '$1, ');
    return t.split(/;\s+|\.\s+(?=[A-Z0-9\u0001])/).map(function (x) { return x.trim().replace(/\.$/, '').replace('\u0001', function () { return whole.shift() || ''; }); }).filter(Boolean);
  }
  function clauses(reason) {
    var L = split(reason).map(function (t) {
      return t.replace(/root-zone soil (dry|wet) \(([\d.]+) m3\/m3.*?normal ([\d.]+)\)+/i, function (m, w, v, n) { return 'soil ' + Math.round(Math.abs(100 - 100 * v / n)) + '% ' + (w === 'dry' ? 'drier' : 'wetter') + ' than usual, modelled'; });
    }).filter(function (t) { return !STEPNOTE.test(t) && !/no longer counts|still within the usual|^rests on|not scored|(does not set|never sets) the level|^Not a warning|^From space the plants do not|harvest ([A-Z][a-z]{2}\b|all year)(?!.*rain and soil water)|^No stress signal|^[Vv]egetation(: no| up) |^[Nn]o vegetation reading|under the \d+-week rule/.test(t) || /rain and soil water fell/.test(t); });
    return L.filter(function (t) { var v = VAGUE[t.toLowerCase()]; return !v || !L.some(function (x) { return v.test(x); }); });
  }
  /* What the step still waits for, in the file's own words. */
  function stepNote(r) { return split(r.reason).filter(function (t) { return STEPNOTE.test(t); }).map(function (t) { return t.replace('reading, the', 'reading: the') + '.'; }).join(' '); }
  function measured(x) {
    var t = (clauses(x.reason)[0] || split(x.reason)[0] || '').replace(/\.$/, '').replace(/\. \d+ of \d+ regions flagged$/, '');
    return cap(t) + '.';
  }
  /* Conflict, strikes, export curbs and port trouble (data.disruption). Shown beside the level: they do not set it. */
  var ALSO = { conflict: 'Conflict', curb: 'Export rule', strike: 'Strike news', logistics: 'Transport news', curb_news: 'Export news', policy: 'Policy news', storm: 'Storm' }, STEP = { watch: 'Watch', monitor: 'Monitor', warning: 'Warning', alert: 'Alert' };
  function disruptions(iso, crop) { var d = data(); return (((d && d.disruption) || {})[iso] || []).filter(function (i) { return !i.crops || i.crops.indexOf(crop) >= 0; }); }
  function also(iso, crop) {
    var L = disruptions(iso, crop).slice(0, 3); if (!L.length) return '';
    return '<ul class="fe-also" aria-label="Other risks, not part of the level">' + L.map(function (i) {
      var t = esc(i.text); return '<li><b>' + esc(ALSO[i.kind] || 'Other') + (STEP[i.level] ? ', ' + STEP[i.level] : '') + ':</b> ' + (/^https?:/.test(i.url || '') && i.kind !== 'conflict' ? '<a href="' + esc(i.url) + '" target="_blank" rel="noopener">' + t + '</a>' : t) + (i.kind === 'conflict' ? ' <span>ACLED, to ' + esc(day(i.date)) + '</span>' : ''); }).join('</li>') + '</li></ul>';
  }
  /* What hurts this crop, stage by stage: the weights behind every level (data.stress) with the published reason. */
  var SIDE = { dry: 'Too dry', wet: 'Too wet', hot: 'Heat', cold: 'Cold', flood: 'Flood water' };
  var STG = { planting: 'Planting', early: 'Early growth', middle: 'Flowering', filling: 'Grain fill', harvest: 'Harvest', q4: '10-12 months before harvest', q3: '7-9 months before', q2: '4-6 months before', q1: '1-3 months before' };
  function stress(crop) {
    var T = ((data() || {}).stress || {})[crop]; if (!T) return '';
    var st = Object.keys(STG).filter(function (k) { return T[k]; }), sd = Object.keys(SIDE).filter(function (s) { return st.some(function (k) { return T[k][s] && T[k][s].w; }); });
    if (!st.length || !sd.length) return '';
    var cell = function (k, s) {
      var c = T[k][s], w = c ? c.w : 0, t = c && c.tested;
      return '<td class="w' + w + '" data-l="' + SIDE[s] + '">' + (w ? '<b>' + (w > 1 ? 'Strong' : 'Some') + '</b>' + (t && t.harmful ? '<small>' + Math.round(t.mean_pct) + '% harvest</small>' : '') : '<span>-</span>') + '</td>';
    };
    var says = []; st.forEach(function (k) { sd.forEach(function (s) { var r = T[k][s] && T[k][s].w > 1 && T[k][s].rule; if (r && r.say && !says.some(function (y) { return y.say === r.say; })) says.push(r); }); });
    return '<div class="fe-stw"><table class="fe-st"><thead><tr><th scope="col">Stage</th>' + sd.map(function (s) { return '<th scope="col">' + SIDE[s] + '</th>'; }).join('') + '</tr></thead><tbody>' +
      st.map(function (k) { return '<tr><th scope="row">' + STG[k] + '</th>' + sd.map(function (s) { return cell(k, s); }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' +
      (says.length ? '<ul class="fe-says">' + says.slice(0, 4).map(function (r) { return '<li>' + esc(r.say) + (r.url ? ' <a href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(r.source) + '</a>' : '') + '</li>'; }).join('') + '</ul>' : '') +
      '<p class="fe-src">Strong and Some: how much weight the crop monitor gives that stress at that stage. The % is the average national harvest against trend after such seasons (FAOSTAT yields against NOAA rain and heat, all countries pooled); shown only where the loss passed the test.</p>';
  }
  var pname = function (x) { return String((x.effect || {}).product || (PULSE[x.crop] ? 'pulse' : SOLD_AS[x.crop]) || x.crop_label || x.crop).replace(/(bean|nut|pea|lentil|banana)s$/, '$1'); };
  var yearOn = function (v) { return Math.abs(v) < 0.5 ? 'about the same as a year ago' : (v > 0 ? 'up ' : 'down ') + Math.abs(Math.round(v)) + '% in a year'; };
  /* What it could mean (24 Dec 2026, owner: "say it better"): one plain verdict, then how much, how big an area, who feels it, price.
     Past seasons are never called a forecast, and a loss at home is told as what the country then has to buy. Every figure is read
     from the row; a line without a figure is left out. */
  var THE = { USA: 1, GBR: 1, NLD: 1, PHL: 1, ARE: 1, DOM: 1, COD: 1, COG: 1, CAF: 1, GMB: 1, SDN: 0 }, the = function (iso) { return (THE[iso] ? 'the ' : '') + cname(iso); };
  var poss = function (iso) { var n = iso === 'USA' ? 'the US' : the(iso); return n + (/s$/.test(n) ? '\u2019' : '\u2019s'); };
  function means(x, o) {
    o = o || {}; var e = x && x.effect; if (!e) return '';
    var L = [], add = function (k, h, s) { L.push('<li><em>' + k + '</em><span>' + h + (s ? '<small>' + s + '</small>' : '') + '</span></li>'); };
    var h = e.harvest, p = o.record || e.record, w = e.exports, im = e.imports, out = e.output, pr = e.price, cr = o.region, crops = String(x.crop_label || x.crop).toLowerCase(), crop = crops.replace(/(bean|nut|pea|lentil|banana|oat|date|olive|grape|potatoe|tomatoe|orange|apple|onion)s$/, '$1').replace(/(potato|tomato)e$/, '$1'), grown = e.grown || crops;
    var level = (cr || x).level, when = (cr || {}).next_harvest || (e.timing || {}).harvest, lift = cr && cr.driver && cr.driver.when === 'now' && ((cr.signals || {}).no_lift || []).indexOf(cr.driver.side) < 0 && /^(planting|growing)$/.test(cr.stage);
    var lead = '';
    if (o.flagged) {
      var at = when && when !== 'all year' ? ((cr || {}).stage === 'harvest' ? ' now under way' : ' of ' + esc(when)) : '', of = esc(crop) + ' harvest' + at;
      lead = level === 'alert' ? 'The ' + esc(crop) + ' crop here is under strong stress. The chance of a poor harvest is not tested.' : level === 'warning' ? 'The ' + of + ' here could be smaller.' : level === 'monitor' ? (cr && cr.perennial ? 'The crop is under stress. How often a poor harvest follows is not tested for year-round crops.' : 'The crop is under stress. Without a tested chance for this crop and country, read it as an early sign.') : 'One early reading is off. On its own that has not meant a poor ' + of + '.';
      if (lift && level !== 'watch') lead += cr.driver.side === 'dry' ? ' Good rain soon can still limit it.' : '';
      if (tested(cr)) lead = '';   /* with a chance, the number speaks */
      if (h && h.linked && h.fits !== 'no') add('How much', 'In ' + esc(poss(x.iso)) + ' weakest seasons the national harvest ended <b>' + Math.abs(Math.round(h.mean_pct)) + '% ' + (h.mean_pct > 0 ? 'above' : 'below') + '</b> normal on average' + (h.fits === 'if_weak' ? '. This counts only if the plants stay weak.' : '.'),
        h.below + ' of those ' + h.low_n + ' seasons ended below normal (' + h.years[0] + '-' + h.years[1] + '). Past seasons, not a forecast.');
      else if (p && p.mean_pct != null && p.harmful !== false) add('How much', 'After a ' + esc(p.side) + ' ' + esc(String(p.stage_label || p.stage || 'spell').replace(/^the /, '')) + ', national harvests ended <b>' + Math.abs(Math.round(p.mean_pct)) + '% ' + (p.mean_pct > 0 ? 'above' : 'below') + '</b> normal on average.' + (p.loss5_pct != null ? ' The chance of losing 5% or more was ' + p.loss5_pct + '%' + (p.loss5_other_pct != null ? ', against ' + p.loss5_other_pct + '% in other seasons' : '') + '.' : ''),
        p.cases + ' past seasons in ' + p.countries + ' countries, not a forecast for ' + esc(the(x.iso)) + '.' + (h && !h.linked && h.low_n && h.below / h.low_n >= 0.75 && h.mean_pct < 0 ? ' Its own record points the same way (' + h.below + ' of its ' + h.low_n + ' weakest seasons ended below normal), but that could still be chance.' : ''));
      else {
        /* The reason must be the true one: tested without a clear loss is not the same as untested. */
        var local = level === 'watch' ? '' : ' A loss in this region is still possible.';
        if (h && h.linked && h.fits === 'no') add('How much', 'We give no figure: rain this late mostly costs quality, and the harvest record measures quantity.');
        else if (p && p.harmful === false) add('How much', 'We give no figure: after a ' + esc(p.side) + ' ' + esc(String(p.stage_label || p.stage || 'spell').replace(/^the /, '')) + ', past national harvests showed no clear loss.' + local, p.cases ? p.cases + ' past seasons in ' + p.countries + ' countries.' : '');
        else if (h && !h.linked) add('How much', 'We give no figure: weak seasons here have not reliably meant a smaller national harvest.' + local);
        else add('How much', 'We give no figure: there are too few official harvest numbers.');
      }
    }
    if (o.flagged && cr && cr.share_of_national != null) {
      var sh = Math.round(cr.share_of_national), all = e.flagged_share_pct, more = Math.max(0, regionsOf(x).length - 1);
      add('How big an area', esc(cr.place || cr.area) + ' has <b>' + (sh < 1 ? 'under 1' : sh) + '%</b> of ' + esc(poss(x.iso)) + ' ' + esc(crop) + ' area.' + (more && all > sh ? ' With ' + (more === 1 ? 'the other flagged area' : 'the ' + more + ' other flagged areas') + ' it is ' + all + '%.' : '') +
        '<span class="fe-m fe-2 is-' + esc(level) + '" aria-hidden="true">' + (more && all > sh ? '<u style="width:' + Math.min(100, all) + '%"></u>' : '') + '<i style="width:' + Math.max(1, sh) + '%"></i></span>',
        out && out.t && e.flagged_t ? 'That land grows about ' + mt(e.flagged_t) + ' of an average national harvest of ' + mt(out.t) + (out.years ? ' (FAOSTAT, ' + out.years[0] + '-' + out.years[1] + ')' : '') + '.' + (out.world_pct >= 1 ? ' The national harvest is ' + (out.world_pct >= 10 ? Math.round(out.world_pct) : out.world_pct.toFixed(1)) + '% of the world\'s ' + esc(grown) + '.' : '') : '');
    } else if (out && out.t) add('How big', cname(x.iso) + ' grows ' + mt(out.t) + (x.crop === 'rice' ? ' of rough rice' : '') + ' a year, ' + (out.world_pct >= 1 ? '<b>' + (out.world_pct >= 10 ? Math.round(out.world_pct) : out.world_pct.toFixed(1)) + '%</b>' : 'under 1%') + ' of the world\'s ' + esc(grown) + '.');
    var prod = esc(pname(x));
    if (w && w.world_pct >= 1) { var b = (w.top || []).filter(function (y) { return y.share_pct >= 3; }).slice(0, 2);
      add('Who feels it', 'Buyers abroad: ' + esc(cname(x.iso)) + ' ships <b>' + Math.round(w.world_pct) + '%</b> of world ' + prod + ' exports.', b.map(function (y) { return clink(y.iso, y.name) + ' ' + (w.buyers_partial ? 'bought ' + mt(y.t) : 'takes ' + Math.round(y.share_pct) + '%') + (y.need_pct >= 1 ? ', which is ' + Math.round(Math.min(y.need_pct, 100)) + '% of its imports' : ''); }).join('; ') + (b.length ? ' (' + esc(w.buyers_source) + ' ' + esc(w.year) + '). ' : '') + 'Exports: ' + mt(w.t) + ' ' + period(w) + (w.season ? '' : ', ' + esc(w.source)) + '.'); }
    else if (im && (!w || im.t > w.t) && (!out || e.product || im.t >= 0.02 * out.t)) add('Who feels it', esc(cname(x.iso)) + ' itself: ' + buys(x, PULSE[x.crop] ? 'pulses (all kinds)' : prod), (w && w.t && w.world_pct != null ? 'It exports under 1% of the world total, so few buyers abroad depend on it. ' : '') + sellers(im) + (im.season ? '' : ' Total: ' + esc(im.source) + '.'));
    else if (w) add('Who feels it', 'Mostly ' + esc(cname(x.iso)) + ' itself: it sells under 1% of world ' + prod + ' exports.');
    if (pr && pr.change_12m_pct != null && o.price !== false) add('World price', '<b>' + cap(yearOn(pr.change_12m_pct)) + '</b>' + (pr.percentile_10y != null ? ', higher than in ' + Math.round(pr.percentile_10y) + '% of months in the last ten years' : '') + '.', esc(pr.series) + ', ' + esc(pr.unit === '$/kg' ? '$' + pr.value + ' a kg' : (/^\$\/m?t$/i.test(pr.unit || '') ? '$' + pr.value + ' per MT' : pr.value + ' ' + (pr.unit || ''))) + ', ' + esc(MON[+String(pr.month).slice(5, 7) - 1] + ' ' + String(pr.month).slice(0, 4)) + ', World Bank' + (o.flagged ? '. Not an effect of this flag' : '') + '.');
    if (o.flagged && cr && cr.chance && !tested(cr)) add('Chance', WHY[cr.chance.why] || 'No chance of a poor harvest is given for this crop here.');
    return L.length ? (lead ? '<p class="fe-lead">' + lead + '</p>' : '') + '<ul class="fe-st4">' + L.join('') + '</ul>' : '';
  }
  /* What is at stake in one country: flagged crops first, then what it sells most of to the world. For news and conflict cards. */
  function atStake(iso, crops, n) {
    var d = data(), rows = ((d && d.country_crops[iso]) || []).filter(function (x) { return x.effect && (!crops || !crops.length || crops.indexOf(FSCrop.commodityKey(x.crop)) >= 0 || crops.indexOf(x.crop) >= 0); }).map(function (x) { return Object.assign({ iso: iso }, x); });
    var ex = function (x) { return (x.effect.exports || {}).world_pct || 0; }, seen = {};
    var tn = function (x) { return (x.effect.exports || {}).t || 0; };
    rows.sort(function (a, b) { return (ex(b) >= 1) - (ex(a) >= 1) || tn(b) - tn(a) || (RANK[b.level] || 0) - (RANK[a.level] || 0); });
    return rows.filter(function (x) { var k = pname(x); if (seen[k] || !(ex(x) >= 1 || RANK[x.level])) return false; seen[k] = 1; return true; }).slice(0, n || 3);
  }
  function stakeHtml(iso, crops, n) {
    return atStake(iso, crops, n).map(function (x) {
      var w = x.effect.exports || {}, t = x.effect.timing || {}, b = (w.top || []).filter(function (y) { return y.need_pct >= 5 && y.share_pct >= 3; }).sort(function (p, q) { return q.need_pct - p.need_pct; }).slice(0, 2);
      return '<li><div class="fe-sk1"><b>' + esc(cap(SOLD_AS[x.crop] || x.crop_label || x.crop)) + '</b>' + (RANK[x.level] ? '<span class="fe-lv">' + icon(x.level, 12) + esc(word(x.level)) + '</span>' : '') + '<u>' + (w.world_pct >= 1 ? Math.round(w.world_pct) + '% of world exports, ' + mt(w.t) : w.world_pct != null ? 'under 1% of world exports' : 'trade not on file') + '</u></div>' + (w.world_pct >= 1 ? meter(w.world_pct, null, 100) : '') +
        '<p>' + (t.stage === 'off season' ? 'Between harvests; next harvest ' + esc(t.harvest || 'not on file') + '. ' : t.stage ? esc(cap(t.stage)) + ' now' + (t.harvest && t.stage !== 'harvest' && t.stage !== 'year-round' ? ', harvest ' + esc(t.harvest) : '') + '. ' : '') + (b.length ? b.map(function (y) { return clink(y.iso, y.name) + ' gets ' + Math.round(Math.min(y.need_pct, 100)) + '% of its imports here'; }).join('; ') + '.' : '') + '</p></li>';
    }).join('');
  }
  function calKey(d) { var c = window.FSSatCrops && FSSatCrops.stage; return c ? '<span class="fe-ck">' + ['p', 'g', 'f', 'h'].concat(d || []).map(function (k) { return '<span><i style="background:' + c[k][1] + '"></i>' + esc(k === 'f' ? 'Filling' : cap(c[k][0])) + '</span>'; }).join('') + '</span>' : ''; }
  /* 2026-12-24 court: regions of one crop can be hit in opposite ways (Brazil's soybeans: Mato Grosso dry, the south too wet) and can stand
     above the national level. Both are said, from the regions' own rows. */
  function regionsOf(x) { return (x.regions || []).map(function (id) { return window.FSCrop && FSCrop.region(id); }).filter(function (r) { return r && RANK[r.level]; }).sort(function (a, b) { return (b.share_of_national || 0) - (a.share_of_national || 0); }); }
  function cause(x) {
    var g = { dry: [], wet: [] }, sum = { dry: 0, wet: 0 };
    regionsOf(x).forEach(function (r) { var s = (r.driver || {}).side, k = s === 'flood' ? 'wet' : s; if (g[k]) { var p = r.place || r.area; if (g[k].indexOf(p) < 0) g[k].push(p); sum[k] += r.share_of_national || 0; } });
    var tot = sum.dry + sum.wet; if (!tot || Math.min(sum.dry, sum.wet) < 0.2 * tot) return x.cause || '';
    var nm = function (a) { return a.length > 2 ? a.slice(0, 2).join(', ') + ' and ' + (a.length - 2) + ' more' : a.join(' and '); }, f = sum.dry >= sum.wet ? ['dry', 'wet'] : ['wet', 'dry'];
    return 'Too ' + f[0] + ' in ' + nm(g[f[0]]) + '; too ' + f[1] + ' in ' + nm(g[f[1]]) + '.';
  }
  /* The part of world exports in flagged fields, split by the level of each region. */
  function stakeBy(x) {
    var by = { alert: 0, warning: 0, monitor: 0, watch: 0 }, R = regionsOf(x), sum = R.reduce(function (a, r) { return a + (r.share_of_national || 0); }, 0), s = stakeAll(x);
    if (!sum) by[x.level] = s; else R.forEach(function (r) { by[r.level] += s * (r.share_of_national || 0) / sum; });
    return by;
  }
  /* Flagged fields of a country that ships 1% or more of the world total, whose part of the national crop nobody published: unknown is not zero.
     'hi' = at Monitor or higher, 'watch' = only on Watch, '' = every flagged field has a share. */
  function unsized(x) {
    var w = x && x.effect && x.effect.exports, R = !PULSE[x.crop] && w && w.world_pct >= 1 ? regionsOf(x).filter(function (r) { return r.share_of_national == null; }) : [];
    return !R.length ? '' : R.some(function (r) { return RANK[r.level] >= 2; }) ? 'hi' : 'watch';
  }
  function above(x) {
    var up = regionsOf(x).filter(function (r) { return RANK[r.level] > RANK[x.level]; }).sort(function (a, b) { return RANK[b.level] - RANK[a.level]; })[0];
    return up ? '<br>' + esc(word(up.level)) + ' in ' + esc(up.place || up.area) : '';
  }
  function item(x, o) {
    var r = window.FSCrop && FSCrop.region(x.driver), e = x.effect, crop = x.crop_label || x.crop;
    var head = (o.hideCrop ? '' : (window.FSCrop && FSCrop.cropLink ? FSCrop.cropLink(x.crop, cap(crop)) : esc(cap(crop)))) + (o.hideCountry ? '' : (o.hideCrop ? '' : ', ') + clink(x.iso));
    var pl = r ? '<a href="/?tab=map&amp;region=' + encodeURIComponent(r.id) + '" data-satgo="' + esc(r.id) + '">' + esc(r.place || r.area) + '</a>' + (e.flagged_share_pct ? '<br>' + e.flagged_share_pct + '% of the national crop area is flagged' : '') + above(x) : '';
    return '<li class="fe-row is-' + esc(x.level) + '"><div class="fe-c fe-who"><span class="fe-lv">' + icon(x.level) + esc(word(x.level)) + '</span><h4>' + head + '</h4>' + (o.note ? o.note(x) : '') + (rowChance(x, o.mark) ? '<p class="fe-chr">' + rowChance(x, o.mark) + '</p>' : '') + '<p class="fe-s">' + pl + '</p></div>' +
      '<div class="fe-c" data-l="Why">' + (cause(x) ? '<p class="fe-why">' + esc(cause(x)) + '</p>' : '') + '<p class="fe-s">' + esc(measured(x)) + '</p></div>' +
      '<div class="fe-c" data-l="What it can do to the harvest"><span class="fe-sr">What it can do to the harvest: </span>' + record(e, x.level) + '</div><div class="fe-c" data-l="When"><span class="fe-sr">When: </span>' + strip(x) + '</div><div class="fe-c" data-l="Who buys it"><span class="fe-sr">Who buys it: </span>' + ((o.trade && o.trade(x)) || trade(x)) + also(x.iso, x.crop) + '</div></li>';
  }
  /* The short row (Country page, opts.brief): crop, level and what it means for the harvest first, one line of evidence, the rest in a fold. */
  function outcome(x) {
    var e = x.effect, h = e.harvest, p = e.record, m, t = function (v) { v = Math.round(v); return v ? Math.abs(v) + '% ' + (v > 0 ? 'above' : 'below') + ' normal' : 'close to normal'; };
    m = h && h.linked && h.fits === 'no' ? 'Rain this late mostly costs quality, so no loss is estimated.' : h && h.linked ? (x.level === 'watch' && !(e.season && e.season.weak) ? 'If this becomes a weak season: in past ones the national harvest ended ' : 'In past weak seasons the national harvest ended ') + t(h.mean_pct) + ' on average.'
      : h ? (x.level === 'watch' ? 'Weak seasons here have not reliably meant a smaller harvest.' : 'The national loss is not clear: weak seasons here have not reliably meant a smaller harvest.') : p && p.mean_pct != null ? 'After a ' + esc(p.side) + ' ' + esc(String(p.stage_label || 'spell').replace(/^the /, '')) + ', harvests in ' + p.countries + ' countries ended ' + t(p.mean_pct) + ' on average.' : 'Too few official harvest figures to say how much.';
    var ch = chanceText(regionsOf(x));
    return '<p class="fe-out">' + (ch ? ch + '.' : { alert: 'The crop is under strong stress. The chance of a poor harvest is not tested.', warning: 'The harvest could be smaller.', monitor: 'The crop is under stress, not yet confirmed.', watch: above(x) ? 'No national loss is likely yet.' : 'No loss is likely yet.' }[x.level]) + '</p><p class="fe-s">' + m + '</p>';
  }
  /* One value on a bar with an upright line at the usual value. Used by the short row and the map's hover box. */
  function meter(v, usualV, max, lv) {
    var p = function (n) { return Math.max(0, Math.min(100, 100 * n / max)).toFixed(1); };
    return '<span class="fe-m' + (lv ? ' is-' + esc(lv) : '') + '" aria-hidden="true"><i style="width:' + p(v) + '%"></i>' + (usualV == null ? '' : '<b style="left:' + p(usualV) + '%"></b>') + '</span>';
  }
  /* The picture of a short row: the tested chance per region; else what followed such weather before; else past weak seasons. */
  function picture(x) {
    var e = x.effect, h = e.harvest, p = e.record, T = regionsOf(x).filter(tested).slice(0, 3);
    var line = function (l, v, u, lv) { return '<li><span class="fe-ml">' + esc(l) + '</span>' + meter(v, u, 100, lv) + '<span class="fe-mv">' + pctWord(v) + '</span></li>'; };
    if (T.length) return '<ul class="fe-ms">' + T.map(function (r) { return line(r.place || r.area, r.chance.pct, r.chance.usual_pct, r.level); }).join('') + '</ul><p class="fe-mk">Chance of a poor harvest; the upright line is the usual chance there.</p>';
    if (h && h.fits === 'no') return '';
    if (h && h.linked) return '<div class="fe-rng" role="img" aria-label="' + esc('Harvest against normal in the ' + h.low_n + ' weakest seasons: from ' + pc(h.min_pct) + ' to ' + pc(h.max_pct) + ', average ' + pc(h.mean_pct)) + '"><i class="z" style="left:' + X(0) + '%"></i><i class="l" style="left:' + X(h.min_pct) + '%;width:' + (X(h.max_pct) - X(h.min_pct)) + '%"></i><i class="d" style="left:' + X(h.mean_pct) + '%"></i></div><p class="fe-mk">Past weak seasons: worst ' + pc(h.min_pct) + ', average ' + pc(h.mean_pct) + ', best ' + pc(h.max_pct) + '. The upright line is a normal harvest.</p>';
    if (!h && p && p.loss5_pct != null && p.loss5_other_pct != null) return '<ul class="fe-ms">' + line('After such weather', p.loss5_pct, null) + line('Other seasons', p.loss5_other_pct, null, 'q') + '</ul><p class="fe-mk">Seasons that lost 5% or more of the harvest, ' + p.countries + ' countries.</p>';
    return '';
  }
  function brief(x, o) {
    var r = window.FSCrop && FSCrop.region(x.driver), e = x.effect, crop = cap(x.crop_label || x.crop);
    var sh = e.flagged_share_pct;
    return '<li class="fe-row fe-br is-' + esc(x.level) + '"><div class="fe-c fe-who"><h4>' + icon(x.level, 16) + '<b>' + (window.FSCrop && FSCrop.cropLink ? FSCrop.cropLink(x.crop, crop) : esc(crop)) + (o.hideCountry ? '' : ', ' + clink(x.iso)) + '</b> <span>' + esc(word(x.level)) + '</span></h4>' + (o.note ? o.note(x) : '') +
      (sh ? '<p class="fe-ar">' + meter(sh, null, 100, x.level) + '<span><b>' + sh + '%</b> of the national crop area is flagged</span></p>' : '') +
      '<p class="fe-s">' + (r ? '<a href="/?tab=map&amp;region=' + encodeURIComponent(r.id) + '" data-satgo="' + esc(r.id) + '">' + esc(r.place || r.area) + '</a>: ' : '') + esc(measured(x).replace(/\s*\((SPI|VHI)[^)]*\)/g, '').replace(/^./, function (c) { return r ? c.toLowerCase() : c; })) + above(x) + '</p></div>' +
      '<div class="fe-c">' + outcome(x) + picture(x) + '</div><div class="fe-c">' + strip(x) + '</div>' +
      '<details class="fe-fold"><summary>Cause, past harvests and buyers<span class="fe-sr"> of ' + esc(crop) + '</span></summary><div class="fe-fb is-3"><div class="fe-c" data-l="Why">' + (cause(x) ? '<p class="fe-why">' + esc(cause(x)) + '</p>' : '') + '<p class="fe-s">' + esc(measured(x)) + '</p></div><div class="fe-c" data-l="Past harvests">' + record(e, x.level) + '</div><div class="fe-c" data-l="Who buys it">' + ((o.trade && o.trade(x)) || trade(x)) + also(x.iso, x.crop) + '</div></div></details></li>';
  }
  var asOf = function (d) { return (d._meta && d._meta.as_of) || {}; };
  /* one line when the file is old or an input was missing this run; empty when all is well */
  function stale() {
    var d = data(); if (!d || !window.FSCrop || !FSCrop.stale || !FSCrop.stale()) return '';
    var m = d._meta || {}, miss = Object.keys(m.input_problems || {}).map(function (k) { return k.replace(/^ref\//, '').replace(/\.json(\.gz)?$/, '').replace(/_/g, ' '); });
    return '<p class="fe-src fe-old" role="note"><b>' + (miss.length ? 'Some inputs are missing in this run: ' + esc(miss.join(', ')) + '. A level can be too low.' : 'These levels are from ' + esc(day(String(m.generated_at || d.as_of_date).slice(0, 10))) + '; a newer run has not come in.') + '</b></p>';
  }
  function src(d, o) {
    return '<p class="fe-src">' + calKey() + '</p>' + '<p class="fe-src">Level and cause: satellite greenness to ' + esc(day(asOf(d).vhi)) + ', rain to ' + esc(day(asOf(d).rain)) + '. Harvest: FAOSTAT official yields since 1982 against NOAA greenness. Trade totals: USDA PSD (wheat includes flour), else FAOSTAT. Buyers and suppliers: newest year filed, UN Comtrade or FAOSTAT. Ships: IMF PortWatch.' + (o.brief ? '' : ' Line = worst to best weak season, square = average.') + '</p>';
  }
  function list(rows, o) {
    o = o || {}; var d = data(); if (!d) return '';
    var n = o.max || rows.length, more = rows.length - n, draw = o.brief ? brief : item;
    if (!rows.length) return o.empty ? '<p class="fe-none">' + esc(o.empty) + '</p>' : '';
    return '<div class="fe"' + (o.id ? ' id="' + esc(o.id) + '"' : '') + '>' + (o.brief ? '' : '<div class="fe-hd" aria-hidden="true"><span>' + esc(o.first || 'Crop and place') + '</span><span>Why</span><span>What it can do to the harvest</span><span>When</span><span>Who buys it</span></div>') +
      '<ol class="fe-l">' + rows.slice(0, n).map(function (x) { return draw(x, o); }).join('') + '</ol>' +
      (more > 0 ? '<details class="fe-more"><summary>' + more + ' more flagged</summary><ol class="fe-l">' + rows.slice(n).map(function (x) { return draw(x, o); }).join('') + '</ol></details>' : '') + (o.src === false ? '' : stale() + src(d, o)) + '</div>';
  }
  function key() {
    var m = (data() || {}).meaning; if (!m) return '';
    return '<dl class="fe-key" aria-label="What the levels mean">' + ['watch', 'monitor', 'warning', 'alert'].map(function (l) { return '<div><dt>' + icon(l, 13) + esc(word(l)) + '</dt><dd>' + esc(meaning(l)) + '</dd></div>'; }).join('') + '</dl>';
  }
  /* Flagged crops among this country's suppliers, with the part of its imports that comes from there. A crop the country grows at least
     20 times as much of as it buys there is left out (Brazil's soybeans from Paraguay). */
  function suppliers(iso) {
    var T = window.FSTrade; if (!T || !T.ready(iso)) return [];
    var c = typeof byISO === 'function' ? byISO(iso) : null, F = {}; if (!c) return [];
    flagged().forEach(function (x) { var k = FSCrop.commodityKey(x.crop); if (k) (F[k + '|' + x.iso] = F[k + '|' + x.iso] || []).push(x); });
    var out = [];
    T.rows(c, 'import').forEach(function (r) {
      if (!r.canState) return;
      (r.partners || []).forEach(function (p) { (F[r.key + '|' + p.iso] || []).slice(0, 1).forEach(function (x) { var own = (((data() || {}).country_crops || {})[iso] || []).filter(function (y) { return FSCrop.commodityKey(y.crop) === r.key; })[0], ot = own && own.effect && own.effect.output;
        if (p.share >= 0.05 && !(ot && p.t < 0.05 * ot.t)) out.push({ x: x, need: 100 * p.share, t: p.t, key: r.key, label: r.label }); }); });
    });
    return out.sort(function (a, b) { return (RANK[b.x.level] || 0) - (RANK[a.x.level] || 0) || b.t - a.t; });   /* the most serious level first, then the largest import */
  }
  var st = document.createElement('style'); st.id = 'fs-effect-css';
  st.textContent = '.fe-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.fe-c{position:relative}.fe{margin:14px 0 22px}.fe-l{list-style:none;margin:0;padding:0}.fe-hd,.fe-row{display:grid;grid-template-columns:minmax(150px,1.05fr) minmax(170px,1.25fr) minmax(170px,1.1fr) minmax(170px,1fr) minmax(180px,1.2fr);gap:0 26px}' +
    '.fe-hd{padding:0 0 7px;border-bottom:1px solid var(--b2);font-size:12px;color:var(--t3)}.fe-row{padding:16px 0 15px;border-bottom:1px solid var(--b1)}' +
    '.fe-c{min-width:0}.fe-c p{margin:0}.fe-lv{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--t1)}.fe-who h4{margin:4px 0 3px;font-size:16px;line-height:1.25;font-weight:600;color:var(--t1)}.fe-who h4 a{color:inherit}' +
    '.fe-s,.fe-none,.fe-ship{font-size:12px;line-height:1.45;color:var(--t2)}.fe-s b{color:var(--t1);font-weight:600}.fe-s a{color:var(--t2)}.fe-why{font-size:14px;line-height:1.4;color:var(--t1);margin:0 0 5px!important}.fe-ship{margin-top:7px!important;color:var(--t1)}' +
    '.fe-big{font-size:24px;line-height:1.1;font-weight:600;color:var(--t1);font-variant-numeric:tabular-nums}.fe-big small{display:block;margin-top:3px;font-size:12px;line-height:1.35;font-weight:400;color:var(--t2)}' +
    '.fe-rng{position:relative;height:16px;margin:7px 0 4px;max-width:210px}.fe-rng i{position:absolute}.fe-rng .z{top:0;bottom:0;width:1px;background:var(--t3)}.fe-rng .l{top:7px;height:2px;background:var(--t2)}.fe-rng .d{top:4px;width:8px;height:8px;margin-left:-4px;background:var(--t1)}' +
    '.fe-cal{display:grid;grid-template-columns:repeat(12,1fr);gap:1px;max-width:230px;margin:3px 0 7px}.fe-cal i{position:relative;height:24px;background:var(--bg2);font-style:normal;text-align:center}.fe-cal i b{font-size:11px;line-height:24px;font-weight:400;color:var(--t3)}' +
    '.fe-cal .is-p{background:#3a7ca5}.fe-cal .is-g,.fe-cal .is-y{background:#3f9b62}.fe-cal .is-f{background:#a9b846}.fe-cal .is-h{background:#f2dfa0}.fe-cal .is-d{background:#39424c}.fe-cal :is(.is-p,.is-g,.is-y,.is-f,.is-h) b{color:#0e1218;font-weight:500}.fe-cal .is-p b{color:#fff}' +
    '.fe-lead{margin:0 0 8px;font-size:14px;line-height:1.4;font-weight:600;color:var(--t1);text-wrap:pretty}.fe-ck{display:inline-flex;flex-wrap:wrap;gap:3px 12px}.fe-ck i{display:inline-block;width:9px;height:9px;margin-right:5px;border-radius:1px}' +
    '.fe-st4{list-style:none;margin:0;padding:0;font-size:13px;line-height:1.45;color:var(--t2)}.fe-st4 li{display:grid;grid-template-columns:92px minmax(0,1fr);gap:0 12px;padding:9px 0;border-top:1px solid var(--b1)}.fe-st4 li:first-child{border-top:0}.fe-st4 em{font-style:normal;color:var(--t2)}.fe-st4 b{color:var(--t1);font-weight:600}.fe-st4 small{display:block;font-size:12px;color:var(--t2)}.fe-st4 a{color:var(--t1)}' +
    '.fe-cal .now{outline:2px solid var(--t1);outline-offset:1px;z-index:1}.fe-buy{list-style:none;margin:6px 0 0;padding:0;font-size:12px;line-height:1.5}.fe-buy span{color:var(--t2)}.fe-src{margin:9px 0 0;font-size:12px;line-height:1.45;color:var(--t3);max-width:110ch}' +
    '.fe-also{list-style:none;margin:8px 0 0;padding:7px 0 0;border-top:1px solid var(--b1);font-size:12px;line-height:1.45;color:var(--t2)}.fe-also b{color:var(--t1);font-weight:600}.fe-also a{color:var(--t2)}.fe-stw{overflow-x:auto}.fe-st{width:100%;max-width:860px;border-collapse:collapse;font-size:13px}.fe-st :is(th,td){padding:8px 14px 8px 0;border-bottom:1px solid var(--b1);text-align:left;font-weight:400;color:var(--t2);vertical-align:top}.fe-st tbody th{color:var(--t1);font-weight:500}.fe-st b{font-weight:400}.fe-st .w2 b{font-weight:600;color:var(--t1)}.fe-st small{display:block;font-size:12px;color:var(--t2)}.fe-says{margin:12px 0 0;padding:0;list-style:none;font-size:14px;line-height:1.5;color:var(--t1);max-width:90ch}.fe-says a{font-size:12px;color:var(--t2)}.fe-more summary{cursor:pointer;padding:11px 0;font-size:13px;color:var(--t1)}.fe-key{display:flex;flex-wrap:wrap;gap:6px 30px;margin:10px 0 14px}.fe-key div{display:flex;gap:9px;align-items:baseline}.fe-key dt{display:inline-flex;gap:6px;align-items:center;font-size:13px;font-weight:600;color:var(--t1)}.fe-key dd{margin:0;font-size:13px;color:var(--t2)}' +
    '.fe-ch{margin:8px 0 0;font-size:14px;line-height:1.45;color:var(--t1)}.fe-ch p{margin:0 0 3px}.fe-ch .fe-chn,#sat-report .fe-ch .fe-chn{font-size:18px;font-weight:600;line-height:1.3;text-wrap:pretty;margin-bottom:5px}.fe-chs{font-size:12px;color:var(--t2)}#sat-report :is(.fe-ch,.fe-chw)~.frv-ans{font-size:14px;margin-top:12px}.fe-chw{margin:8px 0 0;font-size:14px;line-height:1.45;font-weight:600;color:var(--t1)}' +
    '.fe-lkn{margin:0 0 4px;font-size:14px;line-height:1.4;font-weight:600;color:var(--t1)}.fe-lk{width:100%;border-collapse:collapse;font-size:13px;margin:0 0 6px;font-variant-numeric:tabular-nums}.fe-lk caption{text-align:left;font-size:12px;color:var(--t2);padding:2px 0}.fe-lk tbody :is(th,td){padding:5px 8px 5px 0;border-top:1px solid var(--b1);text-align:left;font-weight:400;color:var(--t1);vertical-align:top}.fe-lk tbody td:last-child{text-align:right;padding-right:0;white-space:nowrap}.fe-chr{margin:0 0 3px!important;font-size:13px;line-height:1.4;font-weight:600;color:var(--t1);font-variant-numeric:tabular-nums}' +
    '.fe-br{grid-template-columns:minmax(210px,1fr) minmax(260px,1.35fr) minmax(210px,1fr);padding:13px 0 6px}.fe-br h4{display:flex;align-items:center;gap:7px;margin:0 0 3px}.fe-br h4 span{font-size:13px;font-weight:400;color:var(--t2)}.fe-br h4 svg{flex:none}.fe-br h4 b{font-weight:600}.fe-out{font-size:16px;line-height:1.35;font-weight:600;color:var(--t1)}.fe-fold{grid-column:1/-1}.fe-fold summary{cursor:pointer;padding:7px 0;font-size:12px;color:var(--t2)}.fe-fold summary:hover{color:var(--t1)}.fe-fb{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px 26px;padding:8px 0 14px}.fe-fb .fe-c::before{content:attr(data-l);display:block;margin-bottom:4px;font-size:12px;color:var(--t3)}' +
    /* 25 Dec 2026: the short row leads with pictures: area flagged, chance or past seasons, and the crop calendar. */
    '.fe-br{grid-template-columns:minmax(0,1.1fr) minmax(0,1.2fr) minmax(0,.9fr);gap:0 40px;padding:20px 0 8px}.fe-br h4{margin:0 0 8px;font-size:18px}.fe-br .fe-who>.fe-s{margin-top:6px}.fe-fb.is-3{grid-template-columns:repeat(3,minmax(0,1fr))}.fe-br .fe-cal{max-width:none;margin:2px 3px 8px 0}#tab-country .ctr-main .fe-br h4 b,#tab-country .ctr-main .fe-br h4 b a{font-size:16px!important}.fe-ar+.fe-ar{margin-top:9px!important}' +
    '.fe-m{position:relative;display:block;height:8px;background:var(--b1)}.fe-m i{position:absolute;left:0;top:0;bottom:0;background:var(--t2)}.fe-m b{position:absolute;top:-3px;bottom:-3px;width:2px;margin-left:-1px;background:var(--t1);box-shadow:0 0 0 1px var(--bg0,#0e1218)}.fe-m.is-alert i{background:#d0402f}.fe-m.is-warning i{background:#e8703a}.fe-m.is-watch i{background:#e8c25a}.fe-m.is-q i{background:var(--t3)}' +
    '.fe-2{margin:7px 0 3px}.fe-2 u{position:absolute;left:0;top:0;bottom:0;background:repeating-linear-gradient(135deg,#8a5a3c 0 2px,transparent 2px 5px)}' +
    '.fe-ar{margin:0!important;font-size:12px;color:var(--t2)}.fe-ar .fe-m{height:6px;margin:0 0 5px}.fe-ar b,.fe-need b{color:var(--t1);font-weight:600}.fe-ms{list-style:none;margin:10px 0 0;padding:0}.fe-ms li{display:grid;grid-template-columns:minmax(0,128px) minmax(0,1fr) 62px;gap:0 12px;align-items:center;padding:4px 0;font-size:13px;line-height:1.3;color:var(--t2)}.fe-ml{overflow-wrap:anywhere}.fe-mv{color:var(--t1);font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}.fe-mk{margin:5px 0 0!important;font-size:12px;line-height:1.45;color:var(--t3)}.fe-br .fe-rng::before{content:"";position:absolute;left:0;right:0;top:4px;height:8px;background:var(--b1)}.fe-m.is-mod{background:linear-gradient(var(--b1),var(--b1)) 0 100%/100% 1px no-repeat}.fe-m.is-mod i{top:-1px;background:none;box-sizing:border-box;border:1px dashed var(--t1)}.fe-br .fe-rng{max-width:none;margin:12px 0 4px}' +
    '@media(max-width:1120px){.fe-fb{grid-template-columns:repeat(2,minmax(0,1fr))}.fe-hd{display:none}.fe-row{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 24px}.fe-who{grid-column:1/-1}.fe-c[data-l]::before{content:attr(data-l);display:block;margin-bottom:4px;font-size:12px;color:var(--t3)}}' +
    '@media(max-width:900px){.fe-br{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px 28px}}@media(max-width:560px){.fe-row,.fe-fb,.fe-fb.is-3{grid-template-columns:minmax(0,1fr)}.fe-br{gap:14px 0}.fe-key div{display:block}.fe-key dd{margin-top:2px}}';
  document.head.appendChild(st);
  window.FSEffect = { unsized: unsized, stepNote: stepNote, split: split, meter: meter, clauses: clauses, tested: tested, pctWord: pctWord, noShare: function (crop) { return !!PULSE[crop]; }, harvestIn: harvestIn, stakeAll: stakeAll, pname: pname, stale: stale, all: all, flagged: flagged, list: list, key: key, suppliers: suppliers, mt: mt, stake: stake, icon: icon, measured: measured, disruptions: disruptions, stress: stress, means: means, cause: cause, stakeBy: stakeBy, stakeHtml: stakeHtml, atStake: atStake, calKey: calKey, chanceLead: chanceLead, noChance: noChance, likeHtml: likeHtml, chanceText: chanceText, rowChance: rowChance, byRisk: byRisk, byRiskRow: byRiskRow, hasChance: hasChance, regionStake: regionStake, period: period, sellers: sellers, parts: { record: record, trade: trade, also: also }, meaning: meaning, underWay: function (r) { return harvestIn(r) === 0; } };
})();
