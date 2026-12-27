// The chance of a poor harvest on the page, on the real crop file plus made-up chance fields. Run: node tests/test_chance_views.cjs
const fs = require('fs'), vm = require('vm'), assert = require('node:assert/strict'), { patch } = require('./chance_fixture.cjs'), L = require('./levels.cjs');
const load = () => L.ready(JSON.parse(fs.readFileSync('data/crop_signals.json', 'utf8')).data);
const el = () => ({ style: {}, setAttribute() {}, appendChild() {}, textContent: '' });
function page(d) {
  const ctx = vm.createContext({ console, document: { getElementById: () => null, createElement: el, head: el(), addEventListener() {}, documentElement: { style: { setProperty() {} } } } });
  ctx.window = ctx;
  ctx.FSCrop = { data: () => d, word: L.WORD, region: id => d.regions.find(r => r.id === id), country: i => d.country_crops[i] || [], commodityKey: c => c };
  vm.runInContext(fs.readFileSync('js/fs-effect.js', 'utf8'), ctx);
  return ctx.FSEffect;
}
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok - ' + name); };
function strip(x) { delete x.chance_record; x.regions.forEach(r => { delete r.chance; }); return x; }
const d = patch(load()), E = page(d), bare = strip(load()), B = page(bare);
const reg = extra => Object.assign({ crop: 'maize', level: 'alert', chance: { tested: true, pct: 45, usual_pct: 30, months: 2, here: true, as_of: '2026-12-16', like: { n: 40, poor: 17, top: require('./chance_fixture.cjs').TOP } } }, extra);

test('the answer is the number, with what "poor" means', () => {
  const h = E.chanceLead(reg());
  assert.match(h, /About 45% chance of a poor harvest\. Usual here is 30%\./);
  assert.match(h, /Poor means a yield more than 10% below this region's trend\./);
  assert.match(h, /as of 16 Dec 2026/);
  assert.doesNotMatch(h, /likely/i);
});
test('each untested reason has its own sentence and no number', () => {
  const seen = new Set();
  for (const why of ['no_record', 'no_skill_crop', 'no_skill_country', 'year_round', 'too_early', 'no_reading', 'off_season', 'season_disputed', 'something_new']) {
    const h = E.chanceLead(reg({ chance: { tested: false, why } }));
    assert.doesNotMatch(h, /\d|likely/i, why); assert.match(h, /not known|no crop is growing|no chance/i, why); seen.add(h);
  }
  assert.equal(seen.size, 9);
  assert.match(E.chanceLead(reg({ chance: { ...reg().chance, here: false } })), /Tested on this crop in other countries, not in this one\./);
});
test('similar seasons lead with the 40, then five rows', () => {
  const h = E.likeHtml(reg());
  assert(h.indexOf('17 of the 40 most similar past seasons, from all countries, ended in a poor harvest.') < h.indexOf('<table'));
  assert.equal((h.match(/<tr><td>/g) || []).length, 5); assert.match(h, /-24%/);
  assert.match(h, /A similar season does not have to end the same way\./);
});
test('without the fields nothing about chance is shown and the order is as before', () => {
  assert.equal(B.hasChance(), false);
  assert.equal(B.chanceLead(bare.regions[0]) + B.likeHtml(bare.regions[0]) + B.chanceText(bare.regions), '');
  assert.doesNotMatch(B.list(B.flagged(), { mark: true }), /Poor harvest chance/);
  const rows = B.flagged(); for (let i = 1; i < rows.length; i++) assert(B.stake(rows[i - 1]) >= B.stake(rows[i]));
});
test('an Alert is never called likely', () => {
  for (const [P, data] of [[E, d], [B, bare]]) {
    const x = P.all().find(y => y.level === 'alert') || P.all()[0];
    assert.doesNotMatch(P.means(x, { flagged: true, region: { crop: x.crop, level: 'alert', score: {} } }), /likely to suffer/);
    assert.doesNotMatch(P.list([Object.assign({}, x, { level: 'alert' })], { brief: true }), /is likely|damage is likely/i);
  }
  assert.match(B.means(B.all()[0], { flagged: true, region: { crop: 'maize', level: 'alert', score: {} } }), /under strong stress\./);
});
test('the chance is not printed twice: it comes off a reason that opens with it', () => {
  assert.equal(E.noChance('Iowa (3% of crop area): About 45% chance of a poor harvest, usual here is 30%. Too dry.'), 'Iowa (3% of crop area): Too dry.');
  for (const x of E.all().slice(0, 80)) assert.doesNotMatch(E.measured(x), /chance of a poor/);
});
test('flagged regions: stake times chance, soonest harvest on a tie, Early sign last', () => {
  const k = { regions: [], country_crops: { AAA: [{ crop: 'maize', effect: { exports: { world_pct: 10 } } }] }, chance_record: { usual_pct: 22 } };
  const P = page(k), r = (id, share, pct, months, level = 'warning') => ({ id, iso: 'AAA', crop: 'maize', level, share_of_national: share, stage: 'growing', harvest_in_months: months, chance: pct == null ? { tested: false, why: 'no_record' } : { tested: true, pct, months } });
  const rows = [r('watch', 90, 90, 1, 'watch'), r('small', 10, 60, 1), r('untested', 50, null, 3), r('big', 50, 40, 3), r('later', 0, 40, 5), r('soon', 0, 40, 1)];
  assert.deepEqual(rows.sort(P.byRisk).map(x => x.id), ['big', 'untested', 'small', 'soon', 'later', 'watch']);
});
test('rows show the range of the tested flagged regions, or say not tested where the list is ordered by it', () => {
  assert.equal(E.chanceText([reg({ chance: { ...reg().chance, pct: 35 } }), reg(), reg({ level: 'none' })]), 'Poor harvest chance 35-45%');
  assert.equal(E.chanceText([reg({ chance: { tested: false, why: 'year_round' } })]), '');
  const x = E.all().find(y => y.level !== 'none' && (y.regions || []).every(id => { const c = d.regions.find(r => r.id === id).chance; return !c.tested; }) && y.regions.length);
  assert.equal(E.rowChance(x), ''); assert.equal(E.rowChance(x, true), 'Poor harvest chance not tested');
});
test('the Early warning record is computed from chance_record', () => {
  const src = fs.readFileSync('js/fs-warning.js', 'utf8'), miss = src.slice(src.indexOf('  function missText'), src.indexOf('  /* The record of the flags, on the same scale')), fn = miss + src.slice(src.indexOf('  function recordHtml'), src.indexOf('  function trustHtml'));
  const h = new Function('R', "const esc=String, cap=s=>s, fmtDate=String, FSCrop={crop:()=>null};" + fn + 'return recordHtml(R);')(d.chance_record);
  assert.match(h, /poor <b>47 times in 100<\/b>\. In those same regions 29 is usual\./);
  assert.doesNotMatch(h, /22 is usual|Usual is 22/);
  assert.match(h, /About 7 in 10 poor harvests came without a Warning or Alert\./);
  // with the record split by size of loss, the page says what the levels catch of the large losses
  const m = new Function('R', miss + 'return missText(R);')({ caught_pct: 28, by_loss: [{ from_pct: 20, to_pct: 30, flag_pct: 25, watch_pct: 19 }, { from_pct: 20, to_pct: 100, flag_pct: 37, watch_pct: 18 }] });
  assert.equal(m, 'Of harvests more than 20% below normal, 37 in 100 had a Warning or Alert a month before. The other 63 came with an Early sign or nothing.');
  const mo = new Function('R', miss + 'return missText(R);')({ caught_pct: 28, by_loss: [{ from_pct: 20, to_pct: 100, flag_pct: 32, monitor_pct: 10, watch_pct: 14 }] });
  assert.equal(mo, 'Of harvests more than 20% below normal, 32 in 100 had a Warning or Alert a month before and 10 a Raised risk. The other 58 came with an Early sign or nothing.');
  assert.match(h, /with the rule and its crops chosen on earlier years only: right 44 times in 100, where 28 is usual, and about 8 in 10/);
  assert.match(h, /Months before harvest/); assert.match(h, /<th scope="col">Works<\/th>/);
});
test('a reason never leads with a spell the plants recovered from, and leaves out notes that did not set the level', () => {
  const got = E.clauses('Very dry planting: 100 mm of rain, but the plants have recovered, so it no longer counts; very dry flowering: 155 mm of rain; rests on one signal (rain); yams harvest Nov-Feb 2027.');
  assert.deepEqual([...got], ['very dry flowering: 155 mm of rain']);
  // 25 Dec 2026: greener plants are no reason for a flag, and raw soil water is said as a difference from usual
  const two = E.clauses('Root-zone soil dry (0.343 m3/m3 at 0-100 cm, 2026-12-13 to 2026-12-19 (normal 0.487)); vegetation up 18 points in 4 weeks (VHI 48, normal 56 for the week); the last harvest was late; cocoa harvest all year.');
  assert.deepEqual([...two], ['soil 30% drier than usual, modelled', 'the last harvest was late']);
});
console.log(passed + ' passed');
