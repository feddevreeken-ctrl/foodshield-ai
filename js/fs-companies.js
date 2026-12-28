/* FoodShield - Analyze > Companies (2026-12-28). One list and one company page, built from:
     data/companies.json      cited country claims per company (scripts/build_companies.py)
     data/crop_signals.json   today's crop level per country and crop (FSCrop)
     data/trade_matrix.json   FAOSTAT 2024: who buys what from where (loadTradeMatrix)
     data/company_overlay.json  USDA export ranks of the named origins (modelled context)
   Firms without a researched file come from the commodity-overlap index in index.html (buildCompanyIndex) and are always called modelled.
   Honesty rules held here:
   - a crop level is shown only where the company names that country as an ORIGIN of that crop. Plants, shops and sales offices get none.
   - the level is the crop's in that country. It is never called a loss or a shortage of the company.
   - a trade share is the buyer's share from the whole country, all sellers together, never the company's.
   - no volume or share per company exists in the files, so none is shown.
   Globals kept for the rest of the page: initCompaniesTab, onCompanySearch, showCompanyDetail. */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var plain = function (s) { return String(s == null ? '' : s).replace(/[\u2013\u2014\u2212]/g, '-'); };
  var $ = function (id) { return document.getElementById(id); };
  var uniq = function (a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); };
  var plural = function (n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); };
  var and = function (a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; };
  var cap = function (s) { return s.charAt(0).toUpperCase() + s.slice(1); };
  var num = function (n) { return Number(n).toLocaleString('en-GB'); };
  var cos = function () { return (typeof LIVE !== 'undefined' && LIVE.companies) || {}; };
  var cname = function (iso, fb) { var c = typeof byISO === 'function' ? byISO(iso) : null; return (c && c.name) || fb || iso; };
  var fdrs = function (iso) { var c = typeof byISO === 'function' ? byISO(iso) : null; return c && typeof c.fdrs === 'number' ? c.fdrs : null; };
  var THE = { USA: 1, NLD: 1, GBR: 1, ARE: 1, PHL: 1, DOM: 1 };   /* names that take an article inside a sentence */
  var inn = function (iso, fb) { return (THE[iso] ? 'the ' : '') + cname(iso, fb); };
  var icon = function (lv, px) { return window.FSWarnMap && FSWarnMap.icon ? FSWarnMap.icon(lv, px || 14) : ''; };
  var word = function (lv) { return FSCrop.word[lv] || lv; };
  var RANK = { alert: 4, warning: 3, monitor: 2, watch: 1 }, LEVELS = ['alert', 'warning', 'monitor', 'watch'];
  var S = { open: null, q: '', more: 24, crops: 'wait', matrix: 'wait', geo: null, map: null };

  /* ---------- what a claim says ---------- */
  /* Commodity text in the company files -> crops of the monitor [m] and pages of the trade matrix [t]. A group is matched to each crop it
     names itself. A label that names no crop (retail, fertilizer, livestock) has none.
     A group label ("Grains (wheat, corn, barley, sorghum)") is the researcher's heading, the same for every country. So a crop of a group counts
     only where the cited text for that country names the crop (2026-12-28: Louis Dreyfus names sorghum in Argentina, not in Russia or the United States). */
  var NAMED = { wheat: /wheat/i, maize: /maize|corn\b/i, barley: /barley/i, sorghum: /sorghum/i, soybeans: /soy/i, rapeseed: /canola|rapeseed/i, sunflower: /sunflower/i,
    peas: /\bpeas\b/i, lentils: /lentil/i, chickpeas: /chickpea/i, oranges: /orange/i, lemons_limes: /lemon|lime\b/i, apples: /\bapples?\b/i };
  var PRODUCTS = [
    [/^soybeans?( \/|$)/i, ['soybeans'], ['soybeans']], [/^wheat/i, ['wheat'], ['wheat']], [/^maize/i, ['maize'], ['maize']], [/^rice/i, ['rice'], ['rice']],
    [/^barley/i, ['barley'], ['barley']], [/^coffee/i, ['coffee'], ['coffee']], [/^cocoa/i, ['cocoa'], ['cocoa']], [/^cotton/i, ['cotton'], []], [/^palm oil/i, ['palm_oil'], ['palmoil']],
    [/^sugar \(ethanol\/cane/i, ['sugarcane'], ['sugar']], [/^sugar/i, ['sugarcane', 'sugar_beet'], ['sugar']], [/^canola/i, ['rapeseed'], []], [/^sunflower/i, ['sunflower'], []],
    [/^pulses/i, ['peas', 'lentils', 'chickpeas'], ['pulses']], [/^grains \(/i, ['wheat', 'maize', 'barley', 'sorghum'], ['wheat', 'maize', 'barley', 'sorghum']],
    [/^feed grains/i, ['maize', 'soybeans'], ['maize', 'soybeans']], [/^(oilseeds|vegetable oils) \(/i, ['soybeans', 'rapeseed', 'sunflower'], []],
    [/^juice/i, ['oranges', 'lemons_limes', 'apples'], []], [/^nuts/i, [], ['nuts']], [/^beef/i, [], ['beef']], [/^pork/i, [], ['pork']], [/^(chicken|poultry)/i, [], ['poultry']], [/^lamb/i, [], ['sheepgoat']]];
  function product(c) { for (var i = 0; i < PRODUCTS.length; i++) if (PRODUCTS[i][0].test(c)) return { m: PRODUCTS[i][1], t: PRODUCTS[i][2] }; return { m: [], t: [] }; }
  function named(cl) {
    var p = product(cl.commodity), ok = function (c) { return !NAMED[c] || NAMED[c].test(cl.evidence || ''); };
    return p.m.length > 1 ? { m: p.m.filter(ok), t: p.t.length > 1 ? p.t.filter(ok) : p.t } : p;
  }
  /* The researcher's role words, read as one of four plain verbs. Only "source" counts as an origin. */
  function kind(role) {
    var r = String(role || '');
    if (/closed/.test(r)) return 'closed';
    if (/^production/.test(r)) return 'make';
    if (/^origin/.test(r)) return 'source';   /* "origin-processing" buys there and processes there */
    if (/processing|crush/.test(r)) return 'process';   /* "processing-origin" and "crush-origin" are plants: Bunge in Amsterdam, Wilmar in China. The crop may come from elsewhere. */
    return 'sell';
  }
  var VERB = { source: 'Sources', process: 'Processes', make: 'Makes', sell: 'Sells', closed: 'Plant closed' };
  var label = function (c) { return plain(c).replace(/ \((cattle|hogs|broiler poultry|milling|ethanol\/cane)\)$/i, ''); };
  var short = function (c) { return label(c).replace(/ \(.*\)$/, ''); };
  var low = function (c) { return /^NPK/.test(c) ? c.replace('Compound Fertilizers', 'compound fertilizers') : c.toLowerCase(); };
  function historical(rec) { return /historical|pre_merger|defunct|acquired/i.test(String((rec || {}).research_status || '')); }
  function resolve(name) { return cos()[name] ? name : (typeof companyCanon === 'function' ? companyCanon(name) : name); }
  function researched() { var c = cos(); return Object.keys(c).filter(function (n) { return Array.isArray(c[n].country_claims) && c[n].country_claims.length && !historical(c[n]); }); }
  var CHECK = {
    sourced: ['Cited, checked', 'Every country links to its source, and the file is marked complete.'],
    cited_partial: ['Cited, not fully checked', 'Every country links to its source, but the file has not been checked a second time. Treat it as provisional.'] };
  function check(rec) { return CHECK[rec.data_quality] || ['Modelled', 'No source per country.']; }

  /* one row per country: its claims, the crops the company names it for, and today's levels on those crops */
  function footprint(name) {
    var rec = cos()[name], by = {};
    (rec.country_claims || []).forEach(function (cl) {
      if ((cl.status && cl.status !== 'active') || !cl.iso3) return;   /* sold, exited or shut: on record, not counted */
      var r = by[cl.iso3] || (by[cl.iso3] = { iso: cl.iso3, name: cname(cl.iso3, cl.country), claims: [], kinds: [], flags: [], quiet: [], top: 0 });
      r.claims.push(cl); if (r.kinds.indexOf(kind(cl.role)) < 0) r.kinds.push(kind(cl.role));
    });
    return Object.keys(by).map(function (iso) {
      var r = by[iso], seen = {};
      r.claims.forEach(function (cl) {
        if (kind(cl.role) !== 'source' || historical(rec)) return;   /* today's levels say nothing about a record from before a merger */
        named(cl).m.forEach(function (crop) {
          if (seen[crop] || S.crops !== 'ok') return; seen[crop] = 1;
          var row = FSCrop.country(iso).filter(function (x) { return x.crop === crop; })[0];
          if (!row) return;
          (RANK[row.level] ? r.flags : r.quiet).push(row);
          r.top = Math.max(r.top, RANK[row.level] || 0);
        });
      });
      r.flags.sort(function (a, b) { return RANK[b.level] - RANK[a.level]; });
      r.sources = r.kinds.indexOf('source') >= 0;
      return r;
    }).sort(function (a, b) { return b.top - a.top || b.flags.length - a.flags.length || (b.sources - a.sources) || a.name.localeCompare(b.name); });
  }
  function flagsOf(fp) { var o = []; fp.forEach(function (r) { r.flags.forEach(function (f) { o.push({ iso: r.iso, name: r.name, row: f }); }); }); return o.sort(function (a, b) { return RANK[b.row.level] - RANK[a.row.level]; }); }
  function countLine(fp, brief) {
    var n = function (k) { return fp.filter(function (r) { return r.kinds.indexOf(k) >= 0; }).length; }, src = n('source'), make = n('make');
    var a = src ? 'Sources in ' + plural(src, 'country', 'countries') : make ? 'Makes fertilizer in ' + plural(make, 'country', 'countries') : 'Works in ' + plural(fp.length, 'country', 'countries');
    var rest = fp.length - (src || make || fp.length);
    return a + (rest > 0 && !brief ? ', and has only a plant, shop or office in ' + rest + ' more' : '');
  }

  /* ---------- buyers of the same origins (FAOSTAT 2024) ----------
     For each origin o and product c the company names:
       buyer score(o, c) = sum over buyers j of t(o->j) x share of j's imports from o x FDRS_j / sum t(o->j)
     and the company figure weights each (o, c) by o's share of world exports of c. High = it sources where food-insecure importers depend
     on that origin. 2026-12-28: only origins count (a processing plant or a sales office is not one), and a group counts for each crop it names. */
  /* The table keeps flows of 10,000 MT or more, and leaves out groups such as "grains": they do not say which grain comes from where. */
  var FLOOR = 1e4;
  function buyers(name) {
    var rec = cos()[name], tm = typeof LIVE !== 'undefined' && LIVE.trade_matrix; if (!rec || !tm) return null;
    var w = 0, s = 0, seen = {}, pairs = [];
    (rec.country_claims || []).forEach(function (cl) {
      if ((cl.status && cl.status !== 'active') || kind(cl.role) !== 'source') return;
      named(cl).t.forEach(function (key) {
        var mx = tm[key], id = cl.iso3 + key; if (!mx || seen[id]) return; seen[id] = 1;
        var tt = 0, acc = 0;
        mx.flows.forEach(function (f) {
          var fj = fdrs(f.to); if (f.from !== cl.iso3 || f.share_of_importer_pct == null || fj == null) return;
          tt += f.t; acc += f.t * f.share_of_importer_pct / 100 * fj;
          pairs.push({ to: f.to, from: cl.iso3, key: key, label: mx.label, year: mx.year, pct: f.share_of_importer_pct, t: f.t, mirror: f.basis === 'mirror', fdrs: fj, group: product(cl.commodity).t.length > 1, weight: f.share_of_importer_pct * fj, claim: cl.commodity });
        });
        if (!tt) return;
        var share = ((mx.top_exporters.filter(function (e) { return e.iso === cl.iso3; })[0] || {}).share_pct || 0.5) / 100;
        w += share; s += share * acc / tt;
      });
    });
    var one = {}; pairs.sort(function (a, b) { return b.weight - a.weight; });
    return { score: w ? Math.round(s / w) : null, top: pairs.filter(function (p) { return !p.group && p.t >= FLOOR && !one[p.to] && (one[p.to] = 1); }) };
  }
  var pct = function (v) { return v >= 99.5 ? 'nearly all' : Math.round(v) + '%'; };
  function mt(t) { return t >= 1e6 ? (t / 1e6).toFixed(1) + ' million MT' : num(t >= 1e4 ? Math.round(t / 1e3) * 1e3 : Math.round(t)) + ' MT'; }
  function buyerTable(rows, who) {
    return '<table class="co-t co-b"><thead><tr><th scope="col">Buyer</th><th scope="col">Share of all it imports</th><th scope="col">' + (who ? 'Companies that name this origin for it' : 'Food risk score of the buyer') + '</th></tr></thead><tbody>'
      + rows.map(function (p) { return '<tr><th scope="row">' + country(p.to) + '</th><td>' + esc(p.label) + ': ' + pct(p.pct) + ' from ' + esc(inn(p.from)) + '<small>' + mt(p.t) + ' in ' + esc(p.year) + (p.mirror ? ', as reported by the seller' : '') + '</small></td><td>' + (who ? p.who.map(link).join(', ') : p.fdrs + ' of 100') + '</td></tr>'; }).join('') + '</tbody></table>';
  }

  /* ---------- small parts ---------- */
  var href = function (n) { return (location.protocol === 'file:' ? '' : '/') + '?tab=companies&company=' + encodeURIComponent(n); };
  var link = function (n) { return '<a class="co-a" data-co="' + esc(n) + '" href="' + esc(href(n)) + '">' + esc(n) + '</a>'; };
  function country(iso) { return typeof fsCountryHref === 'function' ? '<a class="fs-ent co-a" data-country="' + esc(iso) + '" href="' + esc(fsCountryHref(iso)) + '">' + esc(cname(iso)) + '</a>' : esc(cname(iso)); }
  function lv(level) { return '<span class="co-lv">' + icon(level) + '<b>' + esc(word(level)) + '</b></span>'; }
  function dateText(d) { var t = Date.parse(d || ''); return isFinite(t) ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : ''; }
  function cropDate() { var d = S.crops === 'ok' && FSCrop.meta(); return d ? dateText(d.generated_at) : ''; }
  var regs = function (row) { return (row.regions || []).map(FSCrop.region).filter(Boolean); };
  /* A level belongs to growing regions, so say how much of the country's crop they hold: every region at Raised risk or higher, or the
     Early sign regions where that is the highest level. null: a flagged region has no share on file. */
  function share(row) {
    var from = Math.min(2, RANK[row.level] || 9), R = regs(row).filter(function (r) { return RANK[r.level] >= from; });
    if (!R.length || R.some(function (r) { return r.share_of_national == null; })) return null;
    return Math.min(100, R.reduce(function (t, r) { return t + +r.share_of_national; }, 0));
  }
  var pc = function (v) { return v < 1 ? 'under 1%' : Math.round(v) + '%'; };
  /* "western Bahia" or "4 of 6 growing regions", at the level the row carries */
  function regionsAt(row) { var R = regs(row), at = R.filter(function (r) { return r.level === row.level; }); return at.length === 1 && at[0].place ? at[0].place : at.length ? at.length + ' of ' + R.length + ' growing regions' : ''; }
  var key = function (levels) {
    return '<ul class="co-key"><li><i class="is-on"></i>Sources or makes here</li><li><i class="is-off"></i>Only a plant, shop or office here</li>' + levels.map(function (l) { return '<li>' + icon(l, 13) + esc(word(l)) + '</li>'; }).join('') + '</ul>';
  };

  /* ---------- map: real country shapes, fixed-size level marks at the growing region ---------- */
  function loadGeo() {
    if (!S.geoP) S.geoP = fetch('data/geo/world.geojson').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (j) {
      var ids = { usa: 'USA', england: 'GBR', 'united states of america': 'USA', 'trinidad and tobago': 'TTO' }; try { COUNTRIES.forEach(function (c) { ids[c.name.toLowerCase()] = c.iso; }); } catch (e) {}
      S.geo = j.features.map(function (f) {
        var n = String(f.properties.name || '').toLowerCase(), g = f.geometry;
        return { iso: (typeof GEO_NAME_TO_ISO !== 'undefined' && GEO_NAME_TO_ISO[n]) || ids[n] || '', name: f.properties.name, polys: g.type === 'Polygon' ? [g.coordinates] : g.coordinates };
      }).filter(function (f) { return f.name !== 'Antarctica'; });
    }).catch(function () { S.geoP = null; S.geo = null; });
    return S.geoP;
  }
  /* Natural Earth projection (Savric et al. 2011) */
  function proj(lon, lat) {
    var p = lat * Math.PI / 180, a = p * p, b = a * a;
    return [lon * Math.PI / 180 * (0.8707 - 0.131979 * a + b * (-0.013791 + b * (0.003971 * a - 0.001529 * b))), -p * (1.007226 + a * (0.015085 + b * (-0.044475 + 0.028874 * a - 0.005916 * b)))];
  }
  function drawMap(host, fp, flags, opt) {
    if (!host) return;
    if (!S.geo) { host.innerHTML = '<p class="co-n">' + (S.geoP ? 'Loading the map' : 'The map did not load. The list has the same facts.') + '</p>'; return; }
    var W = Math.max(300, Math.round(host.clientWidth || 480)), on = {}, off = {};
    fp.forEach(function (r) { (r.sources || r.kinds.indexOf('make') >= 0 ? on : off)[r.iso] = 1; });
    var a = proj(-142, 0)[0], b = proj(162, 0)[0], t = proj(0, 74)[1], bt = proj(0, -56)[1], k = W / (b - a), H = Math.round((bt - t) * k);
    var X = function (p) { return ((p[0] - a) * k).toFixed(1) + ' ' + ((p[1] - t) * k).toFixed(1); };
    var land = S.geo.map(function (f) {
      var d = f.polys.map(function (P) { return P.map(function (ring) { return 'M' + ring.map(function (c) { return X(proj(Math.max(-179.9, c[0]), c[1])); }).join('L') + 'Z'; }).join(''); }).join('');
      return '<path class="' + (on[f.iso] ? 'is-on' : off[f.iso] ? 'is-off' : '') + '" d="' + d + '">' + (on[f.iso] || off[f.iso] ? '<title>' + esc(cname(f.iso, f.name)) + '</title>' : '') + '</path>';
    }).join('');
    var seen = {}, marks = flags.map(function (x) {
      var g = FSCrop.region(x.row.driver) || FSCrop.region((x.row.regions || [])[0]), id = x.iso + x.row.crop; if (!g || g.lat == null || seen[id]) return null; seen[id] = 1;
      var p = proj(+g.lon, +g.lat); return { x: (p[0] - a) * k, y: (p[1] - t) * k, lv: x.row.level, text: cap(x.row.crop_label || x.row.crop), say: word(x.row.level) + ': ' + (x.row.crop_label || x.row.crop) + ', ' + (regionsAt(x.row) || 'part') + ' in ' + inn(x.iso, x.name) };
    }).filter(Boolean);
    /* labels: the most serious first; a label that finds no free place is left to the mark's own title and the list */
    var boxes = marks.map(function (m) { return [m.x - 7, m.y - 7, m.x + 7, m.y + 7]; }), hit = function (q) { return q[0] < 2 || q[2] > W - 2 || q[1] < 2 || q[3] > H - 2 || boxes.some(function (o) { return q[0] < o[2] && q[2] > o[0] && q[1] < o[3] && q[3] > o[1]; }); };
    var text = marks.map(function (m) {
      if (opt.label === false) return '';
      var w = m.text.length * 6.3 + 4, at = [[m.x + 9, m.y - 7], [m.x - 9 - w, m.y - 7], [m.x - w / 2, m.y + 8], [m.x - w / 2, m.y - 22]];
      for (var i = 0; i < at.length; i++) { var q = [at[i][0], at[i][1], at[i][0] + w, at[i][1] + 14]; if (!hit(q)) { boxes.push(q); return '<text x="' + (q[0] + 2).toFixed(1) + '" y="' + (q[1] + 11).toFixed(1) + '">' + esc(m.text) + '</text>'; } }
      return '';
    }).join('');
    host.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(opt.alt) + '"><g class="co-land">' + land + '</g>'
      + marks.slice().reverse().map(function (m) { return '<g transform="translate(' + (m.x - 7).toFixed(1) + ' ' + (m.y - 7).toFixed(1) + ')"><title>' + esc(m.say) + '</title>' + icon(m.lv, 14) + '</g>'; }).join('') + text + '</svg>';
  }

  /* ---------- the list ---------- */
  function trouble(name, fp) {
    if (S.crops === 'wait') return '<span class="co-n">Reading the crop levels</span>';
    if (S.crops !== 'ok') return '<span class="co-n">Crop levels did not load</span>';
    var fl = flagsOf(fp);
    if (!fl.length) {
      var any = fp.some(function (r) { return r.quiet.length; }), fert = fp.some(function (r) { return r.kinds.indexOf('make') >= 0; }) || name === 'Nutrien';
      return '<span class="co-n">' + (any ? 'No flag on the crops it names' : fert ? 'Fertilizer company: no crop to check' : 'Meat company: we have no level for livestock') + '</span>';
    }
    var shown = LEVELS.filter(function (l) { return fl.some(function (x) { return x.row.level === l; }); }), first = shown.slice(0, 2), rest = fl.filter(function (x) { return first.indexOf(x.row.level) < 0; }).length;
    return first.map(function (l) {
      var by = {}, L = fl.filter(function (x) { return x.row.level === l; }); L.forEach(function (x) { (by[x.row.crop_label] = by[x.row.crop_label] || []).push(inn(x.iso, x.name) + (share(x.row) == null ? '' : ' (' + pc(share(x.row)) + ')')); });
      return '<span class="co-l">' + lv(l) + '<span>' + Object.keys(by).map(function (c) { return esc(cap(c)) + ' in ' + esc(and(by[c])); }).join(', ') + '</span></span>';
    }).join('') + (rest ? '<span class="co-n co-more">' + rest + ' more at ' + esc(and(shown.slice(2).map(word))) + '</span>' : '');
  }
  function matches(name, q) {
    if (!q) return true; q = q.toLowerCase();
    if (name.toLowerCase().indexOf(q) >= 0 || name === resolve(S.q)) return true;
    var r = cos()[name]; return [r.legal_name, r.display_name].concat((r.country_claims || []).map(function (c) { return !c.status || c.status === 'active' ? c.commodity + ' ' + c.country + ' ' + cname(c.iso3) : ''; })).join(' | ').toLowerCase().indexOf(q) >= 0;
  }
  function others(q) {
    var idx = buildCompanyIndex(), c = cos(); q = (q || '').toLowerCase();
    return Object.keys(idx).filter(function (n) { return n && n.indexOf('(non-food') !== 0 && !c[n] && !historical(c[n.replace(/\s*\([^)]*\)\s*$/, '').trim()]) && (!q || (n + ' ' + idx[n].map(function (e) { return e.commodity; }).join(' ')).toLowerCase().indexOf(q) >= 0); })
      .sort(function (a, b) { return (q && (b.toLowerCase().indexOf(q) === 0) - (a.toLowerCase().indexOf(q) === 0)) || a.localeCompare(b); })
      .map(function (n) { return { n: n, goods: uniq(idx[n].map(function (e) { return e.commodity; })) }; });
  }
  function checked(rows) {
    var ok = rows.filter(function (o) { return check(cos()[o.n]) === CHECK.sourced; }).map(function (o) { return o.n; });
    return ok.length === rows.length ? 'Every file is marked complete.' : 'Every claim links to its source, but ' + (ok.length ? 'only ' + and(ok) + ' has a file marked complete' : 'no file here is marked complete') + ': treat the ' + (ok.length ? 'others' : 'claims') + ' as provisional.';
  }
  function srcLine(rows) {
    var R = rows.map(function (o) { return cos()[o.n]; }), y = uniq(R.map(function (r) { return r.latest_disclosure; }).filter(Boolean)).sort(), u = R.map(function (r) { return r.last_updated || ''; }).sort().pop();
    return 'reports up to ' + y.join(' or ') + (u ? ', last updated ' + dateText(u) : '');
  }
  /* The largest flagged share among the crops at Warning or Alert, and who names it. */
  function big(all) {
    var by = {}; all.forEach(function (o) { o.fl.forEach(function (x) { var v = share(x.row); if (RANK[x.row.level] < 3 || v == null) return; var id = x.iso + x.row.crop; (by[id] = by[id] || { x: x, v: v, who: [] }).who.push(o.n); }); });
    var t = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return b.v - a.v; })[0];
    return t ? ' The largest flagged share is ' + t.x.row.crop_label + ' in ' + inn(t.x.iso, t.x.name) + ': ' + pc(t.v) + ' of the crop, a source for ' + and(t.who) + '.' : '';
  }
  function list() {
    var el = $('company-results'); if (!el) return;
    if (!Object.keys(cos()).length) { $('co-lede').textContent = 'The company records did not load. Reload the page to try again.'; el.innerHTML = ''; return; }
    var all = researched().map(function (n) { var fp = footprint(n); return { n: n, fp: fp, fl: flagsOf(fp) }; });
    all.sort(function (a, b) { var s = function (o) { return o.fl.reduce(function (t, x) { return t + Math.pow(30, RANK[x.row.level] - 1); }, 0); }; return s(b) - s(a) || b.fp.length - a.fp.length || a.n.localeCompare(b.n); });
    var rows = all.filter(function (o) { return matches(o.n, S.q); }), oth = others(S.q);
    var hot = all.filter(function (o) { return o.fl.some(function (x) { return RANK[x.row.level] >= 3; }); }).length;
    $('co-lede').textContent = S.crops === 'ok' ? hot + ' of ' + all.length + ' companies source a crop from a country where part of it is at Warning or Alert today.' + big(all) : plural(all.length, 'company', 'companies') + ', and the countries each one names in its own reports.';
    /* buyers: one row per corridor, with every company that names that origin for that product */
    var pair = {};
    if (S.matrix === 'ok' && !S.q) all.forEach(function (o) { var b = buyers(o.n); (b ? b.top : []).forEach(function (p) { var id = p.to + p.from + p.key; (pair[id] = pair[id] || Object.assign({ who: [] }, p)).who.push(o.n); }); });
    var seenTo = {}, corr = Object.keys(pair).map(function (k) { return pair[k]; }).sort(function (a, b) { return b.weight - a.weight; }).filter(function (p) { return !seenTo[p.to] && (seenTo[p.to] = 1); }).slice(0, 6);
    el.innerHTML = (rows.length ? '<div class="co-top"><table class="co-t co-main"><thead><tr><th scope="col">Company</th><th scope="col">Crop levels where it sources, with the flagged share of the country\'s crop</th><th scope="col">Cited claims</th></tr></thead><tbody>'
      + rows.map(function (o) {
        var r = cos()[o.n], gaps = (r.evidence_gaps || []).length, act = o.fp.reduce(function (t, x) { return t + x.claims.length; }, 0);
        return '<tr data-row="' + esc(o.n) + '"><th scope="row">' + link(o.n) + '<small>' + esc(countLine(o.fp, true)) + '</small></th><td>' + trouble(o.n, o.fp) + '</td><td>' + act + (gaps ? '<small>' + plural(gaps, 'gap') + '</small>' : '') + '</td></tr>';
      }).join('') + '</tbody></table><aside class="co-side"><div class="co-map" id="co-map"></div><p class="co-cap" id="co-cap" aria-live="polite"></p>' + key(['alert', 'warning', 'monitor', 'watch']) + '</aside></div>' : '')
      + (rows.length ? '<p class="co-n">Crop levels: Early warning' + (cropDate() ? ', ' + cropDate() : '') + '. Flagged is Raised risk or higher, or Early sign where nothing is higher. Company files: ' + srcLine(rows) + '. ' + checked(rows) + '</p>' : '')
      + (!rows.length && !oth.length ? '<p class="co-none">No company, country or crop matches "' + esc(S.q) + '". Try a shorter word, such as "palm" or "Brazil".</p>' : '')
      + (corr.length ? '<section><h2>Buyers that depend on the same origins</h2><p class="co-p">These importers get most of one product from a country the companies on the right name for it. The share covers every seller in that country. It does not show that the company sells to them.</p>' + buyerTable(corr, true) + '<p class="co-n">Source: FAOSTAT trade matrix, ' + esc(corr[0].year) + '. Flows of 10,000 MT or more, ordered by share and by the buyer\'s food risk score.</p></section>' : '')
      + (oth.length ? '<section><h2>' + (S.q ? 'Other firms that match' : 'Other firms') + ', modelled</h2><p class="co-p">We have no cited country list for ' + (oth.length === 1 ? 'this firm' : 'these ' + oth.length) + '. We only list the products they trade.</p><ul class="co-o">' + oth.slice(0, S.more).map(function (o) { return '<li>' + link(o.n) + '<small>' + esc(o.goods.slice(0, 3).map(short).join(', ')) + (o.goods.length > 3 ? ' and ' + (o.goods.length - 3) + ' more' : '') + '</small></li>'; }).join('') + '</ul>'
        + (oth.length > S.more ? '<button type="button" class="co-btn" data-co-more>Show ' + Math.min(24, oth.length - S.more) + ' more</button>' : '') + '</section>' : '');
    S.rows = rows; focusRow(rows.length === 1 ? rows[0].n : null);
  }
  /* The map answers the row under the pointer or the keyboard focus; with none, all companies in the list together. */
  function focusRow(n) {
    var host = $('co-map'); if (!host || !S.rows) return; S.map = n;
    var o = n && S.rows.filter(function (x) { return x.n === n; })[0], fp, fl;
    if (o) { fp = o.fp; fl = o.fl; } else {
      var by = {}; S.rows.forEach(function (x) { x.fp.forEach(function (r) { var b = by[r.iso] || (by[r.iso] = { iso: r.iso, sources: false, kinds: [] }); b.sources = b.sources || r.sources; b.kinds = b.kinds.concat(r.kinds); }); });
      fp = Object.keys(by).map(function (i) { return by[i]; }); fl = []; S.rows.forEach(function (x) { fl = fl.concat(x.fl.filter(function (f) { return RANK[f.row.level] >= 3; })); });
    }
    document.querySelectorAll('#company-results [data-row]').forEach(function (tr) { tr.classList.toggle('is-map', !!o && tr.getAttribute('data-row') === n); });
    var cap2 = o ? o.n + ': ' + countLine(o.fp).toLowerCase() + '.' : plural(fp.length, 'country', 'countries') + ' named by ' + (S.rows.length === 1 ? 'this company' : 'these ' + S.rows.length + ' companies') + '. Marks show Alert and Warning only. Point at a company to see its own map.';
    $('co-cap').textContent = cap2; drawMap(host, fp, fl, { alt: cap2 });
  }

  /* ---------- one company ---------- */
  var fold = function (title, body) { return body ? '<details class="co-f"><summary>' + esc(title) + '</summary><div>' + body + '</div></details>' : ''; };
  var back = '<p class="co-back"><a class="co-a" data-co-back href="' + (location.protocol === 'file:' ? '' : '/') + '?tab=companies">All companies</a></p>';
  var host = function (u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return 'source'; } };
  var safe = function (u) { return /^https?:\/\//i.test(u || '') ? u : ''; };
  function claimHtml(cl) {
    var u = safe(cl.citation_url);
    return '<li><b>' + esc(cap(low(label(cl.commodity)))) + '</b> <span>' + esc(VERB[kind(cl.role)].toLowerCase()) + ', evidence ' + esc(cl.evidence_strength || 'medium') + (cl.as_of ? ', as of ' + esc(cl.as_of) : '') + '</span>'
      + (cl.share_disclosed === true && cl.exposure_label ? '<p>' + esc(plain(cl.exposure_label)) + '</p>' : '') + (cl.evidence ? '<p>' + esc(plain(cl.evidence)) + '</p>' : '') + (u ? '<a class="co-a" href="' + esc(u) + '" target="_blank" rel="noopener">Read it at ' + esc(host(u)) + '</a>' : '') + '</li>';
  }
  function cropCell(r, old) {
    if (S.crops !== 'ok') return '<span class="co-n">' + (S.crops === 'wait' ? 'Reading' : 'Did not load') + '</span>';
    if (old) return '<span class="co-n">Old record, not checked</span>';
    if (r.flags.length) return r.flags.map(function (f) { var at = regionsAt(f), v = share(f); at = [at, v == null ? '' : pc(v) + ' of the crop flagged'].filter(Boolean).join(', '); return '<span class="co-l">' + lv(f.level) + '<span>' + esc(cap(f.crop_label)) + (at ? '<small>' + esc(at) + '</small>' : '') + '</span></span>'; }).join('');
    if (r.quiet.length) return '<span class="co-n">' + esc(cap(and(r.quiet.map(function (q) { return q.crop_label; })))) + ': no flag</span>';
    return '<span class="co-n">' + (!r.sources ? 'Not named as an origin' : r.claims.some(function (c) { return kind(c.role) === 'source' && product(c.commodity).m.length && !named(c).m.length; }) ? 'The source names no crop' : 'No crop level for this product') + '</span>';
  }
  function grade(r) { var g = r.claims.map(function (c) { return c.evidence_strength || 'medium'; }), n = g.filter(function (x) { return x === 'strong'; }).length; return n === g.length ? 'Strong' : n ? n + ' of ' + g.length + ' strong' : cap(g[0]); }
  function detail(name) {
    var el = $('company-results'), rec = cos()[name]; if (!el) return;
    if (!rec || !(rec.country_claims || []).length) return modelled(name, el);
    var fp = footprint(name), fl = flagsOf(fp), top = fl.filter(function (x) { return RANK[x.row.level] >= 3; }), old = historical(rec), b = S.matrix === 'ok' ? buyers(name) : null, past = rec.country_claims.filter(function (c) { return c.status && c.status !== 'active'; });
    var gaps = rec.evidence_gaps || [], strong = 0, n = 0; fp.forEach(function (r) { r.claims.forEach(function (c) { n++; if (c.evidence_strength === 'strong') strong++; }); });
    /* "At Warning today: soybeans in Brazil and cocoa in Ivory Coast." */
    var at = function (l) { var L = fl.filter(function (x) { return x.row.level === l; }); return L.length ? 'At ' + word(l) + ' today: ' + and(L.map(function (x) { return x.row.crop_label + ' in part of ' + inn(x.iso, x.name) + (share(x.row) == null ? '' : ' (' + pc(share(x.row)) + ' of the crop flagged)'); })) + '.' : ''; };
    var say = old ? 'Part of Bunge since July 2025. This is its record from before the merger.' : S.crops !== 'ok' ? countLine(fp) + '.' : top.length ? [at('alert'), at('warning')].filter(Boolean).join(' ') : fl.length ? 'No Alert or Warning where it sources. ' + plural(fl.length, 'crop') + ' at a lower level.' : countLine(fp) + '. ' + (fp.some(function (r) { return r.quiet.length; }) ? 'No flag on the crops it names.' : 'None of its products has a crop level.');
    var own = String(rec.ownership || ''), m = own.match(/^\s*(public|private)\s*(?:\(([^)]+)\))?/i), facts = [
      ['Evidence', check(rec)[0], check(rec)[1]], ['Claims', strong + ' of ' + n + ' graded strong', 'Strong: the source names the country directly. Medium: less direct.'],
      ['Newest report used', rec.latest_disclosure, ''], ['File last updated', dateText(rec.last_updated), ''], ['Owner', m ? cap(m[1].toLowerCase()) + (m[2] ? ', ' + m[2].split(/[;.]/)[0] : '') : own.split(/[.;]/)[0], ''], ['Head office', plain(rec.hq).split(';')[0], ''], ['Fiscal year ends', plain(rec.fy_end).split(' (')[0], '']];
    var ov = typeof LIVE !== 'undefined' && LIVE.company_overlay && LIVE.company_overlay[name], ranks = ((ov && ov.overlays) || []).map(function (o) { var L = (o.disclosed_origins || []).filter(function (d) { return d.psd_export_rank != null; }); return L.length ? '<li><b>' + esc(cap(o.psd_commodity)) + '</b>: ' + L.map(function (d) { return esc(cname(d.iso3, d.country)) + ' (no. ' + esc(d.psd_export_rank) + ')'; }).join(', ') + '</li>' : ''; }).join('');
    $('co-lede').textContent = say;
    el.innerHTML = back
      + '<div class="co-top is-d"><div class="co-side"><div class="co-map" id="co-map"></div>' + key(LEVELS.filter(function (l) { return fl.some(function (x) { return x.row.level === l; }); })) + '</div><dl class="co-facts">' + facts.filter(function (f) { return f[1]; }).map(function (f) { return '<div><dt>' + esc(f[0]) + '</dt><dd>' + esc(plain(f[1])) + (f[2] ? '<small>' + esc(f[2]) + '</small>' : '') + '</dd></div>'; }).join('') + '</dl></div>'
      + '<section><h2>' + plural(fp.length, 'country', 'countries') + ' it names</h2><p class="co-p">Open a row for what the source says and a link to it. No report gives a volume or share per country, so we cannot say how much comes from each.' + (fl.length ? ' Flagged is Raised risk or higher, or Early sign where nothing is higher.' : '') + '</p>'
      + '<div class="co-rows"><div class="co-rh" aria-hidden="true"><span>Country</span><span>Named for</span><span>Crop level' + (cropDate() ? ', ' + cropDate() : '') + '</span><span>Evidence</span><span>Food risk score</span></div>'
      + fp.map(function (r) {
        var by = {}; r.claims.forEach(function (c) { var k = kind(c.role); (by[k] = by[k] || []).push(short(c.commodity)); });
        return '<details class="co-r"><summary><b>' + esc(r.name) + '</b><span>' + ['source', 'make', 'process', 'sell', 'closed'].filter(function (k) { return by[k]; }).map(function (k) { return '<i>' + VERB[k] + '</i> ' + esc(uniq(by[k]).map(low).join(', ')); }).join('<br>') + '</span><span>' + cropCell(r, old) + '</span><span>' + esc(grade(r)) + '</span><span>' + (fdrs(r.iso) == null ? 'n/a' : fdrs(r.iso)) + '</span></summary><div class="co-rb">'
          + r.flags.map(function (f) { return '<p class="co-why">' + lv(f.level) + ' ' + esc(plain(cap(f.crop_label) + ': ' + f.reason)) + '</p>'; }).join('') + '<ul>' + r.claims.map(claimHtml).join('') + '</ul><p class="co-go">' + country(r.iso) + (r.flags[0] ? FSCrop.links(r.iso, r.flags[0].crop, { skip: ['country', 'elnino'], cls: 'co-a' }).map(function (x) { return x.html; }).join('') : '') + '</p></div></details>';
      }).join('') + '</div></section>'
      + (b && b.top.length && !old ? '<section><h2>Buyers that depend on the same origins</h2><p class="co-p">These importers get much of one product from a country ' + esc(name) + ' names for it. The share covers every seller in that country. It does not show that ' + esc(name) + ' sells to them.</p>' + buyerTable(b.top.slice(0, 3)) + '<p class="co-n">Source: FAOSTAT trade matrix, ' + esc(b.top[0].year) + '. Buyer dependence is ' + b.score + ' of 100: it is higher when importers with a high food risk score get more of a product from the origins ' + esc(name) + ' names.</p></section>' : '')
      + '<section class="co-folds">' + fold('What the reports do not say (' + gaps.length + ')', gaps.length ? '<ul>' + gaps.map(function (g) { return '<li>' + esc(plain(g)) + '</li>'; }).join('') + '</ul>' : '')
      + fold('Sold, left or closed: on record, not counted (' + past.length + ')', past.length ? '<ul>' + past.map(function (c) { return '<li>' + esc(cname(c.iso3, c.country)) + ', ' + esc(label(c.commodity)) + ': ' + esc(c.status) + (c.end_date ? ' ' + esc(c.end_date) : '') + '</li>'; }).join('') + '</ul>' : '')
      + fold('Export rank of these origins, modelled', ranks ? '<p>Where a country it names also ranks among the largest exporters of a staple (USDA PSD). This says how big the country is, not how much the company ships.</p><ul>' + ranks + '</ul>' : '')
      + fold('Ownership and research note', rec.meta_notes ? '<p>' + esc(plain(rec.meta_notes)) + '</p>' : '')
      + (name === 'Bunge' && cos().Viterra ? '<p class="co-n">Viterra joined Bunge in July 2025. ' + link('Viterra') + ' keeps its record from before the merger.</p>' : '') + '</section>';
    drawMap($('co-map'), fp, fl, { alt: name + ': ' + countLine(fp) });
  }
  /* The short sector profile some of these firms have in data/commodity_flows.json, with its own source where one is on file. */
  function profile(name) {
    var co = typeof _beefCompanyFor === 'function' ? _beefCompanyFor(name) : null; if (!co) return '';
    var reg = (window.__BEEF_DATA__ && window.__BEEF_DATA__._sources) || {}, src = co.src && reg[co.src], u = src && safe(src.url), nm = src && (src.short || src.label || co.src), at = (co.sourcing || []).map(function (i) { return inn(i); });
    var L = [['Where, in this profile', and(at)], ['Head office', co.hq], ['What it could disclose, our view', co.improve]].filter(function (x) { return x[1]; });
    return '<section class="co-prof"><h2>' + esc(cap(String(co._commodity || 'beef'))) + ' profile, ' + (co.flag !== 'sourced' ? 'modelled' : src ? 'sourced' : 'source not on file') + '</h2>' + [co.metric, co.note].filter(Boolean).map(function (t) { return '<p>' + esc(plain(t)) + '</p>'; }).join('')
      + '<dl class="co-facts">' + L.map(function (x) { return '<div><dt>' + x[0] + '</dt><dd>' + esc(plain(x[1])) + '</dd></div>'; }).join('') + '</dl><p class="co-n">Source: ' + (u ? '<a class="co-a" href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(plain(nm)) + '</a>' : src ? esc(plain(nm)) : 'none on file for this profile') + (src && src.year ? ', ' + esc(src.year) : '') + '.</p></section>';
  }
  function modelled(name, el) {
    var E = buildCompanyIndex()[name] || [], by = {}; E.forEach(function (e) { (by[e.iso] = by[e.iso] || { iso: e.iso, name: e.country, goods: [] }).goods.push(e.commodity); });
    var L = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return a.name.localeCompare(b.name); }), goods = uniq(E.map(function (e) { return e.commodity; })), hi = L.filter(function (r) { return fdrs(r.iso) >= 76; }).length, mid = L.filter(function (r) { return fdrs(r.iso) >= 51 && fdrs(r.iso) < 76; }).length, none = L.filter(function (r) { return fdrs(r.iso) == null; }).length;
    $('co-lede').textContent = L.length ? 'Modelled. We have no cited country list for this company, so there is no crop level here.' : 'We have no record of this company. Try the search box.';
    el.innerHTML = back + (L.length ? profile(name) + '<section><h2>' + plural(L.length, 'country', 'countries') + ' linked to its products</h2><p class="co-p">They trade ' + esc(and(goods.slice(0, 6).map(short).map(low))) + (goods.length > 6 ? ' or ' + (goods.length - 6) + ' other products' : '') + '. That is not evidence that ' + esc(name) + ' buys or sells there. By food risk score: ' + hi + ' at 76 or more, ' + mid + ' at 51-75, ' + (L.length - hi - mid - none) + ' at 50 or less' + (none ? ', ' + none + ' without a score' : '') + '.</p>'
      + '<ul class="co-o">' + L.map(function (r) { return '<li>' + country(r.iso) + '<small>' + esc(uniq(r.goods).slice(0, 3).map(short).join(', ')) + (fdrs(r.iso) == null ? '' : ', risk score ' + fdrs(r.iso)) + '</small></li>'; }).join('') + '</ul></section>' : '');
  }

  /* ---------- wiring ---------- */
  function paint() {
    if (!$('company-results')) return;
    var h1 = document.querySelector('#tab-companies .page-title'); if (h1) h1.textContent = S.open || 'Where food companies source';
    $('company-results').classList.toggle('is-detail', !!S.open);
    if (S.open) detail(S.open); else list();
  }
  function toTop() { var p = document.querySelector('#tab-companies .content-page'); if (p) p.scrollTop = 0; try { window.scrollTo(0, 0); } catch (e) {} }
  function load() {
    if (S.loading) return; S.loading = true;
    loadGeo().then(paint);
    if (window.FSCrop) FSCrop.load().then(function () { S.crops = 'ok'; paint(); }, function () { S.crops = 'fail'; paint(); }); else { S.crops = 'fail'; paint(); }
    if (typeof loadTradeMatrix === 'function') loadTradeMatrix().then(function (m) { S.matrix = m ? 'ok' : 'fail'; paint(); });
  }
  window.FSCompanies = { kind: kind, product: product, named: named, share: share, footprint: footprint, buyers: buyers, state: S };   // for tests/test_companies.cjs
  var tries = 0;
  window.initCompaniesTab = function () {
    var el = $('company-results'); if (!el) return;
    /* The company file arrives with the rest of the live data; until then say so. */
    if (typeof LIVE === 'undefined' || !LIVE.companies || !LIVE.commodity_flows) { if (tries++ < 60) { if (!el.innerHTML) el.innerHTML = '<p class="co-none">Loading the company records</p>'; return setTimeout(window.initCompaniesTab, 250); } }
    tries = 0;
    var q = null; try { q = new URLSearchParams(location.search).get('company'); } catch (e) {}
    S.open = q ? resolve(q) : null; if (!S.open) { S.q = ($('company-search-input') || {}).value || ''; S.q = S.q.trim().length > 1 ? S.q.trim() : ''; }
    load(); paint();
  };
  window.onCompanySearch = function (v) {
    v = String(v || '').trim(); S.q = v.length > 1 ? v : ''; S.more = 24;
    if (S.open) { S.open = null; try { updateURL({ tab: 'companies', company: null }); } catch (e) {} }
    paint();
  };
  window.showCompanyDetail = function (n) {
    S.open = resolve(n); try { updateURL({ tab: 'companies', company: S.open }); } catch (e) {}
    load(); paint(); toTop();
  };
  document.addEventListener('click', function (e) {
    var root = e.target.closest && e.target.closest('#tab-companies'); if (!root || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest('[data-co],[data-co-back],[data-co-more]'), tr = !a && !e.target.closest('a,button') && e.target.closest('[data-row]');
    if (tr) { if (String(window.getSelection && getSelection() || '')) return; return window.showCompanyDetail(tr.getAttribute('data-row')); }
    if (!a) return; e.preventDefault();
    if (a.hasAttribute('data-co')) return window.showCompanyDetail(a.getAttribute('data-co'));
    if (a.hasAttribute('data-co-more')) { var n0 = S.more, nx; S.more += 24; paint(); nx = document.querySelectorAll('#company-results .co-o li a')[n0]; if (nx) nx.focus({ preventScroll: true }); return; }
    var i = $('company-search-input'); if (i) i.value = ''; window.onCompanySearch(''); toTop();
  });
  var over = function (e) { var tr = e.target.closest && e.target.closest('#company-results [data-row]'); if (tr && tr.getAttribute('data-row') !== S.map) focusRow(tr.getAttribute('data-row')); };
  document.addEventListener('mouseover', over); document.addEventListener('focusin', over);
  var rs, rw = window.innerWidth; window.addEventListener('resize', function () { if (window.innerWidth === rw) return; rw = window.innerWidth; clearTimeout(rs);   /* a phone's address bar changes the height only: open rows stay open */
    rs = setTimeout(function () { var t = $('tab-companies'); if (t && t.classList.contains('active')) { if (S.open) paint(); else focusRow(S.map); } }, 200); });

  var st = document.createElement('style'); st.id = 'fs-companies-css'; st.textContent =
    '#tab-companies .content-page{gap:16px;}#tab-companies .content-page>*{flex-shrink:0;}#tab-companies .page-header{margin:0;}#tab-companies .co-lede{margin:8px 0 0;font-size:16px;line-height:1.5;color:var(--t1);max-width:72ch;}'
    + '.co-search{display:block;width:100%;max-width:440px;min-height:40px;padding:8px 12px;border:1px solid var(--b3);border-radius:3px;background:var(--bg1);color:var(--t1);font:400 14px/1.4 Geist,sans-serif;}.co-search::placeholder{color:var(--t2);opacity:1;}'
    + '#tab-companies :is(a,button,input,summary):focus-visible{outline:2px solid var(--accent);outline-offset:2px;}'
    + '.co-top{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,456px);gap:32px;align-items:start;}.co-top.is-d{grid-template-columns:minmax(0,1fr) 320px;}.co-top:not(.is-d) .co-side{position:sticky;top:0;}'
    + '.co-t{width:100%;border-collapse:collapse;font-size:14px;line-height:1.45;color:var(--t1);}.co-t thead th{padding:4px 16px 8px 0;border-bottom:1px solid var(--b2);font-size:12px;font-weight:400;color:var(--t2);text-align:left;}.co-t tbody :is(th,td){padding:8px 16px 8px 0;border-bottom:1px solid var(--b1);font-weight:400;text-align:left;vertical-align:top;}'
    + '.co-t small,.co-o small,.co-facts small,.co-l small{display:block;font-size:12px;line-height:1.45;color:var(--t2);}.co-main thead th:nth-child(1){width:27%;}.co-main thead th:nth-child(3){width:96px;}.co-main [data-row]{cursor:pointer;}.co-main .is-map>*{background:var(--bg2);}.co-main tbody th .co-a{font-weight:600;}'
    + '.co-b{max-width:960px;}.co-b thead th:nth-child(1){width:20%;}.co-b thead th:nth-child(3){width:32%;}'
    + '.co-a{color:var(--t1);text-decoration:underline;text-decoration-color:var(--b3);text-underline-offset:3px;text-decoration-thickness:1px;}.co-a:hover{text-decoration-color:currentColor;}'
    + '.co-l{display:grid;grid-template-columns:104px minmax(0,1fr);gap:0 8px;}.co-l+.co-l,.co-more{margin-top:4px;}.co-more{display:block;}.co-lv{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;height:20px;}.co-lv svg{flex:none;}.co-lv b{font-weight:500;}.co-n{font-size:12px;line-height:1.5;color:var(--t2);}p.co-n{margin:8px 0 0;max-width:84ch;}'
    + '.co-map{min-height:180px;}.co-map svg{display:block;width:100%;height:auto;}.co-map .ewm-ic{width:14px;height:14px;}.co-land path{fill:#1c1c24;stroke:var(--bg1);stroke-width:.6;}.co-land .is-on{fill:#5d7690;}.co-land .is-off{fill:#34404e;}.co-map text{font:500 11px Geist,sans-serif;fill:var(--t1);stroke:#0b0b0d;stroke-width:3px;paint-order:stroke;stroke-linejoin:round;pointer-events:none;}'
    + '.co-cap{margin:8px 0 0;min-height:36px;font-size:12px;line-height:1.5;color:var(--t2);}.co-key{list-style:none;display:flex;flex-wrap:wrap;gap:4px 16px;margin:8px 0 0;padding:0;font-size:12px;line-height:1.5;color:var(--t2);}.co-key li{display:inline-flex;align-items:center;gap:6px;}.co-key i{width:12px;height:12px;border-radius:2px;background:#5d7690;}.co-key .is-off{background:#34404e;}'
    + '#company-results section{margin-top:32px;}#company-results section>h2{margin:0 0 4px;font-size:18px;font-weight:600;line-height:1.35;color:var(--t1);}.co-p{margin:0 0 12px;font-size:14px;line-height:1.5;color:var(--t2);max-width:80ch;}.co-none{margin:24px 0;font-size:14px;color:var(--t2);}'
    + '.co-o{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(248px,1fr));gap:0 32px;}.co-o li{padding:8px 0;border-top:1px solid var(--b1);font-size:14px;line-height:1.4;min-width:0;overflow-wrap:anywhere;}.co-btn{margin-top:16px;min-height:36px;padding:6px 16px;border:1px solid var(--b3);border-radius:3px;background:none;color:var(--t1);font:500 14px/1.4 Geist,sans-serif;cursor:pointer;}.co-btn:hover{border-color:var(--t2);}'
    + '.co-back{margin:0 0 16px;font-size:14px;}'
    + '.co-prof{max-width:88ch;}.co-prof p:not(.co-n){margin:0 0 8px;font-size:14px;line-height:1.5;color:var(--t1);}.co-facts{margin:0;font-size:14px;line-height:1.45;}.co-facts>div{display:grid;grid-template-columns:120px minmax(0,1fr);gap:8px;padding:8px 0;border-top:1px solid var(--b1);}.co-facts>div:first-child{border-top:0;padding-top:0;}.co-facts dt{color:var(--t2);font-size:12px;line-height:20px;}.co-facts dd{margin:0;color:var(--t1);}'
    + '.co-rh,.co-r summary{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.7fr) minmax(0,1.7fr) 104px 104px 16px;gap:4px 16px;}.co-rh{padding:4px 0 8px;font-size:12px;color:var(--t2);}.co-r{border-top:1px solid var(--b1);}.co-r summary{padding:8px 0;font-size:14px;line-height:1.45;color:var(--t1);cursor:pointer;list-style:none;}.co-r summary::-webkit-details-marker{display:none;}.co-r summary::after{content:"";width:7px;height:7px;margin-top:4px;border:solid var(--t2);border-width:0 1.5px 1.5px 0;transform:rotate(45deg);}.co-r[open] summary::after{transform:translateY(4px) rotate(225deg);}.co-r summary:hover{background:var(--bg2);}.co-r summary>b{font-weight:600;}.co-r summary i{font-style:normal;color:var(--t2);}'
    + '.co-rb{padding:4px 0 16px;max-width:88ch;font-size:14px;line-height:1.55;color:var(--t2);}.co-rb ul{margin:0;padding:0;list-style:none;}.co-rb li{padding:8px 0;}.co-rb li b{color:var(--t1);font-weight:600;}.co-rb p{margin:4px 0;}.co-why{color:var(--t1);}.co-why .co-lv{margin-right:8px;vertical-align:top;}.co-go{display:flex;flex-wrap:wrap;gap:4px 16px;}'
    + '.co-f{border-top:1px solid var(--b1);}.co-f summary{padding:12px 0;font-size:14px;font-weight:500;color:var(--t1);cursor:pointer;}.co-f>div{padding:0 0 16px;max-width:88ch;font-size:14px;line-height:1.55;color:var(--t2);}.co-f p{margin:0 0 8px;}.co-f ul{margin:0;padding-left:16px;}.co-f li+li{margin-top:4px;}'
    + '@media (max-width:1100px){.co-top,.co-top.is-d{grid-template-columns:minmax(0,1fr);}.co-top:not(.is-d) .co-side{position:static;}}'
    + '@media (max-width:640px){#tab-companies .content-page{padding-left:16px;padding-right:16px;}.co-search{max-width:none;min-height:44px;font-size:16px;}.co-t thead{display:none;}.co-main tbody td:last-child::before{content:"Cited claims: ";color:var(--t2);}.co-main tbody td:last-child small{display:inline;margin-left:8px;}.co-t tbody tr{display:block;padding:12px 0;border-bottom:1px solid var(--b1);}.co-t tbody :is(th,td){display:block;padding:0 0 4px;border:0;}.co-rh{display:none;}.co-r summary{grid-template-columns:minmax(0,1fr) 16px;padding:12px 0;}.co-r summary>*{grid-column:1;}.co-r summary::after{grid-column:2;grid-row:1;}.co-r summary>span:nth-of-type(3)::before{content:"Evidence: ";color:var(--t2);}.co-r summary>span:nth-of-type(4)::before{content:"Food risk score: ";color:var(--t2);}}';
  document.head.appendChild(st);
})();
