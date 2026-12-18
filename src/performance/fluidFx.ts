import * as T from 'three';
import type { Bubble } from '../types/piano';

// Real-time 2D incompressible Navier-Stokes GPU fluid simulation
// (Advection -> Curl -> Vorticity Confinement -> Divergence -> Jacobi Pressure
// -> Gradient Subtraction -> Dye Advection) + curl-turbulent luminous particles
// + separable HDR bloom, tailored for piano key-hit flares & swirling smoke.

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const SPLAT_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uTarget;
  uniform float uAspect;
  uniform vec2 uPoint;
  uniform vec3 uColor;
  uniform float uRadius;

  void main() {
    vec2 p = vUv - uPoint;
    p.x *= uAspect;
    float splat = exp(-dot(p, p) / max(1e-6, uRadius));
    vec3 base = texture2D(uTarget, vUv).xyz;
    gl_FragColor = vec4(base + splat * uColor, 1.0);
  }
`;

const ADVECTION_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uVelocity;
  uniform sampler2D uSource;
  uniform vec2 uTexelSize;
  uniform float uDt;
  uniform float uDissipation;
  uniform float uBuoyancy;

  void main() {
    vec2 vel = texture2D(uVelocity, vUv).xy;
    vec2 coord = vUv - uDt * vel * uTexelSize;
    vec4 res = texture2D(uSource, coord);
    // Gentle upward thermal buoyancy for rising smoke wisps
    res.y += uBuoyancy * uDt;
    float decay = 1.0 + uDissipation * uDt;
    gl_FragColor = vec4(res.rgb / decay, 1.0);
  }
`;

const DYE_ADVECTION_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uVelocity;
  uniform sampler2D uSource;
  uniform vec2 uTexelSize;
  uniform float uDt;
  uniform float uDissipation;

  void main() {
    vec2 vel = texture2D(uVelocity, vUv).xy;
    vec2 coord = vUv - uDt * vel * uTexelSize;
    vec3 res = texture2D(uSource, coord).rgb;
    float decay = 1.0 + uDissipation * uDt;
    // Fade smoothly near top edge so smoke never pools at ceiling
    float topFade = 1.0 - smoothstep(0.88, 1.0, vUv.y);
    gl_FragColor = vec4((res / decay) * mix(0.92, 1.0, topFade), 1.0);
  }
`;

const CURL_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uVelocity;
  uniform vec2 uTexelSize;

  void main() {
    float L = texture2D(uVelocity, vUv - vec2(uTexelSize.x, 0.0)).y;
    float R = texture2D(uVelocity, vUv + vec2(uTexelSize.x, 0.0)).y;
    float T = texture2D(uVelocity, vUv + vec2(0.0, uTexelSize.y)).x;
    float B = texture2D(uVelocity, vUv - vec2(0.0, uTexelSize.y)).x;
    float vorticity = R - L - T + B;
    gl_FragColor = vec4(0.5 * vorticity, 0.0, 0.0, 1.0);
  }
`;

const VORTICITY_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uVelocity;
  uniform sampler2D uCurl;
  uniform vec2 uTexelSize;
  uniform float uCurlStrength;
  uniform float uDt;

  void main() {
    float L = texture2D(uCurl, vUv - vec2(uTexelSize.x, 0.0)).x;
    float R = texture2D(uCurl, vUv + vec2(uTexelSize.x, 0.0)).x;
    float T = texture2D(uCurl, vUv + vec2(0.0, uTexelSize.y)).x;
    float B = texture2D(uCurl, vUv - vec2(0.0, uTexelSize.y)).x;
    float C = texture2D(uCurl, vUv).x;

    vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
    force /= length(force) + 1e-4;
    force *= uCurlStrength * C;
    force.y *= -1.0;

    vec2 vel = texture2D(uVelocity, vUv).xy + force * uDt;
    vel = clamp(vel, vec2(-900.0), vec2(900.0));
    gl_FragColor = vec4(vel, 0.0, 1.0);
  }
`;

const DIVERGENCE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uVelocity;
  uniform vec2 uTexelSize;

  void main() {
    float L = texture2D(uVelocity, vUv - vec2(uTexelSize.x, 0.0)).x;
    float R = texture2D(uVelocity, vUv + vec2(uTexelSize.x, 0.0)).x;
    float T = texture2D(uVelocity, vUv + vec2(0.0, uTexelSize.y)).y;
    float B = texture2D(uVelocity, vUv - vec2(0.0, uTexelSize.y)).y;
    vec2 C = texture2D(uVelocity, vUv).xy;
    if (vUv.x - uTexelSize.x < 0.0) L = -C.x;
    if (vUv.x + uTexelSize.x > 1.0) R = -C.x;
    if (vUv.y + uTexelSize.y > 1.0) T = -C.y;
    if (vUv.y - uTexelSize.y < 0.0) B = -C.y;
    float div = 0.5 * (R - L + T - B);
    gl_FragColor = vec4(div, 0.0, 0.0, 1.0);
  }
`;

const PRESSURE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uPressure;
  uniform sampler2D uDivergence;
  uniform vec2 uTexelSize;

  void main() {
    float L = texture2D(uPressure, vUv - vec2(uTexelSize.x, 0.0)).x;
    float R = texture2D(uPressure, vUv + vec2(uTexelSize.x, 0.0)).x;
    float T = texture2D(uPressure, vUv + vec2(0.0, uTexelSize.y)).x;
    float B = texture2D(uPressure, vUv - vec2(0.0, uTexelSize.y)).x;
    float div = texture2D(uDivergence, vUv).x;
    float p = (L + R + B + T - div) * 0.25;
    gl_FragColor = vec4(p, 0.0, 0.0, 1.0);
  }
`;

const GRADIENT_SUBTRACT_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uPressure;
  uniform sampler2D uVelocity;
  uniform vec2 uTexelSize;

  void main() {
    float L = texture2D(uPressure, vUv - vec2(uTexelSize.x, 0.0)).x;
    float R = texture2D(uPressure, vUv + vec2(uTexelSize.x, 0.0)).x;
    float T = texture2D(uPressure, vUv + vec2(0.0, uTexelSize.y)).x;
    float B = texture2D(uPressure, vUv - vec2(0.0, uTexelSize.y)).x;
    vec2 vel = texture2D(uVelocity, vUv).xy;
    vel -= vec2(R - L, T - B);
    gl_FragColor = vec4(vel, 0.0, 1.0);
  }
`;

const BLUR_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uTex;
  uniform vec2 uDir;

  void main() {
    vec3 sum = texture2D(uTex, vUv).rgb * 0.227027;
    sum += texture2D(uTex, vUv + uDir * 1.384615).rgb * 0.316216;
    sum += texture2D(uTex, vUv - uDir * 1.384615).rgb * 0.316216;
    sum += texture2D(uTex, vUv + uDir * 3.230769).rgb * 0.070270;
    sum += texture2D(uTex, vUv - uDir * 3.230769).rgb * 0.070270;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

const DISPLAY_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uDye;
  uniform sampler2D uBloom;
  uniform float uTime;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      vec2 i0 = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float n = mix(
        mix(hash21(i0), hash21(i0 + vec2(1.0, 0.0)), f.x),
        mix(hash21(i0 + vec2(0.0, 1.0)), hash21(i0 + vec2(1.0, 1.0)), f.x),
        f.y
      );
      v += a * n;
      p *= 2.04;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dye = texture2D(uDye, vUv).rgb;
    vec3 bloom = texture2D(uBloom, vUv).rgb;

    // Fine wispy noise modulation gives smoke plumes delicate organic filament detail
    float wisp = 0.68 + 0.52 * fbm(vec2(vUv.x * 18.0, vUv.y * 10.0 - uTime * 0.65));
    vec3 smoke = dye * wisp;

    // Subtle shimmering plasma edge right along the top of the keyboard (vUv.y = 0)
    float edgeNoise = fbm(vec2(vUv.x * 26.0 + uTime * 0.55, uTime * 0.4));
    float edgeBand = exp(-vUv.y * (54.0 - 16.0 * edgeNoise));
    float coreLine = exp(-vUv.y * 170.0);
    vec3 plasma = vec3(0.95, 0.34, 0.72) * edgeBand * (0.18 + 0.22 * edgeNoise)
                + vec3(1.0, 0.88, 0.96) * coreLine * 0.28;

    // Restrained, airy fluid + soft bloom so smoke complements rather than overwhelms
    vec3 hdr = smoke * 0.58 + bloom * 0.52 + plasma;

    // Gentle highlight roll-off (no harsh white-out clipping)
    vec3 col = hdr / (1.0 + hdr * 0.85);
    float alpha = clamp(max(col.r, max(col.g, col.b)) * 0.95, 0.0, 0.82);
    gl_FragColor = vec4(col, alpha);
  }
`;

const PARTICLE_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  varying float vAlpha;
  varying vec3 vColor;
  uniform float uPixelRatio;

  void main() {
    vAlpha = aAlpha;
    vColor = aColor;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = aSize * uPixelRatio;
  }
`;

const PARTICLE_FRAG = /* glsl */ `
  precision highp float;
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r2 = dot(d, d);
    if (r2 > 0.25) discard;
    float core = exp(-r2 * 26.0);
    float halo = exp(-r2 * 8.0) * 0.55;
    vec3 col = mix(vColor, vec3(1.0, 0.94, 0.98), core * 0.75);
    gl_FragColor = vec4(col * (core + halo) * vAlpha, (core + halo) * vAlpha);
  }
`;

// GPU Instanced Three.js Falling Note Bars with subtle self-emission
// and shimmering internal ice-crystal glittering effect.
const NOTE_VERT = /* glsl */ `
  attribute vec4 aRect;      // centerX, centerY, width, height in [0..1] (with glow pad)
  attribute vec3 aColor;
  attribute vec3 aMeta;      // barWidthPx, barHeightPx, seed
  varying vec2 vLocalUv;     // -0.5..0.5 across padded quad
  varying vec3 vColor;
  varying vec3 vMeta;
  varying vec2 vPadPx;

  uniform vec2 uViewport;

  void main() {
    vLocalUv = uv - 0.5;
    vColor = aColor;
    vMeta = aMeta;
    vPadPx = aRect.zw * uViewport;
    vec2 pos01 = aRect.xy + vLocalUv * aRect.zw;
    vec2 ndc = pos01 * 2.0 - 1.0;
    gl_Position = vec4(ndc, 0.0, 1.0);
  }
`;

const NOTE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vLocalUv;
  varying vec3 vColor;
  varying vec3 vMeta;
  varying vec2 vPadPx;
  uniform float uTime;

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
  }

  // Procedural crystalline micro-facet layer locked to the bar's local pixel space
  float crystalLayer(vec2 localPx, float cellSize, float seed, float speedScale) {
    vec2 cell = floor(localPx / cellSize);
    vec2 f = fract(localPx / cellSize) - 0.5;
    float r1 = hash21(cell + seed * 13.7);
    if (r1 < 0.42) return 0.0;
    float r2 = hash21(cell * 1.73 + seed * 29.1);
    float r3 = hash21(cell * 2.41 + seed * 7.3);

    vec2 offset = (vec2(r1, r2) - 0.5) * 0.52;
    vec2 d = f - offset;

    float speed = (2.1 + r2 * 3.4) * speedScale;
    float phase = r3 * 6.2831853;
    float wave = sin(uTime * speed + phase);
    // Sharp intermittent shimmer (时隐时现)
    float twinkle = pow(max(0.0, wave), 7.0);
    if (twinkle < 0.01) return 0.0;

    // Diamond crystal core + crisp 4-point star glint
    float diamond = exp(-(abs(d.x) + abs(d.y)) * 9.5);
    float star = exp(-abs(d.x) * 28.0) * exp(-abs(d.y) * 6.5)
               + exp(-abs(d.y) * 28.0) * exp(-abs(d.x) * 6.5);
    return (diamond * 0.85 + star * 0.55) * twinkle;
  }

  void main() {
    vec2 pPx = vLocalUv * vPadPx;
    vec2 halfBar = vMeta.xy * 0.5;
    float radius = min(min(halfBar.x, halfBar.y), 8.0);
    float dist = sdRoundedBox(pPx, halfBar, radius);

    // Subtle soft outer emission around each falling note bar
    float outerGlow = exp(-max(0.0, dist) * 0.17) * 0.28;
    float inside = 1.0 - smoothstep(-0.7, 0.7, dist);

    // Smooth vertical pastel gradient (lighter top -> rich core -> deeper base)
    float vy = clamp((pPx.y + halfBar.y) / max(1.0, vMeta.y), 0.0, 1.0);
    vec3 topCol = mix(vColor, vec3(1.0), 0.32);
    vec3 botCol = vColor * 0.86;
    vec3 baseCol = mix(botCol, topCol, vy);

    // Subtle frosted-crystal inner edge & left glass highlight
    float edgeHighlight = smoothstep(-2.4, 0.0, dist) * inside * 0.24;
    float leftSheen = smoothstep(-halfBar.x, -halfBar.x * 0.1, pPx.x);
    leftSheen = (1.0 - leftSheen) * 0.22 * inside;

    // Internal shimmering ice-crystal micro-glitter (two scales for depth)
    vec2 crystalCoord = pPx + vec2(0.0, halfBar.y);
    float g1 = crystalLayer(crystalCoord, 7.5, vMeta.z, 1.0);
    float g2 = crystalLayer(crystalCoord + vec2(3.7, 5.1), 12.5, vMeta.z + 41.3, 0.78);
    float glitter = clamp(g1 + g2 * 0.85, 0.0, 1.6);

    // Slight cool-white crystalline tint on sparkle peaks
    vec3 glitterCol = mix(vec3(0.92, 0.97, 1.0), vec3(1.0), 0.65) * glitter * 1.15;

    vec3 body = baseCol + vec3(edgeHighlight + leftSheen) + glitterCol;
    vec3 glow = vColor * outerGlow;

    vec3 finalCol = mix(glow, body, inside);
    float alpha = clamp(max(inside * 0.94, outerGlow), 0.0, 1.0);
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(finalCol, alpha);
  }
`;

type DoubleFBO = {
  read: T.WebGLRenderTarget;
  write: T.WebGLRenderTarget;
  swap(): void;
  dispose(): void;
};

function makeFBO(w: number, h: number): T.WebGLRenderTarget {
  return new T.WebGLRenderTarget(w, h, {
    type: T.HalfFloatType,
    format: T.RGBAFormat,
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
    wrapS: T.ClampToEdgeWrapping,
    wrapT: T.ClampToEdgeWrapping
  });
}

function makeDoubleFBO(w: number, h: number): DoubleFBO {
  const fbo: DoubleFBO = {
    read: makeFBO(w, h),
    write: makeFBO(w, h),
    swap() {
      const tmp = fbo.read;
      fbo.read = fbo.write;
      fbo.write = tmp;
    },
    dispose() {
      fbo.read.dispose();
      fbo.write.dispose();
    }
  };
  return fbo;
}

const MAX_PARTICLES = 900;
const MAX_NOTES = 256;
const NOTE_GLOW_PAD_PX = 14;

export function createFluidFx(canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: false,
    powerPreference: 'high-performance'
  });
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = false;

  const simW = 256;
  const simH = 144;
  const dyeW = 512;
  const dyeH = 288;
  const bloomW = 192;
  const bloomH = 108;

  const velocity = makeDoubleFBO(simW, simH);
  const pressure = makeDoubleFBO(simW, simH);
  const dye = makeDoubleFBO(dyeW, dyeH);
  const curl = makeFBO(simW, simH);
  const divergence = makeFBO(simW, simH);
  const bloomA = makeFBO(bloomW, bloomH);
  const bloomB = makeFBO(bloomW, bloomH);

  const quadScene = new T.Scene();
  const quadCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeom = new T.PlaneGeometry(2, 2);

  const makeMat = (fragmentShader: string, uniforms: Record<string, T.IUniform>) =>
    new T.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false
    });

  const splatMat = makeMat(SPLAT_FRAG, {
    uTarget: { value: null },
    uAspect: { value: 16 / 9 },
    uPoint: { value: new T.Vector2() },
    uColor: { value: new T.Vector3() },
    uRadius: { value: 0.001 }
  });
  const advectVelMat = makeMat(ADVECTION_FRAG, {
    uVelocity: { value: null },
    uSource: { value: null },
    uTexelSize: { value: new T.Vector2(1 / simW, 1 / simH) },
    uDt: { value: 0.016 },
    uDissipation: { value: 0.45 },
    uBuoyancy: { value: 18.0 }
  });
  const advectDyeMat = makeMat(DYE_ADVECTION_FRAG, {
    uVelocity: { value: null },
    uSource: { value: null },
    uTexelSize: { value: new T.Vector2(1 / dyeW, 1 / dyeH) },
    uDt: { value: 0.016 },
    uDissipation: { value: 2.15 }
  });
  const curlMat = makeMat(CURL_FRAG, {
    uVelocity: { value: null },
    uTexelSize: { value: new T.Vector2(1 / simW, 1 / simH) }
  });
  const vorticityMat = makeMat(VORTICITY_FRAG, {
    uVelocity: { value: null },
    uCurl: { value: null },
    uTexelSize: { value: new T.Vector2(1 / simW, 1 / simH) },
    uCurlStrength: { value: 38.0 },
    uDt: { value: 0.016 }
  });
  const divergenceMat = makeMat(DIVERGENCE_FRAG, {
    uVelocity: { value: null },
    uTexelSize: { value: new T.Vector2(1 / simW, 1 / simH) }
  });
  const pressureMat = makeMat(PRESSURE_FRAG, {
    uPressure: { value: null },
    uDivergence: { value: null },
    uTexelSize: { value: new T.Vector2(1 / simW, 1 / simH) }
  });
  const gradSubMat = makeMat(GRADIENT_SUBTRACT_FRAG, {
    uPressure: { value: null },
    uVelocity: { value: null },
    uTexelSize: { value: new T.Vector2(1 / simW, 1 / simH) }
  });
  const blurMat = makeMat(BLUR_FRAG, {
    uTex: { value: null },
    uDir: { value: new T.Vector2() }
  });
  const displayMat = makeMat(DISPLAY_FRAG, {
    uDye: { value: null },
    uBloom: { value: null },
    uTime: { value: 0 }
  });
  displayMat.transparent = true;
  displayMat.blending = T.AdditiveBlending;

  const quad = new T.Mesh(quadGeom, splatMat);
  quadScene.add(quad);

  const blit = (mat: T.ShaderMaterial, target: T.WebGLRenderTarget | null) => {
    quad.material = mat;
    renderer.setRenderTarget(target);
    renderer.render(quadScene, quadCam);
  };

  // GPU luminous ember particles swirling upward from key hits
  const pPos = new Float32Array(MAX_PARTICLES * 3);
  const pVel = new Float32Array(MAX_PARTICLES * 2);
  const pLife = new Float32Array(MAX_PARTICLES);
  const pMaxLife = new Float32Array(MAX_PARTICLES);
  const pSize = new Float32Array(MAX_PARTICLES);
  const pAlpha = new Float32Array(MAX_PARTICLES);
  const pColor = new Float32Array(MAX_PARTICLES * 3);
  const pSeed = new Float32Array(MAX_PARTICLES);
  let pCursor = 0;

  const pGeom = new T.BufferGeometry();
  pGeom.setAttribute('position', new T.BufferAttribute(pPos, 3));
  pGeom.setAttribute('aSize', new T.BufferAttribute(pSize, 1));
  pGeom.setAttribute('aAlpha', new T.BufferAttribute(pAlpha, 1));
  pGeom.setAttribute('aColor', new T.BufferAttribute(pColor, 3));

  const pMat = new T.ShaderMaterial({
    vertexShader: PARTICLE_VERT,
    fragmentShader: PARTICLE_FRAG,
    uniforms: { uPixelRatio: { value: 1 } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: T.AdditiveBlending
  });
  const particleScene = new T.Scene();
  const particleCam = new T.OrthographicCamera(0, 1, 1, 0, -1, 1);
  const points = new T.Points(pGeom, pMat);
  points.frustumCulled = false;
  particleScene.add(points);

  // GPU Instanced Three.js falling note bars with subtle emission & ice-crystal glitter
  const nRect = new Float32Array(MAX_NOTES * 4);
  const nColor = new Float32Array(MAX_NOTES * 3);
  const nMeta = new Float32Array(MAX_NOTES * 3);
  const noteBaseGeom = new T.PlaneGeometry(1, 1);
  const noteGeom = new T.InstancedBufferGeometry();
  noteGeom.index = noteBaseGeom.index;
  noteGeom.attributes.position = noteBaseGeom.attributes.position;
  noteGeom.attributes.uv = noteBaseGeom.attributes.uv;
  const nRectAttr = new T.InstancedBufferAttribute(nRect, 4);
  const nColorAttr = new T.InstancedBufferAttribute(nColor, 3);
  const nMetaAttr = new T.InstancedBufferAttribute(nMeta, 3);
  noteGeom.setAttribute('aRect', nRectAttr);
  noteGeom.setAttribute('aColor', nColorAttr);
  noteGeom.setAttribute('aMeta', nMetaAttr);
  noteGeom.instanceCount = 0;

  const noteMat = new T.ShaderMaterial({
    vertexShader: NOTE_VERT,
    fragmentShader: NOTE_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uViewport: { value: new T.Vector2(1920, 820) }
    },
    transparent: true,
    depthTest: false,
    depthWrite: false
  });
  const noteScene = new T.Scene();
  const noteCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const noteMesh = new T.Mesh(noteGeom, noteMat);
  noteMesh.frustumCulled = false;
  noteScene.add(noteMesh);

  let width = 0;
  let height = 0;
  let aspect = 16 / 9;
  let elapsed = 0;
  const tmpColor = new T.Color();

  function splat(nx: number, ny: number, vx: number, vy: number, colorHex: string, strength = 1) {
    splatMat.uniforms.uAspect.value = aspect;
    splatMat.uniforms.uPoint.value.set(nx, ny);

    // Velocity splat
    splatMat.uniforms.uTarget.value = velocity.read.texture;
    splatMat.uniforms.uColor.value.set(vx, vy, 0);
    splatMat.uniforms.uRadius.value = 0.00055 * (0.85 + 0.3 * strength);
    blit(splatMat, velocity.write);
    velocity.swap();

    // Delicate pastel-tinted dye splat matching each note's color
    tmpColor.set(colorHex);
    const r = T.MathUtils.lerp(tmpColor.r, 1.0, 0.22) * 0.52 * strength;
    const g = T.MathUtils.lerp(tmpColor.g, 0.5, 0.18) * 0.44 * strength;
    const b = T.MathUtils.lerp(tmpColor.b, 0.9, 0.22) * 0.54 * strength;

    splatMat.uniforms.uTarget.value = dye.read.texture;
    splatMat.uniforms.uColor.value.set(r, g, b);
    splatMat.uniforms.uRadius.value = 0.00032 * (0.85 + 0.25 * strength);
    blit(splatMat, dye.write);
    dye.swap();
  }

  function emitParticles(nx: number, colorHex: string, count: number, strength = 1) {
    tmpColor.set(colorHex);
    const cr = T.MathUtils.lerp(tmpColor.r, 1.0, 0.35);
    const cg = T.MathUtils.lerp(tmpColor.g, 0.78, 0.3);
    const cb = T.MathUtils.lerp(tmpColor.b, 0.96, 0.35);

    for (let k = 0; k < count; k++) {
      const idx = pCursor;
      pCursor = (pCursor + 1) % MAX_PARTICLES;
      pPos[idx * 3] = nx + (Math.random() - 0.5) * 0.012;
      pPos[idx * 3 + 1] = Math.random() * 0.012;
      pPos[idx * 3 + 2] = 0;
      pVel[idx * 2] = (Math.random() - 0.5) * 0.075;
      pVel[idx * 2 + 1] = (0.11 + Math.random() * 0.22) * (0.75 + 0.35 * strength);
      pMaxLife[idx] = 0.65 + Math.random() * 0.95;
      pLife[idx] = pMaxLife[idx];
      pSize[idx] = (1.8 + Math.random() * 3.4) * (0.8 + 0.25 * strength);
      pAlpha[idx] = 0.65;
      pSeed[idx] = Math.random() * 100;
      pColor[idx * 3] = cr;
      pColor[idx * 3 + 1] = cg;
      pColor[idx * 3 + 2] = cb;
    }
  }

  function stepParticles(dt: number) {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const life = pLife[i];
      if (life <= 0) {
        pAlpha[i] = 0;
        continue;
      }
      const nextLife = life - dt;
      pLife[i] = nextLife;
      if (nextLife <= 0) {
        pAlpha[i] = 0;
        continue;
      }
      const seed = pSeed[i];
      const y = pPos[i * 3 + 1];
      // Curl-like swirling turbulence so embers dance inside the fluid smoke plumes
      const swirlX = Math.sin(elapsed * 2.8 + y * 14.0 + seed) * 0.22;
      const swirlY = Math.cos(elapsed * 2.1 + pPos[i * 3] * 18.0 + seed) * 0.05;
      pVel[i * 2] = pVel[i * 2] * 0.96 + swirlX * dt;
      pVel[i * 2 + 1] = pVel[i * 2 + 1] * 0.985 + (0.04 + swirlY) * dt;
      pPos[i * 3] += pVel[i * 2] * dt;
      pPos[i * 3 + 1] += pVel[i * 2 + 1] * dt;
      const ratio = nextLife / pMaxLife[i];
      pAlpha[i] = Math.sin(Math.min(1, ratio) * Math.PI * 0.85) * 0.58;
    }
    pGeom.attributes.position.needsUpdate = true;
    pGeom.attributes.aSize.needsUpdate = true;
    pGeom.attributes.aAlpha.needsUpdate = true;
    pGeom.attributes.aColor.needsUpdate = true;
  }

  return {
    resize(w: number, h: number) {
      if (w === width && h === height) return;
      width = w;
      height = h;
      aspect = w / Math.max(1, h);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h, false);
      pMat.uniforms.uPixelRatio.value = dpr;
      noteMat.uniforms.uViewport.value.set(w, h);
    },
    setNotes(bubbles: Bubble[], w: number, pianoY: number) {
      if (w <= 0 || pianoY <= 0) {
        noteGeom.instanceCount = 0;
        return;
      }
      const count = Math.min(MAX_NOTES, bubbles.length);
      let out = 0;
      for (let i = 0; i < count; i++) {
        const b = bubbles[i];
        // Clip bottom cleanly at pianoY (y=0 in WebGL UV space)
        const topPx = b.y;
        const botPx = Math.min(b.y + b.height, pianoY);
        const hPx = botPx - topPx;
        if (hPx <= 0.5) continue;

        const wPx = b.width;
        const padW = wPx + NOTE_GLOW_PAD_PX * 2;
        const padH = hPx + NOTE_GLOW_PAD_PX * 2;
        const cx = (b.x + wPx * 0.5) / w;
        // Convert screen Y (top=0, bottom=pianoY) to WebGL UV (bottom=0, top=1)
        const cy = 1 - (topPx + hPx * 0.5) / pianoY;

        const r4 = out * 4;
        nRect[r4] = cx;
        nRect[r4 + 1] = cy;
        nRect[r4 + 2] = padW / w;
        nRect[r4 + 3] = padH / pianoY;

        tmpColor.set(b.color);
        const c3 = out * 3;
        nColor[c3] = tmpColor.r;
        nColor[c3 + 1] = tmpColor.g;
        nColor[c3 + 2] = tmpColor.b;

        nMeta[c3] = wPx;
        nMeta[c3 + 1] = hPx;
        nMeta[c3 + 2] = (b.keyboardRectIndex + 1) * 1.37 + Math.round(b.height) * 0.017;
        out++;
      }
      noteGeom.instanceCount = out;
      nRectAttr.needsUpdate = true;
      nColorAttr.needsUpdate = true;
      nMetaAttr.needsUpdate = true;
    },
    triggerKey(nx: number, colorHex: string, intensity = 1) {
      const jitterX = (Math.random() - 0.5) * 75;
      const jetY = (165 + Math.random() * 110) * (0.7 + 0.4 * intensity);
      splat(nx, 0.01, jitterX, jetY, colorHex, intensity * 0.85);
      emitParticles(nx, colorHex, Math.round(4 + 4 * intensity), intensity);
    },
    sustainKey(nx: number, colorHex: string) {
      // Gentle simmering wisp while a key is held
      splat(nx, 0.008, (Math.random() - 0.5) * 28, 55, colorHex, 0.14);
      if (Math.random() > 0.78) emitParticles(nx, colorHex, 1, 0.35);
    },
    render(dtSec: number) {
      const dt = Math.min(0.033, Math.max(0.004, dtSec));
      elapsed += dt;

      // Subtle ambient shimmer jets along keyboard edge so the stage always breathes
      if (Math.random() > 0.55) {
        const rx = Math.random();
        splat(rx, 0.005, (Math.random() - 0.5) * 28, 42, '#f5007a', 0.09);
      }

      // 1. Curl & Vorticity Confinement
      curlMat.uniforms.uVelocity.value = velocity.read.texture;
      blit(curlMat, curl);

      vorticityMat.uniforms.uVelocity.value = velocity.read.texture;
      vorticityMat.uniforms.uCurl.value = curl.texture;
      vorticityMat.uniforms.uDt.value = dt;
      blit(vorticityMat, velocity.write);
      velocity.swap();

      // 2. Divergence
      divergenceMat.uniforms.uVelocity.value = velocity.read.texture;
      blit(divergenceMat, divergence);

      // 3. Pressure Jacobi solver (14 iterations — fast and cleanly incompressible)
      pressureMat.uniforms.uDivergence.value = divergence.texture;
      for (let i = 0; i < 14; i++) {
        pressureMat.uniforms.uPressure.value = pressure.read.texture;
        blit(pressureMat, pressure.write);
        pressure.swap();
      }

      // 4. Gradient subtraction
      gradSubMat.uniforms.uPressure.value = pressure.read.texture;
      gradSubMat.uniforms.uVelocity.value = velocity.read.texture;
      blit(gradSubMat, velocity.write);
      velocity.swap();

      // 5. Advect velocity & dye
      advectVelMat.uniforms.uVelocity.value = velocity.read.texture;
      advectVelMat.uniforms.uSource.value = velocity.read.texture;
      advectVelMat.uniforms.uDt.value = dt;
      blit(advectVelMat, velocity.write);
      velocity.swap();

      advectDyeMat.uniforms.uVelocity.value = velocity.read.texture;
      advectDyeMat.uniforms.uSource.value = dye.read.texture;
      advectDyeMat.uniforms.uDt.value = dt;
      blit(advectDyeMat, dye.write);
      dye.swap();

      // 6. Separable HDR Bloom on the dye buffer (2 blur passes)
      blurMat.uniforms.uTex.value = dye.read.texture;
      blurMat.uniforms.uDir.value.set(1.8 / bloomW, 0);
      blit(blurMat, bloomA);
      blurMat.uniforms.uTex.value = bloomA.texture;
      blurMat.uniforms.uDir.value.set(0, 1.8 / bloomH);
      blit(blurMat, bloomB);
      blurMat.uniforms.uTex.value = bloomB.texture;
      blurMat.uniforms.uDir.value.set(3.0 / bloomW, 0);
      blit(blurMat, bloomA);
      blurMat.uniforms.uTex.value = bloomA.texture;
      blurMat.uniforms.uDir.value.set(0, 3.0 / bloomH);
      blit(blurMat, bloomB);

      // 7. Composite fluid + bloom + swirling particles + Three.js ice-crystal note bars
      stepParticles(dt);
      renderer.setRenderTarget(null);
      renderer.clear(true, false, false);
      displayMat.uniforms.uDye.value = dye.read.texture;
      displayMat.uniforms.uBloom.value = bloomB.texture;
      displayMat.uniforms.uTime.value = elapsed;
      blit(displayMat, null);
      if (noteGeom.instanceCount > 0) {
        noteMat.uniforms.uTime.value = elapsed;
        renderer.render(noteScene, noteCam);
      }
      renderer.render(particleScene, particleCam);
    },
    dispose() {
      velocity.dispose();
      pressure.dispose();
      dye.dispose();
      curl.dispose();
      divergence.dispose();
      bloomA.dispose();
      bloomB.dispose();
      quadGeom.dispose();
      pGeom.dispose();
      noteBaseGeom.dispose();
      noteGeom.dispose();
      [
        splatMat,
        advectVelMat,
        advectDyeMat,
        curlMat,
        vorticityMat,
        divergenceMat,
        pressureMat,
        gradSubMat,
        blurMat,
        displayMat,
        pMat,
        noteMat
      ].forEach((m) => m.dispose());
      renderer.dispose();
    }
  };
}
