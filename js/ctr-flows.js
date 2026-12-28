/* Country & Flows: the Imports and exports block (r10, 21 Dec 2026). Loaded after js/ctr-flowmap.js and attaches its
   flow functions to window.CtrFlowMap (diagram, bands, flowSource, allTable, tradedKeys), so js/ctr-report.js is unchanged.

   One vintage per row. A row's total is the FAOSTAT Detailed Trade Matrix total for the year its partners come from.
   r10 fix: FSTrade.row() raised the total to the USDA PSD figure whatever its year. PSD is a market year (2026 here, the
   partners are 2024) and counts wheat products (flour, pasta) as wheat, so Egypt showed 1.7 million MT of wheat exports
   (FAOSTAT: 1.4 kt; the flour sits in its own row, 1.2 million MT) and the whole gap was drawn as "not traced".
   Since 21 Dec 2026 that rule lives in FSTrade.row() itself (r.useBench), so every caller gets it: the PSD total is used
   only for imports in the SAME year as the partner data, or where FAOSTAT has no row at all; exports never take it.
   Otherwise it is shown as a separate line, never mixed into the bands.

   Bands: up to four named partners, then "Other partners" (importer-reported or unlisted), then "Other, partner-reported"
   (the partner's own report of the flow), then "not traced" (a same-year USDA total less the partner flows on record;
   a FAOSTAT total above its listed partners is reported trade and goes to "Other partners").
   Solid = reported, dashed = partner-reported or modelled, hatch = not traced. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[–—]/g, '-').replace(/[&<>"']/g, function (x) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]; }); };
  var EX_GATE = 0.05, NAMED = 4;
  var isPR = function (p) { return p.kind === 'mirror'; };
  var isMod = function (p) { return p.kind === 'modelled'; };
  var sum = function (a) { return a.reduce(function (s, p) { return s + p.t; }, 0); };

  /* One commodity in one direction, in one vintage. Returns null when there is nothing to draw. */
  function flowRow(r) {
    if (!r) return null;
    var parts = r.partners.filter(function (p) { return p.t > 0; }).slice().sort(function (a, b) { return b.t - a.t; });
    var listed = sum(parts), rep = r.rep || 0, useBench = !!r.useBench;
    var fromTm = parts.some(function (p) { return p.src === 'faostat_tm'; }) || (!parts.length && rep > 0);
    var T = Math.max(rep, listed, useBench ? r.bench : 0);
    if (!(T > 0)) return null;
    var year = r.year;
    /* Shares are stated when the flow is mostly the country's own report (not partner-reported) and, against a same-year
       USDA total, the partners on record cover half of it or more. Rows built from the curated atlas keep FSTrade's gate. */
    var prT = sum(parts.filter(isPR));
    /* Only the sellers reported it, but USDA counts about the same total: then the list is whole and shares can be stated. */
    var checked = !useBench && r.covBasis === 'psd' && r.cov >= 0.9;
    var canState = checked || (fromTm ? (listed > 0 && prT / listed <= 0.5 && (!useBench || Math.max(rep, listed) / T >= 0.5)) : !!r.canState);
    return { key: r.key, label: r.label, dir: r.dir, t: T, rep: rep, year: year, partners: parts, canState: canState, fromTm: fromTm,
      useBench: useBench, bench: r.bench, benchYear: r.benchYear, untraced: useBench ? Math.max(0, T - Math.max(rep, listed)) : 0,
      unlisted: Math.max(0, rep - listed), gap: r.gap || [],
      /* This country filed nothing: the total is what its partners reported, so a lower bound, and no partner has a known share of it. */
      low: fromTm && !useBench && !checked && listed > 0 && prT >= listed - 0.5, src: r };
  }
  /* The current season's total from USDA, beside the bar and never in it: the bar is the last year with partners on record. */
  function nowOf(c, r) {
    var dir = r.dir === 'export' ? 'exports_kt' : 'imports_kt', x = { palmoil: 'palm_oil', sugar: 'sugar' }[r.key], m = x && typeof LIVE !== 'undefined' && ((LIVE.psd_more || {})[c.iso] || {})[x];
    var b = m && m.quality_flag !== 'stale' && m[dir] > 0 ? { t: m[dir] * 1000, year: m.year } : r.bench > 0 ? { t: r.bench, year: r.benchYear } : null;
    return b && (+b.year > +r.year || !r.partners.length) ? { t: b.t, season: CtrScore.season(b.year) } : null;
  }
  /* One source and one year per bar (26 Dec 2026). FSTrade scales the FAOSTAT partners down to make room for an exporter it adds from the
     hand-made atlas (Russian wheat to Algeria), so a bar labelled FAOSTAT showed MT that nobody reported. Here the FAOSTAT row stands as published;
     an exporter it cannot see is named in r.gap, with the atlas share beside it as a modelled figure that is never drawn. */
  function oneSource(c, r) {
    var tm = typeof countryTrade === 'function' ? countryTrade(c.iso) : null, tr = ((tm && tm[r.dir === 'export' ? 'exp' : 'imp']) || {})[r.key];
    if (!tr || !(tr.t > 0) || !(tr.partners || []).length) return r;
    var gap = (r.dir === 'import' && tr.mix_incomplete || []).map(function (iso) {
      var p = r.partners.filter(function (x) { return x.iso === iso && isMod(x); })[0];
      return { name: _nameFromISO(iso), est: p ? p.t / r.t : null };
    });
    if (!r.partners.some(function (p) { return p.kind === 'curated' || isMod(p); })) return Object.assign({}, r, { gap: gap });
    return Object.assign({}, r, { gap: gap, rep: tr.t, year: tr.year, partners: tr.partners.map(function (p) { return { iso: p.iso, name: _nameFromISO(p.iso), t: p.t, kind: p.basis === 'mirror' ? 'mirror' : 'reported', src: 'faostat_tm', year: tr.year }; }) });
  }
  /* Every row this way, re-totalled and sorted by volume. */
  function rowsOf(c, dir) {
    var T = window.FSTrade; if (!T || !T.ready(c.iso)) return [];
    return T.rows(c, dir).map(function (r) { var f = flowRow(oneSource(c, r)); if (f) f.now = nowOf(c, r); return f; }).filter(Boolean).sort(function (a, b) { return b.t - a.t; });
  }
  function pick(c) {
    var im = rowsOf(c, 'import'), ex = rowsOf(c, 'export');
    var total = sum(im), exTotal = sum(ex);
    return { imports: im.slice(0, 4), exports: (!exTotal || exTotal < total * EX_GATE) ? [] : ex.slice(0, 2), allIm: im, allEx: ex };
  }
  /* The bands of one row; they always add up to the row total. */
  function bands(r) {
    if (r && !r.src && r.partners) r = Object.assign({ fromTm: false, unlisted: 0, untraced: 0, canState: true, useBench: true }, r, { untraced: Math.max(0, r.t - sum(r.partners)) });
    var out = [], other = { name: 'Other partners', kind: 'reported', t: 0, other: true, n: 0 }, otherPR = { name: 'Other, by partners', kind: 'mirror', t: 0, other: true, n: 0 },
      otherMod = { name: 'Other, modelled', kind: 'modelled', t: 0, other: true, n: 0 }, left = r.t;
    r.partners.forEach(function (p, i) {
      var t = Math.min(left, p.t); left -= t; if (!(t > 0)) return;
      if (i < NAMED && (i === 0 || t >= r.t * 0.02)) { out.push(Object.assign({}, p, { t: t })); return; }
      var o = isPR(p) ? otherPR : isMod(p) ? otherMod : other; o.t += t; o.n++;
    });
    /* The matrix lists its top eight partners; its total covers them all. The rest is reported, not untraced. Hatch
       ("not traced") only for a same-year USDA total above the reported flows; any other gap is reported trade. */
    var unl = Math.min(left, r.unlisted || 0); if (unl > 0) { other.t += unl; other.unl = true; left -= unl; }
    if (left > 0.5 && !r.useBench) { other.t += left; other.unl = true; left = 0; }
    [other, otherPR, otherMod].forEach(function (o) { if (o.t > 0) out.push(o); });
    if (left > 0.5) out.push({ name: 'not traced', kind: 'untraced', t: left });
    return out;
  }
  function flagFor(M, r, p) {
    if (r.dir === 'export' || !p.iso) return null;
    var f = (M.flagged || []).find(function (x) { return x.iso === p.iso; });
    var item = f && f.items.find(function (x) { return x.dep.key === r.key; }), of = function (t) { return item && item.flags.find(function (x) { return x.type === t; }); };
    var m = of('measure'), w = of('weather'), cap = function (s) { return String(s || '').replace(/^./, function (x) { return x.toUpperCase(); }); };
    /* The level of the whole crop there, as in "What could interrupt it"; the level of one region only where the crop as a whole has none. */
    var n = window.FSEffect && FSEffect.flagged ? FSEffect.flagged(function (x) { return x.iso === p.iso && FSCrop.commodityKey(x.crop) === r.key; })[0] : null, lv = n ? n.level : w ? w.level || 'watch' : '';
    if (!lv && !m) return null;
    var t = [n ? cap((FSCrop.word || {})[lv] || lv) + (n.effect.flagged_share_pct ? ', ' + n.effect.flagged_share_pct + '% of its crop area at Early sign or higher' : '') : w ? cap((FSCrop.word || {})[lv] || lv) + (w.area ? ' in ' : ': ') + String(w.area || w.reason || 'weather').replace(/\s*\(.*$/, '') : '', m ? m.measure || 'export measure' : ''].filter(Boolean).join('; ');
    return { measure: !!m, lv: lv, text: cap(t), mark: (lv && window.FSWarnMap ? FSWarnMap.icon(lv, 13) : '') + (m && typeof distIconSVG === 'function' ? '<i class="fb-xm">' + distIconSVG('restriction', 13) + '</i>' : '') };
  }
  var kt = function (t) { return window.FSTrade ? FSTrade.kt(t) : (Math.round(t / 1000) * 1000).toLocaleString('en-GB') + ' MT'; };
  var pct = function (v) { return window.FSTrade ? FSTrade.pct(v) : Math.round(v * 100) + '%'; };
  var dirWord = function (r) { return r.dir === 'export' ? 'exports' : 'imports'; };

  /* "Egypt imports 13.1 million MT of wheat; 69% comes from Russia." The top row by volume on each side. */
  function answer(c, pk) {
    var out = [], im = pk.imports[0], ex = pk.exports[0];
    /* two vintages in one sentence, each with its own date */
    var two = function (r, verb, noun) {
      var q = r.partners[0];
      return ' ' + kt(r.now.t) + ' in ' + r.now.season + ' (USDA forecast)' + (q ? r.canState ? '; ' + pct(q.t / r.t) + ' ' + verb + ' ' + (/^(United |Netherlands|Philippines)/.test(q.name) ? 'the ' : '') + esc(q.name) + ' in ' + esc(r.year) : '; the largest ' + noun + ' on record in ' + esc(r.year) + ' is ' + esc(q.name) + ' (' + kt(q.t) + ')' : '') + '.';
    };
    if (im && im.now) out.push(esc(c.name) + ' imports' + two(im, 'came from', 'supplier').replace(' in ', ' of ' + esc(im.label.toLowerCase()) + ' in '));
    else if (im) {
      var p = im.partners[0];
      out.push(esc(c.name) + ' imported ' + (im.low ? 'at least ' : '') + kt(im.t) + ' of ' + esc(im.label.toLowerCase()) + (im.year ? ' in ' + esc(im.year) : '')
        + (p && im.canState ? '; ' + pct(p.t / im.t) + ' came from ' + (/^(United |Netherlands|Philippines)/.test(p.name) ? 'the ' : '') + esc(p.name) + (isMod(p) ? ' (modelled)' : '') : p ? '; the largest supplier on record is ' + esc(p.name) + ' (' + kt(p.t) + ')' : '') + '.');
    }
    if (ex) {
      var q = ex.partners[0];
      if (ex.now) out.push((im ? 'Its' : esc(c.name) + '\'s') + ' largest export is ' + esc(ex.label.toLowerCase()) + ',' + two(ex, 'went to', 'buyer'));
      else out.push((im ? 'Its' : esc(c.name) + '\'s') + ' largest export was ' + esc(ex.label.toLowerCase()) + ', ' + (ex.low ? 'at least ' : '') + kt(ex.t) + (ex.year ? ' in ' + esc(ex.year) : '') + (q && ex.canState ? '; ' + pct(q.t / ex.t) + ' went to ' + (/^(United |Netherlands|Philippines)/.test(q.name) ? 'the ' : '') + esc(q.name) : q ? '; the largest buyer on record is ' + esc(q.name) + ' (' + kt(q.t) + ')' : '') + '.');
    }
    /* A net exporter (exports outweigh imports by tonnes) leads with its exports. */
    if (out.length === 2 && sum(pk.allEx || []) > sum(pk.allIm || [])) out = [out[1].replace(/^Its largest export/, esc(c.name) + '\'s largest export'), 'It ' + out[0].slice(esc(c.name).length + 1)];
    return out.join(' ');
  }
  /* Source and year of one block. */
  function srcLine(c, r) {
    if (r.useBench && !r.rep && !r.partners.length) return 'USDA PSD, market year ' + esc(r.year) + '; no partner reported it';
    var who = r.partners.length && !r.partners.some(function (p) { return !isPR(p); }) ? 'reported by its partners' : 'reported by ' + esc(c.name);
    var s = 'FAOSTAT ' + esc(r.year || '(year unavailable)') + ', ' + who;
    if (r.useBench) s += '; total from USDA PSD ' + esc(r.benchYear);
    else if (r.now) s += '. USDA forecast for ' + r.now.season + ': ' + kt(r.now.t);
    return s;
  }
  function band(r, p, max, M) {
    var ut = p.kind === 'untraced', share = r.canState || ut ? pct(p.t / r.t) : '';
    var w = Math.max(0.6, p.t / max * 100), flag = flagFor(M, r, p);
    var cls = 'fb-row' + (ut ? ' is-ut' : isPR(p) ? ' is-pr' : isMod(p) ? ' is-mod' : '') + (p.other ? ' is-other' : '');
    /* A row reported only by partners says so once, in its source line; mixed rows tag each partner-reported band. */
    var allPR = r.partners.length && r.partners.every(isPR);
    var tag = !p.other && isPR(p) && !allPR ? ' <span class="fb-tag">partner-reported</span>' : !p.other && isMod(p) ? ' <span class="fb-tag">modelled</span>' : '';
    var name = p.name;
    var tip = name + ': ' + kt(p.t).replace(/&lt;/g, '<') + (share ? ', ' + share : '') + (ut ? ' (USDA total less the partner flows on record)' : isPR(p) ? ' (the partner\'s own report)' : '');
    return '<li class="' + cls + '" title="' + esc(tip) + '" data-tonnes="' + Math.round(p.t) + '" data-staple="' + esc(r.key) + '" data-direction="' + esc(r.dir) + '">'
      + '<span class="fb-n">' + esc(name) + tag + '</span>'
      + '<span class="fb-b"><i style="width:' + w.toFixed(2) + '%"></i>' + '</span>'
      + '<span class="fb-v">' + kt(p.t) + (share ? '<span class="fb-s">' + share + '</span>' : '') + '</span>'
      + (flag ? '<a class="fb-f" href="#ctr-s-stress">' + flag.mark + esc(flag.text) + '</a>' : '') + '</li>';
  }
  function block(c, r, max, M) {
    var bs = bands(r);
    return '<div class="fb-blk"><div class="fb-h"><b>' + esc(r.label) + '</b><span class="fb-t">' + kt(r.t) + ' ' + (r.dir === 'export' ? 'exported' : 'imported') + '</span></div>'
      + '<ul class="fb-list">' + bs.map(function (p) { return band(r, p, max, M); }).join('') + '</ul>'
      + '<p class="fb-src">' + srcLine(c, r) + (r.canState ? '' : '. No shares: most of this flow is reported only by partners' + (r.low ? ', so the total is a lower bound' : '')) + '.</p></div>';
  }
  function side(c, list, M, title) {
    if (!list.length) return '';
    var max = Math.max.apply(null, list.map(function (r) { return r.t; }));
    /* Phones keep the page short: the first two crops per side open, the rest in a fold. */
    var open = typeof window.innerWidth === 'number' && window.innerWidth <= 719 ? 2 : 4, b = list.map(function (r) { return block(c, r, max, M); });
    return '<div class="fb-side"><h4 class="fb-side-h">' + title + '</h4>' + b.slice(0, open).join('')
      + (b.length > open ? '<details class="ctr-more fb-more"><summary>' + (b.length - open) + ' more ' + (list[0].dir === 'export' ? 'exports' : 'imports') + '</summary>' + b.slice(open).join('') + '</details>' : '') + '</div>';
  }
  function diagram(c, M) {
    var pk = pick(c);
    if (!pk.imports.length && !pk.exports.length) return '<p class="ctr-note">No recorded trade rows for ' + esc(c.name) + '.</p>';
    var all = pk.imports.concat(pk.exports), anyUt = all.some(function (r) { return bands(r).some(function (p) { return p.kind === 'untraced'; }); });
    var anyPR = all.some(function (r) { return r.partners.some(isPR); });
    var key = '<p class="fb-key"><span><i class="k-rep"></i>Reported</span>' + (anyPR ? '<span><i class="k-pr"></i>Partner-reported</span>' : '')
      + (anyUt ? '<span><i class="k-ut"></i>Not traced: the USDA total less the partner flows on record</span>' : '') + '<span>Bar length = volume in MT, on one scale per side</span></p>';
    return '<p class="ctr-lead fb-ans">' + answer(c, pk) + '</p>'
      + '<div class="fb-grid' + (pk.exports.length ? '' : ' is-one') + '">' + side(c, pk.imports, M, 'Imports, largest first') + side(c, pk.exports, M, 'Exports, largest first') + '</div>' + key;
  }
  /* Where the drawn figures come from, for "How this is built". */
  function flowSource(c) {
    var T = window.FSTrade; if (!T || !T.ready(c.iso)) return '';
    var pk = pick(c), all = pk.imports.concat(pk.exports), yrs = [], mod = [];
    all.forEach(function (r) { if (r.year && yrs.indexOf(r.year) < 0) yrs.push(r.year); r.partners.forEach(function (p) { if (isMod(p) && mod.indexOf(p.note || p.src) < 0) mod.push(p.note || p.src); }); });
    return 'FAOSTAT Detailed Trade Matrix ' + (yrs.sort().join(', ') || '(year unavailable)') + ', MT. USDA season totals stand beside the bars above, not in this table; '
      + 'a different market year is shown beside the row, not mixed in. Partner-reported = the partner\'s own report of the flow.' + (mod.length ? ' Modelled partners from ' + mod.join('; ') + '.' : '');
  }
  function tradedKeys(c) {
    var k = []; ['import', 'export'].forEach(function (d) { rowsOf(c, d).forEach(function (r) { if (k.indexOf(r.key) < 0) k.push(r.key); }); });
    return k;
  }
  function allTable(c) {
    var rows = rowsOf(c, 'import').concat(rowsOf(c, 'export')).sort(function (a, b) { return b.t - a.t; });
    if (!rows.length) return '<p class="ctr-note">No recorded trade rows.</p>';
    var years = []; rows.forEach(function (r) { if (r.year && years.indexOf(r.year) < 0) years.push(r.year); });
    return '<div class="ctr-tbl-wrap"><table class="cf-all"><thead><tr><th>Commodity</th><th>Flow</th><th>Volume</th><th>Largest partner</th></tr></thead><tbody>'
      + rows.map(function (r) {
        var p = r.partners[0], q = p ? (isPR(p) ? ' (partner-reported)' : isMod(p) ? ' (modelled)' : '') : '';
        return '<tr><td>' + esc(r.label) + '</td><td>' + (r.dir === 'export' ? 'Export' : 'Import') + '</td><td>' + (r.low ? 'at least ' : '') + kt(r.t) + '</td><td>' + (p ? esc(p.name) + ' ' + (r.canState ? pct(p.t / r.t) : kt(p.t)) + esc(q) : 'not recorded') + '</td></tr>';
      }).join('') + '</tbody></table></div><p class="ctr-note">FAOSTAT ' + esc(years.sort().join(', ') || '(year unavailable)') + ', MT. A share is shown only where the flow is mostly the country\'s own report; otherwise the partner shows MT.</p>';
  }
  var api = { flagFor: flagFor, flowRow: flowRow, rows: rowsOf, pick: pick, bands: bands, answer: answer, diagram: diagram, flowSource: flowSource, tradedKeys: tradedKeys, allTable: allTable };
  window.CtrFlows = api;
  if (window.CtrFlowMap) ['diagram', 'bands', 'flowSource', 'tradedKeys', 'allTable'].forEach(function (k) { window.CtrFlowMap[k] = api[k]; });
})();
