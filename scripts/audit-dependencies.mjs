import fs from 'node:fs/promises';
// Bun text lockfile permits trailing commas; remove only delimiter commas.
const lock = JSON.parse((await fs.readFile(new URL('../bun.lock', import.meta.url), 'utf8')).replace(/,\s*([}\]])/g, '$1'));
const versions = new Map();
for (const row of Object.values(lock.packages)) {
  const resolved = row[0];
  const split = resolved.lastIndexOf('@');
  if (split <= 0) throw new Error('Unrecognized lockfile entry');
  const name = resolved.slice(0, split), version = resolved.slice(split + 1);
  versions.set(resolved, { package: { ecosystem: 'npm', name }, version });
}
const queries = [...versions.values()];
const bulk = Object.create(null);
for (const q of queries) (bulk[q.package.name] ??= []).push(q.version);
async function post(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000), redirect: 'error' });
  if (!res.ok) throw new Error('Advisory lookup failed: HTTP ' + res.status);
  return res.json();
}
const [osv, npm] = await Promise.all([
  post('https://api.osv.dev/v1/querybatch', { queries }),
  post('https://registry.npmjs.org/-/npm/v1/security/advisories/bulk', bulk),
]);
if (!Array.isArray(osv.results) || osv.results.length !== queries.length || !npm || Array.isArray(npm) || typeof npm !== 'object') throw new Error('Invalid audit response');
const findings = [];
for (let i=0;i<queries.length;i++) {
  for (const v of osv.results[i].vulns ?? []) findings.push({ source: 'OSV', package: queries[i].package.name, version: queries[i].version, id: v.id });
  if (osv.results[i].next_page_token) throw new Error('Audit response incomplete');
}
for (const [name, advisories] of Object.entries(npm)) {
  if (!Array.isArray(advisories)) throw new Error('Invalid npm response');
  for (const a of advisories) findings.push({ source: 'npm', package: name, id: a.id, severity: a.severity });
}
console.log(JSON.stringify({ checked: queries.length, findings }, null, 2));
if (findings.length) process.exitCode = 1;
