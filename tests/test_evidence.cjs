/* js/fs-evidence.js: every cause in data/crop_signals.json reaches the reader, with the numbers of its own sentence. Run: node tests/test_evidence.cjs */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const root = path.join(__dirname, '..'), d = JSON.parse(fs.readFileSync(path.join(root, 'data/crop_signals.json'), 'utf8')).data;
const ctx = vm.createContext({ console, document: { getElementById: () => null, createElement: () => ({ style: {}, setAttribute() {} }), head: { appendChild() {} }, addEventListener() {}, documentElement: { style: { setProperty() {} } } } });
ctx.window = ctx; ctx.FSCrop = { data: () => d, word: {}, region: i => d.regions.find(r => r.id === i), country: i => d.country_crops[i] || [], commodityKey: c => c };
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

const flagged = d.regions.filter(r => /^(alert|warning|watch)$/.test(r.level)), bad = [];
flagged.forEach(r => {
  const t = V.top(r); if (!t) return;
  const h = V.rowsHtml(t.rows, r.level);
  if (!t.head || /NaN|undefined|null/.test(t.head + h)) bad.push(r.id + ' broken text');
  t.rows.forEach(x => [x.a, x.b].forEach(v => { if (x.v && v != null && !x.mod && !/%/.test(x.v) && !E.clauses(r.reason).join(' ').includes(String(v))) bad.push(r.id + ' number not in the sentence: ' + v); }));
});
ok('all ' + flagged.length + ' flagged regions read cleanly and add no number', !bad.length, bad.slice(0, 5).join('; '));
const high = flagged.filter(r => r.level !== 'watch' && !V.top(r)).map(r => r.id);
ok('every Alert and Warning names a cause', !high.length, high.join(', '));
console.log(n + ' evidence checks passed');
