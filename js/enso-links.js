/* FoodShield - El Niño entity links (2026-12-16, owner: "fully redesign ... all is linked").
   One helper links every country, crop and commodity named in the El Niño tab (headlines, bullets, tables, rails,
   map tooltips and popups) without touching the renderers: a MutationObserver re-reads what they write.
     country                  -> its Country & Flows report (fsCountryHref, a.fs-ent data-country: the site's click router)
     crop with a country in the same line, and a FoodShield fit for that pair (enso_outlook.json drill)
                              -> the Harvests lookup ?tab=elnino&sub=ensoharvest&h=ISO-crop, plus the crop's level now
                                 (FSCrop, js/fs-crop-signal.js; the word is drawn by CSS so the text of the line is unchanged)
     any other crop/commodity -> its Commodities page (fsCropHref, a.fs-ent data-crop)
   The first mention of each entity per line links; repeats in the same line stay plain. Text already inside a link,
   button, select, summary, label or SVG is never touched.
   window.EnsoLinks.html(str) does the same for an HTML string; window.EnsoLinks.run(root) re-runs on demand. */
(function () {
  'use strict';
  var ROOT_ID = 'tab-elnino';
  /* 2026-12-16 gate r4: map labels (marker pane) stay plain, popups and tooltips still link.
     provenance lines (plate source strings, logs, source lists) stay plain: they name publishers, not subjects. The
     crop-belt table's first cell is a region label ("Argentina & SE South America"), read whole by the gate. */
  var SKIP = 'a,button,select,option,label,input,textarea,summary,svg,script,style,code,time,[role="tab"],.viewswitch,.hit-crop,.hit-key,.enso-hvd-pick,.leaflet-control-container,' +
    '.enso-plate-sub,.enso-plate-date,.enso-log,.enso-source-fold,.pac-how-src,#enso-confirm tbody tr > :first-child,' +
    /* map callouts are measured and laid out by the map code; a link or chip added after layout widens them and pushes one off screen */
    '.leaflet-marker-pane';
  var LINE = 'li,p,tr,h1,h2,h3,h4,dd,dt,figcaption,caption,.leaflet-tooltip,.leaflet-popup-content';
  /* crop words: [regex source, drill crop key (enso_outlook.json), commodity dataKey (COMMODITY_META)] */
  var CROPS = [
    ['maize|corn', 'corn', 'maize'], ['wheat', 'wheat', 'wheat'], ['rice', 'rice', 'rice'],
    ['soybeans?|soy', 'soybeans', 'soybeans'], ['palm oil', 'palm_oil', 'palmoil'], ['sugarcane|sugar', 'sugarcane', 'sugar'],
    ['cocoa', 'cocoa', 'cocoa'], ['coffee', 'coffee', 'coffee'], ['tea', 'tea', 'tea'], ['sorghum', 'sorghum', 'sorghum'],
    ['barley', 'barley', 'barley'], ['groundnuts?', 'groundnuts', null], ['beans', null, 'pulses'],
    ['anchovy|anchovies|anchoveta|fishmeal', null, 'fish'], ['bananas?', null, 'bananas'], ['fertili[sz]ers?', null, 'fertilizer']
  ];
  var ALIAS = { "Côte d'Ivoire": 'CIV', 'Viet Nam': 'VNM', 'Democratic Republic of the Congo': 'COD' };
  var S = { rx: null, names: null, crops: [], pairs: null, fsc: false, obs: null, t: 0 };

  function rxq(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function anyCase(src) { return src.split('|').map(function (w) { return '[' + w[0] + w[0].toUpperCase() + ']' + w.slice(1); }).join('|'); }

  function build() {
    if (S.rx) return true;
    var C = window.COUNTRIES;
    if (!Array.isArray(C) || !C.length) return false;
    S.names = {};
    /* "Panama" on this tab is the canal (draft, slots, Gatún), not the country, so it stays plain */
    C.forEach(function (c) { if (c && /^[A-Z]{3}$/.test(c.iso) && c.name && c.name.length > 3 && c.name !== 'Panama') S.names[c.name] = c.iso; });
    Object.keys(ALIAS).forEach(function (k) { S.names[k] = ALIAS[k]; });
    var ctry = Object.keys(S.names).sort(function (a, b) { return b.length - a.length; }).map(rxq).join('|');
    var crop = CROPS.map(function (c) { return '(' + anyCase(c[0]) + ')'; }).join('|');
    /* group 1 = country; groups 2.. = crops */
    S.rx = new RegExp('(?<![\\p{L}\\p{N}])(?:(' + ctry + ')|' + crop + ')(?![\\p{L}\\p{N}])', 'gu');
    return true;
  }
  function pairs() { return S.pairs; }
  /* the fitted crop-country pairs (the Harvests lookup's own list); links wait for them so a pair never links as a plain crop */
  function loadPairs() {
    var O = typeof LIVE !== 'undefined' && LIVE && LIVE.enso_outlook;
    var p = O && Array.isArray(O.drill) ? Promise.resolve(O) : fetch('data/enso_outlook.json').then(function (r) { return r.json(); }).then(function (j) { return (j && j.data) || j; });
    return p.then(function (O) { S.pairs = {}; ((O && O.drill) || []).forEach(function (d) { S.pairs[d.iso + '-' + d.crop] = d; }); }, function () { S.pairs = {}; });
  }
  function countryHref(iso) { return typeof fsCountryHref === 'function' ? fsCountryHref(iso) : '?tab=country&country=' + encodeURIComponent(iso); }
  function cropHref(k) { return typeof fsCropHref === 'function' ? fsCropHref(k) : '?tab=commodities&commodity=' + encodeURIComponent(k); }
  function cname(iso) { var c = typeof byISO === 'function' && byISO(iso); return (c && c.name) || iso; }

  /* the level now for a fitted pair, from the shared palette; the word sits in data-word and is drawn by CSS.
     Only an observed Early sign, Warning or Alert gets a chip (design brief 2026-12-16: no "No flag" or "mod" badge soup;
     a level the El Niño model itself raised would only repeat the modelled figure beside it). */
  function chip(iso, crop) {
    if (!window.FSCrop || !FSCrop.country || !FSCrop.colour) return null;
    var k = crop === 'corn' ? 'maize' : crop, row = (FSCrop.country(iso) || []).filter(function (r) { return r.crop === k; })[0];
    if (!row || ['alert', 'warning', 'monitor', 'watch'].indexOf(row.level) < 0) return null;
    if (((/>(obs|mod|pub)</.exec(FSCrop.chip(row)) || [])[1] || '') !== 'obs') return null;
    var s = document.createElement('span');
    s.className = 'enso-lvchip is-' + row.level;
    s.setAttribute('data-word', FSCrop.word[row.level]);
    s.setAttribute('role', 'img');
    s.setAttribute('aria-label', FSCrop.word[row.level] + ' now: ' + FSCrop.line(row));
    s.title = FSCrop.line(row);
    return s;
  }

  function NOCHIP(el) { return !!(el && el.closest && el.closest('h1,h2,h3,h4,.enso-plate-h,#enso-status-home,.enso-trace,.leaflet-tooltip,.enso-story-h,.enso-kpi,.enso-story-lead,.rv-table,.enso-flags-t,#enso-fields,#enso-view-nav')); }
  function lineOf(node) { var p = node.parentElement; return (p && p.closest(LINE)) || p; }
  function countriesIn(line) {
    var out = [], t = line.textContent, m; S.rx.lastIndex = 0;
    while ((m = S.rx.exec(t))) if (m[1]) out.push(S.names[m[1]]);
    return out;
  }
  function entity(m, isos) {
    if (m[1]) { var iso = S.names[m[1]]; return { key: 'c:' + iso, href: countryHref(iso), cls: 'fs-ent', data: ['data-country', iso], title: 'Open the ' + cname(iso) + ' report (Country & Flows)' }; }
    for (var i = 0; i < CROPS.length; i++) if (m[i + 2]) {
      var c = CROPS[i], P = pairs(), hit = c[1] && P && isos.filter(function (x) { return P[x + '-' + c[1]]; })[0];
      if (hit) return { key: 'h:' + hit + '-' + c[1], href: '?tab=elnino&sub=ensoharvest&h=' + encodeURIComponent(hit + '-' + c[1]), cls: 'enso-xl', data: ['data-hit-open', hit + '-' + c[1]],
        title: 'Open ' + cname(hit) + ' ' + m[0].toLowerCase() + ' in the Harvests lookup', pair: [hit, c[1]] };
      if (c[2]) return { key: 'k:' + c[2], href: cropHref(c[2]), cls: 'fs-ent', data: ['data-crop', c[2]], title: 'Open ' + m[0].toLowerCase() + ' on the Commodities tab' };
      return null;
    }
    return null;
  }

  function linkNode(tn, done) {
    var line = lineOf(tn); if (!line) return;
    var isos = done.get(line); if (!isos) { isos = countriesIn(line); done.set(line, isos); }
    var txt = tn.nodeValue, m, last = 0, frag = null; S.rx.lastIndex = 0;
    while ((m = S.rx.exec(txt))) {
      var e = entity(m, isos);
      if (!e || line.querySelector('[data-ent="' + e.key + '"]')) continue;
      frag = frag || document.createDocumentFragment();
      if (m.index > last) frag.appendChild(document.createTextNode(txt.slice(last, m.index)));
      var a = document.createElement('a');
      a.className = e.cls; a.href = e.href; a.title = e.title; a.setAttribute(e.data[0], e.data[1]); a.setAttribute('data-ent', e.key);
      a.textContent = m[0]; frag.appendChild(a);
      /* the chip goes in once the fragment is in place, so the duplicate check above sees this anchor */
      if (e.pair && !NOCHIP(line)) { var ch = chip(e.pair[0], e.pair[1]); if (ch) frag.appendChild(ch); }
      last = m.index + m[0].length;
      tn.parentNode.insertBefore(frag, tn); frag = null;
      tn.nodeValue = txt.slice(last); txt = tn.nodeValue; last = 0; S.rx.lastIndex = 0;
    }
  }
  function run(root) {
    root = root || document.getElementById(ROOT_ID);
    if (!root || !build()) return;
    var start = root.nodeType === 3 ? root.parentNode : root; if (!start) return;
    var list = [], w = document.createTreeWalker(start, NodeFilter.SHOW_TEXT, { acceptNode: function (n) {
      var v = n.nodeValue; if (!v || v.length < 3) return NodeFilter.FILTER_REJECT;
      S.rx.lastIndex = 0; if (!S.rx.test(v)) return NodeFilter.FILTER_REJECT;
      var p = n.parentElement; return !p || p.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT; } });
    while (w.nextNode()) list.push(w.currentNode);
    var done = new Map(); list.forEach(function (n) { if (n.parentNode) linkNode(n, done); });
    if (S.obs) S.obs.takeRecords();
  }
  function html(str) { var t = document.createElement('div'); t.innerHTML = str; run(t); return t.innerHTML; }

  var pend = [];
  function flush() { S.t = 0; var r = pend; pend = []; r.forEach(function (n) { if (n.isConnected) run(n); }); }
  function start() {
    var root = document.getElementById(ROOT_ID); if (!root) return;
    run(root);
    S.obs = new MutationObserver(function (recs) {
      recs.forEach(function (r) { r.addedNodes.forEach(function (n) { if (n.nodeType === 1 || n.nodeType === 3) pend.push(n); }); });
      if (pend.length && !S.t) S.t = setTimeout(flush, 120);
    });
    S.obs.observe(root, { childList: true, subtree: true });
    if (window.FSCrop && FSCrop.load && !S.fsc) { S.fsc = true; FSCrop.load().then(function () { relink(root); }, function () {}); }
  }
  /* once crop signals arrive, add chips to pair links that were made before them */
  function relink(root) {
    root.querySelectorAll('a.enso-xl[data-hit-open]').forEach(function (a) {
      if ((a.nextElementSibling && a.nextElementSibling.classList.contains('enso-lvchip')) || NOCHIP(a)) return;
      var k = a.getAttribute('data-hit-open').split('-'), ch = chip(k[0], k.slice(1).join('-')); if (ch) a.after(ch);
    });
    if (S.obs) S.obs.takeRecords();
  }
  /* a pair link opens the lookup in place; modified clicks keep the real href */
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a.enso-xl[data-hit-open]') : null;
    if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || typeof window.ensoHarvestOpen !== 'function') return;
    e.preventDefault(); e.stopPropagation();
    window.ensoHarvestOpen(a.getAttribute('data-hit-open'));
  }, true);

  window.EnsoLinks = { run: run, html: html };
  function boot() { loadPairs().then(start); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
