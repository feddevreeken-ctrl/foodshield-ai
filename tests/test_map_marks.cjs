/* Marks on Map > Satellite (js/fs-sat-dots.js): every flagged region is drawn, Alerts never cover each other, and a mark's
   tooltip names its neighbours, most serious first. Run: node tests/test_map_marks.cjs */
const fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fs-sat-dots.js'), 'utf8');
const from = src.indexOf("  var LVS = ["), to = src.indexOf('  function iconFor(p, o) {');
assert(from > 0 && to > from, 'fan not found');
const { fan, beside, GAP, BESIDE, MARK } = new Function(src.slice(from, to) + 'return { fan, beside, GAP, BESIDE, MARK };')();
assert(MARK.alert > MARK.warning && MARK.warning > MARK.watch, 'size follows the level');
/* The three Alerts on the Algeria-Tunisia border, a few px apart at world zoom. */
const near = [{ x: 100, y: 100 }, { x: 103, y: 102 }, { x: 106, y: 99 }, { x: 300, y: 80 }], off = fan(near);
assert.deepStrictEqual(off[0], [0, 0]); assert.deepStrictEqual(off[3], [0, 0], 'an Alert with room stays on its place');
const at = near.map((p, i) => [p.x + off[i][0], p.y + off[i][1]]);
at.forEach((a, i) => at.slice(i + 1).forEach(b => assert(Math.hypot(a[0] - b[0], a[1] - b[1]) >= GAP - 1, 'two Alerts cover each other')));
off.forEach(o => assert(Math.hypot(o[0], o[1]) <= 3 * GAP * 1.2, 'an Alert is moved too far'));
const a = { x: 0, y: 0, lv: 'watch', rank: 1 }, b = { x: 3, y: 0, lv: 'watch', rank: 2 }, c = { x: 0, y: 4, lv: 'alert', rank: 9 }, d = { x: BESIDE + 1, y: 0, lv: 'alert', rank: 0 };
assert.deepStrictEqual(beside(a, [a, b, c, d]), [c, b]);
/* No region is dropped before drawing: only the side panel's filter may take one out. */
assert(!/hid\[/.test(src), 'draw() leaves regions out again');
console.log('ok map marks');
