/* 2026-12-26 - Watch > Disturbances > Trade news (?tab=news). Which stories matter for the food supply, which product and
   place they are about, how recent they are, and why they rank. One row per story (scripts/_news_importance.py); the top
   stories carry the facts behind their rank, the rest are one line each. Product and place are our keyword match and the
   headline is the publisher's claim: the page says so once. Trade figures carry their year. */
(function () {
  'use strict';
  var F = { q: '', crop: '', place: '', sort: 'importance' }, SHOW = 12, OLD_H = 168;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var name = function (iso) { return (typeof _nameFromISO === 'function' && _nameFromISO(iso)) || iso; };
  var crop = function (k) { return String(k || '').replace(/_/g, ' '); };
  var cap = function (t) { return t.charAt(0).toUpperCase() + t.slice(1); };
  var at = function (s) { var t = Date.parse(s.last_seen || s.first_seen || ''); return isFinite(t) ? t : 0; };
  var hours = function (s) { return at(s) ? (Date.now() - at(s)) / 36e5 : Infinity; };
  function age(s) { var h = hours(s); if (h === Infinity) return 'No date'; if (h < 1) return 'Within the hour'; if (h < 24) return Math.floor(h) + ' h ago'; var d = Math.floor(h / 24); return d + (d === 1 ? ' day ago' : ' days ago'); }
  function date(s) { return at(s) ? new Date(at(s)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : ''; }
  function env() { return (typeof LIVE !== 'undefined' && LIVE.commodity_news) || null; }

  /* The year of a corridor's tonnage, from the note of the same corridor in the trade atlas. Null when it is not on file. */
  function flowYear(e, atlas) {
    var f = (((atlas || {})[e.commodity] || {}).flows || []).filter(function (x) { return x.from === e.via && x.to === e.iso && Math.round(x.value) === Math.round(e.kt); })[0];
    var m = f && /\b(20\d\d)\b/.exec(f.note || ''); return m ? m[1] : null;
  }
  /* What lies behind a story's rank, in sentences: only the rules that carry a measured fact, not the points. */
  function facts(s, atlas, mt) {
    var out = [], e = (s.exposed || [])[0], R = {}; (s.reasons || []).forEach(function (r) { if (r.points > 0) R[r.rule] = r; });
    var x = R.exporter_share && /^([A-Z]{3}) ships (\d+)% of world (.+?) exports(?: \((.+)\))?$/.exec(R.exporter_share.text);
    if (x) out.push(name(x[1]) + ' ships ' + x[2] + '% of world ' + x[3].replace(/^soybeans$/, 'soybean') + ' exports (' + String(x[4] || 'USDA PSD').replace('usdaPSD', 'USDA') + ').');
    if (e && e.via && e.kt > 0 && R.corridor_kt) { var y = flowYear(e, atlas); out.push(name(e.iso) + ' bought ' + mt(e.kt) + ' of ' + crop(e.commodity) + ' from ' + name(e.via) + (y ? ' in ' + y : ' in the last year on file') + ' (FAOSTAT).'); }
    if (R.chokepoint) out.push(R.chokepoint.text.replace(/^Names the (.+): (\d+) importing countries.*$/, '$2 countries bring in food through the $1.'));
    if (R.ipc_context) { var p = /^([A-Z]{3}): (\d+)% .*\((.+)\)$/.exec(R.ipc_context.text); if (p) out.push(p[2] + '% of the people assessed in ' + name(p[1]) + ' are in food crisis or worse (IPC phase 3 and up, ' + p[3] + ').'); }
    if (s.n_sources > 1) out.push(s.n_sources + ' outlets carry it.');
    return out;
  }
  function priceNow(s) {
    var k = (s.commodities || [])[0], g = k && window.FSLive && ((LIVE.pink_sheet || {}).series || {})[k], c = g && FSLive.changes(g.history, 'value');
    return c && c.yoy != null ? 'World ' + crop(k).replace(/^soybeans$/, 'soybean') + ' price in ' + _monthLabel(c.month) + ': ' + FSLive.pct(c.mom) + ' on the month, ' + FSLive.pct(c.yoy) + ' on the year (World Bank).' : '';
  }
  function what(s) {
    var c = (s.commodities || []).slice(0, 2).map(function (k) { return typeof fsCropLink === 'function' ? fsCropLink(k, cap(crop(k))) : esc(cap(crop(k))); }), iso = s.place_iso || (s.countries || [])[0];
    if (iso) c.push(typeof fsCountryLink === 'function' ? fsCountryLink(iso, name(iso)) : esc(name(iso)));
    return c.join(', ');
  }
  function link(s, cls) { var u = typeof _safeUrl === 'function' ? _safeUrl(s.url) : ''; return u ? '<a class="' + cls + '" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(s.title) + '</a>' : '<span class="' + cls + '">' + esc(s.title) + '</span>'; }
  function when(s) { return '<div class="nw-w"><b>' + esc(age(s)) + '</b><span>' + esc(date(s)) + '</span></div>'; }
  function claim(s) { var r = ((s.confirmation || {}).records || [])[0]; return s.confirmation && s.confirmation.status === 'agency-confirmed' ? 'Fits an agency record' + (r ? ': ' + esc(r.label) : '') : 'Publisher claim, no agency record'; }
  function top(s, img) {
    var L = facts(s, LIVE.commodity_flows, _newsFmtKt).map(esc), p = priceNow(s); if (p) L.push(esc(p));
    return '<article class="nw-top' + (hours(s) > OLD_H ? ' is-old' : '') + (img ? ' has-img' : '') + '">' + when(s) + '<div class="nw-b"><h3>' + link(s, 'nw-h') + '</h3><p class="nw-m">' + [what(s), esc(s.source), claim(s)].filter(Boolean).join(' · ') + '</p>' +
      (L.length ? '<ul>' + L.map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ul>' : '') + '</div>' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" onerror="this.closest(\'.nw-top\').classList.remove(\'has-img\');this.remove()">' : '') + '</article>';
  }
  function row(s) { return '<li class="nw-r' + (hours(s) > OLD_H ? ' is-old' : '') + '">' + when(s) + '<div>' + link(s, 'nw-h') + '</div><div class="nw-m">' + [what(s), esc(s.source)].filter(Boolean).join(' · ') + '</div></li>'; }

  function match(s) {
    if (F.crop && (s.commodities || []).indexOf(F.crop) < 0) return false;
    if (F.place && (s.countries || []).indexOf(F.place) < 0) return false;
    if (!F.q) return true;
    return [s.title, s.source, (s.commodities || []).map(crop).join(' '), (s.countries || []).map(name).join(' ')].join(' ').toLowerCase().indexOf(F.q.toLowerCase()) >= 0;
  }
  var RANK = { Major: 0, Notable: 1 };
  function order(L, how) {
    return L.slice().sort(function (a, b) {
      if (how === 'newest') return at(b) - at(a);
      var d = (a.tier in RANK ? RANK[a.tier] : 2) - (b.tier in RANK ? RANK[b.tier] : 2); return d || b.score - a.score || at(b) - at(a);
    });
  }
  function options(all, get, label, now) {
    var n = {}; all.forEach(function (s) { get(s).forEach(function (k) { n[k] = (n[k] || 0) + 1; }); });
    return '<option value="">' + label + '</option>' + Object.keys(n).map(function (k) { return [k, label === 'All places' ? name(k) : cap(crop(k)), n[k]]; }).sort(function (a, b) { return a[1].localeCompare(b[1]); })
      .map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === now ? ' selected' : '') + '>' + esc(o[1]) + ' (' + o[2] + ')</option>'; }).join('');
  }
  function lede(all, d, meta) {
    var big = all.filter(function (s) { return s.tier === 'Major'; }).length, note = all.filter(function (s) { return s.tier === 'Notable'; }).length, n = big + note;
    var gen = Date.parse(meta.generated_at || ''), late = isFinite(gen) && Date.now() - gen > 24 * 36e5, st = (d.commodity_status || {}), feeds = Object.keys(st).filter(function (k) { return k.indexOf('_feed:') === 0; }), ok = feeds.filter(function (k) { return st[k] === 'ok'; }).length;
    var a = !n ? 'No recent story stands out for the food supply.' : n + (n === 1 ? ' recent story stands' : ' recent stories stand') + ' out for the food supply' + (big ? ', ' + big + ' rated major' : ', none rated major') + '.';
    return '<p class="ew-ans">' + a + '</p><p class="ew-ans2">' + (late ? '<b>The news file is old.</b> ' : '') + 'Ranked by written rules from ' + all.length + ' stories in the farm and commodity press. Last read ' + (isFinite(gen) ? esc(_distHumanDate(meta.generated_at)) + ', ' + new Date(gen).toISOString().slice(11, 16) + ' UTC' : 'at an unknown time') +
      (feeds.length ? '; ' + ok + ' of ' + feeds.length + ' publisher feeds answered' : '') + '.</p>';
  }
  function list() {
    var el = document.getElementById('nw-list'), d = (env() || {}).data || {}, all = d.stories || [], L = order(all.filter(match), F.sort), filtered = F.q || F.crop || F.place; if (!el) return;
    if (!L.length) { el.innerHTML = '<p class="ew-ft">No story matches these filters. <button type="button" class="ew-cl-btn" data-nw-clear>Show all stories</button></p>'; return; }
    var pic = {}; (d.items || []).forEach(function (i) { if (i.story_id && i.image && !pic[i.story_id] && typeof _safeUrl === 'function') pic[i.story_id] = _safeUrl(i.image); });
    var T = F.sort === 'importance' ? L.filter(function (s) { return s.tier in RANK; }) : [], rest = L.filter(function (s) { return T.indexOf(s) < 0; });
    el.innerHTML = T.map(function (s, i) { return top(s, i === 0 ? pic[s.id] : ''); }).join('') +
      (rest.length ? '<h3 class="ew-cl-h3">' + (F.sort === 'newest' ? 'Newest first' : 'Other stories') + (filtered ? ', ' + rest.length + ' found' : '') + '</h3><ul class="nw-l">' + rest.slice(0, SHOW).map(row).join('') + '</ul>' : '') +
      (rest.length > SHOW ? '<details class="ew-fold"><summary>' + (rest.length - SHOW) + ' more stories</summary><ul class="nw-l">' + rest.slice(SHOW).map(row).join('') + '</ul></details>' : '');
  }
  function render() {
    var el = document.getElementById('news-body'); if (!el || typeof LIVE === 'undefined') return;
    var E = env(), d = (E && E.data) || {}, all = d.stories || [];
    if (!all.length) {
      var st = d.commodity_status || {}, bad = Object.keys(st).filter(function (k) { return st[k] !== 'ok'; }).length;
      el.innerHTML = '<p class="ew-ans">' + (!E ? (LIVE.manifest ? 'The news file did not load.' : 'Loading the headlines.') : bad ? 'No headlines: ' + bad + ' of ' + Object.keys(st).length + ' sources failed in the last run.' : 'No headline passed the food filter in the last run.') + '</p>'; return;
    }
    var typing = document.activeElement && document.activeElement.id === 'nw-q';
    if (typing) { list(); return; }   /* a background refresh does not take the search box away */
    var gone = Object.keys(d.commodity_status || {}).filter(function (k) { return k.indexOf('_feed:') === 0 && d.commodity_status[k] !== 'ok'; }).map(function (k) { return k.slice(6); });
    el.innerHTML = lede(all, d, E._meta || {}) +
      '<div class="nw-f"><input id="nw-q" type="search" placeholder="Search stories" aria-label="Search stories" value="' + esc(F.q) + '">' +
      '<select class="fs-select" data-nw="crop" aria-label="Product">' + options(all, function (s) { return s.commodities || []; }, 'All products', F.crop) + '</select>' +
      '<select class="fs-select" data-nw="place" aria-label="Place">' + options(all, function (s) { return s.countries || []; }, 'All places', F.place) + '</select>' +
      '<select class="fs-select" data-nw="sort" aria-label="Order"><option value="importance">Most important first</option><option value="newest"' + (F.sort === 'newest' ? ' selected' : '') + '>Newest first</option></select></div>' +
      '<div id="nw-list" aria-live="polite"></div>' +
      '<details class="ew-fold"><summary>How stories are ranked and what is not checked</summary><ul class="ds-l"><li>Each headline is the publisher\'s claim. We link to it and do not verify it.</li><li>Product and place are our keyword match on the headline, so a match can be wrong.</li><li>A named trade flow shows who depends on that product. It does not mean the story moved the price.</li>' +
      (d.importance_rules || []).map(function (r) { return '<li>' + esc(String(r.text).replace(/\bkt\b/g, 'thousand MT')) + '.</li>'; }).join('') + (gone.length ? '<li>No answer in the last run: ' + esc(gone.join(', ')) + '.</li>' : '') + '</ul></details>';
    list();
    if (el.dataset.on) return; el.dataset.on = '1';
    el.addEventListener('input', function (e) { if (e.target.id === 'nw-q') { F.q = e.target.value.trim(); list(); } });
    el.addEventListener('change', function (e) { var k = e.target.dataset && e.target.dataset.nw; if (k) { F[k] = e.target.value; list(); } });
    el.addEventListener('click', function (e) { if (e.target.closest('[data-nw-clear]')) { F.q = F.crop = F.place = ''; render(); } });
  }
  window.FSNewsPage = { render: render, facts: facts, flowYear: flowYear, order: order };
})();
