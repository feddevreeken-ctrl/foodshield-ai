// US crop block on the country page: every state renders from the real files, and each rating names the crop it belongs to.
const fs = require('fs'), assert = require('node:assert/strict');
global.window = {};
require('../js/ctr-us.js');
const read = f => JSON.parse(fs.readFileSync('data/' + f + '.json')).data;
const D = read('us_drought'), C = read('us_crop_condition'), P = read('us_crop_production');
window.CtrUS._set(D, C, P);
for (const [iso, name] of [['USA', 'United States'], ...Object.entries(D.states).map(([k, s]) => ['US-' + k, s.name])]) {
  const h = window.CtrUS.html({ iso, name });
  assert.ok(h && !/NaN|undefined|null/.test(h), iso);
}
assert.equal(window.CtrUS.html({ iso: 'FRA', name: 'France' }), '');
// an autumn winter wheat rating is next year's crop, never the harvest in the same row
const crop = { latest: { year: 2026, area_1000_ha: 1, yield_mt_per_ha: 1, production_1000_mt: 1 } };
const cond = d => ({ areas: { KS: { crops: { winter_wheat: { condition: { week_ending: d, good_excellent: 50 } } } } } });
const cell = d => { window.CtrUS._set(null, cond(d), { released: '2026-12-10', areas: { KS: { crops: { winter_wheat: crop } } } }); return window.CtrUS.html({ iso: 'US-KS', name: 'Kansas' }); };
assert.match(cell('2026-11-29'), /50%<small>2027 crop, 29 Nov/);
assert.match(cell('2026-06-14'), /50%<small>14 Jun/);
assert.match(cell('2027-05-09'), /50%<small>2027 crop, 9 May/);
console.log('US crop block checks passed');
