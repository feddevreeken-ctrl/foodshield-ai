// Page paths and heads served by middleware.js match the ones index.html accepts. Run: node tests/test_middleware.cjs
const fs = require('fs'), assert = require('node:assert/strict');
const html = fs.readFileSync('index.html', 'utf8');
const src = fs.readFileSync('middleware.js', 'utf8').replace("import seo from './seo.json';", 'const seo = ' + fs.readFileSync('seo.json', 'utf8') + ';').replace("import facts from './data/page_facts.json';", 'const facts = ' + fs.readFileSync('data/page_facts.json', 'utf8') + ';');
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
  /* The page itself never passes through here: 4 MB per view used up the monthly transfer (29 Dec 2026). */
  const real = globalThis.fetch; globalThis.fetch = () => { throw new Error('middleware must not fetch'); };
  const ask = async (p, ua, method) => { const r = await m.default(new Request(at(p), { method: method || 'GET', headers: { 'user-agent': ua || 'Mozilla/5.0' } })); return [r, await r.text()]; };
  for (const p of ['/', '/elnino', '/warning', '/commodities/soybeans']) {
    const [r, t] = await ask(p); assert.equal(r.headers.get('x-middleware-next'), '1', p); assert.equal(t, '', p); assert(r.headers.get('link').includes(m.headFor(at(p)).url), p);
    const [b, bt] = await ask(p, 'LinkedInBot/1.0'); assert.equal(b.status, 200); assert(bt.length < 5000 && /property="og:image" content="https:/.test(bt) && bt.includes(m.headFor(at(p)).title.replace(/&/g, '&amp;')), p);
  }
  /* An odd address must not break the Link header (a line break or a wide space used to throw: a 500). */
  for (const p of ['/?tab=commodities&commodity=soy%0D%0Abeans', '/commodities?commodity=soy%E2%80%83beans', '/commodities?commodity=soy%20beans']) assert(/^<[^\s>]+>; rel="canonical"$/.test((await ask(p))[0].headers.get('link')), p);
  /* AI readers get each page as text: its own facts, valid structured data, small. */
  const facts = JSON.parse(fs.readFileSync('data/page_facts.json', 'utf8')).data, first = { '/': facts.home[0], '/warning': facts.home[0], '/elnino': facts.elnino[0], '/countryflows/egypt': facts.country.EGY[0], '/commodities/wheat': facts.commodity.wheat[0], '/commodities': '/commodities/wheat', '/countryflows': '/countryflows/egypt', '/about': 'Data and method' };
  for (const [p, want] of Object.entries(first)) for (const ua of ['GPTBot/1.2', 'Mozilla/5.0 (compatible; ClaudeBot/1.0)', 'PerplexityBot/1.0']) {
    const [r, t] = await ask(p, ua); assert.equal(r.status, 200); assert(t.length < 60000, p + ' ' + t.length); assert(t.includes(want.replace(/&/g, '&amp;')), p); assert.equal((t.match(/<h1>/g) || []).length, 1);
    assert.equal(JSON.parse(/ld\+json">(.*?)<\/script>/.exec(t)[1])['@graph'][0].url, m.headFor(at(p)).url);
  }
  assert(!m.AI_BOT.test('Mozilla/5.0 (compatible; Googlebot/2.1)') && !m.AI_BOT.test('Mozilla/5.0 (compatible; bingbot/2.0)'));
  for (const ua of ['', 'LinkedInBot/1.0']) { const [r, t] = await ask('/no-such-page', ua); assert.equal(r.status, 404); assert(t.includes('This page does not exist') && t.length < 5000); }
  assert.equal((await ask('/no-such-page', '', 'HEAD'))[1], ''); globalThis.fetch = real;
  console.log('middleware checks passed');
})().catch(e => { console.error(e); process.exit(1); });
