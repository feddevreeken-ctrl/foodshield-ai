/* FoodShield - Supply gap (2026-12-24). A flagged harvest: what it does to exports, who runs short, who could fill it.
   A scenario, not a forecast. Inputs: crop_signals.json rows and their `effect` (FSCrop), the FAOSTAT trade matrix
   (LIVE.trade_matrix, loadTradeMatrix()) and USDA PSD stocks (LIVE.psd). A missing input is named, never filled.
   window.FSGap:
     render(el)          loads what it needs, draws into el; state in the URL hash #gap=ISO-crop-pct-mode
     model(sel, data)    pure calculation; sel {iso, crop, pct, mode: 'x' exports take it all | 's' shared},
                         data {row, matrix, psd, country(iso)} (each defaults to the page globals) */
(function () {
  'use strict';
  var LV = { alert: 4, warning: 3, monitor: 2, watch: 1 };
  /* crop-monitor crop -> trade matrix key (mirrors TRADE in scripts/_crop_effect.py) */
  var KEY = { maize: 'maize', corn: 'maize', wheat: 'wheat', rice: 'rice', soybeans: 'soybeans', barley: 'barley', sorghum: 'sorghum', millet: 'millet',
    palm_oil: 'palmoil', sugarcane: 'sugar', coffee: 'coffee', cocoa: 'cocoa', tea: 'tea', bananas: 'bananas', potatoes: 'potatoes',
    groundnuts: 'groundnuts', cassava: 'cassava', sunflower: 'sunoil', rapeseed: 'rapeoil', beans: 'pulses', peas: 'pulses',
    chickpeas: 'pulses', lentils: 'pulses', cowpeas: 'pulses',
    oranges: 'citrus', lemons_limes: 'lemons_limes', grapefruit: 'grapefruit', apples: 'apples', pears: 'pears', strawberries: 'strawberries', mangoes: 'mangoes',
    pineapples: 'pineapples', coconuts: 'coconuts', cashews: 'cashews', dates: 'dates' };
  var PULSES = ['beans', 'peas', 'chickpeas', 'lentils', 'cowpeas'];
  /* Harvest weighed in one form, exports in another: tonnes never subtract, the same percentage applies to exports. */
  var OTHER_FORM = {
    palm_oil: 'the harvest is weighed as oil palm fruit and the exports as palm oil',
    sugarcane: 'the harvest is weighed as cane and the exports as sugar',
    rice: 'the harvest is weighed as paddy and the exports as milled rice',
    sunflower: 'the harvest is seed and the exports are sunflower oil',
    rapeseed: 'the harvest is seed and the exports are rapeseed oil',
    groundnuts: 'the harvest is in shell and the exports mix shelled and unshelled nuts',
    tea: 'the harvest is fresh leaf and the exports are made tea',
    cassava: 'the harvest is fresh root and the exports include dried cassava',
    cashews: 'the harvest is in shell and the exports mix nuts in shell and shelled nuts',
    oranges: 'the harvest is oranges and the exports are all citrus fruit'
  };
  PULSES.forEach(function (c) { OTHER_FORM[c] = 'trade is only on file for all pulses together'; });
  var PRODUCT = { palm_oil: 'palm oil', sugarcane: 'sugar', sunflower: 'sunflower oil', rapeseed: 'rapeseed oil', oranges: 'all citrus fruit' };
  PULSES.forEach(function (c) { PRODUCT[c] = 'all pulses'; });
  var PSD = { maize: 'corn', wheat: 'wheat', rice: 'rice', soybeans: 'soybeans', barley: 'barley', sorghum: 'sorghum', millet: 'millet' };

  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var dash = function (s) { return String(s == null ? '' : s).replace(/[\u2012-\u2015\u2212]/g, '-'); };
  var cap = function (s) { return String(s || '').replace(/^./, function (c) { return c.toUpperCase(); }); };
  var cropRows = function (iso) { return window.FSCrop ? FSCrop.country(iso) : []; };
  var psdData = null;

  function stocks(psd, iso, key) {
    var r = PSD[key] && psd && psd[iso] && psd[iso][PSD[key]];
    if (!r || r.quality_flag === 'stale' || r.stocks_kt == null || !(r.consumption_kt > 0)) return null;
    var y = r._year_stocks_kt || r.year;
    if (y !== (r._year_consumption_kt || r.year) || y < 2022) return null;
    return { days: Math.round(365 * r.stocks_kt / r.consumption_kt), year: y };
  }

  function model(sel, data) {
    data = data || {};
    var countryOf = data.country || cropRows;
    var row = data.row || countryOf(sel.iso).filter(function (x) { return x.crop === sel.crop; })[0] || null;
    var matrix = data.matrix || (typeof LIVE !== 'undefined' && LIVE.trade_matrix) || {};
    var psd = data.psd || psdData || (typeof LIVE !== 'undefined' && LIVE.psd) || {};
    var e = (row && row.effect) || {}, key = KEY[sel.crop] || null, mx = (key && matrix[key]) || null;
    var pct = Math.max(0, Math.min(60, +sel.pct || 0)), mode = sel.mode === 's' ? 's' : 'x';
    var exp = e.exports && e.exports.t > 0 ? e.exports.t : null, out = e.output && e.output.t > 0 ? e.output.t : null;
    var converted = !!(e.product || OTHER_FORM[sel.crop]);
    var m = { iso: sel.iso, crop: sel.crop, pct: pct, mode: mode, key: key, row: row, converted: converted, exports: exp, output: out,
      year: (mx && mx.year) || (e.exports && e.exports.year) || null, season: (e.exports && e.exports.season) || null, base: null, loss: null, gap: null, home: null, usedUp: false,
      importers: [], suppliers: [], listed: null, psdCovers: !!PSD[key] };
    if (converted) {
      if (exp) m.gap = exp * pct / 100;
    } else {
      if (out) m.loss = out * pct / 100;
      if (mode === 's') {
        if (exp) m.gap = exp * pct / 100;
        if (m.loss != null && m.gap != null) m.home = Math.max(0, m.loss - m.gap);
      } else if (exp && m.loss != null) {
        m.gap = Math.min(m.loss, exp);
        m.usedUp = m.loss > exp;
        m.home = m.loss - m.gap;
      }
    }
    if (exp) {
      /* Buyers: the matrix flows of this exporter; where it has none among the largest, the four in `effect`. */
      var flows = ((mx && mx.flows) || []).filter(function (f) { return f.from === sel.iso; })
        .map(function (f) { return { iso: f.to, t: f.t, need: f.share_of_importer_pct }; }), base = e.exports.matrix_t;
      if (!flows.length) { base = e.exports.buyers_t; m.year = e.exports.year || m.year; }
      /* A buyer's part is its tonnes over the total of the same table and year. The season total (USDA) only takes over where the
         seller files nothing and the table misses buyers. */
      base = e.exports.buyers_partial || !base ? Math.max(exp, base || 0) : base;
      m.base = base;
      if (!flows.length) flows = (e.exports.top || []).map(function (b) { return { iso: b.iso, t: b.t, need: b.need_pct }; });
      m.importers = flows.sort(function (a, b) { return b.t - a.t; }).slice(0, 8).map(function (f) {
        var missing = m.gap == null ? null : m.gap * f.t / base, s = stocks(psd, f.iso, key);
        return { iso: f.iso, bought: f.t, missing: missing,
          share: missing == null || !(f.need > 0) ? null : Math.min(f.need, 100) * m.gap / exp,
          days: s ? s.days : null, year: s ? s.year : null };
      });
      if (m.gap != null) m.listed = m.importers.reduce(function (a, x) { return a + x.missing; }, 0);
    }
    var crops = PULSES.indexOf(sel.crop) >= 0 ? PULSES : [sel.crop];
    m.suppliers = ((mx && mx.top_exporters) || []).filter(function (x) { return x.iso !== sel.iso && x.t > 0; }).slice(0, 8).map(function (x) {
      var rows = countryOf(x.iso).filter(function (r) { return crops.indexOf(r.crop) >= 0; })
        .sort(function (a, b) { return (LV[b.level] || 0) - (LV[a.level] || 0) || (b.crop === sel.crop) - (a.crop === sel.crop); });
      var r = rows[0] || null;
      return { iso: x.iso, t: x.t, world: x.share_pct, row: r, level: r ? r.level : null, risky: !!r && LV[r.level] >= 2,
        extra: m.gap == null ? null : 100 * m.gap / x.t };
    }).sort(function (a, b) { return a.risky - b.risky; });
    return m;
  }

  /* ---------- page ---------- */
  var mt = function (t) { return window.FSEffect ? FSEffect.mt(t) : Math.round(t).toLocaleString('en-GB') + ' MT'; };
  var cname = function (iso) { return iso === 'EU' ? 'European Union' : typeof _nameFromISO === 'function' ? _nameFromISO(iso) : iso; };
  var clink = function (iso) { return typeof fsCountryLink === 'function' ? fsCountryLink(iso, cname(iso)) : esc(cname(iso)); };
  var pc = function (v) { return v > 0 && v < 1 ? 'under 1%' : Math.round(v) + '%'; };
  var cropWord = function (x) { return dash(x.crop_label || String(x.crop).replace(/_/g, ' ')); };
  var one = function (s) { return s.replace(/(bean|nut|pea|lentil|banana|chickpea|cowpea)s$/, '$1').replace(/potatoes$/, 'potato'); };
  var none = '<span class="gap-none">no data</span>';

  /* Presets come from the fitted past link only; without one the size is the reader's own. */
  function presets(x) {
    var h = x.effect.harvest;
    if (!h || !h.linked || h.fits === 'no' || !(h.mean_pct < 0)) return null;   // late rain: no loss is estimated on any tab
    return { avg: Math.round(-h.mean_pct), worst: h.min_pct < 0 ? Math.round(-h.min_pct) : null };
  }
  function defaultPct(x) { var p = presets(x); return p ? Math.min(60, p.avg) : 10; }

  function options() {
    var rows = window.FSEffect ? FSEffect.all().filter(function (x) { return x.effect.exports && x.effect.exports.t > 0 && KEY[x.crop]; }) : [];
    var rank = function (a, b) { return FSEffect.stake(b) - FSEffect.stake(a) || (b.effect.exports.world_pct || 0) - (a.effect.exports.world_pct || 0); };
    return { flagged: rows.filter(function (x) { return LV[x.level]; }).sort(rank),
      other: rows.filter(function (x) { return !LV[x.level] && x.effect.exports.world_pct >= 3; }).sort(function (a, b) { return b.effect.exports.world_pct - a.effect.exports.world_pct; }) };
  }

  function sentence(m, x) {
    var the = function (n) { return (/^(United|Netherlands|Philippines|Dominican)/.test(n) ? 'the ' : '') + n; }, place = the(cname(m.iso)), product = PRODUCT[m.crop] || cropWord(x), b = function (s) { return '<b>' + esc(s) + '</b>'; }, and = '';
    var head = 'A ' + b(m.pct + '%') + ' smaller ' + esc(one(cropWord(x))) + ' harvest in ' + esc(place);
    var s;
    if (m.pct === 0) return head + ' leaves no gap.';
    if (m.converted) {
      s = head + ' takes about ' + b(mt(m.gap)) + ' off its ' + esc(product) + ' exports, ' + b(pc(m.pct)) + ' of them.';
    } else if (m.loss == null) {
      if (m.gap == null) return head + ': no production figure is on file, so no volume is given. Choose "Exports and home use share it" to see the export cut.';
      s = head + ' takes about ' + b(mt(m.gap)) + ' off its exports. No production figure is on file, so the total loss is not given.';
    } else if (m.usedUp) {
      s = head + ' is about ' + b(mt(m.loss)) + ' less. That is more than its exports of ' + b(mt(m.exports)) + ': exports would be used up and home supply falls by the other ' + b(mt(m.home)) + '.';
    } else if (m.mode === 's') {
      s = head + ' is about ' + b(mt(m.loss)) + ' less. Exports fall by ' + b(mt(m.gap)) + ' (' + b(pc(m.pct)) + ')' + (m.home > 0 ? ' and home use by ' + b(mt(m.home)) : '') + '.';
    } else {
      s = head + ' is about ' + b(mt(m.loss)) + ' less, or ' + b(pc(100 * m.gap / m.exports)) + ' of its exports.';
    }
    var top = m.importers[0];
    if (top && top.missing != null) and = esc(cap(the(cname(top.iso)))) + ' would have to find ' + b(mt(top.missing)) + ' elsewhere' + (top.share != null ? ', ' + b(pc(top.share)) + ' of its imports' : '') + '.';
    return s + (and ? '<span>' + and + '</span>' : '');
  }

  /* rows: arrays of cells, or { iso, cells } where the row belongs to a buyer drawn on the map. */
  function table(head, rows, cls, label) {
    return '<table class="' + cls + '" aria-label="' + esc(label) + '"><thead><tr>' + head.map(function (h) { return '<th scope="col">' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) { return '<tr' + (r.iso ? ' data-iso="' + esc(r.iso) + '"' : '') + '>' + (r.cells || r).map(function (c, i) { return (i ? '<td data-l="' + esc(head[i]) + '">' : '<th scope="row">') + c + (i ? '</td>' : '</th>'); }).join('') + '</tr>'; }).join('') + '</tbody></table>';
  }

  function short(m) {
    if (!m.importers.length) return '<p class="gap-s">No buyers of this exporter are on file.</p>';
    var max = Math.max.apply(null, m.importers.map(function (x) { return x.missing || 0; }));
    var head = ['Buyer', 'Missing', 'Of its imports'].concat(m.psdCovers ? ['Stocks cover'] : []);
    var rows = m.importers.map(function (x) {
      var r = [clink(x.iso), x.missing == null ? none : esc(mt(x.missing)) + (x.missing > 0 && max > 0 ? '<i class="gap-bar" aria-hidden="true" style="width:' + Math.max(2, 100 * x.missing / max).toFixed(1) + '%"></i>' : ''), x.share == null ? none : pc(x.share)];
      if (m.psdCovers) r.push(x.days == null ? none : x.days + ' days <span class="gap-none">(' + esc(x.year) + ')</span>');
      return { iso: x.iso, cells: r };
    });
    var notes = [];
    if (m.listed != null && m.gap > 0) notes.push('These buyers take ' + pc(100 * m.listed / m.gap) + ' of the gap; the rest is spread over others.');
    if (!m.psdCovers) notes.push('USDA has no stock figures for this product.');
    return table(head, rows, 'gap-short', 'Who runs short') + (notes.length ? '<p class="gap-s">' + esc(notes.join(' ')) + '</p>' : '');
  }

  function level(s) {
    if (!s.row) return '<span class="gap-none">not monitored</span>';
    var w = (window.FSCrop && FSCrop.word[s.level]) || s.level;
    return '<span class="gap-lv">' + (LV[s.level] && window.FSEffect ? FSEffect.icon(s.level, 13) : '') + esc(w) + '</span>';
  }

  /* What the gap means against the sellers whose own crop is not in trouble. */
  function room(m) {
    var short = m.importers.map(function (b) { return b.iso; }), ok = m.suppliers.filter(function (s) { return !s.risky && short.indexOf(s.iso) < 0; }), t = ok.reduce(function (a, s) { return a + s.t; }, 0);
    if (!(m.gap > 0)) return '';
    if (!t) return 'Every other large seller is at Raised risk or higher, or runs short itself.';
    return (ok.length === 1 ? cap(cname(ok[0].iso)) + ' is the only other large seller that is not at Raised risk or higher and does not run short itself. It exports ' : ok.length + ' other large sellers are not at Raised risk or higher and do not run short themselves. Together they export ') + mt(t) + ' a year. The gap is ' + pc(100 * m.gap / t) + ' of that.';
  }

  function fill(m) {
    if (!m.suppliers.length) return '<p class="gap-s">No other exporters are on file for this product.</p>';
    var rows = m.suppliers.map(function (s) {
      var r = s.row, t = (r && r.effect && r.effect.timing) || null, name = clink(s.iso);
      if (m.importers.some(function (b) { return b.iso === s.iso; })) name += '<span class="gap-why">Also buys from ' + esc(cname(m.iso)) + ' and runs short itself.</span>';
      if (s.risky) {
        var why = dash(r.cause || (window.FSEffect ? FSEffect.measured(r) : '')).replace(/\.$/, '');
        name += '<span class="gap-why">May have less to sell' + (why ? ': ' + esc(why.charAt(0).toLowerCase() + why.slice(1)) : '') + '.</span>';
      }
      var months = !t ? null : t.months === 0 ? 'on now' : t.months > 0 ? 'in ' + t.months + (t.months === 1 ? ' month' : ' months') : null;
      var next = r && r.next_harvest ? esc(dash(r.next_harvest)) : null;
      return [name, esc(mt(s.t)) + ' <span class="gap-none">(' + pc(s.world) + ' of world)</span>', s.extra == null ? none : pc(s.extra), level(s), next ? next + (months ? ', ' + months : '') : months || none];
    });
    return table(['Seller', 'Exports a year', 'Gap as share of its exports', 'Its crop now', 'Next harvest'], rows, 'gap-fill', 'Who could fill it');
  }
  function FSCropWord(l) { return (window.FSCrop && FSCrop.word[l]) || l; }

  function method(m) {
    var li = [
      'Each buyer loses in proportion to what it bought from this exporter (pro rata).',
      (m.season ? 'Exports are USDA PSD, season ' + m.season + '. ' : '') + 'Buyers and other sellers are from the FAOSTAT trade matrix' + (m.year ? ' for ' + m.year : '') + '. Production is the FAOSTAT average of recent years.',
      'The percentage is a fall in the harvest. A flagged share of crop area is not the same as lost production.',
      'Stocks cover is USDA PSD ending stocks divided by yearly consumption.',
      'Crop levels and weak seasons come from FoodShield crop signals.',
      'This is a scenario, not a forecast. Prices, stock releases and new trade routes are not modelled.'
    ];
    if (OTHER_FORM[m.crop]) li.splice(2, 0, cap(OTHER_FORM[m.crop]) + ', so the same percentage is applied to exports.');
    if (PULSES.indexOf(m.crop) >= 0) li.splice(3, 0, 'Applying one pulse crop\'s loss to all pulse exports likely overstates the gap.');
    return '<ul>' + li.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>';
  }

  function readHash() {
    if (!window.location) return null;   // the node test
    var h = /[#&]gap=([A-Z0-9]{2,4})-([a-z_]+)(?:-(\d{1,2})-([xs]))?/.exec(String(window.location.hash || ''));
    return h ? { iso: h[1], crop: h[2], pct: h[3] == null ? null : Math.min(60, +h[3]), mode: h[4] || 'x' } : null;
  }
  var asked = readHash();   // the page rewrites its own address while it starts and drops the hash, so a link's harvest is read here
  function writeHash(s) {
    try { history.replaceState(history.state, '', location.pathname + location.search + '#gap=' + s.iso + '-' + s.crop + '-' + s.pct + '-' + s.mode); } catch (e) {}
  }

  function draw(root) {
    var o = options(), all = o.flagged.concat(o.other);
    var body = root.querySelector('.gap-body');
    if (!all.length) { body.innerHTML = '<p class="gap-s">No harvest with exports is on file.</p>'; return; }
    var want = readHash() || asked, x = want && all.filter(function (r) { return r.iso === want.iso && r.crop === want.crop; })[0];
    var sel = x ? want : { iso: (x = all[0]).iso, crop: x.crop, pct: defaultPct(x), mode: 'x' };
    asked = null; if (sel.pct == null) sel.pct = defaultPct(x);
    var opt = function (r) {
      var i = all.indexOf(r);
      return '<option value="' + i + '"' + (r === x ? ' selected' : '') + '>' + esc(cap(cropWord(r)) + ', ' + cname(r.iso) + (LV[r.level] ? ' (' + FSCropWord(r.level) + ')' : '')) + '</option>';
    };
    var group = function (label, rows) { return rows.length ? '<optgroup label="' + label + '">' + rows.map(opt).join('') + '</optgroup>' : ''; };
    body.innerHTML = '<div class="gap-ctl"><div class="gap-f"><label for="gap-h">Harvest</label><select id="gap-h">' + group('Flagged now', o.flagged) + group('Not flagged', o.other) + '</select></div>' +
      '<div class="gap-f"><label for="gap-p">Harvest falls by <output id="gap-pv" for="gap-p"></output></label><input id="gap-p" type="range" min="0" max="60" step="1"><div class="gap-pre"></div></div>' +
      '<fieldset class="gap-f"><legend>What gives first</legend><div class="gap-seg"><label><input type="radio" name="gap-m" value="x"><span>Exports take it all</span></label><label><input type="radio" name="gap-m" value="s"><span>Shared with home use</span></label></div><p class="gap-s gap-same"></p></fieldset></div>' +
      '<p class="gap-say" aria-live="polite"></p>' +
      '<div class="gap-two"><figure class="gap-fig"><div class="gap-map"></div><figcaption></figcaption></figure><div><h3>Who runs short</h3><div class="gap-r1"></div></div></div>' +
      '<h3>Who could fill it</h3><p class="gap-room"></p><div class="gap-r2"></div><p class="gap-s gap-src"></p>' +
      '<details class="gap-how"><summary>How this is worked out</summary><div></div></details>';
    var q = function (s) { return body.querySelector(s); };
    var range = q('#gap-p'), radios = body.querySelectorAll('input[name="gap-m"]'), say = q('.gap-say');

    function update() {
      var m = model(sel);
      q('#gap-pv').textContent = sel.pct + '%';
      say.innerHTML = sentence(m, x);
      q('.gap-r1').innerHTML = short(m);
      q('.gap-r2').innerHTML = fill(m);
      q('.gap-room').textContent = room(m);
      q('.gap-src').textContent = 'Spare supply is unknown: these are ' + (m.year ? m.year + ' ' : '') + 'export totals, FAOSTAT trade matrix. Crop levels: FoodShield crop signals' + (x.as_of ? ', ' + (typeof _cnDate === 'function' ? _cnDate(x.as_of) : x.as_of) : '') + '.';
      q('figcaption').innerHTML = '<span><svg width="30" height="8" aria-hidden="true"><path class="gm-arc" d="M1 4H29" stroke-width="3" stroke-dasharray="6 4"/></svg>Missing volume in this scenario, thicker is more</span><span><i class="gm-k"></i>Other large sellers</span>';
      if (window.FSGapMap) FSGapMap.draw(q('.gap-map'), m, x);
      q('.gap-how div').innerHTML = method(m);
      q('.gap-same').textContent = m.converted ? 'Both give the same number here: ' + OTHER_FORM[sel.crop] + '.' : '';
      Array.prototype.forEach.call(body.querySelectorAll('.gap-pre button'), function (b) { b.setAttribute('aria-pressed', String(+b.getAttribute('data-v') === sel.pct)); });
    }
    function controls() {
      var p = presets(x), h = '';
      var btn = function (label, v) { return '<button type="button" data-v="' + Math.min(60, v) + '">' + label + ' (-' + v + '%' + (v > 60 ? ', slider stops at 60%' : '') + ')</button>'; };
      if (p) h = btn('Average weak season', p.avg) + (p.worst ? btn('Worst weak season', p.worst) : '');
      else h = '<p class="gap-s">No past loss is proven here, so the size is your assumption.</p>';
      q('.gap-pre').innerHTML = h;
      range.value = sel.pct;
      Array.prototype.forEach.call(radios, function (r) { r.checked = r.value === sel.mode; });
    }
    var changed = function () { writeHash(sel); update(); };
    q('#gap-h').addEventListener('change', function () {
      x = all[+this.value]; sel = { iso: x.iso, crop: x.crop, pct: defaultPct(x), mode: sel.mode };
      controls(); changed();
    });
    /* "Size the gap" in the exposure table below picks a harvest here. */
    root.pick = function (iso, crop) {
      var i = all.findIndex(function (r) { return r.iso === iso && r.crop === crop; }); if (i < 0) return false;
      q('#gap-h').value = i; q('#gap-h').dispatchEvent(new Event('change')); root.scrollIntoView({ block: 'start' }); q('#gap-h').focus({ preventScroll: true }); return true;
    };
    range.addEventListener('input', function () { sel.pct = +range.value; changed(); });
    q('.gap-pre').addEventListener('click', function (ev) {
      var b = ev.target.closest('button'); if (!b) return;
      sel.pct = +b.getAttribute('data-v'); range.value = sel.pct; changed();
    });
    Array.prototype.forEach.call(radios, function (r) { r.addEventListener('change', function () { sel.mode = r.value; changed(); }); });
    if (window.FSGapMap) ['mouseover', 'focusin', 'mouseleave', 'focusout'].forEach(function (k) {
      q('.gap-two').addEventListener(k, function (ev) { var n = /over|in$/.test(k) && ev.target.closest('[data-iso]'); FSGapMap.focus(q('.gap-two'), n ? n.getAttribute('data-iso') : null); });
    });
    controls(); update();
  }

  function css() {
    if (document.getElementById('fs-gap-css')) return;
    var st = document.createElement('style'); st.id = 'fs-gap-css';
    st.textContent = '.gap{color:var(--t1);margin:0 0 24px;font-size:14px;line-height:1.45;min-width:0}.gap h2{margin:0 0 4px;font-size:30px;font-weight:600;line-height:1.25;letter-spacing:-.01em}.gap h3{margin:32px 0 4px;font-size:18px;font-weight:600}.gap p{margin:0}' +
      '.gap .gap-s{font-size:12px;color:var(--t2);margin:8px 0 0}.gap .gap-lede,.gap .gap-room{font-size:14px;color:var(--t2);max-width:90ch}.gap .gap-room{color:var(--t1);margin-bottom:8px}' +
      '.gap-ctl{display:grid;grid-template-columns:minmax(220px,1fr) minmax(260px,1.3fr) auto;gap:12px 32px;margin:16px 0 0;padding:12px 16px;background:var(--bg2);border-radius:6px;align-items:start}.gap-f{display:flex;flex-direction:column;gap:6px;min-width:0}.gap fieldset.gap-f{border:0;margin:0;padding:0}' +
      '.gap label,.gap legend{font-size:12px;color:var(--t2);padding:0}.gap legend{margin-bottom:6px}.gap output{color:var(--t1);font-weight:600;font-size:14px}.gap .gap-ctl .gap-s{margin:0}.gap-same:empty{display:none}.gap-same{max-width:44ch}' +
      '.gap select{width:100%;height:34px;background:var(--bg1);color:var(--t1);border:1px solid var(--b3);border-radius:3px;padding:0 8px;font:inherit}.gap input[type=range]{width:100%;margin:2px 0;height:18px;accent-color:var(--t1)}' +
      '.gap-seg{display:flex;border:1px solid var(--b3);border-radius:3px;background:var(--bg1)}.gap-seg label{position:relative;display:block;flex:1;cursor:pointer}.gap-seg label+label{border-left:1px solid var(--b3)}.gap-seg input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer}.gap-seg span{display:block;padding:7px 12px;font-size:13px;line-height:18px;color:var(--t2);white-space:nowrap;text-align:center}.gap-seg input:checked+span{background:var(--b2);color:var(--t1);font-weight:500}.gap-seg input:focus-visible+span{outline:2px solid var(--accent);outline-offset:1px}' +
      '.gap-pre{display:flex;flex-wrap:wrap;gap:6px}.gap-pre button{background:transparent;color:var(--t2);border:1px solid var(--b3);border-radius:3px;padding:4px 9px;font:inherit;font-size:12px;cursor:pointer}.gap-pre button:hover{color:var(--t1)}.gap-pre button[aria-pressed=true]{color:var(--t1);border-color:var(--t1)}' +
      '.gap :focus-visible{outline:2px solid var(--accent);outline-offset:2px}.gap p.gap-say{font-size:24px;font-weight:500;line-height:1.35;letter-spacing:-.01em;max-width:46em;margin:20px 0 0;text-wrap:pretty}.gap-say b{font-weight:600;font-variant-numeric:tabular-nums}.gap-say span{display:block;font-size:16px;font-weight:400;letter-spacing:0;color:var(--t2);margin-top:4px}.gap-say span b{color:var(--t1);font-weight:500}' +
      '.gap-two{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);gap:32px;margin-top:16px;align-items:start}.gap-two h3{margin-top:0}.gap-fig{margin:0;min-width:0}.gap-map{min-height:330px;overflow:hidden;border-radius:6px;background:#0d0d12}.gap-map[hidden]{display:none}.gap-map svg{display:block;max-width:100%;height:auto}.gap-fig figcaption{display:flex;flex-wrap:wrap;gap:4px 20px;margin-top:8px;font-size:12px;color:var(--t2)}.gap-fig figcaption span{display:inline-flex;align-items:center;gap:7px}' +
      '.gm-land{fill:#1d1d25;stroke:#0d0d12;stroke-width:.5}.gm-sell{fill:#2f3d4b;stroke:#0d0d12;stroke-width:.5}.gm-me{fill:#4b4b58;stroke:var(--t1);stroke-width:.9}.gm-k{width:14px;height:10px;background:#2f3d4b}.gm-arc{fill:none;stroke:var(--t1);opacity:.62}.gm-end{fill:var(--t1)}.gm-lead{stroke:var(--t2);stroke-width:.7}' +
      '.gap-map text{font:400 12px Geist,sans-serif;fill:var(--t1);paint-order:stroke;stroke:#0d0d12;stroke-width:3.5px;stroke-linejoin:round;font-variant-numeric:tabular-nums}.gap-map text tspan{font-weight:600}.gap-map text.gm-other{fill:#a9c1d8}.gap-map text.gm-own{font-size:14px;font-weight:600}' +
      '.has-hot :is(.gm-arc,.gm-name,.gm-lead,.gm-end):not(.is-hot){opacity:.2}.gap-two .gm-arc.is-hot{opacity:1;stroke:var(--accent)}.gap-two tr.is-hot{background:var(--bg2)}' +
      '.gap table{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}.gap th,.gap td{text-align:left;vertical-align:top;padding:8px 12px 8px 0;border-bottom:1px solid var(--b1);font-weight:400}.gap thead th{font-size:12px;color:var(--t2);border-bottom-color:var(--b2);text-transform:none;letter-spacing:0;white-space:nowrap}.gap-fill thead th{white-space:normal}' +
      '.gap-short :is(th,td){padding-top:6px;padding-bottom:6px}.gap-short td:nth-child(2){width:36%}.gap-fill th:first-child{width:32%}.gap-bar{display:block;box-sizing:border-box;height:0;margin-top:3px;border-top:3px dashed var(--t2)}.gap-none{color:var(--t2);font-size:12px}.gap-why{display:block;font-size:12px;color:var(--t2);margin-top:2px;max-width:52ch}.gap-lv{display:inline-flex;gap:6px;align-items:center}' +
      '.gap-how{margin-top:12px}.gap-how summary{cursor:pointer;padding:8px 0;color:var(--t2)}.gap-how summary:hover{color:var(--t1)}.gap-how ul{margin:4px 0;padding-left:18px;font-size:12px;color:var(--t2);max-width:90ch}' +
      '@media(max-width:1000px){.gap-two{grid-template-columns:minmax(0,1fr)}.gap-ctl{grid-template-columns:repeat(2,minmax(0,1fr))}}' +
      '@media(max-width:640px){.gap-ctl{grid-template-columns:minmax(0,1fr)}.gap p.gap-say{font-size:18px}.gap-say span{font-size:14px}.gap-map{min-height:0}.gap-seg span{padding:7px 4px}.gap-fill,.gap-fill tbody{display:block}.gap-fill thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.gap-fill tbody tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 14px;padding:11px 0;border-bottom:1px solid var(--b1)}' +
      '.gap-fill tbody th,.gap-fill tbody td{display:block;border:0;padding:0;min-width:0}.gap-fill tbody th{grid-column:1/-1;width:auto!important;font-weight:600}.gap-fill td::before{content:attr(data-l);display:block;font-size:12px;color:var(--t2)}.gap-short thead th{white-space:normal}.gap-short td:nth-child(2){width:32%}}';
    document.head.appendChild(st);
  }

  function render(el) {
    if (!el) return Promise.resolve();
    css();
    el.innerHTML = '<section class="gap" aria-label="Supply gap"><h2>Supply gap</h2><p class="gap-lede">Pick a harvest and how much of it is lost. See which buyers run short and who else sells the crop. A scenario, not a forecast.</p><div class="gap-body"><p class="gap-s">Loading crop signals and trade.</p></div></section>';
    var root = el.firstChild, fail = function (t) { root.querySelector('.gap-body').innerHTML = '<p class="gap-s">' + esc(t) + ' did not load. Reload to retry.</p>'; };
    var psd = typeof LIVE !== 'undefined' && LIVE.psd && Object.keys(LIVE.psd).length ? Promise.resolve(LIVE.psd)
      : typeof _fetchDataOptional === 'function' ? _fetchDataOptional('usda_psd').then(function (j) { return (j && j.data) || j; }, function () { return null; }) : Promise.resolve(null);
    return Promise.all([
      window.FSCrop ? FSCrop.load() : Promise.reject(new Error('no FSCrop')),
      typeof loadTradeMatrix === 'function' ? loadTradeMatrix() : Promise.resolve(null),
      psd
    ]).then(function (r) {
      if (!r[1]) return fail('The FAOSTAT trade matrix');
      if (!window.FSEffect) return fail('The crop effect module');
      psdData = r[2];
      draw(root);
      if (window.FSEffect && FSEffect.stale) root.insertAdjacentHTML('beforeend', FSEffect.stale());
      if (!r[2]) root.insertAdjacentHTML('beforeend', '<p class="gap-s">USDA stocks did not load, so stock cover is missing here.</p>');
    }, function () { fail('The crop signals file'); });
  }

  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('[data-gapopen]'), g = document.querySelector('.gap'); if (!a || !g || !g.pick) return;
    ev.preventDefault(); g.pick.apply(g, a.getAttribute('data-gapopen').split('|'));
  });

  window.FSGap = { render: render, model: model };
})();
