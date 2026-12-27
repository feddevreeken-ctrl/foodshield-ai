// The shared effect rows, the exposure table and the gap presets on the real crop file. Run: node tests/test_crop_effect_views.cjs
const fs = require('fs'), vm = require('vm'), assert = require('node:assert/strict'), L = require('./levels.cjs');
const file = JSON.parse(fs.readFileSync('data/crop_signals.json', 'utf8')), d = Object.assign(L.ready(file.data), { _meta: file._meta });
let old = false;
const el = () => ({ style: {}, setAttribute() {}, appendChild() {}, textContent: '' });
const ctx = vm.createContext({ console, document: { getElementById: () => null, createElement: el, head: el(), addEventListener() {}, documentElement: { style: { setProperty() {} } } } });
ctx.window = ctx;
ctx.FSCrop = { data: () => d, stale: () => old, word: L.WORD, region: id => d.regions.find(r => r.id === id), country: i => d.country_crops[i] || [] };
for (const f of ['fs-effect', 'fs-exposed']) vm.runInContext(fs.readFileSync('js/' + f + '.js', 'utf8'), ctx);
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok - ' + name); };
const row = f => ctx.FSEffect.all().find(f), html = x => ctx.FSEffect.list([x], {});
test('one pulse crop never claims the exports of all pulses as its own', () => {
  const x = row(r => r.crop === 'beans' && r.effect.exports && r.effect.exports.t >= 10000);
  assert.equal(ctx.FSEffect.stake(x), 0);
  assert.match(html(x), /of world pulse exports[^<]*all pulses together/);
  /* Under 10,000 MT a year: no buyer shares and no big share figure (Egypt's 1,400 MT of wheat). */
  const few = row(r => r.effect.exports && r.effect.exports.t < 10000 && r.effect.exports.top.length), out = html(few);
  assert(out.includes('It sells almost none abroad (') && !out.includes('fe-buy') && !/% of its imports/.test(out));
});
test('sunflower is sold as oil', () => assert.match(html(row(r => r.crop === 'sunflower' && r.effect.exports)), /of world sunflower oil exports/));
test('an unknown share is not "under 1%"', () => {
  const x = structuredClone(row(r => r.crop === 'wheat' && r.effect.exports && r.effect.exports.t >= 10000)); x.effect.exports.world_pct = null;
  assert.match(html(x), /Share not on file/); assert.doesNotMatch(html(x), /Under 1%/);
});
test('late rain gives no loss figure', () => {
  const x = structuredClone(row(r => r.effect.harvest && r.effect.harvest.linked)); x.effect.harvest.fits = 'no';
  assert.match(html(x), /no loss is estimated/);
});
test('an old or partial file says so, a fresh one does not', () => {
  assert.equal(ctx.FSEffect.stale(), ''); old = true;
  const keep = d._meta; d._meta = { ...keep, input_problems: { 'ipc.json': 'stale' } };
  assert.match(ctx.FSEffect.stale(), /inputs are missing in this run: ipc/);
  assert.match(ctx.FSExposed.html(d.exposed, d), /Hunger counts did not load/);
  d._meta = keep; old = false;
});
test('links to the gap tool open the right harvest in a new tab too', () => assert.match(ctx.FSExposed.html(d.exposed, d), /href="\/\?tab=gap#gap=[A-Z]{3}-[a-z_]+"/));
test('the export share split by region level adds up to the country share', () => {
  for (const x of ctx.FSEffect.all()) { const b = ctx.FSEffect.stakeBy(x); assert(Math.abs(b.alert + b.warning + b.monitor + b.watch - ctx.FSEffect.stakeAll(x)) < 1e-6, x.iso + ' ' + x.crop); }
});
test('exports at stake count Raised risk and higher only, and page and file agree', () => {
  for (const x of ctx.FSEffect.all()) { const b = ctx.FSEffect.stakeBy(x), s = ctx.FSEffect.stake(x); assert(Math.abs(b.alert + b.warning + b.monitor - s) <= 0.6, `${x.iso} ${x.crop} ${b.alert + b.warning + b.monitor} ${s}`); }
});
test('every column of the effect table has text', () => {
  for (const x of ctx.FSEffect.all().slice(0, 200)) assert.doesNotMatch(html(x), /\b(null|undefined|NaN)\b/, x.iso + ' ' + x.crop);
});
test('no old record is shown, and a Raised risk says it is not confirmed', () => {
  const x = ctx.FSEffect.all()[0], say = (crop, families, level = 'warning') => ctx.FSEffect.means(x, { flagged: true, region: { crop, level, score: { families } } });
  assert(!d.track_record);   // replaced by data.ladder_record on 2026-12-26, told once on Early warning
  assert.doesNotMatch(say('wheat', ['rain', 'veg']), /How often right/);
  assert.match(say('wheat', ['rain'], 'monitor'), /under stress. Read it as an early sign, not a prediction/);
});
test('a country dry in one region and wet in another names both', () => {
  const keep = ctx.FSCrop.region, R = { a: { level: 'warning', place: 'North', share_of_national: 0.4, driver: { side: 'dry' } }, b: { level: 'watch', place: 'South', share_of_national: 0.3, driver: { side: 'flood' } }, c: { level: 'none', place: 'East', share_of_national: 0.3, driver: { side: 'wet' } } };
  ctx.FSCrop.region = id => R[id];
  assert.equal(ctx.FSEffect.cause({ regions: ['a', 'b', 'c'], cause: 'x' }), 'Too dry in North; too wet in South.');
  assert.equal(ctx.FSEffect.cause({ regions: ['a', 'c'], cause: 'The published cause.' }), 'The published cause.');
  ctx.FSCrop.region = keep;
});
(async () => {
  /* The page rewords stages and soil readings on load; it never changes a level or drops a region. */
  const c2 = vm.createContext({ console, document: { getElementById: () => null, createElement: el, head: el(), addEventListener() {}, documentElement: { style: { setProperty() {} } } },
    fetch: async () => ({ ok: true, json: async () => JSON.parse(fs.readFileSync('data/crop_signals.json', 'utf8')) }) });
  c2.window = c2; vm.runInContext(fs.readFileSync('js/fs-crop-signal.js', 'utf8'), c2);
  const got = await c2.FSCrop.load(), raw = JSON.parse(fs.readFileSync('data/crop_signals.json', 'utf8')).data;
  assert.deepEqual(got.regions.map(r => r.id + (r.state || r.level)), raw.regions.map(r => r.id + r.level));   // a season state is kept beside the row, its level reads "none"
  assert(got.regions.every(r => r.level in L.RANK)); assert(Object.values(got.country_crops).flat().every(r => r.level in L.RANK));
  assert(!got.regions.some(r => /sugar_?beet|potato|cassava/.test(r.crop) && /\bflowering\b/.test(r.reason || '')), 'a root crop is judged "at flowering"');
  assert(!got.regions.some(r => /m3\/m3 at 0-100 cm/.test(r.reason || '') && /[Rr]oot-zone soil (dry|wet) \([\d.]+ m3/.test(r.reason) && !/normal/.test(r.reason)));
  passed++; console.log('ok - wording on load keeps every region and level'); console.log(passed + ' passed');
})().catch(e => { console.error(e); process.exit(1); });
