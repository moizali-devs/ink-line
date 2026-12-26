// Shared by the scripts in this folder: starts the built page and a Chromium that draws WebGL on the GPU.
// INK_URL points at a server that is already running. CHROMIUM_PATH points at a Chrome or Chromium of your own.
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const GPU = ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])];

export const DESKTOP = { viewport: { width: 1440, height: 900 } };
export const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

export async function serve() {
  if (process.env.INK_URL) return { url: process.env.INK_URL, close() {} };
  const server = await preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 5196 } });
  return { url: server.resolvedUrls.local[0], close: () => server.close() };
}

export function launch(args = GPU) {
  const own = process.env.CHROMIUM_PATH;
  return chromium.launch({ args, ...(own ? { executablePath: own } : { channel: 'chromium' }) }).catch((e) => {
    console.error('Could not start Chromium. Run: npx playwright-core install chromium');
    throw e;
  });
}

// opens the page, collects everything that goes wrong in page.log, waits until the first frame is on screen
export async function open(browser, url, options) {
  const page = await (await browser.newContext(options)).newPage();
  page.log = [];
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && page.log.push(`${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => page.log.push(`page error: ${e.message}`));
  page.on('response', (r) => r.status() >= 400 && page.log.push(`${r.status()} ${r.url()}`));
  await page.goto(url);
  await page.waitForSelector('html[data-ready]', { timeout: 60000 });
  await page.waitForTimeout(1100); // the paper fades in
  return page;
}

// draws one exact scroll progress, with the opening at `intro` and the clock frozen at `time`
export async function at(page, p, intro = 1, time = 0) {
  await page.evaluate(([p, intro, time]) => window.__ink.at(p, intro, time), [p, intro, time]);
  await page.waitForTimeout(60);
}
