/* The landing: its line on today follows the levels, and the picker puts flagged crops and countries first and finds them by name. */
const fs = require('fs'), vm = require('vm'), assert = require('assert'), path = require('path'), root = path.join(__dirname, '..');
const ctx = { window: { addEventListener() {} }, document: { getElementById: () => null, addEventListener() {} }, setTimeout, console };
vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(root, 'js/fs-landing.js'), 'utf8'), ctx);
const { now, pick, countryLevels } = ctx.window.FSLanding;
const reg = (iso, level) => ({ iso, level });
const d = { regions: [reg('AAA', 'warning'), reg('AAA', 'alert'), reg('BBB', 'monitor'), reg('CCC', 'watch'), reg('BBB', 'warning')] };
assert.strictEqual(now(d), '1 region at Alert, 2 at Warning');
assert.strictEqual(now({ regions: [reg('A', 'warning')] }), 'No region at Alert, 1 at Warning');
assert.strictEqual(now({ regions: [reg('A', 'watch')] }), 'No region at Alert or Warning');
assert.deepStrictEqual({ ...countryLevels(d) }, { AAA: 'alert', BBB: 'warning' }, 'worst region decides; Early sign is not a flag');
const L = [{ id: 'z', name: 'Zambia', also: 'ZMB', level: 'alert' }, { id: 'n', name: 'Niger', also: 'NER', level: null }, { id: 'c', name: "Côte d'Ivoire", also: 'CIV', level: 'warning' }, { id: 'g', name: 'Nigeria', also: 'NGA', level: 'monitor' }, { id: 't', name: 'Texas', also: 'US-TX', level: 'alert', state: true }, { id: 'm', name: 'Maize', also: 'Corn maize', level: null }];
const ids = q => Array.from(pick(L, q), x => x.id).join('');
assert.strictEqual(ids(''), 'zcgmn', 'worst first, then A to Z, no US states');
assert.strictEqual(ids('nig'), 'ng'); assert.strictEqual(ids('cote'), 'c'); assert.strictEqual(ids('corn'), 'm'); assert.strictEqual(ids('tex'), 't'); assert.strictEqual(ids('xyz'), '');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
[...html.matchAll(/data-go="([a-z]+)" href="\/([a-z]+)"/g)].forEach(m => assert.ok(html.includes(`id="tab-${m[1]}"`), m[1] + ' has no page'));
console.log('OK landing: ' + now(JSON.parse(fs.readFileSync(path.join(root, 'data/crop_signals.json'), 'utf8')).data || JSON.parse(fs.readFileSync(path.join(root, 'data/crop_signals.json'), 'utf8'))));
