import * as T from 'three';
import { noteEmission, type Bubble } from '../types/piano';

// High-craft GPU Visual FX Engine combining:
// 1. Pavel Dobryakov's WebGL-Fluid-Simulation pipeline (high-res 1024x512 dye,
//    256x144 velocity, Curl Vorticity Confinement, Pressure decay + 20 Jacobi
//    iterations, buoyant smoke transport, Unity-style soft-knee 4-level
//    mip-pyramid BLOOM, and volumetric 16-tap SUNRAYS) driven by piano key strikes!
// 2. 3-filament Saber fractal crackling electric-arc waveform along the keyboard seam
// 3. Key-hit vertical light-spire impact flares + 3,200 ultra-fine stardust streams
// 4. GPU Instanced Three.js sRGB pastel ice-crystal glittering falling note bars

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Clear/decay pressure field before Jacobi iterations (Pavel's config.PRESSURE = 0.8)
const CLEAR_FRAG = /* glsl */ `
  precision mediump float;
  varying vec2 vUv;
  uniform sampler2D uTexture;
  uniform float uValue;
  void main() {
    gl_FragColor = uValue * texture2D(uTexture, vUv);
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
    vec3 splat = exp(-dot(p, p) / max(1e-6, uRadius)) * uColor;
    vec3 base = texture2D(uTarget, vUv).xyz;
    gl_FragColor = vec4(base + splat, 1.0);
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
  #ifdef SMOKE
    uniform sampler2D uNoise;
    uniform float uTime;
    uniform float uAspect;
  #endif

  void main() {
    vec2 vel = texture2D(uVelocity, vUv).xy;
    #ifdef SMOKE
      // Warm air rises and shears the dye independently of the pressure field.
      // The smaller eddies travel with the plume, avoiding stationary ripples.
      vec2 p = vec2(vUv.x*uAspect, vUv.y - .10*uTime);
      vec2 wind = texture2D(uNoise, p*.045 + vec2(.009*uTime, .31)).rg - .5;
      vec2 eddy = texture2D(uNoise, p*.19 + wind*.013).rg - .5;
      float lift = smoothstep(0., .22, vUv.y);
      vel *= mix(.84, .50, lift);
      vel += vec2(0., 16.) + (wind*vec2(37.,14.) + eddy*vec2(13.,9.))*(.45+lift);
    #endif
    vec2 coord = vUv - uDt * vel * uTexelSize;
    vec4 result = texture2D(uSource, coord);
    #ifdef SMOKE
      // Below the keys the incoming air contains no smoke.
      result *= smoothstep(0., .004, coord.y);
    #endif
    float decay = 1.0 + uDissipation * uDt;
    gl_FragColor = result / decay;
  }
`;

const CURL_FRAG = /* glsl */ `
  precision mediump float;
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
    force /= length(force) + 0.0001;
    force *= uCurlStrength * C;
    force.y *= -1.0;

    vec2 vel = texture2D(uVelocity, vUv).xy + force * uDt;
    vel = clamp(vel, vec2(-1000.0), vec2(1000.0));
    gl_FragColor = vec4(vel, 0.0, 1.0);
  }
`;

const DIVERGENCE_FRAG = /* glsl */ `
  precision mediump float;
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
    gl_FragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
  }
`;

const PRESSURE_FRAG = /* glsl */ `
  precision mediump float;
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
    gl_FragColor = vec4((L + R + B + T - div) * 0.25, 0.0, 0.0, 1.0);
  }
`;

const GRADIENT_SUBTRACT_FRAG = /* glsl */ `
  precision mediump float;
  varying vec2 vUv;
  uniform sampler2D uPressure;
  uniform sampler2D uVelocity;
  uniform vec2 uTexelSize;

  void main() {
    float L = texture2D(uPressure, vUv - vec2(uTexelSize.x, 0.0)).x;
    float R = texture2D(uPressure, vUv + vec2(uTexelSize.x, 0.0)).x;
    float T = texture2D(uPressure, vUv + vec2(0.0, uTexelSize.y)).x;
    float B = texture2D(uPressure, vUv - vec2(0.0, uTexelSize.y)).x;
    vec2 vel = texture2D(uVelocity, vUv).xy - vec2(R - L, T - B);
    gl_FragColor = vec4(vel, 0.0, 1.0);
  }
`;

// Pavel's Unity-style soft-knee Bloom Prefilter
const BLOOM_PREFILTER_FRAG = /* glsl */ `
  precision mediump float;
  varying vec2 vUv;
  uniform sampler2D uTexture;
  uniform vec3 uCurve;
  uniform float uThreshold;

  void main() {
    vec3 c = texture2D(uTexture, vUv).rgb;
    float br = max(c.r, max(c.g, c.b));
    float rq = clamp(br - uCurve.x, 0.0, uCurve.y);
    rq = uCurve.z * rq * rq;
    c *= max(rq, br - uThreshold) / max(br, 0.0001);
    gl_FragColor = vec4(c, 0.0);
  }
`;

// Pavel's 4-tap tent blur for multi-level bloom mip-pyramid
const BLOOM_BLUR_FRAG = /* glsl */ `
  precision mediump float;
  varying vec2 vUv;
  uniform sampler2D uTexture;
  uniform vec2 uTexelSize;

  void main() {
    vec4 sum = vec4(0.0);
    sum += texture2D(uTexture, vUv - vec2(uTexelSize.x, 0.0));
    sum += texture2D(uTexture, vUv + vec2(uTexelSize.x, 0.0));
    sum += texture2D(uTexture, vUv + vec2(0.0, uTexelSize.y));
    sum += texture2D(uTexture, vUv - vec2(0.0, uTexelSize.y));
    gl_FragColor = sum * 0.25;
  }
`;

const BLOOM_FINAL_FRAG = /* glsl */ `
  precision mediump float;
  varying vec2 vUv;
  uniform sampler2D uTexture;
  uniform vec2 uTexelSize;
  uniform float uIntensity;

  void main() {
    vec4 sum = vec4(0.0);
    sum += texture2D(uTexture, vUv - vec2(uTexelSize.x, 0.0));
    sum += texture2D(uTexture, vUv + vec2(uTexelSize.x, 0.0));
    sum += texture2D(uTexture, vUv + vec2(0.0, uTexelSize.y));
    sum += texture2D(uTexture, vUv - vec2(0.0, uTexelSize.y));
    gl_FragColor = sum * 0.25 * uIntensity;
  }
`;

export const MAX_FLARES = 24;

// Screen-space single scattering. Reuse the two low-resolution ray targets.
// RGB is the incident light field. Alpha is the local density of the mist.
const SUNRAYS_MASK_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uTexture;
  uniform float uAspect;
  uniform vec4 uFlares[${MAX_FLARES}];
  uniform vec3 uFlareColors[${MAX_FLARES}];

  void main() {
    vec3 dye = texture2D(uTexture, vUv).rgb;
    float density = 0.12 + 0.88 * (1.0 - exp(-length(dye) * 3.0));
    float h = vUv.y;
    float cone = 0.018 + 0.092 * h;
    vec3 incident = vec3(0.0);
    for (int i = 0; i < ${MAX_FLARES}; i++) {
      vec4 f = uFlares[i];
      if (f.w <= 0.0) continue;
      float offset = (vUv.x - f.x) * uAspect;
      float x = (offset - 0.025 * h) / cone;
      incident += uFlareColors[i] * (f.y * exp(-x*x));
    }
    incident *= exp(-2.45 * h) * (1.0 - smoothstep(0.65, 1.0, h));
    gl_FragColor = vec4(incident, density);
  }
`;

const SUNRAYS_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uTexture;
  uniform float uAspect;

  void main() {
    // Integrate through a shallow, tilted layer. Transmittance decreases
    // inside dense curls, limiting the glow when many keys are struck.
    vec2 stepUV = vec2(0.024 / uAspect, 0.14) / 16.0;
    vec2 coord = vUv + 7.5 * stepUV;
    vec3 scatter = vec3(0.0);
    float transmission = 1.0;
    for (int i = 0; i < 16; i++) {
      vec4 medium = texture2D(uTexture, coord);
      float loss = 1.0 - exp(-medium.a * 0.115);
      scatter += medium.rgb * (transmission * loss);
      transmission *= 1.0 - loss;
      coord -= stepUV;
    }
    gl_FragColor = vec4(scatter, transmission);
  }
`;

// Final composite: emissive smoke + mip-pyramid bloom + volumetric sunrays
// + Saber 3-filament electric-arc keyboard seam + key-hit vertical light spires.
const DISPLAY_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uDye;
  uniform sampler2D uBloom;
  uniform sampler2D uSunrays;
  uniform sampler2D uWaveTex;
  uniform float uSkyTime;
  uniform float uStarTime;
  uniform vec3 uRegisters;
  uniform sampler2D uFlow;
  uniform sampler2D uNoise;
  uniform float uAspect;
  uniform float uTime;
  uniform vec4 uFlares[${MAX_FLARES}];
  uniform vec3 uFlareColors[${MAX_FLARES}];

  vec3 linearToGamma(vec3 color) {
    color = max(color, vec3(0.0));
    return max(1.055 * pow(color, vec3(0.416666667)) - 0.055, vec3(0.0));
  }

  float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
  }

  float vnoise1(float x) {
    float i = floor(x);
    float f = fract(x);
    float u = f * f * (3.0 - 2.0 * f);
    return mix(hash11(i), hash11(i + 1.0), u);
  }

  // Elliptical envelopes keep the clouds separated, even on narrow screens.
  float cloudPocket(vec2 center, vec2 extent, float tilt) {
    vec2 d = vUv - center;
    d.y += d.x * tilt;
    d /= extent * 1.27;
    return max(0., 1. - dot(d,d));
  }

  vec3 nebula(vec2 p) {
    float pockets = cloudPocket(vec2(.09,.71), vec2(.24,.23), .89)
                  + cloudPocket(vec2(.21,.21), vec2(.27,.16), -.60)
                  + cloudPocket(vec2(.59,.84), vec2(.23,.18), .54)*.46
                  + cloudPocket(vec2(.90,.51), vec2(.22,.24), -.86)
                  + cloudPocket(vec2(.82,.12), vec2(.28,.14), -.42);
    if (pockets <= 0.) return vec3(0.);
    p.x += .004*uSkyTime;
    vec2 warp = texture2D(uNoise,p*.022).rg-.5;
    vec2 q = p + .085*warp + .018*(texture2D(uNoise,p*.078).rg-.5);
    vec2 gas = texture2D(uNoise,q*.036).rg;
    vec2 fine = texture2D(uNoise,q*.26).rg;
    float dust = texture2D(uNoise,q*1.4).r;
    // Scatter light throughout the cloud rather than tracing a density contour.
    float density = .58*gas.r + .26*texture2D(uNoise,q*.092).r + .16*fine.r;
    float light = .90*density*density * (.54 + .46*fine.g) * (.78 + .44*dust);
    vec3 base = mix(vec3(.14,.27,1.),vec3(.86,.12,.94),gas.g);
    // Overlapping low, middle and high registers. Preserve the luminance
    // of the dust so a chord changes its colour without pulsing the sky.
    vec3 d = vUv.x - vec3(.18,.50,.82);
    vec3 w = uRegisters * exp(-d*d*9.);
    vec3 tint = w.x*vec3(.10,.53,1.) + w.y*vec3(.84,.16,1.) + w.z*vec3(1.,.32,.46);
    const vec3 luma = vec3(.2126,.7152,.0722);
    tint *= dot(base,luma)/max(.001,dot(tint,luma));
    float amount = .80*(1.-exp(-1.85*dot(w,vec3(1.))));
    return mix(base,tint,amount)*light*pockets*pockets;
  }

  // Jagged multi-octave fractal lightning displacement (Saber electric waveform)
  float electricNoise(float x, float t) {
    float v = 0.0;
    float a = 0.52;
    float f = 1.0;
    for (int i = 0; i < 5; i++) {
      float n = vnoise1(x * f + t * (2.6 + float(i) * 1.9) + float(i) * 17.3);
      float kink = 1.0 - abs(n * 2.0 - 1.0);
      v += (kink - 0.5) * a;
      f *= 2.18;
      a *= 0.54;
    }
    return v;
  }

  void main() {
    // Smoke is translucent. Break up density at two scales instead of
    // shading its surface normals, which made the curls look like liquid.
    vec2 p = vec2(vUv.x*uAspect, vUv.y - .115*uTime);
    vec2 wisp = texture2D(uNoise,p*.145).rg - .5;
    vec2 detail = texture2D(uNoise,p*.58 + .055*wisp).rg - .5;
    vec2 offset = (.018*wisp + .005*detail) * smoothstep(0.,.14,vUv.y);
    vec3 dye = texture2D(uDye,vUv + offset/vec2(uAspect,1.)).rgb;
    float density = length(dye);
    // A narrow bright strand inside each billow, broken up by small eddies.
    float strand = exp(-abs(wisp.x + .4*detail.y + .32*wisp.y)*14.);
    float light = (1.-exp(-density*3.1)) * (1.13 + .84*wisp.y + .44*detail.x + .83*strand);
    vec3 tint = mix(vec3(.52,.075,.98), dye/max(.001,density), .48);
    vec3 mist = texture2D(uSunrays, vUv).rgb;
    vec3 bloom = linearToGamma(texture2D(uBloom, vUv).rgb);
    vec3 rawFluid = tint*light + bloom*.50 + mist*.65;
    vec3 fluidColor = rawFluid / (1. + rawFluid*.68);

    // 3. Horizontal 1D spectrum wave energy along the keyboard edge
    vec4 waveData = texture2D(uWaveTex, vec2(vUv.x, 0.5));
    float waveEnergy = clamp(waveData.a, 0.0, 2.0);
    vec3 waveCol = mix(vec3(1.0, 0.24, 0.72), waveData.rgb, 0.42);

    // 4. Crackling 3-filament Saber electric lightning waveform along keyboard seam
    vec3 electric = vec3(0.0);
    if (vUv.y < 0.085) {
      float xCoord = vUv.x * 38.0;
      float ampBoost = 1.0 + waveEnergy * 1.45;

      float y1 = 0.0045 + abs(electricNoise(xCoord, uTime * 1.15)) * 0.017 * ampBoost;
      float d1 = abs(vUv.y - y1);
      float core1 = 0.0014 / (d1 + 0.0011);
      float glow1 = exp(-d1 * 125.0);

      float y2 = 0.0075 + abs(electricNoise(xCoord * 1.65 + 9.4, -uTime * 1.55)) * 0.028 * ampBoost;
      float d2 = abs(vUv.y - y2);
      float core2 = 0.00091 / (d2 + 0.00098);
      float glow2 = exp(-d2 * 145.0);

      float y3 = 0.0025 + abs(electricNoise(xCoord * 2.9 + 23.1, uTime * 2.4)) * 0.014 * (0.7 + waveEnergy * 1.8);
      float d3 = abs(vUv.y - y3);
      float core3 = 0.00068 / (d3 + 0.0009);

      float seamCore = exp(-vUv.y * 340.0) * (0.45 + 0.55 * waveEnergy);
      float seamHalo = exp(-vUv.y * 55.0) * (0.14 + 0.36 * waveEnergy);

      vec3 neonPink = mix(vec3(1.0, 0.16, 0.68), waveCol, 0.35);
      vec3 hotCore = vec3(1.0, 0.9, 0.97);

      electric += neonPink * (glow1 * 0.68 + glow2 * 0.42 + seamHalo);
      electric += hotCore * (core1 * 0.72 + core2 * 0.42 + core3 * 0.34 + seamCore * 0.65);
      electric *= 1.0 - smoothstep(0.055, 0.085, vUv.y);
    }

    // 5. Key-hit vertical light-spire flares & incandescent contact blooms
    vec3 flares = vec3(0.0);
    for (int i = 0; i < ${MAX_FLARES}; i++) {
      vec4 fl = uFlares[i];
      if (fl.w <= 0.001) continue;
      float dxF = (vUv.x - fl.x) * uAspect;
      if (abs(dxF) > .23) continue;
      float dyF = vUv.y;
      vec3 fc = mix(vec3(1.0, 0.28, 0.78), uFlareColors[i], 0.35);
      float inten = fl.y;

      float spireWidth = mix(0.00022, 0.00004, clamp(dyF * 1.65, 0.0, 1.0)) * fl.z;
      float spireX = exp(-(dxF * dxF) / max(1e-6, spireWidth));
      float spireY = exp(-dyF * (2.65 / max(0.55, inten))) * (1.0 - smoothstep(0.82, 1.0, dyF));
      float spire = spireX * spireY * inten;

      float r2 = dxF * dxF * 1.9 + dyF * dyF * 8.5;
      float contactBloom = exp(-r2 * 105.0) * inten;
      float hotSpot = exp(-r2 * 520.0) * inten;

      float streak = exp(-abs(dxF)*21. - dyF*235.) * inten;
      float fan = exp(-abs(abs(dxF)-dyF*1.35)*240. - dyF*48.) * inten;
      flares += fc * (spire * 1.05 + contactBloom * 1.35 + fan)
              + vec3(1.0, 0.93, 0.98) * (spire * 0.55 + hotSpot * 2.6 + streak * 2.2);
    }

    vec3 highlights = electric * 0.82 + flares;
    vec3 electricAndFlares = highlights / (1.0 + highlights * 0.65);
    vec3 outCol = fluidColor + electricAndFlares;
    // Orbit around a point below the keyboard. Counter-rotate the middle
    // layer for parallax, keeping the star cores round on wide screens.
    vec2 flow = clamp(texture2D(uFlow,vUv).xy,vec2(-40.),vec2(40.));
    vec3 sky = mix(vec3(.008,.004,.016),vec3(.087,.025,.11),
      exp(-3.0*length((vUv-vec2(.5,.04))*vec2(uAspect,1.))));
    sky += nebula(vUv*vec2(uAspect,1.));
    // Fade in above the smoke using screen height, before flow distorts the stars.
    float starVisibility = smoothstep(.15, .25, vUv.y);
    vec2 pivot = vec2(.5*uAspect,-2.6);
    const vec3 rates = vec3(.0016,-.0038,.007);
    for(int i=0;i<3;i++){
      float layer=float(i);
      float angle = uStarTime*rates[i];
      float cs = cos(angle), sn = sin(angle);
      vec2 pos = (vUv+flow*(.00005+.00004*layer))*vec2(uAspect,1.);
      vec2 q = (pivot + mat2(cs,sn,-sn,cs)*(pos-pivot))*(34.-11.*layer);
      vec2 cell=floor(q);
      float seed=hash11(dot(cell,vec2(131.,37.))+layer*13.);
      vec2 delta=fract(q)-.2-.6*vec2(hash11(seed*93.),hash11(seed*58.));
      float r=dot(delta,delta);
      float pulse=starVisibility*(.8+.2*sin(seed*79.+uStarTime*.75));
      vec3 tint = mix(vec3(.46,.55,1.),vec3(1.,.57,.98),hash11(seed*231.));
      float core = exp(-r*(1000.+layer*1200.));
      sky += tint*pulse*step(.78,seed)*(core+.13*exp(-r*100.));
      if(i == 2 && seed > .96){
        vec2 d = abs(delta);
        float rays = exp(-min(d.x,d.y)*130.-max(d.x,d.y)*17.);
        sky += pulse*(vec3(1.5)*core+tint*(2.5*rays+.48*exp(-r*74.)));
      }
    }
    gl_FragColor = vec4(sky*exp(-density*1.2) + outCol,1.0);
  }
`;

// Ultra-fine feathery stardust micro-particles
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
    if (vAlpha <= 0.003) discard;
    vec2 d = gl_PointCoord - 0.5;
    float r2 = dot(d, d);
    if (r2 > 0.25) discard;
    float core = exp(-r2 * 38.0);
    float halo = exp(-r2 * 8.5) * 0.65;
    vec3 col = mix(vColor, vec3(1.0, 0.9, 0.97), core * 0.6);
    float a = (core * 0.95 + halo) * vAlpha;
    gl_FragColor = vec4(col, a);
  }
`;

// GPU Instanced Three.js Falling Note Bars (sRGB-accurate pastel + ice-crystal glitter)
const NOTE_VERT = /* glsl */ `
  attribute vec4 aRect;
  attribute vec3 aColor;
  attribute vec4 aMeta;
  varying vec2 vLocalUv;
  varying vec3 vColor;
  varying vec4 vMeta;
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
  varying vec4 vMeta;
  varying vec2 vPadPx;
  uniform float uTime;
  uniform vec2 uViewport;
  uniform float uDpr;

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
  }

  float crystalLayer(vec2 localPx, float cellSize, float seed, float speedScale) {
    vec2 cell = floor(localPx / cellSize);
    vec2 f = fract(localPx / cellSize) - 0.5;
    float r1 = hash21(cell + seed * 13.7);
    if (r1 < 0.42) return 0.0;
    float r2 = hash21(cell * 1.73 + seed * 29.1);
    float r3 = hash21(cell * 2.41 + seed * 7.3);

    vec2 offset = (vec2(r1, r2) - 0.5) * 0.52;
    vec2 d = f - offset;

    float speed = (0.85 + r2 * 1.35) * speedScale;
    float phase = r3 * 6.2831853;
    float wave = sin(uTime * speed + phase);
    float twinkle = 0.12 + 0.88 * smoothstep(-0.15, 1.0, wave);

    float diamond = exp(-(abs(d.x) + abs(d.y)) * 9.5);
    float star = exp(-abs(d.x) * 28.0) * exp(-abs(d.y) * 6.5)
               + exp(-abs(d.y) * 28.0) * exp(-abs(d.x) * 6.5);
    return (diamond * 0.85 + star * 0.55) * twinkle;
  }

  void main() {
    // Only the top of the quad grows. Keep the strike edge at its MIDI time.
    vec2 pPx = vLocalUv * vPadPx + vec2(0.0, vMeta.z * 0.5);
    vec2 screen = vec2(gl_FragCoord.x, uViewport.y * uDpr - gl_FragCoord.y) / uDpr;
    vec2 halfBar = vMeta.xy * 0.5;
    float radius = min(min(halfBar.x, halfBar.y), 8.0);
    float dist = sdRoundedBox(pPx, halfBar, radius);

    float outerGlow = exp(-max(0.0, dist) * 0.17) * (0.28 + 0.44 * vMeta.w);
    float inside = 1.0 - smoothstep(-0.7, 0.7, dist);

    float vy = 1.0 - screen.y / uViewport.y;
    vec3 topCol = clamp(vColor + vec3(0.16), 0.0, 1.0);
    vec3 botCol = clamp(vColor - vec3(0.10), 0.0, 1.0);
    vec3 baseCol = vy > 0.5
      ? mix(vColor, topCol, (vy - 0.5) * 2.0)
      : mix(botCol, vColor, vy * 2.0);

    float edgeHighlight = smoothstep(-2.0, 0.0, dist) * inside * 0.12;
    float leftSheen = smoothstep(-halfBar.x, -halfBar.x * 0.15, pPx.x);
    leftSheen = (1.0 - leftSheen) * 0.12 * inside;

    // A fixed crystal field revealed through moving note masks.
    float g1 = crystalLayer(screen, 8.5, 2.7, 1.0);
    float g2 = crystalLayer(screen + vec2(3.7, 5.1), 14.5, 41.3, 0.78);
    float glitter = clamp(g1 + g2 * 0.85, 0.0, 1.6);

    vec3 glitterCol = mix(vec3(0.94, 0.98, 1.0), vec3(1.0), 0.7) * glitter * 0.95;
    vec3 emission = (0.14 * vColor + vec3(0.16)) * vMeta.w;
    vec3 body = clamp(baseCol + emission + vec3(edgeHighlight + leftSheen) + glitterCol, 0.0, 1.0);
    vec3 glow = vColor * outerGlow + emission;

    vec3 finalCol = mix(glow, body, inside);
    float alpha = clamp(max(inside * 0.96, outerGlow), 0.0, 1.0);
    // A soft wake and a brighter center streak fade into the rounded cap.
    if (vMeta.z > 0.0 && pPx.y > halfBar.y - radius && inside < 1.0) {
      float t = clamp((pPx.y - halfBar.y + radius) / (vMeta.z + radius), 0.0, 1.0);
      float x = pPx.x / max(halfBar.x, 1.0);
      float pulse = sin(t * 9.0 + screen.x * 0.035 + uTime * 4.0);
      float wake = exp(-x*x*(0.82 + 0.9*t));
      float streak = exp(-x*x*5.0);
      float fade = 1.0 - smoothstep(0.0, 1.0, t);
      float trail = (0.48 * wake + 0.20 * streak) * fade * (0.93 + 0.07*pulse)
                  * smoothstep(0.0, 0.08, t) * (1.0 - inside);
      finalCol = mix(finalCol, vColor, trail / max(0.001, alpha + trail));
      alpha = min(1.0, alpha + trail);
    }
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

const MAX_PARTICLES = 3200;
const MAX_NOTES = 256;
const NOTE_GLOW_PAD_PX = 14;
const WAVE_BINS = 128;

// Curated 5-stop concert-twilight palette mapped smoothly from bass (left) to treble (right):
// Deep Indigo -> Royal Violet -> Rose Magenta -> Warm Coral-Amber -> Champagne Rose
const PALETTE: [number, number, number][] = [
  [0.24, 0.14, 0.62], // Deep twilight indigo (bass)
  [0.52, 0.16, 0.78], // Royal amethyst violet (low-mid)
  [0.88, 0.16, 0.54], // Rich rose-magenta silk (middle)
  [0.98, 0.42, 0.48], // Warm coral-peach (high-mid)
  [1.0, 0.72, 0.52] // Champagne gold-rose (treble)
];

function sampleConcertPalette(nx: number, timeSec: number): [number, number, number] {
  // Subtle slow harmonic drift across the palette without clashing neon hues
  const t = Math.max(0, Math.min(1, nx + Math.sin(timeSec * 0.18 + nx * 3.0) * 0.06));
  const scaled = t * (PALETTE.length - 1);
  const idx = Math.min(PALETTE.length - 2, Math.floor(scaled));
  const f = scaled - idx;
  const s = f * f * (3 - 2 * f);
  const a = PALETTE[idx];
  const b = PALETTE[idx + 1];
  return [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s];
}

function parseHexSRGB(hexStr: string): [number, number, number] {
  const hex = parseInt(hexStr.replace('#', ''), 16);
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}

function sampleCurlFlow(x: number, y: number, t: number): [number, number] {
  const sx = x * 11.5;
  const sy = y * 7.2 - t * 0.55;
  const psiX =
    Math.cos(sx + Math.sin(sy * 1.3 + t * 0.4)) * 0.65 +
    Math.cos(sx * 2.1 - sy * 1.8 + t * 0.9) * 0.35;
  const psiY =
    Math.sin(sy + Math.cos(sx * 1.4 - t * 0.5)) * 0.65 +
    Math.sin(sy * 2.3 + sx * 1.6 - t * 0.8) * 0.35;
  return [psiY * 0.14, 0.14 + psiX * 0.045];
}

export type FluidFx = ReturnType<typeof createFluidFx>;
export function createFluidFx(canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: false,
    powerPreference: 'high-performance'
  });
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = false;

  // Pavel Dobryakov's signature resolution balance:
  // Fast 256x144 physics grid + razor-sharp 1024x512 silky dye grid!
  const simW = 256;
  const simH = 144;
  const dyeW = 1024;
  const dyeH = 512;
  const sunW = 192;
  const sunH = 108;

  const velocity = makeDoubleFBO(simW, simH);
  const pressure = makeDoubleFBO(simW, simH);
  const dye = makeDoubleFBO(dyeW, dyeH);
  const curl = makeFBO(simW, simH);
  const divergence = makeFBO(simW, simH);
  const sunraysTemp = makeFBO(sunW, sunH);
  const sunrays = makeFBO(sunW, sunH);

  // 4-level mip-pyramid for Pavel's multi-scale HDR bloom
  const bloomSizes: [number, number][] = [
    [256, 144],
    [128, 72],
    [64, 36],
    [32, 18]
  ];
  const bloomBase = makeFBO(bloomSizes[0][0], bloomSizes[0][1]);
  const bloomMips = bloomSizes.map(([w, h]) => makeFBO(w, h));

  // 1D horizontal wave-equation & spectrum energy buffer along the keyboard edge
  const waveCurr = new Float32Array(WAVE_BINS);
  const wavePrev = new Float32Array(WAVE_BINS);
  const waveNext = new Float32Array(WAVE_BINS);
  const waveR = new Float32Array(WAVE_BINS);
  const waveG = new Float32Array(WAVE_BINS);
  const waveB = new Float32Array(WAVE_BINS);
  const wavePixels = new Uint8Array(WAVE_BINS * 4);
  const waveTex = new T.DataTexture(wavePixels, WAVE_BINS, 1, T.RGBAFormat);
  waveTex.minFilter = T.LinearFilter;
  waveTex.magFilter = T.LinearFilter;
  waveTex.wrapS = T.ClampToEdgeWrapping;
  waveTex.wrapT = T.ClampToEdgeWrapping;
  waveTex.needsUpdate = true;

  // Active key-hit vertical light-spire flares
  const flareVecs = Array.from({ length: MAX_FLARES }, () => new T.Vector4(0, 0, 1, 0));
  const flareColors = Array.from({ length: MAX_FLARES }, () => new T.Vector3(1, 0.35, 0.78));
  let flareCursor = 0;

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

  const clearMat = makeMat(CLEAR_FRAG, {
    uTexture: { value: null },
    uValue: { value: 0.8 }
  });
  const splatMat = makeMat(SPLAT_FRAG, {
    uTarget: { value: null },
    uAspect: { value: 16 / 9 },
    uPoint: { value: new T.Vector2() },
    uColor: { value: new T.Vector3() },
    uRadius: { value: 0.002 }
  });
  // Repeatable two-channel noise shared by the sky and moving smoke.
  const samples = new Uint8Array(256 * 256 * 2);
  let seed = 17;
  for (let i = 0; i < samples.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    samples[i] = seed >>> 24;
  }
  const noise = new T.DataTexture(samples, 256, 256, T.RGFormat);
  noise.wrapS = noise.wrapT = T.RepeatWrapping;
  noise.minFilter = noise.magFilter = T.LinearFilter;
  noise.needsUpdate = true;
  const rayAspect = { value: 16 / 9 };
  const effectTime = { value: 0 };
  const advectVelMat = makeMat(ADVECTION_FRAG, {
    uVelocity: { value: null },
    uSource: { value: null },
    uTexelSize: { value: new T.Vector2(1 / simW, 1 / simH) },
    uDt: { value: 0.016 },
    uDissipation: { value: 2.4 }
  });
  const advectDyeMat = makeMat(ADVECTION_FRAG, {
    uVelocity: { value: null },
    uSource: { value: null },
    uTexelSize: { value: new T.Vector2(1 / simW, 1 / simH) },
    uDt: { value: 0.016 },
    uDissipation: { value: 1.08 },
    uTime: effectTime,
    uNoise: { value: noise },
    uAspect: rayAspect
  });
  advectDyeMat.defines = { SMOKE: 1 };
  const curlMat = makeMat(CURL_FRAG, {
    uVelocity: { value: null },
    uTexelSize: { value: new T.Vector2(1 / simW, 1 / simH) }
  });
  const vorticityMat = makeMat(VORTICITY_FRAG, {
    uVelocity: { value: null },
    uCurl: { value: null },
    uTexelSize: { value: new T.Vector2(1 / simW, 1 / simH) },
    uCurlStrength: { value: 7 },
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

  // Bloom prefilter curve (Pavel's BLOOM_THRESHOLD=0.55, BLOOM_SOFT_KNEE=0.7)
  const threshold = 0.55;
  const knee = threshold * 0.7;
  const bloomPrefilterMat = makeMat(BLOOM_PREFILTER_FRAG, {
    uTexture: { value: null },
    uCurve: { value: new T.Vector3(threshold - knee, knee * 2, 0.25 / Math.max(1e-4, knee)) },
    uThreshold: { value: threshold }
  });
  const bloomBlurMat = makeMat(BLOOM_BLUR_FRAG, {
    uTexture: { value: null },
    uTexelSize: { value: new T.Vector2() }
  });
  const bloomUpsampleMat = makeMat(BLOOM_BLUR_FRAG, {
    uTexture: { value: null },
    uTexelSize: { value: new T.Vector2() }
  });
  bloomUpsampleMat.transparent = true;
  bloomUpsampleMat.blending = T.AdditiveBlending;

  const bloomFinalMat = makeMat(BLOOM_FINAL_FRAG, {
    uTexture: { value: null },
    uTexelSize: { value: new T.Vector2() },
    uIntensity: { value: 0.62 }
  });

  const sunraysMaskMat = makeMat(SUNRAYS_MASK_FRAG, {
    uTexture: { value: null },
    uAspect: rayAspect,
    uFlares: { value: flareVecs },
    uFlareColors: { value: flareColors }
  });
  const sunraysMat = makeMat(SUNRAYS_FRAG, {
    uTexture: { value: null },
    uAspect: rayAspect
  });

  // Keep attacks and held notes separate: the latter arrive once per frame.
  const attacks = new T.Vector3();
  const held = new T.Vector3();
  const registers = new T.Vector3();
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  function addRegister(target: T.Vector3, x: number, weight: number) {
    const position = T.MathUtils.clamp((x - 0.5) / 0.28, -1, 1);
    target.x += weight * Math.max(0, -position);
    target.y += weight * (1 - Math.abs(position));
    target.z += weight * Math.max(0, position);
  }

  function stepNebula(dt: number) {
    // Average strikes over a phrase, then ease the visible gradient separately.
    attacks.multiplyScalar(Math.exp(-dt / 0.85));
    held.multiplyScalar(0.7).add(attacks);
    const ease = 1 - Math.exp(-dt / 1.65);
    for (const band of ['x', 'y', 'z'] as const) {
      const target = reduceMotion.matches ? 0 : held[band] / (1 + held[band]);
      registers[band] += (target - registers[band]) * ease;
    }
    held.setScalar(0);
  }

  const displayMat = makeMat(DISPLAY_FRAG, {
    uDye: { value: null },
    uBloom: { value: null },
    uSunrays: { value: null },
    uWaveTex: { value: waveTex },
    uSkyTime: { value: 0 },
    uStarTime: { value: 0 },
    uRegisters: { value: registers },
    uFlow: { value: null },
    uNoise: { value: noise },
    uAspect: rayAspect,
    uTime: effectTime,
    uFlares: { value: flareVecs },
    uFlareColors: { value: flareColors }
  });
  displayMat.blending = T.NoBlending;

  const quad = new T.Mesh(quadGeom, splatMat);
  quadScene.add(quad);

  const blit = (mat: T.ShaderMaterial, target: T.WebGLRenderTarget | null, clear = false) => {
    quad.material = mat;
    renderer.setRenderTarget(target);
    if (clear) renderer.clear(true, false, false);
    renderer.render(quadScene, quadCam);
  };

  // 3,200 ultra-fine coherent stardust micro-particles
  const pPos = new Float32Array(MAX_PARTICLES * 3);
  const pVel = new Float32Array(MAX_PARTICLES * 2);
  const pLife = new Float32Array(MAX_PARTICLES);
  const pMaxLife = new Float32Array(MAX_PARTICLES);
  const pSize = new Float32Array(MAX_PARTICLES);
  const pAlpha = new Float32Array(MAX_PARTICLES);
  const pBaseAlpha = new Float32Array(MAX_PARTICLES);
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

  // GPU Instanced Three.js falling note bars
  const nRect = new Float32Array(MAX_NOTES * 4);
  const nColor = new Float32Array(MAX_NOTES * 3);
  const nMeta = new Float32Array(MAX_NOTES * 4);
  const noteBaseGeom = new T.PlaneGeometry(1, 1);
  const noteGeom = new T.InstancedBufferGeometry();
  noteGeom.index = noteBaseGeom.index;
  noteGeom.attributes.position = noteBaseGeom.attributes.position;
  noteGeom.attributes.uv = noteBaseGeom.attributes.uv;
  const nRectAttr = new T.InstancedBufferAttribute(nRect, 4);
  const nColorAttr = new T.InstancedBufferAttribute(nColor, 3);
  const nMetaAttr = new T.InstancedBufferAttribute(nMeta, 4);
  noteGeom.setAttribute('aRect', nRectAttr);
  noteGeom.setAttribute('aColor', nColorAttr);
  noteGeom.setAttribute('aMeta', nMetaAttr);
  noteGeom.instanceCount = 0;

  const noteMat = new T.ShaderMaterial({
    vertexShader: NOTE_VERT,
    fragmentShader: NOTE_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uDpr: { value: 1 },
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

  let fieldBottom = 0;
  let width = 0;
  let height = 0;
  let aspect = 16 / 9;
  let elapsed = 0;

  function addImpactFlare(nx: number, colorHex: string, strength: number, spread = 1) {
    let slot = -1;
    for (let i = 0; i < MAX_FLARES; i++) {
      if (flareVecs[i].w > 0.05 && Math.abs(flareVecs[i].x - nx) < 0.008) {
        slot = i;
        break;
      }
    }
    if (slot < 0) {
      slot = flareCursor;
      flareCursor = (flareCursor + 1) % MAX_FLARES;
    }
    const [cr, cg, cb] = parseHexSRGB(colorHex);
    flareVecs[slot].set(nx, Math.min(1.5, Math.max(flareVecs[slot].y * 0.65, strength)), spread, 1);
    flareColors[slot].set(
      T.MathUtils.lerp(cr, 1.0, 0.32),
      T.MathUtils.lerp(cg, 0.35, 0.32),
      T.MathUtils.lerp(cb, 0.82, 0.32)
    );
  }

  function stepFlares(dt: number) {
    const decay = Math.exp(-dt * 5.2);
    for (let i = 0; i < MAX_FLARES; i++) {
      if (flareVecs[i].w <= 0) continue;
      flareVecs[i].y *= decay;
      if (flareVecs[i].y < 0.015) {
        flareVecs[i].y = 0;
        flareVecs[i].w = 0;
      }
    }
  }

  function injectHorizontalWave(nx: number, colorHex: string, strength: number) {
    const center = nx * (WAVE_BINS - 1);
    const [cr, cg, cb] = parseHexSRGB(colorHex);
    const i0 = Math.max(0, Math.floor(center - 3));
    const i1 = Math.min(WAVE_BINS - 1, Math.ceil(center + 3));
    for (let i = i0; i <= i1; i++) {
      const d = i - center;
      const g = Math.exp(-(d * d) / 2.1) * strength;
      waveCurr[i] = Math.min(2.0, waveCurr[i] + g);
      waveR[i] = T.MathUtils.lerp(waveR[i], cr, Math.min(1, g * 0.9));
      waveG[i] = T.MathUtils.lerp(waveG[i], cg, Math.min(1, g * 0.9));
      waveB[i] = T.MathUtils.lerp(waveB[i], cb, Math.min(1, g * 0.9));
    }
  }

  function stepHorizontalWave() {
    for (let i = 0; i < WAVE_BINS; i++) {
      const l = i > 0 ? waveCurr[i - 1] : waveCurr[i];
      const r = i < WAVE_BINS - 1 ? waveCurr[i + 1] : waveCurr[i];
      const waveVal = (l + r) * 0.52 - wavePrev[i] * 0.14;
      const diffused = waveCurr[i] * 0.56 + (l + r) * 0.22;
      waveNext[i] = Math.max(0, (waveVal * 0.42 + diffused * 0.58) * 0.92);

      const lr = i > 0 ? waveR[i - 1] : waveR[i];
      const rr = i < WAVE_BINS - 1 ? waveR[i + 1] : waveR[i];
      const lg = i > 0 ? waveG[i - 1] : waveG[i];
      const rg = i < WAVE_BINS - 1 ? waveG[i + 1] : waveG[i];
      const lb = i > 0 ? waveB[i - 1] : waveB[i];
      const rb = i < WAVE_BINS - 1 ? waveB[i + 1] : waveB[i];
      waveR[i] = waveR[i] * 0.72 + (lr + rr) * 0.14;
      waveG[i] = waveG[i] * 0.72 + (lg + rg) * 0.14;
      waveB[i] = waveB[i] * 0.72 + (lb + rb) * 0.14;
    }
    wavePrev.set(waveCurr);
    waveCurr.set(waveNext);

    for (let i = 0; i < WAVE_BINS; i++) {
      const e = Math.min(1, waveCurr[i] / 1.4);
      const o = i * 4;
      wavePixels[o] = Math.round(Math.min(255, (waveR[i] || 1) * 255));
      wavePixels[o + 1] = Math.round(Math.min(255, (waveG[i] || 0.28) * 255));
      wavePixels[o + 2] = Math.round(Math.min(255, (waveB[i] || 0.74) * 255));
      wavePixels[o + 3] = Math.round(e * 255);
    }
    waveTex.needsUpdate = true;
  }

  function pavelSplat(
    nx: number,
    ny: number,
    vx: number,
    vy: number,
    strength = 1,
    radius = 0.00038
  ) {
    const correctedRadius = aspect > 1 ? radius * aspect : radius;
    splatMat.uniforms.uAspect.value = aspect;
    splatMat.uniforms.uPoint.value.set(nx, ny);

    // 1. Tight, slow velocity push
    splatMat.uniforms.uTarget.value = velocity.read.texture;
    splatMat.uniforms.uColor.value.set(vx, vy, 0);
    splatMat.uniforms.uRadius.value = correctedRadius * 1.15;
    blit(splatMat, velocity.write);
    velocity.swap();

    // 2. Inject fresh smoke at the strike position
    const [r, g, b] = sampleConcertPalette(nx, elapsed);
    const dyeScale = 0.34 * strength;
    splatMat.uniforms.uTarget.value = dye.read.texture;
    splatMat.uniforms.uColor.value.set(r * dyeScale, g * dyeScale, b * dyeScale);
    splatMat.uniforms.uRadius.value = correctedRadius;
    blit(splatMat, dye.write);
    dye.swap();
  }

  function emitStardustStream(nx: number, colorHex: string, count: number, strength = 1) {
    const [cr, cg, cb] = parseHexSRGB(colorHex);
    const pr = T.MathUtils.lerp(cr, 1.0, 0.52);
    const pg = T.MathUtils.lerp(cg, 0.36, 0.45);
    const pb = T.MathUtils.lerp(cb, 0.84, 0.52);

    const streamLean =
      (Math.sin(nx * 23.7 + elapsed * 1.4) * 0.65 + (Math.random() - 0.5) * 0.25) * 0.095;

    for (let k = 0; k < count; k++) {
      const idx = pCursor;
      pCursor = (pCursor + 1) % MAX_PARTICLES;

      const spreadX = (Math.random() - 0.5) * (Math.random() - 0.5) * 0.024;
      const spreadY = Math.random() * 0.014;
      pPos[idx * 3] = nx + spreadX;
      pPos[idx * 3 + 1] = spreadY;
      pPos[idx * 3 + 2] = 0;

      const speed = (0.18 + Math.random() * 0.24) * (0.75 + 0.32 * strength);
      pVel[idx * 2] = streamLean + (Math.random() - 0.5) * 0.1;
      pVel[idx * 2 + 1] = speed;

      pMaxLife[idx] = 0.85 + Math.random() * 1.15;
      pLife[idx] = pMaxLife[idx];

      const isGlint = Math.random() > 0.85;
      pSize[idx] = isGlint ? 2.8 + Math.random() * 1.5 : 1.15 + Math.random() * 1.1;
      pBaseAlpha[idx] = isGlint ? 0.82 : 0.44 + Math.random() * 0.28;
      pAlpha[idx] = pBaseAlpha[idx];
      pSeed[idx] = Math.random() * 62.8;

      const warmShift = 0.88 + Math.random() * 0.22;
      pColor[idx * 3] = Math.min(1, pr * warmShift);
      pColor[idx * 3 + 1] = Math.min(1, pg * warmShift);
      pColor[idx * 3 + 2] = Math.min(1, pb * warmShift);
    }
  }

  function stepParticles(dt: number) {
    const dragX = 1 - Math.exp(-2.6 * dt);
    const dragY = 1 - Math.exp(-1.7 * dt);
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
      const x = pPos[i * 3];
      const y = pPos[i * 3 + 1];
      const [fx, fy] = sampleCurlFlow(x, y, elapsed);

      // Each mote drifts through the same plume with a slightly different phase.
      const drift = Math.sin(pSeed[i] + elapsed * 3.5) * 0.045;
      pVel[i * 2] += (fx + drift - pVel[i * 2]) * dragX;
      pVel[i * 2 + 1] += (fy - pVel[i * 2 + 1]) * dragY;
      pPos[i * 3] = x + pVel[i * 2] * dt;
      pPos[i * 3 + 1] = y + pVel[i * 2 + 1] * dt;

      const ratio = nextLife / pMaxLife[i];
      const fadeIn = Math.min(1, (1 - ratio) * 8);
      const fadeOut = Math.pow(ratio, 1.15);
      const twinkle = 0.65 + 0.35 * Math.sin(elapsed * 7.5 + pSeed[i]);
      pAlpha[i] = pBaseAlpha[i] * fadeIn * fadeOut * twinkle;
    }
    pGeom.attributes.position.needsUpdate = true;
    pGeom.attributes.aSize.needsUpdate = true;
    pGeom.attributes.aAlpha.needsUpdate = true;
    pGeom.attributes.aColor.needsUpdate = true;
  }

  function applyBloom() {
    // 1. Soft-knee prefilter into bloomBase (256x144)
    bloomPrefilterMat.uniforms.uTexture.value = dye.read.texture;
    blit(bloomPrefilterMat, bloomBase, true);

    // 2. Downsample mip-pyramid
    let prev = bloomBase;
    for (let i = 0; i < bloomMips.length; i++) {
      const [w, h] = bloomSizes[i];
      bloomBlurMat.uniforms.uTexture.value = prev.texture;
      bloomBlurMat.uniforms.uTexelSize.value.set(1 / w, 1 / h);
      blit(bloomBlurMat, bloomMips[i], true);
      prev = bloomMips[i];
    }

    // 3. Additive upsample back up the mip-pyramid (classic Pavel / Unity glow)
    for (let i = bloomMips.length - 2; i >= 0; i--) {
      const [w, h] = bloomSizes[i + 1];
      bloomUpsampleMat.uniforms.uTexture.value = bloomMips[i + 1].texture;
      bloomUpsampleMat.uniforms.uTexelSize.value.set(1 / w, 1 / h);
      blit(bloomUpsampleMat, bloomMips[i], false);
    }

    // 4. Final scaled bloom pass into bloomBase
    const [w0, h0] = bloomSizes[0];
    bloomFinalMat.uniforms.uTexture.value = bloomMips[0].texture;
    bloomFinalMat.uniforms.uTexelSize.value.set(1 / w0, 1 / h0);
    blit(bloomFinalMat, bloomBase, true);
  }

  function applySunrays() {
    sunraysMaskMat.uniforms.uTexture.value = dye.read.texture;
    blit(sunraysMaskMat, sunraysTemp, true);
    sunraysMat.uniforms.uTexture.value = sunraysTemp.texture;
    blit(sunraysMat, sunrays, true);
  }

  return {
    renderer,
    flareVecs,
    flareColors,
    clear() {
      const targets = [
        velocity.read,
        velocity.write,
        pressure.read,
        pressure.write,
        dye.read,
        dye.write,
        curl,
        divergence,
        sunraysTemp,
        sunrays,
        bloomBase,
        ...bloomMips
      ];
      for (const rt of targets) {
        renderer.setRenderTarget(rt);
        renderer.clear(true, false, false);
      }
      renderer.setRenderTarget(null);
      renderer.clear(true, false, false);
      waveCurr.fill(0);
      attacks.setScalar(0);
      held.setScalar(0);
      registers.setScalar(0);
      wavePrev.fill(0);
      waveNext.fill(0);
      wavePixels.fill(0);
      waveTex.needsUpdate = true;
      for (const fl of flareVecs) fl.set(0, 0, 1, 0);
      pLife.fill(0);
      pAlpha.fill(0);
      pGeom.attributes.aAlpha.needsUpdate = true;
    },
    resize(w: number, h: number, fullHeight: number) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (
        w === width &&
        h === height &&
        fieldBottom === fullHeight - h &&
        dpr === renderer.getPixelRatio()
      )
        return;
      width = w;
      height = h;
      aspect = w / Math.max(1, h);
      rayAspect.value = aspect;
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, fullHeight, false);
      fieldBottom = fullHeight - h;
      pMat.uniforms.uPixelRatio.value = dpr;
      noteMat.uniforms.uDpr.value = dpr;
      noteMat.uniforms.uViewport.value.set(w, h);
    },
    setNotes(bubbles: Bubble[], w: number, pianoY: number, trail: number, songSeconds: number) {
      displayMat.uniforms.uSkyTime.value = songSeconds;
      noteMat.uniforms.uTime.value = songSeconds;
      if (w <= 0 || pianoY <= 0) {
        noteGeom.instanceCount = 0;
        return;
      }
      const count = Math.min(MAX_NOTES, bubbles.length);
      let out = 0;
      for (let i = 0; i < count; i++) {
        const b = bubbles[i];
        const topPx = b.y;
        // Clip at the viewport, keeping the cap round as it crosses the
        // strike line. A released key can show only the trailing gradient.
        const hPx = Math.min(b.height, Math.max(16, pianoY + 16 - topPx));
        if (hPx <= 0.5) continue;

        const wPx = b.width;
        const padW = wPx + NOTE_GLOW_PAD_PX * 2;
        const padH = hPx + NOTE_GLOW_PAD_PX * 2 + trail;
        const cx = (b.x + wPx * 0.5) / w;
        const cy = 1 - (topPx + (hPx - trail) * 0.5) / pianoY;

        const r4 = out * 4;
        nRect[r4] = cx;
        nRect[r4 + 1] = cy;
        nRect[r4 + 2] = padW / w;
        nRect[r4 + 3] = padH / pianoY;

        const [cr, cg, cb] = parseHexSRGB(b.color);
        const c3 = out * 3;
        nColor[c3] = cr;
        nColor[c3 + 1] = cg;
        nColor[c3 + 2] = cb;

        nMeta[r4] = wPx;
        nMeta[r4 + 1] = hPx;
        nMeta[r4 + 2] = trail;
        nMeta[r4 + 3] = noteEmission(b, pianoY);
        out++;
      }
      noteGeom.instanceCount = out;
      nRectAttr.needsUpdate = true;
      nColorAttr.needsUpdate = true;
      nMetaAttr.needsUpdate = true;
    },
    triggerKey(nx: number, colorHex: string, intensity = 1) {
      addRegister(attacks, nx, intensity);
      // Stronger upward impulse only on attack. Keep sustained dye flow gentle.
      const swirlDir = Math.sin(nx * 23.1 + elapsed * 1.4) * 26 + (Math.random() - 0.5) * 18;
      const jetUp = (46 + Math.random() * 34) * (0.8 + 0.3 * intensity) * 1.2;
      pavelSplat(nx, 0.014, swirlDir, jetUp, intensity * 0.9, 0.00038);

      addImpactFlare(nx, colorHex, 1.05 * intensity, 1.0);
      injectHorizontalWave(nx, colorHex, 0.95 * intensity);
      emitStardustStream(nx, colorHex, Math.round(14 + 10 * intensity), intensity);
    },
    sustainKey(nx: number, colorHex: string) {
      addRegister(held, nx, 1);
      // Slow, tight pigment bleed while a key is held
      if (Math.random() > 0.65) {
        const swirlDir = Math.sin(nx * 23.1 + elapsed * 1.3) * 16 + (Math.random() - 0.5) * 12;
        const jetUp = 28 + Math.random() * 20;
        pavelSplat(nx, 0.012, swirlDir, jetUp, 0.16, 0.00028);
      }
      addImpactFlare(nx, colorHex, 0.68, 0.92);
      injectHorizontalWave(nx, colorHex, 0.24);
      emitStardustStream(nx, colorHex, 4, 0.6);
    },
    render(dtSec: number) {
      const dt = Math.min(0.016667, Math.max(0.004, dtSec));
      elapsed += dt;
      effectTime.value = elapsed;
      // Keep the sky moving continuously across pauses, seeks and song changes.
      if (!reduceMotion.matches) displayMat.uniforms.uStarTime.value += Math.min(dtSec, 0.05);
      stepNebula(Math.min(dtSec, 0.05));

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

      // 3. Decay previous pressure by 0.8 (Pavel's config.PRESSURE)
      clearMat.uniforms.uTexture.value = pressure.read.texture;
      blit(clearMat, pressure.write);
      pressure.swap();

      // 4. 20 Jacobi Pressure iterations
      pressureMat.uniforms.uDivergence.value = divergence.texture;
      for (let i = 0; i < 20; i++) {
        pressureMat.uniforms.uPressure.value = pressure.read.texture;
        blit(pressureMat, pressure.write);
        pressure.swap();
      }

      // 5. Gradient subtraction
      gradSubMat.uniforms.uPressure.value = pressure.read.texture;
      gradSubMat.uniforms.uVelocity.value = velocity.read.texture;
      blit(gradSubMat, velocity.write);
      velocity.swap();

      // 6. Advect velocity and buoyant smoke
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

      // 7. Pavel's multi-level mip-pyramid BLOOM & volumetric SUNRAYS
      applyBloom();
      applySunrays();

      // 8. Step horizontal wave, impact flares & stardust
      stepHorizontalWave();
      stepFlares(dt);
      stepParticles(dt);

      // 9. Render smoke + Saber electric edge + flares -> stardust -> ice-crystal notes
      renderer.setRenderTarget(null);
      renderer.clear(true, false, false);
      renderer.setViewport(0, fieldBottom, width, height);
      displayMat.uniforms.uFlow.value = velocity.read.texture;
      displayMat.uniforms.uDye.value = dye.read.texture;
      displayMat.uniforms.uBloom.value = bloomBase.texture;
      displayMat.uniforms.uSunrays.value = sunrays.texture;

      blit(displayMat, null);
      renderer.render(particleScene, particleCam);
      if (noteGeom.instanceCount > 0) {
        renderer.render(noteScene, noteCam);
      }
    },
    dispose() {
      velocity.dispose();
      pressure.dispose();
      dye.dispose();
      curl.dispose();
      divergence.dispose();
      sunraysTemp.dispose();
      sunrays.dispose();
      bloomBase.dispose();
      bloomMips.forEach((f) => f.dispose());
      noise.dispose();
      waveTex.dispose();
      quadGeom.dispose();
      pGeom.dispose();
      noteBaseGeom.dispose();
      noteGeom.dispose();
      [
        clearMat,
        splatMat,
        advectVelMat,
        advectDyeMat,
        curlMat,
        vorticityMat,
        divergenceMat,
        pressureMat,
        gradSubMat,
        bloomPrefilterMat,
        bloomBlurMat,
        bloomUpsampleMat,
        bloomFinalMat,
        sunraysMaskMat,
        sunraysMat,
        displayMat,
        pMat,
        noteMat
      ].forEach((m) => m.dispose());
      renderer.dispose();
    }
  };
}
