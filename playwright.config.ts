import { defineConfig } from '@playwright/test';

// Browsers live in D:\dev-cache\ms-playwright (PLAYWRIGHT_BROWSERS_PATH).
export default defineConfig({
  testDir: 'tests',
  testMatch: /.*\.spec\.ts/,
  timeout: 120_000,
  outputDir: 'test-results',
  use: {
    baseURL: 'http://localhost:5173',
    viewport: { width: 1600, height: 900 },
    launchOptions: {
      // use the real GPU (RTX 3050 via ANGLE/D3D11) instead of software WebGL
      args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--force_high_performance_gpu'],
    },
  },
  webServer: [
    {
      command: 'npm run dev -- --strictPort',
      url: 'http://localhost:5173',
      reuseExistingServer: true,
      timeout: 60_000,
    },
    {
      // local multiplayer server (Worker + Durable Objects in workerd); Vite proxies /api to it
      command: 'npm run server',
      url: 'http://127.0.0.1:8787/health',
      reuseExistingServer: true,
      timeout: 90_000,
      env: { XDG_CONFIG_HOME: 'D:/dev-cache/config', WRANGLER_SEND_METRICS: 'false' },
    },
  ],
});
