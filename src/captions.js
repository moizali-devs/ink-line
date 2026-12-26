// Text over the scene: the captions, and the small notes that stay beside the ink they describe.
import { Vector3 } from 'three';
import { CAPTIONS, ease } from './score.js';

export function captions() {
  const els = Object.entries(CAPTIONS).map(([k, r]) => ({ el: document.querySelector(`[data-beat=${k}]`), r, o: -1 }));
  return (p) => {
    for (const c of els) {
      const a = ease(c.r[0], c.r[0] + 0.016, p),
        b = ease(c.r[1] - c.r[2], c.r[1], p),
        o = +(a * (1 - b)).toFixed(3);
      if (o === c.o) continue;
      c.o = o;
      c.el.style.opacity = o;
      c.el.style.visibility = o > 0.01 ? 'visible' : 'hidden';
    }
  };
}

export function labels() {
  const M = {};
  document.querySelectorAll('[data-l]').forEach((el) => {
    M[el.dataset.l] = { el, o: -1, t: '' };
  });
  const canvas = document.getElementById('stage');
  const v = new Vector3();
  // pos: x, y on the sheet, then which point of the note sits there (0..1)
  return (key, o, pos, cam) => {
    const L = M[key];
    o = pos ? +o.toFixed(3) : 0;
    if (o !== L.o) {
      L.o = o;
      L.el.style.opacity = o;
      L.el.style.visibility = o > 0.01 ? 'visible' : 'hidden';
    }
    if (o <= 0.01) return;
    v.set(pos[0], pos[1], 0).project(cam);
    const x = ((v.x * 0.5 + 0.5) * innerWidth).toFixed(1);
    const y = ((0.5 - v.y * 0.5) * canvas.clientHeight).toFixed(1);
    const t = `translate3d(${x}px,${y}px,0) translate(${-(pos[2] || 0) * 100}%,${-(pos[3] || 0) * 100}%)`;
    if (t !== L.t) {
      L.t = t;
      L.el.style.transform = t;
    }
  };
}
