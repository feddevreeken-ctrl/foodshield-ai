/* Analyze > Companies: a crop level only where the company names the country as an origin of that crop; trade shares belong to the country. */
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8')).data;
const companies = read('data/companies.json'), sig = read('data/crop_signals.json'), tm = read('data/trade_matrix.json');
const by = new Map(sig.regions.map(r => [r.id, r]));
const doc = { getElementById: () => null, addEventListener() {}, createElement: () => ({}), head: { appendChild() {} }, querySelectorAll: () => [] };
const ctx = vm.createContext({ document: doc, addEventListener() {}, location: { protocol: 'https:', search: '' }, console, setTimeout,
  LIVE: { companies, trade_matrix: tm }, byISO: iso => ({ iso, name: iso, fdrs: 50 }), FSCrop: { word: {}, country: i => sig.country_crops[i] || [], region: i => by.get(i) } });
ctx.window = ctx; vm.runInContext(fs.readFileSync('js/fs-companies.js', 'utf8'), ctx);
const F = ctx.FSCompanies; F.state.crops = 'ok';

const kinds = { origin: 'source', 'processing-origin': 'process', 'crush-origin': 'process', 'origin-processing': 'source', 'origin-trading': 'source', processing: 'process', 'destination-processing': 'process', 'processing-destination': 'process', destination: 'sell', distribution: 'sell', commercial: 'sell', 'production-origin': 'make', 'production-jv': 'make', 'production-closed': 'closed' };
for (const [r, k] of Object.entries(kinds)) assert.strictEqual(F.kind(r), k, r);

let flags = 0;
for (const [name, rec] of Object.entries(companies)) {
  for (const row of F.footprint(name)) for (const f of row.flags) {
    flags++;
    assert(rec.country_claims.some(c => c.iso3 === row.iso && c.status === 'active' && F.kind(c.role) === 'source' && F.named(c).m.includes(f.crop)), `${name}: ${f.crop} in ${row.iso} has no origin claim`);
  }
  for (const p of (F.buyers(name) || { top: [] }).top) {
    assert(rec.country_claims.some(c => c.iso3 === p.from && c.status === 'active' && F.kind(c.role) === 'source' && F.named(c).t.includes(p.key)), `${name}: buyer row without a claim`);
    assert(tm[p.key].flows.some(x => x.from === p.from && x.to === p.to && x.share_of_importer_pct === p.pct), `${name}: share is not the matrix's own`);
  }
}
assert.strictEqual(F.product('Agricultural Retail').m.length, 0);
assert.strictEqual(F.product('Beef (cattle)').m.length, 0);
/* A group heading ("Grains (wheat, corn, barley, sorghum)") counts a crop only where that country's cited text names it. */
const ldc = iso => F.footprint('Louis Dreyfus').find(r => r.iso === iso), crops = r => r.flags.concat(r.quiet).map(x => x.crop);
const grains = iso => companies['Louis Dreyfus'].country_claims.find(c => c.iso3 === iso && /^Grains/.test(c.commodity));
for (const iso of ['ARG', 'RUS', 'UKR', 'USA']) for (const c of F.named(grains(iso)).m) assert(new RegExp(c === 'maize' ? 'maize|corn' : c, 'i').test(grains(iso).evidence), `Louis Dreyfus ${iso}: ${c} is not in the cited text`);
assert(!F.named({ commodity: 'Grains (wheat, corn, barley, sorghum)', evidence: 'It exports wheat.' }).m.includes('sorghum'));
assert(!crops(ldc('USA')).includes('sorghum') && !crops(ldc('CHN')).includes('sunflower'), 'a group is not every crop in its heading');
/* The share printed beside a level: regions at Raised risk or higher (or Early sign where that is the top), never the whole country. */
const lv = { alert: 4, warning: 3, monitor: 2, watch: 1 };
for (const row of Object.values(sig.country_crops).flat().filter(r => lv[r.level])) {
  const R = row.regions.map(i => by.get(i)).filter(r => lv[r.level] >= Math.min(2, lv[row.level])), v = F.share(row);
  if (R.some(r => r.share_of_national == null)) assert.strictEqual(v, null); else assert(Math.abs(v - Math.min(100, R.reduce((t, r) => t + r.share_of_national, 0))) < 1e-9);
}
console.log('OK companies: ' + flags + ' crop levels, each with an origin claim');
