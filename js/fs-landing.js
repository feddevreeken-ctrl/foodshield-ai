/* FoodShield - the landing (2026-12-29, fifth version, back to the first one's plain form). A small box in the middle of the site with the
   real map readable around it: what the site is, three facts of today, and two buttons, Open map and Take the tour.
   Stories are chosen by rule, never by hand: a harvest that sells 10,000 MT or more a year, with a tenth or more of its area at Raised risk
   or higher, whose buyers are on record, and at least three of its largest buyers get a fifth or more of their imports of that crop there.
   The largest share of world exports standing on flagged area comes first, one story per crop. The flagged share is always said: one
   region in trouble is not the whole country.
   Data: data/crop_signals.json (levels, chance, exports.top[].need_pct) and the El Nino reading the tour uses.
   A line whose data is missing is left out; there is no fallback number. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var $ = function (id) { return document.getElementById(id); };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var and = function (a) { return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0] || ''; };
  var day = function (s) { return new Date(s + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  var crop = function (r) { return String(r.crop_label || r.crop).replace(/_/g, ' ').toLowerCase(); };
  var art = function (n) { return (/^(Netherlands|United|Philippines|Bahamas|Maldives|Gambia|Dominican|Democratic|Czech|Central)/.test(n) ? 'the ' : '') + n; };
  var own = function (n) { return art(n) + (/s$/.test(n) ? '\'' : '\'s'); };   /* the Netherlands' */
  var SEA = '<svg viewBox="0 0 18 18" fill="none" stroke="var(--accent)" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M1.5 6.5c2.5-2.6 5-2.6 7.5 0s5 2.6 7.5 0M1.5 12c2.5-2.6 5-2.6 7.5 0s5 2.6 7.5 0"/></svg>';
  var RANK = { alert: 3, warning: 2, monitor: 1 }, S = { d: null };
  var open = function () { var m = $('instructions-modal'); return m && !m.classList.contains('instr-modal-hidden'); };

  /* ---------- what to say ---------- */
  function worst(a, b) { return RANK[b.level] - RANK[a.level] || ((b.chance || {}).pct || 0) - ((a.chance || {}).pct || 0); }
  function stories(d) {
    var out = [];
    Object.keys(d.country_crops || {}).forEach(function (iso) {
      (d.country_crops[iso] || []).forEach(function (c) {
        var e = c.effect && c.effect.exports; if (!e || !(e.t >= 10000) || e.buyers_partial) return;
        var R = d.regions.filter(function (r) { return r.iso === iso && r.crop === c.crop && RANK[r.level] && isFinite(r.lat) && isFinite(r.lon); }).sort(worst);
        var B = (e.top || []).filter(function (b) { return b.need_pct >= 20; });
        var area = R.reduce(function (t, r) { return t + (+r.share_of_national || 0); }, 0);
        if (area >= 10 && B.length >= 3) out.push({ r: R[0], e: e, B: B, area: Math.min(100, Math.round(area)), risk: (e.world_pct || 0) * area });
      });
    });
    var had = {}; return out.sort(function (a, b) { return b.risk - a.risk; }).filter(function (x) { return !had[x.r.crop] && (had[x.r.crop] = 1); }).slice(0, 3);
  }
  function now(d) {
    var by = {}, al = d.regions.filter(function (r) { return r.level === 'alert'; }), wa = d.regions.filter(function (r) { return r.level === 'warning'; }).length;
    al.forEach(function (r) { (by[r.country] = by[r.country] || {})[crop(r)] = 1; });
    var K = Object.keys(by), where = K.slice(0, 4).map(function (c) { return and(Object.keys(by[c])) + ' in parts of ' + art(c); }), more = K.length - 4;
    /* "likely" only when every Alert carries a tested chance of 50% or more */
    var likely = al.every(function (r) { return r.chance && r.chance.tested && r.chance.pct >= 50; });
    return al.length ? (likely ? 'A poor harvest is likely for ' : 'At Alert, the highest level: ') + (more > 0 ? where.join(', ') + ' and ' + more + ' more countries' : and(where)) + '.'
      : wa ? 'No growing region is at Alert. ' + wa + (wa === 1 ? ' is' : ' are') + ' at Warning.' : 'No growing region is at Alert or Warning.';
  }
  /* Three facts, the key part in bold: today's worst levels, the harvest most trade stands on, El Nino. A fact without data is left out. */
  function text() {
    var d = S.d; if (!d) return;
    var L = [], st = stories(d)[0], wa = d.regions.filter(function (r) { return r.level === 'warning'; }).length, al = d.regions.some(function (r) { return r.level === 'alert'; });
    $('instr-for').textContent = 'It checks ' + d.regions.length.toLocaleString('en-GB') + ' growing regions in ' + Object.keys(d.country_crops).length + ' countries for plant health, soil moisture, rain and heat, and follows the trade.';
    /* The mark in front of a fact is the mark on the map. */
    var li = function (icon, t) { L.push('<li>' + icon + '<p>' + t + '</p></li>'); }, top = al ? 'alert' : wa ? 'warning' : 'monitor';
    li(FSWarnMap.icon(top, 18), '<b>' + esc(now(d)) + '</b>' + (al && wa ? ' ' + wa + ' more region' + (wa === 1 ? ' is' : 's are') + ' at Warning.' : '') + '<small>' + day(d.as_of_date) + '</small>');
    if (st) {
      var B = st.B.slice(0, 2), Y = B.map(function (b) { return b.need_year; }).filter(Boolean).sort();
      li(FSWarnMap.icon(st.r.level, 18), '<b>' + esc(cap(art(st.r.country))) + '</b> supplies ' + and(B.map(function (b) { return Math.min(100, Math.round(b.need_pct)) + '% of ' + esc(own(b.name)); })) + ' ' + esc(crop(st.r)) + ' imports. ' + st.area + '% of its ' + esc(crop(st.r)) + ' area is at Raised risk or higher.' +
        '<small>By weight, UN Comtrade and FAOSTAT' + (Y.length ? ', ' + Y[0] + (Y[Y.length - 1] !== Y[0] ? '-' + Y[Y.length - 1] : '') : '') + '</small>');
    }
    var n = typeof _landingNino === 'function' ? _landingNino() : null;
    if (n && n.on) li(SEA, '<b>' + esc(n.name) + ' is ' + esc(n.size) + '.</b> The tropical Pacific was ' + n.a.toFixed(1) + ' °C ' + n.way + ' than normal over three months.<small>NOAA, ' + esc(n.when) + '</small>');
    $('instr-facts').innerHTML = L.join('');
  }

  window._fillLanding = function (tries) {
    var t = tries || 0; if (!$('instr-facts') || !open()) return;
    var failed = function (e) { if (e) console.warn('[landing]', e); $('instr-facts').innerHTML = '<li><span></span><p>Today\'s crop levels did not load. Reload the page to try again.</p></li>'; };
    var again = function () { if (t < 60) setTimeout(function () { window._fillLanding(t + 1); }, 250); else failed(new Error('a script did not load')); };
    if (!window.FSCrop || !window.FSWarnMap || typeof closeInstructions !== 'function') return again();
    if (S.d) return text();
    FSCrop.load().then(function (d) {
      if (!d || !d.regions) throw new Error('no crop levels');
      S.d = d; text();
      var k = 0, wait = setInterval(function () { text(); if (++k > 40 || typeof _landingNino === 'function' && _landingNino()) clearInterval(wait); }, 500);   /* the El Nino file arrives later */
    }).catch(failed);
  };
  window.FSLanding = { stories: stories, now: now };   // for tests/test_landing.cjs
  if (open()) window._fillLanding();
})();
