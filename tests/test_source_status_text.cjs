// The feed status text: a feed that only missed its last refresh is listed apart from one that needs a look.
const assert = require('assert'), fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const a = html.indexOf('function sourceIssueRows()'), b = html.indexOf('function sourceManifestEntry(', a);
const ago = h => new Date(Date.now() - h * 3600e3).toISOString();
const row = (label, status, h, reason) => ({ label, status, reason, last_ok_at: h == null ? null : ago(h) });
const make = sources => new Function('LIVE', 'sourceStatusLabel', html.slice(a, b) + '\nreturn { sourceIssueGroups, sourceIssueLine, sourceIssueRows };')(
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
assert.match(g[0].head, /^6 need attention$/);
assert.match(g[1].head, /^2 sources missed the last refresh/);
const line = l => M.sourceIssueLine(M.sourceIssueRows().find(r => r.label === l));
assert.match(line('Missed'), /ran out of time\. Showing our copy from \d/);
assert.match(line('Silent'), /did not answer\. Showing our copy/);
assert.doesNotMatch(line('Long gone'), /Pool|retries/);
assert.match(line('Refused'), /403 Client Error/);      // a refusal is never called a missed answer
assert.match(line('Zip'), /only 812 bytes/);
assert.match(line('Partial'), /empty payload\. Last clean run/);   // the file was overwritten: not "our copy"
assert.match(line('Never'), /bad file\. No clean run on record/);
assert.deepEqual(make({ e: row('Fine', 'ok', 1) }).sourceIssueGroups(), []);
console.log('source status text ok');
