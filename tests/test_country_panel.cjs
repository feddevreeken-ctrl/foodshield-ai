/* The country report on the map (js/fs-country-report.js) and the "Most stressed now" group (js/fs-now-strip.js): for every country in
   data/crop_signals.json the headline, level and bars agree with the region report, and nothing is said that the row does not carry.
   Run: node tests/test_country_panel.cjs */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const L = require('./levels.cjs'), root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8'), d = L.ready(JSON.parse(read('data/crop_signals.json')).data);
const node = () => ({ style: {}, setAttribute() {}, appendChild() {} });
const ctx = vm.createContext({ console: { log() {}, warn() {} }, setTimeout() {}, URL, fetch: () => new Promise(() => {}), document: { readyState: 'loading', getElementById: () => null, createElement: node, head: { appendChild() {} }, addEventListener() {}, documentElement: { style: { setProperty() {} } } } });
ctx.window = ctx; ctx.addEventListener = () => {};
const R = {}; d.regions.forEach(r => { R[r.id] = r; });
const names = {}; d.regions.forEach(r => { names[r.iso] = r.country; });
ctx.byISO = i => ({ iso: i, name: names[i] || i, fdrs: 40, c: null });
ctx.FSCrop = { data: () => d, word: L.WORD, stateText: L.stateText, colour: { alert: 1, warning: 1, monitor: 1, watch: 1, none: 1 }, region: i => R[i], country: i => d.country_crops[i] || [], commodityKey: c => c, cropLink: (c, l) => l, linksHtml: () => '' };
for (const f of ['fs-effect.js', 'fs-sat-crops.js', 'fs-evidence.js', 'fs-region-view.js', 'fs-country-report.js', 'fs-now-strip.js']) vm.runInContext(read('js/' + f), ctx);
let n = 0; const ok = (t, bad) => { assert(!bad.length, t + ': ' + bad.slice(0, 5).join('; ')); n++; console.log('ok ' + t); };
const ORD = L.RANK, S = ctx.FSSatCrops, V = ctx.FSEvidence, bare = h => h.replace(/<[^>]*>/g, '');
const isos = Object.keys(d.country_crops).filter(i => d.country_crops[i].length), out = {};
isos.forEach(i => { out[i] = ctx.FSCountryReport.html(i, { cname: names[i] || i, ew: null }); });

ok('all ' + isos.length + ' countries are written without broken text', isos.filter(i => { const o = out[i]; return !o || /NaN|undefined|\bnull\b|\[object/.test(o.top + o.numbers + o.method); }));
const flagged = isos.filter(i => d.country_crops[i].some(x => x.regions.some(k => R[k] && ORD[R[k].level] > 0)));
const lead = i => S.regs(S.rows(i)[0])[0];
ok('the headline region stands at the highest level in the country', flagged.filter(i => ORD[lead(i).level] !== Math.max(...d.country_crops[i].flatMap(x => x.regions.map(k => R[k] ? ORD[R[k].level] : -1)))));
ok('its level word is the first thing said', flagged.filter(i => !bare(out[i].top).startsWith(ctx.FSCrop.word[lead(i).level])));
const said = r => Object.assign({}, r, { reason: ctx.FSEffect.noChance(r.reason) });
ok('its headline and bars are those of the region report', flagged.filter(i => {
  const r = lead(i), t = V.top(said(r)); if (!t) return true;
  return !out[i].top.includes(V.rowsHtml(t.rows, r.level)) || !ctx.FSRegionView.html(r, {}).includes(V.rowsHtml(t.rows, r.level)) || !bare(out[i].top).toLowerCase().includes(t.head.toLowerCase().replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/"/g, '&quot;')) ; }));
ok('a step that waits for a second reading, or cannot go higher, says so', flagged.filter(i => { const r = lead(i), t = /Not yet confirmed by a second reading|Better at this reading|no proven record for this crop or country/.exec(r.reason); return t && !out[i].top.includes(t[0]); }));
/* Buyers are named on the crop and country pages (js/fs-effect.js), no longer in this panel (27 Dec 2026). */
ok('the panel names no buyers', isos.filter(i => /largest buyers/i.test(out[i].top)));
const part = isos.flatMap(i => d.country_crops[i].filter(x => { const e = (x.effect || {}).exports; return e && e.buyers_partial && e.world_pct >= 1 && (e.top || []).some(y => y.share_pct >= 3); }).map(x => Object.assign({ iso: i }, x)));
ok('an incomplete list of buyers (' + part.length + ' crops) gives volumes and no shares of the exports', part.length ? part.filter(x => { const h = JSON.stringify(ctx.FSEffect.means(x, {})); return !/bought [\d.,]+ (million )?MT/.test(bare(h)) || /takes \d+%/.test(bare(h)); }).map(x => x.iso + ' ' + x.crop) : ['no case found']);
ok('a country without a flag says so', isos.filter(i => !flagged.includes(i) && !/is flagged\.|is not flagged\./.test(out[i].top)));
ok('a country without crop data says so', /No growing area/.test(ctx.FSCountryReport.html('ISL', { cname: 'Iceland', ew: null }).top) ? [] : ['ISL']);
ok('every crop is in the numbers fold', isos.filter(i => (out[i].numbers.match(/<li>/g) || []).length !== d.country_crops[i].length));
ok('"trades little" only where little is traded', isos.flatMap(i => d.country_crops[i].filter(x => { const e = x.effect || {}, w = e.exports || {}, m = e.imports || {}; return /trades little/.test(S.shortCrop(i, x)) && ((w.t || 0) >= 10000 || (m.t > (w.t || 0) && e.output && m.t >= 0.02 * e.output.t)); }).map(x => i + ' ' + x.crop)));
ok('a reading short of the line that sets a level is not a cause', ['rain 36% below normal since Nov 2026 (127 vs 198 mm normal), above the 60% line that sets a level (30-day SPI -0.7)'].filter(t => V.top({ reason: t, level: 'watch', chance: { tested: true, pct: 40, usual_pct: 30 } }).rows.length));

const hit = d.regions.filter(r => ORD[r.level] > 0), W = ctx.fsWorstCountries(hit, 3), max = Math.max(...hit.map(r => ORD[r.level]));
ok('"Most stressed now" starts at the highest level there is', W.length && ORD[W[0].level] === max ? [] : [JSON.stringify(W[0])]);
ok('it needs no share of world exports', ctx.fsWorstCountries([{ id: 'x', iso: 'SDN', country: 'Sudan', crop: 'millet', level: 'alert', exports_pct: 0 }], 3).length === 1 ? [] : ['SDN']);
ok('it never drops a higher level for a lower one', W.slice(1).filter((w, i) => ORD[w.level] > ORD[W[i].level]).map(w => w.iso));
console.log(n + ' country panel checks passed');
