// npm run media   (after npm run build)
// Takes every picture in the README and the social image. Needs ffmpeg on the PATH, or its location in FFMPEG.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DESKTOP, PHONE, at, launch, open, serve } from './browser.mjs';

const OUT = 'docs/images';
const BEATS = {
  '1-name': 0,
  '2-question': 0.2142,
  '3-tasks': 0.3568,
  '4-rules': 0.4968,
  '5-agents': 0.6455,
  '6-reviews': 0.7738,
  '7-loop': 0.8988,
  '8-seal': 1,
};
const ON_PHONES = ['1-name', '2-question', '3-tasks', '5-agents', '7-loop', '8-seal'];
const FPS = 15;
const ffmpeg = (...args) =>
  execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' });

fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-line-'));
const { url, close } = await serve();
const browser = await launch();

async function desktop() {
  const page = await open(browser, url, { ...DESKTOP, deviceScaleFactor: 1.25 });
  for (const [name, p] of Object.entries(BEATS)) {
    await at(page, p);
    await page.screenshot({ path: `${OUT}/${name}.jpg`, type: 'jpeg', quality: 86 });
  }
}

// six phones side by side on a transparent strip
async function phones() {
  const page = await open(browser, url, PHONE);
  const shots = [];
  for (const name of ON_PHONES) {
    await at(page, BEATS[name]);
    shots.push((await page.screenshot({ type: 'jpeg', quality: 92 })).toString('base64'));
  }
  const strip = await browser.newPage({ viewport: { width: 1860, height: 660 } });
  await strip.setContent(
    `<body style="margin:0;padding:10px;display:flex;gap:20px;background:transparent">${shots
      .map(
        (s) =>
          `<img style="width:290px;box-sizing:border-box;border:1px solid #b9babb;border-radius:26px" src="data:image/jpeg;base64,${s}">`,
      )
      .join('')}`,
  );
  await strip.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await strip.screenshot({ path: `${tmp}/phones.png`, omitBackground: true });
  ffmpeg('-i', `${tmp}/phones.png`, '-quality', '88', `${OUT}/phones.webp`);
}

async function social() {
  const page = await open(browser, url, { viewport: { width: 1200, height: 630 } });
  await at(page, 0);
  await page.screenshot({ path: 'public/social.jpg', type: 'jpeg', quality: 88 });
}

// the name is written, one trip through the scroll, then a fast rewind
async function loop() {
  const page = await open(browser, url, { viewport: { width: 1280, height: 800 } });
  const span = (seconds, fn) => {
    const length = Math.round(seconds * FPS);
    return Array.from({ length }, (_, i) => fn(i / length));
  };
  const track = [
    ...span(2.4, (t) => [0, t]),
    ...span(0.6, () => [0, 1]),
    ...span(13, (t) => [t, 1]),
    ...span(1.6, () => [1, 1]),
    ...span(1.4, (t) => [1 - t * t * (3 - 2 * t), 1]),
  ];
  for (const [i, [p, intro]] of track.entries()) {
    await page.evaluate(([p, intro, time]) => window.__ink.at(p, intro, time), [p, intro, i / FPS]);
    await page.screenshot({ path: `${tmp}/${String(i).padStart(4, '0')}.jpg`, type: 'jpeg', quality: 95 });
  }
  ffmpeg('-framerate', `${FPS}`, '-i', `${tmp}/%04d.jpg`, '-vf', 'hqdn3d=3:3:6:6,scale=880:-2:flags=lanczos',
    '-c:v', 'libwebp_anim', '-quality', '55', '-compression_level', '4', '-loop', '0', `${OUT}/scroll.webp`); // prettier-ignore
}

await Promise.all([desktop(), phones(), social(), loop()]);
await browser.close();
await close();
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(0);
