// Page paths and heads served by middleware.js match the ones index.html accepts. Run: node tests/test_middleware.cjs
const fs = require('fs'), assert = require('node:assert/strict');
const html = fs.readFileSync('index.html', 'utf8');
const src = fs.readFileSync('middleware.js', 'utf8').replace("import seo from './seo.json';", 'const seo = ' + fs.readFileSync('seo.json', 'utf8') + ';');
const pageConst = n => new Function('return ' + new RegExp('^const ' + n + ' = (\\{.*?\\});', 'm').exec(html)[1])();
(async () => {
  const m = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
  const at = p => new URL(p, 'https://www.foodshield.nl');
  assert.deepEqual(m.TAB_ALIAS, pageConst('TAB_ALIAS'));
  for (const a of Object.keys(m.TAB_ALIAS)) assert(m.knownPath(at('/' + a)), a);
  assert(!m.knownPath(at('/no-such-page')));
  assert.equal(m.headFor(at('/satellite')).url, 'https://www.foodshield.nl/');
  assert.equal(m.headFor(at('/ew')).url, 'https://www.foodshield.nl/warning');
  for (const [tab, slug] of Object.entries(pageConst('ENSO_SLUG'))) {
    const h = m.headFor(at('/elnino/' + slug));
    assert.equal(h.url, 'https://www.foodshield.nl/elnino/' + slug, tab);
    assert(html.includes('  ' + tab + ': [' + JSON.stringify(h.title)), tab);
  }
  /* A commodity's own page: the title the browser sets is the one the middleware serves. */
  const soy = m.headFor(at('/commodities/soybeans'));
  assert.equal(soy.url, 'https://www.foodshield.nl/commodities/soybeans');
  assert.equal(m.headFor(at('/?tab=commodities&commodity=soybeans')).url, soy.url);
  assert(html.includes('title = `${com}' + soy.title.replace('Soybeans', '') + '`'), 'title');
  assert(html.includes('desc = `${com}' + soy.description.replace('Soybeans', '') + '`'), 'description');
  console.log('middleware checks passed');
})().catch(e => { console.error(e); process.exit(1); });
