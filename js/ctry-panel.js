/* Map country panel as a short briefing (2026-12-16). Same order as the Country & Flows report:
   Verdict, Crops now, Supply, Prices, then links out. The older panel (score math, trade atlas,
   reference cards) stays in the DOM below a "More detail" fold, so nothing that reads its ids breaks.
   Data: the feeds the Country & Flows tab loads (ctrNowLoad / ctrNowModel), FSCrop, LIVE.fpma_prices.
   No new data files. Marks: solid = observed, dashed = modelled, hatched = published.
   Called from openPanel() in index.html: FSCtryPanel.render(c). */
(function () {
  'use strict';
  var RANK = { alert: 3, warning: 2, watch: 1, none: 0, unmonitored: -1 };
  var LABELS = ['Staple import dependence', 'Supplier concentration', 'Production trend', 'Food inflation', 'Climate volatility',
    'Conflict / logistics', 'Supply-chain exposure', 'Economic access', 'Grain reserve buffer'];
  var esc = function (s) { return (typeof _escFeed === 'function') ? _escFeed(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; }); };
  var dt = function (s) { return s ? ((typeof _cnDate === 'function') ? _cnDate(s) : String(s)) : ''; };
  var fn = function (name) { return typeof window[name] === 'function' ? window[name] : null; };
  var sg = function (v) { return (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(Number(v)).toFixed(1) + '%'; };
  var pc = function (v) { return (v > 0 && v < 0.005 ? '<1' : Math.round(v * 100)) + '%'; };
  /* Provenance once per block: a quiet footer line. The swatch carries the house mark (solid observed, dashed modelled, hatched published). */
  var foot = function (kind, text) { return '<p class="spb-src"><i class="spb-mk is-' + kind + '" aria-hidden="true"></i>' + kind + ', ' + text + '</p>'; };
  var head = function (t) { return '<h3 class="spb-h">' + t + '</h3>'; };
  var cropA = function (key, label) { return fn('fsCropLink') ? fsCropLink(key === 'corn' ? 'maize' : key, label) : esc(label); };
  var ctyA = function (iso, name) { return fn('fsCountryLink') ? fsCountryLink(iso, name) : esc(name); };
  var lvCol = function (l) { return (window.FSCrop && FSCrop.colour && FSCrop.colour[l]) || '#8a887e'; };
  var lvWord = function (l) { return (window.FSCrop && FSCrop.word && FSCrop.word[l]) || l; };

  /* ── 1. Verdict: one sentence (score, band, two largest drivers), then the live adjustment ── */
  function drivers(c) {
    if (!window.FoodShieldScore || typeof FoodShieldScore.decomposition !== 'function' || !Array.isArray(c.c)) return [];
    var sce = (typeof c._sce === 'number') ? c._sce : (fn('supplyChainExposure') ? supplyChainExposure(c) : 0);
    try {
      var d = FoodShieldScore.decomposition(c.c, sce);
      return d.components.map(function (v, i) { return { v: v, w: d.weights[i], contrib: d.contributions[i], label: LABELS[i] }; })
        .filter(function (x) { return x.v !== null && x.v !== undefined && isFinite(x.contrib); })
        .sort(function (a, b) { return b.contrib - a.contrib; }).slice(0, 2);
    } catch (e) { return []; }
  }
  function verdict(c) {
    var col = fn('riskColor') ? riskColor(c.fdrs) : 'inherit', band = fn('riskLabel') ? riskLabel(c.fdrs) : '';
    var asOf = fn('exploreScoreDate') ? exploreScoreDate() : '';
    var dv = drivers(c);
    var s = '<b style="color:' + col + '">' + esc(band) + '</b>' + (dv.length ? ', driven by ' + dv.map(function (d) { return esc(d.label.toLowerCase()) + ' (' + Math.round(d.v) + ')'; }).join(' and ') : '') + '.';
    var bl = [];
    var adj = Number(c._fdrsAdj) || 0;
    if (adj) bl.push('Structural ' + esc(c._fdrsStructural) + ', ' + (adj > 0 ? '+' : '-') + Math.abs(adj) + ' from this month\'s live readings.');
    var comp = c._completeness;
    if (comp && comp.real < comp.total) bl.push(comp.real + ' of ' + comp.total + ' components sourced; the rest are left out, not scored as zero.');
    return '<section class="spb-sec spb-verdict"><h2 class="spb-name">' + esc(c.name) + (c.region ? ' <small>' + esc(c.region) + '</small>' : '') + '</h2><div class="spb-v"><span class="spb-n" style="color:' + col + '">' + esc(c.fdrs) + '</span><p>' + s + '</p></div>'
      + (bl.length ? '<ul class="spb-ul">' + bl.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>' : '')
      + foot('modelled', 'FoodShield exposure score, 0-100' + (asOf ? ', as of ' + esc(dt(asOf)) : '')) + '</section>';
  }

  /* ── 2. Crops now: up to 4 rows worst first; the rest collapse into one line ── */
  function crops(c, M, rows) {
    if (!M.loaded) return '<section class="spb-sec">' + head('Crops now') + '<p class="spb-wait">Loading crop signals...</p></section>';
    var mon = rows.filter(function (r) { return r.level !== 'unmonitored'; }), un = rows.filter(function (r) { return r.level === 'unmonitored'; });
    var bad = mon.filter(function (r) { return RANK[r.level] >= 1; });
    var asOf = (rows.find(function (r) { return r.asOf; }) || {}).asOf || M.ewAsOf;
    var lede;
    if (!rows.length) lede = 'Not monitored: no growing area of ' + esc(c.name) + ' is tracked and no crop calendar covers it.';
    else if (bad.length) lede = '<b>' + esc(bad[0].label.replace(/^./, function (x) { return x.toUpperCase(); })) + '</b>' + (bad[0].area ? ' in ' + esc(bad[0].area) : '') + ': ' + esc(lvWord(bad[0].level)) + '. ' + bad.length + ' of ' + mon.length + ' crops flagged.';
    else if (mon.length) lede = mon.length + ' crop' + (mon.length === 1 ? '' : 's') + ' checked, none flagged.';
    else lede = 'Not monitored: no growing area of ' + esc(c.name) + ' is tracked, so crop condition is unchecked.';
    var shown = mon.slice(0, 4), calm = !bad.length;
    var cap = function (t) { return String(t).replace(/^./, function (x) { return x.toUpperCase(); }); };
    /* With nothing flagged the level column would say "no flag" on every row, so it drops out. */
    var tbl = shown.length ? '<table class="spb-t spb-crops"><thead><tr><th>Crop</th>' + (calm ? '' : '<th>Level</th>') + '<th>Next harvest</th></tr></thead><tbody>' + shown.map(function (r) {
      var flagged = RANK[r.level] >= 1;
      return '<tr' + (flagged && r.reason ? ' class="has-why"' : '') + '><td>' + cropA(r.crop, cap(r.label)) + '</td>'
        + (calm ? '' : '<td>' + (flagged ? '<span class="spb-lv"><i style="background:' + lvCol(r.level) + '"></i>' + esc(lvWord(r.level)) + '</span>' : '<span class="spb-quiet">no flag</span>') + '</td>')
        + '<td>' + esc(r.next ? r.next.label : 'no calendar') + '</td></tr>'
        + (flagged && r.reason ? '<tr class="spb-whyrow"><td colspan="' + (calm ? 2 : 3) + '">' + esc(r.reason) + '</td></tr>' : '');
    }).join('') + '</tbody></table>' : '';
    var rest = mon.length - shown.length, tail = [];
    if (rest > 0) tail.push(rest + ' more checked' + (calm ? ', none flagged' : ''));
    if (un.length) tail.push(un.length + ' not monitored (' + un.slice(0, 4).map(function (r) { return cropA(r.crop, r.label); }).join(', ') + (un.length > 4 ? ', ...' : '') + ')');
    return '<section class="spb-sec">' + head('Crops now') + '<p class="spb-lead">' + lede + '</p>' + tbl
      + (tail.length ? '<p class="spb-note">' + tail.join('; ') + '.</p>' : '')
      + (mon.length ? foot('observed', 'satellite and gauge readings scored by written rules' + (asOf ? ', as of ' + esc(dt(asOf)) : '')) : foot('published', 'harvest months from USDA crop calendars')) + '</section>';
  }

  /* ── 3. Supply: largest imports, main suppliers, flagged origins ── */
  function supply(c, M) {
    if (!M.loaded) return '<section class="spb-sec">' + head('Supply') + '<p class="spb-wait">Loading supplier flags...</p></section>';
    var deps = (M.deps || []).slice(0, 3), yr = deps[0] && deps[0].year;
    if (!deps.length) return '<section class="spb-sec">' + head('Supply') + '<p class="spb-lead">No import corridor large enough to rank.</p></section>';
    var flagOf = function (o) {
      if (o.flags.some(function (f) { return f.type === 'measure'; })) return '<span class="spb-flag" title="Export measure in force at this origin">export measure</span>';
      var wx = o.flags.filter(function (f) { return f.type === 'weather'; }).sort(function (a, b) { return (RANK[b.level] || 0) - (RANK[a.level] || 0); })[0];
      return wx ? '<span class="spb-flag" style="color:' + lvCol(wx.level) + '" title="' + esc('Weather ' + wx.level + ' in ' + (wx.area || 'a growing area') + ', as of ' + dt(wx.asOf)) + '">weather ' + esc(wx.level) + '</span>' : '';
    };
    var tbl = '<table class="spb-t spb-sup"><thead><tr><th>Import</th><th class="num">Tonnes</th><th>Main suppliers</th></tr></thead><tbody>' + deps.map(function (d) {
      return '<tr><td>' + cropA(d.key, d.label) + '</td><td class="num">' + (fn('_ctrKt') ? _ctrKt(d.totalKt) : Math.round(d.totalKt) + ' kt') + '</td><td>'
        + d.origins.slice(0, 2).map(function (o) { return '<span class="spb-o">' + ctyA(o.iso, o.name) + ' <span class="spb-pc">' + pc(o.share) + '</span>' + flagOf(o) + '</span>'; }).join('') + '</td></tr>';
    }).join('') + '</tbody></table>';
    var lede = M.flaggedPct > 0 ? '<b>' + M.flaggedPct + '%</b> of the tonnage in the largest imports comes from a flagged origin.'
      : 'Largest import is ' + esc(deps[0].label.toLowerCase()) + ', ' + pc(deps[0].topShare || 0) + ' from ' + esc(deps[0].topSupplier || 'one origin') + '. No main supplier is flagged.';
    return '<section class="spb-sec">' + head('Supply') + '<p class="spb-lead">' + lede + '</p>' + tbl
      + foot('observed', 'FAOSTAT trade matrix' + (yr ? ' ' + esc(yr) : '') + '; flags are export measures in force and weather warnings' + (M.ewAsOf ? ' as of ' + esc(dt(M.ewAsOf)) : '')) + '</section>';
  }

  /* ── 4. Prices: local FPMA year-on-year, else WFP ── */
  function prices(c, M) {
    var fp = (typeof LIVE !== 'undefined' && LIVE.fpma_prices || {})[c.iso] || null;
    var wp = M.F && M.F.wp && M.F.wp.data ? (M.F.wp.data[c.iso] || null) : null;
    var h = head('Prices');
    if (fp && fp.staple_price_yoy_pct != null) {
      h += '<p class="spb-lead">Staple prices <b class="spb-num">' + sg(fp.staple_price_yoy_pct) + '</b> on a year in ' + esc(dt(fp.latest_month))
        + (fp.staple_price_real_yoy_pct != null ? ', <b class="spb-num">' + sg(fp.staple_price_real_yoy_pct) + '</b> after inflation' : '') + '.</p>'
        + foot('observed', 'FAO GIEWS FPMA, ' + esc(fp.n_markets) + ' markets, as of ' + esc(dt(fp.latest_month)));
    } else if (wp && wp.food_inflation_pct != null) {
      h += '<p class="spb-lead">Food prices <b class="spb-num">' + sg(wp.food_inflation_pct) + '</b> on a year in ' + esc(dt(wp.month)) + '.</p>'
        + foot('observed', 'WFP market monitoring, ' + esc(wp.n_markets) + ' markets, as of ' + esc(dt(wp.month)));
    } else if (!M.loaded) h += '<p class="spb-wait">Loading market prices...</p>';
    else h += '<p class="spb-lead">No local market price series for ' + esc(c.name) + ' (FAO GIEWS FPMA and WFP do not cover it).</p>';
    return '<section class="spb-sec">' + h + '</section>';
  }

  /* ── 5. Links out ── */
  function links(c, M, rows) {
    var iso = c.iso, out = [];
    var href = fn('fsCountryHref') ? fsCountryHref(iso) : '?tab=country&country=' + encodeURIComponent(iso);
    out.push('<a class="spb-l is-main fs-ent" data-country="' + esc(iso) + '" href="' + esc(href) + '">Full country report</a>');
    var lead = rows.filter(function (r) { return r.level !== 'unmonitored'; })[0];
    var satQ = (lead && lead.satQ) || ('iso:' + iso);
    out.push('<a class="spb-l" href="?tab=global&amp;mode=satellite&amp;sat_q=' + esc(encodeURIComponent(satQ)) + '" data-satgo="' + esc(satQ) + '">Satellite report</a>');
    var ewId = null;
    rows.some(function (r) {
      var e = r.ewId || (r.raw && r.raw.links && r.raw.links.ew ? String(r.raw.links.ew).split('#ew-')[1] : null);
      if (e && r.level !== 'unmonitored') { ewId = e; return true; } return false;
    });
    if (ewId) out.push('<a class="spb-l" href="?tab=earlywarning#ew-' + esc(ewId) + '" data-spb-ew="' + esc(ewId) + '">Early warning row</a>');
    var en = rows.filter(function (r) { return r.enso; })[0];
    if (en) out.push('<a class="spb-l" href="' + esc(en.enso) + '">El Niño harvest, ' + esc(en.label) + '</a>');
    var topKey = lead ? (lead.crop === 'corn' ? 'maize' : lead.crop) : (M.deps && M.deps[0] ? M.deps[0].key : null);
    var ck = topKey && fn('fsCropKey') ? fsCropKey(topKey) : null;
    if (ck) {
      var lab = (lead && lead.label) || (M.deps[0] && M.deps[0].label) || ck;
      out.push('<a class="spb-l fs-ent" data-crop="' + esc(ck) + '" href="' + esc(fn('fsCropHref') ? fsCropHref(ck) : '?tab=commodities&commodity=' + ck) + '">' + esc(String(lab).replace(/^./, function (x) { return x.toUpperCase(); })) + ' on Commodities</a>');
    }
    return '<nav class="spb-links" aria-label="Open more on ' + esc(c.name) + '">' + out.join('') + '</nav>';
  }

  function cropRowsFor(c, M) {
    if (!M.loaded || !window.CtrReport || typeof CtrReport.cropRows !== 'function') return [];
    try { return CtrReport.cropRows(c, M).rows || []; } catch (e) { console.warn('[FoodShield] panel crop rows failed', e); return []; }
  }
  function safe(f, args) { try { return f.apply(null, args); } catch (e) { console.warn('[FoodShield] panel block failed', e); return ''; } }

  function draw(c) {
    var sp = document.getElementById('sidepanel'); if (!sp) return;
    var el = document.getElementById('sp-brief');
    if (!el) {
      el = document.createElement('div'); el.id = 'sp-brief'; el.className = 'spb';
      var hd = sp.querySelector('.sp-header');
      if (hd && hd.nextSibling) sp.insertBefore(el, hd.nextSibling); else sp.appendChild(el);
    }
    var M = fn('ctrNowModel') ? ctrNowModel(c) : { loaded: false, F: {} };
    var rows = cropRowsFor(c, M);
    var open = sp.classList.contains('spb-open');
    el.innerHTML = safe(verdict, [c]) + safe(crops, [c, M, rows]) + safe(supply, [c, M]) + safe(prices, [c, M]) + safe(links, [c, M, rows])
      + '<button type="button" class="spb-more" aria-expanded="' + open + '">' + (open ? 'Hide detail' : 'More detail: score math, trade atlas, sources') + '</button>';
  }

  function render(c) {
    if (!c || !c.iso) return;
    var sp = document.getElementById('sidepanel'); if (!sp) return;
    sp.classList.add('spb-on'); sp.classList.remove('spb-open'); sp.scrollTop = 0;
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
    var t = e.target && e.target.closest ? e.target : null; if (!t) return;
    var mb = t.closest('#sp-brief .spb-more');
    if (mb) { var sp = document.getElementById('sidepanel'), on = sp.classList.toggle('spb-open'); mb.setAttribute('aria-expanded', on); mb.textContent = on ? 'Hide detail' : 'More detail: score math, trade atlas, sources'; return; }
    var ew = t.closest('#sp-brief [data-spb-ew]');
    if (ew && typeof _mbEW === 'function' && !(e.metaKey || e.ctrlKey || e.shiftKey || e.button)) { e.preventDefault(); _mbEW(ew.getAttribute('data-spb-ew')); }
  });

  var css = [
    '#sidepanel.spb-on:not(.spb-open)>:not(.sp-header):not(#sp-brief){display:none!important}',
    '#sidepanel.spb-on .sp-open-report{display:none}',
    '#sidepanel.spb-on .sp-eyebrow{visibility:hidden}',
    '.spb-name{margin:0 0 10px;font-size:20px;font-weight:600;color:var(--t1);line-height:1.2;padding-right:36px}',
    '.spb-name small{display:block;font-size:12px;font-weight:400;color:var(--t3);margin-top:2px}',
    '.spb{padding:2px 18px 18px;font-size:13px;line-height:1.5;color:var(--t2);min-width:0;overflow-wrap:break-word}',
    '.spb-sec{padding:14px 0 12px;border-bottom:1px solid var(--b1)}',
    '.spb-h{margin:0 0 4px;font-size:13.5px;font-weight:600;color:var(--t1)}',
    '.spb-v{display:flex;align-items:baseline;gap:12px}',
    '.spb-n{font-family:"Geist Mono",monospace;font-size:32px;font-weight:600;line-height:1;font-variant-numeric:tabular-nums}',
    '.spb-v p{margin:0;color:var(--t1);font-size:14px;line-height:1.45}',
    '.spb-ul{margin:8px 0 0;padding-left:16px}.spb-ul li{margin:2px 0}',
    '.spb-num,.spb-pc,.spb-t .num{font-family:"Geist Mono",monospace;font-variant-numeric:tabular-nums}',
    '.spb-lead{margin:0 0 8px;color:var(--t1)}',
    '.spb-t{width:100%;border-collapse:collapse;font-size:12.5px;table-layout:auto}',
    '.spb-t th{text-align:left;font-weight:500;color:var(--t3);font-size:11.5px;padding:0 8px 4px 0;border-bottom:1px solid var(--b2)}',
    '.spb-t td{padding:6px 8px 6px 0;border-bottom:1px solid var(--b1);vertical-align:top}',
    '.spb-t th:last-child,.spb-t td:last-child{padding-right:0}',
    '.spb-t .num{text-align:right;white-space:nowrap}',
    '.spb-crops td:first-child a,.spb-crops td:first-child{text-transform:none}',
    '.spb-crops tr.has-why td{border-bottom:0;padding-bottom:1px}',
    '.spb-whyrow td{color:var(--t3);font-size:12px;padding-top:0}',
    '.spb-why{display:block;color:var(--t3);font-size:12px;margin-top:1px}',
    '.spb-lv{display:inline-flex;align-items:center;gap:5px;color:var(--t1)}.spb-lv i{width:7px;height:7px;border-radius:50%}',
    '.spb-quiet{color:var(--t3)}',
    '.spb-o{display:block}.spb-pc{color:var(--t3);margin-left:2px}',
    '.spb-flag{margin-left:6px;font-size:11.5px;color:#c9a957}',
    '.spb-note,.spb-wait{margin:6px 0 0;font-size:12px;color:var(--t3)}',
    '.spb-src{margin:8px 0 0;font-size:11.5px;color:var(--t-meta,#8a887e);display:flex;align-items:baseline;gap:6px}',
    '.spb-mk{flex:none;display:inline-block;width:12px;height:0;border-top:2px solid currentColor;transform:translateY(-3px)}',
    '.spb-mk.is-modelled{border-top-style:dashed}',
    '.spb-mk.is-published{height:7px;border:1px solid currentColor;background:repeating-linear-gradient(45deg,currentColor 0 1px,transparent 1px 3px);transform:none}',
    '.spb a.fs-ent,.spb-o a{color:inherit;text-decoration:none;border-bottom:1px solid var(--b2)}',
    '.spb a.fs-ent:hover,.spb-o a:hover{border-bottom-color:currentColor}',
    '.spb-links{display:flex;flex-wrap:wrap;gap:6px 16px;padding:14px 0 2px;font-size:13px}',
    '.spb-l{color:var(--accent);text-decoration:none;border-bottom:1px solid transparent}',
    '.spb-l:hover,.spb-l:focus-visible{border-bottom-color:currentColor}',
    '.spb a.spb-l.fs-ent{color:var(--accent);border-bottom-color:transparent}.spb a.spb-l.fs-ent:hover{border-bottom-color:currentColor}',
    '.spb-l.is-main{font-weight:600}',
    '.spb-more{display:block;margin-top:14px;padding:4px 0;background:none;border:0;color:var(--t3);font:inherit;font-size:12px;cursor:pointer;text-decoration:underline;text-underline-offset:3px}',
    '.spb-more:hover{color:var(--t1)}'
  ].join('\n');
  var st = document.createElement('style'); st.id = 'spb-css'; st.textContent = css; document.head.appendChild(st);

  window.FSCtryPanel = { render: render };
})();
