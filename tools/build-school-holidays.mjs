// Builds data-src/school-holidays.json from a checkout of
// https://github.com/openpotato/openholidaysapi.data (ODbL 1.0).
// Usage: node tools/build-school-holidays.mjs <checkout>
import fs from 'node:fs';
import path from 'node:path';
const dir = path.join(process.argv[2], 'src/de/holidays');
const out = {};
for (const f of fs.readdirSync(dir).filter((f) => f.startsWith('holidays.school.'))) {
  const st = f.split('.')[2].toUpperCase();
  const [head, ...rows] = fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  const col = head.split(';');
  out[st] = rows.map((r) => Object.fromEntries(r.split(';').map((v, i) => [col[i], v])))
    .filter((r) => (r.EndDate || r.StartDate) >= '2025-12-01')
    .filter((r) => !r.Groups || r.Groups.includes('MV-ABS'))
    .filter((r) => !r.Comment?.includes('Inseln') && r.RegionalScope === 'Regional' && (r.Subdivisions || st).split(',').includes(st))
    .map((r) => {
      const n = Object.fromEntries(r.Name.split(',').map((x) => [x.slice(0, 2), x.slice(3).replace(/%2C/g, ',')]));
      return [r.StartDate, r.EndDate || r.StartDate, n.DE, n.EN || n.DE];
    }).sort((a, b) => (a[0] < b[0] ? -1 : 1));
}
fs.writeFileSync('data-src/school-holidays.json', '{\n' + Object.entries(out).map(([k, v]) => `"${k}":${JSON.stringify(v)}`).join(',\n') + '\n}\n');
console.log(Object.entries(out).map(([k, v]) => `${k} ${v.length}`).join(', '));
