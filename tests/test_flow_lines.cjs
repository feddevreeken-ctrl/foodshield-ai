/* Trade lines on the world map: never over a pole, never a stroke across the map at the date line, always from seller to buyer. */
const fs = require('fs'), vm = require('vm'), assert = require('assert'), path = require('path'), root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'), i = html.indexOf('  function greatCirclePath('), k = html.indexOf('  // Public API (keeps same shape', i);
assert.ok(i > 0 && k > i, 'the two line functions are in index.html');
const R = Math.PI / 180, d3 = { geoInterpolate(a, b) {   // spherical interpolation, as in d3-geo
  const v = p => [Math.cos(p[1] * R) * Math.cos(p[0] * R), Math.cos(p[1] * R) * Math.sin(p[0] * R), Math.sin(p[1] * R)], A = v(a), B = v(b), w = Math.acos(Math.min(1, Math.max(-1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2])));
  return t => { const s = Math.sin(w), f = Math.sin((1 - t) * w) / s, g = Math.sin(t * w) / s, c = [0, 1, 2].map(n => f * A[n] + g * B[n]); return [Math.atan2(c[1], c[0]) / R, Math.asin(c[2]) / R]; }; } };
const ctx = { d3, Math, window: {} }; vm.createContext(ctx); vm.runInContext(html.slice(i, k) + ';this.f=greatCirclePath;this.r=flowRuns;', ctx);
const at = { CIV: [7.5, -5.5], NZL: [-41, 173], USA: [39, -98], JPN: [36, 138], CHL: [-35, -71], AUS: [-25, 134], FJI: [-18, 178], BRA: [-10, -52], CHN: [35, 104], FRA: [47, 2], ZAF: [-29, 25], CAN: [56, -106], IND: [22, 79] };
for (const a in at) for (const b in at) if (a !== b) {
  const runs = Array.from(ctx.r(ctx.f(at[a], at[b], 32)), r => Array.from(r)), near = (p, q) => Math.abs(p[0] - q[0]) < .01 && Math.abs(p[1] - q[1]) < .01, n = a + '-' + b;
  assert.ok(runs.length <= 2, n);
  runs.forEach(r => r.forEach((p, i) => { assert.ok(p.every(Number.isFinite) && p[0] < 80 && p[0] > -60, n + ' stays on the map'); if (i) assert.ok(Math.abs(p[1] - r[i - 1][1]) < 90, n + ' has no stroke across the map'); }));
  assert.ok(runs.some(r => near(r[0], at[a])) && runs.some(r => near(r[r.length - 1], at[b])), n + ' starts and ends at the two countries');
}
const P = ctx.r(ctx.f(at.USA, at.JPN, 32)); assert.ok(P.length === 2 && Math.abs(Math.abs(P[0][0][1] - P[1][0][1]) - 360) < .01, 'a Pacific route is drawn on both edges');
assert.strictEqual(ctx.r(ctx.f(at.CIV, at.NZL, 32)).length, 1, 'Ivory Coast to New Zealand stays on one side');
console.log('OK flow lines');
