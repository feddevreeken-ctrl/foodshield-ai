// Supply gap calculation on the real data files. Run: node tests/test_supply_gap.cjs
const fs = require('fs'), vm = require('vm'), assert = require('node:assert/strict');
const read = f => JSON.parse(fs.readFileSync('data/' + f + '.json', 'utf8')).data;
const signals = read('crop_signals'), matrix = read('trade_matrix'), psd = read('usda_psd');
const ctx = vm.createContext({ console });
ctx.window = ctx;
vm.runInContext(fs.readFileSync('js/fs-gap.js', 'utf8'), ctx);
const country = iso => signals.country_crops[iso] || [];
const run = (iso, crop, pct, mode = 'x', extra = {}) => ctx.FSGap.model({ iso, crop, pct, mode }, { matrix, psd, country, ...extra });
const sum = a => a.reduce((s, x) => s + x.missing, 0);
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok - ' + name); }
test('Brazil soybeans: pro rata buyers never exceed the loss', () => {
  const m = run('BRA', 'soybeans', 7);
  assert.ok(Math.abs(m.loss - m.output * 0.07) < 1e-6);
  assert.equal(m.gap, m.loss);
  assert.equal(m.importers.length, 8);
  assert.equal(m.importers[0].iso, 'CHN');
  assert.ok(sum(m.importers) <= m.loss);
  assert.ok(Math.abs(m.importers[0].missing - m.gap * m.importers[0].bought / m.base) < 1e-6);
  assert.ok(m.season && m.base === m.row.effect.exports.matrix_t, 'a buyer\'s part is taken from one table and one year');
  assert.ok(m.importers[0].days > 0 && m.importers[0].year >= 2022);
  assert.ok(m.suppliers.every(s => s.iso !== 'BRA') && m.suppliers.length <= 8);
});
test('shared mode: exports fall by the same percentage, home use takes the rest', () => {
  const m = run('BRA', 'soybeans', 7, 's');
  assert.ok(Math.abs(m.gap - m.exports * 0.07) < 1e-6);
  assert.ok(Math.abs(m.gap + m.home - m.loss) < 1e-6);
});
test('palm oil and sugar use export tonnes, never fruit or cane', () => {
  for (const [iso, crop] of [['IDN', 'palm_oil'], ['BRA', 'sugarcane']]) {
    const m = run(iso, crop, 10);
    assert.equal(m.converted, true);
    assert.equal(m.loss, null);
    assert.ok(Math.abs(m.gap - m.exports * 0.1) < 1e-6);
    assert.ok(sum(m.importers) <= m.gap);
  }
});
test('loss above exports is capped at exports', () => {
  const m = run('USA', 'maize', 60);
  assert.ok(m.loss > m.exports);
  assert.equal(m.gap, m.exports);
  assert.equal(m.usedUp, true);
  assert.ok(Math.abs(m.home - (m.loss - m.exports)) < 1e-6);
});
test('Warning and Alert exporters are listed last', () => {
  const m = run('BRA', 'soybeans', 7, 'x', { country: () => [] , row: country('BRA').find(x => x.crop === 'soybeans') });
  const first = m.suppliers[0].iso;
  const w = run('BRA', 'soybeans', 7, 'x', { row: m.row, country: iso => iso === first ? [{ crop: 'soybeans', level: 'warning' }] : [] });
  assert.equal(w.suppliers[w.suppliers.length - 1].iso, first);
});
test('missing data gives no number', () => {
  const row = country('BRA').find(x => x.crop === 'soybeans');
  const noOut = run('BRA', 'soybeans', 7, 'x', { row: { ...row, effect: { ...row.effect, output: null } } });
  assert.equal(noOut.loss, null); assert.equal(noOut.gap, null);
  assert.ok(noOut.importers.every(x => x.missing === null && x.share === null));
  assert.ok(noOut.suppliers.every(s => s.extra === null));
  const noExp = run('BRA', 'soybeans', 7, 'x', { row: { ...row, effect: { ...row.effect, exports: null } } });
  assert.equal(noExp.gap, null); assert.equal(noExp.importers.length, 0);
  assert.ok(run('BRA', 'soybeans', 7, 'x', { psd: { x: {} } }).importers.every(x => x.days === null));
  assert.equal(run('ZZZ', 'soybeans', 7).gap, null);
});
console.log(passed + ' passed');
