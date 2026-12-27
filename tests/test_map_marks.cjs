/* Marks on Map > Satellite (js/fs-sat-dots.js): every flagged region is drawn, Alerts never cover each other, and a mark's
   tooltip names its neighbours, most serious first. Run: node tests/test_map_marks.cjs */
const fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fs-sat-dots.js'), 'utf8');
const from = src.indexOf("  var LVS = ["), to = src.indexOf('  function iconFor(p, o) {');
assert(from > 0 && to > from, 'fan not found');
const { fan, settle, STEP, beside, GAP, BESIDE, MARK } = new Function(src.slice(from, to) + 'return { fan, settle, STEP, beside, GAP, BESIDE, MARK };')();
assert(MARK.alert > MARK.warning && MARK.warning > MARK.watch, 'size follows the level');
/* The three Alerts on the Algeria-Tunisia border, a few px apart at world zoom. */
const near = [{ x: 100, y: 100 }, { x: 103, y: 102 }, { x: 106, y: 99 }, { x: 300, y: 80 }], off = fan(near);
assert.deepStrictEqual(off[0], [0, 0]); assert.deepStrictEqual(off[3], [0, 0], 'an Alert with room stays on its place');
const at = near.map((p, i) => [p.x + off[i][0], p.y + off[i][1]]);
at.forEach((a, i) => at.slice(i + 1).forEach(b => assert(Math.hypot(a[0] - b[0], a[1] - b[1]) >= GAP - 1, 'two Alerts cover each other')));
off.forEach(o => assert(Math.hypot(o[0], o[1]) <= 3 * GAP * 1.2, 'an Alert is moved too far'));
/* World zoom: a crowded belt of three countries. No mark covers another, two countries keep a visible gap, no mark strays. */
const belt = []; ['AAA', 'BBB', 'CCC'].forEach((iso, c) => { for (let i = 0; i < 6; i++) belt.push({ x: 50 + c * 16 + (i % 3) * 5, y: 50 + (i > 2 ? 5 : 0), lv: i ? (i % 2 ? 'warning' : 'watch') : 'alert', iso }); });
const st = settle(belt), pos = belt.map((p, i) => ({ x: p.x + st[i][0], y: p.y + st[i][1], r: MARK[p.lv] / 2, iso: p.iso }));
pos.forEach((p, i) => pos.slice(i + 1).forEach(q => assert(Math.hypot(p.x - q.x, p.y - q.y) >= p.r + q.r - 1.5, 'two marks cover each other')));
st.forEach(o => assert(Math.hypot(o[0], o[1]) <= STEP + 1, 'a mark strays from its place'));
assert.deepStrictEqual(settle([{ x: 9, y: 9, lv: 'watch', iso: 'AAA' }, { x: 60, y: 9, lv: 'watch', iso: 'BBB' }]), [[0, 0], [0, 0]], 'a mark with room stays on its place');
const a = { x: 0, y: 0, lv: 'watch', rank: 1 }, b = { x: 3, y: 0, lv: 'watch', rank: 2 }, c = { x: 0, y: 4, lv: 'alert', rank: 9 }, d = { x: BESIDE + 1, y: 0, lv: 'alert', rank: 0 };
assert.deepStrictEqual(beside(a, [a, b, c, d]), [c, b]);
/* No region is dropped before drawing: only the side panel's filter may take one out. */
assert(!/hid\[/.test(src), 'draw() leaves regions out again');
/* A layer marks only crops in the field: not before sowing, not in winter rest, not after harvest. */
const lf = src.indexOf('  var LIVE_NOT ='), live = new Function(src.slice(lf, src.indexOf('  var rest =', lf)) + 'return live;')();
assert(live({ stage: 'growing', level: 'none' })); assert(live({ stage: 'harvest', level: 'watch' }));
[{ stage: 'off season', level: 'none' }, { stage: 'growing', dormant: true, level: 'none' }, { stage: 'harvest', level: 'none', state: 'season_result' }, { stage: 'growing', level: 'winter_rest' }, null].forEach(c => assert(!live(c)));
/* The fire mark counts the seven whole days its test used, never the part-filled newest file. */
assert(!/count_7d/.test(src.slice(src.indexOf('  function bFires('), src.indexOf('  function bFlood('))));
/* "Harvested under stress" starts switched off (owner, 27 Dec 2026) and comes back when the reader switches it on. */
const kf = src.indexOf('DEF = {'), off0 = new Function('OFF', 'X', 'var ' + src.slice(kf, src.indexOf('};', src.indexOf('isOff = function', kf)) + 2) + 'return isOff;');
assert.strictEqual(off0({}, { layer: 'crop' })('past'), true); assert.strictEqual(off0({ 'crop:past': 0 }, { layer: 'crop' })('past'), false); assert.strictEqual(off0({}, { layer: 'crop' })('alert'), false);
console.log('ok map marks');
