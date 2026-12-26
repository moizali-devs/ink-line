// When and where everything happens. Beats share one scroll line, 0..1; inside a beat, u runs 0..1.
// Positions are paper units on the long sheet.
import RECTS from './patches.json';

const BEATS = ['hero', 'devlens', 'calls', 'rules', 'agents', 'reviews', 'loop', 'contact'];
const EDGE = [0, 0.075, 0.235, 0.375, 0.515, 0.665, 0.79, 0.915, 1.0001];
export const local = (i, p) => (p - EDGE[i]) / (EDGE[i + 1] - EDGE[i]);
export const at = (i, u) => EDGE[i] + (EDGE[i + 1] - EDGE[i]) * u;
// when a caption is on, inside its beat
const HOLD = [
  [0, 0.42],
  [0.27, 0.94],
  [0.25, 0.94],
  [0.25, 0.94],
  [0.25, 0.94],
  [0.26, 0.94],
  [0.27, 0.94],
  [0.42, 1],
];
// the one frame of each beat that shows it best: used for the stills
export const STOPS = Object.fromEntries(BEATS.map((b, i) => [b, i === 0 ? 0 : i === 7 ? 1 : at(i, 0.87)]));
export const CAPTIONS = Object.fromEntries(
  BEATS.map((b, i) => [
    b,
    [i ? at(i, HOLD[i][0]) - 0.012 : -1, i === 7 ? 9 : at(i, HOLD[i][1]), (EDGE[i + 1] - EDGE[i]) * 0.045],
  ]),
);
export const mix = (a, b, t) => a + (b - a) * t;
export const ramp = (a, b, x) => Math.min(1, Math.max(0, (x - a) / (b - a)));
export const ease = (a, b, x) => {
  const t = ramp(a, b, x);
  return t * t * (3 - 2 * t);
};
// straight segments through [x, y] points
export const line = (x, ...K) => {
  if (x <= K[0][0]) return K[0][1];
  for (let i = 1; i < K.length; i++)
    if (x < K[i][0]) return K[i - 1][1] + ((K[i][1] - K[i - 1][1]) * (x - K[i - 1][0])) / (K[i][0] - K[i - 1][0]);
  return K.at(-1)[1];
};

// smooth, never overshooting curve through the keys
function track(keys) {
  const X = keys.map((k) => k[0]),
    n = X.length,
    dim = keys[0][1].length,
    M = [];
  for (let d = 0; d < dim; d++) {
    const Y = keys.map((k) => k[1][d]),
      h = [],
      s = [],
      m = [];
    for (let i = 0; i < n - 1; i++) {
      h[i] = X[i + 1] - X[i];
      s[i] = (Y[i + 1] - Y[i]) / h[i];
    }
    m[0] = 0;
    m[n - 1] = 0;
    for (let i = 1; i < n - 1; i++)
      m[i] =
        s[i - 1] * s[i] <= 0
          ? 0
          : (3 * (h[i - 1] + h[i])) / ((2 * h[i] + h[i - 1]) / s[i - 1] + (h[i] + 2 * h[i - 1]) / s[i]);
    M.push([Y, m]);
  }
  return (x) => {
    x = Math.min(X[n - 1], Math.max(X[0], x));
    let i = 0;
    while (i < n - 2 && x > X[i + 1]) i++;
    const h = X[i + 1] - X[i],
      t = (x - X[i]) / h,
      t2 = t * t,
      t3 = t2 * t;
    return M.map(
      ([Y, m]) =>
        (2 * t3 - 3 * t2 + 1) * Y[i] +
        (t3 - 2 * t2 + t) * h * m[i] +
        (3 * t2 - 2 * t3) * Y[i + 1] +
        (t3 - t2) * h * m[i + 1],
    );
  };
}

// camera keys: [where on the sheet x, y, width seen, pitch from straight down, roll, lens opening]
const K = (p, x, y, w, pitch, roll, open) => [p, [x, y, Math.log(w), pitch, roll, open]];
const wideKeys = [K(0, 8.0, 5.0, 15.6, 33, 0, 0.8), K(at(0, 0.34), 8.1, 4.95, 15.5, 33, 0, 0.8)];
for (let i = 1; i < 8; i++) {
  const X = 16 * i;
  wideKeys.push(K(at(i, 0), X - 0.2, 3.7, 8.6, 46, -2, 1));
  if (i < 7)
    wideKeys.push(
      K(at(i, 0.28), X + 7.95, 4.95, 15.9, 21, 0, 0.32),
      K(at(i, 0.905), X + 8.05, 4.95, 15.5, 19, 0, 0.28),
    );
}
wideKeys.push(K(at(7, 0.45), 112 + 7.7, 4.7, 15.4, 24, 0, 0.4), K(1, 112 + 7.7, 4.7, 15.2, 23, 0, 0.45));

// Landscape: the sheet runs to the right, one beat every 16 units.
// mark: small seals per beat, seal: the big seal, stone: where the block is set down, away: where the hand comes from
export const wide = {
  name: 'wide',
  pre: 'w',
  asp: 1.6,
  fov: 26,
  rects: RECTS,
  cam: track(wideKeys),
  sheet: [-3.4, -0.95, 131, 10.9],
  step: [16, 0],
  mark: { 1: [13.35, 3.2], 2: [14.95, 5.0], 3: [14.9, 8.75], 4: [14.9, 7.6], 5: [15.0, 8.7], 6: [13.9, 8.95] },
  seal: [9.35, 5.5, 3.0],
  stone: [12.75, 5.95, 0.16],
  away: [2.6, 1.6],
  drop: [1.52, 4.62],
  backup: [-0.1, 2.95, 0.32],
  spray: {
    src: [83.9, 1.75],
    box: [85.6, 1.5, 10, 8.2],
    pools: [
      [87.9, 4.6, 0.3],
      [91.0, 6.9, 0.55],
      [93.7, 3.9, 1],
    ],
    r: 1.45,
  },
  labels: {
    answer: [12.25, 5.7, 0, 0],
    example: [9.74, 5.8],
    nomatch: [12.6, 1.75],
    pos: [7.9, 2.72, 0.5],
    neu: [11.0, 5.0, 0.5],
    neg: [13.7, 2.05, 0.5],
    june: [8.72, 3.45, 0.5],
    nov: [11.35, 5.55, 0.5, 0.5],
    logs: [8.2, 0.5],
    write: [13.3, 6.05],
    backup: [1.9, 3.55],
    dry: [13.3, 6.05],
  },
};

// Portrait: the sheet runs down, with its own paintings and its own camera
const tallKeys = [K(0, 3.95, 8.35, 7.7, 27, 0, 0.5), K(at(0, 0.34), 3.95, 8.3, 7.7, 27, 0, 0.5)];
for (let i = 1; i < 8; i++) {
  const Y = -16 * i;
  tallKeys.push(K(at(i, 0), 3.0, Y + 15.6, 6.2, 31, 0, 0.6));
  if (i < 7)
    tallKeys.push(K(at(i, 0.28), 3.98, Y + 8.15, 7.75, 15, 0, 0.25), K(at(i, 0.905), 3.98, Y + 8.1, 7.65, 14, 0, 0.22));
}
tallKeys.push(K(at(7, 0.45), 3.98, -112 + 8.15, 7.75, 20, 0, 0.3), K(1, 3.98, -112 + 8.15, 7.7, 19, 0, 0.3));
export const tall = {
  name: 'tall',
  pre: 't',
  asp: 390 / 844,
  fov: 26,
  rects: RECTS,
  cam: track(tallKeys),
  sheet: [-0.55, -113.5, 8.5, 17.1],
  step: [0, -16],
  margin: [1.12, 6.55],
  mark: { 1: [6.7, 8.45], 2: [6.75, 7.75], 3: [6.95, 9.65], 4: [6.95, 14.7], 5: [6.55, 14.9], 6: [7.1, 15.0] },
  seal: [2.6, 11.4, 2.75],
  stone: [5.95, 11.75, 0.16],
  away: [1.6, 2.6],
  drop: [0.95, 11.5],
  backup: [0.95, 10.5, 0.26],
  spray: {
    src: [0.95, -80 + 13.7],
    box: [1.0, -80 + 7.4, 6.8, 8.4],
    pools: [
      [2.95, -80 + 13.7, 0.3],
      [5.75, -80 + 11.9, 0.55],
      [3.0, -80 + 9.6, 1],
    ],
    r: 1.2,
  },
  labels: {
    answer: [3.55, 14.15],
    example: [2.12, 12.86],
    nomatch: [3.6, 8.2],
    pos: [2.95, 12.2, 0.5],
    neu: [5.75, 10.4, 0.5],
    neg: [3.0, 8.1, 0.5],
    june: [2.6, 11.12, 0.5],
    nov: [5.0, 11.85, 0.5, 0.5],
    dry: [2.3, 8.72],
    write: [2.3, 8.72],
    backup: [1.02, 15.0],
  },
};
