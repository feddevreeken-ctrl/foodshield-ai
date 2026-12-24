// The shared effect rows, the exposure table and the gap presets on the real crop file. Run: node tests/test_crop_effect_views.cjs
const fs = require('fs'), vm = require('vm'), assert = require('node:assert/strict');
const file = JSON.parse(fs.readFileSync('data/crop_signals.json', 'utf8')), d = Object.assign(file.data, { _meta: file._meta });
let old = false;
const el = () => ({ style: {}, setAttribute() {}, appendChild() {}, textContent: '' });
const ctx = vm.createContext({ console, document: { getElementById: () => null, createElement: el, head: el(), addEventListener() {}, documentElement: { style: { setProperty() {} } } } });
ctx.window = ctx;
ctx.FSCrop = { data: () => d, stale: () => old, word: { alert: 'Alert', warning: 'Warning', watch: 'Watch' }, region: id => d.regions.find(r => r.id === id), country: i => d.country_crops[i] || [] };
for (const f of ['fs-effect', 'fs-exposed']) vm.runInContext(fs.readFileSync('js/' + f + '.js', 'utf8'), ctx);
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok - ' + name); };
const row = f => ctx.FSEffect.all().find(f), html = x => ctx.FSEffect.list([x], {});
test('one pulse crop never claims the exports of all pulses as its own', () => {
  const x = row(r => r.crop === 'beans' && r.effect.exports);
  assert.equal(ctx.FSEffect.stake(x), 0);
  assert.match(html(x), /of world pulse exports[^<]*all pulses together/);
});
test('sunflower is sold as oil', () => assert.match(html(row(r => r.crop === 'sunflower' && r.effect.exports)), /of world sunflower oil exports/));
test('an unknown share is not "under 1%"', () => {
  const x = structuredClone(row(r => r.crop === 'wheat' && r.effect.exports)); x.effect.exports.world_pct = null;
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
console.log(passed + ' passed');
