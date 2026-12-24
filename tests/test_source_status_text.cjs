// The feed status text: a feed that only missed its last refresh is listed apart from one that needs a look.
const assert = require('assert'), fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const a = html.indexOf('function sourceIssueRows()'), b = html.indexOf('function sourceManifestEntry(', a);
const ago = h => new Date(Date.now() - h * 3600e3).toISOString();
const row = (label, status, h, reason) => ({ label, status, reason, last_ok_at: h == null ? null : ago(h) });
const c = html.indexOf('function nextRefreshUTC()'), d = html.indexOf('function renderDataStatusTab', c);
const make = sources => new Function('LIVE', 'sourceStatusLabel', html.slice(a, b) + html.slice(c, d) + '\nreturn { sourceIssueGroups, sourceIssueLine, sourceIssueRows };')(
  { manifest: { sources } }, s => s === 'degraded' ? 'Degraded' : 'Stale data');
const F = 'last refresh failed since 2026-12-24: ';
const M = make({ a: row('Missed', 'degraded', 10, F + 'refresh timed out after 300s'),
  n: row('Silent', 'degraded', 10, F + 'GET https://x failed after 3 attempts: ConnectTimeout: Connection to x timed out.'),
  b: row('Long gone', 'degraded', 60, F + 'HTTPSConnectionPool(host=x): Max retries exceeded'),
  c: row('Never', 'degraded', null, 'bad file'), d: row('Old', 'stale', 5, 'too old'),
  h: row('Refused', 'degraded', 5, F + '403 Client Error: Forbidden for url: https://x?timeout=30'),
  z: row('Zip', 'degraded', 5, F + 'zip is only 812 bytes; HDX mirror failed: ConnectTimeout'),
  p: row('Partial', 'degraded', 5, 'empty payload'),
  e: row('Fine', 'ok', 1), f: row('Hand', 'manual', 1) });
const g = M.sourceIssueGroups();
assert.deepEqual(g.map(x => x.rows.map(r => r.label)), [['Long gone', 'Never', 'Old', 'Partial', 'Refused', 'Zip'], ['Missed', 'Silent']]);
assert.match(g[0].head, /^6 need attention \(next try after \d\d:00 UTC\)$/);
assert.match(g[1].head, /^2 sources missed the last refresh/);
const line = l => M.sourceIssueLine(M.sourceIssueRows().find(r => r.label === l));
assert.match(line('Missed'), /ran out of time\. Showing our copy from \d/);
assert.match(line('Silent'), /did not answer\. Showing our copy/);
assert.doesNotMatch(line('Long gone'), /Pool|retries/);
assert.match(line('Refused'), /refused our request/);      // a refusal is never called a missed answer
assert.match(line('Zip'), /incomplete file/);
for (const r of M.sourceIssueRows()) assert.doesNotMatch(M.sourceIssueLine(r), /Error|HTTPS|https?:|Client|Pool|Timeout/);   // no machine text on the page
assert.match(line('Partial'), /incomplete file\. Last clean run/);   // the file was overwritten: not "our copy"
assert.match(line('Never'), /bad file\. No clean run on record/);
assert.deepEqual(make({ e: row('Fine', 'ok', 1) }).sourceIssueGroups(), []);
// a feed with a release calendar: judged on its schedule, in both directions
const iso = n => new Date(Date.now() + n * 864e5).toISOString(), day = n => iso(n).slice(0, 10);
const plan = (o, status = 'ok') => ({ label: 'PSD', status, reason: 'healthy', generated_at: iso(-20), last_ok_at: iso(-20),
  missed: { since: iso(-1), kind: 'no_answer', reason: F + 'USDA PSD: HEAD https://x failed: ConnectTimeout: no route' },
  schedule: { kind: 'release', affects: 'grain balances', as_of: day(-14), next_from: day(15), next_to: day(19), good_until: iso(21), ...o } });
const only = r => { const m = make({ a: r }); return [m.sourceIssueGroups(), m.sourceIssueLine(m.sourceIssueRows()[0])]; };
let [gr, txt] = only(plan({}));
assert.match(gr[0].head, /^1 source missed/);
assert.match(txt, /did not answer\. Our copy holds the .* release; the next one is due .*\.$/);
[gr, txt] = only(plan({ next_from: day(-1), next_to: day(3), good_until: iso(5) }));
assert.match(txt, /may be out already/);
assert.match(gr[0].head, /^1 source missed/);
[gr, txt] = only(plan({ as_of_is: 'assessment' }));
assert.match(txt, /holds the assessment of \d+ \w+;/);
{ const r = plan({}, 'degraded'); r.missed.kind = 'fault'; r.reason = F + 'a newer file was seen but not read: ConnectTimeout: no route';   // the source answered: never "only missed"
  [gr, txt] = only(r);
  assert.match(gr[0].head, /^1 needs attention/);
  assert.match(txt, /a newer file is out, but we could not read it yet\. Showing our copy/); }
[gr, txt] = only(plan({ next_from: day(-9), next_to: day(-5), good_until: iso(-3) }, 'degraded'));
assert.match(gr[0].head, /^1 needs attention \(/);
assert.match(txt, /a newer release was due by .*Affected: grain balances/);
[gr, txt] = only(plan({ good_until: iso(-1), next_from: day(-9), next_to: day(-5) }));   // the manifest itself stopped updating
assert.match(gr[0].head, /needs attention/);
[gr, txt] = only({ ...plan({}, 'degraded'), reason: 'source reported degraded or partial results' });   // another fault stays visible
assert.match(gr[0].head, /needs attention/);
assert.match(txt, /partial results/);
[gr, txt] = only(plan({ kind: 'live', next_from: null, next_to: null, good_until: iso(0.5) }));
assert.match(txt, /within its normal rhythm/);
console.log('source status text ok');
