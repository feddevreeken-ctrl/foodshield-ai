/* Count pills on Map > Satellite (js/fs-sat-dots.js groupMarks): nothing counted twice or lost, Alerts never share a pill
   with another level, and no two shapes of one kind overlap. Run: node tests/test_map_count_pills.cjs */
const fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fs-sat-dots.js'), 'utf8');
const from = src.indexOf("  var LVS = ["), to = src.indexOf('  function iconFor(p) {');
assert(from > 0 && to > from, 'pill helpers not found');
const { groupMarks, pillW } = new Function(src.slice(from, to) + 'return { groupMarks, pillW };')();
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (let run = 0; run < 40; run++) {
  const n = [0, 1, 2, 30, 321][run % 5], pts = [];
  for (let i = 0; i < n; i++) { const r = rnd(); pts.push({ id: i, x: rnd() * 900, y: rnd() * 500, lv: r < 0.05 ? 'alert' : r < 0.35 ? 'warning' : 'watch' }); }
  const out = groupMarks(pts), ids = out.flatMap(g => g.c.map(p => p.id)).sort((a, b) => a - b);
  assert.deepStrictEqual(ids, pts.map(p => p.id), 'every region is counted exactly once');
  out.forEach((g, i) => {
    assert(!(g.nl.alert && (g.nl.warning || g.nl.watch)), 'an Alert shares a pill with another level');
    assert.strictEqual(g.nl.alert + g.nl.warning + g.nl.watch, g.c.length);
    out.slice(i + 1).forEach(h => assert(g.al !== h.al || Math.abs(g.x - h.x) >= (g.w + h.w) / 2 || Math.abs(g.y - h.y) >= (g.h + h.h) / 2, 'two marks of one kind overlap'));
  });
}
assert(pillW({ alert: 0, warning: 12, watch: 20 }) > pillW({ alert: 3, warning: 0, watch: 0 }));
console.log('ok map count pills');
