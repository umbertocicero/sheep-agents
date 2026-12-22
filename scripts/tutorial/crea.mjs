// Ricrea le figure del tutorial fatte con le pecore del gioco: node scripts/tutorial/crea.mjs [nome…]
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { port: 5199 }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.error(e.message));
await page.goto('http://localhost:5199/scripts/tutorial/index.html');
await page.waitForFunction('window.names');
const wanted = process.argv.slice(2);
for (const name of await page.evaluate('names')) {
  if (wanted.length && !wanted.includes(name)) continue;
  const data = await page.evaluate((n) => window.figure(n), name);
  const bytes = Buffer.from(data.split(',')[1], 'base64');
  writeFileSync(new URL(`../../src/assets/tutorial/${name}.webp`, import.meta.url), bytes);
  console.log(name, Math.round(bytes.length / 1024), 'KB');
}
await browser.close();
await server.close();
