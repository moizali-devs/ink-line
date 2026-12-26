// One layout of the long sheet: its patches of ink, and how each of them answers the scroll.
// pose() is a pure function of the scroll position, so scrolling back plays the same film in reverse.
import { makeDrop, makeSpray } from './ink.js';
import { ease, line, local, mix, ramp } from './score.js';

const PATCHES = ['1w', '0', '1', '2', '2x', '3', '3e', '4', '4x', '5', '6', '6r', '7'];
const CONTACT = 7; // the last beat, where the big seal comes down
const SIGN = 0.8; // when, inside a beat, the small seal touches the paper
const PRESS = 0.7; // the same for the big seal
const TURN = -0.045; // nobody holds a seal perfectly straight

const smooth = (x) => {
  x = Math.min(1, Math.abs(x));
  return x * x * (3 - 2 * x);
};

export function makeSheet(stage, layout, ink, stone) {
  const { patches: P, add, scene } = ink;
  const rects = layout.rects;
  const key = (name) => layout.pre + name;
  const origin = (beat) => [layout.step[0] * beat, layout.step[1] * beat];
  const marks = Object.entries(layout.mark).map(([beat, at]) => ({ beat: +beat, at }));

  for (const name of PATCHES) add(name, key(name), rects[key(name)], name === '3e' ? 'relief' : 'pigment');

  // the backup: the stroke of beat 4 again, smaller, pressed into the paper
  const [bx, by, bw, bh] = rects[key('4')];
  const [dx, dy, scale] = layout.backup;
  add('4b', key('4'), [bx + dx - (bw * (1 - scale)) / 2, by + dy - (bh * (1 - scale)) / 2, bw, bh], 'relief');
  P['4b'].scale(scale);

  for (const { beat, at } of marks) {
    const [x, y] = origin(beat);
    add('m' + beat, 'mark', [x + at[0] - 0.45, y + at[1] - 0.45, 0.9, 0.9], 'cinnabar');
  }
  const [sealX, sealY, sealSize] = layout.seal;
  const [endX, endY] = origin(CONTACT);
  add('seal', 'seal', [endX + sealX - sealSize / 2, endY + sealY - sealSize / 2, sealSize, sealSize], 'cinnabar');

  P['6r'].uniforms.uLoop.value = 1;
  P['3e'].q.set(0, -1, 0, 1);
  // these have no arrival time: the ink is simply there, or not
  for (const name of ['3e', '4b', 'seal', ...marks.map((m) => 'm' + m.beat)]) P[name].p.set(2, 0.01, 1e-4, 0);

  const drop = makeDrop(stage.uVP);
  const spray = makeSpray(stage.uVP, 7200, layout.spray);
  scene.add(drop, spray);
  drop.material.uniforms.uRect.value.set(layout.drop[0] - 1.6, layout.drop[1] - 1.6, 3.2, 3.2);

  function poseStone(u) {
    const [awayX, awayY] = layout.away;
    stone.hide();
    // small seals: down, a firm press, up and away
    for (const { beat, at } of marks) {
      const d = (u[beat] - SIGN) / 0.055;
      if (Math.abs(d) > 1) continue;
      const z = smooth(Math.max(0, (Math.abs(d) - 0.1) / 0.9));
      const [x, y] = origin(beat);
      const turn = TURN + Math.sign(d) * z * 0.22;
      stone.set(x + at[0] + z * awayX, y + at[1] + z * awayY, z * 7, 0.8, turn, 1 - z * z);
    }
    // the big one, which is then set down on its side next to the name
    const t = u[CONTACT];
    if (t <= PRESS - 0.215) return;
    const width = sealSize * 0.86;
    const aside = ease(PRESS + 0.02, 0.95, t);
    if (aside <= 0) {
      const z = smooth(Math.max(0, -(t - PRESS + 0.015) / 0.2));
      const x = endX + sealX + z * awayX;
      const y = endY + sealY + z * awayY;
      stone.set(x, y, z * 11, width, TURN + z * 0.3, 1 - z * z * 0.8);
    } else {
      const [restX, restY, restTurn] = layout.stone;
      const x = endX + mix(sealX, restX, aside);
      const y = endY + mix(sealY, restY, aside);
      const lift = 2.6 * Math.sin(Math.PI * Math.min(1, aside)) ** 0.8;
      stone.set(x, y, lift, width, TURN + aside * restTurn, 1, ease(0.15, 0.95, aside));
    }
  }

  // p: scroll 0..1, intro: the opening 0..1, clock: seconds, only used by the loop that keeps running.
  // Returns how visible each small note is.
  function pose(p, intro, clock) {
    const u = Array.from({ length: 8 }, (_, beat) => local(beat, p));
    const notes = {};

    // 0. a drop lands, widens, and is drawn out into the name
    const opening = ease(0.16, 1, intro);
    let name = opening * 0.795;
    if (u[0] > 0.18) name = line(u[0], [0.18, 0.795], [0.99, 1.03]) * mix(opening, 1, ramp(0.18, 0.3, u[0]));
    P['0'].p.set(name, 0.007, 0.16 + 0.3 * ramp(0.7, 1, intro), 1);
    const land = ease(0, 0.09, intro);
    const wobble = 1 + 0.1 * Math.sin(Math.min(1, intro / 0.2) * 9) * Math.exp(-intro * 16);
    const radius = mix(0.62 * land * wobble, 0.1, ease(0.16, 0.62, intro));
    drop.material.uniforms.uA.value.set(radius, 1, 1 - 0.6 * ramp(0.5, 1, intro));
    drop.visible = p < 0.1 && land > 0;

    // 1. the question lands; the damp spreads to the nearest marks; one of them opens
    const question = line(u[1], [-0.01, 0], [0.28, 0.23], [0.34, 0.28], [0.5, 0.48], [0.78, 0.84], [1, 1.02]);
    P['1'].p.set(question, 0.01, 0.22, 1);
    P['1w'].p.set(ramp(0.32, 0.54, u[1]) * 1.05, 0.03, 0.55, 0.5);
    notes.near = ease(0.47, 0.53, u[1]);
    notes.answer = ease(0.66, 0.72, u[1]);

    // 2. speech, then a list; the task that does not exist fades
    const speech = line(u[2], [-0.01, 0], [0.1, 0.07], [0.44, 0.52], [0.54, 0.66], [0.74, 0.82], [1, 1.02]);
    P['2'].p.set(speech, 0.008, 0.2, 1);
    P['2x'].p.set(ramp(0.62, 0.7, u[2]) * 1.1, 0.03, 0.5, 1);
    P['2x'].q.w = 1 - ease(0.74, 0.84, u[2]) * 0.93;
    notes.nomatch = ease(0.73, 0.77, u[2]);
    notes.example = ease(0.46, 0.52, u[2]);

    // 3. the channels are pressed before any ink arrives; writing starts only once the ink has reached the end of one
    const rules = line(u[3], [-0.01, 0], [0.05, 0.03], [0.42, 0.39], [0.48, 0.42], [0.8, 0.9], [1, 1.02]);
    P['3'].p.set(rules, 0.008, 0.2, 1);

    // 4. water first, then a pressed copy, then ink on the same path
    const lead = line(u[4], [-0.01, 0], [0.03, 0.1]);
    const change = line(u[4], [0.44, 0], [0.72, 0.86], [1, 1.02]);
    P['4'].p.set(Math.max(change, lead), 0.01, 0.22, 1);
    P['4'].q.x = u[4] > 0 ? ramp(0, 0.3, u[4]) * 1.02 : 0;
    P['4b'].q.set(0, -ease(0.31, 0.4, u[4]), 0, 1);
    P['4x'].p.set(ramp(0.6, 0.84, u[4]) * 1.05, 0.006, 0.3, 0.8);
    notes.dry = ease(0.24, 0.29, u[4]) * (1 - ease(0.44, 0.47, u[4]));
    notes.backup = ease(0.36, 0.41, u[4]);
    notes.write = ease(0.58, 0.64, u[4]);
    notes.logs = ease(0.78, 0.84, u[4]);

    // 5. spray, drifting apart into three pools
    let pools = line(u[5], [-0.01, 0], [0.16, 0.36], [0.38, 0.5]);
    if (u[5] > 0.52) pools = Math.max(pools, line(u[5], [0.52, 0.5], [0.78, 0.88], [1, 1.02]));
    P['5'].p.set(pools, 0.05, 0.5, 0.8);
    spray.material.uniforms.uT.value = ramp(0.08, 0.74, u[5]);
    spray.material.uniforms.uFade.value = 1 - 0.72 * ease(0.62, 0.8, u[5]);
    spray.visible = u[5] > 0.05 && u[5] < 1.4;
    notes.pos = notes.neu = notes.neg = ease(0.64, 0.7, u[5]);

    // 6. the loop that goes on drawing itself, and two pools in true proportion
    const loop = line(u[6], [0.07, 0], [0.42, 1], [1.1, 1.55]);
    const running = loop > 1 ? clock * 0.045 * ease(1, 1.08, loop) : 0;
    P['6r'].p.set(u[6] < 0 ? -1 : loop + running, 0.012, 0.1, 1);
    const growth = line(u[6], [-0.01, 0], [0.07, 0.3], [0.4, 0.34], [0.62, 0.66], [0.76, 0.72], [1, 1.02]);
    P['6'].p.set(growth, 0.03, 0.4, 0.9);
    notes.june = notes.nov = ease(0.6, 0.65, u[6]);

    // 7. the line ends; the seal comes down
    P['7'].p.set(line(u[7], [-0.01, 0], [0.52, 1.04]), 0.01, 0.3, 1);
    P.seal.q.z = u[CONTACT] > PRESS ? 1 : 0;
    for (const { beat } of marks) P['m' + beat].q.z = u[beat] > SIGN ? 1.05 : 0;
    poseStone(u);
    return notes;
  }

  // draws only the patches near the camera
  function cull(x, y, reach) {
    for (const { mesh, rect } of Object.values(P)) {
      const [left, bottom, w, h] = rect;
      mesh.visible = Math.abs(left + w / 2 - x) < reach + w / 2 && Math.abs(bottom + h / 2 - y) < reach + h / 2;
    }
    const pressed = P['3e'].mesh.visible || (P['4b'].mesh.visible && P['4b'].q.y < 0);
    stage.pose.uPress.value = pressed ? 1 : 0;
  }

  const setPointScale = (px) => (spray.material.uniforms.uPxU.value = px);
  return { scene, textures: ink.textures, pose, cull, setPointScale };
}
