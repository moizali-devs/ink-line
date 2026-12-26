// The seal: a block of pale veined stone, polished, that comes down on the paper and is lifted off again.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const TALL = 1.75; // height of the block over its width

export function makeStone(S) {
  const g = new RoundedBoxGeometry(1, 1, TALL, 6, 0.055);
  g.translate(0, 0, TALL / 2);
  const m = new THREE.Mesh(
    g,
    new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {
        uVP: S.uVP,
        uL: { value: S.L },
        uEye: { value: S.cam.position },
        uFocus: S.pose.uFocus,
        uA: { value: new THREE.Vector4(0, 0, 0, 1) },
        uR: { value: new THREE.Vector2(1, 0) },
        uTip: { value: 0 },
        tFace: { value: null },
      },
      vertexShader: `
  #define TALL ${TALL}
  precision highp float;
  in vec3 position, normal;
  uniform mat4 uVP;
  uniform vec4 uA;
  uniform vec2 uR;
  uniform float uTip;
  out vec3 vP, vN, vW;
  mat3 r() {
    float c = cos(uTip), s = -sin(uTip);
    return mat3(uR.x, uR.y, 0.0, -uR.y, uR.x, 0.0, 0.0, 0.0, 1.0) * mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
  }
  void main() {
    vP = position;
    vN = r() * normal;
    vec3 q = r() * (position - vec3(0.0, 0.0, uTip > 0.0 ? TALL * 0.5 : 0.0));
    vW = q * uA.w + uA.xyz +
         vec3(0.0, 0.0, uA.w * (uTip > 0.0 ? mix(TALL * 0.5, 0.5, uTip / 1.5708) + 0.22 * sin(uTip * 2.0) : 0.0));
    gl_Position = uVP * vec4(vW, 1.0);
  }
`,
      fragmentShader: `
  precision highp float;
  in vec3 vP, vN, vW;
  out vec4 o;
  uniform vec3 uL, uEye;
  uniform vec2 uFocus;
  uniform vec4 uA;
  uniform float uTip;
  uniform sampler2D tFace;
  ${S.ROOM}
  float h(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float n(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h(i), h(i + vec3(1, 0, 0)), f.x), mix(h(i + vec3(0, 1, 0)), h(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(h(i + vec3(0, 0, 1)), h(i + vec3(1, 0, 1)), f.x),
                   mix(h(i + vec3(0, 1, 1)), h(i + vec3(1, 1, 1)), f.x), f.y),
               f.z);
  }
  float fb(vec3 p) {
    float a = 0.0, w = 0.5;
    for (int i = 0; i < 5; i++) {
      a += n(p) * w;
      p = p * 2.07 + 7.1;
      w *= 0.5;
    }
    return a;
  }
  void main() {
    vec3 N = normalize(vN), E = normalize(uEye - vW);
    vec3 q = vP * vec3(2.1, 2.1, 1.5) + 3.0;
    float w = fb(q), v = abs(fb(q * 1.3 + w * 2.2 + 9.0) - 0.47), v2 = abs(fb(q * 2.6 - w * 1.8 + 21.0) - 0.48);
    vec3 alb = mix(vec3(0.60, 0.61, 0.605), vec3(0.80, 0.805, 0.80), smoothstep(0.25, 0.7, w));
    alb = mix(alb, vec3(0.27, 0.285, 0.30), exp(-v * 34.0) * 0.62 * smoothstep(0.3, 0.6, fb(q * 0.8 + 4.0)));
    alb = mix(alb, vec3(0.92), exp(-v2 * 60.0) * 0.3);
    float face = smoothstep(0.02, 0.0, vP.z), cut = 0.0;
    if (vP.z < 0.03) {
      float d = texture(tFace, vP.xy * 0.86 + 0.5).r;
      cut = smoothstep(0.12, 0.5, d);
      alb = mix(alb * vec3(0.80, 0.52, 0.47), vec3(0.62, 0.062, 0.035), cut);
    }
    float ndl = dot(N, uL), key = max((ndl + 0.28) / 1.28, 0.0), up = N.z * 0.5 + 0.5;
    float z = max(vW.z, 0.0) / uA.w;
    float ao = mix(0.42, 1.0, smoothstep(0.0, 0.55, z));
    vec3 c = alb * (key * vec3(1.42, 1.41, 1.38) + mix(vec3(0.30, 0.30, 0.305) * ao, vec3(0.36, 0.375, 0.39), up));
    c += alb * 0.05 * (1.0 - abs(dot(N, E))); // light travels a little way into the stone
    float fr = 0.04 + 0.96 * pow(1.0 - max(dot(N, E), 0.0), 5.0);
    vec3 R = reflect(-E, normalize(N + (vec3(n(q * 9.0), n(q * 9.0 + 5.0), n(q * 9.0 + 9.0)) - 0.5) * 0.015));
    vec3 rm = R.z < 0.0 ? vec3(0.62) * smoothstep(0.0, 0.4, z - R.z * 0.2) : room(R);
    c = mix(c, rm, fr);
    c *= mix(1.0, 0.72 + 0.28 * cut, face);
    float d = length(vW - uEye);
    o = vec4(c, clamp(uFocus.y * (d - uFocus.x) / d, -1.0, 1.0));
  }
`,
    }),
  );
  m.frustumCulled = false;
  m.visible = false;
  const s = new THREE.Scene();
  s.add(m);
  const u = m.material.uniforms,
    P = S.pose;
  return {
    scene: s,
    // the carvings of the big and the small seal
    face(big, small) {
      this.big = big;
      this.small = small;
    },
    // x, y, height above the paper, width, turn, strength of its shadow, and how far it has been tipped on its side
    set(x, y, z, w, a, k = 1, tip = 0) {
      u.uTip.value = (tip * Math.PI) / 2;
      u.tFace.value = w > 1.5 ? this.big : this.small;
      m.visible = true;
      u.uA.value.set(x, y, z, w);
      u.uR.value.set(Math.cos(a), Math.sin(a));
      P.uStone.value.set(x, y, z, w / 2);
      P.uStoneR.value.set((TALL + (1 - TALL) * tip) * w, Math.cos(a), Math.sin(a), k);
      P.uStoneY.value = (w / 2) * (1 + (TALL - 1) * tip);
    },
    hide() {
      m.visible = false;
      P.uStone.value.w = 0;
    },
  };
}
