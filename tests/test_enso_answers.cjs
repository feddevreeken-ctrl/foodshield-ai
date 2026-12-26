/* The three open figures of Shipping, Prices and People (js/enso-answers.js), checked against the feeds they read. */
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
globalThis.window = globalThis;
require('../js/enso-answers.js');
const A = globalThis.EnsoAnswers, J = f => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', f))).data;
const head = t => '<h3>' + t + '</h3>';

/* 2026-12-26: the figure used to say "only $5.73 of the rise is specific to the Gulf route". The Gulf voyage is longer, so an equal
   market rise is always more dollars there; read in percent the canal-free route rose more. */
test('freight: a canal charge is only suggested when the Gulf route rose faster, in percent, than the route that avoids it', () => {
  const s = J('enso_freight.json').series, f = A.freight(s), g = s.ocean_gulf_japan, p = s.ocean_pnw_japan;
  assert(Math.abs(f.own - ((g.latest.value - g.year_ago.value) - (p.latest.value - p.year_ago.value))) < 1e-9);
  assert(A.freightFigure(s, head).includes('$' + g.latest.value.toFixed(2) + ' per MT'));
  assert.equal(A.freight({}), null); assert.equal(A.freightFigure(null, head), '');
  const flat = JSON.parse(JSON.stringify(s)); flat.ocean_pnw_japan.latest.value = flat.ocean_pnw_japan.year_ago.value - 2;
  assert(A.freightFigure(flat, head).includes('part of the Gulf rise may be the canal'));
  const even = JSON.parse(JSON.stringify(s)); even.ocean_pnw_japan.latest.value = even.ocean_pnw_japan.year_ago.value * (g.latest.value / g.year_ago.value + 0.05);
  const h = A.freightFigure(even, head); assert(h.includes('cannot show what part is the canal')); assert(!h.includes('may be the canal'));
});
test('price paths: same stage and peak are read from the same market’s own series', () => {
  const D = J('enso_price_analogs.json'), P = A.paths(D);
  assert.equal(P.rows.length, D.countries.length);
  P.rows.forEach(r => {
    const e = D.countries.find(c => c.iso === r.iso).events, last = e['2026-27'].at(-1);
    assert.equal(r.now, last[1] - 100);
    if (r.a) { assert.equal(r.a.peak, Math.max(...e['2015-16'].map(q => q[1])) - 100); const q = e['2015-16'].find(x => x[0] === last[0]); assert.equal(r.a.same, q ? q[1] - 100 : null); }
  });
  assert.equal(A.pathFigure(null, head), '');
  assert.equal((A.pathFigure(D, head).match(/<tbody>.*<\/tbody>/s)[0].match(/<tr>/g) || []).length, D.countries.length);
});
test('need: ended analyses are never ranked with running ones, and nothing is summed', () => {
  const rows = [{ name: 'A', n: 9e6, pct: 20, period: 'x', ended: true }, { name: 'B', n: 1e6, pct: 10, period: 'y', ended: false }, { name: 'C', n: 5e6, pct: 30, period: 'z', ended: false }], N = A.need(rows);
  assert.deepEqual(N.live.map(r => r.name), ['C', 'B']); assert.deepEqual(N.ended.map(r => r.name), ['A']);
  const h = A.needFigure(rows, null, head); assert(h.indexOf('>C<') < h.indexOf('>B<')); assert(!h.includes('15.0 million'));
  assert.equal(A.needFigure([], null, head), '');
});
