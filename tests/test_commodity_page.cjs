// The Commodities tab on the real data files: levels, El Niño labels, export shares, buyers. Run: node tests/test_commodity_page.cjs
const fs = require('fs'), vm = require('vm'), assert = require('node:assert/strict');
const J = f => JSON.parse(fs.readFileSync('data/' + f + '.json', 'utf8'));
const file = J('crop_signals'); require('./levels.cjs').ready(file.data);
const cs = Object.assign(file.data, { _meta: file._meta }), tm = J('trade_matrix');
const html = fs.readFileSync('index.html', 'utf8');
const META = vm.runInNewContext(/const COMMODITY_META = (\[[\s\S]*?\n\]);/.exec(html)[1]);
const el = () => ({ style: {}, setAttribute() {}, appendChild() {}, textContent: '' });
const ctx = vm.createContext({ console, Date, COMMODITY_META: META, LIVE: { trade_matrix: tm.data || tm, pink_sheet: J('worldbank_pink_sheet').data }, matchMedia: () => ({}),
  _fetchDataOptional: n => Promise.resolve(J(n)), document: { getElementById: () => null, createElement: el, head: el(), addEventListener() {}, documentElement: { style: { setProperty() {} } } } });
ctx.window = ctx; ctx.loadTradeMatrix = () => Promise.resolve();
const names = {}; cs.regions.forEach(r => { names[r.iso] = r.country; });
ctx.CC_NAME = names;
for (const f of ['fs-rules', 'fs-crop-signal', 'fs-effect', 'cmd-page', 'cmd-chart', 'cmd-risk', 'cmd-detail']) vm.runInContext(fs.readFileSync('js/' + f + '.js', 'utf8'), ctx);
ctx.FSCrop.load = () => Promise.resolve(cs);
let passed = 0; const test = (n, fn) => { fn(); passed++; console.log('ok - ' + n); };
test('every monitored crop reaches a product page that lists it back, except the four without one', () => {
  const C = ctx.FSCrop, crops = [...new Set(cs.regions.map(r => r.crop))], bare = crops.filter(c => !C.commodityKey(c)).sort();
  assert.deepEqual(bare, ['chia', 'cotton', 'oats', 'rye']);
  for (const c of crops) if (!bare.includes(c)) assert(C.cropsOf(C.commodityKey(c)).includes(c), c);
});
test('a flagged field without a published share is unknown, not zero', () => {
  const U = ctx.FSEffect.unsized, of = ctx.FSCrop.region, w = { exports: { world_pct: 49 } };
  ctx.FSCrop.region = id => ({ a: { level: 'monitor', share_of_national: null }, b: { level: 'watch', share_of_national: null }, c: { level: 'alert', share_of_national: 12 } })[id];
  assert.equal(U({ crop: 'coconuts', effect: w, regions: ['a', 'b'] }), 'hi'); assert.equal(U({ crop: 'coconuts', effect: w, regions: ['b', 'c'] }), 'watch');
  assert.equal(U({ crop: 'coconuts', effect: w, regions: ['c'] }), ''); assert.equal(U({ crop: 'coconuts', effect: { exports: { world_pct: 0.2 } }, regions: ['a'] }), '');
  ctx.FSCrop.region = of;
});
const ORD = { alert: 0, warning: 1, monitor: 2, watch: 3 };
(async () => {
  Object.assign(ctx.FSCrop, { data: () => cs, region: id => cs.regions.find(r => r.id === id), country: i => cs.country_crops[i] || [], crop: k => { const regs = cs.regions.filter(r => r.crop === k); if (!regs.length) return null; const n = {}; regs.forEach(r => { n[r.level] = (n[r.level] || 0) + 1; }); return { key: k, level_counts: n }; } });
  await ctx.CmdPage.ensure();
  const K = ctx.CmdKit, D = ctx.CmdDetail, rows = K.all().map(m => K.row(m)), by = k => rows.find(r => r.m.dataKey === k);
  test('a country stands at its worst region, and keeps the national level beside it', () => {
    rows.filter(r => r.sup).forEach(r => r.sup.rows.forEach(x => {
      const worst = Math.min(ORD[x.national] ?? 9, ...x.regions.map(id => ORD[cs.regions.find(g => g.id === id).level] ?? 9));
      assert.equal(ORD[x.level] ?? 9, worst, x.iso + ' ' + x.crop);
    }));
  });
  test('an El Niño figure for all cereals is never shown as the crop\'s own', () => rows.filter(r => r.enso).forEach(r => assert(r.enso.regs.every(g => g.signals.enso.match !== 'cereals'), r.m.dataKey)));
  test('an El Niño figure says what it is and from which year', () => {
    const w = (text, basis = 'published') => K.ensoWhen({ text, basis });
    assert.equal(w('', 'modelled'), 'modelled average');
    assert.equal(w('Maize harvest halved in 2023-24.'), 'published, 2023-24');
    assert.match(w('USDA forecast for 2026/27 is lower.'), /^forecast, 2026\/27$/);
    assert.match(w('Output fell 7% on average in El Niño years 1950-99.'), /^published average/);
    assert.match(w('-13.7% per +1 °C of Niño 3.4.'), /per \+1/);
  });
  test('the levels in the header add up, and no country has more in flagged fields than it exports', () => rows.filter(r => r.mx).forEach(r => {
    const X = D.exporters(r), A = D.atRisk(r, X);
    assert.equal(A.show.alert + A.show.warning + A.show.monitor, A.total, r.m.dataKey);   // Early sign is told beside the total, never in it
    assert(A.sum <= 100.5, r.m.dataKey + ' ' + A.sum);
    X.forEach(o => assert(o.flagged <= o.share + 0.6, r.m.dataKey + ' ' + o.iso + ' ' + o.flagged + ' of ' + o.share));
  }));
  test('a buyer never gets more than all of its imports from flagged countries', () => rows.filter(r => r.mx).forEach(r => D.buyers(r).forEach(b => assert(b.share <= 101, r.m.dataKey + ' ' + b.iso + ' ' + b.share))));
  test('previous and next walk the whole list once', () => {
    const seen = new Set(); let k = rows.find(r => !K.neighbours(r.m.dataKey).prev).m.dataKey;
    while (k && !seen.has(k)) { seen.add(k); const n = K.neighbours(k).next; k = n && n.dataKey; }
    assert.equal(seen.size, rows.length);
  });
  test('a reading opens with the clause the cause line is built on, and leaves out what the monitor set aside', () => {
    const say = (reason, side, when = 'now') => D.reading({ reason, driver: { side, when } });
    const mex = say('Very wet planting: 256 mm of rain in the 30 days to 15 Jun 2026 against a normal 101 mm, and the plants are still below normal; 26 days of 35 C or more during flowering to pod filling (14 is usual), and the crop cannot make that up later; El Niño published effect -7% (not scored at this stage); soybeans harvest Sep-Dec 2026', 'hot', 'earlier');
    assert.match(mex, /^26 days of 35 C/); assert.match(mex, /256 mm.*still counts because the plants are below normal/); assert.doesNotMatch(mex, /El Niño|harvest Sep/);
    assert.match(say('Too wet during planting: 405 mm in 30 days against 166 mm normal (SPI +2.1); flood water seen by satellite near the crop area, 23 Dec 2026', 'flood'), /^Flood water.*405 mm in 30 days, 166 mm is normal\.$/);
    assert.match(say('Too wet during planting: 562 mm in 30 days against 190 mm normal (SPI +3.0); rests on one signal (rain)', 'wet'), /562 mm.*No other signal confirms it\.$/);
    assert.match(say('Root-zone soil 29% drier than normal (week to 18 Dec 2026); very dry planting: 147 mm of rain in the 30 days to 15 Nov 2026 against a normal 215 mm', 'dry', 'earlier'), /^Very dry planting.*Root-zone soil 29% drier/);
    cs.regions.filter(g => g.level in ORD).forEach(g => assert(D.reading(g).length > 12, g.id));
  });
  test('the main level carries the most exports; a level nobody ships from never leads', () => {
    assert.equal(K.mainLevel({ alert: 0, warning: 0.4, monitor: 0, watch: 23 }, 'warning'), 'watch');
    assert.equal(K.mainLevel({ alert: 0, warning: 0, monitor: 0, watch: 0 }, 'alert'), 'alert');
  });
  test('every price is per MT, and a price quoted per kg is multiplied by 1,000', () => {
    const P = J('worldbank_pink_sheet').data.series;
    rows.forEach(r => r.live.forEach(p => { const s = P[p.key]; assert.equal(p.unit, '/MT'); assert(Math.abs(p.value - s.latest_value * (/kg/.test(s.unit || '') ? 1000 : 1)) < 1e-6 * p.value, p.key); assert(Math.abs(p.H[p.H.length - 1].value / p.value - 1) < 0.01, p.key); }));
  });
  test('a production list built from country rows is dated by those rows', () => {
    ctx._beefData = () => J('commodity_flows').commodities;
    const P = D.production({ dataKey: 'sugar' });
    assert.match(P.year, /2024\/25/); assert.match(P.note, /2024\/25/);
  });
  test('a water shortfall keeps its figure when none is usual, and a shortfall of 0 is not printed', () => {
    const say = reason => D.reading({ reason, driver: { side: 'dry', when: 'earlier' } });
    const dry = say('allAfrica reported on 10 Dec 2026: "Deliveries fell 48%." Our own reading agrees: Jul-Nov 2026: rain and soil water fell 71 mm short of the 575 mm the cocoa needs; none is usual. No year in 1991-2020 was as dry in these months. The harvest of Mar-Jun 2027 is the one that can suffer. From space the plants do not look weaker than usual. Not a warning: past harvests hold only 20 such dry spells, too few to show how often a poor crop follows.');
    assert.equal(dry, 'Jul-Nov 2026: 71 mm short of the 575 mm the crop needs; usually none. No year in 1991-2020 was as dry in these months.');
    assert.match(say('Jan-Mar 2026: rain and soil water fell 40 mm short of the 300 mm the palm needs; 6 mm short is usual. Only 2 of 30 years in 1991-2020 were as dry or drier in these months.'), /40 mm short of the 300 mm.*usually 6 mm short.*Only 2 of 30/);
    assert.doesNotMatch(say('No unusual water shortage. May-Sep 2026: rain and soil water fell 0 mm short of the 609 mm the cocoa needs; none is usual.'), /0 mm|none is usual/i);
    cs.regions.filter(g => g.level in ORD).forEach(g => assert.doesNotMatch(D.reading(g), /^None is usual|fell 0 mm|Not a warning/, g.id));
  });
  test('a news report that raised a level is named with its figure and the harvest it hits', () => {
    const url = 'https://example.org/a', rep = { iso: 'CIV', crops: ['cocoa'], source: 'allAfrica', url, date: '2026-12-10', title: 'Deliveries plunge', text: 'Cocoa deliveries to ports fell 48% in November 2026 as drought cut output.' };
    const reg = (id, months, witness) => ({ id, iso: 'CIV', level: 'warning', months_of_effect: months, witness });
    const sup = { crops: ['cocoa'], regs: [reg('a', 'Mar-Jun 2027', { url }), reg('b', 'Feb-May 2027'), reg('c', 'Jul 2027-Feb 2028')] };
    K.S.reports = [rep, { ...rep, url: 'https://example.org/unnamed' }];
    assert.deepEqual(D.reported({ sup }).map(x => x.url), [url]);   // only the report a flagged region names as its witness
    assert.equal(D.claim(rep), 'Cocoa deliveries to ports fell 48% in November 2026');
    assert.equal(D.claim({ title: 'No figure here', text: 'Rain was poor.' }), 'No figure here');
    assert.equal(D.hit(sup.regs.slice(0, 2)), 'Feb-Jun 2027');
    assert.equal(D.hit(sup.regs), 'Feb 2027-Feb 2028');
    assert.equal(D.hit([reg('d', null)]), '');
    K.S.reports = [];
  });
  test('a measure with a start date ahead is announced, not in force', () => {
    const R = ctx.FSRules, now = Date.parse('2026-12-26T00:00:00Z'), x = { source_url: 'https://example.org', commodity: 'wheat', effective_date: '2027-01-08', ends_date: '2027-07-08' };
    assert(R.startsLater(x, now)); assert(!R.restrictionInForce(x, now));
    assert(R.restrictionInForce({ ...x, effective_date: '2026-07-08' }, now));
  });
  test('the overview and the commodity page print the same flagged shares', () => {
    const R = K.risk(rows);
    assert(R.length > 10);
    R.filter(x => x.r.mx).forEach(x => {
      const A = D.atRisk(x.r, D.exporters(x.r));
      assert(Math.abs(A.sum - x.sum) < 1e-6 && Math.abs(A.by.watch - x.watch) < 1e-6, x.r.m.dataKey + ' page ' + A.sum + '/' + A.by.watch + ' overview ' + x.sum + '/' + x.watch);
    });
  });
  console.log(passed + ' passed');
})().catch(e => { console.error(e); process.exit(1); });
