// npm run contrast   (after npm run build)
// The lowest contrast between each caption and the pixels really drawn behind it, at three moments per caption.
import { DESKTOP, PHONE, launch, open, serve } from './browser.mjs';

const { url, close } = await serve();
const browser = await launch();

const measure = ([beat, moments]) => {
  const canvas = document.getElementById('stage');
  const gl = canvas.getContext('webgl2');
  const px = new Uint8Array(canvas.width * canvas.height * 4);
  const scale = canvas.width / innerWidth;
  const linear = (c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  const luminance = (r, g, b) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  let worst = Infinity;
  for (const p of moments) {
    window.__ink.at(p);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    for (const el of document.querySelectorAll(`[data-beat=${beat}] :is(h2, p:not(.links))`)) {
      const text = luminance(...getComputedStyle(el).color.match(/\d+/g).map(Number));
      const range = document.createRange();
      range.selectNodeContents(el);
      for (const box of range.getClientRects())
        for (let y = box.top; y < box.bottom; y += 6)
          for (let x = box.left; x < box.right; x += 6) {
            const i = ((canvas.height - 1 - Math.round(y * scale)) * canvas.width + Math.round(x * scale)) * 4;
            const back = luminance(px[i], px[i + 1], px[i + 2]);
            worst = Math.min(worst, (Math.max(back, text) + 0.05) / (Math.min(back, text) + 0.05));
          }
    }
  }
  return +worst.toFixed(1);
};

for (const [name, options] of Object.entries({ desktop: DESKTOP, phone: PHONE })) {
  const page = await open(browser, url, options);
  const result = {};
  for (const [beat, [from, to]] of Object.entries(await page.evaluate(() => window.__ink.CAPTIONS))) {
    const start = Math.max(0, from + 0.02);
    const end = Math.min(1, to - 0.018);
    result[beat] = await page.evaluate(measure, [beat, [start, (start + end) / 2, end]]);
  }
  console.log(name, result);
}
await browser.close();
await close();
process.exit(0);
