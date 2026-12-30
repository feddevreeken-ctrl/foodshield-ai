/* FoodShield - the landing (2026-12-30, sixth version). The same small box in the middle of the site with the real map readable around it:
   what the site is, one line on today, six questions that each lead to the page that answers them, and Open map and Take the tour.
   "A specific crop?" and "A specific country?" need one more answer, so the box turns into a search field with the flagged ones first.
   Data: data/crop_signals.json for the levels; the names come from the site's own lists (COMMODITY_META, COUNTRIES).
   A line whose data is missing is left out; there is no fallback number. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var $ = function (id) { return document.getElementById(id); };
  var RANK = { alert: 3, warning: 2, monitor: 1 }, WORD = { alert: 'Alert', warning: 'Warning', monitor: 'Raised risk' };
  var S = { d: null, kind: null };
  var plain = function (s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim(); };
  var isOpen = function () { var m = $('instructions-modal'); return m && !m.classList.contains('instr-modal-hidden'); };

  /* ---------- today, in one line ---------- */
  function now(d) {
    var n = function (l) { return d.regions.filter(function (r) { return r.level === l; }).length; }, a = n('alert'), w = n('warning');
    return a ? a + ' region' + (a === 1 ? '' : 's') + ' at Alert' + (w ? ', ' + w + ' at Warning' : '')
      : w ? 'No region at Alert, ' + w + ' at Warning' : 'No region at Alert or Warning';
  }
  function text() {
    var d = S.d, top = ['alert', 'warning', 'monitor'].filter(function (l) { return d.regions.some(function (r) { return r.level === l; }); })[0];
    $('instr-for').textContent = 'It checks ' + d.regions.length.toLocaleString('en-GB') + ' growing regions in ' + Object.keys(d.country_crops).length + ' countries for plant health, soil moisture, rain and heat, and follows the trade.';
    $('instr-now').innerHTML = (top ? FSWarnMap.icon(top, 16) : '') + '<span>' + esc(now(d)) + '</span>';
  }

  /* ---------- the crop and country picker ---------- */
  /* A country stands at its worst growing region's level, as on the map. */
  function countryLevels(d) {
    var L = {}; ((d && d.regions) || []).forEach(function (r) { if (RANK[r.level] && !(RANK[L[r.iso]] >= RANK[r.level])) L[r.iso] = r.level; });
    return L;
  }
  /* A crop's level is the one its own page shows. */
  function crops() {
    return COMMODITY_META.map(function (m) {
      var lv = null; try { var s = CmdPage.row(m.dataKey).sup; lv = s && RANK[s.worst] ? s.worst : null; } catch (e) {}
      return { id: m.dataKey, name: m.key === 'Corn' ? 'Maize' : m.key, also: m.key + ' ' + m.dataKey, level: lv };
    });
  }
  function countries() {
    var L = countryLevels(S.d);
    return COUNTRIES.map(function (c) { return { id: c.iso, name: c.name, also: c.iso, level: L[c.iso] || null, state: /^US-/.test(c.iso) }; });
  }
  /* Flagged first (worst level first), then A to Z. With a search: names that start with it before names that contain it.
     US states only show up in a search. */
  function pick(list, q) {
    q = plain(q);
    var az = function (a, b) { return a.name.localeCompare(b.name); };
    if (!q) return list.filter(function (x) { return !x.state; }).sort(function (a, b) { return (RANK[b.level] || 0) - (RANK[a.level] || 0) || az(a, b); });
    var at = function (x) { var n = plain(x.name); return n.indexOf(q) === 0 ? 0 : (' ' + n).indexOf(' ' + q) >= 0 ? 1 : n.indexOf(q) >= 0 ? 2 : plain(x.also).split(' ').some(function (w) { return w.indexOf(q) === 0; }) ? 3 : 9; };
    return list.filter(function (x) { return at(x) < 9; }).sort(function (a, b) { return at(a) - at(b) || az(a, b); });
  }
  function href(id) {
    var f = S.kind === 'crop' ? window.fsCropHref : window.fsCountryHref;
    return f ? f(id) : '#';
  }
  function list() {
    var q = $('instr-q').value, L = pick(S.kind === 'crop' ? crops() : countries(), q), h = '', was = null;
    L.forEach(function (x) {
      var g = q.trim() ? '' : x.level ? 'Flagged today' : 'All others';
      if (g && g !== was && (g === 'Flagged today' || was)) h += '<li class="instr-g">' + g + '</li>';
      was = g;
      h += '<li><a href="' + esc(href(x.id)) + '" data-id="' + esc(x.id) + '"><i>' + (x.level && window.FSWarnMap ? FSWarnMap.icon(x.level, 14) : '') + '</i><span>' + esc(x.name) + '</span>' + (x.level ? '<small>' + WORD[x.level] + '</small>' : '') + '</a></li>';
    });
    $('instr-list').innerHTML = h || '<li class="instr-g">Nothing found for "' + esc(q.trim()) + '". Check the spelling.</li>';
    $('instr-list').scrollTop = 0;
  }
  function view(kind) {
    var had = S.kind; S.kind = kind;
    $('instr-home').hidden = !!kind; $('instr-pick').hidden = !kind;
    $('instructions-modal').classList.toggle('is-pick', !!kind);
    if (!kind) { if (had) { var b = document.querySelector('#instr-home [data-pick="' + had + '"]'); if (b) b.focus({ preventScroll: true }); } return; }
    $('instr-pick-h').textContent = kind === 'crop' ? 'Which crop?' : 'Which country?';
    $('instr-q').value = ''; $('instr-q').placeholder = kind === 'crop' ? 'Search a crop' : 'Search a country';
    $('instr-q').setAttribute('aria-label', $('instr-q').placeholder);
    list();
    /* On a touch screen the keyboard would cover the list, so it only opens when the field is tapped. */
    (window.matchMedia && matchMedia('(pointer: coarse)').matches ? $('instr-pick-h') : $('instr-q')).focus({ preventScroll: true });
    if (kind === 'crop' && window.CmdPage) CmdPage.ensure().then(function () { if (S.kind === 'crop' && !$('instr-q').value) list(); }).catch(function (e) { console.warn('[landing]', e); });
  }
  function go(id) {
    var kind = S.kind; closeInstructions(true);
    if (kind === 'crop') fsGoCrop(id); else fsGoCountry(id);
  }
  function ready() { return typeof closeInstructions === 'function' && typeof showTab === 'function'; }
  var own = function (e) { return e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey; };   /* a new tab stays a new tab */
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('#instructions-modal [data-pick], #instructions-modal [data-go], #instructions-modal [data-id], #instr-back');
    if (!a || own(e) || !ready()) return;
    e.preventDefault();
    if (a.id === 'instr-back') return view(null);
    if (a.dataset.pick) return view(a.dataset.pick);
    if (a.dataset.id) return go(a.dataset.id);
    closeInstructions(true); showTab(a.dataset.go);
    try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (x) {}
  });
  document.addEventListener('input', function (e) { if (e.target.id === 'instr-q') list(); });
  document.addEventListener('keydown', function (e) {
    if (e.target.id !== 'instr-q' || e.key !== 'Enter') return;
    var a = $('instr-list').querySelector('[data-id]'); if (a && e.target.value.trim()) { e.preventDefault(); go(a.dataset.id); }
  });

  window._fillLanding = function (tries) {
    var t = tries || 0; if (!$('instr-now') || !isOpen()) return;
    if (!t && S.kind) view(null);   /* opened again from the logo: start at the questions */
    var failed = function (e) { console.warn('[landing]', e); $('instr-now').textContent = 'Today\'s crop levels did not load. Reload the page to try again.'; };
    if (!window.FSCrop || !window.FSWarnMap) return t < 60 ? void setTimeout(function () { window._fillLanding(t + 1); }, 250) : failed(new Error('a script did not load'));
    if (S.d) return text();
    FSCrop.load().then(function (d) {
      if (!d || !d.regions) throw new Error('no crop levels');
      S.d = d; text(); if (S.kind === 'country' && !$('instr-q').value) list();
    }).catch(failed);
  };
  window.FSLanding = { now: now, pick: pick, countryLevels: countryLevels };   // for tests/test_landing.cjs
  if (isOpen()) window._fillLanding();
})();
