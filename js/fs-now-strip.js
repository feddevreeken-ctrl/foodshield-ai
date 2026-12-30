/* FoodShield "Now" strip above the home map (#fs-now) and the Rankings validation line (#rk-validation).
   2026-12-21. Every number is read from data/*.json at runtime and carries its as-of date in the link title.
   A chip whose data is missing stays hidden; nothing is estimated.
   Answer (2026-12-21 round 8b instrument bar): data/crop_signals.json regions[], with the crop count from fsFlaggedHarvests()
     in index.html (same as the welcome modal); "Most stressed now" = the three countries with the worst growing regions.
   "Also moving" chips:
     1. export measures in force: data/trade_restrictions.json (data[]; as of _meta.reviewed_at), filtered by
        FSRules.restrictionInForce (js/fs-rules.js). One measure is named, several are counted.
     2. chokepoint with the largest fall: data/portwatch.json (data[id].vs_usual.total_pct, transits_per_day.total,
        baseline_transits_per_day.total, latest_date, window_days). The baseline is the same calendar window a year earlier.
   Rankings line: data/fdrs_validation.json (tiers.structural.tests.auc_crisis_vs_noncrisis, _meta.generated_at).
   No new fetch hosts: same-origin /data/ only. */
(function () {
  'use strict';
  var DAY = 864e5;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function getJSON(name) {
    return fetch('/data/' + name + '.json').then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }
  function fmtDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    if (!m) return '';
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
  function warn(name, err) { try { console.warn('[FoodShield] now-strip', name, err); } catch (e) {} }
  function plural(n, one, many) { return n === 1 ? one : many; }

  /* The URL the app itself uses for a tab (clean path, or ?tab= on file:/preview hosts). */
  function hrefFor(tab) {
    try {
      if (typeof cleanPaths === 'function' && typeof buildPath === 'function' && cleanPaths()) return buildPath({ tab: tab }).path;
    } catch (e) {}
    return '?tab=' + encodeURIComponent(tab);
  }
  function goTab(tab) {
    var host = (typeof TAB_HOST !== 'undefined' && TAB_HOST[tab]) || tab;
    if (typeof showTab === 'function') showTab(tab, document.querySelector('.subnav-btn[data-tab="' + host + '"]'));
    try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) {}
  }
  function tabLink(tab, cls, title) {
    var a = el('a', cls);
    a.href = hrefFor(tab);
    if (title) a.title = title;
    a.addEventListener('click', function (e) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      goTab(tab);
    });
    return a;
  }
  /* "<n>" in Geist Mono inside running text. parts: strings, or {n: '12'} for a number. */
  function fill(a, parts) {
    parts.forEach(function (p) { a.appendChild(typeof p === 'string' ? document.createTextNode(p) : el('span', 'fsn-num', p.n)); });
  }

  function showGroup(slot) { var g = slot && slot.closest && slot.closest('.fsn-grp'); if (g) g.hidden = false; }

  /* ---------- answer (2026-12-21 round 8b: "this top bar needs to be better") ----------
     The bar is an instrument row: the answer (big count, level counts, as-of date), "Most stressed now" (the three countries with
     the worst growing regions), "Also moving" (the events) and the selects. 2026-12-25: plain text, no boxed
     chips; the crop count stays in the link's title, so the bar counts one thing, growing regions.
     Counts are crop_signals regions[] (the boxes the map draws); the crop count comes from fsFlaggedHarvests(). */
  var ORD = { alert: 4, warning: 3, monitor: 2, watch: 1 };
  var WORD = { alert: 'Alert', warning: 'Warning', monitor: 'Raised risk', watch: 'Early sign' };
  var cropWord = function (r) { return String(r.crop_label || r.crop || '').replace(/_/g, ' ').replace(/^corn$/, 'maize'); };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  /* "East Java" from "East Java"; "Johor" from "Johor, Peninsular Malaysia"; no bracketed method text. */
  var shortPlace = function (r) { return String(r.place || r.area || '').replace(/\s*\(.*\)\s*$/, '').split(/,\s*/)[0]; };
  /* The ONE ranking of flagged growing regions (crop_signals regions[] rows), shared by this answer line, the right rail
     (js/fs-sat-rail.js) and the All signals map labels (js/fs-sat-dots.js): highest level, then the larger part of world exports that grows there, then the most signal families
     agreeing (vegetation, rain, heat, soil), then the most observed signals, then the larger share of the national crop. */
  function rankFlagged(a, b) {
    var sa = a.score || {}, sb = b.score || {}, E = window.FSEffect;
    return (E && E.hasChance && E.hasChance() ? E.byRisk(a, b) : 0) || (ORD[b.level] || 0) - (ORD[a.level] || 0) || ((+b.exports_pct || 0) - (+a.exports_pct || 0)) || ((sb.families || []).length - (sa.families || []).length) ||
      ((+sb.observed || 0) - (+sa.observed || 0)) || ((+b.share_of_national || 0) - (+a.share_of_national || 0)) || String(a.id).localeCompare(String(b.id));
  }
  window.fsRankFlagged = rankFlagged;
  /* "Most stressed now" (2026-12-26). The group used to list only crops with 1% or more of world exports at Warning or Alert and hid
     itself without one: on 25 Dec 2026 seven regions stood at Alert and the bar showed "Also moving" alone. It now names the three
     countries with the worst growing regions, is always first, and says so when nothing is flagged. */
  function note(slot, text) {
    if (!slot) return;
    var bar = document.getElementById('fs-now'); if (bar) bar.classList.add('is-open');   /* no answer line to fold under */
    slot.textContent = ''; slot.appendChild(el('span', 'fsn-gl', 'Most stressed now')); slot.appendChild(el('span', 'fsn-c fsn-note', text));
  }
  /* Level first, then the tested chance of a poor harvest, then how many of its regions stand at that level. Shared with the test. */
  function worstCountries(hit, n) {
    var by = {}; hit.forEach(function (r) { (by[r.iso] = by[r.iso] || []).push(r); });
    var pc = function (r) { return r.chance && r.chance.tested && r.chance.pct != null ? r.chance.pct : -1; };
    return Object.keys(by).map(function (iso) {
      var L = by[iso].sort(function (a, b) { return ORD[b.level] - ORD[a.level] || pc(b) - pc(a) || (+b.share_of_national || 0) - (+a.share_of_national || 0); }), lv = L[0].level, at = L.filter(function (r) { return r.level === lv; }), crops = [];
      at.forEach(function (r) { if (crops.indexOf(cropWord(r)) < 0) crops.push(cropWord(r)); });
      return { iso: iso, country: L[0].country || iso, level: lv, n: at.length, pct: pc(L[0]), crops: crops, top: L[0] };
    }).sort(function (a, b) { return ORD[b.level] - ORD[a.level] || b.pct - a.pct || b.n - a.n || a.country.localeCompare(b.country); }).slice(0, n || 3);
  }
  window.fsWorstCountries = worstCountries;
  function stressed(slot, hit, asOf) {
    var W = worstCountries(hit, 3);
    if (!W.length) return note(slot, 'No growing region is flagged.');
    slot.textContent = ''; slot.appendChild(el('span', 'fsn-gl', 'Most stressed now'));
    W.forEach(function (o) {
      var q = 'iso:' + o.iso, w = el('a', 'fsn-c fsn-worst'), crops = o.crops.slice(0, 2).join(', ') + (o.crops.length > 2 ? ' +' + (o.crops.length - 2) : '');
      w.href = window.FSSatReport && FSSatReport.href ? FSSatReport.href(q) : '?tab=map&sat_q=' + encodeURIComponent(q);
      w.title = o.country + ': ' + o.n + ' growing ' + plural(o.n, 'region', 'regions') + ' at ' + WORD[o.level] + ' (' + o.crops.join(', ') + '), as of ' + asOf + '. Open the country report on the map.';
      var dot = el('i', 'fsn-dot is-' + o.level); dot.setAttribute('aria-hidden', 'true');
      if (window.FSWarnMap && FSWarnMap.icon) dot.innerHTML = FSWarnMap.icon(o.level, 13);   /* the map's own mark */
      w.appendChild(dot);
      w.appendChild(document.createTextNode(o.country + ' '));
      w.appendChild(el('span', 'fsn-cty', crops));
      w.setAttribute('aria-label', o.country + ', ' + crops + ': ' + WORD[o.level]);
      w.addEventListener('click', function (e) {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !window.FSSatReport || !FSSatReport.go) return;
        e.preventDefault(); FSSatReport.go(q);
      });
      slot.appendChild(w);
    });
  }
  function answerLine(line, worstSlot) {
    var tries = 0;
    (function go() {
      if (!window.FSCrop || typeof FSCrop.load !== 'function' || typeof fsFlaggedHarvests !== 'function') {
        if (++tries < 80) setTimeout(go, 250);  /* up to about 20 s for FSCrop to arrive */
        else { warn('answer', 'FSCrop or fsFlaggedHarvests never loaded'); note(worstSlot, 'The crop levels did not load.'); }
        return;
      }
      FSCrop.load().then(function (d) {
        var R = (d && d.regions) || [], f = fsFlaggedHarvests(d);
        if (R.length && !f) { note(worstSlot, 'No growing region is flagged.'); return; }
        if (!R.length) { warn('answer', 'no regions in crop_signals'); note(worstSlot, 'The crop levels did not load.'); return; }
        var hit = R.filter(function (r) { return r && ORD[r.level]; }), n = { alert: 0, warning: 0, monitor: 0, watch: 0 };
        hit.forEach(function (r) { n[r.level]++; });
        var firm = n.alert + n.warning + n.monitor;   /* Early sign is an early reading: shown beside the count, not in it */
        line.textContent = '';
        var top = el('div', 'fsn-top');
        var a = tabLink('warning', 'fsn-big', firm + ' of ' + R.length + ' growing regions under stress (Raised risk or higher), ' + n.watch + ' more at Early sign. All levels: ' + f.n + ' ' + plural(f.n, 'crop', 'crops') + ' (one crop in one country) in ' +
          f.countries + ' ' + plural(f.countries, 'country', 'countries') + '. As of ' + f.asOf + '. Source: FoodShield crop signals (data/crop_signals.json). Open Early warning.');
        a.appendChild(el('span', 'fsn-n', String(firm)));
        a.appendChild(document.createTextNode(' growing ' + plural(firm, 'region', 'regions') + ' under stress'));
        top.appendChild(a);
        var tags = el('span', 'fsn-tags');
        if (window.FSWarnMap && FSWarnMap.levels) tags.innerHTML = FSWarnMap.levels(n);   /* counts and fixed words only */
        top.appendChild(el('span', 'fsn-of', 'of ' + R.length.toLocaleString('en-GB')));
        line.appendChild(top);
        document.getElementById('fs-now').classList.remove('is-open');
        /* Phone: only this line shows; the levels, the worst countries, the events and the two pickers fold out under it. */
        var bar = document.getElementById('fs-now'), more = el('button', 'fsn-more'); more.type = 'button';
        more.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3.5 6 8 10.5 12.5 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        more.setAttribute('aria-label', 'More about today'); more.setAttribute('aria-expanded', 'false'); more.setAttribute('aria-controls', 'fs-now');
        more.addEventListener('click', function () { more.setAttribute('aria-expanded', String(bar.classList.toggle('is-open'))); });
        top.appendChild(more);
        var sub = el('div', 'fsn-sub'); sub.appendChild(tags);
        var on = el('span', 'fsn-asof'); on.appendChild(el('span', 'fsn-pre', 'as of ')); on.appendChild(document.createTextNode(f.asOf)); sub.appendChild(on);
        line.appendChild(sub);
        line.hidden = false;
        if (worstSlot) stressed(worstSlot, hit, f.asOf);
      }).catch(function (e) { warn('answer', e); note(worstSlot, 'The crop levels did not load.'); });
    })();
  }

  /* Small drawn icons for the event chips (one stroke, currentColor). */
  var ICON = {
    measure: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M3.5 2.5h6l3 3v8h-9z M9.5 2.5v3h3 M5.5 8.5h5 M5.5 11h3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
    ship: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M2 10h12l-1.8 3.5H3.8z M4 10V7h8v3 M7 7V4.5h3V7" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>'
  };
  function evChip(a, icon, text, when) {
    a.className = 'fsn-c fsn-ev';
    var i = el('span', 'fsn-ico'); i.innerHTML = ICON[icon]; a.appendChild(i);
    var t = el('span', 'fsn-evt'); fill(t, text); a.appendChild(t);
    if (when) { a.appendChild(document.createTextNode(' ')); a.appendChild(el('span', 'fsn-when', when)); }
    return a;
  }
  /* "Mon D" without the year when it is this year; the full human date otherwise. */
  function shortDate(iso) {
    var s = fmtDate(iso); if (!s) return '';
    var y = String(new Date().getUTCFullYear());
    return s.slice(-4) === y ? s.slice(0, -5) : s;
  }

  /* In-force test and the measure's name come from FSRules (js/fs-rules.js), the one rule the El Nino "Export decisions"
     plate and the commodity briefs also use. One measure is named with the date it took effect; several are counted. */
  function chipRestrictions(slot) {
    getJSON('trade_restrictions').then(function (j) {
      var list = j && (j.data || j);
      if (!Array.isArray(list)) { warn('restrictions', 'trade_restrictions has no list'); return; }
      if (!window.FSRules || typeof FSRules.restrictionInForce !== 'function') { warn('restrictions', 'FSRules missing'); return; }
      var now = Date.now(), inForce = list.filter(function (r) { return FSRules.restrictionInForce(r, now); });
      var n = inForce.length;
      var asOf = fmtDate(j._meta && (j._meta.reviewed_at || j._meta.generated_at));
      if (!asOf) { warn('restrictions', 'no reviewed_at date'); return; }
      var title = 'Export bans, quotas and permits on food, each with a cited source, in force today. List last reviewed ' + asOf + '. Source: FoodShield trade restrictions (data/trade_restrictions.json).';
      var a = tabLink('disturbances', '', title);
      if (n === 1) {
        var m = inForce[0], ns = m.next_step || {};
        a.title = (m.country || m.iso) + ', ' + String(m.commodity || '').toLowerCase() + ': ' + String(m.measure || 'export measure') + ', in force since ' + (fmtDate(m.effective_date) || 'n/a') + '. ' +
          (ns.text && ns.date ? 'Next, from ' + fmtDate(ns.date) + ': ' + ns.text + '. ' : '') + 'Source: ' + (m.source_name || 'cited in data/trade_restrictions.json') + '. List reviewed ' + asOf + '.';
        evChip(a, 'measure', [(m.country || m.iso) + ' ' + String(m.commodity || '').toLowerCase() + ' ' + String(m.measure || 'export measure').replace(/\s*\(.*\)\s*$/, '').toLowerCase()],
          m.effective_date ? 'since ' + shortDate(m.effective_date) : '');
      } else {
        evChip(a, 'measure', [{ n: String(n) }, ' export ' + plural(n, 'measure', 'measures') + ' in force'], 'reviewed ' + shortDate(j._meta.reviewed_at || j._meta.generated_at));
      }
      slot.appendChild(a);
      showGroup(slot);
    }).catch(function (e) { warn('restrictions', e); });
  }

  /* Food-trade chokepoints, as keyed in data/portwatch.json. data/chokepoints.json has the same ids except that it keys
     the Turkish Straits as turkish_straits (portwatch: bosporus), lacks cape_of_good_hope, and adds black_sea_ports
     (no PortWatch row), so the set is kept here as a constant rather than derived. */
  var FOOD_CHOKEPOINTS = ['suez', 'panama', 'bosporus', 'bab_el_mandeb', 'malacca', 'hormuz', 'gibraltar', 'cape_of_good_hope', 'dover'];
  function chipChokepoint(slot) {
    getJSON('portwatch').then(function (j) {
      var rows = j && (j.data || j), worst = null;
      if (!rows || typeof rows !== 'object') { warn('chokepoint', 'portwatch has no rows'); return; }
      Object.keys(rows).forEach(function (k) {
        if (FOOD_CHOKEPOINTS.indexOf(k) < 0) return;
        var r = rows[k], y = r && r.vs_usual && (r.usual_transits_per_day || {}).dry_bulk >= 3 ? r.vs_usual.dry_bulk_pct : null;
        if (!r || r.low_volume || typeof y !== 'number' || !isFinite(y) || !r.name) return;
        if (!worst || y < worst.y) worst = { r: r, y: y };
      });
      /* PortWatch's own threshold for "disrupted" is a fall of 10% or more; smaller moves are not shown. */
      if (!worst || worst.y > -10) return;
      var r = worst.r, asOf = fmtDate(r.latest_date);
      if (!asOf) { warn('chokepoint', 'no latest_date'); return; }
      var now = r.transits_per_day && r.transits_per_day.dry_bulk, base = r.usual_transits_per_day && r.usual_transits_per_day.dry_bulk;
      var title = 'Largest fall among the food-trade chokepoints: ' + r.name + ', mean ' + (typeof now === 'number' ? now.toFixed(1) : 'n/a') +
        ' transits a day (dry-bulk ships, which carry grain and also ore, coal and fertilizer) over the ' + (r.window_days || 28) + ' days to ' + asOf + ', against ' + (typeof base === 'number' ? base.toFixed(1) : 'n/a') +
        ' in the same weeks of 2019-2023. As of ' + asOf + '. Source: IMF PortWatch (data/portwatch.json).';
      var nm = r.name.replace(/^Strait of /, ''), pct = String(Math.round(worst.y)) + '%';
      slot.appendChild(evChip(tabLink('disturbances', '', title), 'ship', [nm + ', dry-bulk ships ', { n: pct }, ' on usual'], shortDate(r.latest_date)));
      showGroup(slot);
    }).catch(function (e) { warn('chokepoint', e); });
  }

  /* ---------- selects ---------- */
  function placeholder(sel, text) {
    if (!sel) return;
    sel.innerHTML = '';
    var o = document.createElement('option');
    o.value = ''; o.textContent = text;
    sel.appendChild(o);
  }
  function countrySelect(sel) {
    var tries = 0;
    if (!sel) { warn('country select', 'element #fsn-country missing'); return; }
    (function go() {
      var src = document.getElementById('country-sel');
      if (!src || !src.options.length) {
        if (++tries < 60) setTimeout(go, 400);
        else warn('country select', '#country-sel never filled');
        return;
      }
      /* Same list the Country & Flows picker uses (countries A-Z, then the US states group); copied again if that list is rebuilt. */
      var fill = function () {
        placeholder(sel, 'Country report');
        Array.prototype.forEach.call(src.children, function (n) { sel.appendChild(n.cloneNode(true)); });
        sel.value = '';
      };
      fill();
      try { new MutationObserver(function () { if (src.options.length) fill(); }).observe(src, { childList: true }); } catch (e) { warn('country select', e); }
      sel.hidden = false;
      sel.addEventListener('change', function () {
        var iso = sel.value;
        sel.value = '';
        if (!iso) return;
        if (typeof fsGoCountry === 'function') fsGoCountry(iso);
        else if (typeof fsCountryHref === 'function') location.href = fsCountryHref(iso);
      });
    })();
  }
  function commoditySelect(sel) {
    var tries = 0;
    if (!sel) { warn('commodity select', 'element #fsn-commodity missing'); return; }
    (function go() {
      if (typeof COMMODITY_META === 'undefined' || !COMMODITY_META.length) {
        if (++tries < 60) setTimeout(go, 400);
        else warn('commodity select', 'COMMODITY_META never loaded');
        return;
      }
      placeholder(sel, 'Commodity');
      COMMODITY_META.forEach(function (m) {
        var o = document.createElement('option');
        o.value = m.dataKey; o.textContent = m.key === 'Corn' ? 'Maize' : m.key;  /* the site's display name, as on the Commodities tab */
        sel.appendChild(o);
      });
      sel.value = '';
      sel.hidden = false;
      sel.addEventListener('change', function () {
        var key = sel.value;
        sel.value = '';
        if (!key) return;
        if (typeof fsGoCrop === 'function') {
          fsGoCrop(key);
          try { if (typeof updateURL === 'function') updateURL({ tab: 'commodities', commodity: key, country: null }); } catch (e) {}
        } else if (typeof fsCropHref === 'function') location.href = fsCropHref(key);
      });
    })();
  }

  /* ---------- Rankings validation line ---------- */
  function rankingsLine() {
    var box = document.getElementById('rk-validation');
    if (!box) return;
    getJSON('fdrs_validation').then(function (j) {
      var d = j && j.data, t = d && ((d.tiers && d.tiers.structural && d.tiers.structural.tests) || d.tests);
      var ac = t && t.auc_crisis_vs_noncrisis, asOf = fmtDate(j._meta && j._meta.generated_at);
      if (!ac || typeof ac.auc !== 'number' || !asOf) { warn('rankings line', 'no AUC or date in fdrs_validation'); return; }
      var against = 'the IPC/CH and FEWS NET crisis classifications' + (ac.n_crisis && ac.n_total ? ' (' + ac.n_crisis + ' of ' + ac.n_total + ' countries in crisis)' : '');
      box.textContent = '';
      box.appendChild(document.createTextNode('How well it matches real crises: given one country in crisis and one that is not, the score without current events ranks the one in crisis higher ' + Math.round(ac.auc * 100) + '% of the time (ROC-AUC '));
      box.appendChild(el('span', 'fsn-num', ac.auc.toFixed(2)));
      box.appendChild(document.createTextNode('). Checked against ' + against + ' on ' + asOf + '. This compares today with today; it does not test whether the score predicts a crisis. '));
      var a = tabLink('methodology', 'rk-val-link', 'Methodology: how the score is built and how it is checked');
      a.textContent = 'Methodology';
      box.appendChild(a);
      box.hidden = false;
    }).catch(function (e) { warn('rankings line', e); });
  }

  /* Phone: both search boxes say just "Search" (the topbar one is #search-box, the map one is #sat-q). */
  function phonePlaceholders() {
    var ph = window.matchMedia && window.matchMedia('(max-width:600px)').matches;
    [['search-box', 'Search country\u2026'], ['sat-q', 'Find a region, country or crop']].forEach(function (p) {
      var i = document.getElementById(p[0]); if (i) i.placeholder = !ph ? p[1] : p[0] === 'search-box' ? 'Search' : 'Region, country or crop';
    });
  }
  function init() {
    phonePlaceholders(); window.addEventListener('resize', phonePlaceholders); setTimeout(phonePlaceholders, 1500);
    var strip = document.getElementById('fs-now');
    if (strip) {
      var chips = document.getElementById('fsn-chips'), line = document.getElementById('fsn-line');
      var worst = null, also = null;
      if (chips) {
        /* Two groups: "Most stressed now", always there and always first, then "Also moving", hidden until it has a chip (one slot per
           chip, so the order stays fixed whichever file answers first). */
        chips.textContent = '';
        worst = el('div', 'fsn-grp fsn-grp-w'); note(worst, 'Loading crop levels'); chips.appendChild(worst);
        var g = el('div', 'fsn-grp fsn-grp-e'); g.hidden = true; g.appendChild(el('span', 'fsn-gl', 'Also moving')); chips.appendChild(g);
        also = [0, 1].map(function () { var s = el('span'); s.style.display = 'contents'; g.appendChild(s); return s; });
      }
      if (line) answerLine(line, worst);
      countrySelect(document.getElementById('fsn-country'));
      commoditySelect(document.getElementById('fsn-commodity'));
      if (also) { chipRestrictions(also[0]); chipChokepoint(also[1]); }
    }
    rankingsLine();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
