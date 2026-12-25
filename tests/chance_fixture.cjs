// Made-up chance fields in the shape of the data agreement, added to a loaded crop_signals "data" block. Test figures only.
// `node tests/chance_fixture.cjs <out.json>` writes a patched copy of data/crop_signals.json for screenshots; data/ is never written.
const WHY = ['no_record', 'no_skill_crop', 'no_skill_country', 'year_round', 'too_early', 'no_reading', 'off_season', 'season_disputed'];
const TOP = [[2012, 'Iowa', 'USA', -24], [2004, 'Parana', 'BRA', -19], [1999, 'Cordoba', 'ARG', -6], [2016, 'Mato Grosso', 'BRA', -13], [1991, 'Punjab', 'IND', 3]]
  .map(([year, place, iso, yield_pct]) => ({ year, place, iso, yield_pct }));
function patch(d) {
  d.regions.forEach((r, i) => {
    const why = r.perennial || r.crop === 'palm_oil' ? 'year_round' : r.stage === 'off season' ? 'off_season' : i % 7 === 3 ? WHY[[0, 1, 7][i % 3]] : null;
    r.rule_level = r.level;
    r.chance = why ? { tested: false, why } : { tested: true, pct: 5 * (3 + (i % 11)), usual_pct: 30, months: r.stage === 'harvest' ? 0 : 1 + (i % 4), here: i % 9 !== 4, as_of: '2026-12-16',
      like: { n: 40, poor: 6 + (i % 17), top: TOP } };
  });
  const rec = (seasons, flags, right_pct, works) => ({ seasons, flags, right_pct, usual_pct: 24, works });
  d.regions.forEach(r => { const c = r.chance; if (c.tested) r.reason = `About ${c.pct}% chance of a poor harvest, usual here is ${c.usual_pct}%. ${r.reason || ''}`; });
  d.chance_record = { years: [1983, 2024], regions: 451, seasons: 12729, usual_pct: 22, right_pct: 47, caught_pct: 27, flags_usual_pct: 29, no_skill_countries: ['AUS', 'ZAF'], poor: 'yield more than 10% below trend',
    past_only: { years: [1995, 2024], seasons: 9000, right_pct: 44, flags_usual_pct: 28, caught_pct: 25 },
    levels: { none: { poor_pct: 17, seasons: 9625 }, watch: { poor_pct: 24, seasons: 2100 }, warning: { poor_pct: 40, seasons: 900 }, alert: { poor_pct: null, seasons: 12 } },
    by_months: [{ months: 0, right_pct: 52, caught_pct: 31 }, { months: 1, right_pct: 47, caught_pct: 27 }, { months: 2, right_pct: 43, caught_pct: 22 }, { months: 3, right_pct: 38, caught_pct: 17 }],
    by_crop: { wheat: rec(1855, 141, 56, true), maize: rec(2400, 220, 48, true), rice: rec(1500, 90, 25, false), soybeans: rec(900, 80, 44, true) },
    source: 'Test fixture, not a real record', built: '2026-12-25' };
  return d;
}
module.exports = { patch, TOP };
if (require.main === module && process.argv[2]) {
  const fs = require('fs'), file = JSON.parse(fs.readFileSync('data/crop_signals.json', 'utf8'));
  patch(file.data); fs.writeFileSync(process.argv[2], JSON.stringify(file));
}
