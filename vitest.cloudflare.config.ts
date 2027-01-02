import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

/** Le prove di `tests/cloudflare/` girano dentro workerd, il motore di Cloudflare, con la configurazione vera del server. */
export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: './wrangler.jsonc' } })],
  test: { include: ['tests/cloudflare/**/*.test.ts'], testTimeout: 30_000 },
});
