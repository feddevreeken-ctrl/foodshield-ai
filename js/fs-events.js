/* FoodShield - Watch > Disturbances: what moves food now, since when, which product and countries, and what is new this week
   (2026-12-26). One block per question, in the order a buyer asks them:
     ships      dry-bulk ships a day per sea lane against the same days in 2019-2023 (IMF PortWatch)
     since      export rules on record and GDACS alerts on one time axis
     fresh      reports published in the last 7 days
   The table of countries and the list of all reports stay in index.html (renderDisturbanceList), which calls these.
   Everything is read from the events that page already holds; a date the feed does not give is not filled in. */
(function (root) {
  'use strict';
  var DAY = 864e5, MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var unesc = function (s) { return String(s == null ? '' : s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'); };
  /* The loader escapes country and source but not titles: unescape, then escape once. */
  var esc = function (s) { return unesc(s).replace(/\s[\u2013\u2014]\s/g, ' - ').replace(/[\u2013\u2014]/g, '-').replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var and = function (a) { return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a.join(''); };
  var low = function (s) { return String(s || '').replace(/_/g, ' ').toLowerCase(); };
  var ms = function (s) { s = String(s || ''); var t = Date.parse(/^\d{4}-\d{2}$/.test(s) ? s + '-01' : s.slice(0, 10)); return isNaN(t) ? null : t; };
  /* A month stays a month: "2025-11" is never shown as a day. */
  var day = function (s) { s = String(s || ''); var t = ms(s); if (t == null) return 'undated'; var d = new Date(t); return (s.length > 7 ? d.getUTCDate() + ' ' : '') + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
  var pct = function (v) { return (v > 0 ? '+' : v < 0 ? '-' : '') + Math.abs(Math.round(v)) + '%'; };
  var id = function (e) { return String(e.id).replace(/[^\w\-:.]/g, ''); };
  var open = function (e, t) { return '<button type="button" class="ds-o" onclick="openDisturbanceDetail(\'' + id(e) + '\')">' + t + '</button>'; };
  var laneName = function (e) { return unesc(e.title).replace(/^Chokepoint:\s*/, '').replace(/\s*\(.*\)$/, ''); };
  /* The date the finding is about. A crisis row made by our own rules carries the day the rules ran, which says nothing about
     how new the finding is; a phase is published per month. */
  function dated(e) {
    if (e.derived) { var m = /\d{4}-\d{2}-\d{2} to (\d{4}-\d{2}-\d{2}) \(calendar months\)/.exec(e.detail || ''); return m ? m[1] : ''; }
    return /^(fews|ipc)_/.test(e.id) ? String(e.date || '').slice(0, 7) : String(e.date || '');
  }
  function latest(items) { return items.map(dated).filter(Boolean).sort().pop() || ''; }

  function lanes(events, laneOf) {
    return events.filter(function (e) { return e.type === 'chokepoint'; }).map(function (e) { return { e: e, name: laneName(e), l: laneOf(String(e.id).replace(/^choke_/, '')) }; })
      .sort(function (a, b) { return (a.l ? a.l.pct : 1e9) - (b.l ? b.l.pct : 1e9); });
  }
  var isDown = function (x) { return !!x.l && x.l.pct <= -10; };
  /* Share of the usual ships on one axis, 0 to 125%: the lanes differ too much in size to share an axis of ships. */
  function laneRow(x, name) {
    var t = x.e.transits || {}, l = x.l, to = (t.dependents || []).slice(0, 4).map(name).filter(Boolean);
    var n = function (v) { return v < 10 ? (+v).toFixed(1) : String(Math.round(v)); };
    return '<li><div class="fsv-n">' + open(x.e, esc(x.name)) + '<small>' + esc((t.commodities || []).slice(0, 3).join(', ').replace(/^./, function (c) { return c.toUpperCase(); })) + (to.length ? ' for ' + esc(and(to)) : '') + '</small></div>' +
      (l ? '<div class="fsv-b" aria-hidden="true"><i style="width:' + Math.max(0.5, Math.min(100, (100 + l.pct) / 1.25)) + '%"></i><u style="left:80%"></u></div><div class="fsv-v"><b>' + pct(l.pct) + '</b><small>' + n(l.now) + ' a day, usual ' + n(l.was) + '</small></div>'
        : '<div class="fsv-v is-none"><small>No ship count of its own</small></div>') + '</li>';
  }
  function ships(events, laneOf, name) {
    var L = lanes(events, laneOf); if (!L.length) return '';
    var down = L.filter(isDown), rest = L.filter(function (x) { return !isDown(x); }), one = L.filter(function (x) { return x.l; })[0];
    var row = function (x) { return laneRow(x, name); };
    return '<section class="fsv-s" aria-labelledby="fsv-ships"><h2 id="fsv-ships">' + (down.length ? 'Fewer ships than usual' : 'Ships on the food sea lanes') + '</h2>' +
      (one ? '<p class="fsv-p">Dry-bulk ships a day, the type that carries grain. ' + one.l.days + ' days to ' + day(one.l.to) + ' against the same days in ' + (one.l.years && one.l.years.length ? one.l.years[0] + '-' + one.l.years[one.l.years.length - 1] : 'earlier years') + ', which is the line. IMF PortWatch, estimated from ship signals. Foods and countries come from a fixed reference list.</p>' : '<p class="fsv-p">The ship counts did not load.</p>') +
      (down.length ? '<ul class="fsv-l">' + down.map(row).join('') + '</ul>' : one ? '<p>No lane is down 10% or more.</p>' : '') +
      (rest.length ? '<details class="ew-fold"><summary>' + rest.length + ' other lanes</summary><ul class="fsv-l">' + rest.map(row).join('') + '</ul></details>' : '') + '</section>';
  }

  /* Rules and GDACS alerts with a start date. to = the last day the source confirmed it. */
  function spells(events, rules, now) {
    var out = [];
    events.forEach(function (e) {
      if (e.type === 'restriction') {
        var r = rules.filter(function (x) { return 'restr_' + x.iso + '_' + String(x.commodity).replace(/\s+/g, '') === e.id && x.status !== 'historical'; })[0]; if (!r || ms(e.date) == null) return;
        var ok = !root.FSRules || root.FSRules.restrictionInForce(r, now);
        out.push({ e: e, kind: 'rule', r: r, from: String(e.date), to: ok ? null : r.confirmed_date, ok: ok });
      } else if (/^gdacs_/.test(e.id) && e.since) {
        var m = /Affected: ([^]*?)\.?$/.exec(unesc(e.detail)), c = m ? m[1].split(/,\s*/) : [unesc(e.country)];
        out.push({ e: e, kind: 'gdacs', from: e.since, to: null, ok: true, countries: c.filter(Boolean) });
      }
    });
    return out.sort(function (a, b) { return (a.kind === 'gdacs') - (b.kind === 'gdacs') || ms(b.from) - ms(a.from); });
  }
  function spellRow(x, o, x0, x1) {
    var X = function (t) { return Math.max(0, Math.min(100, 100 * (t - x0) / (x1 - x0))); }, a = X(ms(x.from)), b = X(x.to ? ms(x.to) : o.now), name, sub, say;
    if (x.kind === 'rule') {
      name = esc(x.r.country) + ', ' + esc(low(x.r.commodity)) + ': ' + esc(low(x.r.measure).replace(/\s*\(transition\)/, ''));
      var w = o.exportsOf(x.r.iso, x.r.commodity), nx = x.r.next_step;
      sub = (w && w.world_pct >= 1 ? 'Ships ' + Math.round(w.world_pct) + '% of world exports' + (w.top && w.top.length ? ', most to ' + esc(and(w.top.slice(0, 3).map(function (y) { return y.name; }))) : '') + '.' : 'Ships under 1% of world exports.') +
        (nx && nx.date ? ' From ' + day(nx.date) + ': ' + esc(nx.text) + '.' : '');
      if (!w) sub = nx && nx.date ? sub.replace(/^Ships[^.]*\. ?/, '') : '';
      say = 'since ' + day(x.from) + (x.ok ? '' : ', last confirmed ' + day(x.to));
    } else {
      var C = x.countries.slice().sort(function (p, q) { return o.sells(q) - o.sells(p); }), hit = o.flaggedIn(x.countries);
      var kind = String(x.e.title || '').split(/ in /)[0];
      name = esc(kind) + ', ' + (C.length > 3 ? esc(C.slice(0, 3).join(', ')) + ' and ' + (C.length - 3) + ' more' : esc(and(C)));
      sub = hit.length ? 'Crops at Alert or Warning there: ' + esc(hit.slice(0, 3).join('; ')) + (hit.length > 3 ? ' and more' : '') + '.' : 'No crop there is at Alert or Warning.';
      say = 'since ' + day(x.from);
    }
    return '<li><div class="fsv-n">' + open(x.e, name) + '<small>' + sub + '</small></div><div class="fsv-t" aria-hidden="true"><i style="left:' + a + '%;width:' + Math.max(0.8, b - a) + '%"></i>' + (x.ok ? '' : '<i class="is-open" style="left:' + b + '%;width:' + (X(o.now) - b) + '%"></i>') + '</div><div class="fsv-v"><small>' + say + '</small></div></li>';
  }
  function since(events, o) {
    var S = spells(events, o.rules, o.now); if (!S.length) return '';
    var d = new Date(Math.min.apply(null, S.map(function (x) { return ms(x.from); }))), x0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1), x1 = o.now;
    var ticks = [], k = new Date(x0), all = Math.round((x1 - x0) / (30.4 * DAY)), step = all > 30 ? 12 : all > 9 ? 3 : 1;
    for (var i = 0; k.getTime() < x1 && i < 400; i += step) { if ((k - x0) / (x1 - x0) < 0.8) ticks.push('<span style="left:' + 100 * (k - x0) / (x1 - x0) + '%">' + MON[k.getUTCMonth()] + (i === 0 || k.getUTCMonth() < step ? ' ' + k.getUTCFullYear() : '') + '</span>'); k = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth() + step, 1)); }
    var late = S.some(function (x) { return !x.ok; });
    return '<section class="fsv-s" aria-labelledby="fsv-since"><h2 id="fsv-since">Export rules and disaster alerts, and since when</h2>' +
      '<p class="fsv-p">Rules come from our list of government notices' + (o.reviewed ? ', last checked ' + day(o.reviewed) : '') + '. Alerts come from GDACS.' + (late ? ' Dashed: not confirmed again in the last 90 days.' : '') + '</p>' +
      '<ul class="fsv-l is-time">' + S.map(function (x) { return spellRow(x, o, x0, x1); }).join('') + '<li class="fsv-ax" aria-hidden="true"><div></div><div class="fsv-tk">' + ticks.join('') + '<span class="is-now">today</span></div><div></div></li></ul></section>';
  }

  /* New = published in the last 7 days before the newest report. Feeds that restate a standing figure every day (weather, river
     flow, exchange rates, our own rules) are left out: their date is today every day. */
  function freshList(events) {
    var L = events.filter(function (e) { return /^(rw|news)_/.test(e.id) && ms(e.date) != null; }), end = Math.max.apply(null, L.map(function (e) { return ms(e.date); }));
    return { from: end - 6 * DAY, to: end, list: L.filter(function (e) { return ms(e.date) >= end - 6 * DAY; }).sort(function (a, b) { return ms(b.date) - ms(a.date); }) };
  }
  function fresh(events, typeLabel) {
    var F = freshList(events); if (!F.list.length) return '';
    var seen = {}, main = [], rest = [];
    F.list.forEach(function (e) { var k = e.iso + e.type; if (e.type !== 'report' && !seen[k]) { seen[k] = 1; main.push(e); } else rest.push(e); });
    var li = function (e) {
      var u = unesc(e.url), t = esc(unesc(e.title).replace(/\s*\[(EN|FR|ES|AR)[^\]]*\]/g, '').replace(/\s+:/g, ':')), kind = e.claim ? 'Headline, not verified' : typeLabel(e.type);
      return '<li>' + (/^https?:\/\//i.test(u) ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + t + '</a>' : t) + '<small>' + esc(kind) + ', ' + esc(e.claim ? String(e.detail).replace(/^Reported by ([\w.-]+)\.[^]*$/, '$1') : e.source) + ', ' + day(e.date) + '</small></li>';
    };
    var began = events.filter(function (e) { return /^gdacs_/.test(e.id) && ms(e.since) >= F.from; }).length;
    return '<section class="fsv-s fsv-new" aria-labelledby="fsv-new"><h2 id="fsv-new">New this week</h2><p class="fsv-p">Published ' + day(new Date(F.from).toISOString().slice(0, 10)) + ' to ' + day(new Date(F.to).toISOString().slice(0, 10)) + '.' + (began ? '' : ' No new GDACS alert began in these days.') + '</p><ul>' + main.slice(0, 5).map(li).join('') + '</ul>' +
      (main.length > 5 || rest.length ? '<details class="ew-fold"><summary>' + (Math.max(0, main.length - 5) + rest.length) + ' more reports</summary><ul tabindex="0" aria-label="More reports of this week">' + main.slice(5).concat(rest).map(li).join('') + '</ul></details>' : '') + '</section>';
  }

  /* The answer: the lanes that lost most ships, then the rules. */
  function answer(events, o) {
    var D = lanes(events, o.laneOf).filter(isDown), big = D.filter(function (x) { return x.l.pct <= -25; }).slice(0, 3), R = spells(events, o.rules, o.now).filter(function (x) { return x.kind === 'rule'; });
    var a = big.length ? 'Far fewer dry-bulk ships, the type that carries grain, pass ' + and(big.map(function (x) { return esc(x.name.replace(/^Strait/, 'the Strait').replace(/^(Turkish Straits|Panama Canal|Suez Canal|Bab el-Mandeb Strait|Black Sea ports)$/, 'the $1')) + ' (' + pct(x.l.pct) + ')'; })) + ' than usual for the time of year.' : D.length ? 'Ship traffic is down on ' + D.length + ' food sea lanes.' : 'No food sea lane is 10% or more below its usual traffic.';
    var rl = R.map(function (x) { return esc(x.r.country) + ' has ' + (/^export permits/i.test(x.r.measure) ? 'export permits' : (/^[aeiou]/i.test(x.r.measure) ? 'an ' : 'a ') + esc(low(x.r.measure))) + ' on ' + esc(low(x.r.commodity)) + ' since ' + day(x.from) + (x.ok ? '' : ', last confirmed ' + day(x.to)); });
    return '<p class="ew-ans">' + a + '</p>' + (rl.length ? '<p class="ew-ans2">' + rl.join('. ') + '.</p>' : '');
  }

  root.FSEvents = { dated: dated, latest: latest, day: day, laneName: laneName, lanes: lanes, ships: ships, spells: spells, since: since, freshList: freshList, fresh: fresh, answer: answer };
  if (typeof document === 'undefined' || !document.head) return;
  var st = document.createElement('style'); st.id = 'fs-events-styles';
  st.textContent = '.fsv-two{display:grid;grid-template-columns:minmax(0,1.9fr) minmax(0,1fr);gap:0 64px;align-items:start;}.fsv-s{margin:32px 0 0;}.fsv-s h2,#fsv-crises{margin:0 0 4px;font-size:18px;font-weight:600;line-height:1.3;color:var(--t1);}.fsv-p{margin:0 0 8px;font-size:12px;line-height:1.5;color:var(--t2);max-width:84ch;}' +
    '.fsv-l{list-style:none;margin:0;padding:0;}.fsv-l li{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr) 136px;gap:4px 24px;align-items:center;padding:12px 0;border-top:1px solid var(--b1);}.fsv-l.is-time li{grid-template-columns:minmax(0,1.15fr) minmax(0,1fr) 172px;}' +
    '.fsv-n .ds-o{font-size:14px;}.fsv-s small{display:block;font-size:12px;line-height:1.45;color:var(--t2);}.fsv-v b{font-size:16px;font-weight:600;color:var(--t1);}.fsv-v{font-variant-numeric:tabular-nums;}.fsv-v.is-none{grid-column:2/-1;}' +
    '.fsv-b,.fsv-t{position:relative;height:8px;background:var(--bg3);}.fsv-b i,.fsv-t i{position:absolute;top:0;bottom:0;background:var(--t1);}.fsv-b i{left:0;}.fsv-b u{position:absolute;top:-4px;bottom:-4px;width:2px;margin-left:-1px;background:var(--accent);}' +
    '.fsv-t .is-open{background:none;box-sizing:border-box;border:1px dashed var(--t2);border-left:0;}.fsv-l .fsv-ax{padding:4px 0 0;}.fsv-tk{position:relative;height:18px;font-size:11px;color:var(--t2);}.fsv-tk span{position:absolute;white-space:nowrap;}.fsv-tk .is-now{right:0;}' +
    '.fsv-new ul{list-style:none;margin:0;padding:0;}.fsv-new li{padding:10px 0;border-top:1px solid var(--b1);font-size:13px;line-height:1.45;overflow-wrap:anywhere;}.fsv-new li a{color:var(--t1);text-decoration-color:var(--b3);text-underline-offset:3px;}.fsv-new li a:hover{text-decoration-color:currentColor;}.fsv-new li small{margin-top:2px;}' +
    '.fsv-new details ul{max-height:420px;overflow:auto;}#fsv-all{margin-top:32px;}' +
    '@media(max-width:1000px){.fsv-two{grid-template-columns:minmax(0,1fr);}}' +
    '@media(max-width:700px){.fsv-l li,.fsv-l.is-time li{grid-template-columns:minmax(0,1fr);gap:8px;}.fsv-v.is-none{grid-column:1;}.fsv-ax>div:empty{display:none;}.fsv-v b,.fsv-v small{display:inline;margin-right:8px;}.fsv-n .ds-o{padding:4px 0;}}';
  document.head.appendChild(st);
})(typeof window !== 'undefined' ? window : this);
