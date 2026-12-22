// Trade part of the score: no jump at zero net trade, and no invented number where nothing is known.
const assert = require('node:assert/strict');
const S = require('../js/fdrs.js');
const none = { imports: [], exports: [] };
const dep = (imp, exp, cons) => S.commodityTradeDependency({ iso: 'XXA', c: [] }, 'Wheat',
  { psd: { XXA: { wheat: { year: S.PSD_MIN_YEAR, imports_kt: imp, exports_kt: exp, consumption_kt: cons } } } }, none);
assert.ok(Math.abs(dep(1001, 1000, 2000) - dep(1000, 1001, 2000)) <= 1, 'one tonne across zero net trade must not move the figure');
assert.equal(dep(1000, 0, 1000), 100);
assert.equal(dep(0, 500, 1000), 0);
assert.equal(dep(1000, 1000, 3000), 25);
const bare = { iso: 'XXA', c: [] };
assert.equal(S.commodityTradeDependency(bare, 'Wheat', {}, none), null, 'nothing known is null, not 95');
assert.equal(S.supplyChainExposure(bare, {}, none), null);
assert.equal(S.commodityTradeDependency(bare, 'Wheat', {}, { imports: ['Wheat'], exports: [] }), 95);
const d = S.decomposition([50, 50, 50, 50, 50, 50, null, 50, 50], null);
assert.equal(d.contributions[6], null); assert.equal(Math.round(d.base), 50);
console.log('ok trade dependency');
