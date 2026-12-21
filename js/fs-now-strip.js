/* FoodShield "Now" strip above the home map (#fs-now) and the Rankings validation line (#rk-validation).
   2026-12-21. Every number is read from data/*.json at runtime and carries its as-of date in the link title.
   A chip whose data is missing stays hidden; nothing is estimated.
   Answer line (2026-12-21 court map spec, replaces the slogan and the flagged-crops chip): data/crop_signals.json regions[],
     with the crop count from fsFlaggedHarvests() in index.html (same as the welcome modal).
   Chips:
     1. export measures in force: data/trade_restrictions.json (data[]; as of _meta.reviewed_at), filtered by
        FSRules.restrictionInForce (js/fs-rules.js). One measure is named, several are counted.
     2. chokepoint with the largest fall: data/portwatch.json (data[id].yoy.total_pct, transits_per_day.total,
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

  /* ---------- answer line (2026-12-21 court map spec) ----------
     "97 of 641 growing regions flagged: 53 Warning, 44 Watch. Worst: Indonesia rice, ... As of 21 Dec 2026."
     Counts are crop_signals regions[] (the boxes the map draws); the crop count comes from fsFlaggedHarvests() and sits in the
     link title. Worst = the first 3 by rankFlagged(), the order the right rail lists. Each name opens its region view. */
  var ORD = { alert: 3, warning: 2, watch: 1 };
  var WORD = { alert: 'Alert', warning: 'Warning', watch: 'Watch' };
  var cropWord = function (r) { return String(r.crop_label || r.crop || '').replace(/_/g, ' ').replace(/^corn$/, 'maize'); };
  /* The ONE ranking of flagged growing regions (crop_signals regions[] rows), shared by this answer line, the right rail
     (js/fs-sat-rail.js) and the All signals map labels (js/fs-sat-dots.js): highest level, then the most signal families
     agreeing (vegetation, rain, heat, soil), then the most observed signals, then the larger share of the national crop. */
  function rankFlagged(a, b) {
    var sa = a.score || {}, sb = b.score || {};
    return (ORD[b.level] || 0) - (ORD[a.level] || 0) || ((sb.families || []).length - (sa.families || []).length) ||
      ((+sb.observed || 0) - (+sa.observed || 0)) || ((+b.share_of_national || 0) - (+a.share_of_national || 0)) || String(a.id).localeCompare(String(b.id));
  }
  window.fsRankFlagged = rankFlagged;
  function answerLine(line) {
    var tries = 0;
    (function go() {
      if (!window.FSCrop || typeof FSCrop.load !== 'function' || typeof fsFlaggedHarvests !== 'function') {
        if (++tries < 80) setTimeout(go, 250);  /* up to about 20 s for FSCrop to arrive */
        else warn('answer', 'FSCrop or fsFlaggedHarvests never loaded');
        return;
      }
      FSCrop.load().then(function (d) {
        var R = (d && d.regions) || [], f = fsFlaggedHarvests(d);
        if (!R.length || !f) { warn('answer', 'no regions or no as-of date in crop_signals'); return; }
        var hit = R.filter(function (r) { return r && ORD[r.level]; }), n = { alert: 0, warning: 0, watch: 0 };
        hit.forEach(function (r) { n[r.level]++; });
        var worst = hit.slice().sort(rankFlagged).slice(0, 3);   /* the rail's top 3, in its order */
        line.textContent = '';
        var a = tabLink('warning', 'fsn-link', f.n + ' ' + plural(f.n, 'crop', 'crops') + ' (one crop in one country) flagged in ' + f.countries + ' ' + plural(f.countries, 'country', 'countries') +
          ', across ' + hit.length + ' growing regions. As of ' + f.asOf + '. Source: FoodShield crop signals (data/crop_signals.json). Open Early warning.');
        fill(a, [{ n: String(hit.length) }, ' of ', { n: String(R.length) }, ' growing regions flagged']);
        line.appendChild(a);
        line.appendChild(document.createTextNode(': ' + ['alert', 'warning', 'watch'].filter(function (k) { return n[k]; }).map(function (k) { return n[k] + ' ' + WORD[k]; }).join(', ') + '.'));
        if (worst.length) {
          line.appendChild(document.createTextNode(' Worst: '));
          worst.forEach(function (r, i) {
            var item = el('span', 'fsn-w fsn-w' + (i + 1)), w = el('a', 'fsn-link fsn-worst', (r.country || r.iso) + ' ' + cropWord(r));
            w.href = window.FSSatReport && FSSatReport.href ? FSSatReport.href(r.id) : '?tab=map&region=' + encodeURIComponent(r.id);
            w.title = WORD[r.level] + ': ' + cropWord(r) + ' in ' + (r.place || r.area) + ', ' + (r.country || r.iso) + '. ' + (r.reason || '') + ' Open the region on the map.';
            w.addEventListener('click', function (e) {
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !window.FSSatReport || !FSSatReport.go) return;
              e.preventDefault(); FSSatReport.go(r.id);
            });
            if (i) item.appendChild(document.createTextNode(', '));
            item.appendChild(w); line.appendChild(item);
          });
          line.appendChild(document.createTextNode('.'));
        }
        line.appendChild(el('span', 'fsn-asof', ' As of ' + f.asOf + '.'));
        line.hidden = false;
      }).catch(function (e) { warn('answer', e); });
    })();
  }

  /* In-force test and the measure's name come from FSRules (js/fs-rules.js), the one rule the El Nino "Export decisions"
     plate and the commodity briefs also use. One measure is named ("Indonesia: palm oil export permits"); several are counted. */
  function chipRestrictions(slot) {
    getJSON('trade_restrictions').then(function (j) {
      var list = j && (j.data || j);
      if (!Array.isArray(list)) { warn('restrictions', 'trade_restrictions has no list'); return; }
      if (!window.FSRules || typeof FSRules.restrictionInForce !== 'function') { warn('restrictions', 'FSRules missing'); return; }
      var now = Date.now(), inForce = list.filter(function (r) { return FSRules.restrictionInForce(r, now); });
      var n = inForce.length;
      var asOf = fmtDate(j._meta && (j._meta.reviewed_at || j._meta.generated_at));
      if (!asOf) { warn('restrictions', 'no reviewed_at date'); return; }
      var a = tabLink('disturbances', 'fsn-link', 'Export bans, quotas and permits on food, each with a cited source, in force today. List last reviewed ' + asOf + '. Source: FoodShield trade restrictions (data/trade_restrictions.json).');
      if (n === 1) {
        var m = inForce[0];
        a.appendChild(document.createTextNode((m.country || m.iso) + ': ' + String(m.commodity || '').toLowerCase() + ' ' + String(m.measure || 'export measure').replace(/\s*\(.*\)\s*$/, '').toLowerCase()));
      } else {
        fill(a, [{ n: String(n) }, ' export ' + plural(n, 'measure', 'measures') + ' in force']);
      }
      slot.appendChild(a);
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
        var r = rows[k], y = r && r.yoy && r.yoy.total_pct;
        if (!r || r.low_volume || typeof y !== 'number' || !isFinite(y) || !r.name) return;
        if (!worst || y < worst.y) worst = { r: r, y: y };
      });
      /* PortWatch's own threshold for "disrupted" is a fall of 10% or more; smaller moves are not shown. */
      if (!worst || worst.y > -10) return;
      var r = worst.r, asOf = fmtDate(r.latest_date);
      if (!asOf) { warn('chokepoint', 'no latest_date'); return; }
      var now = r.transits_per_day && r.transits_per_day.total, base = r.baseline_transits_per_day && r.baseline_transits_per_day.total;
      var title = 'Largest fall among the food-trade chokepoints: ' + r.name + ', mean ' + (typeof now === 'number' ? now.toFixed(1) : 'n/a') +
        ' transits a day over the ' + (r.window_days || 28) + ' days to ' + asOf + ', against ' + (typeof base === 'number' ? base.toFixed(1) : 'n/a') +
        ' in the same window a year earlier. As of ' + asOf + '. Source: IMF PortWatch (data/portwatch.json).';
      var a = tabLink('ensowater', 'fsn-link', title);
      var nm = r.name.replace(/^Strait of /, ''), pct = String(Math.round(worst.y)) + '%';
      var full = el('span', 'fsn-full'), short = el('span', 'fsn-short');   /* phone shows the short form; the title keeps the full text */
      fill(full, [nm + ' transits ', { n: pct }, ' on a year']);
      fill(short, [nm + ' ', { n: pct }, ' y/y']);
      a.appendChild(full); a.appendChild(short);
      slot.appendChild(a);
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
      box.appendChild(document.createTextNode('Validation: ROC-AUC '));
      box.appendChild(el('span', 'fsn-num', ac.auc.toFixed(2)));
      box.appendChild(document.createTextNode(' for the structural score against ' + against + ', as of ' + asOf + '. A same-time check, not a backtest. '));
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
      var i = document.getElementById(p[0]); if (i) i.placeholder = ph ? 'Search' : p[1];
    });
  }
  function init() {
    phonePlaceholders(); window.addEventListener('resize', phonePlaceholders); setTimeout(phonePlaceholders, 1500);
    var strip = document.getElementById('fs-now');
    if (strip) {
      var chips = document.getElementById('fsn-chips'), line = document.getElementById('fsn-line');
      if (line) answerLine(line);
      countrySelect(document.getElementById('fsn-country'));
      commoditySelect(document.getElementById('fsn-commodity'));
      if (chips) {
        /* One slot per chip, so the order stays fixed whichever file answers first. */
        var slots = [0, 1].map(function () { var s = el('span'); s.style.display = 'contents'; chips.appendChild(s); return s; });
        chipRestrictions(slots[0]); chipChokepoint(slots[1]);
      }
    }
    rankingsLine();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
