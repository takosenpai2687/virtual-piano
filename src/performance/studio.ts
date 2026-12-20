import { MAX_FLARES, type FluidFx } from './fluidFx';
import * as T from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { createRig } from './rig';
import { LEFT_EDGE, RIGHT_EDGE, length } from './keyboard';

// One world unit is a white key. Use a fixed sampling pattern to avoid shimmer.
const visibility = /* glsl */ `
  uniform vec4 strikes[${MAX_FLARES}];
  uniform vec3 strikeColors[${MAX_FLARES}];
  uniform sampler2D stageDepth;
  uniform vec4 stageBounds;
  layout(location=1) out vec4 skinInfo;
  #ifdef KEY_SURFACE
    uniform vec4 pads[10];
    uniform sampler2D reflectionMap;
    uniform mat4 reflectionVP;
    // Follow the key grain. Suppress frequencies above the pixel footprint.
    float keyGrain(vec2 p){
      float phase=p.x*91.0 + sin(p.y*2.5+p.x*5.0);
      float grain=sin(phase)*(1.-smoothstep(1.,3.1,fwidth(phase)));
      return .012*grain+.009*sin(p.x*17.+sin(p.y*3.))*sin(p.y*1.8+p.x);
    }
    float contactShadow(vec3 p){
      // Short ray toward the warm key light in the overhead depth image.
      float hit=0.;
      for(int i=1;i<=6;i++){
        vec3 q=p+vec3(-.047,.035,.071)*float(i);
        float dz=10.-12.*texture2D(stageDepth,(q.xy-stageBounds.xy)*stageBounds.zw).r-q.z;
        hit=max(hit,smoothstep(.012,.085,dz)*(1.-smoothstep(.68,1.6,dz))*(1.-float(i)*.12));
      }
      return 1.-.16*hit;
    }
    // The overhead depth map cannot see underneath a fingertip. Approximate
    // its solid angle with a sphere tangent to the measured contact point.
    float padVisibility(vec3 p, vec3 n) {
      float cover = 0.0;
      for (int i = 0; i < 10; i++) {
        vec3 ray = pads[i].xyz - p;
        float inv = inversesqrt(max(0.04, dot(ray,ray)));
        float projected = max(0.0, dot(ray, n) * inv);
        cover += pads[i].w * inv * inv * projected;
      }
      return 1.0 - min(0.84, cover * 0.82);
    }
  #endif

  // Integrate cosine-weighted visibility between paired horizons in
  // three vertical slices. Orthographic view direction is world +Z.
  float arc(float h,float a){
    return .25*(cos(a)+2.*h*sin(a)-cos(2.*h-a));
  }
  float stageVisibility(vec3 p, vec3 n) {
    vec2 uv=(p.xy-stageBounds.xy)*stageBounds.zw;
    float sum=0.,open=0.;
    vec2 axis=vec2(.966,.259);
    for(int i=0;i<3;i++){
      vec2 horizon=vec2(0.);
      for(int j=0;j<3;j++){
        float r=.083+.133*float(j*j);
        vec2 delta=axis*r*stageBounds.zw;
        vec2 dz=10.-12.*vec2(texture2D(stageDepth,uv-delta).r,texture2D(stageDepth,uv+delta).r)-p.z-.022;
        vec2 dist2=dz*dz+r*r;
        horizon=max(horizon,dz*inversesqrt(dist2)*(1.-smoothstep(.15,1.6,dist2)));
      }
      vec2 projected=vec2(dot(n.xy,axis),max(.001,n.z));
      float a=atan(projected.x,projected.y);
      vec2 limit=vec2(1.570796)-vec2(a,-a);
      vec2 h=min(acos(horizon),limit);
      float weight=length(projected);
      sum+=weight*(arc(-h.x,a)+arc(h.y,a));
      open+=weight*(arc(-limit.x,a)+arc(limit.y,a));
      axis=mat2(.5,.866025,-.866025,.5)*axis;
    }
    float occlusion=clamp(1.-sum/max(open,.001),0.,1.);
    #ifdef KEY_SURFACE
      return 1.-.78*occlusion;
    #else
      return 1.-.39*occlusion;
    #endif
  }
`;

export function createStudio(scene: T.Scene, fx: FluidFx) {
  const { renderer } = fx;
  // Cache linear scene radiance while the pose is stationary. Resolve MSAA
  // before applying the same ACES transform as direct-to-screen rendering.
  const hdr = renderer.extensions.has('EXT_color_buffer_float');
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const supported = gl.getInternalformatParameter(
    gl.RENDERBUFFER,
    hdr ? gl.RGBA16F : gl.RGBA8,
    gl.SAMPLES
  ) as Int32Array;
  const surface = new T.WebGLRenderTarget(1, 1, {
    count: 2,
    type: hdr ? T.HalfFloatType : T.UnsignedByteType,
    samples: supported.find((count) => count <= 4) ?? 0
  });
  // Mirror the overhead camera across the resting white key plane.
  const mirror = new T.PerspectiveCamera();
  mirror.layers.set(1);
  mirror.rotation.y = Math.PI;
  const mirrorVP = new T.Matrix4();
  const reflection = new T.WebGLRenderTarget(1, 1);
  const reflectedHand = new T.MeshBasicMaterial({ color: 0xc79580, vertexColors: true });
  const screen = new T.Scene(),
    screenCamera = new T.Camera();
  const labels = { value: null as T.Texture | null };
  const labelSpan = { value: new T.Vector2(1, 1) };
  const resolve = new T.ShaderMaterial({
    uniforms: {
      image: { value: surface.texture },
      skin: { value: surface.textures[1] }
    },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexShader: `varying vec2 coord;
    void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader: `uniform sampler2D image;
    uniform sampler2D skin;
    varying vec2 coord;
    void main(){
      vec4 col=texture2D(image,coord);
      // Depth, exposed skin, optical thinness, diffuse fraction. Only
      // diffuse light travels under skin. Leave the specular return sharp.
      vec4 mask=texture2D(skin,coord);
      if(mask.y>.05){
        vec2 pixel=1./vec2(textureSize(image,0));
        float radius=max(.8,(.042+.038*mask.z)/pixel.x/52.);
        vec3 original=col.rgb*mask.w;
        vec3 total=original, weights=vec3(1.);
        // Two diffusion lengths per colour. The broad lobe transports
        // more red into shadow, especially at fingertips and webbing.
        vec2 axis=vec2(1.,0.);
        for(int i=0;i<12;i++){
          float r=i<4?.72:(i<8?1.48:2.6);
          vec2 uv=coord+axis*pixel*radius*r;
          vec4 tap=texture2D(skin,uv);
          float depthGap=abs(mask.x-tap.x);
          float accept=smoothstep(.55,.98,tap.y)*(1.-smoothstep(.0018,.0065,depthGap));
          vec3 profile=.68*exp(-r*r*vec3(1.1,1.8,2.7))
                      +.32*exp(-r*r*vec3(.26,.64,1.12));
          vec3 w=accept*profile;
          total+=texture2D(image,uv).rgb*tap.w*w;
          weights+=w;
          axis=i==3?vec2(.707,.707):(i==7?vec2(.924,.383):vec2(-axis.y,axis.x));
        }
        col.rgb+=(total/weights-original)*mask.y*(.42+.24*mask.z);
      }
      gl_FragColor=vec4(col.rgb/max(col.a,0.001),col.a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
  });
  const plane = new T.Mesh(new T.PlaneGeometry(2, 2), resolve);
  plane.frustumCulled = false;
  screen.add(plane);
  let width = 1,
    height = 1;
  function present() {
    renderer.setRenderTarget(null);
    renderer.setViewport(0, 0, width, height);
    renderer.render(screen, screenCamera);
  }
  const center = (LEFT_EDGE + RIGHT_EDGE) / 2;
  const room = new RoomEnvironment();
  const pmrem = new T.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(room, 0.07);
  pmrem.dispose();
  room.dispose();
  scene.environment = environment.texture;
  // The room asset is Y-up, the keyboard and the hand rig are Z-up.
  scene.environmentRotation.x = Math.PI / 2;
  scene.environmentIntensity = 0.17;

  // Warm stage left key, cool rear edge and diffuse return from the keybed.
  const fill = new T.HemisphereLight(0xc1d3ff, 0xffd6ba, 0.46);
  fill.position.set(0, 0, 1);
  const main = new T.DirectionalLight(0xffedde, 1.6);
  main.position.set(center - 19, length / 2 + 14, 29);
  main.target.position.set(center, length / 2, 0);
  main.castShadow = true;
  const shadow = main.shadow;
  // Keep the oblique projection of the outermost keys inside the shadow map.
  Object.assign(shadow.camera, {
    left: -26,
    right: 26,
    bottom: -14,
    top: 14,
    near: 1,
    far: 60
  });
  shadow.camera.updateProjectionMatrix();
  const size = Math.min(4096, renderer.capabilities.maxTextureSize);
  shadow.mapSize.set(size, size / 2);
  shadow.radius = 4.2;
  shadow.intensity = 0.93;
  shadow.normalBias = 0.012;
  shadow.bias = -0.00012;

  const rim = new T.DirectionalLight(0xaacbff, 0.5);
  rim.position.set(center + 8, 19, 4);
  rim.target.position.set(center, length / 2, 0);
  // A long, low softbox on the rear edge reflects along the bevels.
  RectAreaLightUniformsLib.init();
  const strip = new T.RectAreaLight(0xd5e1ff, 1.2, 63, 1.7);
  strip.position.set(center, 7.9, 5.6);
  strip.lookAt(center, 4, 0);
  scene.add(fill, main, main.target, rim, rim.target, strip);

  // Orthographic depth captures the posed mesh and key travel directly.
  // The depth pass shares the rig with the beauty pass and casts no shadows.
  const span = RIGHT_EDGE - LEFT_EDGE + 2;
  const depthCamera = new T.OrthographicCamera(-span / 2, span / 2, span / 8, -span / 8, 0, 12);
  depthCamera.position.set(center, length / 2, 10);
  const bounds = new T.Vector4(center - span / 2, length / 2 - span / 8, 1 / span, 4 / span);
  const resolution = Math.min(2048, renderer.capabilities.maxTextureSize);
  const depth = new T.DepthTexture(resolution, resolution / 4);
  const target = new T.WebGLRenderTarget(resolution, resolution / 4, { depthTexture: depth });
  const depthOnly = new T.MeshDepthMaterial({ colorWrite: false });

  const pads = Array.from({ length: 10 }, () => new T.Vector4(0, 0, 0, 0));
  const radii = [0.43, 0.37, 0.38, 0.35, 0.31];
  function shade(material: T.MeshPhysicalMaterial, key: boolean, index = 0, black = false) {
    if (key) material.defines = { ...material.defines, KEY_SURFACE: 1 };
    const compile = material.onBeforeCompile;
    const cacheKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => cacheKey + ':stage-visibility';
    material.onBeforeCompile = function (shader, gl) {
      compile.call(this, shader, gl);
      shader.uniforms.strikes = { value: fx.flareVecs };
      shader.uniforms.strikeColors = { value: fx.flareColors };
      shader.uniforms.stageDepth = { value: depth };
      shader.uniforms.stageBounds = { value: bounds };
      if (key) {
        shader.uniforms.labels = labels;
        shader.uniforms.labelSpan = labelSpan;
        shader.uniforms.cell = {
          value: new T.Vector3(
            (index % 11) + 0.5,
            7.5 - Math.floor(index / 11),
            black ? 0.76 : 0.28
          )
        };
        shader.vertexShader =
          'varying vec3 keyLocal;\n' +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            '#include <begin_vertex>\nkeyLocal = position;'
          );
        shader.fragmentShader =
          'varying vec3 keyLocal; uniform sampler2D labels; uniform vec2 labelSpan; uniform vec3 cell;\n' +
          shader.fragmentShader.replace(
            '#include <color_fragment>',
            `#include <color_fragment>
          vec2 local = (keyLocal.xy - vec2(0.,cell.z * ${length})) / labelSpan;
          local.y += .42;
          if (labelSpan.x > 0. && keyLocal.z > -.001 && max(abs(local.x),abs(local.y)) < .5) {
            vec4 ink = texture2D(labels,(cell.xy+local)/vec2(11.,8.));
            diffuseColor.rgb = mix(diffuseColor.rgb, ink.rgb*ink.rgb, ink.a);
          }`
          );
        shader.uniforms.pads = { value: pads };
        shader.uniforms.reflectionMap = { value: reflection.texture };
        shader.uniforms.reflectionVP = { value: mirrorVP };
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          vec3 grainPoint=cameraPosition-vViewPosition*mat3(viewMatrix);
          roughnessFactor+=keyGrain(grainPoint.xy);
        `
        );
      }
      if (!key)
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `skinInfo.w=clamp(luminance(totalDiffuse)/max(luminance(outgoingLight),.0001),0.,1.);
        #include <opaque_fragment>`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + visibility)
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
          vec3 stagePoint = cameraPosition - vViewPosition * mat3(viewMatrix);
          vec3 stageNormal = normal * mat3(viewMatrix);
          float visibility = stageVisibility(stagePoint, stageNormal);
          #ifdef KEY_SURFACE
            skinInfo=vec4(0.);
            float contact = padVisibility(stagePoint, stageNormal);
            reflectedLight.directDiffuse*=contactShadow(stagePoint);
            // The rectangular fill has no shadow map. Attenuate its share
            // of direct lighting near the pad, and shade the rear key slot.
            float slot = smoothstep(5.6, 7.65, stagePoint.y);
            reflectedLight.directDiffuse *= mix(0.66, 1.0, contact) * (1.0 - slot * 0.27);
            visibility *= contact * (1.0 - slot * 0.52);
          #endif
          // Local bounce from the note spires, in white-key coordinates.
          vec3 bounce=vec3(0.);
          for(int i=0;i<${MAX_FLARES};i++){
            vec4 strike=strikes[i];
            if(strike.w<0.001)continue;
            vec3 ray=vec3(${LEFT_EDGE.toFixed(1)}+strike.x*${(RIGHT_EDGE - LEFT_EDGE).toFixed(1)},6.3,4.2)-stagePoint;
            float r2=dot(ray,ray);
            float falloff=1./(1.+.12*r2+.7*ray.x*ray.x);
            bounce+=strikeColors[i]*strike.y*falloff*max(0.,dot(stageNormal,normalize(ray)));
          }
          #ifdef KEY_SURFACE
            vec4 projected=reflectionVP*vec4(stagePoint,1.);
            vec2 uv=projected.xy/projected.w*.5+.5;
            vec2 radius=vec2(1.,2.)*roughnessFactor*4./vec2(textureSize(reflectionMap,0));
            vec4 mirrorColor=texture2D(reflectionMap,uv)*.32;
            mirrorColor+=.17*(texture2D(reflectionMap,uv+radius)+texture2D(reflectionMap,uv-radius)
                   +texture2D(reflectionMap,uv+vec2(radius.x,-radius.y))+texture2D(reflectionMap,uv-vec2(radius.x,-radius.y)));
            float gloss=smoothstep(.8,.99,stageNormal.z)*(.026+.022*(1.-roughnessFactor));
            reflectedLight.directDiffuse*=1.-mirrorColor.a*gloss;
            reflectedLight.directSpecular+=mirrorColor.rgb*gloss*visibility*.48;
            reflectedLight.directSpecular+=min(bounce,vec3(.4))*visibility*.35*contact;
          #else
            skinInfo=vec4(vViewPosition.z/60.,1.-plate,thin,1.);
            reflectedLight.directDiffuse+=min(bounce,vec3(.3))*visibility*diffuseColor.rgb*.22;
            reflectedLight.directSpecular+=bounce*.055*vNail*visibility;
          #endif
          reflectedLight.indirectDiffuse *= visibility;
          reflectedLight.indirectSpecular *= mix(1.0, visibility, 0.72);
        `
        );
    };
  }

  return {
    present,
    setLabels(texture: T.Texture | null, w = 1, h = 1) {
      labels.value = texture;
      labelSpan.value.set(texture ? w : 0, h);
    },
    resize(w: number, h: number) {
      width = w;
      height = h;
      const dpr = renderer.getPixelRatio();
      reflection.setSize(Math.ceil(w * dpr * 0.5), Math.ceil(h * dpr * 0.5));
      surface.setSize(Math.floor(w * dpr), Math.floor(h * dpr));
    },
    shadeKey: (material: T.MeshPhysicalMaterial, index: number, black: boolean) =>
      shade(material, true, index, black),
    shadeSkin: (material: T.MeshPhysicalMaterial) => shade(material, false),
    render(camera: T.Camera, contacts?: ReturnType<ReturnType<typeof createRig>['pose']>) {
      for (let i = 0; i < pads.length; i++) {
        const hand = contacts?.[i < 5 ? 0 : 1],
          f = i % 5,
          r = radii[f];
        if (hand && Number.isFinite(hand.padZ[f]))
          pads[i].set(hand.padX[f], hand.padY[f], hand.padZ[f] + r, r * r);
        else pads[i].set(0, 0, 0, 0);
      }
      renderer.shadowMap.enabled = false;
      mirror.position.copy(camera.position);
      mirror.position.z *= -1;
      mirror.projectionMatrix.copy(camera.projectionMatrix);
      mirror.updateMatrixWorld();
      mirrorVP.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse);
      scene.overrideMaterial = reflectedHand;
      renderer.setRenderTarget(reflection);
      renderer.clear();
      if (contacts) renderer.render(scene, mirror);
      scene.overrideMaterial = depthOnly;
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, depthCamera);
      renderer.setRenderTarget(null);
      scene.overrideMaterial = null;
      renderer.shadowMap.enabled = true;
      renderer.setRenderTarget(surface);
      renderer.clear();
      renderer.render(scene, camera);
      present();
    },
    dispose() {
      reflection.dispose();
      reflectedHand.dispose();
      surface.dispose();
      plane.geometry.dispose();
      resolve.dispose();
      target.dispose();
      depthOnly.dispose();
      shadow.dispose();
      environment.dispose();
    }
  };
}
