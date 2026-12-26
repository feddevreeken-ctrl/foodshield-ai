/* Trade with coverage first (2026-12-20). One read of "what a country imports and from whom" for the map side panel,
   the trade flow atlas, FSSatCrops.now()'s Food supply line, the Risks chokepoints and the Country & Flows report.
   Rule: a partner share is stated as fact only when the partners we can see explain at least COV_MIN of the imports.
     - Benchmark: USDA PSD imports (or exports) for the crops PSD covers; else the importer's own FAOSTAT declaration
       (FAOSTAT then holds the importer's whole reported total, so coverage is complete by construction).
     - Exporter-only (mirror) records with no USDA benchmark: coverage unknown, partners shown as "reported only".
     - Partners: curatedPartners() (index.html) where the commodity is curated: the FAOSTAT matrix, with the curated
       atlas filling exporters FAOSTAT cannot see (Russia since 2022); else the matrix row as filed.
   Basis per partner: reported (importer's declaration), mirror (exporter's declaration), curated (a published figure
   in the curated atlas) or modelled (a curated route with a stated basis, drawn dashed).
   Globals from index.html: countryTrade, curatedPartners, _curatedKey, LIVE.psd, _EU27_ISO, _nameFromISO, fsCountryLink,
   fsCropLink, _ctrKt. Exposes window.FSTrade. */
(function () {
  'use strict';
  var COV_MIN = 0.5;
  var fx = function (n) { return typeof window[n] === 'function' ? window[n] : null; };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; }); };
  /* Matrix keys as chips: [label, group]. vegoils is the sum of the three oils listed apart, cassava sits inside roots,
     so both are left out to keep "All" a sum without double counting. Fertilizers are not food. */
  var META = {
    wheat: ['Wheat', 'Staples'], maize: ['Maize', 'Staples'], rice: ['Rice', 'Staples'], sorghum: ['Sorghum', 'Staples'],
    millet: ['Millet', 'Staples'], barley: ['Barley', 'Staples'], procgrains: ['Flour', 'Staples'], roots: ['Cassava and roots', 'Staples'],
    potatoes: ['Potatoes', 'Staples'], frozenpotato: ['Frozen potatoes', 'Staples'],
    palmoil: ['Palm oil', 'Oils'], soyoil: ['Soybean oil', 'Oils'], sunoil: ['Sunflower oil', 'Oils'], rapeoil: ['Rapeseed oil', 'Oils'],
    oliveoil: ['Olive oil', 'Oils'], coconutoil: ['Coconut oil', 'Oils'], soybeans: ['Soybeans', 'Oils'], groundnuts: ['Groundnuts', 'Oils'],
    sesame: ['Sesame', 'Oils'], feedcake: ['Oilseed cake', 'Oils'],
    sugar: ['Sugar', 'Sugar'],
    pulses: ['Pulses', 'Protein'], beef: ['Beef', 'Protein'], poultry: ['Poultry', 'Protein'], pork: ['Pork', 'Protein'],
    sheepgoat: ['Sheep and goat meat', 'Protein'], offal: ['Offal', 'Protein'], dairy: ['Dairy', 'Protein'], eggs: ['Eggs', 'Protein'],
    coffee: ['Coffee', 'Other'], tea: ['Tea', 'Other'], cocoa: ['Cocoa', 'Other'], bananas: ['Bananas', 'Other'], citrus: ['Citrus', 'Other'],
    apples: ['Apples', 'Other'], grapes: ['Grapes', 'Other'], wine: ['Wine', 'Other'], nuts: ['Tree nuts', 'Other'], spices: ['Spices', 'Other'],
    vegetables: ['Vegetables', 'Other'],
    pears: ['Pears', 'Other'], strawberries: ['Strawberries', 'Other'], mangoes: ['Mangoes', 'Other'], pineapples: ['Pineapples', 'Other'],
    coconuts: ['Coconuts', 'Other'], dates: ['Dates', 'Other'],
    cashews: ['Cashews', 'Other'], lemons_limes: ['Lemons and limes', 'Other'], grapefruit: ['Grapefruit', 'Other']
  };
  /* Already inside nuts or citrus: a row can be asked for by name, but lists and "All" leave it out. */
  var PART = { cashews: 1, lemons_limes: 1, grapefruit: 1 };
  var GROUPS = ['Staples', 'Oils', 'Sugar', 'Protein', 'Other'];
  var PSD = { wheat: 'wheat', maize: 'corn', rice: 'rice', soybeans: 'soybeans', barley: 'barley', sorghum: 'sorghum', millet: 'millet' };
  var KIND_WORD = { reported: 'reported by the importer', mirror: 'reported by the exporter (mirror)', curated: 'published figure, curated atlas', modelled: 'modelled route' };
  var KIND_WORD_X = { reported: 'reported by the exporter', mirror: 'reported by the buyer (mirror)', curated: KIND_WORD.curated, modelled: KIND_WORD.modelled };

  function keyOf(x) {
    if (!x) return null;
    var s = String(x).toLowerCase().trim();
    if (META[s]) return s;
    for (var k in META) if (META[k][0].toLowerCase() === s) return k;
    if (/sunflower/.test(s)) return 'sunoil';
    if (/rapeseed|canola/.test(s)) return 'rapeoil';
    if (/soybean oil|soy oil/.test(s)) return 'soyoil';
    if (/flour|pasta|malt/.test(s)) return 'procgrains';
    if (/cassava|root/.test(s)) return 'roots';
    var ck = fx('_curatedKey') ? _curatedKey(x) : null;
    if (ck === 'vegoils') return 'sunoil';
    return ck && META[ck] ? ck : null;
  }
  var label = function (k) { return META[k] ? META[k][0] : String(k || '').replace(/^./, function (m) { return m.toUpperCase(); }); };
  var group = function (k) { return META[k] ? META[k][1] : 'Other'; };
  var nameOf = function (iso) { return iso === 'EU' ? 'European Union' : ((fx('_nameFromISO') && _nameFromISO(iso)) || iso); };
  function cty(c) { return typeof c === 'string' ? (fx('byISO') ? byISO(c) : { iso: c, name: c }) : c; }
  function ready(iso) { return fx('countryTrade') ? countryTrade(iso) !== undefined : false; }

  /* The site-wide PSD cutoff (js/fdrs.js): older rows are relics (1991 Jordan sorghum), never a benchmark. */
  function psdMinYear() { return (window.FoodShieldScore && FoodShieldScore.PSD_MIN_YEAR) || 2022; }
  function psdT(iso, key, dir) {
    var k = PSD[key];
    if (!k || (typeof _EU27_ISO !== 'undefined' && _EU27_ISO.has(iso))) return null;
    var p = (((typeof LIVE !== 'undefined' && LIVE.psd) || {})[iso] || {})[k];
    if (!p || !(p.year >= psdMinYear())) return null;
    var v = dir === 'export' ? p.exports_kt : p.imports_kt;
    return v > 0 ? { t: v * 1000, year: p.year } : null;
  }
  function kindOf(r) {
    if (r.src === 'faostat_tm') return r.kind === 'mirror' ? 'mirror' : 'reported';
    return r.obs ? 'curated' : 'modelled';
  }
  /* One commodity: partners, totals, coverage. */
  function row(c, keyOrLabel, dir) {
    c = cty(c); dir = dir === 'export' ? 'export' : 'import';
    var key = keyOf(keyOrLabel); if (!c || !key) return null;
    var tm = fx('countryTrade') ? countryTrade(c.iso) : null;
    var side = tm && tm[dir === 'export' ? 'exp' : 'imp'];
    var tr = side && side[key];
    var src = null;
    if (fx('curatedPartners') && fx('_curatedKey') && _curatedKey(key) === key) { try { src = curatedPartners(c, key, dir); } catch (e) { src = null; } }
    var parts;
    if (src && src.length) parts = src.map(function (r) { return { iso: r.iso, name: nameOf(r.iso) || r.name, t: (r.kt || 0) * 1000, kind: kindOf(r), src: r.src, note: r.note || '', year: r.year || (tr && tr.year) }; });
    else parts = ((tr && tr.partners) || []).map(function (p) { return { iso: p.iso, name: nameOf(p.iso), t: p.t, kind: p.basis === 'mirror' ? 'mirror' : 'reported', src: 'faostat_tm', note: '', year: tr.year }; });
    parts = parts.filter(function (p) { return p.t > 0 && p.iso; }).sort(function (a, b) { return b.t - a.t; });
    var rep = tr ? (tr.t || 0) : 0, bench = psdT(c.iso, key, dir);
    var sumP = parts.reduce(function (s, p) { return s + p.t; }, 0);
    /* The matrix lists the top eight partners only; its row total covers every partner. Where the rows are the matrix's,
       observed tonnes = the row total less any curated exporter added as modelled. */
    var modT = parts.reduce(function (s, p) { return s + (p.kind === 'modelled' ? p.t : 0); }, 0);
    var fromTm = parts.some(function (p) { return p.src === 'faostat_tm'; });
    var obsT = fromTm ? Math.max(0, rep - modT) : parts.reduce(function (s, p) { return s + (p.kind === 'modelled' ? 0 : p.t); }, 0);
    if (fromTm) sumP = Math.max(sumP, rep);
    /* PSD is a market year and counts flour and pasta as wheat; FAOSTAT is a calendar year. The PSD total counts only
       for imports in the same year as the partner data, or where FAOSTAT has no row and no partner at all. Otherwise
       it rides along as bench/benchYear, shown beside the row, and t and cov stay on the FAOSTAT basis (r10). */
    var listed = parts.reduce(function (s, p) { return s + p.t; }, 0);
    var useBench = !!(bench && dir === 'import' && ((tr && +bench.year === +tr.year) || (!rep && !listed)));
    var total = useBench ? Math.max(bench.t, sumP) : Math.max(rep, sumP);
    if (!(total > 0)) return null;
    var mirrorT = parts.reduce(function (s, p) { return s + (p.kind === 'mirror' ? p.t : 0); }, 0);
    var cov, covBasis;
    if (useBench) { cov = Math.min(1, obsT / bench.t); covBasis = 'psd'; }
    else if (sumP && mirrorT / sumP <= 0.5 && !parts.some(function (p) { return p.kind === 'modelled' || p.kind === 'curated'; })) { cov = 1; covBasis = 'importer'; }
    /* Only the sellers reported it: USDA's import figure, of a year close by, then says how much of the trade the list holds (Botswana maize: 317,000 MT listed, 275,000 in the USDA season). */
    else if (dir === 'import' && bench && bench.t > 0 && sumP && listed && !(tr && (tr.mix_incomplete || []).length) && !parts.some(function (p) { return p.kind === 'modelled' || p.kind === 'curated'; })) { cov = Math.min(1, obsT / bench.t); covBasis = 'psd'; }
    else { cov = null; covBasis = null; }
    parts.forEach(function (p) { p.share = total > 0 ? p.t / total : 0; });
    return { key: key, label: label(key), group: group(key), dir: dir, year: (tr && tr.year) || (parts[0] && parts[0].year) || (useBench ? bench.year : null),
      t: total, rep: rep, bench: bench ? bench.t : null, benchYear: bench ? bench.year : null, useBench: useBench, partners: parts, obsT: obsT,
      cov: cov, covBasis: covBasis, repCov: useBench ? Math.min(1, rep / bench.t) : null,
      canState: cov != null && cov >= COV_MIN, curated: !!(src && src._source === 'atlas') || parts.some(function (p) { return p.kind === 'curated' || p.kind === 'modelled'; }) };
  }
  /* Every commodity the country trades this way: the matrix keys plus PSD staples with no matrix row. */
  function rows(c, dir) {
    c = cty(c); dir = dir === 'export' ? 'export' : 'import'; if (!c) return [];
    var tm = fx('countryTrade') ? countryTrade(c.iso) : null;
    var side = (tm && tm[dir === 'export' ? 'exp' : 'imp']) || {};
    var keys = {};
    Object.keys(side).forEach(function (k) { if (META[k] && !PART[k]) keys[k] = 1; });
    if (side.vegoils && !side.sunoil && !side.rapeoil && !side.soyoil) keys.sunoil = 1;
    if (side.cassava && !side.roots) keys.roots = 1;
    Object.keys(PSD).forEach(function (k) { if (psdT(c.iso, k, dir)) keys[k] = 1; });
    return Object.keys(keys).map(function (k) { return row(c, k, dir); }).filter(Boolean).sort(function (a, b) { return b.t - a.t; });
  }
  /* "All": every commodity summed by partner, in tonnes. Coverage = traced tonnes over all tonnes; a row whose total is
     unchecked (exporters' records only) counts as not traced, the same rule as its own row. */
  function all(c, dir, only) {
    var R = rows(c, dir).filter(function (r) { return !only || only.indexOf(r.key) >= 0; }); if (!R.length) return null;
    var by = {}, total = 0, obs = 0, unknownT = 0;
    R.forEach(function (r) {
      total += r.t; obs += r.cov == null ? 0 : r.obsT;
      if (r.cov == null) unknownT += r.t;
      r.partners.forEach(function (p) {
        var b = by[p.iso] || (by[p.iso] = { iso: p.iso, name: p.name, t: 0, obsT: 0, kinds: {}, items: [] });
        b.t += p.t; if (p.kind !== 'modelled') b.obsT += p.t; b.kinds[p.kind] = (b.kinds[p.kind] || 0) + p.t;
        b.items.push({ label: r.label, key: r.key, t: p.t });
      });
    });
    var parts = Object.keys(by).map(function (k) { var b = by[k];
      b.kind = Object.keys(b.kinds).sort(function (x, y) { return b.kinds[y] - b.kinds[x]; })[0];
      if (b.obsT >= b.t / 2 && b.kind === 'modelled') b.kind = 'curated';
      b.share = total > 0 ? b.t / total : 0; b.items.sort(function (x, y) { return y.t - x.t; }); return b; })
      .sort(function (a, b) { return b.t - a.t; });
    var cov = total > 0 ? Math.min(1, obs / total) : null;
    return { key: null, label: only ? 'Staples' : 'All food', dir: R[0].dir, year: R[0].year, t: total, partners: parts, obsT: obs, cov: cov, covBasis: 'mixed',
      unknownShare: total > 0 ? unknownT / total : 0, rows: R, canState: cov != null && cov >= COV_MIN,
      benched: R.filter(function (r) { return r.covBasis === 'psd'; }).map(function (r) { return r.label.toLowerCase(); }) };
  }

  /* ── Copy ── */
  var dash = function (t) { return String(t || '').replace(/\s*[\u2014\u2013\u2212]\s*/g, ' - '); };
  var pct = function (v) { return (v > 0 && v < 0.005 ? '<1' : Math.round(v * 100)) + '%'; };
  var kt = function (t) { return fx('_ctrKt') ? _ctrKt(t / 1000) : (t >= 1e6 ? (t / 1e6).toFixed(1) + ' million MT' : (Math.round(t / 1e3) * 1000).toLocaleString('en-GB') + ' MT'); };
  var ctyA = function (iso, nm) { return fx('fsCountryLink') && iso !== 'EU' ? fsCountryLink(iso, nm) : esc(nm); };
  var cropA = function (k, l) { return fx('fsCropLink') ? fsCropLink(k, l) : esc(l); };
  /* "covers 63% of wheat imports (USDA PSD)" or "coverage unknown". */
  function covText(r) {
    if (!r) return '';
    var what = r.key ? r.label.toLowerCase() + ' ' + (r.dir === 'export' ? 'exports' : 'imports') : 'food ' + (r.dir === 'export' ? 'exports' : 'imports');
    if (r.cov == null) return 'coverage unknown: only exporters reported these ' + what;
    if (r.covBasis === 'importer') return (r.dir === 'export' ? 'the exporter' : 'the importer') + ' reported its own total';
    if (r.covBasis === 'psd') return 'known partners cover ' + pct(r.cov) + ' of ' + what + ' (USDA PSD ' + kt(r.bench) + ')';
    return 'known partners cover ' + pct(r.cov) + ' of ' + what;
  }
  /* Partner list as one line. canState: "Russia 63%, EU 15% (modelled)"; else "reported only: Romania 66 kt". */
  function partnerLine(r, n) {
    n = n || 2; if (!r) return '';
    var ps = r.partners.filter(function (p, i) { return i === 0 || p.t >= 0.01 * r.t; }).slice(0, n);
    if (!ps.length) return '<span class="ft-q">partners not reported</span>';
    if (r.canState) return ps.map(function (p) { return '<span class="ft-p' + (p.kind === 'modelled' ? ' is-mod' : '') + '">' + ctyA(p.iso, p.name) + ' <span class="ft-n">' + pct(p.share) + '</span>' + (p.kind === 'modelled' ? ' <span class="ft-q">modelled</span>' : '') + '</span>'; }).join('');
    return '<span class="ft-q">reported only:</span> ' + ps.map(function (p) { return '<span class="ft-p">' + ctyA(p.iso, p.name) + ' <span class="ft-n">' + kt(p.t) + '</span></span>'; }).join('');
  }
  /* The sentence for a commodity whose suppliers cannot be stated. */
  function unknownLine(r) {
    var what = r.label.toLowerCase() + ' ' + (r.dir === 'export' ? 'exports' : 'imports');
    if (r.cov == null) return 'Main ' + (r.dir === 'export' ? 'buyers' : 'suppliers') + ' unknown: only exporters reported ' + what + ', so the total is unchecked.';
    return 'Main ' + (r.dir === 'export' ? 'buyers' : 'suppliers') + ' unknown: reported trade covers ' + pct(r.cov) + ' of ' + what + ' (USDA).';
  }
  /* Source label once per block. */
  function srcLine(R) {
    var yr = R.map(function (r) { return r.year; }).filter(Boolean)[0];
    var cur = R.some(function (r) { return r.curated; });
    return 'FAOSTAT Detailed Trade Matrix' + (yr ? ' ' + yr : '') + ', MT' + (R.some(function (r) { return r.useBench; }) ? '; totals checked against same-year USDA PSD' : '')
      + (cur ? '; curated atlas where FAOSTAT cannot see the exporter' : '') + '. Shares are stated only where known partners cover ' + Math.round(COV_MIN * 100) + '% or more.';
  }
  /* Imports (or exports) table: top rows by tonnes, every USDA PSD staple kept. */
  function table(c, dir, opts) {
    opts = opts || {}; var R = rows(c, dir); if (!R.length) return { html: '', rows: R };
    var max = opts.max || 6, shown = R.slice(0, max);
    R.slice(max).forEach(function (r) { if (r.bench && dir !== 'export') shown.push(r); });
    var head = '<thead><tr><th>' + (dir === 'export' ? 'Exports' : 'Imports') + '</th><th class="num">Tonnes</th><th>' + (dir === 'export' ? 'To' : 'From') + '</th></tr></thead>';
    var body = shown.map(function (r) {
      var amt = r.rep || r.bench ? kt(r.t) : '';
      var tip = covText(r) + (r.repCov != null && r.repCov < COV_MIN && r.curated ? '; FAOSTAT alone sees ' + pct(r.repCov) : '')
        + (r.bench && !r.useBench && dir !== 'export' ? '; USDA PSD market year ' + r.benchYear + ': ' + kt(r.bench) + ', not mixed in' : '');
      return '<tr title="' + esc(tip.replace(/^./, function (m) { return m.toUpperCase(); })) + '"><td>' + cropA(r.key, r.label) + '</td><td class="num">' + amt + (r.useBench && !r.rep && !r.partners.length ? '<small class="ft-q">USDA</small>' : '') + '</td><td>'
        + partnerLine(r, opts.n || 2) + (!r.canState && r.partners.length ? '' : '') + '</td></tr>';
    }).join('');
    var more = R.length - shown.length;
    return { html: '<table class="spb-t ft-t">' + head + '<tbody>' + body + '</tbody></table>' + (more > 0 ? '<p class="ft-more">' + more + (opts.moreText || ' more commodities in the trade flow atlas above.') + '</p>' : ''), rows: R, shown: shown };
  }
  /* Rows for Globe.drawCommodityFlows / drawExportFlows (shape of _curatedPanelRows), carrying the line basis. */
  function flowRows(r, n) {
    if (!r) return [];
    return r.partners.slice(0, n || 10).map(function (p, i) {
      var items = p.items ? p.items.slice(0, 3).map(function (x) { return x.label.toLowerCase() + ' ' + kt(x.t); }).join(', ') : '';
      return { country: p.name, iso: p.iso, rank: i + 1, pct: r.canState ? Math.round(p.share * 100) : null,
        vol: { kt: p.t / 1000, usdM: null, provenance: p.kind === 'modelled' ? 'modeled' : 'observed' },
        curated: true, obs: p.kind !== 'modelled', kt: p.t / 1000, src: p.src, kind: p.kind === 'modelled' ? 'modeled' : 'observed',
        basisKind: p.kind, basisText: ((r.dir === 'export' ? KIND_WORD_X : KIND_WORD)[p.kind] || p.kind) + (items ? '; ' + items : '') + (p.note ? '. ' + dash(p.note) : ''),
        commo: r.key ? r.label : (p.items && p.items[0] ? p.items[0].label : 'Food'), companies: [], note: p.note };
    });
  }
  /* Staple suppliers: grains and soybeans USDA PSD tracks, summed by partner. */
  var STAPLES = ['wheat', 'maize', 'rice', 'sorghum', 'millet', 'barley', 'soybeans'];
  function staples(c) { c = cty(c); return c && ready(c.iso) ? all(c, 'import', STAPLES) : null; }
  /* Chokepoint exposure is stated only when the commodity's partners are known. */
  function chokeOk(c, commodity) { var r = row(c, commodity, 'import'); return r ? { ok: r.canState, row: r } : { ok: false, row: null }; }

  /* ── Trade flow atlas (index.html tfa*): chips, summary line, side list and drawing, all from the same rows ── */
  function atlas(c, dir, commodity) { c = cty(c); if (!c || !ready(c.iso)) return null; return commodity ? row(c, commodity, dir) : all(c, dir); }
  /* Chip list: commodities by tonnes, each with its group. */
  function chips(c, dir) { c = cty(c); if (!c || !ready(c.iso)) return null; return rows(c, dir).map(function (r) { return { label: r.label, key: r.key, group: r.group, n: r.partners.length, t: r.t }; }); }
  function summary(R) {
    if (!R) return '';
    var who = R.dir === 'export' ? 'buyer' : 'supplier', n = R.partners.length, top = R.partners[0];
    if (!n) return R.useBench ? FSTrade.kt(R.bench) + ' (USDA PSD), partners not reported' : R.t ? FSTrade.kt(R.t) + ', partners not reported' : '';
    var parts = ['<b>' + n + '</b> ' + who + (n === 1 ? '' : 's')];
    if (R.canState) parts.push('top ' + (R.dir === 'export' ? 'market' : 'source') + ' <b>' + esc(top.name) + '</b> ' + pct(top.share));
    else parts.push('main ' + who + 's unknown');
    parts.push(R.cov == null ? 'coverage unknown' : R.covBasis === 'importer' ? 'importer-reported' : 'known partners cover ' + pct(R.cov));
    return parts.join(' · ');
  }
  function sideHTML(R) {
    if (!R) return '';
    if (!R.partners.length) return '<p class="ft-side-n">' + (R.useBench ? esc(R.label) + ': ' + kt(R.bench) + ' a year per USDA PSD; no trade partner reported it.' : 'No partner on record.') + '</p>';
    var ps = R.partners.slice(0, 10);
    var li = ps.map(function (p, i) {
      var what = p.items && !R.key ? p.items.slice(0, 2).map(function (x) { return x.label.toLowerCase(); }).join(', ') : '';
      return '<li class="ft-side-r' + (p.kind === 'modelled' ? ' is-mod' : '') + '" data-flow-idx="' + i + '" onmouseenter="if(window.Globe&&Globe.hoverFlow)Globe.hoverFlow(' + i + ',true)" onmouseleave="if(window.Globe&&Globe.hoverFlow)Globe.hoverFlow(' + i + ',false)">'
        + '<span class="ft-side-c">' + ctyA(p.iso, p.name) + (what ? '<small>' + esc(what) + '</small>' : '') + '</span>'
        + '<span class="ft-n">' + kt(p.t) + '</span><span class="ft-n ft-side-s">' + (R.canState ? pct(p.share) : '') + '</span>'
        + '<span class="ft-side-b" title="' + esc(dash(p.note)) + '">' + esc(p.kind === 'reported' ? 'reported' : p.kind) + '</span></li>';
    }).join('');
    var more = R.partners.length - ps.length;
    var note = R.canState ? '' : '<p class="ft-side-n"><b>' + (R.key ? unknownLine(R) : 'Main ' + (R.dir === 'export' ? 'buyers' : 'suppliers') + ' unknown: known partners cover ' + (R.cov == null ? 'an unknown share' : pct(R.cov)) + ' of food ' + (R.dir === 'export' ? 'exports' : 'imports') + '.') + '</b> Tonnes are as reported; no share is stated.</p>';
    return note + '<ol class="ft-side">' + li + '</ol>' + (more > 0 ? '<p class="ft-side-n">' + more + ' smaller partners not drawn.</p>' : '')
      + '<p class="ft-side-src">Solid line = reported or published, dashed = modelled. ' + esc(covText(R).replace(/^./, function (m) { return m.toUpperCase(); })) + (R.repCov != null && R.repCov < COV_MIN && R.curated ? '; FAOSTAT alone sees ' + pct(R.repCov) : '') + '. ' + esc(srcLine(R.rows || [R]).split('. ')[0]) + '.</p>';
  }
  /* Draws the routes and fills the atlas side card. Returns false when the trade file is not loaded (old path runs). */
  function draw(c, dir, commodity) {
    c = cty(c); var R = atlas(c, dir, commodity); if (!R) return false;
    var fr = flowRows(R, 10), G = window.Globe;
    if (!G || (dir === 'export' ? typeof G.drawExportFlows !== 'function' : typeof G.drawCommodityFlows !== 'function')) return false;  /* old path draws */
    if (G) { if (dir === 'export' ? typeof G.drawExportFlows === 'function' : typeof G.drawCommodityFlows === 'function') {
      if (fr.length) (dir === 'export' ? G.drawExportFlows : G.drawCommodityFlows)(c.iso, commodity || (dir === 'export' ? 'Exports' : 'Imports'), fr);
      else if (typeof G.clearFlows === 'function') G.clearFlows(); } }
    var panel = document.getElementById('tfa-side-panel'), body = document.getElementById('tfa-side-body'), title = document.getElementById('tfa-side-title');
    if (panel && body) {
      if (title) title.textContent = c.name + (dir === 'export' ? ' exports' : ' imports') + ', ' + (commodity ? R.label.toLowerCase() : 'all food') + (R.year ? ', ' + R.year : '');
      var cnt = panel.querySelector('.tfa-side-count'); if (cnt) cnt.textContent = '';
      body.innerHTML = sideHTML(R); panel.style.display = 'block';
    }
    var cl = document.getElementById('tfa-clear-link'); if (cl) cl.style.display = '';
    return true;
  }
  /* Chips grouped Staples, Oils, Sugar, Protein, Other; the five largest stay in the row, the rest in More by group. */
  function chipHTML(c, dir, active) {
    var L = chips(c, dir); if (!L) return null;
    var q = function (s) { return String(s).replace(/'/g, '&#39;').replace(/"/g, '&quot;'); };
    var btn = function (x, role) { return '<button class="tfa-chip' + (active === x.label ? ' active' : '') + '" role="' + role + '" title="' + q(x.label + ': ' + kt(x.t) + ', ' + x.n + ' partner' + (x.n === 1 ? '' : 's')) + '" onclick="tfaSelectChip(\'' + q(x.label) + '\',this)">' + esc(x.label) + '</button>'; };
    var top = L.slice(0, 5), rest = L.slice(5);
    if (active && rest.some(function (x) { return x.label === active; })) { var a = rest.filter(function (x) { return x.label === active; })[0]; rest = rest.filter(function (x) { return x !== a; }); top = top.slice(0, 4).concat([a]); }
    var row1 = '<button class="tfa-chip' + (!active ? ' active' : '') + '" data-all="1" role="tab" title="All food, summed by partner" onclick="tfaSelectChip(null,this)">All</button>' + top.map(function (x) { return btn(x, 'tab'); }).join('')
      + (rest.length ? '<button class="tfa-chip tfa-more" id="tfa-more-btn" title="' + rest.length + ' more commodities" onclick="tfaToggleMore(this)">More (' + rest.length + ')</button>' : '');
    var pop = GROUPS.map(function (g) { var xs = rest.filter(function (x) { return x.group === g; }); return xs.length ? '<div class="ft-grp"><span class="ft-grp-h">' + g + '</span>' + xs.map(function (x) { return btn(x, 'menuitem'); }).join('') + '</div>' : ''; }).join('');
    return { row: row1, pop: pop, n: L.length };
  }

  var css = '.ft-t td{vertical-align:top}.ft-p{display:block}.ft-n{font-family:Geist, sans-serif;font-variant-numeric:tabular-nums;color:var(--t3);margin-left:2px}'
    + '.ft-p.is-mod{opacity:.85}.ft-q{color:var(--t3);font-size:12px}.ft-t small.ft-q{display:block;font-size:11px}.ft-more{margin:6px 0 0;font-size:12px;color:var(--t3)}'
    + '.ft-side{list-style:none;margin:4px 0 0;padding:0;font-size:12px}.ft-side-r{display:grid;grid-template-columns:minmax(0,1fr) auto 3.2em 5.6em;gap:8px;align-items:baseline;padding:5px 0;border-bottom:1px solid var(--b1);cursor:default}'
    + '.ft-side-r:hover{background:color-mix(in srgb,var(--t1) 4%,transparent)}.ft-side-c small{display:block;color:var(--t3);font-size:11px}.ft-side-s{text-align:right;color:var(--t1)}.ft-side-b{color:var(--t3);font-size:11px;text-align:right}'
    + '.ft-side-r.is-mod .ft-side-b{font-style:italic}.ft-side-n{margin:6px 0;font-size:12px;color:var(--t2);line-height:1.45}.ft-side-n b{color:var(--t1);font-weight:600}.ft-side-src{margin:8px 0 0;font-size:12px;color:var(--t3);line-height:1.45}'
    + '.cr-trade .ft-t{max-width:820px}.cr-trade .ft-t td:first-child{width:11em}.cr-trade .ft-t td.num{width:6em}.cr-trade .ft-p{display:inline;margin-right:14px}.cr-trade .ft-t td:last-child{padding-left:14px}'
    + '.ft-grp{display:flex;flex-wrap:wrap;gap:4px;align-items:center;width:100%;margin:2px 0}.ft-grp-h{flex:0 0 100%;font-size:11px;color:var(--t3);margin:4px 0 0}';
  var st = document.createElement('style'); st.id = 'ft-css'; st.textContent = css; document.head.appendChild(st);

  window.FSTrade = { COV_MIN: COV_MIN, META: META, GROUPS: GROUPS, keyOf: keyOf, label: label, group: group, ready: ready,
    row: row, rows: rows, all: all, covText: covText, partnerLine: partnerLine, unknownLine: unknownLine, srcLine: srcLine,
    table: table, flowRows: flowRows, chokeOk: chokeOk, pct: pct, kt: kt, KIND_WORD: KIND_WORD,
    staples: staples, atlas: atlas, chips: chips, chipHTML: chipHTML, summary: summary, sideHTML: sideHTML, draw: draw };
})();
