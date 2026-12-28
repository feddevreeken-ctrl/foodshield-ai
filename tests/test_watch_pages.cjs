// Watch > Early warning and Disturbances: the page must say exactly what the data files say. Run: node tests/test_watch_pages.cjs
const fs = require('fs'), vm = require('vm'), assert = require('node:assert/strict');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8')).data, L = require('./levels.cjs'), d = L.ready(read('data/crop_signals.json'));
const list = { innerHTML: '' }, on = {};
const el = () => ({ style: {}, setAttribute() {}, appendChild() {}, set textContent(v) {}, insertBefore() {} });
const ctx = vm.createContext({ console, setTimeout, URLSearchParams, location: { search: '' }, updateURL(p) { Object.assign(ctx.url, p); }, url: {}, document: { readyState: 'loading', getElementById: i => i === 'ew-crop-list' ? list : null, querySelector: () => null, createElement: el, head: el(), addEventListener(t, f) { (on[t] = on[t] || []).push(f); }, documentElement: { style: { setProperty() {} } } } });
ctx.window = ctx;
ctx.FSCrop = { data: () => d, load: () => Promise.resolve(d), word: L.WORD, stateText: L.stateText, colour: {}, region: id => d.regions.find(r => r.id === id), crop: () => null, commodityKey: () => null };
for (const f of ['fs-rules', 'fs-warning', 'fs-effect', 'fs-evidence', 'fs-events']) vm.runInContext(fs.readFileSync(`js/${f}.js`, 'utf8'), ctx);
let passed = 0; const ok = n => { passed++; console.log('ok - ' + n); };
const click = attrs => on.click.forEach(f => { const b = { hasAttribute: a => a in attrs, getAttribute: a => attrs[a] ?? null, closest: s => s.split(',').some(x => Object.keys(attrs).some(a => x.includes('[' + a + ']'))) && s.includes('data-ewf') ? b : null }; f({ target: b, preventDefault() {} }); });
const rows = () => [...list.innerHTML.matchAll(/data-ewr="([^"]+)">([^]*?)<tr class="ew-d"/g)].map(m => ({ id: m[1], html: m[2] }));
const tick = () => new Promise(r => setTimeout(r, 20));
(async () => {
  ctx.renderWarningTab(); await tick();
  const by = l => d.regions.filter(r => r.level === l), n = l => by(l).length, H = () => list.innerHTML;
  for (const [l, w] of [['alert', 'Alert'], ['warning', 'Warning'], ['monitor', 'Raised risk'], ['watch', 'Early sign']]) assert.match(H(), new RegExp(`data-ewf-lv="${l}"[^]*?<span>${w}</span><b>${n(l)}</b>`));
  ok('tab counts are the counts of data/crop_signals.json');
  /* A shared link opens the list filtered; a choice goes back into the address; an unknown word filters nothing. */
  const one = by('warning')[0]; ctx.location.search = '?level=warning&crop=' + one.crop.toLowerCase().replace(/[^a-z]+/g, '-'); ctx.renderWarningTab(); await tick();
  assert(rows().length > 0 && rows().every(x => { const r = d.regions.find(q => q.id === x.id); return r.level === 'warning' && r.crop === one.crop; }), 'shared filter link');
  ctx.location.search = '?crop=nonsense'; ctx.renderWarningTab(); await tick(); assert(rows().some(x => by('alert').some(r => r.id === x.id)));
  ctx.location.search = ''; click({ 'data-ewf-lv': 'monitor' }); await tick(); assert.equal(ctx.url.level, 'raised-risk');
  click({ 'data-ewf-lv': '' }); await tick(); assert.equal(ctx.url.level, null);
  ok('a filtered list has its own link');
  for (const r of by('alert')) assert(rows().some(x => x.id === r.id), r.id + ' is an Alert hidden behind a button');
  ok('no Alert is hidden behind a button');
  if (d.chance_record) assert.match(H(), /Alert needs a tested harvest record\. Everywhere else Warning is the highest level, and Raised risk for crops where flags have not proved themselves\./);
  for (const r of by('alert')) assert(!d.chance_record || r.chance.tested, r.id);
  ok('every Alert has a tested record, and the page says so');
  for (const g of ['alert', 'warning', 'monitor']) if (H().includes(`data-ewf-all="${g}"`)) { click({ 'data-ewf-all': g }); await tick(); }
  const shown = rows(), flagged = d.regions.filter(r => /^(alert|warning|monitor)$/.test(r.level));
  assert.deepEqual(shown.map(x => x.id).sort(), flagged.map(r => r.id).sort());
  for (const x of shown) {
    const r = ctx.FSCrop.region(x.id);
    assert(x.html.includes(`<span class="ew-sr">${ctx.FSCrop.word[r.level]}: </span>`), x.id);
    if (r.chance.tested) assert(x.html.includes(`${r.chance.pct}%</b>`) && x.html.includes(`usual ${r.chance.usual_pct}%`), x.id); else assert.match(x.html, /Not tested/);
    // every number of a "normal" line stands in the reason of that region
    const m = /<small>([^<]*), normal ([\d.]+)/.exec(x.html.split('c-why')[1].split('c-hv')[0]);
    if (m && !/%/.test(m[1]) && !/Soil/.test(m[1])) assert(r.reason.includes(m[2]) && r.reason.includes(/: (?:under )?([\d.]+)/.exec(m[1])[1]), x.id + ' ' + m[0]);
  }
  ok('all flagged regions are listed once, with their own level, chance and reading');
  const E = ctx.FSEffect, rank = { alert: 0, warning: 1, monitor: 2 }, order = (a, b) => E.byRisk(a, b) || rank[a.level] - rank[b.level] || (b.share_of_national || 0) - (a.share_of_national || 0), group = f => flagged.filter(f).sort(order).map(r => r.id);
  // regions of one crop in one country stand together, at the place of the first of them in the risk order
  const kin = ids => { const by = new Map(); for (const id of ids) { const r = ctx.FSCrop.region(id), k = r.iso + r.crop; by.set(k, [...(by.get(k) || []), id]); } return [...by.values()].flat(); };
  assert.deepEqual(shown.map(x => x.id), Object.keys(rank).flatMap(lv => kin(group(r => r.level === lv))));
  ok('the worst level comes first, inside a level the shared risk order, with one crop in one country together');
  const R = d.chance_record, T = d.ladder_record.b.eras['2013-2024'].all.steps;
  assert(H().includes(`${100 - R.right_pct} of 100 Warnings and Alerts were false alarms`)); assert(H().includes(`${T.warning.poor_pct} of 100 Warnings were right and ${T.monitor.poor_pct} of 100 Raised risks`));
  for (const lv of ['alert', 'warning']) { const k = d.regions.filter(x => x.state === 'season_result' && x.result === lv).length; if (k) assert(H().includes(`<b>${L.WORD[lv]}:</b>`), lv); }
  const huge = R.by_loss.find(x => x.from_pct === 20 && x.to_pct === 100); assert(H().includes(`${huge.flag_pct} in 100 had a Warning or Alert a month before and ${huge.monitor_pct} a Raised risk. The other ${100 - huge.flag_pct - huge.monitor_pct} came`));
  ok('false alarms, misses and the untested regions are on the page');

  // Disturbances
  const V = ctx.FSEvents, choke = (id, name) => ({ id: 'choke_' + id, type: 'chokepoint', title: 'Chokepoint: ' + name, country: name, transits: { commodities: ['wheat'], dependents: [] } });
  const laneOf = i => ({ a: { pct: -88.2, now: 1.11, was: 9.43, days: 28, to: '2026-12-20' }, b: { pct: 5, now: 10, was: 9.5, days: 28, to: '2026-12-20' } })[i] || null;
  const ev = [choke('b', 'Suez Canal'), choke('a', 'Strait of Hormuz'), choke('c', 'Black Sea ports (Odesa cluster)')];
  const s = V.ships(ev, laneOf, String), top = s.slice(0, s.indexOf('<details'));
  assert(top.includes('Strait of Hormuz') && top.includes('-88%') && top.includes('1.1 a day, usual 9.4') && !top.includes('Suez')); assert.match(s, /Black Sea ports[^]*No ship count of its own/);
  ok('lanes keep their own name, the largest fall first, no count where there is none');
  const rules = [{ iso: 'MWI', country: 'Malawi', commodity: 'Maize', measure: 'export ban', status: 'official', effective_date: '2025-11', confirmed_date: '2026-06-02', source_url: 'https://x' }, { iso: 'MWI', commodity: 'Maize', status: 'historical', measure: 'old', source_url: 'https://x' }];
  const o = { rules, now: Date.parse('2026-12-26'), laneOf, exportsOf: () => ({ world_pct: 0.1 }), sells: () => 0, flaggedIn: () => [] }, re = [{ id: 'restr_MWI_Maize', type: 'restriction', title: 't', date: '2025-11' }];
  const t = V.since(re, o); assert.match(t, /since Nov 2025, last confirmed 2 Jun 2026/); assert.match(t, /is-open/); assert.doesNotMatch(t, /1 Nov 2025/);
  rules[0].confirmed_date = '2026-12-20'; assert.doesNotMatch(V.since(re, o), /is-open/);
  ok('a rule not confirmed for 90 days is dashed and says so; a month is not shown as a day');
  assert.equal(V.dated({ id: 'standing_NGA', derived: true, date: '2026-12-25', detail: 'FEWS NET classifies' }), ''); assert.equal(V.dated({ id: 'standing_UKR', derived: true, date: '2026-12-25', detail: '1 deaths, 2026-09-01 to 2026-11-30 (calendar months)' }), '2026-11-30'); assert.equal(V.dated({ id: 'fews_MLI', date: '2026-07-01' }), '2026-07');
  ok('the day our rules ran is not shown as the date of a finding');
  const f = V.freshList([{ id: 'rw_1', date: '2026-12-24' }, { id: 'rw_2', date: '2026-12-17' }, { id: 'om_1', date: '2026-12-25' }, { id: 'fx_1', date: '2026-12-25' }]);
  assert.deepEqual([...f.list.map(e => e.id)], ['rw_1']);
  ok('new this week leaves out feeds that restate a figure every day');
  console.log(passed + ' passed');
})().catch(e => { console.error(e); process.exit(1); });
