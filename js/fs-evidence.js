/* FoodShield: the causes behind a crop level as short rows (25 Dec 2026, owner: "one more design improve of this top part").
   data/crop_signals.json gives each cause as one long sentence with its numbers inside. read() splits a sentence into a short
   headline and one measured row: what, the value, its normal and a bar. Nothing is worked out here that the sentence does not say;
   a sentence with an unknown shape is shown whole, so no cause can get lost.
     window.FSEvidence = { read(clause), top(region) -> { head, rows }, rowsHtml(rows), held(region) }
   held(): what the step still waits for: a second reading before it goes up, or a second better one before it comes down. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var room = function (a, b) { return 1.25 * Math.max(a, b, 1); };
  /* Each rule: the sentence, then { head: the headline, k: the row's name, v / u: value and normal in words, a / b / max: the bar, n: a note }. */
  var RULES = [
    [/^(.+?): rain and soil water fell (\d+) mm short of the (\d+) mm the (.+?) needs?; (none|\d+ mm short) is usual(?:\. (.+))?$/i, function (m) {
      m[5] = m[5] === 'none' ? '0' : m[5].replace(' mm short', '');   /* a usual season misses nothing: said in words, "normal 0 mm" read as a fault */
      return { head: 'The ' + m[4] + ' missed more water than usual', k: 'Water the crop missed, ' + m[1], v: m[2] + ' mm of the ' + m[3] + ' mm it needs', u: +m[5] ? m[5] + ' mm' : 'none', a: +m[2], b: +m[5], max: +m[3], n: m[6] || '' }; }],
    [/^the (plants|plant cover around the fields)(?: is| are)? (?:is |are )?weaker than in (\d+)% of years for this week(, and weak four weeks ago too)?$/i, function (m) {
      return { head: 'The plants are weaker than usual' + (m[3] || ''), k: m[1] === 'plants' ? 'Plant health this week' : 'Plant cover around the fields this week', v: 'lower than ' + m[2] + '% of years', rank: 100 - m[2], n: ['greenest', 'weakest'] }; }],
    [/^more heat-limit days than (\d+)% of past seasons$/i, function (m) { return { head: 'More hot days than usual', k: 'Days above the crop\'s heat limit', v: 'more than ' + m[1] + '% of seasons' }; }],
    [/^(very|unusually) (dry|wet) (.+?): (\d+) mm of rain in the 30 days to (.+?) against a normal (\d+) mm(?:, (.+))?$/i, function (m) {
      return { head: cap(m[1]) + ' ' + m[2] + ' ' + m[3] + (m[7] ? ', ' + m[7] : ''), k: 'Rain, 30 days to ' + m[5], v: m[4] + ' mm', u: m[6] + ' mm', a: +m[4], b: +m[6], max: room(+m[4], +m[6]), n: cap(m[1]) + ' ' + m[2] + ' ' + m[3] + (m[7] ? ', ' + m[7] : '') }; }],
    [/^(only|under) (\d+) mm of rain in the last 30 days against a normal (\d+) mm(?:, as dry as this (.+))?$/i, function (m) {
      return { head: 'Too little rain in the last 30 days', k: 'Rain, last 30 days', v: (/under/i.test(m[1]) ? 'under ' : '') + m[2] + ' mm', u: m[3] + ' mm', a: +m[2], b: +m[3], max: room(+m[2], +m[3]), n: m[4] ? 'As dry as this ' + m[4] : '' }; }],
    [/^too wet during (.+?): (\d+) mm in (\d+) days against (\d+) mm normal(?: \(.*\))?$/i, function (m) {
      return { head: 'Too wet during ' + m[1], k: 'Rain, ' + m[3] + ' days', v: m[2] + ' mm', u: m[4] + ' mm', a: +m[2], b: +m[4], max: room(+m[2], +m[4]) }; }],
    [/^vegetation stressed \(VHI under 40\) for (\d+) weeks?(, .+)?$/i, function (m) {
      return { head: 'Plants under stress for ' + m[1] + ' week' + (m[1] === '1' ? '' : 's') + (m[2] || ''), k: 'Plant health under 40 of 100', v: m[1] + ' week' + (m[1] === '1' ? '' : 's') + ' running' }; }],
    [/^vegetation(?: below the stress line|: (?:\w+ )+?drought) \(VHI (\d+)(?:, normal (\d+) for the week)?(?:, (\d+) weeks? running)?\)(?: during .+)?$/i, function (m) {
      return { head: 'Plants are under stress', k: 'Plant health', v: m[1] + ' of 100', u: m[2] || null, a: +m[1], b: m[2] ? +m[2] : null, max: 100, n: m[3] ? 'Below the stress line of 40 for ' + m[3] + ' weeks running' : 'The stress line is 40' }; }],
    [/^season greenness ended lower than in (\d+)% of seasons since (\d{4})$/i, function (m) {
      return { head: 'The season ended with unusually weak plants', k: 'Greenness over the season', v: 'lower than ' + m[1] + '% of seasons', rank: 100 - m[1], n: ['greenest', 'weakest since ' + m[2]] }; }],
    [/^(\d+) days of (\d+) °C or more (during (.+?)|in the last (\d+) days)(?:,? \(?(\d+) is usual\)?)?(?:, (.+))?$/i, function (m) {
      return { head: 'Too many hot days ' + (m[4] ? 'during ' + m[4] : 'in the last ' + m[5] + ' days') + (m[7] ? ', ' + m[7] : ''), k: 'Days of ' + m[2] + ' °C or more', v: m[1] + ' days', u: m[6] || null, a: m[6] ? +m[1] : null, b: m[6] ? +m[6] : null, max: m[6] ? room(+m[1], +m[6]) : null, n: cap(m[3]) + (m[7] ? ', ' + m[7] : '') }; }],
    [/^(?:too wet: )?rain (\d+)% (below normal|of normal) since (.+?)(?: \(.*\))?(?:, above the .+)?$/i, function (m) {
      var p = /below/.test(m[2]) ? 100 - m[1] : +m[1]; return { head: (p < 100 ? 'Too little' : 'Too much') + ' rain since ' + m[3], k: 'Rain since ' + m[3], v: p + '%', u: '100%', a: p, b: 100, max: room(p, 100) }; }],
    [/^soil (\d+)% (drier|wetter) than usual, modelled$/i, function (m) {
      var p = m[2] === 'drier' ? 100 - m[1] : 100 + +m[1]; return { head: 'The soil is ' + m[2] + ' than usual', k: 'Soil water, modelled', v: p + '%', u: '100%', a: p, b: 100, max: room(p, 100), mod: 1 }; }],
    [/^root-zone soil (\d+)% (drier|wetter) than normal \((.+)\)$/i, function (m) {
      var p = m[2] === 'drier' ? 100 - m[1] : 100 + +m[1]; return { head: 'The soil is ' + m[2] + ' than normal', k: 'Soil water, modelled, ' + m[3], v: p + '%', u: '100%', a: p, b: 100, max: room(p, 100), mod: 1 }; }],
    [/^dry start for the winter crop: (\d+)-day rain (\d+)% of normal$/i, function (m) {
      return { head: 'A dry start for the winter crop', k: 'Rain, ' + m[1] + ' days', v: m[2] + '%', u: '100%', a: +m[2], b: 100, max: room(+m[2], 100) }; }],
    [/^copernicus drought indicator at warning or alert on (\d+)% of the area \(.*\)$/i, function (m) {
      return { head: 'Drought over ' + m[1] + '% of the area', k: 'Area in drought, modelled', v: m[1] + '%', a: +m[1], b: null, max: 100, mod: 1, n: 'Copernicus drought indicator' }; }],
    [/^vegetation down (\d+) points in (\d+) weeks \(VHI (\d+), normal (\d+) for the week\)$/i, function (m) {
      return { head: 'Plant health is falling fast', k: 'Plant health', v: m[3] + ' of 100', u: m[4], a: +m[3], b: +m[4], max: 100, n: 'Down ' + m[1] + ' points in ' + m[2] + ' weeks' }; }],
    [/^flood water seen by satellite near the crop area, (.+)$/i, function (m) { return { head: 'Flood water near the crop', k: 'Flood water seen by satellite', v: m[1] }; }],
    /* A news report: what fell and by how much. The full sentence is one click away, at the source named under the headline. */
    [/^(.+?) reported on (\d+ [A-Z][a-z]{2} \d{4}): "([^"]*)"$/, function (m) {
      var c = /^.*?\b(?:fell|down|dropped|plunged|declined)\b[^.,;]*?\d+(?:\.\d+)?%(?: in [A-Z][a-z]+(?: \d{4})?)?/.exec(m[3]), h = (c ? c[0] : m[3]).replace(/C[oô]te d['’]Ivoire/g, 'Ivory Coast').replace(/\.$/, '');
      return { head: h, k: h, whole: 1 }; }],
    [/^A (weak|strong) El Niño is on: with one, (\d+) of 100 harvests in (.+?) were poor in (\d+) harvest years, against (\d+) without one$/, function (m) {
      return { head: 'El Niño often cuts this harvest', k: 'Poor harvests with an El Niño', v: m[2] + ' in 100', u: m[5] + ' in 100', a: +m[2], b: +m[5], max: 100, n: 'Summer crops in ' + m[3] + ', ' + m[4] + ' harvest years with ' + (m[1] === 'weak' ? 'a weak' : 'a strong') + ' El Niño' };
    }],
    [/^El Niño (published|modelled) effect( \(all cereals\))? (-?[\d.]+)% \((agrees|raises)[^)]*\)$/i, function (m) {
      return { head: 'El Niño usually cuts this harvest', k: 'El Niño effect on the harvest, ' + m[1].toLowerCase() + (m[2] ? ', all cereals' : ''), v: m[3] + '%', n: m[4] === 'raises' ? 'Raises the level one step' : 'Points the same way; does not change the level' }; }]
  ];
  function read(t) {
    t = String(t || '').trim().replace(/\.$/, '');
    for (var i = 0; i < RULES.length; i++) { var m = RULES[i][0].exec(t); if (m) return RULES[i][1](m); }
    return { head: cap(t.replace(/\s*\([^)]*\)/g, '')), k: cap(t), whole: 1 };
  }
  /* The headline is the first cause that counts; every cause that counts gets a row. */
  /* Healthy or usual readings, dry soil at harvest and rain short of the line that sets a level are in the sentence for completeness; they
     are no cause. A level that rests on the chance alone says so. */
  var NOT = /^vegetation: favou?rable|usual for this region at this time|only wet soil counts|line that sets a level/i;
  function byChance(r) {
    var c = r.chance || {}; if (!c.tested || c.pct == null || c.usual_pct == null || !(RANK[r.level] > 0)) return null;
    return { head: c.pct > c.usual_pct ? 'A poor harvest is ' + (c.pct - c.usual_pct < 10 ? 'a little ' : '') + 'more likely than usual' : 'No clear stress signal, but this crop often fails here', rows: [] };
  }
  function top(r) {
    var E = window.FSEffect, c = (E && E.clauses ? E.clauses(r.reason) : []).filter(function (t) { return !NOT.test(t); }); if (!c.length) return byChance(r) || (/better/i.test(held(r)) ? { head: 'The latest reading is better', rows: [] } : null);
    var rows = c.map(read), h = rows[0].head;
    /* The headline already says when the rain failed, so its row does not say it again. */
    if (rows[0].n === h) rows[0].n = '';
    if (rows[0].whole && cap(rows[0].k.replace(/\s*\([^)]*\)/g, '')) === h) rows.shift();   /* the date in brackets stands with the source */
    return { head: h, rows: rows };
  }
  function rowsHtml(rows, lv) {
    var E = window.FSEffect;
    return rows.length ? '<ul class="fev">' + rows.map(function (x) {
      var rank = x.rank != null, bar = rank ? '<span class="fev-rk" aria-hidden="true"><i style="left:' + (100 - x.rank) + '%"></i></span><span class="fev-e"><span>' + esc(x.n[0]) + '</span><span>' + esc(x.n[1]) + '</span></span>' :
        x.a != null && x.max ? E.meter(x.a, x.b, x.max, x.mod ? 'mod' : lv) : '';
      return '<li><div class="fev-h"><span>' + esc(x.k) + '</span>' + (x.v ? '<span><b>' + esc(x.v) + '</b>' + (x.u ? ', normal ' + esc(x.u) : '') + '</span>' : '') + '</div>' + bar + (!rank && x.n ? '<p>' + esc(x.n) + '.</p>' : '') + '</li>';
    }).join('') + '</ul>' : '';
  }
  var RANK = { none: 0, watch: 1, monitor: 2, warning: 3, alert: 4 };
  /* One line when the step waits for a second reading, up or down (js/fs-effect.js stepNote). */
  function held(r) { return RANK[r.level] > 0 && window.FSEffect && FSEffect.stepNote ? FSEffect.stepNote(r) : ''; }
  window.FSEvidence = { read: read, top: top, rowsHtml: rowsHtml, held: held };
  if (typeof document === 'undefined' || !document.head) return;
  var st = document.createElement('style'); st.id = 'fs-evidence-styles';
  st.textContent = '.fev{list-style:none;margin:16px 0 0;padding:0;}.fev li{padding:0 0 14px;}.fev li:last-child{padding-bottom:0;}.fev-h{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:0 12px;font-size:13px;line-height:1.4;color:var(--t2);font-variant-numeric:tabular-nums;}.fev-h b{font-size:14px;font-weight:600;color:var(--t1);}' +
    '.fev .fe-m{margin:6px 0 0;height:8px;}#sat-report .fev p{margin:5px 0 0;font-size:12px;line-height:1.4;color:var(--t2);}' +
    '.fev-rk{position:relative;display:block;height:8px;margin-top:6px;background:var(--b1);}.fev-rk i{position:absolute;top:-3px;bottom:-3px;width:4px;margin-left:-2px;background:var(--t1);}.fev-e{display:flex;justify-content:space-between;margin-top:5px;font-size:12px;color:var(--t2);}';
  document.head.appendChild(st);
})();
