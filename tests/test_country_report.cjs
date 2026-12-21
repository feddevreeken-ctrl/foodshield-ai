// Non-browser regression checks. Run: node tests/test_country_report.cjs
const fs = require('fs'), vm = require('vm'), assert = require('node:assert/strict');
const html = fs.readFileSync('index.html', 'utf8');
const d3 = require('../js/vendor/d3-7.9.0.min.js');
const nodes = {}, warns = [];
const node = id => nodes[id] || (nodes[id] = { innerHTML: '', textContent: '', value: '', style: {} });
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
let trade = {}, model;
const ctx = vm.createContext({ console: { warn: (...a) => warns.push(a) }, d3, Date, URLSearchParams, Set,
  document: { addEventListener() {}, getElementById: node, head: { appendChild() {} }, createElement() { return { innerHTML: '', querySelectorAll() { return []; } }; } },
  LIVE: { psd: {}, chokepoint_flows: { chokepoints: {} }, chokepoints: [], fpma_prices: {} },
  countryTrade: () => trade, _nameFromISO: iso => ({ RUS: 'Russia', BRA: 'Brazil' }[iso] || iso),
  fsCountryLink: (iso, name) => `<a href="?country=${iso}">${esc(name)}</a>`, fsCropLink: (k, name) => `<a>${esc(name)}</a>`,
  _escFeed: esc, _cnKey: k => k, _cnDate: s => s || 'date unavailable', _cnLevel: s => s,
  _cnSec: s => `<h3>${s}</h3>`, _cnWait: s => `<p>Loading ${s}...</p>`,
  _cnProv: (kind, s) => `<div class="prov-line"><span class="prov-body">${s}</span></div>`,
  _cnSrc: (s, u) => `<a href="${u}">${s}</a>`, _ctrKt: n => n < 1 ? '&lt;1 kt' : Math.round(n) + ' kt',
  calibrationAnchors: () => ({}), riskLabel: () => 'High', riskColor: () => '#e0675a',
  ctrNowModel: () => model, ctrNowMarkets: () => '<p>World prices</p>', ctrNowEnso: () => '<p>El Nino model</p>', ctrNowNews: () => '<p>News</p>',
  fsCoord: iso => ({ TST: [20, 30], RUS: [56, 38], BRA: [-15, -47], NZL: [-41, 175] }[iso] || null), fsLand: () => [],
});
ctx.window = ctx;
for (const file of ['fdrs.js', 'fs-trade.js', 'ctr-flowmap.js', 'ctry-panel.js', 'ctr-report.js']) vm.runInContext(fs.readFileSync('js/' + file, 'utf8'), ctx);
const c = { iso: 'TST', name: 'Test country', net: -20, fdrs: 60, c: [80, 60, 30, 20, 40, 50, 20, 10, 30] };
function setup(coverage = 0.8) {
  trade = { imp: { wheat: { t: coverage * 1e6, year: 2024, partners: [{ iso: 'RUS', t: coverage * 1e6 }] } }, exp: {} };
  ctx.LIVE.psd = { TST: { wheat: { imports_kt: 1000, year: 2024 } } };
  ctx.LIVE.chokepoint_flows = { chokepoints: {} }; ctx.LIVE.chokepoints = [];
  model = { loaded: true, F: {}, ewMine: [], ewRows: [], ewAsOf: '2026-12-20', flagged: [], eoShown: [], eoSup: [], dist: [], ex: null };
}
let passed = 0;
function test(name, fn) { setup(); fn(); passed++; console.log('ok - ' + name); }
test('headline priority: chokepoint, supplier, exporter, drivers; fallback while loading', () => {
  ctx.LIVE.chokepoint_flows.chokepoints.turkish_straits = { no_alternative: true, exposed: [{ iso: c.iso, commodity: 'wheat', share_of_imports_pct: 81 }] };
  ctx.LIVE.chokepoints = [{ id: 'turkish_straits', name: 'Turkish Straits', lat: 41, lng: 29 }];
  assert.match(ctx.CtrReport.headline(c, model), /^81%.*Turkish Straits, with no practical alternative route\.$/);
  assert.match(ctx.CtrReport.headline(c, { loaded: false }), /^Exposure comes mostly from/);
  ctx.LIVE.chokepoint_flows.chokepoints = {};
  assert.equal(ctx.CtrReport.headline(c, model), '80% of its wheat comes from Russia.');
  assert.match(ctx.CtrReport.headline({ ...c, net: 5 }, model), /^80%/);
  trade.imp.wheat.partners = [{ iso: 'RUS', t: 400000 }, { iso: 'BRA', t: 400000 }];
  assert.match(ctx.CtrReport.headline({ ...c, net: 5 }, model), /^Net food exporter\. The score comes mostly from staple import dependence\.$/);
  assert.equal(ctx.CtrReport.headline(c, model), 'Exposure comes mostly from staple import dependence and supplier concentration.');
});
test('coverage gate suppresses supplier and choke shares and hatches the whole strip', () => {
  setup(0.01);
  ctx.LIVE.chokepoint_flows.chokepoints.turkish_straits = { exposed: [{ iso: c.iso, commodity: 'wheat', share_of_imports_pct: 81 }] };
  ctx.LIVE.chokepoints = [{ id: 'turkish_straits', name: 'Turkish Straits', lat: 41, lng: 29 }];
  assert.equal(ctx.FSTrade.COV_MIN, 0.5);
  assert.match(ctx.CtrReport.headline(c, model), /^Exposure comes mostly from/);
  const strip = ctx.CtrFlowMap.strip(c), map = ctx.CtrFlowMap.map(c, ctx.FSTrade.all(c, 'import'));
  assert.match(strip, /cf-hatch" style="width:100%/); assert.match(strip, /partners known for 1% only\. Reported: Russia/);
  assert(!map.includes('81%')); assert(map.includes('Russia 10 kt'));
  ctx.CtrReport.fill(c);
  assert.match(nodes['ctr-now-flows'].innerHTML, /not traced in FAOSTAT or the curated atlas \(1% known\)/);
  assert.match(nodes['ctr-now-flows'].innerHTML, /<details[^>]*><summary>Recorded import rows/);
});
test('strip segments conserve 100% and leave the untraced remainder hatched', () => {
  trade.imp.wheat.partners = [{ iso: 'RUS', t: 600000 }, { iso: 'BRA', t: 200000 }];
  const strip = ctx.CtrFlowMap.strip(c);
  const widths = [...strip.matchAll(/style="width:([\d.]+)%/g)].map(m => +m[1]);
  assert(Math.abs(widths.reduce((a, b) => a + b, 0) - 100) < 1e-8);
  assert.match(strip, /Russia.*60%/); assert.match(strip, /cf-hatch/);
});
test('map draws without land; modelled routes dashed; fixed marker radii; no NaN at the date line', () => {
  const A = ctx.FSTrade.all(c, 'import');
  A.partners.push({ iso: 'NZL', name: 'New Zealand', t: 300000, share: 0.3, kind: 'modelled' });
  const out = ctx.CtrFlowMap.map(c, A);
  assert(out.includes('stroke-dasharray="4 3"')); assert(!/NaN|Infinity|undefined/.test(out));
  assert(out.includes('solid = reported trade, dashed = modelled, line width = tonnes'));
  assert.deepEqual([...new Set([...out.matchAll(/<circle[^>]* r="(\d+)"/g)].map(m => m[1]))].sort(), ['2', '5']);
  ctx.fsLand = () => [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[20, 10], [20, 30], [40, 30], [40, 10], [20, 10]]] } }];
  assert(ctx.CtrFlowMap.map(c, A).includes('fill="#1b1c20"')); ctx.fsLand = () => [];
});
test('signed-log prices keep large rises distinct and show negative moves', () => {
  model.F.wp = { data: { TST: { food_inflation_pct: 200, month: '2026-11', n_series: 4, n_markets: 2, commodity_median_pct: { Wheat: 350, Rice: 150, Maize: -50, Beans: 0 } } } };
  ctx.CtrReport.fill(c);
  const out = nodes['ctr-now-prices'].innerHTML;
  const pos = [...out.matchAll(/pz-dot" style="left:([\d.]+)%/g)].map(m => +m[1]);
  assert.equal(pos.length, 4); assert.equal(new Set(pos).size, 4); assert(Math.min(...pos) < 50);
  assert(out.includes('+350.0%')); assert(out.includes('+150.0%')); assert(!out.includes('Bars cap at')); assert(out.includes('+300%'));
});
test('repository Sudan prices retain distinct positions above 100%', () => {
  const wp = JSON.parse(fs.readFileSync('data/wfp_prices.json', 'utf8'));
  model.F.wp = { data: { TST: wp.data.SDN } };
  ctx.CtrReport.fill(c);
  const out = nodes['ctr-now-prices'].innerHTML;
  const values = Object.values(wp.data.SDN.commodity_median_pct).sort((a, b) => Math.abs(b) - Math.abs(a)).slice(0, 10);
  assert(values.filter(x => x > 100).length > 1);
  const pos = [...out.matchAll(/pz-dot" style="left:([\d.]+)%/g)].map(m => +m[1]);
  assert.equal(pos.length, values.length);
  assert.equal(new Set(pos).size, new Set(values).size);
  assert(pos.every(x => x >= 5 && x <= 95));
});
test('supplier alert starts with supplier and commodity, including the side panel', () => {
  model.flagged = [{ iso: 'RUS', name: 'Russia', items: [{ dep: { key: 'wheat', label: 'Wheat' }, share: 0.8, flags: [{ type: 'weather', level: 'alert', area: 'south' }] }] }];
  assert.match(ctx.FSCtryPanel.riskItems(c, model).li[0], /^<a[^>]*>Russia<\/a> \(wheat, 80% of imports\): weather alert in south/);
  setup(0.01); model.flagged = [{ iso: 'RUS', name: 'Russia', items: [{ dep: { key: 'wheat', label: 'Wheat' }, share: 0.8, flags: [{ type: 'weather', level: 'alert' }] }] }];
  assert(!ctx.FSCtryPanel.riskItems(c, model).li[0].includes('80%'));
});
test('failed blocks identify their section while the remaining blocks still draw', () => {
  const old = ctx.CtrFlowMap.map; ctx.CtrFlowMap.map = () => { throw Error('test failure'); };
  ctx.CtrReport.fill(c);
  assert(nodes['ctr-now-flows'].innerHTML.includes('The Where its food comes from block failed to draw. Other sections are unaffected.'));
  assert(nodes['ctr-now-prices'].innerHTML.includes('World prices')); assert(warns.length > 0);
  ctx.CtrFlowMap.map = old;
});
test('shell order and chart ids survive consolidation; method has no nested details', () => {
  const shell = html.slice(html.indexOf('  <div class="ctr-grid">', html.indexOf('function renderCountryTab()')), html.indexOf('// TRADE TAB', html.indexOf('function renderCountryTab()')));
  const ids = ['verdict', 'flows', 'exposure', 'crops', 'prices', 'watch', 'method'];
  const offsets = ids.map(id => shell.indexOf('id="ctr-s-' + id + '"'));
  assert(offsets.every((x, i) => x >= 0 && (!i || x > offsets[i - 1])));
  const fold = shell.slice(shell.indexOf('<details id="ctr-s-method"'), shell.indexOf('   <!-- v47'));
  assert.equal((fold.match(/<details\b/g) || []).length, 1);
  for (const id of ['radar-ct', 'fdrs-history-ct', 'ct-ai-live-${c.iso}', 'ct-ai-live-text-${c.iso}']) assert(fold.includes('id="' + id + '"'));
  assert(shell.includes('class="ctr-legacy-trade" hidden'));
  assert(html.includes('js/ctr-flowmap.js')); assert(fs.readFileSync('.vercelignore', 'utf8').includes('!/js'));
});
test('unknown country renders escaped message and preserves the picker', () => {
  const start = html.indexOf('function renderCountryTab()'), end = html.indexOf('  /* Fetch this country', start);
  const code = html.slice(start, end) + '\n}';
  const header = { appendChild(p) { p.parentNode = this; } }, pill = { parentNode: {} };
  ctx.document.querySelector = s => s.includes('country-pill-row') ? pill : header;
  ctx.readURLState = () => ({ country: 'XXX' }); ctx.byISO = () => null;
  vm.runInContext(code, ctx); ctx.renderCountryTab();
  assert.match(nodes['country-body'].innerHTML, /No country matches &#39;XXX&#39;\. Pick one above\./);
  assert.equal(pill.parentNode, header); assert.equal(nodes['country-sel'].value, '');
});
console.log(passed + ' country report checks passed');
