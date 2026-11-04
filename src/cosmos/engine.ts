/**
 * Cosmos engine: a lightweight, dependency-free WebGL scene (spiral galaxy + starfield + nebula).
 * It has no DOM dependency, so it runs either in a Web Worker on an OffscreenCanvas
 * (preferred: zero main-thread cost) or on the main thread as a fallback. See ./index.ts.
 */

type Scene = {
  tilt: number; // camera tilt in radians (0 = edge-on, PI/2 = face-on)
  roll: number;
  dist: number;
  offset: [number, number]; // screen-space offset of the galaxy (clip units)
  mobileOffset: [number, number];
  mobileDist: number; // distance multiplier in portrait layouts
  speed: number;
  glow: number;
};

const SCENES: Record<string, Scene> = {
  home: { tilt: 1.02, roll: -0.42, dist: 8.2, offset: [0.5, 0.06], mobileOffset: [0.05, 0.52], mobileDist: 1.25, speed: 1, glow: 1 },
  research: { tilt: 0.3, roll: -0.16, dist: 9.4, offset: [0.48, 0.26], mobileOffset: [0.5, 0.74], mobileDist: 1.5, speed: 0.8, glow: 0.8 },
  about: { tilt: 0.75, roll: 0.35, dist: 11.5, offset: [0.5, 0.28], mobileOffset: [0.55, 0.72], mobileDist: 1.35, speed: 0.7, glow: 0.75 },
  contact: { tilt: 1.25, roll: 0.2, dist: 10, offset: [0.64, 0.08], mobileOffset: [0.55, 0.74], mobileDist: 1.4, speed: 0.6, glow: 0.7 },
};

/* ---------------- math ---------------- */
type Mat4 = Float32Array;
const mul = (a: Mat4, b: Mat4): Mat4 => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
};
const ident = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const rotX = (t: number) => { const m = ident(), c = Math.cos(t), s = Math.sin(t); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; };
const rotY = (t: number) => { const m = ident(), c = Math.cos(t), s = Math.sin(t); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; };
const rotZ = (t: number) => { const m = ident(), c = Math.cos(t), s = Math.sin(t); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; };
const trans = (x: number, y: number, z: number) => { const m = ident(); m[12] = x; m[13] = y; m[14] = z; return m; };
const persp = (fovy: number, aspect: number, near: number, far: number) => {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far), m = new Float32Array(16);
  m[0] = f / aspect; m[5] = f; m[10] = (far + near) * nf; m[11] = -1; m[14] = 2 * far * near * nf;
  return m;
};

/* ---------------- shaders ---------------- */
const POINT_VS = `
attribute vec4 aData;   // x: radius, y: angle, z: height, w: size
attribute vec4 aColor;  // rgb, a: seed
uniform mat4 uView, uProj;
uniform vec2 uOffset;
uniform float uTime, uSpin, uScale, uGain;
varying vec3 vColor;
void main() {
  float a = aData.y + uSpin;
  float r = aData.x * (1.0 + 0.012 * sin(uTime * 0.6 + aColor.a * 50.0));
  vec3 p = vec3(cos(a) * r, aData.z, sin(a) * r);
  vec4 mv = uView * vec4(p, 1.0);
  gl_Position = uProj * mv;
  gl_Position.xy += uOffset * gl_Position.w;
  float size = aData.w * uScale / max(-mv.z, 0.1);
  float twinkle = 0.78 + 0.22 * sin(uTime * (0.8 + aColor.a * 2.0) + aColor.a * 80.0);
  // sub-pixel points fade instead of shimmering
  float fade = clamp(size, 0.0, 1.0);
  gl_PointSize = max(size, 1.0);
  vColor = aColor.rgb * twinkle * fade * uGain;
}`;

const POINT_FS = `
precision mediump float;
varying vec3 vColor;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r2 = dot(d, d) * 4.0;
  if (r2 > 1.0) discard;
  float core = exp(-r2 * 5.5);
  float halo = (1.0 - r2) * 0.18;
  gl_FragColor = vec4(vColor * (core + halo), 1.0);
}`;

const NEB_VS = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const NEB_FS = `
precision mediump float;
uniform vec2 uRes, uCenter;
uniform float uTime, uGlow, uScale;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.02 + vec2(3.1, 1.7); a *= 0.5; }
  return v;
}
void main() {
  vec2 p = (gl_FragCoord.xy - uCenter) / uRes.y;
  float t = uTime * 0.012;
  float d = length(p) / uScale;
  float n = fbm(p * 1.7 + vec2(t, -t * 0.7));
  float m = fbm(p * 3.4 + n * 1.6 - vec2(t * 1.4, t * 0.4));
  vec3 base = vec3(0.020, 0.024, 0.059);
  vec3 violet = vec3(0.30, 0.17, 0.62);
  vec3 blue = vec3(0.07, 0.18, 0.48);
  vec3 rose = vec3(0.55, 0.20, 0.42);
  vec3 neb = mix(blue, violet, smoothstep(0.3, 0.75, m));
  neb = mix(neb, rose, smoothstep(0.62, 0.9, n) * 0.45);
  float mask = pow(n, 2.4) * smoothstep(2.4, 0.15, d);
  vec3 col = base + neb * mask * 0.85;
  // warm core glow
  col += vec3(1.0, 0.72, 0.45) * (exp(-d * d * 9.0) * 0.32 + exp(-d * 2.4) * 0.08) * uGlow;
  // vignette
  vec2 uv = gl_FragCoord.xy / uRes;
  col *= 0.72 + 0.28 * smoothstep(1.1, 0.25, length(uv - 0.5));
  // subtle dithering to avoid banding
  col += (hash(gl_FragCoord.xy + t) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}`;

/* ---------------- geometry ---------------- */
function gauss() {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

type RGB = [number, number, number];
const mix3 = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const CORE: RGB = [1.0, 0.82, 0.6];
const WARM: RGB = [1.0, 0.6, 0.55];
const VIOLET: RGB = [0.62, 0.5, 1.0];
const BLUE: RGB = [0.45, 0.65, 1.0];
const HOT: RGB = [0.85, 0.92, 1.0];

/** Galaxy particles, generated in random order so any prefix is a uniform subset. */
function buildGalaxy(count: number) {
  const data = new Float32Array(count * 4);
  const color = new Float32Array(count * 4);
  const R = 5.2, ARMS = 3;
  for (let i = 0; i < count; i++) {
    let r: number, a: number, h: number, size: number, c: RGB, gain: number;
    const roll = Math.random();
    if (roll < 0.16) {
      // bulge
      r = Math.abs(gauss()) * 0.55;
      a = Math.random() * Math.PI * 2;
      h = gauss() * 0.22 * (1 - Math.min(r / 1.2, 1)) + gauss() * 0.04;
      c = mix3(CORE, WARM, Math.random() * 0.4);
      size = 0.018 + Math.random() * 0.02;
      gain = 0.42;
    } else if (roll < 0.24) {
      // diffuse halo / inter-arm dust
      r = Math.pow(Math.random(), 0.8) * R * 1.15;
      a = Math.random() * Math.PI * 2;
      h = gauss() * 0.12;
      c = mix3(VIOLET, BLUE, Math.random());
      size = 0.014 + Math.random() * 0.012;
      gain = 0.28;
    } else {
      // spiral arms
      r = Math.pow(Math.random(), 1.25) * R + 0.25;
      const arm = (i % ARMS) * ((Math.PI * 2) / ARMS);
      const spread = 0.42 * (1 - (r / R) * 0.35);
      a = arm + r * 1.08 + gauss() * spread * (0.4 + Math.pow(Math.random(), 2));
      r += gauss() * 0.12;
      h = gauss() * 0.07 * (1.2 - r / R);
      const k = Math.min(Math.max(r / R, 0), 1);
      c = k < 0.35 ? mix3(CORE, VIOLET, k / 0.35) : mix3(VIOLET, BLUE, (k - 0.35) / 0.65);
      if (Math.random() < 0.05) c = HOT;
      if (Math.random() < 0.025) c = WARM;
      size = 0.016 + Math.random() * 0.02;
      gain = 0.5;
    }
    if (Math.random() < 0.012) { size *= 3.2; gain *= 1.4; } // a few bright stars
    data.set([Math.abs(r), a, h, size], i * 4);
    color.set([c[0] * gain, c[1] * gain, c[2] * gain, Math.random()], i * 4);
  }
  return { data, color };
}

/** Distant stars on a shell around the camera. */
function buildStars(count: number) {
  const data = new Float32Array(count * 4);
  const color = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const u = Math.random() * 2 - 1, phi = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    const rad = 30 + Math.random() * 30;
    // stored as polar so the same shader can draw them (radius in xz-plane, angle, height)
    const x = s * Math.cos(phi) * rad, z = s * Math.sin(phi) * rad, y = u * rad;
    data.set([Math.hypot(x, z), Math.atan2(z, x), y, 0.06 + Math.pow(Math.random(), 5) * 0.16], i * 4);
    const tint = Math.random();
    const c: RGB = tint < 0.2 ? [1, 0.86, 0.72] : tint < 0.5 ? [0.8, 0.86, 1] : [1, 1, 1];
    const g = 0.35 + Math.random() * 0.55;
    color.set([c[0] * g, c[1] * g, c[2] * g, Math.random()], i * 4);
  }
  return { data, color };
}

/* ---------------- GL helpers ---------------- */
function compile(gl: WebGLRenderingContext, vs: string, fs: string) {
  const prog = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? "shader");
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? "link");
  return prog;
}

function buffer(gl: WebGLRenderingContext, arr: Float32Array) {
  const b = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
  return b;
}

/* ---------------- engine ---------------- */
export type Tier = { particles: number; stars: number; maxDpr: number; nebula: boolean };

export type EngineOptions = {
  scene: string;
  tier: Tier;
  /** "high" | "low" | null: debug override via ?quality= */
  quality: string | null;
  reduced: boolean;
  width: number; // CSS pixels
  height: number;
  dpr: number; // window.devicePixelRatio
  onReady: () => void;
  onFail: () => void;
};

export type Engine = {
  resize(width: number, height: number, dpr: number): void;
  pointer(x: number, y: number): void;
  scroll(progress: number): void;
  setReduced(reduced: boolean): void;
  setActive(active: boolean): void;
};

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

const raf: (cb: (t: number) => void) => number =
  typeof requestAnimationFrame === "function"
    ? (cb) => requestAnimationFrame(cb)
    : (cb) => setTimeout(() => cb(performance.now()), 16) as unknown as number;
const caf: (id: number) => void =
  typeof cancelAnimationFrame === "function" ? (id) => cancelAnimationFrame(id) : (id) => clearTimeout(id);

export function createEngine(canvas: AnyCanvas, opts: EngineOptions): Engine | null {
  const gl = canvas.getContext("webgl", {
    alpha: false, antialias: false, depth: false, stencil: false,
    premultipliedAlpha: false, powerPreference: "low-power", preserveDrawingBuffer: false,
  }) as WebGLRenderingContext | null;
  if (!gl) return null;

  const scene = SCENES[opts.scene] ?? SCENES.home;
  const tier = { ...opts.tier };
  // Software rasterizers (no GPU, blocklisted driver) get a lighter scene at 30 fps.
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const renderer = String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "");
  const software = /swiftshader|llvmpipe|software|basic render/i.test(renderer);
  if (opts.quality !== "high" && (software || opts.quality === "low")) {
    tier.particles = Math.min(tier.particles, 24000);
    tier.maxDpr = 1;
  }
  const minFrameMs = opts.quality !== "high" && software ? 1000 / 30 - 2 : 0;

  let pointProg: WebGLProgram, nebProg: WebGLProgram;
  try {
    pointProg = compile(gl, POINT_VS, POINT_FS);
    nebProg = compile(gl, NEB_VS, NEB_FS);
  } catch {
    return null;
  }

  const galaxy = buildGalaxy(tier.particles);
  const stars = buildStars(tier.stars);
  const gBufs = { data: buffer(gl, galaxy.data), color: buffer(gl, galaxy.color) };
  const sBufs = { data: buffer(gl, stars.data), color: buffer(gl, stars.color) };
  const quad = buffer(gl, new Float32Array([-1, -1, 3, -1, -1, 3]));

  const P = {
    aData: gl.getAttribLocation(pointProg, "aData"),
    aColor: gl.getAttribLocation(pointProg, "aColor"),
    uView: gl.getUniformLocation(pointProg, "uView"),
    uProj: gl.getUniformLocation(pointProg, "uProj"),
    uOffset: gl.getUniformLocation(pointProg, "uOffset"),
    uTime: gl.getUniformLocation(pointProg, "uTime"),
    uSpin: gl.getUniformLocation(pointProg, "uSpin"),
    uScale: gl.getUniformLocation(pointProg, "uScale"),
    uGain: gl.getUniformLocation(pointProg, "uGain"),
  };
  const N = {
    aPos: gl.getAttribLocation(nebProg, "aPos"),
    uRes: gl.getUniformLocation(nebProg, "uRes"),
    uCenter: gl.getUniformLocation(nebProg, "uCenter"),
    uTime: gl.getUniformLocation(nebProg, "uTime"),
    uGlow: gl.getUniformLocation(nebProg, "uGlow"),
    uScale: gl.getUniformLocation(nebProg, "uScale"),
  };

  const FOV = (55 * Math.PI) / 180;
  let cssW = opts.width, cssH = opts.height, deviceDpr = opts.dpr;
  let dpr = Math.min(deviceDpr || 1, tier.maxDpr);
  let drawCount = tier.particles;
  let width = 0, height = 0, proj = ident();
  let reduced = opts.reduced;

  function applySize() {
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (w === width && h === height) return;
    width = canvas.width = w;
    height = canvas.height = h;
    gl!.viewport(0, 0, w, h);
    proj = persp(FOV, w / h, 0.1, 200);
  }

  const ptr = { x: 0, y: 0, tx: 0, ty: 0 };
  let scrollNow = 0, scrollTarget = 0;

  function bindPoints(bufs: { data: WebGLBuffer; color: WebGLBuffer }) {
    gl!.bindBuffer(gl!.ARRAY_BUFFER, bufs.data);
    gl!.enableVertexAttribArray(P.aData);
    gl!.vertexAttribPointer(P.aData, 4, gl!.FLOAT, false, 0, 0);
    gl!.bindBuffer(gl!.ARRAY_BUFFER, bufs.color);
    gl!.enableVertexAttribArray(P.aColor);
    gl!.vertexAttribPointer(P.aColor, 4, gl!.FLOAT, false, 0, 0);
  }

  function render(time: number) {
    applySize();
    const t = time / 1000;
    const still = reduced;
    if (!still) {
      ptr.x += (ptr.tx - ptr.x) * 0.04;
      ptr.y += (ptr.ty - ptr.y) * 0.04;
    }
    scrollNow += (scrollTarget - scrollNow) * (still ? 1 : 0.08);

    const portrait = width / height < 0.85;
    const off = portrait ? scene.mobileOffset : scene.offset;
    const sc = Math.min(scrollNow, 1.6);
    const dist = scene.dist * (portrait ? scene.mobileDist : 1) + sc * 2.4;
    const tilt = scene.tilt + sc * 0.22 + ptr.y * 0.06;
    const orient = mul(rotZ(scene.roll + ptr.x * 0.03), mul(rotX(tilt), rotY(ptr.x * 0.12)));
    const view = mul(trans(0, 0, -dist), orient);
    const offset: [number, number] = [off[0], off[1] + sc * 0.18];
    const spin = still ? 0.6 : t * 0.035 * scene.speed;
    const pxScale = height / (2 * Math.tan(FOV / 2));
    const fade = Math.max(0.35, 1 - sc * 0.4);

    gl!.disable(gl!.BLEND);
    if (tier.nebula) {
      gl!.useProgram(nebProg);
      gl!.bindBuffer(gl!.ARRAY_BUFFER, quad);
      gl!.enableVertexAttribArray(N.aPos);
      gl!.vertexAttribPointer(N.aPos, 2, gl!.FLOAT, false, 0, 0);
      gl!.uniform2f(N.uRes, width, height);
      gl!.uniform2f(N.uCenter, ((offset[0] + 1) / 2) * width, ((offset[1] + 1) / 2) * height);
      gl!.uniform1f(N.uTime, still ? 0 : t);
      gl!.uniform1f(N.uGlow, scene.glow * fade);
      gl!.uniform1f(N.uScale, 8.2 / dist);
      gl!.drawArrays(gl!.TRIANGLES, 0, 3);
      gl!.disableVertexAttribArray(N.aPos);
    } else {
      gl!.clearColor(0.02, 0.024, 0.059, 1);
      gl!.clear(gl!.COLOR_BUFFER_BIT);
    }

    gl!.enable(gl!.BLEND);
    gl!.blendFunc(gl!.ONE, gl!.ONE);
    gl!.useProgram(pointProg);
    gl!.uniformMatrix4fv(P.uProj, false, proj);
    gl!.uniform1f(P.uTime, still ? 0 : t);
    gl!.uniform1f(P.uScale, pxScale);

    // distant stars: rotation only, slow drift
    gl!.uniformMatrix4fv(P.uView, false, mul(orient, rotY(still ? 0 : t * 0.004)));
    gl!.uniform2f(P.uOffset, 0, 0);
    gl!.uniform1f(P.uSpin, 0);
    gl!.uniform1f(P.uGain, 1);
    bindPoints(sBufs);
    gl!.drawArrays(gl!.POINTS, 0, tier.stars);

    // galaxy
    gl!.uniformMatrix4fv(P.uView, false, view);
    gl!.uniform2f(P.uOffset, offset[0], offset[1]);
    gl!.uniform1f(P.uSpin, spin);
    gl!.uniform1f(P.uGain, fade * (tier.particles / drawCount) ** 0.5 * (60000 / tier.particles) ** 0.35);
    bindPoints(gBufs);
    gl!.drawArrays(gl!.POINTS, 0, drawCount);
  }

  // ---- loop: pause when inactive, adaptive quality ----
  let id = 0, running = false, active = true;
  let last = 0, ema = 16, frames = 0, degradeSteps = 0;

  function frame(now: number) {
    id = raf(frame);
    if (minFrameMs && last && now - last < minFrameMs) return;
    const dt = last ? now - last : 16;
    last = now;
    ema = ema * 0.94 + Math.min(dt, 100) * 0.06;
    if (++frames > 90 && ema > (minFrameMs ? 40 : 24) && degradeSteps < 3) {
      degradeSteps++;
      frames = 0;
      drawCount = Math.max(6000, Math.floor(drawCount * 0.6));
      dpr = Math.max(1, dpr - 0.25);
    }
    render(now);
  }
  function update() {
    if (reduced || !active) {
      running = false;
      caf(id);
      if (reduced) render(0);
    } else if (!running) {
      running = true;
      last = 0;
      id = raf(frame);
    }
  }

  canvas.addEventListener("webglcontextlost", (e: Event) => {
    e.preventDefault();
    active = false;
    update();
    opts.onFail();
  });

  render(0);
  update();
  opts.onReady();

  return {
    resize(w, h, d) {
      cssW = w; cssH = h;
      if (d !== deviceDpr) {
        deviceDpr = d;
        dpr = Math.min(d || 1, tier.maxDpr);
      }
      if (!running) render(0);
    },
    pointer(x, y) { ptr.tx = x; ptr.ty = y; },
    scroll(p) {
      scrollTarget = p;
      if (reduced) render(0);
    },
    setReduced(r) { reduced = r; update(); },
    setActive(a) { active = a; update(); },
  };
}
