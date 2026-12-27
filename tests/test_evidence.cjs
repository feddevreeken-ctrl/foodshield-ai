/* js/fs-evidence.js: every cause in data/crop_signals.json reaches the reader, with the numbers of its own sentence. Run: node tests/test_evidence.cjs */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert'), L = require('./levels.cjs');
const root = path.join(__dirname, '..'), d = L.ready(JSON.parse(fs.readFileSync(path.join(root, 'data/crop_signals.json'), 'utf8')).data);
const ctx = vm.createContext({ console, document: { getElementById: () => null, createElement: () => ({ style: {}, setAttribute() {} }), head: { appendChild() {} }, addEventListener() {}, documentElement: { style: { setProperty() {} } } } });
ctx.window = ctx; ctx.FSCrop = { data: () => d, word: L.WORD, region: i => d.regions.find(r => r.id === i), country: i => d.country_crops[i] || [], commodityKey: c => c };
for (const f of ['fs-effect.js', 'fs-evidence.js']) vm.runInContext(fs.readFileSync(path.join(root, 'js', f), 'utf8'), ctx);
const V = ctx.FSEvidence, E = ctx.FSEffect;
let n = 0; const ok = (t, c, x) => { assert(c, t + (x ? ': ' + x : '')); n++; console.log('ok ' + t); };

const dry = V.read('Very dry flowering: 35 mm of rain in the 30 days to 5 Sep 2026 against a normal 106 mm, and the crop cannot make that up later');
ok('a dry stage gives a headline without numbers', dry.head === 'Very dry flowering, and the crop cannot make that up later');
ok('its row holds the value and the normal', dry.a === 35 && dry.b === 106 && dry.v === '35 mm' && dry.u === '106 mm' && dry.k === 'Rain, 30 days to 5 Sep 2026');
const g = V.read('season greenness ended lower than in 98% of seasons since 1982');
ok('a rank stands near its weak end', /left:98%/.test(V.rowsHtml([g], 'warning')));
ok('modelled soil is drawn as modelled', V.read('Root-zone soil 15% drier than normal (week to 19 Dec 2026)').mod === 1);
const odd = V.read('Locusts <b>seen</b> on 4 farms');
ok('an unknown sentence is shown whole and escaped', V.rowsHtml([odd], 'watch').includes('Locusts &lt;b&gt;seen&lt;/b&gt; on 4 farms'));

const wb = V.top({ level: 'monitor', chance: {}, reason: 'Apr-Nov 2026: rain and soil water fell 333 mm short of the 1228 mm the sugarcane needs; 117 mm short is usual. Only 1 of 30 years in 1991-2020 was as dry or drier in these months. The harvest of Dec 2026-May 2027 is the one that can suffer. From space the plants do not look weaker than usual. Not a warning: past harvests hold only 8 such dry spells, too few to show how often a poor crop follows.' });
ok('a year-round water balance is one row with its normal', wb.rows.length === 1 && wb.rows[0].a === 333 && wb.rows[0].b === 117 && /Only 1 of 30 years/.test(wb.rows[0].n), JSON.stringify(wb));
const nc = { level: 'monitor', chance: {}, reason: "The plants are weaker than in 95% of years for this week; less rain than usual, and less than the crop uses. Not yet confirmed by a second reading. Only 80 mm of rain in the last 30 days against a normal 192 mm; maize harvest Feb-Mar 2027." };
ok('"less rain than usual" gives way to the clause with the numbers, and the step note stands apart', V.top(nc).rows.length === 2 && V.held(nc) === 'Not yet confirmed by a second reading.', JSON.stringify(V.top(nc)));
const flagged = d.regions.filter(r => /^(alert|warning|monitor|watch)$/.test(r.level)), bad = [];
flagged.forEach(r => {
  const t = V.top(r); if (!t) return;
  const h = V.rowsHtml(t.rows, r.level);
  if (!t.head || /NaN|undefined|null/.test(t.head + h)) bad.push(r.id + ' broken text');
  t.rows.forEach(x => [x.a, x.b].forEach(v => { if (x.v && v != null && !x.mod && !/%/.test(x.v) && !E.clauses(r.reason).join(' ').includes(String(v))) bad.push(r.id + ' number not in the sentence: ' + v); }));
});
ok('all ' + flagged.length + ' flagged regions read cleanly and add no number', !bad.length, bad.slice(0, 5).join('; '));
const words = flagged.map(r => [r, V.say(r)]).filter(x => x[1]), off = words.filter(([r, y]) => !y.head || y.why.length > 2 || /undefined|null|NaN|\bWatch\b|\bMonitor\b| too$/.test([y.head, y.more].concat(y.why).join(' ')));
ok('the short text of a card: a cause, at most two readings, no old level name (' + words.length + ' regions)', words.length > 0 && !off.length, off.slice(0, 3).map(x => x[0].id + ' ' + JSON.stringify(x[1])).join('; '));
const lims = flagged.map(r => V.limits(V.top(r))).filter(x => x.length);
ok('limits are said once each and end as a sentence', lims.every(x => new Set(x).size === x.length && x.every(t => /[.!?]$/.test(t))), JSON.stringify(lims.find(x => !x.every(t => /[.!?]$/.test(t)))));
const high = flagged.filter(r => r.level !== 'watch' && !V.top(r)).map(r => r.id);
ok('every region at Raised risk or higher names a cause', !high.length, high.join(', '));
console.log(n + ' evidence checks passed');
