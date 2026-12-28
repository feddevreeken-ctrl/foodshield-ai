/* FoodShield - who leans most on flagged fields (2026-12-24). Rows come ready from crop_signals.json `exposed`
   (_crop_effect.exposed): staple imports x the part of the supplier's crop area that is flagged. window.FSExposed.render(el). */
(function () {
  'use strict';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var name = function (i) { return typeof _nameFromISO === 'function' ? _nameFromISO(i) : i; };
  var link = function (i) { return typeof fsCountryLink === 'function' ? fsCountryLink(i, name(i)) : esc(name(i)); };
  var WORD = { palmoil: 'palm oil', sunoil: 'sunflower oil', rapeoil: 'rapeseed oil' };
  var pc = function (v) { return v < 1 ? 'under 1%' : Math.round(v) + '%'; };
  var cap = function (s) { return s.charAt(0).toUpperCase() + s.slice(1); };
  /* IPC keeps calling a period "Current" after it has ended, so the word is replaced by what is true today. */
  function period(p) {
    if (!p) return 'period not stated';
    var m = /-\s*([A-Z][a-z]{2}) (\d{4})/.exec(p), end = m && new Date(Date.UTC(+m[2], 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(m[1]) / 3 + 1, 1)), t = p.replace(/\s*\(.*\)$/, '');
    return t + (end && end < new Date() ? ', period has ended' : /Projection/.test(p) ? ', projected' : '');
  }
  function row(x, max) {
    var say = x.links.map(function (l) {
      return '<li>' + FSEffect.icon(l.level, 12) + '<span><a href="/?tab=gap#gap=' + esc(l.from + '-' + l.crop) + '" data-gapopen="' + esc(l.from + '|' + l.crop) + '" title="Show the supply gap for this harvest">' + esc(cap(WORD[l.key] || l.key)) + ' from ' + esc(name(l.from)) + '</a>: ' + (l.need_pct == null ? 'at least ' + esc(FSEffect.mt(l.t)) + ', ' : pc(l.need_pct) + ' of its imports, ') + Math.round(l.area_pct) + '% of those fields flagged</span></li>';
    }).join('');
    return '<tr><th scope="row">' + link(x.iso) + '</th><td data-l="Staple imports from flagged fields"><b>' + pc(x.exposed_pct) + '</b><span class="fx-t" aria-hidden="true"><i style="width:' + (100 * x.exposed_pct / max).toFixed(1) + '%"></i></span><small>'
      + esc(FSEffect.mt(x.exposed_t)) + ' of ' + esc(FSEffect.mt(x.imports_t)) + '</small></td><td data-l="Where it comes from"><ul>' + say + '</ul></td><td data-l="People in crisis or worse">'
      + (x.ipc_people == null ? '<span class="fx-n">no IPC analysis</span>' : '<b>' + (x.ipc_people >= 1e6 ? (x.ipc_people / 1e6).toFixed(1) + ' million' : (Math.round(x.ipc_people / 1000) * 1000).toLocaleString('en-GB')) + '</b><small>' + esc(period(x.ipc_period)) + (x.ipc_partial_pct != null ? ', in the areas analysed (' + x.ipc_partial_pct + '% of the population)' : '') + '</small>') + '</td></tr>';
  }
  function css() {
    if (document.getElementById('fs-exposed-css')) return;
    var st = document.createElement('style'); st.id = 'fs-exposed-css';
    st.textContent = '.fx{color:var(--t1);margin:36px 0 26px;font-size:14px;line-height:1.45}.fx h2{margin:0 0 4px;font-size:18px;font-weight:600}.fx p{margin:0 0 10px;max-width:90ch;color:var(--t2)}.fx table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}'
      + '.fx th,.fx td{text-align:left;vertical-align:top;padding:9px 18px 9px 0;border-bottom:1px solid var(--b1);font-weight:400}.fx thead th{font-size:12px;color:var(--t2);border-bottom-color:var(--b2);text-transform:none;letter-spacing:0}.fx thead th:nth-child(1){width:12%}.fx thead th:nth-child(2){width:17%}.fx thead th:nth-child(4){width:16%}'
      + '.fx table{font-size:13px}.fx b{font-size:14px;font-weight:600}.fx small,.fx-n{display:block;font-size:12px;color:var(--t2)}.fx-t{display:block;height:7px;background:var(--bg2);margin:5px 0 3px}.fx-t i{display:block;height:100%;background:var(--t2)}.fx .fx-src{font-size:12px;margin-top:8px}.fx ul{list-style:none;margin:0;padding:0}.fx li{display:flex;gap:8px;align-items:baseline;margin-bottom:2px}.fx li svg{flex:none;position:relative;top:2px}'
      + '.fx a[data-gapopen]{color:var(--accent);text-underline-offset:2px}.fx details summary{cursor:pointer;padding:10px 0}'
      + '@media(max-width:640px){.fx table,.fx tbody,.fx tr,.fx th,.fx td{display:block;width:auto}.fx thead{display:none}.fx tr{padding:11px 0;border-bottom:1px solid var(--b1)}.fx tbody th,.fx td{border:0;padding:2px 0}.fx tbody th{font-weight:600;font-size:16px}.fx td::before{content:attr(data-l);display:block;font-size:12px;color:var(--t2)}}';
    document.head.appendChild(st);
  }
  /* Countries that filed no imports while a large seller filed no exports: their share is not known, so they are named, not ranked. */
  function unknown(L) {
    if (!L || !L.length) return '';
    var by = {}; L.forEach(function (x) { x.missing.forEach(function (m) { by[m] = (by[m] || 0) + 1; }); });
    var who = Object.keys(by).sort(function (a, b) { return by[b] - by[a]; }).slice(0, 2).map(name);
    return '<details><summary>' + L.length + ' countries we cannot rank</summary><p>What they buy is not fully on record. Most filed no import figures while a large seller (mostly ' + esc(who.join(' and ')) + ') filed no exports either; for some the filing covers under half of what USDA counts: ' + L.map(function (x) { return link(x.iso); }).join(', ') + '.</p></details>';
  }
  function html(rows, d) {
    if (!rows || !rows.length) return '<p class="fx-n">The table of importers is not in this run of the crop signals.</p>';
    var noIpc = d && d._meta && d._meta.input_problems && d._meta.input_problems['ipc.json'];
    var max = Math.max(20, rows[0].exposed_pct), head = '<thead><tr><th scope="col">Country</th><th scope="col">Staple imports from flagged fields</th><th scope="col">Where it comes from</th><th scope="col">People in crisis or worse</th></tr></thead>';
    var tb = function (r) { return '<table>' + head + '<tbody>' + r.map(function (x) { return row(x, max); }).join('') + '</tbody></table>'; };
    return '<section class="fx" aria-labelledby="fx-h"><h2 id="fx-h">Who leans most on flagged fields</h2><p>Countries by the share of their staple food imports that grows on land flagged today, counting every level from Early sign up. This is exposure, not lost supply. Choose a harvest to see its supply gap.</p>' + tb(rows.slice(0, 8))
      + (rows.length > 8 ? '<details><summary>' + (rows.length - 8) + ' more countries</summary>' + tb(rows.slice(8)) + '</details>' : '')
      + (noIpc ? '<p><b>Hunger counts did not load in this run.</b></p>' : '') + (window.FSEffect && FSEffect.stale ? FSEffect.stale() : '') + '' + unknown(d && d.exposed_unknown) + '<p class="fx-src">Imports: the newest year each country filed, UN Comtrade or FAOSTAT, largest suppliers per crop, so the share is a floor. Flagged land: FoodShield crop signals. Grains, oilseeds, vegetable oils, sugar and roots; pulses are left out. Countries importing under 200,000 MT are not ranked. Hunger: IPC.</p></section>';
  }
  function render(el) {
    if (!el || !window.FSCrop) return Promise.resolve();
    return FSCrop.load().then(function () { css(); var d = FSCrop.data(); el.innerHTML = html(d && d.exposed, d); })
      .catch(function () { css(); el.innerHTML = '<p class="fx-n">Who leans most on flagged fields: the crop signals did not load. Reload to retry.</p>'; });
  }
  window.FSExposed = { render: render, html: html };
})();
