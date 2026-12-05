import { defineConfig } from '@playwright/test';

// Production smoke test (npm run test:prod): the built bundle (dist-prod/, served by `vite preview` on :4174)
// talks cross-origin to the Worker (wrangler dev on :8788, ALLOWED_ORIGINS = the site) — the same shape as the
// deployed Pages site + Worker. No dev server, no Vite proxy, no DEV-only test hooks.
const SITE = 'http://127.0.0.1:4174';
const API = 'http://127.0.0.1:8788';
const env = { XDG_CONFIG_HOME: 'D:/dev-cache/config', WRANGLER_SEND_METRICS: 'false' };

export default defineConfig({
  testDir: 'tests-prod',
  testMatch: /.*\.spec\.ts/,
  timeout: 180_000,
  workers: 1,
  outputDir: 'test-results-prod',
  use: {
    baseURL: SITE,
    viewport: { width: 1280, height: 720 },
    launchOptions: { args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--force_high_performance_gpu'] },
  },
  webServer: [
    {
      command: 'node node_modules/vite/bin/vite.js build --outDir dist-prod --emptyOutDir && node node_modules/vite/bin/vite.js preview --outDir dist-prod --port 4174 --strictPort --host 127.0.0.1',
      url: SITE,
      reuseExistingServer: false,
      timeout: 180_000,
      env: { VITE_SERVER_URL: API },
    },
    {
      command: `node node_modules/wrangler/bin/wrangler.js dev --config worker/wrangler.jsonc --port 8788 --ip 127.0.0.1 --var ALLOWED_ORIGINS:${SITE} --persist-to D:/dev-cache/tmp/wrangler-prod-state`,
      url: `${API}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env,
    },
  ],
});
