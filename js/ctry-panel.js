/* The country panel on the risk map (rewritten 27 Dec 2026; owner: "improve design of these side panels too"). Four short blocks that answer what a
   reader asks at a click: how exposed is it, what is wrong with its own crops, what does it buy and from whom, and its trade routes on the map.
   Everything else is on the country page, one button away. The older panel stays in the DOM, hidden, because index.html still fills its ids.
   Data: ctrNowLoad / ctrNowModel, FSCrop, FSEffect, CtrFlows (the rows and flags of the country page, so both say the same).
   Called from openPanel() in index.html: FSCtryPanel.render(c). */
(function () {
  'use strict';
  var RANK = { alert: 4, warning: 3, monitor: 2, watch: 1 };
  var esc = function (s) { return (typeof _escFeed === 'function') ? _escFeed(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; }); };
  var dt = function (s) { return s ? ((typeof _cnDate === 'function') ? _cnDate(s) : String(s)) : ''; };
  var fn = function (name) { return typeof window[name] === 'function' ? window[name] : null; };
  var pc = function (v) { return (v > 0 && v < 0.005 ? '<1' : Math.round(v * 100)) + '%'; };
  var cap = function (s) { return String(s).replace(/^./, function (x) { return x.toUpperCase(); }); };
  var head = function (t) { return '<h3 class="spb-h">' + t + '</h3>'; };
  var sec = function (t, body, src) { return '<section class="spb-sec">' + head(t) + body + (src ? '<p class="spb-src">' + src + '</p>' : '') + '</section>'; };
  var ctyA = function (iso, name) { return fn('fsCountryLink') ? fsCountryLink(iso, name) : esc(name); };
  var icon = function (l) { return window.FSWarnMap ? FSWarnMap.icon(l, 14) : ''; };
  var THE = /^(United |Netherlands|Philippines|Bahamas|Maldives)/, the = function (c, up) { return (THE.test(c.name) ? up ? 'The ' : 'the ' : '') + esc(c.name); };

  /* ── 1. The score, where it stands, and its two largest parts ── */
  function verdict(c) {
    var v = typeof c.fdrs_displayed === 'number' ? c.fdrs_displayed : c.fdrs, S = window.CtrScore, stand = '', dv = [];
    try { stand = S && S.standing ? S.standing(c) : ''; dv = S && S.parts ? S.parts(c).rows.slice(0, 2) : []; } catch (e) { stand = ''; }
    var asOf = fn('exploreScoreDate') ? exploreScoreDate() : '', comp = c._completeness;
    var ppl = !/^US-/.test(c.iso) && window.CtrReport && CtrReport.people ? CtrReport.people(c) : [];   /* people first: a score cannot say famine */
    return '<section class="spb-sec"><h2 class="spb-name">' + esc(c.name) + (c.region ? ' <small>' + esc(c.region) + '</small>' : '') + '</h2>'
      + ppl.map(function (r) { return '<p class="spb-lead"><b>' + esc(r[0]) + '.</b> ' + r[1] + '</p>'; }).join('')
      + '<p class="spb-sc"><b>' + esc(v) + '</b>/100 risk score. ' + esc(fn('riskLabel') ? riskLabel(v) : '') + (stand ? ', ' + esc(stand) : '') + '.</p>'
      + (dv.length ? '<p class="spb-sc">Mostly from ' + dv.map(function (d) { return esc(String(d.name).toLowerCase()); }).join(' and ') + '.</p>' : '')
      + '<p class="spb-src">Modelled by FoodShield' + (asOf ? ', ' + esc(dt(asOf)) : '') + '. 0 = no exposure, 100 = highest.' + (comp && comp.real < comp.total ? ' Based on ' + comp.real + ' of ' + comp.total + ' inputs.' : '') + '</p></section>';
  }

  /* ── 2. Its own crops: one row per flagged crop ── */
  function crops(c, M) {
    if (/^US-/.test(c.iso)) return '';
    if (!M.loaded || !window.FSEffect || !window.CtrReport || !window.FSCrop || (FSCrop.meta && !FSCrop.meta())) return sec('Crops at home', '<p class="spb-wait">Loading crop signals...</p>');
    var all = (FSCrop.country(c.iso) || []).length, L = FSEffect.flagged(function (x) { return x.iso === c.iso; }).sort(function (a, b) { return RANK[b.level] - RANK[a.level]; });
    if (!all) return sec('Crops at home', '<p class="spb-lead">We follow no growing region here.</p>');
    if (!L.length) return sec('Crops at home', '<p class="spb-lead">None of the ' + all + ' crops we follow here is flagged.</p>');
    var date = L.map(function (x) { return x.as_of; }).filter(Boolean).sort().pop();
    return sec('Crops at home', '<p class="spb-lead">' + L.length + ' of the ' + Math.max(all, L.length) + ' crops we follow here ' + (L.length === 1 ? 'is' : 'are') + ' flagged.</p><ul class="spb-l1">' + L.slice(0, 3).map(function (x) {
      var r = CtrReport.leadOf(x), s = r && window.FSEvidence ? FSEvidence.say(r) : null, when = (r && r.months_of_effect) || ((x.effect || {}).timing || {}).harvest || x.next_harvest || '', ch = r && r.chance && r.chance.tested && r.chance.pct != null ? r.chance : null;
      return '<li><div class="spb-r"><span>' + icon(x.level) + '<b>' + esc(cap(CtrReport.clean(x.crop_label || x.crop))) + '</b>' + (r ? ', <a href="' + esc(regionHref(r.id)) + '" data-satgo="' + esc(r.id) + '">' + esc(CtrFlowMap.place(r).replace(/\s*\([^)]*\)/g, '')) + '</a>' : '') + '</span><span>' + esc(cap(FSCrop.word[x.level] || x.level)) + '</span></div>'
        + (s && s.head ? esc(s.head.replace(/\.?$/, '.')) : '') + (when ? ' Harvest ' + esc(String(when).replace(/^harvest /i, '')) + '.' : '') + (ch ? ' Poor harvest chance ' + ch.pct + '%' + (ch.usual_pct == null ? '' : ', usual ' + ch.usual_pct + '%') + '.' : '') + '</li>';
    }).join('') + '</ul>' + (L.length > 3 ? '<p class="spb-note">' + (L.length - 3) + ' more on the country page.</p>' : ''), 'Satellite and weather readings, ' + esc(dt(date)) + '.');
  }

  /* ── 3. What it buys (an exporter: what it sells): four rows from the country page's own trade rows ── */
  function trade(c, M) {
    if (/^US-/.test(c.iso)) return '';
    if (!window.FSTrade || !FSTrade.ready(c.iso) || !window.CtrFlows || !window.CtrSupply) return sec('What it buys', '<p class="spb-wait">Loading trade data...</p>');
    var out = CtrSupply.sells(c), pk = CtrFlows.pick(c), R = (out ? pk.allEx : pk.imports).slice(0, 4), T = 'What ' + the(c) + (out ? ' sells' : ' buys'), own = !out && window.CtrScore && CtrScore.buys ? CtrScore.buys(c) : null;
    if (!R.length) return sec(T, '<p class="spb-lead">No food trade on record.</p>');
    var yrs = R.map(function (r) { return String(r.year); }).filter(function (y, i, a) { return y && a.indexOf(y) === i; }).sort().join(' and ');
    return sec(T, (own ? '<p class="spb-lead">It ' + own.text + '.</p>' : '') + '<ul class="spb-l1">' + R.map(function (r) {
      var P = (r.partners || []).filter(function (p) { return p.iso; }), bad = P.filter(function (p, i) { return i > 1 && p.t >= 0.05 * r.t && CtrFlows.flagFor(M, r, p); }).slice(0, 1);
      return '<li><div class="spb-r"><b>' + esc(r.label) + '</b><span>' + FSTrade.kt((r.now || r).t) + (r.now ? ', ' + esc(r.now.season) : '') + '</span></div>'
        + (P.length ? P.slice(0, 2).filter(function (p, i) { return !i || p.t >= 0.05 * r.t; }).concat(bad).map(function (p) { var f = CtrFlows.flagFor(M, r, p); return '<span class="spb-p"' + (f ? ' title="' + esc(f.text) + '"' : '') + '>' + (f ? f.mark : '') + ctyA(p.iso, p.name) + ' ' + (r.canState ? esc(pc(p.t / r.t)) : FSTrade.kt(p.t)) + '</span>'; }).join('') : 'Partners not reported') + '</li>';
    }).join('') + '</ul>', (R.some(function (r) { return r.now; }) ? 'Totals with a season: USDA forecast. ' : '') + (out ? 'Buyers' : 'Suppliers') + ': FAOSTAT ' + esc(yrs) + '.' + (out ? '' : ' A coloured mark = that crop is flagged there.'));
  }

  /* ── Risks: flagged suppliers, export measures, chokepoints ── */
  var CP = { turkish_straits: ['Turkish Straits', 'black-sea'], black_sea_ports: ['Black Sea ports', 'black-sea'], suez: ['Suez Canal', 'red-sea'], bab_el_mandeb: ['Bab el-Mandeb', 'red-sea'],
    hormuz: ['Strait of Hormuz', ''], malacca: ['Strait of Malacca', ''], panama: ['Panama Canal', ''], gibraltar: ['Strait of Gibraltar', ''], dover: ['Strait of Dover', ''] };
  /* Shares in Risks follow the coverage rule too (js/fs-trade.js): a supplier's or a chokepoint's share of an import is
     stated only where known partners cover half of that import or more. */
  function known(c, key) { var r = window.FSTrade && FSTrade.ready(c.iso) ? FSTrade.row(c, key, 'import') : null; return r && r.canState ? r : null; }
  /* A supplier's share of one import, from FSTrade (the basis the flow diagram and the import bars use), or null where it cannot be stated.
     The flagged-supplier model (rankedDependencies) uses another basis and gave 90% where the bars said 81% (r8). */
  function supShare(c, key, iso) {
    var r = known(c, key), p = r && r.partners.filter(function (x) { return x.iso === iso; })[0];
    return p ? p.share : null;
  }
  /* Absolute, so a middle-click from /countryflows/<slug> opens the right tab (a bare "?tab=" resolves to the country page). Stays relative on file:. */
  function abs(h) { return h.charAt(0) === '?' && typeof location !== 'undefined' && location.protocol !== 'file:' ? '/' + h : h; }
  function regionHref(id) { return abs(window.FSSatReport && FSSatReport.href ? FSSatReport.href(id) : '?tab=map&region=' + encodeURIComponent(id)); }
  function risks(c, M) {
    if (!M.loaded) return null;
    var li = [], held = {};
    (M.flagged || []).slice(0, 3).forEach(function (f) {
      var what = f.items.map(function (i) { var sh = supShare(c, i.dep.key, f.iso); return esc(i.dep.label.toLowerCase()) + (sh != null ? ', ' + pc(sh) + ' of imports' : ''); }).join(', ');
      var why = [];
      /* A weather flag names one growing area: its text opens that area's satellite report on the map (?tab=map&region=<id>),
         and a small Early warning link opens its row. The Early warning URL has no country filter, so the row id is the only deep link. */
      f.items.forEach(function (i) { i.flags.forEach(function (g) {
        var w = g.type === 'measure' ? 'export measure in force' : 'weather ' + g.level + (g.area ? ' in ' + g.area : '');
        if (g.type === 'weather' && g.id) w = '<a href="' + esc(regionHref(g.id)) + '" data-satgo="' + esc(g.id) + '" title="Open the satellite report for this growing area on the map">' + esc(w) + '</a> <a href="' + esc(abs('?tab=warning')) + '" data-ew-open="' + esc(g.id) + '">Early warning</a>';
        else w = esc(w);
        if (why.indexOf(w) < 0) why.push(w); }); });
      li.push(ctyA(f.iso, f.name) + ' (' + what + '): ' + why.join('; ') + '.');
    });
    var hits = fn('restrictionsAffecting') ? (restrictionsAffecting(c.iso) || []) : [];
    var live = hits.filter(function (h) { return fn('_cnLive') ? _cnLive(h.r) : true; });
    live.slice(0, 3).forEach(function (h) {
      var r = h.r, u = fn('_safeUrl') ? _safeUrl(r.source_url) : '', com = String(r.commodity || '').toLowerCase();
      li.push('<b>Export measure</b> ' + ctyA(r.iso, r.country || r.iso) + ', ' + esc(r.measure || 'export measure') + ' on ' + esc(com) + (supShare(c, com, r.iso) != null ? ': ' + Math.round(supShare(c, com, r.iso) * 100) + '% of ' + esc(c.name) + '\'s imports of it' : ': a reported supplier') + (u ? ' (<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">source</a>)' : '') + '.');
    });
    var cpd = (typeof LIVE !== 'undefined' && LIVE.chokepoint_flows && LIVE.chokepoint_flows.chokepoints) || {};
    var cps = [];
    Object.keys(cpd).forEach(function (k) { (cpd[k].exposed || []).forEach(function (e) { if (e.iso === c.iso && e.share_of_imports_pct >= 10) cps.push({ k: k, e: e, noalt: cpd[k].no_alternative }); }); });
    cps.sort(function (a, b) { return b.e.share_of_imports_pct - a.e.share_of_imports_pct; });
    /* One line per commodity and share: the Turkish Straits and the Black Sea ports carry the same wheat. */
    var grp = [];
    cps.forEach(function (x) { var g = grp.filter(function (y) { return y.e.commodity === x.e.commodity && Math.round(y.e.share_of_imports_pct) === Math.round(x.e.share_of_imports_pct); })[0];
      if (g) g.ks.push(x.k); else grp.push({ k: x.k, ks: [x.k], e: x.e, noalt: x.noalt }); });
    var cpA = function (k) { var nm = CP[k] ? CP[k][0] : k.replace(/_/g, ' '), scn = CP[k] && CP[k][1]; return '<a class="spb-l" href="?tab=scenario' + (scn ? '&amp;scenario=' + scn : '') + '">' + esc(nm) + '</a>'; };
    grp.slice(0, 3).forEach(function (x) {
      var R = known(c, x.e.commodity);
      if (!R) { var r0 = window.FSTrade ? FSTrade.row(c, x.e.commodity, 'import') : null; held[x.e.commodity] = r0; return; }
      li.push('<b>Chokepoint' + (x.ks.length > 1 ? 's' : '') + '</b> ' + x.ks.map(cpA).join(' and ') + ': ' + (x.e && x.e.share_is_ceiling ? 'at most ' : 'about ') + Math.round(x.e.share_of_imports_pct) + '% of ' + esc(x.e.commodity) + ' imports pass ' + (x.ks.length > 1 ? 'them' : 'it') + (x.noalt ? ', no practical alternative route' : '') + (R.cov < 0.9 ? ' (partners known for ' + FSTrade.pct(R.cov) + ')' : '') + '.');
    });
    var heldTxt = Object.keys(held).map(function (k) { var r = held[k]; return esc(k) + (r && r.cov != null ? ' (partners known for ' + FSTrade.pct(r.cov) + ')' : ''); });
    return { li: li, held: heldTxt };
  }

  function safe(f, args) { try { return f.apply(null, args); } catch (e) { console.warn('[FoodShield] panel block failed', e); return ''; } }

  /* The route controls (#trade-atlas-cta, #tfa-side-panel) are moved in once and filled by their own code in index.html. */
  function slots(sp) {
    var el = document.getElementById('sp-brief'); if (el) return el;
    el = document.createElement('div'); el.id = 'sp-brief'; el.className = 'spb';
    el.innerHTML = '<div id="spb-top"></div><div id="spb-mid"></div>'
      + '<section class="spb-sec spb-atlas"><h3 class="spb-h">Trade routes on the map</h3><p class="spb-atlas-n">Pick a food. ' + (window.FSTap || 'Click') + ' a route for its figures.</p><div id="spb-tfa"></div></section><div id="spb-end"></div>';
    var hd = sp.querySelector('.sp-header');
    if (hd && hd.nextSibling) sp.insertBefore(el, hd.nextSibling); else sp.appendChild(el);
    ['trade-atlas-cta', 'tfa-side-panel'].forEach(function (id) { var n = document.getElementById(id), t = document.getElementById('spb-tfa'); if (n && t) t.appendChild(n); });
    return el;
  }
  function draw(c) {
    var sp = document.getElementById('sidepanel'); if (!sp) return;
    slots(sp);
    var M = fn('ctrNowModel') ? ctrNowModel(c) : { loaded: false, F: {} };
    document.getElementById('spb-top').innerHTML = safe(verdict, [c]);
    /* The atlas chips and summary read the trade file; repaint them once it is in. */
    if (window.FSTrade && FSTrade.ready(c.iso)) { if (fn('tfaRefreshChips')) safe(tfaRefreshChips, []); if (fn('tfaUpdateHeadline')) safe(tfaUpdateHeadline, []); }
    document.getElementById('spb-mid').innerHTML = safe(crops, [c, M]) + safe(trade, [c, M]);
    document.getElementById('spb-end').innerHTML = '<p class="spb-go"><a href="' + esc(abs('?tab=country&country=' + c.iso)) + '" data-spb-open="' + esc(c.iso) + '">Open the country page</a>'
      + (window.FSCrop && FSCrop.country && (FSCrop.country(c.iso) || []).length ? '<a href="' + esc(abs('?tab=map&sat_q=' + encodeURIComponent('iso:' + c.iso))) + '" data-satgo="iso:' + esc(c.iso) + '">Satellite report</a>' : '') + '</p>';
  }
  function render(c) {
    if (!c || !c.iso) return;
    var sp = document.getElementById('sidepanel'); if (!sp) return;
    sp.classList.add('spb-on'); sp.scrollTop = 0;
    draw(c);
    var iso = c.iso, waits = [];
    if (fn('ctrNowLoad')) waits.push(ctrNowLoad());
    if (window.FSCrop && typeof FSCrop.load === 'function') waits.push(FSCrop.load().catch(function () { return null; }));
    if (fn('loadCountryTrade')) waits.push(loadCountryTrade(iso));
    Promise.all(waits).catch(function () { return null; }).then(function () {
      if (window._currentPanelISO === iso && !sp.classList.contains('hidden')) draw(c);
    });
  }
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('#sp-brief [data-spb-open]') : null;
    if (a && typeof ctrOpenCountry === 'function' && !(e.metaKey || e.ctrlKey || e.shiftKey || e.button)) { e.preventDefault(); ctrOpenCountry(a.getAttribute('data-spb-open')); }
  });

  var css = [
    '#sidepanel.spb-on>:not(.sp-header):not(#sp-brief){display:none!important}',
    '#sidepanel.spb-on .sp-open-report{display:none}',
    /* The brief carries the name; of the old header only the close button stays, always in reach. */
    '#sidepanel.spb-on .sp-header{position:sticky;top:0;z-index:6;flex:none;height:0;padding:0;border:0;overflow:visible}',
    '#sidepanel.spb-on .sp-header::before,#sidepanel.spb-on .sp-header>:not(.sp-close){display:none!important}',
    '#sidepanel.spb-on .sp-close{background:var(--bg1)}#sidepanel.spb-on #sp-brief{padding-top:18px}',
    '.spb-name{margin:0 0 10px;font-size:18px;font-weight:600;color:var(--t1);line-height:1.2;padding-right:36px}',
    '.spb-name small{display:block;font-size:12px;font-weight:400;color:var(--t3);margin-top:2px}',
    '.spb{padding:2px 18px 18px;font-size:13px;line-height:1.5;color:var(--t2);min-width:0;overflow-wrap:break-word}',
    '.spb-sec{padding:18px 0 14px;border-bottom:1px solid var(--b1)}',
    '.spb-h{margin:0 0 8px;font-size:16px;font-weight:600;color:var(--t1);letter-spacing:-0.005em}',
    '#sidepanel .spb-atlas #trade-atlas-cta{border:0!important;padding:0!important;margin:0!important;min-height:0;background:none!important}',
    '.spb-note,.spb-wait{margin:6px 0 0;font-size:12px;color:var(--t3)}',
    '.spb a.fs-ent,.spb-o a{color:inherit;text-decoration:none;border-bottom:1px solid var(--b2)}',
    '.spb a.fs-ent:hover,.spb-o a:hover{border-bottom-color:currentColor}',
    '.spb-atlas #trade-atlas-cta,.spb-atlas #tfa-side-panel{margin:6px 0 0}',
    '.spb-atlas .spb-atlas-n{margin:0 0 8px;font-size:13px;color:var(--t2)}',
    '.spb-lead .cv-when{display:block;font-size:12px;color:var(--t3)}.spb-lead{margin:0 0 6px;font-size:14px;line-height:1.45;color:var(--t1)}.spb-src{margin:10px 0 0;font-size:12px;line-height:1.45;color:var(--t3)}',
    '.spb-sc{margin:0;font-size:14px;line-height:1.45;color:var(--t1)}.spb-sc b{font-size:24px;font-weight:600;line-height:1.2;margin-right:2px;font-variant-numeric:tabular-nums}.spb-sc a{color:inherit}',
    '.spb-l1{list-style:none;margin:0;padding:0}.spb-l1>li{padding:10px 0;border-top:1px solid var(--b1);font-size:13px;line-height:1.45;color:var(--t2)}.spb-l1>li:first-child{border-top:0;padding-top:4px}',
    '.spb-l1 b{font-size:14px;font-weight:600;color:var(--t1)}.spb-l1 svg{vertical-align:-2px;margin-right:6px}.spb-l1 .spb-r{display:flex;justify-content:space-between;gap:12px;color:var(--t1);font-variant-numeric:tabular-nums}.spb-l1 .spb-r>span:last-child{flex:none;color:var(--t2)}',
    '.spb-l1 a{color:inherit;text-decoration:underline;text-decoration-color:var(--b3,#45433d);text-underline-offset:3px}.spb-l1 a:hover{text-decoration-color:currentColor}.spb-l1 .spb-p{display:inline-block;margin-right:12px;white-space:nowrap}.spb-l1 .fb-xm svg{margin-right:4px}',
    '.spb-go{display:flex;flex-wrap:wrap;gap:8px;padding:16px 0 0}.spb-go a{display:inline-flex;align-items:center;min-height:36px;padding:0 14px;border:1px solid var(--b2);border-radius:4px;color:var(--t1);font-size:13px;font-weight:500;text-decoration:none}.spb-go a:first-child{background:var(--t1);border-color:var(--t1);color:#111214}.spb-go a:hover{border-color:var(--t2)}.spb-go a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
    /* The atlas card repeated the country name and stamped a basis pill; the summary line under the chips now says basis and coverage. */
    '#sidepanel .spb-atlas .tfa-headline{display:none}',
  ].join('\n');
  var st = document.createElement('style'); st.id = 'spb-css'; st.textContent = css; document.head.appendChild(st);

  /* riskItems(c, M): the Risks lines for the Country & Flows Exposure block, same rule as the panel. */
  window.FSCtryPanel = { render: render, riskItems: risks, supShare: supShare };
})();
