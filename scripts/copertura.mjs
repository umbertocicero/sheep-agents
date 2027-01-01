// Tabella della copertura per cartella, in Markdown, da `coverage/coverage-summary.json` (`npm run test:copertura`).
import { existsSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';

const file = 'coverage/coverage-summary.json';
if (!existsSync(file)) {
  console.log('Copertura non misurata: qualche test non è arrivato in fondo.');
  process.exit(0);
}
const { total, ...files } = JSON.parse(readFileSync(file, 'utf8'));
const dirs = new Map();
for (const [path, c] of Object.entries(files)) {
  const p = relative(process.cwd(), path).split('/');
  const dir = p[0] === 'src' && p.length > 2 ? `src/${p[1]}` : p[0];
  const d = dirs.get(dir) ?? { s: [0, 0], b: [0, 0] };
  for (const [k, m] of [['s', c.statements], ['b', c.branches]]) {
    d[k][0] += m.covered;
    d[k][1] += m.total;
  }
  dirs.set(dir, d);
}
const pct = ([a, b]) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/d');
console.log('### Copertura dei test\n\n| Cartella | Istruzioni | Rami |\n| --- | ---: | ---: |');
for (const [dir, d] of [...dirs].sort()) console.log(`| \`${dir}\` | ${pct(d.s)} | ${pct(d.b)} |`);
console.log(`| **Totale** | **${total.statements.pct}%** | **${total.branches.pct}%** |`);
