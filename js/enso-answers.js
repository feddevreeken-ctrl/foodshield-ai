/* FoodShield El Niño answers (2026-12-24): the three open figures that answer Shipping (what grain freight costs),
   Prices (the price path now against the last two El Niños) and People (where need is highest). Each takes plain feed
   data and returns numbers or HTML; every figure comes from the feed it is given. Read by index.html, tested by
   tests/test_enso_answers.cjs. */
(function (root) {
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  var pct = function (v) { var r = Math.round(Math.abs(v)); return (r ? (v > 0 ? '+' : '-') : '') + r + '%'; };
  var usd = function (v) { return '$' + v.toFixed(2); };
  var mon = function (iso) { return MON[+String(iso).slice(5, 7) - 1] + ' ' + String(iso).slice(0, 4); };
  var idx = function (iso) { return +String(iso).slice(0, 4) * 12 + (+String(iso).slice(5, 7) - 1); };
  var monOf = function (i) { return MON[((i % 12) + 12) % 12] + ' ' + Math.floor(i / 12); };
  var median = function (a) { a = a.slice().sort(function (x, y) { return x - y; }); return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : null; };

  /* Freight: the Gulf route against the Pacific Northwest route, which does not use the canal. Read in percent: the Gulf voyage
     is longer, so the same market rise is always more dollars there (2026-12-26). */
  function freight(series) {
    var g = series && series.ocean_gulf_japan, p = series && series.ocean_pnw_japan;
    if (!g || !p || !g.latest || !p.latest || !g.year_ago || !p.year_ago || g.latest.date !== p.latest.date) return null;
    var up = g.latest.value - g.year_ago.value, upP = p.latest.value - p.year_ago.value;
    return { month: mon(g.latest.date), gulf: g.latest.value, gulf0: g.year_ago.value, pnw: p.latest.value, pnw0: p.year_ago.value, up: up, upPnw: upP, own: up - upP,
      gulfPct: (g.latest.value / g.year_ago.value - 1) * 100, pnwPct: (p.latest.value / p.year_ago.value - 1) * 100, g: g.points || [], p: p.points || [] };
  }
  function freightFigure(series, head, phone) {
    var f = freight(series); if (!f || f.g.length < 6) return '';
    var W = phone ? 360 : 1380, H = phone ? 230 : 210, L = 40, R = W - (phone ? 92 : 170), T = 14, B = H - 28;
    var i0 = idx(f.g[0].date), i1 = idx(f.g[f.g.length - 1].date), hi = Math.ceil(Math.max.apply(null, f.g.concat(f.p).map(function (q) { return q.value; })) / 20) * 20;
    var X = function (d) { return L + (idx(d) - i0) / (i1 - i0) * (R - L); }, Y = function (v) { return B - v / hi * (B - T); }, s = '';
    for (var v = 0; v <= hi; v += 20) s += '<line x1="' + L + '" x2="' + R + '" y1="' + Y(v) + '" y2="' + Y(v) + '" class="ea-grid"/><text x="' + (L - 8) + '" y="' + (Y(v) + 4) + '" text-anchor="end">$' + v + '</text>';
    for (var y = Math.ceil(i0 / 12); y * 12 <= i1; y++) { var x = X(y + '-01'); s += '<line x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="' + T + '" y2="' + B + '" class="ea-grid"/><text x="' + x.toFixed(1) + '" y="' + (B + 18) + '" text-anchor="middle">Jan ' + y + '</text>'; }
    var line = function (pts, cls, label, val) { var q = pts[pts.length - 1];
      return '<path class="' + cls + '" d="' + pts.map(function (k, i) { return (i ? 'L' : 'M') + X(k.date).toFixed(1) + ',' + Y(k.value).toFixed(1); }).join('') + '"/>' +
        '<text class="ea-b" x="' + (R + 10) + '" y="' + (Y(q.value) - 2).toFixed(1) + '">' + usd(val) + '</text><text x="' + (R + 10) + '" y="' + (Y(q.value) + 14).toFixed(1) + '">' + label + '</text>'; };
    var fast = f.up > 0 && f.gulfPct > f.pnwPct + 1, mv = function (v) { return Math.round(Math.abs(v)) + '% ' + (v < 0 ? 'less' : 'more'); };
    return '<figure class="enso-plate ea-plate ea-freight" data-kind="observed">' + head('Grain freight from the US Gulf to Japan costs ' + mv(f.gulfPct) + ' than a year ago', 'USDA AMS, Grain Transportation Report · monthly average, US$ per MT') +
      '<div class="plate-body"><p class="enso-plate-lede">The US Gulf averaged <b>' + usd(f.gulf) + ' per MT</b> in ' + f.month + ', against ' + usd(f.gulf0) + ' a year earlier' + (f.up > 0 ? ': about $' + (Math.round(f.up * 60000 / 1e4) / 100).toFixed(2) + ' million more on a 60,000 MT cargo' : '') + '. ' +
      (f.up <= 0 ? '' : 'The Pacific Northwest route, which avoids the canal, costs ' + mv(f.pnwPct) + (fast ? ', so part of the Gulf rise may be the canal.' : '. These averages cannot show what part is the canal.')) + '</p>' +
      '<svg class="ea-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc('Monthly grain freight to Japan, ' + mon(f.g[0].date) + ' to ' + f.month + ': US Gulf ' + usd(f.gulf) + ', Pacific Northwest ' + usd(f.pnw) + ' per MT') + '">' + s +
      line(f.g, 'ea-l is-now', 'US Gulf', f.gulf) + line(f.p, 'ea-l is-ref', phone ? 'Pacific NW' : 'Pacific Northwest', f.pnw) + '</svg>' +
      '</div></figure>';
  }

  /* One market through each event: k is months from the December peak, base = March of the El Niño year. */
  function paths(A) {
    if (!A || !A.countries || !A.events) return null;
    var pk = {}; A.events.forEach(function (e) { pk[e.label] = idx(e.peak_month); });
    var rows = A.countries.map(function (c) {
      var ev = c.events || {}, now = ev['2026-27'], last = now && now[now.length - 1]; if (!last) return null;
      var past = function (lab) { var s = ev[lab]; if (!s) return null;
        var at = s.filter(function (q) { return q[0] === last[0]; })[0], top = s.reduce(function (a, b) { return b[1] > a[1] ? b : a; });
        return { same: at ? at[1] - 100 : null, peak: top[1] - 100, k: top[0], when: monOf(pk[lab] + top[0]) }; };
      return { iso: c.iso, name: c.name, market: c.market, commodity: c.commodity, type: c.price_type, now: last[1] - 100, k: last[0], when: monOf(pk['2026-27'] + last[0]), a: past('2015-16'), b: past('2023-24'), events: ev };
    }).filter(Boolean).sort(function (x, y) { return y.now - x.now; });
    var same = rows.map(function (r) { return r.a && r.a.same; }).filter(function (v) { return typeof v === 'number'; });
    return { rows: rows, pk: pk, sameMedian: median(same), n15: same.length };
  }
  function pathFigure(A, head, phone, nameOf) {
    var D = paths(A), z = D && (D.rows.filter(function (r) { return r.iso === 'ZAF' && r.a && r.b; })[0] || D.rows.filter(function (r) { return r.a && r.b; })[0]); if (!z) return '';
    var K0 = A.window.from, K1 = A.window.to, W = phone ? 360 : 640, H = phone ? 300 : 340, L = 44, R = W - 16, T = 26, B = H - 30, all = [];
    ['2015-16', '2023-24', '2026-27'].forEach(function (e) { (z.events[e] || []).forEach(function (q) { all.push(q[1]); }); });
    var lo = Math.floor(Math.min.apply(null, all.concat([100])) / 20) * 20, hi = Math.ceil(Math.max.apply(null, all) / 20) * 20;
    var X = function (k) { return L + (k - K0) / (K1 - K0) * (R - L); }, Y = function (v) { return B - (v - lo) / (hi - lo) * (B - T); }, s = '';
    for (var v = lo; v <= hi; v += 20) s += '<line x1="' + L + '" x2="' + R + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '" class="ea-grid' + (v === 100 ? ' is-base' : '') + '"/><text x="' + (L - 8) + '" y="' + (Y(v) + 4).toFixed(1) + '" text-anchor="end">' + (v === 100 ? '0' : pct(v - 100)) + '</text>';
    [[K0, 'March', 'start'], [0, 'December', 'middle'], [6, 'June', 'middle'], [K1, 'March', 'end']].forEach(function (t) { s += '<text x="' + X(t[0]).toFixed(1) + '" y="' + (B + 20) + '" text-anchor="' + t[2] + '">' + t[1] + '</text>'; });
    s += '<line class="ea-nowline" x1="' + X(z.k).toFixed(1) + '" x2="' + X(z.k).toFixed(1) + '" y1="' + T + '" y2="' + B + '"/>';
    var line = function (e, cls) { return '<path class="ea-l ' + cls + '" d="' + z.events[e].map(function (q, i, a) { return (i && q[0] === a[i - 1][0] + 1 ? 'L' : 'M') + X(q[0]).toFixed(1) + ',' + Y(q[1]).toFixed(1); }).join('') + '"/>'; };
    var top = function (p, cls, e) { return '<circle class="' + cls + '" cx="' + X(p.k).toFixed(1) + '" cy="' + Y(p.peak + 100).toFixed(1) + '" r="3.5"/><text class="ea-b ' + cls + '" x="' + (p.k > K1 - 6 ? R : X(p.k)).toFixed(1) + '" y="' + (Y(p.peak + 100) - 9).toFixed(1) + '" text-anchor="' + (p.k > K1 - 6 ? 'end' : 'middle') + '">' + (phone ? e + ' ' + pct(p.peak) : e + ': ' + pct(p.peak) + ', ' + p.when) + '</text>'; };
    s += line('2015-16', 'is-15') + line('2023-24', 'is-23') + line('2026-27', 'is-now') + top(z.a, 'is-15', '2015-16') + top(z.b, 'is-23', '2023-24') +
      '<circle class="is-now" cx="' + X(z.k).toFixed(1) + '" cy="' + Y(z.now + 100).toFixed(1) + '" r="4.5"/><text class="ea-b is-now" x="' + (X(z.k) - 9).toFixed(1) + '" y="' + (Y(z.now + 100) - 10).toFixed(1) + '" text-anchor="end">Now ' + pct(z.now) + '</text>';
    var cell = function (p) { return p ? '<td>' + (p.same == null ? '-' : pct(p.same)) + '</td><td>' + (p.peak < 3 ? 'no rise' : '<b>' + pct(p.peak) + '</b> <span>' + p.when + '</span>') + '</td>' : '<td colspan="2" class="ea-none">no series</td>'; };
    var nm = nameOf || function (r) { return r.name; };
    var crop = String(z.commodity).replace(/^(\w+) \((\w+)\)$/, '$2 $1').toLowerCase();
    return '<figure class="enso-plate ea-plate ea-paths" data-kind="observed">' + head('Maize prices now against the last two El Niños', 'FAO GIEWS FPMA · after inflation · change since March of the El Niño year') +
      '<div class="plate-body"><p class="enso-plate-lede">' + esc(nm(z)) + '’s ' + (z.type || '') + ' ' + esc(crop) + ' price is <b>' + pct(z.now) + ' since March</b>. At the same stage it was ' + pct(z.a.same) + ' in 2015 and ' + pct(z.b.same) + ' in 2023' + (z.a.k > z.k && z.b.k > z.k ? ', and both times the peak came later' : '') + '.</p>' +
      '<div class="ea-split"><div><h4>' + esc(nm(z)) + ', ' + esc(crop) + ', ' + esc(z.market) + '</h4><svg class="ea-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(nm(z) + ' maize price since March: now ' + pct(z.now) + '; peaks ' + pct(z.a.peak) + ' in ' + z.a.when + ' and ' + pct(z.b.peak) + ' in ' + z.b.when) + '">' + s + '</svg></div>' +
      '<div class="ea-tblwrap" tabindex="0" role="region" aria-label="Maize price by country against the last two El Niños"><table class="ea-table"><thead><tr><th scope="col" rowspan="2">Country</th><th scope="col" rowspan="2">Now</th><th scope="colgroup" colspan="2">2015-16</th><th scope="colgroup" colspan="2">2023-24</th></tr><tr><th scope="col">Same stage</th><th scope="col">Peak</th><th scope="col">Same stage</th><th scope="col">Peak</th></tr></thead><tbody>' +
      D.rows.map(function (r) { return '<tr><th scope="row">' + esc(nm(r)) + '</th><td><b>' + pct(r.now) + '</b> <span>' + r.when.slice(0, 3) + '</span></td>' + cell(r.a) + cell(r.b) + '</tr>'; }).join('') + '</tbody></table></div></div></div>' +
      '<figcaption class="enso-log">Past paths are history, not a forecast: harvests, currencies and trade policy moved these prices too. Peaks are the highest month up to March two years on.</figcaption></figure>';
  }

  /* People in IPC Phase 3 or worse: analyses still running are ranked; ended ones are listed, never ranked with them. */
  function need(rows) {
    var by = function (a, b) { return b.n - a.n; };
    return { live: rows.filter(function (r) { return !r.ended; }).sort(by), ended: rows.filter(function (r) { return r.ended; }).sort(by) };
  }
  function needFigure(rows, wfp, head) {
    var N = need(rows), TOP = 6, mill = function (n) { return n >= 1e6 ? (n / 1e6).toFixed(1) + ' million' : (Math.round(n / 1e4) * 1e4).toLocaleString('en-GB'); }; if (!rows.length) return '';
    var row = function (r) { return '<tr><th scope="row">' + esc(r.name) + '</th><td><b>' + mill(r.n) + '</b></td><td class="ea-bar"><i style="width:' + Math.min(100, r.pct).toFixed(0) + '%"></i><span>' + Math.round(r.pct) + '%</span></td><td>' + esc(String(r.period || 'not stated').replace(' (projection)', allProj ? '' : ' (projection)')) + '</td></tr>'; }, allProj = false;
    var table = function (list) { allProj = list.every(function (r) { return /\(projection\)/.test(r.period || ''); }); return '<div class="ea-tblwrap" tabindex="0" role="region" aria-label="People in IPC Phase 3 or worse by country"><table class="ea-table ea-need-t"><thead><tr><th scope="col">Country</th><th scope="col">People in crisis or worse</th><th scope="col">Share of the people analysed</th><th scope="col">' + (allProj ? 'Projection for' : 'Period of the analysis') + '</th></tr></thead><tbody>' + list.map(row).join('') + '</tbody></table></div>'; };
    var many = function (r) { return parseFloat((/[\d.]+/.exec(r.text) || [0])[0]); }, reg = ((wfp && wfp.regional) || []).slice().sort(function (a, b) { return many(b) - many(a); });
    return '<figure class="enso-plate ea-plate ea-need" data-kind="reported">' + head('Most people in crisis, countries with a current count', 'IPC and Cadre Harmonisé, Phase 3 or worse · El Niño-exposed countries') +
      '<div class="plate-body"><div class="ea-split is-need"><div>' + (N.live.length ? table(N.live.slice(0, TOP)) : '<p>Every analysis on file has ended.</p>') +
      (N.live.length > TOP ? '<details class="enso-evidence-note"><summary>' + (N.live.length - TOP) + ' more countries with an analysis still running</summary>' + table(N.live.slice(TOP)) + '</details>' : '') +
      (N.ended.length ? '<details class="enso-evidence-note"><summary>' + N.ended.length + ' countries whose latest analysis has ended, not ranked above' + (N.ended[0] ? ' (largest: ' + esc(N.ended[0].name) + ', ' + mill(N.ended[0].n) + ')' : '') + '</summary>' + table(N.ended) + '</details>' : '') + '</div>' +
      (reg.length ? '<div class="ea-reg"><h4>People El Niño could add, World Food Programme</h4><table class="ea-table"><thead><tr><th scope="col">Region</th><th scope="col">More people</th><th scope="col">Increase</th></tr></thead><tbody>' + reg.map(function (r) { var p = /^[^;]*\(\+?([\d.]+%)\)/.exec(r.text);
        return '<tr><th scope="row">' + esc(r.region) + '</th><td><b>' + esc(String(r.text).replace(/\s*[;(].*$/, '').replace(/ more$/, '')) + '</b></td><td>' + (p ? '+' + p[1] : '-') + '</td></tr>'; }).join('') + '</tbody></table><p>Projection of ' + esc(wfp.date_text || wfp.date || '') + ', to the ' + esc(wfp.horizon || '') + '.' +
        reg.map(function (r) { var m = /;\s*(.+?) the largest proportional increase \(([\d.]+%)\)/.exec(r.text); return m ? ' ' + esc(m[1]) + ' has the largest increase, ' + m[2] + '.' : ''; }).join('') + '</p></div>' : '') + '</div></div>' +
      '<figcaption class="enso-log">The counts are not added up, because each covers different people and months.' + (wfp && wfp.partial && wfp.partial.length ? ' Analysed only in part, so not in the table: ' + esc(wfp.partial.join('; ')) + '.' : '') + '</figcaption></figure>';
  }
  root.EnsoAnswers = { freight: freight, freightFigure: freightFigure, paths: paths, pathFigure: pathFigure, need: need, needFigure: needFigure };
})(typeof window !== 'undefined' ? window : globalThis);
