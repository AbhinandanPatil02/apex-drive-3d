import { chromium } from '@playwright/test';
const [svg, png] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1100, height: 960 } });
await p.goto('file:///' + svg.replace(/\\/g, '/'));
await p.screenshot({ path: png, fullPage: false });
await b.close();

