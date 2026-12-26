// The photograph: paper in low daylight, wet ink that mirrors a window, a lens with a real focal plane.
import * as THREE from 'three';
import { PAPER } from './ink.js';

const FS = `
  precision highp float;
  in vec3 position;
  out vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;
const tri = new THREE.BufferGeometry();
tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const pass = (fragmentShader, uniforms) => {
  const m = new THREE.Mesh(
    tri,
    new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FS,
      fragmentShader: 'precision highp float; in vec2 vUv; out vec4 o;' + fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
    }),
  );
  m.frustumCulled = false;
  const s = new THREE.Scene();
  s.add(m);
  return { s, u: uniforms };
};

// the room, as wet ink and polished stone see it:
// one tall window, the glow around it, a pale ceiling, a darker room behind the viewer
const ROOM = `
  vec3 room(vec3 d) {
    vec3 w = uL, u = normalize(cross(vec3(0.0, 0.0, 1.0), w)), v = cross(w, u);
    float z = dot(d, w);
    vec2 q = vec2(dot(d, u), dot(d, v)) / max(z, 0.001);
    vec2 a = abs(q) - vec2(0.26, 0.34);
    float win = smoothstep(0.035, -0.035, max(a.x, a.y)) * step(0.0, z),
          bar = smoothstep(0.008, 0.026, abs(q.x)) * smoothstep(0.008, 0.026, abs(q.y - 0.09));
    float g = max(z, 0.0);
    return vec3(0.20, 0.205, 0.215) * (0.35 + 0.65 * smoothstep(-0.6, 0.9, d.y)) +
           vec3(1.0, 1.02, 1.06) * pow(g, 5.0) * 1.5 + vec3(24.0, 24.5, 25.4) * win * mix(0.3, 1.0, bar);
  }
`;
const V = (v) => ({ value: v });

export function stage(canvas) {
  const r = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
    stencil: false,
    depth: false,
  });
  r.autoClear = false;
  r.info.autoReset = false;
  r.outputColorSpace = THREE.LinearSRGBColorSpace;
  const cam = new THREE.PerspectiveCamera(26, 1, 1, 400),
    flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    uVP = V(new THREE.Matrix4());
  const rt = (type = THREE.HalfFloatType, format = THREE.RGBAFormat, depth = false) =>
    new THREE.WebGLRenderTarget(4, 4, {
      type,
      format,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: depth,
      generateMipmaps: false,
    });
  // G ink buffer, F1 and F2 water film, C the lit picture with focus in its alpha
  const G = rt(),
    F1 = rt(THREE.HalfFloatType, THREE.RedFormat),
    F2 = rt(THREE.HalfFloatType, THREE.RedFormat),
    C = rt(THREE.HalfFloatType, THREE.RGBAFormat, true);
  const L = new THREE.Vector3(-0.55, 0.66, 0.42).normalize();
  // one direction of a Gaussian blur. The first pass also turns the ink buffer into "how much wet surface is here"
  const blur = (read, source) =>
    pass(
      `
  uniform sampler2D t;
  uniform vec2 d;
  float read(vec2 p) {
    vec4 g = texture(t, p);
    return ${read};
  }
  void main() {
    float s = read(vUv) * 0.1964;
    for (int i = 1; i < 7; i++) {
      float w = exp(-float(i * i) / 9.0) * 0.1964;
      vec2 q = d * float(i);
      s += (read(vUv + q) + read(vUv - q)) * w;
    }
    o = vec4(s, 0.0, 0.0, 1.0);
  }
`,
      { t: V(source.texture), d: V(new THREE.Vector2()) },
    );
  const B1 = blur('max(smoothstep(0.04, 0.24, g.r + g.a), g.g)', G),
    B2 = blur('g.r', F1);
  const uPose = {
    uSheet: V(new THREE.Vector4()),
    uStone: V(new THREE.Vector4(0, 0, 0, 0)),
    uStoneR: V(new THREE.Vector4()),
    uStoneY: V(1),
    uPress: V(0),
  };
  const S = pass(
    /* glsl */ `
  uniform sampler2D tG, tF, tNor;
  uniform mat4 uVP, uInv;
  uniform vec3 uEye, uL;
  uniform vec4 uSheet, uStone, uStoneR;
  uniform float uStoneY, uPress;
  uniform vec2 uFocus;
  uniform vec3 uGlow;
  uniform float uFilm;
  vec2 sc(vec2 p) {
    vec4 c = uVP * vec4(p, 0.0, 1.0);
    return c.xy / c.w * 0.5 + 0.5;
  }
  float edge(vec2 p) {
    vec2 a = p - uSheet.xy, b = uSheet.zw - p;
    return min(min(a.x, a.y), min(b.x, b.y));
  }
  ${ROOM}
  void main() {
    vec4 n0 = uInv * vec4(vUv * 2.0 - 1.0, -1.0, 1.0), n1 = uInv * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    vec3 a = n0.xyz / n0.w, b = n1.xyz / n1.w, dir = normalize(b - a);
    float k = -a.z / min(dir.z, -1e-4);
    vec3 P = a + dir * k;
    vec2 p = P.xy;
    vec3 E = -dir;
    float dist = length(P - uEye);
    vec4 g = texture(tG, vUv);
    vec4 t0 = texture(tNor, p / 5.5), t1 = texture(tNor, p * 0.611 + 0.13), t2 = texture(tNor, p / 47.0 + 0.31);
    float near = clamp(22.0 / dist - 0.35, 0.0, 1.0);
    vec2 sl = (t0.xy - 0.5) * 0.62 + (t1.xy - 0.5) * 0.34 * near +
              (t2.xy - 0.5) * 0.16; // tooth, fibres, and the slow cockle of a sheet that has been wet
    float e = 0.022, sh = 0.0;
    if (uPress > 0.5) {
      float hx = texture(tG, sc(p + vec2(e, 0.0))).b, hy = texture(tG, sc(p + vec2(0.0, e))).b,
            hx0 = texture(tG, sc(p - vec2(e, 0.0))).b, hy0 = texture(tG, sc(p - vec2(0.0, e))).b;
      vec2 em = vec2(hx - hx0, hy - hy0) / (2.0 * e) * 0.085;
      sl -= em;
      if (abs(g.b) + abs(hx) + abs(hx0) + abs(hy) + abs(hy0) > 0.002)
        for (int i = 1; i < 6; i++) {
          float s = float(i) * 0.026;
          sh = max(sh, (texture(tG, sc(p + normalize(uL.xy) * s)).b - g.b) * 0.085 - s * 0.40);
        }
      sh = clamp(sh * 26.0, 0.0, 1.0);
    }
    vec3 n = normalize(vec3(sl, 1.0));
    // deckled edge, and the stone the sheet lies on
    float ed = edge(p) + (t0.a - 0.35) * 0.10 + (t1.b - 0.45) * 0.10 + (t2.b - 0.45) * 0.55, w = fwidth(ed) + 0.012,
          sheet = smoothstep(-w, w, ed);
    vec2 ps = p + uL.xy * 0.30;
    float es = edge(ps) + (t2.b - 0.45) * 0.55,
          under = mix(0.42, 1.0, smoothstep(0.22, -0.42, es)) * mix(0.80, 1.0, smoothstep(0.0, -0.12, ed));
    float key = max(dot(n, uL), 0.0) / uL.z, lit = mix(key, 1.0, 0.30);
    lit *= 1.0 - sh * 0.52;
    vec2 q = p - uGlow.xy;
    float fall = mix(0.87, 1.055, exp(-dot(q, q) / (uGlow.z * uGlow.z))); // daylight fades away from the window
    vec3 paper = vec3(0.905, 0.908, 0.905) * (1.0 - 0.045 * t0.a) * (1.0 + (t2.b - 0.5) * 0.05);
    float film = texture(tF, vUv).r, fm = smoothstep(0.03, 0.22, g.g);
    float D = g.r * (1.0 + 0.38 * fm) * (1.0 + 0.05 * (t0.b - 0.5));
    vec3 ink = exp(-D * vec3(3.62, 3.52, 3.36));
    ink = mix(vec3(0.016, 0.0165, 0.018), vec3(1.0), ink);
    float R = g.a * (1.0 + 0.25 * fm);
    vec3 red = exp(-R * vec3(0.24, 3.1, 3.5));
    vec3 alb = paper * ink * red;
    alb *= 1.0 - 0.10 * fm * (1.0 - smoothstep(0.2, 0.8, D));
    vec3 col = alb * lit * fall * mix(vec3(1.012, 1.0, 0.985), vec3(0.95, 0.985, 1.04), clamp(1.2 - key, 0.0, 1.0));
    // dry sumi keeps a faint sheen; wet ink mirrors the room
    vec3 h = normalize(E + uL);
    float sp = pow(max(dot(n, h), 0.0), 26.0) * 0.055 * smoothstep(0.3, 1.1, g.r + g.a * 0.6);
    col += sp * fall;
    if (film > 0.004) {
      vec2 ff = vec2(texture(tF, sc(p + vec2(e, 0.0))).r - texture(tF, sc(p - vec2(e, 0.0))).r,
                     texture(tF, sc(p + vec2(0.0, e))).r - texture(tF, sc(p - vec2(0.0, e))).r) /
                (2.0 * e);
      vec3 wn = normalize(vec3(
          -ff * uFilm + (t0.xy - 0.5) * 0.035 + vec2(sin(p.x * 1.1 + p.y * 0.7), cos(p.y * 1.3 - p.x * 0.5)) * 0.04,
          1.0));
      float c = max(dot(wn, E), 0.0), fr = 0.028 + 0.972 * pow(1.0 - c, 5.0);
      vec3 rd = reflect(-E, wn);
      col = col * (1.0 - fr * fm) + room(rd) * fr * fm * fall;
      float cau = clamp(dot(ff, uL.xy) * 0.02, -0.05, 0.10);
      col += cau * alb * fm;
    }
    // the seal stone: contact shade and the long shadow it throws
    if (uStone.w > 0.0) {
      vec2 hs = vec2(uStone.w, uStoneY), ld = -uL.xy / uL.z * 0.62;
      mat2 ro = mat2(uStoneR.y, -uStoneR.z, uStoneR.z, uStoneR.y);
      vec2 u = ro * (p - uStone.xy), kd = ro * ld * uStoneR.x, u0 = u - ro * ld * uStone.z;
      kd += vec2(1e-4);
      vec2 lo = (u0 - sign(kd) * hs) / kd, hi = (u0 + sign(kd) * hs) / kd;
      float t0s = max(max(lo.x, lo.y), 0.0), gap = (min(min(hi.x, hi.y), 1.0) - t0s) * length(kd),
            far = uStone.z + clamp(t0s, 0.0, 1.0) * uStoneR.x, soft = 0.03 + far * 0.20;
      col *= mix(1.0, 0.46, smoothstep(-soft, soft, gap) * uStoneR.w * mix(1.0, 0.45, clamp(far / 4.0, 0.0, 1.0)));
      vec2 m = abs(u) - hs;
      float d = length(max(m, 0.0));
      col *= 1.0 - 0.55 * exp(-d / (0.10 + uStone.z * 0.5)) * exp(-uStone.z * 1.4) * uStoneR.w;
    }
    vec4 q0 = texture(tNor, p / 5.3 + 0.4);
    vec3 table = vec3(0.50, 0.512, 0.525) * (1.0 + (q0.b - 0.45) * 0.10 + (t2.b - 0.5) * 0.12) * fall * under;
    col = mix(table, col, sheet);
    col += sheet * (1.0 - smoothstep(0.0, 0.07, ed)) * 0.035;
    float coc = uFocus.y * (dist - uFocus.x) / dist;
    o = vec4(col, clamp(coc, -1.0, 1.0));
  }
`,
    {
      tG: V(G.texture),
      tF: V(F2.texture),
      tNor: PAPER.tNor,
      uVP,
      uInv: V(new THREE.Matrix4()),
      uEye: V(cam.position),
      uL: V(L),
      uFocus: V(new THREE.Vector2(10, 0)),
      uGlow: V(new THREE.Vector3(0, 0, 20)),
      uFilm: V(0.055),
      ...uPose,
    },
  );

  // far things blur, near things blur, the ink you are meant to read does not
  const Z = pass(
    /* glsl */ `
  uniform sampler2D t;
  uniform vec2 uPx;
  uniform float uMax, uT;
  float h(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  void main() {
    vec4 c = texture(t, vUv);
    float R = abs(c.a) * uMax;
    vec3 s = c.rgb;
    float n = 1.0;
    if (R > 0.6) {
      float a = h(gl_FragCoord.xy) * 6.2832;
      for (int i = 0; i < 22; i++) {
        float r = sqrt((float(i) + 0.5) / 22.0) * R;
        a += 2.39996;
        vec4 q = texture(t, vUv + vec2(cos(a), sin(a)) * r * uPx);
        float w = smoothstep(0.0, 1.0, abs(q.a) * uMax - r + 1.5) + 0.06;
        s += min(q.rgb, vec3(4.0)) * w;
        n += w;
      }
    }
    s /= n;
    vec2 v = vUv - 0.5;
    s *= 1.0 - dot(v, v) * 0.16;
    s = mix(s, 1.0 - exp(-(s - 0.80) / 0.20) * 0.20, step(0.80, s));
    vec3 g = mix(s * 12.92, 1.055 * pow(max(s, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, s));
    float l = dot(g, vec3(0.33));
    g += (h(gl_FragCoord.xy + uT) - 0.5) * mix(0.020, 0.012, l);
    o = vec4(g, 1.0);
  }
`,
    { t: V(C.texture), uPx: V(new THREE.Vector2()), uMax: V(10), uT: V(0) },
  );

  // paper.webp holds height, fibres and thickness; the slopes are worked out once, on the graphics card
  async function paper() {
    const b = await createImageBitmap(await (await fetch(import.meta.env.BASE_URL + 'ink/paper.webp')).blob(), {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none',
        imageOrientation: 'flipY',
      }),
      t = new THREE.Texture(b);
    t.flipY = false;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    const N = new THREE.WebGLRenderTarget(b.width, b.height, {
      type: THREE.UnsignedByteType,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
      depthBuffer: false,
      anisotropy: 8,
    });
    const m = pass(
      `
  uniform sampler2D t;
  uniform vec2 d;
  void main() {
    vec3 c = texture(t, vUv).rgb;
    float x = texture(t, vUv - vec2(d.x, 0.0)).r - texture(t, vUv + vec2(d.x, 0.0)).r,
          y = texture(t, vUv - vec2(0.0, d.y)).r - texture(t, vUv + vec2(0.0, d.y)).r;
    o = vec4(vec2(x, y) * 0.55 + 0.5, c.r, c.g);
  }
`,
      { t: V(t), d: V(new THREE.Vector2(1 / b.width, 1 / b.height)) },
    );
    r.setRenderTarget(N);
    r.render(m.s, flat);
    r.setRenderTarget(null);
    t.dispose();
    PAPER.tNor.value = N.texture;
  }

  function size(w, h, dpr) {
    r.setPixelRatio(dpr);
    r.setSize(w, h, false);
    const W = canvas.width,
      H = canvas.height;
    [G, C].forEach((x) => x.setSize(W, H));
    [F1, F2].forEach((x) => x.setSize(W >> 1, H >> 1));
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    Z.u.uPx.value.set(1 / W, 1 / H);
  }

  /** px: screen pixels per paper unit at the focus, blur: lens opening, 0..1 */
  function aim(focus, blur, px, time) {
    cam.updateMatrixWorld();
    uVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    S.u.uInv.value.copy(uVP.value).invert();
    S.u.uFocus.value.set(focus, blur * 4.2);
    Z.u.uMax.value = canvas.height * 0.013;
    Z.u.uT.value = time;
    const s = Math.max(0.7, px * 0.0105);
    B1.u.d.value.set(s / canvas.width, 0);
    B2.u.d.value.set(0, s / canvas.height);
  }

  function draw(ink, solid) {
    r.info.reset();
    r.setClearColor(0, 0);
    r.setRenderTarget(G);
    r.clear();
    r.render(ink, cam);
    r.setRenderTarget(F1);
    r.render(B1.s, flat);
    r.setRenderTarget(F2);
    r.render(B2.s, flat);
    r.setRenderTarget(C);
    r.clear();
    r.render(S.s, flat);
    if (solid) r.render(solid, cam);
    r.setRenderTarget(null);
    r.render(Z.s, flat);
  }
  return { ROOM, r, cam, uVP, L, size, aim, draw, paper, pose: S.u };
}
