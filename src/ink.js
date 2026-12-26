// The ink itself. Every patch was painted once, offline (bake/). Here it is replayed:
// a point is dry paper, wet or dry ink depending only on when the ink reached it.
// Everything is drawn into one screen-sized buffer: R pigment, G water film, B paper height, A cinnabar.
import * as THREE from 'three';

export const PAPER = { tNor: { value: null } };

const quad = new THREE.PlaneGeometry(1, 1);
quad.translate(0.5, 0.5, 0);

const vert = /* glsl */ `
  precision highp float;
  in vec3 position;
  uniform mat4 uVP;
  uniform vec4 uRect;
  uniform float uScale;
  out vec2 vUv;
  out vec2 vW;
  void main() {
    vUv = position.xy;
    vec2 c = uRect.xy + uRect.zw * 0.5, q = (position.xy - 0.5) * uRect.zw * uScale;
    vW = c + q;
    gl_Position = uVP * vec4(vW, 0.0, 1.0);
  }
`;
const frag = /* glsl */ `
  precision highp float;
  in vec2 vUv;
  in vec2 vW;
  out vec4 o;
  uniform sampler2D tD, tT, tNor;
  uniform vec4 uP, uQ;
  uniform float uLoop, uTimed, uKind;
  uniform vec2 uPx;
  // arrival time, blended between pixels. Where two strokes cross, the older one wins
  float arrival(vec2 uv) {
    vec2 s = vec2(textureSize(tT, 0)), q = uv * s - 0.5;
    ivec2 i = ivec2(floor(q)), m = ivec2(s) - 1;
    vec2 f = fract(q);
    float a = texelFetch(tT, clamp(i, ivec2(0), m), 0).r,
          b = texelFetch(tT, clamp(i + ivec2(1, 0), ivec2(0), m), 0).r,
          c = texelFetch(tT, clamp(i + ivec2(0, 1), ivec2(0), m), 0).r,
          d = texelFetch(tT, clamp(i + 1, ivec2(0), m), 0).r;
    float lo = min(min(a, b), min(c, d)), hi = max(max(a, b), max(c, d));
    return hi - lo > 0.05 ? lo : mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  void main() {
    vec4 f = texture(tNor, vW * 0.611 + 0.13), g = texture(tNor, vW / 5.5);
    vec2 uv = vUv + (f.xy - 0.5) * uPx * 2.2; // fibres pull the edge about, finer than the painting's own pixels
    float d = texture(tD, uv).r;
    d = d * d * 3.0;
    d *= 1.0 + (f.b - 0.45) * -0.25;
    if (d < 0.004) {
      o = vec4(0.0);
      return;
    }
    float t = uTimed > 0.5 ? (arrival(vUv) * 255.0 - 2.0) / 250.0 + (g.a - 0.4) * 0.008 : 0.0;
    float tau = uP.x, age, on;
    if (uLoop > 0.5) {
      age = tau - t;
      on = step(0.0, age);
      age = mod(age, 1.0);
      d *= mix(0.42, 1.0, exp(-age * 1.5));
      on *= smoothstep(0.0, uP.y, age) + step(1.0, tau) * (1.0 - smoothstep(0.0, uP.y, age)) * 0.42;
    } else {
      age = tau - t;
      on = smoothstep(0.0, uP.y, age);
    }
    if (uTimed > 0.5 && t > 0.994) on *= step(1.02, tau);
    float body = smoothstep(0.10, 0.62, d);
    float wet = on * exp(-max(age, 0.0) / uP.z) * body * uP.w;
    float wa = uQ.x - t, won = smoothstep(0.0, uP.y, wa) * step(t, 0.99),
          water = won * exp(-max(wa, 0.0) / 0.55) * smoothstep(0.05, 0.4, d) * step(0.001, uQ.x);
    d *= on * uQ.w;
    o = uKind < 0.5   ? vec4(d, wet * uQ.w + water * 0.8 * (1.0 - on), 0.0, 0.0)
        : uKind < 1.5 ? vec4(0.0, 0.0, uQ.y * smoothstep(0.0, 0.9, texture(tD, vUv).r), 0.0)
                      : vec4(0.0, 0.0, 0.0, d * uQ.z);
  }
`;

const ADD = {
  transparent: true,
  depthTest: false,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneFactor,
};

async function loadMap(url, mips) {
  const b = await createImageBitmap(await (await fetch(url)).blob(), {
    imageOrientation: 'flipY',
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const t = new THREE.Texture(b);
  t.format = THREE.RedFormat;
  t.flipY = false;
  t.unpackAlignment = 1;
  t.generateMipmaps = mips;
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.anisotropy = mips ? 8 : 1;
  t.needsUpdate = true;
  return t;
}
// how a patch is written into the ink buffer
const KIND = { pigment: 0, relief: 1, cinnabar: 2 };

// Loads painted patches by name. Each is a density map (-d) and, if it is drawn over time, an arrival time map (-t).
export async function loadInk(names, uVP) {
  const base = import.meta.env.BASE_URL + 'ink/';
  const textures = {};
  const load = async (file, mips) => (textures[file] = await loadMap(`${base}${file}.webp`, mips));
  const untimed = /^(seal|mark|.3e)$/;
  await Promise.all(names.flatMap((n) => [load(n + '-d', true), ...(untimed.test(n) ? [] : [load(n + '-t', false)])]));

  const scene = new THREE.Scene();
  const patches = {};
  // rect: left, bottom, width, height on the long sheet
  const add = (key, source, rect, kind) => {
    const density = textures[source + '-d'];
    const time = textures[source + '-t'];
    const uniforms = {
      uVP,
      tD: { value: density },
      tT: { value: time || density },
      tNor: PAPER.tNor,
      uRect: { value: new THREE.Vector4(...rect) },
      uScale: { value: 1 },
      uP: { value: new THREE.Vector4(0, 0.012, 0.25, 1) }, // how far the ink has got, softness of its front, drying time, wetness
      uQ: { value: new THREE.Vector4(0, 0, 0, 1) }, // clear water front, relief depth, cinnabar strength, pigment strength
      uLoop: { value: 0 },
      uKind: { value: KIND[kind] },
      uTimed: { value: time ? 1 : 0 },
      uPx: { value: new THREE.Vector2(1 / density.image.width, 1 / density.image.height) },
    };
    const mesh = new THREE.Mesh(
      quad,
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: vert,
        fragmentShader: frag,
        ...ADD,
        uniforms,
      }),
    );
    mesh.frustumCulled = false;
    scene.add(mesh);
    const scale = (x) => (uniforms.uScale.value = x);
    patches[key] = { mesh, rect, uniforms, p: uniforms.uP.value, q: uniforms.uQ.value, scale };
  };
  return { scene, patches, add, textures };
}

// the first drop: a round pool that is drawn out into the first letter
export function makeDrop(uVP) {
  const m = new THREE.Mesh(
    quad,
    new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: vert,
      ...ADD,
      uniforms: {
        uVP,
        uRect: { value: new THREE.Vector4() },
        uScale: { value: 1 },
        tNor: PAPER.tNor,
        uA: { value: new THREE.Vector4(0, 0, 0, 0) },
      },
      fragmentShader: `
  precision highp float;
  in vec2 vUv;
  in vec2 vW;
  out vec4 o;
  uniform sampler2D tNor;
  uniform vec4 uA;
  uniform vec4 uRect;
  void main() {
    vec2 q = (vUv - 0.5) * uRect.zw;
    vec4 g = texture(tNor, vW / 5.5), f = texture(tNor, vW * 0.611 + 0.13);
    float r = length(q), a = atan(q.y, q.x),
          R = uA.x * (1.0 + 0.035 * sin(a * 2.0 + 1.0) + 0.018 * sin(a * 3.0 + 2.0) + 0.01 * sin(a * 7.0));
    float e = r - R - (g.a - 0.4) * 0.035 - (f.a - 0.4) * 0.012;
    float in0 = smoothstep(0.012, -0.012, e), halo = exp(-max(e, 0.0) / 0.035) * 0.14 * step(0.001, uA.x);
    o = vec4((in0 * 1.25 + halo * (1.0 - in0)) * uA.y,
             in0 * uA.z * (1.0 + 1.5 * uA.x * sqrt(max(1.0 - r * r / max(R * R, 1e-4), 0.0))), 0.0, 0.0);
  }
`,
    }),
  );
  m.frustumCulled = false;
  return m;
}

// a million reviews: a spray that drifts into three pools
export function makeSpray(uVP, N, S) {
  const g = new THREE.BufferGeometry();
  const a = new Float32Array(N * 4); // start, place in the cloud
  const b = new Float32Array(N * 4); // place in the pool, size, strength
  const c = new Float32Array(N * 4); // four random numbers
  let s = 7;
  const R = () => (s = (s * 16807) % 2147483647) / 2147483647; // the same spray every time
  const G = () => Math.sqrt(-2 * Math.log(R() + 1e-9)) * Math.cos(6.2832 * R());
  const cloud = () => {
    for (;;) {
      const x = S.box[0] + S.box[2] * (0.5 + G() * 0.21),
        y = S.box[1] + S.box[3] * (0.5 + G() * 0.2);
      if (x > S.box[0] && x < S.box[0] + S.box[2] && y > S.box[1] && y < S.box[1] + S.box[3]) return [x, y];
    }
  };
  for (let i = 0; i < N; i++) {
    const k = i % 3,
      D = S.pools[k],
      r = Math.sqrt(R()) * (0.78 + Math.abs(G()) * 0.16) * S.r,
      an = R() * 6.2832,
      sz = 0.008 + 0.024 * R() ** 5 + (R() < 0.006 ? 0.03 : 0);
    a.set([S.src[0] + G() * 0.12, S.src[1] + G() * 0.06, ...cloud()], i * 4);
    b.set([D[0] + Math.cos(an) * r, D[1] + Math.sin(an) * r, sz, D[2]], i * 4);
    c.set([R(), R(), R(), R()], i * 4);
  }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  g.setAttribute('a', new THREE.BufferAttribute(a, 4));
  g.setAttribute('b', new THREE.BufferAttribute(b, 4));
  g.setAttribute('c', new THREE.BufferAttribute(c, 4));
  const m = new THREE.Points(
    g,
    new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      ...ADD,
      uniforms: { uVP, uT: { value: 0 }, uFade: { value: 1 }, uPxU: { value: 1 } },
      vertexShader: `
  precision highp float;
  in vec4 a, b, c;
  uniform mat4 uVP;
  uniform float uT, uFade, uPxU;
  out vec3 vK;
  float ss(float x, float y, float t) {
    t = clamp((t - x) / (y - x), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
  }
  void main() {
    float e = clamp((uT - 0.02 - c.x * 0.14) / 0.22, 0.0, 1.0);
    float o = 1.0 - pow(1.0 - e, 3.0);
    vec2 m = mix(a.xy, a.zw, o);
    m.y += sin(o * 3.1416) * (0.6 + c.y * 1.2) * (1.0 - o);
    float s = ss(0.34 + c.z * 0.16, 0.62 + c.w * 0.22, uT);
    vec2 d = b.xy - a.zw;
    m += vec2(-d.y, d.x) * sin(s * 3.1416) * (c.y - 0.35) * 0.28;
    m = mix(m, b.xy + (m - a.zw), s);
    gl_Position = uVP * vec4(m, 0.0, 1.0);
    float sz = b.z * (1.0 + s * 0.3);
    gl_PointSize = max(1.6, sz * uPxU / gl_Position.w * 2.0 * 1.5);
    vK = vec3(mix(0.95, 0.95 * b.w, s) * step(0.001, e) * uFade * min(1.0, sz * uPxU / gl_Position.w * 1.8),
              exp(-uT * 3.0), c.x);
  }
`,
      fragmentShader: `
  precision highp float;
  in vec3 vK;
  out vec4 o;
  void main() {
    vec2 q = gl_PointCoord * 2.0 - 1.0;
    float m = smoothstep(0.78, 0.5, length(q * vec2(1.0, 1.0 + vK.z * 0.4)));
    o = vec4(m * vK.x, m * vK.x * vK.y * 0.08, 0.0, 0.0);
  }
`,
    }),
  );
  m.frustumCulled = false;
  return m;
}
