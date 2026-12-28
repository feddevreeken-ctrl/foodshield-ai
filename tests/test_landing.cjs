/* The landing follows only harvests that are flagged and that others rely on; its sentence follows the levels. */
const fs = require('fs'), vm = require('vm'), assert = require('assert'), path = require('path'), root = path.join(__dirname, '..');
const ctx = { window: { addEventListener() {} }, document: { getElementById: () => null, addEventListener() {} }, setTimeout, console };
vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(root, 'js/fs-landing.js'), 'utf8'), ctx);
const { stories, now } = ctx.window.FSLanding;
const reg = (iso, crop, level, pct, share = 40) => ({ iso, crop, level, share_of_national: share, country: iso, lat: 1, lon: 1, chance: pct ? { tested: true, pct } : null });
const buy = (...n) => n.map((need_pct, i) => ({ iso: 'B' + i, name: 'B' + i, need_pct }));
const cc = (crop, t, world_pct, top, partial) => ({ crop, effect: { exports: { t, world_pct, top, buyers_partial: !!partial } } });
const d = { regions: [reg('AAA', 'maize', 'warning'), reg('BBB', 'cocoa', 'alert', 60), reg('CCC', 'rice', 'monitor', 0, 4), reg('DDD', 'wheat', 'warning'), reg('EEE', 'beans', 'warning'), reg('FFF', 'millet', 'warning')],
  country_crops: { AAA: [cc('maize', 2e6, 1, buy(98, 90, 20))], BBB: [cc('cocoa', 1e6, 30, buy(30, 25, 40))], CCC: [cc('rice', 9e6, 50, buy(90, 90, 90))],
    DDD: [cc('wheat', 9e6, 40, buy(90, 90, 90), true)], EEE: [cc('beans', 9e6, 20, buy(90, 90, 19))], FFF: [cc('millet', 500, 0, buy(90, 90, 90))] } };
assert.deepStrictEqual(Array.from(stories(d), s => s.r.iso), ['BBB', 'AAA'], 'a tenth of the area flagged, whole buyer list, three that rely on it, most world exports on flagged area first');
assert.strictEqual(now(d), 'A poor harvest is likely for cocoa in parts of BBB.');
d.regions[1].chance = null; assert.ok(now(d).startsWith('At Alert, the highest level: '), 'no "likely" without a tested chance');
d.regions.splice(1, 1); assert.ok(now(d).startsWith('No growing region is at Alert. 4 are at Warning'));
const live = JSON.parse(fs.readFileSync(path.join(root, 'data/crop_signals.json'))), L = stories(live.data || live);
assert.ok(L.length <= 3 && new Set(L.map(s => s.r.crop)).size === L.length); L.forEach(s => assert.ok(['alert', 'warning', 'monitor'].includes(s.r.level) && s.area >= 10 && s.area <= 100 && s.B.length >= 3 && s.B.every(b => b.need_pct >= 20 && b.need_pct <= 100.5)));
console.log('OK landing: ' + L.map(s => s.r.crop + ' ' + s.r.iso).join(', '));
