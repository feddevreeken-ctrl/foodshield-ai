// Non-browser regression checks. Run: node tests/test_country_report.cjs
const fs = require('fs'), vm = require('vm'), assert = require('node:assert/strict');
const html = fs.readFileSync('index.html', 'utf8');
const d3 = require('../js/vendor/d3-7.9.0.min.js');
const nodes = {}, warns = [];
const node = id => nodes[id] || (nodes[id] = { innerHTML: '', textContent: '', value: '', style: {} });
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
let trade = {}, model, cropRegions = [];
const ctx = vm.createContext({ console: { warn: (...a) => warns.push(a) }, d3, Date, URLSearchParams, Set,
  document: { addEventListener() {}, getElementById: node, head: { appendChild() {} }, createElement() { return { innerHTML: '', querySelectorAll() { return []; } }; } },
  LIVE: { psd: {}, chokepoint_flows: { chokepoints: {} }, chokepoints: [], fpma_prices: {} },
  countryTrade: () => trade, _nameFromISO: iso => ({ RUS: 'Russia', BRA: 'Brazil' }[iso] || iso),
  fsCountryLink: (iso, name) => `<a href="?country=${iso}">${esc(name)}</a>`, fsCropLink: (k, name) => `<a>${esc(name)}</a>`,
  _escFeed: esc, _cnKey: k => k, _cnDate: s => s || 'date unavailable', _cnLevel: s => ({ watch: 'Early sign', monitor: 'Raised risk' })[s] || s,
  _cnSec: s => `<h3>${s}</h3>`, _cnWait: s => `<p>Loading ${s}...</p>`,
  _cnProv: (kind, s) => `<div class="prov-line"><span class="prov-body">${s}</span></div>`,
  _cnSrc: (s, u) => `<a href="${u}">${s}</a>`, _ctrKt: n => n < 1 ? '&lt;1 kt' : Math.round(n) + ' kt',
  calibrationAnchors: () => ({}), riskLabel: () => 'High', riskColor: () => '#e0675a',
  ctrNowModel: () => model, ctrNowMarkets: () => '<p>World prices</p>', ctrNowEnso: () => '<p>El Nino model</p>', ctrNowNews: () => '<p>News</p>',
  fsCoord: iso => ({ TST: [20, 30], RUS: [56, 38], BRA: [-15, -47], NZL: [-41, 175] }[iso] || null), fsLand: () => [],
});
ctx.window = ctx;
/* r9: one crop row per crop, as country_crops is (it was one 'wheat' row holding every region). */
ctx.FSCrop = { country: () => { const m = {}; cropRegions.forEach(r => (m[r.crop] = m[r.crop] || { crop: r.crop, crop_label: r.crop_label, regions: [] }).regions.push(r.id)); return Object.values(m); }, region: id => cropRegions.find(r => r.id === id), meta: () => ({ generated_at: '2026-12-20' }) };
for (const file of ['fdrs.js', 'fs-trade.js', 'ctr-flowmap.js', 'ctr-flows.js', 'ctr-score.js', 'ctr-supply.js', 'ctry-panel.js', 'ctr-report.js']) vm.runInContext(fs.readFileSync('js/' + file, 'utf8'), ctx);
const c = { iso: 'TST', name: 'Test country', net: -20, fdrs: 60, c: [80, 60, 30, 20, 40, 50, 20, 10, 30] };
function setup(coverage = 0.8) {
  cropRegions = [];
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
  assert.equal(ctx.CtrReport.headline(c, model), '80% of the wheat it imports comes from Russia.');
  assert.match(ctx.CtrReport.headline({ ...c, net: 5 }, model), /^80%/);
  trade.imp.wheat.partners = [{ iso: 'RUS', t: 400000 }, { iso: 'BRA', t: 400000 }];
  assert.match(ctx.CtrReport.headline({ ...c, net: 5 }, model), /^Net food exporter\. The score comes mostly from staple import dependence\.$/);
  assert.equal(ctx.CtrReport.headline(c, model), 'Exposure comes mostly from staple import dependence and supplier concentration.');
});
test('headline order: own crop at Warning, then the FAO GIEWS listing, then supplier or chokepoint; chokepoint stays a fact (r8)', () => {
  ctx.LIVE.chokepoint_flows.chokepoints.turkish_straits = { no_alternative: true, exposed: [{ iso: c.iso, commodity: 'wheat', share_of_imports_pct: 81 }] };
  ctx.LIVE.chokepoints = [{ id: 'turkish_straits', name: 'Turkish Straits', lat: 41, lng: 29 }];
  assert.equal(ctx.CtrReport.headlineInfo(c, model).kind, 'choke');
  ctx.LIVE.giews_crea = { TST: { category: 'Severe localized food insecurity', main_reasons: ['Insecurity'] } };
  assert.equal(ctx.CtrReport.headline(c, model), 'FAO lists Test country as needing external food assistance: severe localized food insecurity.');
  assert.equal(ctx.CtrReport.headlineInfo(c, model).kind, 'giews');
  cropRegions = [{ id: 'r1', crop: 'maize', crop_label: 'maize', area: 'Manica and Sofala (main MIRCA2000 maize province)', level: 'warning', as_of: '2026-12-16' },
    { id: 'r2', crop: 'rice', crop_label: 'rice', area: 'Zambezia', level: 'watch', as_of: '2026-12-16' }];
  assert.equal(ctx.CtrReport.headline(c, model), 'Maize is at Warning in Manica and Sofala; FAO lists Test country as needing external food assistance.');
  assert.equal(ctx.CtrReport.headlineInfo(c, model).kind, 'crop');
  delete ctx.LIVE.giews_crea;
  cropRegions.push({ id: 'r3', crop: 'rice', crop_label: 'rice', area: 'Zambezia', level: 'warning', as_of: '2026-12-16' });
  assert.equal(ctx.CtrReport.headline(c, model), 'Maize in Manica and Sofala and rice in Zambezia are at Warning.');
  cropRegions[1].level = 'alert';
  assert.equal(ctx.CtrReport.headline(c, model), 'Rice in Zambezia is at Alert and maize in Manica and Sofala is at Warning.');
  cropRegions.splice(1, 2);
  assert.equal(ctx.CtrReport.headline(c, model), 'Maize is at Warning in Manica and Sofala.');
  cropRegions[0].level = 'watch';   // an Early sign is not enough
  assert.equal(ctx.CtrReport.headlineInfo(c, model).kind, 'choke');
  cropRegions = [{ id: 'r1', crop: 'maize', crop_label: 'maize', area: 'Sofala', level: 'alert', as_of: '2026-12-16' }];
  ctx.CtrReport.fill(c);
  assert.match(nodes['ctr-facts'].innerHTML, /Chokepoint: the Turkish Straits carries 81% of wheat imports/);
});
test('one share basis: a supplier share comes from FSTrade, never from the flagged-supplier model (r8)', () => {
  trade.imp.wheat.partners = [{ iso: 'RUS', t: 600000 }, { iso: 'BRA', t: 200000 }];   // FSTrade: Russia 60% of 1000 kt
  model.eoSup = [{ dep: { key: 'wheat', label: 'Wheat' }, origin: { iso: 'RUS', name: 'Russia', share: 0.9 }, row: { crop: 'wheat', change_pct_observed: -9.6, harvest: 'Jan-Dec 2027' } }];
  const it = ctx.CtrReport.watchItems(c, model).find(x => x.kind === 'enso');
  assert(it.lede.includes('supplies 60% of Test country') && !/90%/.test(it.lede + it.why));
  model.flagged = [{ iso: 'RUS', name: 'Russia', items: [{ dep: { key: 'wheat', label: 'Wheat' }, share: 0.9, flags: [{ type: 'measure', measure: 'export ban', url: 'https://example.org/b' }] }] }];
  assert(!/90%/.test(ctx.CtrReport.watchItems(c, model).find(x => x.kind === 'measure').lede));
  // a supplier that FSTrade does not trace gets no share
  model.eoSup[0].origin = { iso: 'ARG', name: 'Argentina', share: 0.9 };
  assert(/reported supplier/.test(ctx.CtrReport.watchItems(c, model).find(x => x.kind === 'enso').lede));
  // side panel follows the same basis
  model.flagged = [{ iso: 'RUS', name: 'Russia', items: [{ dep: { key: 'wheat', label: 'Wheat' }, share: 0.9, flags: [{ type: 'weather', level: 'alert', area: 'south' }] }] }];
  assert(/wheat, 60% of imports/.test(ctx.FSCtryPanel.riskItems(c, model).li[0]));
});
test('supplier weather rows use the row style: supplier, crop at level (reason); supplies N% of country imports (r8)', () => {
  model.ewRows = [{ id: 'rus-w', crop: 'wheat', why: ['Rain 32% below normal since Oct 2026; root-zone soil dry.'] }];
  model.flagged = [{ iso: 'RUS', name: 'Russia', items: [{ dep: { key: 'wheat', label: 'Wheat' }, share: 0.9, flags: [{ type: 'weather', level: 'warning', area: 'south', id: 'rus-w' }] }] }];
  const w = ctx.CtrReport.watchItems(c, model).find(x => x.kind === 'weather');
  assert.match(w.lede, /^<a[^>]*>Russia<\/a>: <a[^>]*>wheat<\/a> at Warning \(rain 32% below normal\); supplies 80% of Test country's wheat imports\.$/);
  ctx.CtrReport.fill(c);
  const out = nodes['ctr-now-stress'].innerHTML;
  assert(out.includes('supplies 80%') && !out.includes('weather warning in') && !out.includes('of imports):'));
});
test('prices line says whether it is good or bad (r8)', () => {
  const n = v => ctx.CtrFlowMap.priceNote({ real_change_pct: v, source: 'FAO FPMA', as_of: '2026-10-01' });
  assert(n(-17.5).includes('Food prices 17.5% lower than a year ago, after inflation (easing)'));
  assert(n(4.2).includes('Food prices 4.2% higher than a year ago, after inflation (rising)'));
  assert(n(0).includes('unchanged on a year ago') && !/[+-]\d/.test(n(-17.5).split(" (FAO")[0]));
  assert.equal(ctx.CtrFlowMap.priceNote({ real_change_pct: null }), '');
});
// Corridor/strip assertions replaced by the two-sided flow coverage contract.
test('coverage gate suppresses shares and hatches the untraced remainder of a same-year USDA total', () => {
  setup(0.01);
  const out = ctx.CtrFlowMap.diagram(c, model);
  assert(/Russia<\/span>.*?10 kt<\/span>/.test(out) && out.includes('not traced') && out.includes('990 kt'));
  assert(!/Russia<\/span>[^]*?fb-s/.test(out.split('not traced')[0]));      // no share on a supplier when the gate fails
  assert(out.includes('class="fb-row is-ut"') && out.includes('Not traced: the USDA total less the partner flows on record'));
  ctx.CtrReport.fill(c);
  assert.match(nodes['ctr-now-flows'].innerHTML, /<details[^>]*><summary>All 1 traded commodity<\/summary>/);
});
test('quick facts: no repeat of the headline case, coverage gate on the supplier fact, flagged count', () => {
  const facts = () => { ctx.CtrReport.fill(c); return nodes['ctr-facts'].innerHTML; };
  const choke = share => { ctx.LIVE.chokepoint_flows.chokepoints.turkish_straits = { exposed: [{ iso: c.iso, commodity: 'wheat', share_of_imports_pct: share }] };
    ctx.LIVE.chokepoints = [{ id: 'turkish_straits', name: 'Turkish Straits', lat: 41, lng: 29 }]; };
  // headline case b (supplier): the supplier fact is skipped, the others stay
  assert.equal(ctx.CtrReport.headlineInfo(c, model).kind, 'supplier');
  let out = facts();
  assert(!out.includes('Largest supplier')); assert(out.includes('None of its main suppliers has a crop flagged'));
  // headline case a (chokepoint): the chokepoint fact is skipped, the supplier fact stays
  choke(81);
  assert.equal(ctx.CtrReport.headlineInfo(c, model).kind, 'choke');
  out = facts();
  assert(!out.includes('Chokepoint:')); assert(out.includes('Largest supplier: Russia 80% of wheat'));
  // no headline case: all three show, in order, with the flag count
  trade.imp.wheat.partners = [{ iso: 'RUS', t: 400000 }, { iso: 'BRA', t: 400000 }];
  model.flagged = [{ iso: 'RUS', name: 'Russia', items: [] }, { iso: 'BRA', name: 'Brazil', items: [] }];
  choke(40);
  assert.equal(ctx.CtrReport.headlineInfo(c, model).kind, 'drivers');
  out = facts();
  assert.match(out, /Largest supplier: Russia 40% of wheat.*Chokepoint: the Turkish Straits carries 40% of wheat imports.*2 supplier origins carry an early-warning flag/);
  model.flagged.pop(); assert(facts().includes('1 supplier origin carries an early-warning flag'));
  // feed still loading: no flag-count fact
  model.loaded = false; assert(!facts().includes('supplier origin'));
  // coverage gate: item 1 gives tonnes and coverage, never a supplier share; the choke fact drops out
  setup(0.01); choke(40);
  out = facts();
  assert.match(out, /Largest staple import: wheat 1000 kt, suppliers known for 1%/);
  assert(!out.includes('Largest supplier')); assert(!out.includes('Russia')); assert(!out.includes('Chokepoint:')); assert(!out.includes('100%'));
});
const REG = 'TST-wheat-north';
const measureFlag = () => [{ iso: 'RUS', name: 'Russia', items: [{ dep: { key: 'wheat', label: 'Wheat' }, share: 0.8, flags: [{ type: 'measure', measure: 'export ban', url: 'https://example.org/ban', asOf: '2026-11-01' }] }] }];
const ensoSup = () => [{ dep: { key: 'wheat', label: 'Wheat' }, origin: { iso: 'RUS', name: 'Russia', share: 0.8 }, row: { crop: 'wheat', change_pct_observed: -9.6, harvest: 'Jan-Dec 2027' } }];
const ewRow = () => [{ id: REG, early_warning_row: true, crop: 'wheat', crop_label: 'Wheat', level: 'warning', area: 'North', indicators: [], drivers: [], why: [], calendar: { harvest: [6, 7] } }];
const dist = n => Array.from({ length: n }, (_, i) => ({ title: 'Flood ' + i, url: 'https://example.org/f' + i, source: 'GDACS', kind: 'Event', date: '2026-12-1' + (i % 10) }));
test('watch lede priority: measure, El Nino supplier, own flagged harvest, shock', () => {
  model.flagged = measureFlag(); model.eoSup = ensoSup(); model.ewMine = ewRow(); cropRegions = ewRow(); model.dist = dist(1);
  // observed before modelled: measure, own region at warning, then the El Nino scenario, then shocks
  assert.deepEqual([...ctx.CtrReport.watchItems(c, model).map(x => x.kind)], ['measure', 'harvest', 'enso', 'shock']);
  assert.match(ctx.CtrReport.watchItems(c, model)[0].lede, /restricts wheat exports \(export ban\); it supplies 80% of Test country's wheat imports\.$/);
  model.flagged = []; assert.equal(ctx.CtrReport.watchItems(c, model)[0].kind, 'harvest');
  model.ewMine = []; cropRegions = []; model.eoSup = ensoSup();
  assert.match(ctx.CtrReport.watchItems(c, model)[0].lede, /^El Niño scenario \(modelled, not a forecast\): <a[^>]*>Russia<\/a>'s wheat harvest could be smaller\. The model did not pass its test on past winters, so no size is given; it supplies 80% of Test country's wheat imports\.$/);
  model.ewMine = ewRow(); cropRegions = ewRow();
  model.eoSup = []; assert.equal(ctx.CtrReport.watchItems(c, model)[0].kind, 'harvest');
  model.ewMine = []; cropRegions = []; assert.equal(ctx.CtrReport.watchItems(c, model)[0].kind, 'shock');
  model.dist = []; assert.equal(ctx.CtrReport.watchItems(c, model).length, 0);
});
test('watch: each fact once, at most 6 rows in the list, real provenance, no share where coverage is short', () => {
  model.flagged = measureFlag(); model.eoSup = ensoSup(); model.dist = dist(8);
  ctx.CtrReport.fill(c);
  const out = nodes['ctr-now-stress'].innerHTML, list = out;
  assert.equal(out.split('no size is given').length - 1, 1); assert.equal(out.split('export ban').length - 1, 1);
  // r9: rows by group, capped per group (measure 1, scenario 1, news 2 of 8); no supplier flag gives one muted Supplier row
  assert.equal(list.split('<li class="cw-row">').length - 1, 3);   // 27 Dec 2026: one headline stays open, the rest is in the fold
  assert(out.includes('None of its main suppliers has a crop flagged'));
  assert(out.includes('7 further items are not shown'));
  assert.match(nodes['ctr-now-sources'].innerHTML, /Observed: /); assert(!/prov-body/.test(out));
  assert(!/Background|Publisher claim/.test(out)); assert(!/0% of its staple use|no crop in the El Niño model/.test(out));
  setup(0.01); model.flagged = measureFlag(); model.eoSup = ensoSup();
  const items = ctx.CtrReport.watchItems(c, model);
  assert.equal(items[0].kind, 'measure'); assert.match(items[0].lede, /it is a reported supplier of/); assert(!/\d%/.test(items[0].lede) && !/\d%/.test(items[0].why));
  assert.equal(items.find(x => x.kind === 'enso').rank, 6);
});
test('news: at most 3 headlines, folded when none is above Background', () => {
  const st = n => Array.from({ length: n }, (_, i) => ({ title: 'Story ' + i, url: 'https://example.org/s' + i, source: 'Pub', tier: 'Background', commodities: ['wheat'], last_seen: new Date().toISOString() }));
  model.news = st(5); ctx.CtrReport.fill(c);
  let out = nodes['ctr-now-stress'].innerHTML;
  assert(out.includes('Recent headlines (5)')); assert.equal(out.split('class="cw-nw"').length - 1, 3);
  model.news = st(2).map(s => ({ ...s, tier: 'Major' })); ctx.CtrReport.fill(c);
  out = nodes['ctr-now-stress'].innerHTML; assert(!out.includes('Recent headlines')); assert(out.includes('Pub · '));
});
test('flagged crops and regions link to their satellite report: ?tab=map&region=<id>', () => {
  const href = new RegExp('href="\\?tab=map&amp;region=' + REG + '"[^>]*data-satgo="' + REG + '"');
  model.ewMine = ewRow(); cropRegions = ewRow(); model.flagged = [{ iso: 'RUS', name: 'Russia', items: [{ dep: { key: 'wheat', label: 'Wheat' }, share: 0.8, flags: [{ type: 'weather', level: 'alert', area: 'south', id: REG }] }] }];
  assert.equal(ctx.CtrReport.regionHref(REG), '?tab=map&region=' + REG);
  assert.match(ctx.FSCtryPanel.riskItems(c, model).li[0], href); assert(ctx.FSCtryPanel.riskItems(c, model).li[0].includes('data-ew-open="' + REG + '"'));
  ctx.CtrReport.fill(c);
  assert.match(nodes['ctr-facts'].innerHTML, href);
  assert(nodes['ctr-now-stress'].innerHTML.includes('data-ew-open="' + REG + '"'));
  assert.match(nodes['ctr-now-stress'].innerHTML, href);
  /* A region that is not a row of the Early warning table links to its region report, never to a row that does not exist (J7). */
  cropRegions = ewRow().map(r => ({ ...r, early_warning_row: false })); ctx.CtrReport.fill(c);
  assert(!nodes['ctr-now-stress'].innerHTML.includes('data-ew-open')); assert.match(nodes['ctr-now-stress'].innerHTML, href);
  assert(nodes['ctr-now-stress'].innerHTML.includes('>Region report</a>'));
});
test('flow bands conserve totals with a hatched remainder and a flagged supplier marker', () => {
  trade.imp.wheat.partners = [{ iso: 'RUS', t: 600000 }, { iso: 'BRA', t: 200000 }];
  model.flagged = measureFlag();
  const r = ctx.CtrFlows.flowRow(ctx.FSTrade.row(c, 'wheat', 'import')), parts = ctx.CtrFlowMap.bands(r);
  assert.equal(parts.reduce((s,p) => s+p.t,0), r.t);
  assert.equal(parts.find(p => p.kind==='untraced').t, 200000);
  const out = ctx.CtrFlowMap.diagram(c, model);
  assert(/Russia<\/span>.*?600 kt<span class="fb-s">60%/.test(out)); assert(out.includes('Export ban')); assert(out.includes('class="fb-f" href="#ctr-s-stress"'));
});
test('Egypt export bug (r10): a different-year USDA total never becomes the export total or a not-traced band', () => {
  trade = { imp: { wheat: { t: 13095852, year: 2024, partners: [{ iso: 'RUS', t: 9012000 }, { iso: 'UKR', t: 1754000 }] },
      maize: { t: 7893843, year: 2024, partners: [{ iso: 'BRA', t: 3955000 }, { iso: 'UKR', t: 2922000 }] } },
    exp: { wheat: { t: 1417, year: 2024, partners: [{ iso: 'SOM', t: 916, basis: 'mirror' }, { iso: 'MRT', t: 144 }] },
      citrus: { t: 2162295, year: 2024, partners: [{ iso: 'SAU', t: 386945 }, { iso: 'RUS', t: 315172, basis: 'mirror' }] } } };
  ctx.LIVE.psd = { TST: { wheat: { imports_kt: 11000, exports_kt: 1700, year: 2026 }, corn: { imports_kt: 12500, exports_kt: 1, year: 2026 } } };
  const ex = ctx.CtrFlows.flowRow(ctx.FSTrade.row(c, 'wheat', 'export'));
  assert.equal(ex.t, 1417); assert.equal(ex.untraced, 0); assert(!ctx.CtrFlowMap.bands(ex).some(p => p.kind === 'untraced'));
  const mz = ctx.CtrFlows.flowRow(ctx.FSTrade.row(c, 'maize', 'import'));
  assert.equal(mz.t, 7893843); assert(!ctx.CtrFlowMap.bands(mz).some(p => p.kind === 'untraced'));   // 2024 partners against a 2026 USDA total: not mixed
  const pk = ctx.CtrFlows.pick(c);
  assert.deepEqual([...pk.exports.map(r => r.key)], ['citrus', 'wheat']);
  const out = ctx.CtrFlowMap.diagram(c, model);
  assert(!out.includes('not traced') && !out.includes('1.7 Mt') && !out.includes('mirror'));
  assert(out.includes('USDA forecast for 2026/27: 12500 kt'));         // shown beside the row, not mixed into it
  assert(/Its largest export was citrus, 2162 kt in 2024/.test(out) && /Exports, largest first/.test(out));
  assert(out.includes('Russia <span class="fb-tag">partner-reported</span>'));
  assert.match(out, /^<p class="ctr-lead fb-ans">Test country imports 11000 kt of wheat in 2026\/27 \(USDA forecast\); 69% came from Russia in 2024\./);
  assert(out.includes('title="SOM: &lt;1 kt (the partner'));
});
// The corridor map is retired. Snapshot coverage tests its replacement and fixed-size fallback marks.
test('snapshot draws one fixed-size mark per region and names the flagged ones', () => {
  cropRegions = [
    { id: 'a', crop: 'wheat', area: 'North', lat: 20, lon: 30, level: 'warning', as_of: '2026-12-20' },
    { id: 'b', crop: 'rice', area: 'South', lat: 18, lon: 30, level: 'none', as_of: '2026-12-20' },
    { id: 'd', crop: 'maize', area: 'East', lat: 20, lon: 32, level: 'watch', as_of: '2026-12-20' }
  ];
  model.ewRows = [{ id: 'a', level: 'alert', geo: { bbox: [29,19,31,21] } }];
  model.F.sf = { data: { regions: { b: { box: { w: 29, s: 17, e: 31, n: 19 } } } } };
  ctx.fsLand = () => [{ type: 'Feature', properties: { ISO_A3: c.iso }, geometry: { type: 'Polygon', coordinates: [[[20,10],[20,30],[40,30],[40,10],[20,10]]] } }];
  const out = ctx.CtrFlowMap.snapshot(c, model);
  assert(!/cf-region-box|<polyline/.test(out)); assert.equal((out.match(/<circle [^>]*r="4"/g) || []).length, 5);   // 3 regions and 2 named labels, each with its mark; FSWarnMap is not loaded here
  assert(out.includes('3 growing regions, 2026-12-20'));
  assert(out.includes('data-satgo="a"')); assert(out.includes('Wheat, North'));
  const svgOnly = out.slice(out.indexOf('<svg'), out.indexOf('</svg>'));
  assert(!/>Rice[^<]*<\/text>/.test(svgOnly)); assert(!/NaN|Infinity/.test(out));
  // r9: the crop rows beside the map: one per flagged crop, the quiet crops in a "N tracked, no flag" fold, an answer first
  ctx.CtrReport.fill(c); const home = nodes['ctr-now-snapshot'].innerHTML;
  assert(home.includes('2 of 3 tracked crops flagged: wheat at Warning, maize at Early sign (2026-12-20).'));
  assert.equal((home.match(/<li class="ch-row">/g) || []).length, 2); assert(/1 tracked, no flag<\/summary>.*Rice, South/.test(home));
  assert.equal((svgOnly.match(/class="cf-lead"/g) || []).length, 2); assert.equal((svgOnly.match(/class="is-p"/g) || []).length, 2);   // 25 Dec 2026: each name carries its own mark and a second line, what it means for the harvest
  ctx.fsLand = () => [];
});
test('map label lines never cross, for any spread of regions', () => {
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, X = 500;
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  for (let t = 0; t < 300; t++) {
    const L = Array.from({ length: 2 + t % 13 }, () => ({ xy: [rnd() * 400, rnd() * 280], r: { level: ['alert', 'warning', 'watch'][Math.floor(rnd() * 3)] } }));
    const out = ctx.CtrFlowMap.leaders(L, X, 288, 17, true);
    assert.equal(new Set(L.map(l => l.y)).size, L.length, 'two labels on one line');
    L.forEach((a, i) => L.slice(i + 1).forEach(b => { const A = [X, a.y], B = [X, b.y]; assert(!(o(a.xy, A, b.xy) * o(a.xy, A, B) < 0 && o(b.xy, B, a.xy) * o(b.xy, B, A) < 0), 'lines cross'); }));
    out.heads.forEach((h, i) => { const to = out.heads[i + 1] ? out.heads[i + 1].y : 1e9; L.filter(l => l.y > h.y && l.y < to).forEach(l => assert.equal(l.r.level, h.lv)); });
  }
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
  const old = ctx.CtrFlowMap.diagram; ctx.CtrFlowMap.diagram = () => { throw Error('test failure'); };
  ctx.CtrReport.fill(c);
  assert(nodes['ctr-now-flows'].innerHTML.includes('The Imports and exports block failed to draw. Other sections are unaffected.'));
  assert(nodes['ctr-now-prices'].innerHTML.includes('World prices')); assert(warns.length > 0);
  ctx.CtrFlowMap.diagram = old;
});
test('shell order and chart ids survive consolidation; method has no nested details', () => {
  const shell = html.slice(html.indexOf('  <div class="ctr-grid">', html.indexOf('function renderCountryTab()')), html.indexOf('// TRADE TAB', html.indexOf('function renderCountryTab()')));
  const ids = ['verdict', 'snapshot', 'supply', 'effect', 'stress', 'flows', 'data', 'score', 'prices', 'method'];   // 24 Dec 2026 (owner): the crop region map first, then exposure with its trade folds; the comparison stands next to the score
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
test('single staple price is a line, not a dot plot', () => {
  model.F.wp = { data: { TST: { food_inflation_pct: 10, month: '2026-11', commodity_median_pct: { Rice: 10 } } } };
  ctx.CtrReport.fill(c); const out = nodes['ctr-now-prices'].innerHTML;
  assert(!out.includes('pz-dot')); assert(out.includes('Rice: +10.0%'));
});
test('exports use the five-percent gate; partner-reported others stay apart from Other', () => {
  trade.exp.wheat = { t: 49999, year: 2024, partners: [{iso:'BRA',t:49999}] };
  assert(!ctx.CtrFlowMap.diagram(c, model).includes('Exports, largest first'));
  trade.exp.wheat.t = 50000; trade.exp.wheat.partners[0].t=50000;
  assert(ctx.CtrFlowMap.diagram(c, model).includes('Exports, largest first'));
  const r = { t: 1000, partners: Array.from({length:8},(_,i) => ({name:'P'+i, iso:'P'+i, t:100, kind:i>=6?'mirror':i===5?'modelled':'reported'})) };
  const parts = ctx.CtrFlowMap.bands(r);
  assert.equal(parts.filter(p => !p.other && p.kind!=='untraced').length,4);
  assert.equal(parts.reduce((s,p) => s+p.t,0),1000);
  assert.equal(parts.find(p => p.name === 'Other partners').t, 100);
  assert.equal(parts.find(p => p.name === 'Other, by partners').t, 200);
  assert(parts.some(p => p.other && p.kind==='modelled'));
});
test('snapshot projection stays finite across the date line and US polygons', () => {
  const poly = x => [[[x,10],[x,20],[x+5,20],[x+5,10],[x,10]]];
  for(const iso of ['FJI','USA']) {
    ctx.fsLand=()=>[{type:'Feature',properties:{ISO_A3:iso},geometry:{type:'MultiPolygon',coordinates:[poly(173),poly(-179)]}}];
    const out=ctx.CtrFlowMap.snapshot({...c,iso},model);
    assert(out.includes('class="cf-snapshot"')); assert(!/NaN|Infinity/.test(out));
  }
  ctx.fsLand=()=>[];
});
test('no crop fallback takes a level from early warning', () => {
  model.ewMine=ewRow();
  assert(ctx.CtrReport.cropRows(c,model).rows.every(r=>r.level==='unmonitored'));
  assert(!ctx.CtrReport.watchItems(c,model).some(r=>r.kind==='harvest'));
});

const wr = (id, o = {}) => ({ id, crop: 'maize', crop_label: 'maize', area: 'Manica and Sofala', level: 'warning', as_of: '2026-12-16', harvest_months: [4, 5, 6],
  reason: 'Rain 32% below normal since Oct 2026; root-zone soil dry (0.353 m3/m3); one more clause; maize harvest Apr-Jun 2027.', score: { one_signal: false }, ...o });
test('flow shows the top 4 imports and top 2 exports; the rest is a lazy table in a fold', () => {
  const keys = ['wheat', 'maize', 'rice', 'sorghum', 'millet', 'barley'];
  trade = { imp: {}, exp: {} };
  keys.forEach((k, i) => { trade.imp[k] = { t: (6 - i) * 1e5, year: 2024, partners: [{ iso: 'RUS', t: (6 - i) * 1e5 }] }; });
  ['wheat', 'rice', 'barley'].forEach((k, i) => { trade.exp[k] = { t: (3 - i) * 1e5, year: 2024, partners: [{ iso: 'BRA', t: (3 - i) * 1e5 }] }; });
  ctx.LIVE.psd = {};
  const out = ctx.CtrFlowMap.diagram(c, model);
  const staples = dir => new Set([...out.matchAll(new RegExp('data-staple="(\\w+)" data-direction="' + dir + '"', 'g'))].map(m => m[1]));
  assert.deepEqual([...staples('import')].sort(), ['maize', 'rice', 'wheat', 'sorghum'].sort());
  assert.deepEqual([...staples('export')].sort(), ['rice', 'wheat']);
  assert(!out.includes('Millet') && !out.includes('Barley'));
  assert(!/NaN|undefined/.test(out));
  ctx.CtrReport.fill(c);
  const flows = nodes['ctr-now-flows'].innerHTML;
  assert(flows.includes('<summary>All 6 traded commodities</summary>'));
  assert(!flows.includes('<table'));                       // built only when the fold opens
  const body = { html: '', attrs: {}, get innerHTML() { return this.html; }, set innerHTML(v) { this.html = v; }, getAttribute(k) { return this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = v; } };
  ctx.CtrReport.fillTrade({ open: false, querySelector: () => body }); assert.equal(body.html, '');
  ctx.CtrReport.fillTrade({ open: true, querySelector: () => body });
  assert(body.html.includes('<table')); ['Wheat', 'Maize', 'Rice', 'Sorghum', 'Millet', 'Barley'].forEach(l => assert(body.html.includes('<td>' + l + '</td>')));
});
test('suppliers and routes: groups in order (supplier, measure, route, scenario, news), sentences, no toggles (r9)', () => {
  const rows = () => { ctx.CtrReport.fill(c); return [...nodes['ctr-now-stress'].innerHTML.matchAll(/<li class="cw-row[^"]*"><span class="cw-t">([^<]*)<\/span><span class="cw-b">(.*?)<\/span><span class="cw-d">/g)].map(m => [m[1], m[2]]); };
  model.eoSup = ensoSup(); model.dist = dist(1); model.flagged = measureFlag();
  model.ewRows = [{ id: 'rus-w', crop: 'wheat', why: ['Rain 32% below normal since Oct 2026; root-zone soil dry.'] }];
  model.flagged[0].items[0].flags.push({ type: 'weather', level: 'warning', area: 'south', id: 'rus-w' });
  ctx.LIVE.chokepoint_flows.chokepoints.turkish_straits = { no_alternative: true, exposed: [{ iso: c.iso, commodity: 'wheat', share_of_imports_pct: 81 }] };
  ctx.LIVE.chokepoints = [{ id: 'turkish_straits', name: 'Turkish Straits', lat: 41, lng: 29 }];
  cropRegions = [wr(REG, { crop: 'wheat', crop_label: 'wheat' })]; model.ewMine = ewRow();
  const r = rows();
  /* 22 Dec 2026: the route of a crop in the first picture is stated there, and not a second time in this list. */
  assert.deepEqual(r.map(x => x[0]), ['Supplier', 'Export measure', 'Scenario', 'News']);
  assert(/<b>81%<\/b> via the Turkish Straits, no alternative/.test(nodes['ctr-now-supply'].innerHTML));
  const pick = ctx.CtrFlows.pick; ctx.CtrFlows.pick = x => ({ ...pick(x), imports: [] }); const q = rows(); ctx.CtrFlows.pick = pick;
  assert.deepEqual(q.map(x => x[0]), ['Supplier', 'Export measure', 'Route', 'Scenario', 'News']);
  // 25 Dec 2026: a row with a number draws it: a share of imports, or a modelled harvest change
  if (ctx.FSEffect && ctx.FSEffect.meter) assert.match(nodes['ctr-now-stress'].innerHTML, /cw-p"><b>80%<\/b>/);
  assert.match(r[0][1], /Russia<\/a>: <a[^>]*>wheat<\/a> at Warning \(rain 32% below normal\); supplies 80%/);
  assert.match(r[1][1], /restricts wheat exports \(export ban\); it supplies 80%/);
  assert.match(q[2][1], /^81% of its wheat imports pass the Turkish Straits, with no practical alternative route\. <span class="cn-tag is-model">modelled route<\/span>/);
  assert.match(r[2][1], /^<a[^>]*>Russia<\/a>'s wheat harvest could be smaller\. The model did not pass its test on past winters, so no size is given; it supplies 80%.*scenario, not a forecast/);
  // the country's own crop is not repeated here: it is a row of Crops at home
  const out = nodes['ctr-now-stress'].innerHTML;
  assert(!out.includes('Manica') && !out.includes('Full reason') && !out.includes('<p class="ctr-lead">'));
  // r9b: FoodShield's own EC46 alerts are a modelled Forecast row after Scenario, not News; possessives on names ending in s
  model.dist = [{ title: 'Excess rain likely for rice in South', url: 'https://example.org/x', source: 'ECMWF EC46 via Open-Meteo, against ERA5', kind: 'Alert', date: '2026-12-21' }, ...dist(1)];
  model.eoSup[0].origin = { iso: 'USA', name: 'United States', share: 0.8 };
  const r2 = rows();
  assert.deepEqual(r2.map(x => x[0]).slice(-2), ['Forecast', 'News']);
  assert(r2.find(x => x[0] === 'Forecast')[1].includes('modelled forecast'));
  assert(r2.find(x => x[0] === 'Scenario')[1].includes("United States</a>' wheat harvest"));
  // a long news title is cut at a word near 90 characters
  model.dist = [{ title: 'Mozambique Nutrition Cluster Calls for US$23 Million to Protect Vulnerable Children and Women Ahead of El Niño', url: 'https://example.org/n', source: 'ReliefWeb', kind: 'Report', date: '2026-12-17' }];
  const news = rows().find(x => x[0] === 'News')[1];
  assert.match(news, />Mozambique Nutrition Cluster Calls for US\$23 Million to Protect Vulnerable Children…<\/a>/);
});
test('crops at home: one row per crop, first clause, one-signal tag, one Region report link, no toggles (r9)', () => {
  cropRegions = [wr('r1'), wr('r4', { crop: 'sorghum', crop_label: 'sorghum' }), wr('r5', { crop: 'cassava', crop_label: 'cassava', level: 'none' }), wr('r2', { early_warning_row: true, crop: 'rice', crop_label: 'rice', area: 'Zambezia (main MIRCA2000 rice province)', score: { one_signal: true }, reason: 'Vegetation stressed (VHI under 40) for 8 weeks; rests on one signal (vegetation); rice harvest Apr-May 2027.' }), wr('r3', { level: 'watch', area: 'Tete' })];
  model.ewMine = []; ctx.CtrReport.fill(c);
  const out = nodes['ctr-now-snapshot'].innerHTML, rows = out.split('<li class="ch-row">').slice(1).map(r => r.split('</li>')[0]);
  assert.equal(rows.length, 3);   // maize (two regions, one row), sorghum, rice; cassava is in the fold
  assert(out.includes('3 of 4 tracked crops flagged: maize, sorghum and rice at Warning'));
  assert(!out.includes('MIRCA') && !out.includes('Full reason') && !out.includes('Early warning'));
  const rice = rows.find(r => r.includes('Rice'));
  assert(rice && rice.includes('<p class="ch-why">Vegetation stressed for 8 weeks <span class="cn-tag">one signal</span></p>'));
  assert(rice.includes('Zambezia') && rice.includes('data-satgo="r2"') && (rice.match(/<a /g) || []).length === 1 && rice.includes('>Region report</a>'));
  const maize = rows.find(r => r.includes('Manica'));
  assert(maize && !maize.includes('one signal') && maize.includes('Rain 32% below normal') && maize.includes('+1 more'));
  assert(/1 tracked, no flag<\/summary>.*Cassava/.test(out));
  assert(/Observed: FoodShield crop signals \(NOAA vegetation, CHIRPS rain, ERA5 weather\), levels of 2026-12-16, latest satellite week to 2026-12-16/.test(nodes['ctr-now-sources'].innerHTML));
});
test('score formula (r10): parts and amplifier round to the structural score; nowcast lands on fdrs_displayed exactly', () => {
  const cs = { ...c, _sce: 20, fdrs_displayed: 47, _fdrsRaw: 45, _fdrsStructural: 45, _fdrsAdj: 2, fdrs_displayed_at: '2026-12-21T10:00:00Z' };
  const P = ctx.CtrScore.parts(cs);
  const w = ctx.FoodShieldScore.weights, cv = cs.c;
  assert(Math.abs(w.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert(Math.abs(P.sum - (cv.reduce((s, v, i) => s + w[i] * v, 0) + 6 * 0.8 * 0.1)) < 1e-9);   // 44.9 + 0.48
  assert.equal(Math.round(P.sum), P.raw); assert.equal(P.base + P.now, cs.fdrs_displayed); assert.equal(P.shown, 47);
  const out = ctx.CtrScore.section(cs);
  assert(out.includes('Test country scores 47 out of 100.'));
  assert(out.includes('The parts add to 45.4, rounded to 45.'));
  assert(/sb-r is-now.*Current events add.*<b>\+2<\/b>.*class="sb-sum">47</.test(out));
  assert.deepEqual([...out.matchAll(/class="sb-p"><b>([\d.]+)<\/b>/g)].map(m => +m[1]).reduce((a, b) => +(a + b).toFixed(1), 0).toFixed(0), '45');   // the points a reader sees add up
  assert(!/NaN|undefined|[\u2013\u2014]/.test(out));
  /* A negative nowcast takes points off, never a different total. */
  const neg = ctx.CtrScore.section({ ...cs, fdrs_displayed: 42, _fdrsAdj: -3 });
  assert(/Current events take off.*<b>-3<\/b>.*class="sb-sum">42</.test(neg));
});
test('header: risk score modelled, GIEWS, food prices', () => {
  ctx.LIVE.giews_crea = { TST: { category: 'Severe localized food insecurity', list_period: 'November 2026', brief_url: 'https://example.org/brief' }, XXX: { list_period: 'November 2026' } };
  ctx.calibrationAnchors = () => ({ undernourishment_pct: 22.3 });
  let row = ctx.CtrReport.factRow(c);
  assert(/Food aid.*Needs external food assistance<\/a>, Nov 2026.*Food prices.*Risk score.*Largest parts: import dependence 18\.4.*60\/100 High/.test(row));
  assert.equal((row.match(/class="cv-score"/g) || []).length, 1); assert.equal((row.match(/class="cv-f is-2"/g) || []).length, 2);   // 25 Dec 2026: crops at home and suppliers are the two blocks under the header
  assert(row.includes('class="cv-mod"') && !/text-transform|kicker/.test(row));
  ctx.LIVE.giews_crea = { XXX: { category: 'x', list_period: 'November 2026' } };
  assert(ctx.CtrReport.factRow(c).includes('Not on the FAO list of countries that need it, Nov 2026'));
  ctx.LIVE.fpma_prices = { TST: { staple_price_real_yoy_pct: -17.5, staple_price_yoy_pct: -12.2, latest_month: '2026-10' } };
  assert.equal(ctx.CtrReport.priceFact(c, model), '<ul class="cv-pr"><li><b>-17.5%</b><span>Grain and other staples in local markets, after inflation <span class="cv-when">2026-10</span></span></li></ul>');
  /* The figure the score and the comparison use leads; the real market price is named once beside it. */
  const both = ctx.CtrReport.priceFact({ ...c, fi: 5.4, _provenance: { fi: { quality_flag: 'sourced', as_of: '2026-06' } } }, model);
  assert(/<b>\+5\.4%<\/b><span>Food in shops, not adjusted for inflation .*2026-06.*<b>-12\.2%<\/b>.*local markets .*2026-10.*<b>-17\.5%<\/b><span>The same staples after inflation .*2026-10/.test(both));
  ctx.LIVE.fpma_prices = {}; assert(ctx.CtrReport.priceFact(c, model).includes('No local price series'));
  delete ctx.LIVE.giews_crea; ctx.calibrationAnchors = () => ({});
});
test('comparison: weaker is always right, never more than the count supports, US states only with states', () => {
  const old = ctx.COUNTRIES, mk = (iso, i) => ({ iso, name: iso, fdrs: i, econ_access: i, _usMmgFI: i / 2, _provenance: {} });
  ctx.COUNTRIES = Array.from({ length: 40 }, (_, i) => mk('C' + i, i)).concat(Array.from({ length: 25 }, (_, i) => mk('US-' + i, 60 + i)));
  ctx.LIVE.psd = Object.fromEntries(ctx.COUNTRIES.slice(0, 40).map((x, i) => [x.iso, { wheat: { stocks_kt: i + 1, consumption_kt: 100, year: 2026 } }]));
  const hi = ctx.CtrSupply.peers(ctx.COUNTRIES[39]), row = (h, k) => h.split('<b>' + k)[1].split('</tr>')[0];
  /* 25 Dec 2026: two bars on one scale, this country (39) and the typical one (20): the longest fills the row. */
  assert(row(hi, 'Trouble paying').includes('The weakest of 40') && /is-me\" aria-hidden=\"true\"><i style=\"left:0\.0%;width:100\.0%/.test(row(hi, 'Trouble paying')) && /<span class=\"pr-b\" aria-hidden=\"true\"><i style=\"left:0\.0%;width:50\.0%/.test(row(hi, 'Trouble paying')));
  assert(row(hi, 'Grain in store').includes('The strongest of 40') && hi.indexOf('is stronger than most') < hi.indexOf('<b>Grain in store'));
  assert(hi.indexOf('Trouble paying') < hi.indexOf('<b>Grain in store') && !hi.includes('<b>Risk score'));   // weakest first; the score has its own section
  const st = ctx.CtrSupply.peers(ctx.COUNTRIES[64]);
  assert(st.includes('The weakest of 25') && st.includes('Typical state') && st.includes('Food insecure people'));
  assert(!/NaN|undefined/.test(hi + st)); ctx.COUNTRIES = old; delete ctx.LIVE.psd;
  const S = ctx.CtrScore, r = S.rank(5, [1, 2, 3, 5, 9]); assert.deepEqual([r.less, r.more, r.pos], [3, 1, 70]);
  assert.equal(S.fraction(0.79), '3 in 4'); assert.equal(S.fraction(0.59), '');
});
test('grain stocks follow the score: rows before PSD_MIN_YEAR are ignored, an EU member reads the EU figure', () => {
  ctx.LIVE.psd = { POL: { wheat: { stocks_kt: 90, consumption_kt: 100, year: 1998 } }, NOR: { wheat: { stocks_kt: 90, consumption_kt: 100, year: 1979 } }, EU27: { wheat: { stocks_kt: 10, consumption_kt: 100, year: 2026 } } };
  const p = ctx.CtrScore.stocks('POL'); assert(p.eu && p.ratio === 0.1 && p.year === 2026); assert.equal(ctx.CtrScore.stocks('NOR'), null);
});
test('US state score: food insecurity is the first part and the points add to the base', () => {
  const s = { ...c, iso: 'US-TT', _usMmgFI: 14, fdrs_displayed: 48, fdrs_displayed_base: 48, fdrs_nowcast_delta: 0, _fdrsRaw: ctx.CtrScore.parts(c).raw };
  const out = ctx.CtrScore.section(s); assert(ctx.CtrScore.parts(s).blend && /People who are food insecure.*14% of its people/.test(out));
  const pts = [...out.matchAll(/class="sb-p"><b>([\d.]+)<\/b>/g)].map(m => +m[1]); assert.equal(pts.length, 2); assert(Math.abs(pts[0] + pts[1] - 48) < 0.3);
});
test('place names lose source jargon everywhere: map labels, titles, rows', () => {
  assert.equal(ctx.CtrFlowMap.clean('Niassa (main MIRCA2000 groundnuts province)'), 'Niassa');
  assert.equal(ctx.CtrFlowMap.clean('Sofala (second MIRCA2000 sorghum province)'), 'Sofala');
  assert.equal(ctx.CtrFlowMap.clean('Omsk (further peas province)'), 'Omsk');
  assert.equal(ctx.CtrFlowMap.clean('Corn Belt (central Iowa)'), 'Corn Belt (central Iowa)');
  cropRegions = [wr('r1', { crop: 'sorghum', crop_label: 'sorghum', area: 'Sofala (second MIRCA2000 sorghum province)', lat: 20, lon: 30 })];
  ctx.fsLand = () => [{ type: 'Feature', properties: { ISO_A3: c.iso }, geometry: { type: 'Polygon', coordinates: [[[20,10],[20,30],[40,30],[40,10],[20,10]]] } }];
  const out = ctx.CtrFlowMap.snapshot(c, model); ctx.fsLand = () => [];
  assert(!/MIRCA|province\)/.test(out)); assert(out.includes('>Sorghum, Sofala</text>'));
  assert.equal(ctx.CtrReport.watchItems(c, model)[0].what.includes('MIRCA'), false);
});
test('snapshot labels stack in one column, never overlap, and stay inside the view box', () => {
  cropRegions = [0, 1, 2, 3].map(i => wr('g' + i, { crop: ['maize', 'sorghum', 'rice', 'wheat'][i], area: 'Place ' + i, lat: 20 + i * 0.01, lon: 30 + i * 0.01 })).concat(wr('g4', { crop: 'barley', crop_label: 'barley', area: 'Place 3', lat: 20.03, lon: 30.03 }));   // two crops in one place share a label
  ctx.fsLand = () => [{ type: 'Feature', properties: { ISO_A3: c.iso }, geometry: { type: 'Polygon', coordinates: [[[20,10],[20,30],[40,30],[40,10],[20,10]]] } }];
  const out = ctx.CtrFlowMap.snapshot(c, model); ctx.fsLand = () => [];
  const vb = /viewBox="(-?[\d.]+) 0 ([\d.]+) ([\d.]+)"/.exec(out).slice(1).map(Number);
  const ys = [...out.matchAll(/<text x="([\d.]+)" y="([\d.]+)">/g)].map(m => [+m[1], +m[2]]).sort((a, b) => a[1] - b[1]);
  assert.equal(ys.length, 4); assert(/ and barley, Place 3</.test(out) && out.includes('class="cf-loc"')); assert(new Set(ys.map(p => p[0])).size === 1);
  for (let i = 1; i < ys.length; i++) assert(ys[i][1] - ys[i - 1][1] >= 16.9);
  assert(ys.every(p => p[0] >= vb[0] && p[0] <= vb[0] + vb[1] && p[1] > 0 && p[1] < vb[2]));
});
test('own FoodShield alerts are not repeated as shocks; others stay', () => {
  cropRegions = [wr('r1')]; model.ewMine = [];
  model.dist = [{ title: 'Alert: maize in Manica and Sofala, Test country (planting)', source: 'FoodShield early warning (EC46, ERA5; rules in data/early_warning.json)', url: 'https://example.org/#ew-r1', kind: 'Alert', date: '2026-12-21' },
    { title: 'Alert: wheat in North', source: 'FoodShield crop signals', url: '', kind: 'Alert', date: '2026-12-21' },
    { title: 'Flood in the south', source: 'ReliefWeb', url: 'https://example.org/f', kind: 'Report', date: '2026-12-17' }];
  const shocks = ctx.CtrReport.watchItems(c, model).filter(x => x.kind === 'shock');
  assert.equal(shocks.length, 1); assert(shocks[0].what.includes('Flood in the south'));
  ctx.CtrReport.fill(c);
  assert(!nodes['ctr-now-stress'].innerHTML.includes('FoodShield early warning (EC46'));
});
test('P1: a USDA PSD row older than the shared cutoff (1991 sorghum) is never a row or a benchmark', () => {
  assert.equal(ctx.FoodShieldScore.PSD_MIN_YEAR, 2022);
  trade = { imp: { wheat: { t: 800000, year: 2024, partners: [{ iso: 'RUS', t: 800000 }] } }, exp: {} };
  ctx.LIVE.psd = { TST: { sorghum: { imports_kt: 500, exports_kt: 3, year: 1991 }, wheat: { imports_kt: 1000, year: 2024 } } };
  assert.equal(ctx.FSTrade.row(c, 'sorghum', 'import'), null);
  assert(!ctx.FSTrade.rows(c, 'import').some(r => r.key === 'sorghum'));
  trade.imp.sorghum = { t: 20000, year: 2024, partners: [{ iso: 'BRA', t: 20000 }] };
  const r = ctx.FSTrade.row(c, 'sorghum', 'import');
  assert.equal(r.bench, null); assert.equal(r.t, 20000); assert.notEqual(r.covBasis, 'psd');
});
test('P2: FSTrade.row uses a USDA total only for same-year imports or where FAOSTAT has nothing; else it rides along', () => {
  trade = { imp: { maize: { t: 7893843, year: 2024, partners: [{ iso: 'BRA', t: 3955000 }, { iso: 'RUS', t: 2922000 }] } },
    exp: { wheat: { t: 1417, year: 2024, partners: [{ iso: 'RUS', t: 1417 }] } } };
  ctx.LIVE.psd = { TST: { corn: { imports_kt: 12500, year: 2026 }, wheat: { exports_kt: 1700, year: 2024 }, rice: { imports_kt: 300, year: 2026 } } };
  const mz = ctx.FSTrade.row(c, 'maize', 'import');                        // cross-year import
  assert.equal(mz.t, 7893843); assert.equal(mz.useBench, false); assert.equal(mz.bench, 12500000); assert.equal(mz.benchYear, 2026);
  assert.notEqual(mz.covBasis, 'psd'); assert.equal(mz.repCov, null);
  const wx = ctx.FSTrade.row(c, 'wheat', 'export');                        // same year, but exports never take PSD
  assert.equal(wx.t, 1417); assert.equal(wx.useBench, false);
  const rc = ctx.FSTrade.row(c, 'rice', 'import');                         // no FAOSTAT row at all: the USDA total stands
  assert.equal(rc.useBench, true); assert.equal(rc.t, 300000); assert.equal(rc.year, 2026);
  ctx.LIVE.psd.TST.corn.year = 2024;                                       // same-year import: benchmark and coverage
  const m2 = ctx.FSTrade.row(c, 'maize', 'import');
  assert.equal(m2.useBench, true); assert.equal(m2.t, 12500000); assert.equal(m2.covBasis, 'psd');
  ctx.LIVE.psd.TST = { wheat: { exports_kt: 1700, year: 2026 } };
  trade = { imp: {}, exp: {} };
  assert.equal(ctx.FSTrade.row(c, 'wheat', 'export'), null);               // PSD-only export: nothing to draw
});
test('F2: a FAOSTAT total above its listed partners is reported (Other partners), never hatched as not traced', () => {
  const r = { key: 'wheat', label: 'Wheat', dir: 'import', t: 1000, rep: 1000, partners: [{ iso: 'RUS', name: 'Russia', kind: 'curated', t: 600 }],
    canState: true, useBench: false, unlisted: 0, untraced: 0, src: {} };
  const b = ctx.CtrFlowMap.bands(r);
  assert(!b.some(p => p.kind === 'untraced')); assert.equal(b.find(p => p.other).t, 400); assert.equal(b.find(p => p.other).kind, 'reported');
  const u = ctx.CtrFlowMap.bands(Object.assign({}, r, { useBench: true }));
  assert.equal(u.find(p => p.kind === 'untraced').t, 400);
});
test('F8: an exporter with no imports on record is named, not "Its"', () => {
  trade = { imp: {}, exp: { citrus: { t: 2000000, year: 2024, partners: [{ iso: 'RUS', t: 1500000 }] } } };
  ctx.LIVE.psd = {};
  const out = ctx.CtrFlowMap.diagram(c, model);
  assert(/Test country's largest export was citrus/.test(out) && !/Its largest export/.test(out), out.slice(0, 200));
});
test('supply: two chokepoints with different shares are both shown, equal shares are joined', () => {
  const real = ctx.CtrFlowMap.chokes, x = (name, share) => ({ canState: true, commodity: 'wheat', name, share, noalt: false });
  ctx.CtrFlowMap.chokes = () => [x('Panama Canal', 34), x('Strait of Malacca', 42), x('Lombok', 42.2)];
  const out = ctx.CtrSupply.spread(c, model);
  ctx.CtrFlowMap.chokes = real;
  assert.match(out, /42%<\/b> via the Strait of Malacca and Lombok/); assert.match(out, /34%<\/b> via the Panama Canal/);
});
/* 26 Dec 2026: every percentage a reader can add up does add up, from one source and one year. */
const pcts = out => { const n = [...out.matchAll(/<li><span>.*?<b>(\d+)%<\/b>/g)].map(m => +m[1]); return n.reduce((a, b) => a + b, 0); };
test('supply: the bar and the full list each add up to 100', () => {
  const t = [334, 176, 126, 116, 86, 56, 46, 60];
  trade.imp.wheat = { t: 1e6, year: 2024, partners: t.map((x, i) => ({ iso: i ? 'P' + i : 'RUS', t: x * 1000 })) };
  const out = ctx.CtrSupply.spread(c, model), bar = [...out.split('</ul>')[0].matchAll(/<b>(\d+)%<\/b>/g)].reduce((a, m) => a + +m[1], 0);
  assert.equal(pcts(out), 100); assert.equal(bar, 100); assert.match(out, /and 5 more/);
});
test('supply: a row keeps the FAOSTAT flows; an atlas exporter is named as missing, never drawn', () => {
  ctx.LIVE.psd = {};
  trade.imp.wheat = { t: 1e6, year: 2024, mix_incomplete: ['RUS'], partners: [{ iso: 'BRA', t: 1e6, basis: 'mirror' }] };
  const T = ctx.FSTrade.rows; ctx.FSTrade.rows = () => [{ key: 'wheat', label: 'Wheat', dir: 'import', year: 2023, t: 1e6, rep: 1e6, partners: [{ iso: 'BRA', t: 600000, kind: 'mirror', src: 'faostat_tm' }, { iso: 'RUS', t: 400000, kind: 'curated', src: 'curated' }] }];
  const r = ctx.CtrFlows.rows(c, 'import')[0]; ctx.FSTrade.rows = T;
  assert.deepEqual(r.partners.map(p => [p.iso, p.t]), [['BRA', 1e6]]); assert.equal(r.year, 2024); assert.equal(r.gap[0].name, 'Russia');
  const out = ctx.CtrSupply.spread(c, model); /* the total is a lower bound: said, no percentages, and the bar stops short */
  assert.match(out, /at least 1000 kt, 2024/); assert.match(out, /Counted from what exporters reported; Russia did not report\./); assert.match(out, /rest unknown/); assert.equal(pcts(out), 0);
});
test('newest source: the USDA season is the total, the bar keeps its own year, and shares are not computed across the two', () => {
  ctx.LIVE.psd = { TST: { wheat: { imports_kt: 1500, consumption_kt: 2000, year: 2026 }, rice: { imports_kt: 100, consumption_kt: 1000, year: 2026 }, corn: { imports_kt: 200, consumption_kt: 1000, year: 2026 } } };
  const out = ctx.CtrSupply.spread(c, model);
  assert.match(out, /1500 kt, 2026\/27<\/span><span>suppliers in 2024/); assert.match(out, /Russia <b>100%/); assert.match(out, /These flows add up to 800 kt in 2024 \(FAOSTAT\)/);
  assert.equal(ctx.CtrScore.buys(c).text, 'buys 45% of its wheat, maize and rice abroad in 2026/27 (USDA forecast)');
  ctx.LIVE.psd.TST.rice.year = 2024; assert.equal(ctx.CtrScore.buys(c), null);   /* one season or none */
});
test('route: a cited whole-country share is not used, and the text names the suppliers that load there', () => {
  const e = { iso: c.iso, commodity: 'wheat', share_of_imports_pct: 81, share_year: 2024, share_source: 'FAOSTAT exporters (RUS, UKR)' };
  ctx.LIVE.chokepoint_flows.chokepoints.turkish_straits = { no_alternative: true, exposed: [e] };
  ctx.LIVE.chokepoints = [{ id: 'turkish_straits', name: 'Turkish Straits', lat: 41, lng: 29 }];
  assert.match(ctx.CtrSupply.spread(c, model), /That is the wheat from Russia\. Route modelled from geography, shares from 2024 trade/);
  e.basis = 'food_role_cited'; assert.equal(ctx.CtrFlowMap.routes(c).length, 0);
});
console.log(passed + ' country report checks passed');
