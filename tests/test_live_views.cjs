// Prices, data status and trade news: the arithmetic and the sentences, without a browser.
const assert = require('assert'), fs = require('fs'), path = require('path'), root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8'), json = f => JSON.parse(read('data/' + f + '.json'));
const win = {}, LIVE = {}, names = { NGA: 'Nigeria', PER: 'Peru', BRA: 'Brazil', CHN: 'China' };
for (const f of ['js/fs-live.js', 'js/fs-news-page.js']) new Function('window', 'LIVE', '_nameFromISO', read(f))(win, LIVE, i => names[i] || i);
const { FSLive: P, FSNewsPage: N } = win;

// a change is measured on the exact month; a missing month gives no figure, never the nearest one
const months = n => Array.from({ length: n }, (_, i) => ({ month: P.shift('2026-11', i + 1 - n), v: 100 + i }));
let c = P.changes(months(60), 'v');
assert.equal(c.month, '2026-11'); assert.ok(Math.abs(c.yoy - (159 / 147 - 1) * 100) < 1e-9); assert.ok(Math.abs(c.avg - (159 / 129.5 - 1) * 100) < 1e-9);
c = P.changes(months(60).filter(x => x.month !== '2025-11' && x.month !== '2026-10'), 'v');
assert.deepEqual([c.yoy, c.mom, c.avg], [null, null, null]);
assert.equal(P.shift('2026-01', -1), '2025-12');
assert.equal(P.pct(-0.04), '0.0%'); assert.equal(P.pct(null), 'n/a');
assert.deepEqual(P.byMove([{ y: 3 }, { y: null }, { y: -9 }], 'y').map(r => r.y), [-9, 3, null]);
// an importer figure from an older marketing year does not rank
assert.deepEqual(P.importers({ OLD: { x: { imports_kt: 900, year: 1991 } }, A: { x: { imports_kt: 5, year: 2026 } }, B: { x: { imports_kt: 7, year: 2026 } } }, 'x').map(r => r.iso), ['B', 'A']);
// wholesale-only countries and an impossible inflation figure stay out, and the second is named
const st = P.staples({ A: { price_type: 'retail', staple_price_real_yoy_pct: 5, staple_price_yoy_pct: 9 }, W: { price_type: 'wholesale', staple_price_real_yoy_pct: 80, staple_price_yoy_pct: 90 }, N: { price_type: 'retail', staple_price_real_yoy_pct: 56.9, staple_price_yoy_pct: 5 } });
assert.deepEqual([st.rows.map(r => r.iso), st.odd], [['A'], ['N']]);
// the published files: our month-on-month change is the one the collector stored
const pub = json('fao_ffpi').data, F = P.changes(pub.series, 'fpi');
assert.ok(Math.abs(F.mom - pub.change_mom_pct) < 0.01);

// feed status: a partly filled feed, a cut-off error text and an outage
const html = read('index.html'), a = html.indexOf('function sourceIssueRows()'), b = html.indexOf('function sourceManifestEntry(', a), k = html.indexOf('function nextRefreshUTC()'), d = html.indexOf('function renderDataStatusTab', k);
const now = new Date().toISOString(), row = (label, reason) => ({ label, status: 'degraded', reason, last_ok_at: now });
const S = new Function('LIVE', 'sourceStatusLabel', '_nameFromISO', html.slice(a, b) + html.slice(k, d) + '\nreturn { g: sourceIssueGroups(), line: l => sourceIssueLine(sourceIssueRows().find(r => r.label === l)) };')(
  { manifest: { sources: { f: row('Partial', 'fetched 960 of 1506 staple price series: the 400 s time budget ran out after 12 of 19 price requests; 77 of 127 listed countries have a reading (missing: NGA, PER, A, B, C, D +38 more)'.replace('A, B, C, D', 'AAA, BBB, CCC, DDD')),
    r: row('Cut', 'last refresh failed since 2026-12-25: NoAnswer: GET https://x failed after 4 attempts: ConnectTi'), u: row('Out', 'last refresh failed since 2026-12-25: temporarily unavailable') } } }, s => s, i => names[i] || i);
assert.deepEqual(S.g.map(x => x.rows.map(r => r.label)), [['Partial'], ['Cut', 'Out']]);
assert.match(S.line('Partial'), /ran out of time, so only 77 of 127 countries have a value \(missing: Nigeria, Peru, AAA, BBB, CCC and 39 more\)/);
assert.match(S.line('Cut'), /did not answer/); assert.match(S.line('Out'), /temporarily unavailable/);
// every feed in the manifest says in words what it is used for, and none is described that is gone
const block = html.slice(html.indexOf('const DATASTATUS_FEEDS'), html.indexOf('};', html.indexOf('const DATASTATUS_FEEDS'))), keys = new Set([...block.matchAll(/^\s+(\w+):/gm)].map(m => m[1]));
assert.deepEqual(Object.keys(json('source_manifest').data.sources).filter(x => !keys.has(x)), []);

// news: a trade figure names its year, points and codes stay off the page
const s = { commodities: ['maize'], exposed: [{ iso: 'CHN', via: 'BRA', commodity: 'maize', kt: 6500 }], n_sources: 1, reasons: [{ rule: 'exporter_share', points: 20, text: 'BRA ships 22% of world maize exports (usdaPSD, 2026/27)' }, { rule: 'corridor_kt', points: 25, text: 'x' }, { rule: 'recency', points: -9, text: 'y' }] };
const atlas = { maize: { flows: [{ from: 'BRA', to: 'CHN', value: 6500, note: 'FAOSTAT 2024' }] } }, t = N.facts(s, atlas, v => v + ' kt');
assert.deepEqual(t, ['Brazil ships 22% of world maize exports (USDA, 2026/27).', 'China bought 6500 kt of maize from Brazil in 2024 (FAOSTAT).']);
assert.equal(N.flowYear(s.exposed[0], {}), null);
assert.deepEqual(N.order([{ tier: 'Background', score: 29 }, { tier: 'Notable', score: 30 }], 'importance').map(x => x.score), [30, 29]);
console.log('live views ok');
