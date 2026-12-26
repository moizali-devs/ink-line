// Start-up, the render loop, choice of layout, and the way back to the still page when something is missing.
import { captions, labels } from './captions.js';
import { loadInk } from './ink.js';
import { CAPTIONS, STOPS, at, ease, tall, wide } from './score.js';
import { scroller } from './scroll.js';
import { makeSheet } from './sheet.js';
import { stage } from './stage.js';
import { makeStone } from './stamp.js';

const INTRO = 4.2; // seconds the name takes to be written
const MAX_DPR = 1.75;
const root = document.documentElement;
const canvas = document.getElementById('stage');
const query = new URLSearchParams(location.search);
const rad = (degrees) => (degrees * Math.PI) / 180;

function canDraw() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    return !!gl && !!gl.getExtension('EXT_color_buffer_float');
  } catch {
    return false;
  }
}

function showStill(reason) {
  root.classList.remove('live');
  root.classList.add('still');
  root.dataset.ready = reason;
  for (const beat of document.querySelectorAll('.beat')) beat.removeAttribute('style'); // undo the caption fades
}

async function live() {
  root.classList.add('live');
  history.scrollRestoration = 'manual';
  const S = stage(canvas);
  let raf = 0;
  let lost = false; // the graphics card can go away at any moment
  const stop = () => cancelAnimationFrame(raf);
  canvas.addEventListener('webglcontextlost', () => {
    lost = true;
    stop();
    showStill('lost');
  });
  const { cam } = S;
  const scroll = scroller();
  const caption = captions();
  const label = labels();
  await S.paper();

  // ---- the two layouts; the second one loads only if the window changes shape
  const stone = makeStone(S);
  const loaded = {};
  let layout, sheet;
  let dpr = Math.min(devicePixelRatio, MAX_DPR);

  async function load(next) {
    if (loaded[next.name]) return loaded[next.name];
    const own = Object.keys(next.rects).filter((k) => k[0] === next.pre && !k.endsWith('near'));
    const ink = await loadInk([...own, 'seal', 'mark'], S.uVP);
    stone.face(ink.textures['seal-d'], ink.textures['mark-d']);
    return (loaded[next.name] = makeSheet(S, next, ink, stone));
  }

  async function pick() {
    const next = innerWidth > innerHeight ? wide : tall;
    const nextSheet = await load(next);
    layout = next;
    sheet = nextSheet;
    if (layout.margin) {
      // keeps the text clear of the line that runs down the left edge
      const unit = canvas.clientHeight / (7.7 / layout.asp);
      root.style.setProperty('--m', `${(innerWidth / 2 + (layout.margin[0] - 3.98) * unit).toFixed(1)}px`);
      root.style.setProperty('--w', `${(layout.margin[1] * unit).toFixed(1)}px`);
    }
    S.size(innerWidth, canvas.clientHeight, dpr);
    scroll.measure();
  }

  // ---- one frame
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
  let clock = 0;
  let intro = scrollY > 40 ? 1 : 0;

  function aimCamera(p) {
    const [x, y, logWidth, pitch, roll, open] = layout.cam(p);
    const width = Math.exp(logWidth);
    const height = (width / layout.asp) * Math.max(1, layout.asp / cam.aspect);
    const half = Math.tan(rad(layout.fov / 2));
    const distance = height / 2 / half;
    const a = rad(pitch + pointer.sy * 1.1);
    const b = rad(pointer.sx * 1.5 + Math.sin(clock * 0.3) * 0.35);
    cam.fov = layout.fov;
    cam.updateProjectionMatrix();
    cam.position.set(x + Math.sin(b) * distance, y - Math.sin(a) * distance, Math.cos(a) * Math.cos(b) * distance);
    cam.up.set(Math.sin(rad(roll)), Math.cos(rad(roll)), 0);
    cam.lookAt(x, y, 0);
    S.pose.uGlow.value.set(x - width * 0.34, y + height * 0.34, width * 0.95);
    S.pose.uSheet.value.set(...layout.sheet);
    S.aim(distance, open, canvas.height / height, (((clock * 60) | 0) % 97) * 1.7);
    sheet.cull(x, y, Math.max(width, height) * 0.95);
    sheet.setPointScale(canvas.height / 2 / half);
  }

  function placeLabels(p, notes) {
    const place = (beat, name, pos, opacity) => {
      const fade = 1 - ease(at(beat, 0.885), at(beat, 0.93), p);
      const [dx, dy] = layout.step;
      label(name, opacity * fade, pos && [dx * beat + pos[0], dy * beat + pos[1], ...pos.slice(2)], cam);
    };
    const NOTES = {
      1: ['answer'],
      2: ['example', 'nomatch'],
      4: ['dry', 'backup', 'write', 'logs'],
      5: ['pos', 'neu', 'neg'],
      6: ['june', 'nov'],
    };
    for (const [beat, names] of Object.entries(NOTES))
      for (const name of names) place(+beat, name, layout.labels[name], notes[name]);
    // the other seven pieces of code are only named where there is room
    layout.rects[layout.pre + '1near'].forEach(([x, y], i) =>
      place(1, 'n' + i, layout === wide ? [x, y - 0.42] : null, notes.near),
    );
  }

  function draw(p) {
    const notes = sheet.pose(p, intro, clock);
    aimCamera(p);
    placeLabels(p, notes);
    S.draw(sheet.scene, stone.scene);
  }

  // ---- before the page appears: compile, upload, and lower the resolution if this graphics card is slow
  await Promise.all([pick(), document.fonts.ready]);
  Object.values(sheet.textures).forEach((t) => S.r.initTexture(t));
  for (const p of [0, 0.2, 0.35, 0.5, 0.62, 0.76, 0.88, 1]) {
    draw(p);
    await new Promise((ok) => setTimeout(ok));
  }
  const gl = S.r.getContext();
  const pixel = new Uint8Array(4);
  const frameCost = () => {
    const times = [];
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      draw(0.3 + i * 0.001);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // waits for the GPU
      times.push(performance.now() - start);
    }
    return times.sort((a, b) => a - b)[2];
  };
  frameCost();
  let cost = frameCost();
  for (const step of [1.35, 1, 0.8]) {
    if (cost < 12 || dpr <= step) continue;
    dpr = step;
    S.size(innerWidth, canvas.clientHeight, dpr);
    frameCost();
    cost = frameCost();
  }

  if (lost) return;

  // ---- the loop
  const frames = [];
  let last = 0;
  let held = false; // the scripts in tools/ hold the page on one exact frame

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const raw = now - last;
    last = now;
    if (frames.on) frames.push(raw);
    if (held) return;
    const dt = Math.min(raw, 50) / 1000;
    const follow = 1 - Math.exp(-dt * 3.2);
    pointer.sx += (pointer.x - pointer.sx) * follow;
    pointer.sy += (pointer.y - pointer.sy) * follow;
    const p = scroll.step(dt);
    clock += dt;
    intro = Math.min(1, intro + (dt / INTRO) * (1 + p * 60));
    draw(p);
    caption(p);
  }
  const run = () => {
    stop();
    if (lost) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };

  addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch') return;
      pointer.x = (e.clientX / innerWidth) * 2 - 1;
      pointer.y = (e.clientY / innerHeight) * 2 - 1;
    },
    { passive: true },
  );
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : run()));
  let resizing;
  addEventListener('resize', () => {
    clearTimeout(resizing);
    if (!lost) resizing = setTimeout(pick, 120);
  });
  document.querySelector('.skip').addEventListener('click', (e) => {
    if (lost) return;
    e.preventDefault();
    scrollTo(0, root.scrollHeight);
  });

  draw(scroll.p);
  caption(scroll.p);
  run();
  requestAnimationFrame(() => requestAnimationFrame(() => !lost && (root.dataset.ready = '1')));

  // used by the scripts in tools/
  window.__ink = {
    // draws scroll progress p with the opening at i and the clock at t, and stays there until free()
    at(p, i = 1, t = 0) {
      const before = [clock, intro];
      held = true;
      [clock, intro] = [t, i];
      pointer.sx = pointer.sy = 0;
      draw(p);
      caption(p);
      [clock, intro] = before;
    },
    free: () => (held = false),
    get p() {
      return scroll.p;
    },
    frames,
    info: S.r.info,
    STOPS,
    CAPTIONS,
  };
}

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (calm || query.has('still') || !canDraw()) showStill('1');
else
  live().catch((err) => {
    console.error(err);
    showStill('failed');
  });
